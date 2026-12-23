"""AI Studio Shoot (sceneshift.py): the phrase split, the plan's validation and clamping, the
prompt and the request body, the upload flow and the generation's retry budget (Higgsfield
mocked: the real API is paid), the assembly command, and the pipeline's routing."""

from __future__ import annotations

import io
import json
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, Mock, patch

import pytest

from rasika_worker import imagegen, media, sceneshift
from rasika_worker.pipeline import Pipeline, PipelineError
from rasika_worker.plan import Plan
from rasika_worker.protocol import JobMessage, JobType

ROOT = Path(__file__).resolve().parents[3]
PRESET = json.loads((ROOT / "packages/schema/presets/ghost-clean.json").read_text(encoding="utf-8"))

# a 20 s talk: sentences with a long pause after each full stop, short gaps between words
SCRIPT = [
    "Yeh saree pure Banarasi silk hai.",
    "Haath se buni hui, asli zari ke saath.",
    "Shaadi ho ya festival, sab mein perfect lagegi.",
    "Abhi DM karo, stock limited hai!",
]


def words_of(
    sentences: list[str] = SCRIPT, step: float = 0.38, pause: float = 0.7
) -> list[dict[str, Any]]:
    out, t = [], 0.3
    for s in sentences:
        for w in s.split():
            out.append({"w": w, "t": round(t, 2), "end": round(t + step - 0.06, 2), "conf": 0.9})
            t += step
        t += pause
    return out


WORDS = words_of()
DUR = round(WORDS[-1]["end"] + 0.8, 2)


# ── phrases ──
def test_phrases_cut_between_words_and_cover_the_clip() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    assert phr[0].start == 0.0 and phr[-1].end == DUR
    for a, b in zip(phr, phr[1:], strict=False):
        assert a.end == b.start
    gaps = {g[0] for g in sceneshift.gaps(WORDS)}
    assert all(p.start in gaps for p in phr[1:])
    for p in phr[:-1]:
        assert sceneshift.PHRASE_MIN - 0.01 <= p.end - p.start <= sceneshift.PHRASE_MAX + 0.01
    # every word lands in exactly one phrase, in order, untouched
    assert " ".join(p.text for p in phr).split() == [w["w"] for w in WORDS]


def test_phrases_prefer_the_long_pause_after_a_full_stop() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    assert phr[0].text == "Yeh saree pure Banarasi silk hai."


def test_phrases_without_words_are_even_slices() -> None:
    phr = sceneshift.phrases([], 10.0)
    assert [(p.start, p.end) for p in phr] == [(0.0, 4.5), (4.5, 10.0)]
    assert all(p.text == "" for p in phr)


def test_said_keeps_the_words_exactly_and_quotes_safe() -> None:
    w = [{"w": 'say "hi"', "t": 0.1, "end": 0.4}, {"w": "हाँ!", "t": 0.5, "end": 0.8}]
    assert sceneshift.said(w, 0.0, 1.0) == "say 'hi' हाँ!"


# ── plan validation and clamping ──
def model_plan(**over: Any) -> dict[str, Any]:
    phr = sceneshift.phrases(WORDS, DUR)
    worlds = []
    for i, p in enumerate(phr):
        worlds.append(
            {
                "first_phrase": i,
                "last_phrase": i,
                "place": f"Place {i}, with details",
                "outfit": "a silk saree",
                "light": "warm",
                "product": "the saree on a mannequin",
                "shots": [
                    {
                        "start": p.start,
                        "end": p.start + 1.5,
                        "camera": "wide shot",
                        "action": "walks",
                    },
                    {
                        "start": p.start + 1.5,
                        "end": p.end,
                        "camera": "close shot",
                        "action": "talks",
                    },
                ],
            }
        )
    plan = {
        "person": "a woman in her 30s, long black hair",
        "person_kind": "woman",
        "speech_language": "Hindi and English",
        "look": "Premium commercial look.",
        "gestures": "new",
        "worlds": worlds,
    }
    plan.update(over)
    return plan


def test_clamp_makes_worlds_contiguous_on_phrase_boundaries() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    raw = model_plan()
    # the model skipped a phrase, overlapped another and ran past the end
    raw["worlds"][1]["first_phrase"] = 2
    raw["worlds"][2]["first_phrase"] = 1
    raw["worlds"][-1]["last_phrase"] = 99
    plan = sceneshift.clamp(sceneshift.ShootPlan.model_validate(raw), phr, DUR, WORDS)
    assert plan.worlds[0].start == 0.0 and plan.worlds[-1].end == DUR
    bounds = {p.start for p in phr} | {DUR}
    for a, b in zip(plan.worlds, plan.worlds[1:], strict=False):
        assert a.end == b.start and a.end in bounds and a.last_phrase + 1 == b.first_phrase
    assert plan.worlds[-1].last_phrase == len(phr) - 1


def test_clamp_joins_short_worlds_and_caps_the_count() -> None:
    words = words_of(SCRIPT * 3, pause=0.25)
    dur = round(words[-1]["end"] + 0.5, 2)
    phr = sceneshift.phrases(words, dur, lo=0.4, hi=1.2)  # tiny phrases: tiny worlds
    raw = {
        "worlds": [
            {"first_phrase": i, "last_phrase": i, "place": f"P{i} room", "shots": []}
            for i in range(len(phr))
        ]
    }
    plan = sceneshift.clamp(sceneshift.ShootPlan.model_validate(raw), phr, dur, words)
    assert len(plan.worlds) <= sceneshift.MAX_WORLDS
    assert all(w.end - w.start >= sceneshift.MIN_WORLD for w in plan.worlds)
    assert plan.worlds[-1].end == dur


def test_clamp_snaps_shot_cuts_to_word_gaps_and_keeps_them_touching() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    raw = model_plan()
    w0 = raw["worlds"][0]
    w0["shots"] = [
        {"start": -3, "end": 1.0, "camera": "wide shot"},
        {"start": 1.03, "end": 2.0, "camera": "medium shot"},
        {"start": 1.1, "end": 2.5, "camera": "too close to the last cut"},
        {"start": 2.2, "end": 9.0, "camera": "a fourth shot is dropped"},
    ]
    plan = sceneshift.clamp(sceneshift.ShootPlan.model_validate(raw), phr, DUR, WORDS)
    shots = plan.worlds[0].shots
    assert shots[0].start == plan.worlds[0].start and shots[-1].end == plan.worlds[0].end
    for a, b in zip(shots, shots[1:], strict=False):
        assert a.end == b.start and b.start - a.start >= sceneshift.MIN_SHOT
    gaps = {g[0] for g in sceneshift.gaps(WORDS)}
    assert all(s.start in gaps for s in shots[1:])
    assert len(shots) <= sceneshift.MAX_SHOTS


def test_clamp_caps_text_fields() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    raw = model_plan(person="x" * 900)
    raw["worlds"][0]["place"] = "y" * 900
    plan = sceneshift.clamp(sceneshift.ShootPlan.model_validate(raw), phr, DUR, WORDS)
    assert len(plan.person) <= 240 and len(plan.worlds[0].place) <= 160


def fake_client(reply: str | Exception) -> MagicMock:
    client = MagicMock()
    if isinstance(reply, Exception):
        client.messages.stream.side_effect = reply
        return client
    msg = SimpleNamespace(
        content=[SimpleNamespace(text=reply)],
        usage=SimpleNamespace(input_tokens=1200, output_tokens=400),
    )
    client.messages.stream.return_value.__enter__.return_value.get_final_message.return_value = msg
    return client


def test_write_plan_uses_the_model_and_forces_no_product_without_photos() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    client = fake_client(json.dumps(model_plan()))
    plan, usage, origin = sceneshift.write_plan(client, "m", phr, DUR, WORDS, [], [], "Diwali vibe")
    assert origin == "model" and usage["input_tokens"] == 1200
    assert all(w.product == "" for w in plan.worlds)
    sent = client.messages.stream.call_args.kwargs
    text = sent["messages"][0]["content"][-1]["text"]
    assert "Diwali vibe" in text and "Yeh saree pure Banarasi silk hai." in text
    assert "__MAX_WORLDS__" not in sent["system"] and "words are locked" in sent["system"]


@pytest.mark.parametrize("reply", ["not json", '{"worlds": []}', RuntimeError("API down")])
def test_write_plan_falls_back_to_the_rotation(reply: str | Exception) -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    plan, _, origin = sceneshift.write_plan(fake_client(reply), "m", phr, DUR, WORDS, [], [])
    assert origin == "fallback"
    assert plan.worlds[0].start == 0.0 and plan.worlds[-1].end == DUR
    assert all(len(w.shots) >= 1 for w in plan.worlds)


def test_fallback_without_a_client_builds_product_worlds() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    plan, _, origin = sceneshift.write_plan(None, "m", phr, DUR, WORDS, [], [("Saree", None)])
    assert origin == "fallback" and all(w.product for w in plan.worlds)
    assert all(w.end - w.start >= 3.0 or w is plan.worlds[-1] for w in plan.worlds)


# ── the prompt and the request ──
def built(labels: list[str] | None = None) -> str:
    phr = sceneshift.phrases(WORDS, DUR)
    plan = sceneshift.clamp(sceneshift.ShootPlan.model_validate(model_plan()), phr, DUR, WORDS)
    return sceneshift.build_prompt(plan, WORDS, DUR, labels or [])


def test_prompt_follows_the_one_prompt_formula_with_the_exact_words() -> None:
    text = built(["Maroon saree", "Gold border"])
    n = sceneshift.gen_seconds(DUR)
    assert text.startswith(f"{n}-second clip, 9:16 vertical, photoreal live action.")
    assert "The first image is this person's face and identity: a woman in her 30s" in text
    assert 'The next 2 images are the product ("Maroon saree", "Gold border")' in text
    assert "The audio is the voice. She speaks the script below word for word" in text
    assert "Do not change, translate, add or drop any word." in text
    for s in SCRIPT:
        assert s in text  # the script is written in exactly as spoken
    assert text.rstrip().endswith(f"the last shot ends at {n}s.")
    assert "no logos except those printed on the product itself" in text


def test_prompt_without_products_bans_logos_and_names_no_product() -> None:
    text = built()
    assert "product" not in text.split("Shots and script:")[0]
    assert "no on-screen text, captions, logos or watermark" in text


def test_prompt_is_capped() -> None:
    phr = sceneshift.phrases(WORDS, DUR)
    raw = model_plan(look="z" * 240)
    for w in raw["worlds"]:
        w["place"], w["light"] = "p" * 160, "l" * 100
        for s in w["shots"]:
            s["action"] = "a" * 120
    plan = sceneshift.clamp(sceneshift.ShootPlan.model_validate(raw), phr, DUR, WORDS * 1)
    many = words_of(SCRIPT * 8, step=0.05, pause=0.05)
    assert len(sceneshift.build_prompt(plan, many, DUR, ["x" * 60] * 6)) <= sceneshift.PROMPT_CAP


@pytest.mark.parametrize(
    ("dur", "want"), [(30.0, 30), (30.02, 30), (30.4, 31), (1.2, 2), (45.4, 45)]
)
def test_generation_seconds_round_up_within_the_model_range(dur: float, want: int) -> None:
    assert sceneshift.gen_seconds(dur) == want


def test_request_body_is_480p_vertical_without_generated_audio() -> None:
    body = sceneshift.request_body(
        "prompt", 30.4, "https://f/v.mp4", "https://f/face.jpg", "https://f/v.wav",
        ["https://f/p1.jpg", "https://f/p2.jpg"],
    )  # fmt: skip
    assert body == {
        "prompt": "prompt",
        "video_urls": ["https://f/v.mp4"],
        "image_urls": ["https://f/face.jpg", "https://f/p1.jpg", "https://f/p2.jpg"],
        "audio_urls": ["https://f/v.wav"],
        "duration": 31,
        "resolution": "480p",
        "aspect_ratio": "9:16",
        "generate_audio": False,
        "mode": "omni_reference",
    }
    assert sceneshift.REF_PATH == "alibaba/happy-wan/reference-to-video"


def test_cost_is_reference_plus_output_seconds() -> None:
    assert sceneshift.cost_usd(45.0) == 4.5
    assert sceneshift.cost_usd(20.0) == 2.0


# ── the upload flow ──
class Resp(io.BytesIO):
    def __enter__(self) -> Resp:
        return self

    def __exit__(self, *a: object) -> None:
        return None


def test_upload_puts_the_bytes_with_exactly_the_given_headers(tmp_path: Path) -> None:
    f = tmp_path / "ref.mp4"
    f.write_bytes(b"video-bytes")
    seen: list[Any] = []

    def urlopen(req: Any, timeout: float = 0) -> Resp:
        seen.append(req)
        if req.get_method() == "POST":
            return Resp(
                json.dumps(
                    {
                        "public_url": "https://cdn.example/u/ref.mp4",
                        "upload_url": "https://bucket.example/put?sig=1",
                        "upload_headers": {"Content-Type": "video/mp4", "x-amz-acl": "public-read"},
                    }
                ).encode()
            )
        return Resp(b"")

    with patch.object(imagegen.urllib.request, "urlopen", side_effect=urlopen):
        url = imagegen.Higgsfield("k", "s").upload_file(f, "video/mp4")
    assert url == "https://cdn.example/u/ref.mp4"
    ask, put = seen
    assert ask.full_url == "https://api.higgsfield.ai/files/generate-upload-url"
    assert ask.get_header("Authorization") == "Key k:s"
    assert json.loads(ask.data) == {"content_type": "video/mp4"}
    assert put.get_method() == "PUT" and put.full_url == "https://bucket.example/put?sig=1"
    assert put.data == b"video-bytes"
    assert {k.lower(): v for k, v in put.header_items()} == {
        "content-type": "video/mp4",
        "x-amz-acl": "public-read",
    }  # no Higgsfield credentials on the storage PUT


def test_upload_without_a_url_fails(tmp_path: Path) -> None:
    f = tmp_path / "a.wav"
    f.write_bytes(b"x")
    hf = imagegen.Higgsfield("k", "s")
    with patch.object(hf, "_call", return_value={"public_url": "x"}), pytest.raises(RuntimeError):
        hf.upload_file(f, "audio/wav")


def test_upload_refs_names_each_type(tmp_path: Path) -> None:
    hf = Mock()
    hf.upload_file.side_effect = lambda p, t: f"https://f/{p.name}"
    refs = sceneshift.Refs(
        tmp_path / "r.mp4", tmp_path / "f.jpg", tmp_path / "v.wav", [tmp_path / "p.jpg"]
    )
    assert sceneshift.upload_refs(hf, refs) == (
        "https://f/r.mp4", "https://f/f.jpg", "https://f/v.wav", ["https://f/p.jpg"],
    )  # fmt: skip
    assert [c.args[1] for c in hf.upload_file.call_args_list] == [
        "video/mp4", "image/jpeg", "audio/wav", "image/jpeg",
    ]  # fmt: skip


# ── the generation and its retry budget ──
SUBMIT = {
    "status": "queued",
    "request_id": "r1",
    "status_url": "https://api/s/r1",
    "cancel_url": "https://api/c/r1",
}


def fake_hf(statuses: list[str]) -> Mock:
    """Each submit is followed by one status poll answer from `statuses`, in order."""
    hf = Mock()
    answers = iter(statuses)
    calls: list[tuple[str, str]] = []

    def call(method: str, url: str, body: Any = None) -> dict[str, Any]:
        calls.append((method, url))
        if method == "POST" and url.endswith(sceneshift.REF_PATH):
            return dict(SUBMIT)
        if method == "GET":
            st = next(answers)
            return (
                {"status": st, "video": {"url": "https://out/v.mp4"}}
                if st == "completed"
                else {"status": st}
            )
        return {}

    hf._call.side_effect = call
    hf.calls = calls
    return hf


def run_shoot(hf: Mock, tmp_path: Path, **kw: Any) -> tuple[Path, int]:
    with patch.object(sceneshift.urllib.request, "urlopen", return_value=Resp(b"mp4" * 500)):
        return sceneshift.shoot(
            hf, {"prompt": "p"}, tmp_path / "take.mp4", sleep=lambda s: None, **kw
        )


def submits(hf: Mock) -> int:
    return sum(1 for m, u in hf.calls if m == "POST" and u.endswith(sceneshift.REF_PATH))


def test_shoot_polls_until_completed_and_downloads(tmp_path: Path) -> None:
    hf = fake_hf(["queued", "in_progress", "completed"])
    ticks: list[str] = []
    got, tries = run_shoot(hf, tmp_path, on_tick=lambda e, s: ticks.append(s))
    assert tries == 1 and got.read_bytes().startswith(b"mp4")
    assert ticks == ["queued", "in_progress", "completed"]
    assert hf.calls[0] == ("POST", "https://api.higgsfield.ai/" + sceneshift.REF_PATH)


def test_shoot_retries_a_failure_once(tmp_path: Path) -> None:
    hf = fake_hf(["failed", "completed"])
    _, tries = run_shoot(hf, tmp_path)
    assert tries == 2 and submits(hf) == 2


def test_shoot_gives_up_after_one_retry_with_a_user_message(tmp_path: Path) -> None:
    hf = fake_hf(["nsfw", "nsfw", "completed"])
    with pytest.raises(sceneshift.ShootError, match="unsafe"):
        run_shoot(hf, tmp_path)
    assert submits(hf) == 2
    hf = fake_hf(["failed", "canceled"])
    with pytest.raises(sceneshift.ShootError, match="twice"):
        run_shoot(hf, tmp_path)


def test_shoot_reruns_once_on_a_clear_identity_mismatch(tmp_path: Path) -> None:
    hf = fake_hf(["completed", "completed"])
    verdicts = iter([False, False])
    got, tries = run_shoot(hf, tmp_path, check=lambda p: next(verdicts))
    assert tries == 2 and submits(hf) == 2 and got.name == "take.mp4"  # never a third try


def test_identity_rerun_that_fails_keeps_the_first_result(tmp_path: Path) -> None:
    hf = fake_hf(["completed", "failed"])
    got, tries = run_shoot(hf, tmp_path, check=lambda p: False)
    assert got.name == "take_try1.mp4" and got.exists() and tries == 2


def test_shoot_timeout_cancels_and_is_not_retried(tmp_path: Path) -> None:
    hf = fake_hf(["queued"] * 50)
    clock = iter(range(0, 10_000, 100))
    with pytest.raises(sceneshift.ShootError, match="too long"):
        run_shoot(hf, tmp_path, timeout_s=1000, clock=lambda: float(next(clock)))
    assert ("POST", SUBMIT["cancel_url"]) in hf.calls and submits(hf) == 1


def test_same_person_only_says_no_on_a_clear_no(tmp_path: Path) -> None:
    img = tmp_path / "f.jpg"
    img.write_bytes(b"jpg")

    def client(answer: str | Exception) -> MagicMock:
        c = MagicMock()
        if isinstance(answer, Exception):
            c.messages.create.side_effect = answer
        else:
            c.messages.create.return_value = SimpleNamespace(content=[SimpleNamespace(text=answer)])
        return c

    assert sceneshift.same_person(client('{"same_person": "no"}'), "m", img, [img]) is False
    assert sceneshift.same_person(client('{"same_person": "yes"}'), "m", img, [img]) is True
    assert sceneshift.same_person(client('{"same_person": "unsure"}'), "m", img, [img]) is None
    assert sceneshift.same_person(client(RuntimeError("down")), "m", img, [img]) is None


# ── the face still ──
def test_pick_face_prefers_a_large_sharp_face() -> None:
    p = Path("x.jpg")
    cands: list[tuple[Path, tuple[int, int, int, int] | None, float]] = [
        (p, None, 0.0),
        (p, (0, 0, 100, 100), 900.0),  # small and crisp
        (p, (0, 0, 300, 300), 250.0),  # large and sharp enough
        (p, (0, 0, 320, 320), 5.0),  # large and blurred
    ]
    assert sceneshift.pick_face(cands) == 2
    assert sceneshift.pick_face([(p, None, 0.0)]) == -1


def test_face_crop_is_head_and_shoulders_inside_the_frame() -> None:
    left, top, w, h = sceneshift.face_crop((400, 500, 300, 300), 1080, 1920)
    assert left >= 0 and top >= 0 and left + w <= 1080 and top + h <= 1920
    assert left <= 400 and left + w >= 700 and top <= 500 and top + h >= 800
    assert abs(h / w - 1.25) < 0.02
    left, top, w, h = sceneshift.face_crop((900, 10, 300, 300), 1080, 1920)  # at the edge
    assert left + w <= 1080 and top >= 0


# ── the assembly ──
def test_assemble_cmd_fits_the_frames_and_keeps_only_the_original_voice(tmp_path: Path) -> None:
    cmd = sceneshift.assemble_cmd(
        "ffmpeg", tmp_path / "g.mp4", tmp_path / "s.mov", tmp_path / "o.mp4", 30.47
    )
    graph = cmd[cmd.index("-filter_complex") + 1]
    assert "flags=lanczos" in graph and "pad=1080:1920" in graph and "tpad=stop_mode=clone" in graph
    assert "[1:a:0]" in graph and "[0:a" not in graph and media.LEVEL in graph
    assert cmd[cmd.index("-frames:v") + 1] == str(round(30.47 * 30))
    maps = [cmd[i + 1] for i, a in enumerate(cmd) if a == "-map"]
    assert maps == ["[v]", "[a]"]
    assert cmd[cmd.index("-i") + 1] == str(tmp_path / "g.mp4")


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not on PATH")
def test_assembly_runs_and_matches_the_source(tmp_path: Path) -> None:
    gen, src, out = tmp_path / "gen.mp4", tmp_path / "src.mp4", tmp_path / "out.mp4"
    # a 480p result a little short and silent-ish, a source with a tone
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=480x854:r=24:d=2",
         "-f", "lavfi", "-i", "sine=f=200:d=2", "-shortest", "-pix_fmt", "yuv420p", str(gen)],
        check=True,
    )  # fmt: skip
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=720x1280:r=30:d=2.4",
         "-f", "lavfi", "-i", "sine=f=440:d=2.4", "-shortest", "-pix_fmt", "yuv420p", str(src)],
        check=True,
    )  # fmt: skip
    media.run(sceneshift.assemble_cmd("ffmpeg", gen, src, out, 2.4))
    info = media.probe("ffprobe", out)
    assert info.display_size == (1080, 1920) and info.has_audio
    assert abs(info.duration_sec - 2.4) < 0.1


def test_length_note_flags_a_badly_off_result() -> None:
    assert sceneshift.length_note(30.0, 30.0) == ""
    assert "check lip sync" in sceneshift.length_note(24.0, 30.0)


def test_minimal_plan_is_a_valid_engine_plan() -> None:
    Plan.model_validate(sceneshift.minimal_plan(PRESET, 30.2, "hi"))


# ── routing ──
def test_routing_decision() -> None:
    assert sceneshift.is_shoot({"source": "shoot"})
    assert not sceneshift.is_shoot({"source": "take"})
    assert not sceneshift.is_shoot({})


def plan_fixture(tmp_path: Path, source: str) -> tuple[Mock, JobMessage]:
    pipe = Mock()
    pipe.work.return_value = tmp_path
    pipe.repo.project.return_value = {
        "style_preset": "ghost-clean",
        "style_options": {"source": source},
        "duration_sec": DUR,
        "brand": {},
    }
    pipe.repo.latest_transcript.return_value = {"words": WORDS, "language": "hi"}
    pipe.repo.assets.return_value = []
    pipe._voice_notes.side_effect = lambda job, opts: opts
    job = JobMessage(job_id="j", project_id="p", user_id="u", type=JobType.PLAN)
    return pipe, job


def test_plan_sends_a_shoot_to_the_studio_shoot_first(tmp_path: Path) -> None:
    pipe, job = plan_fixture(tmp_path, "shoot")
    Pipeline.plan(pipe, job, Mock())
    pipe._studio_shoot.assert_called_once()
    assert pipe._studio_shoot.call_args.args[3] == WORDS
    assert pipe._studio_shoot.call_args.args[4] == "hi"
    pipe.planner.assert_not_called()


def test_plan_shoot_goes_ahead_without_words(tmp_path: Path) -> None:
    pipe, job = plan_fixture(tmp_path, "shoot")
    pipe.repo.latest_transcript.return_value = {"words": [], "language": "hi"}
    Pipeline.plan(pipe, job, Mock())
    assert pipe._studio_shoot.call_args.args[3] == []


def test_plan_keeps_other_takes_off_the_shoot(tmp_path: Path) -> None:
    pipe, job = plan_fixture(tmp_path, "take")
    pipe.source.return_value = (tmp_path / "s.mp4", {})
    with (
        patch(
            "rasika_worker.pipeline.media.extract_keyframes",
            side_effect=RuntimeError("normal path"),
        ),
        pytest.raises(RuntimeError, match="normal path"),
    ):
        Pipeline.plan(pipe, job, Mock())
    pipe._studio_shoot.assert_not_called()


def test_transcribe_sends_a_shoot_straight_to_planning(tmp_path: Path) -> None:
    pipe = Mock()
    pipe.work.return_value = tmp_path
    (tmp_path / "audio16k.wav").write_bytes(b"wav")
    opts = {
        "source": "shoot",
        "cleanCut": True,
        "hookFirst": True,
        "autoEdit": True,
        "aiImages": True,
    }
    pipe.repo.project.return_value = {"style_options": opts, "brand": {}}
    pipe.repo.assets.return_value = []
    pipe.repo.insert_transcript.return_value = 3
    pipe.s.anthropic_api_key = ""
    pipe.s.auto_plan = False  # a shoot plans itself even with auto planning off
    pipe.transcriber.return_value.transcribe.return_value = SimpleNamespace(
        words=[SimpleNamespace(as_dict=lambda: WORDS[0])], language="hi", engine="x", notes=[]
    )
    pipe._voice_notes.side_effect = lambda job, o: o
    job = JobMessage(job_id="j", project_id="p", user_id="u", type=JobType.TRANSCRIBE)
    Pipeline.transcribe(pipe, job, Mock())
    pipe._clean_cut.assert_not_called()
    pipe._auto_pick.assert_not_called()
    pipe._ai_images.assert_not_called()
    pipe.enqueue.assert_called_once_with(job, JobType.PLAN, {"transcript_version": 3})


# ── the studio shoot step ──
def shoot_pipe(tmp_path: Path) -> tuple[Mock, JobMessage, Path]:
    pipe = Mock()
    pipe.work.return_value = tmp_path
    pipe.s.higgsfield_api_key, pipe.s.higgsfield_api_secret = "k", "s"
    pipe.s.anthropic_api_key = ""
    src = tmp_path / "source.mp4"
    src.write_bytes(b"source" * 100)
    pipe.source.return_value = (src, {})
    pipe._director_inputs.return_value = ([], [])
    pipe.repo.business_profile.return_value = {"name": "Baisa", "businessType": "saree shop"}
    pipe.repo.insert_plan.return_value = 2
    pipe._style_tokens.return_value = PRESET
    job = JobMessage(job_id="j", project_id="p", user_id="u", type=JobType.PLAN)
    return pipe, job, src


def test_studio_shoot_plans_shoots_and_publishes(tmp_path: Path) -> None:
    pipe, job, src = shoot_pipe(tmp_path)
    take = tmp_path / "take.mp4"
    take.write_bytes(b"x" * 2000)
    refs = sceneshift.Refs(tmp_path / "r.mp4", tmp_path / "f.jpg", tmp_path / "v.wav", [])
    project = {"duration_sec": DUR, "style_options": {"source": "shoot", "voiceNote": "Diwali"}}
    with (
        patch("rasika_worker.sceneshift.prepare_refs", return_value=refs),
        patch(
            "rasika_worker.sceneshift.upload_refs",
            return_value=("https://v", "https://f", "https://a", []),
        ),
        patch("rasika_worker.sceneshift.shoot", return_value=(take, 1)) as sh,
        patch("rasika_worker.pipeline.media.run") as run,
        patch("rasika_worker.pipeline.media.probe", return_value=SimpleNamespace(duration_sec=DUR)),
    ):
        Pipeline._studio_shoot(pipe, job, Mock(), project, WORDS, "hi")
    kwargs = pipe.repo.insert_plan.call_args.kwargs
    assert kwargs["created_by"] == "sceneshift" and kwargs["report"]["planSource"] == "fallback"
    assert SCRIPT[0] in kwargs["report"]["prompt"]
    Plan.model_validate(pipe.repo.insert_plan.call_args.args[1])
    body = sh.call_args.args[1]
    assert body["resolution"] == "480p" and body["generate_audio"] is False
    assert body["video_urls"] == ["https://v"] and body["image_urls"] == ["https://f"]
    assert "-filter_complex" in run.call_args.args[0]
    pipe._publish_drawn.assert_called_once()
    assert pipe._publish_drawn.call_args.args[-1] == "sceneshift"
    # a retry after a later failure reuses the paid-for result
    with (
        patch("rasika_worker.sceneshift.shoot") as again,
        patch("rasika_worker.pipeline.media.run"),
        patch("rasika_worker.pipeline.media.probe", return_value=SimpleNamespace(duration_sec=DUR)),
    ):
        Pipeline._studio_shoot(pipe, job, Mock(), project, WORDS, "hi")
    again.assert_not_called()


def test_studio_shoot_refuses_a_long_clip_and_a_missing_key(tmp_path: Path) -> None:
    pipe, job, _ = shoot_pipe(tmp_path)
    with pytest.raises(PipelineError, match="45 s"):
        Pipeline._studio_shoot(pipe, job, Mock(), {"duration_sec": 52.0}, WORDS, "en")
    pipe.s.higgsfield_api_secret = ""
    with pytest.raises(PipelineError, match="not switched on"):
        Pipeline._studio_shoot(pipe, job, Mock(), {"duration_sec": 20.0}, WORDS, "en")


def test_studio_shoot_turns_a_failed_generation_into_a_user_message(tmp_path: Path) -> None:
    pipe, job, _ = shoot_pipe(tmp_path)
    refs = sceneshift.Refs(tmp_path / "r.mp4", tmp_path / "f.jpg", tmp_path / "v.wav", [])
    with (
        patch("rasika_worker.sceneshift.prepare_refs", return_value=refs),
        patch("rasika_worker.sceneshift.upload_refs", return_value=("v", "f", "a", [])),
        patch("rasika_worker.sceneshift.shoot", side_effect=sceneshift.ShootError("twice")),
        pytest.raises(PipelineError, match="twice"),
    ):
        Pipeline._studio_shoot(pipe, job, Mock(), {"duration_sec": DUR}, WORDS, "en")
    pipe._publish_drawn.assert_not_called()


def test_probe_refuses_a_shoot_over_45_seconds(tmp_path: Path) -> None:
    pipe = Mock()
    pipe.work.return_value = tmp_path
    pipe.repo.project.return_value = {"style_options": {"source": "shoot"}}
    pipe.source.return_value = (tmp_path / "s.mp4", {"id": "a"})
    job = JobMessage(
        job_id="j",
        project_id="p",
        user_id="u",
        type=JobType.PROBE,
        payload={"max_duration_sec": 180},
    )
    info = SimpleNamespace(duration_sec=50.0)
    with (
        patch("rasika_worker.pipeline.media.probe", return_value=info),
        pytest.raises(PipelineError, match="up to 45 s"),
    ):
        Pipeline.probe(pipe, job, Mock())
