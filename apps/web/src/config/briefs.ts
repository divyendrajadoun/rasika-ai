/**
 * Films made from a brief instead of footage. Mirrors apps/worker/rasika_worker/brief.py KINDS (the
 * worker writes, scores and designs them); this side says what each one needs from the user.
 */

export type BriefKindId =
  | "launch"
  | "showreel"
  | "app"
  | "recipe"
  | "versus"
  | "machine"
  | "journey"
  | "explainer"
  | "editorial"
  | "tierlist"
  | "product"
  | "referral"
  | "hype"
  | "flyover"
  | "diagram"
  | "animate"
  | "roundup"
  | "researched"
  | "toon"
  | "whatif3d"
  | "stickfig"
  | "graph"
  | "maproute"
  | "breakdown"
  | "minimal"
  | "chat"
  | "prompt"
  | "compare"
  | "ranking"
  | "notify"
  | "steps"
  | "headline";

/** 3D and motion animations (apps/worker/rasika_worker/motion.py and whatif.py) */
export const MOTION_KIND_IDS: BriefKindId[] = [
  "whatif3d",
  "stickfig",
  "graph",
  "maproute",
  "breakdown",
  "minimal",
  "chat",
  "prompt",
  "compare",
  "ranking",
  "notify",
  "steps",
  "headline",
];

/**
 * The sections the kinds are shown in (wizard + dashboard), by what the person wants to make, in
 * plain words: the section says what you give, the card says what you get.
 */
export type BriefGroup = "topic" | "motion" | "ui" | "website" | "post" | "animate" | "fun";
export const BRIEF_GROUPS: { id: BriefGroup; title: string; give: string; blurb: string }[] = [
  {
    id: "topic",
    title: "Explain something",
    give: "A topic in one line",
    blurb: "Teach, explain or tell a story. We research it, write it, voice it and animate it.",
  },
  {
    id: "motion",
    title: "3D and motion animations",
    give: "A question, a number or a trip",
    blurb:
      "No footage at all. A 3D cartoon what-if, a stick-figure explainer, or a quick animated graph, map route, exploded view or line art.",
  },
  {
    id: "ui",
    title: "UI motion graphics",
    give: "A line with your words",
    blurb:
      "Sleek dark app-style animations: an AI chat, a prompt bar, before and after bars, a ranked list, phone notifications, step cards or a kinetic headline.",
  },
  {
    id: "website",
    title: "Promote a product or website",
    give: "Your website link",
    blurb: "A launch or promo film made from your real website: its screens, colours and words.",
  },
  {
    id: "post",
    title: "Turn a post into a reel",
    give: "A post with links",
    blurb:
      "Paste a post that lists tools, repos or products. We visit every link and explain each one.",
  },
  {
    id: "animate",
    title: "Animate your own idea",
    give: "An idea and 1–3 style pictures",
    blurb: "Show a style you love and say what it's about. Every frame is drawn to match it.",
  },
  {
    id: "fun",
    title: "Just for fun",
    give: "A line or two",
    blurb: "Comic fights, tier lists, music machines and storybooks.",
  },
];

export type BriefField =
  | { id: "url"; label: string; placeholder: string; help: string }
  | { id: "recipe"; label: string; placeholder: string; help: string }
  | { id: "subject"; label: string; placeholder: string; help: string }
  | { id: "topic"; label: string; placeholder: string; help: string }
  | { id: "contenders" }
  | { id: "line" }
  | { id: "focus"; label: string; placeholder: string; help: string }
  | { id: "seconds"; options: number[] }
  | { id: "closing" }
  | { id: "presets"; items: { label: string; text: string; seconds?: number }[] }
  | { id: "narrate" }
  | { id: "post"; label: string; placeholder: string; help: string }
  | { id: "speaker" }
  | { id: "look" }
  | { id: "theme" }
  | { id: "host" }
  | { id: "toonLook" }
  | { id: "voice" }
  | { id: "cta" };

/** The cartoon hosts of a toon explainer (apps/worker/rasika_worker/toonhost.py HOSTS), each with a
 * voice that suits them; the voice can be changed. Stills in /demo/hosts. */
export type ToonHostId = "arjun" | "meera" | "kabir" | "zoe";
export const TOON_HOSTS: { id: ToonHostId; name: string; blurb: string; voice: string }[] = [
  { id: "arjun", name: "Arjun", blurb: "Beanie, glasses, beard.", voice: "aura-2-apollo-en" },
  { id: "meera", name: "Meera", blurb: "Long hair, orange jacket.", voice: "aura-2-thalia-en" },
  {
    id: "kabir",
    name: "Kabir",
    blurb: "Short hair, beard, navy jacket.",
    voice: "aura-2-orion-en",
  },
  { id: "zoe", name: "Zoe", blurb: "Curly hair, glasses, green jacket.", voice: "aura-2-luna-en" },
];

/** The stages of a toon explainer (apps/worker/rasika_worker/toon.py LOOKS). */
export type ToonLookId = "paper" | "night" | "mint";
export const TOON_LOOKS: {
  id: ToonLookId;
  name: string;
  blurb: string;
  swatch: [string, string, string];
}[] = [
  {
    id: "paper",
    name: "Paper",
    blurb: "Linen paper, black type, red accents.",
    swatch: ["#eeebe5", "#16130f", "#e0322b"],
  },
  {
    id: "night",
    name: "Night",
    blurb: "Near-black, white type, coral accents.",
    swatch: ["#141418", "#f4f1ea", "#ff5a4e"],
  },
  {
    id: "mint",
    name: "Mint",
    blurb: "Soft mint paper, deep green type, orange accents.",
    swatch: ["#e7f0ea", "#10201a", "#e2502b"],
  },
];

/** The looks of a researched explainer (apps/worker/rasika_worker/hyper.py THEMES), or a reel to match. */
export type ExplainerThemeId = "studio" | "night" | "pop";
export const EXPLAINER_THEMES: {
  id: ExplainerThemeId;
  name: string;
  blurb: string;
  swatch: [string, string, string];
}[] = [
  {
    id: "studio",
    name: "Studio",
    blurb: "Warm paper, drifting light, bold black type, one orange word.",
    swatch: ["#f1e9dd", "#1e1813", "#c2571b"],
  },
  {
    id: "night",
    name: "Night",
    blurb: "Deep navy, violet and teal light, warm amber accents.",
    swatch: ["#0d0f14", "#f4f1ea", "#ffb347"],
  },
  {
    id: "pop",
    name: "Pop",
    blurb: "Butter yellow, pink and blue light, red accents.",
    swatch: ["#fff2b8", "#111111", "#e8361c"],
  },
];

/** The designed looks of a roundup film (packages/engine/src/roundup.ts), or a reel to match. */
export type RoundupLookId = "signal" | "frontpage" | "loud" | "keynote" | "terminal";
export const ROUNDUP_LOOKS: { id: RoundupLookId; name: string; blurb: string }[] = [
  {
    id: "signal",
    name: "Signal",
    blurb: "Dark tech: glowing 3D screens, outlined numerals, a moving grid.",
  },
  {
    id: "frontpage",
    name: "Front page",
    blurb: "Newspaper: paper, serif headlines, taped clippings, a red marker.",
  },
  {
    id: "loud",
    name: "Loud",
    blurb: "Bold pop: a colour block per item, giant numbers, stickers, bounce.",
  },
  {
    id: "keynote",
    name: "Keynote",
    blurb: "Polished: drifting colour light, glass panels, big rounded screens.",
  },
  {
    id: "terminal",
    name: "Terminal",
    blurb: "Hacker: scanlines, typed commands, a green preview turning to colour.",
  },
];

export interface BriefKind {
  id: BriefKindId;
  group: BriefGroup;
  title: string;
  /** what the film is, one line */
  blurb: string;
  /** what the user has to give, in plain words (shown on the card and the form) */
  youGive: string;
  /** what comes back */
  youGet: string;
  fields: BriefField[];
  /** the look (a preset id) */
  preset: string;
  /** narrated by a voice (true) or carried by on-screen type and music (false) */
  narrate: boolean;
  /** the longest the film runs, for the credit estimate */
  maxSeconds: number;
  /** prefilled example the user can keep or replace */
  example: Record<string, string>;
}

const FOCUS_FIELD: BriefField = {
  id: "focus",
  label: "What should it focus on? (optional)",
  placeholder: "e.g. the new AI triage feature; for developers at startups",
  help: "Leave empty and we pick the product's strongest moments from its own page.",
};

/** The through-line films: one real element of the product carries the whole film. */
const THROUGH_GET =
  "one real element of your product (its main button or logo) carries the film: it morphs scene to scene, a cursor clicks your real controls while the camera zooms screen-studio style, and it lands as your logo on the end card. In your own colours and typeface, on a 120 BPM beat.";

const URL_FIELD: BriefField = {
  id: "url",
  label: "Website link",
  placeholder: "https://linear.app",
  help: "A public page of the product. We open it, take real screenshots and use its own words; we never invent features or numbers.",
};

export const BRIEF_KINDS: BriefKind[] = [
  {
    id: "whatif3d",
    group: "motion",
    title: "3D what-if explainer",
    blurb:
      'Ask a "what if" or "could X stop Y" question: a 3D cartoon short answers it, with slow-motion impacts.',
    youGive: "A question in one line, and a voice.",
    youGet:
      'A 30–40 s 3D cartoon short: cartoon people and props built in 3D on a bright blue sky, a hook, the common belief, a "But" twist, examples that build and the answer, with slow-motion impacts, sparks, a red force ripple and 1–3 word captions on the voice. The script is written to well-known facts; every shot is checked in a browser before the render. It takes about 15–30 minutes to make.',
    fields: [
      {
        id: "topic",
        label: "Your question",
        placeholder: "Could a bowling ball and a feather hit the ground together?",
        help: "One line. Physical things work best: impacts, falls, forces, what stops what.",
      },
      { id: "voice" },
    ],
    preset: "dark-ios",
    narrate: true,
    maxSeconds: 42,
    example: { topic: "Could a bowling ball and a feather hit the ground at the same time?" },
  },
  {
    id: "stickfig",
    group: "motion",
    title: "Stick-figure explainer",
    blurb: "A funny stick-figure reel that explains a curious question in under 45 seconds.",
    youGive: "A question or topic in one line, and a voice.",
    youGet:
      "A 35–45 s stick-figure explainer: a bright cartoon world drawn in code, stick people with big faces, whip transitions, 1–2 word captions and whooshes on the cuts. Facts are kept to what is well known. It takes about 10–20 minutes to make.",
    fields: [
      {
        id: "topic",
        label: "Your question",
        placeholder: "Why did pirates wear eye patches?",
        help: "One line. Curious why and what-if questions work best.",
      },
      { id: "voice" },
    ],
    preset: "dark-ios",
    narrate: true,
    maxSeconds: 46,
    example: { topic: "Why did pirates wear eye patches?" },
  },
  {
    id: "graph",
    group: "motion",
    title: "Growth graph",
    blurb: "One smooth line draws itself while a big number counts up to your result.",
    youGive: "What grew and the real numbers, oldest first.",
    youGet:
      "A 5 s animation, black on white (or white on black): the line draws itself, the number counts up with its tip and lands on the final value, with a short music sting. We never invent numbers: give the points in between.",
    fields: [
      {
        id: "topic",
        label: "What grew, with the numbers",
        placeholder:
          "Followers, Jan to Sep: 1.2K, 2.1K, 3.4K, 5K, 9K, 24K, 51K, 78K, 100K. Dark please.",
        help: "Two or more numbers. Add the months or years if you want them under the line.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 6,
    example: {
      topic: "Followers, Jan to Sep: 1.2K, 2.1K, 3.4K, 5K, 9K, 24K, 51K, 78K, 100K",
    },
  },
  {
    id: "maproute",
    group: "motion",
    title: "3D map route",
    blurb: "A white 3D city where your route draws itself, a pin drops and the ETA counts down.",
    youGive: "Where to, and how far or how long.",
    youGet:
      "A 5 s 3D animation: the route draws itself while the camera rides along, a red pin drops with a bounce, the ETA counts down to Arrived and the destination card appears. The city is decoration, not a real map.",
    fields: [
      {
        id: "topic",
        label: "The trip",
        placeholder: "Home to the gym, 2.8 km, 9 minutes",
        help: "The place and the distance or the minutes. Name a colour if you want one.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 6,
    example: { topic: "Home to Iron Yard Gym, 2.8 km, 9 minutes" },
  },
  {
    id: "breakdown",
    group: "motion",
    title: "3D exploded view",
    blurb: "A 3D phone comes apart layer by layer, every part with a line and a label.",
    youGive: "What the labels should say (real specs, or a joke).",
    youGet:
      "A 5 s 3D animation of a phone that comes apart into six layers, each with a leader line, a number and your label. The shape is always a phone; the words are yours.",
    fields: [
      {
        id: "topic",
        label: "What to label",
        placeholder: "My phone, every part labelled like a joke",
        help: "Name the phone for its real specs, or ask for a joke. Six short labels.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 6,
    example: { topic: "My phone, every part labelled like a joke" },
  },
  {
    id: "minimal",
    group: "motion",
    title: "Minimal line art",
    blurb: "Black and white: a dot hops up hairline steps and lands on one quiet line.",
    youGive: "An idea about steady progress, in a line or two.",
    youGet:
      "A 5 s animation: thin white steps rise one by one, a white dot hops up them, an orbit draws around it at the top and your second line swaps in. Lowercase and calm.",
    fields: [
      {
        id: "topic",
        label: "Your line",
        placeholder: "Every step feels small until you look back",
        help: "A setup and a turn. Habits, patience and compounding suit the picture.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 6,
    example: { topic: "Every step feels small until you look back" },
  },
  {
    id: "chat",
    group: "ui",
    title: "AI chat",
    blurb: "A question pops in, typing dots bounce, and the answer types itself out.",
    youGive: "The question, and the answer if you have one.",
    youGet:
      "A 5–7 s dark animation of a chat: your question as a grey bubble, typing dots, then the reply typed out with a cursor. If you only give the question we write a short, sensible answer.",
    fields: [
      {
        id: "topic",
        label: "The chat",
        placeholder:
          "Q: Should I quit my job to make reels? A: Not yet. Post daily for 90 days first.",
        help: "The question, and the answer if you want to choose it.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: {
      topic: "Q: Should I quit my job to make reels? A: Not yet. Post daily for 90 days first.",
    },
  },
  {
    id: "prompt",
    group: "ui",
    title: "Prompt bar",
    blurb: "Your prompt types itself into a sleek input bar and the send button is pressed.",
    youGive: "What gets typed, and a heading if you want one.",
    youGet:
      "A 4–5 s dark animation: a heading fades in, your prompt types into a rounded bar and the round send button is pressed.",
    fields: [
      {
        id: "topic",
        label: "The prompt",
        placeholder: "Heading: What should we build? Prompt: a landing page for my bakery",
        help: "What types out, up to 80 characters. Add a heading above it if you like.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: { topic: "Heading: What should we build? Prompt: a landing page for my bakery" },
  },
  {
    id: "compare",
    group: "ui",
    title: "Before and after bars",
    blurb: "A dim bar and a bright bar grow on a glass card, then a caption pill rises.",
    youGive: "Both numbers, what each one is, and a caption.",
    youGet:
      "A 4 s dark animation: two bars grow to your numbers with their values and labels, then a caption pill. We never invent numbers.",
    fields: [
      {
        id: "topic",
        label: "The two numbers",
        placeholder: "Editing by hand 4 hrs vs with Rasika 10 min, caption 24x faster",
        help: "Before and after, each with its number. Add a caption if you want one.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: { topic: "Editing by hand 4 hrs vs with Rasika 10 min, caption 24x faster" },
  },
  {
    id: "ranking",
    group: "ui",
    title: "Ranked list",
    blurb: "Rows slide in one by one: the rank, a letter tile, the name and a score.",
    youGive: "Three to six things, best first, with scores if you have them.",
    youGet:
      "A 4 s dark animation of a ranked list with your title. Scores only appear if you give them.",
    fields: [
      {
        id: "topic",
        label: "The list",
        placeholder: "Best AI video tools: Veo 3.1 98, Kling 94, Sora 88, Runway 85",
        help: "A title, then three to six names, best first.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: { topic: "Best AI video tools: Veo 3.1 98, Kling 94, Sora 88, Runway 85" },
  },
  {
    id: "notify",
    group: "ui",
    title: "Phone notifications",
    blurb: "A lock screen with a big clock, then your notifications drop in one by one.",
    youGive: "What the notifications say.",
    youGet:
      "A 4–5 s dark animation of a phone lock screen: the date and time, then one to four notifications with an app icon, a title, a line and a time.",
    fields: [
      {
        id: "topic",
        label: "The notifications",
        placeholder: "Three payment notifications: ₹4,999, ₹12,000 and ₹2,500 from new clients",
        help: "What they are about and what they say. One to four.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: { topic: "Three payment notifications: ₹4,999, ₹12,000 and ₹2,500 from new clients" },
  },
  {
    id: "steps",
    group: "ui",
    title: "Step cards",
    blurb: "Numbered glass cards rise one after another, each with a title and a note.",
    youGive: "Two to four steps, in order.",
    youGet:
      "A 4–5 s dark animation: your steps as numbered cards (01, 02, 03) with a title, a short note and a progress bar sweeping in.",
    fields: [
      {
        id: "topic",
        label: "The steps",
        placeholder: "How to start: record one clean take, cut the dead air, post it everywhere",
        help: "A title and two to four steps.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: { topic: "How to start: record one clean take, cut the dead air, post it everywhere" },
  },
  {
    id: "headline",
    group: "ui",
    title: "Kinetic headline",
    blurb: "Three big stacked words, the middle one in a glossy pill with a sheen.",
    youGive: "A short phrase; say which word to stress.",
    youGet:
      "A 4–5 s dark animation: three big silver words in capitals, the key one in a glossy pill with a moving sheen, inside thin orbit rings with a warm glow.",
    fields: [
      {
        id: "topic",
        label: "Your phrase",
        placeholder: "You launch what you want, stress launch",
        help: "Three words work best. Say which one to stress.",
      },
    ],
    preset: "dark-ios",
    narrate: false,
    maxSeconds: 9,
    example: { topic: "You launch what you want, stress launch" },
  },
  {
    id: "toon",
    group: "topic",
    title: "Animated explainer with a host",
    blurb:
      "Type what the reel is about in one line: a cartoon host walks your viewers through it, step by step.",
    youGive: "A topic in one line (links welcome), a host and a comment word.",
    youGet:
      "A 40–65 s reel in the AI-animated format: a hook on a cork board, a roadmap of the steps, then each step with a big label, a numbered badge and app, browser and phone cards that pop, get clicked, ticked and stamped; the host talks (lips on the voice), points and celebrates; every word of the voice writes itself on screen with red accents; a pop, whoosh or click on everything that moves; a comment call to action. Facts come from research, with sources.",
    fields: [
      {
        id: "topic",
        label: "What is the reel about?",
        placeholder: "How to set up UPI AutoPay for your monthly bills, step by step",
        help: "One line is enough. Steps work best: how to do something, set something up, or fix something. Add links and we open them.",
      },
      { id: "host" },
      { id: "voice" },
      { id: "toonLook" },
      { id: "cta" },
    ],
    preset: "dark-ios",
    narrate: true,
    maxSeconds: 66,
    example: { topic: "How to set up UPI AutoPay for your monthly bills, step by step" },
  },
  {
    id: "researched",
    group: "topic",
    title: "Explainer from a topic",
    blurb:
      'Name a topic or paste a post: we research it and make a fast "how it works" reel with real numbers.',
    youGive: "A topic, an idea or a post (links welcome).",
    youGet:
      'A 40–65 s narrated reel in the "how it works" format: a hook on screen from the first frame, then a new scene every 2–3 seconds (steps on cards, the real pages, numbers that count up), captions on every word, and a comment call to action. Every number comes from the research, with its source.',
    fields: [
      {
        id: "topic",
        label: "What should it explain?",
        placeholder: "How UPI payments work in India, for a beginner",
        help: "A topic, an idea or a whole post. Add links and we open them; we also search the web and only use facts we can source.",
      },
      { id: "theme" },
    ],
    preset: "dark-ios",
    narrate: true,
    maxSeconds: 66,
    example: { topic: "How UPI payments work in India, explained for a beginner" },
  },
  {
    id: "roundup",
    group: "post",
    title: "Roundup from a post",
    blurb:
      "A post listing repos, tools or products becomes a reel: each one shown on its real page while a voice explains it.",
    youGive: "The post, with a link for each thing it lists.",
    youGet:
      "A 45–90 s reel: a hook, then each item with its real page, its demo clip and its numbers on screen while a voice (or an AI presenter) explains it in plain words, captions throughout, and a recap of every name at the end. Facts come only from the post and the pages.",
    fields: [
      {
        id: "post",
        label: "Paste the post",
        placeholder: "1. owner/repo — what it does\nhttps://github.com/owner/repo\n\n2. …",
        help: "Up to 8 items, each with its link. We open every link: the page, its README, its demo clips and today's numbers.",
      },
      { id: "look" },
      { id: "speaker" },
    ],
    preset: "dark-ios",
    narrate: true,
    maxSeconds: 90,
    example: {
      post: "Today's GitHub top 3: AI design skills and a robot duck\n\n1. pbakaus/impeccable\nA design language that makes AI coding assistants understand design.\nhttps://github.com/pbakaus/impeccable\n\n2. Nutlope/hallmark\nA design skill that rejects AI slop, for Claude Code, Codex and Cursor.\nhttps://github.com/Nutlope/hallmark\n\n3. pollen-robotics/microduck\nA mini two-legged duck robot that walks, trained with reinforcement learning.\nhttps://github.com/pollen-robotics/microduck",
    },
  },
  {
    id: "launch",
    group: "website",
    title: "SaaS launch film",
    blurb: "The polished launch video founders post on X: features, benefits and real screens.",
    youGive: "Your product's website link.",
    youGet: "A high-end 30 s launch film: " + THROUGH_GET,
    fields: [URL_FIELD, FOCUS_FIELD, { id: "seconds", options: [20, 30, 40] }],
    preset: "saas-launch",
    narrate: false,
    maxSeconds: 32,
    example: { url: "https://linear.app" },
  },
  {
    id: "showreel",
    group: "website",
    title: "15-second motion showreel",
    blurb: "A dynamic motion-design reel for a website, as if it were your showreel.",
    youGive: "A website link.",
    youGet: "A 15 s showreel matching your landing page: " + THROUGH_GET,
    fields: [URL_FIELD, FOCUS_FIELD],
    preset: "showreel-kinetic",
    narrate: false,
    maxSeconds: 16,
    example: { url: "https://vercel.com" },
  },
  {
    id: "app",
    group: "website",
    title: "Apple-style app film",
    blurb: "A calm, premium 30-second film of your app: one idea per shot, lots of white space.",
    youGive:
      "Your app's website or landing page link. Add screenshots on the next step if you have them.",
    youGet: "A 30 s keynote-style film, white space and one idea per shot: " + THROUGH_GET,
    fields: [URL_FIELD, FOCUS_FIELD, { id: "seconds", options: [20, 30] }],
    preset: "porcelain-keynote",
    narrate: false,
    maxSeconds: 32,
    example: { url: "https://things.app" },
  },
  {
    id: "recipe",
    group: "topic",
    title: "Recipe explainer",
    blurb:
      "From an empty glass to the finished drink, every ingredient and measure shown as it pours.",
    youGive: "The recipe: ingredients with their measures, the method, the garnish.",
    youGet:
      "A 30 s explainer: the glass fills layer by layer with each measure labelled, then the garnish and the name.",
    fields: [
      {
        id: "recipe",
        label: "Recipe",
        placeholder:
          "Negroni: 30 ml gin, 30 ml Campari, 30 ml sweet vermouth. Stir with ice, strain over a big cube, orange peel.",
        help: "Write it the way you would tell a friend. Your measures are used exactly as written.",
      },
    ],
    preset: "recipe-explainer",
    narrate: false,
    maxSeconds: 32,
    example: {
      recipe:
        "Negroni: 30 ml gin, 30 ml Campari, 30 ml sweet vermouth. Stir with ice, strain over a big cube, garnish with an orange peel.",
    },
  },
  {
    id: "versus",
    group: "fun",
    title: "Versus: a comic fight",
    blurb: "A one-minute arcade-style fight with a plot, special moves, a K.O. and a clear winner.",
    youGive: "Two contenders (people, brands, ideas) and, if you like, who wins.",
    youGet:
      "A 1-minute fight narrated by an announcer: health bars, rounds, absurd special moves, a K.O., the winner's banner.",
    fields: [{ id: "contenders" }],
    preset: "versus-arcade",
    narrate: true,
    maxSeconds: 62,
    example: { a: "Tabs", b: "Spaces", winner: "" },
  },
  {
    id: "machine",
    group: "fun",
    title: "Music machine",
    blurb:
      "A line types out on paper, falls apart into a music machine, and the machine plays a beat.",
    youGive: "The line that types out, and the closing words.",
    youGet:
      "A 20 s film: 12 s of silence while the machine builds, then every block the ball hits plays a note, then your closing words on a final hit.",
    fields: [{ id: "line" }],
    preset: "music-machine",
    narrate: false,
    maxSeconds: 22,
    example: { line: "make it catchy.", end: "ONE PROMPT" },
  },
  {
    id: "journey",
    group: "fun",
    title: "Storybook journey",
    blurb:
      "A pastel, symmetrical, chaptered vignette in the Grand Budapest Hotel manner, told through a window.",
    youGive: "What the story is about, in a sentence.",
    youGet:
      "A 30 s film: a framed window onto the passing seasons, chapter cards, deadpan lines, a waltz.",
    fields: [
      {
        id: "subject",
        label: "What's the story?",
        placeholder:
          "Four seasons passing outside a train window, a cosy carriage, a cup of coffee on the table.",
        help: "One or two sentences. Name the place, the mood and anything that should be in the frame.",
      },
    ],
    preset: "grand-budapest",
    narrate: false,
    maxSeconds: 32,
    example: {
      subject:
        "Four seasons passing outside a train window, a cosy carriage, a cup of coffee on the table.",
    },
  },
  {
    id: "explainer",
    group: "topic",
    title: "Animated explainer",
    blurb:
      "A Kurzgesagt-style explainer: an illustrated world in parallax, a little flying host, numbers as characters.",
    youGive: "A topic or a question, in a sentence (and, if you like, the angle you want).",
    youGet:
      "A 40–60 s narrated film: one illustrated world (space, earth, city, ocean, cell or lab), a bee host that points and taps, crowds of little figures for the numbers, a payoff.",
    fields: [
      {
        id: "topic",
        label: "What should it explain?",
        placeholder: "Why is the sky blue, and why are sunsets red?",
        help: "A topic or a question. Add the angle or the one fact you want in it; we only use well-known facts and never invent statistics.",
      },
    ],
    preset: "kurz-explainer",
    narrate: true,
    maxSeconds: 62,
    example: { topic: "Why is the sky blue, and why are sunsets red?" },
  },
  {
    id: "editorial",
    group: "topic",
    title: "Editorial explainer",
    blurb:
      "A Vox-style narrated explainer told with paper evidence: clippings, documents, a red marker.",
    youGive: "A topic or a story, in a sentence (a date or a source you want cited helps).",
    youGet:
      "A 40–60 s narrated film: newspaper clippings and documents with the key phrase marked in red, numbers on the spoken word, a clear 'so what'.",
    fields: [
      {
        id: "topic",
        label: "What's the story?",
        placeholder: "How the Wright brothers' 12-second flight in 1903 changed travel",
        help: "A topic, an event or a question. The clippings paraphrase well-established facts; they never imitate a real newspaper's headline.",
      },
    ],
    preset: "vox-paper",
    narrate: true,
    maxSeconds: 62,
    example: { topic: "How the Wright brothers' 12-second flight in 1903 changed travel" },
  },
  {
    id: "tierlist",
    group: "fun",
    title: "Tier list",
    blurb:
      "The viral ranking format: S to D, each pick flying into its tier on the word, a hot take at the top.",
    youGive: "What to rank (and, if you like, the picks and where they go).",
    youGet:
      "A 25–40 s narrated tier list: a ranking board, 6–10 picks dropping in with a hit, a funny reason for each, captions in a blue box.",
    fields: [
      {
        id: "topic",
        label: "What are we ranking?",
        placeholder: "Programming languages for a first project. Python in S, put Brainfuck in D.",
        help: "The topic, plus any picks and tiers you want. Rankings are framed as opinions; names only, never faces.",
      },
    ],
    preset: "tier-list",
    narrate: true,
    maxSeconds: 40,
    example: { topic: "Breakfast foods, ranked. Cereal in S, plain toast in D." },
  },
  {
    id: "animate",
    group: "animate",
    title: "Animate anything",
    blurb:
      "Your style references and a rough idea become a film drawn entirely in code: no video model, no stock footage.",
    youGive:
      "1–3 images of a style you love (next step), a topic or story, a length, and if you like narration and an ending.",
    youGet:
      "An 8–30 s animated film in your style: a style guide, checked facts for explainers, 2–4 s shots with a moving camera, music in code, every shot checked against your references and fixed before render.",
    fields: [
      {
        id: "presets",
        items: [
          {
            label: "Hummingbird explainer",
            text: "A cool explainer video on how a hummingbird hovers",
            seconds: 15,
          },
          {
            label: "Kids' story",
            text: "A tiny paper rocket that dreams of touching the moon, told in 6 shots with a happy ending",
            seconds: 30,
          },
          {
            label: "Product ad",
            text: "A launch ad for my app [name + one line about what it does]. Show the problem, the app solving it, and end on the logo",
            seconds: 20,
          },
          {
            label: "Science explainer",
            text: "How bees tell each other where the flowers are (the waggle dance). Verify the facts",
            seconds: 15,
          },
          {
            label: "Milestone",
            text: "My channel hit 10,000 followers. Big number count-up, my brand colours, a confetti burst",
            seconds: 8,
          },
        ],
      },
      {
        id: "topic",
        label: "Story or topic",
        placeholder: "A cool explainer video on how a hummingbird hovers",
        help: "A rough idea is enough. For explainers we only show facts we can source, and keep the sources.",
      },
      { id: "seconds", options: [8, 10, 15, 20, 30] },
      { id: "narrate" },
      {
        id: "focus",
        label: "Words or an ending (optional)",
        placeholder: "e.g. end on “Hover like a hummingbird”",
        help: "Pure animation beats on-screen text: most shots have no words at all.",
      },
    ],
    preset: "animate-studio",
    narrate: false,
    maxSeconds: 31,
    example: { topic: "A cool explainer video on how a hummingbird hovers", seconds: "15" },
  },
  {
    id: "product",
    group: "website",
    title: "Product film",
    blurb: "A 40-second film of what your product does and who it's for, on its real interface.",
    youGive: "Your product's website link (and, if you like, what to focus on).",
    youGet: "A 40 s product film: " + THROUGH_GET,
    fields: [URL_FIELD, FOCUS_FIELD, { id: "seconds", options: [30, 40, 60] }],
    preset: "porcelain-keynote",
    narrate: false,
    maxSeconds: 62,
    example: { url: "https://linear.app", seconds: "40" },
  },
  {
    id: "referral",
    group: "website",
    title: "Referral promo",
    blurb: "15 seconds on how your referral programme works and what people get.",
    youGive:
      "The link to your referral page (or your site), and the reward in a line if it isn't on the page.",
    youGet:
      "A 15 s promo: how referring works and what you get, ending on how to start referring. " +
      THROUGH_GET,
    fields: [
      URL_FIELD,
      {
        id: "focus",
        label: "The programme in a line (optional)",
        placeholder: "e.g. Give a friend a month free, get a month free when they subscribe",
        help: "We only say what your page (or this line) says: no invented rewards or numbers.",
      },
    ],
    preset: "porcelain-keynote",
    narrate: false,
    maxSeconds: 16,
    example: { url: "https://dropbox.com/referrals" },
  },
  {
    id: "hype",
    group: "website",
    title: "Hype launch",
    blurb: "A punchy 20-second launch video for socials.",
    youGive: "Your product's website link (and what to focus on, if you like).",
    youGet: "A 20 s hype video: " + THROUGH_GET,
    fields: [URL_FIELD, FOCUS_FIELD, { id: "seconds", options: [15, 20, 30] }],
    preset: "porcelain-keynote",
    narrate: false,
    maxSeconds: 32,
    example: { url: "https://cal.com", seconds: "20" },
  },
  {
    id: "flyover",
    group: "website",
    title: "Landing-page fly-over",
    blurb:
      "A 3D camera glides over your landing page, rises to show it whole, and dives into the hero.",
    youGive:
      "Your landing page link and a two-part closing line (a statement, then a short italic tail). Your brand name goes on the Brand step.",
    youGet:
      "A 14.5 s film: your page flat on a bright studio floor, one continuous camera with thin focus, the hero landing as a card under your two-line title and logo.",
    fields: [URL_FIELD, { id: "closing" }],
    preset: "porcelain-keynote",
    narrate: false,
    maxSeconds: 15,
    example: {
      url: "https://linear.app",
      closeLine: "Built for the way you work.",
      closeTail: "Finally.",
    },
  },
  {
    id: "diagram",
    group: "topic",
    title: "Diagram explainer",
    blurb:
      "One diagram, one continuous space: the camera zooms into each part and pulls back to show how it fits.",
    youGive: "What to explain (a product, a tool, an idea), and its website link if it has one.",
    youGet:
      "A 60 s explainer: a hook question, three to five parts each zoomed into with one concrete example, then the whole diagram and a one-line takeaway. Music only, one typeface, one accent.",
    fields: [
      {
        id: "topic",
        label: "What should it explain?",
        placeholder: "Why a CDN makes a website fast, for someone deciding whether to use one",
        help: "Say who it's for and what they're deciding. Facts only; we never invent numbers or quotes.",
      },
      {
        ...URL_FIELD,
        label: "Website link (optional)",
        help: "If it's a product, we read its own page so every fact is right.",
      } as BriefField,
    ],
    preset: "porcelain-keynote",
    narrate: false,
    maxSeconds: 62,
    example: { topic: "Why a CDN makes a website fast, for someone deciding whether to use one" },
  },
];

export const briefKind = (id: string): BriefKind | undefined =>
  BRIEF_KINDS.find((k) => k.id === id);

/** Presets made for one kind of brief film; they are offered there, not in the style grid of edits. */
export const BRIEF_PRESET_IDS = new Set([
  "saas-launch",
  "showreel-kinetic",
  "recipe-explainer",
  "versus-arcade",
  "music-machine",
  "grand-budapest",
  "kurz-explainer",
]);
