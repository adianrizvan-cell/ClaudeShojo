import hashlib
import json
import os
import stat
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from shojo_art import models
from shojo_art.pipeline import Pipeline
from shojo_art.providers import DECOMPOSERS, Availability, Decomposer, IOPaintLamaInpainter
from shojo_art.psd_writer import Layer, write_psd


# ---------------------------------------------------------------- model registry


def _registry(url, **pin):
    return {"m": {"license": "x", "macos": "x", "files": [{"name": "w.bin", "url": url, **pin}]}}


def test_fetch_verifies_pinned_hash_and_records_lock(tmp_path):
    src = tmp_path / "w.bin"
    src.write_bytes(b"weights")
    reg = _registry(src.as_uri(), sha256=hashlib.sha256(b"weights").hexdigest())
    root = tmp_path / "models"
    assert models.status("m", reg, root) == "missing"
    models.fetch("m", reg, root, log=lambda *_: None)
    assert models.status("m", reg, root) == "verified"
    assert json.loads((root / "models.lock.json").read_text())["m"]["w.bin"]["pinned_by"] == "sha256"
    (root / "m/w.bin").write_bytes(b"tampered")
    assert models.status("m", reg, root) == "hash-mismatch"


def test_fetch_rejects_wrong_hash_and_leaves_nothing(tmp_path):
    src = tmp_path / "w.bin"
    src.write_bytes(b"weights")
    reg = _registry(src.as_uri(), md5="0" * 32)
    root = tmp_path / "models"
    with pytest.raises(models.ModelError, match="does not match"):
        models.fetch("m", reg, root, log=lambda *_: None)
    assert not list((root / "m").iterdir())


def test_unpinned_needs_trust_on_first_use_then_is_pinned(tmp_path):
    src = tmp_path / "w.bin"
    src.write_bytes(b"weights")
    reg = _registry(src.as_uri())
    root = tmp_path / "models"
    with pytest.raises(models.ModelError, match="trust-on-first-use"):
        models.fetch("m", reg, root, log=lambda *_: None)
    models.fetch("m", reg, root, trust_on_first_use=True, log=lambda *_: None)
    assert models.status("m", reg, root) == "verified"
    src.write_bytes(b"swapped upstream")
    (root / "m/w.bin").unlink()
    with pytest.raises(models.ModelError, match="does not match"):
        models.fetch("m", reg, root, log=lambda *_: None)  # the recorded hash now pins it


def test_real_registry_is_well_formed():
    reg = models.load_registry()
    for mid, e in reg.items():
        assert e["license"] and e["macos"], mid
        for f in e["files"]:
            assert f["url"].startswith("https://"), mid
        if e.get("status") != "unresolved":
            assert e["files"], mid


# ---------------------------------------------------------------- pipeline


@pytest.fixture
def art(tmp_path):
    """A small 'character' (orange disc) on the light grey background the audit expects."""
    img = np.full((256, 256, 3), 238, np.uint8)
    yy, xx = np.indices((256, 256))
    disc = (yy - 128) ** 2 + (xx - 128) ** 2 < 70**2
    img[disc] = (230, 120, 60)
    p = tmp_path / "char.png"
    Image.fromarray(img).save(p)
    return p, disc


class Fake(Decomposer):
    calls = []

    def __init__(self, name, mode, disc):
        self.name, self.mode, self.disc = name, mode, disc

    def available(self, opts):
        return Availability(self.mode != "unavailable", "not installed")

    def run(self, source, out_psd, opts):
        Fake.calls.append(self.name)
        if self.mode == "crash":
            raise RuntimeError("out of memory")
        rgb = np.asarray(Image.open(source).convert("RGB"))
        rgba = np.dstack([rgb, np.where(self.disc, 255, 0).astype(np.uint8)])
        if self.mode == "bad":
            rgba[..., :3] = 0  # wrong colours: must be rejected by the content gate
        # a layer behind the disc that was NOT reconstructed under it: moving the disc
        # reveals that hole, which QC must catch
        back = np.zeros((256, 256, 4), np.uint8)
        back[30:226, 30:226] = (238, 238, 238, 255)
        back[self.disc] = 0
        write_psd(out_psd, 256, 256, [Layer("face", rgba, 0, 0), Layer("back hair", back, 0, 0)])
        return {"manifest": str(Path(__file__).resolve().parents[1] / "layer_manifest_psd2live.json")}


def _install(monkeypatch, disc, **modes):
    Fake.calls = []
    for name, mode in modes.items():
        monkeypatch.setitem(DECOMPOSERS, name, lambda name=name, mode=mode: Fake(name, mode, disc))
    return list(modes)


def test_decompose_falls_back_past_unavailable_crashing_and_rejected_providers(art, tmp_path, monkeypatch):
    src, disc = art
    order = _install(monkeypatch, disc, a="unavailable", b="crash", c="bad", d="good")
    pl = Pipeline(src, tmp_path / "work", {"providers": order}, log=lambda *_: None)
    assert pl.run(until="preview") == 0
    info = pl.state["stages"]["decompose"]["info"]
    assert info["provider"] == "d"
    assert [a["result"] for a in info["attempts"]] == ["unavailable", "failed", "rejected", "ok"]
    assert "out of memory" in info["attempts"][1]["reason"]
    assert Fake.calls == ["b", "c", "d"]
    assert (tmp_path / "work/preview/char_layers.png").exists()


def test_all_providers_failing_fails_the_stage_without_a_stale_psd(art, tmp_path, monkeypatch):
    src, disc = art
    order = _install(monkeypatch, disc, c="bad")
    pl = Pipeline(src, tmp_path / "work", {"providers": order}, log=lambda *_: None)
    assert pl.run() == 1
    st = pl.state["stages"]["decompose"]
    assert st["status"] == "failed" and "c: rejected" in st["error"]
    assert not (tmp_path / "work/char_layers.psd").exists()
    assert "preview" not in pl.state["stages"]


def test_resume_skips_finished_stages_and_reruns_from_the_failure(art, tmp_path, monkeypatch):
    src, disc = art
    order = _install(monkeypatch, disc, d="good")
    work = tmp_path / "work"
    boom = {"n": 1}
    real = Pipeline._stage_preview

    def flaky(self):
        if boom["n"]:
            boom["n"] -= 1
            raise OSError("disk full")
        return real(self)

    monkeypatch.setattr(Pipeline, "_stage_preview", flaky)
    pl = Pipeline(src, work, {"providers": order}, log=lambda *_: None)
    assert pl.run(until="preview") == 1
    assert pl.state["stages"]["preview"]["status"] == "failed"
    assert json.loads((work / "state.json").read_text())["stages"]["preview"]["error"] == "OSError: disk full"

    pl2 = Pipeline(src, work, {"providers": order}, log=lambda *_: None)  # a fresh process
    assert pl2.run(until="preview") == 0
    assert Fake.calls == ["d"]  # decompose was not redone
    assert pl2.state["stages"]["decompose"]["status"] == "cached"
    assert [h["status"] for h in pl2.state["stages"]["preview"]["history"]] == ["failed", "done"]


def test_changed_options_or_damaged_outputs_invalidate_the_cache(art, tmp_path, monkeypatch):
    src, disc = art
    order = _install(monkeypatch, disc, d="good")
    work = tmp_path / "work"
    Pipeline(src, work, {"providers": order}, log=lambda *_: None).run(until="decompose")
    (work / "char_layers.psd").write_bytes(b"truncated")
    Pipeline(src, work, {"providers": order}, log=lambda *_: None).run(until="decompose")
    Pipeline(src, work, {"providers": order, "scale": 1}, log=lambda *_: None).run(until="decompose")
    assert Fake.calls == ["d", "d", "d"]


def test_rig_is_blocked_by_failed_qc_then_by_missing_psd2live(art, tmp_path, monkeypatch):
    src, disc = art
    order = _install(monkeypatch, disc, d="good")
    monkeypatch.setattr(Pipeline, "_stage_validate", lambda self: {"outputs": []})
    pl = Pipeline(src, tmp_path / "work", {"providers": order}, log=lambda *_: None)
    assert pl.run() == 3
    rig = pl.state["stages"]["rig"]
    assert rig["status"] == "blocked" and "failed QC" in rig["error"]  # moving the disc reveals the unfilled hole
    assert pl.state["stages"]["export"]["status"] == "done"
    manifest = json.loads((tmp_path / "work/export/manifest.json").read_text())
    assert manifest["rig_ready"] is False and manifest["layers"][0]["qc"] == "fail"
    png = Image.open(tmp_path / "work/export" / manifest["layers"][0]["file"])
    assert png.mode == "RGBA" and png.size == (256, 256)

    monkeypatch.setattr(Pipeline, "_stage_qc", lambda self: {"outputs": [], "counts": {}, "failed": []})
    monkeypatch.setattr(Pipeline, "_stage_export", lambda self: {"outputs": []})
    pl = Pipeline(src, tmp_path / "work2", {"providers": order}, log=lambda *_: None)
    assert pl.run() == 3
    assert "approval" in pl.state["stages"]["rig"]["error"]


# ---------------------------------------------------------------- external inpainter adapter

STUB = """#!{py}
import os, sys
from pathlib import Path
import numpy as np
from PIL import Image
args = dict(a.split("=", 1) for a in sys.argv[2:])
assert sys.argv[1] == "run" and args["--model"] == "anime-lama", sys.argv
assert "SECRET_TOKEN" not in os.environ, "environment was not sanitized"
assert (Path(os.environ["TORCH_HOME"]) / "hub/checkpoints/anime-manga-big-lama.pt").exists()
out = Path(args["--output"]); out.mkdir()
for f in Path(args["--image"]).iterdir():
    img = np.asarray(Image.open(f).convert("RGB")).copy()
    m = np.asarray(Image.open(Path(args["--mask"]) / f.name)) > 127
    img[m] = (1, 2, 3)
    Image.fromarray(img).save(out / f.name)
"""


def test_iopaint_adapter_contract_with_a_stub_cli(tmp_path, monkeypatch):
    exe = tmp_path / "iopaint"
    exe.write_text(STUB.format(py=sys.executable))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    root = tmp_path / "models"
    (root / "anime-lama").mkdir(parents=True)
    (root / "anime-lama/anime-manga-big-lama.pt").write_bytes(b"w")
    monkeypatch.setenv("SECRET_TOKEN", "do-not-leak")
    rgb = np.full((60, 80, 3), 200, np.uint8)
    known = np.zeros((60, 80), bool)
    known[:, :40] = True
    region = np.zeros((60, 80), bool)
    region[10:50, 10:70] = True
    out = IOPaintLamaInpainter({"iopaint": str(exe), "models_dir": str(root), "device": "cpu"})(rgb, known, region)
    todo = region & ~known
    assert (out[todo] == (1, 2, 3)).all()
    assert (out[~todo] == 200).all()
    # without verified weights the provider reports itself unavailable instead of running
    a = IOPaintLamaInpainter().available({"iopaint": str(exe), "models_dir": str(root)})
    assert not a.ok and "fetch anime-lama" in a.reason
