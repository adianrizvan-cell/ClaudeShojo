from pathlib import Path

import numpy as np
import pytest
from scipy import ndimage

from shojo_art.common import read_psd_layers
from shojo_art.decompose import GENERATED_STATES, _despeckle, _resize_rgba, decompose, write_decomposition
from shojo_art.validate import validate

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "art/source/claude-chan_bust.webp"
PSD2LIVE_MANIFEST = Path(__file__).resolve().parents[1] / "layer_manifest_psd2live.json"


# ---------------------------------------------------------------- unit


def test_resize_rgba_does_not_ring_on_hard_alpha():
    img = np.zeros((40, 40, 4), np.uint8)
    img[10:30, 10:30] = (200, 100, 50, 255)
    out = _resize_rgba(img, (80, 80))
    a = out[..., 3]
    solid = a >= 128
    faint_far = (a > 0) & ~ndimage.binary_dilation(solid, iterations=2)
    assert not faint_far.any()
    assert out.shape == (80, 80, 4)


def test_despeckle_moves_crumbs_but_keeps_fine_features_and_largest_piece():
    H = W = 40
    face = np.zeros((H, W), bool)
    face[5:35, 5:35] = True
    face[20, 20] = False  # filled by the speck below
    crumb = np.zeros((H, W), bool)
    crumb[20, 20] = True
    mouth = np.zeros((H, W), bool)
    mouth[30, 15:18] = True  # tiny but a fine feature: must survive
    face &= ~mouth
    parts = {"topwear": crumb, "mouth close": mouth, "face": face}
    _despeckle(parts, ["mouth close", "face", "topwear"], min_area=10)
    assert parts["mouth close"].sum() == 3
    # the topwear crumb is the layer's only (largest) piece, so it stays
    assert parts["topwear"][20, 20]


# ---------------------------------------------------------------- real artwork


@pytest.fixture(scope="module")
def dec():
    if not SRC.exists():
        pytest.skip("source art not present")
    return decompose(SRC, scale=1)


def test_finds_all_landmarks(dec):
    lm = dec.landmarks
    assert lm["notes"] == []
    assert set(lm["eyes"]) == {"l", "r"}
    # character-left eye is on the viewer's right
    assert lm["iris"]["l"][0] > lm["center_x"] > lm["iris"]["r"][0]
    # anime irises: upright and the same size
    assert lm["iris"]["l"][2:4] == lm["iris"]["r"][2:4] and lm["iris"]["l"][4] == 0
    assert lm["mouth"] and lm["neck"] and all(lm["horns"].values()) and all(lm["wings"].values())


def test_layer_set_and_generated_states(dec):
    expected = {"front hair", "back hair", "face", "neck", "topwear", "mouth close", *GENERATED_STATES}
    expected |= {f"{p}-{s}" for p in ("irides", "eyewhite", "eyelash", "headwear", "wings") for s in "lr"}
    assert expected <= set(dec.order)
    locks = [n for n in dec.order if n.startswith("front hair ")]
    assert len(locks) >= 4 and {n[-1] for n in locks} == {"l", "r"}
    for n in GENERATED_STATES:
        assert (dec.layers[n][..., 3] > 0).sum() > 50
    # depth: hair in front of eyes in front of face in front of body in front of back hair / wings
    o = dec.order
    assert o.index("front hair") < o.index("irides-l") < o.index("face") < o.index("topwear") < o.index("back hair") < o.index("wings-l")


def test_hidden_areas_are_filled(dec):
    for n in ("face", "irides-l", "irides-r", "back hair"):
        a = dec.layers[n][..., 3] > 127
        filled = ndimage.binary_fill_holes(a)
        assert (filled & ~a).sum() / filled.sum() < 0.002, n
    # the face under the eyes is skin, not a copy of the eyes
    lm = dec.landmarks
    x0, y0, x1, y1 = lm["eyes"]["r"]
    face_rgb = dec.layers["face"][y0:y1, x0:x1, :3].reshape(-1, 3).astype(float)
    assert face_rgb.min(1).mean() > 150  # no dark lash/iris pixels left in the skin


def test_psd_roundtrip_passes_content_validation(dec, tmp_path):
    out = tmp_path / "auto.psd"
    write_decomposition(dec, out)
    _, _, layers = read_psd_layers(out)
    assert [l.name for l in layers] == dec.order
    r = validate(out, PSD2LIVE_MANIFEST, source=SRC)
    c = r["content"]
    assert c["coverage"] > 0.99 and c["mean_abs_error"] < 4 and c["spill"] < 0.01
    # canvas is 1024 at scale=1, below the manifest minimum: that must be the only error
    assert all("Canvas" in e for e in r["errors"]), r["errors"]
    assert not [w for w in r["warnings"] if "specks" in w or "haze" in w or "halo" in w]
