"""Registry of optional model weights: where they come from, their licence, and their hash.

Nothing here runs a model or a downloaded file. `fetch` downloads into a `.partial` file,
verifies it against the pinned hash and only then moves it into place. Files without a
pinned hash are refused unless the caller opts into trust-on-first-use, which records the
observed sha256 in `models.lock.json` so every later download must match it.

The weights live outside the repository: `$SHOJO_MODELS_DIR`, default
`~/.cache/claude-shojo/models/<model id>/<file name>`.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional

REGISTRY = Path(__file__).resolve().parents[1] / "models.json"


class ModelError(RuntimeError):
    pass


def models_dir() -> Path:
    return Path(os.environ.get("SHOJO_MODELS_DIR") or Path.home() / ".cache/claude-shojo/models")


def load_registry(path: Optional[Path] = None) -> Dict[str, dict]:
    return json.loads(Path(path or REGISTRY).read_text())["models"]


def _lock_path(root: Path) -> Path:
    return root / "models.lock.json"


def _load_lock(root: Path) -> dict:
    p = _lock_path(root)
    return json.loads(p.read_text()) if p.exists() else {}


def _digest(path: Path, algo: str) -> str:
    h = hashlib.new(algo)
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _expected(entry_file: dict, locked: dict) -> Optional[tuple]:
    """(algorithm, hex) to verify against: registry sha256, else registry md5, else the lock file."""
    if entry_file.get("sha256"):
        return "sha256", entry_file["sha256"].lower()
    if entry_file.get("md5"):
        return "md5", entry_file["md5"].lower()
    if locked.get("sha256"):
        return "sha256", locked["sha256"]
    return None


def file_status(model_id: str, entry: dict, root: Optional[Path] = None) -> List[dict]:
    root = Path(root) if root else models_dir()
    lock = _load_lock(root).get(model_id, {})
    out = []
    for f in entry.get("files", []):
        path = root / model_id / f["name"]
        exp = _expected(f, lock.get(f["name"], {}))
        if not path.exists():
            state = "missing"
        elif exp is None:
            state = "unverified"
        else:
            state = "verified" if _digest(path, exp[0]) == exp[1] else "hash-mismatch"
        out.append({"name": f["name"], "path": str(path), "state": state, "pinned": exp is not None})
    return out


def status(model_id: str, registry: Optional[Dict[str, dict]] = None, root: Optional[Path] = None) -> str:
    """One word: unresolved / missing / partial / verified / unverified / hash-mismatch."""
    entry = (registry or load_registry())[model_id]
    if entry.get("status") == "unresolved" or not entry.get("files"):
        return "unresolved"
    states = {f["state"] for f in file_status(model_id, entry, root)}
    for bad in ("hash-mismatch", "unverified"):
        if bad in states:
            return bad
    if states == {"verified"}:
        return "verified"
    return "missing" if states == {"missing"} else "partial"


def model_path(model_id: str, name: str, root: Optional[Path] = None) -> Path:
    return (Path(root) if root else models_dir()) / model_id / name


def fetch(model_id: str, registry: Optional[Dict[str, dict]] = None, root: Optional[Path] = None, trust_on_first_use: bool = False, log=print) -> List[Path]:
    registry = registry or load_registry()
    if model_id not in registry:
        raise ModelError(f"unknown model '{model_id}' (known: {', '.join(registry)})")
    entry = registry[model_id]
    if entry.get("status") == "unresolved" or not entry.get("files"):
        raise ModelError(f"'{model_id}' has no pinned file list yet: add its files to models.json from {', '.join(entry.get('hf_repos', [])) or 'the model card'} first")
    root = Path(root) if root else models_dir()
    lock = _load_lock(root)
    done = []
    for f in entry["files"]:
        dest = root / model_id / f["name"]
        locked = lock.get(model_id, {}).get(f["name"], {})
        exp = _expected(f, locked)
        if exp is None and not trust_on_first_use:
            raise ModelError(f"{f['name']} has no published hash; re-run with --trust-on-first-use to record the sha256 of this download")
        if dest.exists() and exp is not None and _digest(dest, exp[0]) == exp[1]:
            log(f"  ✓ {f['name']} already present and verified")
            done.append(dest)
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".partial")
        log(f"  ↓ {f['url']}")
        with urllib.request.urlopen(f["url"]) as r, open(tmp, "wb") as out:
            shutil.copyfileobj(r, out, 1 << 20)
        if exp is not None:
            got = _digest(tmp, exp[0])
            if got != exp[1]:
                tmp.unlink()
                raise ModelError(f"{f['name']}: {exp[0]} {got} does not match the pinned {exp[1]}; file deleted")
        sha = _digest(tmp, "sha256")
        tmp.replace(dest)
        lock.setdefault(model_id, {})[f["name"]] = {"sha256": sha, "url": f["url"], "pinned_by": exp[0] if exp else "trust-on-first-use"}
        _lock_path(root).write_text(json.dumps(lock, indent=2))
        log(f"  ✓ {f['name']} sha256 {sha}")
        done.append(dest)
    return done
