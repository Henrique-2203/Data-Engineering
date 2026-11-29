"""Character line-up sheet: the five Tropa figures side by side (1920x1080), studio lighting."""
import sys, os
from common import *
from rbc import characters as C
import overlay
from PIL import Image, ImageDraw, ImageFont

a = args('personagens_lineup')
core.reset_scene()
W.setup_render(samples=a.samples, res=(1920, 1080), pct=a.pct)
W.world('#0B0D11', 1.0)
W.compositor(bloom=0.2, threshold=2.0, vignette=0.3)
from rbc.bricks import brick_mesh
set_collection(collection('Stage'))
for i in range(5):
    for j in range(2):
        new_obj(f'stage{i}{j}', brick_mesh(8, 8, 1), M.plastic('#1D222B', 0.38), (-16 + i * 8, -4 + j * 8, -0.4))
for i in range(-3, 4):
    new_obj(f'back{i}', brick_mesh(8, 1, 3), M.plastic('#272C37' if i % 2 else '#222733', 0.38), (i * 8, 9.5, 0))
order = ['tavinho', 'rafa', 'leo', 'dudu', 'biel']
poses = {'leo': ('stand', {'shoulder_R': (-20, 40, 0), 'elbow_R': (-110, 0, 0), 'head': (0, 0, 0)}, 'grin'),
         'tavinho': ('gesture', {'head': (0, 0, 10)}, 'laugh'),
         'rafa': ('stand', {'shoulder_L': (-10, -150, 0), 'elbow_L': (-30, 0, 0)}, 'shout'),
         'dudu': ('stand', {'shoulder_R': (-30, 6, 0), 'elbow_R': (-90, 0, 0)}, 'smile'),
         'biel': ('stand', {'shoulder_L': (-25, -8, 0), 'elbow_L': (-80, 0, 0)}, 'grin')}
set_collection(collection('Cast'))
chars = {}
for i, cid in enumerate(order):
    c = C.Character(cid)
    p, ex, e = poses[cid]
    c.place(((i - 2) * 4.3, 0, 0), [16, 8, 0, -8, -16][i]).pose(p, extra=ex).expr(e)
    chars[cid] = c
from rbc import props as P
P.mug('dudu_mug', chars['dudu'].j['wrist_R'], (0, -0.1, -0.35))
P.controller('rafa_pad', chars['rafa'].j['wrist_R'], (0, -0.15, -0.3), 0)
W.area('key', (-10, -16, 16), (0, 0, 3), 10, 9000, '#FFF0DE')
W.area('fill', (14, -14, 6), (0, 0, 3), 10, 3200, '#BFD0F0')
W.area('rimG', (0, 14, 12), (0, 0, 4), 14, 5200, '#3DDC97')
W.area('top', (0, 0, 20), (0, 0, 0), 12, 2000, '#FFFFFF')
W.camera(loc=(0, -30, 6.2), target=(0, 0, 2.45), lens=54, fstop=11, focus=30)


def labels(img):
    d = ImageDraw.Draw(img)
    fn = ImageFont.truetype(overlay.F_XB, 40); fr = ImageFont.truetype(overlay.F_MD, 26)
    names = [C.CAST[c]['nickname'] for c in order]
    roles = [C.CAST[c]['role'] for c in order]
    W_ = img.size[0]
    for i in range(5):
        x = W_ / 2 + (i - 2) * 358
        d.text((x, 860), names[i], font=fn, anchor='mm', fill=overlay._hx(overlay.COL['green_primary'] if order[i] == 'leo' else overlay.COL['text_primary']))
        d.text((x, 905), roles[i], font=fr, anchor='mm', fill=overlay._hx(overlay.COL['text_secondary']))
    ft = ImageFont.truetype(overlay.F_XB, 34)
    d.text((70, 60), 'A TROPA', font=ft, fill=overlay._hx(overlay.COL['text_primary']))
    d.text((70, 104), 'Construindo Memórias · Resenha BR', font=fr, fill=overlay._hx(overlay.COL['text_secondary']))
    return img


def post(raw, out):
    img = Image.open(raw).convert('RGBA')
    labels(img).convert('RGB').save(out); os.remove(raw)


finish(a, post=post)
