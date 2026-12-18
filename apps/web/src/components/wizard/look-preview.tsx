"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Plan, type StyleTokens } from "@rasika/schema";
import type { Engine } from "@rasika/engine";
import { demoSrc, presetCards } from "@/config/presets";
import { directionsFor } from "@/lib/directions";

function Sample({
  style,
  src,
  text,
  captions,
}: {
  style: StyleTokens;
  src: string;
  text: string;
  captions: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [paused, pause] = useState(false);
  const engine = useRef<Engine | null>(null);
  useEffect(() => {
    let disposed = false,
      frame = 0;
    let resize: ResizeObserver | undefined;
    setError(false);
    pause(false);
    void import("@rasika/engine")
      .then(async ({ createEngine }) => {
        const node = root.current;
        if (!node || disposed) return;
        const mode =
          style.motion.framing === "full"
            ? "full"
            : style.id === "detail-study" || style.id === "archive-story"
              ? "arch"
              : style.motion.framing === "framed" ||
                  [
                    "two-scripts",
                    "build-answer",
                    "depth-type",
                    "proof-screen",
                    "room-tour",
                  ].includes(style.id)
                ? "card"
                : "full";
        const line = text.trim().slice(0, 40) || "Your story";
        const plan = Plan.parse({
          version: 1,
          meta: { durationSec: 5, fps: 30, width: 1080, height: 1920, language: "en" },
          style,
          subject: {
            faceBox: { x: 300, y: 605, w: 480, h: 650 },
            freeZone: { x: 0, y: 120, w: 1080, h: 430 },
          },
          videoModes: [{ t: 0, mode }],
          captions: { enabled: captions },
          sfx: {},
          elements: style.id === "build-answer" ? [{
            id: "lesson", type: "chips", x: 240, y: 180, size: 58, t0: 0, t1: 4.9,
            items: ["Light", "Sound", "Framing"].map((text, i) => ({ text, at: i * 1.4 })),
          }] : [
            {
              id: "headline",
              type: "posterText",
              t0: 0,
              t1: 4.9,
              top: 190,
              lines: [
                {
                  font: "kicker",
                  text: style.id === "two-scripts" ? "AAPKI PASAND" : "01  /  THE STORY",
                  size: 42,
                },
                {
                  font:
                    style.id === "two-scripts"
                      ? "devanagari"
                      : style.id === "quiet-luxury" || style.id === "detail-study"
                        ? "serif"
                        : "anton",
                  text: style.id === "two-scripts" ? "आपकी पसंद" : line,
                  size: Math.max(34, Math.min(148, Math.floor(1180 / line.length))),
                },
              ],
            },
          ],
        });
        const e = createEngine(node, {
          plan,
          assets: { images: {}, video: src },
          assetMode: "video",
          muted: true,
          grain: false,
          fontBaseUrl: "/engine/fonts",
          transcript: "See your story come to life one word at a time"
            .split(" ")
            .map((w, i) => ({ w, t: i * 0.44 })),
        });
        engine.current = e;
        const fit = () => {
          e.stage.style.transform = "scale(" + node.clientWidth / 1080 + ")";
        };
        resize = new ResizeObserver(fit);
        resize.observe(node);
        fit();
        const v = e.video!;
        v.onerror = () => {
          if (!disposed) setError(true);
        };
        v.loop = true;
        await e.ready;
        if (disposed) return;
        const tick = () => {
          if (disposed) return;
          if (v.currentTime >= 5) v.currentTime = 0;
          if (!v.paused || v.currentTime === 0) void e.renderFrame(v.currentTime, { seek: false });
          frame = requestAnimationFrame(tick);
        };
        tick();
        await v.play().catch(() => pause(true));
      })
      .catch(() => {
        if (!disposed) setError(true);
      });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize?.disconnect();
      engine.current?.dispose();
      engine.current = null;
    };
  }, [style, src, text, captions]);
  return (
    <div className="relative">
      <div ref={root} className="relative aspect-[9/16] overflow-hidden rounded-xl bg-black" />
      {error ? (
        <p className="absolute inset-2 bg-black p-3 text-sm text-white">
          Clip preview unavailable. Try the demo.
        </p>
      ) : (
        <button
          type="button"
          className="absolute bottom-2 left-2 rounded-full bg-black/80 px-3 py-1 text-sm text-white"
          onClick={() => {
            const v = engine.current?.video;
            if (!v) return;
            if (v.paused)
              void v
                .play()
                .then(() => pause(false))
                .catch(() => setError(true));
            else {
              v.pause();
              pause(true);
            }
          }}
        >
          {paused ? "Play" : "Pause"}
        </button>
      )}
    </div>
  );
}

export function LookPreview({
  src,
  context,
  language,
  saved,
  preset,
  captions,
  onPick,
}: {
  src?: string;
  context: string;
  language: string;
  saved?: string;
  preset: string;
  captions: boolean;
  onPick: (id: string) => void;
}) {
  const picks = directionsFor(context, language, saved);
  const [own, setOwn] = useState(!!src);
  const [view, setView] = useState<string>(preset);
  const [headline, setHeadline] = useState("");
  useEffect(() => {
    setView(preset);
  }, [preset]);
  const current = presetCards.find((p) => p.tokens.id === (view ?? preset)) ?? presetCards[0]!;
  const style = current.tokens;
  return (
    <section className="border-border bg-surface mb-6 grid gap-5 rounded-2xl border p-4 sm:grid-cols-[minmax(170px,240px)_1fr] sm:p-6">
      <div className="mx-auto w-full max-w-52 sm:max-w-none">
        {own && src ? (
          <Sample style={style} src={src} text={headline} captions={captions} />
        ) : (
          <video
            key={style.id}
            src={demoSrc(style.id, "mp4")}
            poster={demoSrc(style.id, "jpg")}
            controls
            muted
            playsInline
            autoPlay
            loop
            className="aspect-[9/16] w-full rounded-xl bg-black"
          />
        )}
        {src && (
          <button
            type="button"
            className="mt-2 w-full text-sm underline"
            onClick={() => setOwn(!own)}
          >
            {own ? "Watch studio demo" : "Try on my clip"}
          </button>
        )}
      </div>
      <div className="min-w-0">
        <p className="label">Three directions</p>
        <h2 className="mb-2 text-2xl font-semibold tracking-tight">{style.name}</h2>
        <p className="text-muted mb-4 text-sm">
          {own && src
            ? "Five-second look test on your footage with sample text. No credits used."
            : style.tagline}
        </p>
        <div className="space-y-2">
          {picks.map(({ id, reason }) => {
            const card = presetCards.find((c) => c.tokens.id === id);
            if (!card) return null;
            return (
              <button
                type="button"
                key={id}
                aria-pressed={style.id === id}
                className="border-border hover:bg-raised flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left aria-pressed:border-current"
                onClick={() => setView(id)}
              >
                <Image
                  width={40}
                  height={56}
                  unoptimized
                  alt=""
                  className="h-14 w-10 rounded-md object-cover"
                  src={demoSrc(id, "jpg")}
                />
                <span className="min-w-0">
                  <span className="block font-semibold">{card.tokens.name}</span>
                  <span className="text-muted block text-sm">{reason}</span>
                </span>
              </button>
            );
          })}
        </div>
        {src && own && style.id !== "two-scripts" && style.id !== "build-answer" && (
          <input
            className="input mt-3"
            aria-label="Sample headline"
            placeholder="Test your own headline"
            maxLength={40}
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
          />
        )}
        <button
          type="button"
          disabled={preset === style.id}
          className="button mt-4"
          onClick={() => onPick(style.id)}
        >
          {preset === style.id ? "Selected · " : "Use "}
          {style.name}
        </button>
        {preset !== style.id && (
          <p className="text-muted mt-2 text-sm">
            Current choice · {presetCards.find((p) => p.tokens.id === preset)?.tokens.name}
          </p>
        )}
      </div>
    </section>
  );
}
