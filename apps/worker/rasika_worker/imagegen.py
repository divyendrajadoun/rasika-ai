"""AI images for a reel (Higgsfield): the key moments of what is said, drawn to order.

`pick_moments` asks Claude for up to N moments in the transcript that want a picture, each with the
exact word it lands on, a short label and an image prompt written from the script (never inventing
people's likenesses or brands). `Higgsfield.generate` draws one vertical image per prompt.
At most 20 AI images per reel (the product's limit; each image is paid for from the Higgsfield account).
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from rasika_worker.reference import parse_json

MAX_PER_REEL = 20
API = "https://api.higgsfield.ai"
MODEL_PATH = "higgsfield-ai/soul/v2/standard"
#: AI videos: always Happy Wan (Alibaba) image-to-video, always 480p, no sound
VIDEO_PATH = "alibaba/happy-wan/image-to-video"
VIDEO_RESOLUTION = "480p"
# photos the user asked to bring to life with AI (each clip is paid for: one credit to the user)
MAX_ANIMATED = 4
# AI images turned into AI videos (option `aiVideoCount`, 0..10): the first N of them move
MAX_AI_VIDEOS = 10
ANIMATE_PROMPT = (
    "Bring this photo to life with subtle, natural motion and a slow cinematic camera push-in. "
    "Keep every person, object and detail exactly as in the photo; no new text, no logos."
)


def ai_video_count(opts: dict[str, Any]) -> int | None:
    """How many AI images become videos: `aiVideoCount` (held to 0..10) when above 0; else None,
    meaning the old switch decides (`aiImageAnimate`: all of them, or none)."""
    try:
        n = int(opts.get("aiVideoCount") or 0)
    except (TypeError, ValueError):
        n = 0
    return min(MAX_AI_VIDEOS, n) if n > 0 else None


def animate_flags(n_new: int, opts: dict[str, Any], already: int = 0) -> list[bool]:
    """Which of n_new AI images just drawn (in order) are to move: the first `aiVideoCount` of the
    reel's AI images (`already` of them were made to move on an earlier run), or all of them with
    the old `aiImageAnimate` switch."""
    count = ai_video_count(opts)
    if count is None:
        return [bool(opts.get("aiImageAnimate"))] * n_new
    return [already + i < count for i in range(n_new)]


def to_animate(assets: list[dict[str, Any]], separate: bool = True) -> list[dict[str, Any]]:
    """The images to bring to life (meta.animate "ai"), in reel order: the user's own photos (at
    most MAX_ANIMATED) and the AI images (at most MAX_AI_VIDEOS). With the old `aiImageAnimate`
    switch (`separate` False) all of them share MAX_ANIMATED, as the web charges for them."""
    wanted = sorted(
        (a for a in assets if (a.get("meta") or {}).get("animate") == "ai"),
        key=lambda a: int((a.get("meta") or {}).get("order", 0)),
    )
    if not separate:
        return wanted[:MAX_ANIMATED]
    ai = [a for a in wanted if (a.get("meta") or {}).get("source") == "ai"][:MAX_AI_VIDEOS]
    own = [a for a in wanted if (a.get("meta") or {}).get("source") != "ai"][:MAX_ANIMATED]
    keep = {id(a) for a in [*ai, *own]}
    return [a for a in wanted if id(a) in keep]


def photo_window(t0: float, t1: float, duration: float, clip: float = 5.0) -> tuple[float, float]:
    """Where an animated photo plays: its card's moment, held 2.5–5 s, inside the video and never
    in the first 1.5 s (the B-roll rules)."""
    start = max(1.5, t0)
    end = min(start + clip - 0.2, max(t1, start + 2.5), duration - 0.3)
    return round(start, 3), round(end, 3)


def photo_cards(plan: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """The first element that shows each photo (a card, a split card or a full-bleed plate)."""
    out: dict[str, dict[str, Any]] = {}
    for el in plan.get("elements") or []:
        ids = [el.get("imageId")] + [c.get("imageId") for c in el.get("cards") or []]
        for i in ids:
            if i and i not in out and el.get("type") in ("imageCard", "splitCards", "bleedPlate"):
                out[str(i)] = el
    return out


class Higgsfield:
    def __init__(self, key: str, secret: str) -> None:
        self.auth = f"Key {key}:{secret}"

    def _call(self, method: str, url: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode() if body is not None else None,
            method=method,
            headers={"Authorization": self.auth, "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return dict(json.load(r))
        except urllib.error.HTTPError as e:
            raise RuntimeError(
                f"Higgsfield {e.code}: {e.read().decode(errors='replace')[:200]}"
            ) from e

    def upload_file(self, path: Path, content_type: str) -> str:
        """A local file made publicly reachable for a model (docs: concepts/file-uploads): ask for
        an upload URL, PUT the bytes there with exactly the headers it names and NO Higgsfield
        credentials, and return its public URL."""
        r = self._call("POST", f"{API}/files/generate-upload-url", {"content_type": content_type})
        upload_url, public_url = r.get("upload_url"), r.get("public_url")
        if not upload_url or not public_url:
            raise RuntimeError(f"Higgsfield gave no upload URL: {str(r)[:200]}")
        headers = {str(k): str(v) for k, v in dict(r.get("upload_headers") or {}).items()}
        if not any(k.lower() == "content-type" for k in headers):
            # urllib would otherwise send a form content type the signed URL never asked for
            headers["Content-Type"] = content_type
        req = urllib.request.Request(
            str(upload_url), data=path.read_bytes(), method="PUT", headers=headers
        )
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                resp.read()
        except urllib.error.HTTPError as e:
            raise RuntimeError(
                f"Higgsfield upload {e.code}: {e.read().decode(errors='replace')[:200]}"
            ) from e
        return str(public_url)

    def generate(
        self, prompt: str, dest: Path, aspect: str = "9:16", timeout_s: float = 240
    ) -> Path:
        r = self._call(
            "POST", f"{API}/{MODEL_PATH}", {"prompt": prompt[:1500], "aspect_ratio": aspect}
        )
        url = str(r.get("status_url") or "")
        if not url:
            raise RuntimeError(f"Higgsfield did not queue the image: {str(r)[:200]}")
        t0 = time.time()
        while time.time() - t0 < timeout_s:
            time.sleep(3)
            s = self._call("GET", url)
            status = s.get("status")
            if status == "completed" and s.get("images"):
                img = str(s["images"][0]["url"])
                with urllib.request.urlopen(img, timeout=120) as resp:
                    dest.write_bytes(resp.read())
                return dest
            if status in ("failed", "error", "canceled", "nsfw"):
                raise RuntimeError(f"Higgsfield could not draw it ({status})")
        raise RuntimeError("Higgsfield took too long")

    def animate(self, image_url: str, prompt: str, dest: Path, timeout_s: float = 600) -> Path:
        """A 5 s vertical clip of a still (Happy Wan image-to-video, 480p, no sound): the photo
        moves."""
        r = self._call(
            "POST",
            f"{API}/{VIDEO_PATH}",
            {
                "prompt": prompt[:1500],
                "image_url": image_url,
                "duration": 5,
                "resolution": VIDEO_RESOLUTION,
                "aspect_ratio": "9:16",
                "generate_audio": False,
            },
        )
        url = str(r.get("status_url") or "")
        if not url:
            raise RuntimeError(f"Higgsfield did not queue the clip: {str(r)[:200]}")
        t0 = time.time()
        while time.time() - t0 < timeout_s:
            time.sleep(5)
            s = self._call("GET", url)
            status = s.get("status")
            video = s.get("video") or {}
            video = video if isinstance(video, dict) else {}
            if status == "completed" and video.get("url"):
                with urllib.request.urlopen(str(video["url"]), timeout=180) as resp:
                    dest.write_bytes(resp.read())
                return dest
            if status in ("failed", "error", "canceled", "nsfw"):
                raise RuntimeError(f"Higgsfield could not animate it ({status})")
        raise RuntimeError("Higgsfield took too long")


MOMENTS_SYSTEM = """You choose the moments of a short vertical video that want a picture, and write the image
prompt for each. You get the transcript (each word with its index), the video's style and any picture
style the user asked for. Return ONE JSON object:
{"moments": [{"word_index": 12, "say_when": "the exact word as spoken", "label": "≤ 4 words",
              "prompt": "a vivid, specific image prompt, vertical 9:16, matching the requested picture style"}]}
Rules: at most {n} moments, spread across the video, only where a picture helps (a thing, a place, a
result); never the first 1.5 s. No real people's likenesses, no logos or brand marks, no text in the
image. Write prompts from what is said; do not invent facts about the speaker's business.
"""


def pick_moments(
    client: Any,
    model: str,
    words: list[dict[str, Any]],
    n: int,
    picture_style: str,
    video_style: str,
) -> list[dict[str, Any]]:
    listing = " ".join(
        f"[{i}]{w.get('w')}" for i, w in enumerate(words) if float(w.get("t", 0)) >= 0
    )
    resp = client.messages.create(
        model=model,
        max_tokens=8000,
        system=MOMENTS_SYSTEM.replace("{n}", str(n)),
        messages=[
            {
                "role": "user",
                "content": f"## Transcript\n\n{listing}\n\n## Video style\n\n{video_style}\n\n"
                f"## Picture style the user wants\n\n{picture_style or 'photorealistic, natural light'}",
            }
        ],
    )
    text = "".join(getattr(b, "text", "") for b in resp.content)
    out: list[dict[str, Any]] = []
    for m in (parse_json(text).get("moments") or [])[:n]:
        try:
            i = int(m.get("word_index"))
        except (TypeError, ValueError):
            continue
        if not 0 <= i < len(words) or float(words[i]["t"]) < 1.5 or not m.get("prompt"):
            continue
        out.append(
            {
                "say_when": str(words[i]["w"]).strip(".,!?;:\"'"),
                "label": str(m.get("label") or "")[:40],
                "prompt": str(m["prompt"])[:1200],
            }
        )
    return out
