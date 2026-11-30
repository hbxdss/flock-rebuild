"""Flock Rebuild — icon generator (original artwork, no third-party assets).

Draws a dark rounded tile with three cursors converging on a shared point.
Rendered at 8x and downsampled so 16/32 px stay legible.
"""
import math
from PIL import Image, ImageDraw

OUT = "icons"
CREW = [(91, 91, 214), (15, 157, 143), (217, 130, 43)]

# A cursor outline, authored here: tip at origin, pointing down-right.
CURSOR = [
    (0.0, 0.0),
    (0.10, 26.0),
    (5.6, 20.9),
    (9.6, 30.0),
    (14.4, 27.8),
    (10.4, 19.2),
    (18.2, 18.6),
]


def scaled(poly, size, cx, cy, angle):
    ca, sa = math.cos(angle), math.sin(angle)
    pts = []
    for x, y in poly:
        px = x * size / 32.0
        py = y * size / 32.0
        pts.append((cx + px * ca - py * sa, cy + px * sa + py * ca))
    return pts


def draw_icon(px, simple=False):
    s = px * 8
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = int(s * 0.22)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=r, fill=(20, 20, 28, 255))

    cx = cy = s / 2
    if simple:
        # 16px: one cursor plus two satellites, kept chunky.
        u = s * 0.24
        tip = (cx - u * 0.62, cy - u * 0.62)
        pts = [(tip[0] + x * u / 18.0, tip[1] + y * u / 18.0) for x, y in [(0, 0), (0.1, 26), (6.4, 21), (10.2, 29.4), (14.6, 27.2), (10.6, 19.4), (18, 18.8)]]
        d.polygon(pts, fill=(235, 235, 245, 255))
        d.ellipse([cx + u * 0.30, cy + u * 0.30, cx + u * 0.62, cy + u * 0.62], fill=CREW[0] + (255,))
        d.ellipse([cx - u * 0.72, cy + u * 0.36, cx - u * 0.44, cy + u * 0.64], fill=CREW[1] + (255,))
        return img.resize((px, px), Image.LANCZOS)

    u = s * 0.235
    for i, color in enumerate(CREW):
        ang = math.radians(-118 + i * 118)
        # place the tip near the centre, fan outward
        tipx = cx + math.cos(ang + math.pi) * u * 0.30
        tipy = cy + math.sin(ang + math.pi) * u * 0.30
        pts = scaled(CURSOR, u, tipx, tipy, ang)
        d.polygon(pts, fill=color + (255,))
        d.line(pts + [pts[0]], fill=(255, 255, 255, 34), width=max(1, int(s / 128)))

    core = u * 0.12
    d.ellipse([cx - core, cy - core, cx + core, cy + core], fill=(240, 240, 250, 235))
    return img.resize((px, px), Image.LANCZOS)


if __name__ == "__main__":
    import os
    os.makedirs(OUT, exist_ok=True)
    for size in (128, 48, 32, 16):
        draw_icon(size, simple=size <= 16).save(f"{OUT}/icon{size}.png")
    # Store tile 440x280 sits in the same visual language.
    tile = Image.new("RGBA", (440 * 8, 280 * 8), (20, 20, 28, 255))
    dt = ImageDraw.Draw(tile)
    dt.rounded_rectangle([0, 0, 440 * 8 - 1, 280 * 8 - 1], radius=0, fill=(20, 20, 28, 255))
    big = draw_icon(256, simple=False).resize((256 * 8, 256 * 8), Image.LANCZOS)
    tile.paste(big, (int((440 * 8 - 256 * 8) / 2), int((280 * 8 - 256 * 8) / 2)), big)
    tile.resize((440, 280), Image.LANCZOS).save("store/promo-tile-440x280.png")
    print("icons + tile written")
