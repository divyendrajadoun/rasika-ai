"""Subject detection (SPEC §7.4): face box + free zone from the keyframes, so the planner never
guesses pixels. OpenCV Haar cascade (bundled XML); falls back to a centred default when no face
is found. All boxes are in 1080×1920 stage pixels."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import structlog

log = structlog.get_logger("rasika.worker.face")

CASCADE = Path(__file__).resolve().parent / "data" / "haarcascade_frontalface_default.xml"
STAGE_W, STAGE_H = 1080, 1920
DEFAULT_FACE = {"x": 330, "y": 620, "w": 420, "h": 520}


@dataclass
class Subject:
    face_box: dict[str, int]
    free_zone: dict[str, int]
    detections: int
    prop_point: dict[str, int] | None = None
    # mean luminance (0-255) of the free zone across keyframes; None when unknown
    wall_luma: float | None = None

    face_samples: list[dict[str, Any]] | None = None

    @property
    def wall_is_dark(self) -> bool:
        return self.wall_luma is not None and self.wall_luma < 125

    def as_plan_subject(self, prop_label: str | None = None) -> dict[str, Any]:
        out: dict[str, Any] = {"faceBox": self.face_box, "freeZone": self.free_zone}
        if self.face_samples:
            out["faceSamples"] = self.face_samples
        if self.wall_luma is not None:
            out["wallLuma"] = self.wall_luma
        if self.prop_point:
            out["prop"] = {"label": prop_label or "prop", "point": self.prop_point}
        return out


def detect_faces(image_path: Path) -> list[tuple[int, int, int, int]]:
    """(x, y, w, h) in the image's own pixels."""
    try:
        import cv2
    except ImportError:  # pragma: no cover
        return []
    img = cv2.imread(str(image_path))
    if img is None:
        return []
    cascade = cv2.CascadeClassifier(str(CASCADE))
    if cascade.empty():
        return []
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    min_side = max(40, int(min(img.shape[0], img.shape[1]) * 0.12))
    faces = cascade.detectMultiScale(
        gray, scaleFactor=1.1, minNeighbors=5, minSize=(min_side, min_side)
    )
    return [tuple(int(v) for v in f) for f in faces]  # type: ignore[misc]


def subject_from_keyframes(
    keyframes: list[Path], frame_width: int | None = None, *, duration: float | None = None
) -> Subject:
    """Median face box across keyframes (largest face per frame), scaled to stage pixels."""
    boxes: list[tuple[float, float, float, float]] = []
    samples: list[dict[str, Any]] = []
    for index, kf in enumerate(keyframes):
        faces = detect_faces(kf)
        if not faces:
            continue
        x, y, w, h = max(faces, key=lambda f: f[2] * f[3])
        try:
            import cv2

            img = cv2.imread(str(kf))
            iw = img.shape[1] if img is not None else (frame_width or STAGE_W)
        except ImportError:  # pragma: no cover
            iw = frame_width or STAGE_W
        k = STAGE_W / iw
        boxes.append((x * k, y * k, w * k, h * k))
        if duration:
            # media.extract_keyframes samples the midpoint of each equal interval.
            samples.append(
                {
                    "t": round(duration * (index + 0.5) / len(keyframes), 3),
                    "box": padded_face(boxes[-1]),
                }
            )
    if not boxes:
        log.info("face_not_found", keyframes=len(keyframes))
        fb: dict[str, int] = dict(DEFAULT_FACE)
        fz = free_zone_for(fb)
        return Subject(fb, fz, 0, prop_point_for(fb), wall_luma(keyframes, fz))
    boxes.sort(key=lambda b: b[1])
    mid = boxes[len(boxes) // 2]
    fb2 = padded_face(mid)
    fz = free_zone_for(fb2)
    luma = wall_luma(keyframes, fz)
    log.info("face_found", detections=len(boxes), face=fb2, wall_luma=luma)
    return Subject(fb2, fz, len(boxes), prop_point_for(fb2), luma, samples)


def padded_face(box: tuple[float, float, float, float]) -> dict[str, int]:
    # Haar boxes hug the face; widen a little for hair and chin so text keeps clear of it.
    bx, by, bw, bh = box
    return {
        "x": int(max(0, bx - 0.12 * bw)),
        "y": int(max(0, by - 0.25 * bh)),
        "w": int(min(STAGE_W, bw * 1.24)),
        "h": int(min(STAGE_H, bh * 1.5)),
    }


def free_zone_for(face: dict[str, int]) -> dict[str, int]:
    """The wall above the head: from y 150 down to 40 px above the face, at least 260 px tall."""
    top = 150
    bottom = max(top + 260, face["y"] - 40)
    return {"x": 0, "y": top, "w": STAGE_W, "h": int(bottom - top)}


def prop_point_for(face: dict[str, int]) -> dict[str, int]:
    """Where a worn/held prop usually is: below the chin, slightly left of centre."""
    return {
        "x": int(face["x"] + face["w"] * 0.45),
        "y": int(min(STAGE_H - 200, face["y"] + face["h"] * 1.15)),
    }


def wall_luma(keyframes: list[Path], free_zone: dict[str, int]) -> float | None:
    """Mean brightness of the free zone (the wall above the head) across the keyframes, so the
    planner can pick ivory/gold on a dark wall. None when OpenCV or the frames are missing."""
    try:
        import cv2
    except ImportError:  # pragma: no cover
        return None
    vals: list[float] = []
    for kf in keyframes:
        img = cv2.imread(str(kf))
        if img is None:
            continue
        h, w = img.shape[:2]
        k = w / STAGE_W
        y0, y1 = int(free_zone["y"] * k), int((free_zone["y"] + free_zone["h"]) * k)
        x0, x1 = int(free_zone["x"] * k), int((free_zone["x"] + free_zone["w"]) * k)
        crop = img[max(0, y0) : min(h, y1), max(0, x0) : min(w, x1)]
        if crop.size == 0:
            continue
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        vals.append(float(gray.mean()))
    return round(sum(vals) / len(vals), 1) if vals else None
