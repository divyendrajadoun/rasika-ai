"""The director (autopick.choose): what it is shown, the cut-in ceiling and its notes held to what
the planner can build."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from rasika_worker import autopick

PRESETS = [
    {"id": "dark-ios", "name": "Dark iOS", "tagline": "dark, one blue"},
    {"id": "mikku-royal", "name": "Mikku Royal", "tagline": "maroon and gold"},
]
WORDS = [{"w": f"w{i}", "t": i * 0.5, "end": i * 0.5 + 0.4} for i in range(120)]


class FakeClient:
    """Answers every call with the next canned JSON reply and keeps what it was asked."""

    def __init__(self, *replies: dict[str, Any]) -> None:
        self.replies = list(replies)
        self.asked: list[dict[str, Any]] = []
        self.messages = self

    def stream(self, **kw: Any) -> Any:
        self.asked.append(kw)
        msg = SimpleNamespace(
            content=[SimpleNamespace(text=json.dumps(self.replies.pop(0)))],
            usage=SimpleNamespace(input_tokens=10, output_tokens=5),
        )

        class _S:
            def __enter__(self) -> Any:
                return SimpleNamespace(get_final_message=lambda: msg)

            def __exit__(self, *a: Any) -> None:
                return None

        return _S()


def test_cutin_ceiling_follows_the_length() -> None:
    assert autopick.cutin_ceiling(5.0) == 1  # always room for one
    assert autopick.cutin_ceiling(30.0) == 5
    assert autopick.cutin_ceiling(60.0) == 9  # about one per 6-7 s
    assert autopick.cutin_ceiling(180.0) == autopick.CUTIN_CAP == 12  # the safety cap
    assert autopick.cutin_ceiling(None) == autopick.CUTIN_CAP
    many = autopick.clean({"motionCutins": ["chat", "steps"] * 10}, [], duration=30.0)
    assert len(many["motionCutins"]) == 5


def test_place_puts_a_repeated_template_on_two_passages() -> None:
    asked = [
        {"kind": "steps", "at": 5.0, "sec": 4, "line": "record, cut, post"},
        {"kind": "steps", "at": 20.0, "sec": 4, "line": "plan, shoot, edit"},
        {"kind": "steps", "at": 40.0, "sec": 4, "line": "asked for twice only"},
    ]
    got = autopick.place(asked, ["steps", "steps"], 60.0)
    assert [c["at"] for c in got] == [5.0, 20.0]
    # the minimum gap and the hook rule still hold
    close = autopick.place(
        [
            {"kind": "chat", "at": 0.2, "sec": 3, "line": "q and a"},
            {"kind": "chat", "at": 5.0, "sec": 3, "line": "too close"},
        ],
        ["chat", "chat"],
        60.0,
    )
    assert [c["at"] for c in close] == [autopick.HOOK]


def test_notes_are_plain_lines_and_only_name_the_styles_layouts() -> None:
    raw = [
        {"at": "0-2 s", "note": "hook:   punch-in + poster line"},
        "6-9 s: cutout sticker of the speaker on the torn layout with the price as a stamp",
        {"at": "14 s", "note": "split layout with photo 2"},
        {"note": ""},
        7,
        "x" * 900,
    ]
    lines = autopick.clean_notes(raw, ["torn"]).split("\n")
    assert lines[0] == "0-2 s: hook: punch-in + poster line"
    assert "torn layout" in lines[1]  # the style lists it
    assert lines[2] == "14 s: card layout with photo 2"  # it does not list split
    assert len(lines) == 4 and len(lines[3]) == autopick.NOTE_CHARS
    assert autopick.clean_notes("a: one\n\nb: two") == "a: one\nb: two"
    assert autopick.clean_notes(None) == ""
    assert len(autopick.clean_notes([f"{i} s: beat" for i in range(80)]).split("\n")) == 30
    # splitting the screen is not the name of a layout
    assert autopick.clean_notes(["split the screen in two"]) == "split the screen in two"


def test_clean_keeps_the_notes_for_the_chosen_style() -> None:
    raw = {"preset": "dark-ios", "directorNotes": ["3 s: taped layout and polaroid layout"]}
    got = autopick.clean(raw, ["dark-ios"], layouts={"dark-ios": ["taped"]})
    assert got["directorNotes"] == "3 s: taped layout and card layout"
    assert autopick.apply({}, got)["directorNotes"] == got["directorNotes"]
    assert "directorNotes" not in autopick.apply({}, autopick.clean({}, []))
    # an unknown style keeps only the base layouts
    unknown = autopick.clean({"preset": "?", "directorNotes": "2 s: taped layout"}, [])
    assert unknown["directorNotes"] == "2 s: card layout"


def test_preset_menu_lists_extra_layouts() -> None:
    presets = [
        {"id": "a", "name": "A", "tagline": "t", "motion": {"layouts": ["torn", "full", "nope"]}},
        {"id": "b", "name": "B", "tagline": "t"},
    ]
    assert autopick.preset_layouts(presets[0]) == ["torn"]
    assert autopick.preset_menu(presets) == "- a: A: t (layouts: torn)\n- b: B: t"


def test_spread_picks_frames_across_the_take() -> None:
    assert autopick.spread(list(range(10)), 4) == [0, 3, 6, 9]
    assert autopick.spread([1, 2], 6) == [1, 2]
    assert autopick.spread([1, 2, 3], 1) == [2]
    assert autopick.spread([1], 0) == []


def test_choose_sees_frames_photos_business_and_voice_note(tmp_path: Path) -> None:
    frames = []
    for i in range(5):
        f = tmp_path / f"k{i}.jpg"
        f.write_bytes(b"\xff\xd8jpeg")
        frames.append(f)
    thumb = tmp_path / "t.jpg"
    thumb.write_bytes(b"\xff\xd8thumb")
    photos = [autopick.Photo("p1", "Shop front", "dukaan", thumb), autopick.Photo("p2", "Menu")]
    client = FakeClient({"preset": "dark-ios", "directorNotes": [{"at": "0-2 s", "note": "hook"}]})
    picked, _ = autopick.choose(
        client,
        "m",
        WORDS,
        60.0,
        PRESETS,
        "t",
        frames,
        photos=photos,
        business={"name": "Sharma Sweets", "businessType": "food", "handle": "@sharma"},
        voice_note="[hi] mithai ka offer dikhana",
    )
    content = client.asked[0]["messages"][0]["content"]
    assert sum(1 for c in content if c["type"] == "image") == 6  # five frames, one thumbnail
    text = content[-1]["text"]
    assert "Name: Sharma Sweets" in text and "Kind of business: food" in text
    assert "mithai ka offer" in text
    assert "1. Shop front (show it when they say: dukaan)" in text and "2. Menu" in text
    assert "up to 9 motion cut-ins" in text
    system = client.asked[0]["system"]
    assert "up to 9 for this take" in system and "a third" not in system
    assert picked["directorNotes"] == "0-2 s: hook"


def test_cutins_reads_the_directors_notes() -> None:
    client = FakeClient({"cutins": []})
    autopick.cutins(client, "m", WORDS, 60.0, ["steps", "steps"], "12 s: steps of the recipe")
    assert "12 s: steps of the recipe" in client.asked[0]["messages"][0]["content"][0]["text"]
    assert client.asked[0]["system"].count("- steps:") == 1
