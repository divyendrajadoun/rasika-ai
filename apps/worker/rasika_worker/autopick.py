"""Let the AI choose: a talking-head take edited with whichever of Rasika's skills suit it best.

The user uploads a video and picks nothing; the editor does what a person would, the way the
VK Prakash reel was made by hand: read what is said, then choose.

  choose()   one call reads the transcript (and a frame of the take) and picks, from everything an
             upload edit can use, the house style, the clean cut and hook, stock B-roll, scenes drawn
             in code, music, the sound effects and which motion cut-ins to make; each choice has a
             reason the user is shown
  cutins()   once the take is final (after any clean cut), one call places those motion cut-ins on
             their lines: a motion.py template, its window and the line its spec is written from
  apply()    the choices written over the project's options (pure)

Nothing paid beyond the usual Claude calls is chosen (no AI images). What cannot run on this
worker (B-roll without a Pexels key) is never offered.
"""

from __future__ import annotations

import base64
import json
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
MAX_ENGINE = 2

#: motion cut-ins: at most this many, each this long, never in the hook, apart like B-roll
MAX_CUTINS = 3
CUTIN_MIN, CUTIN_MAX = 2.5, 6.0
HOOK, GAP = 1.5, 1.5

PICK_SYSTEM = """You are Rasika's senior reel editor. A creator uploaded a talking-head video and chose
nothing: they trust you to make the best edit you can. Use whatever skills you want, in any mix, to create
the strongest reel for THIS video: what it says, who it is for and how it looks. Do not use a skill just
because it exists; every choice must earn its place. A plain clean edit is a valid choice when the talk is
strong on its own.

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
6. motionCutins: 0-3 short motion-graphics cut-ins, each one of these templates, made from the speaker's
   own words (no invented numbers):
__MOTION__
   Ask for one only where a line of the talk truly is that thing (a real before and after with two numbers,
   a real list of three or more, a question put to an AI, a growth with real numbers...). stickfig and
   whatif3d act a moment out as a cartoon (at most two of them): use them for stories, situations and
   metaphors that are better seen than said.
7. music: a quiet bed under the voice (true for most reels; false when the talk is serious or intimate).
8. sfxIntensity: 0 to 1, how much pop and whoosh on the motion (0.3 calm, 0.6 normal, 0.85 energetic).

Keep the speaker the hero: together the cutaways (broll, animated scenes, motion cut-ins) should cover at
most about a third of the reel.

Reply with ONE JSON object, nothing else:
{"preset": "<id>", "cleanCut": true, "hookFirst": false, "broll": false, "animated": true,
 "animatedCount": 2, "animatedLook": "...", "motionCutins": ["compare", "steps"], "music": true,
 "sfxIntensity": 0.6,
 "why": {"style": "<one short sentence>", "cut": "...", "cutaways": "...", "sound": "..."}}"""

CUTIN_SYSTEM = """You place short motion-graphics cut-ins in a talking-head reel. You get the timed
transcript and the templates to place. For each template, find the one passage the speaker says that IS
that thing, and return where it goes and the words its animation is made from.

Rules:
- "at": the start time (seconds) of the first word of that passage, from the transcript; "sec": 2.5 to 6
  (about as long as the passage).
- Never before 1.5 s; at least 1.5 s between two cut-ins; never over each other.
- "line": the content for the template, from what the speaker says (the numbers, the list, the question
  and their answer...), written plainly in one or two lines. Never invent numbers or names they did not
  say. For stickfig and whatif3d, "line" is the scene to draw instead: who is in it, what they do and
  the props, in one or two sentences that act out the passage (no text on screen); "sec" 3 to 6.
- If no passage fits a template, leave it out.

Templates:
__MOTION__

Reply with ONE JSON object, nothing else:
{"cutins": [{"kind": "<template>", "at": 12.4, "sec": 4.5, "line": "..."}]}"""


def motion_menu(kinds: list[str] | None = None) -> str:
    """The motion templates, one line each (the first line of the spec writer's own doc)."""
    out = []
    for k in kinds or [*motion.QUICK, *ENGINE_CUTINS]:
        first = ENGINE_CUTINS.get(k) or motion.QUICK[k].doc.strip().split("\n")[0]
        out.append(f"   - {k}: {first}")
    return "\n".join(out)


def preset_menu(presets: list[dict[str, Any]]) -> str:
    return "\n".join(
        f"- {p['id']}: {p.get('name', '')}: {str(p.get('tagline', ''))[:150]}" for p in presets
    )


def _timed(words: list[dict[str, Any]], limit: int = 2600) -> str:
    return " ".join(
        f"[{float(w.get('t', 0)):.2f}]{w.get('w') or w.get('word') or ''}" for w in words[:limit]
    )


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
    frame: Path | None = None,
    broll_ok: bool = True,
    wishes: str = "",
) -> tuple[dict[str, Any], dict[str, int]]:
    """The editor's choices for this take (checked: see clean()); `wishes` is what the user wrote
    for the style, followed wherever it can be."""
    system = PICK_SYSTEM.replace("__MOTION__", motion_menu())
    if not broll_ok:
        system = system.replace(
            "4. broll: stock footage", "4. broll (NOT available here, always false): stock footage"
        )
    content: list[dict[str, Any]] = []
    if frame and frame.exists():
        content.append(
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": "image/jpeg",
                    "data": base64.b64encode(frame.read_bytes()).decode(),
                },
            }
        )
    content.append(
        {
            "type": "text",
            "text": (
                ("A frame of the take is above.\n\n" if content else "")
                + f"## Title\n\n{title or '(none)'}\n\n"
                + (
                    f"## What the user asked for (follow it where you can)\n\n{wishes[:600]}\n\n"
                    if wishes.strip()
                    else ""
                )
                + f"## Length\n\n{duration:.1f} s\n\n"
                f"## Transcript (start times in seconds)\n\n{_timed(words)}\n\n"
                f"## House styles\n\n{preset_menu(presets)}"
            ),
        }
    )
    raw, usage = _call(client, model, system, content, 3000)
    return clean(raw, [str(p["id"]) for p in presets], broll_ok), usage


def clean(raw: dict[str, Any], preset_ids: list[str], broll_ok: bool = True) -> dict[str, Any]:
    """The model's answer held to what can run: a known style, known templates, numbers in range."""
    preset = str(raw.get("preset") or "")
    kinds: list[str] = []
    for k in raw.get("motionCutins") or []:
        if not isinstance(k, str) or k in kinds:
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
    return {
        "preset": preset if preset in preset_ids else None,
        "cleanCut": bool(raw.get("cleanCut", True)),
        "hookFirst": bool(raw.get("hookFirst", False)),
        "broll": bool(raw.get("broll")) and broll_ok,
        "animated": bool(raw.get("animated")),
        "animatedCount": max(1, min(4, count)),
        "animatedLook": str(raw.get("animatedLook") or "")[:160],
        "motionCutins": kinds[:MAX_CUTINS],
        "music": bool(raw.get("music", True)),
        "sfxIntensity": round(max(0.0, min(1.0, sfx)), 2),
        "why": {str(k): str(v)[:240] for k, v in why.items() if k and v}
        if isinstance(why, dict)
        else {},
    }


def apply(options: dict[str, Any], picked: dict[str, Any]) -> dict[str, Any]:
    """The project's options with the editor's choices written over them; `autoPicked` records the
    choices (and marks them made, so a re-run after the clean cut does not choose again)."""
    out = dict(options)
    for k in ("cleanCut", "hookFirst", "broll", "animated", "music", "sfxIntensity"):
        out[k] = picked[k]
    if picked["animated"]:
        out["animatedCount"] = picked["animatedCount"]
        out["animatedLook"] = picked["animatedLook"]
    out["autoPicked"] = picked
    return out


def cutins(
    client: Any, model: str, words: list[dict[str, Any]], duration: float, kinds: list[str]
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Where each motion cut-in goes, on the final take (checked: see place())."""
    if not kinds:
        return [], {"input_tokens": 0, "output_tokens": 0}
    system = CUTIN_SYSTEM.replace("__MOTION__", motion_menu(kinds))
    content = [
        {
            "type": "text",
            "text": f"## Length\n\n{duration:.1f} s\n\n## Place\n\n{json.dumps(kinds)}\n\n"
            f"## Transcript (start times in seconds)\n\n{_timed(words)}",
        }
    ]
    raw, usage = _call(client, model, system, content, 2000)
    return place(raw.get("cutins") or [], kinds, duration), usage


def place(
    asked: list[Any],
    kinds: list[str],
    duration: float,
    busy: list[tuple[float, float]] | None = None,
) -> list[dict[str, Any]]:
    """The cut-ins that fit: a wanted template, inside the reel, out of the hook, apart from each
    other and from what already covers the speaker (`busy`: B-roll and drawn scenes)."""
    taken = sorted(busy or [])
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for c in sorted(
        (x for x in asked if isinstance(x, dict)), key=lambda x: float(x.get("at") or 0)
    ):
        kind = str(c.get("kind") or "")
        line = str(c.get("line") or "").strip()
        try:
            at, sec = float(c.get("at") or 0), float(c.get("sec") or 0)
        except (TypeError, ValueError):
            continue
        if kind not in kinds or kind in seen or len(line) < 3:
            continue
        at = max(HOOK, at)
        sec = max(CUTIN_MIN, min(CUTIN_MAX, sec))
        if at + sec > duration - 0.5:
            continue
        if any(at < b + GAP and a < at + sec + GAP for a, b in taken):
            continue
        taken.append((at, at + sec))
        seen.add(kind)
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
