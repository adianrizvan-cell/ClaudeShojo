import numpy as np
import pytest
from scipy import ndimage as ndi

from shojo_art.matting import soft_layers, unmix_alpha
from shojo_art.ml import EfficientSAM, ZooLama
from shojo_art.qc import check_layers


# ---------------------------------------------------------------- matting


def test_unmix_recovers_alpha_of_a_mixed_pixel():
    f, b = np.array([[200.0, 40, 40]]), np.array([[20.0, 20, 120]])
    c = 0.3 * f + 0.7 * b
    assert unmix_alpha(c, f, b)[0] == pytest.approx(0.3, abs=1e-3)
    assert np.isnan(unmix_alpha(f, f, f + 1)[0])  # indistinguishable colours: no estimate


def test_soft_layers_unmix_an_antialiased_edge():
    # A red part over a blue background, drawn at 4x and box-filtered: a real anti-aliased edge.
    big = np.zeros((160, 160, 3), np.float32)
    big[:] = (20, 20, 120)
    yy, xx = np.indices((160, 160))
    big[(yy - 80) ** 2 + (xx - 80) ** 2 < 50**2] = (200, 40, 40)
    rgb = big.reshape(40, 4, 40, 4, 3).mean((1, 3))
    cover = ((yy - 80) ** 2 + (xx - 80) ** 2 < 50**2).reshape(40, 4, 40, 4).mean((1, 3))
    owner = np.where(cover >= 0.5, 0, -1)
    lay = soft_layers(rgb.astype(np.uint8), owner, ["disc"])["disc"]
    edge = (cover > 0.05) & (cover < 0.95)
    assert np.abs(lay["alpha"][edge] - cover[edge]).mean() < 0.08
    # the layer's edge colour is the part's own colour, not the purple mix of the source
    seen = lay["alpha"] > 0.05
    assert np.abs(lay["rgb"][seen & edge] - (200, 40, 40)).max() < 12


def test_edges_against_a_part_in_front_stay_hard():
    rgb = np.zeros((20, 20, 3), np.uint8)
    rgb[:, :10] = (250, 250, 250)
    rgb[:, 10:] = (10, 10, 10)
    owner = np.zeros((20, 20), int)
    owner[:, :10] = 1  # left half is part 1 (behind), right half is part 0 (front)
    lay = soft_layers(rgb, owner, ["front", "back"])
    assert set(np.unique(lay["back"]["alpha"])) <= {0.0, 1.0}


# ---------------------------------------------------------------- QC


def _layer(h, w, rgb, mask):
    out = np.zeros((h, w, 4), np.uint8)
    out[..., :3] = rgb
    out[..., 3] = mask * 255
    return out


def test_qc_flags_flat_and_smeared_fills_but_passes_real_texture():
    rng = np.random.default_rng(0)
    H = W = 120
    tex = (rng.integers(60, 200, (H, W, 3))).astype(np.uint8)
    front = np.zeros((H, W), bool)
    front[30:90, 30:90] = True
    back_mask = np.ones((H, W), bool)
    flat = tex.copy()
    flat[front] = (128, 128, 128)  # hidden area filled with one colour
    smear = tex.copy()
    smear[front] = ndi.uniform_filter(tex.astype(float), (21, 21, 1))[front].astype(np.uint8)
    hard_front = _layer(H, W, (200, 0, 0), front)
    for fill, bad in ((flat, "flat colour"), (smear, "smeared")):
        r = check_layers({"front": hard_front, "back": _layer(H, W, fill, back_mask)}, ["front", "back"])
        assert r["back"].status == "fail" and any(bad in x for x in r["back"].reasons), r["back"].reasons
    r = check_layers({"front": hard_front, "back": _layer(H, W, tex, back_mask)}, ["front", "back"])
    assert not any("fill" in x or "patch" in x for x in r["back"].reasons)


def test_qc_flags_holes_revealed_by_motion_and_wrong_part_content():
    H = W = 100
    front = np.zeros((H, W), bool)
    front[20:80, 20:80] = True
    back = np.ones((H, W), bool) & ~front  # not reconstructed under the front part
    r = check_layers({"front": _layer(H, W, (200, 0, 0), front), "back": _layer(H, W, (0, 0, 200), back)}, ["front", "back"])
    assert any("reveals" in x for x in r["front"].reasons)
    skin_lash = _layer(H, W, (245, 205, 185), front)  # an "eyelash" layer that is really skin
    r = check_layers({"eyelash-l": skin_lash}, ["eyelash-l"])
    assert r["eyelash-l"].status == "fail" and any("wrong pixels" in x for x in r["eyelash-l"].reasons)


def test_qc_marks_generated_layers_and_empty_layers():
    H = W = 64
    m = np.zeros((H, W), bool)
    m[20:40, 10:50] = True
    r = check_layers({"eye close-l": _layer(H, W, (40, 20, 20), m), "x": _layer(H, W, (0, 0, 0), np.zeros((H, W), bool))}, ["eye close-l", "x"], state_layers=["eye close-l"], generated=["eye close-l"])
    assert any("synthetic" in x for x in r["eye close-l"].reasons)
    assert r["x"].status == "fail"


# ---------------------------------------------------------------- model adapters (fake networks)


class FakeLama:
    def __init__(self):
        self.inputs = {}

    def setInput(self, blob, name):
        self.inputs[name] = blob

    def forward(self, names=None):
        img = self.inputs["image"][0] * 255
        m = self.inputs["mask"][0, 0] > 0
        assert img.shape == (3, 512, 512) and m.shape == (512, 512)
        img[:, m] = 77
        return img[None]


def test_zoo_lama_only_replaces_hidden_pixels():
    rgb = np.full((300, 400, 3), 200, np.uint8)
    rgb[:, 200:] = 60  # an unrelated part to the right
    known = np.zeros((300, 400), bool)
    known[:, :120] = True
    region = np.zeros((300, 400), bool)
    region[50:250, :180] = True
    out = ZooLama(net=FakeLama())(rgb, known, region)
    todo = region & ~known
    assert (np.abs(out[todo].astype(int) - 77) <= 2).mean() > 0.95
    assert (out[~todo] == rgb[~todo]).all()


class FakeSAM:
    def setInput(self, blob, name):
        setattr(self, name, blob)

    def forward(self, names):
        assert self.batched_images.shape == (1, 3, 1024, 1024)
        assert self.batched_point_coords.shape == (1, 1, 6, 2)
        x, y = self.batched_point_coords[0, 0, 0]
        masks = np.full((1, 1, 3, 1024, 1024), -1.0, np.float32)
        masks[0, 0, 1, int(y) - 100 : int(y) + 100, int(x) - 100 : int(x) + 100] = 1.0
        return masks, np.array([[[0.2, 0.9, 0.1]]], np.float32)


def test_efficientsam_maps_prompts_and_returns_the_best_mask_at_image_size():
    rgb = np.zeros((512, 256, 3), np.uint8)
    mask, iou = EfficientSAM(net=FakeSAM()).segment(rgb, [(128, 256)], [1])
    assert mask.shape == (512, 256) and iou == pytest.approx(0.9)
    assert mask[256, 128] and not mask[0, 0]
