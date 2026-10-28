"""Resumable pipeline: audit → decompose → preview → validate → rig.

Every stage records its status, inputs fingerprint, outputs (with sha256) and errors in
`<work>/state.json`, written after each transition. On a re-run a stage is skipped when
it finished before with the same inputs and its outputs are still intact, so a failure
late in the chain doesn't redo the slow early stages. The decompose stage tries providers
in order and falls back to the next one when a provider is unavailable, crashes, or
produces layers that fail the content check (coverage / colour error against the source).

Statuses: done, cached (skipped, still valid), failed, blocked (needs something only you
can provide, e.g. approval to build PSD2Live), running (crashed mid-stage; re-run it).
"""
from __future__ import annotations

import hashlib
import json
import time
import traceback
from pathlib import Path
from typing import Callable, Dict, List, Optional

import numpy as np
from PIL import Image, ImageDraw

from .providers import DECOMPOSERS

STAGES = ["audit", "decompose", "preview", "validate", "rig"]
MAX_HISTORY = 20


class StageBlocked(Exception):
    """The stage can't run until the user provides or approves something (not a failure)."""


class StageFailed(Exception):
    pass


def _sha(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _fingerprint(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:16]


class Pipeline:
    def __init__(self, source: Path, work: Path, opts: Optional[dict] = None, log: Callable[[str], None] = print):
        self.source = Path(source)
        self.work = Path(work)
        self.opts = {"providers": ["see-through", "classical"], "scale": 2, "inpainter": "telea", "states": "procedural", **(opts or {})}
        self.log = log
        self.state_path = self.work / "state.json"
        self.state = json.loads(self.state_path.read_text()) if self.state_path.exists() else {"stages": {}}

    # ------------------------------------------------------------------ state

    def _save(self) -> None:
        self.work.mkdir(parents=True, exist_ok=True)
        tmp = self.state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, indent=2))
        tmp.replace(self.state_path)

    def stage(self, name: str) -> dict:
        return self.state["stages"].setdefault(name, {"status": "pending", "history": []})

    def _outputs_intact(self, st: dict) -> bool:
        return all(Path(p).exists() and _sha(Path(p)) == h for p, h in st.get("outputs", {}).items())

    def _inputs(self, name: str) -> str:
        """What a stage's result depends on: the source, the options it uses, upstream outputs."""
        src = _sha(self.source)
        upstream = {s: self.state["stages"].get(s, {}).get("outputs", {}) for s in STAGES[: STAGES.index(name)]}
        used = {
            "audit": [],
            "decompose": ["providers", "scale", "inpainter", "states", "import_psd", "hires"],
            "preview": [],
            "validate": [],
            "rig": ["psd2live"],
        }[name]
        return _fingerprint(src, {k: self.opts.get(k) for k in used}, upstream)

    # ------------------------------------------------------------------ run

    def run(self, until: Optional[str] = None, force: List[str] = ()) -> int:
        """0 = all requested stages done, 1 = a stage failed, 3 = blocked waiting on the user."""
        self.state["source"] = str(self.source)
        last = STAGES.index(until) if until else len(STAGES) - 1
        invalidated = False
        for name in STAGES[: last + 1]:
            st = self.stage(name)
            fp = self._inputs(name)
            if not invalidated and name not in force and st["status"] in ("done", "cached") and st.get("inputs") == fp and self._outputs_intact(st):
                st["status"] = "cached"
                self._save()
                self.log(f"[{name}] cached (inputs unchanged, outputs intact)")
                continue
            invalidated = True  # everything after a re-run stage re-runs too
            st.update(status="running", inputs=fp, started=time.strftime("%Y-%m-%dT%H:%M:%S"), error=None, outputs={})
            self._save()
            self.log(f"[{name}] running")
            t0 = time.time()
            try:
                result = getattr(self, f"_stage_{name}")()
            except StageBlocked as e:
                self._finish(st, "blocked", t0, error=str(e))
                self.log(f"[{name}] BLOCKED: {e}")
                return 3
            except Exception as e:  # noqa: BLE001 — every failure is recorded, then reported
                self._finish(st, "failed", t0, error=f"{type(e).__name__}: {e}", trace=traceback.format_exc(limit=6))
                self.log(f"[{name}] FAILED: {type(e).__name__}: {e}")
                return 1
            st["outputs"] = {str(p): _sha(Path(p)) for p in result.pop("outputs", [])}
            st["info"] = result
            self._finish(st, "done", t0)
            self.log(f"[{name}] done in {time.time() - t0:.1f}s")
        return 0

    def _finish(self, st: dict, status: str, t0: float, error: Optional[str] = None, trace: Optional[str] = None) -> None:
        st.update(status=status, seconds=round(time.time() - t0, 1), error=error)
        if trace:
            st["trace"] = trace
        st["history"] = (st.get("history", []) + [{"status": status, "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "error": error}])[-MAX_HISTORY:]
        self._save()

    # ------------------------------------------------------------------ stages

    def _stage_audit(self) -> dict:
        from . import audit as audit_mod

        out = self.work / "audit"
        r = audit_mod.audit(self.source)
        j, png = out / f"{self.source.stem}_audit.json", out / f"{self.source.stem}_audit.png"
        audit_mod.write_report(r, j)
        audit_mod.annotate(self.source, r, png)
        return {"outputs": [j, png], "background": r["background"], "issues": r["issues"]}

    def _stage_decompose(self) -> dict:
        from .validate import content_checks
        from .common import read_psd_layers

        out = self.work / f"{self.source.stem}_layers.psd"
        attempts = []
        for name in self.opts["providers"]:
            if name not in DECOMPOSERS:
                attempts.append({"provider": name, "result": "unknown provider"})
                continue
            p = DECOMPOSERS[name]()
            a = p.available(dict(self.opts))
            if not a.ok:
                attempts.append({"provider": name, "result": "unavailable", "reason": a.reason})
                self.log(f"  · {name}: unavailable ({a.reason})")
                continue
            self.log(f"  · {name}: running")
            try:
                report = p.run(self.source, out, dict(self.opts))
            except Exception as e:  # noqa: BLE001
                attempts.append({"provider": name, "result": "failed", "reason": f"{type(e).__name__}: {e}"})
                self.log(f"  · {name}: failed ({type(e).__name__}: {e}); trying the next provider")
                continue
            # Gate: a provider whose layers don't reproduce the source is treated as failed.
            w, h, layers = read_psd_layers(out)
            c = content_checks(w, h, layers, self.source)
            if c["coverage"] < 0.98 or c["mean_abs_error"] > 12:
                attempts.append({"provider": name, "result": "rejected", "reason": f"coverage {c['coverage']}, mean error {c['mean_abs_error']}"})
                self.log(f"  · {name}: output rejected (coverage {c['coverage']}, error {c['mean_abs_error']}); trying the next provider")
                continue
            attempts.append({"provider": name, "result": "ok", "tested": p.tested})
            (self.work / "decompose_report.json").write_text(json.dumps(report, indent=2, default=str))
            return {"outputs": [out, self.work / "decompose_report.json"], "provider": name, "manifest": report["manifest"], "attempts": attempts, "content": {k: c[k] for k in ("coverage", "mean_abs_error", "spill")}}
        if out.exists():
            out.unlink()  # never leave a rejected PSD where the next stage would pick it up
        raise StageFailed("no decomposition provider succeeded: " + "; ".join(f"{a['provider']}: {a['result']} {a.get('reason', '')}".strip() for a in attempts))

    def _psd(self) -> Path:
        return self.work / f"{self.source.stem}_layers.psd"

    def _stage_preview(self) -> dict:
        files = psd_preview(self._psd(), self.source, self.work / "preview", self.source.stem)
        return {"outputs": files}

    def _stage_validate(self) -> dict:
        from .validate import validate

        manifest = self.state["stages"]["decompose"]["info"]["manifest"]
        r = validate(self._psd(), Path(manifest), source=self.source)
        j = self.work / "validate.json"
        j.write_text(json.dumps(r, indent=2))
        # Canvas size is fixed by --scale; everything else means the layers aren't usable.
        blocking = [e for e in r["errors"] if not e.startswith("Canvas is")]
        if blocking:
            raise StageFailed(f"{len(blocking)} validation error(s): " + " | ".join(blocking[:3]))
        return {"outputs": [j], "ok": r["ok"], "errors": r["errors"], "warnings": len(r["warnings"]), "content": {k: r["content"][k] for k in ("coverage", "mean_abs_error", "spill")}}

    def _stage_rig(self) -> dict:
        cli = self.opts.get("psd2live")
        if not cli:
            raise StageBlocked("auto-rigging needs PSD2Live, which is not built: building it runs third-party code and needs your approval (docs/PSD2LIVE.md)")
        raise StageBlocked(f"PSD2Live at {cli} is configured, but its headless export has not been wired or tested yet")


def psd_preview(psd: Path, source: Path, out_dir: Path, stem: str) -> List[Path]:
    """Provider-independent previews from the PSD itself: ownership map and layer sheet."""
    from .common import read_psd_layers
    from .decompose import _palette
    from .validate import _is_state_layer

    W, H, layers = read_psd_layers(psd)
    out_dir.mkdir(parents=True, exist_ok=True)
    src = np.asarray(Image.open(source).convert("RGB").resize((W, H), Image.LANCZOS)).astype(np.float32)
    neutral = [l for l in layers if l.visible and not _is_state_layer(l.name)]
    cols = dict(zip([l.name for l in neutral], _palette(len(neutral))))
    own = np.zeros_like(src)
    hit = np.zeros((H, W), bool)
    for l in neutral:  # top → bottom: the first layer to cover a pixel owns it
        a = (l.on_canvas(W, H)[..., 3] > 127) & ~hit
        own[a] = cols[l.name]
        hit |= a
    im = Image.fromarray((src * 0.35 + own * 0.65).astype(np.uint8))
    dr = ImageDraw.Draw(im)
    step = 16 * max(1, H // 1024)
    for i, l in enumerate(neutral):
        dr.rectangle([4, 4 + i * step, 16, 16 + i * step], fill=cols[l.name])
        dr.text((20, 4 + i * step), l.name, fill=(255, 255, 255))
    p1 = out_dir / f"{stem}_ownership.png"
    im.save(p1)

    T, n_cols = 200, 6
    rows = (len(layers) + n_cols - 1) // n_cols
    sheet = Image.new("RGB", (n_cols * T, rows * (T + 18)), (255, 255, 255))
    chk = (np.indices((T, T)).sum(0) // 10 % 2 * 40 + 200).astype(np.uint8)
    chk = Image.fromarray(np.stack([chk] * 3, -1))
    dr = ImageDraw.Draw(sheet)
    for i, l in enumerate(layers):
        L = Image.fromarray(l.on_canvas(W, H), "RGBA").resize((T, T), Image.LANCZOS)
        tile = chk.copy()
        tile.paste(L, (0, 0), L)
        x, y = i % n_cols * T, i // n_cols * (T + 18)
        sheet.paste(tile, (x, y))
        dr.text((x + 3, y + T + 3), l.name + ("" if l.visible else " (hidden)"), fill=(0, 0, 0))
    p2 = out_dir / f"{stem}_layers.png"
    sheet.save(p2)
    return [p1, p2]


def summary(state: dict) -> List[str]:
    lines = []
    for name in STAGES:
        st = state["stages"].get(name)
        if not st:
            lines.append(f"  {name:<10} not run")
            continue
        extra = st.get("error") or ""
        info = st.get("info") or {}
        if name == "decompose" and info:
            extra = f"provider {info['provider']}; " + ", ".join(f"{a['provider']}={a['result']}" for a in info.get("attempts", []))
        if name == "validate" and info:
            c = info["content"]
            extra = f"coverage {c['coverage']*100:.1f}%, mean error {c['mean_abs_error']}/255, {info['warnings']} warning(s)"
        lines.append(f"  {name:<10} {st['status']:<8} {extra}")
    return lines
