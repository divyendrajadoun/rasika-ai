"""Baisa Bling feedback (25 Dec): every photo reaches the planner, a noted photo must be used,
"no borders" gives bare photos, and the user's notes fix the brand's spelling."""

from __future__ import annotations

import json
from typing import Any

from rasika_worker.planner import (
    Planner,
    PlannerInput,
    image_note,
    ordered_images,
    unused_noted_images,
    wants_no_border,
)
from rasika_worker.transcript_fix import note_terms, suggest_fixes


def _imgs(n: int) -> list[dict[str, Any]]:
    return [{"id": f"i{k}", "label": "", "sayWhen": "", "path": ""} for k in range(n)]


def test_every_photo_is_offered_noted_ones_first() -> None:
    imgs = _imgs(20)
    imgs[19]["label"] = "Place at start when I'm talking about India historically"
    imgs[18]["sayWhen"] = "at the start"
    out = ordered_images(imgs)
    assert len(out) == 20
    assert [o["id"] for o in out[:2]] == ["i18", "i19"]


def test_a_short_label_is_not_a_note() -> None:
    assert image_note({"label": "pearls"}) == ""
    assert image_note({"label": "", "sayWhen": "when I say pearls"}) == "when I say pearls"


def test_unused_noted_photo_is_a_repair_error() -> None:
    imgs = _imgs(3)
    imgs[2]["sayWhen"] = "at the start"
    plan = {"elements": [{"type": "imageCard", "imageId": "i0"}]}
    errs = unused_noted_images(plan, imgs)
    assert [e["elementId"] for e in errs] == ["i2"]
    plan["elements"].append({"type": "splitCards", "cards": [{"imageId": "i2"}, {"imageId": "i1"}]})
    assert unused_noted_images(plan, imgs) == []


def test_no_border_wording() -> None:
    assert wants_no_border("Don’t put border on pics..use them in large sizes")
    assert wants_no_border(None, "Pics: NO border and no rounded frame.")
    assert not wants_no_border("a thin gold border on the photos", None)


def _normalise(style_text: str | None, direction: str | None) -> dict[str, Any]:
    p = Planner.__new__(Planner)
    p.s = type("S", (), {"enable_cutout": True})()
    inp = PlannerInput(
        10,
        "en",
        [],
        {},
        {"motion": {"direction": direction}} if direction else {},
        style_text,
        {},
        [],
        [],
    )
    plan = {
        "elements": [
            {"id": "a", "type": "imageCard", "imageId": "i0"},
            {"id": "b", "type": "splitCards", "cards": [{"imageId": "i0"}, {"imageId": "i1"}]},
        ]
    }
    return p._normalise(plan, inp)


def test_normalise_strips_frames_only_when_asked() -> None:
    bare = _normalise("Don't put border on pics", None)
    assert bare["elements"][0]["frame"] == "none"
    assert all(c["frame"] == "none" for c in bare["elements"][1]["cards"])
    assert _normalise(None, "Pics: NO border")["elements"][0]["frame"] == "none"
    assert "frame" not in _normalise("make it fun", None)["elements"][0]


def test_note_terms_reads_the_brand() -> None:
    notes = (
        "Baisa Bling is the spelling of brand. Cover title is “The Art of Being A Little Too Much”."
    )
    assert note_terms(notes) == ["Baisa Bling", "The Art of Being A Little Too Much"]
    assert note_terms("spelling of my brand is Baisa Bling..") == ["Baisa Bling"]
    assert note_terms(None) == []


def test_spelling_pass_sees_the_notes() -> None:
    sent: dict[str, Any] = {}

    class Msgs:
        def create(self, **kw: Any) -> Any:
            sent.update(kw)
            usage = type("U", (), {"input_tokens": 1, "output_tokens": 1})()
            block = type("B", (), {"text": '{"words": ["at", "Baisa Bling"], "suggestions": []}'})()
            return type("R", (), {"content": [block], "usage": usage})()

    client = type("C", (), {"messages": Msgs()})()
    words = [{"w": "at", "t": 0.0, "e": 0.2}, {"w": "Bysuppling", "t": 0.2, "e": 0.8}]
    res = suggest_fixes(
        client, "m", words, None, [], None, "en", "Baisa Bling is the spelling of brand"
    )
    body = sent["messages"][0]["content"]
    assert (
        "Baisa Bling is the spelling of brand" in body
        and "names from the notes: Baisa Bling" in body
    )
    assert res.words[1]["w"] == "Baisa Bling"


def test_the_planner_never_sees_the_editors_hand_placement():
    from rasika_worker.planner import load_plan_schema

    seen = json.dumps(load_plan_schema())
    assert "nudge" not in seen
    assert "handAnim" not in seen and "HandAnim" not in seen
