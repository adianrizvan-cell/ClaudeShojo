"""Draw the human-reviewed separation plan for the bust artwork (regions found by inspection)
and the sampled colour palette. Re-run: python tools/art-pipeline/scripts/annotate_bust.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "art/source/claude-chan_bust.webp"
OUT = ROOT / "art/audit"

# (number, box, colour, label) — coordinates in the 1024 px source.
REGIONS = [
    (1, (530, 330, 610, 445), (255, 70, 70), "Hair lock crosses her left (orange) eye: separate lock, complete iris/eye white/lashes under it"),
    (2, (465, 495, 565, 548), (255, 70, 70), "Mouth is a closed line only: draw open mouth, interior, teeth, tongue, lower lip (A/I/U/E/O)"),
    (3, (360, 360, 660, 450), (255, 160, 40), "Eyes only drawn open: draw closed lids / lid skin; split highlights from irises"),
    (4, (0, 530, 90, 760), (255, 70, 70), "Wing tips cropped by the frame: extend canvas, complete both wings"),
    (5, (934, 530, 1024, 760), (255, 70, 70), ""),
    (6, (130, 960, 900, 1024), (255, 70, 70), "Body cut at the chest: extend vest/blouse/sleeves ~15% down for breathing & body sway"),
    (7, (285, 160, 385, 280), (255, 160, 40), "Horn bases hidden by hair: complete horns, separate from hair"),
    (8, (640, 160, 740, 280), (255, 160, 40), ""),
    (9, (140, 600, 340, 1000), (80, 200, 255), "Long side strands cover blouse/sleeves/wings: separate strands, repaint what's behind"),
    (10, (690, 600, 900, 1000), (80, 200, 255), ""),
    (11, (430, 560, 600, 660), (80, 200, 255), "Neck/choker/collar: extend neck up under the chin; split choker, bow, star pin, collar"),
    (12, (360, 200, 680, 400), (180, 120, 255), "Bangs + ahoge + violet streak: split into 3-4 locks for physics; complete brows and forehead underneath"),
    (13, (230, 60, 800, 600), (120, 230, 120), "Back hair mass: reconstruct behind head and shoulders (hidden by face/bangs)"),
]


def font(size):
    for f in ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"]:
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def plan():
    im = Image.open(SRC).convert("RGB")
    W, H = im.size
    sheet = Image.new("RGB", (W + 620, H), (250, 247, 244))
    sheet.paste(im, (0, 0))
    d = ImageDraw.Draw(sheet)
    f, fs = font(22), font(17)
    for n, box, col, _ in sorted(REGIONS, key=lambda r: -((r[1][2] - r[1][0]) * (r[1][3] - r[1][1]))):
        d.rectangle(box, outline=col, width=3)
        x, y = box[0] + 4, box[1] + 3
        d.ellipse((x, y, x + 28, y + 28), fill=col)
        d.text((x + 14, y + 14), str(n), fill="white", font=f, anchor="mm")
    y = 20
    d.text((W + 20, y), "Separation plan (manual review)", fill=(40, 25, 50), font=font(24))
    y += 44
    paired = {n - 1 for n, _, _, t in REGIONS if not t}
    for n, _, col, text in REGIONS:
        if not text:
            continue
        tag = f"{n}+{n + 1}" if n in paired else str(n)
        tw = max(28, int(d.textlength(tag, font=font(15))) + 14)
        d.rounded_rectangle((W + 20, y, W + 20 + tw, y + 28), 14, fill=col)
        d.text((W + 20 + tw / 2, y + 14), tag, fill="white", font=font(15), anchor="mm")
        words, line, lines = text.split(), "", []
        for w in words:
            if d.textlength(line + " " + w, font=fs) > 520:
                lines.append(line)
                line = w
            else:
                line = (line + " " + w).strip()
        lines.append(line)
        for i, l in enumerate(lines):
            d.text((W + 74, y + 4 + i * 22), l, fill=(40, 25, 50), font=fs)
        y += max(36, 22 * len(lines) + 12)
    d.text((W + 20, H - 94), "Red: missing art (must be drawn)", fill=(90, 70, 90), font=font(15))
    d.text((W + 20, H - 70), "Orange: hidden parts to reconstruct", fill=(90, 70, 90), font=font(15))
    d.text((W + 20, H - 46), "Blue/purple/green: overlapping parts to separate and complete", fill=(90, 70, 90), font=font(15))
    sheet.save(OUT / "claude-chan_bust_separation-plan.png")


PALETTE = [
    ("Hair highlight", "#F4AD7E"), ("Hair base", "#E18960"), ("Hair shadow", "#CE7156"), ("Hair deep shadow", "#B15542"),
    ("Hair violet", "#834E72"), ("Iris (her right) violet", "#895F9B"), ("Iris (her left) orange-red", "#AE5544"),
    ("Skin", "#F9DAC9"), ("Blush", "#F5BAA6"), ("Horn cream", "#EFE0C9"), ("Horn tip violet", "#98709C"),
    ("Wing membrane", "#E9DBD3"), ("Blouse cream", "#E4CAB3"), ("Vest brown", "#6C3E33"), ("Bow brown", "#7E483B"),
    ("Choker coral", "#BC756C"), ("Line art", "#501B17"),
]


def palette():
    cols = 6
    rows = (len(PALETTE) + cols - 1) // cols
    im = Image.new("RGB", (cols * 190, rows * 150 + 10), (250, 247, 244))
    d = ImageDraw.Draw(im)
    for i, (name, hexc) in enumerate(PALETTE):
        x, y = (i % cols) * 190 + 10, (i // cols) * 150 + 10
        d.rounded_rectangle((x, y, x + 170, y + 90), 12, fill=hexc)
        d.text((x, y + 98), name, fill=(40, 25, 50), font=font(14))
        d.text((x, y + 118), hexc, fill=(110, 90, 110), font=font(14))
    im.save(OUT / "claude-chan_palette.png")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    plan()
    palette()
    print("wrote", OUT / "claude-chan_bust_separation-plan.png", OUT / "claude-chan_palette.png")
