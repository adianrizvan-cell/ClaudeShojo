import shutil
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from shojo_art.align import match
from shojo_art.common import clipped_on_canvas, read_psd_layers
from shojo_art.cutout import composite, cutout
from shojo_art.parts import split_lr
from shojo_art.psd_writer import Layer, write_psd

ROOT = Path(__file__).resolve().parents[3]
RAW = ROOT / "art/parts/raw"
SRC = ROOT / "art/source/claude-chan_bust.webp"


def _disc(H, W, cx, cy, r, ss=4):
    """Anti-aliased disc coverage (super-sampled)."""
    yy, xx = np.mgrid[0 : H * ss, 0 : W * ss] / ss
    m = ((xx - cx) ** 2 + (yy - cy) ** 2 < r * r).astype(np.float32)
    return m.reshape(H, ss, W, ss).mean((1, 3))


# ---------------------------------------------------------------- cutout


def test_solid_cutout_keeps_enclosed_shading_but_drops_background_pockets():
    H = W = 160
    cov = _disc(H, W, 80, 80, 60)
    img = np.full((H, W, 3), 254.0)
    img = img * (1 - cov[..., None]) + np.array([200, 60, 50]) * cov[..., None]
    img[60:80, 50:70] = 240  # light grey shading inside the part: drawing, must stay
    img[85:110, 85:110] = 254  # exactly background-white pocket (625 px): background
    c = cutout(img.astype(np.uint8), "solid")
    a = c.rgba[..., 3]
    assert (a[60:80, 50:70] == 255).all()
    assert (a[90:105, 90:105] == 0).all()
    assert (a[:5] == 0).all() and a[80, 80 - 45] == 255
    # anti-aliased rim: soft alpha close to the true coverage, and no white fringe
    rim = (cov > 0.1) & (cov < 0.9)
    assert np.abs(a[rim] / 255 - cov[rim]).mean() < 0.15
    assert (c.rgba[rim & (a > 0)][:, :3].astype(int).min(1) < 120).mean() > 0.9


def test_checkerboard_background_is_removed_without_crumbs():
    H = W = 200
    yy, xx = np.mgrid[0:H, 0:W]
    checker = np.where(((xx // 20) + (yy // 20)) % 2, 214, 112).astype(np.float32)
    img = np.repeat(checker[..., None], 3, -1)
    cov = _disc(H, W, 100, 100, 55)
    img = img * (1 - cov[..., None]) + np.array([240, 215, 210]) * cov[..., None]
    c = cutout(img.astype(np.uint8), "solid", background="checker")
    a = c.rgba[..., 3]
    assert (a[cov > 0.99] >= 245).all()  # anti-aliased rim pixels at 99-100% coverage
    assert (a[cov == 0] == 0).mean() > 0.995


def test_overlay_cutout_turns_shading_semi_transparent_and_round_trips_over_white():
    H, W = 120, 200
    img = np.full((H, W, 3), 254.0)
    yy, xx = np.mgrid[0:H, 0:W]
    blush = np.exp(-(((xx - 100) / 50.0) ** 2 + ((yy - 70) / 25.0) ** 2))
    img = img * (1 - 0.25 * blush[..., None]) + np.array([240, 120, 110]) * 0.25 * blush[..., None]
    img[40:44, 40:160] = (60, 30, 40)  # a lash stroke
    c = cutout(img.astype(np.uint8), "overlay")
    a = c.rgba[..., 3]
    assert (a[41:43, 50:150] == 255).all()
    assert 0 < a[70, 100] < 200  # the blush is see-through
    back = composite(c.rgba, (254, 254, 254))
    # exact up to the noise floor: alpha below 3% is dropped (JPEG noise on the paper)
    assert np.abs(back - img).max() < 6 and np.abs(back - img).mean() < 1.0


def test_split_lr_names_the_characters_own_sides():
    rgba = np.zeros((50, 200, 4), np.uint8)
    rgba[10:40, 10:60] = (255, 0, 0, 255)  # viewer's left = character's right
    rgba[10:40, 140:190] = (0, 0, 255, 255)
    left, right, x = split_lr(rgba)
    assert 60 <= x <= 140
    assert left[..., 2].max() == 255 and left[..., 0].max() == 0
    assert right[..., 0].max() == 255 and right[..., 2].max() == 0


# ---------------------------------------------------------------- placement


def test_match_recovers_scale_and_position_with_occlusion():
    rng = np.random.default_rng(1)
    ref = np.full((300, 300, 3), 230, np.uint8)
    part = np.zeros((120, 100, 4), np.uint8)
    part[..., :3] = rng.integers(40, 220, (120, 100, 3))
    part[..., 3] = 255
    # the part appears in the reference at scale 0.8, top-left (90, 60)
    small = np.asarray(Image.fromarray(part).resize((80, 96), Image.BILINEAR))
    ref[60:156, 90:170] = small[..., :3]
    # and something in front hides its lower third
    ref[124:156, 90:170] = (20, 200, 20)
    explainable = np.ones((300, 300), bool)
    explainable[124:156, 90:170] = False
    bg = np.ones((300, 300), bool)
    bg[60:156, 90:170] = False
    f = match(ref, explainable, bg, part, np.arange(0.6, 1.01, 0.05))
    assert abs(f.s - 0.8) < 0.04
    assert abs(f.tx - 90) < 3 and abs(f.ty - 60) < 3


def test_clipping_masks_round_trip_and_composite(tmp_path):
    white = np.zeros((20, 20, 4), np.uint8)
    white[5:15, 5:15] = (250, 250, 250, 255)
    iris = np.zeros((20, 20, 4), np.uint8)
    iris[:, :] = (120, 60, 200, 255)  # bigger than the eye white
    write_psd(tmp_path / "c.psd", 20, 20, [Layer("irides-l", iris, 0, 0, clipped=True), Layer("eyewhite-l", white, 0, 0)])
    W, H, layers = read_psd_layers(tmp_path / "c.psd")
    assert [l.clipped for l in layers] == [True, False]
    canv = clipped_on_canvas(layers, W, H)
    assert canv["irides-l"][..., 3].sum() == 255 * 100  # only inside the eye white


# ---------------------------------------------------------------- the real drawings


needs_parts = pytest.mark.skipif(not (RAW / "eyes_open.jpg").exists() or not SRC.exists(), reason="drawn parts not present")


@needs_parts
def test_open_eyes_split_into_white_iris_and_lashes():
    from shojo_art.parts import build_pieces

    pieces, notes = build_pieces(RAW, only=["eyes_open"])
    for side in "lr":
        ew, ir, la = (pieces[f"{p}-{side}"].rgba for p in ("eyewhite", "irides", "eyelash"))
        assert (ew[..., 3] > 0).sum() > 5000 and (ir[..., 3] > 0).sum() > 5000 and (la[..., 3] > 0).sum() > 5000
        (cx, cy), (w, h), _ = pieces[f"irides-{side}"].meta["iris_ellipse"]
        assert 90 < w < 160 and 1.05 < h / w < 1.4  # upright anime iris
        # the iris continues under the lash: its full layer is bigger than what shows
        shown = np.minimum(ir[..., 3], ew[..., 3])
        assert (ir[..., 3] > 0).sum() > 1.1 * (shown > 0).sum()
        # white + iris (clipped) + lashes over white give back the drawing
        raw = np.asarray(Image.open(RAW / "eyes_open.jpg").convert("RGB")).astype(np.float32)
        clip = ir.copy()
        clip[..., 3] = shown
        out = np.full(raw.shape, 254.0, np.float32)
        for L in (ew, clip, la):
            out = composite(L, out)
        region = (la[..., 3] > 0) | (ew[..., 3] > 0)
        assert np.abs(out - raw)[region].mean() < 6


@pytest.fixture(scope="module")
def assembly():
    if not (RAW / "front_hair.jpg").exists() or not SRC.exists():
        pytest.skip("drawn parts not present")
    from shojo_art.assemble import assemble

    return assemble(RAW, SRC, log=lambda *_: None)


@needs_parts
def test_assembly_places_every_layer_consistently(assembly, tmp_path):
    from shojo_art.assemble import ORDER, report, write_psd as write
    from shojo_art.validate import validate

    asm = assembly
    assert asm.order == ORDER
    fits = {n: p.fit for n, p in asm.placements.items()}
    # drawn on the reference canvas: identity
    for n in ("front hair", "topwear"):
        assert abs(fits[n].s - 1) < 0.01 and abs(fits[n].tx) < 2 and abs(fits[n].ty) < 2
    # both eyes, both horns, both wings were drawn at one size each
    for a, b, tol in (("irides-l", "irides-r", 0.04), ("headwear-l", "headwear-r", 0.04), ("wings-l", "wings-r", 0.05)):
        assert abs(fits[a].s / fits[b].s - 1) < tol, (a, b)
    assert 0.55 < fits["face"].s < 0.75
    rep = report(asm)
    assert {l["name"] for l in rep["layers"] if l["needs_review"]} == {"eyebrow-l", "eyebrow-r", "mouth open"}
    write(asm, tmp_path / "parts.psd")
    r = validate(tmp_path / "parts.psd", ROOT / "tools/art-pipeline/layer_manifest_psd2live.json", source=SRC,
                 placement=(asm.k, asm.offset), min_coverage=0.9, max_mae=30, holes_are_errors=False)
    assert r["ok"], r["errors"]
    assert r["content"]["coverage"] > 0.92 and r["content"]["spill"] < 0.01


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")
def test_motion_preview_renders_a_labelled_video(tmp_path):
    from shojo_art.motion import render

    H = W = 200
    face = np.zeros((H, W, 4), np.uint8)
    face[40:180, 50:150] = (250, 220, 200, 255)
    ew = np.zeros((H, W, 4), np.uint8)
    ew[90:110, 70:95] = (250, 250, 250, 255)
    ir = np.zeros((H, W, 4), np.uint8)
    ir[85:115, 75:92] = (120, 60, 200, 255)
    close = np.zeros((H, W, 4), np.uint8)
    close[100:104, 70:95] = (60, 30, 40, 255)
    write_psd(tmp_path / "m.psd", W, H, [Layer("eye close-r", close, 0, 0), Layer("irides-r", ir, 0, 0, clipped=True), Layer("eyewhite-r", ew, 0, 0), Layer("face", face, 0, 0)])
    info = render(tmp_path / "m.psd", tmp_path / "m.mp4", seconds=1.5, height=200)
    assert (tmp_path / "m.mp4").stat().st_size > 1000 and info["frames"] == 36
