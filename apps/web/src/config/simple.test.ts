import { describe, expect, it } from "vitest";
import { KINETIC_REMOTION_ID, allPresetCards, hasDemo, isPresetId } from "./presets";
import { BUSINESS_TYPES, FEATURED_STYLES, carouselStyles, chipsFor, plainLine } from "./simple";
import { MAX_AI_VIDEOS, WizardSubmission, aiVideoCost, animatedCost } from "@/lib/wizard-schema";
import { baseMime, extensionFor, isVoiceNoteMime } from "@/lib/upload/plan";

const styles = allPresetCards.map((c) => ({ id: c.tokens.id, family: c.tokens.motion.family }));

describe("style carousel order", () => {
  it.each(BUSINESS_TYPES)("offers every preset once for %s, auto then the featured six", (type) => {
    const ids = carouselStyles(type, styles).map((s) => s.id);
    expect(ids[0]).toBe("auto");
    expect(ids.slice(1, 7)).toEqual([...FEATURED_STYLES]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(styles.length + 1);
    // the business's own picks come straight after the featured six
    const own = chipsFor(type).filter((id) => !(FEATURED_STYLES as readonly string[]).includes(id));
    expect(ids.slice(7, 7 + own.length)).toEqual(own);
  });

  it("keeps the rest grouped by family", () => {
    const rest = carouselStyles("shop", styles).slice(7 + chipsFor("shop").length);
    const groups = rest.map((s) => s.group[0]);
    const runs = groups.filter((g, i) => i === 0 || groups[i - 1] !== g);
    expect(new Set(runs).size).toBe(runs.length);
  });

  it("cuts a tagline to one plain line", () => {
    expect(plainLine("ravyn's paper: an off-white explainer — more detail")).toBe(
      "an off-white explainer",
    );
    expect(plainLine("x".repeat(30) + " " + "y".repeat(80)).endsWith("…")).toBe(true);
  });
});

describe("Kinetic Pop", () => {
  it("is a card that can be picked, with a no-demo poster until its render exists", () => {
    const card = allPresetCards.find((c) => c.tokens.id === KINETIC_REMOTION_ID);
    expect(card?.tokens.name).toBe("Kinetic Pop");
    expect(isPresetId(KINETIC_REMOTION_ID)).toBe(true);
    expect(hasDemo(KINETIC_REMOTION_ID)).toBe(false);
    expect(isPresetId("no-such-style")).toBe(false);
  });
});

describe("AI videos", () => {
  it("charges one credit per AI video, never more than the pictures drawn", () => {
    expect(aiVideoCost({ aiImages: true, aiImageCount: 5, aiVideoCount: 3 })).toBe(3);
    expect(aiVideoCost({ aiImages: true, aiImageCount: 2, aiVideoCount: 6 })).toBe(2);
    expect(aiVideoCost({ aiImages: false, aiImageCount: 5, aiVideoCount: 3 })).toBe(0);
    expect(aiVideoCost({ aiImages: true, aiImageCount: 20, aiVideoCount: 20 })).toBe(MAX_AI_VIDEOS);
    expect(animatedCost([], { aiImages: true, aiImageCount: 4, aiVideoCount: 2 })).toBe(2);
    // the Studio path (animate every drawn picture) is unchanged
    expect(animatedCost([], { aiImages: true, aiImageCount: 3, aiImageAnimate: true })).toBe(3);
  });

  it("accepts aiVideoCount 0..10 in the wizard schema", () => {
    const base = {
      projectId: "00000000-0000-4000-8000-000000000000",
      title: "t",
      sourceAssetId: "00000000-0000-4000-8000-000000000001",
      durationSec: 30,
      stylePreset: KINETIC_REMOTION_ID,
      options: { aiImages: true, aiImageCount: 4, aiVideoCount: 2 },
      brand: {},
      consent: true,
    };
    expect(WizardSubmission.safeParse(base).success).toBe(true);
    const tooMany = { ...base, options: { ...base.options, aiVideoCount: 11 } };
    expect(WizardSubmission.safeParse(tooMany).success).toBe(false);
  });
});

describe("voice note uploads", () => {
  it("accepts the recorder's and the usual audio types only", () => {
    expect(isVoiceNoteMime("audio/webm;codecs=opus")).toBe(true);
    expect(isVoiceNoteMime("audio/mp4")).toBe(true);
    expect(isVoiceNoteMime("audio/mpeg")).toBe(true);
    expect(isVoiceNoteMime("video/mp4")).toBe(false);
    expect(isVoiceNoteMime("image/png")).toBe(false);
    expect(baseMime("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(extensionFor("", "audio/webm;codecs=opus")).toBe("webm");
    expect(extensionFor("", "audio/mp4")).toBe("m4a");
  });
});
