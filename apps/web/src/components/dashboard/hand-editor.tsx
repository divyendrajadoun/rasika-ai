"use client";

/**
 * "Edit by hand": the reel drawn live by the engine over the take, with its graphics movable by
 * drag, resizable by the corner handle or a two-finger pinch, retyped, re-photographed, re-bordered
 * or deleted. Nothing renders until Save; then the server applies the changes to the saved plan
 * (lib/hand-edit.ts) and the worker renders the new version.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Plan, type TranscriptWord } from "@rasika/schema";
import type { Engine } from "@rasika/engine";
import { saveHandEdit } from "@/app/dashboard/actions";
import { safeAction } from "@/lib/safe-action";
import { type HandPatch, isHandEditable, photoSlots, textFields } from "@/lib/hand-edit";

type Nudge = { x: number; y: number; scale: number };
type El = Record<string, unknown> & { id: string; type: string; t0: number; t1: number; nudge?: Nudge };
type Gesture =
  | { mode: "move"; id: string; sx: number; sy: number; n0: Nudge; live?: Nudge }
  | { mode: "scale"; id: string; c: { x: number; y: number }; d0: number; n0: Nudge; live?: Nudge }
  | { mode: "pinch"; id: string; c: { x: number; y: number }; d0: number; n0: Nudge; live?: Nudge };

const PLAIN: Nudge = { x: 0, y: 0, scale: 1 };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function label(el: El): string {
  const words = textFields(el).map((f) => f.value).join(" ").trim();
  if (words) return words;
  if (photoSlots(el).length) return "Photo";
  return el.type.replace(/([A-Z])/g, " $1").toLowerCase();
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
  images: Array<{ id: string; url: string; label: string }>;
}) {
  const router = useRouter();
  const original = useMemo(() => plan.elements as El[], [plan]);
  const duration = Number((plan.meta as { durationSec?: number } | undefined)?.durationSec) || 0;
  const [els, setEls] = useState<El[]>(original);
  const [hist, setHist] = useState<El[][]>([]);
  const [sel, setSel] = useState("");
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [saving, startSave] = useTransition();

  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const k = useRef(1);
  const now = useRef(0);
  const elsRef = useRef(els);
  const selRef = useRef(sel);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  /** a reel without a take to play (script reels): the editor keeps its own clock */
  const clockPlaying = useRef(false);
  const nudgeFn = useRef<((el: HTMLElement, n: Nudge) => void) | null>(null);
  elsRef.current = els;
  selRef.current = sel;

  const selected = els.find((e) => e.id === sel);
  const moments = useMemo(
    () => els.filter(isHandEditable).slice().sort((a, b) => a.t0 - b.t0),
    [els],
  );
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
          assets: { images: Object.fromEntries(images.map((i) => [i.id, i.url])), video },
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
          if (!(v && v.src) && now.current >= duration) {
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
    if (!dirty) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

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

  function drawBox() {
    const b = box.current,
      ov = overlay.current;
    if (!b || !ov) return;
    const r = selRef.current ? rectOf(selRef.current) : null;
    if (!r) {
      b.style.display = "none";
      return;
    }
    // kept inside the picture so the resize dot can always be reached
    const o = ov.getBoundingClientRect();
    const x0 = clamp(r.left - o.left - 6, 2, o.width - 30),
      y0 = clamp(r.top - o.top - 6, 2, o.height - 30),
      x1 = clamp(r.right - o.left + 6, x0 + 24, o.width - 16),
      y1 = clamp(r.bottom - o.top + 6, y0 + 24, o.height - 16);
    Object.assign(b.style, {
      display: "block",
      left: `${x0}px`,
      top: `${y0}px`,
      width: `${x1 - x0}px`,
      height: `${y1 - y0}px`,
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

  /** the nudge that resizes to `s` while the graphic's middle `c` (screen px) stays put */
  function scaled(id: string, n0: Nudge, s: number, c: { x: number; y: number }): Nudge {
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

  function showLive(id: string, n: Nudge) {
    for (const it of engine.current?.items().filter((x) => x.elementId === id) ?? []) nudgeFn.current?.(it.el, n);
    drawBox();
  }

  // ── changes ──
  function commit(next: El[]) {
    setHist((h) => [...h.slice(-49), elsRef.current]);
    setEls(next);
    setError("");
  }
  const patch = (id: string, f: (e: El) => El) => commit(elsRef.current.map((e) => (e.id === id ? f(e) : e)));
  const withNudge = (e: El, n: Nudge): El => {
    const { nudge: _drop, ...rest } = e;
    void _drop;
    const plain = Math.abs(n.x) < 0.5 && Math.abs(n.y) < 0.5 && Math.abs(n.scale - 1) < 0.005;
    return plain ? (rest as El) : { ...rest, nudge: { x: Math.round(n.x), y: Math.round(n.y), scale: Math.round(n.scale * 1000) / 1000 } };
  };
  function resizeBy(f: number) {
    const r = rectOf(sel);
    const n0 = nudgeOf(sel);
    const s = clamp(n0.scale * f, 0.3, 3);
    const n = r ? scaled(sel, n0, s, { x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { ...n0, scale: s };
    patch(sel, (e) => withNudge(e, n));
  }
  function undo() {
    const prev = hist[hist.length - 1];
    if (!prev) return;
    setHist(hist.slice(0, -1));
    setEls(prev);
  }

  // ── playback ──
  function pause() {
    engine.current?.video?.pause();
    clockPlaying.current = false;
    setPlaying(false);
  }
  function togglePlay() {
    const e = engine.current;
    if (!e) return;
    if (playing) return pause();
    if (now.current >= duration - 0.05) seek(0);
    if (e.video?.src) void e.video.play().catch(() => setError("Tap play again to start the video."));
    else clockPlaying.current = true;
    setPlaying(true);
  }
  function seek(time: number) {
    pause();
    now.current = clamp(time, 0, duration);
    setT(now.current);
    void engine.current?.renderFrame(now.current).then(drawBox);
  }
  function choose(el: El) {
    setSel(el.id);
    selRef.current = el.id;
    seek(Math.min(el.t1 - 0.05, el.t0 + Math.min(0.8, (el.t1 - el.t0) / 2)));
  }

  // ── touch / mouse on the picture ──
  function down(ev: React.PointerEvent<HTMLDivElement>) {
    overlay.current?.setPointerCapture(ev.pointerId);
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const id = selRef.current;
    if (pointers.current.size === 2 && id) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const r = rectOf(id);
      gesture.current = {
        mode: "pinch",
        id,
        d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
        c: r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        n0: gesture.current?.live ?? nudgeOf(id),
      };
      return;
    }
    if (pointers.current.size > 1) return;
    pause();
    if ((ev.target as HTMLElement).dataset.handle && id) {
      const r = rectOf(id);
      if (!r) return;
      const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      gesture.current = { mode: "scale", id, c, d0: Math.max(10, Math.hypot(ev.clientX - c.x, ev.clientY - c.y)), n0: nudgeOf(id) };
      return;
    }
    const hit = pick(ev.clientX, ev.clientY);
    setSel(hit);
    selRef.current = hit;
    gesture.current = hit ? { mode: "move", id: hit, sx: ev.clientX, sy: ev.clientY, n0: nudgeOf(hit) } : null;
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
      g.live = { x: clamp(g.n0.x + dx, -1080, 1080), y: clamp(g.n0.y + dy, -1920, 1920), scale: g.n0.scale };
    } else if (g.mode === "scale") {
      const s = clamp((g.n0.scale * Math.hypot(ev.clientX - g.c.x, ev.clientY - g.c.y)) / g.d0, 0.3, 3);
      g.live = scaled(g.id, g.n0, s, g.c);
    } else {
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      const s = clamp((g.n0.scale * Math.hypot(a.x - b.x, a.y - b.y)) / g.d0, 0.3, 3);
      g.live = scaled(g.id, g.n0, s, g.c);
    }
    showLive(g.id, g.live);
  }
  function up(ev: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(ev.pointerId);
    const g = gesture.current;
    if (g?.mode === "pinch" && pointers.current.size === 1) return; // one finger still down
    if (pointers.current.size) return;
    gesture.current = null;
    if (g?.live) {
      const n = g.live;
      patch(g.id, (e) => withNudge(e, n));
    }
  }
  function key(ev: React.KeyboardEvent<HTMLDivElement>) {
    if (!sel) return;
    const step = ev.shiftKey ? 20 : 4;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (d) {
      ev.preventDefault();
      const n = nudgeOf(sel);
      patch(sel, (e) => withNudge(e, { ...n, x: n.x + d[0]!, y: n.y + d[1]! }));
    } else if (ev.key === "Delete" || ev.key === "Backspace") {
      ev.preventDefault();
      commit(els.filter((e) => e.id !== sel));
      setSel("");
    }
  }

  // ── save ──
  function patches(): HandPatch[] {
    const out: HandPatch[] = [];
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
    return out;
  }
  const changes = useMemo(patches, [els, original]);
  function save() {
    if (!changes.length) return setError("Nothing has changed yet.");
    const empty = els.flatMap((e) => textFields(e)).find((f) => !f.value.trim());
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
  const fields = selected ? textFields(selected) : [];
  const slots = selected ? photoSlots(selected) : [];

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
          disabled={saving || !changes.length}
        >
          {saving ? "Saving…" : changes.length ? `Save & render (${changes.length})` : "Save & render"}
        </button>
      </header>

      <div className="grid gap-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div className="mx-auto w-full" style={{ maxWidth: "min(100%, calc((100svh - 190px) * 9 / 16))" }}>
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
            <h2 className="mb-2 text-sm font-semibold">
              Moments <span className="text-muted font-normal">· {moments.length} graphics</span>
            </h2>
            <div className="flex gap-2 overflow-x-auto pb-2">
              {moments.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  aria-pressed={m.id === sel}
                  onClick={() => choose(m)}
                  className={`w-28 shrink-0 rounded-xl border p-2 text-left text-xs ${
                    m.id === sel ? "border-amber-400 bg-amber-400/10" : "border-border hover:bg-raised"
                  }`}
                >
                  <span className="text-muted block tabular-nums">{m.t0.toFixed(1)}s</span>
                  <span className="mt-1 line-clamp-2 font-semibold">{label(m)}</span>
                </button>
              ))}
            </div>
          </section>

          {!selected ? (
            <p className="text-muted text-sm">
              Tap a graphic on the picture, or a moment above. Drag it to move it; drag the gold dot or pinch with two
              fingers to resize it. Nothing renders until you save.
            </p>
          ) : (
            <section className="bg-raised space-y-4 rounded-xl p-3" aria-label="Selected graphic">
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
                  disabled={!selected.nudge}
                  onClick={() => patch(sel, (e) => withNudge(e, PLAIN))}
                >
                  Reset place & size
                </button>
                <button
                  type="button"
                  className={`${btn} text-red-500`}
                  onClick={() => {
                    commit(els.filter((e) => e.id !== sel));
                    setSel("");
                  }}
                >
                  Delete
                </button>
              </div>
              {fields.map((f) => (
                <label key={f.key} className="block text-sm">
                  <span className="mb-1 block font-semibold">{f.label}</span>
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
                          if (x.id !== sel) return x;
                          const c = structuredClone(x) as Record<string, unknown>;
                          let o = c;
                          for (const k2 of keys.slice(0, -1)) o = o[k2] as Record<string, unknown>;
                          o[keys[keys.length - 1]!] = v;
                          return c as El;
                        }),
                      );
                    }}
                  />
                  {!f.value.trim() && <span className="mt-1 block text-xs text-red-500">Type something, or delete the graphic.</span>}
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
                          patch(sel, (e) => {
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
                  {images.length ? (
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                      {images.map((img) => (
                        <button
                          type="button"
                          key={img.id}
                          aria-label={`Use ${img.label}`}
                          aria-pressed={img.id === s.imageId}
                          onClick={() =>
                            patch(sel, (e) => {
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
                    <p className="text-muted text-sm">This reel has no photos to swap in.</p>
                  )}
                </div>
              ))}
              <p className="text-muted text-xs">
                On a computer: arrow keys move the graphic (Shift for bigger steps), Delete removes it.
              </p>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
