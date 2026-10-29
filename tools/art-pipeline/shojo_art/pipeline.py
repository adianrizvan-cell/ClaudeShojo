"""Resumable pipeline: audit → decompose → preview → validate → qc → export → motion → rig.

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

STAGES = ["audit", "decompose", "preview", "validate", "qc", "export", "motion", "rig"]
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


def code_version() -> str:
    """Hash of the pipeline's own source: changing the code invalidates cached stages."""
    h = hashlib.sha256()
    for f in sorted(Path(__file__).parent.glob("*.py")):
        h.update(f.read_bytes())
    return h.hexdigest()[:12]


def _fingerprint(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:16]


class Pipeline:
    def __init__(self, source: Path, work: Path, opts: Optional[dict] = None, log: Callable[[str], None] = print):
        self.source = Path(source)
        self.work = Path(work)
        self.opts = {"providers": ["parts", "see-through", "classical"], "scale": 2, "inpainter": "auto", "states": "procedural", **(opts or {})}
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
            "decompose": ["providers", "scale", "inpainter", "states", "import_psd", "hires", "parts_dir", "canvas_scale"],
            "preview": [],
            "validate": [],
            "qc": [],
            "export": [],
            "motion": ["motion_seconds"],
            "rig": ["psd2live"],
        }[name]
        extra = {}
        if name == "decompose":
            parts = Path(self.opts.get("parts_dir") or self.source.resolve().parent.parent / "parts" / "raw")
            if parts.exists():
                files = sorted(parts.glob("*")) + [f for f in [parts.parent / "adjust.json"] if f.exists()]
                extra = {str(f.name): _sha(f) for f in files if f.is_file()}
        return _fingerprint(src, code_version(), {k: self.opts.get(k) for k in used}, upstream, extra)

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
            a = p.available({**self.opts, "source": str(self.source)})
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
            lim = report.get("content_limits", {})
            placement = tuple(report["placement"]) if report.get("placement") else None
            if placement:
                placement = (placement[0], tuple(placement[1]))
            c = content_checks(w, h, layers, self.source, placement)
            if c["coverage"] < lim.get("min_coverage", 0.98) or c["mean_abs_error"] > lim.get("max_mae", 12):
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
        rep = json.loads((self.work / "decompose_report.json").read_text())
        placement = (rep["placement"][0], tuple(rep["placement"][1])) if rep.get("placement") else None
        r = validate(self._psd(), Path(manifest), source=self.source, placement=placement, **rep.get("content_limits", {}))
        j = self.work / "validate.json"
        j.write_text(json.dumps(r, indent=2))
        # Canvas size is fixed by --scale; everything else means the layers aren't usable.
        blocking = [e for e in r["errors"] if not e.startswith("Canvas is")]
        if blocking:
            raise StageFailed(f"{len(blocking)} validation error(s): " + " | ".join(blocking[:3]))
        return {"outputs": [j], "ok": r["ok"], "errors": r["errors"], "warnings": len(r["warnings"]), "content": {k: r["content"][k] for k in ("coverage", "mean_abs_error", "spill")}}

    def _neutral_layers(self):
        from .common import read_psd_layers
        from .validate import _is_state_layer

        from .common import clipped_on_canvas

        W, H, raw = read_psd_layers(self._psd())
        layers = clipped_on_canvas(raw, W, H)  # irides only where their eye white is
        order = [l.name for l in raw]
        states = [n for n in order if _is_state_layer(n)]
        return W, H, layers, order, states

    def _stage_qc(self) -> dict:
        from .qc import check_layers, summary

        W, H, layers, order, states = self._neutral_layers()
        report = json.loads((self.work / "decompose_report.json").read_text())
        res = check_layers(layers, order, states, generated=report.get("generated", []), rule_placed=report.get("rule_placed", []),
                           content_rules=not report.get("drawn_parts", False))
        s = summary(res)
        j = self.work / "qc.json"
        j.write_text(json.dumps(s, indent=2))
        sheet = qc_sheet(layers, order, res, self.work / "preview" / f"{self.source.stem}_qc.png")
        failed = [n for n, q in res.items() if q.status == "fail"]
        for n in failed:
            self.log(f"  ✘ {n}: {'; '.join(r for r in res[n].reasons if r.startswith('fail'))}")
        # Failed layers are recorded and block rigging; the stage itself completes so the
        # export and previews are still produced for review.
        return {"outputs": [j, sheet], "counts": s["counts"], "failed": failed}

    def _stage_export(self) -> dict:
        W, H, layers, order, states = self._neutral_layers()
        qc = json.loads((self.work / "qc.json").read_text())["layers"]
        report = json.loads((self.work / "decompose_report.json").read_text())
        out = self.work / "export"
        (out / "layers").mkdir(parents=True, exist_ok=True)
        for old in (out / "layers").glob("*.png"):
            old.unlink()
        entries, files = [], []
        for i, n in enumerate(order):
            rgba = layers[n]
            f = out / "layers" / f"{i:02d}_{n.replace(' ', '_')}.png"
            Image.fromarray(rgba, "RGBA").save(f)  # full canvas: every PNG shares one coordinate system
            files.append(f)
            ys, xs = np.nonzero(rgba[..., 3])
            entries.append({
                "name": n,
                "order": i,
                "file": f"layers/{f.name}",
                "bbox": [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None,
                "state_layer": n in states,
                "generated": n in report.get("generated", []),
                "inpainted_fraction": report.get("inpainted_fraction", {}).get(n),
                "qc": qc.get(n, {}).get("status"),
                "qc_reasons": qc.get(n, {}).get("reasons", []),
            })
        failed = [e["name"] for e in entries if e["qc"] == "fail"]
        manifest = {
            "source": str(self.source),
            "canvas": [W, H],
            "order": "front-most first; PNGs are full-canvas RGBA in the same coordinates as the PSD",
            "psd": str(self._psd()),
            "provider": self.state["stages"]["decompose"]["info"]["provider"],
            "rig_ready": False if failed else None,
            "rig_ready_note": f"{len(failed)} layer(s) failed QC" if failed else "QC passed; rig readiness is only known after a rig is exported and tested in the app",
            "layers": entries,
        }
        m = out / "manifest.json"
        m.write_text(json.dumps(manifest, indent=2))
        return {"outputs": [m, *files], "layers": len(entries), "failed": failed}

    def _stage_motion(self) -> dict:
        from .motion import render

        out = self.work / "preview" / f"{self.source.stem}_motion.mp4"
        info = render(self._psd(), out, seconds=float(self.opts.get("motion_seconds", 8.0)))
        return {"outputs": [out], **info, "note": "rigid per-layer transforms only: NOT a Live2D rig"}

    def _stage_rig(self) -> dict:
        failed = self.state["stages"].get("qc", {}).get("info", {}).get("failed", [])
        if failed:
            raise StageBlocked(f"{len(failed)} layer(s) failed QC ({', '.join(failed[:6])}{'…' if len(failed) > 6 else ''}); rigging them would bake the defects in")
        cli = self.opts.get("psd2live")
        if not cli:
            raise StageBlocked("auto-rigging needs PSD2Live, which is not built: building it runs third-party code and needs your approval (docs/PSD2LIVE.md)")
        raise StageBlocked(f"PSD2Live at {cli} is configured, but its headless export has not been wired or tested yet")


def qc_sheet(layers, order, res, path: Path, tile: int = 220) -> Path:
    """Edge inspection: each layer cropped to its bbox over dark blue (fringes and halos
    show up against it), framed green/amber/red by QC status, with the first reason."""
    colours = {"pass": (40, 170, 70), "warn": (230, 160, 20), "fail": (210, 40, 40)}
    n_cols = 5
    rows = (len(order) + n_cols - 1) // n_cols
    sheet = Image.new("RGB", (n_cols * tile, rows * (tile + 30)), (255, 255, 255))
    dr = ImageDraw.Draw(sheet)
    for i, n in enumerate(order):
        rgba = layers[n]
        ys, xs = np.nonzero(rgba[..., 3])
        x, y = i % n_cols * tile, i // n_cols * (tile + 30)
        dr.rectangle([x, y, x + tile - 1, y + tile - 1], fill=colours[res[n].status])
        if len(xs):
            crop = rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1].astype(np.float32)
            a = crop[..., 3:] / 255
            img = Image.fromarray((crop[..., :3] * a + np.array([20, 30, 90]) * (1 - a)).astype(np.uint8))
            img.thumbnail((tile - 8, tile - 8), Image.LANCZOS)
            sheet.paste(img, (x + (tile - img.width) // 2, y + (tile - img.height) // 2))
        dr.text((x + 3, y + tile + 2), f"{n} [{res[n].status}]", fill=(0, 0, 0))
        if res[n].reasons:
            dr.text((x + 3, y + tile + 15), res[n].reasons[-1][:38], fill=colours[res[n].status])
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(path)
    return path


def psd_preview(psd: Path, source: Path, out_dir: Path, stem: str) -> List[Path]:
    """Provider-independent previews from the PSD itself: ownership map and layer sheet."""
    from .common import read_psd_layers
    from .decompose import _palette
    from .validate import _is_state_layer

    from .common import clipped_on_canvas

    W, H, layers = read_psd_layers(psd)
    canv = clipped_on_canvas(layers, W, H)
    out_dir.mkdir(parents=True, exist_ok=True)
    src = np.asarray(Image.open(source).convert("RGB").resize((W, H), Image.LANCZOS)).astype(np.float32)
    neutral = [l for l in layers if l.visible and not _is_state_layer(l.name)]
    cols = dict(zip([l.name for l in neutral], _palette(len(neutral))))
    own = np.zeros_like(src)
    hit = np.zeros((H, W), bool)
    for l in neutral:  # top → bottom: the first layer to cover a pixel owns it
        a = (canv[l.name][..., 3] > 127) & ~hit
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
        L = Image.fromarray(canv[l.name], "RGBA").resize((T, T), Image.LANCZOS)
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
        if name == "qc" and info:
            c = info["counts"]
            extra = f"{c['pass']} pass, {c['warn']} warn, {c['fail']} FAIL"
        if name == "validate" and info:
            c = info["content"]
            extra = f"coverage {c['coverage']*100:.1f}%, mean error {c['mean_abs_error']}/255, {info['warnings']} warning(s)"
        lines.append(f"  {name:<10} {st['status']:<8} {extra}")
    return lines
