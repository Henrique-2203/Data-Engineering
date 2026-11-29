"""Resenha BR symbol: rendered from the measured geometry (assets/brand/logo_geometry.json).

The same geometry drives the 2D signature (PNG/SVG) and the 3D extrusion in Blender,
so the symbol has one source of truth. Replace logo_geometry.json, or drop the official
file at assets/brand/logo_official.png|svg, to override.
"""
import json, os, sys
from PIL import Image, ImageDraw
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
GEOM = json.load(open(os.path.join(ROOT, 'assets/brand/logo_geometry.json')))


def _hex(h):
    h = h.lstrip('#'); return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))


def gradient(size):
    g = GEOM['disc']['gradient']; stops = g['stops']
    yy, xx = np.mgrid[0:size, 0:size] / (size - 1)
    t = np.clip((xx + yy) / 2.0, 0, 1)  # 135 deg: top-left -> bottom-right
    out = np.zeros((size, size, 3))
    for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
        m = (t >= t0) & (t <= t1); f = ((t - t0) / (t1 - t0))[..., None]
        out[m] = (np.array(_hex(c0)) * (1 - f) + np.array(_hex(c1)) * f)[m]
    return out.astype(np.uint8)


def render_logo(size=1024, ss=4):
    """Return an RGBA PIL image of the symbol at `size` px (supersampled)."""
    S = size * ss; k = S / 1000.0
    grad = Image.fromarray(gradient(S), 'RGB')
    disc = Image.new('L', (S, S), 0); ImageDraw.Draw(disc).ellipse([0, 0, S - 1, S - 1], fill=255)
    glyph = Image.new('L', (S, S), 0); d = ImageDraw.Draw(glyph)
    b = GEOM['bubble']
    d.rounded_rectangle([b['x0'] * k, b['y0'] * k, b['x1'] * k, b['y1'] * k], radius=b['corner_r'] * k, fill=255)
    d.polygon([(x * k, y * k) for x, y in GEOM['tail']['points']], fill=255)
    for e in GEOM['eyes']:
        d.ellipse([(e['cx'] - e['r']) * k, (e['cy'] - e['r']) * k, (e['cx'] + e['r']) * k, (e['cy'] + e['r']) * k], fill=0)
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    img.paste(grad, (0, 0), disc)
    img.paste(Image.new('RGB', (S, S), _hex(b['color'])), (0, 0), glyph)
    return img.resize((size, size), Image.LANCZOS)


def official_or_reconstruction(size=1024):
    p = os.path.join(ROOT, 'assets/brand/logo_official.png')
    if os.path.exists(p):
        return Image.open(p).convert('RGBA').resize((size, size), Image.LANCZOS)
    return render_logo(size)


def write_svg(path):
    b, t, e = GEOM['bubble'], GEOM['tail'], GEOM['eyes']
    st = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in GEOM['disc']['gradient']['stops'])
    pts = ' '.join(f'{x},{y}' for x, y in t['points'])
    # eyes are knocked out of the glyph so the disc gradient shows through (as in the reference)
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">{st}</linearGradient>
<mask id="m"><rect width="1000" height="1000" fill="white"/>{''.join(f'<circle cx="{q["cx"]}" cy="{q["cy"]}" r="{q["r"]}" fill="black"/>' for q in e)}</mask></defs>
<circle cx="500" cy="500" r="500" fill="url(#g)"/>
<g fill="{b['color']}" mask="url(#m)"><rect x="{b['x0']}" y="{b['y0']}" width="{b['x1']-b['x0']:.1f}" height="{b['y1']-b['y0']:.1f}" rx="{b['corner_r']}"/><polygon points="{pts}"/></g>
</svg>'''
    open(path, 'w').write(svg)


def validate_against_reference(out_png):
    """Overlay/diff the reconstruction against the reference crop (pencil button masked)."""
    ref = Image.open(os.path.join(ROOT, 'assets/references/logo_reference_screenshot.jpg')).convert('RGB')
    x0, y0, D = 184, 814, 712
    crop = ref.crop((x0, y0, x0 + D, y0 + D))
    rec = render_logo(D).convert('RGBA')
    bg = Image.new('RGBA', (D, D), (0, 0, 0, 255)); bg.alpha_composite(rec)
    a = np.asarray(crop).astype(float); r = np.asarray(bg.convert('RGB')).astype(float)
    Y, X = np.mgrid[0:D, 0:D]
    mask = ((X - D / 2) ** 2 + (Y - D / 2) ** 2 < (D / 2 - 4) ** 2) & ~(((X - (805 - x0)) ** 2 + (Y - (1435 - y0)) ** 2) < 66 ** 2)
    # structural agreement: dark-vs-green classification
    ca, cr = a[..., 1] < 100, r[..., 1] < 100
    agree = (ca == cr)[mask].mean()
    diff = np.abs(a - r).mean(axis=2)
    vis = np.concatenate([a, r, np.repeat(np.clip(diff * 3, 0, 255)[..., None], 3, 2)], axis=1).astype(np.uint8)
    Image.fromarray(vis).save(out_png)
    return float(agree), float(diff[mask].mean())


if __name__ == '__main__':
    os.makedirs(os.path.join(ROOT, 'assets/brand'), exist_ok=True)
    render_logo(2048).save(os.path.join(ROOT, 'assets/brand/logo_symbol_reconstruction_2048.png'))
    write_svg(os.path.join(ROOT, 'assets/brand/logo_symbol_reconstruction.svg'))
    agree, mad = validate_against_reference(os.path.join(ROOT, 'docs/logo_validation.png'))
    print(f'shape agreement (glyph vs disc pixels): {agree*100:.2f}%  mean abs RGB diff: {mad:.1f}/255')
