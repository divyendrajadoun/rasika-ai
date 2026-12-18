export function directionsFor(context: string, language: string, saved?: string) {
  const choices: { id: string; reason: string }[] = [];
  function add(id: string, reason: string) {
    if (!choices.some((c) => c.id === id)) choices.push({ id, reason });
  }
  if (saved) add(saved, "From your last saved brand kit");
  if (
    language === "hi" ||
    language === "hinglish" ||
    /[\u0900-\u097f]|hindi|hinglish/i.test(context)
  )
    add("two-scripts", "Paired Devanagari and Roman titles");
  const topics = [
    ["jewel|fashion|beauty|luxury|gold", "detail-study", "Let one product detail lead"],
    ["home|bhk|flat|estate|property|villa", "room-tour", "Connect room changes to the tour"],
    [
      "teach|explain|lesson|clinic|doctor|health|math|tips|steps|three points",
      "build-answer",
      "Reveal three spoken points on numbered cards",
    ],
    [
      "finance|review|proof|report|data|screenshot",
      "proof-screen",
      "Make room for supporting evidence",
    ],
    ["cook|craft|food|recipe|handmade", "hands-work", "Keep the process in view"],
    ["history|story|archive|documentary", "archive-story", "Give photographs time on screen"],
    ["demo|ugc|product|launch", "product-diary", "Lead with the first impression"],
    ["beat|music|energetic|bold", "depth-type", "Make keywords land on the beat"],
  ] as const;
  for (const [pattern, id, reason] of topics)
    if (new RegExp(pattern, "i").test(context)) add(id, reason);
  add("quiet-luxury", "Clean full-frame storytelling");
  add("depth-type", "Bold type and quick entrances");
  add("archive-story", "Cinematic framing and archival imagery");
  return choices.slice(0, 3);
}
