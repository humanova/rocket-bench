#!/usr/bin/env python3
"""Minimal HTTPS CONNECT allowlist proxy for container pilot trials.

Runs in a sidecar container attached to both the trial's `--internal` Docker
network (zero default route) and the outbound bridge. Only HTTPS CONNECT
tunnels to explicitly allowlisted inference API hosts on port 443 are
permitted; every other host, port, or plain HTTP request is rejected with
HTTP 403 and logged to JSONL.
"""

from __future__ import annotations

import argparse
import json
import select
import socket
import socketserver
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class AllowlistProxy(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        allowed_hosts: set[str],
        allowed_ports: set[int],
        log_path: Path | None,
    ) -> None:
        self.allowed_hosts = {h.lower().strip() for h in allowed_hosts if h.strip()}
        self.allowed_ports = set(allowed_ports)
        self.log_path = log_path
        self._log_lock = threading.Lock()
        super().__init__(server_address, ProxyHandler)

    def log_event(self, record: dict) -> None:
        line = json.dumps(record, sort_keys=True)
        with self._log_lock:
            if self.log_path is not None:
                self.log_path.parent.mkdir(parents=True, exist_ok=True)
                with self.log_path.open("a", encoding="utf-8") as fh:
                    fh.write(line + "\n")
            else:
                sys.stderr.write(line + "\n")
                sys.stderr.flush()


class ProxyHandler(socketserver.StreamRequestHandler):
    timeout = 30

    def handle(self) -> None:
        raw_line = self.rfile.readline(8192)
        if not raw_line:
            return
        try:
            req_line = raw_line.decode("latin-1").strip()
            parts = req_line.split()
            if len(parts) < 2:
                self._reject("BAD_REQUEST", "", 0, "400 Bad Request")
                return
            method, target = parts[0].upper(), parts[1]
            # Drain request headers
            while True:
                hdr = self.rfile.readline(8192)
                if not hdr or hdr in (b"\r\n", b"\n"):
                    break
        except Exception:
            return

        if method != "CONNECT":
            self._reject(method, target, 0, "403 Forbidden (CONNECT only)")
            return

        host, port = self._parse_authority(target)
        if not host or port <= 0:
            self._reject(method, target, port, "400 Bad Request")
            return

        srv: AllowlistProxy = self.server  # type: ignore[assignment]
        if host.lower() not in srv.allowed_hosts or port not in srv.allowed_ports:
            self._reject(method, host, port, "403 Forbidden (host not allowlisted)")
            return

        started = time.monotonic()
        try:
            upstream = socket.create_connection((host, port), timeout=15)
        except OSError as exc:
            srv.log_event(
                {
                    "ts": now_iso(),
                    "action": "ERROR",
                    "method": method,
                    "host": host,
                    "port": port,
                    "detail": str(exc),
                }
            )
            try:
                self.wfile.write(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")
                self.wfile.flush()
            except OSError:
                pass
            return

        try:
            self.wfile.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            self.wfile.flush()
            up_bytes, down_bytes = self._tunnel(self.connection, upstream)
        finally:
            upstream.close()
            srv.log_event(
                {
                    "ts": now_iso(),
                    "action": "ALLOW",
                    "method": method,
                    "host": host,
                    "port": port,
                    "bytes_up": up_bytes if "up_bytes" in locals() else 0,
                    "bytes_down": down_bytes if "down_bytes" in locals() else 0,
                    "secs": round(time.monotonic() - started, 3),
                }
            )

    def _parse_authority(self, target: str) -> tuple[str, int]:
        if target.startswith("["):
            return "", 0
        if ":" not in target:
            return target, 443
        host, _, port_s = target.rpartition(":")
        try:
            return host, int(port_s)
        except ValueError:
            return "", 0

    def _reject(self, method: str, host: str, port: int, status: str) -> None:
        srv: AllowlistProxy = self.server  # type: ignore[assignment]
        srv.log_event(
            {
                "ts": now_iso(),
                "action": "DENY",
                "method": method,
                "host": host,
                "port": port,
                "status": status,
            }
        )
        try:
            body = f"{status}\n".encode("utf-8")
            self.wfile.write(
                f"HTTP/1.1 {status}\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode(
                    "ascii"
                )
                + body
            )
            self.wfile.flush()
        except OSError:
            pass

    @staticmethod
    def _tunnel(client: socket.socket, upstream: socket.socket) -> tuple[int, int]:
        client.setblocking(False)
        upstream.setblocking(False)
        up_bytes = 0
        down_bytes = 0
        sockets = [client, upstream]
        while True:
            readable, _, exceptional = select.select(sockets, [], sockets, 60.0)
            if exceptional or not readable:
                break
            for sock in readable:
                other = upstream if sock is client else client
                try:
                    data = sock.recv(65536)
                except OSError:
                    return up_bytes, down_bytes
                if not data:
                    return up_bytes, down_bytes
                try:
                    other.setblocking(True)
                    other.sendall(data)
                    other.setblocking(False)
                except OSError:
                    return up_bytes, down_bytes
                if sock is client:
                    up_bytes += len(data)
                else:
                    down_bytes += len(data)
        return up_bytes, down_bytes


def run_self_test() -> int:
    import tempfile

    # Tiny local echo server to test CONNECT allowlist end-to-end without touching the internet.
    echo = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    echo.bind(("127.0.0.1", 0))
    echo.listen(2)
    echo_port = echo.getsockname()[1]

    def echo_worker() -> None:
        conn, _ = echo.accept()
        with conn:
            msg = conn.recv(1024)
            conn.sendall(b"ECHO:" + msg)

    threading.Thread(target=echo_worker, daemon=True).start()

    with tempfile.TemporaryDirectory() as tmp:
        log_file = Path(tmp) / "proxy.jsonl"
        srv = AllowlistProxy(("127.0.0.1", 0), {"127.0.0.1"}, {echo_port}, log_file)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            # 1. Denied host must get 403
            with socket.create_connection(("127.0.0.1", port), timeout=5) as s:
                s.sendall(b"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n")
                resp = s.recv(1024).decode("latin-1")
                assert "403 Forbidden" in resp, f"expected 403 for blocked host, got {resp!r}"

            # 2. Denied plain HTTP GET must get 403
            with socket.create_connection(("127.0.0.1", port), timeout=5) as s:
                s.sendall(b"GET http://127.0.0.1/ HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                resp = s.recv(1024).decode("latin-1")
                assert "403 Forbidden" in resp, f"expected 403 for plain GET, got {resp!r}"

            # 3. Denied port on allowlisted host must get 403
            with socket.create_connection(("127.0.0.1", port), timeout=5) as s:
                s.sendall(b"CONNECT 127.0.0.1:80 HTTP/1.1\r\nHost: 127.0.0.1:80\r\n\r\n")
                resp = s.recv(1024).decode("latin-1")
                assert "403 Forbidden" in resp, f"expected 403 for blocked port, got {resp!r}"

            # 4. Allowed host + port must tunnel cleanly
            with socket.create_connection(("127.0.0.1", port), timeout=5) as s:
                req = f"CONNECT 127.0.0.1:{echo_port} HTTP/1.1\r\nHost: 127.0.0.1:{echo_port}\r\n\r\n"
                s.sendall(req.encode("ascii"))
                resp = s.recv(1024).decode("latin-1")
                assert "200 Connection Established" in resp, f"expected 200, got {resp!r}"
                s.sendall(b"ping")
                reply = s.recv(1024)
                assert reply == b"ECHO:ping", f"expected ECHO:ping, got {reply!r}"

            time.sleep(0.05)
            lines = [json.loads(l) for l in log_file.read_text().splitlines() if l.strip()]
            actions = [r["action"] for r in lines]
            assert actions.count("DENY") == 3, f"expected 3 DENY logs, got {lines}"
            assert actions.count("ALLOW") == 1, f"expected 1 ALLOW log, got {lines}"
            print("pilot-proxy self-test PASSED (3 DENY, 1 ALLOW verified)")
            return 0
        finally:
            srv.shutdown()
            srv.server_close()
            echo.close()


def main() -> int:
    ap = argparse.ArgumentParser(description="HTTPS CONNECT allowlist proxy for container pilots")
    ap.add_argument("--listen", default="0.0.0.0:3128")
    ap.add_argument("--allow", default="api.anthropic.com")
    ap.add_argument("--ports", default="443")
    ap.add_argument("--log", type=Path, default=None)
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()

    if args.self_test:
        return run_self_test()

    host, _, port_s = args.listen.rpartition(":")
    allowed_hosts = {h.strip() for h in args.allow.split(",") if h.strip()}
    allowed_ports = {int(p.strip()) for p in args.ports.split(",") if p.strip()}

    srv = AllowlistProxy((host or "0.0.0.0", int(port_s)), allowed_hosts, allowed_ports, args.log)
    srv.log_event(
        {
            "ts": now_iso(),
            "action": "START",
            "listen": args.listen,
            "allowed_hosts": sorted(allowed_hosts),
            "allowed_ports": sorted(allowed_ports),
        }
    )
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
