"""Speaker cut-outs: the person matted out of the footage for the plan's `cutout` elements.

Robust Video Matting (Lin et al., GPL-3.0; `rvm_mobilenetv3_fp32.onnx` from the official v1.0.0
release) runs on onnxruntime's CPU provider over just the frames inside cut-out windows, plus
~0.3 s of warm-up before each so its recurrent state has settled on the person. It reads the
already extracted stage frames (frames/f%05d.jpg, so the matte lines up with the footage pixel for
pixel) and writes RGBA PNGs with the same numbering (cutout/f%05d.png, 1-based like the frames),
only for frames inside a window. The engine draws them in its cut-out layer.

Anything that goes wrong (no model, no onnxruntime, a bad frame) drops the cut-outs from the plan
with a warning: the reel renders with plain footage rather than failing.
"""

from __future__ import annotations

import copy
import shutil
import time
from pathlib import Path
from typing import Any

import structlog

from rasika_worker.settings import Settings

log = structlog.get_logger("rasika.worker.cutout")

WARMUP_SEC = 0.3
# a copy outside /models, for workers whose /models volume predates the model (see Dockerfile)
BUNDLED_MODEL = Path("/opt/rasika/models/rvm_mobilenetv3_fp32.onnx")


def cutout_elements(plan: dict[str, Any]) -> list[dict[str, Any]]:
    return [e for e in plan.get("elements") or [] if e.get("type") == "cutout"]


def cutout_windows(
    plan: dict[str, Any], fps: int, n_frames: int, warmup: float = WARMUP_SEC
) -> list[tuple[int, int, int]]:
    """Runs of 0-based frames to matte: (run_start, first_kept, end), end exclusive.

    `run_start` includes the warm-up; frames before `first_kept` are fed to the model but not
    written. Windows closer than the warm-up merge into one run (the recurrent state carries)."""
    spans: list[tuple[int, int]] = []
    for el in cutout_elements(plan):
        a = max(0, round(float(el["t0"]) * fps))
        b = min(n_frames, round(float(el["t1"]) * fps) + 1)
        if b > a:
            spans.append((a, b))
    spans.sort()
    w = round(warmup * fps)
    runs: list[list[int]] = []
    for a, b in spans:
        if runs and a - w <= runs[-1][2]:
            runs[-1][2] = max(runs[-1][2], b)
            continue
        runs.append([max(0, a - w), a, b])
    return [(r[0], r[1], r[2]) for r in runs]


def kept_frames(plan: dict[str, Any], fps: int, n_frames: int) -> set[int]:
    """0-based frames that need a matte on disk (inside a cut-out window, not warm-up)."""
    keep: set[int] = set()
    for el in cutout_elements(plan):
        a = max(0, round(float(el["t0"]) * fps))
        b = min(n_frames, round(float(el["t1"]) * fps) + 1)
        keep.update(range(a, b))
    return keep


def downsample_ratio(width: int, height: int) -> float:
    """RVM's own rule (inference.py `auto_downsample_ratio`): the coarse pass sees ≤ 512 px."""
    return min(512 / max(width, height), 1.0)


def model_path(settings: Settings) -> Path | None:
    for p in (settings.cutout_model_path, BUNDLED_MODEL):
        if p and Path(p).is_file():
            return Path(p)
    return None


def drop_cutouts(plan: dict[str, Any], reason: str) -> dict[str, Any]:
    out = copy.deepcopy(plan)
    n = len(cutout_elements(out))
    out["elements"] = [e for e in out.get("elements") or [] if e.get("type") != "cutout"]
    log.warning("cutout_dropped", n=n, reason=reason)
    return out


class Matter:
    """One RVM session; `run()` mattes a run of frames with the recurrent state carried."""

    def __init__(self, model: Path) -> None:
        import onnxruntime as ort  # a faster-whisper dependency, already in the image

        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        self.sess = ort.InferenceSession(
            str(model), sess_options=opts, providers=["CPUExecutionProvider"]
        )

    def run(self, frames: list[Path], keep: list[bool], out: list[Path]) -> int:
        import numpy as np
        from PIL import Image

        rec = [np.zeros((1, 1, 1, 1), dtype=np.float32)] * 4
        ratio: Any = None
        written = 0
        for src, k, dest in zip(frames, keep, out, strict=True):
            im = Image.open(src).convert("RGB")
            x = np.asarray(im, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
            if ratio is None:
                ratio = np.array([downsample_ratio(im.width, im.height)], dtype=np.float32)
            fgr, pha, *rec = self.sess.run(
                None,
                {
                    "src": x,
                    "r1i": rec[0],
                    "r2i": rec[1],
                    "r3i": rec[2],
                    "r4i": rec[3],
                    "downsample_ratio": ratio,
                },
            )
            if not k:
                continue
            rgb = (np.clip(fgr[0], 0, 1).transpose(1, 2, 0) * 255).astype(np.uint8)
            a = (np.clip(pha[0, 0], 0, 1) * 255).astype(np.uint8)
            Image.fromarray(np.dstack([rgb, a]), "RGBA").save(dest, compress_level=1)
            written += 1
        return written


def prepare_cutouts(
    settings: Settings,
    plan: dict[str, Any],
    frames_dir: Path,
    n_frames: int,
    out_dir: Path,
    fps: int = 30,
    matter: Matter | None = None,
) -> tuple[dict[str, Any], tuple[Path, int] | None]:
    """Matte the cut-out windows. Returns the plan (cut-outs dropped on failure) and the
    harness's cut-out source (dir, frame count) or None."""
    if not cutout_elements(plan):
        return plan, None
    if (plan.get("meta") or {}).get("faceless"):
        return drop_cutouts(plan, "faceless"), None
    if not settings.enable_cutout:
        return drop_cutouts(plan, "disabled (ENABLE_CUTOUT)"), None
    model = model_path(settings)
    if matter is None and model is None:
        return drop_cutouts(plan, f"model missing: {settings.cutout_model_path}"), None
    t0 = time.time()
    shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    keep = kept_frames(plan, fps, n_frames)
    try:
        m = matter or Matter(model)  # type: ignore[arg-type]
        written = 0
        for start, _first, end in cutout_windows(plan, fps, n_frames):
            idx = list(range(start, end))
            written += m.run(
                [frames_dir / f"f{i + 1:05d}.jpg" for i in idx],
                [i in keep for i in idx],
                [out_dir / f"f{i + 1:05d}.png" for i in idx],
            )
    except Exception as exc:  # the matte is a garnish: never fail the render for it
        shutil.rmtree(out_dir, ignore_errors=True)
        return drop_cutouts(plan, f"matting failed: {exc!r}"[:300]), None
    log.info("cutout_done", frames=written, sec=round(time.time() - t0, 2))
    return plan, (out_dir, n_frames)
