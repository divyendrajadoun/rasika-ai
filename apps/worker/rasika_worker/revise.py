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
 "sfx": [<the full new list of sound effects>] or null,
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
    for k in ("sfx", "videoModes"):
        if isinstance(answer.get(k), list) and k in out:
            out[k] = answer[k]
    if isinstance(answer.get("endCard"), dict) and "endCard" in out:
        out["endCard"] = answer["endCard"]
    if isinstance(answer.get("elements"), list):
        out["elements"] = sorted(
            [e for e in answer["elements"] if isinstance(e, dict) and e.get("type")],
            key=lambda e: float(e.get("t0", 0)),
        )
    return out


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
