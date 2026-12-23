"""Styles drawn by Remotion (packages/remotion, under Remotion's Free License) instead of the engine.

A preset opts in with ``"renderer": "remotion"`` and ``"remotion": {"composition": "KineticPop"}``.
The speaker stays full screen; the composition lays the kinetic captions, the punch-ins, the emoji
pops, the keyword slams, the image pops, a progress bar and the brand's end card over the take.

  composition_for()  the routing decision: which composition a style renders with, or None (engine)
  write_beats()      one Claude call reads the transcript and writes the beats (which words are
                     stressed, where the emoji, punch-ins, slams and image pops go); validated and
                     clamped, with a rule-based fallback when the call fails
  clamp()            raw beats (word indexes) → the timed beats the composition draws (pure)
  fallback_beats()   the rule-based beats: long and number words stressed, emoji from a keyword map
  sfx_cues()         the sound cues of the beats, for the worker's effects mix
  minimal_plan()     an engine-valid plan row for the version / plan tables (and the editor)
  render_reel()      props.json → `node scripts/render.mjs` → silent picture → voice + effects mix →
                     final mp4 (+ the 720p share copy and a thumbnail), like render.RenderResult
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import structlog
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from rasika_worker import media, sfx
from rasika_worker.reference import parse_json
from rasika_worker.render import RenderResult
from rasika_worker.settings import Settings

log = structlog.get_logger("rasika.worker.remotion")

#: the compositions packages/remotion registers (src/Root.tsx)
COMPOSITIONS = ("KineticPop",)
DEFAULT_COMPOSITION = "KineticPop"

#: the end card's length at the end of the take (the engine's default too)
END_CARD_SEC = 2.5
SLAM_SEC = 0.9
IMAGE_SEC = 1.8
PUNCH_SEC = 0.6
RENDER_TIMEOUT_SEC = 1800

#: a word → an emoji, for the rule-based beats (stems: "money" matches "moneys", "monetary" not)
EMOJI_MAP: dict[str, str] = {
    "money": "\U0001f4b0",
    "rich": "\U0001f4b0",
    "cash": "\U0001f4b5",
    "rupee": "\U0001f4b8",
    "dollar": "\U0001f4b5",
    "price": "\U0001f3f7️",
    "love": "❤️",
    "heart": "❤️",
    "fire": "\U0001f525",
    "hot": "\U0001f525",
    "idea": "\U0001f4a1",
    "think": "\U0001f914",
    "secret": "\U0001f92b",
    "time": "⏰",
    "fast": "⚡",
    "quick": "⚡",
    "growth": "\U0001f4c8",
    "grow": "\U0001f4c8",
    "win": "\U0001f3c6",
    "best": "\U0001f3c6",
    "goal": "\U0001f3af",
    "target": "\U0001f3af",
    "mistake": "❌",
    "wrong": "❌",
    "never": "\U0001f6ab",
    "stop": "✋",
    "right": "✅",
    "yes": "✅",
    "phone": "\U0001f4f1",
    "app": "\U0001f4f1",
    "work": "\U0001f4bc",
    "job": "\U0001f4bc",
    "business": "\U0001f4bc",
    "brain": "\U0001f9e0",
    "learn": "\U0001f9e0",
    "food": "\U0001f37d️",
    "eat": "\U0001f37d️",
    "coffee": "☕",
    "home": "\U0001f3e0",
    "house": "\U0001f3e0",
    "world": "\U0001f30d",
    "happy": "\U0001f604",
    "sad": "\U0001f622",
    "crazy": "\U0001f92f",
    "shock": "\U0001f631",
    "power": "\U0001f4aa",
    "strong": "\U0001f4aa",
    "gift": "\U0001f381",
    "jewel": "\U0001f48e",
    "gold": "\U0001f947",
    "diamond": "\U0001f48e",
    "star": "⭐",
    "music": "\U0001f3b5",
    "camera": "\U0001f4f8",
    "photo": "\U0001f4f8",
    "rocket": "\U0001f680",
    "launch": "\U0001f680",
    "ai": "\U0001f916",
    "robot": "\U0001f916",
    "watch": "\U0001f440",
    "look": "\U0001f440",
}

_STOP = (
    "the a an and or but so to of in on at for with from this that these those is are was were be "
    "been it its i you he she we they my your our their me him her them do does did have has had "
    "not no just very really actually about because which what when where who how"
)
STOP_WORDS = frozenset(_STOP.split())


# ── the routing decision ──
def composition_for(style: dict[str, Any] | None) -> str | None:
    """The Remotion composition a style renders with, or None for the engine. Read defensively:
    the fields are optional, a preset written before them has neither, and a malformed or unknown
    composition falls back to the engine (the preset carries every engine token too)."""
    if not isinstance(style, dict):
        return None
    if str(style.get("renderer") or "").strip().lower() != "remotion":
        return None
    block = style.get("remotion")
    name = block.get("composition") if isinstance(block, dict) else None
    if name is None:
        return DEFAULT_COMPOSITION
    if isinstance(name, str) and name.strip() in COMPOSITIONS:
        return name.strip()
    log.warning("remotion_unknown_composition", composition=str(name)[:60], preset=style.get("id"))
    return None


# ── the beats spec the model writes (word indexes; validated, then clamped) ──
class _Loose(BaseModel):
    model_config = ConfigDict(extra="ignore")


class EmojiIn(_Loose):
    word: int
    emoji: str = Field(min_length=1, max_length=16)


class PunchIn(_Loose):
    word: int
    scale: float = 1.18


class SlamIn(_Loose):
    word: int
    text: str = Field(min_length=1, max_length=60)


class ImageIn(_Loose):
    word: int
    image: str


class BeatsIn(_Loose):
    emphasis: list[int] = Field(default_factory=list)
    emoji: list[EmojiIn] = Field(default_factory=list)
    punches: list[PunchIn] = Field(default_factory=list)
    slams: list[SlamIn] = Field(default_factory=list)
    images: list[ImageIn] = Field(default_factory=list)


def end_card_t0(duration: float) -> float:
    return round(max(duration * 0.6, duration - END_CARD_SEC), 3)


def _clean(w: str) -> str:
    return re.sub(r"[^\w]", "", w.lower())


def _is_emoji(s: str) -> bool:
    """A short run of pictographs: no letters, digits or spaces (the model sometimes names one)."""
    s = s.strip()
    return 0 < len(s) <= 8 and not re.search(r"[\w\s]", s, re.ASCII) and not s.isascii()


def _spaced(ts: list[float], t: float, gap: float) -> bool:
    return all(abs(t - x) >= gap for x in ts)


def clamp(
    raw: BeatsIn,
    words: list[dict[str, Any]],
    duration: float,
    image_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Raw beats → the timed beats the composition draws. Every beat sits on a real word, inside
    the reel and before the end card; counts are capped by the reel's length, beats of one kind
    keep apart, nothing else pops during a slam, and each image is used once."""
    n = len(words)
    stop = end_card_t0(duration)
    images_ok = set(image_ids or [])

    def at(i: int) -> float | None:
        if not 0 <= i < n:
            return None
        t = float(words[i].get("t") or 0.0)
        return round(t, 3) if 0.1 <= t <= stop - 0.3 else None

    emphasis: list[int] = []
    for i in sorted(set(raw.emphasis)):
        if at(i) is not None and len(emphasis) < max(3, int(duration / 1.5)):
            emphasis.append(i)

    slams: list[dict[str, Any]] = []
    for s in raw.slams:  # in the writer's order of strength
        t = at(s.word)
        text = " ".join(re.sub(r"[^\w%$₹&'+-]", " ", s.text).split()[:3]).upper()[:22].strip()
        if t is None or not text or t + SLAM_SEC > stop:
            continue
        if len(slams) >= min(4, max(1, int(duration / 10))):
            break
        if _spaced([x["t"] for x in slams], t, 4.0):
            slams.append({"t": t, "dur": SLAM_SEC, "text": text, "word": s.word})
    slams.sort(key=lambda x: x["t"])

    def in_slam(t: float, pad: float = 0.0) -> bool:
        return any(x["t"] - pad <= t < x["t"] + x["dur"] + pad for x in slams)

    emoji: list[dict[str, Any]] = []
    for e in sorted(raw.emoji, key=lambda x: x.word):
        t = at(e.word)
        if t is None or not _is_emoji(e.emoji) or in_slam(t, 0.3):
            continue
        if len(emoji) >= max(2, int(duration / 4)):
            break
        if _spaced([x["t"] for x in emoji], t, 1.5):
            emoji.append({"t": t, "emoji": e.emoji.strip(), "word": e.word})

    punches: list[dict[str, Any]] = []
    for p in sorted(raw.punches, key=lambda x: x.word):
        t = at(p.word)
        if t is None or in_slam(t, 0.2):
            continue
        if len(punches) >= max(2, int(duration / 3)):
            break
        if _spaced([x["t"] for x in punches], t, 1.2):
            scale = round(min(1.35, max(1.08, float(p.scale))), 3)
            punches.append({"t": t, "scale": scale, "dur": PUNCH_SEC})

    images: list[dict[str, Any]] = []
    used: set[str] = set()
    for im in sorted(raw.images, key=lambda x: x.word):
        t = at(im.word)
        if t is None or im.image not in images_ok or im.image in used:
            continue
        dur = min(IMAGE_SEC, stop - t)
        if dur < 0.8 or any(in_slam(t + k * dur / 4, 0.2) for k in range(5)):
            continue
        if _spaced([x["t"] for x in images], t, 2.5):
            used.add(im.image)
            images.append({"t": t, "dur": round(dur, 3), "image": im.image})

    return {
        "emphasis": emphasis,
        "emoji": emoji,
        "punches": punches,
        "slams": slams,
        "images": images,
    }


def fallback_beats(
    words: list[dict[str, Any]], duration: float, image_ids: list[str] | None = None
) -> BeatsIn:
    """Rule-based beats: words with a number or of seven letters or more are stressed, a few emoji
    come from a keyword map, the strongest one or two stressed words (numbers first, then the
    longest) slam full screen, the others punch in (clamp() spaces them), and the images spread
    across the middle."""
    cleaned = [_clean(str(w.get("w") or "")) for w in words]
    stressed = [
        i
        for i, c in enumerate(cleaned)
        if c and c not in STOP_WORDS and (any(ch.isdigit() for ch in c) or len(c) >= 7)
    ]
    emoji: list[EmojiIn] = []
    for i, c in enumerate(cleaned):
        if not c:
            continue
        hit = EMOJI_MAP.get(c) or next(
            (e for k, e in EMOJI_MAP.items() if len(k) >= 4 and c.startswith(k)), None
        )
        if hit:
            emoji.append(EmojiIn(word=i, emoji=hit))
    ranked = sorted(
        stressed,
        key=lambda i: (not any(ch.isdigit() for ch in cleaned[i]), -len(cleaned[i]), i),
    )
    slams: list[SlamIn] = []
    for i in ranked[:2]:
        text = str(words[i].get("w") or "")
        nxt = cleaned[i + 1] if i + 1 < len(cleaned) else ""
        if any(ch.isdigit() for ch in cleaned[i]) and nxt and nxt not in STOP_WORDS:
            text += " " + str(words[i + 1].get("w") or "")
        slams.append(SlamIn(word=i, text=text))
    slammed = {s.word for s in slams}
    punches = [PunchIn(word=i, scale=1.2) for i in stressed if i not in slammed]
    images: list[ImageIn] = []
    ids = list(image_ids or [])
    if ids and words:
        for k, image in enumerate(ids):
            target = duration * (0.2 + 0.6 * (k + 0.5) / len(ids))
            i = min(range(len(words)), key=lambda j: abs(float(words[j].get("t") or 0) - target))
            images.append(ImageIn(word=i, image=image))
    return BeatsIn(emphasis=stressed, emoji=emoji, punches=punches, slams=slams, images=images)


BEATS_SYSTEM = """You are the motion editor of a kinetic-caption reel (the "Kinetic Pop" style). The
speaker stays full screen; big captions show two or three words at a time with the spoken word lit. You
decide the beats that make it feel alive, and nothing else. Write ONLY one JSON object:

{"emphasis": [word index, ...],
 "emoji": [{"word": index, "emoji": "one emoji"}, ...],
 "punches": [{"word": index, "scale": 1.1-1.3}, ...],
 "slams": [{"word": index, "text": "1-3 WORDS"}, ...],
 "images": [{"word": index, "image": "image id"}, ...]}

Rules:
- Indexes are the [i] numbers in the transcript. Every beat lands on the word it belongs to.
- emphasis: the words a listener should remember (numbers, names, the payoff of a sentence, strong
  verbs). About one word in six; never filler.
- emoji: a real emoji that matches the word's meaning (money, fire, a heart, a light bulb...), one every
  4-6 seconds at most. Never a word in place of an emoji.
- punches: a quick zoom into the face on a stressed word; every 2-4 seconds.
- slams: the one or two biggest moments (a number, the core claim), the keyword written big on a full
  screen plate; at least 6 seconds apart. Use the speaker's own words.
- images: only the ids listed, each once, on the word that names what it shows. Leave empty if none.
- Nothing in the last 2.5 seconds (the end card)."""


def _timed(words: list[dict[str, Any]], limit: int = 1500) -> str:
    return " ".join(
        f"[{i}]{w.get('w') or ''}@{float(w.get('t') or 0):.2f}" for i, w in enumerate(words[:limit])
    )


def write_beats(
    client: Any,
    model: str,
    words: list[dict[str, Any]],
    duration: float,
    images: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, int], str]:
    """(timed beats, token usage, "llm" | "rules"). One Claude call writes the beats; a failed
    call, unparseable JSON, an invalid spec or a spec that clamps to nothing uses the rules."""
    images = [i for i in images or [] if not i.get("logo")]
    ids = [str(i["id"]) for i in images]
    usage = {"input_tokens": 0, "output_tokens": 0}
    if client is not None and words:
        menu = (
            "\n".join(f"- {i['id']}: {i.get('label') or 'a photo'}" for i in images)
            if images
            else "(none)"
        )
        content = (
            f"Reel length: {duration:.1f} s (end card from {end_card_t0(duration):.1f} s).\n"
            f"Images you may pop in:\n{menu}\n\nTranscript ([index]word@seconds):\n{_timed(words)}"
        )
        try:
            with client.messages.stream(
                model=model,
                max_tokens=2000,
                system=BEATS_SYSTEM,
                messages=[{"role": "user", "content": content}],
            ) as stream:
                msg = stream.get_final_message()
            text = "".join(getattr(b, "text", "") for b in msg.content)
            usage = {
                "input_tokens": int(getattr(msg.usage, "input_tokens", 0) or 0),
                "output_tokens": int(getattr(msg.usage, "output_tokens", 0) or 0),
            }
            beats = clamp(BeatsIn.model_validate(parse_json(text)), words, duration, ids)
            if beats["emphasis"] or beats["slams"] or beats["punches"]:
                return beats, usage, "llm"
            log.warning("remotion_beats_empty")
        except (ValidationError, ValueError) as exc:
            log.warning("remotion_beats_invalid", error=str(exc)[:300])
        except Exception as exc:  # the call itself: network, auth, overload
            log.warning("remotion_beats_call_failed", error=str(exc)[:300])
    return clamp(fallback_beats(words, duration, ids), words, duration, ids), usage, "rules"


# ── sound ──
def sfx_cues(beats: dict[str, Any], duration: float, end_card: bool = True) -> list[dict[str, Any]]:
    """The effects the worker mixes under the voice: a pop on each emoji and image, a soft whoosh
    into each punch-in, a whoosh and an impact on each slam, a whoosh into the end card."""
    cues: list[dict[str, Any]] = []
    for e in beats.get("emoji") or []:
        cues.append({"t": e["t"], "type": "pop", "gain": 0.55})
    for p in beats.get("punches") or []:
        cues.append({"t": max(0.0, p["t"] - 0.06), "type": "whoosh", "dur": 0.25, "gain": 0.3})
    for s in beats.get("slams") or []:
        cues.append({"t": max(0.0, s["t"] - 0.15), "type": "whoosh", "dur": 0.35, "gain": 0.5})
        cues.append({"t": s["t"], "type": "impact", "gain": 0.8})
    for im in beats.get("images") or []:
        cues.append({"t": im["t"], "type": "pop", "gain": 0.5})
    if end_card:
        t0 = end_card_t0(duration)
        cues.append({"t": max(0.0, t0 - 0.1), "type": "whoosh", "dur": 0.45, "gain": 0.5})
        cues.append({"t": t0 + 0.2, "type": "pop", "gain": 0.5})
    return sorted(({**c, "t": round(float(c["t"]), 3)} for c in cues), key=lambda c: c["t"])


# ── props ──
def font_files(fonts_dir: Path, families: list[str]) -> dict[str, str]:
    """Family → a file in the engine's fonts folder (the Remotion bundle's public folder): the bold
    cut when there is one ("Poppins" → Poppins-Bold.ttf), else the plain or variable file."""
    files = sorted(p.name for p in fonts_dir.glob("*.ttf")) if fonts_dir.exists() else []
    out: dict[str, str] = {}
    for fam in families:
        key = fam.replace(" ", "").lower()
        hits = [f for f in files if f.lower().split("-")[0].split(".")[0] == key]
        pick = next(
            (
                f
                for pref in ("-bold.", "-extrabold.", ".", "-regular.")
                for f in hits
                if pref in f.lower()
            ),
            hits[0] if hits else None,
        )
        if pick:
            out[fam] = pick
    return out


def end_card(
    brand: dict[str, Any], duration: float, logo: str | None = None
) -> dict[str, Any] | None:
    """The brand's end card, as the engine's attach_logo writes it; none without a brand name."""
    name = str(brand.get("name") or "").strip()
    if not name:
        return None
    line1 = str(brand.get("endLine") or brand.get("cta") or "").strip() or "Follow for more"
    return {
        "t0": end_card_t0(duration),
        "brand": name[:40],
        "line1": line1[:60],
        "line2": (str(brand.get("line2") or "").strip()[:60] or None),
        "handle": (str(brand.get("handle") or "").strip()[:40] or None),
        "logo": logo,
    }


def build_props(
    style: dict[str, Any],
    words: list[dict[str, Any]],
    duration: float,
    beats: dict[str, Any],
    fonts_dir: Path,
    video: str | None,
    images: dict[str, str] | None = None,
    card: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """The composition's input props (packages/remotion/src/props.ts). `video` and the `images`
    values are paths under the folder render.mjs serves."""
    fonts = dict(style.get("fonts") or {})
    caption = str(fonts.get("caption") or "Poppins")
    poster = str(fonts.get("poster") or "Anton")
    ui = str(fonts.get("ui") or "Inter")
    images = images or {}
    return {
        "durationSec": round(duration, 3),
        "video": video,
        "assetBase": "",
        "words": [
            {"w": str(w.get("w") or ""), "t": float(w.get("t") or 0.0)}
            | ({"end": float(w["end"])} if w.get("end") is not None else {})
            for w in words
        ],
        "beats": {
            "emphasis": list(beats.get("emphasis") or []),
            "emoji": [{"t": e["t"], "emoji": e["emoji"]} for e in beats.get("emoji") or []],
            "punches": list(beats.get("punches") or []),
            "slams": [
                {"t": s["t"], "dur": s["dur"], "text": s["text"]} for s in beats.get("slams") or []
            ],
            "images": [
                {"t": i["t"], "dur": i["dur"], "src": images[i["image"]]}
                for i in beats.get("images") or []
                if i["image"] in images
            ],
        },
        "palette": dict(style["palette"]),
        "fonts": {"caption": caption, "poster": poster, "ui": ui},
        "fontFiles": font_files(fonts_dir, list(dict.fromkeys([caption, poster, ui]))),
        "captionY": 1340,
        "captionSize": int(min(130, max(60, int(style.get("captionSize") or 104)))),
        "endCard": card,
        "progressBar": True,
    }


def minimal_plan(
    style: dict[str, Any],
    words: list[dict[str, Any]],
    duration: float,
    language: str,
    beats: dict[str, Any],
    card: dict[str, Any] | None,
    logo_id: str | None = None,
) -> dict[str, Any]:
    """An engine-valid plan for the version / plan tables: the take full screen, captions with the
    stressed words as accents, the beats' sound cues and the end card. Remotion draws the reel;
    this keeps the plan history, the editor and a re-render by the engine working."""
    accent = list(
        dict.fromkeys(
            _clean(str(words[i].get("w") or ""))
            for i in beats.get("emphasis") or []
            if i < len(words)
        )
    )
    plan: dict[str, Any] = {
        "version": 1,
        "meta": {
            "durationSec": round(duration, 2),
            "fps": 30,
            "width": 1080,
            "height": 1920,
            "language": language if len(language) >= 2 else "en",
        },
        "style": style,
        "subject": {
            "faceBox": {"x": 290, "y": 360, "w": 500, "h": 620},
            "freeZone": {"x": 60, "y": 140, "w": 960, "h": 300},
        },
        "videoModes": [{"t": 0, "mode": "full"}],
        "captions": {
            "enabled": True,
            "y": 1340,
            "gold": [],
            "accent": [a for a in accent if a][:40],
        },
        "elements": [],
        "sfx": {
            "auto": False,
            "intensity": 0.8,
            "extra": sfx_cues(beats, duration, card is not None),
        },
    }
    if card:
        ec: dict[str, Any] = {"brand": card["brand"], "line1": card["line1"], "t0": card["t0"]}
        if card.get("line2"):
            ec["line2"] = card["line2"]
        if card.get("handle"):
            ec["handle"] = card["handle"]
        if logo_id:
            ec["logoImageId"] = logo_id
        plan["endCard"] = ec
    return plan


# ── the render ──
def _bundle(settings: Settings) -> Path:
    return settings.remotion_bundle or (settings.remotion_dir / "dist" / "bundle")


def prepare_take(ffmpeg: str, src: Path, dest: Path, preview: bool) -> Path:
    """The take as a 9:16, 30 fps, silent H.264 (cropped like the engine's frames): the composition
    then seeks a plain, constant-frame-rate file whatever the phone recorded."""
    vf = media.VF_FIT if not preview else f"{media.VF_FIT},scale=540:960"
    media.run(
        [ffmpeg, "-v", "error", "-y", "-i", str(src), "-vf", vf, "-an", "-c:v", "libx264",
         "-preset", "veryfast", "-crf", "16" if not preview else "22", "-pix_fmt", "yuv420p",
         "-g", "15", str(dest)]
    )  # fmt: skip
    return dest


def render_cmd(
    settings: Settings,
    props_file: Path,
    assets: Path,
    out: Path,
    composition: str = DEFAULT_COMPOSITION,
    preview: bool = False,
) -> list[str]:
    cmd = [
        settings.node_bin,
        str(settings.remotion_dir / "scripts" / "render.mjs"),
        "--props",
        str(props_file),
        "--assets",
        str(assets),
        "--out",
        str(out),
        "--bundle",
        str(_bundle(settings)),
        "--composition",
        composition,
        "--scale",
        "0.5" if preview else "1",
    ]
    if settings.remotion_browser:
        cmd += ["--browser", settings.remotion_browser]
    if settings.remotion_concurrency:
        cmd += ["--concurrency", str(settings.remotion_concurrency)]
    return cmd


def run_render(
    cmd: list[str], cwd: Path, on_progress: Callable[[float], None] | None = None
) -> None:
    """Run render.mjs, passing its JSON progress lines on; its stderr ends any error raised."""
    if not (cwd / "scripts" / "render.mjs").exists():
        raise RuntimeError(f"Remotion is not installed on this worker ({cwd})")
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.stdout is not None
    t0 = time.monotonic()
    for line in proc.stdout:
        if time.monotonic() - t0 > RENDER_TIMEOUT_SEC:
            proc.kill()
            raise RuntimeError("the Remotion render timed out")
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if on_progress and isinstance(msg, dict) and "progress" in msg:
            on_progress(float(msg["progress"]))
    _, err = proc.communicate(timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(f"Remotion render failed ({proc.returncode}): {(err or '')[-800:]}")


def render_reel(
    settings: Settings,
    rdir: Path,
    src: Path,
    voice: Path | None,
    props: dict[str, Any],
    cues: list[dict[str, Any]],
    *,
    composition: str = DEFAULT_COMPOSITION,
    kit: str = "pop",
    preview: bool = False,
    derivatives: bool = True,
    studio_sound: bool = False,
    music: Path | None = None,
    on_progress: Callable[[float, str], None] | None = None,
) -> RenderResult:
    """Draw the reel with Remotion and finish it like render.render does: the silent picture, the
    effects under the voice (mixed and levelled by media.mix), muxed into the final mp4; for a final
    render also the 720p share copy and a thumbnail. Preview = 540×960. `rdir` is the folder
    render.mjs serves: the props' `video` and image paths are relative to it."""
    report = on_progress or (lambda p, m: None)
    timings: dict[str, float] = {}
    t_all = time.time()
    rdir.mkdir(parents=True, exist_ok=True)
    tag = "preview" if preview else "final"
    take = rdir / f"take_{tag}.mp4"
    t0 = time.time()
    prepare_take(settings.ffmpeg_bin, src, take, preview)
    timings["take_sec"] = round(time.time() - t0, 2)
    props = {**props, "video": take.name}
    props_file = rdir / f"props_{tag}.json"
    props_file.write_text(json.dumps(props, ensure_ascii=False), encoding="utf-8")

    picture = rdir / f"picture_{tag}.mp4"
    t0 = time.time()
    run_render(
        render_cmd(settings, props_file, rdir, picture, composition, preview),
        settings.remotion_dir,
        lambda p: report(p, f"Drawing the reel… {int(p * 100)}%"),
    )
    timings["remotion_render_sec"] = round(time.time() - t0, 2)

    t0 = time.time()
    final = rdir / ("preview_540.mp4" if preview else "final_1080.mp4")
    duration = float(props["durationSec"])
    if voice and voice.exists():
        fx: Path | None = None
        if cues:
            fx = rdir / f"sfx_{tag}.wav"
            sfx.write(
                str(fx),
                sfx.build({"duration": duration, "kit": kit, "cues": cues, "voice": str(voice)}),
            )
        mix = rdir / f"mix_{tag}.wav"
        media.mix(settings.ffmpeg_bin, voice, fx, mix, music=music, studio=studio_sound)
        media.mux(settings.ffmpeg_bin, picture, mix, final)
    else:
        shutil.copy(picture, final)
    timings["audio_sec"] = round(time.time() - t0, 2)

    share: Path | None = None
    thumb: Path | None = None
    if not preview and derivatives:
        share = rdir / "share_720.mp4"
        media.downscale(settings.ffmpeg_bin, final, share)
        thumb = rdir / "thumb.jpg"
        media.still(settings.ffmpeg_bin, final, thumbnail_time(props), thumb)
    take.unlink(missing_ok=True)
    timings["total_render_sec"] = round(time.time() - t_all, 2)
    return RenderResult(picture, final, share, thumb, {"cues": cues}, timings, 1)


def thumbnail_time(props: dict[str, Any]) -> float:
    """Mid-slam if the reel has one (the most striking frame), else 40 % in."""
    slams = (props.get("beats") or {}).get("slams") or []
    d = float(props["durationSec"])
    if slams:
        return round(min(d - 0.1, float(slams[0]["t"]) + 0.35), 2)
    return round(d * 0.4, 2)
