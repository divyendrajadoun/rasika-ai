"""Let the AI choose: the editor's choices held to what can run, and its cut-ins placed safely."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from rasika_worker import autopick, motion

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
        text = json.dumps(self.replies.pop(0))
        msg = SimpleNamespace(
            content=[SimpleNamespace(text=text)],
            usage=SimpleNamespace(input_tokens=10, output_tokens=5),
        )

        class _S:
            def __enter__(self) -> Any:
                return SimpleNamespace(get_final_message=lambda: msg)

            def __exit__(self, *a: Any) -> None:
                return None

        return _S()


def test_clean_keeps_only_what_can_run() -> None:
    got = autopick.clean(
        {
            "preset": "not-a-style",
            "broll": True,
            "animatedCount": 9,
            "motionCutins": ["compare", "compare", "rocket", 3, "steps", "chat", "notify"],
            "sfxIntensity": "loud",
            "why": {"style": "x" * 500},
        },
        ["dark-ios"],
        broll_ok=False,
    )
    assert got["preset"] is None
    assert got["broll"] is False  # no Pexels key on the worker
    assert got["animatedCount"] == 4
    # one entry per cut-in: a template may come twice; unknown ones dropped; no fixed limit of 3
    assert got["motionCutins"] == ["compare", "compare", "steps", "chat", "notify"]
    assert got["sfxIntensity"] == 0.6
    assert len(got["why"]["style"]) == 240


def test_apply_writes_the_choices_and_marks_them_made() -> None:
    picked = autopick.clean(
        {"preset": "dark-ios", "cleanCut": True, "animated": True, "animatedLook": "chalk"},
        ["dark-ios"],
    )
    opts = autopick.apply({"captions": True, "autoEdit": True, "animatedLook": "old"}, picked)
    assert opts["cleanCut"] is True and opts["animated"] is True
    assert opts["animatedLook"] == "chalk"
    assert opts["captions"] is True and opts["autoPicked"] is picked


def test_choose_offers_every_style_and_template() -> None:
    client = FakeClient({"preset": "mikku-royal", "motionCutins": ["ranking"]})
    picked, usage = autopick.choose(client, "m", WORDS, 60.0, PRESETS, "My talk")
    assert picked["preset"] == "mikku-royal" and picked["motionCutins"] == ["ranking"]
    asked = client.asked[0]
    assert "use whatever skills you want" in asked["system"].lower()
    for k in motion.QUICK:
        assert f"- {k}:" in asked["system"]
    assert "mikku-royal: Mikku Royal" in asked["messages"][0]["content"][-1]["text"]
    assert usage["input_tokens"] == 10


def test_place_keeps_cutins_apart_and_out_of_the_hook() -> None:
    asked = [
        {"kind": "compare", "at": 0.5, "sec": 4, "line": "4 hrs vs 10 min"},  # moved past the hook
        {"kind": "steps", "at": 6.0, "sec": 4, "line": "record, cut, post"},  # too close: dropped
        {"kind": "chat", "at": 20.0, "sec": 30, "line": "q and a"},  # capped at 6 s
        {"kind": "ranking", "at": 31.0, "sec": 4, "line": "a, b, c"},  # over the B-roll: dropped
        {"kind": "notify", "at": 40.0, "sec": 4, "line": "x"},  # no line: dropped
        {"kind": "headline", "at": 50.0, "sec": 4, "line": "not asked for"},
    ]
    kinds = ["compare", "steps", "chat", "ranking", "notify"]
    got = autopick.place(asked, kinds, 60.0, busy=[(30.0, 34.0)])
    assert [(c["kind"], c["at"], c["sec"]) for c in got] == [
        ("compare", 1.5, 4.0),
        ("chat", 20.0, 6.0),
    ]


def test_place_drops_a_cutin_past_the_end() -> None:
    got = autopick.place([{"kind": "chat", "at": 57, "sec": 5, "line": "q"}], ["chat"], 60.0)
    assert got == []


def test_cutins_and_element() -> None:
    client = FakeClient({"cutins": [{"kind": "steps", "at": 10, "sec": 4, "line": "a, b, c"}]})
    cuts, _ = autopick.cutins(client, "m", WORDS, 60.0, ["steps"])
    assert cuts == [{"kind": "steps", "at": 10.0, "sec": 4.0, "line": "a, b, c"}]
    el = autopick.element(0, cuts[0], "asset-1", 4.95)
    assert el["type"] == "broll" and (el["t0"], el["t1"]) == (10.0, 14.0)
    assert el["source"] == {
        "provider": "asset",
        "assetId": "asset-1",
        "url": "",
        "author": "",  # not a stock credit
        "duration": 4.95,
    }
    assert autopick.cutins(client, "m", WORDS, 60.0, [])[0] == []


def test_engines_are_offered_and_capped() -> None:
    menu = autopick.motion_menu()
    assert "- stickfig:" in menu and "- whatif3d:" in menu
    assert autopick.MAX_ENGINE == 3
    got = autopick.clean(
        {"motionCutins": ["stickfig", "whatif3d", "stickfig", "whatif3d", "chat"]}, []
    )
    assert got["motionCutins"] == ["stickfig", "whatif3d", "stickfig", "chat"]


def test_engine_cutin_timing_is_the_speakers_words_from_zero(tmp_path: Path) -> None:
    from rasika_worker import whatif

    words = [
        {"w": "pehle", "t": 9.8, "end": 10.1},
        {"w": "AI", "t": 10.2, "end": 10.5},
        {"w": "ek", "t": 11.0, "end": 11.2},
        {"w": "ocean", "t": 11.3, "end": 11.8},
        {"w": "hai", "t": 14.9, "end": 15.2},
    ]
    tm = whatif.cutin_timing(words, 10.2, 4.0)
    assert [w["w"] for w in tm["words"]] == ["AI", "ek", "ocean"]
    assert tm["words"][0]["s"] == 0.0 and tm["captions"] == []
    assert tm["lines"] == [{"text": "AI ek ocean", "s": 0.0, "e": 4.0}]
    # the stick engine draws captions from WORDS: a cut-in writes none
    proj = whatif.new_project(whatif.ENGINES["stick"], tmp_path / "stick")
    whatif.write_timing(whatif.ENGINES["stick"], proj, tm, 4.0)
    assert "const WORDS = [];" in (proj / "words.js").read_text(encoding="utf-8")


def test_choose_reads_what_the_user_wrote() -> None:
    client = FakeClient({"preset": "dark-ios"})
    autopick.choose(client, "m", WORDS, 60.0, PRESETS, "t", wishes="yellow captions, calm")
    assert "yellow captions, calm" in client.asked[0]["messages"][0]["content"][-1]["text"]
    quiet = FakeClient({"preset": "dark-ios"})
    autopick.choose(quiet, "m", WORDS, 60.0, PRESETS, "t")
    assert "What the user asked for" not in quiet.asked[0]["messages"][0]["content"][-1]["text"]
