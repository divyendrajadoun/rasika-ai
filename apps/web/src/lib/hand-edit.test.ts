import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Plan } from "@rasika/schema";
import { applyHandPatches, photoSlots, textFields } from "./hand-edit";

const plan = JSON.parse(readFileSync(resolve(__dirname, "../../../../plans/baisa_bling.json"), "utf8"));
type El = { id: string; type: string } & Record<string, unknown>;
const els: El[] = plan.elements;
const poster = els.find((e) => e.type === "posterText")!;
const card = els.find((e) => e.type === "imageCard")!;
const IMG = "6f1f3c1e-8f5e-4c39-9a51-3c4cf3f0a111";

describe("hand edits", () => {
  it("lists a title's lines and a photo card's slot", () => {
    expect(textFields(poster).map((f) => f.key)).toContain("lines.0.text");
    expect(photoSlots(card)).toEqual([
      expect.objectContaining({ key: "imageId", frameKey: "frame", frame: card.frame ?? "polaroid" }),
    ]);
  });

  it("moves, retypes, re-photographs, removes a border and deletes, and the plan still parses", () => {
    const other = els.find((e) => e.id !== poster.id && e.id !== card.id && e.type !== "broll")!;
    const r = applyHandPatches(
      els,
      [
        { id: poster.id, nudge: { x: 40.4, y: -120, scale: 1.25 }, text: { "lines.0.text": "  Baisa   Bling " } },
        { id: card.id, photo: { imageId: IMG }, frame: { imageId: "none" } },
        { id: other.id, remove: true },
      ],
      new Set([IMG]),
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.changed).toBe(3);
    const p = r.elements.find((e) => e.id === poster.id)!;
    expect(p.nudge).toEqual({ x: 40, y: -120, scale: 1.25 });
    expect((p.lines as Array<{ text: string }>)[0]!.text).toBe("Baisa Bling");
    const c = r.elements.find((e) => e.id === card.id)!;
    expect([c.imageId, c.frame]).toEqual([IMG, "none"]);
    expect(r.elements.some((e) => e.id === other.id)).toBe(false);
    // the original is untouched
    expect(card.imageId).not.toBe(IMG);
    expect(Plan.safeParse({ ...plan, elements: r.elements }).success).toBe(true);
  });

  it("lets a photo's caption be emptied (it is optional), but not a title line", () => {
    const r = applyHandPatches(els, [{ id: card.id, text: { label: "  " } }], new Set());
    if ("error" in r) throw new Error(r.error);
    expect(r.elements.find((e) => e.id === card.id)!.label).toBe("");
    expect(textFields({ ...card, label: "" }).find((f) => f.key === "label")).toMatchObject({ optional: true, label: "Caption" });
  });

  it("drops a placement that is back where the layout puts it", () => {
    const r = applyHandPatches([{ ...poster, nudge: { x: 5, y: 5, scale: 1 } }], [{ id: poster.id, nudge: { x: 0, y: 0, scale: 1 } }], new Set());
    if ("error" in r) throw new Error(r.error);
    expect(r.elements[0]).not.toHaveProperty("nudge");
  });

  it("refuses anything outside the hand-edit fields", () => {
    const cases: Array<[Parameters<typeof applyHandPatches>[1], RegExp]> = [
      [[{ id: "nope", remove: true }], /no longer in the reel/],
      [[{ id: poster.id, text: { t0: "0" } }], /cannot be changed/],
      [[{ id: poster.id, text: { "lines.0.text": "   " } }], /cannot be empty/],
      [[{ id: poster.id, photo: { imageId: IMG } }], /no photo/],
      [[{ id: card.id, photo: { imageId: "7f1f3c1e-8f5e-4c39-9a51-3c4cf3f0a111" } }], /this reel's photos/],
      [[{ id: poster.id, frame: { imageId: "none" } }], /no border/],
    ];
    for (const [patches, msg] of cases) {
      const r = applyHandPatches(els, patches, new Set([IMG]));
      expect("error" in r && r.error).toMatch(msg);
    }
  });

  it("retimes a photo to show for 5 seconds, gives it its own in/out, and the plan still parses", () => {
    const r = applyHandPatches(
      els,
      [{ id: card.id, timing: { t0: 3.004, t1: 8.004 }, anim: { in: "slide", out: "fade" } }],
      new Set([IMG]),
      Number(plan.meta.durationSec),
    );
    if ("error" in r) throw new Error(r.error);
    const c = r.elements.find((e) => e.id === card.id)!;
    expect([c.t0, c.t1]).toEqual([3, 8]);
    expect(c).not.toHaveProperty("anchorWordIndex");
    expect(c.handAnim).toEqual({ in: "slide", out: "fade" });
    expect(Plan.safeParse({ ...plan, elements: r.elements }).success).toBe(true);
    // both back to the style's own motion: the field goes
    const back = applyHandPatches(r.elements, [{ id: card.id, anim: { in: "style", out: "style" } }], new Set());
    if ("error" in back) throw new Error(back.error);
    expect(back.elements.find((e) => e.id === card.id)).not.toHaveProperty("handAnim");
  });

  it("adds one of the reel's photos at a moment, shaped like the photo", () => {
    const r = applyHandPatches(
      els,
      [{ id: "hand-ab12", add: { type: "imageCard", imageId: IMG, frame: "none" }, timing: { t0: 10, t1: 15 }, anim: { in: "pop", out: "cut" } }],
      new Map([[IMG, { width: 1000, height: 500 }]]),
      Number(plan.meta.durationSec),
    );
    if ("error" in r) throw new Error(r.error);
    const added = r.elements.at(-1)!;
    expect(added).toMatchObject({ id: "hand-ab12", type: "imageCard", imageId: IMG, frame: "none", t0: 10, t1: 15, w: 760, h: 420 });
    expect(r.changed).toBe(1);
    expect(Plan.safeParse({ ...plan, elements: r.elements }).success).toBe(true);
  });

  it("refuses bad timing and bad new photos", () => {
    const D = Number(plan.meta.durationSec);
    const cases: Array<[Parameters<typeof applyHandPatches>[1], RegExp]> = [
      [[{ id: card.id, timing: { t0: 4, t1: 4.1 } }], /at least/],
      [[{ id: card.id, timing: { t0: 4, t1: D + 5 } }], /past the end/],
      [[{ id: "hand-ab12", add: { type: "imageCard", imageId: IMG, frame: "none" } }], /when the new photo shows/],
      [[{ id: "evil", add: { type: "imageCard", imageId: IMG, frame: "none" }, timing: { t0: 1, t1: 3 } }], /could not be added/],
      [[{ id: card.id, add: { type: "imageCard", imageId: IMG, frame: "none" }, timing: { t0: 1, t1: 3 } }], /could not be added/],
      [[{ id: "hand-zz99", add: { type: "imageCard", imageId: "7f1f3c1e-8f5e-4c39-9a51-3c4cf3f0a111", frame: "none" }, timing: { t0: 1, t1: 3 } }], /this reel's photos/],
    ];
    for (const [patches, msg] of cases) {
      const r = applyHandPatches(els, patches, new Set([IMG]), D);
      expect("error" in r && r.error).toMatch(msg);
    }
  });
});
