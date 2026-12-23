"""AI Studio Shoot (the scene-shift method): one raw talking clip of up to 45 s becomes the same
person saying the same words in a new place, outfit and studio light every few seconds, two or
three camera angles per place, made in ONE Happy Wan reference-to-video generation on Higgsfield
(always 480p, 9:16) and laid back under the person's real voice.

    phrases  the transcript split at the pauses between words (cuts land between words)
    plan     one Claude call (prompts/sceneshift.md) plans the worlds and shots on those phrases;
             a fixed rotation of worlds when it can't. The worker writes the prompt itself (the
             "one prompt for the whole clip" formula) with the exact words from the transcript:
             the script is locked, the model never writes it
    shoot    the clip (performance and timing), a sharp face still (identity), the voice and the
             product photos are uploaded and one generation is run; one automatic retry at most
    assemble the 480p result scaled to 1080×1920, fitted to the source's exact frame count, the
             ORIGINAL voice muxed underneath (levelled like every reel); the model's audio is dropped

Cost: (reference seconds + output seconds) × $0.05 at 480p, so a 45 s clip is about $4.50 a try.
"""

from __future__ import annotations

import base64
import math
import re
import time
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import structlog
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from rasika_worker import media
from rasika_worker.imagegen import API, Higgsfield
from rasika_worker.reference import parse_json

log = structlog.get_logger("rasika.worker.sceneshift")

HERE = Path(__file__).resolve().parent
PROMPT = HERE.parents[0] / "prompts" / "sceneshift.md"

MAX_SEC = 45.0  # the model's ceiling for one generation (and the reference video's total)
MIN_SEC = 2.0
REF_PATH = "alibaba/happy-wan/reference-to-video"
RESOLUTION = "480p"  # always: the product's price is set at 480p
ASPECT = "9:16"
MODE = "omni_reference"
USD_PER_SEC = 0.05  # (reference video seconds + output seconds) at 480p
MAX_PRODUCTS = 6
MAX_WORLDS = 9
MIN_WORLD = 2.0  # the model's minimum, and the skill's "never under 2 seconds"
MIN_SHOT = 0.6
MAX_SHOTS = 3
PROMPT_CAP = 6000  # the API takes 25 000; a long prompt gets shots skipped
POLL_TIMEOUT = 20 * 60.0
POLL_EVERY = 10.0
OUT_W, OUT_H, OUT_FPS = 1080, 1920, 30

# the stage of a phrase split (analyze.py): a phrase lasts 1.8 to 4.5 s
PHRASE_MIN, PHRASE_MAX = 1.8, 4.5
_END_PUNCT = re.compile(r"[.!?।,;:]$")


class ShootError(RuntimeError):
    """The generation could not be made; the message is for the user."""


# ── phrases ──
@dataclass
class Phrase:
    i: int
    start: float
    end: float
    text: str


def _words(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for w in words:
        text = str(w.get("w") or w.get("word") or "").strip()
        if not text:
            continue
        t = float(w.get("t") or 0.0)
        out.append({"w": text, "t": t, "end": max(t, float(w.get("end") or t))})
    return sorted(out, key=lambda w: w["t"])


def gaps(words: list[dict[str, Any]]) -> list[tuple[float, float]]:
    """(time, score) of every gap between two words: its middle, and how good a cut it is (the
    silence's length, a little more after a full stop or a comma)."""
    ws = _words(words)
    out = []
    for a, b in zip(ws, ws[1:], strict=False):
        mid = (a["end"] + b["t"]) / 2
        score = max(0.0, b["t"] - a["end"]) + (0.15 if _END_PUNCT.search(a["w"]) else 0.0)
        out.append((round(mid, 2), score))
    return out


def phrases(
    words: list[dict[str, Any]], duration: float, lo: float = PHRASE_MIN, hi: float = PHRASE_MAX
) -> list[Phrase]:
    """The speech split at natural pauses (analyze.py's split, on the transcript's word times
    instead of the audio's energy): each cut is the best gap 1.8 to 4.5 s after the last one, so
    every cut lands between words. No words at all: even slices of at most 4.5 s."""
    duration = round(float(duration), 2)
    cand = gaps(words)
    cuts = [0.0]
    t = 0.0
    while duration - t > hi:
        window = [g for g in cand if t + lo <= g[0] <= t + hi]
        if window:
            best = max(window, key=lambda g: (g[1], -g[0]))[0]
        else:  # one long run of words: the next gap, or an even slice when there is none
            later = [g[0] for g in cand if g[0] > t + hi]
            best = later[0] if later and later[0] < duration - 1.2 else round(t + hi, 2)
        cuts.append(best)
        t = best
    if duration - cuts[-1] < 1.2 and len(cuts) > 1:
        cuts.pop()
    cuts.append(duration)
    pairs = list(zip(cuts, cuts[1:], strict=False))
    return [
        Phrase(i, round(s, 2), round(e, 2), said(words, s, e, last=i == len(pairs) - 1))
        for i, (s, e) in enumerate(pairs)
    ]


def said(words: list[dict[str, Any]], start: float, end: float, last: bool = False) -> str:
    """The exact words spoken between two times (a word belongs where its middle falls), as
    transcribed: never rewritten. Double quotes become single ones so the prompt stays readable."""
    ws = _words(words)
    picked = [
        w["w"]
        for w in ws
        if start <= (w["t"] + w["end"]) / 2 < end or (last and (w["t"] + w["end"]) / 2 >= end)
    ]
    return " ".join(picked).replace('"', "'")


# ── the plan ──
class Shot(BaseModel):
    model_config = ConfigDict(extra="ignore")
    start: float
    end: float
    camera: str = Field(min_length=2)
    action: str = ""


class World(BaseModel):
    model_config = ConfigDict(extra="ignore")
    first_phrase: int = Field(ge=0)
    last_phrase: int = Field(ge=0)
    place: str = Field(min_length=3)
    outfit: str = ""
    light: str = ""
    product: str = ""
    shots: list[Shot] = Field(default_factory=list)
    # set by clamp(): the world's times on the clip
    start: float = 0.0
    end: float = 0.0


class ShootPlan(BaseModel):
    model_config = ConfigDict(extra="ignore")
    person: str = ""
    person_kind: Literal["man", "woman", "person"] = "person"
    speech_language: str = ""
    look: str = ""
    gestures: Literal["keep", "new"] = "keep"
    worlds: list[World] = Field(min_length=1)


def _cap(s: str, n: int) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def _snap(t: float, points: list[float]) -> float:
    return min(points, key=lambda p: abs(p - t)) if points else t


def clamp(
    plan: ShootPlan, phr: list[Phrase], duration: float, words: list[dict[str, Any]]
) -> ShootPlan:
    """The model's plan made safe: worlds on phrase boundaries covering the clip in order with no
    gaps (0 to the end), none under 2 s, at most MAX_WORLDS; inside each, 1 to 3 touching shots
    with every cut snapped to a gap between words and none under MIN_SHOT; text fields short."""
    last = len(phr) - 1
    ws = sorted(plan.worlds, key=lambda w: (w.first_phrase, w.last_phrase))
    fixed: list[World] = []
    nxt = 0
    for w in ws:
        if nxt > last:
            break
        end_i = max(nxt, min(last, w.last_phrase))
        fixed.append(w.model_copy(update={"first_phrase": nxt, "last_phrase": end_i}))
        nxt = end_i + 1
    if nxt <= last:  # the model stopped early: the last world runs to the end
        fixed[-1] = fixed[-1].model_copy(update={"last_phrase": last})
    for w in fixed:
        w.start, w.end = phr[w.first_phrase].start, phr[w.last_phrase].end

    # a world under 2 s joins its shorter neighbour; too many worlds: the shortest pair joins
    def join(i: int, j: int) -> None:
        a, b = fixed[min(i, j)], fixed[max(i, j)]
        a.last_phrase, a.end = b.last_phrase, b.end
        a.shots = a.shots + b.shots
        del fixed[max(i, j)]

    while len(fixed) > 1:
        short = [i for i, w in enumerate(fixed) if w.end - w.start < MIN_WORLD]
        if short:
            i = short[0]
        elif len(fixed) > MAX_WORLDS:
            i = min(range(len(fixed)), key=lambda k: fixed[k].end - fixed[k].start)
        else:
            break
        if i == 0:
            j = 1
        elif i == len(fixed) - 1:
            j = i - 1
        else:
            j = (
                i - 1
                if fixed[i - 1].end - fixed[i - 1].start <= fixed[i + 1].end - fixed[i + 1].start
                else i + 1
            )
        join(i, j)
    fixed[0].start = 0.0
    fixed[-1].end = round(duration, 2)

    cut_points = [g[0] for g in gaps(words)]
    for w in fixed:
        w.place = _cap(w.place, 160)
        w.outfit = _cap(w.outfit, 120)
        w.light = _cap(w.light, 100)
        w.product = _cap(w.product, 140)
        inner = [p for p in cut_points if w.start + MIN_SHOT <= p <= w.end - MIN_SHOT]
        shots = sorted(w.shots, key=lambda s: s.start)[:MAX_SHOTS] or [
            Shot(start=w.start, end=w.end, camera="close shot at eye level, looking into the lens")
        ]
        bounds = [w.start]
        for s in shots[1:]:
            t = min(max(s.start, w.start), w.end)
            t = _snap(t, inner) if inner else t
            if t - bounds[-1] >= MIN_SHOT and w.end - t >= MIN_SHOT:
                bounds.append(t)
            else:
                bounds.append(-1.0)  # dropped below
        kept = [(s, b) for s, b in zip(shots, bounds, strict=False) if b >= 0]
        w.shots = [
            Shot(
                start=round(b, 2),
                end=round(kept[k + 1][1] if k + 1 < len(kept) else w.end, 2),
                camera=_cap(s.camera, 120),
                action=_cap(s.action, 120),
            )
            for k, (s, b) in enumerate(kept)
        ]
        w.start, w.end = round(w.start, 2), round(w.end, 2)
    return plan.model_copy(
        update={
            "worlds": fixed,
            "person": _cap(plan.person, 240),
            "speech_language": _cap(plan.speech_language, 40),
            "look": _cap(plan.look, 240),
        }
    )


# a fixed rotation (references/worlds.md) when the planner can't be reached; the first is the
# most surprising, the last a close, calm place for the call to action
FALLBACK_WORLDS: list[tuple[str, str, str]] = [
    ("The stage of a huge tech keynote, a giant LED wall with nothing readable, haze", "a dark knit and dark trousers", "blue beams of light, a warm spotlight from above"),
    ("A classic Indian haveli courtyard, carved arches, marigold garlands", "an embroidered kurta in ivory and saffron", "late afternoon sun through jali screens"),
    ("A rooftop at sunset, a city skyline behind", "a linen shirt", "golden backlight, orange and teal"),
    ("A library with a rolling ladder and green desk lamps", "a tweed jacket", "warm pools of lamp light, brown and green"),
    ("A late-night diner booth, soft neon outside the window", "a bomber jacket", "pink and cyan neon"),
    ("An art gallery with white walls and one large abstract canvas", "a black turtleneck", "even skylight, white with one colour"),
    ("A seamless white photo studio", "a long black overcoat over a cream scarf", "one large soft light from the front left"),
]  # fmt: skip
FALLBACK_PRODUCT_WORLDS: list[tuple[str, str, str, str]] = [
    ("A bright seamless studio, a white plinth beside them", "a crisp white shirt", "large soft key light, clean white and blush", "the product on the plinth, lit like an advert"),
    ("A warm boutique with wooden shelves and soft spotlights", "a rich jewel-toned outfit", "warm spotlights, jewel tones", "the product held up to the camera"),
    ("A sunlit home corner with plants and a wooden table", "a relaxed cotton outfit", "soft morning window light, green and cream", "the product on the table in sharp foreground"),
    ("A festive courtyard with marigolds and fairy lights at dusk", "a festive outfit in gold and red", "golden string lights, warm dusk", "the product beside them on a carved stool"),
    ("A clean marble counter in a modern studio", "a smart blazer", "cool soft light, white and grey", "the product on the counter beside them"),
]  # fmt: skip


def fallback_plan(
    phr: list[Phrase], duration: float, words: list[dict[str, Any]], products: int = 0
) -> ShootPlan:
    """Worlds of 3 to 6 s on the phrase boundaries from a fixed rotation, each a wide shot of at
    most 2.2 s and then a close shot (the last world ends close)."""
    groups: list[tuple[int, int]] = []
    i = 0
    while i < len(phr):
        j = i
        while j + 1 < len(phr) and phr[j].end - phr[i].start < 3.0:
            j += 1
        groups.append((i, j))
        i = j + 1
    worlds = []
    for k, (a, b) in enumerate(groups):
        s, e = phr[a].start, phr[b].end
        cut = s + min(2.2, (e - s) * 0.45)
        if products:
            place, outfit, light, product = FALLBACK_PRODUCT_WORLDS[
                k % len(FALLBACK_PRODUCT_WORLDS)
            ]
        else:
            place, outfit, light = FALLBACK_WORLDS[k % len(FALLBACK_WORLDS)]
            product = ""
        last = k == len(groups) - 1
        if last and not products:
            place, outfit, light = FALLBACK_WORLDS[-1]
        worlds.append(
            World(
                first_phrase=a,
                last_phrase=b,
                place=place,
                outfit=outfit,
                light=light,
                product=product,
                shots=[
                    Shot(start=s, end=cut, camera="wide shot that shows the whole place"),
                    Shot(start=cut, end=e, camera="close shot at eye level, looking into the lens"),
                ],
            )
        )
    plan = ShootPlan(
        look="Premium commercial look: 35mm lens, shallow depth of field, soft film grain.",
        worlds=worlds,
    )
    return clamp(plan, phr, duration, words)


def _jpeg(path: Path) -> dict[str, Any]:
    return {
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": "image/jpeg",
            "data": base64.b64encode(path.read_bytes()).decode(),
        },
    }


def system_prompt() -> str:
    return PROMPT.read_text(encoding="utf-8").replace("__MAX_WORLDS__", str(MAX_WORLDS))


def plan_content(
    phr: list[Phrase],
    duration: float,
    frames: list[Path],
    products: list[tuple[str, Path | None]],
    voice_note: str,
    business: str,
) -> list[dict[str, Any]]:
    """What the planner sees: the stills, the product photos, then the facts in one text block."""
    content: list[dict[str, Any]] = []
    shown = [f for f in frames if f.exists()]
    for i, f in enumerate(shown):
        content.append({"type": "text", "text": f"Still {i + 1} of {len(shown)} of the clip:"})
        content.append(_jpeg(f))
    listing = []
    for i, (label, thumb) in enumerate(products):
        listing.append(f"{i + 1}. {label or '(no label)'}")
        if thumb and thumb.exists():
            content.append(
                {"type": "text", "text": f"Product photo {i + 1}: {label or '(no label)'}"}
            )
            content.append(_jpeg(thumb))
    lines = "\n".join(
        f"{p.i}. {p.start:.2f}-{p.end:.2f}s: {p.text or '(no words heard)'}" for p in phr
    )
    content.append(
        {
            "type": "text",
            "text": (
                f"## Clip length\n\n{duration:.2f} s\n\n"
                + (f"## The business\n\n{business}\n\n" if business else "")
                + (
                    "## The creator's voice notes (what they want; follow them)\n\n"
                    f"{voice_note.strip()[:3000]}\n\n"
                    if voice_note.strip()
                    else ""
                )
                + (
                    "## Product photos (build the worlds around this product)\n\n"
                    + "\n".join(listing)
                    + "\n\n"
                    if listing
                    else '## Product photos\n\nNone. Every `product` field is "".\n\n'
                )
                + f"## Phrases (number. start-end: exact words)\n\n{lines}"
            ),
        }
    )
    return content


def write_plan(
    client: Any,
    model: str,
    phr: list[Phrase],
    duration: float,
    words: list[dict[str, Any]],
    frames: list[Path],
    products: list[tuple[str, Path | None]],
    voice_note: str = "",
    business: str = "",
) -> tuple[ShootPlan, dict[str, int], str]:
    """(plan, token usage, "model" | "fallback"): one Claude call, validated and clamped; the
    fixed rotation when there is no client or the answer can't be used."""
    usage = {"input_tokens": 0, "output_tokens": 0}
    if client is not None:
        try:
            with client.messages.stream(
                model=model,
                max_tokens=6000,
                system=system_prompt(),
                messages=[
                    {
                        "role": "user",
                        "content": plan_content(
                            phr, duration, frames, products, voice_note, business
                        ),
                    }
                ],
            ) as stream:
                msg = stream.get_final_message()
            usage = {
                "input_tokens": int(getattr(msg.usage, "input_tokens", 0) or 0),
                "output_tokens": int(getattr(msg.usage, "output_tokens", 0) or 0),
            }
            text = "".join(getattr(b, "text", "") for b in msg.content)
            plan = ShootPlan.model_validate(parse_json(text))
            if not products:
                for w in plan.worlds:
                    w.product = ""
            return clamp(plan, phr, duration, words), usage, "model"
        except (ValidationError, ValueError) as exc:
            log.warning("shoot_plan_invalid", error=str(exc)[:400])
        except Exception as exc:  # the API is down or refused: the rotation still makes a reel
            log.warning("shoot_plan_failed", error=str(exc)[:400])
    return fallback_plan(phr, duration, words, len(products)), usage, "fallback"


# ── the prompt (references/prompts.md section 6) ──
def gen_seconds(duration: float) -> int:
    """The generation's length: the clip's, up to the next whole second (a shorter one would
    freeze the last frame while the person still talks), held to the model's 2 to 45 s."""
    return int(max(MIN_SEC, min(MAX_SEC, math.ceil(round(duration, 2) - 0.05))))


def _num(t: float) -> str:
    return f"{t:.1f}"


def _sentence(s: str) -> str:
    """A planner fragment as a sentence: capital first letter, one full stop."""
    s = s.strip().rstrip(".")
    return f"{s[:1].upper()}{s[1:]}." if s else ""


def build_prompt(
    plan: ShootPlan,
    words: list[dict[str, Any]],
    duration: float,
    product_labels: list[str],
    compact: bool = False,
) -> str:
    """The one prompt for the whole clip: header, the role of every attached file in order, one
    line per shot with the script under each world in the exact transcribed words, sound, rules."""
    n = gen_seconds(duration)
    kind = plan.person_kind
    he, his = {"man": ("He", "his"), "woman": ("She", "her")}.get(kind, ("They", "their"))
    speaks = "speak" if he == "They" else "speaks"
    one = {"man": "One man", "woman": "One woman"}.get(kind, "One person")
    look = (
        plan.look or "Premium commercial look: 35mm lens, shallow depth of field, soft film grain."
    )
    k = len(plan.worlds)
    out = [
        f"{n}-second clip, 9:16 vertical, photoreal live action. {look} {one}, {k} "
        f"location{'s' if k != 1 else ''}, hard cuts only.",
        "",
    ]
    gest = (
        " and the hand gestures"
        if plan.gestures == "keep"
        else "; the body actions are new, as written in each shot, and the mouth always follows the reference"
    )
    refs = (
        "References: the video gives the lip movement, facial expressions, head movement and "
        f"timing of every word{gest}. The first image is this person's face and identity"
        + (f": {plan.person}." if plan.person else ".")
    )
    labels = [lb.strip() for lb in product_labels]
    if labels:
        named = ", ".join(f'"{lb}"' for lb in labels if lb)
        refs += (
            (f" The next {len(labels)} images are" if len(labels) > 1 else " The next image is")
            + " the product"
            + (f" ({named})" if named else "")
            + ": show this exact product, with the same shape, colours, label and packaging, "
            "wherever a shot names it."
        )
    lang = f", in {plan.speech_language}" if plan.speech_language else ""
    refs += (
        f" The audio is the voice. {he} {speaks} the script below word for word in {his} own "
        f"voice{lang}. Do not change, translate, add or drop any word."
    )
    out += [refs, "", "Shots and script:"]
    for wi, w in enumerate(plan.worlds):
        short = re.sub(r"^(a|an|the)\s+", "", w.place.split(",")[0].strip(), flags=re.I)
        for si, s in enumerate(w.shots):
            end = n if (wi == k - 1 and si == len(w.shots) - 1) else s.end
            span = f"{_num(s.start)}-{_num(end)}s: "
            action = "" if compact or not s.action else f", {s.action.rstrip('.')}"
            camera = _sentence(s.camera).rstrip(".")
            if si == 0:
                extra = f", {w.outfit.rstrip('.')}" if w.outfit else ""
                light = "" if compact or not w.light else f" {_sentence(w.light)}"
                prod = f" {_sentence(w.product)}" if w.product else ""
                out.append(f"{span}{_sentence(w.place)}{light}{prod} {camera}{extra}{action}.")
            else:
                out.append(f"{span}Same {short}. {camera}{action}.")
        line = said(words, w.start, w.end, last=wi == k - 1)
        end = n if wi == k - 1 else w.end
        if line:
            out.append(f'{he} {speaks} ({_num(w.start)}-{_num(end)}s): "{line}"')
    rule_logo = "no on-screen text, captions, logos or watermark"
    if labels:
        rule_logo = "no on-screen text, captions or watermark, and no logos except those printed on the product itself"
    out += [
        "",
        "Sound: only the voice from the audio reference, speaking the script above. No music, no "
        "added sound effects.",
        f"Rules: the same face in every shot; mouth moves only on the scripted words; natural "
        f"hands with five fingers; {rule_logo}; the last shot ends at {n}s.",
    ]
    text = "\n".join(out)
    if len(text) > PROMPT_CAP and not compact:
        return build_prompt(plan, words, duration, product_labels, compact=True)
    return text[:PROMPT_CAP]


def request_body(
    prompt: str,
    duration: float,
    video_url: str,
    face_url: str,
    voice_url: str,
    product_urls: list[str],
) -> dict[str, Any]:
    """The reference-to-video request, in the order the prompt names the files: the clip (the
    performance), the face still then the products (images), the voice (audio). 480p, 9:16, and
    no generated audio: the real voice goes back on afterwards."""
    return {
        "prompt": prompt[:PROMPT_CAP],
        "video_urls": [video_url],
        "image_urls": [face_url, *product_urls[:MAX_PRODUCTS]],
        "audio_urls": [voice_url],
        "duration": gen_seconds(duration),
        "resolution": RESOLUTION,
        "aspect_ratio": ASPECT,
        "generate_audio": False,
        "mode": MODE,
    }


def cost_usd(duration: float) -> float:
    """What one try costs: the reference video's seconds plus the output's, at $0.05 each."""
    return round((min(MAX_SEC, duration) + gen_seconds(duration)) * USD_PER_SEC, 2)


# ── the references ──
@dataclass
class Refs:
    video: Path
    face: Path
    voice: Path
    products: list[Path]


def face_crop(box: tuple[int, int, int, int], fw: int, fh: int) -> tuple[int, int, int, int]:
    """Head and shoulders around a face box (x, y, w, h), 4:5, inside the frame: the identity
    reference wants the face large, not the room."""
    x, y, w, h = box
    cw = min(fw, int(w * 2.6))
    ch = min(fh, int(cw * 1.25))
    cw = min(cw, int(ch / 1.25)) if ch < cw * 1.25 else cw
    cx, cy = x + w / 2, y + h / 2 + h * 0.3
    left = int(min(max(0, cx - cw / 2), fw - cw))
    top = int(min(max(0, cy - ch / 2), fh - ch))
    return left, top, cw - cw % 2, ch - ch % 2


def pick_face(candidates: list[tuple[Path, tuple[int, int, int, int] | None, float]]) -> int:
    """The best frame for the face still: (frame, face box or None, sharpness of the face) each;
    the largest sharp frontal face wins (the detector only finds frontal faces). Sharpness is
    capped, so a big face isn't beaten by a tiny crisp one. -1 when no frame has a face."""
    best, score = -1, 0.0
    for i, (_, box, sharp) in enumerate(candidates):
        if not box:
            continue
        s = box[2] * box[3] * min(sharp, 400.0)
        if s > score:
            best, score = i, s
    return best


def face_still(ffmpeg: str, src: Path, duration: float, folder: Path, n: int = 8) -> Path:
    """The sharpest, largest frontal face among n frames of the clip, cropped to head and
    shoulders; the middle frame whole when no face is found (or OpenCV is missing)."""
    folder.mkdir(parents=True, exist_ok=True)
    frames = []
    for i in range(n):
        t = min(duration - 0.05, duration * (i + 0.5) / n)
        p = folder / f"face_{i}.jpg"
        media.run(
            [ffmpeg, "-v", "error", "-y", "-ss", f"{max(0.0, t):.3f}", "-i", str(src),
             "-frames:v", "1", "-vf", media.VF_FIT, "-q:v", "2", str(p)]
        )  # fmt: skip
        frames.append(p)
    dest = folder / "face.jpg"
    try:
        import cv2

        from rasika_worker.face import detect_faces

        cands: list[tuple[Path, tuple[int, int, int, int] | None, float]] = []
        for p in frames:
            faces = detect_faces(p)
            img = cv2.imread(str(p))
            if not faces or img is None:
                cands.append((p, None, 0.0))
                continue
            x, y, w, h = max(faces, key=lambda f: f[2] * f[3])
            gray = cv2.cvtColor(img[y : y + h, x : x + w], cv2.COLOR_BGR2GRAY)
            cands.append((p, (x, y, w, h), float(cv2.Laplacian(gray, cv2.CV_64F).var())))
        i = pick_face(cands)
        if i >= 0:
            img = cv2.imread(str(frames[i]))
            box = cands[i][1]
            assert box is not None and img is not None
            left, top, cw, ch = face_crop(box, img.shape[1], img.shape[0])
            if cw >= 360:
                cv2.imwrite(
                    str(dest), img[top : top + ch, left : left + cw], [cv2.IMWRITE_JPEG_QUALITY, 92]
                )
            else:
                cv2.imwrite(str(dest), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
            return dest
    except ImportError:  # pragma: no cover - the image has OpenCV
        pass
    frames[n // 2].replace(dest)
    return dest


def prepare_refs(
    ffmpeg: str, src: Path, duration: float, folder: Path, products: list[Path]
) -> Refs:
    """The files to attach, in types the API takes: the clip as H.264 mp4 (9:16, 720p, at most
    45 s), the face still as JPEG, the voice as WAV, each product photo as JPEG."""
    folder.mkdir(parents=True, exist_ok=True)
    secs = f"{min(MAX_SEC, duration):.3f}"
    video = folder / "ref.mp4"
    media.run(
        [ffmpeg, "-v", "error", "-y", "-i", str(src), "-t", secs, "-vf",
         f"{media.VF_FIT},scale=720:1280", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
         "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ac", "1", "-movflags",
         "+faststart", str(video)]
    )  # fmt: skip
    voice = folder / "voice.wav"
    media.run(
        [ffmpeg, "-v", "error", "-y", "-i", str(src), "-t", secs, "-vn", "-ac", "1", "-ar",
         "44100", "-c:a", "pcm_s16le", str(voice)]
    )  # fmt: skip
    face = face_still(ffmpeg, src, duration, folder / "faces")
    shots = []
    for i, p in enumerate(products[:MAX_PRODUCTS]):
        dest = folder / f"product_{i}.jpg"
        media.run(
            [ffmpeg, "-v", "error", "-y", "-i", str(p), "-frames:v", "1", "-vf",
             "scale='min(1536,iw)':-2", "-q:v", "2", str(dest)]
        )  # fmt: skip
        shots.append(dest)
    return Refs(video, face, voice, shots)


# ── the generation ──
def upload_refs(hf: Higgsfield, refs: Refs) -> tuple[str, str, str, list[str]]:
    return (
        hf.upload_file(refs.video, "video/mp4"),
        hf.upload_file(refs.face, "image/jpeg"),
        hf.upload_file(refs.voice, "audio/wav"),
        [hf.upload_file(p, "image/jpeg") for p in refs.products],
    )


class _FailedError(RuntimeError):
    def __init__(self, status: str) -> None:
        super().__init__(f"Higgsfield could not make the video ({status})")
        self.status = status


class _TimedOutError(RuntimeError):
    pass


def wait_video(
    hf: Higgsfield,
    submitted: dict[str, Any],
    dest: Path,
    timeout_s: float = POLL_TIMEOUT,
    poll_s: float = POLL_EVERY,
    on_tick: Callable[[float, str], None] | None = None,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> Path:
    """Poll a submitted request until it is done and download the video at once (its URL
    expires). Failed, nsfw or canceled raise _FailedError; past the timeout the request is canceled."""
    url = str(submitted.get("status_url") or "")
    rid = str(submitted.get("request_id") or "")
    if not url and rid:
        url = f"{API}/requests/{rid}/status"
    if not url:
        raise _FailedError(f"not queued: {str(submitted)[:160]}")
    t0 = clock()
    while clock() - t0 < timeout_s:
        sleep(poll_s)
        s = hf._call("GET", url)
        status = str(s.get("status") or "")
        if on_tick:
            on_tick(clock() - t0, status)
        video = s.get("video") or {}
        video = video if isinstance(video, dict) else {}
        if status == "completed" and video.get("url"):
            with urllib.request.urlopen(str(video["url"]), timeout=300) as resp:
                dest.write_bytes(resp.read())
            return dest
        if status in ("failed", "nsfw", "canceled", "error"):
            raise _FailedError(status)
    cancel = str(submitted.get("cancel_url") or "")
    if cancel:
        try:
            hf._call("POST", cancel)
        except Exception as exc:  # the cancel is a courtesy
            log.warning("shoot_cancel_failed", error=str(exc)[:200])
    raise _TimedOutError("the AI shoot took longer than 20 minutes")


def shoot(
    hf: Higgsfield,
    body: dict[str, Any],
    dest: Path,
    *,
    check: Callable[[Path], bool | None] | None = None,
    on_tick: Callable[[float, str], None] | None = None,
    timeout_s: float = POLL_TIMEOUT,
    poll_s: float = POLL_EVERY,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> tuple[Path, int]:
    """(video, tries): one generation and at most ONE automatic retry of it (each try is paid
    for): on a failed / nsfw result or an error, or when `check` says the first result shows a
    different person (then the first is kept in case the retry fails). A timeout is not retried
    (that would be 40 minutes); it and a second failure raise ShootError with a message for the
    user."""
    last: Exception | None = None
    spare: Path | None = None
    for attempt in (1, 2):
        try:
            submitted = hf._call("POST", f"{API}/{REF_PATH}", body)
            wait_video(hf, submitted, dest, timeout_s, poll_s, on_tick, sleep, clock)
        except _TimedOutError as exc:
            if spare:
                return spare, attempt
            raise ShootError(
                "The AI shoot took too long and was stopped. Please try again in a while."
            ) from exc
        except (_FailedError, RuntimeError, OSError) as exc:
            log.warning("shoot_try_failed", attempt=attempt, error=str(exc)[:300])
            last = exc
            continue
        if attempt == 1 and check is not None and check(dest) is False:
            log.warning("shoot_identity_mismatch", attempt=attempt)
            spare = dest.with_name(dest.stem + "_try1" + dest.suffix)
            dest.replace(spare)
            continue
        return dest, attempt
    if spare:
        return spare, 2
    if isinstance(last, _FailedError) and last.status == "nsfw":
        raise ShootError(
            "The AI video service turned this clip down as unsafe. Try a different video."
        )
    raise ShootError(
        "The AI shoot didn't come through, twice. Please try again in a while."
    ) from last


SAME_PERSON_SYSTEM = (
    "You compare faces. The first image is a reference photo of a person. The others are frames "
    "from an AI video that should show the SAME person (new outfit, place and light are expected). "
    'Return ONE JSON object: {"same_person": "yes" | "no" | "unsure"}. Say "no" only when the '
    "frames clearly show a different person (different face shape, features, age or skin tone)."
)


def same_person(client: Any, model: str, face: Path, frames: list[Path]) -> bool | None:
    """A Claude look at the face still and three frames of the result: False only on a clear
    mismatch, None when it can't tell or the call fails (never a reason to pay for a rerun)."""
    try:
        content: list[dict[str, Any]] = [{"type": "text", "text": "Reference photo:"}, _jpeg(face)]
        for i, f in enumerate(frames):
            content += [{"type": "text", "text": f"Video frame {i + 1}:"}, _jpeg(f)]
        msg = client.messages.create(
            model=model,
            max_tokens=200,
            system=SAME_PERSON_SYSTEM,
            messages=[{"role": "user", "content": content}],
        )
        answer = str(
            parse_json("".join(getattr(b, "text", "") for b in msg.content)).get("same_person")
        ).lower()
    except Exception as exc:
        log.warning("shoot_identity_check_failed", error=str(exc)[:200])
        return None
    return {"yes": True, "no": False}.get(answer)


# ── the assembly (assemble.py) ──
def assemble_cmd(
    ffmpeg: str, generated: Path, source: Path, dest: Path, duration: float
) -> list[str]:
    """The generated picture under the original voice: scaled to 1080×1920 (lanczos; padded when
    its shape differs), at 30 fps, held on its last frame if short and cut to the source's exact
    frame count, so the voice never drifts; the source's audio levelled to -14 LUFS like every
    other reel. The model's own audio is never mapped."""
    frames = max(1, round(duration * OUT_FPS))
    secs = f"{frames / OUT_FPS:.3f}"
    graph = (
        f"[0:v]fps={OUT_FPS},scale={OUT_W}:{OUT_H}:force_original_aspect_ratio=decrease:flags=lanczos,"
        f"pad={OUT_W}:{OUT_H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,"
        f"tpad=stop_mode=clone:stop_duration=3,format=yuv420p[v];"
        f"[1:a:0]atrim=0:{secs},asetpts=PTS-STARTPTS,{media.LEVEL}[a]"
    )
    return [
        ffmpeg, "-v", "error", "-y", "-i", str(generated), "-i", str(source),
        "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-frames:v", str(frames),
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-r", str(OUT_FPS), "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-t", secs,
        "-movflags", "+faststart", str(dest),
    ]  # fmt: skip


def length_note(generated_sec: float, duration: float) -> str:
    """assemble.py's check: a result more than about 8 % off its slot will be visibly out of sync."""
    if abs(generated_sec - gen_seconds(duration)) <= max(0.25, 0.08 * duration):
        return ""
    return f"{generated_sec:.1f}s generated for a {duration:.1f}s clip: check lip sync"


def minimal_plan(style: dict[str, Any], duration: float, language: str) -> dict[str, Any]:
    """An engine-valid plan row for the version history: the take full screen, no captions, no
    elements. The reel itself was shot by the model; this keeps the plan tables consistent."""
    return {
        "version": 1,
        "meta": {
            "durationSec": round(duration, 2),
            "fps": OUT_FPS,
            "width": OUT_W,
            "height": OUT_H,
            "language": language if len(language) >= 2 else "en",
        },
        "style": style,
        "subject": {
            "faceBox": {"x": 290, "y": 360, "w": 500, "h": 620},
            "freeZone": {"x": 60, "y": 140, "w": 960, "h": 300},
        },
        "videoModes": [{"t": 0, "mode": "full"}],
        "captions": {"enabled": False, "y": 1340, "gold": [], "accent": []},
        "elements": [],
        "sfx": {"auto": False, "intensity": 0.0, "extra": []},
    }


def is_shoot(options: dict[str, Any]) -> bool:
    """The routing decision: an AI Studio Shoot project (the web stores source "shoot")."""
    return str((options or {}).get("source") or "") == "shoot"
