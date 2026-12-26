"use client";

import Image from "next/image";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveKit, type Kit } from "@/app/dashboard/kits";
import { reviseReel } from "@/app/dashboard/actions";
import { safeAction } from "@/lib/safe-action";
import { ChangeByText } from "./change-by-text";

export type Scene = { id: string; type: string; t0: number; t1: number; label: string };
type Version = { version: number; summary: string; url?: string; canRestore: boolean };
type Props = {
  projectId: string;
  output: string;
  source?: string;
  scenes: Scene[];
  versions: Version[];
  images: { id: string; label: string }[];
  version: number;
  busy: boolean;
  remaining: number;
  editable: boolean;
  kit?: Omit<Kit, "id">;
  preview?: string;
  /** the Words tab: cut words and fix captions (the edit room) */
  words?: ReactNode;
  /** the Export tab: other shapes, the share copy, stock footage credits */
  exportPanel?: ReactNode;
};

type Tab = "words" | "scenes" | "look" | "export";
/** One player, four tabs, one line each on what the tab does. */
const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: "words", label: "Words", hint: "Tap a word to cut it, or fix how a caption is spelled." },
  { id: "scenes", label: "Scenes", hint: "Pick a moment to move, swap or remove its graphic." },
  { id: "look", label: "Look", hint: "Change the motion, colours, captions or sounds by typing." },
  {
    id: "export",
    label: "Export",
    hint: "Download for Reels, Shorts and TikTok, or other shapes.",
  },
];

export function ResultStudio({
  projectId,
  output,
  source,
  scenes,
  versions,
  images,
  version,
  busy,
  remaining,
  editable,
  kit,
  preview,
  words,
  exportPanel,
}: Props) {
  const router = useRouter();
  const player = useRef<HTMLVideoElement>(null);
  const resume = useRef(0);
  const [view, setView] = useState("final");
  const [guide, setGuide] = useState("off");
  const [selected, select] = useState("");
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState("");
  const [covers, setCovers] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [working, start] = useTransition();
  const [making, setMaking] = useState(false);
  const [confirm, setConfirm] = useState("");
  const tabs = TABS.filter((t) => t.id !== "words" || Boolean(words));
  const [tab, setTab] = useState<Tab>(words ? "words" : "scenes");
  const scene = scenes.find((s) => s.id === selected);
  const prior = versions.find((v) => String(v.version) === view);
  const disabled = busy || working || remaining <= 0;
  useEffect(() => {
    if (!preview || !scenes.length || busy) return;
    let cancelled = false;
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    const canvas = document.createElement("canvas");
    canvas.width = 90;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");
    let i = 0;
    const next = () => {
      const s = scenes[i];
      if (cancelled || !s || i >= 24) return;
      v.currentTime = Math.max(0.01, Math.min(v.duration - 0.05, s.t0 + (s.t1 - s.t0) * 0.55));
    };
    v.onloadedmetadata = next;
    v.onseeked = () => {
      const s = scenes[i++];
      if (cancelled || !s || !ctx) return;
      try {
        ctx.drawImage(v, 0, 0, 90, 160);
        const url = canvas.toDataURL("image/jpeg", 0.82);
        setThumbs((old) => ({ ...old, [s.id]: url }));
        next();
      } catch {
        /* Timestamps remain available when storage disallows canvas reads. */
      }
    };
    v.src = preview;
    return () => {
      cancelled = true;
      v.onseeked = null;
      v.onloadedmetadata = null;
      v.removeAttribute("src");
      v.load();
    };
  }, [preview, scenes, busy]);
  function switchView(next: string) {
    resume.current = player.current?.currentTime ?? 0;
    setView(next);
    setLoop(false);
    select("");
    setConfirm("");
    setError("");
  }
  function choose(s: Scene) {
    select(s.id);
    setLoop(true);
    setConfirm("");
    setError("");
    if (player.current) {
      player.current.currentTime = s.t0;
      void player.current.play().catch(() => {});
    }
  }
  function change(request: string, options: Record<string, unknown>) {
    if (confirm !== request) {
      setConfirm(request);
      return;
    }
    setConfirm("");
    setError("");
    start(async () => {
      const r = await safeAction(() =>
        reviseReel({ projectId, request, baseVersion: version, ...options }),
      );
      if (!r.ok) setError(r.error);
      else {
        switchView("final");
        router.refresh();
      }
    });
  }
  async function makeCovers() {
    const video = player.current;
    if (!video || !Number.isFinite(video.duration)) {
      setError("Wait for the video to load, then try again.");
      return;
    }
    setCovers([]);
    setMaking(true);
    setError("");
    video.pause();
    setLoop(false);
    const original = video.currentTime;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d")!;
      const results: string[] = [];
      const alternatives = [0.15, 0.38, 0.62, 0.85]
        .map((f) => f * video.duration)
        .sort((a, b) => Math.abs(b - original) - Math.abs(a - original))
        .slice(0, 2)
        .sort((a, b) => a - b);
      for (const t of [original, ...alternatives]) {
        if (Math.abs(video.currentTime - t) > 0.01)
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("Seek timeout")), 6000);
            video.addEventListener(
              "seeked",
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
            video.currentTime = t;
          });
        ctx.drawImage(video, 0, 0);
        results.push(canvas.toDataURL("image/jpeg", 0.95));
      }
      const unique = [...new Set(results)];
      setCovers(unique);
      if (unique.length < 3)
        setError(
          "Some frames were identical. Check that the video can seek, then choose another moment.",
        );
    } catch {
      setError("Could not read this video. Reload the project and try again.");
    } finally {
      video.currentTime = original;
      setMaking(false);
    }
  }
  const chip =
    "rounded-full border border-border px-3 py-2 text-sm hover:bg-raised disabled:opacity-40";
  return (
    <section
      id="download"
      className="border-border bg-surface my-6 grid min-w-0 gap-5 rounded-2xl border p-3 sm:p-5 lg:grid-cols-[minmax(260px,390px)_1fr]"
    >
      <div className="min-w-0 self-start lg:sticky lg:top-5">
        <div className="relative mx-auto aspect-[9/16] w-full max-w-[36.5625vh] overflow-hidden rounded-xl bg-black">
          <video
            key={view}
            ref={player}
            className="absolute inset-0 size-full object-contain"
            controls
            playsInline
            crossOrigin="anonymous"
            src={prior?.url ?? (view === "original" ? source : output)}
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = Math.min(resume.current, e.currentTarget.duration);
            }}
            onTimeUpdate={(e) => {
              if (loop && scene && e.currentTarget.currentTime >= scene.t1)
                e.currentTarget.currentTime = scene.t0;
            }}
          />
          {guide !== "off" && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 border border-dashed border-white/90 shadow-[0_0_0_800px_rgba(0,0,0,.4)]"
              style={
                guide === "reel"
                  ? { top: "11%", bottom: "21%", right: "14%", left: "6%" }
                  : { top: "14.84%", bottom: "14.84%" }
              }
            />
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <select
            className="input max-w-44"
            aria-label="Compare footage"
            value={view}
            disabled={making}
            onChange={(e) => switchView(e.target.value)}
          >
            <option value="final">Edited reel</option>
            {source && <option value="original">Source footage</option>}
            {versions
              .filter((v) => v.url && v.version !== version)
              .map((v) => (
                <option key={v.version} value={v.version}>
                  Version {v.version}
                </option>
              ))}
          </select>
          <select
            aria-label="Crop guide"
            className="input max-w-40"
            value={guide}
            onChange={(e) => setGuide(e.target.value)}
          >
            <option value="off">Guides off</option>
            <option value="reel">Reel safe area</option>
            <option value="crop">4:5 crop</option>
          </select>
        </div>
        {guide !== "off" && (
          <p className="text-muted mt-2 text-center text-xs">
            Approximate guide · hidden in downloads
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">Your reel</h2>
          <a download href={output} className="button">
            {busy ? "Download previous MP4" : "Download final MP4"}
          </a>
        </div>
        {source && (view === "final" || view === "original") && (
          <div
            className="bg-raised flex rounded-xl p-1"
            role="group"
            aria-label="Compare this moment"
          >
            {(["original", "final"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={view === mode}
                disabled={making}
                onClick={() => switchView(mode)}
                className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${view === mode ? "bg-surface shadow-sm" : "text-muted"}`}
              >
                {mode === "original" ? "Before" : "After"}
              </button>
            ))}
          </div>
        )}
        {busy && (
          <p className="text-muted text-sm">
            Your last export stays available while the new version renders.
          </p>
        )}
        {view === "original" && (
          <p>Source playback uses the same timestamp. Cuts may shift the spoken line.</p>
        )}
        <div
          className="border-border flex gap-1 border-b"
          role="tablist"
          aria-label="Edit your reel"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="reel-tab-panel"
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3 py-2.5 text-[15px] font-semibold ${tab === t.id ? "border-current" : "text-muted hover:text-text border-transparent"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div
          id="reel-tab-panel"
          role="tabpanel"
          aria-labelledby={`tab-${tab}`}
          className="space-y-4"
        >
          <p className="text-muted text-sm">{TABS.find((t) => t.id === tab)?.hint}</p>
          {tab === "words" && words}
          {tab === "export" && exportPanel}
          {tab !== "words" && tab !== "export" && view !== "final" && (
            <p className="text-muted text-sm">Switch to “After” to change the edited reel.</p>
          )}
          {tab === "look" && view === "final" && (
            <>
              <button type="button" className={chip} disabled={making} onClick={makeCovers}>
                {making ? "Finding frames…" : "Create 3 covers"}
              </button>
              {kit && (
                <button
                  type="button"
                  className={chip}
                  disabled={saved || working}
                  onClick={() =>
                    start(async () => {
                      const r = await safeAction(() => saveKit(kit));
                      if (!r.ok) setError(r.error);
                      else setSaved(true);
                    })
                  }
                >
                  {saved ? "Brand kit saved" : "Save preset & brand"}
                </button>
              )}
              {covers.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {covers.map((url, i) => (
                    <a
                      key={i}
                      href={url}
                      download={"cover-" + (i + 1) + ".jpg"}
                      className="text-sm"
                    >
                      <Image
                        unoptimized
                        width={360}
                        height={640}
                        className="mb-1 rounded-lg"
                        src={url}
                        alt={"Cover " + (i + 1)}
                      />
                      {i === 0 ? "Current frame" : "Option " + (i + 1)} ↓
                    </a>
                  ))}
                </div>
              )}
            </>
          )}
          {tab === "scenes" && view === "final" && (
            <>
              {!editable && (
                <p className="text-muted text-sm">This kind of reel has no scenes to change.</p>
              )}
              {editable && (
                <Link
                  href={`/dashboard/p/${projectId}/edit`}
                  aria-disabled={busy || undefined}
                  className={`border-border bg-raised flex items-center justify-between gap-3 rounded-xl border p-3 ${
                    busy ? "pointer-events-none opacity-50" : "hover:border-amber-400"
                  }`}
                >
                  <span>
                    <span className="block font-semibold">Edit by hand</span>
                    <span className="text-muted block text-sm">
                      Drag, resize and retype graphics, swap photos, remove borders. See it live, then render once.
                    </span>
                  </span>
                  <span aria-hidden className="text-xl">→</span>
                </Link>
              )}
              {editable && scenes.length > 0 && (
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">Scenes & graphics</h3>
                    <span className="text-muted text-sm">{scenes.length} moments</span>
                  </div>
                  <div className="mt-2 flex snap-x gap-2 overflow-x-auto pb-3">
                    {scenes.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="border-border hover:bg-raised w-40 shrink-0 snap-start rounded-lg border p-3 text-left aria-pressed:border-current"
                        aria-pressed={scene === s}
                        disabled={making}
                        onClick={() => choose(s)}
                      >
                        {thumbs[s.id] && (
                          <Image
                            unoptimized
                            className="mb-2 h-24 w-full rounded-md object-cover object-[center_30%]"
                            src={thumbs[s.id]!}
                            width={90}
                            height={160}
                            alt=""
                          />
                        )}
                        <span className="text-muted block text-xs">
                          {s.t0.toFixed(1)}s · {s.type.replace(/([A-Z])/g, " $1")}
                        </span>
                        <span className="mt-2 line-clamp-2 text-sm font-semibold">{s.label}</span>
                      </button>
                    ))}
                  </div>
                  {scene && (
                    <div className="bg-raised space-y-3 rounded-xl p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label>
                          <input
                            type="checkbox"
                            checked={loop}
                            onChange={(e) => setLoop(e.target.checked)}
                          />{" "}
                          Loop selection
                        </label>
                        <button
                          type="button"
                          className="underline"
                          onClick={() => {
                            select("");
                            setLoop(false);
                            setConfirm("");
                          }}
                        >
                          Edit whole reel
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {["posterText", "counter"].includes(scene.type) &&
                          ["raise", "lower"].map((operation) => (
                            <button
                              type="button"
                              key={operation}
                              disabled={disabled}
                              className={chip}
                              onClick={() =>
                                change(operation + " title", { operation, elementId: scene.id })
                              }
                            >
                              {operation === "raise" ? "Move up" : "Move down"}
                            </button>
                          ))}
                        {scene.type === "imageCard" &&
                          images.map((img) => (
                            <button
                              type="button"
                              key={img.id}
                              className={chip}
                              disabled={disabled}
                              onClick={() =>
                                change("Replace with " + img.label, {
                                  elementId: scene.id,
                                  operation: "replace",
                                  imageId: img.id,
                                })
                              }
                            >
                              Use {img.label}
                            </button>
                          ))}
                        <button
                          type="button"
                          disabled={disabled}
                          className={chip}
                          onClick={() =>
                            change("Remove graphic", { elementId: scene.id, operation: "remove" })
                          }
                        >
                          Remove graphic
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {editable && scene && (
                <ChangeByText
                  key={selected}
                  projectId={projectId}
                  busy={disabled}
                  baseVersion={version}
                  elementId={scene.id}
                />
              )}
            </>
          )}
          {tab === "look" && view === "final" && (
            <>
              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">Motion</span>
                  {["Calm", "Balanced", "Punchy"].map((tone) => (
                    <button
                      type="button"
                      className={chip}
                      key={tone}
                      disabled={disabled}
                      onClick={() => change("Set motion to " + tone, { tone })}
                    >
                      {tone}
                    </button>
                  ))}
                </div>
              )}
              {editable && (
                <ChangeByText projectId={projectId} busy={disabled} baseVersion={version} />
              )}
            </>
          )}
          {editable && versions.length > 1 && (tab === "look" || prior) && (
            <details open={!!prior || undefined}>
              <summary className="cursor-pointer font-semibold">Design history</summary>
              {versions.map((v) => (
                <div
                  key={v.version}
                  className="border-border mt-2 flex flex-wrap items-center gap-2 border-t py-2 text-sm"
                >
                  <span className="mr-auto">
                    v{v.version} · {v.summary}
                  </span>
                  {v.url && v.version !== version && (
                    <button
                      className={chip}
                      type="button"
                      onClick={() => switchView(String(v.version))}
                    >
                      Watch
                    </button>
                  )}
                  {v.version !== version && v.canRestore && (
                    <button
                      type="button"
                      className={chip}
                      disabled={disabled}
                      onClick={() => change("Restore design v" + v.version, { restore: v.version })}
                    >
                      Restore design
                    </button>
                  )}
                </div>
              ))}
              <p className="text-muted text-xs">
                Restoring creates a new version and keeps the current transcript. Earlier cuts are
                view only.
              </p>
            </details>
          )}
        </div>
        {editable && (tab === "scenes" || tab === "look") && (
          <p className="text-muted text-xs">
            {busy ? "Rendering in progress. " : ""}
            {remaining} of 10 design changes left · Edits and restores refresh the final video.
          </p>
        )}
        {confirm && (
          <p role="status" className="font-medium">
            {confirm} — press the same button again to confirm.
          </p>
        )}
        {working && <p role="status">Submitting your edit…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
