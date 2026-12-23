"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createEdit } from "@/app/dashboard/actions";
import { StepUpload, type UploadResult } from "@/components/wizard/step-upload";
import { SHOOT_CREDITS } from "@/config/pricing";
import { safeAction } from "@/lib/safe-action";
import { T, useT } from "./lang";
import { SlideToMake } from "./maker";
import { ProductPhotos, type Photo } from "./product-photos";
import { VoiceNotes, type VoiceNote } from "./voice-notes";

/** The shoot keeps the take whole and draws nothing over it; the plan row needs a real preset. */
const SHOOT_PRESET = "ghost-clean";

/**
 * AI Studio Shoot: a phone video of up to 45 s is reshot by AI in new places, outfits and studio
 * light, with two or three camera angles per place, under the person's own voice (the worker's
 * sceneshift.py). Two steps: the video, then the optional products and voice notes, the consent
 * and the price.
 */
export function ShootMaker({
  profile,
  credits,
  unlimited,
  maxSeconds,
  planName,
}: {
  profile: { name: string; handle: string };
  credits: number;
  unlimited: boolean;
  /** the shoot's ceiling, never more than the plan allows */
  maxSeconds: number;
  planName: string;
}) {
  const t = useT();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [upload, setUpload] = useState<UploadResult | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busyPhotos, setBusyPhotos] = useState(0);
  const [voiceNotes, setVoiceNotes] = useState<VoiceNote[]>([]);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const projectId = upload?.projectId ?? null;
  const duration = upload?.durationSec ?? null;
  const tooLongText = (sec: number) =>
    t(
      `This video is ${Math.round(sec)} s. An AI Studio Shoot takes up to ${maxSeconds} s: trim it and upload again.`,
      `यह वीडियो ${Math.round(sec)} सेकंड का है। AI स्टूडियो शूट ${maxSeconds} सेकंड तक का होता है: इसे छोटा करके फिर अपलोड करें।`,
    );
  const lengthProblem =
    upload && duration === null
      ? t(
          "We couldn't read this video's length. Try another file.",
          "इस वीडियो की लंबाई पता नहीं चली। कोई दूसरी फ़ाइल चुनें।",
        )
      : duration !== null && duration > maxSeconds + 0.5
        ? tooLongText(duration)
        : duration !== null && duration < 2
          ? t(
              "This video is too short (2 s at least).",
              "यह वीडियो बहुत छोटा है (कम से कम 2 सेकंड)।",
            )
          : null;
  const short = !unlimited && credits < SHOOT_CREDITS;
  const costText = unlimited
    ? t("included", "शामिल")
    : t(`${SHOOT_CREDITS} credits`, `${SHOOT_CREDITS} क्रेडिट`);

  const make = () => {
    if (!upload || !projectId || !consent) return;
    setError(null);
    start(async () => {
      const name = upload.filename.replace(/\.[^.]+$/, "");
      const payload = {
        projectId,
        title: (name ? `AI Studio Shoot · ${name}` : "AI Studio Shoot").slice(0, 120),
        sourceAssetId: upload.assetId,
        shoot: true,
        fidelity: "look" as const,
        durationSec: upload.durationSec ?? 0,
        photos: photos.map((p) => ({
          assetId: p.assetId,
          label: p.label,
          sayWhen: "",
          animate: "move" as const,
        })),
        stylePreset: SHOOT_PRESET,
        styleText: "",
        options: {
          // the take stays whole and in time with the voice: nothing is cut or drawn over it
          captions: false,
          sfxIntensity: 0,
          music: false,
          language: "auto" as const,
          broll: false,
          animated: false,
          animatedCount: 2,
          animatedLook: "",
          cleanCut: false,
          hookFirst: false,
          autoEdit: false,
        },
        brand: { name: profile.name, handle: profile.handle, endLine: "", cta: "" },
        consent: true as const,
      };
      const res = await safeAction(() => createEdit(payload));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push(`/simple/p/${res.projectId}`);
    });
  };

  const back = () => (step === 0 ? router.push("/simple") : setStep(0));

  return (
    <div className="sm-wrap">
      <button type="button" className="sm-back sm-kicker" onClick={back}>
        <ArrowLeft className="size-5" aria-hidden />
        <span>
          <T
            en={`AI Studio Shoot · Step ${step + 1} of 2`}
            hi={`AI स्टूडियो शूट · स्टेप ${step + 1} / 2`}
          />
        </span>
      </button>

      {step === 0 && (
        <>
          <h1 className="sm-h1">
            <T
              en="Shot on your phone? We'll reshoot it in a studio."
              hi="फ़ोन पर रिकॉर्ड किया? हम इसे स्टूडियो में दोबारा शूट करेंगे।"
            />
          </h1>
          <p className="sm-sub">
            <T
              en={`New places, studio light and camera angles every few seconds. Your voice and your words stay yours. Upload a video of you talking, up to ${maxSeconds} s.`}
              hi={`हर कुछ सेकंड में नई जगह, स्टूडियो लाइट और कैमरा एंगल। आपकी आवाज़ और आपके शब्द आपके ही रहेंगे। बोलते हुए अपना वीडियो अपलोड करें, ${maxSeconds} सेकंड तक।`}
            />
          </p>
          <div className="mt-6">
            <StepUpload
              value={upload}
              maxSeconds={maxSeconds}
              planName={planName}
              tooLong={tooLongText}
              onChange={(u) => setUpload(u)}
            />
          </div>
          {lengthProblem && upload?.complete && (
            <p className="sm-alert" role="alert">
              {lengthProblem}
            </p>
          )}
          <p className="sm-row-sub mt-4">
            <T
              en="Best with one person facing the camera, in one take. Bad light and a messy room are fine."
              hi="सबसे अच्छा तब, जब एक ही व्यक्ति कैमरे की तरफ़ देखकर एक बार में बोले। कम रोशनी और बिखरा कमरा चलेगा।"
            />
          </p>
        </>
      )}

      {step === 1 && (
        <>
          <h1 className="sm-h1">
            <T en="Make it yours" hi="इसे अपना बनाएँ" />
          </h1>
          <p className="sm-sub">
            <T
              en="Optional. Add your product and we build the sets around it. Tell us more in a voice note, in any language."
              hi="ज़रूरी नहीं। अपना प्रोडक्ट जोड़ें, हम उसके हिसाब से सेट बनाएँगे। किसी भी भाषा में वॉइस नोट से और बताएँ।"
            />
          </p>
          <div className="sm-rows">
            <ProductPhotos
              projectId={projectId}
              photos={photos}
              onPhotos={setPhotos}
              busy={busyPhotos}
              onBusy={setBusyPhotos}
              onError={setError}
              sub={
                <T
                  en={`Up to 6. The product appears in the scenes.`}
                  hi={`6 तक। प्रोडक्ट सीन में दिखेगा।`}
                />
              }
            />
            {projectId && (
              <div className="sm-row" style={{ display: "block" }}>
                <VoiceNotes
                  projectId={projectId}
                  notes={voiceNotes}
                  onNotes={setVoiceNotes}
                  onBusy={setVoiceBusy}
                />
              </div>
            )}
            <label className="sm-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                <T
                  en="This is me, or I have permission to use this person's face and voice."
                  hi="यह मैं हूँ, या मुझे इस व्यक्ति का चेहरा और आवाज़ इस्तेमाल करने की अनुमति है।"
                />
              </span>
            </label>
            <div className="sm-row">
              <div>
                <p className="sm-row-title">
                  <T en="Cost" hi="क़ीमत" />
                </p>
                <p className="sm-row-sub">
                  <T
                    en={`${costText} for the whole shoot · ready in 10 to 20 minutes`}
                    hi={`पूरे शूट के लिए ${costText} · 10 से 20 मिनट में तैयार`}
                  />
                </p>
              </div>
            </div>
          </div>
          <p className="sm-row-sub mt-4">
            <T
              en="The AI keeps your words exactly as you said them and lays your real voice back underneath."
              hi="AI आपके शब्द वैसे ही रखता है जैसे आपने बोले, और नीचे आपकी असली आवाज़ लगाता है।"
            />
          </p>
        </>
      )}

      {error && (
        <p className="sm-alert" role="alert">
          {error}
        </p>
      )}

      <div className="sm-dock">
        <div className="sm-dock-in">
          {step === 0 && (
            <button
              type="button"
              className="sm-btn sm-btn-block"
              disabled={!upload?.complete || Boolean(lengthProblem)}
              onClick={() => setStep(1)}
            >
              <T en="Use this video" hi="यह वीडियो लें" />
              <ArrowRight className="size-4" aria-hidden />
            </button>
          )}
          {step === 1 &&
            (short ? (
              <Link href="/dashboard/credits" className="sm-btn sm-btn-sun sm-btn-block">
                <T
                  en={`A shoot needs ${SHOOT_CREDITS} credits · Buy credits`}
                  hi={`शूट के लिए ${SHOOT_CREDITS} क्रेडिट चाहिए · खरीदें`}
                />
              </Link>
            ) : (
              <SlideToMake
                disabled={pending || !consent || busyPhotos > 0 || voiceBusy}
                busy={pending}
                label={
                  !consent
                    ? t("Tick the box above first", "पहले ऊपर वाला बॉक्स चुनें")
                    : t(`Slide to make · ${costText}`, `बनाने के लिए स्लाइड करें · ${costText}`)
                }
                busyLabel={t("Starting…", "शुरू हो रहा है…")}
                onDone={make}
              />
            ))}
        </div>
      </div>
    </div>
  );
}
