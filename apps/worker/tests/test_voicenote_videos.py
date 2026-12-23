"""The creator's voice notes (heard once, joined for the director) and how many AI images move."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from rasika_worker import imagegen, voicenote
from rasika_worker.pipeline import Pipeline
from rasika_worker.protocol import JobMessage, JobType


def test_join_prefixes_the_language() -> None:
    assert voicenote.join([("hi", "  mithai   dikhao "), ("hi", "offer bhi")]) == (
        "[hi] mithai dikhao\n\noffer bhi"
    )
    assert voicenote.join([("hi", "mithai"), ("en", "and the price")]) == (
        "[hi] mithai\n\n[en] and the price"
    )
    assert voicenote.join([("en", ""), ("", "no language")]) == "[auto] no language"
    assert voicenote.join([]) == ""
    assert len(voicenote.join([("en", "x " * 5000)])) == voicenote.MAX_CHARS


def test_cached_reads_the_assets_meta() -> None:
    assert voicenote.cached({"meta": {"transcript": "hello", "language": "en"}}) == ("en", "hello")
    assert voicenote.cached({"meta": {}}) is None
    assert voicenote.cached({}) is None


class FakeRepo:
    def __init__(self, notes: list[dict[str, Any]]) -> None:
        self.notes = notes
        self.merged: list[tuple[str, dict[str, Any]]] = []
        self.saved: list[dict[str, Any]] = []

    def assets(self, project_id: str, kind: str | None = None) -> list[dict[str, Any]]:
        assert kind == voicenote.KIND
        return self.notes

    def merge_asset_meta(self, asset_id: str, patch: dict[str, Any]) -> None:
        self.merged.append((asset_id, patch))

    def update_project(self, project_id: str, **fields: Any) -> None:
        self.saved.append(fields["style_options"])


def test_voice_notes_are_heard_once_and_saved(tmp_path: Path, monkeypatch: Any) -> None:
    from rasika_worker import media

    p = Pipeline.__new__(Pipeline)
    p.s = SimpleNamespace(work_dir=tmp_path, ffmpeg_bin="ffmpeg")  # type: ignore[assignment]
    p.repo = FakeRepo(  # type: ignore[assignment]
        [
            {"id": "a1", "storage_key": "u/x/p/y/voice/a1.webm", "meta": {}},
            {"id": "a2", "storage_key": "k2", "meta": {"transcript": "cached", "language": "hi"}},
        ]
    )
    downloads: list[str] = []
    p.storage = SimpleNamespace(  # type: ignore[assignment]
        download=lambda key, dest: downloads.append(key) or dest.write_bytes(b"x")
    )
    heard = SimpleNamespace(language="hi", text="naya offer")
    p._transcriber = SimpleNamespace(transcribe=lambda wav, hint: heard)  # type: ignore[assignment]
    monkeypatch.setattr(media, "to_audio16k", lambda ff, src, dest, max_sec: dest)
    job = JobMessage(job_id="j", project_id="p", user_id="u", type=JobType.TRANSCRIBE)

    opts = p._voice_notes(job, {"captions": True})
    assert opts == {"captions": True, "voiceNote": "[hi] naya offer\n\ncached"}
    assert downloads == ["u/x/p/y/voice/a1.webm"]  # the cached one is not heard again
    assert p.repo.merged == [("a1", {"transcript": "naya offer", "language": "hi"})]
    assert p.repo.saved == [opts]
    # nothing changed: nothing saved
    p.repo.notes[0]["meta"] = {"transcript": "naya offer", "language": "hi"}
    assert p._voice_notes(job, opts) == opts and len(p.repo.saved) == 1


def test_ai_video_count_animates_the_first_n() -> None:
    assert imagegen.animate_flags(4, {"aiVideoCount": 2}) == [True, True, False, False]
    # two moved on an earlier run: one more
    assert imagegen.animate_flags(3, {"aiVideoCount": 3}, already=2) == [True, False, False]
    assert imagegen.animate_flags(3, {"aiVideoCount": 99}) == [True] * 3  # held to 10
    assert imagegen.ai_video_count({"aiVideoCount": 99}) == imagegen.MAX_AI_VIDEOS == 10
    # the old switch still moves all of them; 0 or nothing means it decides
    assert imagegen.animate_flags(2, {"aiImageAnimate": True}) == [True, True]
    assert imagegen.animate_flags(2, {"aiImageAnimate": True, "aiVideoCount": 0}) == [True, True]
    assert imagegen.animate_flags(2, {}) == [False, False]
    assert imagegen.animate_flags(1, {"aiVideoCount": "x"}) == [False]
    assert imagegen.MAX_PER_REEL == 20


def test_to_animate_caps_own_photos_and_ai_images_apart() -> None:
    own = [{"id": f"o{i}", "meta": {"animate": "ai", "order": i}} for i in range(6)]
    ai = [
        {"id": f"a{i}", "meta": {"animate": "ai", "source": "ai", "order": 50 + i}}
        for i in range(12)
    ]
    still = [{"id": "s", "meta": {"source": "ai", "order": 70}}]
    got = [a["id"] for a in imagegen.to_animate([*ai, *still, *own])]
    assert got == [f"o{i}" for i in range(4)] + [f"a{i}" for i in range(10)]


def test_to_animate_old_switch_shares_the_web_limit() -> None:
    own = [{"id": f"o{i}", "meta": {"animate": "ai", "order": i}} for i in range(2)]
    ai = [
        {"id": f"a{i}", "meta": {"animate": "ai", "source": "ai", "order": 50 + i}}
        for i in range(6)
    ]
    got = [a["id"] for a in imagegen.to_animate([*ai, *own], separate=False)]
    assert got == ["o0", "o1", "a0", "a1"]


def test_ai_videos_are_happy_wan_at_480p_without_sound(monkeypatch: Any, tmp_path: Path) -> None:
    calls: list[tuple[str, str, dict[str, Any] | None]] = []

    def call(method: str, url: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        calls.append((method, url, body))
        if method == "POST":
            return {"status_url": "https://status"}
        return {"status": "failed"}

    hf = imagegen.Higgsfield("k", "s")
    monkeypatch.setattr(hf, "_call", call)
    monkeypatch.setattr(imagegen.time, "sleep", lambda s: None)
    with pytest.raises(RuntimeError):
        hf.animate("https://img", "move", tmp_path / "clip.mp4")
    method, url, body = calls[0]
    assert url.endswith("/alibaba/happy-wan/image-to-video")
    assert body is not None
    assert body["resolution"] == "480p" and body["generate_audio"] is False
    assert body["image_url"] == "https://img" and body["aspect_ratio"] == "9:16"
