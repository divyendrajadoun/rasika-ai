"""Change a finished reel by typing: Claude's answer laid over the plan, nothing else touched."""

from __future__ import annotations

from rasika_worker import revise
from tests.test_autopick import FakeClient

PLAN = {
    "version": 1,
    "meta": {"durationSec": 30},
    "style": {"id": "dark-ios", "palette": {"gold": "#ffcc00", "iv": "#ffffff"}, "pace": "calm"},
    "elements": [
        {"id": "e1", "type": "posterText", "t0": 2, "t1": 4},
        {"id": "e2", "type": "broll", "t0": 10, "t1": 13, "query": "city"},
    ],
    "sfx": [{"t": 2, "kind": "pop"}],
    "endCard": {"line": "Follow"},
}
PRESETS = {"mikku-royal": {"id": "mikku-royal", "palette": {"gold": "#d4a24c"}, "pace": "lively"}}


def test_a_style_change_touches_only_its_fields() -> None:
    out = revise.apply(PLAN, {"style": {"palette": {"gold": "#ffff00"}}}, PRESETS)
    assert out["style"]["palette"] == {"gold": "#ffff00", "iv": "#ffffff"}
    assert out["elements"] == PLAN["elements"] and out["sfx"] == PLAN["sfx"]
    assert PLAN["style"]["palette"]["gold"] == "#ffcc00"  # the original is not changed


def test_a_named_style_is_swapped_whole_then_patched() -> None:
    out = revise.apply(PLAN, {"preset": "mikku-royal", "style": {"pace": "calm"}}, PRESETS)
    assert out["style"] == {"id": "mikku-royal", "palette": {"gold": "#d4a24c"}, "pace": "calm"}
    unknown = revise.apply(PLAN, {"preset": "not-a-style"}, PRESETS)
    assert unknown == PLAN


def test_elements_sfx_and_end_card_are_replaced_when_given() -> None:
    out = revise.apply(
        PLAN,
        {
            "elements": [{"id": "e2", "type": "broll", "t0": 10, "t1": 13}, {"no": "type"}],
            "sfx": [],
            "endCard": {"line": "Subscribe"},
        },
        PRESETS,
    )
    assert [e["id"] for e in out["elements"]] == ["e2"]
    assert out["sfx"] == [] and out["endCard"] == {"line": "Subscribe"}


def test_ask_sends_the_plan_the_request_and_the_issues() -> None:
    client = FakeClient({"style": None, "elements": None, "summary": "nothing"})
    words = [{"w": "hello", "t": 0.5}]
    revise.ask(
        client, "m", PLAN, words, [{"id": "mikku-royal", "name": "Mikku"}], "yellow captions"
    )
    text = client.asked[0]["messages"][0]["content"][0]["text"]
    assert "yellow captions" in text and '"posterText"' in text and "mikku-royal: Mikku" in text
    again = FakeClient({"summary": "x"})
    revise.ask(again, "m", PLAN, words, [], "x", issues=["broll overlaps"])
    assert "broll overlaps" in again.asked[0]["messages"][0]["content"][0]["text"]


def test_scope_locks_every_other_layer_and_the_timing() -> None:
    candidate = {
        "style": {},
        "elements": [{"id": "e1", "type": "posterText", "t0": 0, "t1": 20, "top": 220}],
    }
    result = revise.scoped_edit(PLAN, candidate, "e1")
    assert result["style"] == PLAN["style"]
    assert result["elements"][1] == PLAN["elements"][1]
    assert result["elements"][0] == {**PLAN["elements"][0], "top": 220}
    assert revise.scoped_edit(PLAN, candidate, "e1", True)["elements"] == PLAN["elements"][1:]


def test_implicit_removal_is_rejected() -> None:
    import pytest

    with pytest.raises(ValueError):
        revise.scoped_edit(PLAN, {"elements": []}, "e2")


def test_motion_preserves_style_and_timing() -> None:
    plan = {**PLAN, "sfx": {"intensity": 0.8, "auto": True}}
    result = revise.motion_tone(plan, "Calm")
    assert result["style"]["motion"]["camera"] == "still"
    assert result["elements"] == plan["elements"]
    assert result["style"]["palette"] == plan["style"]["palette"]
    assert result["sfx"] == {"intensity": 0.25, "auto": True}
    assert revise.apply(plan, {"sfx": {"auto": False}}, {})["sfx"]["intensity"] == 0.8
