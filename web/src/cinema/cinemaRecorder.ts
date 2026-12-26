import type { ProjectedCarOverlay } from "../scene/ArenaScene";
import type { PhysicsProfile, Team } from "../types";

export interface CinemaOverlayState {
  showRolePills: boolean;
  bannerText: string | null;
  bannerTeam?: Team;
  /** Crimson alert flash (e.g. "WIRES CROSSED") drawn below the card when non-null. */
  faultBanner?: string | null;
  blueName: string;
  orangeName: string;
  scoreBlue: number;
  scoreOrange: number;
  /** "3v3", "volley", "courier", "crossed_wires", "drill", etc. */
  mode: string;
  /** Optional explicit card title / subtitle pill overrides for cinema captures. */
  cardTitle?: string | null;
  cardPill?: string | null;
  /** Physics the recorded match really ran under. */
  physicsProfile: PhysicsProfile;
}

const SANS = '"Instrument Sans", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const NAME_FONT = `700 17px ${SANS}`;
const SCORE_FONT = `700 25px ${SANS}`;
const PILL_FONT = `700 13px ${MONO}`;
const LEGEND_FONT = `600 13px ${SANS}`;

const INK = "#0f172a";
const TEAM_COLOR: Record<Team, string> = { blue: "#0066ff", orange: "#ff5a00" };

/** Same accents as the live viewer's badge, legend and trajectory (styles.css, PhysicsForkOverlay). */
const MUTATOR_STYLE = {
  lunar_drift: { pill: "LUNAR · −240 uu/s²", legend: "Lunar", accent: "#5b5bf0", ink: "#4338ca", tint: "#e9e9fe" },
  crosswind_gale: { pill: "WIND · +290 X", legend: "Crosswind", accent: "#0891a5", ink: "#0b6b7a", tint: "#dcf3f5" },
};

const BOARD_Y = 16;
const BOARD_H = 42;
const SCORE_W = 44;
const NAME_PAD = 16;
const MAX_NAME_W = 210;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shortRole(role: string): string {
  const r = role.trim().toLowerCase();
  if (!r || r === "idle") return "";
  return r.toUpperCase();
}

/** `text`, shortened with an ellipsis until it fits `maxW` in the current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxW) cut = cut.slice(0, -1);
  return `${cut}…`;
}

export class CinemaRecorder {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private active = false;
  private startMs = 0;
  private durationMs: number;
  private onDone: (blobUrl: string, sizeBytes: number) => void;
  private width: number;
  private height: number;

  constructor(
    width: number,
    height: number,
    durationSecs: number,
    onDone: (blobUrl: string, sizeBytes: number) => void
  ) {
    this.width = width;
    this.height = height;
    this.durationMs = Math.max(1000, durationSecs * 1000);
    this.onDone = onDone;

    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D context unavailable for CinemaRecorder");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    this.ctx = ctx;

    // Canvas text falls back silently unless its web fonts are already loaded, and in cinema mode no
    // DOM element asks for them.
    for (const font of [NAME_FONT, SCORE_FONT, PILL_FONT, LEGEND_FONT]) {
      void document.fonts?.load(font).catch(() => {});
    }
  }

  public start(): void {
    if (this.active) return;
    this.chunks = [];
    const stream = this.canvas.captureStream(60);
    const mimeCandidates = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    this.recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 14_000_000,
    });
    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.recorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType || "video/webm" });
      const url = URL.createObjectURL(blob);
      this.onDone(url, blob.size);
    };
    this.startMs = performance.now();
    this.active = true;
    this.recorder.start(250);
  }

  public isActive(): boolean {
    return this.active;
  }

  public pushFrame(
    webglCanvas: HTMLCanvasElement,
    overlays: ProjectedCarOverlay[],
    ui: CinemaOverlayState
  ): void {
    if (!this.active) return;
    const ctx = this.ctx;
    ctx.drawImage(webglCanvas, 0, 0, this.width, this.height);

    // Draw crisp vector glass-box role badges cleanly onto the 1280x720 HD stream
    if (ui.showRolePills && overlays.length > 0) {
      ctx.save();
      ctx.font = "700 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textBaseline = "middle";

      for (const o of overlays) {
        if (!o.visible || o.isDemoed || o.opacity < 0.1) continue;
        const roleTxt = shortRole(o.role);
        if (!roleTxt) continue;

        const isBlue = o.team === "blue";
        const accent = isBlue ? "#0066ff" : "#ea580c";
        const softBg = isBlue ? "rgba(0, 102, 255, 0.14)" : "rgba(234, 88, 12, 0.14)";

        ctx.globalAlpha = Math.min(1, o.opacity * 0.96);

        // Dashed leader line from car anchor to floating pill
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = isBlue ? "rgba(0, 102, 255, 0.55)" : "rgba(234, 88, 12, 0.55)";
        ctx.lineWidth = 1.6;
        ctx.moveTo(o.carX, o.carY);
        ctx.lineTo(o.tagX, o.tagY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Tiny car anchor dot
        ctx.beginPath();
        ctx.arc(o.carX, o.carY, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = accent;
        ctx.stroke();

        // Compact frosted role pill
        const textW = ctx.measureText(roleTxt).width;
        const pillW = textW + 30;
        const pillH = 26;
        const px = o.tagX - pillW / 2;
        const py = o.tagY - pillH / 2;

        ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        drawRoundedRect(ctx, px, py, pillW, pillH, 13);
        ctx.fillStyle = "rgba(255, 255, 255, 0.93)";
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = isBlue ? "rgba(0, 102, 255, 0.35)" : "rgba(234, 88, 12, 0.35)";
        ctx.stroke();

        // Team-colored icon dot inside pill
        ctx.beginPath();
        ctx.arc(px + 13, o.tagY, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = softBg;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px + 13, o.tagY, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();

        // Role text
        ctx.fillStyle = accent;
        ctx.fillText(roleTxt, px + 23, o.tagY + 0.5);
      }
      ctx.restore();
    }

    this.drawScoreboard(ui);
    const mutStyle =
      ui.physicsProfile === "lunar_drift" || ui.physicsProfile === "crosswind_gale"
        ? MUTATOR_STYLE[ui.physicsProfile]
        : null;
    if (mutStyle) this.drawPhysicsLegend(mutStyle);

    // Crisp solid event flash (GOAL! / WIRES CROSSED), just below the scoreboard
    const activeBanner = ui.faultBanner ?? ui.bannerText;
    if (activeBanner) {
      ctx.save();
      ctx.font = "800 22px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
      const txt = activeBanner.toUpperCase();
      const tw = ctx.measureText(txt).width;
      const bw = tw + 46;
      const bh = 42;
      const bx = (this.width - bw) / 2;
      const by = BOARD_Y + BOARD_H + 12;
      const bg = ui.faultBanner
        ? "#dc2626"
        : ui.bannerTeam === "blue"
          ? "#0066ff"
          : ui.bannerTeam === "orange"
            ? "#ff5a00"
            : INK;

      ctx.shadowColor = "rgba(15, 23, 42, 0.24)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 5;
      drawRoundedRect(ctx, bx, by, bw, bh, 11);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.shadowColor = "transparent";

      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, this.width / 2, by + bh / 2 + 0.5);
      ctx.restore();
    }

    if (performance.now() - this.startMs >= this.durationMs) {
      this.stop();
    }
  }

  /** White rounded card with a soft shadow, the look of every HUD surface in the live viewer. */
  private drawCard(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = "rgba(15, 23, 42, 0.16)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    drawRoundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
    ctx.fill();
    ctx.restore();
  }

  /** name | score | center pill | score | name, with clean cards for solo courier and 1v1 volley clips. */
  private drawScoreboard(ui: CinemaOverlayState): void {
    const ctx = this.ctx;
    const midY = BOARD_Y + BOARD_H / 2;

    if (ui.mode === "courier" || ui.mode === "crossed_wires") {
      const isBroken = ui.mode === "crossed_wires" || (ui.cardTitle?.toUpperCase().includes("CROSSED") ?? false);
      ctx.save();
      ctx.textBaseline = "middle";
      const title = ui.cardTitle ?? (isBroken ? "CROSSED WIRES" : "SKY COURIER");
      const pillText = ui.cardPill ?? (isBroken ? "UNANNOUNCED BREAKDOWNS" : "MID-AIR BEACON CARRY");
      const countText = `BEACONS ${ui.scoreBlue}`;
      ctx.font = NAME_FONT;
      const titleW = Math.ceil(ctx.measureText(title).width);
      ctx.font = PILL_FONT;
      const pillW = Math.ceil(ctx.measureText(pillText).width) + 22;
      const countW = Math.ceil(ctx.measureText(countText).width) + 22;
      const boardW = 24 + titleW + 14 + pillW + 10 + countW + 18;
      const x = Math.round((this.width - boardW) / 2);
      this.drawCard(x, BOARD_Y, boardW, BOARD_H, 11);
      ctx.save();
      drawRoundedRect(ctx, x, BOARD_Y, boardW, BOARD_H, 11);
      ctx.clip();
      ctx.fillStyle = isBroken ? "#dc2626" : "#10b981";
      ctx.fillRect(x, BOARD_Y, 5, BOARD_H);
      ctx.restore();
      ctx.font = NAME_FONT;
      ctx.fillStyle = INK;
      ctx.textAlign = "left";
      ctx.fillText(title, x + 18, midY + 1);
      const px = x + 18 + titleW + 14;
      drawRoundedRect(ctx, px, midY - 12, pillW, 24, 12);
      ctx.fillStyle = isBroken ? "#fee2e2" : "#d1fae5";
      ctx.fill();
      ctx.font = PILL_FONT;
      ctx.fillStyle = isBroken ? "#b91c1c" : "#047857";
      ctx.textAlign = "center";
      ctx.fillText(pillText, px + pillW / 2, midY + 1);
      const cx = px + pillW + 10;
      drawRoundedRect(ctx, cx, midY - 12, countW, 24, 12);
      ctx.fillStyle = "#eef2f7";
      ctx.fill();
      ctx.fillStyle = INK;
      ctx.fillText(countText, cx + countW / 2, midY + 1);
      ctx.restore();
      return;
    }

    if (ui.mode === "volley") {
      ctx.save();
      ctx.textBaseline = "middle";
      const rivalMatch = /^rival_(\d+)/i.exec(ui.blueName);
      const isPlaceholderPair = Boolean(rivalMatch) && (ui.orangeName === "-" || ui.orangeName === "Orange");
      const rawLeft = isPlaceholderPair ? "reference" : ui.blueName;
      const rawRight = isPlaceholderPair ? `rival-${rivalMatch![1]}` : ui.orangeName !== "-" ? ui.orangeName : "rival";
      ctx.font = NAME_FONT;
      const leftName = fitText(ctx, rawLeft, MAX_NAME_W);
      const rightName = fitText(ctx, rawRight, MAX_NAME_W);
      const pillText = ui.cardPill ?? "SKY VOLLEY · 700 uu NET";
      const nameW = Math.ceil(Math.max(ctx.measureText(leftName).width, ctx.measureText(rightName).width));
      ctx.font = PILL_FONT;
      const pillW = Math.ceil(ctx.measureText(pillText).width) + 22;
      const sideW = nameW + NAME_PAD * 2;
      const centerW = pillW + 20;
      const boardW = sideW * 2 + centerW;
      const x = Math.round((this.width - boardW) / 2);
      const right = x + boardW;
      this.drawCard(x, BOARD_Y, boardW, BOARD_H, 11);
      ctx.save();
      drawRoundedRect(ctx, x, BOARD_Y, boardW, BOARD_H, 11);
      ctx.clip();
      ctx.fillStyle = TEAM_COLOR.blue;
      ctx.fillRect(x, BOARD_Y, 5, BOARD_H);
      ctx.fillStyle = TEAM_COLOR.orange;
      ctx.fillRect(right - 5, BOARD_Y, 5, BOARD_H);
      ctx.restore();
      ctx.font = NAME_FONT;
      ctx.fillStyle = INK;
      ctx.textAlign = "right";
      ctx.fillText(leftName, x + NAME_PAD + nameW, midY + 1);
      ctx.textAlign = "left";
      ctx.fillText(rightName, right - NAME_PAD - nameW, midY + 1);
      drawRoundedRect(ctx, (this.width - pillW) / 2, midY - 12, pillW, 24, 12);
      ctx.fillStyle = "#fef3c7";
      ctx.fill();
      ctx.font = PILL_FONT;
      ctx.fillStyle = "#b45309";
      ctx.textAlign = "center";
      ctx.fillText(pillText, this.width / 2, midY + 1);
      ctx.restore();
      return;
    }

    const style =
      ui.physicsProfile === "lunar_drift" || ui.physicsProfile === "crosswind_gale"
        ? MUTATOR_STYLE[ui.physicsProfile]
        : null;

    if (ui.mode === "drill" || ui.orangeName === "-" || ui.cardTitle) {
      ctx.save();
      ctx.textBaseline = "middle";
      const title = ui.cardTitle ?? (style ? style.legend.toUpperCase() : "AERIAL DRILL");
      const pillText = ui.cardPill ?? (style ? style.pill : "SOLO DRILL");
      const botLabel = ui.blueName && ui.blueName !== "Blue" && !/^drill_/i.test(ui.blueName) ? ui.blueName : null;
      ctx.font = NAME_FONT;
      const titleW = Math.ceil(ctx.measureText(title).width);
      ctx.font = PILL_FONT;
      const pillW = Math.ceil(ctx.measureText(pillText).width) + 22;
      const botW = botLabel ? Math.ceil(ctx.measureText(botLabel).width) + 22 : 0;
      const boardW = 24 + titleW + 14 + pillW + (botLabel ? 10 + botW : 0) + 18;
      const x = Math.round((this.width - boardW) / 2);
      this.drawCard(x, BOARD_Y, boardW, BOARD_H, 11);
      ctx.save();
      drawRoundedRect(ctx, x, BOARD_Y, boardW, BOARD_H, 11);
      ctx.clip();
      ctx.fillStyle = style ? style.accent : TEAM_COLOR.blue;
      ctx.fillRect(x, BOARD_Y, 5, BOARD_H);
      ctx.restore();
      ctx.font = NAME_FONT;
      ctx.fillStyle = INK;
      ctx.textAlign = "left";
      ctx.fillText(title, x + 18, midY + 1);
      const px = x + 18 + titleW + 14;
      drawRoundedRect(ctx, px, midY - 12, pillW, 24, 12);
      ctx.fillStyle = style ? style.tint : "#dbeafe";
      ctx.fill();
      ctx.font = PILL_FONT;
      ctx.fillStyle = style ? style.ink : "#1d4ed8";
      ctx.textAlign = "center";
      ctx.fillText(pillText, px + pillW / 2, midY + 1);
      if (botLabel) {
        const bx = px + pillW + 10;
        drawRoundedRect(ctx, bx, midY - 12, botW, 24, 12);
        ctx.fillStyle = "#eef2f7";
        ctx.fill();
        ctx.fillStyle = INK;
        ctx.fillText(botLabel, bx + botW / 2, midY + 1);
      }
      ctx.restore();
      return;
    }

    const pillText = ui.cardPill ?? (style ? style.pill : ui.mode.toUpperCase());

    ctx.save();
    ctx.textBaseline = "middle";
    ctx.font = NAME_FONT;
    const blueName = fitText(ctx, ui.blueName, MAX_NAME_W);
    const orangeName = fitText(ctx, ui.orangeName, MAX_NAME_W);
    const nameW = Math.ceil(
      Math.max(ctx.measureText(blueName).width, ctx.measureText(orangeName).width)
    );
    ctx.font = PILL_FONT;
    const pillW = Math.ceil(ctx.measureText(pillText).width) + 22;

    const sideW = nameW + NAME_PAD * 2 + SCORE_W;
    const centerW = pillW + 20;
    const boardW = sideW * 2 + centerW;
    const x = Math.round((this.width - boardW) / 2);
    const right = x + boardW;
    this.drawCard(x, BOARD_Y, boardW, BOARD_H, 11);

    // Team edges follow the card's rounded corners
    ctx.save();
    drawRoundedRect(ctx, x, BOARD_Y, boardW, BOARD_H, 11);
    ctx.clip();
    ctx.fillStyle = TEAM_COLOR.blue;
    ctx.fillRect(x, BOARD_Y, 5, BOARD_H);
    ctx.fillStyle = TEAM_COLOR.orange;
    ctx.fillRect(right - 5, BOARD_Y, 5, BOARD_H);
    ctx.restore();

    ctx.font = NAME_FONT;
    ctx.fillStyle = INK;
    ctx.textAlign = "right";
    ctx.fillText(blueName, x + NAME_PAD + nameW, midY + 1);
    ctx.textAlign = "left";
    ctx.fillText(orangeName, right - NAME_PAD - nameW, midY + 1);

    ctx.font = SCORE_FONT;
    ctx.textAlign = "center";
    ctx.fillStyle = TEAM_COLOR.blue;
    ctx.fillText(String(ui.scoreBlue), x + sideW - SCORE_W / 2 - 4, midY + 1.5);
    ctx.fillStyle = TEAM_COLOR.orange;
    ctx.fillText(String(ui.scoreOrange), right - sideW + SCORE_W / 2 + 4, midY + 1.5);

    drawRoundedRect(ctx, (this.width - pillW) / 2, midY - 12, pillW, 24, 12);
    ctx.fillStyle = style ? style.tint : "#eef2f7";
    ctx.fill();
    ctx.font = PILL_FONT;
    ctx.fillStyle = style ? style.ink : "#475569";
    ctx.fillText(pillText, this.width / 2, midY + 1);
    ctx.restore();
  }

  /** Key for the trajectory fork: dashed = standard physics, solid = this world. */
  private drawPhysicsLegend(style: (typeof MUTATOR_STYLE)["lunar_drift"]): void {
    const ctx = this.ctx;
    const lineW = 22;
    const h = 28;
    ctx.save();
    ctx.font = LEGEND_FONT;
    ctx.textBaseline = "middle";
    const stdW = Math.ceil(ctx.measureText("Standard").width);
    const worldW = Math.ceil(ctx.measureText(style.legend).width);
    const w = 14 + lineW + 7 + stdW + 16 + lineW + 7 + worldW + 14;
    const y = BOARD_Y + (BOARD_H - h) / 2;
    const midY = y + h / 2;
    let x = this.width - 20 - w;
    this.drawCard(x, y, w, h, h / 2);

    const line = (color: string, width: number, dash: number[]) => {
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.moveTo(x, midY);
      ctx.lineTo(x + lineW, midY);
      ctx.stroke();
    };
    ctx.fillStyle = "#475569";
    x += 14;
    line("#94a3b8", 2.5, [6, 2]);
    x += lineW + 7;
    ctx.fillText("Standard", x, midY + 1);
    x += stdW + 16;
    line(style.accent, 3.5, []);
    x += lineW + 7;
    ctx.fillText(style.legend, x, midY + 1);
    ctx.restore();
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.stop();
    }
  }
}
