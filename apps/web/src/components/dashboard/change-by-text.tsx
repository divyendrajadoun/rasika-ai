"use client";

import { Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reviseReel } from "@/app/dashboard/actions";
import { safeAction } from "@/lib/safe-action";

const IDEAS = [
  "Make the captions yellow and bigger",
  "Switch to the Dark iOS style",
  "Remove the sound effects",
  "Fewer graphics, keep it clean",
  "Change the end card to “Follow for more”",
];

/**
 * Change a finished reel by typing: the request goes to the worker, which revises the edit (style,
 * graphics, captions, sound, end card) and renders it again. The spoken words stay as they are.
 */
export function ChangeByText({ projectId, busy }: { projectId: string; busy: boolean }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();

  const send = () => {
    setError(null);
    start(async () => {
      const r = await safeAction(() => reviseReel({ projectId, request: text }));
      if (!r.ok) return setError(r.error);
      setSent(true);
      setText("");
      router.refresh();
    });
  };

  return (
    <section className="bg-surface mt-6 space-y-3 rounded-[8px] p-5" aria-labelledby="change-by-text">
      <div className="flex items-start gap-3">
        <Wand2 className="text-accent mt-1 size-5 flex-none" aria-hidden />
        <div>
          <h3 id="change-by-text" className="font-semibold">
            Change it by typing
          </h3>
          <p className="text-muted text-[14px]">
            Tell Rasika what to change: the style, colours, captions, graphics, sounds or the end card.
            Your spoken words stay as they are (cut those in the editor above). Free, up to 10 changes per reel.
          </p>
        </div>
      </div>
      <textarea
        className="input min-h-24"
        maxLength={1000}
        placeholder="e.g. make the captions yellow, use the Mikku Royal style and remove the stick figure at 20 s"
        value={text}
        disabled={busy || pending}
        onChange={(e) => {
          setText(e.target.value);
          setSent(false);
        }}
        aria-label="What to change"
      />
      <div className="flex flex-wrap gap-2">
        {IDEAS.map((idea) => (
          <button
            key={idea}
            type="button"
            disabled={busy || pending}
            onClick={() => setText((t) => (t.trim() ? `${t.trim()}; ${idea.toLowerCase()}` : idea))}
            className="border-border hover:bg-raised h-8 rounded-full border px-3 text-[13px] disabled:opacity-40"
          >
            {idea}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="button"
          disabled={busy || pending || text.trim().length < 3}
          onClick={send}
        >
          {pending ? "Sending…" : "Make this change"}
        </button>
        {busy && <span className="text-muted text-[13px]">Wait for the current render to finish.</span>}
        {sent && !busy && (
          <span className="text-muted text-[13px]">Got it. The new version appears here when it is rendered.</span>
        )}
      </div>
      {error && (
        <p className="text-[14px] text-[var(--ter)]" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
