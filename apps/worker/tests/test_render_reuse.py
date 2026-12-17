from pathlib import Path

from rasika_worker.render import RenderSpec, segment_key, visual_key
from rasika_worker.settings import Settings


def test_reuse_requires_same_visual_inputs(tmp_path: Path) -> None:
    source = tmp_path / "clip"
    source.write_bytes(b"original")
    settings = Settings()
    title = {"id": "title", "type": "posterText", "top": 150, "t0": 0, "t1": 2}
    plan = {"elements": [title], "meta": {"fps": 30}, "sfx": {"intensity": 0.8}}
    spec = RenderSpec(plan, [], {}, tmp_path, 900, None, cache_source=source)
    shared = visual_key(spec, settings)
    assert shared
    first = segment_key(spec, shared, 0, 450)
    last = segment_key(spec, shared, 450, 900)
    title["top"] = 220
    assert segment_key(spec, shared, 0, 450) != first
    assert segment_key(spec, shared, 450, 900) == last
    plan["sfx"] = {"intensity": 0.1}
    assert visual_key(spec, settings) == shared
    spec.words = [{"w": "updated", "t": 0.8}]
    assert visual_key(spec, settings) != shared
    spec.words = []
    source.write_bytes(b"recut")
    assert visual_key(spec, settings) != shared
    title["type"] = "codeScene"
    assert visual_key(spec, settings) is None
