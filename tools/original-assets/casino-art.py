"""Cut the original casino art sheets into the app's game assets.

Usage: python3 tools/original-assets/casino-art.py <art-source-folder>

The folder holds one 4x2 transparent sheet per slot (<world>/symbols.png), props/symbols.png for the table
games and scenes/<world>/scene.png. See docs/original-casino-art.md for how the sheets were made.
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

SRC = Path(sys.argv[1])
APP = Path(__file__).resolve().parents[2] / "app/public/assets"
KEYS = ["cherry", "lemon", "bell", "star", "diamond", "clover", "seven", "wild"]
PROPS = ["rocket", "dragon", "tiger", "shoe", "dice-cup", "coin", "explosion", "crown"]
WORLDS = {
    "olympus": "olympus-gold", "disco": "disco-cat", "robo": "robo-rush",
    "clover": "clover-cash", "samurai": "seven-samurai", "jungle": "wild-jungle",
}
COLS, ROWS, FIT = 4, 2, 0.94


def cut(sheet: Path) -> list[Image.Image]:
    """One trimmed image per cell; every connected part goes to the cell that holds its centre."""
    image = Image.open(sheet).convert("RGBA")
    pixels = np.array(image)
    labels, count = ndimage.label(pixels[..., 3] > 24)
    index = range(1, count + 1)
    sizes = ndimage.sum(np.ones_like(labels), labels, index)
    centres = ndimage.center_of_mass(np.ones_like(labels), labels, index)
    height, width = labels.shape
    owner = np.full(count + 1, -1)
    for i, (size, (y, x)) in enumerate(zip(sizes, centres), start=1):
        if size >= 12:
            owner[i] = int(y * ROWS / height) * COLS + int(x * COLS / width)
    # Soft edges below the threshold belong to the nearest labelled part.
    nearest = ndimage.distance_transform_edt(labels == 0, return_distances=False, return_indices=True)
    cells = owner[labels[tuple(nearest)]]
    out = []
    for cell in range(COLS * ROWS):
        part = pixels.copy()
        part[cells != cell] = 0
        piece = Image.fromarray(part)
        out.append(piece.crop(piece.getchannel("A").point(lambda a: 255 if a > 6 else 0).getbbox()))
    return out


def square(piece: Image.Image, size: int) -> Image.Image:
    scale = size * FIT / max(piece.size)
    fitted = piece.resize([max(1, round(v * scale)) for v in piece.size], Image.LANCZOS)
    out = Image.new("RGBA", (size, size))
    out.alpha_composite(fitted, ((size - fitted.width) // 2, (size - fitted.height) // 2))
    return out


def save(image: Image.Image, path: Path, quality: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, "WEBP", quality=quality, method=6)


def cover(scene: Image.Image, pieces: list[Image.Image]) -> Image.Image:
    """Lobby tile: the game's scene with its wild in front of two premium symbols."""
    base = scene.convert("RGBA").resize((960, 640), Image.LANCZOS)
    glow = Image.new("RGBA", base.size)
    ImageDraw.Draw(glow).ellipse((250, 60, 710, 560), fill=(255, 226, 150, 120))
    base.alpha_composite(glow.filter(ImageFilter.GaussianBlur(70)))
    for piece, size, centre in ((pieces[6], 340, (215, 300)), (pieces[4], 320, (745, 300)), (pieces[7], 520, (480, 300))):
        art = square(piece, size)
        shadow = Image.new("RGBA", art.size, (0, 0, 0, 170))
        shadow.putalpha(art.getchannel("A").point(lambda a: int(a * 0.65)))
        x, y = centre[0] - size // 2, centre[1] - size // 2
        layer = Image.new("RGBA", base.size)
        layer.paste(shadow, (x + 4, y + 14))
        base.alpha_composite(layer.filter(ImageFilter.GaussianBlur(12)))
        base.alpha_composite(art, (x, y))
    return base.convert("RGB")


def build_world(item: tuple[str, str]) -> None:
    world, game = item
    pieces = cut(SRC / world / "symbols.png")
    for key, piece in zip(KEYS, pieces):
        save(square(piece, 256), APP / "slots" / game / f"{key}.webp", 88)
    scene = Image.open(SRC / "scenes" / world / "scene.png").convert("RGB")
    save(scene, APP / "slots" / game / "scene.webp", 80)
    save(cover(scene, pieces), APP / "slots" / game / "cover.webp", 84)


def main() -> None:
    with ProcessPoolExecutor(max_workers=4) as pool:
        list(pool.map(build_world, WORLDS.items()))
    for name, piece in zip(PROPS, cut(SRC / "props" / "symbols.png")):
        save(square(piece, 384), APP / "ui/casino-games/props" / f"{name}.webp", 88)
    for name in ("space", "salon"):
        scene = Image.open(SRC / "scenes" / name / "scene.png").convert("RGB")
        save(scene, APP / "ui/casino-games/props" / f"scene-{name}.webp", 80)


if __name__ == "__main__":
    main()
