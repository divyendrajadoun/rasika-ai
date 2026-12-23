"use client";

import { Loader2, Mic, RotateCcw, Square, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { uploadSmall } from "@/lib/upload/multipart-client";
import {
  MAX_VOICE_NOTES,
  MAX_VOICE_NOTE_BYTES,
  MAX_VOICE_NOTE_SEC,
  baseMime,
  extensionFor,
  isVoiceNoteMime,
} from "@/lib/upload/plan";
import { T, useT } from "./lang";

export interface VoiceNote {
  assetId: string;
  url: string;
  sec: number | null;
}

/** a press longer than this is "hold to record": letting go stops it */
const HOLD_MS = 600;
/** what MediaRecorder is asked for, best first (Safari records audio/mp4) */
const RECORD_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

/**
 * "Tell Rasika more": up to MAX_VOICE_NOTES spoken notes in any language, uploaded as assets of
 * kind "voice_note"; the worker transcribes them and uses them as context. Tap to start and tap to
 * stop, or hold and let go. Browsers that cannot record (or a refused microphone) upload a file.
 */
export function VoiceNotes({
  projectId,
  notes,
  onNotes,
  onBusy,
}: {
  projectId: string;
  notes: VoiceNote[];
  onNotes: (update: (notes: VoiceNote[]) => VoiceNote[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const t = useT();
  const [canRecord, setCanRecord] = useState<boolean | null>(null);
  const [denied, setDenied] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; at: number } | null>(null);
  const press = useRef<{ at: number; stopOnUp: boolean } | null>(null);
  const tick = useRef<number | null>(null);
  const replacing = useRef<string | null>(null);
  const full = notes.length >= MAX_VOICE_NOTES;

  useEffect(() => {
    setCanRecord(
      typeof MediaRecorder !== "undefined" &&
        typeof navigator !== "undefined" &&
        Boolean(navigator.mediaDevices?.getUserMedia),
    );
  }, []);
  useEffect(() => onBusy(recording || uploading), [recording, uploading, onBusy]);
  // leaving the step mid-recording: drop the microphone
  useEffect(
    () => () => {
      if (tick.current) window.clearInterval(tick.current);
      const r = rec.current;
      if (r) {
        r.recorder.onstop = null;
        if (r.recorder.state !== "inactive") r.recorder.stop();
        r.stream.getTracks().forEach((tr) => tr.stop());
      }
    },
    [],
  );

  const save = async (blob: Blob, sec: number | null, filename: string) => {
    setUploading(true);
    setError(null);
    try {
      const assetId = await uploadSmall(
        projectId,
        "voice_note",
        blob,
        filename,
        sec ? { durationSec: Math.round(sec * 10) / 10 } : undefined,
      );
      const url = URL.createObjectURL(blob);
      onNotes((all) => [...all, { assetId, url, sec }].slice(0, MAX_VOICE_NOTES));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const remove = (id: string) => {
    onNotes((all) => {
      const gone = all.find((n) => n.assetId === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return all.filter((n) => n.assetId !== id);
    });
    void fetch("/api/uploads/image", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assetId: id }),
    }).catch(() => {});
  };

  const stop = () => {
    const r = rec.current;
    if (r && r.recorder.state !== "inactive") r.recorder.stop();
  };

  const start = async () => {
    if (rec.current || uploading) return;
    if (full && !replacing.current) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setDenied(true);
      replacing.current = null;
      setError(
        t(
          "We couldn't use the microphone. Allow it in your browser, or upload an audio file instead.",
          "माइक्रोफ़ोन नहीं चल पाया। ब्राउज़र में अनुमति दें, या ऑडियो फ़ाइल अपलोड करें।",
        ),
      );
      return;
    }
    const type = RECORD_TYPES.find((m) => MediaRecorder.isTypeSupported?.(m));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    const at = Date.now();
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onstop = () => {
      if (tick.current) window.clearInterval(tick.current);
      tick.current = null;
      stream.getTracks().forEach((tr) => tr.stop());
      rec.current = null;
      setRecording(false);
      const sec = Math.min(MAX_VOICE_NOTE_SEC, (Date.now() - at) / 1000);
      const mime = baseMime(recorder.mimeType || type || "audio/webm");
      const blob = new Blob(chunks, { type: mime });
      const old = replacing.current;
      replacing.current = null;
      if (sec < 1 || !blob.size) {
        setError(t("That was too short. Hold or tap and speak.", "बहुत छोटा था। दबाकर बोलें।"));
        return;
      }
      if (old) remove(old);
      void save(blob, sec, `voice-note-${at}.${extensionFor("", mime)}`);
    };
    rec.current = { recorder, stream, at };
    recorder.start(1000);
    setElapsed(0);
    setRecording(true);
    tick.current = window.setInterval(() => {
      const s = (Date.now() - at) / 1000;
      setElapsed(s);
      if (s >= MAX_VOICE_NOTE_SEC) stop();
    }, 250);
  };

  const reRecord = (id: string) => {
    replacing.current = id;
    void start();
  };

  const addFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!isVoiceNoteMime(file.type)) {
      setError(
        t("Use an MP3, M4A, WAV, WebM or OGG file.", "MP3, M4A, WAV, WebM या OGG फ़ाइल चुनें।"),
      );
      return;
    }
    if (file.size > MAX_VOICE_NOTE_BYTES) {
      setError(t("That file is too large (25 MB at most).", "फ़ाइल बहुत बड़ी है (25 MB तक)।"));
      return;
    }
    const sec = await audioSeconds(file);
    if (sec && sec > MAX_VOICE_NOTE_SEC + 5) {
      setError(t("Keep a note under 2 minutes.", "नोट 2 मिनट से छोटा रखें।"));
      return;
    }
    await save(new Blob([file], { type: baseMime(file.type) }), sec, file.name);
  };

  const fileInput = (
    <label className="sm-btn sm-btn-ghost sm-voice-file" aria-disabled={full || uploading}>
      <Upload className="size-4" aria-hidden />
      <T en="Upload an audio file" hi="ऑडियो फ़ाइल अपलोड करें" />
      <input
        type="file"
        accept="audio/*"
        className="sr-only"
        disabled={full || uploading}
        onChange={(e) => {
          void addFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );

  return (
    <div className="sm-voice">
      <p className="sm-row-title">
        <T en="Tell Rasika more" hi="Rasika को और बताएँ" />
      </p>
      <p className="sm-row-sub">
        <T
          en={`Optional. Say what the reel is for, the price, the offer, who it is for. Speak in any language: Hindi, English, Hinglish… Up to ${MAX_VOICE_NOTES} notes of 2 minutes.`}
          hi={`ज़रूरी नहीं। बताएँ रील किस लिए है, दाम, ऑफ़र, किसके लिए है। किसी भी भाषा में बोलें: हिंदी, English, Hinglish… ${MAX_VOICE_NOTES} नोट तक, हर एक 2 मिनट तक।`}
        />
      </p>

      {notes.length > 0 && (
        <ul className="sm-voice-list">
          {notes.map((n, i) => (
            <li key={n.assetId} className="sm-voice-note">
              <span className="sm-voice-num" aria-hidden>
                {i + 1}
              </span>
              <audio
                src={n.url}
                controls
                preload="metadata"
                aria-label={t(`Voice note ${i + 1}`, `वॉइस नोट ${i + 1}`)}
              />
              {canRecord && !denied && (
                <button
                  type="button"
                  className="sm-plus-btn"
                  aria-label={t(`Record note ${i + 1} again`, `नोट ${i + 1} फिर से रिकॉर्ड करें`)}
                  disabled={recording || uploading}
                  onClick={() => reRecord(n.assetId)}
                >
                  <RotateCcw className="size-4" aria-hidden />
                </button>
              )}
              <button
                type="button"
                className="sm-plus-btn"
                aria-label={t(`Delete note ${i + 1}`, `नोट ${i + 1} हटाएँ`)}
                disabled={recording}
                onClick={() => remove(n.assetId)}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      {canRecord && !denied ? (
        <div className="sm-voice-rec">
          <button
            type="button"
            className="sm-mic"
            data-on={recording || undefined}
            aria-pressed={recording}
            aria-label={
              recording
                ? t("Stop recording", "रिकॉर्डिंग रोकें")
                : t("Record a voice note", "वॉइस नोट रिकॉर्ड करें")
            }
            disabled={uploading || (full && !recording)}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              if (rec.current) {
                press.current = { at: Date.now(), stopOnUp: true };
                return;
              }
              press.current = { at: Date.now(), stopOnUp: false };
              void start();
            }}
            onPointerUp={() => {
              const p = press.current;
              press.current = null;
              if (!p || !rec.current) return;
              if (p.stopOnUp || Date.now() - p.at > HOLD_MS) stop();
            }}
            onPointerCancel={() => {
              press.current = null;
            }}
            onClick={(e) => {
              // keyboard (Enter / Space): a plain toggle
              if (e.detail !== 0) return;
              if (rec.current) stop();
              else void start();
            }}
          >
            {uploading ? (
              <Loader2 className="size-7 animate-spin" aria-hidden />
            ) : recording ? (
              <Square className="size-6" aria-hidden />
            ) : (
              <Mic className="size-7" aria-hidden />
            )}
          </button>
          <div aria-live="polite">
            {recording ? (
              <>
                <p className="sm-row-title">
                  <span className="sm-rec-dot" aria-hidden /> {fmt(elapsed)} /{" "}
                  {fmt(MAX_VOICE_NOTE_SEC)}
                </p>
                <p className="sm-row-sub">
                  <T
                    en="Recording. Tap to stop, or let go if you are holding."
                    hi="रिकॉर्ड हो रहा है। रोकने के लिए टैप करें, या दबाया है तो छोड़ दें।"
                  />
                </p>
              </>
            ) : uploading ? (
              <p className="sm-row-sub">
                <T en="Saving your note…" hi="आपका नोट सेव हो रहा है…" />
              </p>
            ) : full ? (
              <p className="sm-row-sub">
                <T
                  en={`${MAX_VOICE_NOTES} notes added. Delete one to record another.`}
                  hi={`${MAX_VOICE_NOTES} नोट जुड़ गए। नया रिकॉर्ड करने के लिए एक हटाएँ।`}
                />
              </p>
            ) : (
              <p className="sm-row-sub">
                <T
                  en="Tap to record, or hold and let go when done."
                  hi="रिकॉर्ड करने के लिए टैप करें, या दबाकर रखें और बोलकर छोड़ दें।"
                />
              </p>
            )}
          </div>
        </div>
      ) : canRecord !== null ? (
        <div className="sm-voice-rec">{fileInput}</div>
      ) : null}

      {error && (
        <p className="sm-alert" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function fmt(sec: number): string {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** An audio file's length from its metadata (null when the browser cannot tell). */
function audioSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => done(null);
    window.setTimeout(() => done(null), 4000);
    a.src = url;
  });
}
