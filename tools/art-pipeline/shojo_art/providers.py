"""Swappable providers for the AI-replaceable steps: decomposition, inpainting, expression states.

Everything downstream (validation, previews, rigging, the app) only sees the PSD a
decomposer writes, so a provider can be replaced without touching the rest. Each provider
reports whether it can run here (`available`) before the pipeline tries it, and says how
far it has actually been tested (`tested`).

Built in and tested on the real artwork: `classical` decomposer, `telea` inpainter,
`procedural` states. The others wrap external tools you install yourself; they never
download or install anything and only run once their weights are hash-verified.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Dict, Optional

import numpy as np
from PIL import Image

from . import models

ART_PIPELINE = Path(__file__).resolve().parents[1]
PSD2LIVE_MANIFEST = ART_PIPELINE / "layer_manifest_psd2live.json"
CUBISM_MANIFEST = ART_PIPELINE / "layer_manifest.json"


@dataclass
class Availability:
    ok: bool
    reason: str = ""


def _sanitized_env(extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    """Environment for third-party tools: no tokens, keys or proxies from this shell."""
    keep = ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "HF_HOME", "TORCH_HOME")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    env.update(extra or {})
    return env


def _device() -> str:
    try:
        import torch  # noqa: F401  (only to pick a device; not a requirement)

        if torch.backends.mps.is_available():
            return "mps"
        if torch.cuda.is_available():
            return "cuda"
    except Exception:
        pass
    return "mps" if sys.platform == "darwin" else "cpu"


# --------------------------------------------------------------------------- inpainters


class Inpainter:
    name = ""
    tested = ""

    def available(self, opts: dict) -> Availability:
        return Availability(True)

    def __call__(self, rgb: np.ndarray, known: np.ndarray, region: np.ndarray) -> np.ndarray:
        raise NotImplementedError


class TeleaInpainter(Inpainter):
    name = "telea"
    tested = "real artwork (tests/test_decompose.py)"

    def __call__(self, rgb, known, region):
        from .decompose import _inpaint

        return _inpaint(rgb, known, region)


class IOPaintLamaInpainter(Inpainter):
    """LaMa through the IOPaint CLI (`pip install iopaint`), e.g. `--device mps` on Apple Silicon.

    The hash-verified weight file is linked into a private TORCH_HOME cache so IOPaint finds
    it there and does not download anything itself.
    """

    name = "iopaint-lama"
    tested = "adapter contract only (stub CLI in tests); real LaMa not run yet"
    model_id = "anime-lama"
    iopaint_model = "anime-lama"

    def __init__(self, opts: Optional[dict] = None):
        self.opts = opts or {}

    def _exe(self) -> Optional[str]:
        return self.opts.get("iopaint") or shutil.which("iopaint")

    def available(self, opts):
        self.opts = {**self.opts, **opts}
        if not self._exe():
            return Availability(False, "iopaint CLI not installed (pip install iopaint)")
        st = models.status(self.model_id, root=self.opts.get("models_dir"))
        if st != "verified":
            return Availability(False, f"weights '{self.model_id}' are {st}: python -m shojo_art models fetch {self.model_id}")
        return Availability(True)

    def __call__(self, rgb, known, region):
        out = rgb.copy()
        todo = region & ~known
        if not todo.any() or not known.any():
            return out
        ys, xs = np.nonzero(region | known)
        pad = 24
        y0, x0 = max(0, ys.min() - pad), max(0, xs.min() - pad)
        y1, x1 = min(rgb.shape[0], ys.max() + 1 + pad), min(rgb.shape[1], xs.max() + 1 + pad)
        crop = out[y0:y1, x0:x1].copy()
        k, t = known[y0:y1, x0:x1], todo[y0:y1, x0:x1]
        crop[~k & ~t] = crop[k].mean(0)  # don't let unrelated parts bleed in, as with Telea
        root = Path(self.opts.get("models_dir") or models.models_dir())
        weights = models.model_path(self.model_id, "anime-manga-big-lama.pt", root)
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            (td / "img").mkdir()
            (td / "mask").mkdir()
            ckpt = td / "torch/hub/checkpoints"
            ckpt.mkdir(parents=True)
            if weights.exists():
                (ckpt / weights.name).symlink_to(weights)
            Image.fromarray(crop).save(td / "img/part.png")
            Image.fromarray(t.astype(np.uint8) * 255).save(td / "mask/part.png")
            cmd = [self._exe(), "run", f"--model={self.iopaint_model}", f"--device={self.opts.get('device') or _device()}", f"--image={td / 'img'}", f"--mask={td / 'mask'}", f"--output={td / 'out'}", f"--model-dir={td}"]
            subprocess.run(cmd, check=True, env=_sanitized_env({"TORCH_HOME": str(td / "torch"), "PYTORCH_ENABLE_MPS_FALLBACK": "1"}), capture_output=True, timeout=600)
            filled = np.asarray(Image.open(td / "out/part.png").convert("RGB"))
        if filled.shape != crop.shape:
            raise RuntimeError(f"iopaint returned {filled.shape}, expected {crop.shape}")
        out[y0:y1, x0:x1][t] = filled[t]
        return out


class ZooLamaInpainter(Inpainter):
    """LaMa (OpenCV Zoo ONNX) through OpenCV DNN: CPU on Linux and macOS, no torch."""

    name = "lama-zoo"
    tested = "window/paste logic with a fake network; the real model has not run (weights not approved yet)"

    def __init__(self, opts: Optional[dict] = None):
        self.opts = opts or {}
        self._model = None

    def available(self, opts):
        self.opts = {**self.opts, **opts}
        from . import ml

        reason = ml.available("lama-zoo", self.opts.get("models_dir"))
        return Availability(reason is None, reason or "")

    def __call__(self, rgb, known, region):
        from . import ml

        if self._model is None:
            self._model = ml.ZooLama(root=self.opts.get("models_dir"))
        return self._model(rgb, known, region)


INPAINTERS: Dict[str, Callable[[], Inpainter]] = {"lama-zoo": ZooLamaInpainter, "iopaint-lama": IOPaintLamaInpainter, "telea": TeleaInpainter}


def pick_inpainter(name: str, opts: dict) -> Inpainter:
    """`auto`: the first learned inpainter whose weights are verified, else Telea (whose
    smeared fills the QC stage then flags)."""
    if name != "auto":
        inp = INPAINTERS[name]()
        inp.available(opts)
        return inp
    for cand in ("lama-zoo", "iopaint-lama", "telea"):
        inp = INPAINTERS[cand]()
        if inp.available(dict(opts)).ok:
            return inp
    return TeleaInpainter()


# --------------------------------------------------------------------------- expression states


STATE_GENERATORS = {"procedural": "shojo_art.decompose:procedural_states"}
# Not wired: LivePortrait re-animates a whole portrait (MIT code, non-commercial InsightFace
# detector, trained on real faces). Its frames could be cut into eye/mouth state layers,
# but anime faces are unsupported upstream — see docs/ART_PIPELINE.md.


def state_generator(name: str):
    from importlib import import_module

    if name not in STATE_GENERATORS:
        raise KeyError(f"unknown state generator '{name}' (known: {', '.join(STATE_GENERATORS)})")
    mod, fn = STATE_GENERATORS[name].split(":")
    return getattr(import_module(mod), fn)


# --------------------------------------------------------------------------- decomposers


class Decomposer:
    name = ""
    tested = ""
    manifest = PSD2LIVE_MANIFEST

    def available(self, opts: dict) -> Availability:
        return Availability(True)

    def run(self, source: Path, out_psd: Path, opts: dict) -> dict:
        """Write `out_psd`; return a JSON-able report (must include 'manifest')."""
        raise NotImplementedError


class ClassicalDecomposer(Decomposer):
    name = "classical"
    tested = "real artwork: coverage 99.9%, mean error 0.8/255 (tests/test_decompose.py)"

    def available(self, opts):
        name = opts.get("inpainter", "auto")
        return Availability(True) if name == "auto" else INPAINTERS[name]().available(opts)

    def run(self, source, out_psd, opts):
        from .decompose import decompose, report, write_decomposition

        inp = pick_inpainter(opts.get("inpainter", "auto"), opts)
        d = decompose(source, scale=int(opts.get("scale", 2)), inpaint=inp, states=state_generator(opts.get("states", "procedural")))
        write_decomposition(d, out_psd)
        return {**report(d), "manifest": str(self.manifest), "inpainter": inp.name}


class ImportPSDDecomposer(Decomposer):
    """A decomposition PSD made elsewhere (See-through on another machine, a commission, …),
    converted to the Cubism layer structure by `organize`."""

    name = "psd-import"
    tested = "organize() unit tests with synthetic decompositions"
    manifest = CUBISM_MANIFEST

    def available(self, opts):
        p = opts.get("import_psd")
        if not p:
            return Availability(False, "no --import-psd given")
        return Availability(Path(p).exists(), f"{p} not found")

    def run(self, source, out_psd, opts):
        from .organize import organize

        r = organize(out_psd, source, Path(opts["import_psd"]), self.manifest, Path(opts["hires"]) if opts.get("hires") else None)
        return {**r, "manifest": str(self.manifest)}


class SeeThroughDecomposer(Decomposer):
    """See-through (github.com/shitagaki-lab/see-through) in a checkout you set up yourself:
    SHOJO_SEETHROUGH_DIR=/path/to/see-through, with its own Python env in .venv."""

    name = "see-through"
    tested = "not run: weights unresolved (Hugging Face unreachable) and no CUDA/MPS here"
    manifest = CUBISM_MANIFEST

    def _dir(self, opts) -> Optional[Path]:
        p = opts.get("seethrough_dir") or os.environ.get("SHOJO_SEETHROUGH_DIR")
        return Path(p) if p else None

    def available(self, opts):
        d = self._dir(opts)
        if not d:
            return Availability(False, "SHOJO_SEETHROUGH_DIR not set")
        if not (d / "inference/scripts/inference_psd.py").exists():
            return Availability(False, f"{d} is not a See-through checkout")
        st = models.status("see-through", root=opts.get("models_dir"))
        if st != "verified":
            return Availability(False, f"see-through weights are {st}")
        return Availability(True)

    def run(self, source, out_psd, opts):
        from .organize import organize

        d = self._dir(opts)
        py = opts.get("seethrough_python") or str(d / ".venv/bin/python")
        before = set((d / "workspace/layerdiff_output").glob("**/*.psd"))
        subprocess.run([py, "inference/scripts/inference_psd.py", "--srcp", str(Path(source).resolve()), "--save_to_psd"], cwd=d, check=True, env=_sanitized_env({"PYTORCH_ENABLE_MPS_FALLBACK": "1"}), timeout=3600)
        new = sorted(set((d / "workspace/layerdiff_output").glob("**/*.psd")) - before, key=lambda p: p.stat().st_mtime)
        if not new:
            raise RuntimeError("See-through finished without writing a PSD")
        r = organize(out_psd, source, new[-1], self.manifest, Path(opts["hires"]) if opts.get("hires") else None)
        return {**r, "manifest": str(self.manifest), "raw_psd": str(new[-1])}


class PartsAssembler(Decomposer):
    """Separately drawn parts (one image per part, white or checkerboard background) cut
    out, split into rig layers and placed on the source composition (assemble.py)."""

    name = "parts"
    tested = "real drawings of this character: all 21 layers placed; composite covers 94% of the source"
    required = ("front_hair", "face", "eyes_open", "mouth_closed", "body")

    def _dir(self, source: Optional[Path], opts) -> Optional[Path]:
        if opts.get("parts_dir"):
            return Path(opts["parts_dir"])
        if source is not None:
            guess = Path(source).resolve().parent.parent / "parts" / "raw"  # art/source → art/parts/raw
            if guess.exists():
                return guess
        return None

    def available(self, opts):
        d = self._dir(Path(opts["source"]) if opts.get("source") else None, opts)
        if d is None or not d.exists():
            return Availability(False, "no drawn parts (art/parts/raw or --parts)")
        missing = [r for r in self.required if not list(d.glob(r + ".*"))]
        if missing:
            return Availability(False, f"{d} lacks: {', '.join(missing)}")
        return Availability(True)

    def run(self, source, out_psd, opts):
        from .assemble import assemble, report, write_psd

        d = self._dir(source, opts)
        asm = assemble(d, source, k=float(opts.get("canvas_scale", 2.0)), log=lambda *_: None)
        write_psd(asm, out_psd)
        rep = report(asm)
        return {
            **rep,
            "manifest": str(self.manifest),
            "parts_dir": str(d),
            "generated": [],  # every pixel comes from the drawings
            "drawn_parts": True,
            "rule_placed": [l["name"] for l in rep["layers"] if l["needs_review"]],
            "placement": [asm.k, list(asm.offset)],
            # drawn separately, so they differ from the source in detail; holes are as drawn
            "content_limits": {"min_coverage": 0.90, "max_mae": 30.0, "holes_are_errors": False},
        }


DECOMPOSERS: Dict[str, Callable[[], Decomposer]] = {"parts": PartsAssembler, "see-through": SeeThroughDecomposer, "psd-import": ImportPSDDecomposer, "classical": ClassicalDecomposer}


def describe(opts: Optional[dict] = None) -> list:
    """Availability of every provider on this machine (for `python -m shojo_art providers`)."""
    opts = opts or {}
    rows = []
    for kind, reg in (("decomposer", DECOMPOSERS), ("inpainter", INPAINTERS)):
        for name, cls in reg.items():
            a = cls().available(dict(opts))
            rows.append({"kind": kind, "name": name, "available": a.ok, "reason": a.reason, "tested": cls.tested})
    for name in STATE_GENERATORS:
        rows.append({"kind": "states", "name": name, "available": True, "reason": "", "tested": "real artwork"})
    return rows
