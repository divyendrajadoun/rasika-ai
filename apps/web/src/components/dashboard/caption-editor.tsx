"use client";

import { Captions } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { saveCaptions } from "@/app/dashboard/actions";
import { captionLines, type Word } from "@/lib/caption-edit";
import { safeAction } from "@/lib/safe-action";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Fix the captions: the transcript as short timed lines the user can retype (a misheard name, a
 * spelling, Hinglish written the way they like). Saving keeps the timings and renders the reel
 * again on its current edit. To cut what was said, use the editor.
 */
export function CaptionEditor({
  projectId,
  version,
  words,
  busy,
}: {
  projectId: string;
  version: number;
  words: Word[];
  busy: boolean;
}) {
  const lines = useMemo(() => captionLines(words), [words]);
  const [text, setText] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const edits = lines.filter((l) => text[l.i0] !== undefined && text[l.i0] !== l.text);

  const save = () => {
    setError(null);
    start(async () => {
      const r = await safeAction(() =>
        saveCaptions({
          projectId,
          version,
          edits: edits.map((l) => ({ i0: l.i0, i1: l.i1, text: text[l.i0]! })),
        }),
      );
      if (!r.ok) return setError(r.error);
      setText({});
      setSaved(true);
      router.refresh();
    });
  };

  return (
    <details className="bg-surface mt-6 rounded-[8px] p-5">
      <summary className="flex cursor-pointer items-center gap-3 font-semibold">
        <Captions className="text-accent size-5 flex-none" aria-hidden />
        Edit captions
        <span className="text-muted text-[13px] font-normal">({lines.length} lines)</span>
      </summary>
      <p className="text-muted mt-3 text-[14px]">
        Retype any line to fix a word, a name or the spelling. The timing stays; the reel is rendered
        again with your captions. To cut words from the video itself, use the editor above.
      </p>
      <ol className="mt-4 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
        {lines.map((l) => {
          const v = text[l.i0] ?? l.text;
          return (
            <li key={l.i0} className="flex items-center gap-3">
              <span className="text-muted w-10 flex-none text-right text-[12px] tabular-nums">
                {fmt(words[l.i0]!.t)}
              </span>
              <input
                className={"input flex-1 " + (v !== l.text ? "border-[var(--ter)]" : "")}
                value={v}
                maxLength={400}
                disabled={busy || pending}
                aria-label={`Caption at ${fmt(words[l.i0]!.t)}`}
                onChange={(e) => {
                  setText((t) => ({ ...t, [l.i0]: e.target.value }));
                  setSaved(false);
                }}
              />
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="button"
          disabled={busy || pending || edits.length === 0}
          onClick={save}
        >
          {pending ? "Saving…" : `Save captions${edits.length ? ` (${edits.length} changed)` : ""}`}
        </button>
        {edits.length > 0 && !pending && (
          <button type="button" className="text-muted text-[14px] underline" onClick={() => setText({})}>
            Undo changes
          </button>
        )}
        {busy && <span className="text-muted text-[13px]">Wait for the current render to finish.</span>}
        {saved && !busy && (
          <span className="text-muted text-[13px]">Saved. The reel is being rendered with your captions.</span>
        )}
      </div>
      {error && (
        <p className="mt-2 text-[14px] text-[var(--ter)]" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
