import { describe, expect, it } from "vitest";
import { FRAMED_TEXT_ZONES, type ColorToken, type VideoModeName } from "@rasika/schema";
import { CUTOUT_DEFAULTS, cutoutPose, dressingHtml, stickerFilter, type CutoutEl } from "./layouts";
import {
  DRESSED,
  MODES,
  buildSegments,
  splitState,
  videoWrapperStyle,
  vstate,
  windowClip,
  type ModeState,
} from "./modes";
import { besideFace, faceBand } from "./readability";

const colors = {
  mar: "#111111",
  ter: "#222222",
  gold: "#ffd700",
  goldd: "#333333",
  iv: "#fafafa",
  stage: "#000000",
  ink: "#050505",
} satisfies Record<ColorToken, string>;

/** Stage-space corners of the visible window (the transform maths of `.rk-vw`). */
function corners(v: ModeState): Array<[number, number]> {
  const rot = ((v.rot ?? 0) * Math.PI) / 180;
  const x0 = v.il ?? 0;
  const x1 = 1080 - (v.ir ?? 0);
  const y0 = v.it ?? 0;
  const y1 = 1920 - (v.ib ?? 0);
  return [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ].map(([px, py]) => {
    const dx = (px! - 540) * v.s;
    const dy = (py! - 960) * v.s;
    return [
      540 + v.x + dx * Math.cos(rot) - dy * Math.sin(rot),
      960 + v.y + dx * Math.sin(rot) + dy * Math.cos(rot),
    ];
  });
}

describe("classic modes stay byte-identical", () => {
  it("keeps the reference transform, ring and no clip for card / pip / arch / full", () => {
    const card = videoWrapperStyle(MODES.card, 3, "#c9a35b", "glide");
    expect(card.transform).toBe("translate(0px,275px) scale(0.56)");
    expect(card.boxShadow).toBe(
      `0 0 0 ${10 / 0.56}px rgba(201,163,91,1), 0 60px 120px rgba(0,0,0,0.55)`,
    );
    expect(card.clipPath).toBe("none");
    for (const m of ["full", "pip", "arch"] as const) {
      expect(videoWrapperStyle(MODES[m], 1, "#c9a35b").clipPath).toBe("none");
      expect(videoWrapperStyle(MODES[m], 1, "#c9a35b").transform).not.toContain("rotate");
    }
    const segs = buildSegments([
      { t: 0, mode: "full" },
      { t: 2, mode: "card" },
    ]);
    const mid = vstate(segs, 2.2);
    for (const k of ["rot", "it", "ir", "ib", "il", "jag", "d"] as const) expect(mid[k]).toBeUndefined();
    expect(mid.dz).toEqual([]);
  });
});

describe("framed layouts", () => {
  it("defines every new layout with its own dressing", () => {
    for (const m of ["split", "taped", "torn", "panel", "polaroid"] as VideoModeName[]) {
      expect(DRESSED.has(m)).toBe(true);
      expect(MODES[m as Exclude<VideoModeName, "zoom">].d).toBe(1);
    }
    expect(dressingHtml({ mode: "taped", o: 1, il: 0 }).front).toContain("tape");
    expect(dressingHtml({ mode: "panel", o: 1, il: 0 }).front).toContain("ink");
    expect(dressingHtml({ mode: "polaroid", o: 1, il: 0, label: "<b>1998</b>" }).front).toContain(
      "&lt;b&gt;1998",
    );
  });

  it("interpolates rotation and insets and cross-fades the dressing", () => {
    const segs = buildSegments([
      { t: 0, mode: "full" },
      { t: 2, mode: "taped" },
      { t: 5, mode: "polaroid", label: "home" },
    ]);
    const a = vstate(segs, 2.05);
    expect(a.rot).toBeGreaterThan(0);
    expect(a.rot).toBeLessThan(3.5);
    expect(a.dz).toHaveLength(1);
    expect(a.dz![0]!.mode).toBe("taped");
    expect(vstate(segs, 4).rot).toBeCloseTo(3.5);
    const b = vstate(segs, 5.1);
    expect(b.dz!.map((d) => d.mode)).toEqual(["taped", "polaroid"]);
    expect(b.dz![0]!.o + b.dz![1]!.o).toBeCloseTo(1);
    expect(vstate(segs, 6).dz).toEqual([{ mode: "polaroid", o: 1, label: "home", il: 0 }]);
    // the ring gives way to the layout's own frame
    expect(videoWrapperStyle(vstate(segs, 4), 4, "#c9a35b").boxShadow).toContain("rgba(201,163,91,0)");
    expect(videoWrapperStyle(vstate(segs, 4), 4, "#c9a35b").transform).toContain("rotate(3.5deg)");
  });

  it("centres the split strip on the face and clips the rest", () => {
    const v = splitState(600);
    expect(v.il! + 540 + v.ir!).toBe(1080);
    expect(540 + v.x + (v.il! - 540) * v.s).toBe(540); // the strip starts at the stage's middle
    expect(windowClip(v)).toBe(`inset(0px ${v.ir}px 0px ${v.il}px)`);
    expect(windowClip(MODES.torn)).toMatch(/^polygon\(/);
    expect(windowClip(MODES.torn)).toBe(windowClip(MODES.torn)); // deterministic rip
  });

  it("keeps each window clear of its text zone", () => {
    for (const m of ["taped", "torn", "panel", "polaroid", "split"] as const) {
      const v = m === "split" ? splitState() : MODES[m];
      const zone = FRAMED_TEXT_ZONES[m]!;
      const pts = corners(v);
      const top = Math.min(...pts.map((p) => p[1]));
      // what each dressing adds outside the window (tape, paper, border, hard shadow)
      const above = { taped: 45, torn: 25, panel: 20, polaroid: 45, split: 0 }[m];
      const aside = { taped: 30, torn: 0, panel: 25, polaroid: 30, split: 10 }[m];
      if (zone.top > 0) expect(top - above).toBeGreaterThanOrEqual(zone.top);
      if (zone.side) {
        const xs = pts.map((p) => p[0]);
        const clear =
          Math.max(...xs) + aside <= zone.side.x0 || Math.min(...xs) - aside >= zone.side.x1;
        expect(clear).toBe(true);
      }
    }
  });
});

describe("face clearance in the new layouts", () => {
  const subject = {
    faceBox: { x: 330, y: 640, w: 420, h: 520 },
    freeZone: { x: 0, y: 150, w: 1080, h: 450 },
  };
  it("bounds a tilted face and knows its horizontal reach", () => {
    const flat = faceBand(subject, buildSegments([{ t: 0, mode: "card" }]), "cut", 0, 1)!;
    expect(flat.left).toBeGreaterThan(300);
    const tilted = faceBand(subject, buildSegments([{ t: 0, mode: "panel" }]), "cut", 0, 1)!;
    expect(tilted.top).toBeGreaterThan(FRAMED_TEXT_ZONES.panel!.top);
    expect(tilted.right).toBeLessThan(FRAMED_TEXT_ZONES.panel!.side!.x0);
  });
  it("lets text in the free half of a split stay where it is", () => {
    const segs = buildSegments([{ t: 0, mode: "split" }], 540);
    const band = faceBand(subject, segs, "cut", 0, 1)!;
    expect(band.left).toBeGreaterThanOrEqual(540);
    expect(besideFace(40, 500, band)).toBe(true);
    expect(besideFace(0, 1080, band)).toBe(false);
    expect(besideFace(40, 500, { top: 1, bottom: 2 })).toBe(false);
  });
});

describe("cut-outs", () => {
  const wrapper = {
    transform: "translate(0px,275px) scale(0.56)",
    borderRadius: "90px",
    clipPath: "none",
    s: 0.56,
  };
  const el = (look: CutoutEl["look"], extra: Partial<CutoutEl> = {}): CutoutEl =>
    ({ id: "c", type: "cutout", t0: 2, t1: 4, look, ...extra }) as CutoutEl;

  it("puts a behind cut-out exactly on the footage", () => {
    const p = cutoutPose(el("behind"), 3, wrapper, colors);
    expect(p.transform).toBe(wrapper.transform);
    expect(p.borderRadius).toBe(wrapper.borderRadius);
    expect(p.overflow).toBe("hidden");
    expect(p.innerTransform).toBe("none");
  });
  it("grows a popout out of the window and shrinks it back", () => {
    const k = (t: number) => Number(/scale\(([\d.]+)\)/.exec(cutoutPose(el("popout"), t, wrapper, colors).innerTransform)![1]);
    expect(k(2)).toBeCloseTo(1);
    expect(k(3)).toBeCloseTo(CUTOUT_DEFAULTS.popout.scale);
    expect(k(3.999)).toBeLessThan(1.01);
    expect(cutoutPose(el("popout"), 3, wrapper, colors).overflow).toBe("visible");
  });
  it("slaps a sticker with an outline in the chosen token", () => {
    const p = cutoutPose(el("sticker", { outline: "gold", x: 300, y: 900, tilt: 8, scale: 0.5 }), 3, wrapper, colors);
    expect(p.transform).toBe("translate(-240px,-60px) rotate(8deg) scale(0.5)");
    expect(p.filter).toBe(stickerFilter("#ffd700", 0.5));
    expect(p.filter).toContain("drop-shadow(20.00px 0 0 #ffd700)");
    expect(cutoutPose(el("sticker"), 3, wrapper, colors).filter).toContain("#ffffff");
  });
});
