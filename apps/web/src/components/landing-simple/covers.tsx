import { useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Clapperboard, Sparkle } from "lucide-react";
import { Hardware } from "./depth";
import { useCopy } from "./language";

const covers = [
  { line: "Mumbai’s best", title: "Pav Bhaji", style: "bold-ad" },
  { line: "3 MOVES FOR", title: "BIGGER ARMS", style: "beat-type" },
  { line: "Festive", title: "COLLECTION", style: "festive-bandhani" },
  { line: "How to grow", title: "YOUR BRAND", style: "creator-yellow" },
  { line: "48 HOURS IN", title: "Goa", style: "editorial-ivory" },
];

export function Photo({ index }: { index: number }) {
  return (
    <span
      className="rs-photo"
      aria-hidden
      style={{ backgroundPosition: index * 25 + "% center" }}
    />
  );
}

function Cover({ index, title }: { index: number; title?: string }) {
  const item = covers[index]!;
  return (
    <span className="rs-cover" data-photo={index}>
      <Photo index={index} />
      <Clapperboard className="rs-film" strokeWidth={2.3} />
      <span className="rs-caption" key={title ? "custom" : "demo"}>
        {index === 2 && (
          <>
            <Sparkle className="rs-twinkle" fill="currentColor" />
            <Sparkle className="rs-twinkle" fill="currentColor" />
          </>
        )}
        {!title && <span>{item.line}</span>}
        <strong className={title ? "rs-custom" : undefined}>{title || item.title}</strong>
      </span>
    </span>
  );
}

export function Fan({ onOpen }: { onOpen: (index: number) => void }) {
  const t = useCopy();
  return (
    <div className="rs-fan">
      {covers.map((item, i) =>
        i === 2 ? (
          <div className="rs-slot" key={item.style}>
            <div className="rs-device">
              <div aria-hidden className="rs-body">
                <Hardware />
              </div>
              <button
                className="rs-display"
                aria-label={t("Try a headline on ", "इस कवर पर शीर्षक लिखें · ") + item.title}
                onClick={() => onOpen(i)}
              >
                <Cover index={i} />
              </button>
            </div>
          </div>
        ) : (
          <button
            key={item.style}
            className="rs-tile"
            onClick={() => onOpen(i)}
            aria-label={t("Try a headline on ", "इस कवर पर शीर्षक लिखें · ") + item.title}
          >
            <Cover index={i} />
          </button>
        ),
      )}
    </div>
  );
}

export function CoverLab({ start }: { start: number }) {
  const [index, setIndex] = useState(start);
  const [title, setTitle] = useState("");
  const t = useCopy();
  const next = (dir: number) => setIndex((i) => (i + dir + covers.length) % covers.length);
  const query = new URLSearchParams({ style: covers[index]!.style, title: title.trim() });
  return (
    <div className="rs-lab">
      <h2>{t("Try your own headline", "अपना शीर्षक आज़माएँ")}</h2>
      <div className="rs-sample">
        <button aria-label={t("Previous cover", "पिछला कवर")} onClick={() => next(-1)}>
          <ChevronLeft />
        </button>
        <Cover index={index} title={title.trim()} key={index} />
        <button aria-label={t("Next cover", "अगला कवर")} onClick={() => next(1)}>
          <ChevronRight />
        </button>
      </div>
      <input
        type="text"
        aria-label={t("Headline", "शीर्षक")}
        value={title}
        maxLength={32}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t("Type a headline…", "शीर्षक लिखें…")}
      />
      <p>
        {t(
          "Cover preview only. Start with this style and use your headline as the project name.",
          "यह कवर का नमूना है। चुनी हुई शैली से शुरू करें। आपका शीर्षक प्रोजेक्ट का नाम होगा।",
        )}
      </p>
      <a className="rs-btn" href={"/dashboard/new?" + query}>
        {t("Start my reel", "रील शुरू करें")}
        <ArrowUpRight />
      </a>
    </div>
  );
}
