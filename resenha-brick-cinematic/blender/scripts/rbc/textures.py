"""Printed decals and screen images, generated with PIL (supersampled). Cached in assets/textures/generated.

Face atlas: EXPR_COLS x EXPR_ROWS cells. Each cell is a full 360-degree cylindrical unwrap of the head
(face centred at u=0.5), so swapping the Mapping offset swaps the printed expression, like
replacement faces in stop-motion.
"""
import math, os
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from .core import CACHE

EXPRESSIONS = ['smile', 'grin', 'laugh', 'nostalgic', 'sad', 'surprised',
               'focused', 'shout', 'rage', 'blink', 'silly', 'tired']
EXPR_COLS, EXPR_ROWS = 3, 4
CELL_W, CELL_H = 1536, 440          # ~394 px per stud unit on a head of radius 0.62, height 1.12
SS = 2
INK = (26, 20, 20, 255)
MOUTH_IN = (92, 22, 34, 255)
TONGUE = (229, 106, 120, 255)
TEETH = (246, 242, 234, 255)
WHITE = (255, 255, 255, 255)
from .fonts import BOLD, EXTRABOLD, SEMIBOLD, MEDIUM
FONT_B, FONT_EB, FONT_M, FONT_SB = BOLD, EXTRABOLD, MEDIUM, SEMIBOLD


def _hx(h, a=255):
    h = h.lstrip('#'); return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def _bez(p0, p1, p2, n=24):
    return [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
             (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]) for t in [i / n for i in range(n + 1)]]


def _stroke(d, pts, w, col=INK):
    d.line(pts, fill=col, width=int(w), joint='curve')
    r = w / 2
    for p in (pts[0], pts[-1]):
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=col)


def _ell(d, cx, cy, rx, ry, col):
    d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=col)


# ---------------------------------------------------------------- faces
def _eye(d, cx, cy, s, kind, side, st):
    ew, eh = 0.060 * s * st['eye'], 0.085 * s * st['eye']
    lw = 0.032 * s
    if kind in ('open', 'wide', 'sad', 'half', 'focused'):
        k = 1.25 if kind == 'wide' else (0.85 if kind == 'sad' else 1.0)
        _ell(d, cx, cy, ew * k, eh * k, INK)
        hl = 0.024 * s * (1.5 if kind == 'sad' else 1.0)
        _ell(d, cx - ew * 0.32, cy - eh * 0.38, hl, hl, WHITE)
        _ell(d, cx + ew * 0.35, cy + eh * 0.30, hl * 0.45, hl * 0.45, WHITE)
        if kind == 'half':   # heavy upper lid (nostalgic / tired)
            d.rectangle([cx - ew * 1.6, cy - eh * 1.6, cx + ew * 1.6, cy - eh * 0.15], fill=(0, 0, 0, 0))
            _stroke(d, [(cx - ew * 1.25, cy - eh * 0.1), (cx + ew * 1.25, cy - eh * 0.1)], lw * 0.8)
        if kind == 'focused':  # angled lid
            sgn = 1 if side < 0 else -1
            d.polygon([(cx - ew * 1.6, cy - eh * 1.6), (cx + ew * 1.6, cy - eh * 1.6),
                       (cx + ew * 1.6, cy - eh * (0.1 if sgn > 0 else 0.75)),
                       (cx - ew * 1.6, cy - eh * (0.75 if sgn > 0 else 0.1))], fill=(0, 0, 0, 0))
    elif kind == 'happy':
        _stroke(d, _bez((cx - ew * 1.2, cy + eh * 0.25), (cx, cy - eh * 1.3), (cx + ew * 1.2, cy + eh * 0.25)), lw * 1.15)
    elif kind == 'closed':
        _stroke(d, _bez((cx - ew * 1.2, cy - eh * 0.05), (cx, cy + eh * 0.75), (cx + ew * 1.2, cy - eh * 0.05)), lw)
    elif kind == 'squeeze':  # > <
        sgn = 1 if side < 0 else -1
        _stroke(d, [(cx - ew * sgn, cy - eh * 0.8), (cx + ew * sgn, cy), (cx - ew * sgn, cy + eh * 0.8)], lw * 1.1)


def _brow(d, cx, cy, s, ang, side, st, raise_=0.0):
    bw = 0.075 * s * st['brow_len']
    t = 0.030 * s * st['brow']
    y = cy - (0.15 + raise_) * s
    a = math.radians(ang) * side   # positive ang: inner end up (worried)
    dx, dy = math.cos(a) * bw, math.sin(a) * bw
    _stroke(d, _bez((cx - dx, y - dy), (cx, y - 0.018 * s), (cx + dx, y + dy)), t, st['brow_col'])


def _mouth(d, cx, cy, s, kind, st):
    w = 0.17 * s * st['mouth']
    lw = 0.030 * s
    if kind == 'smile':
        _stroke(d, _bez((cx - w, cy - 0.02 * s), (cx, cy + 0.11 * s), (cx + w, cy - 0.02 * s)), lw)
    elif kind == 'soft':
        _stroke(d, _bez((cx - w * 0.6, cy), (cx, cy + 0.05 * s), (cx + w * 0.6, cy)), lw * 0.9)
    elif kind in ('grin', 'laugh', 'shout'):
        top = cy - (0.04 if kind != 'shout' else 0.07) * s
        depth = {'grin': 0.15, 'laugh': 0.22, 'shout': 0.24}[kind] * s
        ww = w * (1.05 if kind == 'grin' else 1.15)
        pts = [(cx - ww, top)] + _bez((cx - ww, top), (cx, top + depth * 2.0), (cx + ww, top))[1:]
        if kind == 'shout':
            pts = [(cx + math.cos(t) * ww * 0.72, cy + 0.06 * s + math.sin(t) * depth * 0.62) for t in [i / 40 * 2 * math.pi for i in range(41)]]
        d.polygon(pts, fill=MOUTH_IN)
        # teeth band
        th = 0.045 * s
        if kind == 'shout':
            d.chord([cx - ww * 0.6, cy + 0.06 * s - depth * 0.6, cx + ww * 0.6, cy + 0.06 * s - depth * 0.6 + th * 2.2], 180, 360, fill=TEETH)
            _ell(d, cx, cy + 0.06 * s + depth * 0.35, ww * 0.42, depth * 0.22, TONGUE)
        else:
            d.polygon([(cx - ww * 0.93, top + 0.004 * s), (cx + ww * 0.93, top + 0.004 * s),
                       (cx + ww * 0.80, top + th), (cx - ww * 0.80, top + th)], fill=TEETH)
            # tongue: follows the lower lip curve exactly, so it never leaves the mouth
            lower = _bez((cx - ww, top), (cx, top + depth * 2.0), (cx + ww, top), 60)
            seg = lower[17:44]
            lift = depth * 0.38
            arc = [(seg[-1][0] - (seg[-1][0] - seg[0][0]) * k / 20,
                    min(seg[0][1], seg[-1][1]) - lift * math.sin(math.pi * k / 20) * 0.6) for k in range(21)]
            d.polygon(seg + arc, fill=TONGUE)
        d.line(pts + [pts[0]], fill=INK, width=int(lw * 0.8), joint='curve')
    elif kind == 'o':
        _ell(d, cx, cy + 0.03 * s, 0.055 * s, 0.075 * s, INK)
        _ell(d, cx, cy + 0.035 * s, 0.035 * s, 0.05 * s, MOUTH_IN)
    elif kind == 'flat':
        _stroke(d, [(cx - w * 0.55, cy + 0.01 * s), (cx + w * 0.55, cy + 0.01 * s)], lw)
    elif kind == 'frown':
        _stroke(d, _bez((cx - w * 0.6, cy + 0.06 * s), (cx, cy - 0.02 * s), (cx + w * 0.6, cy + 0.06 * s)), lw)
    elif kind == 'grit':
        x0, x1, y0, y1 = cx - w * 0.85, cx + w * 0.85, cy - 0.03 * s, cy + 0.07 * s
        d.rounded_rectangle([x0, y0, x1, y1], radius=0.03 * s, fill=TEETH, outline=INK, width=int(lw * 0.8))
        d.line([(x0, (y0 + y1) / 2), (x1, (y0 + y1) / 2)], fill=INK, width=int(lw * 0.5))
        for i in range(1, 5):
            x = x0 + (x1 - x0) * i / 5
            d.line([(x, y0), (x, y1)], fill=INK, width=int(lw * 0.45))
    elif kind == 'tongue':
        _ell(d, cx + 0.03 * s, cy + 0.075 * s, 0.06 * s, 0.065 * s, TONGUE)
        d.line([(cx + 0.03 * s, cy + 0.04 * s), (cx + 0.03 * s, cy + 0.1 * s)], fill=(190, 70, 88, 255), width=int(lw * 0.4))
        _stroke(d, _bez((cx - w, cy - 0.03 * s), (cx, cy + 0.09 * s), (cx + w, cy - 0.03 * s)), lw)
    elif kind == 'yawn':
        _ell(d, cx, cy + 0.04 * s, 0.07 * s, 0.10 * s, MOUTH_IN)


FACE_RECIPES = {
    #            eyeL      eyeR      brow_ang  brow_raise mouth    extras
    'smile':     ('open',  'open',   0,        0.0,       'smile', []),
    'grin':      ('open',  'open',   4,        0.02,      'grin',  ['blush']),
    'laugh':     ('happy', 'happy',  10,       0.03,      'laugh', ['blush']),
    'nostalgic': ('half',  'half',   12,       0.0,       'soft',  []),
    'sad':       ('sad',   'sad',    22,       0.02,      'frown', []),
    'surprised': ('wide',  'wide',   8,        0.07,      'o',     []),
    'focused':   ('focused', 'focused', -22,   -0.02,     'flat',  []),
    'shout':     ('squeeze', 'squeeze', -6,    0.02,      'shout', ['blush']),
    'rage':      ('focused', 'focused', -30,   -0.03,     'grit',  ['sweat']),
    'blink':     ('closed', 'closed', 0,       0.0,       'smile', []),
    'silly':     ('happy', 'open',   6,        0.04,      'tongue', []),
    'tired':     ('half',  'half',   6,        -0.01,     'flat',  ['bags']),
}


def _extras(d, cx, cy, s, ex, st):
    if 'blush' in ex or st.get('always_blush'):
        for side in (-1, 1):
            _ell(d, cx + side * 0.27 * s, cy + 0.06 * s, 0.065 * s, 0.035 * s, (240, 120, 120, 70))
    if st.get('freckles'):
        for side in (-1, 1):
            for (dx, dy) in [(0.22, 0.05), (0.26, 0.08), (0.30, 0.045), (0.245, 0.11)]:
                _ell(d, cx + side * dx * s, cy + dy * s, 0.011 * s, 0.011 * s, (150, 85, 55, 170))
    if st.get('stubble'):
        img = d._image
        for i in range(900):
            import random
            r = random.Random(i)
            a = r.uniform(0.15, 0.85) * math.pi
            rr = r.uniform(0.18, 0.30) * s
            x = cx + math.cos(a) * rr * 1.15
            y = cy + 0.05 * s + math.sin(a) * rr * 0.55
            _ell(d, x, y, 0.005 * s, 0.005 * s, (60, 40, 32, 90))
    if 'bags' in ex:
        for side in (-1, 1):
            ex_ = cx + side * 0.2 * s
            _stroke(d, _bez((ex_ - 0.05 * s, cy - 0.13 * s), (ex_, cy - 0.09 * s), (ex_ + 0.05 * s, cy - 0.13 * s)), 0.012 * s, (120, 80, 70, 160))
    if 'sweat' in ex:
        x, y = cx + 0.36 * s, cy - 0.28 * s
        d.polygon([(x, y - 0.06 * s), (x - 0.035 * s, y + 0.01 * s), (x + 0.035 * s, y + 0.01 * s)], fill=(150, 205, 255, 230))
        _ell(d, x, y + 0.015 * s, 0.036 * s, 0.036 * s, (150, 205, 255, 230))
        _ell(d, x - 0.01 * s, y, 0.01 * s, 0.01 * s, WHITE)


def face_atlas(char_id, style):
    """style: eye, brow, brow_len, mouth scale, brow_col hex, freckles, stubble, always_blush."""
    path = os.path.join(CACHE, f'face_{char_id}.png')
    st = {'eye': 1.0, 'brow': 1.0, 'brow_len': 1.0, 'mouth': 1.0, 'brow_col': '#2A1C16'}
    st.update(style)
    st['brow_col'] = _hx(st['brow_col'])
    W, H = CELL_W * EXPR_COLS * SS, CELL_H * EXPR_ROWS * SS
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d._image = img
    s = 394 * SS  # px per unit
    for i, name in enumerate(EXPRESSIONS):
        c, r = i % EXPR_COLS, i // EXPR_COLS
        ox, oy = c * CELL_W * SS, r * CELL_H * SS
        cx = ox + CELL_W * SS / 2
        eye_y = oy + CELL_H * SS * 0.40
        mouth_y = oy + CELL_H * SS * 0.64
        eL, eR, ba, br, mo, ex = FACE_RECIPES[name]
        sep = 0.20 * s
        for side, kind in ((-1, eL), (1, eR)):
            _eye(d, cx + side * sep, eye_y, s, kind, side, st)
            _brow(d, cx + side * sep, eye_y, s, ba, side, st, br)
        _mouth(d, cx, mouth_y, s, mo, st)
        _extras(d, cx, mouth_y - 0.02 * s, s, ex, st)
    img = img.resize((W // SS, H // SS), Image.LANCZOS)
    img.save(path)
    return path


# ---------------------------------------------------------------- torso prints
TORSO_W, TORSO_H = 1024, 812   # front projection of the trapezoid (bottom 1.92 x height 1.52)


def _torso_canvas():
    return Image.new('RGBA', (TORSO_W * SS, TORSO_H * SS), (0, 0, 0, 0))


def torso_print(kind, colors, char_id):
    path = os.path.join(CACHE, f'torso_{char_id}_{kind}.png')
    img = _torso_canvas(); d = ImageDraw.Draw(img)
    W, H = img.size
    u = W / 1.92   # px per unit
    cx = W / 2
    top = 0.03 * H

    def X(x): return cx + x * u
    def Y(z): return H - z * u    # z from bottom of torso, in units

    ink = _hx(colors.get('ink', '#1B1F26'), 200)
    if kind == 'hoodie':
        base = _hx(colors['base']); shade = _hx(colors['shade'])
        # kangaroo pocket
        d.polygon([(X(-0.62), Y(0.12)), (X(0.62), Y(0.12)), (X(0.42), Y(0.62)), (X(-0.42), Y(0.62))], fill=shade)
        d.line([(X(-0.62), Y(0.12)), (X(-0.42), Y(0.62)), (X(0.42), Y(0.62)), (X(0.62), Y(0.12))], fill=_hx(colors['seam'], 220), width=int(0.025 * u))
        # ribbed waistband
        d.rectangle([X(-1), Y(0.10), X(1), Y(0.0)], fill=shade)
        for i in range(-30, 31):
            x = X(i * 0.032)
            d.line([(x, Y(0.10)), (x, Y(0.0))], fill=_hx(colors['seam'], 90), width=int(0.008 * u))
        # neckline shadow (hood opening)
        d.chord([X(-0.36), Y(1.52) - 0.30 * u, X(0.36), Y(1.52) + 0.18 * u], 0, 180, fill=_hx(colors['seam'], 255))
        # zip-less centre seam + tiny brand-coloured tab on the pocket
        d.line([(cx, Y(0.62)), (cx, Y(1.30))], fill=_hx(colors['seam'], 120), width=int(0.012 * u))
    elif kind == 'tropical':
        import random
        r = random.Random(7)
        for i in range(34):
            x, z = r.uniform(-0.95, 0.95), r.uniform(0.05, 1.45)
            if abs(x) < 0.16 and z > 1.1:
                continue
            rr = r.uniform(0.07, 0.12) * u
            if r.random() < 0.45:  # leaf
                ang = r.uniform(0, math.pi)
                pts = [(X(x) + math.cos(ang + t) * rr * (1.6 if k % 2 == 0 else 0.5), Y(z) + math.sin(ang + t) * rr * (1.6 if k % 2 == 0 else 0.5))
                       for k, t in enumerate([0, math.pi / 2, math.pi, 3 * math.pi / 2])]
                d.polygon(pts, fill=_hx(colors['leaf']))
            else:  # hibiscus
                for p in range(5):
                    a = p * 2 * math.pi / 5 + r.random()
                    _ell(d, X(x) + math.cos(a) * rr * 0.7, Y(z) + math.sin(a) * rr * 0.7, rr * 0.55, rr * 0.55, _hx(colors['flower']))
                _ell(d, X(x), Y(z), rr * 0.25, rr * 0.25, _hx(colors['flower_c']))
        # open collar V with skin + collar flaps
        d.polygon([(X(-0.22), Y(1.52)), (X(0.22), Y(1.52)), (X(0), Y(1.10))], fill=_hx(colors['skin']))
        d.polygon([(X(-0.22), Y(1.52)), (X(-0.42), Y(1.40)), (X(-0.05), Y(1.12))], fill=_hx(colors['collar']))
        d.polygon([(X(0.22), Y(1.52)), (X(0.42), Y(1.40)), (X(0.05), Y(1.12))], fill=_hx(colors['collar']))
        for z in (0.95, 0.65, 0.35):
            _ell(d, X(0.03), Y(z), 0.03 * u, 0.03 * u, _hx('#F4E6C8'))
        d.line([(X(0), Y(1.10)), (X(0), Y(0.0))], fill=_hx(colors['collar'], 160), width=int(0.012 * u))
    elif kind == 'jersey':
        for k in range(-6, 7):
            x0 = k * 0.34
            d.polygon([(X(x0), Y(0)), (X(x0 + 0.12), Y(0)), (X(x0 + 0.12 + 0.9), Y(1.52)), (X(x0 + 0.9), Y(1.52))], fill=_hx(colors['stripe'], 70))
        d.polygon([(X(-0.30), Y(1.52)), (X(0.30), Y(1.52)), (X(0), Y(1.18))], fill=_hx(colors['collar']))
        d.polygon([(X(-0.20), Y(1.52)), (X(0.20), Y(1.52)), (X(0), Y(1.28))], fill=_hx(colors['skin']))
        f = ImageFont.truetype(FONT_EB, int(0.62 * u))
        d.text((X(0.02), Y(0.62)), '10', font=f, anchor='mm', fill=_hx('#F4F6FA'), stroke_width=int(0.035 * u), stroke_fill=_hx(colors['collar']))
        d.rectangle([X(-1), Y(0.09), X(1), Y(0)], fill=_hx(colors['collar']))
    elif kind == 'tee':
        d.chord([X(-0.30), Y(1.52) - 0.22 * u, X(0.30), Y(1.52) + 0.22 * u], 0, 180, fill=_hx(colors['skin']))
        d.arc([X(-0.30), Y(1.52) - 0.22 * u, X(0.30), Y(1.52) + 0.22 * u], 0, 180, fill=_hx(colors['seam']), width=int(0.04 * u))
        d.rounded_rectangle([X(0.28), Y(1.05), X(0.55), Y(0.78)], radius=0.03 * u, outline=_hx(colors['seam']), width=int(0.018 * u))
    elif kind == 'office':
        # white shirt, navy tie, grey blazer panels with lapels, badge on lanyard
        blz = _hx(colors['blazer']); shirt = _hx(colors['shirt'])
        d.rectangle([X(-1), Y(1.52), X(1), Y(0)], fill=blz)
        d.polygon([(X(-0.34), Y(1.52)), (X(0.34), Y(1.52)), (X(0.12), Y(0.55)), (X(-0.12), Y(0.55))], fill=shirt)
        d.polygon([(X(-0.34), Y(1.52)), (X(-0.12), Y(0.55)), (X(-0.30), Y(1.05)), (X(-0.50), Y(1.38))], fill=_hx(colors['lapel']))
        d.polygon([(X(0.34), Y(1.52)), (X(0.12), Y(0.55)), (X(0.30), Y(1.05)), (X(0.50), Y(1.38))], fill=_hx(colors['lapel']))
        d.polygon([(X(-0.07), Y(1.46)), (X(0.07), Y(1.46)), (X(0.04), Y(1.36)), (X(-0.04), Y(1.36))], fill=_hx(colors['tie']))
        d.polygon([(X(-0.04), Y(1.36)), (X(0.04), Y(1.36)), (X(0.09), Y(0.70)), (X(0), Y(0.58)), (X(-0.09), Y(0.70))], fill=_hx(colors['tie']))
        for z in (0.40, 0.22):
            _ell(d, X(0.0), Y(z), 0.028 * u, 0.028 * u, _hx('#2B2F37'))
        d.line([(X(-0.20), Y(1.48)), (X(0.30), Y(0.85))], fill=_hx(colors['lanyard']), width=int(0.03 * u))
        d.rounded_rectangle([X(0.24), Y(0.88), X(0.52), Y(0.52)], radius=0.02 * u, fill=_hx('#F4F6FA'))
        d.rectangle([X(0.24), Y(0.88), X(0.52), Y(0.80)], fill=_hx(colors['lanyard']))
        d.rectangle([X(0.29), Y(0.75), X(0.36), Y(0.64)], fill=_hx('#9AA1AE'))
    elif kind == 'sweater':
        for z0 in (0.95, 1.10):
            d.rectangle([X(-1), Y(z0 + 0.07), X(1), Y(z0)], fill=_hx(colors['stripe']))
        for i in range(-12, 13):
            x = X(i * 0.08)
            for z in [0.2 + 0.11 * k for k in range(7)]:
                d.arc([x - 0.03 * u, Y(z) - 0.03 * u, x + 0.03 * u, Y(z) + 0.03 * u], 200, 340, fill=_hx(colors['knit'], 110), width=int(0.008 * u))
        d.chord([X(-0.30), Y(1.52) - 0.2 * u, X(0.30), Y(1.52) + 0.2 * u], 0, 180, fill=_hx(colors['skin']))
        d.arc([X(-0.32), Y(1.52) - 0.24 * u, X(0.32), Y(1.52) + 0.24 * u], 0, 180, fill=_hx(colors['stripe']), width=int(0.05 * u))
        d.rectangle([X(-1), Y(0.1), X(1), Y(0)], fill=_hx(colors['knit'], 120))
    img = img.resize((TORSO_W, TORSO_H), Image.LANCZOS)
    img.save(path)
    return path


# ---------------------------------------------------------------- screens
def _font(p, size):
    return ImageFont.truetype(p, int(size))


def resenha_call_ui(path, members, speaking=(0,), share=True, w=1600, h=1000, logo=None):
    """Provisional representation of a Resenha voice call (participants + speaking ring + screen share tile).
    Built only from features the client listed: voice, screen sharing, communities, channels.
    Must be replaced by real app screenshots before final delivery (see docs/PENDENCIAS.md)."""
    from .core import BRAND
    C = BRAND['colors']
    img = Image.new('RGB', (w, h), _hx(C['bg_primary'])[:3])
    d = ImageDraw.Draw(img)
    # community rail
    d.rectangle([0, 0, 92, h], fill=_hx('#08090C')[:3])
    if logo is not None:
        lg = logo.resize((60, 60), Image.LANCZOS)
        img.paste(lg, (16, 22), lg)
    for i in range(4):
        _ell(d, 46, 130 + i * 78, 28, 28, _hx(C['surface_max'])[:3])
    # channel column
    d.rectangle([92, 0, 380, h], fill=_hx(C['bg_secondary'])[:3])
    d.text((118, 34), 'A Tropa', font=_font(FONT_B, 30), fill=_hx(C['text_primary'])[:3])
    d.text((118, 100), '#  geral', font=_font(FONT_M, 24), fill=_hx(C['text_secondary'])[:3])
    d.rounded_rectangle([106, 146, 366, 190], radius=10, fill=_hx(C['surface_max'])[:3])
    # speaker glyph + voice channel name
    d.polygon([(122, 162), (130, 162), (140, 153), (140, 183), (130, 174), (122, 174)], fill=_hx(C['text_primary'])[:3])
    d.arc([136, 156, 152, 180], 300, 60, fill=_hx(C['text_primary'])[:3], width=3)
    d.text((162, 154), 'resenha', font=_font(FONT_SB, 24), fill=_hx(C['text_primary'])[:3])
    for i, (name, col) in enumerate(members):
        y = 210 + i * 46
        _ell(d, 140, y + 14, 15, 15, _hx(col)[:3])
        if i in speaking:
            d.ellipse([122, y - 4, 158, y + 32], outline=_hx(C['green_primary'])[:3], width=4)
        d.text((168, y), name, font=_font(FONT_M, 23), fill=_hx(C['text_primary'] if i in speaking else C['text_secondary'])[:3])
    # main stage: participant tiles
    x0, y0 = 410, 40
    tiles = members[:]
    cols = 3
    tw, th = (w - x0 - 30 - (cols - 1) * 18) // cols, 250
    order = list(range(len(tiles)))
    if share:
        sw, sh = w - x0 - 30, 430
        d.rounded_rectangle([x0, y0, x0 + sw, y0 + sh], radius=18, fill=_hx('#10141A')[:3])
        _game_scene(img, (x0 + 14, y0 + 14, x0 + sw - 14, y0 + sh - 14))
        d.rounded_rectangle([x0 + 22, y0 + sh - 58, x0 + 300, y0 + sh - 20], radius=10, fill=_hx('#000000')[:3])
        d.text((x0 + 38, y0 + sh - 52), f'{members[0][0]} · tela', font=_font(FONT_SB, 22), fill=_hx(C['text_primary'])[:3])
        y0 += sh + 22
        th = (h - y0 - 30 - 18) // 2
        cols = 3
        tw = (w - x0 - 30 - (cols - 1) * 18) // cols
    for k, i in enumerate(order):
        name, col = tiles[i]
        cx_ = x0 + (k % cols) * (tw + 18); cy_ = y0 + (k // cols) * (th + 18)
        if cy_ + th > h - 10:
            break
        d.rounded_rectangle([cx_, cy_, cx_ + tw, cy_ + th], radius=16, fill=_hx(C['surface'])[:3],
                            outline=_hx(C['green_primary'])[:3] if i in speaking else None, width=6 if i in speaking else 0)
        rr = min(tw, th) * 0.26
        _ell(d, cx_ + tw / 2, cy_ + th / 2 - 10, rr, rr, _hx(col)[:3])
        d.text((cx_ + 16, cy_ + th - 40), name, font=_font(FONT_SB, 22), fill=_hx(C['text_primary'])[:3])
    img.save(path)
    return path


def _game_scene(img, box):
    """Original 'game' image: a top-down five-a-side football match (used as the shared screen)."""
    x0, y0, x1, y1 = box
    d = ImageDraw.Draw(img)
    d.rectangle(box, fill=(46, 120, 70))
    for i in range(8):
        if i % 2 == 0:
            d.rectangle([x0 + (x1 - x0) * i / 8, y0, x0 + (x1 - x0) * (i + 1) / 8, y1], fill=(52, 132, 77))
    lw = 4
    d.rectangle([x0 + 20, y0 + 20, x1 - 20, y1 - 20], outline=(230, 240, 230), width=lw)
    mx = (x0 + x1) / 2; my = (y0 + y1) / 2
    d.line([(mx, y0 + 20), (mx, y1 - 20)], fill=(230, 240, 230), width=lw)
    d.ellipse([mx - 60, my - 60, mx + 60, my + 60], outline=(230, 240, 230), width=lw)
    for side in (-1, 1):
        gx = x0 + 20 if side < 0 else x1 - 20
        d.rectangle([min(gx, gx - side * 90), my - 90, max(gx, gx - side * 90), my + 90], outline=(230, 240, 230), width=lw)
    import random
    r = random.Random(3)
    for i in range(10):
        col = (255, 210, 60) if i < 5 else (70, 140, 255)
        px = r.uniform(x0 + 60, x1 - 60); py = r.uniform(y0 + 50, y1 - 50)
        d.ellipse([px - 13, py - 13, px + 13, py + 13], fill=col, outline=(20, 20, 20), width=3)
    d.ellipse([mx + 70, my - 20, mx + 86, my - 4], fill=(255, 255, 255), outline=(20, 20, 20), width=2)
    d.rounded_rectangle([mx - 90, y0 + 4, mx + 90, y0 + 50], radius=8, fill=(12, 14, 18))
    d.text((mx, y0 + 27), '2  x  2', font=_font(FONT_EB, 30), anchor='mm', fill=(240, 240, 240))


def game_screen(path, w=1600, h=1000):
    img = Image.new('RGB', (w, h), (10, 12, 16))
    _game_scene(img, (0, 0, w, h))
    img.save(path)
    return path


def office_screen(path, w=1600, h=1000):
    img = Image.new('RGB', (w, h), (232, 235, 240)); d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 70], fill=(60, 78, 110))
    for i in range(14):
        y = 110 + i * 60
        d.rectangle([40, y, w - 40, y + 40], fill=(250, 251, 253) if i % 2 else (240, 242, 246))
        for k in range(6):
            d.rectangle([60 + k * 250, y + 12, 60 + k * 250 + 160 - (i * 13 + k * 31) % 90, y + 26], fill=(150, 160, 175))
    img.save(path); return path


def poster(path, kind, w=600, h=840):
    img = Image.new('RGB', (w, h)); d = ImageDraw.Draw(img)
    if kind == 'planet':
        for y in range(h):
            t = y / h
            d.line([(0, y), (w, y)], fill=(int(20 + 40 * t), int(18 + 20 * t), int(48 + 50 * t)))
        _ell(d, w * 0.5, h * 0.45, w * 0.3, w * 0.3, (255, 150, 90))
        d.ellipse([w * 0.08, h * 0.41, w * 0.92, h * 0.49], outline=(255, 220, 170), width=10)
        f = _font(FONT_EB, 70); d.text((w / 2, h * 0.82), 'ORBITA', font=f, anchor='mm', fill=(255, 230, 200))
    elif kind == 'arcade':
        d.rectangle([0, 0, w, h], fill=(250, 196, 64))
        for i in range(6):
            d.rectangle([0, h * 0.55 + i * 40, w, h * 0.55 + i * 40 + 18], fill=(230, 80, 60))
        _ell(d, w / 2, h * 0.32, w * 0.24, w * 0.24, (30, 30, 40))
        f = _font(FONT_EB, 64); d.text((w / 2, h * 0.9), 'PIXEL CUP', font=f, anchor='mm', fill=(30, 30, 40))
    img.save(path); return path


def sky(path, mode='night', w=600, h=600):
    img = Image.new('RGB', (w, h)); d = ImageDraw.Draw(img)
    stops = {'night': [(8, 12, 30), (22, 32, 66)], 'dawn': [(255, 168, 96), (120, 150, 210)],
             'day': [(150, 200, 255), (220, 236, 255)], 'dusk': [(40, 50, 90), (90, 70, 110)]}[mode]
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=tuple(int(stops[1][i] * (1 - t) + stops[0][i] * t) if mode != 'night' else int(stops[0][i] * (1 - t) + stops[1][i] * t) for i in range(3)))
    if mode == 'night':
        import random
        r = random.Random(5)
        for i in range(70):
            x, y = r.uniform(0, w), r.uniform(0, h * 0.8); s = r.uniform(1, 3)
            _ell(d, x, y, s, s, (230, 235, 255))
        _ell(d, w * 0.72, h * 0.26, 46, 46, (240, 240, 225))
        _ell(d, w * 0.75, h * 0.24, 42, 42, tuple(int(c) for c in (14, 20, 46)))
    if mode == 'dawn':
        import random
        skyline = random.Random(38)
        for layer, color in ((.78,(190,133,114)),(.90,(108,93,111))):
            x = -10
            while x < w:
                width = skyline.randint(22,64)
                roof = int(h*layer) - skyline.randint(15,78)
                d.rectangle((x,roof,x+width,h), fill=color)
                x += width + skyline.randint(1,9)
    img.save(path); return path


# ---------------------------------------------------------------- personality textures (Phase 04)
def poster_circuit(path, w=600, h=840):
    """Léo: dark poster, green geometric 'connection' lines (original art, no logo)."""
    img = Image.new('RGB', (w, h), (11, 13, 17)); d = ImageDraw.Draw(img)
    import random
    r = random.Random(8)
    nodes = [(r.uniform(60, w - 60), r.uniform(80, h - 200)) for _ in range(16)]
    for i, a in enumerate(nodes):
        for b in nodes[i + 1:i + 3]:
            d.line([a, (b[0], a[1]), b], fill=(61, 220, 151), width=5)
    for p in nodes:
        _ell(d, p[0], p[1], 12, 12, (61, 220, 151))
        _ell(d, p[0], p[1], 5, 5, (11, 13, 17))
    f = _font(FONT_EB, 76); d.text((w / 2, h - 110), 'GG', font=f, anchor='mm', fill=(230, 232, 238))
    img.save(path); return path


def whiteboard_img(path, w=900, h=570):
    img = Image.new('RGB', (w, h), (246, 248, 250)); d = ImageDraw.Draw(img)
    pts = [(80, 430), (220, 360), (330, 390), (470, 250), (600, 280), (760, 140)]
    d.line(pts, fill=(47, 111, 224), width=9, joint='curve')
    for x, y in pts:
        _ell(d, x, y, 10, 10, (47, 111, 224))
    for i in range(4):
        d.rectangle([90 + i * 70, 470 - (i + 2) * 22, 130 + i * 70, 500], fill=(200, 85, 61))
    f = _font(FONT_B, 44); d.text((60, 40), 'Q3  metas', font=f, fill=(43, 47, 55))
    for i in range(3):
        d.line([(560, 360 + i * 50), (840, 360 + i * 50)], fill=(120, 126, 138), width=6)
    img.save(path); return path


def jersey_frame_img(path, w=600, h=500):
    img = Image.new('RGB', (w, h), (19, 40, 92)); d = ImageDraw.Draw(img)
    d.polygon([(150, 60), (450, 60), (520, 150), (450, 190), (450, 460), (150, 460), (150, 190), (80, 150)], fill=(47, 111, 224))
    for k in range(-4, 6):
        x0 = 150 + k * 60
        d.polygon([(x0, 460), (x0 + 22, 460), (x0 + 22 + 200, 60), (x0 + 200, 60)], fill=(80, 135, 230))
    d.rectangle([0, 0, 150, h], fill=(19, 40, 92)); d.rectangle([450, 190, w, h], fill=(19, 40, 92))
    d.polygon([(250, 60), (350, 60), (300, 120)], fill=(19, 40, 92))
    f = _font(FONT_EB, 170); d.text((300, 320), '10', font=f, anchor='mm', fill=(244, 246, 250), stroke_width=8, stroke_fill=(19, 40, 92))
    img.save(path); return path
