"""Typed settings loaded from the environment (see /.env.example for every key)."""

from __future__ import annotations

import os
from pathlib import Path

from pydantic import Field, ValidationInfo, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_HERE = Path(__file__).resolve().parent
# apps/worker/rasika_worker → repo root when run from the checkout; in the image there is no repo
_REPO = _HERE.parents[2] if len(_HERE.parents) > 2 else _HERE.parent


def _first_existing(*candidates: Path) -> Path:
    for c in candidates:
        if c.exists():
            return c
    return candidates[0]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    redis_url: str = Field(default="redis://localhost:6379", alias="REDIS_URL")
    job_queue: str = Field(default="rasika:jobs", alias="JOB_QUEUE")
    # how long one blocking wait on the queue lasts; a hosted Redis bills per command, so the cloud
    # setup waits 30 s (an idle worker then costs ~86k commands a month instead of ~518k)
    queue_poll_sec: int = Field(default=5, alias="WORKER_QUEUE_POLL_SEC")
    database_url: str = Field(
        default="postgresql://rasika:rasika@localhost:5432/rasika", alias="DATABASE_URL"
    )

    s3_endpoint: str = Field(default="http://localhost:9000", alias="S3_ENDPOINT")
    s3_region: str = Field(default="auto", alias="S3_REGION")
    s3_bucket: str = Field(default="rasika", alias="S3_BUCKET")
    s3_access_key_id: str = Field(default="rasika", alias="S3_ACCESS_KEY_ID")
    s3_secret_access_key: str = Field(default="rasika-secret", alias="S3_SECRET_ACCESS_KEY")
    s3_force_path_style: bool = Field(default=True, alias="S3_FORCE_PATH_STYLE")

    work_dir: Path = Field(default=Path("./work"), alias="WORKER_WORK_DIR")
    render_parallelism: int | None = Field(default=None, alias="WORKER_RENDER_PARALLELISM")
    job_ttl_sec: int = Field(default=3600, alias="WORKER_JOB_TTL_SEC")
    # Where the built engine harness lives (dist/rasika-engine.js + harness/index.html)
    engine_dir: Path = Field(
        default=_first_existing(_REPO / "packages" / "engine", Path("/app/engine")),
        alias="ENGINE_DIR",
    )
    fonts_dir: Path = Field(
        default=_first_existing(_REPO / "packages" / "engine" / "fonts", Path("/app/fonts")),
        alias="FONTS_DIR",
    )
    ffmpeg_bin: str = Field(default="ffmpeg", alias="FFMPEG_BIN")
    ffprobe_bin: str = Field(default="ffprobe", alias="FFPROBE_BIN")

    whisper_model: str = Field(default="large-v3", alias="WHISPER_MODEL")
    whisper_device: str = Field(default="cpu", alias="WHISPER_DEVICE")
    whisper_compute_type: str = Field(default="int8", alias="WHISPER_COMPUTE_TYPE")
    whisper_cache_dir: Path | None = Field(default=None, alias="WHISPER_CACHE_DIR")
    # "auto" (Deepgram when DEEPGRAM_API_KEY is set, else faster-whisper) | "deepgram" |
    # "faster-whisper" — see transcribe.py
    transcriber: str = Field(default="auto", alias="TRANSCRIBER")
    deepgram_api_key: str = Field(default="", alias="DEEPGRAM_API_KEY")
    deepgram_model: str = Field(default="nova-3", alias="DEEPGRAM_MODEL")
    # Narration voice for script-only reels (Deepgram Aura-2, same key); the wizard can override
    deepgram_tts_model: str = Field(default="aura-2-thalia-en", alias="DEEPGRAM_TTS_MODEL")

    # Optional licensed music bed (wav/mp3). Mixed only when the project asked for music and
    # ENABLE_MUSIC_BED is on.
    music_bed_path: Path | None = Field(default=None, alias="MUSIC_BED_PATH")
    enable_music_bed: bool = Field(default=False, alias="ENABLE_MUSIC_BED")

    # Stock B-roll (free Pexels API; https://www.pexels.com/api/). Empty = the wizard hides the option.
    pexels_api_key: str = Field(default="", alias="PEXELS_API_KEY")
    # AI images for a reel's key moments (imagegen.py); paid per image from the Higgsfield account
    higgsfield_api_key: str = Field(default="", alias="HIGGSFIELD_API_KEY")
    higgsfield_api_secret: str = Field(default="", alias="HIGGSFIELD_API_SECRET")
    # AI presenter videos (HeyGen v3, paid per video from the account wallet). Empty = option hidden.
    heygen_api_key: str = Field(default="", alias="HEYGEN_API_KEY")
    stock_cache_dir: Path | None = Field(default=None, alias="STOCK_CACHE_DIR")

    # researched explainer reels are drawn with HyperFrames (Apache-2.0, rendered locally)
    hyperframes_cli: str = Field(default="npx -y hyperframes@0.8.206", alias="HYPERFRAMES_CLI")
    hyperframes_browser: str = Field(default="", alias="HYPERFRAMES_BROWSER_PATH")
    hyperframes_gsap: Path | None = Field(default=None, alias="HYPERFRAMES_GSAP")
    # 3D and motion animations (motion.py, whatif.py): three.js for the 3D ones, how the browsers
    # draw WebGL ("swiftshader" in software, or "gpu"), and how many draw a what-if reel at once
    motion_three_dir: Path | None = Field(default=None, alias="MOTION_THREE_DIR")
    motion_gl: str = Field(default="swiftshader", alias="MOTION_GL")
    motion_workers: int = Field(default=4, alias="MOTION_WORKERS")
    # an upload edit's motion cut-ins drawn at once (each a headless browser; the slow cartoon
    # ones from the what-if engines still go one at a time)
    motion_cutin_parallel: int = Field(default=3, alias="MOTION_CUTIN_PARALLEL")

    # styles drawn by Remotion (packages/remotion, Free License): the package with its node_modules,
    # the prebuilt bundle (default <dir>/dist/bundle) and Chrome Headless Shell (blank = the one
    # `remotion browser ensure` fetched into <dir>/node_modules/.remotion)
    remotion_dir: Path = Field(
        default=_first_existing(_REPO / "packages" / "remotion", Path("/opt/remotion")),
        alias="REMOTION_DIR",
    )
    remotion_bundle: Path | None = Field(default=None, alias="REMOTION_BUNDLE")
    remotion_browser: str = Field(default="", alias="REMOTION_BROWSER_EXECUTABLE")
    remotion_concurrency: int | None = Field(default=None, alias="REMOTION_CONCURRENCY")
    node_bin: str = Field(default="node", alias="NODE_BIN")

    # "Copy a reel I like": rea-video's shot-by-shot breakdown of the reference (reabreak.py) —
    # captions, stickers, cut timing, beat sync and sound effects as extra evidence. Off, missing,
    # failed or out of time → the reference is matched from reference.py's measurements alone.
    rea_video_enabled: bool = Field(default=True, alias="REA_VIDEO_ENABLED")
    rea_video_timeout_sec: int = Field(default=600, alias="REA_VIDEO_TIMEOUT_SEC")
    # the interpreter that has rea-video installed (blank = the worker's own)
    rea_video_python: str = Field(default="", alias="REA_VIDEO_PYTHON")
    # caption language for its OCR: en (English-only model, keeps word spaces) | zh (bundled
    # Chinese + English) | ja | ko
    rea_video_ocr_lang: str = Field(default="en", alias="REA_VIDEO_OCR_LANG")
    # its first-use models (UVR MDX-Net, BandIt v2, OCR, face detector; ~250 MB); blank = its default
    rea_video_models_dir: Path | None = Field(default=None, alias="REA_VIDEO_MODELS")
    rea_video_threads: int | None = Field(default=None, alias="REA_VIDEO_THREADS")

    anthropic_api_key: str = Field(default="", alias="ANTHROPIC_API_KEY")
    anthropic_planner_model: str = Field(default="claude-opus-5-5", alias="ANTHROPIC_PLANNER_MODEL")
    anthropic_fast_model: str = Field(default="claude-haiku-5-5", alias="ANTHROPIC_FAST_MODEL")
    # After transcription: suggest fixes (fast model), plan (planner model), render preview + final.
    auto_plan: bool = Field(default=True, alias="AUTO_PLAN")
    auto_render: bool = Field(default=True, alias="AUTO_RENDER")

    # "your reel is ready" emails (rasika_worker/notify.py); blank = no emails
    smtp_host: str = Field(default="", alias="SMTP_HOST")
    smtp_port: int = Field(default=587, alias="SMTP_PORT")
    smtp_user: str = Field(default="", alias="SMTP_USER")
    smtp_pass: str = Field(default="", alias="SMTP_PASS")
    smtp_from: str = Field(default="", alias="SMTP_FROM")
    site_url: str = Field(default="http://localhost:3000", alias="SITE_URL")

    log_level: str = Field(default="info", alias="LOG_LEVEL")
    sentry_dsn: str = Field(default="", alias="SENTRY_DSN")

    # Speaker cut-outs (`cutout` plan elements): the person matted out with Robust Video Matting
    # (GPL-3.0 weights, ~15 MB, downloaded into the image). Off, or a missing model, drops them.
    enable_cutout: bool = Field(default=True, alias="ENABLE_CUTOUT")
    cutout_model_path: Path = Field(
        default=Path("/models/rvm_mobilenetv3_fp32.onnx"), alias="CUTOUT_MODEL_PATH"
    )

    @field_validator(
        "render_parallelism",
        "whisper_cache_dir",
        "music_bed_path",
        "motion_three_dir",
        "remotion_bundle",
        "remotion_concurrency",
        "rea_video_models_dir",
        "rea_video_threads",
        mode="before",
    )
    @classmethod
    def _blank_is_none(cls, v: object) -> object:
        """`.env` files often carry `KEY=` for unset values; treat blank as None."""
        return None if isinstance(v, str) and v.strip() == "" else v

    @field_validator(
        "engine_dir", "fonts_dir", "motion_gl", "motion_workers", "remotion_dir", mode="before"
    )
    @classmethod
    def _blank_path_is_default(cls, v: object, info: ValidationInfo) -> object:
        """A blank ENGINE_DIR / FONTS_DIR (as in .env.example) must fall back to the default
        path, not become the relative path '' — the Docker image sets the real locations."""
        if isinstance(v, str) and v.strip() == "":
            return cls.model_fields[info.field_name or ""].default
        return v

    @property
    def effective_parallelism(self) -> int:
        return self.render_parallelism or max(1, os.cpu_count() or 1)

    @property
    def engine_bundle(self) -> Path:
        return self.engine_dir / "dist" / "rasika-engine.js"

    @property
    def engine_harness_html(self) -> Path:
        return _first_existing(
            self.engine_dir / "harness" / "index.html", self.engine_dir / "index.html"
        )


def get_settings() -> Settings:
    return Settings()
