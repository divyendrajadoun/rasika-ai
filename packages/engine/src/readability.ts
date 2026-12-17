import type { CameraKind, Plan, Subject } from "@rasika/schema";
import { modeAt, vstate, type Segment } from "./modes";
import { clamp } from "./toolkit";

export interface Band {
  top: number;
  bottom: number;
}

/** Reserve one stable band for the entire text cue, even on random-access chunk renders. */
export function faceBand(
  subject: Subject,
  segments: Segment[],
  camera: CameraKind,
  start: number,
  end: number,
): Band | undefined {
  let top = 1920;
  let bottom = 0;
  const samples = subject.faceSamples ?? [];
  const times = [start, end];
  for (const seg of segments) {
    if (seg.t > start && seg.t < end) times.push(seg.t);
  }
  for (const sample of samples) {
    if (sample.t > start && sample.t < end) times.push(sample.t);
  }
  for (const t of times) {
    const v = vstate(segments, t, camera);
    const box =
      samples.reduce<(typeof samples)[number] | undefined>(
        (best, s) => (!best || Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best),
        undefined,
      )?.box ?? subject.faceBox;
    if (box.h < 2) continue;
    // Bound breathing and the entire push, conservatively including both extremes.
    for (const factor of [0.988, camera === "push" ? 1.07 : 1.012]) {
      const y = 960 + v.y + (box.y - 960) * v.s * factor;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + box.h * v.s * factor);
    }
  }
  return bottom > top ? { top, bottom } : undefined;
}

/** Prefer the authored position. Keep a small gap for pop overshoot and font descenders. */
export function titleFit(y: number, height: number, face?: Band, ceiling = 1320) {
  const top = Math.max(96, y);
  if (!face || top + height + 36 <= face.top || top >= face.bottom + 36) {
    return { top, scale: 1 };
  }
  const above = face.top - 36 - 96;
  const below = Math.max(0, ceiling - face.bottom - 36);
  if (above < height * 0.6 && below >= height * 0.45 && below > above) {
    return { top: face.bottom + 36, scale: Math.min(1, below / height) };
  }
  // Extreme close-ups may leave no clear strip. Keep type away from the eyes where possible.
  const scale = clamp(above / height, 0.45, 1);
  return { top: Math.max(96, face.top - 36 - height * scale), scale };
}

export function captionTop(y: number, height: number, face?: Band, hasTitle = false) {
  const bottomLimit = 1620 - height;
  const top = clamp(y, 96, bottomLimit);
  if (!face || top + height + 24 <= face.top || top >= face.bottom + 24) return top;
  if (face.bottom + 24 <= bottomLimit) return face.bottom + 24;
  if (!hasTitle && face.top - height - 24 >= 96) return face.top - height - 24;
  return bottomLimit;
}

/** Adjust toward black or white just enough to retain the preset hue on a similar wall. */
export function wallColor(rgb: number[], wall: number): string | undefined {
  const luma = 0.299 * rgb[0]! + 0.587 * rgb[1]! + 0.114 * rgb[2]!;
  if (Math.abs(wall - luma) >= 100) return;
  const target = wall >= 125 ? wall - 100 : wall + 100;
  const mix = target < luma ? 0 : 255;
  if (mix === luma) return;
  const fraction = (target - luma) / (mix - luma);
  const channels = rgb.slice(0, 3).map((c) => Math.round(c + (mix - c) * fraction));
  return "rgb(" + channels.join(",") + ")";
}

/** Measure untransformed DOM dimensions once per title. Animation transforms stay independent. */
export function fitTitle(
  node: HTMLElement,
  element: Extract<Plan["elements"][number], { type: "posterText" | "counter" }>,
  plan: Plan,
  segments: Segment[],
  camera: CameraKind,
) {
  const counter = node.querySelector<HTMLElement>(".cnt");
  const current = counter?.textContent;
  if (counter && element.type === "counter") {
    counter.textContent = [element.from, element.to]
      .map((n) => String(Math.round(n)))
      .sort((a, b) => b.length - a.length)[0]!;
  }
  const left = node.offsetLeft;
  const width = node.offsetWidth;
  const available = Math.max(1, Math.min(width, 960, 1020 - Math.max(60, left)));
  const children = Array.from(node.children) as HTMLElement[];
  // Exclude the moving typewriter cursor from deterministic width measurements.
  const cursor = node.querySelector(".ch.cur");
  cursor?.classList.remove("cur");
  for (const line of children) line.style.width = "max-content";
  const widths = children.map((line) => line.offsetWidth);
  cursor?.classList.add("cur");
  children.forEach((line, i) => {
    line.style.width = "";
    if (widths[i]! > available) {
      const size = parseFloat(line.style.fontSize);
      line.style.fontSize = Math.max(1, Math.floor((size * available) / widths[i]!)) + "px";
    }
  });
  if (counter) counter.textContent = current ?? "";
  if (plan.meta.faceless) return;
  const face = faceBand(plan.subject, segments, camera, element.t0, element.t1);
  // Avoid fighting the entrance transform on a rising title block.
  const fit = titleFit(element.top, node.offsetHeight, face, Math.min(plan.captions.y - 32, 1320));
  node.style.top = fit.top + "px";
  if (fit.scale < 1) {
    for (const line of children) {
      line.style.fontSize = parseFloat(line.style.fontSize) * fit.scale + "px";
    }
  }
  const mode = modeAt(segments, element.t0);
  const wall = plan.subject.wallLuma;
  if (wall == null || mode !== "full" || fit.top > (face?.top ?? 960)) return;
  for (const line of children) {
    const rgb = line.style.color.match(/\d+/g)?.map(Number);
    if (!rgb || rgb.length < 3) continue;
    const adjusted = wallColor(rgb, wall);
    if (adjusted) {
      line.style.color = adjusted;
      line.style.textShadow = wall >= 125 ? "0 1px 6px #ffffff80" : "0 2px 8px #0009";
    }
  }
}
