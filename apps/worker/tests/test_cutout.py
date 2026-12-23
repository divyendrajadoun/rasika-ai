import json
from pathlib import Path
from typing import Any

import pytest

from rasika_worker import cutout
from rasika_worker.render import RenderSpec, build_harness, visual_key
from rasika_worker.settings import Settings


def _plan(*windows: tuple[float, float], faceless: bool = False) -> dict[str, Any]:
    els: list[dict[str, Any]] = [
        {"id": f"c{i}", "type": "cutout", "look": "behind", "t0": a, "t1": b}
        for i, (a, b) in enumerate(windows)
    ]
    els.append({"id": "t", "type": "posterText", "t0": 0, "t1": 2, "top": 200})
    return {"meta": {"fps": 30, "durationSec": 20, "faceless": faceless}, "elements": els}


def test_windows_add_warmup_and_merge_close_runs() -> None:
    plan = _plan((2.0, 3.0), (3.1, 4.0), (10.0, 11.0))
    runs = cutout.cutout_windows(plan, 30, 600)
    # 2.0–3.0 and 3.1–4.0 are closer than the warm-up: one run, the state carries across
    assert runs == [(51, 60, 121), (291, 300, 331)]
    keep = cutout.kept_frames(plan, 30, 600)
    assert 60 in keep and 90 in keep and 92 not in keep and 93 in keep
    assert 51 not in keep  # warm-up frames are fed to the model, never written
    assert min(keep) == 60 and max(keep) == 330


def test_windows_clamp_to_the_clip() -> None:
    assert cutout.cutout_windows(_plan((0.0, 1.0)), 30, 600)[0][0] == 0
    assert cutout.cutout_windows(_plan((19.0, 25.0)), 30, 600)[-1][2] == 600
    assert cutout.cutout_windows(_plan(), 30, 600) == []


def test_downsample_ratio_follows_rvm() -> None:
    assert cutout.downsample_ratio(1080, 1920) == pytest.approx(512 / 1920)
    assert cutout.downsample_ratio(540, 960) == pytest.approx(512 / 960)
    assert cutout.downsample_ratio(320, 480) == 1.0


class _FakeMatter:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.runs: list[int] = []

    def run(self, frames: list[Path], keep: list[bool], out: list[Path]) -> int:
        if self.fail:
            raise RuntimeError("boom")
        self.runs.append(len(frames))
        for k, dest in zip(keep, out, strict=True):
            if k:
                dest.write_bytes(b"png")
        return sum(keep)


def test_prepare_writes_only_window_frames(tmp_path: Path) -> None:
    plan = _plan((1.0, 2.0))
    fake = _FakeMatter()
    out, src = cutout.prepare_cutouts(
        Settings(), plan, tmp_path, 600, tmp_path / "cut", matter=fake
    )  # type: ignore[arg-type]
    assert out is plan and src == (tmp_path / "cut", 600)
    names = sorted(p.name for p in (tmp_path / "cut").glob("*.png"))
    assert names[0] == "f00031.png" and names[-1] == "f00061.png" and len(names) == 31
    assert fake.runs == [40]  # 9 warm-up frames + 31 kept


def test_failures_drop_the_cutouts_instead_of_the_render(tmp_path: Path) -> None:
    plan = _plan((1.0, 2.0))
    out, src = cutout.prepare_cutouts(
        Settings(),
        plan,
        tmp_path,
        600,
        tmp_path / "cut",
        matter=_FakeMatter(fail=True),  # type: ignore[arg-type]
    )
    assert src is None and [e["type"] for e in out["elements"]] == ["posterText"]
    assert len(plan["elements"]) == 2  # the caller's plan is untouched
    missing = Settings(CUTOUT_MODEL_PATH=str(tmp_path / "nope.onnx"))  # type: ignore[call-arg]
    if cutout.model_path(missing) is None:
        out, src = cutout.prepare_cutouts(missing, plan, tmp_path, 600, tmp_path / "cut")
        assert src is None and all(e["type"] != "cutout" for e in out["elements"])
    off = Settings(ENABLE_CUTOUT=False)  # type: ignore[call-arg]
    assert cutout.prepare_cutouts(off, plan, tmp_path, 600, tmp_path / "c2")[1] is None
    faceless = _plan((1.0, 2.0), faceless=True)
    assert cutout.prepare_cutouts(Settings(), faceless, tmp_path, 600, tmp_path / "c3")[1] is None
    none = _plan()
    assert cutout.prepare_cutouts(Settings(), none, tmp_path, 600, tmp_path / "c4") == (none, None)


def test_harness_config_and_cache_key_carry_the_matte(tmp_path: Path) -> None:
    settings = Settings()
    if not settings.engine_bundle.exists():
        pytest.skip("engine bundle not built")
    frames = tmp_path / "frames"
    frames.mkdir()
    cut = tmp_path / "cutout"
    cut.mkdir()
    (cut / "f00031.png").write_bytes(b"a")
    source = tmp_path / "clip"
    source.write_bytes(b"x")
    plan = {**_plan((1.0, 2.0)), "sfx": {}}
    spec = RenderSpec(plan, [], {}, frames, 600, None, cutout=(cut, 600), cache_source=source)
    build_harness(tmp_path, settings, spec, grain=False)
    cfg = json.loads((tmp_path / "eng" / "config.js").read_text(encoding="utf-8")[17:-2])
    assert cfg["cutout"] == {"pattern": "../cutout/f%05d.png", "count": 600}
    key = visual_key(spec, settings)
    (cut / "f00032.png").write_bytes(b"b")
    assert visual_key(spec, settings) != key
    spec.cutout = None
    assert visual_key(spec, settings) != key


def _model() -> Path | None:
    return cutout.model_path(Settings())


@pytest.mark.skipif(_model() is None, reason="RVM model not present (CUTOUT_MODEL_PATH)")
def test_smoke_real_model_mattes_a_frame(tmp_path: Path) -> None:
    from PIL import Image, ImageDraw

    frames = tmp_path / "frames"
    frames.mkdir()
    for i in range(1, 13):
        im = Image.new("RGB", (270, 480), (90, 120, 160))
        d = ImageDraw.Draw(im)
        d.ellipse((95, 120, 175, 210), fill=(225, 180, 150))
        d.rectangle((70, 210, 200, 480), fill=(40, 40, 50))
        im.save(frames / f"f{i:05d}.jpg")
    plan = _plan((0.2, 0.35))
    out, src = cutout.prepare_cutouts(Settings(), plan, frames, 12, tmp_path / "cut")
    assert src is not None and out is plan
    pngs = sorted((tmp_path / "cut").glob("*.png"))
    assert [p.name for p in pngs] == [f"f{i:05d}.png" for i in range(7, 12)]
    im = Image.open(pngs[-1])
    assert im.mode == "RGBA" and im.size == (270, 480)
