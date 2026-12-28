import React, { useImperativeHandle, useRef } from "react";
import { ProjectedCarOverlay } from "../scene/ArenaScene";

export interface TetheredPlansHandle {
  update: (items: ProjectedCarOverlay[]) => void;
}

const MAX_SLOTS = 6; // Supports full 3v3 (3 Blue + 3 Orange)

/**
 * Crisp 12px Lucide-style vector icons per bot tactical role (rendered in team color).
 * Stored as static inner SVG markup so role icons update imperatively with 0 React re-renders.
 */
function roleIconSvg(role: string): string {
  const r = role.toLowerCase();
  let paths: string;

  if (r === "aerial") {
    // Rocket launching upward-right
    paths =
      '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/>' +
      '<path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>' +
      '<path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/>' +
      '<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>';
  } else if (r === "shot" || r === "attack") {
    // Target crosshair
    paths =
      '<circle cx="12" cy="12" r="8"/>' +
      '<line x1="22" x2="18" y1="12" y2="12"/>' +
      '<line x1="6" x2="2" y1="12" y2="12"/>' +
      '<line x1="12" x2="12" y1="6" y2="2"/>' +
      '<line x1="12" x2="12" y1="22" y2="18"/>' +
      '<circle cx="12" cy="12" r="2" fill="currentColor"/>';
  } else if (r === "save" || r === "defend" || r === "clear") {
    // Defensive shield
    paths = '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>';
  } else if (r === "shadow") {
    // Shadow-defense eye
    paths =
      '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/>' +
      '<circle cx="12" cy="12" r="3"/>';
  } else if (r === "kickoff") {
    // Explosive kickoff lightning bolt
    paths = '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" fill="currentColor" fill-opacity="0.18"/>';
  } else if (r === "boost") {
    // Boost flame
    paths =
      '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" fill="currentColor" fill-opacity="0.16"/>';
  } else if (r === "rotate") {
    // 3v3 rotation loop arrows
    paths =
      '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>' +
      '<path d="M21 3v5h-5"/>' +
      '<path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>' +
      '<path d="M8 16H3v5"/>';
  } else if (r === "recover") {
    // Counter-clockwise air / landing recovery
    paths =
      '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>' +
      '<path d="M3 3v5h5"/>';
  } else if (r === "support" || r === "pass") {
    // Curved pass / support arrow
    paths =
      '<polyline points="15 14 20 9 15 4"/>' +
      '<path d="M4 20v-7a4 4 0 0 1 4-4h12"/>';
  } else if (r === "dribble") {
    // Controlled ball carry / flick
    paths =
      '<circle cx="12" cy="12" r="9"/>' +
      '<circle cx="12" cy="12" r="3" fill="currentColor"/>';
  } else if (r === "demo") {
    // Crossed swords / demolition impact
    paths =
      '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/>' +
      '<line x1="13" x2="19" y1="19" y2="13"/>' +
      '<line x1="16" x2="20" y1="16" y2="20"/>' +
      '<polyline points="9.5 17.5 21 6 21 3 18 3 6.5 14.5"/>' +
      '<line x1="11" x2="5" y1="19" y2="13"/>' +
      '<line x1="8" x2="4" y1="16" y2="20"/>';
  } else {
    // Default directional chevron
    paths = '<polygon points="3 11 22 2 13 21 11 13 3 11"/>';
  }

  return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

/**
 * Renders razor-sharp floating plan tags tethered to up to 6 cars with thin leader lines
 * and team-colored intuitive role icons.
 * Updated imperatively inside the Three.js animation loop (0 React re-renders per frame).
 */
export const TetheredPlans = React.forwardRef<TetheredPlansHandle>((_, ref) => {
  const tagRefs = useRef<(HTMLDivElement | null)[]>([]);
  const iconRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const roleRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const driverRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const lineRefs = useRef<(SVGLineElement | null)[]>([]);
  const dotRefs = useRef<(SVGCircleElement | null)[]>([]);
  // Cache per-slot state to avoid redundant DOM writes & className mutations when hidden or unchanged
  const prevVisible = useRef<boolean[]>(Array(MAX_SLOTS).fill(false));
  const prevTeam = useRef<string[]>(Array(MAX_SLOTS).fill("blue"));
  const prevRole = useRef<string[]>(Array(MAX_SLOTS).fill(""));
  const prevDriver = useRef<string[]>(Array(MAX_SLOTS).fill(""));
  const prevCompact = useRef<boolean[]>(Array(MAX_SLOTS).fill(false));

  useImperativeHandle(ref, () => ({
    update(items: ProjectedCarOverlay[]) {
      for (let i = 0; i < MAX_SLOTS; i++) {
        const item = items[i];
        const tag = tagRefs.current[i];
        const line = lineRefs.current[i];
        const dot = dotRefs.current[i];
        if (!tag || !line || !dot) continue;

        const hasContent = item ? (item.compact ? Boolean(item.role) : Boolean(item.label || item.driver)) : false;
        const isVisible = Boolean(item && item.visible && hasContent);
        if (!isVisible) {
          if (prevVisible.current[i]) {
            prevVisible.current[i] = false;
            tag.style.opacity = "0";
            line.style.opacity = "0";
            dot.style.opacity = "0";
          }
          continue;
        }

        prevVisible.current[i] = true;
        const iconEl = iconRefs.current[i];
        const roleEl = roleRefs.current[i];
        const labelEl = labelRefs.current[i];

        if (prevTeam.current[i] !== item.team || prevCompact.current[i] !== item.compact) {
          prevTeam.current[i] = item.team;
          prevCompact.current[i] = item.compact;
          const stroke = item.team === "blue" ? "#0066ff" : "#ff5a00";
          tag.className = `tether-tag ${item.team}${item.compact ? " compact" : ""}`;
          if (iconEl) iconEl.className = `tether-icon ${item.team}`;
          if (roleEl) roleEl.className = `tether-role ${item.team}`;
          line.setAttribute("stroke", stroke);
          dot.setAttribute("fill", stroke);
        }

        if (prevRole.current[i] !== item.role) {
          prevRole.current[i] = item.role;
          if (iconEl) iconEl.innerHTML = roleIconSvg(item.role);
          if (roleEl) roleEl.textContent = item.role;
        }

        const driverEl = driverRefs.current[i];
        if (driverEl && prevDriver.current[i] !== item.driver) {
          prevDriver.current[i] = item.driver;
          driverEl.textContent = item.driver;
        }

        const op = item.opacity.toFixed(2);
        tag.style.opacity = op;
        tag.style.transform = `translate3d(${item.tagX.toFixed(1)}px, ${item.tagY.toFixed(1)}px, 0) translate(-50%, -50%)`;

        if (!item.compact && labelEl && labelEl.textContent !== item.label) {
          labelEl.textContent = item.label;
        }

        const cx = item.carX.toFixed(1);
        const cy = item.carY.toFixed(1);
        line.setAttribute("x1", cx);
        line.setAttribute("y1", cy);
        line.setAttribute("x2", item.tagX.toFixed(1));
        line.setAttribute("y2", (item.tagY + (item.compact ? 9 : 11)).toFixed(1));
        line.style.opacity = (item.opacity * 0.72).toFixed(2);

        dot.setAttribute("cx", cx);
        dot.setAttribute("cy", cy);
        dot.style.opacity = op;
      }
    },
  }));

  const slots = Array.from({ length: MAX_SLOTS }, (_, i) => i);

  return (
    <div className="tether-layer">
      <svg className="tether-svg">
        {slots.map((i) => (
          <React.Fragment key={i}>
            <line
              ref={(el) => {
                lineRefs.current[i] = el;
              }}
              stroke="#0066ff"
              strokeWidth="1.2"
              strokeDasharray="3 2.5"
              style={{ opacity: 0 }}
            />
            <circle
              ref={(el) => {
                dotRefs.current[i] = el;
              }}
              r="2.6"
              fill="#0066ff"
              stroke="#ffffff"
              strokeWidth="1.3"
              style={{ opacity: 0 }}
            />
          </React.Fragment>
        ))}
      </svg>

      {slots.map((i) => (
        <div
          key={i}
          ref={(el) => {
            tagRefs.current[i] = el;
          }}
          className="tether-tag blue"
          style={{ opacity: 0 }}
        >
          <span
            ref={(el) => {
              iconRefs.current[i] = el;
            }}
            className="tether-icon blue"
          />
          <span
            ref={(el) => {
              roleRefs.current[i] = el;
            }}
            className="tether-role blue"
          />
          <span
            ref={(el) => {
              driverRefs.current[i] = el;
            }}
            className="tether-driver"
          />
          <span
            ref={(el) => {
              labelRefs.current[i] = el;
            }}
            className="tether-label"
          />
        </div>
      ))}
    </div>
  );
});
