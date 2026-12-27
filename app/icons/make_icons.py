# Generates the PWA icons: dark rounded square + white lightning bolt. Run: python3 app/icons/make_icons.py
from PIL import Image, ImageDraw
import os
d = os.path.dirname(os.path.abspath(__file__))
def make(n, mask_full=False):
    S = n * 4; im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); g = ImageDraw.Draw(im)
    g.rounded_rectangle([0, 0, S - 1, S - 1], radius=0 if mask_full else int(S * .225), fill=(28, 28, 30, 255))
    pts = [(18, 4), (8, 18), (15, 18), (14, 28), (24, 14), (17, 14)]  # same bolt as the page favicon (32 grid)
    k = S * .62 / 24; ox = S * .5 - 16 * k; oy = S * .5 - 16 * k
    g.polygon([(ox + x * k, oy + y * k) for x, y in pts], fill=(255, 255, 255, 255))
    return im.resize((n, n), Image.LANCZOS)
make(192).save(f'{d}/icon-192.png'); make(512).save(f'{d}/icon-512.png')
make(180, True).convert('RGB').save(f'{d}/apple-touch-icon.png')  # iOS rounds it itself; no transparency
