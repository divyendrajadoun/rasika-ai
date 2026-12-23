"use client";

import { ChevronLeft, ChevronRight, Eye, Loader2, Play, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { previewStyle, stylePreviewStatus } from "@/app/dashboard/actions";
import { allPresetCards, demoSrc, hasDemo } from "@/config/presets";
import {
  FAMILY_LINE,
  STYLE_LINE,
  carouselStyles,
  plainLine,
  type BusinessType,
} from "@/config/simple";
import { safeAction } from "@/lib/safe-action";
import { PREVIEW_LIMIT, PREVIEW_POLL_MS, PREVIEW_TIMEOUT_MS } from "@/lib/style-preview";
import { useT } from "./lang";

interface Preview {
  previewId: string;
  started: number;
  status: "working" | "done" | "failed";
  progress: number;
  url?: string;
  error?: string;
}

/**
 * Simple mode's style picker: a swipeable row of cards, each playing its demo while it is in view.
 * "Let Rasika choose" first, then the featured six, then every other style by family. The picked
 * card offers "Preview on my video" (the worker renders the first seconds of the take in it).
 */
export function StyleCarousel({
  type,
  value,
  onChange,
  projectId,
}: {
  type: BusinessType;
  value: string;
  onChange: (id: string) => void;
  projectId: string | null;
}) {
  const t = useT();
  const items = useMemo(
    () =>
      carouselStyles(
        type,
        allPresetCards.map((c) => ({ id: c.tokens.id, family: c.tokens.motion.family })),
      ),
    [type],
  );
  const cards = useMemo(() => new Map(allPresetCards.map((c) => [c.tokens.id, c])), []);
  const name = (id: string) =>
    id === "auto" ? t("Let Rasika choose", "Rasika चुने") : (cards.get(id)?.tokens.name ?? id);
  const line = (id: string) => {
    const own = STYLE_LINE[id];
    if (own) return t(own[0], own[1]);
    const c = cards.get(id);
    if (!c) return "";
    return t(plainLine(c.tokens.tagline), FAMILY_LINE[c.tokens.motion.family]?.hi ?? "");
  };

  const track = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [ends, setEnds] = useState({ start: true, end: false });
  const reduced = useReducedMotion();
  const visible = useInView(track);

  const updateEnds = useCallback(() => {
    const el = track.current;
    if (!el) return;
    setEnds({
      start: el.scrollLeft <= 4,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4,
    });
  }, []);
  // open on the picked style (a link from the landing page may pick one far along)
  useEffect(() => {
    buttons.current.get(value)?.scrollIntoView({ block: "nearest", inline: "center" });
    updateEnds();
    // only on mount: later picks scroll themselves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (id: string, focus: boolean) => {
    onChange(id);
    const b = buttons.current.get(id);
    if (!b) return;
    if (focus) b.focus({ preventScroll: true });
    b.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: reduced ? "auto" : "smooth",
    });
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? Math.min(items.length - 1, i + 1)
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? Math.max(0, i - 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    pick(items[to]!.id, true);
  };
  const page = (dir: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: reduced ? "auto" : "smooth" });
  };

  const previews = usePreviews(projectId);
  const [watching, setWatching] = useState<string | null>(null);
  const watchUrl = watching ? previews.byPreset[watching]?.url : undefined;

  return (
    <div className="sm-car">
      <div className="sm-car-bar">
        <p className="sm-row-sub">
          {t(
            `${items.length - 1} styles · swipe to see them all`,
            `${items.length - 1} स्टाइल · सब देखने के लिए स्वाइप करें`,
          )}
        </p>
        <div className="sm-car-arrows">
          <button
            type="button"
            className="sm-car-arrow"
            aria-label={t("Previous styles", "पिछले स्टाइल")}
            disabled={ends.start}
            onClick={() => page(-1)}
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            className="sm-car-arrow"
            aria-label={t("More styles", "और स्टाइल")}
            disabled={ends.end}
            onClick={() => page(1)}
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
      </div>
      <div
        ref={track}
        className="sm-car-track"
        role="radiogroup"
        aria-label={t("Styles", "स्टाइल")}
        onScroll={updateEnds}
      >
        {items.map((it, i) => {
          const on = value === it.id;
          const groupStart = i === 0 || items[i - 1]!.group[0] !== it.group[0];
          const p = previews.byPreset[it.id];
          return (
            <div key={it.id} className="sm-car-item" data-id={it.id}>
              <span className="sm-car-group" aria-hidden={!groupStart}>
                {groupStart ? t(it.group[0], it.group[1]) : " "}
              </span>
              <button
                ref={(el) => {
                  if (el) buttons.current.set(it.id, el);
                  else buttons.current.delete(it.id);
                }}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                className="sm-card"
                onClick={() => pick(it.id, false)}
                onKeyDown={(e) => onKey(e, i)}
              >
                <span className="sm-card-pic">
                  {it.id === "auto" ? (
                    <span className="sm-auto">
                      <Sparkles className="size-8" aria-hidden />
                    </span>
                  ) : (
                    <DemoMedia
                      id={it.id}
                      name={name(it.id)}
                      play={visible.has(it.id) && !reduced}
                      soon={t("Demo coming soon", "नमूना जल्द आएगा")}
                    />
                  )}
                  {cards.get(it.id)?.badge === "New" && (
                    <span className="sm-card-badge">{t("New", "नया")}</span>
                  )}
                </span>
                <span className="sm-card-name">{name(it.id)}</span>
                <span className="sm-card-line">{line(it.id)}</span>
              </button>
              {on && it.id !== "auto" && projectId && (
                <PreviewControl
                  preview={p}
                  left={previews.left}
                  onStart={() => previews.start(it.id)}
                  onWatch={() => setWatching(it.id)}
                  starting={previews.starting === it.id}
                />
              )}
            </div>
          );
        })}
      </div>
      {previews.error && (
        <p className="sm-alert" role="alert">
          {previews.error}
        </p>
      )}
      {watching && watchUrl && (
        <PreviewSheet
          url={watchUrl}
          title={t(`${name(watching)} on your video`, `आपके वीडियो पर ${name(watching)}`)}
          onClose={() => setWatching(null)}
        />
      )}
    </div>
  );
}

/** A card's picture: the still, with the looping demo over it while the card is in view. */
function DemoMedia({
  id,
  name,
  play,
  soon,
}: {
  id: string;
  name: string;
  play: boolean;
  soon: string;
}) {
  const [broken, setBroken] = useState(!hasDemo(id));
  const [videoOk, setVideoOk] = useState(true);
  if (broken)
    return (
      <span className="sm-card-soon">
        <span className="sm-card-soon-name">{name}</span>
        <span className="sm-card-soon-note">{soon}</span>
      </span>
    );
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- static demo still */}
      <img src={demoSrc(id, "jpg")} alt="" loading="lazy" onError={() => setBroken(true)} />
      {play && videoOk && (
        <video
          src={demoSrc(id, "mp4")}
          muted
          loop
          autoPlay
          playsInline
          preload="metadata"
          aria-hidden
          tabIndex={-1}
          onError={() => setVideoOk(false)}
        />
      )}
    </>
  );
}

function PreviewControl({
  preview,
  left,
  starting,
  onStart,
  onWatch,
}: {
  preview?: Preview;
  left: number;
  starting: boolean;
  onStart: () => void;
  onWatch: () => void;
}) {
  const t = useT();
  if (preview?.status === "done" && preview.url)
    return (
      <div className="sm-card-preview">
        <button type="button" className="sm-btn sm-btn-sun sm-card-pbtn" onClick={onWatch}>
          <Play className="size-4" aria-hidden /> {t("Watch my preview", "मेरा प्रीव्यू देखें")}
        </button>
      </div>
    );
  if (preview?.status === "working")
    return (
      <div className="sm-card-preview" aria-live="polite">
        <p className="sm-card-pnote">
          <Loader2 className="size-4 animate-spin" aria-hidden />{" "}
          {t("Making your preview", "आपका प्रीव्यू बन रहा है")}
          {preview.progress > 0 ? ` · ${Math.round(preview.progress)}%` : "…"}
        </p>
        <div className="sm-bar" aria-hidden style={{ marginTop: 6 }}>
          <div style={{ width: `${Math.max(4, preview.progress)}%` }} />
        </div>
        <p className="sm-card-pnote" style={{ marginTop: 4 }}>
          {t("About a minute or two.", "करीब एक-दो मिनट।")}
        </p>
      </div>
    );
  return (
    <div className="sm-card-preview">
      {preview?.status === "failed" && (
        <p className="sm-card-pnote" role="alert" style={{ color: "#8a2410" }}>
          {preview.error ?? t("The preview didn't work.", "प्रीव्यू नहीं बन पाया।")}
        </p>
      )}
      <button
        type="button"
        className="sm-btn sm-btn-ghost sm-card-pbtn"
        disabled={left <= 0 || starting}
        onClick={onStart}
      >
        {starting ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Eye className="size-4" aria-hidden />
        )}{" "}
        {preview?.status === "failed"
          ? t("Try the preview again", "प्रीव्यू फिर से बनाएँ")
          : t("Preview on my video", "मेरे वीडियो पर देखें")}
      </button>
      <p className="sm-card-pnote">
        {left > 0
          ? t(
              `First 5 seconds · ${left} of ${PREVIEW_LIMIT} free previews left`,
              `पहले 5 सेकंड · ${PREVIEW_LIMIT} में से ${left} मुफ़्त प्रीव्यू बाकी`,
            )
          : t("No free previews left for this video", "इस वीडियो के मुफ़्त प्रीव्यू ख़त्म")}
      </p>
    </div>
  );
}

/** The finished preview, large, over the page; Escape or the button closes it. */
function PreviewSheet({
  url,
  title,
  onClose,
}: {
  url: string;
  title: string;
  onClose: () => void;
}) {
  const t = useT();
  const close = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div className="sm-sheet-back" onClick={onClose}>
      <div
        className="sm-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sm-sheet-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="sm-sheet-title" className="sm-row-title">
            {title}
          </h2>
          <button
            ref={close}
            type="button"
            className="sm-plus-btn"
            aria-label={t("Close", "बंद करें")}
            onClick={onClose}
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="sm-player" style={{ marginTop: 12, width: "min(100%, 300px)" }}>
          <video src={url} controls autoPlay playsInline loop />
        </div>
        <p className="sm-row-sub sm-center mt-3">
          {t(
            "A quick preview: the full reel is cleaner and has music.",
            "यह झलक है: पूरी रील और साफ़ होगी, म्यूज़िक के साथ।",
          )}
        </p>
      </div>
    </div>
  );
}

/** The previews asked for on this video, polled every few seconds until they finish. */
function usePreviews(projectId: string | null) {
  const t = useT();
  const [byPreset, setByPreset] = useState<Record<string, Preview>>({});
  const [left, setLeft] = useState(PREVIEW_LIMIT);
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tooLong = t(
    "The preview is taking too long. Try again later, or just make the reel.",
    "प्रीव्यू में बहुत देर लग रही है। बाद में कोशिश करें, या सीधे रील बनाएँ।",
  );
  const failedText = t("The preview didn't work.", "प्रीव्यू नहीं बन पाया।");

  const start = async (preset: string) => {
    if (!projectId) return;
    setError(null);
    setStarting(preset);
    const r = await safeAction(() => previewStyle(projectId, preset));
    setStarting(null);
    if (!r.ok) {
      if ("left" in r && typeof r.left === "number") setLeft(r.left);
      setError(r.error);
      return;
    }
    setLeft(r.left);
    setByPreset((all) => ({
      ...all,
      [preset]: { previewId: r.previewId, started: Date.now(), status: "working", progress: 0 },
    }));
  };

  useEffect(() => {
    if (!projectId) return;
    const working = Object.entries(byPreset).filter(([, p]) => p.status === "working");
    if (!working.length) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      const next: Record<string, Partial<Preview>> = {};
      for (const [preset, p] of working) {
        if (Date.now() - p.started > PREVIEW_TIMEOUT_MS) {
          next[preset] = { status: "failed", error: tooLong };
          continue;
        }
        const r = await safeAction(() => stylePreviewStatus(projectId, p.previewId));
        if (!r.ok) next[preset] = { status: "failed", error: r.error };
        else
          next[preset] = {
            status: r.status,
            progress: r.progress,
            url: r.url,
            error: r.status === "failed" ? (r.error ?? failedText) : undefined,
          };
      }
      if (!live) return;
      // a new object every round, so the effect runs again while any preview is working
      setByPreset((all) => {
        const out = { ...all };
        for (const [preset, patch] of Object.entries(next))
          if (out[preset]) out[preset] = { ...out[preset]!, ...patch };
        return out;
      });
    }, PREVIEW_POLL_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [byPreset, projectId, tooLong, failedText]);

  return { byPreset, left, starting, error, start };
}

/** Which cards are on screen (by data-id), so only those play their demo. */
function useInView(root: React.RefObject<HTMLDivElement | null>) {
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) =>
        setIds((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.id;
            if (!id) continue;
            if (e.isIntersecting) next.add(id);
            else next.delete(id);
          }
          return next;
        }),
      { root: el, threshold: 0.6 },
    );
    el.querySelectorAll<HTMLElement>(".sm-car-item").forEach((item) => io.observe(item));
    return () => io.disconnect();
  }, [root]);
  return ids;
}

/** Reduced motion, or a phone on data saver: stills only, no demos playing. */
function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const saver = Boolean(
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
    );
    const update = () => setReduced(mq.matches || saver);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}
