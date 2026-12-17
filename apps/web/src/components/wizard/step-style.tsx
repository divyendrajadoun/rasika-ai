"use client";

import { useRef, useState } from "react";
import { LookPreview } from "./look-preview";
import {
  newLooks,
  FAMILY_LABEL,
  PRESET_HOW_TO,
  PRESET_SOURCE,
  SFX_LABEL,
  demoSrc,
  presetCards,
  type PresetCard,
} from "@/config/presets";
import { FamilyChips, useStyleFilter } from "@/components/style-filter";
import { cn } from "@/lib/utils";

const studioCollection = presetCards.filter((c) => newLooks.has(c.tokens.id));

export interface StyleState {
  preset: string;
  text: string;
  captions: boolean;
  sfxIntensity: number;
  music: boolean;
  language: "auto" | "en" | "hi" | "hinglish";
  /** cut stock footage (Pexels) into the reel */
  broll: boolean;
  /** cut the ums, repeats and long pauses out of the take before editing */
  cleanCut: boolean;
  /** move the strongest line to the first two seconds (implies the clean cut) */
  hookFirst: boolean;
  /** animated scenes drawn in code (the Animate studio) cut in over the speaker on key lines */
  animated?: boolean;
  animatedCount?: number;
  /** the look of those scenes, e.g. "paper cut-out, warm" (empty: the style's own colours) */
  animatedLook?: string;
  /** let the AI choose: the worker reads the take and picks the style and every skill (autopick.py) */
  auto?: boolean;
}

export function StepStyle({
  value,
  onChange,
  stockEnabled = false,
  fromReference = false,
  recorded = false,
  src,
  context = "",
  saved,
}: {
  src?: string;
  context?: string;
  saved?: string;
  value: StyleState;
  onChange: (v: StyleState) => void;
  /** the worker has a Pexels key */
  stockEnabled?: boolean;
  /** "Match a reference": the look is copied from the uploaded reel, so no preset is offered */
  fromReference?: boolean;
  /** the source is a recorded take (not generated speech): offer the clean cut */
  recorded?: boolean;
}) {
  const set = (patch: Partial<StyleState>) => onChange({ ...value, ...patch });
  const [collection, setCollection] = useState(false);
  const filter = useStyleFilter(collection ? studioCollection : presetCards);
  const [expanded, expand] = useState(false);
  const auto = Boolean(value.auto) && recorded && !fromReference;
  return (
    <div className="space-y-8">
      {recorded && !fromReference && (
        <label
          className={cn(
            "bg-surface flex cursor-pointer items-start justify-between gap-4 rounded-[8px] border p-5",
            auto && "ring-text ring-2",
          )}
        >
          <span>
            <span className="block font-semibold">Let Rasika choose (recommended if unsure)</span>
            <span className="text-muted-foreground mt-1 block text-[14px]">
              The AI watches your video and picks what makes it best: the style, the clean cut and
              hook, stock B-roll, animated scenes, motion graphics (graphs, lists, chats, before and
              after…), music and sound. You see why on the project page, and can change anything
              after.
            </span>
          </span>
          <input
            type="checkbox"
            className="mt-1 size-5 accent-[var(--ter)]"
            checked={auto}
            onChange={(e) => set({ auto: e.target.checked })}
          />
        </label>
      )}
      {auto ? null : fromReference ? (
        <div className="bg-surface rounded-[8px] p-5">
          <p className="font-medium">The look comes from your reference reel</p>
          <p className="text-muted mt-1 text-[14px]">
            We measure its cuts, camera moves, colours, type, captions and texture, write a style
            from them, and edit your take that way. Your words and footage stay yours; the reference
            is only measured, never reused.
          </p>
        </div>
      ) : (
        <div>
          <LookPreview
            src={src}
            saved={saved}
            context={context + " " + value.text}
            language={value.language}
            captions={value.captions}
            preset={value.preset}
            onPick={(preset) => set({ preset })}
          />
          <details className="mb-4">
            <summary className="cursor-pointer py-3 font-semibold">
              Explore all {presetCards.length} looks
            </summary>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <p className="label mb-0">Style</p>
              <p className="text-muted-foreground text-[13px]">
                Tap a card to select the look. Play its demo to see the motion.
              </p>
            </div>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="button button-ghost"
                aria-pressed={collection}
                onClick={() => {
                  setCollection(!collection);
                  filter.setFamily("all");
                  filter.setQuery("");
                }}
              >
                {collection ? "Back to all looks" : "New collection ? 10 looks"}
              </button>
              <FamilyChips
                counts={filter.counts}
                total={collection ? studioCollection.length : presetCards.length}
                value={filter.family}
                onChange={filter.setFamily}
              />
              <input
                type="search"
                className="input ml-auto h-9 w-full max-w-xs text-sm"
                placeholder="Search styles…"
                aria-label="Search styles"
                value={filter.query}
                onChange={(e) => filter.setQuery(e.target.value)}
              />
            </div>
            {filter.filtered.length === 0 && (
              <p className="text-muted-foreground mb-3 text-sm">
                No style matches that — try another word.
              </p>
            )}
            <ul
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
              role="radiogroup"
              aria-label="Style preset"
            >
              {(expanded ? filter.filtered : filter.filtered.slice(0, 12)).map((c) => (
                <li key={c.tokens.id} className="min-w-0">
                  <PresetButton
                    card={c}
                    on={value.preset === c.tokens.id}
                    onPick={() => set({ preset: c.tokens.id })}
                  />
                  <details className="mt-1">
                    <summary className="cursor-pointer text-center text-sm">Play demo</summary>
                    <video
                      className="mt-2 w-full rounded-lg"
                      controls
                      playsInline
                      preload="none"
                      src={demoSrc(c.tokens.id, "mp4")}
                    />
                  </details>
                </li>
              ))}
            </ul>
            {!expanded && filter.filtered.length > 12 && (
              <button
                type="button"
                className="button button-ghost mt-3"
                onClick={() => expand(true)}
              >
                Show all {filter.filtered.length} results
              </button>
            )}
          </details>
          {PRESET_HOW_TO[value.preset] && (
            <div className="bg-surface mt-4 rounded-[8px] p-4" aria-live="polite">
              <p className="font-semibold">How to get this look</p>
              <ol className="text-muted-foreground mt-2 list-decimal space-y-1 pl-5 text-[14px]">
                {PRESET_HOW_TO[value.preset]!.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              {PRESET_HOW_TO[value.preset]!.cleanCut && recorded && !value.cleanCut && (
                <button
                  type="button"
                  className="mt-3 text-[14px] font-semibold text-[var(--ter)] underline underline-offset-4"
                  onClick={() => set({ cleanCut: true })}
                >
                  Turn on Clean cut for this look
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div>
        <label htmlFor="style-text" className="label">
          {auto
            ? "Anything Rasika should know? (optional)"
            : fromReference
              ? "Anything to note about the reference? (optional)"
              : "Describe your style (optional)"}
        </label>
        <textarea
          id="style-text"
          className="input min-h-24"
          maxLength={300}
          placeholder={
            auto
              ? "e.g. keep it calm and premium, yellow captions, no stick figures"
              : fromReference
                ? "e.g. copy the yellow captions and the fast cuts; ignore the logo in the corner"
                : "e.g. clean clinic white with navy accents, fewer effects, bigger captions"
          }
          value={value.text}
          onChange={(e) => set({ text: e.target.value })}
        />
        <p className="text-muted-foreground mt-1 text-[13px]">
          {auto
            ? "Rasika follows this while it picks the style and the effects. It never changes your words."
            : fromReference
              ? "The style director reads this alongside the reference. It never changes your words."
              : "We map this to safe design tokens (palette, fonts, pace). It never changes your words."}
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <label className="bg-surface flex items-center justify-between rounded-[8px] p-4">
          <span>
            <span className="block font-semibold">Captions</span>
            <span className="text-muted-foreground text-[13px]">
              In the style&apos;s own format, on the exact word
            </span>
          </span>
          <input
            type="checkbox"
            className="size-5 accent-[var(--ter)]"
            checked={value.captions}
            onChange={(e) => set({ captions: e.target.checked })}
          />
        </label>
        {!auto && (
          <label className="bg-surface flex items-center justify-between rounded-[8px] p-4">
            <span>
              <span className="block font-semibold">Music bed</span>
              <span className="text-muted-foreground text-[13px]">
                Music made for your reel, ducked under your voice
              </span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-[var(--ter)]"
              checked={value.music}
              onChange={(e) => set({ music: e.target.checked })}
            />
          </label>
        )}
        {!auto && (
          <label className="bg-surface block rounded-[8px] p-4">
            <span className="flex items-center justify-between">
              <span className="font-semibold">Sound effects</span>
              <span className="text-muted-foreground text-[13px]">
                {Math.round(value.sfxIntensity * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={value.sfxIntensity}
              onChange={(e) => set({ sfxIntensity: Number(e.target.value) })}
              className="mt-2 w-full accent-[var(--ter)]"
              aria-label="Sound effects intensity"
            />
            <span className="text-muted-foreground mt-1 block text-[13px]">
              The sound kit comes from the style; this sets how loud it lands.
            </span>
          </label>
        )}
        {!auto && (
          <label
            className={cn(
              "bg-surface flex items-center justify-between rounded-[8px] p-4",
              !stockEnabled && "opacity-60",
            )}
          >
            <span>
              <span className="block font-semibold">Stock B-roll</span>
              <span className="text-muted-foreground text-[13px]">
                {stockEnabled
                  ? "Short Pexels clips cut in on the words that need a picture (free, credited)"
                  : "Needs a Pexels API key on the worker (PEXELS_API_KEY) — not set"}
              </span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-[var(--ter)]"
              checked={value.broll && stockEnabled}
              disabled={!stockEnabled}
              onChange={(e) => set({ broll: e.target.checked })}
            />
          </label>
        )}
        {recorded && !auto && (
          <label className="bg-surface flex items-center justify-between rounded-[8px] p-4">
            <span>
              <span className="block font-semibold">Clean cut</span>
              <span className="text-muted-foreground text-[13px]">
                Take out the ums and uhs, words said twice and long pauses before we edit (the cut
                is yours to download)
              </span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-[var(--ter)]"
              checked={Boolean(value.cleanCut)}
              onChange={(e) =>
                set({ cleanCut: e.target.checked, hookFirst: e.target.checked && value.hookFirst })
              }
            />
          </label>
        )}
        {recorded && !auto && (
          <label className="bg-surface flex items-center justify-between rounded-[8px] p-4">
            <span>
              <span className="block font-semibold">Hook first</span>
              <span className="text-muted-foreground text-[13px]">
                Your strongest line plays in the first two seconds, even if you said it later (turns
                on Clean cut)
              </span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-[var(--ter)]"
              checked={Boolean(value.hookFirst)}
              onChange={(e) =>
                set({ hookFirst: e.target.checked, cleanCut: e.target.checked || value.cleanCut })
              }
            />
          </label>
        )}
        {!auto && (
          <div className="bg-surface space-y-3 rounded-[8px] p-4 md:col-span-2">
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block font-semibold">Animated scenes</span>
                <span className="text-muted-foreground text-[13px]">
                  Short animations drawn in code cut in on your key lines while you keep talking,
                  like Animate anything, in this style&apos;s colours or a look you describe. Adds
                  about 5 minutes.
                </span>
              </span>
              <span className="flex items-center gap-3">
                <select
                  aria-label="How many animated scenes"
                  className="input w-auto"
                  value={value.animatedCount ?? 2}
                  disabled={!value.animated}
                  onChange={(e) => set({ animatedCount: Number(e.target.value) })}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n} scene{n === 1 ? "" : "s"}
                    </option>
                  ))}
                </select>
                <input
                  type="checkbox"
                  className="size-5 accent-[var(--ter)]"
                  checked={Boolean(value.animated)}
                  onChange={(e) => set({ animated: e.target.checked })}
                />
              </span>
            </label>
            {value.animated && (
              <input
                className="input"
                maxLength={160}
                placeholder="Look (optional): paper cut-out with tape · soft watercolour · bold flat vector · chalkboard"
                value={value.animatedLook ?? ""}
                onChange={(e) => set({ animatedLook: e.target.value })}
              />
            )}
          </div>
        )}
        <label className="bg-surface block rounded-[8px] p-4">
          <span className="block font-semibold">Language</span>
          <select
            className="input mt-2"
            value={value.language}
            onChange={(e) => set({ language: e.target.value as StyleState["language"] })}
          >
            <option value="auto">Auto-detect (verified)</option>
            <option value="en">English</option>
            <option value="hi">Hindi (Devanagari captions)</option>
            <option value="hinglish">Hinglish</option>
          </select>
        </label>
      </div>
    </div>
  );
}

/** A style card: the real demo render (poster, video on hover/focus), name, motion + sound chips. */
function PresetButton({ card, on, onPick }: { card: PresetCard; on: boolean; onPick: () => void }) {
  const vid = useRef<HTMLVideoElement>(null);
  const id = card.tokens.id;
  const play = () => {
    const v = vid.current;
    if (!v) return;
    if (!v.src) v.src = demoSrc(id, "mp4");
    void v.play().catch(() => undefined);
  };
  const stop = () => {
    const v = vid.current;
    if (!v) return;
    v.pause();
    v.currentTime = 0;
  };
  const m = card.tokens.motion;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      onMouseEnter={play}
      onMouseLeave={stop}
      onFocus={play}
      onBlur={stop}
      className={cn(
        "bg-surface group w-full rounded-[8px] border p-3 text-left transition",
        on && "ring-text ring-2",
      )}
    >
      <div className="relative aspect-[9/16] overflow-hidden rounded-[6px] bg-black" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element -- static demo poster */}
        <img
          src={demoSrc(id, "jpg")}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <video
          ref={vid}
          muted
          loop
          playsInline
          preload="none"
          tabIndex={-1}
          className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        />
        {card.badge && (
          <span className="bg-accent text-accent-ink absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] text-[12px] font-medium">
            {card.badge}
          </span>
        )}
      </div>
      <p className="mt-2 text-base font-medium leading-snug">{card.tokens.name}</p>
      <p className="text-muted-foreground line-clamp-2 text-[13px]">{card.tokens.tagline}</p>
      {PRESET_SOURCE[id] && (
        <p className="text-muted mt-1 truncate text-[12px]" title={PRESET_SOURCE[id]}>
          measured from {PRESET_SOURCE[id]}
        </p>
      )}
      <p className="mt-2 flex flex-wrap gap-1">
        <span className="bg-raised text-text rounded-full px-2 py-0.5 text-[12px]">
          {FAMILY_LABEL[m.family]}
        </span>
        <span className="bg-raised text-text rounded-full px-2 py-0.5 text-[12px]">
          {SFX_LABEL[m.sfxKit]}
        </span>
      </p>
    </button>
  );
}
