/**
 * "Edit by hand": what a user may change on a graphic without the AI, shared by the editor (to
 * show the controls) and the server action (to apply only these changes to the stored plan).
 *
 * A change never rewrites the plan wholesale: the server takes the saved plan and applies a list of
 * these patches, so a page can only move, resize, retype, re-photo, re-border, retime, re-animate or
 * delete graphics, or add a photo of the reel's own.
 */
import { z } from "zod";
import { HandAnim } from "@rasika/schema";

type El = Record<string, unknown> & { id: string; type: string };

export interface TextField {
  key: string;
  label: string;
  value: string;
  max: number;
  /** may be left empty (the schema has no minimum: an empty caption simply does not show) */
  optional?: boolean;
}

/** the words on a graphic the user can retype, by element type ("?" after the label: optional) */
const TEXT: Record<string, Array<[path: string, label: string, max: number]>> = {
  counter: [["label", "Label?", 40]],
  stamp: [["text", "Stamp", 24]],
  chapterCard: [
    ["line", "Line", 60],
    ["italicLine", "Second line?", 60],
  ],
  lockCard: [
    ["word", "Word", 24],
    ["kicker", "Small line above?", 40],
    ["sub", "Line below?", 40],
  ],
  strikeLine: [["text", "Text", 40]],
  imageCard: [["label", "Caption?", 40]],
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
    el.cards.forEach((_, i) => rows.push([`cards.${i}.label`, `Caption ${i + 1}?`, 40]));
  return rows
    .flatMap(([key, label, max]): TextField[] => {
      const optional = label.endsWith("?");
      const value = get(el, key) ?? (optional ? "" : undefined);
      return typeof value === "string" ? [{ key, label: optional ? label.slice(0, -1) : label, max, value, optional }] : [];
    });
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

/** ids of graphics added in the editor */
export const ADDED_ID = /^hand-[a-z0-9]{4,12}$/;
/** shortest a graphic may show for (seconds) */
export const MIN_SHOW = 0.3;
/** photos one save may add */
export const MAX_ADDED = 12;

export const HandPatch = z.object({
  id: z.string().min(1).max(64),
  /** a new photo graphic (its id must match ADDED_ID); `timing` says when it shows */
  add: z.object({ type: z.literal("imageCard"), imageId: z.string().uuid(), frame: z.enum(["polaroid", "none"]) }).optional(),
  /** when the graphic shows, in seconds of the reel */
  timing: z.object({ t0: z.number().min(0).max(600), t1: z.number().min(0).max(600) }).optional(),
  /** how it comes in and goes out ("style" for both: the style's own motion) */
  anim: HandAnim.optional(),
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
type Dims = { width?: number; height?: number };

/** A photo graphic placed by the editor: a bare (or mounted) photo in the upper middle, sized by the
 *  photo's own shape. The user then moves and resizes it like any other graphic. */
export function newPhotoCard(id: string, imageId: string, frame: "polaroid" | "none", t0: number, t1: number, dims?: Dims): El {
  const ratio = dims?.width && dims?.height ? dims.height / dims.width : 1.25;
  const w = 760;
  const h = Math.round(Math.max(420, Math.min(1180, w * ratio)));
  return {
    id,
    type: "imageCard",
    t0,
    t1,
    imageId,
    label: "",
    x: Math.round((1080 - w) / 2),
    y: Math.max(140, Math.round(760 - h / 2)),
    w,
    h,
    tilt: 0,
    objectPosition: "50% 50%",
    frame,
  };
}

/**
 * Apply the user's patches to a plan's elements. Only the fields listed above change; a key a
 * graphic does not have is an error (a stale page or a forged request), never silently written.
 * `images` are the reel's own photos (with their sizes, when known); `durationSec` bounds timing.
 */
export function applyHandPatches(
  elements: readonly El[],
  patches: readonly HandPatch[],
  images: ReadonlySet<string> | ReadonlyMap<string, Dims>,
  durationSec = 600,
): { elements: El[]; changed: number } | { error: string } {
  const byId = new Map(patches.map((p) => [p.id, p]));
  if (byId.size !== patches.length) return { error: "A graphic was changed twice." };
  const known = new Set(elements.map((e) => e.id));
  const adds = patches.filter((p) => p.add);
  if (adds.length > MAX_ADDED) return { error: `Add up to ${MAX_ADDED} photos at a time, then save.` };
  for (const p of adds) {
    if (!ADDED_ID.test(p.id) || known.has(p.id)) return { error: "That new photo could not be added. Reload the editor." };
    if (!p.timing) return { error: "Say when the new photo shows." };
    if (p.remove) return { error: "That new photo could not be added. Reload the editor." };
  }
  if (patches.some((p) => !p.add && !known.has(p.id)))
    return { error: "That graphic is no longer in the reel. Reload the editor." };
  let changed = 0;
  const out: El[] = [];
  const base = [
    ...elements,
    ...adds.map((p) => newPhotoCard(p.id, p.add!.imageId, p.add!.frame, p.timing!.t0, p.timing!.t1, images instanceof Map ? images.get(p.add!.imageId) : undefined)),
  ];
  for (const el of base) {
    const p = byId.get(el.id);
    if (!p) {
      out.push(el);
      continue;
    }
    if (!isHandEditable(el)) return { error: "That part of the reel cannot be edited by hand." };
    if (p.add && !images.has(p.add.imageId)) return { error: "Choose one of this reel's photos." };
    changed++;
    if (p.remove) continue;
    let next = el;
    if (p.timing) {
      const t0 = Math.round(p.timing.t0 * 100) / 100,
        t1 = Math.round(p.timing.t1 * 100) / 100;
      if (t1 - t0 < MIN_SHOW - 1e-6) return { error: `A graphic has to show for at least ${MIN_SHOW} seconds.` };
      if (t1 > durationSec + 0.05) return { error: "A graphic cannot run past the end of the reel." };
      next = { ...next, t0, t1 };
      // the user's timing wins over the word it was first anchored to
      delete next.anchorWordIndex;
    }
    if (p.anim) {
      next = { ...next };
      if (p.anim.in === "style" && p.anim.out === "style") delete next.handAnim;
      else next.handAnim = { in: p.anim.in, out: p.anim.out };
    }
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
      if (!words && !f.optional) return { error: `${f.label} cannot be empty. Delete the graphic instead.` };
      if (words.length > f.max) return { error: `${f.label}: keep it under ${f.max} characters.` };
      next = set(next, key, words);
    }
    const slots = photoSlots(el);
    for (const [key, imageId] of Object.entries(p.photo ?? {})) {
      if (!slots.some((s) => s.key === key)) return { error: "That graphic has no photo to replace." };
      if (!images.has(imageId)) return { error: "Choose one of this reel's photos." };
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
