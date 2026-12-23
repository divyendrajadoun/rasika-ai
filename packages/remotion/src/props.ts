/**
 * Input props of the KineticPop composition. The worker (apps/worker/rasika_worker/remotion.py)
 * writes them as JSON; scripts/render.mjs sets `assetBase` to the local server that serves the
 * job's files (the source take, the user's images, the logo). Every time is in seconds of the
 * source take; the stage is always 1080×1920 (a preview is the same composition at scale 0.5).
 */

export type Word = { w: string; t: number; end?: number };

/** an emoji or sticker that pops beside the caption on a word */
export type EmojiBeat = { t: number; emoji: string };
/** a quick punch-in zoom on an emphasis word */
export type PunchBeat = { t: number; scale: number; dur: number };
/** a full-screen keyword slam */
export type SlamBeat = { t: number; dur: number; text: string };
/** one of the user's images popping in as a card */
export type ImageBeat = { t: number; dur: number; src: string };

export type Beats = {
  /** indexes into `words`: drawn bigger, in the accent colour */
  emphasis: number[];
  emoji: EmojiBeat[];
  punches: PunchBeat[];
  slams: SlamBeat[];
  images: ImageBeat[];
};

export type KineticPalette = {
  stage: string;
  mar: string;
  ter: string;
  gold: string;
  goldd: string;
  iv: string;
  ink: string;
};

export type EndCardProps = {
  t0: number;
  brand: string;
  line1: string;
  line2?: string | null;
  handle?: string | null;
  /** asset path of the brand's logo */
  logo?: string | null;
};

export type KineticPopProps = {
  durationSec: number;
  /** the source take, relative to assetBase (or a full URL); null draws the stage colour */
  video: string | null;
  /** where relative assets are served from ("" → the bundle's public folder) */
  assetBase: string;
  words: Word[];
  beats: Beats;
  palette: KineticPalette;
  fonts: { caption: string; poster: string; ui: string };
  /** font family → file in the bundle's public folder (packages/engine/fonts) */
  fontFiles: Record<string, string>;
  captionY: number;
  captionSize: number;
  endCard: EndCardProps | null;
  progressBar: boolean;
};

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;

export const defaultProps: KineticPopProps = {
  durationSec: 6,
  video: null,
  assetBase: "",
  words: [
    { w: "Stop", t: 0.3, end: 0.6 },
    { w: "scrolling", t: 0.6, end: 1.1 },
    { w: "this", t: 1.2, end: 1.4 },
    { w: "changes", t: 1.4, end: 1.8 },
    { w: "everything", t: 1.8, end: 2.5 },
    { w: "in", t: 2.7, end: 2.8 },
    { w: "30", t: 2.8, end: 3.2 },
    { w: "seconds", t: 3.2, end: 3.8 },
  ],
  beats: {
    emphasis: [1, 4, 6],
    emoji: [{ t: 1.8, emoji: "\u{1F525}" }],
    punches: [{ t: 0.6, scale: 1.18, dur: 0.6 }],
    slams: [{ t: 2.8, dur: 0.9, text: "30 SECONDS" }],
    images: [],
  },
  palette: {
    stage: "#111111",
    mar: "#FFD400",
    ter: "#FF3D7F",
    gold: "#FFD400",
    goldd: "#B38F00",
    iv: "#FFFFFF",
    ink: "#111111",
  },
  fonts: { caption: "Poppins", poster: "Anton", ui: "Inter" },
  fontFiles: { Poppins: "Poppins-Bold.ttf", Anton: "Anton.ttf", Inter: "Inter.ttf" },
  captionY: 1340,
  captionSize: 104,
  endCard: { t0: 4.2, brand: "Rasika", line1: "Follow for more", handle: "@rasika" },
  progressBar: true,
};
