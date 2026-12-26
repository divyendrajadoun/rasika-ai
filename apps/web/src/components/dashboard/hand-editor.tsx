"use client";

/**
 * "Edit by hand": the reel drawn live by the engine over the take. Its graphics can be moved by drag,
 * resized by the corner handle or a two-finger pinch, retyped, re-photographed, re-bordered, retimed
 * (on the timeline or with the start / end controls), given their own in / out animation, deleted,
 * and new photos added at any moment — one graphic at a time or several together. Nothing renders
 * until Save; then the server applies the changes to the saved plan (lib/hand-edit.ts) and the
 * worker renders the new version.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Plan, type TranscriptWord } from "@rasika/schema";
import type { Engine } from "@rasika/engine";
import { saveHandEdit } from "@/app/dashboard/actions";
import { safeAction } from "@/lib/safe-action";
import {
  ADDED_ID,
  MIN_SHOW,
  type HandPatch,
  isHandEditable,
  newPhotoCard,
  photoSlots,
  textFields,
} from "@/lib/hand-edit";
import { readImageSize } from "@/lib/media/probe-client";
import { eachLimit, shrinkPhoto } from "@/lib/media/shrink-photo";
import { uploadSmall } from "@/lib/upload/multipart-client";
import { ACCEPTED_IMAGE } from "@/lib/upload/plan";

type Nudge = { x: number; y: number; scale: number };
type AnimIn = "style" | "fade" | "pop" | "slide" | "zoom" | "cut";
type AnimOut = "style" | "fade" | "slide" | "shrink" | "cut";
type HandAnim = { in: AnimIn; out: AnimOut };
type El = Record<string, unknown> & {
  id: string;
  type: string;
  t0: number;
  t1: number;
  nudge?: Nudge;
  handAnim?: HandAnim;
};
type Pt = { x: number; y: number };
type Pic = { id: string; url: string; label: string; width?: number; height?: number };
type Gesture =
  | { mode: "move"; ids: string[]; sx: number; sy: number; n0: Record<string, Nudge>; live?: Record<string, Nudge> }
  | {
      mode: "scale" | "pinch";
      ids: string[];
      c: Pt;
      d0: number;
      centers: Record<string, Pt>;
      n0: Record<string, Nudge>;
      live?: Record<string, Nudge>;
    };
type Drag = { id: string; part: "move" | "start" | "end"; x0: number; t0: number; t1: number; w: number };

const PLAIN: Nudge = { x: 0, y: 0, scale: 1 };
const STYLE_ANIM: HandAnim = { in: "style", out: "style" };
const IN_CHOICES: Array<[AnimIn, string]> = [
  ["style", "Style"],
  ["fade", "Fade"],
  ["pop", "Pop"],
  ["slide", "Slide up"],
  ["zoom", "Zoom"],
  ["cut", "Cut"],
];
const OUT_CHOICES: Array<[AnimOut, string]> = [
  ["style", "Style"],
  ["fade", "Fade"],
  ["slide", "Slide down"],
  ["shrink", "Shrink"],
  ["cut", "Cut"],
];
const SHOW_FOR = [2, 3, 5, 8];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const sec = (t: number) => `${(Math.round(t * 10) / 10).toFixed(1)}s`;
const round2 = (t: number) => Math.round(t * 100) / 100;

function label(el: El): string {
  const words = textFields(el)
    .map((f) => f.value)
    .join(" ")
    .trim();
  if (words) return words;
  if (photoSlots(el).length) return "Photo";
  return el.type.replace(/([A-Z])/g, " $1").toLowerCase();
}

/** timeline rows: each graphic in the first row where it does not overlap the one before */
function lanes(list: El[]): Map<string, number> {
  const ends: number[] = [];
  const out = new Map<string, number>();
  for (const e of list) {
    let i = ends.findIndex((end) => end <= e.t0 + 0.01);
    if (i < 0) i = ends.push(0) - 1;
    ends[i] = e.t1;
    out.set(e.id, i);
  }
  return out;
}

export function HandEditor({
  projectId,
  title,
  version,
  plan,
  words,
  video,
  images,
}: {
  projectId: string;
  title: string;
  version: number;
  plan: Record<string, unknown>;
  words: TranscriptWord[];
  video?: string;
  images: Pic[];
}) {
  const router = useRouter();
  const original = useMemo(() => plan.elements as El[], [plan]);
  const duration = Number((plan.meta as { durationSec?: number } | undefined)?.durationSec) || 0;
  const [els, setEls] = useState<El[]>(original);
  const [hist, setHist] = useState<El[][]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [multi, setMulti] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pics, setPics] = useState<Pic[]>(images);
  const [uploading, setUploading] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [saving, startSave] = useTransition();

  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const extraBoxes = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const k = useRef(1);
  const now = useRef(0);
  const elsRef = useRef(els);
  const selRef = useRef(sel);
  const gesture = useRef<Gesture | null>(null);
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  /** the engine reads photos from this record on every build, so new uploads show at once */
  const imageMap = useRef<Record<string, string>>(Object.fromEntries(images.map((i) => [i.id, i.url])));
  /** a reel without a take to play (script reels): the editor keeps its own clock */
  const clockPlaying = useRef(false);
  /** "Preview" plays one graphic and stops just after it */
  const stopAt = useRef<number | null>(null);
  const nudgeFn = useRef<((el: HTMLElement, n: Nudge) => void) | null>(null);
  elsRef.current = els;
  selRef.current = sel;

  const primary = sel[sel.length - 1] ?? "";
  const selected = els.find((e) => e.id === primary);
  const chosen = els.filter((e) => sel.includes(e.id));
  const moments = useMemo(
    () =>
      els
        .filter(isHandEditable)
        .slice()
        .sort((a, b) => a.t0 - b.t0),
    [els],
  );
  const laneOf = useMemo(() => lanes(moments), [moments]);
  const laneCount = Math.max(1, ...[...laneOf.values()].map((v) => v + 1));
  const dirty = els !== original;

  // ── the engine: mounted once, re-planned on every committed change ──
  useEffect(() => {
    let disposed = false;
    let frame = 0;
    let resize: ResizeObserver | undefined;
    void import("@rasika/engine").then(async ({ createEngine, applyNudge }) => {
      const node = host.current;
      if (!node || disposed) return;
      nudgeFn.current = applyNudge;
      let e: Engine;
      try {
        e = createEngine(node, {
          plan: Plan.parse({ ...plan, elements: elsRef.current }),
          transcript: words,
          assets: { images: imageMap.current, video },
          assetMode: "video",
          grain: false,
          fontBaseUrl: "/engine/fonts",
        });
      } catch {
        setError("This reel could not be opened in the editor.");
        return;
      }
      engine.current = e;
      e.stage.style.transformOrigin = "0 0";
      const fit = () => {
        k.current = node.clientWidth / 1080;
        e.stage.style.transform = `scale(${k.current})`;
      };
      resize = new ResizeObserver(fit);
      resize.observe(node);
      fit();
      const v = e.video;
      if (v) v.onended = () => setPlaying(false);
      await e.ready.catch(() => undefined);
      if (disposed) return;
      await e.renderFrame(0);
      setReady(true);
      let last = 0;
      let clock = performance.now();
      const tick = (ms: number) => {
        if (disposed) return;
        const playingNow = v && v.src ? !v.paused : clockPlaying.current;
        if (playingNow) {
          now.current = v && v.src ? v.currentTime : Math.min(duration, now.current + (ms - clock) / 1000);
          const end = stopAt.current;
          if ((!(v && v.src) && now.current >= duration) || (end !== null && now.current >= end)) {
            stopAt.current = null;
            v?.pause();
            clockPlaying.current = false;
            setPlaying(false);
          }
          void e.renderFrame(now.current, { seek: false });
          if (ms - last > 120) {
            last = ms;
            setT(now.current);
          }
        }
        clock = ms;
        drawBox();
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize?.disconnect();
      engine.current?.dispose();
      engine.current = null;
    };
    // mounted once: later changes go through setPlan below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const e = engine.current;
    if (!e || !ready) return;
    let next: Plan;
    try {
      next = Plan.parse({ ...plan, elements: els });
    } catch {
      return; // mid-typing (an empty line): keep the last good picture
    }
    e.setPlan(next);
    void e.renderFrame(now.current, { seek: false });
  }, [els, plan, ready]);

  useEffect(() => {
    if (!dirty && !uploading) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, uploading]);

  // ── geometry ──
  function visibleItems(id: string) {
    const e = engine.current;
    if (!e) return [];
    return e
      .items()
      .filter((it) => it.elementId === id && now.current >= it.t0 && now.current < it.t1)
      .filter((it) => {
        const cs = getComputedStyle(it.el);
        return cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0.05;
      });
  }

  /** what the graphic covers on screen: its drawn parts, not a full-stage wrapper */
  function visualRect(el: HTMLElement): DOMRect | null {
    const stageArea = 1080 * 1920 * k.current * k.current;
    let l = Infinity,
      tp = Infinity,
      r = -Infinity,
      b = -Infinity;
    const add = (n: Element) => {
      const rc = n.getBoundingClientRect();
      if (rc.width < 2 || rc.height < 2 || rc.width * rc.height > 0.85 * stageArea) return;
      l = Math.min(l, rc.left);
      tp = Math.min(tp, rc.top);
      r = Math.max(r, rc.right);
      b = Math.max(b, rc.bottom);
    };
    // the innermost parts (words, photos, shapes): line boxes and wrappers are wider than what shows
    el.querySelectorAll("*").forEach((n) => {
      if (n.childElementCount === 0 || n.tagName === "IMG" || n.tagName === "svg") add(n);
    });
    if (l === Infinity) add(el);
    return l === Infinity ? null : new DOMRect(l, tp, r - l, b - tp);
  }

  function rectOf(id: string): DOMRect | null {
    const rects = visibleItems(id)
      .map((it) => visualRect(it.el))
      .filter((x): x is DOMRect => !!x);
    if (!rects.length) return null;
    const l = Math.min(...rects.map((x) => x.left)),
      tp = Math.min(...rects.map((x) => x.top)),
      r = Math.max(...rects.map((x) => x.right)),
      b = Math.max(...rects.map((x) => x.bottom));
    return new DOMRect(l, tp, r - l, b - tp);
  }

  const centre = (r: DOMRect): Pt => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

  /** the gold box (with the resize dot) on the last-picked graphic, plain boxes on the others */
  function drawBox() {
    const b = box.current,
      ov = overlay.current,
      extra = extraBoxes.current;
    if (!b || !ov || !extra) return;
    const o = ov.getBoundingClientRect();
    const place = (node: HTMLElement, r: DOMRect) => {
      // kept inside the picture so the resize dot can always be reached
      const x0 = clamp(r.left - o.left - 6, 2, o.width - 30),
        y0 = clamp(r.top - o.top - 6, 2, o.height - 30),
        x1 = clamp(r.right - o.left + 6, x0 + 24, o.width - 16),
        y1 = clamp(r.bottom - o.top + 6, y0 + 24, o.height - 16);
      Object.assign(node.style, { display: "block", left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
    };
    const ids = selRef.current;
    const main = ids[ids.length - 1];
    const r = main ? rectOf(main) : null;
    if (r) place(b, r);
    else b.style.display = "none";
    const others = ids.slice(0, -1);
    while (extra.childElementCount < others.length) {
      const d = document.createElement("div");
      d.className = "pointer-events-none absolute rounded-md border-2 border-dashed border-amber-200/80";
      extra.appendChild(d);
    }
    [...extra.children].forEach((node, i) => {
      const id = others[i];
      const rr = id ? rectOf(id) : null;
      if (rr) place(node as HTMLElement, rr);
      else (node as HTMLElement).style.display = "none";
    });
  }

  function pick(x: number, y: number): string {
    const e = engine.current;
    if (!e) return "";
    const ids = [...new Set(e.items().map((it) => it.elementId).filter((id): id is string => !!id))];
    let best = "",
      area = Infinity;
    for (const id of ids) {
      const el = elsRef.current.find((x) => x.id === id);
      if (!el || !isHandEditable(el)) continue;
      const r = rectOf(id);
      if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && r.width * r.height < area) {
        best = id;
        area = r.width * r.height;
      }
    }
    return best;
  }

  const nudgeOf = (id: string): Nudge => ({ ...PLAIN, ...(elsRef.current.find((e) => e.id === id)?.nudge ?? {}) });
  const nudges = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, nudgeOf(id)]));

  /** the nudge that resizes to `s` while the graphic's middle `c` (screen px) stays put */
  function scaled(id: string, n0: Nudge, s: number, c: Pt): Nudge {
    const it = visibleItems(id)[0];
    const ov = overlay.current;
    if (!it || !ov) return { ...n0, scale: s };
    const o = ov.getBoundingClientRect();
    let ox = 0,
      oy = 0,
      n: HTMLElement | null = it.el;
    while (n && n !== engine.current?.stage) {
      ox += n.offsetLeft;
      oy += n.offsetTop;
      n = n.offsetParent as HTMLElement | null;
    }
    const O = { x: ox + it.el.offsetWidth / 2, y: oy + it.el.offsetHeight / 2 };
    const p = { x: (c.x - o.left) / k.current, y: (c.y - o.top) / k.current };
    const q = { x: (p.x - O.x - n0.x) / n0.scale, y: (p.y - O.y - n0.y) / n0.scale };
    return {
      x: clamp(n0.x + (n0.scale - s) * q.x, -1080, 1080),
      y: clamp(n0.y + (n0.scale - s) * q.y, -1920, 1920),
      scale: s,
    };
  }

  function showLive(live: Record<string, Nudge>) {
    const items = engine.current?.items() ?? [];
    for (const [id, n] of Object.entries(live))
      for (const it of items) if (it.elementId === id) nudgeFn.current?.(it.el, n);
    drawBox();
  }

  // ── changes ──
  function commit(next: El[]) {
    setHist((h) => [...h.slice(-49), elsRef.current]);
    setEls(next);
    setError("");
  }
  /** change every graphic in `ids` (one undo step) */
  const patchAll = (ids: string[], f: (e: El) => El) =>
    commit(elsRef.current.map((e) => (ids.includes(e.id) ? f(e) : e)));
  const patch = (id: string, f: (e: El) => El) => patchAll([id], f);
  const withNudge = (e: El, n: Nudge): El => {
    const { nudge: _drop, ...rest } = e;
    void _drop;
    const plain = Math.abs(n.x) < 0.5 && Math.abs(n.y) < 0.5 && Math.abs(n.scale - 1) < 0.005;
    return plain
      ? (rest as El)
      : { ...rest, nudge: { x: Math.round(n.x), y: Math.round(n.y), scale: Math.round(n.scale * 1000) / 1000 } };
  };
  const withTiming = (e: El, t0: number, t1: number): El => {
    const a = clamp(round2(t0), 0, Math.max(0, duration - MIN_SHOW));
    const b = clamp(round2(t1), a + MIN_SHOW, duration);
    return { ...e, t0: a, t1: b };
  };
  const withAnim = (e: El, part: "in" | "out", v: string): El => {
    const next = { ...STYLE_ANIM, ...(e.handAnim ?? {}), [part]: v } as HandAnim;
    const { handAnim: _drop, ...rest } = e;
    void _drop;
    return next.in === "style" && next.out === "style" ? (rest as El) : { ...rest, handAnim: next };
  };
  function resizeBy(f: number) {
    const live: Record<string, Nudge> = {};
    for (const id of sel) {
      const r = rectOf(id);
      const n0 = nudgeOf(id);
      const s = clamp(n0.scale * f, 0.3, 3);
      live[id] = r ? scaled(id, n0, s, centre(r)) : { ...n0, scale: s };
    }
    patchAll(sel, (e) => withNudge(e, live[e.id]!));
  }
  function shiftTime(d: number) {
    patchAll(sel, (e) => {
      const len = e.t1 - e.t0;
      const t0 = clamp(e.t0 + d, 0, Math.max(0, duration - len));
      return withTiming(e, t0, t0 + len);
    });
  }
  function showFor(s: number) {
    patchAll(sel, (e) => {
      const t1 = Math.min(duration, e.t0 + s);
      return withTiming(e, Math.max(0, t1 - s), t1);
    });
  }
  function removeChosen() {
    commit(els.filter((e) => !sel.includes(e.id)));
    setSel([]);
  }
  function undo() {
    const prev = hist[hist.length - 1];
    if (!prev) return;
    setHist(hist.slice(0, -1));
    setEls(prev);
    setSel((s) => s.filter((id) => prev.some((e) => e.id === id)));
  }

  // ── photos: add one at the playhead, or upload a new one first ──
  function addPhoto(pic: Pic) {
    const len = Math.min(3, duration);
    const t0 = clamp(now.current, 0, Math.max(0, duration - len));
    const id = `hand-${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;
    const card = newPhotoCard(id, pic.id, "none", round2(t0), round2(t0 + len), pic) as El;
    commit([...elsRef.current, card]);
    setSel([id]);
    selRef.current = [id];
    setAdding(false);
    seek(Math.min(card.t1 - 0.05, card.t0 + 0.6));
  }
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    const list = [...files].filter((f) => ACCEPTED_IMAGE.includes(f.type));
    if (list.length < files.length) setError("Use JPG, PNG, WebP or HEIC photos.");
    setUploading((n) => n + list.length);
    await eachLimit(list, 3, async (f) => {
      try {
        const small = await shrinkPhoto(f);
        const dims = small.width && small.height ? { width: small.width, height: small.height } : await readImageSize(f);
        const id = await uploadSmall(projectId, "image", small.file, small.name, dims ?? undefined);
        const url = URL.createObjectURL(small.file);
        imageMap.current[id] = url;
        setPics((p) => [...p, { id, url, label: `Photo ${p.length + 1}`, width: dims?.width, height: dims?.height }]);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    });
  }

  // ── playback ──
  function pause() {
    engine.current?.video?.pause();
    clockPlaying.current = false;
    stopAt.current = null;
    setPlaying(false);
  }
  function play() {
    const e = engine.current;
    if (!e) return;
    if (e.video?.src) void e.video.play().catch(() => setError("Tap play again to start the video."));
    else clockPlaying.current = true;
    setPlaying(true);
  }
  function togglePlay() {
    if (playing) return pause();
    if (now.current >= duration - 0.05) seek(0);
    play();
  }
  function seek(time: number) {
    pause();
    now.current = clamp(time, 0, duration);
    setT(now.current);
    void engine.current?.renderFrame(now.current).then(drawBox);
  }
  function preview(el: El) {
    seek(Math.max(0, el.t0 - 0.4));
    stopAt.current = Math.min(duration, el.t1 + 0.3);
    play();
  }
  function choose(el: El) {
    if (multi) {
      const next = sel.includes(el.id) ? sel.filter((x) => x !== el.id) : [...sel, el.id];
      setSel(next);
      selRef.current = next;
      if (!sel.includes(el.id)) seek(Math.min(el.t1 - 0.05, el.t0 + Math.min(0.8, (el.t1 - el.t0) / 2)));
      else drawBox();
      return;
    }
    setSel([el.id]);
    selRef.current = [el.id];
    seek(Math.min(el.t1 - 0.05, el.t0 + Math.min(0.8, (el.t1 - el.t0) / 2)));
  }

  // ── touch / mouse on the picture ──
  function down(ev: React.PointerEvent<HTMLDivElement>) {
    overlay.current?.setPointerCapture(ev.pointerId);
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const ids = selRef.current;
    if (pointers.current.size === 2 && ids.length) {
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      const r = rectOf(ids[ids.length - 1]!);
      const before = gesture.current?.live;
      gesture.current = {
        mode: "pinch",
        ids,
        d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
        c: r ? centre(r) : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        centers: Object.fromEntries(ids.map((id) => [id, rectOf(id)]).filter((x): x is [string, DOMRect] => !!x[1]).map(([id, rr]) => [id, centre(rr)])),
        n0: { ...nudges(ids), ...(before ?? {}) },
      };
      return;
    }
    if (pointers.current.size > 1) return;
    pause();
    if ((ev.target as HTMLElement).dataset.handle && ids.length) {
      const r = rectOf(ids[ids.length - 1]!);
      if (!r) return;
      const c = centre(r);
      gesture.current = {
        mode: "scale",
        ids,
        c,
        d0: Math.max(10, Math.hypot(ev.clientX - c.x, ev.clientY - c.y)),
        centers: Object.fromEntries(ids.map((id) => [id, rectOf(id)]).filter((x): x is [string, DOMRect] => !!x[1]).map(([id, rr]) => [id, centre(rr)])),
        n0: nudges(ids),
      };
      return;
    }
    const hit = pick(ev.clientX, ev.clientY);
    const additive = multi || ev.shiftKey;
    let next: string[];
    if (!hit) next = additive ? ids : [];
    else if (additive) next = ids.includes(hit) ? ids.filter((x) => x !== hit) : [...ids, hit];
    else next = ids.includes(hit) && ids.length > 1 ? [...ids.filter((x) => x !== hit), hit] : [hit];
    setSel(next);
    selRef.current = next;
    gesture.current =
      hit && next.includes(hit) ? { mode: "move", ids: next, sx: ev.clientX, sy: ev.clientY, n0: nudges(next) } : null;
    drawBox();
  }
  function move(ev: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(ev.pointerId)) return;
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.mode === "move") {
      const dx = (ev.clientX - g.sx) / k.current,
        dy = (ev.clientY - g.sy) / k.current;
      if (!g.live && Math.abs(dx) + Math.abs(dy) < 3 / k.current) return;
      g.live = Object.fromEntries(
        g.ids.map((id) => {
          const n = g.n0[id]!;
          return [id, { x: clamp(n.x + dx, -1080, 1080), y: clamp(n.y + dy, -1920, 1920), scale: n.scale }];
        }),
      );
    } else {
      let f: number;
      if (g.mode === "scale") f = Math.hypot(ev.clientX - g.c.x, ev.clientY - g.c.y) / g.d0;
      else {
        const pts = [...pointers.current.values()];
        if (pts.length < 2) return;
        const [a, b] = pts as [Pt, Pt];
        f = Math.hypot(a.x - b.x, a.y - b.y) / g.d0;
      }
      g.live = Object.fromEntries(
        g.ids.map((id) => {
          const n = g.n0[id]!;
          const s = clamp(n.scale * f, 0.3, 3);
          return [id, g.centers[id] ? scaled(id, n, s, g.centers[id]) : { ...n, scale: s }];
        }),
      );
    }
    showLive(g.live);
  }
  function up(ev: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(ev.pointerId);
    const g = gesture.current;
    if (g?.mode === "pinch" && pointers.current.size === 1) return; // one finger still down
    if (pointers.current.size) return;
    gesture.current = null;
    if (g?.live) {
      const live = g.live;
      patchAll(Object.keys(live), (e) => withNudge(e, live[e.id]!));
    }
  }
  function key(ev: React.KeyboardEvent<HTMLDivElement>) {
    if (!sel.length) return;
    const step = ev.shiftKey ? 20 : 4;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (d) {
      ev.preventDefault();
      patchAll(sel, (e) => {
        const n = nudgeOf(e.id);
        return withNudge(e, { ...n, x: n.x + d[0]!, y: n.y + d[1]! });
      });
    } else if (ev.key === "Delete" || ev.key === "Backspace") {
      ev.preventDefault();
      removeChosen();
    }
  }

  // ── the timeline: drag a bar to move it in time, its ends to trim ──
  function barDown(ev: React.PointerEvent<HTMLElement>, el: El, part: Drag["part"]) {
    ev.stopPropagation();
    const track = (ev.currentTarget.closest("[data-track]") as HTMLElement | null)?.getBoundingClientRect();
    if (!track || !duration) return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    pause();
    if (!sel.includes(el.id) || !multi) {
      setSel(multi ? [...sel, el.id] : [el.id]);
      selRef.current = multi ? [...sel, el.id] : [el.id];
    }
    setHist((h) => [...h.slice(-49), elsRef.current]);
    drag.current = { id: el.id, part, x0: ev.clientX, t0: el.t0, t1: el.t1, w: track.width };
  }
  function barMove(ev: React.PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    const dt = ((ev.clientX - d.x0) / d.w) * duration;
    let t0 = d.t0,
      t1 = d.t1;
    if (d.part === "move") {
      const len = d.t1 - d.t0;
      t0 = clamp(d.t0 + dt, 0, duration - len);
      t1 = t0 + len;
    } else if (d.part === "start") t0 = clamp(d.t0 + dt, 0, d.t1 - MIN_SHOW);
    else t1 = clamp(d.t1 + dt, d.t0 + MIN_SHOW, duration);
    setEls((all) => all.map((e) => (e.id === d.id ? withTiming(e, t0, t1) : e)));
    const at = d.part === "end" ? t1 - 0.05 : t0 + 0.05;
    now.current = clamp(at, 0, duration);
    setT(now.current);
    void engine.current?.renderFrame(now.current).then(drawBox);
  }
  function barUp() {
    drag.current = null;
  }

  // ── save ──
  function patches(): HandPatch[] {
    const out: HandPatch[] = [];
    const before = new Map(original.map((o) => [o.id, o]));
    for (const o of original) {
      if (!isHandEditable(o)) continue;
      const cur = els.find((e) => e.id === o.id);
      if (!cur) {
        out.push({ id: o.id, remove: true });
        continue;
      }
      if (cur === o) continue;
      const p: HandPatch = { id: o.id };
      if (JSON.stringify(o.nudge ?? null) !== JSON.stringify(cur.nudge ?? null)) p.nudge = { ...PLAIN, ...(cur.nudge ?? {}) };
      if (o.t0 !== cur.t0 || o.t1 !== cur.t1) p.timing = { t0: cur.t0, t1: cur.t1 };
      if (JSON.stringify(o.handAnim ?? null) !== JSON.stringify(cur.handAnim ?? null)) p.anim = { ...STYLE_ANIM, ...(cur.handAnim ?? {}) };
      const typed = new Map(textFields(cur).map((f) => [f.key, f.value]));
      for (const f of textFields(o)) {
        const v = typed.get(f.key);
        if (v !== undefined && v !== f.value) (p.text ??= {})[f.key] = v;
      }
      const slots = new Map(photoSlots(cur).map((s) => [s.key, s]));
      for (const s of photoSlots(o)) {
        const c = slots.get(s.key);
        if (!c) continue;
        if (c.imageId !== s.imageId) (p.photo ??= {})[s.key] = c.imageId;
        if (s.frameKey && c.frame !== s.frame) (p.frame ??= {})[s.key] = c.frame === "none" ? "none" : "polaroid";
      }
      if (Object.keys(p).length > 1) out.push(p);
    }
    // photos added here: created with their timing, then placed / animated / captioned like the rest
    for (const cur of els) {
      if (before.has(cur.id) || !ADDED_ID.test(cur.id) || cur.type !== "imageCard") continue;
      const p: HandPatch = {
        id: cur.id,
        add: { type: "imageCard", imageId: String(cur.imageId), frame: cur.frame === "polaroid" ? "polaroid" : "none" },
        timing: { t0: cur.t0, t1: cur.t1 },
      };
      if (cur.nudge) p.nudge = { ...PLAIN, ...cur.nudge };
      if (cur.handAnim) p.anim = { ...STYLE_ANIM, ...cur.handAnim };
      if (typeof cur.label === "string" && cur.label.trim()) p.text = { label: cur.label };
      out.push(p);
    }
    return out;
  }
  const changes = useMemo(patches, [els, original]);
  function save() {
    if (!changes.length) return setError("Nothing has changed yet.");
    if (uploading) return setError("Wait for the photos to finish uploading.");
    const empty = els
      .flatMap((e) => textFields(e))
      .find((f) => !f.optional && !f.value.trim());
    if (empty) return setError(`${empty.label} is empty. Type something or delete the graphic.`);
    pause();
    startSave(async () => {
      const r = await safeAction(() => saveHandEdit({ projectId, baseVersion: version, patches: changes }));
      if (!r.ok) return setError(r.error);
      setHist([]);
      elsRef.current = original;
      setEls(original);
      router.push(`/dashboard/p/${projectId}`);
      router.refresh();
    });
  }

  const btn =
    "min-h-11 rounded-full border border-border px-4 text-sm font-semibold hover:bg-raised disabled:opacity-40";
  const chip = (on: boolean) =>
    `min-h-10 rounded-full border px-3 text-sm font-medium ${on ? "border-amber-400 bg-amber-400/15" : "border-border hover:bg-raised"}`;
  const fields = selected && sel.length === 1 ? textFields(selected) : [];
  const slots = selected && sel.length === 1 ? photoSlots(selected) : [];
  const animOf = (e: El): HandAnim => ({ ...STYLE_ANIM, ...(e.handAnim ?? {}) });
  const same = <T,>(f: (e: El) => T): T | undefined => {
    const vals = chosen.map(f);
    return vals.length && vals.every((v) => v === vals[0]) ? vals[0] : undefined;
  };
  const inNow = same((e) => animOf(e).in);
  const outNow = same((e) => animOf(e).out);
  const lenNow = same((e) => Math.round((e.t1 - e.t0) * 10) / 10);

  return (
    <main className="mx-auto max-w-6xl p-3 sm:p-5">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/dashboard/p/${projectId}`} className="text-muted mr-1 text-sm underline">
          ← Back
        </Link>
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-lg font-semibold">Edit by hand</h1>
          <p className="text-muted truncate text-xs">{title}</p>
        </div>
        <button type="button" className={btn} onClick={undo} disabled={!hist.length || saving}>
          Undo
        </button>
        <button
          type="button"
          className="bg-primary text-primary-foreground min-h-11 rounded-full px-5 text-sm font-semibold disabled:opacity-40"
          onClick={save}
          disabled={saving || !changes.length || uploading > 0}
        >
          {saving ? "Saving…" : changes.length ? `Save & render (${changes.length})` : "Save & render"}
        </button>
      </header>

      <div className="grid gap-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div className="mx-auto w-full" style={{ maxWidth: "min(100%, calc((100svh - 230px) * 9 / 16))" }}>
          <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl bg-black">
            <div ref={host} className="absolute inset-0" />
            <div
              ref={overlay}
              role="application"
              aria-label="Reel picture: tap a graphic to pick it, drag to move, pinch or drag the corner dot to resize"
              tabIndex={0}
              className="absolute inset-0 cursor-crosshair touch-none outline-none select-none"
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onKeyDown={key}
            >
              <div ref={extraBoxes} />
              <div
                ref={box}
                className="pointer-events-none absolute hidden rounded-md border-2 border-dashed border-amber-400"
              >
                <span
                  data-handle="1"
                  aria-hidden
                  className="pointer-events-auto absolute -right-3.5 -bottom-3.5 size-7 cursor-nwse-resize rounded-full border-[3px] border-black bg-amber-400"
                />
              </div>
            </div>
            {!ready && !error && (
              <p className="absolute inset-0 grid place-items-center text-sm text-white/80">Opening the editor…</p>
            )}
          </div>
          <div className="mt-2 flex items-center gap-3">
            <button type="button" className={btn} onClick={togglePlay} disabled={!ready} aria-label={playing ? "Pause" : "Play"}>
              {playing ? "Pause" : "Play"}
            </button>
            <input
              type="range"
              aria-label="Time"
              className="min-w-0 flex-1"
              min={0}
              max={duration}
              step={0.05}
              value={t}
              disabled={!ready}
              onChange={(e) => seek(Number(e.target.value))}
            />
            <span className="text-muted w-20 text-right text-xs tabular-nums">
              {fmt(t)} / {fmt(duration)}
            </span>
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          {error && (
            <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">
              {error}
            </p>
          )}
          <section>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="mr-auto text-sm font-semibold">
                Moments <span className="text-muted font-normal">· {moments.length} graphics</span>
              </h2>
              <button
                type="button"
                className={chip(multi)}
                aria-pressed={multi}
                onClick={() => {
                  setMulti(!multi);
                  if (multi) {
                    const last = sel.slice(-1);
                    setSel(last);
                    selRef.current = last;
                  }
                }}
              >
                {multi ? `Selecting several (${sel.length})` : "Select several"}
              </button>
              <button type="button" className={chip(adding)} aria-expanded={adding} onClick={() => setAdding(!adding)}>
                + Add photo
              </button>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-2">
              {moments.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  aria-pressed={sel.includes(m.id)}
                  onClick={() => choose(m)}
                  className={`w-28 shrink-0 rounded-xl border p-2 text-left text-xs ${
                    sel.includes(m.id) ? "border-amber-400 bg-amber-400/10" : "border-border hover:bg-raised"
                  }`}
                >
                  <span className="text-muted block tabular-nums">
                    {m.t0.toFixed(1)}s · {sec(m.t1 - m.t0)}
                  </span>
                  <span className="mt-1 line-clamp-2 font-semibold">{label(m)}</span>
                </button>
              ))}
            </div>

            {/* the timeline: every graphic as a bar over the reel's length */}
            <div
              data-track
              className="bg-surface relative mt-1 touch-none overflow-hidden rounded-lg select-none"
              style={{ height: laneCount * 26 + 8 }}
              onPointerMove={barMove}
              onPointerUp={barUp}
              onPointerCancel={barUp}
              aria-label="Timeline: drag a bar to move a graphic in time, drag its ends to make it show longer or shorter"
            >
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-red-500"
                style={{ left: `${duration ? (t / duration) * 100 : 0}%` }}
              />
              {moments.map((m) => {
                const on = sel.includes(m.id);
                return (
                  <div
                    key={m.id}
                    role="button"
                    tabIndex={-1}
                    title={`${label(m)} · ${sec(m.t0)}–${sec(m.t1)}`}
                    onPointerDown={(e) => barDown(e, m, "move")}
                    className={`absolute flex h-[22px] cursor-grab items-center overflow-hidden rounded-md text-[10px] font-semibold ${
                      on ? "bg-amber-400 text-black" : "bg-raised text-muted"
                    }`}
                    style={{
                      left: `${(m.t0 / (duration || 1)) * 100}%`,
                      width: `${Math.max(0.8, ((m.t1 - m.t0) / (duration || 1)) * 100)}%`,
                      top: 4 + (laneOf.get(m.id) ?? 0) * 26,
                    }}
                  >
                    {on && (
                      <span
                        aria-hidden
                        onPointerDown={(e) => barDown(e, m, "start")}
                        className="h-full w-3 shrink-0 cursor-ew-resize bg-black/25"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate px-1">{label(m)}</span>
                    {on && (
                      <span
                        aria-hidden
                        onPointerDown={(e) => barDown(e, m, "end")}
                        className="h-full w-3 shrink-0 cursor-ew-resize bg-black/25"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {adding && (
            <section className="bg-raised space-y-3 rounded-xl p-3" aria-label="Add a photo">
              <p className="text-sm">
                Tap a photo to show it at <strong className="tabular-nums">{sec(t)}</strong> for 3 seconds. Then drag it, resize
                it, and set how long it stays.
              </p>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {pics.map((img) => (
                  <button
                    type="button"
                    key={img.id}
                    aria-label={`Add ${img.label}`}
                    onClick={() => addPhoto(img)}
                    className="border-border aspect-square overflow-hidden rounded-lg border-2 hover:border-amber-400"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img.url} alt="" className="size-full object-cover" loading="lazy" />
                  </button>
                ))}
                <label className="border-border hover:bg-surface grid aspect-square cursor-pointer place-items-center rounded-lg border-2 border-dashed p-1 text-center text-xs font-semibold">
                  {uploading ? `Uploading ${uploading}…` : "Upload new"}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      void upload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </section>
          )}

          {!chosen.length ? (
            <p className="text-muted text-sm">
              Tap a graphic on the picture, a moment, or a bar on the timeline. Drag it to move it; drag the gold dot or
              pinch with two fingers to resize it. Turn on “Select several” to change many at once. Nothing renders until
              you save.
            </p>
          ) : (
            <section className="bg-raised space-y-4 rounded-xl p-3" aria-label="Selected graphics">
              {sel.length > 1 && (
                <p className="text-sm font-semibold">{sel.length} graphics selected · changes apply to all of them</p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btn} onClick={() => resizeBy(1 / 1.12)}>
                  A− Smaller
                </button>
                <button type="button" className={btn} onClick={() => resizeBy(1.12)}>
                  A+ Bigger
                </button>
                <button
                  type="button"
                  className={btn}
                  disabled={!chosen.some((e) => e.nudge)}
                  onClick={() => patchAll(sel, (e) => withNudge(e, PLAIN))}
                >
                  Reset place & size
                </button>
                <button type="button" className={`${btn} text-red-500`} onClick={removeChosen}>
                  Delete{sel.length > 1 ? ` (${sel.length})` : ""}
                </button>
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-semibold">When it shows</h3>
                {selected && sel.length === 1 ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(
                      [
                        ["Starts", "t0"],
                        ["Ends", "t1"],
                      ] as const
                    ).map(([name, edge]) => (
                      <div key={edge} className="flex items-center gap-1.5">
                        <span className="w-12 text-sm">{name}</span>
                        <button
                          type="button"
                          className={btn}
                          aria-label={`${name} earlier`}
                          onClick={() =>
                            patch(selected.id, (e) =>
                              edge === "t0" ? withTiming(e, e.t0 - 0.5, e.t1) : withTiming(e, e.t0, e.t1 - 0.5),
                            )
                          }
                        >
                          −
                        </button>
                        <span className="w-14 text-center text-sm tabular-nums">{sec(selected[edge])}</span>
                        <button
                          type="button"
                          className={btn}
                          aria-label={`${name} later`}
                          onClick={() =>
                            patch(selected.id, (e) =>
                              edge === "t0" ? withTiming(e, e.t0 + 0.5, Math.max(e.t1, e.t0 + 0.5 + MIN_SHOW)) : withTiming(e, e.t0, e.t1 + 0.5),
                            )
                          }
                        >
                          +
                        </button>
                        <button
                          type="button"
                          className="text-muted text-xs underline"
                          onClick={() =>
                            patch(selected.id, (e) =>
                              edge === "t0"
                                ? withTiming(e, now.current, now.current + Math.max(MIN_SHOW, e.t1 - e.t0))
                                : withTiming(e, e.t0, Math.max(now.current, e.t0 + MIN_SHOW)),
                            )
                          }
                        >
                          {edge === "t0" ? "start here" : "end here"}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={btn} onClick={() => shiftTime(-0.5)}>
                      ← 0.5s earlier
                    </button>
                    <button type="button" className={btn} onClick={() => shiftTime(0.5)}>
                      0.5s later →
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">Show for</span>
                  {SHOW_FOR.map((s) => (
                    <button key={s} type="button" className={chip(lenNow === s)} onClick={() => showFor(s)} disabled={s > duration}>
                      {s}s
                    </button>
                  ))}
                  <label className="flex items-center gap-1 text-sm">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={MIN_SHOW}
                      max={Math.floor(duration)}
                      step={0.5}
                      aria-label="Show for this many seconds"
                      className="border-border bg-surface min-h-10 w-20 rounded-lg border px-2"
                      value={lenNow ?? ""}
                      placeholder="—"
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (v >= MIN_SHOW) showFor(v);
                      }}
                    />
                    s
                  </label>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3 className="mr-auto text-sm font-semibold">Animation</h3>
                  {selected && (
                    <button type="button" className="text-sm underline" onClick={() => preview(selected)}>
                      ▶ Preview
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-20 text-sm">Comes in</span>
                  {IN_CHOICES.map(([v, name]) => (
                    <button key={v} type="button" className={chip(inNow === v)} onClick={() => patchAll(sel, (e) => withAnim(e, "in", v))}>
                      {name}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-20 text-sm">Goes out</span>
                  {OUT_CHOICES.map(([v, name]) => (
                    <button key={v} type="button" className={chip(outNow === v)} onClick={() => patchAll(sel, (e) => withAnim(e, "out", v))}>
                      {name}
                    </button>
                  ))}
                </div>
                <p className="text-muted text-xs">“Style” keeps the reel’s own motion for this graphic.</p>
              </div>

              {fields.map((f) => (
                <label key={f.key} className="block text-sm">
                  <span className="mb-1 block font-semibold">
                    {f.label}
                    {f.optional && <span className="text-muted font-normal"> (optional)</span>}
                  </span>
                  <input
                    className="border-border bg-surface min-h-11 w-full rounded-lg border px-3"
                    value={f.value}
                    maxLength={f.max}
                    onFocus={() => setHist((h) => [...h.slice(-49), elsRef.current])}
                    onChange={(e) => {
                      const v = e.target.value;
                      const keys = f.key.split(".");
                      setEls((all) =>
                        all.map((x) => {
                          if (x.id !== primary) return x;
                          const c = structuredClone(x) as Record<string, unknown>;
                          let o = c;
                          for (const k2 of keys.slice(0, -1)) o = o[k2] as Record<string, unknown>;
                          o[keys[keys.length - 1]!] = v;
                          return c as El;
                        }),
                      );
                    }}
                  />
                  {!f.optional && !f.value.trim() && (
                    <span className="mt-1 block text-xs text-red-500">Type something, or delete the graphic.</span>
                  )}
                </label>
              ))}
              {slots.map((s) => (
                <div key={s.key} className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{slots.length > 1 ? s.label : "Replace the photo"}</span>
                    {s.frameKey && (
                      <button
                        type="button"
                        className={btn}
                        onClick={() =>
                          patch(primary, (e) => {
                            const c = structuredClone(e) as Record<string, unknown>;
                            const keys = s.frameKey!.split(".");
                            let o = c;
                            for (const k2 of keys.slice(0, -1)) o = o[k2] as Record<string, unknown>;
                            o[keys[keys.length - 1]!] = s.frame === "none" ? "polaroid" : "none";
                            return c as El;
                          })
                        }
                      >
                        {s.frame === "none" ? "Add border" : "No border"}
                      </button>
                    )}
                  </div>
                  {pics.length ? (
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                      {pics.map((img) => (
                        <button
                          type="button"
                          key={img.id}
                          aria-label={`Use ${img.label}`}
                          aria-pressed={img.id === s.imageId}
                          onClick={() =>
                            patch(primary, (e) => {
                              const c = structuredClone(e) as Record<string, unknown>;
                              const keys = s.key.split(".");
                              let o = c;
                              for (const k2 of keys.slice(0, -1)) o = o[k2] as Record<string, unknown>;
                              o[keys[keys.length - 1]!] = img.id;
                              return c as El;
                            })
                          }
                          className={`aspect-square overflow-hidden rounded-lg border-2 ${
                            img.id === s.imageId ? "border-amber-400" : "border-transparent"
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={img.url} alt="" className="size-full object-cover" loading="lazy" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted text-sm">This reel has no photos to swap in. Use “+ Add photo” to upload one.</p>
                  )}
                </div>
              ))}
              <p className="text-muted text-xs">
                On a computer: arrow keys move the selection (Shift for bigger steps), Delete removes it, Shift-click picks
                several.
              </p>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
