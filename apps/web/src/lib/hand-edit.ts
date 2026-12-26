/**
 * "Edit by hand": what a user may change on a graphic without the AI, shared by the editor (to
 * show the controls) and the server action (to apply only these changes to the stored plan).
 *
 * A change never rewrites the plan wholesale: the server takes the saved plan and applies a list of
 * these patches, so a page can only move, resize, retype, re-photo, re-border or delete graphics.
 */
import { z } from "zod";

type El = Record<string, unknown> & { id: string; type: string };

export interface TextField {
  key: string;
  label: string;
  value: string;
  max: number;
}

/** the words on a graphic the user can retype, by element type */
const TEXT: Record<string, Array<[path: string, label: string, max: number]>> = {
  counter: [["label", "Label", 40]],
  stamp: [["text", "Stamp", 24]],
  chapterCard: [
    ["line", "Line", 60],
    ["italicLine", "Second line", 60],
  ],
  lockCard: [
    ["word", "Word", 24],
    ["kicker", "Small line above", 40],
    ["sub", "Line below", 40],
  ],
  strikeLine: [["text", "Text", 40]],
  imageCard: [["label", "Caption", 40]],
  propPunchIn: [["label", "Label", 40]],
};

function get(el: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), el);
}

function set(el: El, path: string, value: unknown): El {
  const keys = path.split(".");
  const root: Record<string, unknown> = structuredClone(el);
  let o: Record<string, unknown> = root;
  for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[keys[keys.length - 1]!] = value;
  return root as El;
}

export function textFields(el: El): TextField[] {
  const rows: Array<[string, string, number]> = [...(TEXT[el.type] ?? [])];
  if (el.type === "posterText" && Array.isArray(el.lines))
    el.lines.forEach((_, i) => rows.push([`lines.${i}.text`, `Line ${i + 1}`, 80]));
  if (el.type === "chips" && Array.isArray(el.items))
    el.items.forEach((_, i) => rows.push([`items.${i}.text`, `Chip ${i + 1}`, 24]));
  if (el.type === "splitCards" && Array.isArray(el.cards))
    el.cards.forEach((_, i) => rows.push([`cards.${i}.label`, `Caption ${i + 1}`, 40]));
  return rows
    .map(([key, label, max]) => ({ key, label, max, value: get(el, key) }))
    .filter((f): f is TextField => typeof f.value === "string");
}

/** the photo slots of a graphic (replace / border on-off) */
export function photoSlots(el: El): Array<{ key: string; frameKey?: string; label: string; imageId: string; frame?: string }> {
  const slot = (key: string, frameKey: string | undefined, label: string) => ({
    key,
    frameKey,
    label,
    imageId: String(get(el, key) ?? ""),
    frame: frameKey ? ((get(el, frameKey) as string | undefined) ?? "polaroid") : undefined,
  });
  if (el.type === "imageCard") return [slot("imageId", "frame", "Photo")];
  if (el.type === "feedPhone") return [slot("imageId", undefined, "Photo")];
  if (el.type === "splitCards" && Array.isArray(el.cards))
    return el.cards.map((_, i) => slot(`cards.${i}.imageId`, `cards.${i}.frame`, `Photo ${i + 1}`));
  return [];
}

/** graphics the editor can pick at all (B-roll and the speaker cut-out are part of the footage) */
export function isHandEditable(el: { type: string }): boolean {
  return el.type !== "broll" && el.type !== "cutout";
}

export const HandPatch = z.object({
  id: z.string().min(1).max(64),
  remove: z.boolean().optional(),
  nudge: z
    .object({
      x: z.number().min(-1080).max(1080),
      y: z.number().min(-1920).max(1920),
      scale: z.number().min(0.3).max(3),
    })
    .optional(),
  /** text field key (from textFields) → new words */
  text: z.record(z.string().max(40), z.string().max(80)).optional(),
  /** photo slot key (from photoSlots) → project image id */
  photo: z.record(z.string().max(40), z.string().uuid()).optional(),
  /** photo slot key → border on (polaroid) / off (none) */
  frame: z.record(z.string().max(40), z.enum(["polaroid", "none"])).optional(),
});
export type HandPatch = z.infer<typeof HandPatch>;

/**
 * Apply the user's patches to a plan's elements. Only the fields listed above change; a key a
 * graphic does not have is an error (a stale page or a forged request), never silently written.
 */
export function applyHandPatches(
  elements: readonly El[],
  patches: readonly HandPatch[],
  imageIds: ReadonlySet<string>,
): { elements: El[]; changed: number } | { error: string } {
  const byId = new Map(patches.map((p) => [p.id, p]));
  if (byId.size !== patches.length) return { error: "A graphic was changed twice." };
  const known = new Set(elements.map((e) => e.id));
  if (patches.some((p) => !known.has(p.id))) return { error: "That graphic is no longer in the reel. Reload the editor." };
  let changed = 0;
  const out: El[] = [];
  for (const el of elements) {
    const p = byId.get(el.id);
    if (!p) {
      out.push(el);
      continue;
    }
    if (!isHandEditable(el)) return { error: "That part of the reel cannot be edited by hand." };
    changed++;
    if (p.remove) continue;
    let next = el;
    if (p.nudge) {
      const { x, y, scale } = p.nudge;
      const plain = Math.abs(x) < 0.5 && Math.abs(y) < 0.5 && Math.abs(scale - 1) < 0.005;
      next = { ...next };
      if (plain) delete next.nudge;
      else next.nudge = { x: Math.round(x), y: Math.round(y), scale: Math.round(scale * 1000) / 1000 };
    }
    const texts = new Map(textFields(el).map((f) => [f.key, f]));
    for (const [key, value] of Object.entries(p.text ?? {})) {
      const f = texts.get(key);
      if (!f) return { error: "That text cannot be changed here." };
      const words = value.replace(/\s+/g, " ").trim();
      if (!words) return { error: `${f.label} cannot be empty. Delete the graphic instead.` };
      if (words.length > f.max) return { error: `${f.label}: keep it under ${f.max} characters.` };
      next = set(next, key, words);
    }
    const slots = photoSlots(el);
    for (const [key, imageId] of Object.entries(p.photo ?? {})) {
      if (!slots.some((s) => s.key === key)) return { error: "That graphic has no photo to replace." };
      if (!imageIds.has(imageId)) return { error: "Choose one of this reel's photos." };
      next = set(next, key, imageId);
    }
    for (const [key, frame] of Object.entries(p.frame ?? {})) {
      const s = slots.find((x) => x.key === key && x.frameKey);
      if (!s) return { error: "That graphic has no border to change." };
      next = set(next, s.frameKey!, frame);
    }
    out.push(next);
  }
  return { elements: out, changed };
}
