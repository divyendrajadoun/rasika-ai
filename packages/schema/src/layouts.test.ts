import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FRAMED_MODES,
  PLAN_VERSION,
  StyleTokens,
  VideoModeName,
  defaultPreset,
  presets,
  validatePlan,
  type PlanInput,
} from "./index";

const words = Array.from({ length: 40 }, (_, i) => ({ w: `w${i}`, t: i * 0.5 }));

function plan(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    version: PLAN_VERSION,
    meta: { durationSec: 20, fps: 30, width: 1080, height: 1920, language: "en" },
    style: defaultPreset,
    subject: {
      faceBox: { x: 330, y: 640, w: 420, h: 520 },
      freeZone: { x: 0, y: 150, w: 1080, h: 480 },
    },
    videoModes: [{ t: 0, mode: "full" }],
    captions: { enabled: true, y: 1400, gold: [], accent: [] },
    elements: [],
    sfx: { auto: true, intensity: 0.8 },
    ...overrides,
  };
}

const codes = (r: ReturnType<typeof validatePlan>) => r.issues.map((i) => `${i.level}:${i.code}`);

describe("framed layouts", () => {
  it("knows the five new layouts as framed modes", () => {
    for (const m of ["split", "taped", "torn", "panel", "polaroid"] as const) {
      expect(VideoModeName.options).toContain(m);
      expect(FRAMED_MODES).toContain(m);
    }
  });

  it("moves split poster text into the free half and fits it there", () => {
    const r = validatePlan(
      plan({
        videoModes: [
          { t: 0, mode: "full" },
          { t: 1.9, mode: "split" },
        ],
        elements: [
          { id: "s", type: "posterText", t0: 2, t1: 5, top: 700, anim: "rise", lines: [{ text: "THREE NUMBERS NOBODY SHOWS", font: "anton", size: 160 }] },
        ],
      }),
      words,
    );
    expect(codes(r)).toContain("fixed:split.textNarrowed");
    const el = r.plan.elements[0] as { left?: number; w?: number; lines: Array<{ size: number }> };
    expect(el.left! + el.w!).toBeLessThanOrEqual(520);
    expect(el.lines[0]!.size).toBeLessThan(160);
    expect(r.ok).toBe(true);
  });

  it("keeps text above each window or in its side column", () => {
    const low = { id: "t", type: "posterText" as const, t0: 2, t1: 5, top: 520, anim: "rise" as const, lines: [{ text: "LOW LINE", font: "anton" as const, size: 120 }] };
    const r = validatePlan(plan({ videoModes: [{ t: 0, mode: "full" }, { t: 1.9, mode: "panel" }], elements: [low] }), words);
    expect(codes(r).some((c) => c.endsWith("card.textShrunk") || c.endsWith("card.textLow"))).toBe(true);
    const side = { ...low, top: 900, left: 790, w: 270 };
    const r2 = validatePlan(plan({ videoModes: [{ t: 0, mode: "full" }, { t: 1.9, mode: "panel" }], elements: [side] }), words);
    expect(codes(r2).filter((c) => c.includes("card."))).toEqual([]);
  });

  it("warns when a plan uses a layout its style does not list", () => {
    const style = { ...defaultPreset, motion: { ...defaultPreset.motion, layouts: ["split" as const] } };
    const r = validatePlan(
      plan({ style, videoModes: [{ t: 0, mode: "full" }, { t: 4, mode: "polaroid", label: "1998" }, { t: 8, mode: "split" }, { t: 17.5, mode: "arch" }] }),
      words,
    );
    expect(r.issues.filter((i) => i.code === "modes.layout")).toHaveLength(1);
  });
});

describe("cut-outs", () => {
  const cut = (id: string, t0: number, t1: number, look: "behind" | "sticker" | "popout" = "behind") => ({
    id,
    type: "cutout" as const,
    look,
    t0,
    t1,
  });
  it("caps long ones, trims them off the end card and refuses too many", () => {
    const r = validatePlan(
      plan({
        elements: [cut("a", 2, 8), cut("b", 16, 19, "sticker")],
        endCard: { brand: "X", line1: "Buy with the numbers.", t0: 17.5 },
      }),
      words,
    );
    expect(codes(r)).toContain("fixed:cutout.long");
    expect(codes(r)).toContain("fixed:cutout.endCard");
    const b = r.plan.elements.find((e) => e.id === "b")!;
    expect(b.t1).toBe(17.5);
    const many = validatePlan(
      plan({ elements: [cut("a", 1, 2), cut("b", 3, 4), cut("c", 5, 6), cut("d", 7, 8), cut("e", 9, 10)] }),
      words,
    );
    expect(codes(many)).toContain("error:cutout.many");
    const faceless = validatePlan(
      plan({ meta: { durationSec: 20, fps: 30, width: 1080, height: 1920, language: "en", faceless: true }, elements: [cut("a", 1, 2)] }),
      words,
    );
    expect(codes(faceless)).toContain("error:cutout.faceless");
    const popout = validatePlan(plan({ elements: [cut("a", 1, 2.5, "popout")] }), words);
    expect(codes(popout)).toContain("warn:cutout.popoutUnframed");
  });
});

describe("preset layouts and the renderer contract", () => {
  it("gives the named styles distinct layouts", () => {
    const by = Object.fromEntries(presets.map((p) => [p.id, p.motion.layouts ?? []]));
    expect(by["zine-collage"]).toEqual(expect.arrayContaining(["taped", "torn"]));
    expect(by["comic-pop"]).toEqual(expect.arrayContaining(["panel", "split"]));
    expect(by["archive-story"]).toEqual(expect.arrayContaining(["polaroid", "taped", "split"]));
    expect(by["paper-explainer"]).toEqual(expect.arrayContaining(["split", "card"]));
    expect(by["punchy-fun"]).toBeDefined();
    const looks = new Set(presets.map((p) => JSON.stringify(p.motion.layouts ?? null)));
    expect(looks.size).toBeGreaterThan(8);
  });
  it("accepts a Remotion-rendered style", () => {
    const p = StyleTokens.parse({ ...defaultPreset, renderer: "remotion", remotion: { composition: "Kinetic" } });
    expect(p.renderer).toBe("remotion");
    expect(p.remotion?.composition).toBe("Kinetic");
  });
});

describe("worked examples (apps/worker/prompts/examples)", () => {
  const dir = resolve(__dirname, "../../../apps/worker/prompts/examples");
  const exWords = JSON.parse(readFileSync(resolve(dir, "words.json"), "utf8")).words;
  const styleFor: Record<string, string> = { collage: "zine-collage", editorial: "archive-story" };
  for (const family of ["collage", "editorial"]) {
    it(`${family}.json validates and shows the new layouts and cut-outs`, () => {
      const raw = JSON.parse(readFileSync(resolve(dir, `${family}.json`), "utf8"));
      const style = presets.find((p) => p.id === styleFor[family])!;
      const r = validatePlan({ ...raw, style }, exWords, { imageIds: ["flat", "brochure"] });
      expect(r.issues.filter((i) => i.level === "error")).toEqual([]);
      const modes = new Set(r.plan.videoModes.map((m) => m.mode));
      for (const m of style.motion.layouts ?? []) if (m !== "card") expect(modes.has(m)).toBe(true);
      expect(r.plan.elements.some((e) => e.type === "cutout")).toBe(true);
    });
  }
  it("every example parses", () => {
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json") && x !== "words.json")) {
      const raw = JSON.parse(readFileSync(resolve(dir, f), "utf8"));
      const r = validatePlan({ ...raw, style: defaultPreset }, exWords);
      expect(r.issues.filter((i) => i.code === "schema"), f).toEqual([]);
    }
  });
});
