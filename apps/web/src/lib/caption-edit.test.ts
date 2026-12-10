import { describe, expect, it } from "vitest";
import { applyCaptionEdits, captionLines, type Word } from "./caption-edit";

const words: Word[] = [
  { w: "AI", t: 0, end: 0.3 },
  { w: "is", t: 0.3, end: 0.5 },
  { w: "an", t: 0.5, end: 0.6 },
  { w: "ocean.", t: 0.6, end: 1.0 },
  { w: "Pehle", t: 2.0, end: 2.4, p: 0.9 },
  { w: "seekho", t: 2.4, end: 3.0 },
];

describe("caption lines", () => {
  it("breaks at sentence ends, pauses and the line size", () => {
    expect(captionLines(words).map((l) => [l.i0, l.i1, l.text])).toEqual([
      [0, 3, "AI is an ocean."],
      [4, 5, "Pehle seekho"],
    ]);
    expect(captionLines(words, 2).map((l) => l.text)).toEqual(["AI is", "an ocean.", "Pehle seekho"]);
  });

  it("keeps each word's timing when the count is the same", () => {
    const out = applyCaptionEdits(words, [{ i0: 4, i1: 5, text: "Pahle sikho" }]);
    expect(out[4]).toEqual({ w: "Pahle", t: 2.0, end: 2.4, p: 0.9 });
    expect(out[5]).toEqual({ w: "sikho", t: 2.4, end: 3.0 });
    expect(out.slice(0, 4)).toEqual(words.slice(0, 4));
  });

  it("spreads a different number of words over the line's time", () => {
    const out = applyCaptionEdits(words, [{ i0: 0, i1: 3, text: "AI is like an ocean." }]);
    expect(out.slice(0, 5).map((w) => [w.w, w.t, w.end])).toEqual([
      ["AI", 0, 0.2],
      ["is", 0.2, 0.4],
      ["like", 0.4, 0.6],
      ["an", 0.6, 0.8],
      ["ocean.", 0.8, 1],
    ]);
    expect(out).toHaveLength(7);
  });

  it("drops the words of an emptied line", () => {
    expect(applyCaptionEdits(words, [{ i0: 4, i1: 5, text: "  " }])).toHaveLength(4);
  });
});
