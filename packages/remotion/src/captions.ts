import type { Word } from "./props";

/** a caption on screen: 1–3 words shown together, from t0 until the next one starts */
export type CaptionGroup = { first: number; last: number; t0: number; t1: number };

const MAX_WORDS = 3;
const MAX_CHARS = 18;
const GAP = 0.45;

export function wordEnd(words: Word[], i: number): number {
  const w = words[i];
  if (!w) return 0;
  const next = words[i + 1];
  return w.end ?? (next ? Math.min(next.t, w.t + 0.6) : w.t + 0.5);
}

/**
 * Split the transcript into 2–3 word captions: a group ends after three words, past ~18 letters,
 * on a sentence or clause mark, or before a pause. Each group holds until the next begins (or a
 * beat after its last word, across a long pause).
 */
export function groupWords(words: Word[]): CaptionGroup[] {
  const groups: CaptionGroup[] = [];
  let start = 0;
  let chars = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as Word;
    chars += w.w.length + (i > start ? 1 : 0);
    const next = words[i + 1];
    const size = i - start + 1;
    const punct = /[.,!?;:]$/.test(w.w);
    const pause = next ? next.t - wordEnd(words, i) > GAP : true;
    const full = size >= MAX_WORDS || (next ? chars + next.w.length + 1 > MAX_CHARS : true);
    if (punct || pause || full || !next) {
      groups.push({ first: start, last: i, t0: (words[start] as Word).t, t1: 0 });
      start = i + 1;
      chars = 0;
    }
  }
  for (let g = 0; g < groups.length; g++) {
    const cur = groups[g] as CaptionGroup;
    const nxt = groups[g + 1];
    const tail = wordEnd(words, cur.last) + 0.35;
    cur.t1 = nxt ? Math.min(nxt.t0, Math.max(tail, cur.t0 + 0.3)) : tail;
  }
  return groups;
}

/** the group on screen at time t, or null */
export function groupAt(groups: CaptionGroup[], t: number): CaptionGroup | null {
  for (const g of groups) {
    if (t >= g.t0 && t < g.t1) return g;
  }
  return null;
}
