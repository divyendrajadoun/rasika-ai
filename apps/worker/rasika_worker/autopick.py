"""Let the AI choose: a talking-head take edited with whichever of Rasika's skills suit it best.

The user uploads a video and picks nothing; the editor does what a person would, the way the
VK Prakash reel was made by hand: watch it, read what is said, then direct.

  choose()   the director: one call watches several frames spread across the take, reads the timed
             transcript, looks at the user's photos (labels and thumbnails), the business profile and
             the voice note, and picks, from everything an upload edit can use, the house style, the
             clean cut and hook, stock B-roll, scenes drawn in code, music, the sound effects and
             which motion cut-ins to make; each choice has a reason the user is shown. It also writes
             `directorNotes`, a moment-by-moment plan in plain words that the planner follows
  cutins()   once the take is final (after any clean cut), one call places those motion cut-ins on
             their lines: a motion.py template, its window and the line its spec is written from
  apply()    the choices written over the project's options (pure)

Nothing paid beyond the usual Claude calls is chosen (no AI images). What cannot run on this
worker (B-roll without a Pexels key) is never offered.
"""

from __future__ import annotations

import base64
import json
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from rasika_worker import motion
from rasika_worker.reference import parse_json

#: cut-ins drawn by the what-if engines (whatif.py), by brief kind: a scene written as code for its
#: passage, a few minutes each; at most MAX_ENGINE of them in a reel
ENGINE_CUTINS = {
    "stickfig": "a stick-figure cartoon scene drawn in code (a bright world, stick people with big "
    "faces, thick outlines) acting out what the speaker says: a situation, a story beat, a metaphor",
    "whatif3d": "a 3D cartoon scene (three.js: simple cartoon people and props, slow motion, impacts) "
    "acting out a physical, showable moment the speaker describes",
}
MAX_ENGINE = 3

#: motion cut-ins: no fixed number, about one per CUTIN_EVERY seconds of take and never more than
#: CUTIN_CAP; each this long, never in the hook, apart like B-roll
CUTIN_EVERY, CUTIN_CAP = 6.5, 12
CUTIN_MIN, CUTIN_MAX = 2.5, 6.0
HOOK, GAP = 1.5, 1.5

#: how the speaker sits in the frame: every style has the base five; a style may add the collage
#: layouts it lists under `motion.layouts`
BASE_LAYOUTS = ("full", "zoom", "card", "pip", "arch")
EXTRA_LAYOUTS = ("split", "taped", "torn", "panel", "polaroid")
CUTOUT_LOOKS = ("behind", "sticker", "popout")
#: the director's notes: at most this many moments, each line at most this long
NOTE_LINES, NOTE_CHARS = 30, 300

PICK_SYSTEM = """You are Rasika's senior reel editor and director. A creator uploaded a talking-head video
and chose nothing: they trust you to make the best edit you can. Use whatever skills you want, in any mix,
to create the strongest reel for THIS video: what it says, who it is for and how it looks. Do not use a
skill just because it exists; every choice must earn its place. A plain clean edit is a valid choice when
the talk is strong on its own.

You get several frames spread across the take (in order), the timed transcript, the photos the user added
(a label and a small thumbnail each), their business profile when they have one, and their voice note
when they recorded one: what they want from this reel in their own words, in any language. Follow the
voice note wherever it can be followed; it outranks your own taste.

The skills you can use:

1. A house style (exactly one, by id): the captions, poster text, colours, motion and sound kit laid over
   the speaker. Pick what fits the subject and the speaker's tone (finance and business: calm editorial or
   navy; tech and AI: dark, glass or kinetic; food, festive, kids: warm and playful; hype and motivation:
   bold kinetic). The list is below.
2. cleanCut: trim the ums, repeats, false starts and long pauses. Almost always true for a raw take; false
   only when the take is already tight or the pauses are the point.
3. hookFirst: move the strongest line to the very start when the take opens slowly (greetings, "so today",
   context before the point). False when the first line is already the hook.
4. broll: stock footage cutaways (Pexels, real filmed clips) on concrete, visual lines (a city, money, a
   phone being scrolled, people working). Good for stories and talk about real places and things; poor for
   abstract advice.
5. animated: scenes drawn in code that cut in over the speaker on key lines (diagrams, metaphors, icons in
   motion). animatedCount 1-4 and animatedLook, a short visual direction in words ("flat white line art
   on navy, one gold accent"). Good for explaining ideas and processes.
6. motionCutins: short motion-graphics cut-ins, one entry per cut-in in the order they come (a template
   may appear more than once, on different passages), each one of these templates, made from the
   speaker's own words (no invented numbers):
__MOTION__
   There is no fixed number: use as many as make THIS video better, up to __CEILING__ for this take (about
   one every 6-7 s), and fewer, or none, when the talk does not have the moments. Ask for one only where a
   line of the talk truly is that thing (a real before and after with two numbers, a real list of three
   or more, a question put to an AI, a growth with real numbers...). stickfig and whatif3d act a moment out
   as a cartoon (at most __ENGINES__ of them, they are slow to draw): use them for stories, situations and
   metaphors that are better seen than said.
7. music: a quiet bed under the voice (true for most reels; false when the talk is serious or intimate).
8. sfxIntensity: 0 to 1, how much pop and whoosh on the motion (0.3 calm, 0.6 normal, 0.85 energetic).

The planner that builds the edit also has these, for your notes:
- Layouts (how the speaker sits in the frame): full, zoom, card, pip and arch in every style. Some styles
  also offer collage layouts, listed beside the style: split (the speaker beside a photo or a line), taped
  (the speaker as a taped-down print), torn (a torn-paper frame), panel (comic-style panels) and polaroid
  (an instant-photo frame). Name a collage layout only if the style you chose lists it, and write it as
  "<name> layout".
- cutout: the speaker cut out of their background, with a look: behind (a big poster line or graphic set
  behind the speaker), sticker (the speaker as a white-edged sticker on the layout) or popout (the speaker
  breaking out of a frame).
- Poster lines, counters, stamps (a price or a number as a rubber stamp), the user's photos as cards,
  punch-ins and zooms on the speaker.

Keep the speaker the hero: their face and voice carry the reel, every cutaway lands on the line it shows
and the speaker comes back between them. How much to cut away is your call.

directorNotes: your plan, moment by moment, in plain words, for the planner and the motion team: what
happens when, with which layout, element, photo or cut-in, from the start of the take to its end. Use the
transcript's times; one short line per moment, for example "0-2 s hook: punch-in + poster line with the
big claim", "6-9 s: cutout sticker of the speaker on the torn layout with the price as a stamp",
"14 s: split layout with photo 2 (the shop front)". Refer to photos by their number.

Reply with ONE JSON object, nothing else:
{"preset": "<id>", "cleanCut": true, "hookFirst": false, "broll": false, "animated": true,
 "animatedCount": 2, "animatedLook": "...", "motionCutins": ["compare", "steps"], "music": true,
 "sfxIntensity": 0.6,
 "directorNotes": [{"at": "0-2 s", "note": "hook: ..."}, {"at": "6-9 s", "note": "..."}],
 "why": {"style": "<one short sentence>", "cut": "...", "cutaways": "...", "sound": "..."}}"""

CUTIN_SYSTEM = """You place short motion-graphics cut-ins in a talking-head reel. You get the timed
transcript, the cut-ins to place (a template listed twice is placed twice, on two different passages)
and maybe the director's notes. For each one, find the passage the speaker says that IS that thing, and
return where it goes and the words its animation is made from. Where the director's notes say where a
cut-in goes, follow them (they were written on the uncut take: times may have moved, follow the lines).

Rules:
- "at": the start time (seconds) of the first word of that passage, from the transcript; "sec": 2.5 to 6
  (about as long as the passage).
- Never before 1.5 s; at least 1.5 s between two cut-ins; never over each other.
- "line": the content for the template, from what the speaker says (the numbers, the list, the question
  and their answer...), written plainly in one or two lines. Never invent numbers or names they did not
  say. For stickfig and whatif3d, "line" is the scene to draw instead: who is in it, what they do and
  the props, in one or two sentences that act out the passage (no text on screen); "sec" 3 to 6.
- If no passage fits a cut-in, leave it out.

Templates:
__MOTION__

Reply with ONE JSON object, nothing else:
{"cutins": [{"kind": "<template>", "at": 12.4, "sec": 4.5, "line": "..."}]}"""


@dataclass
class Photo:
    """One of the user's photos as the director sees it: its label, when to show it, a thumbnail."""

    id: str
    label: str
    say_when: str = ""
    thumb: Path | None = None


def cutin_ceiling(duration: float | None) -> int:
    """How many motion cut-ins a take can carry: about one per 6.5 s, at least one, at most 12."""
    if not duration or duration <= 0:
        return CUTIN_CAP
    return max(1, min(CUTIN_CAP, int(duration / CUTIN_EVERY + 0.5)))


def preset_layouts(preset: dict[str, Any]) -> list[str]:
    """The collage layouts a house style offers beyond the base five (its `motion.layouts`)."""
    raw = (preset.get("motion") or {}).get("layouts")
    return [x for x in EXTRA_LAYOUTS if isinstance(raw, list) and x in raw]


def motion_menu(kinds: list[str] | None = None) -> str:
    """The motion templates, one line each (the first line of the spec writer's own doc)."""
    out = []
    for k in dict.fromkeys(kinds or [*motion.QUICK, *ENGINE_CUTINS]):
        first = ENGINE_CUTINS.get(k) or motion.QUICK[k].doc.strip().split("\n")[0]
        out.append(f"   - {k}: {first}")
    return "\n".join(out)


def preset_menu(presets: list[dict[str, Any]]) -> str:
    out = []
    for p in presets:
        extra = preset_layouts(p)
        out.append(
            f"- {p['id']}: {p.get('name', '')}: {str(p.get('tagline', ''))[:150]}"
            + (f" (layouts: {', '.join(extra)})" if extra else "")
        )
    return "\n".join(out)


def spread(items: list[Any], n: int) -> list[Any]:
    """At most n of the items, evenly spread, the first and the last kept when there is room."""
    if n <= 0:
        return []
    if len(items) <= n:
        return list(items)
    if n == 1:
        return [items[len(items) // 2]]
    step = (len(items) - 1) / (n - 1)
    return [items[round(i * step)] for i in range(n)]


def business_text(business: dict[str, Any] | None) -> str:
    """The business profile in a few lines (the Simple brand kit: name, kind, handle)."""
    if not business:
        return ""
    parts = []
    for key, label, n in (
        ("name", "Name", 60),
        ("businessType", "Kind of business", 40),
        ("handle", "Handle", 40),
    ):
        v = str(business.get(key) or "").strip()
        if v:
            parts.append(f"{label}: {v[:n]}")
    return "\n".join(parts)


def _timed(words: list[dict[str, Any]], limit: int = 2600) -> str:
    return " ".join(
        f"[{float(w.get('t', 0)):.2f}]{w.get('w') or w.get('word') or ''}" for w in words[:limit]
    )


def _jpeg(path: Path) -> dict[str, Any]:
    return {
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": "image/jpeg",
            "data": base64.b64encode(path.read_bytes()).decode(),
        },
    }


def _call(
    client: Any, model: str, system: str, content: list[dict[str, Any]], max_tokens: int
) -> tuple[dict[str, Any], dict[str, int]]:
    with client.messages.stream(
        model=model,
        max_tokens=max_tokens,
        system=system,
        messages=[{"role": "user", "content": content}],
    ) as stream:
        msg = stream.get_final_message()
    text = "".join(getattr(b, "text", "") for b in msg.content)
    usage = {
        "input_tokens": int(getattr(msg.usage, "input_tokens", 0) or 0),
        "output_tokens": int(getattr(msg.usage, "output_tokens", 0) or 0),
    }
    return parse_json(text), usage


def choose(
    client: Any,
    model: str,
    words: list[dict[str, Any]],
    duration: float,
    presets: list[dict[str, Any]],
    title: str = "",
    frames: list[Path] | None = None,
    broll_ok: bool = True,
    wishes: str = "",
    photos: list[Photo] | None = None,
    business: dict[str, Any] | None = None,
    voice_note: str = "",
) -> tuple[dict[str, Any], dict[str, int]]:
    """The director's choices for this take (checked: see clean()). `frames` are stills spread
    across the take, in order (4 to 6 is plenty); `wishes` is what the user wrote for the style and
    `voice_note` what they said, both followed wherever they can be."""
    ceiling = cutin_ceiling(duration)
    system = (
        PICK_SYSTEM.replace("__MOTION__", motion_menu())
        .replace("__CEILING__", str(ceiling))
        .replace("__ENGINES__", str(MAX_ENGINE))
    )
    if not broll_ok:
        system = system.replace(
            "4. broll: stock footage", "4. broll (NOT available here, always false): stock footage"
        )
    content: list[dict[str, Any]] = []
    shown = [f for f in frames or [] if f.exists()]
    for i, f in enumerate(shown):
        content.append({"type": "text", "text": f"Frame {i + 1} of {len(shown)} of the take:"})
        content.append(_jpeg(f))
    listing: list[str] = []
    for i, ph in enumerate(photos or []):
        label = ph.label or "(no label)"
        listing.append(
            f"{i + 1}. {label}"
            + (f" (show it when they say: {ph.say_when})" if ph.say_when else "")
        )
        if ph.thumb and ph.thumb.exists():
            content.append({"type": "text", "text": f"Photo {i + 1}: {label}"})
            content.append(_jpeg(ph.thumb))
    profile = business_text(business)
    content.append(
        {
            "type": "text",
            "text": (
                (f"{len(shown)} frames of the take are above, in order.\n\n" if shown else "")
                + f"## Title\n\n{title or '(none)'}\n\n"
                + (f"## The business\n\n{profile}\n\n" if profile else "")
                + (
                    "## The creator's voice note (what they want; follow it)\n\n"
                    f"{voice_note.strip()[:3000]}\n\n"
                    if voice_note.strip()
                    else ""
                )
                + (
                    f"## What the user asked for (follow it where you can)\n\n{wishes[:600]}\n\n"
                    if wishes.strip()
                    else ""
                )
                + ("## Their photos\n\n" + "\n".join(listing) + "\n\n" if listing else "")
                + f"## Length\n\n{duration:.1f} s (up to {ceiling} motion cut-ins)\n\n"
                f"## Transcript (start times in seconds)\n\n{_timed(words)}\n\n"
                f"## House styles\n\n{preset_menu(presets)}"
            ),
        }
    )
    raw, usage = _call(client, model, system, content, 5000)
    layouts = {str(p["id"]): preset_layouts(p) for p in presets}
    return clean(raw, [str(p["id"]) for p in presets], broll_ok, duration, layouts), usage


_LAYOUT_RE = re.compile(r"\b(" + "|".join(EXTRA_LAYOUTS) + r")(\s+layout)\b", re.IGNORECASE)


def clean_notes(raw: Any, allowed: list[str] | tuple[str, ...] = ()) -> str:
    """The director's notes as plain lines ("0-2 s: hook: ..."), one per moment: from a list of
    {at, note} or of strings, or one string; at most NOTE_LINES lines of NOTE_CHARS. A collage layout
    the chosen style does not offer (`allowed`: its extra layouts) becomes the card layout."""
    items: list[Any]
    if isinstance(raw, str):
        items = raw.splitlines()
    elif isinstance(raw, list):
        items = raw
    else:
        return ""
    lines: list[str] = []
    for it in items:
        if isinstance(it, dict):
            at = str(it.get("at") or it.get("time") or "").strip()
            note = str(it.get("note") or it.get("do") or "").strip()
            text = f"{at}: {note}" if at and note else note
        elif isinstance(it, str):
            text = it
        else:
            continue
        text = " ".join(text.split()).strip(" -*")
        if len(text) < 3:
            continue
        text = _LAYOUT_RE.sub(
            lambda m: m.group(0) if m.group(1).lower() in allowed else "card" + m.group(2), text
        )
        lines.append(text[:NOTE_CHARS])
        if len(lines) >= NOTE_LINES:
            break
    return "\n".join(lines)


def clean(
    raw: dict[str, Any],
    preset_ids: list[str],
    broll_ok: bool = True,
    duration: float | None = None,
    layouts: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    """The model's answer held to what can run: a known style, known templates (one entry per
    cut-in, at most cutin_ceiling(duration) of them and MAX_ENGINE from the engines), numbers in
    range, and notes that only name layouts the chosen style has (`layouts`: style id → extras)."""
    preset = str(raw.get("preset") or "")
    ceiling = cutin_ceiling(duration)
    kinds: list[str] = []
    for k in raw.get("motionCutins") or []:
        if not isinstance(k, str) or len(kinds) >= ceiling:
            continue
        engines = sum(x in ENGINE_CUTINS for x in kinds)
        if k in motion.QUICK or (k in ENGINE_CUTINS and engines < MAX_ENGINE):
            kinds.append(k)
    why = raw.get("why") if isinstance(raw.get("why"), dict) else {}
    try:
        sfx = float(raw.get("sfxIntensity", 0.6))
    except (TypeError, ValueError):
        sfx = 0.6
    try:
        count = int(raw.get("animatedCount") or 2)
    except (TypeError, ValueError):
        count = 2
    chosen = preset if preset in preset_ids else None
    return {
        "preset": chosen,
        "cleanCut": bool(raw.get("cleanCut", True)),
        "hookFirst": bool(raw.get("hookFirst", False)),
        "broll": bool(raw.get("broll")) and broll_ok,
        "animated": bool(raw.get("animated")),
        "animatedCount": max(1, min(4, count)),
        "animatedLook": str(raw.get("animatedLook") or "")[:160],
        "motionCutins": kinds,
        "music": bool(raw.get("music", True)),
        "sfxIntensity": round(max(0.0, min(1.0, sfx)), 2),
        "directorNotes": clean_notes(
            raw.get("directorNotes"), (layouts or {}).get(chosen or "", [])
        ),
        "why": {str(k): str(v)[:240] for k, v in why.items() if k and v}
        if isinstance(why, dict)
        else {},
    }


def apply(options: dict[str, Any], picked: dict[str, Any]) -> dict[str, Any]:
    """The project's options with the editor's choices written over them; `autoPicked` records the
    choices (and marks them made, so a re-run after the clean cut does not choose again) and
    `directorNotes` carries the director's plan to the planner."""
    out = dict(options)
    for k in ("cleanCut", "hookFirst", "broll", "animated", "music", "sfxIntensity"):
        out[k] = picked[k]
    if picked["animated"]:
        out["animatedCount"] = picked["animatedCount"]
        out["animatedLook"] = picked["animatedLook"]
    if picked.get("directorNotes"):
        out["directorNotes"] = picked["directorNotes"]
    out["autoPicked"] = picked
    return out


def cutins(
    client: Any,
    model: str,
    words: list[dict[str, Any]],
    duration: float,
    kinds: list[str],
    notes: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Where each motion cut-in goes, on the final take (checked: see place()); `notes` are the
    director's (see choose())."""
    if not kinds:
        return [], {"input_tokens": 0, "output_tokens": 0}
    system = CUTIN_SYSTEM.replace("__MOTION__", motion_menu(kinds))
    content = [
        {
            "type": "text",
            "text": f"## Length\n\n{duration:.1f} s\n\n## Place\n\n{json.dumps(kinds)}\n\n"
            + (f"## The director's notes\n\n{notes[:4000]}\n\n" if notes.strip() else "")
            + f"## Transcript (start times in seconds)\n\n{_timed(words)}",
        }
    ]
    raw, usage = _call(client, model, system, content, 1000 + 250 * len(kinds))
    return place(raw.get("cutins") or [], kinds, duration), usage


def place(
    asked: list[Any],
    kinds: list[str],
    duration: float,
    busy: list[tuple[float, float]] | None = None,
) -> list[dict[str, Any]]:
    """The cut-ins that fit: a wanted template (as many times as it was asked for), inside the
    reel, out of the hook, apart from each other and from what already covers the speaker (`busy`:
    B-roll and drawn scenes)."""
    taken = sorted(busy or [])
    out: list[dict[str, Any]] = []
    left = Counter(kinds)
    for c in sorted(
        (x for x in asked if isinstance(x, dict)), key=lambda x: float(x.get("at") or 0)
    ):
        kind = str(c.get("kind") or "")
        line = str(c.get("line") or "").strip()
        try:
            at, sec = float(c.get("at") or 0), float(c.get("sec") or 0)
        except (TypeError, ValueError):
            continue
        if left[kind] <= 0 or len(line) < 3:
            continue
        at = max(HOOK, at)
        sec = max(CUTIN_MIN, min(CUTIN_MAX, sec))
        if at + sec > duration - 0.5:
            continue
        if any(at < b + GAP and a < at + sec + GAP for a, b in taken):
            continue
        taken.append((at, at + sec))
        left[kind] -= 1
        out.append({"kind": kind, "at": round(at, 3), "sec": round(sec, 3), "line": line[:400]})
    return out


def element(i: int, cut: dict[str, Any], asset_id: str, length: float) -> dict[str, Any]:
    """A cut-in as a plan element: a B-roll of the project's own clip (the rendered animation)."""
    return {
        "id": f"motion{i + 1}",
        "type": "broll",
        "t0": cut["at"],
        "t1": round(cut["at"] + cut["sec"], 3),
        "query": f"motion graphic: {cut['kind']}",
        "source": {
            "provider": "asset",
            "assetId": asset_id,
            "url": "",
            "author": "",
            "duration": round(length, 3),
        },
    }
