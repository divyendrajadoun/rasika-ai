"use client";

import { Crop, ImagePlus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CropDialog, type CropRect } from "@/components/wizard/crop-dialog";
import { readImageSize } from "@/lib/media/probe-client";
import { eachLimit, shrinkPhoto } from "@/lib/media/shrink-photo";
import { uploadSmall } from "@/lib/upload/multipart-client";
import { ACCEPTED_IMAGE } from "@/lib/upload/plan";
import { MAX_ANIMATED, MAX_REEL_PHOTOS } from "@/lib/wizard-schema";
import { AiImages, type AiImageSettings } from "@/components/wizard/ai-images";

export interface PhotoItem {
  assetId: string;
  previewUrl: string;
  filename: string;
  label: string;
  sayWhen: string;
  crop?: CropRect;
  width?: number;
  height?: number;
  /** "move": a free slow push-in (default); "ai": an AI video of the photo, one credit */
  animate?: "move" | "ai";
}

export function StepPhotos({
  projectId,
  value,
  onChange,
  purpose = "photos",
  ai,
  onAi,
  aiEnabled = false,
  script,
  onBusy,
}: {
  projectId: string;
  value: PhotoItem[];
  onChange: (v: PhotoItem[] | ((prev: PhotoItem[]) => PhotoItem[])) => void;
  /** how many photos are still uploading (the wizard waits for them) */
  onBusy?: (n: number) => void;
  /** "style": 1–3 references for an /animate film (they guide the look, they are never shown) */
  purpose?: "photos" | "style";
  /** AI image generation (Higgsfield), when the workspace has it */
  ai?: AiImageSettings;
  onAi?: (v: AiImageSettings) => void;
  aiEnabled?: boolean;
  /** the script, when the words are known before the edit (script-only and presenter reels) */
  script?: string;
}) {
  const MAX = purpose === "style" ? 3 : MAX_REEL_PHOTOS;
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [cropping, setCropping] = useState<PhotoItem | null>(null);

  const add = async (files: FileList | null) => {
    if (!files) return;
    setError(null);
    const room = MAX - value.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) setError(`Up to ${MAX} ${purpose === "style" ? "style images" : "photos per reel"} (${files.length - room} skipped).`);
    const ok = list.filter((f) => {
      if (ACCEPTED_IMAGE.includes(f.type)) return true;
      setError(`${f.name}: use JPG, PNG, WebP or HEIC.`);
      return false;
    });
    setBusy((b) => b + ok.length);
    // three at a time, each photo shown the moment it lands (not after the whole batch)
    await eachLimit(ok, 3, async (f) => {
      try {
        const small = await shrinkPhoto(f);
        const dims = small.width && small.height ? { width: small.width, height: small.height } : await readImageSize(f);
        const assetId = await uploadSmall(projectId, "image", small.file, small.name, dims ?? undefined);
        const item: PhotoItem = {
          assetId,
          previewUrl: URL.createObjectURL(small.file),
          filename: small.name,
          label: "",
          sayWhen: "",
          width: dims?.width,
          height: dims?.height,
        };
        onChange((prev) => (prev.length >= MAX ? prev : [...prev, item]));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy((b) => b - 1);
      }
    });
  };

  // leaving mid-upload loses the photos still on their way: ask first
  useEffect(() => {
    onBusy?.(busy);
    if (!busy) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, onBusy]);

  const update = (id: string, patch: Partial<PhotoItem>) =>
    onChange(value.map((p) => (p.assetId === id ? { ...p, ...patch } : p)));
  const remove = async (id: string) => {
    onChange(value.filter((p) => p.assetId !== id));
    await fetch("/api/uploads/image", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assetId: id }),
    }).catch(() => {});
  };

  return (
    <div>
      {purpose === "style" ? (
        <p className="text-muted">
          Add 1–3 images of a style you love: an illustration, a frame from a film, a Pinterest pin. Bold
          shapes, a small palette and visible texture work best. They guide the look only: every frame is
          redrawn in code, the images themselves never appear. Skip this and we choose a style for the topic.
        </p>
      ) : (
        <p className="text-muted">
          Optional. Add up to {MAX_REEL_PHOTOS} photos. Tell us which word each one belongs to — “show this when I
          say <em>balcony</em>”. Every photo moves gently for free; pick AI video to bring one to life.
        </p>
      )}

      <label
        htmlFor="photos"
        className="bg-surface hover:bg-raised mt-5 flex cursor-pointer items-center justify-center gap-3 rounded-[8px] border-2 border-dashed border-border p-5 text-center transition-colors transition"
      >
        <ImagePlus className="text-accent size-6" aria-hidden />
        <span className="font-semibold">{busy ? `Uploading ${busy} photo${busy === 1 ? "" : "s"}… they appear as each one lands` : purpose === "style" ? "Add style images" : "Add photos"}</span>
        <span className="text-muted-foreground text-sm">({value.length}/{MAX})</span>
        <input
          id="photos"
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          disabled={value.length >= MAX}
          onChange={(e) => void add(e.target.files)}
        />
      </label>
      {error && (
        <p
          className="mt-3 rounded-[6px] bg-surface px-3 py-2 text-sm text-[#ff8a66]"
          role="alert"
        >
          {error}
        </p>
      )}

      {value.length > 0 && (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {value.map((p, i) => (
            <li key={p.assetId} className="bg-surface flex gap-3 rounded-[8px] p-3">
              <div className="polaroid w-24 shrink-0 !p-1 !pb-1">
                <div className="relative aspect-[4/5] overflow-hidden rounded-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                  <img
                    src={p.previewUrl}
                    crossOrigin={p.previewUrl.startsWith("http") ? "anonymous" : undefined}
                    alt=""
                    className="h-full w-full object-cover"
                    style={cropStyle(p)}
                  />
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <input
                  className="input"
                  placeholder={`Label (e.g. “East-facing balcony”)`}
                  maxLength={60}
                  value={p.label}
                  onChange={(e) => update(p.assetId, { label: e.target.value })}
                  aria-label={`Label for photo ${i + 1}`}
                />
                <input
                  className="input"
                  placeholder="Show when I say… (optional)"
                  maxLength={120}
                  value={p.sayWhen}
                  onChange={(e) => update(p.assetId, { sayWhen: e.target.value })}
                  aria-label={`Show photo ${i + 1} when I say`}
                />
                {purpose === "photos" && aiEnabled && (
                  <div
                    role="radiogroup"
                    aria-label={`Motion for photo ${i + 1}`}
                    className="flex gap-1 text-[13px]"
                  >
                    {(
                      [
                        ["move", "Free motion"],
                        ["ai", "AI video · +1 credit"],
                      ] as const
                    ).map(([id, name]) => {
                      const on = (p.animate ?? "move") === id;
                      const full =
                        id === "ai" &&
                        !on &&
                        value.filter((x) => x.animate === "ai").length >= MAX_ANIMATED;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          disabled={full}
                          title={full ? `Up to ${MAX_ANIMATED} AI videos per reel` : undefined}
                          onClick={() => update(p.assetId, { animate: id })}
                          className={
                            "h-8 flex-1 rounded-[6px] px-2 font-medium transition-colors disabled:opacity-40 " +
                            (on ? "bg-[var(--ter)] text-[var(--iv)]" : "text-muted hover:bg-raised")
                          }
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="button button-ghost h-8 text-[13px]"
                    onClick={() => setCropping(p)}
                  >
                    <Crop className="size-3.5" aria-hidden /> {p.crop ? "Re-crop" : "Crop"}
                  </button>
                  <button
                    type="button"
                    className="icon-btn hover:text-[#ff8a66]"
                    aria-label="Remove photo"
                    onClick={() => void remove(p.assetId)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {cropping && (
        <CropDialog
          src={cropping.previewUrl}
          initial={cropping.crop}
          onClose={() => setCropping(null)}
          onApply={(crop) => {
            update(cropping.assetId, { crop });
            setCropping(null);
          }}
        />
      )}
      {purpose === "photos" && aiEnabled && ai && onAi && (
        <AiImages projectId={projectId} photos={value} onPhotos={onChange} value={ai} onChange={onAi} script={script} />
      )}
    </div>
  );
}

/** Preview the crop with object-position/scale approximation (the worker applies the exact crop). */
function cropStyle(p: PhotoItem): React.CSSProperties | undefined {
  if (!p.crop || !p.width || !p.height) return undefined;
  const { x, y, w, h } = p.crop;
  const scale = Math.max(p.width / w, p.height / h);
  const cx = ((x + w / 2) / p.width) * 100;
  const cy = ((y + h / 2) / p.height) * 100;
  return {
    objectPosition: `${cx}% ${cy}%`,
    transform: `scale(${Math.min(scale, 4)})`,
    transformOrigin: `${cx}% ${cy}%`,
  };
}
