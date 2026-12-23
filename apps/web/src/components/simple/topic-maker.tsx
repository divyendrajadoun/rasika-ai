"use client";

import { ArrowLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createBriefEdit, createDraftProject } from "@/app/dashboard/actions";
import {
  TOON_HOSTS,
  TOON_LOOKS,
  briefKind,
  type ToonHostId,
  type ToonLookId,
} from "@/config/briefs";
import { safeAction } from "@/lib/safe-action";
import { T, useT } from "./lang";

const KIND = briefKind("toon")!;
/** the toon brief's length choices, when it has them (it is a fixed 40–65 s film today) */
const SECONDS = (() => {
  const f = KIND.fields.find((x) => x.id === "seconds");
  return f && f.id === "seconds" ? f.options : [];
})();
const TOPIC_MIN = 6;
const TOPIC_MAX = 600;

const HOST_HI: Record<ToonHostId, string> = {
  arjun: "बीनी, चश्मा, दाढ़ी।",
  meera: "लंबे बाल, नारंगी जैकेट।",
  kabir: "छोटे बाल, दाढ़ी, नेवी जैकेट।",
  zoe: "घुँघराले बाल, चश्मा, हरी जैकेट।",
};
const LOOK_HI: Record<ToonLookId, [string, string]> = {
  paper: ["कागज़", "लिनन कागज़, काले अक्षर, लाल रंग।"],
  night: ["रात", "लगभग काला, सफ़ेद अक्षर, कोरल रंग।"],
  mint: ["मिंट", "हल्का हरा कागज़, गहरे हरे अक्षर, नारंगी रंग।"],
};

/**
 * "No video? Type a topic and a cartoon host explains it": Studio's toon brief film on one
 * screen. It goes through the same actions as the Studio wizard (createDraftProject, then
 * createBriefEdit with kind "toon"), then to the reel page.
 */
export function TopicMaker({
  brand,
  cost,
  unlimited,
}: {
  brand: { name: string; handle: string };
  cost: number;
  unlimited: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [topic, setTopic] = useState("");
  const [host, setHost] = useState<ToonHostId>("arjun");
  const [look, setLook] = useState<ToonLookId>("paper");
  const [seconds, setSeconds] = useState<number | null>(SECONDS.at(-1) ?? null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ready = topic.trim().length >= TOPIC_MIN;

  const make = () => {
    if (!ready) {
      setError(t("Write the topic in a few words.", "विषय कुछ शब्दों में लिखें।"));
      return;
    }
    setError(null);
    const line = topic.trim();
    start(async () => {
      // a draft first, as the Studio wizard does; a retry reuses it
      let id = projectId;
      if (!id) {
        const d = await safeAction(() => createDraftProject(line.slice(0, 80)));
        if (!d.ok) {
          setError(d.error);
          return;
        }
        id = d.projectId;
        setProjectId(id);
      }
      const voice = TOON_HOSTS.find((h) => h.id === host)?.voice;
      const res = await safeAction(() =>
        createBriefEdit({
          projectId: id,
          title: line.slice(0, 120),
          kind: "toon",
          topic: line,
          host,
          toonLook: look,
          voice,
          ...(seconds ? { seconds: String(seconds) } : {}),
          photos: [],
          options: { sfxIntensity: 0.6 },
          brand: { name: brand.name, handle: brand.handle, endLine: "", cta: "" },
          consent: true,
        }),
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push(`/simple/p/${res.projectId}`);
    });
  };

  return (
    <div className="sm-wrap">
      <Link href="/simple" className="sm-back sm-kicker">
        <ArrowLeft className="size-5" aria-hidden />
        <span>
          <T en="My reels" hi="मेरी रील" />
        </span>
      </Link>
      <h1 className="sm-h1">
        <T en="A reel from a topic" hi="एक विषय से रील" />
      </h1>
      <p className="sm-sub">
        <T
          en="No video needed. Type what it's about; a cartoon host explains it, step by step, with captions and sound."
          hi="वीडियो की ज़रूरत नहीं। लिखें किस बारे में है; एक कार्टून होस्ट उसे कदम-दर-कदम समझाएगा, कैप्शन और आवाज़ के साथ।"
        />
      </p>

      <label className="sm-label mt-6" htmlFor="sm-topic">
        <T en="What is the reel about?" hi="रील किस बारे में है?" />
      </label>
      <textarea
        id="sm-topic"
        className="sm-textarea"
        value={topic}
        maxLength={TOPIC_MAX}
        placeholder={t(
          "How to set up UPI AutoPay for your monthly bills, step by step",
          "हर महीने के बिल के लिए UPI AutoPay कैसे लगाएँ, कदम-दर-कदम",
        )}
        aria-describedby="sm-topic-help"
        onChange={(e) => setTopic(e.target.value)}
      />
      <p id="sm-topic-help" className="sm-row-sub mt-2">
        <T
          en="One line is enough. Steps work best: how to do, set up or fix something. Links are welcome."
          hi="एक लाइन काफ़ी है। कदम वाले विषय सबसे अच्छे: कुछ करना, लगाना या ठीक करना। लिंक भी डाल सकते हैं।"
        />
      </p>

      <p className="sm-label mt-6" id="sm-host-label">
        <T en="Pick the host" hi="होस्ट चुनें" />
      </p>
      <div className="sm-hosts" role="radiogroup" aria-labelledby="sm-host-label">
        {TOON_HOSTS.map((h) => (
          <button
            key={h.id}
            type="button"
            role="radio"
            aria-checked={host === h.id}
            aria-label={`${h.name}: ${t(h.blurb, HOST_HI[h.id])}`}
            className="sm-host"
            onClick={() => setHost(h.id)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- static host still */}
            <img src={`/demo/hosts/${h.id}.png`} alt="" loading="lazy" />
            {h.name}
          </button>
        ))}
      </div>

      <p className="sm-label mt-6" id="sm-look-label">
        <T en="Pick the look" hi="लुक चुनें" />
      </p>
      <div className="sm-looks" role="radiogroup" aria-labelledby="sm-look-label">
        {TOON_LOOKS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={look === l.id}
            className="sm-look"
            onClick={() => setLook(l.id)}
          >
            <span className="sm-look-swatch" aria-hidden>
              {l.swatch.map((c) => (
                <span key={c} style={{ background: c }} />
              ))}
            </span>
            <span>{t(l.name, LOOK_HI[l.id][0])}</span>
            <span className="sm-row-sub" style={{ fontWeight: 400 }}>
              {t(l.blurb, LOOK_HI[l.id][1])}
            </span>
          </button>
        ))}
      </div>

      {SECONDS.length > 0 && (
        <>
          <p className="sm-label mt-6" id="sm-len-label">
            <T en="How long?" hi="कितनी लंबी?" />
          </p>
          <div className="sm-types" role="radiogroup" aria-labelledby="sm-len-label">
            {SECONDS.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={seconds === s}
                className="sm-type"
                onClick={() => setSeconds(s)}
              >
                {s} s
              </button>
            ))}
          </div>
        </>
      )}

      <p className="sm-row-sub mt-6">
        <T
          en="It takes a while to make. You can close the page; we'll email you when it's ready."
          hi="इसे बनने में थोड़ा समय लगता है। आप पेज बंद कर सकते हैं, तैयार होने पर हम ईमेल करेंगे।"
        />
      </p>

      {error && (
        <p className="sm-alert" role="alert">
          {error}
        </p>
      )}

      <div className="sm-dock">
        <div className="sm-dock-in">
          <button
            type="button"
            className="sm-btn sm-btn-block"
            disabled={pending || !ready}
            onClick={make}
          >
            {pending ? (
              <>
                <Loader2 className="size-5 animate-spin" aria-hidden />{" "}
                <T en="Starting…" hi="शुरू हो रहा है…" />
              </>
            ) : unlimited ? (
              <T en="Make my reel" hi="मेरी रील बनाएँ" />
            ) : (
              <T
                en={`Make my reel · ${cost} credit${cost === 1 ? "" : "s"}`}
                hi={`मेरी रील बनाएँ · ${cost} क्रेडिट`}
              />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
