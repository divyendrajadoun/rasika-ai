"""Shot-by-shot breakdown of a reference reel with rea-video (Apache-2.0, pinned in the image).

`reference.py` measures cut cadence and the look from eight stills. rea-video goes further, all
offline (ffmpeg, OpenCV, RapidOCR and two ONNX audio-separation models; no vision model, no key):
shot boundaries with the camera move and framing of each shot, every caption line with its start /
end, colour, outline and entrance, stickers / emoji / picture-in-picture with their place and time,
whether the cuts land on the beat, the music's BPM and where each sound effect lands.

It runs as a child process (`python -I -m rea_video decompose`) with a timeout and a minimal
environment: the worker's database, storage and API keys are never handed to it. Its
`breakdown.json` is boiled down here to a compact summary that the style director (reference.py)
and the planner read as evidence. Anything that goes wrong — not installed, a crash, a timeout, an
output we cannot read — returns None and the reference is matched from the existing analysis alone.
The reference's words are never carried over: caption lines keep their timing and treatment, and
only their length in words.
"""

from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import shutil
import signal
import statistics
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import structlog

log = structlog.get_logger()

#: Rasika's frame (the planner places everything in 1080 × 1920 px)
FRAME_W, FRAME_H = 1080, 1920
#: list caps, so the summary stays a few thousand tokens however busy the reference is
MAX_SHOTS = 40
MAX_LINES = 40
MAX_OVERLAYS = 16
MAX_SFX = 40
#: text kinds that are an editor's work on top of the picture ("scene" is text printed on things)
CAPTION_KINDS = ("subtitle", "huazi", "title", "label", "counter")
#: environment passed through to the child; nothing else (no keys, no database URL)
_PASS_ENV = (
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "TEMP",
    "TMP",
    "SYSTEMROOT",
    "USERPROFILE",
    "PATHEXT",
    "LD_LIBRARY_PATH",
    "REA_VIDEO_MODELS",
    "REA_VIDEO_THREADS",
)


class ReaBreakError(RuntimeError):
    pass


class ReaBreakTimeoutError(ReaBreakError):
    pass


def available(python: str | None = None) -> bool:
    """Whether rea-video can be imported by the interpreter that will run it."""
    exe = python or sys.executable
    if exe == sys.executable:
        return importlib.util.find_spec("rea_video") is not None
    try:
        r = subprocess.run(
            [exe, "-I", "-c", "import rea_video"], capture_output=True, timeout=60, check=False
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return r.returncode == 0


def command(
    python: str, src: Path, out: Path, ocr_lang: str = "en", stems: bool = True
) -> list[str]:
    """The decompose call: deterministic tools only (no VLM, no survey, no special moments), in
    English; local speech recognition and speaker split are off (Rasika transcribes the user's own
    take, and the reference's words are never used). Without `stems` the vocal / music / effects
    separation is skipped and sound effects are found on the mix instead."""
    cmd = [
        python,
        "-I",
        "-m",
        "rea_video",
        "decompose",
        str(src),
        "-o",
        str(out),
        "--lang",
        "en",
        "--no-vlm",
        "--no-whole",
        "--no-survey",
        "--no-moments",
        "--no-asr",
        "--no-speakers",
    ]
    if not stems:
        cmd.append("--no-stems")
    if ocr_lang:
        cmd += ["--ocr-lang", ocr_lang]
    return cmd


def child_env(home: Path, models_dir: Path | None, threads: int | None = None) -> dict[str, str]:
    """A minimal environment: blank values are dropped (an empty REA_VIDEO_MODELS would put the
    models in the working directory)."""
    env = {k: os.environ[k] for k in _PASS_ENV if os.environ.get(k, "").strip()}
    # memory and prefs live with the job, so one user's reference never shapes another's
    env["REA_VIDEO_HOME"] = str(home)
    if models_dir is not None:
        env["REA_VIDEO_MODELS"] = str(models_dir)
    if threads:
        env["REA_VIDEO_THREADS"] = str(threads)
    # OpenBLAS otherwise reserves a buffer per core of the host, which can fail on a busy machine
    env.setdefault("OPENBLAS_NUM_THREADS", "1")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    return env


def run_decompose(
    src: Path,
    work: Path,
    *,
    python: str | None = None,
    timeout_sec: float = 600,
    models_dir: Path | None = None,
    ocr_lang: str = "en",
    threads: int | None = None,
    stems: bool = True,
) -> dict[str, Any]:
    """Run rea-video on `src` and return its breakdown.json; raises ReaBreakError."""
    out = work / "reabreak"
    shutil.rmtree(out, ignore_errors=True)
    home = work / "reabreak_home"
    home.mkdir(parents=True, exist_ok=True)
    cmd = command(python or sys.executable, src, out, ocr_lang, stems)
    t0 = time.monotonic()
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            env=child_env(home, models_dir, threads),
            cwd=str(work),
            start_new_session=sys.platform != "win32",
        )
    except OSError as exc:
        raise ReaBreakError(f"rea-video could not start: {exc}") from exc
    try:
        stdout, _ = proc.communicate(timeout=timeout_sec)
    except subprocess.TimeoutExpired as exc:
        _kill(proc)
        raise ReaBreakTimeoutError(f"rea-video timed out after {timeout_sec:.0f} s") from exc
    tail = (stdout or b"").decode("utf-8", "replace")[-800:]
    if proc.returncode != 0:
        raise ReaBreakError(f"rea-video failed ({proc.returncode}): {tail}")
    path = out / "breakdown.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ReaBreakError(f"rea-video wrote no readable breakdown: {exc}") from exc
    if not isinstance(data, dict):
        raise ReaBreakError("rea-video's breakdown is not an object")
    log.info("reabreak_done", sec=round(time.monotonic() - t0, 1), stems=stems)
    return data


def _kill(proc: subprocess.Popen[bytes]) -> None:
    """Stop rea-video and the ffmpeg children it started (its own process group)."""
    with contextlib.suppress(OSError):
        if sys.platform != "win32":
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
    with contextlib.suppress(subprocess.TimeoutExpired):
        proc.wait(timeout=10)


def analyse(
    src: Path,
    work: Path,
    *,
    python: str | None = None,
    timeout_sec: float = 600,
    models_dir: Path | None = None,
    ocr_lang: str = "en",
    threads: int | None = None,
) -> dict[str, Any] | None:
    """The compact breakdown of the reference, or None (logged) when rea-video is missing, fails
    or runs out of time. Never raises: the reference is then matched from reference.py alone.

    A run that fails (most often out of memory in the audio separation) is tried once more
    without the stems, inside the same time budget."""
    if not available(python):
        log.warning("reabreak_unavailable", reason="rea-video is not installed")
        return None
    deadline = time.monotonic() + timeout_sec
    try:
        for stems in (True, False):
            left = deadline - time.monotonic()
            if left < 30:
                log.warning("reabreak_failed", error="no time left for a run")
                return None
            try:
                raw = run_decompose(
                    src,
                    work,
                    python=python,
                    timeout_sec=left,
                    models_dir=models_dir,
                    ocr_lang=ocr_lang,
                    threads=threads,
                    stems=stems,
                )
            except ReaBreakTimeoutError as exc:
                log.warning("reabreak_failed", error=str(exc))
                return None
            except Exception as exc:  # any failure falls back to the measured stills
                log.warning("reabreak_failed", error=str(exc)[-600:], stems=stems)
                continue
            try:
                return summarise(raw)
            except Exception as exc:  # an output shape we cannot read: same fallback
                log.warning("reabreak_unreadable", error=str(exc)[:600])
                return None
        return None
    finally:
        # frames, stems, sticker crops and the report: hundreds of MB we no longer need
        shutil.rmtree(work / "reabreak", ignore_errors=True)
        shutil.rmtree(work / "reabreak_home", ignore_errors=True)


# ── breakdown.json → the summary ──


def _f(v: Any, nd: int = 2) -> float | None:
    try:
        return round(float(v), nd)
    except (TypeError, ValueError):
        return None


def _d(v: Any) -> dict[str, Any]:
    return v if isinstance(v, dict) else {}


def _l(v: Any) -> list[Any]:
    return v if isinstance(v, list) else []


def _clean(d: dict[str, Any]) -> dict[str, Any]:
    """Drop empty fields (None, "", False, {} and []); zeros stay."""
    return {
        k: v for k, v in d.items() if v is not None and v is not False and v not in ("", {}, [])
    }


def _top(values: list[Any]) -> Any:
    vals = [v for v in values if v not in (None, "")]
    return max(dict.fromkeys(vals), key=vals.count) if vals else None


def _words(text: str) -> int:
    """Length of a caption line: words, or characters for scripts written without spaces."""
    text = text.strip()
    if not text:
        return 0
    cjk = sum(1 for c in text if 0x3040 <= ord(c) <= 0x9FFF or 0xAC00 <= ord(c) <= 0xD7AF)
    return max(1, round(cjk / 2)) if cjk > len(text) / 3 else len(text.split())


def _box(b: Any) -> dict[str, float] | None:
    """A normalised [x, y, w, h] box as percentages of the frame, plus its centre in Rasika px."""
    if not isinstance(b, list | tuple) or len(b) != 4:
        return None
    try:
        x, y, w, h = (float(v) for v in b)
    except (TypeError, ValueError):
        return None
    return {
        "x": round(x * 100, 1),
        "y": round(y * 100, 1),
        "w": round(w * 100, 1),
        "h": round(h * 100, 1),
        "cx_px": round((x + w / 2) * FRAME_W),
        "cy_px": round((y + h / 2) * FRAME_H),
    }


def _shot(s: dict[str, Any]) -> dict[str, Any]:
    asp = _d(s.get("aspects"))
    cam = _d(asp.get("camera"))
    cam_r, cam_m = _d(cam.get("result")), _d(cam.get("measured"))
    fr = _d(asp.get("framing"))
    fr_r, fr_m = _d(fr.get("result")), _d(fr.get("measured"))
    base = _d(s.get("base"))
    out: dict[str, Any] = {
        "t0": _f(s.get("start")),
        "t1": _f(s.get("end")),
        "transition": s.get("transition_in") or "cut",
        "framing": fr_r.get("shot_size") or fr_m.get("shot_size"),
        "subject": fr_r.get("subject") or fr_m.get("subject"),
        "position": fr_r.get("position") or fr_m.get("position"),
        "move": cam_r.get("move") or cam_m.get("move") or cam_m.get("trajectory"),
        "camera": cam_r.get("support") or cam_m.get("support"),
        "made": base.get("label"),
    }
    if fr_m.get("face_h") is not None:
        out["face_h"] = _f(fr_m.get("face_h"))
    if out.get("move") == "static":
        out.pop("move")
    return _clean(out)


def _cue(c: dict[str, Any]) -> dict[str, Any]:
    st = _d(c.get("style"))
    line_h = _f(c.get("line_h"), 4) or 0.0
    out: dict[str, Any] = {
        "t0": _f(c.get("t0")),
        "t1": _f(c.get("t1")),
        "kind": c.get("kind"),
        "words": _words(str(c.get("text") or "")),
        "rows": int(c.get("n_lines") or 1),
        "band": c.get("band"),
        "size_px": round(line_h * FRAME_H) if line_h else None,
        "fill": st.get("fill"),
        "fill_name": st.get("fill_name"),
        "outline": st.get("stroke_name") if st.get("stroke") else None,
        "box": (st.get("box_name") or st.get("box_color")) if st.get("box") else None,
        "highlight": st.get("highlight_name") if st.get("multicolor") else None,
        "highlight_spoken": st.get("highlight_timing") == "spoken" or None,
        "bold": (st.get("weight") or 0) > 0.2 or None,
        "tilt": _f(c.get("angle"), 1) if abs(float(c.get("angle") or 0)) >= 3 else None,
        "enter": "type-on" if c.get("reveal") else _d(c.get("anim_in")).get("kind"),
        "exit": (_d(c.get("anim_out")).get("kind") or "").removesuffix("_out") or None,
    }
    out["at"] = _box(c.get("bbox"))
    return _clean(out)


def _overlay(s: dict[str, Any]) -> dict[str, Any]:
    anchor = _d(s.get("anchor"))
    out: dict[str, Any] = {
        "t0": _f(s.get("t0")),
        "t1": _f(s.get("t1")),
        "kind": s.get("kind"),
        "animated": bool(s.get("animated")) or None,
        "looping": bool(s.get("looping")) or None,
        "at": _box(s.get("bbox")),
        "with_line": anchor.get("rel") if anchor.get("line") else None,
        "crosses_cut": bool(s.get("crosses_cut")) or None,
        "confidence": s.get("confidence"),
    }
    return _clean(out)


def _sfx(b: dict[str, Any]) -> list[dict[str, Any]]:
    """Sound effects from the effects stem / the mix, plus those anchored on a visual event;
    duplicates within a quarter second are one hit."""
    audio = _d(b.get("audio"))
    pack = _d(b.get("packaging"))
    events = [e for e in _l(_d(audio.get("sfx")).get("events")) if isinstance(e, dict)]
    events += [e for e in _l(pack.get("sfx_anchored")) if isinstance(e, dict)]
    hits: list[dict[str, Any]] = []
    for e in sorted(events, key=lambda e: float(e.get("t") or 0)):
        t = _f(e.get("t"))
        if t is None or any(abs(t - (h["t"] or 0)) < 0.25 for h in hits):
            continue
        on = _d(e.get("on")).get("type") or (
            "text_in" if "appears" in str(e.get("anchor") or "") else None
        )
        hit = {"t": t, "type": e.get("type"), "on": on, "confidence": e.get("confidence")}
        hits.append(_clean(hit))
    return _spread(hits, MAX_SFX)


def _caption_treatment(lines: list[dict[str, Any]]) -> dict[str, Any]:
    """The look of the main caption lane, voted over its lines, and the Rasika caption style it
    is closest to."""
    subs = [c for c in lines if c.get("kind") == "subtitle"] or [
        c for c in lines if c.get("kind") in ("huazi", "label")
    ]
    if not subs:
        return {"present": False}
    words = [int(c.get("words") or 0) for c in subs]
    sizes = [int(c["size_px"]) for c in subs if c.get("size_px")]
    ys = [int(c["at"]["cy_px"]) for c in subs if c.get("at")]
    highlight = _top([c.get("highlight") for c in subs])
    spoken = sum(1 for c in subs if c.get("highlight_spoken"))
    boxed = sum(1 for c in subs if c.get("box"))
    med_words = statistics.median(words) if words else 0
    if boxed >= len(subs) / 2:
        hint = "box"
    elif spoken >= max(1, len(subs) / 3):
        hint = "karaoke"
    elif med_words <= 1.5:
        hint = "one-word"
    else:
        hint = "phrase"
    enters = [str(c.get("enter")) for c in subs if c.get("enter")]
    out: dict[str, Any] = {
        "present": True,
        "lines": len(subs),
        "words_per_line": _f(med_words, 1),
        "max_rows": max(int(c.get("rows") or 1) for c in subs),
        "size_px": round(statistics.median(sizes)) if sizes else None,
        "y_px": round(statistics.median(ys)) if ys else None,
        "band": _top([c.get("band") for c in subs]),
        "fill": _top([c.get("fill_name") for c in subs]),
        "fill_hex": _top([c.get("fill") for c in subs]),
        # a treatment most lines share, not the odd line OCR read with a box
        "outline": _top([c.get("outline") for c in subs]) if _share(subs, "outline") else None,
        "box": _top([c.get("box") for c in subs]) if boxed >= len(subs) / 2 else None,
        "highlight": highlight,
        "highlight_on_speech": spoken > 0 or None,
        "bold": sum(1 for c in subs if c.get("bold")) >= len(subs) / 2 or None,
        "enter": {k: enters.count(k) for k in dict.fromkeys(enters)},
        "style_hint": hint,
    }
    return _clean(out)


def _share(lines: list[dict[str, Any]], key: str) -> bool:
    return sum(1 for c in lines if c.get(key)) >= len(lines) / 2


def summarise(b: dict[str, Any]) -> dict[str, Any]:
    """breakdown.json (rea-video schema) → the compact summary Rasika stores and prompts with."""
    src = _d(b.get("source"))
    duration = float(src.get("duration") or _d(b.get("summary")).get("duration") or 0.0)
    audio = _d(b.get("audio"))
    music = _d(audio.get("music"))
    pack = _d(b.get("packaging"))
    shots_raw = [s for s in _l(b.get("shots")) if isinstance(s, dict)]
    shots = [_shot(s) for s in shots_raw]
    lengths = [
        float(s["duration"])
        for s in shots_raw
        if isinstance(s.get("duration"), int | float) and s["duration"] > 0
    ]
    cuts = [_f(s.get("start")) for s in shots_raw[1:]]
    transitions = [s.get("transition", "cut") for s in shots]
    moves = [s.get("move") for s in shots if s.get("move")]

    cues = [
        c
        for c in _l(pack.get("text_cues"))
        if isinstance(c, dict)
        and c.get("kind") in CAPTION_KINDS
        # a label printed inside the picture (a UI screen, a sign) is not the editor's text
        and not (c.get("kind") == "label" and c.get("part_of_picture"))
    ]
    cues.sort(key=lambda c: float(c.get("t0") or 0))
    lines = [_cue(c) for c in cues]
    overlays = [
        _overlay(s)
        for s in _l(pack.get("stickers"))
        if isinstance(s, dict) and not s.get("in_picture")
    ]
    align = _d(pack.get("sfx_alignment"))
    sfx = _sfx(b)

    pace: dict[str, Any] = {
        "shots": len(shots_raw),
        "mean_shot_sec": _f(statistics.mean(lengths)) if lengths else None,
        "median_shot_sec": _f(statistics.median(lengths)) if lengths else None,
        "shortest_sec": _f(min(lengths)) if lengths else None,
        "longest_sec": _f(max(lengths)) if lengths else None,
        "cuts_per_min": _f(len(cuts) / duration * 60, 1) if duration > 0 else None,
        "cuts": [c for c in cuts if c is not None][:60],
        "transitions": {k: transitions.count(k) for k in dict.fromkeys(transitions)},
        "camera_moves": {k: moves.count(k) for k in dict.fromkeys(moves)},
        "cuts_on_beat_ratio": _f(audio.get("cuts_on_beat_ratio")),
        "cuts_on_beat_chance": _f(audio.get("cuts_on_beat_chance")),
        "beat_synced": bool(audio.get("beat_synced_edit")),
    }
    out: dict[str, Any] = {
        "source": "rea-video",
        "version": str(_d(b.get("tool")).get("version") or ""),
        "duration_sec": _f(duration),
        "vertical": (src.get("aspect_ratio") or "9:16") in ("9:16", "3:4", "4:5"),
        "pace": {**_clean(pace), "beat_synced": pace["beat_synced"]},  # false is a finding
        "shots": _spread(shots, MAX_SHOTS),
        "captions": _caption_treatment(lines),
        "text_lines": _spread(lines, MAX_LINES),
        "overlays": _spread(overlays, MAX_OVERLAYS),
        "music": {
            "present": bool(music.get("present")),
            **_clean(
                {
                    "bpm": _f(music.get("tempo_bpm") or audio.get("tempo_bpm"), 1),
                    "start": _f(music.get("start")),
                    "end": _f(music.get("end")),
                    "section_changes": [_f(t) for t in _l(music.get("section_changes"))][:12],
                }
            ),
        },
        "voice": bool(_d(audio.get("voice")).get("present")),
        "sfx": sfx,
        "sfx_on": {
            k: v.get("with_sfx")
            for k, v in _d(align.get("events_with_sfx")).items()
            if isinstance(v, dict) and v.get("with_sfx")
        },
    }
    if len(shots) > MAX_SHOTS or len(lines) > MAX_LINES:
        out["truncated"] = True
    return out


def _spread(items: list[dict[str, Any]], n: int) -> list[dict[str, Any]]:
    """At most `n` items, evenly over the whole reel (not just its first seconds)."""
    if len(items) <= n:
        return items
    step = len(items) / n
    return [items[int(i * step)] for i in range(n)]


# ── the summary as prompt sections ──


def _scale(t: float | None, k: float) -> float | None:
    return None if t is None else round(t * k, 2)


def evidence(summary: dict[str, Any]) -> str:
    """For the style director (reference.py): the measured breakdown and what to take from it."""
    return (
        "## Shot-by-shot breakdown of the reference (measured with rea-video)\n\n"
        "These are measurements, not guesses: where they disagree with your reading of the stills "
        "on timing, motion, captions or sound, trust them. Use them for: the pace (`pace`, and the "
        "shot lengths, cuts per minute and beat sync stated in `motion.direction`); "
        "`captionStyle` (start from `captions.style_hint`), `captionSize` (≈ `captions.size_px`, "
        "clamped to 40–140), `captionAccent` (the highlight colour, if any) and where the captions "
        "sit (`captions.y_px` on a 1920 px frame, say it in `motion.direction`); `motion.enter` / "
        "`motion.exit` from the caption entrances and the transitions; `motion.camera` from the "
        "camera moves (push-ins → `push`, pans → `glide`/`whip`, fixed shots with hard cuts → "
        "`cut`); `motion.sfxKit` from the sound effects (`none` when there are none); and the "
        "stickers / picture-in-picture moments in `motion.direction`.\n\n"
        + json.dumps(_for_prompt(summary), ensure_ascii=False)
    )


def _for_prompt(summary: dict[str, Any]) -> dict[str, Any]:
    keep = (
        "duration_sec",
        "pace",
        "shots",
        "captions",
        "text_lines",
        "overlays",
        "music",
        "voice",
        "sfx",
        "sfx_on",
    )
    return {k: summary[k] for k in keep if k in summary}


def planner_brief(summary: dict[str, Any], duration_sec: float) -> str:
    """For the planner: the reference's timeline scaled to this reel, so the plan follows its cut
    timing, caption treatment, sticker moments and sound-effect placement."""
    ref_dur = float(summary.get("duration_sec") or 0.0)
    k = duration_sec / ref_dur if ref_dur > 0 and duration_sec > 0 else 1.0
    pace = dict(summary.get("pace") or {})
    cuts = [_scale(c, k) for c in pace.pop("cuts", []) if isinstance(c, int | float)]
    timeline = {
        "scale": round(k, 3),
        "visual_changes_at": cuts,
        "shots": [
            {**s, "t0": _scale(s.get("t0"), k), "t1": _scale(s.get("t1"), k)}
            for s in summary.get("shots") or []
        ],
        "overlays": [
            {**o, "t0": _scale(o.get("t0"), k), "t1": _scale(o.get("t1"), k)}
            for o in summary.get("overlays") or []
        ],
        "sfx": [{**e, "t": _scale(e.get("t"), k)} for e in summary.get("sfx") or []],
    }
    facts = {
        "pace": pace,
        "captions": summary.get("captions") or {},
        "music": summary.get("music") or {},
        "sfx_on": summary.get("sfx_on") or {},
    }
    return (
        "## Reference breakdown (measured shot by shot)\n\n"
        f"The reference runs {ref_dur:.1f} s; this reel runs {duration_sec:.1f} s, so its times "
        f"below are already scaled by {k:.2f} onto this reel. Follow it:\n"
        "- **Cut timing**: land a new visual (mode switch, zoom, element) near each "
        "`visual_changes_at` time, snapped to the nearest word boundary; keep the reference's "
        "shot lengths (`pace`). When `pace.beat_synced` is true, the reference cuts on the beat.\n"
        "- **Captions**: match `captions` — words per line, case and weight, size (`size_px`), "
        "colour, outline or box, highlight colour, and `captions.y` = `captions.y_px`.\n"
        "- **Stickers / picture-in-picture**: put an element (`chips`, a small card, a `pip`) "
        "where the reference shows one, for about as long, in the same part of the frame (`at` "
        "is in % of the frame; `cx_px`/`cy_px` on 1080 × 1920).\n"
        "- **Sound effects**: put hits where the reference has them (`sfx`), on the same kind of "
        "event (`on`: a caption or sticker coming in, a cut); none where it has none.\n"
        "Timing comes from the user's words first: never cut mid-word to hit a time.\n\n"
        + json.dumps(facts, ensure_ascii=False)
        + "\n\n"
        + json.dumps(timeline, ensure_ascii=False)
    )
