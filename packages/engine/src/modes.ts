/**
 * Video modes — `M` / `SEG` / `vstate` from the reference composition.
 * full | zoom | card | pip | arch, plus the framed layouts split | taped | torn | panel | polaroid.
 * 0.5 s outExpo between modes, 0.6 s inOutCubic into/out of zoom.
 */
import type { CameraKind, VideoMode, VideoModeName } from "@rasika/schema";
import { E, clamp, lerp, prog, type Easing } from "./toolkit";

export interface ModeState {
  s: number;
  x: number;
  y: number;
  /** corner radius (px) */
  r: number;
  /** frame factor 0..1 — gold border + shadow + no breathing */
  f: number;
  /** arch factor 0..1 — top corners become a half-circle */
  ar: number;
  /** rotation (deg) about the stage centre — the tilted layouts */
  rot?: number;
  /** clip insets of the window, in the footage's own px (top / right / bottom / left) */
  it?: number;
  ir?: number;
  ib?: number;
  il?: number;
  /** torn-edge factor 0..1 — the clipped edges rip */
  jag?: number;
  /** dressing factor 0..1 — the layout's own frame (tape, ink, paper) replaces the gold ring */
  d?: number;
  /** start time of the segment this state belongs to (for the push camera) */
  seg0?: number;
  /** the dressings on screen at this instant (two while one layout hands over to the next) */
  dz?: Dressing[];
}

/** A framed layout's window dressing at one instant: which layout, how opaque, its caption. */
export interface Dressing {
  mode: VideoModeName;
  o: number;
  label?: string;
  /** the window's left inset (split: where the divider sits) */
  il: number;
}

export const MODES: Record<Exclude<VideoModeName, "zoom">, ModeState> = {
  full: { s: 1, x: 0, y: 0, r: 0, f: 0, ar: 0 },
  card: { s: 0.56, x: 0, y: 275, r: 90, f: 1, ar: 0 },
  pip: { s: 0.34, x: 318, y: 560, r: 150, f: 1, ar: 0 },
  arch: { s: 0.6, x: 0, y: 150, r: 40, f: 1, ar: 1 },
  // the speaker's face-centred strip on the right half; the left half is the stage
  split: { s: 1, x: 270, y: 0, r: 0, f: 1, ar: 0, il: 270, ir: 270, d: 1 },
  // a photo card held by tape, lower right, tilted clockwise
  taped: { s: 0.6, x: 150, y: 250, r: 8, f: 1, ar: 0, rot: 3.5, d: 1 },
  // a wide strip of the middle of the frame with ripped top and bottom edges
  torn: { s: 0.86, x: 0, y: 250, r: 0, f: 1, ar: 0, rot: -2, it: 330, ib: 330, jag: 1, d: 1 },
  // a comic panel, lower left, thick ink border and a hard shadow
  panel: { s: 0.62, x: -165, y: 215, r: 0, f: 1, ar: 0, rot: -2.5, d: 1 },
  // an instant photo with its white border and caption strip, tilted anticlockwise
  polaroid: { s: 0.52, x: 120, y: 120, r: 0, f: 1, ar: 0, rot: -4, d: 1 },
};

/** Layouts that bring their own window dressing (drawn by the engine around the window). */
export const DRESSED = new Set<VideoModeName>(["split", "taped", "torn", "panel", "polaroid"]);

export const DEFAULT_ZOOM_SCALE = 2.1;

/** zoom on point (px,py): x=(540−px)·s, y=(960−py)·s */
export function zoomState(point: { x: number; y: number }, scale = DEFAULT_ZOOM_SCALE): ModeState {
  return { s: scale, x: (540 - point.x) * scale, y: (960 - point.y) * scale, r: 0, f: 0, ar: 0 };
}

/** split: a 540 px strip of the footage centred on the face, shown on the stage's right half. */
export function splitState(faceX = 540): ModeState {
  const il = clamp(Math.round(faceX - 270), 0, 540);
  return { ...MODES.split, x: 810 - (il + 270), il, ir: 540 - il };
}

export interface Segment {
  t: number;
  mode: VideoModeName;
  state: ModeState;
  label?: string;
}

/** `focusX`: the face centre (stage px) the split strip follows. */
export function buildSegments(modes: readonly VideoMode[], focusX?: number): Segment[] {
  return [...modes]
    .sort((a, b) => a.t - b.t)
    .map((m) => ({
      t: m.t,
      mode: m.mode,
      label: m.label,
      state:
        m.mode === "zoom"
          ? zoomState(m.zoomPoint ?? { x: 540, y: 960 }, m.zoomScale ?? DEFAULT_ZOOM_SCALE)
          : m.mode === "split"
            ? splitState(focusX)
            : MODES[m.mode],
    }));
}

export function modeAt(segs: readonly Segment[], t: number): VideoModeName {
  let m: VideoModeName = "full";
  for (const s of segs) if (t >= s.t) m = s.mode;
  return m;
}

/** How long a mode change takes per camera style (zoom moves are a touch slower). */
export function cameraMove(camera: CameraKind, zoom: boolean): { dur: number; ease: Easing } {
  switch (camera) {
    case "cut":
      return { dur: 0.034, ease: E.linear };
    case "whip":
      return { dur: zoom ? 0.3 : 0.22, ease: E.inOutQuint };
    case "still":
      return { dur: zoom ? 0.7 : 0.6, ease: E.inOutCubic };
    case "push":
      return { dur: 0.034, ease: E.linear };
    default:
      return { dur: zoom ? 0.6 : 0.5, ease: zoom ? E.inOutCubic : E.outExpo };
  }
}

function dressingOf(seg: Segment, o: number): Dressing[] {
  return DRESSED.has(seg.mode) && o > 0.001
    ? [{ mode: seg.mode, o, label: seg.label, il: seg.state.il ?? 0 }]
    : [];
}

/** Interpolated video transform at time t (identical maths to the reference `vstate`). */
export function vstate(
  segs: readonly Segment[],
  t: number,
  camera: CameraKind = "glide",
): ModeState {
  let i = 0;
  for (let k = 0; k < segs.length; k++) if (t >= segs[k]!.t) i = k;
  const cur = segs[i]!;
  if (i === 0) return { ...cur.state, seg0: cur.t, dz: dressingOf(cur, 1) };
  const prev = segs[i - 1]!;
  const z = cur.mode === "zoom" || prev.mode === "zoom";
  const mv = cameraMove(camera, z);
  const p = prog(t, cur.t, cur.t + mv.dur, mv.ease);
  const a = prev.state;
  const b = cur.state;
  const out: ModeState = {
    s: lerp(a.s, b.s, p),
    x: lerp(a.x, b.x, p),
    y: lerp(a.y, b.y, p),
    r: lerp(a.r, b.r, p),
    f: lerp(a.f, b.f, p),
    ar: lerp(a.ar, b.ar, p),
    seg0: cur.t,
    // the outgoing dressing fades as the incoming one arrives (a cross-fade, not a pop)
    dz: [...dressingOf(prev, 1 - p), ...dressingOf(cur, p)],
  };
  // the classic five never carry these: their states stay byte-identical to the reference
  for (const k of ["rot", "it", "ir", "ib", "il", "jag", "d"] as const) {
    if (a[k] !== undefined || b[k] !== undefined) out[k] = lerp(a[k] ?? 0, b[k] ?? 0, p);
  }
  return out;
}

/** Deterministic 0..1 noise per edge point (the same rip on every frame). */
function rip(i: number, seed: number): number {
  const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * The window's clip in the footage's own px: an inset rectangle, its edges ripped by `jag`
 * (each edge point steps inwards by up to 26 px). `grow` widens the shape (the paper margin
 * behind a torn window) and `shift` moves it into a box that bleeds past the window.
 * "none" when nothing is clipped.
 */
export function windowClip(v: ModeState, grow = 0, seed = 1, shift = 0): string {
  const it = (v.it ?? 0) - grow;
  const ir = (v.ir ?? 0) - grow;
  const ib = (v.ib ?? 0) - grow;
  const il = (v.il ?? 0) - grow;
  const jag = v.jag ?? 0;
  if (grow === 0 && it + ir + ib + il < 0.5 && jag < 0.01) return "none";
  if (grow === 0 && jag < 0.01) return `inset(${it}px ${ir}px ${ib}px ${il}px)`;
  // `shift`: the clipped box starts `shift` px before the footage's own origin (a bleed)
  const x0 = il + shift;
  const x1 = 1080 - ir + shift;
  const y0 = it + shift;
  const y1 = 1920 - ib + shift;
  const amp = 26 * jag;
  const pts: string[] = [];
  const n = 27;
  // top and bottom edges rip (the paper was torn across); the sides keep a gentle wobble
  for (let k = 0; k <= n; k++) pts.push(`${lerp(x0, x1, k / n)}px ${y0 + amp * rip(k, seed)}px`);
  for (let k = 1; k < 8; k++) pts.push(`${x1 - amp * 0.25 * rip(k + 40, seed)}px ${lerp(y0, y1, k / 8)}px`);
  for (let k = n; k >= 0; k--) pts.push(`${lerp(x0, x1, k / n)}px ${y1 - amp * rip(k + 80, seed)}px`);
  for (let k = 7; k >= 1; k--) pts.push(`${x0 + amp * 0.25 * rip(k + 120, seed)}px ${lerp(y0, y1, k / 8)}px`);
  return `polygon(${pts.join(",")})`;
}

/** Style strings for the video wrapper at state v and time t (breathing only when unframed). */
export function videoWrapperStyle(
  v: ModeState,
  t: number,
  gold: string,
  camera: CameraKind = "glide",
): { transform: string; borderRadius: string; boxShadow: string; clipPath: string } {
  const still = camera === "still" || camera === "cut" || camera === "push";
  // push: every unframed shot slowly pushes in (motion on every frame, never a static hold)
  const push =
    camera === "push" ? 1 + 0.07 * Math.min(1, (t - (v.seg0 ?? 0)) / 7) * (1 - v.f) : 1;
  const breathe = (still ? 1 : 1 + 0.012 * Math.sin(t * 0.45) * (1 - v.f)) * push;
  const rt = lerp(v.r, 540, v.ar);
  // the dressed layouts swap the gold ring and soft shadow for their own frame (tape, ink, paper)
  const plain = 1 - (v.d ?? 0);
  const ring = v.f * plain;
  const rot = v.rot ?? 0;
  return {
    transform: `translate(${v.x}px,${v.y}px)${Math.abs(rot) > 1e-4 ? ` rotate(${rot}deg)` : ""} scale(${v.s * breathe})`,
    borderRadius: `${rt}px ${rt}px ${v.r}px ${v.r}px / ${rt}px ${rt}px ${v.r}px ${v.r}px`,
    boxShadow:
      v.f > 0.01
        ? `0 0 0 ${(10 / v.s) * ring}px ${hexToRgba(gold, ring)}, 0 60px 120px rgba(0,0,0,${0.55 * v.f * plain})`
        : "none",
    clipPath: windowClip(v),
  };
}

function hexToRgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
