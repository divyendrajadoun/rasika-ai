/**
 * Simple mode: what the business does decides the styles offered first. "auto" is "Let Rasika
 * choose" (the worker's autopick.py); the rest are preset ids, each with a real demo render.
 */
export const BUSINESS_TYPES = ["shop", "brand", "creator", "coach", "food", "fitness"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const BUSINESS_LABEL: Record<BusinessType, [string, string]> = {
  shop: ["Shop", "दुकान"],
  brand: ["Brand", "ब्रांड"],
  creator: ["Creator", "क्रिएटर"],
  coach: ["Coach / Teacher", "कोच / टीचर"],
  food: ["Food", "खाना"],
  fitness: ["Fitness", "फ़िटनेस"],
};

const CHIPS: Record<BusinessType, string[]> = {
  shop: ["bold-ad", "festive-bandhani", "tabloid-headline"],
  brand: ["boardroom-navy", "editorial-ivory", "clean-cut-mono"],
  creator: ["creator-yellow", "comic-pop", "beat-type"],
  coach: ["boardroom-navy", "creator-yellow", "mikku-royal"],
  food: ["bold-ad", "festive-bandhani", "editorial-ivory"],
  fitness: ["beat-type", "punchy-fun", "cinema-bebas"],
};

/** The three styles shown as chips next to "Let Rasika choose". */
export function chipsFor(type: BusinessType): string[] {
  return CHIPS[type];
}

/** Language kept with the landing page's choice (components/landing-simple/home.tsx). */
export const LANGUAGE_KEY = "rasika-landing-language";
/** "simple" or "studio": which dashboard "Make a new reel" opens (app/mode/[mode]/route.ts). */
export const MODE_COOKIE = "rasika-mode";
