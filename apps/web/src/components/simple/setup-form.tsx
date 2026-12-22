"use client";

import { ImagePlus, Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { logoUploadUrl, saveSimpleProfile } from "@/app/simple/profile";
import { BUSINESS_LABEL, BUSINESS_TYPES, type BusinessType } from "@/config/simple";
import { safeAction } from "@/lib/safe-action";
import { T, useT } from "./lang";

interface Initial {
  name: string;
  handle: string;
  type: BusinessType;
  logoUrl: string | null;
}

export function SetupForm({ initial }: { initial: Initial | null }) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [handle, setHandle] = useState(initial?.handle ?? "");
  const [type, setType] = useState<BusinessType>(initial?.type ?? "shop");
  const [logoPreview, setLogoPreview] = useState<string | null>(initial?.logoUrl ?? null);
  // undefined: keep the saved logo, "": remove it, a key: the new upload
  const [logoKey, setLogoKey] = useState<string | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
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
      setLogoKey(r.key);
      setLogoPreview(URL.createObjectURL(file));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const save = () => {
    setError(null);
    start(async () => {
      const r = await safeAction(() => saveSimpleProfile({ name, handle, type, logoKey }));
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.push("/simple");
      router.refresh();
    });
  };

  return (
    <>
      <p className="sm-kicker">
        {initial ? <T en="Your business" hi="आपका बिज़नेस" /> : <T en="Welcome" hi="स्वागत है" />}
      </p>
      <h1 className="sm-h1">
        <T en="Tell us about you" hi="अपने बारे में बताएँ" />
      </h1>
      <p className="sm-sub">
        <T
          en="Asked once. Your name and logo go on the end of every reel."
          hi="सिर्फ़ एक बार। आपका नाम और लोगो हर रील के आख़िर में आएगा।"
        />
      </p>

      <div className="mt-8 space-y-7">
        <div>
          <label className="sm-label" htmlFor="sm-name">
            <T en="Business or brand name" hi="बिज़नेस या ब्रांड का नाम" />
          </label>
          <input
            id="sm-name"
            className="sm-field"
            value={name}
            maxLength={40}
            placeholder={t("e.g. Asha Stores", "जैसे: आशा स्टोर्स")}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label className="sm-label" htmlFor="sm-handle">
            <T en="Instagram handle (optional)" hi="इंस्टाग्राम हैंडल (ज़रूरी नहीं)" />
          </label>
          <input
            id="sm-handle"
            className="sm-field"
            value={handle}
            maxLength={40}
            placeholder="@ashastores"
            onChange={(e) => setHandle(e.target.value)}
          />
        </div>
        <div>
          <p className="sm-label">
            <T en="What do you do?" hi="आप क्या करते हैं?" />
          </p>
          <div className="sm-types" role="group">
            {BUSINESS_TYPES.map((id) => (
              <button
                key={id}
                type="button"
                className="sm-type"
                aria-pressed={type === id}
                onClick={() => setType(id)}
              >
                {t(...BUSINESS_LABEL[id])}
              </button>
            ))}
          </div>
          <p className="sm-row-sub mt-2">
            <T
              en="We show the styles that suit you first."
              hi="आपके काम के हिसाब से स्टाइल पहले दिखाएँगे।"
            />
          </p>
        </div>
        <div className="sm-rows">
          <div className="sm-row">
            <div className="flex items-center gap-3">
              {logoPreview && (
                <span className="sm-logo-box">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local preview or presigned URL */}
                  <img src={logoPreview} alt="" />
                </span>
              )}
              <div>
                <p className="sm-row-title">
                  <T en="Logo" hi="लोगो" />
                </p>
                <p className="sm-row-sub">
                  <T en="Optional. Shown at the end." hi="ज़रूरी नहीं। आख़िर में दिखेगा।" />
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {logoPreview && (
                <button
                  type="button"
                  className="sm-plus-btn"
                  style={{ width: 44, height: 44 }}
                  aria-label={t("Remove logo", "लोगो हटाएँ")}
                  onClick={() => {
                    setLogoPreview(null);
                    setLogoKey("");
                  }}
                >
                  <X className="size-4" />
                </button>
              )}
              <label className="sm-plus-btn" aria-label={t("Add logo", "लोगो जोड़ें")}>
                {uploading ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <ImagePlus className="size-5" />
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => void pickLogo(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
        </div>
      </div>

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
            disabled={!name.trim() || pending || uploading}
            onClick={save}
          >
            {pending ? <T en="Saving…" hi="सेव हो रहा है…" /> : <T en="Continue" hi="आगे बढ़ें" />}
          </button>
        </div>
      </div>
    </>
  );
}
