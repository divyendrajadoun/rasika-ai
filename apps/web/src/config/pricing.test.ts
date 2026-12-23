import { describe, expect, it } from "vitest";
import {
  SHOOT_CREDITS,
  SHOOT_MAX_SECONDS,
  creditsForDuration,
  formatPrice,
  packs,
  plans,
  shootLengthError,
} from "./pricing";
import { presetCards } from "./presets";
import { brand } from "./brand";
import * as landing from "@/content/landing";

describe("pricing config", () => {
  it("is the launch pricing: one free reel, then 1 / 10 / 30 reel packs", () => {
    expect(packs.map((p) => [p.id, p.reels, p.inr])).toEqual([
      ["free", 1, 0],
      ["one", 1, 399],
      ["ten", 10, 2999],
      ["thirty", 30, 8000],
    ]);
    expect(plans.find((p) => p.id === "free")?.maxSeconds).toBe(60);
    expect(plans.find((p) => p.id === "creator")?.maxSeconds).toBe(180);
  });

  it("charges one credit per 90 s", () => {
    expect(creditsForDuration(30)).toBe(1);
    expect(creditsForDuration(90)).toBe(1);
    expect(creditsForDuration(91)).toBe(2);
    expect(creditsForDuration(180)).toBe(2);
  });

  it("formats rupees", () => {
    expect(formatPrice(2999)).toBe("₹2,999");
    expect(formatPrice(8000)).toBe("₹8,000");
  });

  it("prices an AI Studio Shoot at a flat 2 credits for clips up to 45 s", () => {
    expect(SHOOT_CREDITS).toBe(2);
    expect(SHOOT_MAX_SECONDS).toBe(45);
    expect(shootLengthError(30)).toBeNull();
    expect(shootLengthError(45.4)).toBeNull();
    expect(shootLengthError(46)).toMatch(/up to 45 s/);
    expect(shootLengthError(1)).toMatch(/too short/);
    expect(shootLengthError(null)).toMatch(/length/);
  });
});

describe("landing content", () => {
  it("has every section the spec lists", () => {
    expect(landing.nav.links.map((l) => l.label)).toEqual([
      "How it works",
      "Examples",
      "Pricing",
      "FAQ",
    ]);
    expect(landing.hero.headline).toBe("Record one video. Get a pro Reel.");
    expect(landing.hero.lines).toHaveLength(2);
    expect(landing.hero.hindiLines).toHaveLength(2);
    expect(landing.howItWorks.steps).toHaveLength(6);
    expect(landing.features.items).toHaveLength(8);
    expect(landing.showcase.styleIds).toHaveLength(4);
    expect(landing.faq.items.length).toBeGreaterThanOrEqual(6);
    expect(landing.finalCta.title).toBe(brand.tagline);
    expect(landing.footer.madeIn).toBe("Made in India");
    expect(landing.footer.links.length).toBeGreaterThanOrEqual(3);
  });

  it("exposes every preset once (the landing says 118), the original four first", () => {
    const ids = presetCards.map((p) => p.tokens.id);
    expect(ids).toHaveLength(118);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(0, 4)).toEqual(["mikku-royal", "katana-pop", "noir-minimal", "bold-creator"]);
    for (const p of presetCards) expect(p.preview.big.length).toBeGreaterThan(0);
    expect(presetCards[0]?.badge).toBe("Default");
  });
});
