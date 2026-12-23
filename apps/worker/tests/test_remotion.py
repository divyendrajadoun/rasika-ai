"""Remotion styles (remotion.py): the routing decision, the beats spec (validation, clamping, the
rule-based fallback), the sound cues, the minimal plan row and the pipeline branch."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, Mock, patch

import pytest

from rasika_worker import remotion
from rasika_worker.pipeline import Pipeline
from rasika_worker.plan import Plan
from rasika_worker.protocol import JobMessage, JobType
from rasika_worker.render import RenderResult

ROOT = Path(__file__).resolve().parents[3]
PRESETS = ROOT / "packages" / "schema" / "presets"
FONTS = ROOT / "packages" / "engine" / "fonts"

TEXT = (
    "Most people waste 3000 rupees every month on subscriptions they forgot about. "
    "Here is the secret: check your phone tonight, cancel everything you never open, "
    "and put that money into something that actually grows. Your future self will love you."
)


def words_of(text: str = TEXT, step: float = 0.32) -> list[dict[str, Any]]:
    out = []
    for i, w in enumerate(text.split()):
        t = round(0.3 + i * step, 2)
        out.append({"w": w, "t": t, "end": round(t + step - 0.04, 2)})
    return out


WORDS = words_of()
DUR = round(WORDS[-1]["end"] + 3.0, 2)


def preset(pid: str) -> dict[str, Any]:
    return dict(json.loads((PRESETS / f"{pid}.json").read_text(encoding="utf-8")))


# ── routing ──
def test_kinetic_pop_preset_routes_to_its_composition() -> None:
    assert remotion.composition_for(preset("kinetic-remotion")) == "KineticPop"


def test_engine_presets_stay_on_the_engine() -> None:
    for f in PRESETS.glob("*.json"):
        style = json.loads(f.read_text(encoding="utf-8"))
        if style.get("renderer") != "remotion":
            assert remotion.composition_for(style) is None, f.name


@pytest.mark.parametrize(
    ("style", "want"),
    [
        (None, None),
        ({}, None),
        ({"renderer": "engine"}, None),
        ({"renderer": "remotion"}, "KineticPop"),  # no block: the default composition
        ({"renderer": " Remotion ", "remotion": {"composition": "KineticPop"}}, "KineticPop"),
        ({"renderer": "remotion", "remotion": "KineticPop"}, "KineticPop"),  # malformed block
        ({"renderer": "remotion", "remotion": {"composition": "Nope"}}, None),  # unknown: engine
        ({"renderer": "remotion", "remotion": {"composition": 7}}, None),
        ({"renderer": None, "remotion": {"composition": "KineticPop"}}, None),
    ],
)
def test_routing_reads_the_fields_defensively(style: Any, want: str | None) -> None:
    assert remotion.composition_for(style) == want


# ── the beats spec ──
def test_clamp_drops_beats_off_the_transcript_or_in_the_end_card() -> None:
    n = len(WORDS)
    raw = remotion.BeatsIn.model_validate(
        {
            "emphasis": [3, 3, -1, n + 5, n - 1],
            "emoji": [{"word": 9, "emoji": "\U0001f92b"}, {"word": 10, "emoji": "fire"}],
            "punches": [{"word": 0, "scale": 9}, {"word": 1, "scale": 1.2}, {"word": 20}],
            "slams": [{"word": 3, "text": "3000 rupees every single month!!"}],
            "images": [{"word": 25, "image": "img1"}, {"word": 30, "image": "ghost"}],
            "unknown": "ignored",
        }
    )
    dur = WORDS[-1]["end"] + 1.0  # the last word is under the end card
    b = remotion.clamp(raw, WORDS, dur, ["img1"])
    stop = remotion.end_card_t0(dur)
    assert b["emphasis"] == [3]  # deduped; out of range and inside the end card dropped
    assert [e["emoji"] for e in b["emoji"]] == ["\U0001f92b"]  # a word is not an emoji
    assert b["slams"] == [
        {"t": WORDS[3]["t"], "dur": remotion.SLAM_SEC, "text": "3000 RUPEES EVERY", "word": 3}
    ]
    for p in b["punches"]:
        assert 1.08 <= p["scale"] <= 1.35
        assert not b["slams"][0]["t"] - 0.2 <= p["t"] < b["slams"][0]["t"] + remotion.SLAM_SEC + 0.2
    assert [i["image"] for i in b["images"]] == ["img1"]
    for kind in ("emoji", "punches", "slams", "images"):
        for beat in b[kind]:
            assert 0.1 <= beat["t"] <= stop


def test_clamp_caps_counts_and_keeps_beats_apart() -> None:
    raw = remotion.BeatsIn(
        emphasis=list(range(len(WORDS))),
        emoji=[remotion.EmojiIn(word=i, emoji="\U0001f525") for i in range(len(WORDS))],
        punches=[remotion.PunchIn(word=i) for i in range(len(WORDS))],
        slams=[remotion.SlamIn(word=i, text="BIG") for i in range(len(WORDS))],
    )
    b = remotion.clamp(raw, WORDS, DUR)
    assert len(b["emphasis"]) <= max(3, int(DUR / 1.5))
    assert len(b["slams"]) <= min(4, max(1, int(DUR / 10)))
    for kind, gap in (("emoji", 1.5), ("punches", 1.2), ("slams", 4.0)):
        ts = [x["t"] for x in b[kind]]
        assert all(b2 - a >= gap - 1e-9 for a, b2 in zip(ts, ts[1:], strict=False)), kind
    for e in b["emoji"]:
        assert not any(s["t"] - 0.3 <= e["t"] < s["t"] + s["dur"] + 0.3 for s in b["slams"])


def test_fallback_stresses_numbers_and_long_words_with_mapped_emoji() -> None:
    b = remotion.clamp(remotion.fallback_beats(WORDS, DUR, ["a", "b"]), WORDS, DUR, ["a", "b"])
    stressed = {WORDS[i]["w"] for i in b["emphasis"]}
    assert "3000" in stressed and "subscriptions" in stressed
    assert b["slams"] and b["slams"][0]["text"].startswith("3000")
    assert "\U0001f92b" in {e["emoji"] for e in b["emoji"]}  # "secret:" via the keyword map
    assert {i["image"] for i in b["images"]} <= {"a", "b"}


class FakeClient:
    def __init__(self, reply: str | Exception) -> None:
        self.reply = reply
        self.messages = self

    def stream(self, **_: Any) -> Any:
        if isinstance(self.reply, Exception):
            raise self.reply
        msg = SimpleNamespace(
            content=[SimpleNamespace(text=self.reply)],
            usage=SimpleNamespace(input_tokens=11, output_tokens=7),
        )
        ctx = MagicMock()
        ctx.__enter__.return_value.get_final_message.return_value = msg
        return ctx


def test_write_beats_uses_the_model_when_it_answers() -> None:
    reply = (
        "```json\n"
        + json.dumps(
            {
                "emphasis": [3, 12],
                "emoji": [{"word": 12, "emoji": "\U0001f4f1"}],
                "punches": [{"word": 12}],
            }
        )
        + "\n```"
    )
    beats, usage, source = remotion.write_beats(FakeClient(reply), "m", WORDS, DUR)
    assert source == "llm"
    assert usage == {"input_tokens": 11, "output_tokens": 7}
    assert beats["emphasis"] == [3, 12]


@pytest.mark.parametrize(
    "reply",
    [
        RuntimeError("overloaded"),
        "no json here",
        json.dumps({"emphasis": "lots", "emoji": [{"word": "x"}]}),  # invalid spec
        json.dumps({"emphasis": [999], "slams": [{"word": 999, "text": "X"}]}),  # clamps to nothing
    ],
)
def test_write_beats_falls_back_to_the_rules(reply: str | Exception) -> None:
    beats, _, source = remotion.write_beats(FakeClient(reply), "m", WORDS, DUR)
    assert source == "rules"
    assert beats["emphasis"]


def test_write_beats_without_a_client_uses_the_rules() -> None:
    beats, usage, source = remotion.write_beats(None, "m", WORDS, DUR)
    assert source == "rules" and usage["input_tokens"] == 0 and beats["slams"]


# ── sound, props and the plan row ──
def test_sfx_cues_are_sorted_engine_cue_types() -> None:
    b = remotion.clamp(remotion.fallback_beats(WORDS, DUR), WORDS, DUR)
    cues = remotion.sfx_cues(b, DUR)
    assert [c["t"] for c in cues] == sorted(c["t"] for c in cues)
    assert {c["type"] for c in cues} <= {"pop", "whoosh", "impact"}
    assert sum(c["type"] == "impact" for c in cues) == len(b["slams"])


def test_minimal_plan_is_a_valid_engine_plan() -> None:
    style = preset("kinetic-remotion")
    b = remotion.clamp(remotion.fallback_beats(WORDS, DUR), WORDS, DUR)
    card = remotion.end_card({"name": "Rasika", "handle": "@rasika"}, DUR, "img/logo.png")
    plan = remotion.minimal_plan(style, WORDS, DUR, "en", b, card, "logo-id")
    parsed = Plan.model_validate(plan)
    assert parsed.endCard is not None and parsed.endCard.logoImageId == "logo-id"
    assert plan["videoModes"] == [{"t": 0, "mode": "full"}] and plan["elements"] == []
    assert remotion.end_card({}, DUR) is None


def test_props_name_real_font_files() -> None:
    style = preset("kinetic-remotion")
    b = remotion.clamp(remotion.fallback_beats(WORDS, DUR, ["i1"]), WORDS, DUR, ["i1"])
    props = remotion.build_props(style, WORDS, DUR, b, FONTS, None, {"i1": "img/i1.jpg"})
    assert props["fontFiles"] == {
        "Poppins": "Poppins-Bold.ttf",
        "Anton": "Anton.ttf",
        "Inter": "Inter.ttf",
    }
    assert all((FONTS / f).exists() for f in props["fontFiles"].values())
    assert [i["src"] for i in props["beats"]["images"]] == ["img/i1.jpg"]
    assert set(props) >= {"durationSec", "words", "beats", "palette", "endCard", "progressBar"}


def test_render_cmd_previews_at_half_scale(tmp_path: Path) -> None:
    s = SimpleNamespace(
        node_bin="node",
        remotion_dir=tmp_path,
        remotion_bundle=None,
        remotion_browser="/chrome",
        remotion_concurrency=2,
    )
    cmd = remotion.render_cmd(s, tmp_path / "p.json", tmp_path, tmp_path / "o.mp4", preview=True)  # type: ignore[arg-type]
    assert cmd[cmd.index("--scale") + 1] == "0.5"
    assert cmd[cmd.index("--bundle") + 1] == str(tmp_path / "dist" / "bundle")
    assert cmd[-4:] == ["--browser", "/chrome", "--concurrency", "2"]


# ── the pipeline branch ──
def plan_fixture(tmp_path: Path, style_preset: str) -> tuple[Mock, JobMessage]:
    pipe = Mock()
    pipe.work.return_value = tmp_path
    pipe.repo.project.return_value = {
        "style_preset": style_preset,
        "duration_sec": DUR,
        "brand": {},
    }
    pipe.repo.latest_transcript.return_value = {"words": WORDS, "language": "en"}
    pipe.repo.assets.return_value = []
    pipe.source.return_value = (tmp_path / "source.mp4", {})
    pipe._style_tokens.side_effect = lambda p, use_override=True: Pipeline._style_tokens(pipe, p)
    pipe._voice_notes.side_effect = lambda job, opts: opts
    job = JobMessage(job_id="j", project_id="p", user_id="u", type=JobType.PLAN)
    return pipe, job


def subject() -> Any:
    return SimpleNamespace(detections=0, wall_is_dark=False, wall_luma=None, as_plan_subject=dict)


def test_plan_routes_a_remotion_preset_past_the_engine_planner(tmp_path: Path) -> None:
    pipe, job = plan_fixture(tmp_path, "kinetic-remotion")
    with (
        patch("rasika_worker.pipeline.media.extract_keyframes", return_value=[]),
        patch("rasika_worker.pipeline.subject_from_keyframes", return_value=subject()),
    ):
        Pipeline.plan(pipe, job, Mock())
    pipe._render_remotion.assert_called_once()
    assert pipe._render_remotion.call_args.args[9] == "KineticPop"
    pipe.planner.assert_not_called()


def test_plan_keeps_engine_presets_on_the_planner(tmp_path: Path) -> None:
    pipe, job = plan_fixture(tmp_path, "ghost-kinetic")
    pipe.planner.return_value.plan.side_effect = RuntimeError("planner reached")
    with (
        patch("rasika_worker.pipeline.media.extract_keyframes", return_value=[]),
        patch("rasika_worker.pipeline.subject_from_keyframes", return_value=subject()),
        patch("rasika_worker.pipeline.ChromiumValidator"),
        pytest.raises(RuntimeError, match="planner reached"),
    ):
        Pipeline.plan(pipe, job, Mock())
    pipe._render_remotion.assert_not_called()


def test_render_remotion_keeps_a_plan_row_and_publishes_like_a_film(tmp_path: Path) -> None:
    pipe = Mock()
    pipe.work.return_value = tmp_path
    pipe.s.anthropic_api_key = ""
    pipe.s.fonts_dir = FONTS
    pipe.source.return_value = (tmp_path / "source.mp4", {})
    pipe.repo.insert_plan.return_value = 4
    logo = tmp_path / "logo.png"
    logo.write_bytes(b"png")
    job = JobMessage(job_id="j", project_id="p", user_id="u", type=JobType.PLAN)
    final = tmp_path / "remotion" / "final_1080.mp4"
    res = RenderResult(final, final, None, None, {"cues": []}, {"remotion_render_sec": 1.0}, 1)
    with (
        patch("rasika_worker.pipeline.media.run"),
        patch("rasika_worker.remotion.render_reel", return_value=res) as rr,
    ):
        Pipeline._render_remotion(
            pipe, job, Mock(), WORDS, DUR, "en", preset("kinetic-remotion"),
            {"name": "Rasika"}, {}, [{"id": "L", "path": str(logo), "logo": True}],
            "KineticPop", {},
        )  # fmt: skip
    plan, kwargs = pipe.repo.insert_plan.call_args.args[1], pipe.repo.insert_plan.call_args.kwargs
    assert kwargs["created_by"] == "remotion"
    assert kwargs["report"]["renderer"] == "remotion" and kwargs["report"]["beatsSource"] == "rules"
    Plan.model_validate(plan)
    props = rr.call_args.args[4]
    assert props["endCard"]["logo"] == "img/logo.png"
    assert (tmp_path / "remotion" / "img" / "logo.png").exists()
    assert rr.call_args.kwargs["composition"] == "KineticPop"
    pipe._publish_drawn.assert_called_once()
    assert pipe._publish_drawn.call_args.args[-1] == "remotion"
