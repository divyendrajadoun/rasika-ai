"""Worker entrypoint: Redis consumer loop with graceful shutdown, structured logs, a health check,
and the stage handlers from `pipeline.py` (probe · transcribe · render_preview · render_final ·
cleanup; `plan` is a Phase 5 stub)."""

from __future__ import annotations

import json
import logging
import signal
import sys
import threading
import time
import traceback
from collections.abc import Callable
from datetime import UTC, datetime

import redis
import structlog

from rasika_worker import __version__
from rasika_worker.db import JobStore
from rasika_worker.protocol import (
    UNTRACKED_JOBS,
    JobMessage,
    JobStatus,
    JobType,
    ProgressUpdate,
)
from rasika_worker.settings import Settings, get_settings

log = structlog.get_logger("rasika.worker")

Handler = Callable[[JobMessage, "Publisher"], None]


def configure_logging(level: str) -> None:
    logging.basicConfig(level=level.upper(), stream=sys.stdout, format="%(message)s")
    structlog.configure(
        processors=[
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso"),
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(logging.getLevelName(level.upper())),
    )


class Publisher:
    """Publishes progress to Redis pub/sub and persists it to Postgres (`jobs`, `projects`)."""

    def __init__(
        self, r: redis.Redis[str], job_id: str, project_id: str, store: JobStore | None = None
    ) -> None:
        self._r = r
        self._job_id = job_id
        self._project_id = project_id
        self._store = store
        self.stage = ""
        self.wait_sec = 0.0
        self._started = time.monotonic()
        self._last: tuple[JobStatus, int, str] | None = None
        self._last_at = time.monotonic()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        # heartbeat: a long stage (CPU transcription, a render chunk) must never look frozen —
        # every HEARTBEAT_SEC without a real update we re-publish the same state with elapsed time
        self._hb = threading.Thread(target=self._heartbeat, name="heartbeat", daemon=True)
        self._hb.start()

    HEARTBEAT_SEC = 15.0

    def _heartbeat(self) -> None:
        while not self._stop.wait(self.HEARTBEAT_SEC):
            with self._lock:
                if self._last is None or time.monotonic() - self._last_at < self.HEARTBEAT_SEC:
                    continue
                status, progress, message = self._last
                if status in (JobStatus.DONE, JobStatus.FAILED, JobStatus.CANCELED):
                    continue
                elapsed = int(time.monotonic() - self._started)
                base = message.split(" · still working")[0]
                self._publish(
                    status,
                    progress,
                    f"{base} · still working ({elapsed // 60}m {elapsed % 60:02d}s)",
                    {},
                )

    def close(self) -> None:
        self._stop.set()

    def _publish(
        self, status: JobStatus, progress: int, message: str, timings: dict[str, float]
    ) -> None:
        upd = ProgressUpdate(
            job_id=self._job_id,
            status=status,
            progress=progress,
            message=message,
            timings={
                "elapsed_sec": round(time.monotonic() - self._started, 3),
                **self.stage_times(),
                **timings,
            },
        )
        try:
            self._r.publish(f"rasika:progress:{self._job_id}", upd.model_dump_json())
        except Exception as exc:  # the heartbeat must never kill the job
            log.warning("publish_failed", error=str(exc))
        if self._store:
            self._store.update(
                self._job_id, self._project_id, status, progress, message, upd.timings
            )
        self._last_at = time.monotonic()

    def stage_times(self) -> dict[str, float]:
        if not self.stage:
            return {}
        return {
            f"queue_{self.stage}_sec": self.wait_sec,
            f"worker_{self.stage}_sec": round(time.monotonic() - self._started, 3),
        }

    def update(self, status: JobStatus, progress: int, message: str = "", **timings: float) -> None:
        key = (status, progress, message)
        if key == self._last and not timings:  # the render loop polls every second
            return
        with self._lock:
            self._last = key
            self._publish(status, progress, message, dict(timings))
        log.info("progress", job_id=self._job_id, status=status, progress=progress, message=message)

    def fail(self, error: str) -> None:
        self._stop.set()
        upd = ProgressUpdate(
            job_id=self._job_id, status=JobStatus.FAILED, progress=100, error=error
        )
        try:
            self._r.publish(f"rasika:progress:{self._job_id}", upd.model_dump_json())
        except Exception as exc:
            log.warning("publish_failed", error=str(exc))
        if self._store:
            self._store.update(
                self._job_id,
                self._project_id,
                JobStatus.FAILED,
                100,
                "",
                self.stage_times(),
                error=error,
            )
        log.error("job_failed", job_id=self._job_id, error=error)


def handle_noop(job: JobMessage, pub: Publisher) -> None:
    """Acknowledge-only handler (tests, and the Phase 0 smoke job)."""
    pub.update(JobStatus.PROBING, 10, "Looking at your video…")
    pub.update(JobStatus.DONE, 100, "Noop job acknowledged.")


class Worker:
    def __init__(self, settings: Settings, handlers: dict[JobType, Handler] | None = None) -> None:
        self.settings = settings
        self.redis: redis.Redis[str] = redis.Redis.from_url(
            settings.redis_url, decode_responses=True
        )
        self.store = JobStore(settings.database_url)
        self._handlers = handlers
        self._check_db = handlers is None
        self._stop = False

    @property
    def handlers(self) -> dict[JobType, Handler]:
        if self._handlers is None:
            from rasika_worker.pipeline import (
                Pipeline,
            )  # heavy imports (boto3, playwright) stay lazy

            self._handlers = Pipeline(self.settings, self.redis).handlers
        return self._handlers

    def stop(self, *_: object) -> None:
        log.info("shutdown_requested")
        self._stop = True

    def process(self, raw: str) -> None:
        try:
            job = JobMessage.model_validate_json(raw)
        except Exception as exc:  # malformed message: log and drop, never crash the loop
            log.error("bad_job_message", raw=raw[:500], error=str(exc))
            return
        # a style preview has no jobs row (and its project is a draft): nothing to check or record
        tracked = job.type not in UNTRACKED_JOBS
        if self._check_db and tracked:
            try:
                if not self.store.runnable(job.project_id, job.job_id, job.type.value):
                    log.info("skip_superseded_stage", job_id=job.job_id, stage=job.type)
                    return
            except Exception as exc:
                log.warning("job_check_unavailable", error=str(exc))
                self.redis.rpush(self.settings.job_queue, raw)
                time.sleep(2)
                return
        pub = Publisher(self.redis, job.job_id, job.project_id, self.store if tracked else None)
        pub.stage = job.type.value
        queued = job.enqueued_at
        if queued.tzinfo is None:
            queued = queued.replace(tzinfo=UTC)
        pub.wait_sec = max(0.0, round((datetime.now(UTC) - queued).total_seconds(), 3))
        handler = self.handlers[job.type]
        t0 = time.monotonic()
        try:
            handler(job, pub)
            log.info(
                "job_done", job_id=job.job_id, type=job.type, sec=round(time.monotonic() - t0, 3)
            )
            pub.close()
        except Exception as exc:
            user_facing = type(exc).__name__ == "PipelineError"
            tb = traceback.format_exc()
            pub.fail(str(exc) if user_facing else f"{type(exc).__name__}: {exc}")
            log.error("job_exception", job_id=job.job_id, type=job.type, traceback=tb)
            # a copy on disk as well, in case the process's stdout is what broke
            try:
                tb_dir = self.settings.work_dir / "_failures"
                tb_dir.mkdir(parents=True, exist_ok=True)
                (tb_dir / f"{job.job_id}.txt").write_text(tb, encoding="utf-8")
            except OSError:
                pass

    def run(self) -> None:
        s = self.settings
        s.work_dir.mkdir(parents=True, exist_ok=True)
        log.info(
            "worker_start",
            version=__version__,
            queue=s.job_queue,
            parallelism=s.effective_parallelism,
            work_dir=str(s.work_dir),
            engine=str(s.engine_bundle),
            whisper=f"{s.whisper_model}/{s.whisper_device}/{s.whisper_compute_type}",
        )
        signal.signal(signal.SIGTERM, self.stop)
        signal.signal(signal.SIGINT, self.stop)
        while not self._stop:
            try:
                item = self.redis.blpop([s.job_queue], timeout=s.queue_poll_sec)
            except redis.ConnectionError as exc:
                log.warning("redis_unavailable", error=str(exc))
                time.sleep(2)
                continue
            if item is None:
                continue
            _, raw = item
            self.process(raw)
        log.info("worker_stopped")


def healthcheck(settings: Settings) -> int:
    try:
        r: redis.Redis[bytes] = redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2)
        r.ping()
        return 0
    except Exception as exc:
        print(json.dumps({"healthy": False, "error": str(exc)}))
        return 1


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    settings = get_settings()
    configure_logging(settings.log_level)
    if "--healthcheck" in argv:
        return healthcheck(settings)
    Worker(settings).run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
