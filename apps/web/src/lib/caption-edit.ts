/**
 * Fixing the captions by hand: the transcript shown as short lines the user can retype. A line with
 * the same number of words keeps every word's timing; a line with more or fewer words spreads its
 * new words evenly over the line's time. Pure (no DOM), unit-tested.
 */
export type Word = { w: string; t: number; end?: number } & Record<string, unknown>;

export interface CaptionLine {
  /** first and last word index of the line, inclusive */
  i0: number;
  i1: number;
  text: string;
}

/** The transcript in lines of up to `size` words, broken at sentence ends and long pauses. */
export function captionLines(words: readonly Word[], size = 8): CaptionLine[] {
  const out: CaptionLine[] = [];
  let i0 = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    const pause = next ? next.t - (w.end ?? w.t) > 0.6 : true;
    const stop = /[.!?।]$/.test(w.w.trim());
    if (i - i0 + 1 >= size || stop || pause) {
      out.push({ i0, i1: i, text: words.slice(i0, i + 1).map((x) => x.w.trim()).join(" ") });
      i0 = i + 1;
    }
  }
  return out;
}

/** The words with the edited lines applied; the same array (by content) when nothing changed. */
export function applyCaptionEdits(words: readonly Word[], edits: readonly CaptionLine[]): Word[] {
  const out: Word[] = [];
  const byStart = new Map(edits.map((e) => [e.i0, e]));
  for (let i = 0; i < words.length; ) {
    const e = byStart.get(i);
    if (!e || e.i1 < e.i0 || e.i1 >= words.length) {
      out.push({ ...words[i]! });
      i++;
      continue;
    }
    const old = words.slice(e.i0, e.i1 + 1);
    const typed = e.text.trim().split(/\s+/).filter(Boolean);
    if (typed.length === old.length) {
      typed.forEach((w, k) => out.push({ ...old[k]!, w }));
    } else if (typed.length > 0) {
      // a different number of words: spread them over the line's time
      const t0 = old[0]!.t;
      const t1 = old[old.length - 1]!.end ?? old[old.length - 1]!.t + 0.3;
      const step = (t1 - t0) / typed.length;
      typed.forEach((w, k) =>
        out.push({
          w,
          t: Math.round((t0 + step * k) * 1000) / 1000,
          end: Math.round((t0 + step * (k + 1)) * 1000) / 1000,
        }),
      );
    }
    // an emptied line drops its words from the captions (the speech itself is not cut)
    i = e.i1 + 1;
  }
  return out;
}
