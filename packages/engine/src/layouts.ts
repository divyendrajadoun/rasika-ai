/**
 * Window dressing for the framed layouts (split · taped · torn · panel · polaroid) and the
 * speaker cut-out layer.
 *
 * A dressing is a pair of 1080×1920 boxes that carry exactly the video wrapper's transform: the
 * `back` sits under the footage (paper, a white border, a hard shadow), the `front` over it
 * (tape, an ink border, the divider, the caption strip). Sizes are in the footage's own px, so
 * they scale with the window. Everything is a pure function of the layout and time.
 */
import type { ColorToken, PlanElement } from "@rasika/schema";
import { esc } from "./dom";
import { windowClip, type Dressing, type ModeState } from "./modes";
import { E, clamp, prog } from "./toolkit";

/** How far the torn layout's paper box reaches past the window on every side (css.ts matches). */
export const PAPER_BLEED = 40;

export interface DressingSlot {
  back: HTMLElement;
  front: HTMLElement;
  key: string;
}

/** Inner HTML of a layout's two boxes. */
export function dressingHtml(d: Dressing): { back: string; front: string } {
  switch (d.mode) {
    case "split":
      return { back: "", front: `<div class="dv-rule" style="left:${d.il - 6}px"></div>` };
    case "taped":
      return {
        back: `<div class="pc"></div>`,
        front: `<div class="tape" style="left:-96px;top:-34px;transform:rotate(-36deg)"></div><div class="tape" style="right:-96px;top:-34px;transform:rotate(34deg)"></div>`,
      };
    case "torn":
      return { back: `<div class="paper-sh"><div class="paper"></div></div>`, front: "" };
    case "panel":
      return { back: `<div class="ink-sh"></div>`, front: `<div class="ink"></div>` };
    case "polaroid":
      return {
        back: `<div class="pol"></div>`,
        front: d.label ? `<div class="pol-lb">${esc(d.label)}</div>` : "",
      };
    default:
      return { back: "", front: "" };
  }
}

/** Show dressing `d` in `slot` with the wrapper's transform (hidden when d is undefined). */
export function updateDressing(
  slot: DressingSlot,
  d: Dressing | undefined,
  transform: string,
  v: ModeState,
): void {
  if (!d) {
    if (slot.key) {
      slot.back.style.display = slot.front.style.display = "none";
      slot.key = "";
    }
    return;
  }
  const key = `${d.mode}|${d.label ?? ""}|${d.il}`;
  if (slot.key !== key) {
    const html = dressingHtml(d);
    slot.back.className = `rk-dz back m-${d.mode}`;
    slot.front.className = `rk-dz front m-${d.mode}`;
    slot.back.innerHTML = html.back;
    slot.front.innerHTML = html.front;
    slot.back.style.display = slot.front.style.display = "";
    slot.key = key;
  }
  for (const el of [slot.back, slot.front]) {
    el.style.transform = transform;
    el.style.opacity = String(clamp(d.o));
  }
  if (d.mode === "torn") {
    // the paper margin follows the window's own (interpolated) rip
    const paper = slot.back.querySelector<HTMLElement>(".paper");
    if (paper) paper.style.clipPath = windowClip(v, 22, 2, PAPER_BLEED);
  }
}

// ───────── the speaker cut-out (Robust Video Matting frames from the worker) ─────────

export type CutoutEl = Extract<PlanElement, { type: "cutout" }>;

export interface CutoutPose {
  transform: string;
  borderRadius: string;
  clipPath: string;
  /** behind clips to the window like the footage; popout and sticker spill over it */
  overflow: "hidden" | "visible";
  filter: string;
  /** on the matte itself, about the window's bottom centre */
  innerTransform: string;
}

export const CUTOUT_DEFAULTS = {
  sticker: { x: 540, y: 1060, scale: 0.62, tilt: -5 },
  popout: { x: 0, y: 0, scale: 1.25 },
} as const;

/** The outline of a sticker: four hard offsets (they compound into a solid ring) and a soft drop. */
export function stickerFilter(color: string, scale: number): string {
  const n = (10 / scale).toFixed(2);
  const sh = (18 / scale).toFixed(2);
  const bl = (26 / scale).toFixed(2);
  return (
    `drop-shadow(${n}px 0 0 ${color}) drop-shadow(-${n}px 0 0 ${color}) ` +
    `drop-shadow(0 ${n}px 0 ${color}) drop-shadow(0 -${n}px 0 ${color}) ` +
    `drop-shadow(0 ${sh}px ${bl}px rgba(0,0,0,.38))`
  );
}

/**
 * How a cut-out sits at time t: the container's transform, clip and filter. `wrapper` is the
 * video wrapper's own transform / radius / clip at t (behind and popout ride on it).
 */
export function cutoutPose(
  el: CutoutEl,
  t: number,
  wrapper: { transform: string; borderRadius: string; clipPath: string; s: number },
  colors: Record<ColorToken, string>,
): CutoutPose {
  const a = t - el.t0;
  const left = el.t1 - t;
  if (el.look === "behind") {
    // exactly over the person in the footage: the text between them reads as behind the head
    return {
      transform: wrapper.transform,
      borderRadius: wrapper.borderRadius,
      clipPath: wrapper.clipPath,
      overflow: "hidden",
      filter: "none",
      innerTransform: "none",
    };
  }
  if (el.look === "popout") {
    // the person grows out of the window from its bottom edge, unclipped, over the frame
    const k = el.scale ?? CUTOUT_DEFAULTS.popout.scale;
    const grow = prog(a, 0, 0.35, E.outBack) * (1 - prog(left, 0.25, 0, E.inCubic));
    const g = 1 + (k - 1) * grow;
    const dx = ((el.x ?? 0) * grow) / Math.max(0.1, wrapper.s);
    const dy = ((el.y ?? 0) * grow) / Math.max(0.1, wrapper.s);
    return {
      transform: wrapper.transform,
      borderRadius: "0",
      clipPath: "none",
      overflow: "visible",
      filter: "drop-shadow(0 24px 40px rgba(0,0,0,.4))",
      innerTransform: `translate(${dx}px,${dy}px) scale(${g})`,
    };
  }
  // sticker: the footage is gone; the person is a white-edged sticker slapped on the stage
  const d = CUTOUT_DEFAULTS.sticker;
  const s = el.scale ?? d.scale;
  const pop = 0.55 + 0.45 * prog(a, 0, 0.3, E.outBack);
  const out = prog(left, 0.15, 0, E.inCubic);
  const color = el.outline ? colors[el.outline] : "#ffffff";
  return {
    transform: `translate(${(el.x ?? d.x) - 540}px,${(el.y ?? d.y) - 960}px) rotate(${el.tilt ?? d.tilt}deg) scale(${s * pop * (1 - out)})`,
    borderRadius: "0",
    clipPath: "none",
    overflow: "visible",
    filter: stickerFilter(color, s),
    innerTransform: "none",
  };
}
