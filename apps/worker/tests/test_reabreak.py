"""rea-video's breakdown → Rasika's reference summary, and the silent fallback (no rea-video, no
network: the fixture is a real breakdown.json of rea-video's own 19 s `dual_role.mp4` sample,
decomposed offline without stems and pruned to the fields the parser reads)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from rasika_worker import reabreak, reference
from rasika_worker.planner import Planner, PlannerInput
from rasika_worker.settings import Settings

FIXTURE = Path(__file__).parent / "fixtures" / "reavideo_breakdown.json"


def breakdown() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return data


# ── the parser ──


def test_pace_and_shots() -> None:
    s = reabreak.summarise(breakdown())
    assert s["source"] == "rea-video" and s["duration_sec"] == 19.04 and s["vertical"]
    pace = s["pace"]
    assert pace["shots"] == 10
    assert pace["cuts"][:3] == [1.38, 2.83, 3.88] and len(pace["cuts"]) == 9
    assert pace["mean_shot_sec"] == 1.9 and pace["cuts_per_min"] == 28.4
    assert pace["transitions"] == {"start": 1, "cut": 9}
    assert pace["beat_synced"] is False and pace["cuts_on_beat_ratio"] == 0.0
    first, second = s["shots"][0], s["shots"][1]
    # zeros survive the clean-up of empty fields
    assert first["t0"] == 0.0 and first["move"] == "push-in" and first["camera"] == "moving"
    assert second["framing"] == "medium close-up" and second["subject"] == "face"
    assert "move" not in second  # a fixed shot has no move


def test_caption_treatment() -> None:
    cap = reabreak.summarise(breakdown())["captions"]
    assert cap["present"] and cap["lines"] == 8
    assert cap["style_hint"] == "phrase" and cap["words_per_line"] >= 3
    assert cap["fill"] == "white" and cap["outline"] == "black"
    # one line OCR read with a white box is not the lane's treatment
    assert "box" not in cap
    assert cap["band"] == "bottom" and 1650 <= cap["y_px"] <= 1760
    assert 50 <= cap["size_px"] <= 75
    assert cap["enter"]["cut"] >= 5


def test_text_lines_keep_timing_and_look_never_the_words() -> None:
    s = reabreak.summarise(breakdown())
    lines = s["text_lines"]
    kinds = {line["kind"] for line in lines}
    # words printed on things in the picture, and labels inside a screen recording, are dropped
    assert "scene" not in kinds and kinds <= {"subtitle", "title", "label"}
    sub = next(line for line in lines if line["kind"] == "subtitle" and line.get("enter"))
    assert sub["t1"] > sub["t0"] and sub["words"] >= 1
    assert sub["at"]["cx_px"] in range(400, 700) and sub["fill_name"] == "white"
    assert sub["outline"] == "black" and sub["enter"] == "cut" and sub["exit"] == "cut"
    blob = json.dumps(s, ensure_ascii=False)
    assert not any(0x3040 <= ord(c) <= 0x9FFF for c in blob)  # no reference text at all
    assert "text" not in sub


def test_overlays_music_and_sfx() -> None:
    s = reabreak.summarise(breakdown())
    (sticker,) = s["overlays"]
    assert sticker["kind"] == "static_sticker" and sticker["t0"] == 0.1 and sticker["t1"] == 2.7
    assert sticker["at"] == {"x": 60.0, "y": 8.6, "w": 20.0, "h": 17.1, "cx_px": 756, "cy_px": 329}
    assert sticker["crosses_cut"] and sticker["with_line"] == "during"
    assert s["music"] == {
        "present": True,
        "bpm": 121.6,
        "start": 0.0,
        "end": 10.48,
        "section_changes": [4.5, 9.0],
    }
    times = [e["t"] for e in s["sfx"]]
    assert times == sorted(times) and len(times) == len(set(times))
    assert all(b - a >= 0.25 for a, b in zip(times, times[1:], strict=False))
    assert {"t": 10.76, "type": "pop", "on": "subtitle_in", "confidence": "low"} in s["sfx"]
    assert s["sfx_on"] == {"subtitle_in": 2}


def test_dedupes_sfx_within_a_quarter_second() -> None:
    b = {
        "audio": {"sfx": {"events": [{"t": 1.0, "type": "pop"}, {"t": 3.0, "type": "whoosh"}]}},
        "packaging": {"sfx_anchored": [{"t": 1.1, "type": "ding", "anchor": 'text "x" appears'}]},
    }
    assert [e["t"] for e in reabreak.summarise(b)["sfx"]] == [1.0, 3.0]


def test_garbage_and_empty_breakdowns_do_not_raise() -> None:
    empty = reabreak.summarise({})
    assert empty["captions"] == {"present": False} and empty["shots"] == []
    assert empty["music"] == {"present": False}
    odd = reabreak.summarise(
        {
            "source": {"duration": "12"},
            "shots": [None, {"start": "x", "aspects": []}],
            "packaging": {"text_cues": [{"kind": "subtitle", "bbox": [1, 2]}], "stickers": "no"},
            "audio": {"music": [], "sfx": {"events": [{"t": None}]}},
        }
    )
    assert odd["duration_sec"] == 12.0 and odd["captions"]["lines"] == 1


def test_caption_style_hints() -> None:
    def cue(text: str, **style: Any) -> dict[str, Any]:
        return {"kind": "subtitle", "text": text, "t0": 1, "t1": 2, "style": style}

    def hint(*cues: dict[str, Any]) -> str:
        b = {"packaging": {"text_cues": list(cues)}}
        return str(reabreak.summarise(b)["captions"]["style_hint"])

    assert hint(cue("WOW"), cue("yes"), cue("go")) == "one-word"
    assert hint(cue("this is it", box=True, box_name="black")) == "box"
    assert (
        hint(
            cue("say it loud", multicolor=True, highlight_name="yellow", highlight_timing="spoken")
        )
        == "karaoke"
    )


# ── the prompt sections ──


def test_planner_brief_scales_the_reference_onto_this_reel() -> None:
    s = reabreak.summarise(breakdown())
    text = reabreak.planner_brief(s, 38.08)  # twice as long as the reference
    assert text.startswith("## Reference breakdown")
    timeline = json.loads(text.rsplit("\n\n", 1)[1])
    assert timeline["scale"] == 2.0
    assert timeline["visual_changes_at"][:2] == [2.76, 5.66]
    assert timeline["overlays"][0]["t0"] == 0.2 and timeline["overlays"][0]["t1"] == 5.4
    assert timeline["sfx"][0]["t"] == pytest.approx(8.84)
    facts = json.loads(text.rsplit("\n\n", 2)[1])
    assert facts["captions"]["style_hint"] == "phrase" and "cuts" not in facts["pace"]


def test_evidence_for_the_style_director() -> None:
    text = reabreak.evidence(reabreak.summarise(breakdown()))
    assert "captionStyle" in text and "sfxKit" in text
    data = json.loads(text.rsplit("\n\n", 1)[1])
    assert set(data) >= {"pace", "captions", "overlays", "music", "sfx"}


class _Messages:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        text = json.dumps({"motion": {"direction": "cut fast", "camera": "cut"}})
        return SimpleNamespace(
            content=[SimpleNamespace(text=text)],
            usage=SimpleNamespace(input_tokens=1, output_tokens=1),
        )


def _report() -> reference.ReferenceReport:
    return reference.ReferenceReport(
        duration_sec=19.0,
        cuts=[1.4, 2.8],
        shot_lengths=[1.4, 1.4, 16.2],
        mean_shot_sec=6.3,
        median_shot_sec=1.4,
        cuts_per_min=6.3,
        brightness=0.3,
        dark_ratio=0.3,
        colourfulness=0.4,
        dominant=["#000000"],
        stills=[],
    )


def _preset() -> dict[str, Any]:
    root = Path(__file__).resolve().parents[3]
    path = root / "packages" / "schema" / "presets" / "noir-minimal.json"
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


@pytest.mark.parametrize("with_breakdown", [True, False])
def test_style_director_sees_the_breakdown_only_when_it_ran(with_breakdown: bool) -> None:
    msgs = _Messages()
    client = SimpleNamespace(messages=msgs)
    bd = reabreak.summarise(breakdown()) if with_breakdown else None
    tokens, _ = reference.propose_style(client, "m", _report(), _preset(), "camera", None, bd)
    assert tokens["motion"]["camera"] == "cut"
    texts = [p["text"] for p in msgs.calls[0]["messages"][0]["content"] if p["type"] == "text"]
    has = any(t.startswith("## Shot-by-shot breakdown") for t in texts)
    assert has is with_breakdown


def _planner_input(options: dict[str, Any]) -> PlannerInput:
    return PlannerInput(
        duration_sec=38.08,
        language="en",
        words=[{"w": "hi", "t": 0.2}],
        subject={},
        style={},
        style_text=None,
        brand={},
        images=[],
        keyframes=[],
        options=options,
    )


def test_planner_gets_its_own_section_not_a_copy_in_the_options() -> None:
    p = Planner(Settings(ANTHROPIC_API_KEY="x"), SimpleNamespace())
    bd = reabreak.summarise(breakdown())
    parts = p._user_content(_planner_input({"source": "reference", "referenceBreakdown": bd}))
    texts = [x["text"] for x in parts if x["type"] == "text"]
    assert sum(t.startswith("## Reference breakdown") for t in texts) == 1
    assert "referenceBreakdown" not in texts[0] and '"source": "reference"' in texts[0]
    # a project that is no longer matching a reference ignores a stale breakdown
    parts = p._user_content(_planner_input({"source": "upload", "referenceBreakdown": bd}))
    assert not any(x.get("text", "").startswith("## Reference breakdown") for x in parts)


# ── running it, and falling back ──


def test_command_is_offline_and_deterministic(tmp_path: Path) -> None:
    cmd = reabreak.command("py", tmp_path / "ref.mp4", tmp_path / "out", "en", stems=False)
    assert cmd[:5] == ["py", "-I", "-m", "rea_video", "decompose"]
    for flag in ("--no-vlm", "--no-whole", "--no-survey", "--no-moments", "--no-asr"):
        assert flag in cmd
    assert "--no-stems" in cmd and cmd[-2:] == ["--ocr-lang", "en"]
    assert "--no-stems" not in reabreak.command("py", tmp_path, tmp_path)


def test_child_env_carries_no_secrets(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-secret")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@h/db")
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    monkeypatch.setenv("REA_VLM_API_KEY", "v")
    monkeypatch.setenv("REA_VIDEO_MODELS", "")  # blank in an env file: must not be passed on
    env = reabreak.child_env(tmp_path, None, 4)
    joined = json.dumps(env)
    assert "sk-secret" not in joined and "postgresql" not in joined
    assert "GEMINI_API_KEY" not in env and "REA_VLM_API_KEY" not in env
    assert "REA_VIDEO_MODELS" not in env
    assert env["REA_VIDEO_HOME"] == str(tmp_path) and env["REA_VIDEO_THREADS"] == "4"
    env = reabreak.child_env(tmp_path, Path("/models/rea-video"))
    assert env["REA_VIDEO_MODELS"] == str(Path("/models/rea-video"))


def _fake_command(script: str) -> Any:
    def command(python: str, src: Path, out: Path, ocr_lang: str = "en", stems: bool = True):
        return [sys.executable, "-c", script, str(out)]

    return command


def test_run_decompose_reads_the_breakdown(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    script = (
        "import sys, pathlib, shutil; o = pathlib.Path(sys.argv[1]); o.mkdir(parents=True); "
        f"shutil.copy({str(FIXTURE)!r}, o / 'breakdown.json')"
    )
    monkeypatch.setattr(reabreak, "command", _fake_command(script))
    data = reabreak.run_decompose(tmp_path / "ref.mp4", tmp_path, timeout_sec=60)
    assert data["tool"]["name"] == "rea-video"


def test_run_decompose_times_out(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(reabreak, "command", _fake_command("import time; time.sleep(30)"))
    with pytest.raises(reabreak.ReaBreakTimeoutError):
        reabreak.run_decompose(tmp_path / "ref.mp4", tmp_path, timeout_sec=1)


def test_run_decompose_failure_and_missing_output(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(reabreak, "command", _fake_command("raise SystemExit(3)"))
    with pytest.raises(reabreak.ReaBreakError, match="failed"):
        reabreak.run_decompose(tmp_path / "ref.mp4", tmp_path)
    monkeypatch.setattr(reabreak, "command", _fake_command("pass"))
    with pytest.raises(reabreak.ReaBreakError, match="no readable breakdown"):
        reabreak.run_decompose(tmp_path / "ref.mp4", tmp_path)


def test_analyse_without_rea_video_is_none(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(reabreak, "available", lambda python=None: False)

    def never(*a: Any, **k: Any) -> Any:
        raise AssertionError("must not run")

    monkeypatch.setattr(reabreak, "run_decompose", never)
    assert reabreak.analyse(tmp_path / "ref.mp4", tmp_path) is None


def test_analyse_retries_once_without_stems(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(reabreak, "available", lambda python=None: True)
    calls: list[bool] = []

    def run(src: Path, work: Path, **kw: Any) -> dict[str, Any]:
        calls.append(kw["stems"])
        (work / "reabreak").mkdir(exist_ok=True)
        if kw["stems"]:
            raise reabreak.ReaBreakError("MemoryError in the effects stem")
        return breakdown()

    monkeypatch.setattr(reabreak, "run_decompose", run)
    s = reabreak.analyse(tmp_path / "ref.mp4", tmp_path)
    assert calls == [True, False] and s is not None and s["pace"]["shots"] == 10
    assert not (tmp_path / "reabreak").exists()  # its frames and stems are cleaned up


def test_analyse_falls_back_on_failure_timeout_and_bad_output(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(reabreak, "available", lambda python=None: True)
    calls: list[bool] = []

    def fail(src: Path, work: Path, **kw: Any) -> dict[str, Any]:
        calls.append(kw["stems"])
        raise reabreak.ReaBreakError("boom")

    monkeypatch.setattr(reabreak, "run_decompose", fail)
    assert reabreak.analyse(tmp_path / "ref.mp4", tmp_path) is None and calls == [True, False]

    calls.clear()

    def slow(src: Path, work: Path, **kw: Any) -> dict[str, Any]:
        calls.append(kw["stems"])
        raise reabreak.ReaBreakTimeoutError("timed out")

    monkeypatch.setattr(reabreak, "run_decompose", slow)
    assert reabreak.analyse(tmp_path / "ref.mp4", tmp_path) is None and calls == [True]

    monkeypatch.setattr(reabreak, "run_decompose", lambda *a, **k: {"shots": 5})
    monkeypatch.setattr(reabreak, "summarise", lambda b: 1 / 0)
    assert reabreak.analyse(tmp_path / "ref.mp4", tmp_path) is None


def test_pipeline_skips_it_when_switched_off(tmp_path: Path) -> None:
    from rasika_worker.pipeline import Pipeline

    pipe = SimpleNamespace(s=Settings(REA_VIDEO_ENABLED="false"))
    out = Pipeline._reference_breakdown(pipe, tmp_path / "r.mp4", tmp_path, None, {})  # type: ignore[arg-type]
    assert out is None


def test_pipeline_never_fails_the_job(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from rasika_worker.pipeline import Pipeline

    def boom(*a: Any, **k: Any) -> Any:
        raise RuntimeError("unexpected")

    monkeypatch.setattr(reabreak, "analyse", boom)
    updates: list[tuple[Any, ...]] = []
    pub = SimpleNamespace(update=lambda *a, **k: updates.append(a))
    pipe = SimpleNamespace(s=Settings())
    timings: dict[str, float] = {}
    out = Pipeline._reference_breakdown(pipe, tmp_path / "r.mp4", tmp_path, pub, timings)  # type: ignore[arg-type]
    assert out is None and timings["reference_breakdown_ok"] == 0.0 and updates


def test_long_references_are_sampled_over_the_whole_reel() -> None:
    cues = [
        {"kind": "subtitle", "text": "a b", "t0": i, "t1": i + 0.9, "style": {}} for i in range(100)
    ]
    shots = [{"start": i, "end": i + 1, "duration": 1} for i in range(100)]
    s = reabreak.summarise(
        {"source": {"duration": 100}, "shots": shots, "packaging": {"text_cues": cues}}
    )
    assert len(s["text_lines"]) == reabreak.MAX_LINES and s["text_lines"][-1]["t0"] >= 90
    assert len(s["shots"]) == reabreak.MAX_SHOTS and s["shots"][-1]["t0"] >= 90
    assert s["truncated"] and s["captions"]["lines"] == 100 and s["pace"]["shots"] == 100
    assert s["music"] == {"present": False}
