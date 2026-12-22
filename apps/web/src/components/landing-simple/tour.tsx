import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  AudioLines,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Captions,
  Music2,
  Pause,
  Play,
  Plus,
  Scissors,
  Smartphone,
  Sparkles,
  Upload,
} from "lucide-react";
import { Hardware } from "./depth";
import { Photo } from "./covers";
import { useCopy } from "./language";

function usePlayback() {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(true);
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPaused(motion.matches);
    update();
    motion.addEventListener("change", update);
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      threshold: 0.2,
    });
    observer.observe(frame.current!);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", update);
    };
  }, []);
  return { frame, playing: visible && !paused, paused, setPaused };
}

export function How() {
  const t = useCopy();
  const { frame, playing, paused, setPaused } = usePlayback();
  const [step, setStep] = useState(0);
  const steps = [
    [
      t("Pick your video", "वीडियो चुनें"),
      t(
        "Film yourself on your phone. Choose one take or join a few short clips.",
        "फ़ोन पर अपना वीडियो बनाएँ। एक वीडियो चुनें या कई क्लिप जोड़ें।",
      ),
    ],
    [
      t("Add your photos", "फ़ोटो जोड़ें"),
      t(
        "Show a product when you mention it. Add your logo, or skip this part.",
        "जब आप किसी चीज़ का ज़िक्र करें तो उसकी फ़ोटो दिखाएँ। लोगो जोड़ें या यह स्टेप छोड़ें।",
      ),
    ],
    [
      t("Choose a look", "स्टाइल चुनें"),
      t(
        "Pick a style or share a reel you like. Review the edit before you download it.",
        "स्टाइल चुनें या अपनी पसंद की रील दें। डाउनलोड करने से पहले रील देख लें।",
      ),
    ],
  ];
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setStep((i) => (i + 1) % 3), 4500);
    return () => clearInterval(timer);
  }, [playing]);
  return (
    <section className="rs-section rs-width rs-split" id="how">
      <div>
        <span className="rs-label">{t("How it works", "कैसे काम करता है")}</span>
        <h2>{t("From phone to post.", "फ़ोन से पोस्ट तक।")}</h2>
        <div className="rs-steps">
          {steps.map(([title, detail], i) => (
            <button
              key={title}
              aria-pressed={step === i}
              onClick={() => {
                setStep(i);
                setPaused(true);
              }}
            >
              <b>{i + 1}</b>
              <span>
                <strong>{title}</strong>
                <span>{detail}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div ref={frame} className="rs-stage">
        <div className="rs-dock">
          <div className="rs-receiver">
            <div aria-hidden className="rs-body">
              <Hardware />
            </div>
            <div className="rs-phone">
              <div className="rs-screen">
                <div key={step} className="rs-slide" aria-hidden>
                  <small>
                    {t("Step", "स्टेप")} {step + 1} / 3
                  </small>
                  <strong>{steps[step]![0]}</strong>
                  {step === 0 ? (
                    <div className="rs-gallery">
                      {[0, 2, 1, 4, 3, 2].map((id, i) => (
                        <div key={i}>
                          <Photo index={id} />
                          {i === 1 && <Check />}
                        </div>
                      ))}
                    </div>
                  ) : step === 1 ? (
                    <div className="rs-uploads">
                      <div>
                        <ImagePlus />
                        {t("Product photo", "प्रोडक्ट की फ़ोटो")}
                        <Plus />
                      </div>
                      <div>
                        <Upload />
                        {t("Your logo", "आपका लोगो")}
                        <Plus />
                      </div>
                      <div className="rs-mini-cover">
                        <Photo index={2} />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="rs-mini-cover">
                        <Photo index={2} />
                        <i>Festive</i>
                      </div>
                      <div className="rs-pick">
                        <Sparkles size={18} />
                        {t("Festive", "त्योहार")}
                        <Check size={18} />
                      </div>
                    </>
                  )}
                </div>
                {step === 2 ? (
                  <a href="/dashboard/new" className="rs-btn rs-black">
                    {t("Make my reel", "रील बनाएँ")}
                    <ArrowRight />
                  </a>
                ) : (
                  <button
                    className="rs-btn rs-black"
                    onClick={() => {
                      setPaused(true);
                      setStep((i) => (i + 1) % 3);
                    }}
                  >
                    {t("Continue", "आगे बढ़ें")}
                    <ArrowRight />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="rs-callouts" aria-hidden key={step}>
            <span>
              {step === 0 ? <Upload /> : step === 1 ? <ImagePlus /> : <Captions />}
              {[t("Video", "वीडियो"), t("Photos", "फ़ोटो"), t("Captions", "कैप्शन")][step]}
            </span>
            <span>
              {step === 0 ? <Scissors /> : step === 1 ? <BadgeCheck /> : <Music2 />}
              {[t("Clean Cut", "क्लीन कट"), t("Logo", "लोगो"), t("Music", "संगीत")][step]}
            </span>
          </div>
        </div>
        <button
          className="rs-round"
          aria-label={paused ? t("Play steps", "स्टेप चलाएँ") : t("Pause steps", "स्टेप रोकें")}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play /> : <Pause />}
        </button>
      </div>
    </section>
  );
}

export function Compare() {
  const t = useCopy();
  const { frame, playing, paused, setPaused } = usePlayback();
  const raw = useRef<HTMLVideoElement>(null);
  const edit = useRef<HTMLVideoElement>(null);
  const [pos, setPos] = useState(46);
  useEffect(() => {
    const a = raw.current!,
      b = edit.current!;
    if (!playing) {
      a.pause();
      b.pause();
      return;
    }
    let active = true;
    void Promise.all([a.play(), b.play()]).catch(() => {
      if (active) {
        a.pause();
        b.pause();
        setPaused(true);
      }
    });
    const sync = window.setInterval(() => {
      if (Math.abs(a.currentTime - b.currentTime) > 0.12) a.currentTime = b.currentTime;
    }, 300);
    return () => {
      active = false;
      clearInterval(sync);
    };
  }, [playing, setPaused]);
  return (
    <section className="rs-dark" id="before-after">
      <div className="rs-width rs-section rs-split">
        <div ref={frame} className="rs-compare">
          <video
            ref={raw}
            muted
            playsInline
            loop
            preload="none"
            poster="/demo/styles/raw.jpg"
            src="/demo/before.mp4"
            aria-label={t("Original video", "मूल वीडियो")}
          />
          <video
            ref={edit}
            muted
            playsInline
            loop
            preload="none"
            poster="/demo/after-poster.webp"
            src="/demo/after.mp4"
            aria-label={t("Edited video", "एडिट किया गया वीडियो")}
            style={{ clipPath: "inset(0 0 0 " + pos + "%)" }}
          />
          <div className="rs-divider" style={{ left: pos + "%" }}>
            <ArrowLeftRight />
          </div>
          <input
            type="range"
            aria-label={t("Amount of original video", "मूल वीडियो का हिस्सा")}
            min={0}
            max={100}
            value={pos}
            onChange={(e) => setPos(e.target.valueAsNumber)}
          />
          <span>{t("Before", "पहले")}</span>
          <span>{t("After", "बाद में")}</span>
          <button
            className="rs-round"
            onClick={() => setPaused(!paused)}
            aria-label={
              paused ? t("Play comparison", "तुलना चलाएँ") : t("Pause comparison", "तुलना रोकें")
            }
          >
            {paused ? <Play /> : <Pause />}
          </button>
        </div>
        <div>
          <span className="rs-label">{t("Before & after", "पहले और बाद में")}</span>
          <h2>{t("Same take. See the difference.", "एक ही वीडियो। फ़र्क देखें।")}</h2>
          <p>
            {t(
              "Drag the line across this jewellery reel. See how Rasika times the titles, photos and captions to the speaker’s words.",
              "इस ज्वेलरी रील पर लकीर खिसकाएँ। देखिए कैसे रसीका बोलने के साथ शीर्षक, फ़ोटो और कैप्शन दिखाती है।",
            )}
          </p>
          <a className="rs-btn" href="/dashboard/new">
            {t("Try my video", "अपना वीडियो आज़माएँ")}
            <ArrowRight />
          </a>
        </div>
      </div>
    </section>
  );
}

export function Features() {
  const t = useCopy();
  const items = [
    [
      Scissors,
      t("Shorter pauses", "कम ठहराव"),
      t(
        "Clean Cut trims the silence between sentences.",
        "क्लीन कट वाक्यों के बीच की चुप्पी घटाता है।",
      ),
    ],
    [
      Smartphone,
      t("A vertical frame", "सीधा फ़्रेम"),
      t(
        "Fill a phone screen in a tall 9:16 frame.",
        "9:16 के फ़्रेम में वीडियो पूरी स्क्रीन पर दिखता है।",
      ),
    ],
    [
      ImagePlus,
      t("Photos on cue", "सही समय पर फ़ोटो"),
      t("Say “necklace” and the necklace appears.", "आप “हार” बोलें और हार की फ़ोटो दिखे।"),
    ],
    [
      AudioLines,
      t("Captions in sync", "बोलते ही कैप्शन"),
      t("Follow each word, even with the sound off.", "बिना आवाज़ के भी हर शब्द पढ़ें।"),
    ],
    [
      Sparkles,
      t("Moving titles", "चलते शीर्षक"),
      t("Make a price or a key point stand out.", "कीमत या ज़रूरी बात को उभारें।"),
    ],
    [
      BadgeCheck,
      t("Your brand", "आपका ब्रांड"),
      t("Finish with your logo and a call to action.", "आखिर में अपना लोगो और संदेश दिखाएँ।"),
    ],
    [
      Music2,
      t("Background music", "बैकग्राउंड संगीत"),
      t("Add a track underneath your voice.", "अपनी आवाज़ के पीछे संगीत लगाएँ।"),
    ],
    [
      Upload,
      t("Ready to share", "शेयर करने के लिए तैयार"),
      t(
        "Download an MP4 for Instagram or WhatsApp.",
        "Instagram या WhatsApp के लिए MP4 डाउनलोड करें।",
      ),
    ],
  ] as const;
  return (
    <section className="rs-width rs-section" id="features">
      <span className="rs-label">{t("Inside the edit", "रील में क्या मिलता है")}</span>
      <h2>{t("What Rasika does for you.", "रसीका आपके लिए क्या करती है।")}</h2>
      <div className="rs-grid">
        {items.map(([Icon, title, desc]) => (
          <article key={title}>
            <Icon />
            <h3>{title}</h3>
            <p>{desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

export function Reference() {
  const t = useCopy();
  return (
    <section className="rs-width rs-split rs-reference">
      <div>
        <span className="rs-label">{t("Match a reference", "रेफ़रेंस से मिलाएँ")}</span>
        <h2>{t("Found a reel you love?", "कोई रील पसंद आई?")}</h2>
        <p>
          {t(
            "Upload it alongside your clip. Rasika adapts the colours, captions and pace to your story.",
            "अपने वीडियो के साथ वह रील अपलोड करें। रसीका उसके रंग, कैप्शन और रफ़्तार आपकी कहानी के हिसाब से ढालती है।",
          )}
        </p>
        <a className="rs-btn rs-black" href="/dashboard/new?source=reference">
          {t("Match a reel", "रील का स्टाइल अपनाएँ")}
          <ArrowRight />
        </a>
      </div>
      <div className="rs-pair">
        {[4, 0].map((id, i) => (
          <figure key={id}>
            <div>
              <Photo index={id} />
              <strong>{i ? "Mumbai" : "Goa"}</strong>
            </div>
            <figcaption>{i ? t("Your reel", "आपकी रील") : t("Reference", "रेफ़रेंस")}</figcaption>
          </figure>
        ))}
        <ArrowRight />
      </div>
    </section>
  );
}

const styles = [
  ["festive-bandhani", "Festive Bandhani", "फ़ेस्टिव बांधनी"],
  ["creator-yellow", "Creator Yellow", "क्रिएटर येलो"],
  ["comic-pop", "Comic Pop", "कॉमिक पॉप"],
  ["cinema-bebas", "Cinema", "सिनेमा"],
  ["boardroom-navy", "Boardroom Navy", "बोर्डरूम नेवी"],
  ["tabloid-headline", "Tabloid", "टैब्लॉइड"],
  ["clean-cut-mono", "Monochrome", "मोनोक्रोम"],
  ["mikku-royal", "Royal", "रॉयल"],
] as const;

export function Examples({ onOpen }: { onOpen: (item: { video: string; style: string }) => void }) {
  const t = useCopy();
  const row = useRef<HTMLDivElement>(null);
  const move = (dir: number) => {
    const el = row.current!;
    el.scrollBy({ left: dir * (el.firstElementChild!.clientWidth + 16) });
  };
  return (
    <section className="rs-width rs-section" id="styles">
      <div className="rs-gallery-head">
        <div>
          <span className="rs-label">{t("Made with Rasika", "रसीका से बनी रीलें")}</span>
          <h2>{t("One clip. Eight styles.", "एक क्लिप। आठ स्टाइल।")}</h2>
        </div>
        <div>
          <button
            className="rs-round"
            aria-label={t("Previous styles", "पिछले स्टाइल")}
            onClick={() => move(-1)}
          >
            <ChevronLeft />
          </button>
          <button
            className="rs-round"
            aria-label={t("Next styles", "अगले स्टाइल")}
            onClick={() => move(1)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="rs-examples" ref={row}>
        {styles.map(([id, name, hindi]) => (
          <button
            key={id}
            onClick={() => onOpen({ style: id, video: "/demo/styles/" + id + ".mp4" })}
          >
            <span style={{ backgroundImage: "url(/demo/styles/" + id + ".jpg)" }}>
              <Play fill="currentColor" />
            </span>
            {t(name, hindi)}
          </button>
        ))}
      </div>
    </section>
  );
}
