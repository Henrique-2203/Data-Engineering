"""Concept 01 — Léo in his gamer room (Scene 01 end / Scene 02 start). Night, game on screen, warm lamp, green accents."""
from common import *
from rbc import rooms, characters as C
from rbc.core import set_collection, collection
import overlay

a = args('concept_01_protagonista_quarto')
start(a)
isl = rooms.build_island('leo', variant='gamer', screen='game', sky='night', extra={'hour': 2.6})
set_collection(collection('Cast'))
leo = C.Character('leo')
leo.place((-3.2, 1.5, 0.4), -90).pose('sit', 'type', extra={'head': (-6, 0, 14), 'spine': (-4, 0, 6), 'shoulder_R': (-58, 8, 0), 'elbow_R': (-45, 0, 0)})
leo.expr('grin')
leo.j['root'].parent = isl['root']
set_collection(collection('Lights'))
W.area('key', (-4, -12, 12), (-3, 1.5, 4), 6, 6000, '#FFE3C4')
W.area('rimG', (4, 8, 9), (-3, 1.5, 4.8), 4, 2400, '#3DDC97')
W.area('fill', (10, -5, 4), (-2, 1, 3), 8, 1600, '#9FB4D8')
W.area('top', (0, 0, 16), (0, 0, 0), 10, 2500, '#C9D6F0')
W.camera(loc=(-6.9, -3.1, 5.7), target=(-2.2, 1.9, 3.7), lens=23, fstop=11, focus=5.1)
void_bricks(80, center=(0, 0, 0), min_dist=16, seed=4)
W.dust(90, ((-10, 10), (-8, 8), (0, 12)), strength=1.2, size=0.025)
finish(a, post=lambda raw, out: overlay.compose(raw, out, 'p02', frame_label='01'))
