import { describe, expect, it } from "vitest";
import { captionWindows } from "./captions";
import { contrastInk } from "./css";
import { buildSegments } from "./modes";
import { captionTop, faceBand, titleFit, wallColor } from "./readability";

describe("readable captions", () => {
  const words = (text: string) => text.split(" ").map((w, i) => ({ w, t: i * 0.2 }));
  it("preserves decimal values and Indian thousands separators", () => {
    expect(captionWindows(words("₹1,25,000.50!"))[0]?.txt).toBe("₹1,25,000.50");
  });
  it.each(["phrase", "box", "karaoke"] as const)("keeps a number with its unit in %s", (style) => {
    const groups = captionWindows(words("it costs 3.5 lakhs."), style);
    expect(groups.map((g) => g.txt)).toEqual(["it costs", "3.5 lakhs"]);
    if (style !== "phrase") expect(groups[1]?.words?.[0]?.t).toBe(0.4);
  });
  it("breaks at Hindi sentence boundaries and pauses", () => {
    expect(captionWindows(words("ये है। अब"), "clean")).toHaveLength(2);
    expect(
      captionWindows(
        [
          { w: "One", t: 0, end: 0.1 },
          { w: "two", t: 0.7 },
        ],
        "box",
      ),
    ).toHaveLength(2);
  });
  it("chooses readable ink for bright and dark active boxes", () => {
    expect(contrastInk("#ffff00")).toBe("#000");
    expect(contrastInk("#220044")).toBe("#fff");
  });
});

describe("stable speaker clearance", () => {
  const faceBox = { x: 200, y: 640, w: 500, h: 600 };
  const subject = { faceBox, freeZone: { x: 0, y: 150, w: 1080, h: 450 } };
  const full = buildSegments([{ t: 0, mode: "full" }]);
  it("uses the median on old plans and includes movement during a title", () => {
    const faceSamples = [
      { t: 0, box: faceBox },
      { t: 1, box: { ...faceBox, y: 400 } },
      { t: 2, box: faceBox },
    ];
    expect(faceBand(subject, full, "glide", 0, 2)?.top).toBeGreaterThan(630);
    expect(faceBand({ ...subject, faceSamples }, full, "glide", 0, 2)?.top).toBeLessThan(401);
  });
  it("projects zoom around the camera point", () => {
    const zoom = buildSegments([
      { t: 0, mode: "zoom", zoomPoint: { x: 540, y: 960 }, zoomScale: 2 },
    ]);
    expect(faceBand(subject, zoom, "cut", 0, 1)?.top).toBeLessThan(325);
  });
  it("moves or scales the title above the face and keeps captions in the safe area", () => {
    const band = { top: 410, bottom: 1330 };
    const fit = titleFit(240, 375, band);
    expect(fit.top + fit.scale * 375).toBeLessThanOrEqual(374);
    expect(captionTop(1290, 160, band)).toBe(1354);
    expect(captionTop(1540, 220)).toBe(1400);
    expect(captionTop(1300, 270, { top: 600, bottom: 1360 }, true)).toBe(1350);
    expect(titleFit(180, 120, band)).toEqual({ top: 180, scale: 1 });
  });
  it("retains accent hue when darkening light type on a bright background", () => {
    expect(wallColor([200, 150, 0], 180)).toMatch(/^rgb\(\d+,\d+,0\)$/);
    expect(wallColor([20, 25, 30], 200)).toBeUndefined();
  });
});
