"use client";

import { ImagePlus, Loader2, X } from "lucide-react";
import { readImageSize } from "@/lib/media/probe-client";
import { uploadSmall } from "@/lib/upload/multipart-client";
import { ACCEPTED_IMAGE } from "@/lib/upload/plan";
import { T, useT } from "./lang";

/** Photos in Simple mode: "up to 6", each with an optional label. */
export const MAX_PHOTOS = 6;

export interface Photo {
  assetId: string;
  previewUrl: string;
  label: string;
}

/**
 * The "Product photos" row and its thumbnails (a fragment for a `.sm-rows` list): photos upload
 * as image assets of the project as they are picked, and each can be labelled or removed.
 */
export function ProductPhotos({
  projectId,
  photos,
  onPhotos,
  busy,
  onBusy,
  onError,
  sub,
}: {
  projectId: string | null;
  photos: Photo[];
  onPhotos: (update: (photos: Photo[]) => Photo[]) => void;
  busy: number;
  onBusy: (update: (n: number) => number) => void;
  onError: (message: string | null) => void;
  /** the line under the title (default: how many) */
  sub?: React.ReactNode;
}) {
  const t = useT();

  const addPhotos = async (files: FileList | null) => {
    if (!files || !projectId) return;
    onError(null);
    const room = MAX_PHOTOS - photos.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room)
      onError(t(`Up to ${MAX_PHOTOS} photos.`, `ज़्यादा से ज़्यादा ${MAX_PHOTOS} फ़ोटो।`));
    for (const f of list) {
      if (!ACCEPTED_IMAGE.includes(f.type)) {
        onError(
          t(`${f.name}: use a JPG, PNG or WebP photo.`, `${f.name}: JPG, PNG या WebP फ़ोटो चुनें।`),
        );
        continue;
      }
      onBusy((b) => b + 1);
      try {
        const dims = await readImageSize(f);
        const assetId = await uploadSmall(projectId, "image", f, f.name, dims ?? undefined);
        onPhotos((p) => [...p, { assetId, previewUrl: URL.createObjectURL(f), label: "" }]);
      } catch (e) {
        onError((e as Error).message);
      } finally {
        onBusy((b) => b - 1);
      }
    }
  };
  const removePhoto = (id: string) => {
    onPhotos((p) => p.filter((x) => x.assetId !== id));
    void fetch("/api/uploads/image", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assetId: id }),
    }).catch(() => {});
  };

  return (
    <>
      <div
        className="sm-row"
        style={photos.length ? { borderBottom: 0, paddingBottom: 10 } : undefined}
      >
        <div>
          <p className="sm-row-title">
            <T en="Product photos" hi="प्रोडक्ट की फ़ोटो" />
          </p>
          <p className="sm-row-sub">
            {sub ?? <T en={`Up to ${MAX_PHOTOS}`} hi={`${MAX_PHOTOS} तक`} />}
            {photos.length ? ` · ${photos.length}/${MAX_PHOTOS}` : ""}
          </p>
        </div>
        <label
          className="sm-plus-btn"
          aria-label={t("Add photos", "फ़ोटो जोड़ें")}
          aria-disabled={photos.length >= MAX_PHOTOS || !projectId}
        >
          {busy ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
          <input
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            disabled={photos.length >= MAX_PHOTOS || !projectId}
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
                  onPhotos((all) =>
                    all.map((x) => (x.assetId === p.assetId ? { ...x, label: e.target.value } : x)),
                  )
                }
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
