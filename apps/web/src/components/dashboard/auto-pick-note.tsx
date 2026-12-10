import { briefKind } from "@/config/briefs";
import { allPresetCards } from "@/config/presets";
import type { AutoPicked } from "@/db/schema";

/** "Let Rasika choose": what the editor picked for this take, and why (worker autopick.py). */
export function AutoPickNote({ picked }: { picked: AutoPicked }) {
  if (picked.skipped) {
    return (
      <div className="bg-surface mt-6 rounded-[8px] p-4 text-[14px]">
        <p className="font-medium">Rasika could not choose the styles this time</p>
        <p className="text-muted mt-1">The edit went ahead with the default settings.</p>
      </div>
    );
  }
  const style = allPresetCards.find((c) => c.tokens.id === picked.preset)?.tokens.name;
  const used = [
    style && `${style} style`,
    picked.cleanCut && "clean cut",
    picked.hookFirst && "hook first",
    picked.broll && "stock B-roll",
    picked.animated &&
      `${picked.animatedCount ?? 2} animated scene${picked.animatedCount === 1 ? "" : "s"}`,
    ...(picked.motionCutins ?? []).map((k) => briefKind(k)?.title.toLowerCase() ?? k),
    picked.music && "music bed",
  ].filter(Boolean) as string[];
  const why = Object.values(picked.why ?? {});
  return (
    <div className="bg-surface mt-6 rounded-[8px] p-4 text-[14px]">
      <p className="font-medium">Rasika chose: {used.join(" · ") || "a plain clean edit"}</p>
      {why.length > 0 && (
        <ul className="text-muted mt-2 list-disc space-y-1 pl-5">
          {why.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <p className="text-muted mt-2">
        Motion graphics are placed when the edit is designed; any that would not fit are left out.
      </p>
    </div>
  );
}
