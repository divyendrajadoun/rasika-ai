"use client";

import { Check, Download, PenLine, Scissors, Share2, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { retryEdit } from "@/app/dashboard/actions";
import { ChangeByText } from "@/components/dashboard/change-by-text";
import { EditRoom } from "@/components/dashboard/edit-room";
import { useJobEvents } from "@/components/dashboard/status-pill";
import type { Word } from "@/lib/caption-edit";
import type { EditorData } from "@/lib/projects";
import { RETRY_AFTER_SEC } from "@/lib/recovery";
import { brand } from "@/config/brand";
import { T, useT } from "./lang";

const ACTIVE = new Set([
  "uploaded",
  "probing",
  "transcribing",
  "planning",
  "rendering_preview",
  "rendering_final",
]);
/** States where the reel waits for a check that only Studio offers. */
const WAITING = new Set([
  "awaiting_transcript_review",
  "awaiting_shot_review",
  "awaiting_plan_review",
]);

/** The checklist, in plain words, over the worker's stages. */
const STEPS: Array<[string, string]> = [
  ["Listening to you", "आपकी बात सुन रहे हैं"],
  ["Cutting pauses", "रुकावटें काट रहे हैं"],
  ["Designing graphics", "ग्राफ़िक्स बना रहे हैं"],
  ["Adding captions and sound", "कैप्शन और आवाज़ जोड़ रहे हैं"],
  ["Ready", "तैयार"],
];
/** A film from a topic (a brief: no take to listen to): the worker researches, writes, draws. */
const TOPIC_STEPS: Array<[string, string]> = [
  ["Reading up on your topic", "आपके विषय पर जानकारी जुटा रहे हैं"],
  ["Writing the script", "स्क्रिप्ट लिख रहे हैं"],
  ["Designing the scenes", "सीन डिज़ाइन कर रहे हैं"],
  ["Adding the voice, captions and sound", "आवाज़, कैप्शन और साउंड जोड़ रहे हैं"],
  ["Ready", "तैयार"],
];
/** An AI Studio Shoot: the worker plans the scenes, the AI shoots them (rendering_final up to
 *  about 80 %), then the original voice goes back under the picture. */
const SHOOT_STEPS: Array<[string, string]> = [
  ["Listening to you", "आपकी बात सुन रहे हैं"],
  ["Planning your scenes", "आपके सीन प्लान कर रहे हैं"],
  ["Shooting with AI", "AI से शूट कर रहे हैं"],
  ["Putting your voice back", "आपकी आवाज़ वापस जोड़ रहे हैं"],
  ["Ready", "तैयार"],
];
function stepOf(status: string, progress: number, shoot = false): number {
  if (status === "done") return 4;
  if (shoot) {
    if (status === "rendering_preview" || status === "rendering_final")
      return progress < 82 ? 2 : 3;
    return status === "planning" ? 1 : 0;
  }
  if (status === "rendering_preview" || status === "rendering_final") return 3;
  if (status === "planning") return progress < 20 ? 1 : 2;
  return 0;
}

type Fix = "word" | "cut" | "change" | null;

export function ReelView({
  projectId,
  title,
  studioHref,
  fromTopic = false,
  shoot = false,
  initial,
  attempt,
  output,
  share,
  poster,
  planVersion,
  editable,
  changesLeft,
  editor,
  studioSound,
  captions,
}: {
  projectId: string;
  title: string;
  studioHref: string;
  /** a brief film (e.g. "No video? Type a topic"): its own checklist, no take to fix */
  fromTopic?: boolean;
  /** an AI Studio Shoot: its own checklist (it takes longer: most of it is the AI shooting) */
  shoot?: boolean;
  initial: { status: string; progress: number; message: string; updatedAt: string | null };
  attempt?: string;
  output: string | null;
  share: string | null;
  poster: string | null;
  planVersion: number;
  editable: boolean;
  changesLeft: number;
  editor: EditorData | null;
  studioSound: boolean;
  captions?: { version: number; words: Word[] };
}) {
  const t = useT();
  const s = useJobEvents(projectId, initial);
  const router = useRouter();
  const previous = useRef(initial.status);
  useEffect(() => {
    // a run that ends while the page is open: reload, so the reel appears
    if (ACTIVE.has(previous.current) && !ACTIVE.has(s.status)) router.refresh();
    previous.current = s.status;
  }, [s.status, router]);
  const busy = ACTIVE.has(s.status);
  const failed = s.status === "failed";
  const stale = useStale(s.updatedAt ?? null, busy) >= RETRY_AFTER_SEC;
  const [fix, setFix] = useState<Fix>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const shareReel = async () => {
    setShareNote(null);
    const url = share ?? output;
    if (!url) return;
    try {
      const blob = await (await fetch(url)).blob();
      const file = new File(
        [blob],
        `${title.replace(/[^\w-]+/g, "-").slice(0, 40) || "reel"}.mp4`,
        {
          type: "video/mp4",
        },
      );
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return;
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
    setShareNote(
      t(
        "Sharing works from your phone. On a computer, download the reel and send it on WhatsApp or post it on Instagram.",
        "शेयर फ़ोन से होता है। कंप्यूटर पर रील डाउनलोड करें और WhatsApp पर भेजें या Instagram पर डालें।",
      ),
    );
  };

  const steps = (
    <ol className="sm-steps">
      {(shoot ? SHOOT_STEPS : fromTopic ? TOPIC_STEPS : STEPS).map(([en, hi], i) => {
        const at = stepOf(s.status, s.progress, shoot);
        const state = i < at || s.status === "done" ? "done" : i === at ? "now" : "next";
        return (
          <li
            key={en}
            className="sm-step"
            data-state={state}
            aria-current={state === "now" ? "step" : undefined}
          >
            <span className="sm-dot" aria-hidden>
              {state === "done" && <Check className="size-4" />}
            </span>
            <T en={en} hi={hi} />
          </li>
        );
      })}
    </ol>
  );

  const retry = (failed || stale) && attempt && (
    <form action={retryEdit} className="sm-note">
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="id" value={projectId} />
      <p>
        {failed ? (
          <T
            en="This run didn't finish. Try again; it won't cost another credit."
            hi="यह रील पूरी नहीं बनी। फिर से कोशिश करें, कोई और क्रेडिट नहीं लगेगा।"
          />
        ) : (
          <T
            en="No progress for a while. Your reel may still be in the queue."
            hi="कुछ देर से कोई प्रगति नहीं। हो सकता है रील अभी कतार में हो।"
          />
        )}
      </p>
      <button type="submit" className="sm-btn mt-3">
        <T en="Try again" hi="फिर से कोशिश करें" />
      </button>
    </form>
  );

  // still making it (and nothing to show yet)
  if (!output) {
    return (
      <div className="sm-wrap" aria-live="polite">
        <p className="sm-kicker">
          <T en="Making your reel" hi="आपकी रील बन रही है" />
        </p>
        <h1 className="sm-h1">
          {failed ? (
            <T en="Something went wrong" hi="कुछ गड़बड़ हो गई" />
          ) : WAITING.has(s.status) ? (
            <T en="One quick check" hi="एक छोटी सी जाँच" />
          ) : (
            <T en="Putting it together" hi="सब जोड़ रहे हैं" />
          )}
        </h1>
        {poster && (
          <div className="sm-polaroid">
            {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL */}
            <img src={poster} alt="" />
          </div>
        )}
        {WAITING.has(s.status) ? (
          <p className="sm-note">
            <T
              en="Your reel is waiting for a check in Studio."
              hi="आपकी रील स्टूडियो में एक जाँच का इंतज़ार कर रही है।"
            />{" "}
            <a href={studioHref} className="sm-link">
              <T en="Open in Studio" hi="स्टूडियो में खोलें" />
            </a>
          </p>
        ) : (
          <>
            {steps}
            {busy && (
              <div className="sm-bar" aria-hidden>
                <div style={{ width: `${Math.max(4, s.progress)}%` }} />
              </div>
            )}
          </>
        )}
        {retry}
        {failed && !attempt && (
          <p className="sm-note">
            <T en="Please write to us and we'll fix it." hi="हमें लिखें, हम ठीक कर देंगे।" />{" "}
            <a className="sm-link" href={`mailto:${brand.email}?subject=Reel%20${projectId}`}>
              {brand.email}
            </a>
          </p>
        )}
        {busy && (
          <p className="sm-sub sm-center mt-6">
            {shoot && (
              <>
                <T
                  en="An AI shoot takes 10 to 20 minutes."
                  hi="AI शूट में 10 से 20 मिनट लगते हैं।"
                />{" "}
              </>
            )}
            <T
              en="You can close this page. We'll email you when your reel is ready."
              hi="आप यह पेज बंद कर सकते हैं। रील तैयार होने पर हम ईमेल करेंगे।"
            />
          </p>
        )}
        <p className="sm-center mt-6">
          <Link href="/simple" className="sm-link">
            <T en="Back to my reels" hi="मेरी रील पर वापस" />
          </Link>
        </p>
      </div>
    );
  }

  // the reel
  return (
    <div className="sm-wrap">
      <Link href="/simple" className="sm-back sm-kicker">
        ← <T en="My reels" hi="मेरी रील" />
      </Link>
      <h1 className="sm-h1">
        {busy ? (
          <T en="Making your change" hi="आपका बदलाव हो रहा है" />
        ) : (
          <T en="Your reel is ready" hi="आपकी रील तैयार है" />
        )}
      </h1>
      <p className="sm-sub truncate">{title}</p>
      <div className="sm-player">
        <video
          key={output}
          src={output}
          poster={poster ?? undefined}
          controls
          playsInline
          preload="metadata"
        />
      </div>
      {busy && (
        <>
          <div className="sm-bar" aria-hidden>
            <div style={{ width: `${Math.max(4, s.progress)}%` }} />
          </div>
          <p className="sm-sub sm-center">
            <T
              en="The new version appears here when it's ready. This one stays until then."
              hi="नया वर्शन तैयार होते ही यहाँ दिखेगा। तब तक यह वाला रहेगा।"
            />
          </p>
        </>
      )}
      {retry}
      <div className="sm-actions">
        <button
          type="button"
          className="sm-btn sm-btn-sun sm-btn-block"
          onClick={() => void shareReel()}
        >
          <Share2 className="size-5" aria-hidden />{" "}
          <T en="Share to WhatsApp or Instagram" hi="WhatsApp या Instagram पर शेयर करें" />
        </button>
        <a href={output} download className="sm-btn sm-btn-block">
          <Download className="size-5" aria-hidden /> <T en="Download" hi="डाउनलोड करें" />
        </a>
      </div>
      {shareNote && <p className="sm-note">{shareNote}</p>}

      {(editor || editable) && (
        <h2 className="sm-h2 mt-10">
          <T en="Want to change something?" hi="कुछ बदलना है?" />
        </h2>
      )}
      <div className="sm-fixes" role="group">
        {editor && (
          <button
            type="button"
            className="sm-fix"
            aria-pressed={fix === "word"}
            onClick={() => setFix(fix === "word" ? null : "word")}
          >
            <PenLine className="size-5" aria-hidden />
            <T en="Fix a word" hi="शब्द सुधारें" />
          </button>
        )}
        {editor && (
          <button
            type="button"
            className="sm-fix"
            aria-pressed={fix === "cut"}
            onClick={() => setFix(fix === "cut" ? null : "cut")}
          >
            <Scissors className="size-5" aria-hidden />
            <T en="Remove a part" hi="हिस्सा हटाएँ" />
          </button>
        )}
        {editable && (
          <button
            type="button"
            className="sm-fix"
            aria-pressed={fix === "change"}
            onClick={() => setFix(fix === "change" ? null : "change")}
          >
            <Wand2 className="size-5" aria-hidden />
            <T en="Change something" hi="कुछ और बदलें" />
          </button>
        )}
      </div>
      {fix && (
        <div className="sm-panel">
          <p className="sm-row-sub mb-3">
            {fix === "word" && (
              <T
                en="Tap a caption word to retype it, then render again."
                hi="कैप्शन के किसी शब्द पर टैप करके उसे दोबारा लिखें, फिर रेंडर करें।"
              />
            )}
            {fix === "cut" && (
              <T
                en="Tap the words you want gone. Underlined words are our suggestions."
                hi="जो शब्द हटाने हैं उन पर टैप करें। रेखांकित शब्द हमारे सुझाव हैं।"
              />
            )}
            {fix === "change" && (
              <T
                en={`Type what to change: colours, captions, graphics, sounds or the ending. ${changesLeft} changes left.`}
                hi={`लिखें क्या बदलना है: रंग, कैप्शन, ग्राफ़िक्स, आवाज़ या आख़िरी हिस्सा। ${changesLeft} बदलाव बाकी।`}
              />
            )}
          </p>
          {(fix === "word" || fix === "cut") && editor && (
            <EditRoom
              key={`${fix}:${editor.cutId}:${editor.version}:${captions?.version ?? 0}`}
              projectId={projectId}
              data={editor}
              busy={busy}
              studioSound={studioSound}
              captions={captions}
              initialTab={fix === "word" ? "fix" : "cut"}
            />
          )}
          {fix === "change" && (
            <ChangeByText
              projectId={projectId}
              busy={busy || changesLeft <= 0}
              baseVersion={planVersion}
            />
          )}
        </div>
      )}
      <p className="sm-sub sm-center mt-10">
        <a href={studioHref} className="sm-link">
          <T en="Open in Studio for more" hi="और विकल्पों के लिए स्टूडियो खोलें" />
        </a>
      </p>
    </div>
  );
}

function useStale(updatedAt: string | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [active]);
  if (!active || !updatedAt) return 0;
  return Math.max(0, (now - new Date(updatedAt).getTime()) / 1000);
}
