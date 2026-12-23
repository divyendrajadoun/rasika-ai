/**
 * createEngine — Plan → DOM at time t.
 *
 * One code path for both uses (SPEC §6.1):
 *  - `assetMode: "video"`   browser preview, a <video> synced to t (scrubbable, real-time)
 *  - `assetMode: "frames"`  headless render, pre-extracted JPEG frames (frame-exact)
 */
import {
  motionOf,
  type ColorToken,
  type Motion,
  type Plan,
  type TranscriptWord,
  type VideoModeName,
} from "@rasika/schema";
import { captionAt, captionWindows, type CaptionWindow } from "./captions";
import { engineCss, fontFaceCss, fontLoadDescriptor, fontsForElements, fontsForStyle } from "./css";
import { div } from "./dom";
import {
  applyTransform,
  buildElements,
  buildEndCard,
  updateItem,
  type BuildCtx,
  type Item,
} from "./elements";
import { captionTop, faceBand, fitTitle } from "./readability";
import { createGrain } from "./grain";
import { buildSegments, modeAt, videoWrapperStyle, vstate, type Segment } from "./modes";
import { cutoutPose, updateDressing, type CutoutEl, type DressingSlot } from "./layouts";
import type { Colors } from "./patterns";
import { clamp, hexLuma } from "./toolkit";

export type AssetMode = "video" | "frames";

export interface EngineAssets {
  /** imageId → URL */
  images: Record<string, string>;
  /** video mode: the source clip */
  video?: string;
  /** frames mode: URL for 1-based frame n, and how many exist */
  frames?: { url: (n: number) => string; count: number };
  /** stock B-roll per `broll` element id: frames of the clip's window (frames mode only) */
  broll?: Record<string, { url: (n: number) => string; count: number }>;
  /**
   * the speaker matted out (RGBA PNGs, same numbering as `frames`, present only inside `cutout`
   * windows; frames mode only). Without it a cut-out is simply the plain footage.
   */
  cutout?: { url: (n: number) => string; count: number };
}

export interface EngineOptions {
  plan: Plan;
  transcript: readonly TranscriptWord[];
  assets: EngineAssets;
  assetMode: AssetMode;
  /** Where the engine TTFs live (default "fonts"). `null` = host already declared @font-face. */
  fontBaseUrl?: string | null;
  /** Draw film grain (default true). The golden test turns it off on both sides. */
  grain?: boolean;
  /** Mute the <video> in video mode (default false). */
  muted?: boolean;
}

export interface Engine {
  readonly stage: HTMLElement;
  readonly video: HTMLVideoElement | null;
  readonly duration: number;
  readonly ready: Promise<void>;
  /** Draw time t. In video mode `seek` (default true) also moves the <video> when it is paused. */
  renderFrame(t: number, opts?: { seek?: boolean }): Promise<void>;
  /** Swap the plan (and optionally transcript) without recreating the stage — for the editor. */
  setPlan(plan: Plan, transcript?: readonly TranscriptWord[]): void;
  /** Current video mode name at t. */
  modeAt(t: number): VideoModeName;
  /** The items on stage, for hit-testing / debugging. */
  items(): readonly Item[];
  dispose(): void;
}

export const STAGE_W = 1080;
export const STAGE_H = 1920;

export function createEngine(root: HTMLElement, opts: EngineOptions): Engine {
  const { assets, assetMode } = opts;
  let plan = opts.plan;
  let transcript = opts.transcript;
  const fps = plan.meta.fps;
  const palette = plan.style.palette;
  let motion: Motion = motionOf(plan.style);
  const patternClass = () =>
    `L rk-pattern${plan.style.pattern === "none" ? " none" : ""} tex-${motion.texture}`;

  // ── stage + layers ──
  const stageClass = () =>
    `rk fam-${motion.family}${hexLuma(plan.style.palette.stage) >= 0.5 ? " light" : ""}${
      plan.meta.faceless ? " faceless" : ""
    }`;
  const stage = div(stageClass());
  const style = document.createElement("style");
  const families = [...new Set([...fontsForStyle(plan.style.fonts), ...fontsForElements(plan.elements)])];
  style.textContent =
    (opts.fontBaseUrl === null ? "" : fontFaceCss(opts.fontBaseUrl ?? "fonts", families)) +
    engineCss({
      palette,
      captionSize: plan.style.captionSize,
      fonts: plan.style.fonts,
      captionStyle: plan.style.captionStyle,
      captionAccent: plan.style.captionAccent ?? "gold",
      motion,
    });
  stage.appendChild(style);

  const pattern = div(patternClass());
  const bl = div("L rk-bleed", { zIndex: "0", isolation: "isolate" });
  const vw = div("rk-vw", { zIndex: "1" });
  const fx = div("L rk-fx", { zIndex: "2" });
  // sticker cut-outs may lay a flat colour over the stage where the footage was
  const wall = div("L rk-wall", { zIndex: "1", display: "none" });
  // the framed layouts' dressing: two slots each (the outgoing layout fades as the next arrives)
  const slots: DressingSlot[] = [0, 1].map(() => ({
    back: div("rk-dz back", { zIndex: "1", display: "none" }),
    front: div("rk-dz front", { zIndex: "1", display: "none" }),
    key: "",
  }));
  // the cut-out person: over the poster text, under the captions
  const cut = div("L rk-cut", { zIndex: "2", visibility: "hidden" });
  const cutw = div("rk-cutw");
  const cuti = document.createElement("img");
  cuti.className = "rk-cuti";
  cuti.alt = "";
  cutw.appendChild(cuti);
  cut.appendChild(cutw);
  const cap = div("rk-cap", { top: `${plan.captions.y}px` });
  const capi = document.createElement("span");
  capi.className = "rk-capi";
  cap.appendChild(capi);

  let video: HTMLVideoElement | null = null;
  let img: HTMLImageElement | null = null;
  if (assetMode === "video") {
    video = document.createElement("video");
    video.className = "rk-vid";
    video.playsInline = true;
    video.preload = "auto";
    video.muted = opts.muted ?? false;
    if (assets.video) video.src = assets.video;
    vw.appendChild(video);
  } else {
    img = document.createElement("img");
    img.className = "rk-vid";
    img.alt = "";
    vw.appendChild(img);
  }

  // the material rides the footage: texture over the picture in every mode, plus the family's
  // frame (paper strata, taped border) — scaled and rounded with the wrapper
  // stock B-roll rides above the footage inside the wrapper; shown only while an element is live
  const broll = document.createElement("img");
  broll.className = "rk-vid rk-broll";
  broll.alt = "";
  const brollLb = div("rk-broll-lb");
  const mat = div(`rk-mat tex-${motion.texture}`);
  const frameEl = div("rk-frame");
  vw.append(broll, brollLb, mat, frameEl);
  const grain = createGrain(STAGE_W, STAGE_H, fps);
  stage.append(
    pattern,
    bl,
    wall,
    ...slots.map((sl) => sl.back),
    vw,
    ...slots.map((sl) => sl.front),
    fx,
    cut,
    cap,
    grain.canvas,
  );
  root.appendChild(stage);

  // ── plan-derived state ──
  let segs: Segment[] = [];
  let items: Item[] = [];
  let cw: CaptionWindow[] = [];
  let C: Colors;
  const pendingTitles = new Map<Item, Extract<Plan["elements"][number], { type: "posterText" | "counter" }>>();
  let lastCaption: CaptionWindow | undefined;
  let cutouts: CutoutEl[] = [];

  function build() {
    fx.replaceChildren();
    bl.replaceChildren();
    motion = motionOf(plan.style);
    stage.className = stageClass();
    const p = plan.style.palette;
    C = {
      mar: p.mar,
      ter: p.ter,
      gold: p.gold,
      goldd: p.goldd,
      iv: p.iv,
      stage: p.stage,
      ink: p.ink,
    } satisfies Record<ColorToken, string>;
    const fb = plan.subject.faceBox;
    segs = buildSegments(plan.videoModes, fb.w > 1 ? fb.x + fb.w / 2 : undefined);
    cutouts = plan.meta.faceless
      ? []
      : plan.elements.filter((e): e is CutoutEl => e.type === "cutout");
    const ctx: BuildCtx = {
      styleId: plan.style.id,
      C,
      stageHex: p.stage,
      images: assets.images,
      fx,
      bl,
      durationSec: plan.meta.durationSec,
      modeAt: (t) => modeAt(segs, t),
      stageDark: hexLuma(p.stage) < 0.5,
      faceless: plan.meta.faceless === true,
    };
    items = buildElements(
      plan.elements.filter((e) => e.type !== "broll" && e.type !== "cutout"),
      ctx,
    );
    pendingTitles.clear();
    lastCaption = undefined;
    // Preserve hand-placed titles in legacy plans without measured subject data.
    if (plan.subject.faceSamples?.length || plan.subject.wallLuma != null) {
      const byId = new Map(plan.elements.map(el => [el.id, el]));
      for (const item of items) {
        const el = item.elementId && byId.get(item.elementId);
        if (el && (el.type === "posterText" || el.type === "counter")) pendingTitles.set(item, el);
      }
    }
    if (plan.endCard) {
      const arch = [...segs].reverse().find((s) => s.mode === "arch");
      const t0 = plan.endCard.t0 ?? arch?.t ?? Math.max(0, plan.meta.durationSec - 2.5);
      items.push(...buildEndCard(plan.endCard, t0, ctx));
    }
    cw = plan.captions.enabled ? captionWindows(transcript, plan.style.captionStyle) : [];
    cap.style.top = `${plan.captions.y}px`;
    pattern.className = patternClass();
  }
  build();

  // ── readiness: every font + every image (SPEC §6.2). A font that fails to load rejects
  // `ready` on purpose: a headless render must stop rather than paint blank text. ──
  const ready: Promise<void> = (async () => {
    const fontsApi = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fontsApi) {
      await Promise.all(families.map((f) => fontsApi.load(fontLoadDescriptor(f))));
      await fontsApi.ready;
    }
    await Promise.all(
      [...stage.querySelectorAll("img")].map((i) =>
        i.src ? i.decode().catch(() => undefined) : Promise.resolve(),
      ),
    );
    if (video && video.src && video.readyState < 1) {
      await new Promise<void>((res) => {
        const done = () => res();
        video!.addEventListener("loadedmetadata", done, { once: true });
        video!.addEventListener("error", done, { once: true });
        setTimeout(done, 8000);
      });
    }
  })();

  // ── frame source ──
  // stop-motion styles hold the picture on a 12 fps grid (poses, not motion)
  const quant = (t: number) => (motion.easing === "steps" ? Math.floor(t * 12) / 12 : t);

  async function showBroll(t: number) {
    const live = assets.broll
      ? plan.elements.find(
          (e) => e.type === "broll" && t >= e.t0 && t < e.t1 && assets.broll![e.id] !== undefined,
        )
      : undefined;
    if (!live || live.type !== "broll") {
      broll.style.opacity = "0";
      brollLb.style.opacity = "0";
      return;
    }
    const src = assets.broll![live.id]!;
    const n = clamp(Math.round(quant(t - live.t0) * fps) + 1, 1, src.count);
    const url = src.url(n);
    if (!broll.src.endsWith(url) && broll.src !== url) {
      broll.src = url;
      try {
        await broll.decode();
      } catch {
        /* missing frame: keep the previous one */
      }
    }
    // 6-frame fade in, hard out (the next spoken beat lands on the face)
    const fade = clamp((t - live.t0) / 0.2);
    broll.style.opacity = String(fade);
    brollLb.textContent = live.label ?? "";
    brollLb.style.opacity = live.label ? String(fade) : "0";
  }

  /** The live cut-out's matte for t, decoded; undefined when there is none (or it is missing). */
  async function loadCutout(t: number): Promise<CutoutEl | undefined> {
    const src = assets.cutout;
    const live = src ? cutouts.find((e) => t >= e.t0 && t < e.t1) : undefined;
    if (!src || !live) return undefined;
    const n = clamp(Math.round(quant(t) * fps) + 1, 1, src.count);
    const url = src.url(n);
    if (cuti.src.endsWith(url) || cuti.src === url) return cutOk ? live : undefined;
    cuti.src = url;
    try {
      await cuti.decode();
      cutOk = true;
    } catch {
      // the worker had no matte for this frame: show the plain footage instead
      cutOk = false;
    }
    return cutOk ? live : undefined;
  }
  let cutOk = false;

  async function showFrame(t0: number, seek: boolean) {
    const t = quant(t0);
    await showBroll(t0);
    if (img && assets.frames) {
      const n = clamp(Math.round(t * fps) + 1, 1, assets.frames.count);
      const src = assets.frames.url(n);
      if (!img.src.endsWith(src) && img.src !== src) {
        img.src = src;
        try {
          await img.decode();
        } catch {
          /* missing frame: keep the previous one */
        }
      }
    } else if (video && seek && video.paused && video.readyState >= 1) {
      if (Math.abs(video.currentTime - t) > 0.5 / fps) {
        video.currentTime = t;
        await new Promise<void>((res) => {
          const done = () => res();
          video!.addEventListener("seeked", done, { once: true });
          setTimeout(done, 400);
        });
      }
    }
  }

  const grainOn = opts.grain ?? true;

  // paper boil: on `steps` styles the whole picture jumps ±2 px / ±0.3° per pose
  const boil = (t: number): string => {
    if (motion.easing !== "steps") return "";
    const k = Math.floor(t * 12);
    const dx = ((k * 7919) % 5) - 2;
    const dy = ((k * 104729) % 5) - 2;
    const rot = (((k * 1299709) % 7) - 3) * 0.1;
    return ` translate(${dx}px,${dy}px) rotate(${rot}deg)`;
  };

  async function renderFrame(t: number, o: { seek?: boolean } = {}) {
    await showFrame(t, o.seek ?? true);
    const v = vstate(segs, t, motion.camera);
    const vs = videoWrapperStyle(v, t, C.gold, motion.camera);
    const wrapT = vs.transform + boil(t);
    vw.style.transform = wrapT;
    vw.style.borderRadius = vs.borderRadius;
    vw.style.boxShadow = vs.boxShadow;
    if (vw.style.clipPath !== vs.clipPath) vw.style.clipPath = vs.clipPath;
    const dz = v.dz ?? [];
    slots.forEach((sl, k) => updateDressing(sl, dz[k], wrapT, v));
    // the cut-out: behind / popout ride on the wrapper; a sticker replaces the footage
    const live = await loadCutout(t);
    const sticker = live?.look === "sticker";
    vw.style.visibility = sticker ? "hidden" : "";
    for (const sl of slots) sl.back.style.visibility = sl.front.style.visibility = sticker ? "hidden" : "";
    wall.style.display = sticker && live.wall ? "" : "none";
    if (sticker && live.wall) wall.style.background = C[live.wall];
    if (live) {
      const pose = cutoutPose(live, t, { ...vs, transform: wrapT, s: v.s }, C);
      cutw.style.transform = pose.transform;
      cutw.style.borderRadius = pose.borderRadius;
      cutw.style.clipPath = pose.clipPath;
      cutw.style.overflow = pose.overflow;
      cutw.style.filter = pose.filter;
      cuti.style.transform = pose.innerTransform;
      cut.style.visibility = "visible";
    } else {
      cut.style.visibility = "hidden";
    }
    // the dot pattern drifts; textures are static backdrops
    pattern.style.transform =
      motion.texture === "none" ? `translateY(${(-t * 14) % 60}px)` : "none";
    for (const it of items) {
      updateItem(it, t, motion);
      if (t < it.t0 || t > it.t1) continue;
      const title = pendingTitles.get(it);
      if (title) {
        const node = it.el.matches(".it") ? it.el : it.el.querySelector<HTMLElement>(".it");
        // a `behind` cut-out over this title puts the head in front of it: let it overlap the face
        const behind =
          assets.cutout !== undefined &&
          cutouts.some((c) => c.look === "behind" && c.t0 < title.t1 && c.t1 > title.t0);
        if (node) fitTitle(node, title, plan, segs, motion.camera, behind);
        pendingTitles.delete(it);
      }
    }
    // captions
    const c = captionAt(cw, plan.captions, t);
    if (!c) {
      capi.style.visibility = "hidden";
    } else if (c.words) {
      const clean = plan.style.captionStyle === "clean";
      if (clean) {
        // a plain sentence: no per-word spans, so word spacing is the font's own
        if (capi.textContent !== c.txt) capi.textContent = c.txt;
        capi.className = `rk-capi clean${c.hindi ? " hi" : ""}`;
        applyTransform(capi, { o: 1 });
      } else {
        const styleCls = plan.style.captionStyle === "box" ? " box" : "";
        const html = c.words
          .map((w) => `<span class="cw${w.on ? " on" : ""}">${escapeHtml(w.txt)}</span>`)
          .join(" ");
        if (capi.innerHTML !== html) capi.innerHTML = html;
        capi.className = `rk-capi grp${styleCls}${c.hindi ? " hi" : ""}`;
        applyTransform(capi, { s: c.s, y: c.y, o: 1 });
      }
    } else {
      if (capi.textContent !== c.txt) capi.textContent = c.txt;
      capi.className = `rk-capi${c.cls ? ` ${c.cls}` : ""}${c.hindi ? " hi" : ""}`;
      applyTransform(capi, { s: c.s, y: c.y, o: 1 });
    }
    if (c && lastCaption !== c.window) {
      lastCaption = c.window;
      // Keep tall groups clear of the headline. Measure once per cue, before transforms.
      capi.style.fontSize = "";
      const face = plan.meta.faceless
        ? undefined
        : faceBand(plan.subject, segs, motion.camera, c.window.t, c.window.end);
      const hasTitle = plan.elements.some(
        el => (el.type === "posterText" || el.type === "counter") &&
          el.t0 < c.window.end && el.t1 > c.window.t,
      );
      const limit = face && hasTitle ? clamp(1620 - face.bottom - 24, 120, 300) : 300;
      if (capi.offsetHeight > limit) {
        const original = parseFloat(getComputedStyle(capi).fontSize);
        for (const fraction of [0.85, 0.7, 0.55, 0.4]) {
          capi.style.fontSize = Math.max(36, Math.floor(original * fraction)) + "px";
          if (capi.offsetHeight <= limit) break;
        }
      }
      cap.style.top = captionTop(plan.captions.y, capi.offsetHeight, face, hasTitle) + "px";
    }
    grain.draw(t, grainOn ? Math.round(plan.style.grain * 100) : 0);
  }

  return {
    stage,
    video,
    get duration() {
      return plan.meta.durationSec;
    },
    ready,
    renderFrame,
    setPlan(next, words) {
      plan = next;
      if (words) transcript = words;
      build();
    },
    modeAt: (t) => modeAt(segs, t),
    items: () => items,
    dispose() {
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      stage.remove();
    },
  };
}

/** Scale a stage root to fit a box, keeping 1080×1920 coordinates. Returns the scale. */
export function fitStage(root: HTMLElement, boxW: number, boxH: number): number {
  const s = Math.min(boxW / STAGE_W, boxH / STAGE_H);
  root.style.width = `${STAGE_W * s}px`;
  root.style.height = `${STAGE_H * s}px`;
  const stage = root.querySelector<HTMLElement>(".rk");
  if (stage) stage.style.transform = `scale(${s})`;
  return s;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
