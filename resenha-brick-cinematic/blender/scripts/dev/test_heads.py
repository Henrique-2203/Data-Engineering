import sys, os, bpy; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from rbc import core, world as W, materials as M
from rbc.characters import Character
from rbc.bricks import rbox
core.reset_scene()
W.setup_render(samples=24, res=(1800, 700), pct=100)
W.world('#1A1D24', 1.0)
rbox('floor', (40, 20, 0.4), M.plastic('#272C37', 0.4), (0, 0, -0.4))
ids = ['leo', 'tavinho', 'rafa', 'dudu', 'biel']
for i, cid in enumerate(ids):
    c = Character(cid); c.place((-6 + i * 3, 0, 0), float(os.environ.get('ROT', 0)))
W.camera(loc=(0, -14, 6.2), target=(0, 0, 4.4), lens=40, fstop=None)
W.area('key', (-6, -10, 10), (0, 0, 4), 8, 1800, '#FFF2E0')
W.area('fill', (8, -8, 5), (0, 0, 4), 8, 700, '#DDE6FF')
W.area('rim', (0, 8, 9), (0, 0, 4), 8, 900, '#FFFFFF')
bpy.context.scene.render.filepath = sys.argv[-1]
bpy.ops.render.render(write_still=True)
