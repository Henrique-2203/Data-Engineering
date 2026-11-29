"""Contact sheet of the five rooms (Phase 04 personality pass). One still per room, same camera and light."""
import sys, os
from common import *
from rbc import rooms, characters as C
from PIL import Image, ImageDraw, ImageFont
import overlay
OUT = os.path.join(ROOT, 'renders', 'previews', 'quartos_personalidade.png')
keys = ['leo', 'tavinho', 'rafa', 'dudu', 'biel']
pose = {'leo': (['sit', 'type'], 'grin'), 'tavinho': (['sit', 'gesture'], 'laugh'), 'rafa': (['sit', 'cheer'], 'shout'),
        'dudu': (['sit', 'type'], 'smile'), 'biel': (['sit', 'think'], 'grin')}
tiles = []
for k in keys:
    core.reset_scene()
    W.setup_render(samples=int(os.environ.get('S', 24)), res=(720, 900))
    W.world_gradient('#0B0D11', '#141A24', '#0E2A1F', 1.0, 0.5)
    W.compositor(bloom=0.3, threshold=1.6, vignette=0.25)
    isl = rooms.build_island(k, variant='gamer', screen='game', sky='night', underside=False)
    set_collection(collection('Cast'))
    c = C.Character(k); c.place((-3.2, 1.5, 0.4), -90).pose(*pose[k][0]).expr(pose[k][1])
    set_collection(collection('Lights'))
    W.area('key', (8, -14, 14), (-1, 1, 3), 7, 9000, '#FFE3C4')
    W.area('fill', (12, -2, 5), (-1, 1, 3), 8, 2000, '#9FB4D8')
    W.area('rim', (-4, 10, 12), (-3, 1.5, 4.5), 5, 2500, '#3DDC97' if k == 'leo' else '#C9D6F0')
    W.camera(loc=(13.5, -16.5, 12.5), target=(-0.6, 1.2, 2.8), lens=33, fstop=None)
    p = f'/tmp/room_{k}.png'
    bpy.context.scene.render.filepath = p
    bpy.ops.render.render(write_still=True)
    tiles.append(Image.open(p).convert('RGB'))
sheet = Image.new('RGB', (720 * 5 + 40, 900 + 90), overlay._hx('#0B0D11')[:3])
d = ImageDraw.Draw(sheet); f = ImageFont.truetype(overlay.F_XB, 40); fs = ImageFont.truetype(overlay.F_MD, 26)
for i, (k, t) in enumerate(zip(keys, tiles)):
    sheet.paste(t, (i * 730, 0))
    d.text((i * 730 + 30, 920), C.CAST[k]['nickname'], font=f, fill=overlay._hx(overlay.COL['green_primary'] if k == 'leo' else overlay.COL['text_primary']))
    d.text((i * 730 + 200, 934), C.CAST[k]['role'], font=fs, fill=overlay._hx(overlay.COL['text_secondary']))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
sheet.save(OUT); print('WROTE', OUT)
