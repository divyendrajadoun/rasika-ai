"""Photos brought to life with AI: where each clip plays and which card it replaces."""

from __future__ import annotations

from rasika_worker import imagegen


def test_window_holds_the_cards_moment_within_the_rules() -> None:
    assert imagegen.photo_window(10.0, 12.0, 60.0) == (10.0, 12.5)  # at least 2.5 s
    assert imagegen.photo_window(10.0, 18.0, 60.0) == (10.0, 14.8)  # at most the clip
    assert imagegen.photo_window(0.4, 3.0, 60.0) == (1.5, 4.0)  # never in the hook
    assert imagegen.photo_window(58.0, 60.0, 60.0) == (58.0, 59.7)  # inside the video


def test_cards_finds_the_first_element_showing_each_photo() -> None:
    plan = {
        "elements": [
            {"id": "a", "type": "posterText", "t0": 1, "t1": 2},
            {"id": "b", "type": "imageCard", "imageId": "p1", "t0": 3, "t1": 5},
            {"id": "c", "type": "splitCards", "cards": [{"imageId": "p2"}, {"imageId": "p1"}]},
            {"id": "d", "type": "bleedPlate", "imageId": "p3", "t0": 9, "t1": 11},
        ]
    }
    got = imagegen.photo_cards(plan)
    assert {k: v["id"] for k, v in got.items()} == {"p1": "b", "p2": "c", "p3": "d"}
