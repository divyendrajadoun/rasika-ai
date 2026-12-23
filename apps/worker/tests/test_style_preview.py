"""The 5 s style preview: its payload, its window, its Redis status, and a worker loop that runs it
without the jobs table."""

from __future__ import annotations

import json
from typing import Any

import pytest

from rasika_worker import stylepreview as sp
from rasika_worker.main import Publisher, Worker
from rasika_worker.protocol import UNTRACKED_JOBS, JobMessage, JobType
from rasika_worker.settings import Settings


class FakeRedis:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.kv: dict[str, tuple[str, int | None]] = {}
        self.published: list[tuple[str, str]] = []
        self.pushed: list[str] = []

    def set(self, key: str, value: str, ex: int | None = None) -> bool:
        if self.fail:
            raise ConnectionError("redis down")
        self.kv[key] = (value, ex)
        return True

    def publish(self, channel: str, msg: str) -> int:
        self.published.append((channel, msg))
        return 1

    def rpush(self, queue: str, raw: str) -> int:
        self.pushed.append(raw)
        return 1


def test_status_key_holds_json_for_a_day() -> None:
    r = FakeRedis()
    sp.write_status(r, "pv1", 40, "Rendering the preview…")
    raw, ttl = r.kv["rasika:stylepreview:pv1"]
    assert ttl == 24 * 3600
    assert json.loads(raw) == {
        "status": "working",
        "progress": 40,
        "message": "Rendering the preview…",
    }
    sp.write_status(r, "pv1", 100, "Preview ready", "done", key="u/a/p/b/style-preview/pv1.mp4")
    assert json.loads(r.kv["rasika:stylepreview:pv1"][0])["key"].endswith("pv1.mp4")
    sp.write_status(r, "pv1", 140, "x", "failed", error="Try another style.")
    failed = json.loads(r.kv["rasika:stylepreview:pv1"][0])
    assert failed["status"] == "failed" and failed["progress"] == 100
    assert failed["error"] == "Try another style." and "key" not in failed


def test_status_never_raises() -> None:
    sp.write_status(FakeRedis(fail=True), "pv1", 10, "x")
    sp.write_status(None, "pv1", 10, "x")


def test_parse_checks_the_payload() -> None:
    req = sp.parse({"source_key": "u/a/p/b/source.mp4", "preset": "bold-ad", "preview_id": "pv-1"})
    assert (req.preset, req.preview_id, req.seconds) == ("bold-ad", "pv-1", 5.0)
    assert sp.parse({**req.__dict__, "seconds": 60}).seconds == sp.SECONDS_MAX
    with pytest.raises(ValueError):
        sp.parse({"source_key": "k", "preset": "../../etc", "preview_id": "pv"})
    with pytest.raises(ValueError):
        sp.parse({"source_key": "", "preset": "bold-ad", "preview_id": "pv"})
    assert sp.preview_id({"preview_id": "../x"}) is None
    assert sp.preview_id({}) is None


def test_source_key_must_be_the_projects() -> None:
    prefix = "u/a/p/b"
    assert sp.key_allowed("other/key.mp4", prefix, ["other/key.mp4"])
    assert sp.key_allowed("u/a/p/b/source.mp4", prefix, [])
    assert not sp.key_allowed("u/a/p/c/source.mp4", prefix, [])
    assert not sp.key_allowed("u/a/p/b/../c/source.mp4", prefix, [])
    assert sp.storage_key(prefix, "pv1") == "u/a/p/b/style-preview/pv1.mp4"


def test_window_lets_the_last_word_finish() -> None:
    words = [
        {"w": "hello", "t": 0.2, "end": 0.6},
        {"w": "duniya", "t": 4.7, "end": 5.4},
        {"w": "later", "t": 5.6, "end": 6.0},
    ]
    dur, kept = sp.window(words, 5.0, 6.5)
    assert dur == 5.55 and [w["w"] for w in kept] == ["hello", "duniya"]
    # never past the cut, never more than a second longer
    assert sp.window(words, 5.0, 5.2)[0] == 5.2
    dur, kept = sp.window([{"w": "long", "t": 4.0, "end": 9.0}], 5.0, 9.5)
    assert dur == 6.0 and kept[0]["end"] == 6.0
    assert sp.window([], 5.0, 6.5) == (5.0, [])


def test_style_preview_runs_without_the_jobs_table(tmp_path: Any) -> None:
    seen: dict[str, Any] = {}

    def handler(job: JobMessage, pub: Publisher) -> None:
        seen[job.type.value] = pub._store

    class Store:
        def __init__(self) -> None:
            self.checked: list[str] = []

        def runnable(self, project_id: str, job_id: str, stage: str) -> bool:
            self.checked.append(stage)
            return True

        def update(self, *a: Any, **kw: Any) -> None:
            pass

    assert JobType.STYLE_PREVIEW in UNTRACKED_JOBS and JobType.PLAN not in UNTRACKED_JOBS
    w = Worker(Settings(WORKER_WORK_DIR=str(tmp_path)), handlers=dict.fromkeys(JobType, handler))
    w._check_db = True  # as in production
    store = Store()
    w.store = store  # type: ignore[assignment]
    w.redis = FakeRedis()  # type: ignore[assignment]
    for t in (JobType.STYLE_PREVIEW, JobType.PLAN):
        w.process(
            JobMessage(
                job_id=f"j-{t.value}",
                project_id="p",
                user_id="u",
                type=t,
                payload={"preview_id": "pv"},
            ).model_dump_json()
        )
    assert store.checked == ["plan"]  # the preview skipped the check
    assert seen["style_preview"] is None  # and writes nothing to Postgres
    assert seen["plan"] is store
