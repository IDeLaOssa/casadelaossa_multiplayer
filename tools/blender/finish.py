"""Pasa los PNG de render.py a los WebP del juego: contorno oscuro de cromo, tamaño final y hoja del balón de fútbol.

    python tools/blender/finish.py /tmp/png
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

SRC = Path(sys.argv[1])
GAMES = Path(__file__).resolve().parents[2] / "src/games"
INK = (23, 26, 33)


def outlined(im, px):
    """Contorno de `px` píxeles por fuera de la silueta."""
    a = im.getchannel("A")
    grown = a.filter(ImageFilter.MaxFilter(px * 2 + 1)).filter(ImageFilter.GaussianBlur(px / 4))
    ink = Image.new("RGBA", im.size, INK + (0,))
    ink.putalpha(ImageChops.lighter(grown, a))
    ink.alpha_composite(im)
    return ink


def out(im, game, name, w):
    im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    dst = GAMES / game / "assets" / f"{name}.webp"
    dst.parent.mkdir(exist_ok=True)
    im.save(dst, quality=86, method=6, alpha_quality=90)
    print(dst.relative_to(GAMES), im.size, dst.stat().st_size)


def read(name):
    return Image.open(SRC / f"{name}.png").convert("RGBA")


for team in ("mine", "rival"):
    for car in ("f1", "rally", "rally-snow"):
        out(outlined(read(f"car-{car}-{team}"), 4), "racing", f"{car}-{team}", 288)
    out(outlined(read(f"mallet-{team}"), 6), "airhockey", f"mallet-{team}", 288)
out(outlined(read("puck"), 5), "airhockey", "puck", 160)
out(outlined(read("basketball"), 6), "basketball", "ball", 128)
out(outlined(read("hoop"), 4), "basketball", "hoop", 256)
out(outlined(read("goal"), 2), "futsal", "goal", 160)
sheet = Image.new("RGBA", (12 * 96, 96))
for i in range(12):
    sheet.paste(outlined(read(f"football-{i:02d}"), 6).resize((96, 96), Image.LANCZOS), (i * 96, 0))
out(sheet, "futsal", "ball", sheet.width)
