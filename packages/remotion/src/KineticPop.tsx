import React, { useEffect, useMemo, useState } from "react";
import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  cancelRender,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { groupAt, groupWords, wordEnd } from "./captions";
import type { KineticPopProps, PunchBeat, SlamBeat } from "./props";

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const EMOJI_SEC = 1.2;

/** a served asset: a full URL as it is, else under assetBase (or the bundle's public folder) */
function assetUrl(base: string, p: string): string {
  if (/^(https?:|data:|blob:|file:)/.test(p)) return p;
  if (!base) return staticFile(p);
  return `${base.replace(/\/$/, "")}/${p.split("/").map(encodeURIComponent).join("/")}`;
}

/** the engine's fonts, loaded once before the first frame is taken */
function useFonts(fontFiles: Record<string, string>): void {
  const [handle] = useState(() => delayRender("Loading the fonts"));
  useEffect(() => {
    const faces = Object.entries(fontFiles).map(([family, file]) => {
      const face = new FontFace(family, `url("${staticFile(file)}")`);
      return face.load().then((f) => {
        document.fonts.add(f);
      });
    });
    Promise.all(faces)
      .then(() => continueRender(handle))
      .catch((err: unknown) => cancelRender(err));
  }, [fontFiles, handle]);
}

/** a springy 0 → 1 from time `at` (s), frame-exact */
function pop(t: number, at: number, fps: number, damping = 12, stiffness = 220): number {
  const frame = Math.round((t - at) * fps);
  if (frame < 0) return 0;
  return spring({ frame, fps, config: { damping, stiffness, mass: 0.6 } });
}

function punchScale(t: number, punches: PunchBeat[], fps: number): number {
  let s = 1;
  for (const p of punches) {
    const local = t - p.t;
    if (local < 0 || local > p.dur + 0.3) continue;
    const k =
      pop(t, p.t, fps, 14, 260) * (1 - interpolate(local, [p.dur, p.dur + 0.3], [0, 1], CLAMP));
    s = Math.max(s, 1 + (p.scale - 1) * k);
  }
  return s;
}

function slamAt(slams: SlamBeat[], t: number): { slam: SlamBeat; index: number } | null {
  for (let i = 0; i < slams.length; i++) {
    const s = slams[i] as SlamBeat;
    if (t >= s.t && t < s.t + s.dur) return { slam: s, index: i };
  }
  return null;
}

const Stroke: React.CSSProperties = {
  WebkitTextStroke: "16px #000",
  paintOrder: "stroke fill",
  textShadow: "0 10px 28px rgba(0,0,0,0.45)",
};

export const KineticPop: React.FC<KineticPopProps> = (props) => {
  const { words, beats, palette, fonts, assetBase, endCard } = props;
  useFonts(props.fontFiles);
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const t = frame / fps;
  const groups = useMemo(() => groupWords(words), [words]);
  const emphasis = useMemo(() => new Set(beats.emphasis), [beats.emphasis]);
  const slam = slamAt(beats.slams, t);
  const ending = endCard !== null && t >= endCard.t0;

  // the take: full screen, a slow push across the reel and a punch-in on each emphasis beat
  const push = interpolate(frame, [0, durationInFrames], [1, 1.04], CLAMP);
  const zoom = push * punchScale(t, beats.punches, fps);

  return (
    <AbsoluteFill style={{ backgroundColor: palette.stage, overflow: "hidden" }}>
      <AbsoluteFill style={{ transform: `scale(${zoom})`, transformOrigin: "50% 38%" }}>
        {props.video ? (
          <OffthreadVideo
            src={assetUrl(assetBase, props.video)}
            muted
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : null}
      </AbsoluteFill>

      {beats.images.map((im, i) => {
        const local = t - im.t;
        if (local < 0 || local > im.dur || ending || slam) return null;
        const k = pop(t, im.t, fps, 11, 200);
        const out = interpolate(local, [im.dur - 0.25, im.dur], [1, 0], CLAMP);
        const tilt = i % 2 === 0 ? -4 : 4;
        return (
          <AbsoluteFill key={`img${i}`} style={{ alignItems: "center", top: 300 }}>
            <div
              style={{
                width: 760,
                height: 760,
                borderRadius: 36,
                overflow: "hidden",
                border: `16px solid ${palette.iv}`,
                boxShadow: "0 30px 80px rgba(0,0,0,0.5)",
                transform: `translateY(${(1 - k) * 420}px) rotate(${tilt * k}deg) scale(${0.6 + 0.4 * k * out})`,
                opacity: out,
              }}
            >
              <Img
                src={assetUrl(assetBase, im.src)}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            </div>
          </AbsoluteFill>
        );
      })}

      {!slam && !ending ? (
        <Caption {...props} t={t} fps={fps} groups={groups} emphasis={emphasis} />
      ) : null}

      {!ending
        ? beats.emoji.map((e, i) => {
            const local = t - e.t;
            if (local < 0 || local > EMOJI_SEC || slam) return null;
            const k = pop(t, e.t, fps, 8, 240);
            const out = interpolate(local, [EMOJI_SEC - 0.2, EMOJI_SEC], [1, 0], CLAMP);
            const left = i % 2 === 0 ? 120 : 760;
            const wiggle = Math.sin(local * 9) * 12 * (1 - local / EMOJI_SEC);
            return (
              <div
                key={`emoji${i}`}
                style={{
                  position: "absolute",
                  left,
                  top: props.captionY - 300 - local * 60,
                  fontSize: 190,
                  lineHeight: 1,
                  transform: `scale(${k * out}) rotate(${wiggle + (i % 2 === 0 ? -10 : 10)}deg)`,
                  filter: "drop-shadow(0 14px 22px rgba(0,0,0,0.4))",
                }}
              >
                {e.emoji}
              </div>
            );
          })
        : null}

      {slam ? <Slam {...props} t={t} fps={fps} slam={slam.slam} index={slam.index} /> : null}

      {endCard && ending ? <EndCard {...props} t={t} fps={fps} /> : null}

      {props.progressBar ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            height: 14,
            background: "rgba(255,255,255,0.22)",
          }}
        >
          <div
            style={{
              width: `${(100 * (frame + 1)) / durationInFrames}%`,
              height: "100%",
              background: palette.gold,
              boxShadow: `0 0 18px ${palette.gold}`,
            }}
          />
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

type Local = { t: number; fps: number };

const Caption: React.FC<
  KineticPopProps & Local & { groups: ReturnType<typeof groupWords>; emphasis: Set<number> }
> = ({ words, groups, emphasis, palette, fonts, captionY, captionSize, t, fps }) => {
  const g = groupAt(groups, t);
  if (!g) return null;
  const k = pop(t, g.t0, fps, 13, 260);
  const items = [];
  for (let i = g.first; i <= g.last; i++) {
    const w = words[i];
    if (!w) continue;
    const spoken = t >= w.t;
    const next = words[i + 1];
    const active = spoken && (i === g.last || !next || t < next.t) && t < wordEnd(words, i) + 0.6;
    const emph = emphasis.has(i);
    const b = pop(t, w.t, fps, 9, 300);
    const scale = spoken ? interpolate(b, [0, 1], [0.4, 1]) * (active ? 1.08 : 1) : 0.4;
    items.push(
      <span
        key={i}
        style={{
          display: "inline-block",
          margin: "0 20px",
          fontSize: emph ? captionSize * 1.28 : captionSize,
          color: active ? palette.gold : emph ? palette.ter : palette.iv,
          opacity: spoken ? 1 : 0,
          transform: `scale(${scale}) rotate(${active ? -2 : 0}deg) translateY(${active ? -6 : 0}px)`,
          ...Stroke,
        }}
      >
        {w.w.replace(/[.,!?;:]+$/, "").toUpperCase()}
      </span>,
    );
  }
  return (
    <div
      style={{
        position: "absolute",
        left: 60,
        width: 960,
        top: captionY,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "baseline",
        fontFamily: fonts.caption,
        fontWeight: 800,
        lineHeight: 1.08,
        transform: `translateY(${(1 - k) * 50}px) scale(${0.9 + 0.1 * k})`,
      }}
    >
      {items}
    </div>
  );
};

const Slam: React.FC<KineticPopProps & Local & { slam: SlamBeat; index: number }> = ({
  slam,
  index,
  palette,
  fonts,
  t,
  fps,
}) => {
  const local = t - slam.t;
  const k = pop(t, slam.t, fps, 11, 320);
  const scale = interpolate(k, [0, 1], [2.6, 1]);
  const decay = interpolate(local, [0, 0.3], [1, 0], CLAMP);
  const shakeX = Math.sin(local * 70) * 22 * decay;
  const shakeY = Math.cos(local * 55) * 14 * decay;
  const out = interpolate(local, [slam.dur - 0.12, slam.dur], [1, 0], CLAMP);
  const flash = interpolate(local, [0, 2 / fps], [0.9, 0], CLAMP);
  const plate = index % 2 === 0 ? palette.gold : palette.ter;
  const longest = Math.max(3, ...slam.text.split(/\s+/).map((x) => x.length));
  const size = Math.max(140, Math.min(340, 1900 / longest));
  return (
    <AbsoluteFill
      style={{
        backgroundColor: plate,
        alignItems: "center",
        justifyContent: "center",
        opacity: out,
      }}
    >
      <div
        style={{
          width: 980,
          textAlign: "center",
          fontFamily: fonts.poster,
          fontSize: size,
          lineHeight: 0.95,
          color: palette.ink,
          textTransform: "uppercase",
          transform: `translate(${shakeX}px, ${shakeY}px) scale(${scale * (1 + (1 - out) * 0.1)})`,
          wordBreak: "break-word",
        }}
      >
        {slam.text}
      </div>
      <AbsoluteFill style={{ backgroundColor: "#ffffff", opacity: flash }} />
    </AbsoluteFill>
  );
};

const EndCard: React.FC<KineticPopProps & Local> = ({
  endCard,
  palette,
  fonts,
  assetBase,
  t,
  fps,
}) => {
  if (!endCard) return null;
  const slide = pop(t, endCard.t0, fps, 16, 180);
  const a = pop(t, endCard.t0 + 0.15, fps, 10, 220);
  const b = pop(t, endCard.t0 + 0.3, fps, 12, 220);
  const c = pop(t, endCard.t0 + 0.45, fps, 12, 220);
  return (
    <AbsoluteFill
      style={{
        backgroundColor: palette.stage,
        transform: `translateY(${(1 - slide) * 1920}px)`,
        alignItems: "center",
        justifyContent: "center",
        gap: 36,
        textAlign: "center",
      }}
    >
      {endCard.logo ? (
        <Img
          src={assetUrl(assetBase, endCard.logo)}
          style={{ width: 260, height: 260, objectFit: "contain", transform: `scale(${a})` }}
        />
      ) : null}
      <div
        style={{
          fontFamily: fonts.poster,
          fontSize: 150,
          lineHeight: 1,
          color: palette.gold,
          textTransform: "uppercase",
          transform: `scale(${a})`,
          maxWidth: 980,
        }}
      >
        {endCard.brand}
      </div>
      <div
        style={{
          fontFamily: fonts.caption,
          fontWeight: 800,
          fontSize: 66,
          color: palette.iv,
          maxWidth: 940,
          transform: `translateY(${(1 - b) * 60}px)`,
          opacity: b,
        }}
      >
        {endCard.line1}
        {endCard.line2 ? (
          <div style={{ fontSize: 48, fontWeight: 600, opacity: 0.8, marginTop: 16 }}>
            {endCard.line2}
          </div>
        ) : null}
      </div>
      {endCard.handle ? (
        <div
          style={{
            fontFamily: fonts.ui,
            fontWeight: 700,
            fontSize: 52,
            color: palette.ink,
            background: palette.ter,
            padding: "18px 44px",
            borderRadius: 999,
            transform: `scale(${c})`,
          }}
        >
          {endCard.handle}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
