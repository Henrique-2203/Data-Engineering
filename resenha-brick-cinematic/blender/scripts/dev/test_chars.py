import sys, os; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from rbc import core, world as W, materials as M
from rbc.characters import Character
from rbc.bricks import brick
core.reset_scene()
W.setup_render(samples=24, res=(1600, 900), pct=50)
W.world('#0B0D11', 1.0)
floor = M.plastic('#272C37', 0.4)
from rbc.bricks import rbox
rbox('floor', (40, 20, 0.4), floor, (0, 0, -0.4))
ids = ['leo', 'tavinho', 'rafa', 'dudu', 'biel']
poses = ['stand', 'cheer', 'slam', 'gesture', 'stand']
for i, cid in enumerate(ids):
    c = Character(cid)
    c.place((-8 + i * 4, 0, 0), 0)
    c.pose(poses[i])
import math
W.camera(loc=(float(os.environ.get("CX",0)), float(os.environ.get("CY",-12)), 6.5), target=(float(os.environ.get("CX",0)), 0, 4.3), lens=float(os.environ.get("LENS",50)), fstop=None)
W.area('key', (-8, -10, 12), (0, 0, 2), 10, 2500, '#FFE6C8')
W.area('rim', (6, 10, 8), (0, 0, 3), 8, 1500, '#3DDC97')
W.area('fill', (12, -12, 4), (0, 0, 2), 8, 600, '#BFD4FF')
import bpy
bpy.context.scene.render.filepath = sys.argv[-1]
bpy.ops.render.render(write_still=True)
