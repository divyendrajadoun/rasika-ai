"""A 5-second style preview on the user's own video (job type `style_preview`).

The web pushes a JobMessage straight onto the job queue with a fresh job_id that is not in the
`jobs` table, while the project is still a draft (the video is uploaded, nothing else has run):

    {"type": "style_preview", "job_id": "<new uuid>", "project_id": ..., "user_id": ...,
     "payload": {"source_key": ..., "preset": "<preset id>", "preview_id": "<id>", "seconds": 5}}

The worker cuts the first seconds of the take, hears them, plans them in that house style and
renders a small (540×960) mp4 with the voice, stored at
`{project_prefix}/style-preview/{preview_id}.mp4`. It never touches the jobs or projects tables
(no status change, no plan version). Progress is a Redis key the web polls:

    rasika:stylepreview:{preview_id} = {"status": "working" | "done" | "failed", "progress": 0-100,
                                        "message": "...", "key"?: "<storage key>", "error"?: "..."}

kept for 24 hours.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

import structlog

log = structlog.get_logger("rasika.worker.stylepreview")

STATUS_KEY = "rasika:stylepreview:{}"
TTL_SEC = 24 * 3600
#: the preview's length (payload `seconds`, held to this range) and the extra cut beyond it, so
#: a word running past the end can finish
SECONDS_DEFAULT, SECONDS_MIN, SECONDS_MAX = 5.0, 3.0, 8.0
LEAD_SEC, STRETCH_SEC = 1.5, 1.0
GENERIC_ERROR = "The preview could not be made. Try again, or pick another style."

_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SAFE_PRESET = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")


@dataclass
class Request:
    source_key: str
    preset: str
    preview_id: str
    seconds: float


def preview_id(payload: dict[str, Any]) -> str | None:
    """The payload's preview id when it is safe to use in a key and a path, else None."""
    pid = str(payload.get("preview_id") or "")
    return pid if _SAFE_ID.match(pid) else None


def parse(payload: dict[str, Any]) -> Request:
    """The payload checked; ValueError (a short message for the user) when it cannot be used."""
    pid = preview_id(payload)
    if not pid:
        raise ValueError("This preview has no valid id.")
    preset = str(payload.get("preset") or "")
    if not _SAFE_PRESET.match(preset):
        raise ValueError("Pick a style to preview.")
    key = str(payload.get("source_key") or "")
    if not key:
        raise ValueError("Upload your video first.")
    try:
        seconds = float(payload.get("seconds") or SECONDS_DEFAULT)
    except (TypeError, ValueError):
        seconds = SECONDS_DEFAULT
    seconds = max(SECONDS_MIN, min(SECONDS_MAX, seconds))
    return Request(key, preset, pid, seconds)


def key_allowed(key: str, prefix: str, known: list[str]) -> bool:
    """A source key the preview may read: one of the project's source videos, or a file under the
    project's own folder (a draft whose asset row is not written yet)."""
    if key in known:
        return True
    return key.startswith(prefix + "/") and ".." not in key.split("/")


def storage_key(prefix: str, pid: str) -> str:
    """Where the preview mp4 goes (`prefix`: storage.project_prefix(user_id, project_id))."""
    return f"{prefix}/style-preview/{pid}.mp4"


def window(
    words: list[dict[str, Any]], seconds: float, available: float
) -> tuple[float, list[dict[str, Any]]]:
    """The preview's length and its words: `seconds`, stretched (by at most STRETCH_SEC, never past
    the cut) so a word spoken across the end can finish; the words that start inside, their ends
    held to the length."""
    dur = min(seconds, available)
    for w in words:
        t, end = float(w.get("t", 0)), float(w.get("end") or w.get("t", 0))
        if t < dur < end:
            dur = min(end + 0.15, available, seconds + STRETCH_SEC)
    dur = round(max(1.0, dur), 3)
    kept = [
        {**w, "end": round(min(float(w.get("end") or w.get("t", 0)), dur), 3)}
        for w in words
        if float(w.get("t", 0)) < dur - 0.05
    ]
    return dur, kept


def status(
    progress: int,
    message: str,
    state: str = "working",
    key: str | None = None,
    error: str | None = None,
) -> dict[str, Any]:
    """The status object the web reads."""
    out: dict[str, Any] = {
        "status": state,
        "progress": max(0, min(100, int(progress))),
        "message": message,
    }
    if key:
        out["key"] = key
    if error:
        out["error"] = error
    return out


def write_status(
    r: Any,
    pid: str,
    progress: int,
    message: str,
    state: str = "working",
    key: str | None = None,
    error: str | None = None,
) -> None:
    """Set rasika:stylepreview:{pid} (24 h). Never raises: a status that cannot be written must not
    break the preview."""
    if r is None:
        log.warning("style_preview_no_redis", preview=pid)
        return
    try:
        r.set(
            STATUS_KEY.format(pid),
            json.dumps(status(progress, message, state, key, error)),
            ex=TTL_SEC,
        )
    except Exception as exc:
        log.warning("style_preview_status_failed", preview=pid, error=str(exc)[:200])
