"""Command line: python -m shojo_art {audit,scaffold,organize,decompose,validate,pipeline,providers,models} …"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import audit as audit_mod
from .organize import organize
from .validate import validate


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="shojo_art", description="Claude Shojo art pipeline: source audit → layered PSD → pre-Cubism validation")
    sub = p.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("audit", help="Check a source image before layer separation")
    a.add_argument("image", type=Path)
    a.add_argument("--out", type=Path, default=Path("art/audit"), help="output folder for report JSON and overview PNG")
    a.add_argument("--target-height", type=int, default=4096)

    s = sub.add_parser("scaffold", help="Empty Live2D-structured PSD (all target layers as TODOs) for manual separation")
    s.add_argument("image", type=Path)
    s.add_argument("--out", type=Path, required=True)
    s.add_argument("--manifest", type=Path)

    o = sub.add_parser("organize", help="Rename/group/split an automatic decomposition PSD into the target structure")
    o.add_argument("decomposition", type=Path, help="layered PSD from See-through or another decomposer")
    o.add_argument("--source", type=Path, required=True, help="the original artwork the decomposition was made from")
    o.add_argument("--hires", type=Path, help="upscaled original: visible pixels are re-taken from it at full resolution")
    o.add_argument("--out", type=Path, required=True)
    o.add_argument("--manifest", type=Path)

    d = sub.add_parser("decompose", help="Automatic layer decomposition of a front-facing anime bust (no GPU, no model weights)")
    d.add_argument("image", type=Path)
    d.add_argument("--out", type=Path, required=True, help="output PSD (PSD2Live / See-through layer names)")
    d.add_argument("--scale", type=int, default=2, help="canvas scale (Lanczos resampling, not AI upscaling)")
    d.add_argument("--preview", type=Path, help="folder for ownership map, layer sheet and report JSON")

    v = sub.add_parser("validate", help="Pre-flight checks before importing a PSD into Cubism Editor")
    v.add_argument("psd", type=Path)
    v.add_argument("--manifest", type=Path)
    v.add_argument("--source", type=Path, help="original artwork: also check pixel content (fidelity, coverage, halos, specks)")
    v.add_argument("--json", action="store_true")

    r_ = sub.add_parser("pipeline", help="Resumable audit → decompose → preview → validate → rig, with provider fallback")
    r_.add_argument("image", type=Path)
    r_.add_argument("--work", type=Path, default=Path("art/work/pipeline"), help="working folder (state.json, PSD, previews)")
    r_.add_argument("--providers", default="parts,see-through,classical", help="layer sources to try, in order")
    r_.add_argument("--inpainter", default="auto", help="auto (learned model if its weights are verified, else telea), lama-zoo, iopaint-lama or telea")
    r_.add_argument("--scale", type=int, default=2)
    r_.add_argument("--import-psd", type=Path, help="decomposition PSD made elsewhere (used by the psd-import provider)")
    r_.add_argument("--parts", type=Path, help="folder of separately drawn parts (parts provider; default: art/parts/raw next to the source)")
    r_.add_argument("--until", choices=["audit", "decompose", "preview", "validate", "rig"])
    r_.add_argument("--force", action="append", default=[], help="re-run this stage even if cached (repeatable)")
    r_.add_argument("--status", action="store_true", help="only print the recorded state")

    sub.add_parser("providers", help="Which decomposers / inpainters / state generators can run on this machine")

    m = sub.add_parser("models", help="Optional model weights: list, or fetch with hash verification")
    m.add_argument("action", choices=["list", "fetch"])
    m.add_argument("id", nargs="?")
    m.add_argument("--trust-on-first-use", action="store_true", help="allow a file with no published hash and record its sha256")

    args = p.parse_args(argv)
    if args.cmd == "audit":
        r = audit_mod.audit(args.image, target_height=args.target_height)
        stem = args.image.stem
        audit_mod.write_report(r, args.out / f"{stem}_audit.json")
        audit_mod.annotate(args.image, r, args.out / f"{stem}_audit.png")
        print(f"{r['width']}x{r['height']} {r['format']}, background: {r['background']}, recommended upscale x{r['recommended_upscale']}")
        for i in r["issues"]:
            print(f"  • {i}")
        print(f"report: {args.out / (stem + '_audit.json')}")
        return 0
    if args.cmd == "scaffold":
        r = organize(args.out, args.image, None, args.manifest)
        print(f"scaffold written: {args.out} ({len(r['todo'])} layers to create)")
        return 0
    if args.cmd == "organize":
        r = organize(args.out, args.source, args.decomposition, args.manifest, args.hires)
        print(json.dumps({k: r[k] for k in ("matched", "split", "unsorted", "refined")}, indent=2))
        print(f"{len(r['todo'])} layers still need manual work: {', '.join(r['todo'])}")
        print(f"written: {args.out}")
        return 0
    if args.cmd == "decompose":
        from .decompose import decompose, preview, report, write_decomposition

        dec = decompose(args.image, scale=args.scale)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        write_decomposition(dec, args.out)
        rep = report(dec)
        if args.preview:
            files = preview(dec, args.preview, args.out.stem)
            (args.preview / f"{args.out.stem}_report.json").write_text(json.dumps(rep, indent=2))
            print("preview:", ", ".join(str(f) for f in files))
        print(f"{len(dec.order)} layers ({', '.join(dec.generated)} generated) → {args.out}")
        for n in dec.notes:
            print(f"  ! {n}")
        return 0
    if args.cmd == "validate":
        r = validate(args.psd, args.manifest, source=args.source)
        if args.json:
            print(json.dumps(r, indent=2))
        else:
            print(f"{r['psd']}: {r['canvas'][0]}x{r['canvas'][1]}, {r['layers']} layers")
            for e in r["errors"]:
                print(f"  ✘ {e}")
            for w in r["warnings"]:
                print(f"  ! {w}")
            if r.get("content"):
                c = r["content"]
                print(f"  content: coverage {c['coverage']*100:.1f}%, mean error {c['mean_abs_error']}/255, spill {c['spill']*100:.2f}%")
            print("READY for Cubism import" if r["ok"] else f"NOT ready: {len(r['errors'])} error(s)")
        return 0 if r["ok"] else 1
    if args.cmd == "pipeline":
        from .pipeline import Pipeline, summary

        opts = {"providers": [x.strip() for x in args.providers.split(",") if x.strip()], "inpainter": args.inpainter, "scale": args.scale}
        if args.import_psd:
            opts["import_psd"] = str(args.import_psd)
        if args.parts:
            opts["parts_dir"] = str(args.parts)
        pl = Pipeline(args.image, args.work, opts)
        code = 0 if args.status else pl.run(until=args.until, force=args.force)
        print(f"state: {pl.state_path}")
        print("\n".join(summary(pl.state)))
        return code
    if args.cmd == "providers":
        from .providers import describe

        for r in describe():
            mark = "✓" if r["available"] else "·"
            print(f"  {mark} {r['kind']:<10} {r['name']:<13} {'available' if r['available'] else r['reason']}  [tested: {r['tested']}]")
        return 0
    if args.cmd == "models":
        from . import models

        reg = models.load_registry()
        if args.action == "list":
            print(f"weights folder: {models.models_dir()}")
            for mid, e in reg.items():
                print(f"  {mid:<24} {models.status(mid, reg):<12} {e['license']}")
                print(f"  {'':<24} macOS: {e['macos']}")
            return 0
        if not args.id:
            print("models fetch needs a model id")
            return 2
        try:
            models.fetch(args.id, reg, trust_on_first_use=args.trust_on_first_use)
        except models.ModelError as e:
            print(f"  ✘ {e}")
            return 1
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
