/**
 * Simple mode: what the business does decides the styles offered first. "auto" is "Let Rasika
 * choose" (the worker's autopick.py); the rest are preset ids (config/presets.ts).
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

/** The styles that suit a business best: they come first after the featured six in the style
 *  carousel, and the first one is what "Let Rasika choose" is written over. */
export function chipsFor(type: BusinessType): string[] {
  return CHIPS[type];
}

/** The style carousel's first six after "Let Rasika choose": six looks that are clearly unlike
 *  each other ("kinetic-remotion" is Kinetic Pop, config/presets.ts). */
export const FEATURED_STYLES = [
  "zine-collage",
  "comic-pop",
  "punchy-fun",
  "archive-story",
  "paper-explainer",
  "kinetic-remotion",
] as const;

/** One plain line under a carousel card, English and Hindi. Styles without one use their tagline
 *  in English and their family's line in Hindi (FAMILY_LINE). */
export const STYLE_LINE: Record<string, [string, string]> = {
  auto: ["We watch your video and pick the look that fits.", "हम वीडियो देखकर सही लुक चुनेंगे।"],
  "zine-collage": [
    "Cut-and-paste collage, like a handmade magazine.",
    "हाथ से बनी पत्रिका जैसा कटा-चिपका कोलाज।",
  ],
  "comic-pop": [
    "Comic-book panels, POW bursts and bold colours.",
    "कॉमिक जैसे पैनल, POW धमाके और चटक रंग।",
  ],
  "punchy-fun": [
    "Fast and fun: big captions, stickers, a sound on every beat.",
    "तेज़ और मज़ेदार: बड़े कैप्शन, स्टिकर, हर बीट पर आवाज़।",
  ],
  "archive-story": [
    "A documentary story with old-film strips and dates.",
    "पुरानी फ़िल्म और तारीख़ों वाली डॉक्यूमेंट्री कहानी।",
  ],
  "paper-explainer": [
    "Calm explainer on off-white paper, words appear as you speak.",
    "सफ़ेद कागज़ पर शांत समझाने वाला लुक, बोलते ही शब्द आते हैं।",
  ],
  "kinetic-remotion": [
    "You full screen, words pop one by one, with zooms and emoji.",
    "पूरी स्क्रीन पर आप, शब्द एक-एक कर उभरते हैं, ज़ूम और इमोजी के साथ।",
  ],
};

/** A family's line in Hindi, and its name (the carousel's group labels). */
export const FAMILY_LINE: Record<string, { name: [string, string]; hi: string }> = {
  editorial: { name: ["Editorial", "पत्रिका जैसे"], hi: "साफ़, पत्रिका जैसा लुक।" },
  kinetic: { name: ["Kinetic type", "चलते शब्द"], hi: "बोले गए शब्द स्क्रीन पर नाचते हैं।" },
  whiteboard: { name: ["Whiteboard", "व्हाइटबोर्ड"], hi: "व्हाइटबोर्ड पर मार्कर से लिखा हुआ।" },
  chalk: { name: ["Chalkboard", "ब्लैकबोर्ड"], hi: "ब्लैकबोर्ड पर चॉक से समझाया हुआ।" },
  hype: { name: ["Hype cut", "धमाकेदार"], hi: "तेज़ कट, ज़ोरदार आवाज़ें, भरपूर जोश।" },
  launch: { name: ["Launch film", "लॉन्च फ़िल्म"], hi: "नए प्रोडक्ट के लॉन्च जैसा चमकदार लुक।" },
  collage: { name: ["Paper collage", "कागज़ी कोलाज"], hi: "कटे-चिपके कागज़ और तस्वीरों का कोलाज।" },
  blocks: { name: ["Colour blocks", "रंगीन ब्लॉक"], hi: "बड़े रंगीन ब्लॉक और मोटे अक्षर।" },
  beat: { name: ["Beat type", "बीट पर शब्द"], hi: "म्यूज़िक की बीट पर उछलते शब्द।" },
};

const FAMILY_ORDER = Object.keys(FAMILY_LINE);

export interface CarouselStyle {
  id: string;
  /** the group heading shown over the first card of each group */
  group: [string, string];
}

/**
 * Every style in the order the carousel shows it: "Let Rasika choose", the featured six, the
 * business's own picks, then every other style grouped by family. `styles` is every preset
 * (config/presets.ts allPresetCards), so none is left out.
 */
export function carouselStyles(
  type: BusinessType,
  styles: ReadonlyArray<{ id: string; family: string }>,
): CarouselStyle[] {
  const known = new Set(styles.map((s) => s.id));
  const out: CarouselStyle[] = [{ id: "auto", group: ["Picked for you", "आपके लिए"] }];
  const seen = new Set<string>(["auto"]);
  const add = (id: string, group: [string, string]) => {
    if (seen.has(id) || !known.has(id)) return;
    seen.add(id);
    out.push({ id, group });
  };
  for (const id of FEATURED_STYLES) add(id, ["Picked for you", "आपके लिए"]);
  for (const id of CHIPS[type]) add(id, ["Good for your business", "आपके काम के लिए"]);
  const rank = (f: string) => {
    const i = FAMILY_ORDER.indexOf(f);
    return i < 0 ? FAMILY_ORDER.length : i;
  };
  const rest = styles
    .map((s, i) => ({ ...s, i }))
    .filter((s) => !seen.has(s.id))
    .sort((a, b) => rank(a.family) - rank(b.family) || a.i - b.i);
  for (const s of rest) add(s.id, FAMILY_LINE[s.family]?.name ?? ["More styles", "और स्टाइल"]);
  return out;
}

/** A tagline cut to one plain line: no "repo's look:" prefix, no second clause. */
export function plainLine(tagline: string, max = 80): string {
  const t = tagline.replace(/^[^:]{0,40}:\s*/, "").trim();
  const first = t.split(/\s[—–]\s|;\s/)[0]!.trim();
  if (first.length <= max) return first;
  const cut = first.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 15)).replace(/[,.:\s]+$/, "")}…`;
}

/** Language kept with the landing page's choice (components/landing-simple/home.tsx). */
export const LANGUAGE_KEY = "rasika-landing-language";
/** "simple" or "studio": which dashboard "Make a new reel" opens (app/mode/[mode]/route.ts). */
export const MODE_COOKIE = "rasika-mode";
