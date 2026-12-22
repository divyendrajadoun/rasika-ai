"use client";

import { ArrowLeft, ArrowRight, ChevronRight, ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { createEdit } from "@/app/dashboard/actions";
import { attachLogo, logoUploadUrl, saveSimpleProfile } from "@/app/simple/profile";
import { StepUpload, type UploadResult } from "@/components/wizard/step-upload";
import { FAMILY_LABEL, allPresetCards, demoSrc, presetCards } from "@/config/presets";
import { chipsFor, type BusinessType } from "@/config/simple";
import { readImageSize } from "@/lib/media/probe-client";
import { safeAction } from "@/lib/safe-action";
import { uploadSmall } from "@/lib/upload/multipart-client";
import { ACCEPTED_IMAGE } from "@/lib/upload/plan";
import { creditCost } from "@/lib/wizard-schema";
import { T, useT } from "./lang";

/** Photos in Simple mode: "up to 6", each with an optional word to show it on. */
const MAX_PHOTOS = 6;
/** "Draw pictures for me": the worker draws this many key-moment pictures (imagegen.py). */
const DRAWN_PICTURES = 3;

interface Photo {
  assetId: string;
  previewUrl: string;
  label: string;
}

export function Maker({
  profile,
  credits,
  unlimited,
  maxSeconds,
  planName,
  aiImagesEnabled,
  initialStyle,
  initialTitle,
  initialReference,
}: {
  profile: { name: string; handle: string; type: BusinessType; logoUrl: string | null };
  credits: number;
  unlimited: boolean;
  maxSeconds: number;
  planName: string;
  aiImagesEnabled: boolean;
  initialStyle?: string;
  initialTitle: string;
  initialReference: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [upload, setUpload] = useState<UploadResult | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busyPhotos, setBusyPhotos] = useState(0);
  const [logoUrl, setLogoUrl] = useState(profile.logoUrl);
  const [logoBusy, setLogoBusy] = useState(false);
  const [useLogo, setUseLogo] = useState(Boolean(profile.logoUrl));
  const [draw, setDraw] = useState(false);
  const chips = chipsFor(profile.type);
  const known = (id?: string) => Boolean(id && allPresetCards.some((c) => c.tokens.id === id));
  const [style, setStyle] = useState<string>(known(initialStyle) ? initialStyle! : "auto");
  const [copyRef, setCopyRef] = useState(initialReference);
  const [reference, setReference] = useState<UploadResult | null>(null);
  const [music, setMusic] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const duration = upload?.durationSec ?? null;
  const tooLong = duration !== null && duration > maxSeconds;
  const cost = duration ? creditCost(Math.max(1, duration)) : 1;
  const short = !unlimited && credits < cost;
  const projectId = upload?.projectId ?? null;

  // "More styles": every style with a demo, grouped by how it moves
  const groups = useMemo(() => {
    const by = new Map<string, Array<{ id: string; name: string }>>();
    for (const c of presetCards) {
      const g = FAMILY_LABEL[c.tokens.motion.family] ?? "Other";
      by.set(g, [...(by.get(g) ?? []), { id: c.tokens.id, name: c.tokens.name }]);
    }
    return [...by.entries()];
  }, []);
  const styleName = (id: string) =>
    id === "auto"
      ? t("Let Rasika choose", "Rasika चुने")
      : (allPresetCards.find((c) => c.tokens.id === id)?.tokens.name ?? id);
  const shown = chips.includes(style) || style === "auto" ? chips : [style, ...chips.slice(0, 2)];

  const addPhotos = async (files: FileList | null) => {
    if (!files || !projectId) return;
    setError(null);
    const room = MAX_PHOTOS - photos.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room)
      setError(t(`Up to ${MAX_PHOTOS} photos.`, `ज़्यादा से ज़्यादा ${MAX_PHOTOS} फ़ोटो।`));
    for (const f of list) {
      if (!ACCEPTED_IMAGE.includes(f.type)) {
        setError(
          t(`${f.name}: use a JPG, PNG or WebP photo.`, `${f.name}: JPG, PNG या WebP फ़ोटो चुनें।`),
        );
        continue;
      }
      setBusyPhotos((b) => b + 1);
      try {
        const dims = await readImageSize(f);
        const assetId = await uploadSmall(projectId, "image", f, f.name, dims ?? undefined);
        setPhotos((p) => [...p, { assetId, previewUrl: URL.createObjectURL(f), label: "" }]);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusyPhotos((b) => b - 1);
      }
    }
  };
  const removePhoto = (id: string) => {
    setPhotos((p) => p.filter((x) => x.assetId !== id));
    void fetch("/api/uploads/image", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assetId: id }),
    }).catch(() => {});
  };

  // a logo added here is saved to the profile, so the next reel has it too
  const addLogo = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setLogoBusy(true);
    try {
      const r = await logoUploadUrl({ filename: file.name, mime: file.type, size: file.size });
      if (!r.ok) throw new Error(r.error);
      const put = await fetch(r.url, {
        method: "PUT",
        headers: { "content-type": file.type },
        body: file,
      });
      if (!put.ok)
        throw new Error(
          t("The logo did not upload. Try again.", "लोगो अपलोड नहीं हुआ। फिर से कोशिश करें।"),
        );
      const saved = await safeAction(() =>
        saveSimpleProfile({
          name: profile.name,
          handle: profile.handle,
          type: profile.type,
          logoKey: r.key,
        }),
      );
      if (!saved.ok) throw new Error(saved.error);
      setLogoUrl(URL.createObjectURL(file));
      setUseLogo(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLogoBusy(false);
    }
  };

  const make = () => {
    if (!upload || !projectId) return;
    setError(null);
    const matching = copyRef && Boolean(reference?.complete);
    start(async () => {
      if (useLogo && logoUrl) {
        const r = await safeAction(() => attachLogo(projectId));
        if (!r.ok) {
          setError(r.error);
          return;
        }
      }
      const payload = {
        projectId,
        title: initialTitle || upload.filename.replace(/\.[^.]+$/, "") || "My reel",
        sourceAssetId: upload.assetId,
        referenceAssetId: matching ? reference!.assetId : undefined,
        fidelity: "look" as const,
        durationSec: upload.durationSec ?? 0,
        photos: photos.map((p) => ({
          assetId: p.assetId,
          label: p.label,
          sayWhen: p.label,
          animate: "move" as const,
        })),
        stylePreset: style === "auto" ? chips[0]! : style,
        styleText: "",
        options: {
          captions: true,
          sfxIntensity: 0.6,
          music,
          language: "auto" as const,
          broll: false,
          animated: false,
          animatedCount: 2,
          animatedLook: "",
          ...(aiImagesEnabled && draw
            ? {
                aiImages: true,
                aiImageCount: DRAWN_PICTURES,
                aiImageStyle: "",
                aiImageAnimate: false,
              }
            : {}),
          // pauses, fillers and retakes always come out in Simple mode
          cleanCut: true,
          hookFirst: false,
          autoEdit: style === "auto" && !matching,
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

  const back = () => (step === 0 ? router.push("/simple") : setStep((s) => s - 1));
  const head = (en: string, hi: string) => (
    <>
      <button type="button" className="sm-back sm-kicker" onClick={back}>
        <ArrowLeft className="size-5" aria-hidden />
        <span>
          <T en={`Step ${step + 1} of 3`} hi={`स्टेप ${step + 1} / 3`} />
        </span>
      </button>
      <h1 className="sm-h1">
        <T en={en} hi={hi} />
      </h1>
    </>
  );

  return (
    <div className="sm-wrap">
      {step === 0 && (
        <>
          {head("Pick your video", "अपना वीडियो चुनें")}
          <p className="sm-sub">
            <T
              en={`Film yourself talking on your phone, up to ${Math.round(maxSeconds / 60)} min. One take is fine; we cut the pauses.`}
              hi={`फ़ोन पर बोलते हुए ख़ुद को रिकॉर्ड करें, ${Math.round(maxSeconds / 60)} मिनट तक। एक बार में ठीक है, रुकावटें हम काट देंगे।`}
            />
          </p>
          <div className="mt-6">
            <StepUpload
              value={upload}
              maxSeconds={maxSeconds}
              planName={planName}
              onChange={(u) => setUpload(u)}
            />
          </div>
        </>
      )}

      {step === 1 && (
        <>
          {head("Add your stuff", "अपनी चीज़ें जोड़ें")}
          <p className="sm-sub">
            <T
              en="Optional. We show them when you talk about them."
              hi="ज़रूरी नहीं। जब आप उनके बारे में बोलेंगे, तब दिखाएँगे।"
            />
          </p>
          <div className="sm-rows">
            <div
              className="sm-row"
              style={photos.length ? { borderBottom: 0, paddingBottom: 10 } : undefined}
            >
              <div>
                <p className="sm-row-title">
                  <T en="Product photos" hi="प्रोडक्ट की फ़ोटो" />
                </p>
                <p className="sm-row-sub">
                  <T en={`Up to ${MAX_PHOTOS}`} hi={`${MAX_PHOTOS} तक`} />
                  {photos.length ? ` · ${photos.length}/${MAX_PHOTOS}` : ""}
                </p>
              </div>
              <label
                className="sm-plus-btn"
                aria-label={t("Add photos", "फ़ोटो जोड़ें")}
                aria-disabled={photos.length >= MAX_PHOTOS}
              >
                {busyPhotos ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <ImagePlus className="size-5" />
                )}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  disabled={photos.length >= MAX_PHOTOS}
                  onChange={(e) => void addPhotos(e.target.files)}
                />
              </label>
            </div>
            {photos.length > 0 && (
              <div className="sm-thumbs" style={{ borderBottom: "1px solid var(--line)" }}>
                {photos.map((p) => (
                  <div key={p.assetId} className="sm-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                    <img src={p.previewUrl} alt="" />
                    <button
                      type="button"
                      aria-label={t("Remove photo", "फ़ोटो हटाएँ")}
                      onClick={() => removePhoto(p.assetId)}
                    >
                      <X className="size-3.5" />
                    </button>
                    <input
                      value={p.label}
                      maxLength={60}
                      placeholder={t("What is it?", "यह क्या है?")}
                      aria-label={t("What is in this photo?", "इस फ़ोटो में क्या है?")}
                      onChange={(e) =>
                        setPhotos((all) =>
                          all.map((x) =>
                            x.assetId === p.assetId ? { ...x, label: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
              </div>
            )}
            <div className="sm-row">
              <div className="flex items-center gap-3">
                {logoUrl && (
                  <span className="sm-logo-box">
                    {/* eslint-disable-next-line @next/next/no-img-element -- presigned URL or local preview */}
                    <img src={logoUrl} alt="" />
                  </span>
                )}
                <div>
                  <p className="sm-row-title">
                    <T en="Logo" hi="लोगो" />
                  </p>
                  <p className="sm-row-sub">
                    <T en="Shown at the end" hi="आख़िर में दिखेगा" />
                  </p>
                </div>
              </div>
              {logoUrl ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={useLogo}
                  aria-label={t("Show my logo at the end", "आख़िर में मेरा लोगो दिखाएँ")}
                  className="sm-switch"
                  onClick={() => setUseLogo((v) => !v)}
                />
              ) : (
                <label className="sm-plus-btn" aria-label={t("Add logo", "लोगो जोड़ें")}>
                  {logoBusy ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <ImagePlus className="size-5" />
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => void addLogo(e.target.files?.[0])}
                  />
                </label>
              )}
            </div>
            {aiImagesEnabled && (
              <div className="sm-row">
                <div>
                  <p className="sm-row-title">
                    <T en="Draw pictures for me" hi="मेरे लिए तस्वीरें बनाएँ" />
                  </p>
                  <p className="sm-row-sub">
                    <T
                      en={`AI draws ${DRAWN_PICTURES} pictures for your key moments.`}
                      hi={`AI आपकी ख़ास बातों के लिए ${DRAWN_PICTURES} तस्वीरें बनाएगा।`}
                    />
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draw}
                  aria-label={t("Draw pictures for me", "मेरे लिए तस्वीरें बनाएँ")}
                  className="sm-switch"
                  onClick={() => setDraw((v) => !v)}
                />
              </div>
            )}
          </div>
        </>
      )}

      {step === 2 && (
        <>
          {head("Pick a style", "स्टाइल चुनें")}
          {!copyRef && (
            <>
              <div className="sm-chips mt-5" role="group" aria-label={t("Styles", "स्टाइल")}>
                {["auto", ...shown].map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="sm-chip"
                    aria-pressed={style === id}
                    onClick={() => setStyle(id)}
                  >
                    <span className="sm-chip-pic">
                      {id === "auto" ? (
                        <span className="sm-auto">
                          <Sparkles className="size-7" aria-hidden />
                        </span>
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- static demo still
                        <img src={demoSrc(id, "jpg")} alt="" loading="lazy" />
                      )}
                    </span>
                    <span className="sm-chip-name">{styleName(id)}</span>
                  </button>
                ))}
              </div>
              <label className="sm-label mt-3" htmlFor="sm-more">
                <T en="More styles" hi="और स्टाइल" />
              </label>
              <select
                id="sm-more"
                className="sm-select"
                value={["auto", ...shown].includes(style) ? "" : style}
                onChange={(e) => e.target.value && setStyle(e.target.value)}
              >
                <option value="">{t("Choose from all styles…", "सभी स्टाइल में से चुनें…")}</option>
                {groups.map(([group, list]) => (
                  <optgroup key={group} label={group}>
                    {list.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {style !== "auto" && (
                <video
                  key={style}
                  className="mx-auto mt-4 aspect-[9/16] w-40 rounded-2xl bg-black object-cover"
                  src={demoSrc(style, "mp4")}
                  poster={demoSrc(style, "jpg")}
                  muted
                  loop
                  autoPlay
                  playsInline
                  aria-label={t(`Preview of ${styleName(style)}`, `${styleName(style)} का नमूना`)}
                />
              )}
            </>
          )}
          <div className="sm-rows">
            <div className="sm-row">
              <div>
                <p className="sm-row-title">
                  <T en="Copy a reel I like" hi="पसंद की रील जैसा बनाएँ" />
                </p>
                <p className="sm-row-sub">
                  <T
                    en="Upload a reel. We copy its colours, captions and pace."
                    hi="एक रील अपलोड करें। हम उसके रंग, कैप्शन और रफ़्तार अपनाएँगे।"
                  />
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={copyRef}
                aria-label={t("Copy a reel I like", "पसंद की रील जैसा बनाएँ")}
                className="sm-switch"
                onClick={() => setCopyRef((v) => !v)}
              />
            </div>
            {copyRef && projectId && (
              <div className="py-4" style={{ borderBottom: "1px solid var(--line)" }}>
                <StepUpload
                  kind="reference_video"
                  projectId={projectId}
                  value={reference}
                  maxSeconds={180}
                  planName={planName}
                  onChange={(r) => setReference(r)}
                />
              </div>
            )}
            <div className="sm-row">
              <div>
                <p className="sm-row-title">
                  <T en="Background music" hi="बैकग्राउंड म्यूज़िक" />
                </p>
                <p className="sm-row-sub">
                  <T
                    en="We pick a soft track under your voice"
                    hi="आपकी आवाज़ के नीचे हल्का म्यूज़िक"
                  />
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={music}
                aria-label={t("Background music", "बैकग्राउंड म्यूज़िक")}
                className="sm-switch"
                onClick={() => setMusic((v) => !v)}
              />
            </div>
            <button type="button" className="sm-row w-full text-left" onClick={() => setStep(0)}>
              <div>
                <p className="sm-row-title">
                  <T en="Video" hi="वीडियो" />
                </p>
                <p className="sm-row-sub">
                  {fmtClock(duration)}
                  {photos.length
                    ? ` · ${photos.length} ${t(photos.length === 1 ? "photo" : "photos", "फ़ोटो")}`
                    : ""}
                  {useLogo && logoUrl ? `, ${t("logo", "लोगो")}` : ""}
                  {" · "}
                  {unlimited
                    ? t("included", "शामिल")
                    : t(`${cost} credit${cost === 1 ? "" : "s"}`, `${cost} क्रेडिट`)}
                </p>
              </div>
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </div>
          <p className="sm-row-sub mt-4">
            <T
              en="By making this reel you confirm the video and photos are yours or you may use them."
              hi="रील बनाकर आप पुष्टि करते हैं कि वीडियो और फ़ोटो आपके हैं या आपको इन्हें इस्तेमाल करने की अनुमति है।"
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
              disabled={!upload?.complete || tooLong}
              onClick={() => setStep(1)}
            >
              <T en="Use this video" hi="यह वीडियो लें" />
            </button>
          )}
          {step === 1 && (
            <button
              type="button"
              className="sm-btn sm-btn-block"
              disabled={busyPhotos > 0 || logoBusy}
              onClick={() => setStep(2)}
            >
              {photos.length || useLogo || draw ? (
                <T en="Continue" hi="आगे बढ़ें" />
              ) : (
                <T en="Skip" hi="छोड़ें" />
              )}
              <ArrowRight className="size-4" aria-hidden />
            </button>
          )}
          {step === 2 &&
            (short ? (
              <Link href="/dashboard/credits" className="sm-btn sm-btn-sun sm-btn-block">
                <T
                  en={`This reel needs ${cost} credits · Buy credits`}
                  hi={`इस रील के लिए ${cost} क्रेडिट चाहिए · खरीदें`}
                />
              </Link>
            ) : (
              <SlideToMake
                disabled={pending || (copyRef && !reference?.complete)}
                busy={pending}
                label={
                  copyRef && !reference?.complete
                    ? t("Upload the reel to copy first", "पहले कॉपी वाली रील अपलोड करें")
                    : t("Slide to make my reel", "रील बनाने के लिए स्लाइड करें")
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

function fmtClock(sec: number | null): string {
  if (!sec) return "—";
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Slide the marigold knob to the end to start; Enter or Space on the knob does the same. */
function SlideToMake({
  disabled,
  busy,
  label,
  busyLabel,
  onDone,
}: {
  disabled: boolean;
  busy: boolean;
  label: string;
  busyLabel: string;
  onDone: () => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const drag = useRef<{ start: number; max: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const finish = () => {
    setX(0);
    if (!disabled) onDone();
  };
  return (
    <div ref={track} className="sm-slide" aria-disabled={disabled}>
      <span className="sm-slide-label">{busy ? busyLabel : label}</span>
      <button
        type="button"
        className="sm-slide-knob"
        style={{
          transform: `translateX(${x}px)`,
          transition: dragging ? "none" : "transform 200ms",
        }}
        aria-label={label}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            finish();
          }
        }}
        onPointerDown={(e) => {
          if (disabled || !track.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { start: e.clientX - x, max: track.current.clientWidth - 64 };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setX(Math.max(0, Math.min(d.max, e.clientX - d.start)));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          setDragging(false);
          if (d && x >= d.max * 0.85) finish();
          else setX(0);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
          setX(0);
        }}
      >
        {busy ? <Loader2 className="size-5 animate-spin" /> : <ArrowRight className="size-5" />}
      </button>
    </div>
  );
}
