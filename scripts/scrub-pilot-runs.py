#!/usr/bin/env python3
"""Scrub and audit pilot transcripts before publishing them.

Removes or redacts host-specific artifacts that can leak from local sandbox runs:
  - absolute host home directories (e.g. /Users/<name>/..., /home/<name>/...)
  - process-list dumps (ps / pgrep output capturing unrelated host processes)
  - API keys / OAuth / bearer tokens
  - custom forbidden substrings (--deny-pattern)

Always runs a verification pass over the scrubbed output and exits non-zero if
any forbidden pattern survives.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

SECRET_PATTERNS = [
    (re.compile(r"sk-ant-[A-Za-z0-9_-]{12,}"), "[REDACTED_ANTHROPIC_KEY]"),
    (re.compile(r"sk-proj-[A-Za-z0-9_-]{12,}"), "[REDACTED_OPENAI_KEY]"),
    (re.compile(r"AIza[0-9A-Za-z_-]{20,}"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"gh[pousr]_[A-Za-z0-9_]{20,}"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]{20,}"), r"\1[REDACTED_TOKEN]"),
    (re.compile(r"/Users/[^/\s\"'\\]+"), "/Users/[REDACTED_USER]"),
    (re.compile(r"/home/[^/\s\"'\\]+"), "/home/[REDACTED_USER]"),
]

# Heuristic for multi-line `ps` output inside tool_result strings that might list unrelated host processes.
PS_HEADER_RE = re.compile(r"(?m)^\s*(USER\s+PID\s+%CPU|UID\s+PID\s+PPID|PID\s+TTY\s+TIME\s+CMD|PID\s+PPID\s+COMMAND)")
PS_LINE_RE = re.compile(r"(?m)^(\s*\S+\s+\d+\s+\d+\.\d+\s+\d+\.\d+.*)$")


def scrub_text(text: str, extra_deny: list[re.Pattern[str]]) -> tuple[str, int]:
    redactions = 0
    if PS_HEADER_RE.search(text):
        lines = text.splitlines()
        out_lines = []
        in_ps = False
        for line in lines:
            if PS_HEADER_RE.match(line):
                in_ps = True
                out_lines.append("[REDACTED_HOST_PROCESS_LIST]")
                redactions += 1
                continue
            if in_ps:
                if line.strip() == "" or line.startswith("===") or line.startswith("---"):
                    in_ps = False
                    out_lines.append(line)
                else:
                    redactions += 1
                    continue
            else:
                out_lines.append(line)
        text = "\n".join(out_lines)

    for pat, repl in SECRET_PATTERNS:
        text, n = pat.subn(repl, text)
        redactions += n

    for pat in extra_deny:
        text, n = pat.subn("[REDACTED]", text)
        redactions += n

    return text, redactions


def scrub_json_obj(obj, extra_deny: list[re.Pattern[str]]) -> tuple[object, int]:
    if isinstance(obj, str):
        return scrub_text(obj, extra_deny)
    if isinstance(obj, list):
        total = 0
        out = []
        for item in obj:
            s, n = scrub_json_obj(item, extra_deny)
            out.append(s)
            total += n
        return out, total
    if isinstance(obj, dict):
        total = 0
        out = {}
        for k, v in obj.items():
            sk, nk = scrub_text(k, extra_deny) if isinstance(k, str) else (k, 0)
            sv, nv = scrub_json_obj(v, extra_deny)
            out[sk] = sv
            total += nk + nv
        return out, total
    return obj, 0


def scrub_file(src: Path, dst: Path, extra_deny: list[re.Pattern[str]]) -> int:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.suffix in (".gz", ".png", ".gif", ".bin", ".pt", ".npz"):
        shutil.copy2(src, dst)
        return 0
    raw = src.read_text(encoding="utf-8", errors="replace")
    total = 0
    if src.suffix == ".jsonl":
        out_lines = []
        for line in raw.splitlines():
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
                cleaned, n = scrub_json_obj(obj, extra_deny)
                total += n
                out_lines.append(json.dumps(cleaned, ensure_ascii=False))
            except json.JSONDecodeError:
                cleaned_s, n = scrub_text(line, extra_deny)
                total += n
                out_lines.append(cleaned_s)
        dst.write_text("\n".join(out_lines) + ("\n" if out_lines else ""), encoding="utf-8")
    else:
        cleaned_s, n = scrub_text(raw, extra_deny)
        total += n
        dst.write_text(cleaned_s, encoding="utf-8")
    return total


def verify_clean(out_dir: Path, extra_deny: list[re.Pattern[str]]) -> list[str]:
    findings: list[str] = []
    check_pats = [p for p, _ in SECRET_PATTERNS] + [PS_HEADER_RE] + extra_deny
    for path in sorted(out_dir.rglob("*")):
        if not path.is_file() or path.suffix in (".gz", ".png", ".gif", ".bin", ".pt", ".npz"):
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for pat in check_pats:
            m = pat.search(text)
            if m and "[REDACTED" not in m.group(0):
                findings.append(f"{path}: matched {pat.pattern!r}")
    return findings


def main() -> int:
    ap = argparse.ArgumentParser(description="Scrub pilot-runs/ transcripts for public release")
    ap.add_argument("src", type=Path, help="Source pilot-runs directory")
    ap.add_argument("dst", type=Path, help="Destination scrubbed directory")
    ap.add_argument(
        "--deny-pattern",
        action="append",
        default=[],
        help="Extra case-insensitive regex to redact and verify absent (repeatable)",
    )
    args = ap.parse_args()

    if not args.src.exists():
        sys.stderr.write(f"ERROR: source path does not exist: {args.src}\n")
        return 1

    extra = [re.compile(p, re.IGNORECASE) for p in args.deny_pattern]
    if args.dst.exists():
        shutil.rmtree(args.dst)

    files_copied = 0
    total_redactions = 0
    for src_file in sorted(args.src.rglob("*")):
        if src_file.is_dir():
            continue
        rel = src_file.relative_to(args.src)
        total_redactions += scrub_file(src_file, args.dst / rel, extra)
        files_copied += 1

    findings = verify_clean(args.dst, extra)
    print(f"Scrubbed {files_copied} files ({total_redactions} redactions) -> {args.dst}")
    if findings:
        for f in findings[:20]:
            sys.stderr.write(f"LEAK CHECK FAILED: {f}\n")
        return 1
    print("Verification PASSED: 0 secret, user-path, or host-ps patterns remain.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
