"""2D overlay pass (subtitles, slogans, end card) on top of the 3D render. Same code is used for the film.
Brand typography: system font stack; film uses Inter (deterministic). Respects Instagram Reels safe areas."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'src', 'utils'))
CFG = lambda n: json.load(open(os.path.join(ROOT, 'src', 'config', n)))
BRAND, NARR, RENDER = CFG('brand.json'), CFG('narration.json'), CFG('render.json')
COL = BRAND['colors']
F_BOLD = '/usr/share/fonts/opentype/inter/Inter-Bold.otf'
F_XB = '/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf'
F_SB = '/usr/share/fonts/opentype/inter/Inter-SemiBold.otf'
F_MD = '/usr/share/fonts/opentype/inter/Inter-Medium.otf'


def _hx(h, a=255):
    h = h.lstrip('#'); return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def phrase(pid):
    return next(p for p in NARR['phrases'] if p['id'] == pid)


def _tokens(text, highlights):
    """Words (split on spaces) as lists of (chars, highlighted) runs, so punctuation stays glued to its word."""
    mask = [False] * len(text)
    for h in highlights:
        j = text.find(h)
        if j >= 0:
            for k in range(j, j + len(h)):
                mask[k] = True
    words, cur = [], []
    for ch, m in zip(text, mask):
        if ch == ' ':
            if cur: words.append(cur); cur = []
            continue
        if cur and cur[-1][1] == m:
            cur[-1] = (cur[-1][0] + ch, m)
        else:
            cur.append((ch, m))
    if cur: words.append(cur)
    return words


def subtitle(img, text, highlights=(), size=58, y_center=None, max_w=None):
    W, H = img.size
    sa = RENDER['instagram_safe_area_px']
    max_w = max_w or (W - sa['left'] - sa['right'] - 60)
    y_center = y_center or (H - sa['bottom'] - 130)
    cx = (sa['left'] + W - sa['right']) / 2
    font = ImageFont.truetype(F_BOLD, size)
    toks = _tokens(text, highlights)
    space = font.getlength(' ')
    lines, cur, cw = [], [], 0
    for runs in toks:
        wl = sum(font.getlength(t) for t, _ in runs)
        if cur and cw + space + wl > max_w:
            lines.append((cur, cw)); cur, cw = [], 0
        cw += (space if cur else 0) + wl; cur.append((runs, wl))
    if cur:
        lines.append((cur, cw))
    lh = size * 1.22
    top = y_center - lh * len(lines) / 2
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    shadow = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d, ds = ImageDraw.Draw(layer), ImageDraw.Draw(shadow)
    for li, (ws, lw) in enumerate(lines):
        x = cx - lw / 2; y = top + li * lh
        for (runs, wl) in ws:
            for t, h in runs:
                col = _hx(COL['green_primary']) if h else _hx(COL['text_primary'])
                d.text((x, y), t, font=font, fill=col)
                ds.text((x, y + 3), t, font=font, fill=(0, 0, 0, 230))
                x += font.getlength(t)
            x += space
    shadow = shadow.filter(ImageFilter.GaussianBlur(9))
    img.alpha_composite(shadow); img.alpha_composite(shadow); img.alpha_composite(layer)
    return img


def text_block(img, lines, y, size=64, font=F_XB, color=None, spacing=1.18, shadow=True):
    W = img.size[0]
    sa = RENDER['instagram_safe_area_px']
    cx = (sa['left'] + W - sa['right']) / 2
    f = ImageFont.truetype(font, size)
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    sh = Image.new('RGBA', img.size, (0, 0, 0, 0)); ds = ImageDraw.Draw(sh)
    for i, ln in enumerate(lines):
        segs = ln if isinstance(ln, list) else [(ln, color or COL['text_primary'])]
        tw = sum(f.getlength(t) for t, _ in segs)
        x = cx - tw / 2
        for t, c in segs:
            d.text((x, y + i * size * spacing), t, font=f, fill=_hx(c))
            ds.text((x, y + i * size * spacing + 3), t, font=f, fill=(0, 0, 0, 220))
            x += f.getlength(t)
    if shadow:
        sh = sh.filter(ImageFilter.GaussianBlur(10)); img.alpha_composite(sh)
    img.alpha_composite(layer)
    return img


def compose(raw, out, pid=None, frame_label=None, extra=None):
    img = Image.open(raw).convert('RGBA')
    if img.size != tuple(RENDER['resolution']):
        img = img.resize(tuple(RENDER['resolution']), Image.LANCZOS)
    if extra:
        img = extra(img)
    if pid:
        p = phrase(pid)
        subtitle(img, p['text'], p.get('highlight', []))
    img.convert('RGB').save(out)
    try:
        os.remove(raw)
    except OSError:
        pass
