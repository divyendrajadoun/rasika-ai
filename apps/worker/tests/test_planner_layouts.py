"""Per-style layouts, cut-outs and the other teams' notes reach Claude (fake client, no network)."""

from __future__ import annotations

import json
import pathlib
from typing import Any

from rasika_worker.planner import (
    EXAMPLES_DIR,
    LAYOUT_GUIDE,
    Planner,
    PlannerInput,
    keep_full_bleed,
    keep_style_layouts,
    layout_brief,
    notes_briefs,
)
from rasika_worker.settings import Settings
from tests.test_planner_guards import fake_client, good_plan, passthrough_validator

ROOT = pathlib.Path(__file__).resolve().parents[3]


def preset(pid: str) -> dict[str, Any]:
    return dict(json.loads((ROOT / "packages/schema/presets" / f"{pid}.json").read_text("utf-8")))


def make_input(style: dict[str, Any], **options: Any) -> PlannerInput:
    return PlannerInput(
        duration_sec=24.0,
        language="en",
        words=[{"w": "hi", "t": 0.2}],
        subject={"faceBox": {"x": 330, "y": 640, "w": 420, "h": 520}},
        style=style,
        style_text=None,
        brand={},
        images=[],
        keyframes=[],
        options=options,
    )


def text_of(parts: list[dict[str, Any]]) -> str:
    return "\n".join(p.get("text", "") for p in parts)


def test_every_layout_has_a_text_guide() -> None:
    for mode in ("card", "pip", "arch", "split", "taped", "torn", "panel", "polaroid"):
        assert mode in LAYOUT_GUIDE


def test_layout_brief_lists_only_the_styles_layouts() -> None:
    zine = layout_brief(preset("zine-collage")["motion"], faceless=False, cutouts=True)
    assert "`taped`" in zine and "`torn`" in zine and "`panel`" not in zine
    assert "`behind`" in zine and "`sticker`" in zine
    punchy = layout_brief(preset("punchy-fun")["motion"], faceless=False, cutouts=True)
    assert "NO framed layouts" in punchy
    classic = layout_brief(preset("mikku-royal")["motion"], faceless=False, cutouts=False)
    assert "`card`" in classic and "No `cutout`" in classic
    assert "`full` only" in layout_brief({}, faceless=True, cutouts=True)


def test_styles_get_distinct_layouts_and_recipes() -> None:
    briefs = {
        pid: layout_brief(preset(pid)["motion"], faceless=False, cutouts=True)
        for pid in ("zine-collage", "comic-pop", "punchy-fun", "archive-story", "paper-explainer")
    }
    assert len(set(briefs.values())) == 5
    for pid in briefs:
        assert "Beat recipe" in preset(pid)["motion"]["direction"]


def test_framed_switches_outside_the_style_are_remapped() -> None:
    modes = [
        {"t": 0, "mode": "full"},
        {"t": 3, "mode": "card"},
        {"t": 6, "mode": "polaroid", "label": "1998"},
        {"t": 9, "mode": "taped"},
        {"t": 12, "mode": "arch"},
        {"t": 21, "mode": "arch"},
    ]
    out = keep_style_layouts(modes, ["taped", "torn"])
    assert [m["mode"] for m in out] == ["full", "taped", "arch"]
    assert "label" not in out[1]
    assert [m["mode"] for m in keep_style_layouts(modes, [])] == ["full", "arch"]
    assert [m["mode"] for m in keep_full_bleed(modes)] == ["full", "arch"]


def test_notes_are_framed_for_their_use() -> None:
    assert notes_briefs({}) == []
    briefs = notes_briefs(
        {"directorNotes": "0–3 s: behind cut-out on FIRST FLAT", "voiceNote": "मैं गुड़गांव में ब्रोकर हूं"}
    )
    assert len(briefs) == 2
    assert "behind cut-out on FIRST FLAT" in briefs[0]
    assert "NOT a script" in briefs[1] and "गुड़गांव" in briefs[1]


def test_user_message_carries_notes_layouts_and_drops_disallowed_cutouts() -> None:
    plan = good_plan()
    plan["videoModes"] = [{"t": 0, "mode": "full"}, {"t": 5, "mode": "pip"}]
    plan["elements"].append({"id": "cx", "type": "cutout", "look": "sticker", "t0": 3, "t1": 5})
    client = fake_client([("tool_use", plan)])
    p = Planner(Settings(ANTHROPIC_API_KEY="x", ENABLE_CUTOUT=False), client)  # type: ignore[call-arg]
    inp = make_input(
        preset("zine-collage"), directorNotes="taped at 4 s", voiceNote="I sell flats in Gurgaon"
    )
    res = p.plan(inp, passthrough_validator)
    sent = client.messages.calls[0]
    text = text_of(sent["messages"][0]["content"])
    assert "## Director's notes" in text and "taped at 4 s" in text
    assert "## The creator's note" in text and "I sell flats in Gurgaon" in text
    assert '"directorNotes"' not in text  # not duplicated in the options dump
    assert "`taped`" in text and "No `cutout` elements" in text
    # the collage family has its own worked example now
    assert "**collage** family" in sent["system"][0]["text"]
    assert all(e["type"] != "cutout" for e in res.plan["elements"])
    assert [m["mode"] for m in res.plan["videoModes"]] == ["full", "taped"]


def test_examples_exist_for_collage_and_editorial() -> None:
    for fam in ("collage", "editorial"):
        plan = json.loads((EXAMPLES_DIR / f"{fam}.json").read_text("utf-8"))
        assert any(e["type"] == "cutout" for e in plan["elements"])
        assert {m["mode"] for m in plan["videoModes"]} & {"split", "taped", "torn", "polaroid"}
