"""The creator's voice note: what they want from the reel, said instead of typed.

The web uploads one or more assets of kind `voice_note` (webm, mp4, mpeg or wav, up to 2 minutes
each). The pipeline hears each once (the same Transcriber as the take, any language), keeps the text
in the asset's `meta.transcript` and `meta.language`, and writes them, joined, to
`style_options.voiceNote` for the director (autopick.py) and the planner.
"""

from __future__ import annotations

from typing import Any

KIND = "voice_note"
#: a note is at most 2 minutes; anything longer is cut when it is heard
MAX_SEC = 120.0
#: the joined text kept on the project
MAX_CHARS = 4000


def cached(asset: dict[str, Any]) -> tuple[str, str] | None:
    """(language, text) already heard for this note, or None."""
    meta = asset.get("meta") or {}
    if isinstance(meta, dict) and isinstance(meta.get("transcript"), str):
        return str(meta.get("language") or "auto"), str(meta["transcript"])
    return None


def join(notes: list[tuple[str, str]]) -> str:
    """The notes as one text, in the order they were recorded, prefixed with the language heard:
    "[hi] text one\\n\\ntext two" when all share a language, each note prefixed when they differ.
    Empty notes are left out; the whole is held to MAX_CHARS."""
    kept = [(lang.strip() or "auto", " ".join(text.split())) for lang, text in notes]
    kept = [(lang, text) for lang, text in kept if text]
    if not kept:
        return ""
    langs = list(dict.fromkeys(lang for lang, _ in kept))
    if len(langs) == 1:
        out = f"[{langs[0]}] " + "\n\n".join(text for _, text in kept)
    else:
        out = "\n\n".join(f"[{lang}] {text}" for lang, text in kept)
    return out[:MAX_CHARS]
