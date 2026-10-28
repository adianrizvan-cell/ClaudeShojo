import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from psd_tools import PSDImage

from shojo_art.audit import audit
from shojo_art.common import load_manifest, read_psd_layers
from shojo_art.organize import REFERENCE_NAME, TODO_PREFIX, organize, refine_with_source, split_left_right
from shojo_art.psd_writer import Group, Layer, write_psd
from shojo_art.validate import hole_fraction, validate

ROOT = Path(__file__).resolve().parents[3]


def rgba(h, w, color, alpha=255):
    a = np.zeros((h, w, 4), np.uint8)
    a[..., :3] = color
    a[..., 3] = alpha
    return a


# ---------------------------------------------------------------- PSD writer


def test_writer_roundtrip_preserves_structure_alpha_and_visibility(tmp_path):
    soft = rgba(20, 20, (255, 0, 0), 128)
    items = [
        Group("Eye L", [Layer("iris_L", rgba(4, 4, (0, 0, 255)), left=3, top=3), Layer("eyewhite_L", soft, left=1, top=1)]),
        Layer("TODO mouth", None, visible=False),
        Layer("face ünicode", rgba(10, 30, (0, 255, 0)), left=0, top=25),
    ]
    out = tmp_path / "t.psd"
    write_psd(out, 40, 40, items)
    w, h, layers = read_psd_layers(out)
    assert (w, h) == (40, 40)
    assert [(l.path, l.visible) for l in layers] == [
        ("Eye L/iris_L", True),
        ("Eye L/eyewhite_L", True),
        ("TODO mouth", False),
        ("face ünicode", True),
    ]
    ew = layers[1]
    assert (ew.left, ew.top) == (1, 1) and ew.image[0, 0, 3] == 128
    comp = np.asarray(PSDImage.open(out).composite())
    assert tuple(comp[30, 5][:3]) == (0, 255, 0)


def test_writer_rejects_bad_images(tmp_path):
    with pytest.raises(ValueError):
        write_psd(tmp_path / "x.psd", 10, 10, [Layer("bad", np.zeros((4, 4, 3), np.uint8))])


# ---------------------------------------------------------------- audit


def test_audit_detects_gradient_background_and_cropped_edges(tmp_path):
    h, w = 200, 200
    yy, xx = np.mgrid[0:h, 0:w]
    lum = 235 - 25 * np.hypot(xx - 100, yy - 100) / 141  # vignette
    img = np.stack([lum] * 3, -1).astype(np.uint8)
    img[60:200, 70:130] = (220, 120, 80)  # figure touching the bottom edge
    img[60:200, 70:72] = (60, 30, 20)
    p = tmp_path / "src.png"
    Image.fromarray(img).save(p)
    r = audit(p)
    assert r["background"] == "gradient"
    assert set(r["cropped_edges"]) == {"bottom"}
    assert r["recommended_upscale"] == 21  # ceil(4096 / 200)
    assert any("Resolution" in i for i in r["issues"])


def test_audit_on_the_real_source_art():
    src = ROOT / "art/source/claude-chan_bust.webp"
    if not src.exists():
        pytest.skip("source art not present")
    r = audit(src)
    assert r["width"] == 1024
    assert "bottom" in r["cropped_edges"]  # body is cut at the chest
    assert {"left", "right"} <= set(r["cropped_edges"])  # wing tips
    assert "top" not in r["cropped_edges"]


# ---------------------------------------------------------------- organize


def make_decomposition(path, size=100):
    """A tiny stand-in for See-through output (tag names as See-through writes them)."""
    face = rgba(40, 40, (250, 220, 200))
    hair = rgba(20, 60, (230, 130, 90))
    horns = np.zeros((10, 60, 4), np.uint8)
    horns[:, :10] = (240, 230, 210, 255)
    horns[:, 50:] = (240, 230, 210, 255)
    items = [
        Layer("front hair", hair, left=20, top=15),
        Layer("irides-l", rgba(5, 5, (180, 80, 60)), left=58, top=40),
        Layer("irides-r", rgba(5, 5, (140, 90, 160)), left=37, top=40),
        Layer("face", face, left=30, top=25),
        Layer("headwear", horns, left=20, top=5),
        Layer("mystery part", rgba(5, 5, (1, 2, 3)), left=0, top=0),
    ]
    write_psd(path, size, size, items)


def test_organize_maps_splits_and_keeps_everything(tmp_path):
    decomp = tmp_path / "decomp.psd"
    make_decomposition(decomp)
    src = tmp_path / "src.png"
    Image.new("RGB", (100, 100), (200, 200, 200)).save(src)
    out = tmp_path / "out.psd"
    r = organize(out, src, decomp)
    assert r["matched"]["hair_front"] == "front hair"
    assert r["matched"]["iris_L"] == "irides-l"
    assert r["split"]["horns"] == ["horn_L", "horn_R"]
    assert r["unsorted"] == ["mystery part"]
    assert "mouth_inside" in r["todo"] and "horn_L" not in r["todo"]

    _, _, layers = read_psd_layers(out)
    by = {l.name: l for l in layers}
    # Character-left horn is on the viewer's right.
    assert by["horn_L"].left > by["horn_R"].left
    assert by["iris_L"].path == "Eye L/iris_L"
    assert not by[TODO_PREFIX + "mouth_inside"].visible
    assert REFERENCE_NAME in by and not by[REFERENCE_NAME].visible
    assert "horns" not in by and TODO_PREFIX + "horns" not in by


def test_hires_refinement_takes_visible_pixels_from_source(tmp_path):
    decomp = tmp_path / "decomp.psd"
    make_decomposition(decomp, size=100)
    src = tmp_path / "src.png"
    Image.new("RGB", (100, 100)).save(src)
    hires = np.zeros((200, 200, 3), np.uint8)
    hires[...] = (10, 200, 10)
    hp = tmp_path / "hires.png"
    Image.fromarray(hires).save(hp)
    out = tmp_path / "out.psd"
    r = organize(out, src, decomp, hires_source=hp)
    assert r["refined"] and r["canvas"] == [200, 200]
    _, _, layers = read_psd_layers(out)
    face = next(l for l in layers if l.name == "face")
    a = face.image
    visible = a[..., 3] == 255
    # face pixels hidden under the hair keep the decomposition's own (inpainted) colour…
    assert (a[visible][:, :3] == (10, 200, 10)).all(1).any()
    assert (a[visible][:, :3] == (250, 220, 200)).all(1).any()


def test_refine_ownership_is_topmost_first():
    src = np.full((2, 2, 3), 99, np.uint8)
    top = np.zeros((2, 2, 4), np.uint8)
    top[0, 0] = (1, 1, 1, 255)
    bottom = np.full((2, 2, 4), (2, 2, 2, 255), np.uint8)
    out = refine_with_source({"top": top, "bottom": bottom}, ["top", "bottom"], src)
    assert tuple(out["top"][0, 0]) == (99, 99, 99, 255)
    assert tuple(out["bottom"][0, 0]) == (2, 2, 2, 255)  # hidden: keeps inpainted pixel
    assert tuple(out["bottom"][1, 1]) == (99, 99, 99, 255)


def test_split_left_right_keeps_components_whole():
    a = np.zeros((10, 20, 4), np.uint8)
    a[2:5, 1:12, 3] = 255  # crosses the centre (x=10) but its centroid is on the right of the character
    a[6:8, 15:18, 3] = 255
    left, right = split_left_right(a, 10)
    assert right[..., 3].sum() == a[2:5, 1:12, 3].sum()
    assert left[..., 3].sum() == a[6:8, 15:18, 3].sum()


# ---------------------------------------------------------------- validate


def test_hole_fraction():
    a = np.zeros((20, 20), np.uint8)
    a[2:18, 2:18] = 255
    assert hole_fraction(a) == 0
    a[8:10, 8:10] = 0
    assert hole_fraction(a) == pytest.approx(4 / 256)


def test_validate_reports_problems_and_passes_a_complete_psd(tmp_path):
    manifest = {
        "canvas": {"min_height": 50, "recommended_height": 100},
        "groups": [{"name": "Face", "layers": [{"name": "face", "required": True, "solid": True}, {"name": "nose"}]}],
    }
    mp = tmp_path / "m.json"
    mp.write_text(json.dumps(manifest))
    holed = rgba(30, 30, (250, 220, 200))
    holed[10:15, 10:15, 3] = 0
    bad = tmp_path / "bad.psd"
    write_psd(bad, 60, 60, [Group("Face", [Layer("TODO nose", None, visible=False), Layer("face", holed, 5, 5)]), Layer(REFERENCE_NAME, rgba(60, 60, (0, 0, 0)))])
    r = validate(bad, mp)
    assert not r["ok"]
    msgs = " ".join(r["errors"])
    assert "holes" in msgs and "TODO nose" in msgs and "reference layer" in msgs

    good = tmp_path / "good.psd"
    write_psd(good, 60, 60, [Group("Face", [Layer("nose", rgba(2, 2, (200, 150, 140)), 20, 20), Layer("face", rgba(30, 30, (250, 220, 200)), 5, 5)])])
    r = validate(good, mp)
    assert r["ok"], r["errors"]


def test_manifest_is_consistent():
    m = load_manifest()
    names = [l["name"] for g in m["groups"] for l in g["layers"]]
    for whole, parts in m["split_rules"].items():
        assert whole in names and all(p in names for p in parts)
    # Every Live2D parameter the desktop app drives for the face is served by some layer.
    params = {p for g in m["groups"] for l in g["layers"] for p in l.get("params", [])}
    for p in ["ParamEyeLOpen", "ParamEyeROpen", "ParamEyeBallX", "ParamMouthOpenY", "ParamMouthForm", "ParamBrowLY", "ParamWingL", "ParamWingR", "ParamCheek"]:
        assert p in params
