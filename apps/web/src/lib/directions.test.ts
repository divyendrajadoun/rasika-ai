import { describe, it, expect } from "vitest";
import { directionsFor } from "./directions";
import { presetIds } from "@rasika/schema";
import { existsSync } from "node:fs";
import { demoSrc } from "../config/presets";
describe("creative directions", () => {
  it("ranks saved preferences, language, then subject", () => {
    expect(directionsFor("3bhk property", "hinglish", "hands-work").map((c) => c.id)).toEqual([
      "hands-work",
      "two-scripts",
      "room-tour",
    ]);
  });
  it("keeps three distinct choices for overlapping signals", () => {
    const picks = directionsFor("luxury jewellery", "auto", "detail-study");
    expect(new Set(picks.map((p) => p.id)).size).toBe(3);
  });
  it("ships a playable example and poster for every option", () => {
    for (const id of presetIds)
      for (const ext of ["jpg", "mp4"] as const)
        expect(existsSync("public" + demoSrc(id, ext)), id + "." + ext).toBe(true);
  });
});
