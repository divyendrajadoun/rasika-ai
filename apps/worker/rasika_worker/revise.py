"""Change a finished reel by typing: "make the captions yellow", "switch to Dark iOS", "drop the stick
figure at 20 s". Claude reads the reel's edit plan (its elements and its style) with the request and
returns the changed plan; a house style the user names is swapped in whole. The new plan is checked
like any other before it is rendered.
"""

from __future__ import annotations

import json
from typing import Any

from rasika_worker.autopick import _call

SYSTEM = """You are the editor of a short vertical video that is already made. The user asks for a
change in plain words. You get the edit plan: `style` (the look: palette, fonts, captions, motion) and
`elements` (everything drawn over the speaker, each with t0/t1 in seconds), the transcript with times,
and the house styles. Change ONLY what the user asked for; keep everything else exactly as it is
(same ids, same times, same fields).

Return ONE JSON object:
{"preset": "<house style id>" or null,
 "style": {<only the style fields to change, nested as in the plan's style>} or null,
 "elements": [<the full new list of elements>] or null,
 "sfx": {"auto": true, "intensity": 0.6, "extra": []} or null,
 "endCard": {<the new end card>} or null,
 "videoModes": [<the full new list of video modes>] or null,
 "summary": "one short sentence, in the user's language, saying what you changed",
 "cannot": "why, when part of the request cannot be done with this plan" or null}

- A different house style by name or description: set `preset` to its id (the look is swapped whole);
  then put in `style` only what the user also asked on top of it.
- Colours, fonts, caption look or size, pace, motion: change `style` (keep the field names and the
  allowed values you see in the plan; colours as #rrggbb).
- Removing, moving, retiming or rewording things on screen: return the whole new `elements` list.
  Keep each element's type and fields; reword only `text`/`label`-like fields; keep times inside the
  video and in order; keep 1.5 s clear at the very start.
- Adding things: only element types already in the plan, or `broll` with a short stock `query`
  (no `source`; we find the footage). Never invent images or assets that are not in the plan.
- Sound effects (`sfx`), the end card (`endCard`) and how the speaker's video is framed over time
  (`videoModes`): return the whole new value, same shape as in the plan; null leaves it as it is.
- The words the speaker says cannot be changed here (that is the transcript editor).
- `elements` null and `style` null when nothing changes."""


def merge_style(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    """`patch` laid over `base`, one level of nesting deep (palette, fonts, motion…)."""
    out: dict[str, Any] = json.loads(json.dumps(base))
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = {**out[k], **v}
        else:
            out[k] = v
    return out


def apply(
    plan: dict[str, Any],
    answer: dict[str, Any],
    presets: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """The revised plan: the named house style (if any), the style changes, the new elements."""
    out: dict[str, Any] = json.loads(json.dumps(plan))
    preset = answer.get("preset")
    if isinstance(preset, str) and preset in presets:
        out["style"] = json.loads(json.dumps(presets[preset]))
    if isinstance(answer.get("style"), dict) and answer["style"]:
        out["style"] = merge_style(out.get("style") or {}, answer["style"])
    if isinstance(answer.get("sfx"), dict) and isinstance(out.get("sfx"), dict):
        out["sfx"] = {**out["sfx"], **answer["sfx"]}
    for k in ("sfx", "videoModes"):
        if isinstance(answer.get(k), list) and isinstance(out.get(k), list):
            out[k] = answer[k]
    if isinstance(answer.get("endCard"), dict) and "endCard" in out:
        out["endCard"] = answer["endCard"]
    if isinstance(answer.get("elements"), list):
        out["elements"] = sorted(
            [e for e in answer["elements"] if isinstance(e, dict) and e.get("type")],
            key=lambda e: float(e.get("t0", 0)),
        )
    return out


def motion_tone(plan: dict[str, Any], tone: str) -> dict[str, Any]:
    """Adjust camera and animation timing without moving the speech or changing the palette."""
    settings = {
        "Calm": ("still", "fade", "soft", 1.35, 0.25),
        "Balanced": ("glide", "rise", "smooth", 1.0, 0.55),
        "Punchy": ("push", "pop", "snap", 0.72, 0.85),
    }
    camera, enter, easing, speed, intensity = settings[tone]
    motion = {"camera": camera, "enter": enter, "speed": speed, "easing": easing}
    return {
        **plan,
        "style": merge_style(plan["style"], {"motion": motion}),
        "sfx": {**plan["sfx"], "intensity": intensity},
    }


def scoped_edit(
    plan: dict[str, Any], candidate: dict[str, Any], element_id: str, remove: bool = False
) -> dict[str, Any]:
    """Keep only the requested graphic. Its identity and time window are immutable."""
    original = [e for e in plan["elements"] if e["id"] == element_id]
    replacements = [e for e in candidate["elements"] if e.get("id") == element_id]
    if len(original) != 1 or (not remove and len(replacements) != 1):
        raise ValueError("Select the graphic again or explicitly remove it.")
    result = []
    for e in plan["elements"]:
        if e["id"] != element_id:
            result.append(e)
        elif not remove:
            result.append({**replacements[0], "t0": e["t0"], "t1": e["t1"]})
    return {**plan, "elements": result}


def ask(
    client: Any,
    model: str,
    plan: dict[str, Any],
    words: list[dict[str, Any]],
    presets: list[dict[str, Any]],
    request: str,
    issues: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, int]]:
    """Claude's change for `request` (and, on a second round, for the checker's `issues`)."""
    said = " ".join(f"[{float(w.get('t', 0)):.1f}] {w.get('w', '')}" for w in words)
    menu = "\n".join(f"- {p['id']}: {p.get('name', '')} — {p.get('tagline', '')}" for p in presets)
    text = (
        f"## The edit plan\n\n{json.dumps(plan, ensure_ascii=False)}\n\n"
        f"## Transcript\n\n{said[:20000]}\n\n## House styles\n\n{menu}\n\n"
        f"## The user's request\n\n{request.strip()[:1000]}"
    )
    if issues:
        text += (
            "\n\n## Your last answer did not pass the checks; fix these and answer again\n\n"
            + "\n".join(f"- {i}" for i in issues[:8])
        )
    return _call(client, model, SYSTEM, [{"type": "text", "text": text}], 32000)
