"""Concept 02 — the five friends, rooms connected by green bridges; dawn breaks behind the windows (S02)."""
from universe import *
import overlay

a = args('concept_02_amigos_conectados')
start(a, bloom=0.3)
u = build('together', sky='dawn')
set_collection(collection('Props'))
P.big_clock('bigclock', None, tuple(CENTER + Vector((0, 6, 19))), hour=5.7, size=6.5, rot=(6, 0, 0))
dawn_glow(1.0)
universe_lights('dawn')
CAM = Vector((6, -70, 24))
W.camera(loc=tuple(CAM), target=(0, 2, 4.5), lens=29, fstop=11, focus=40)
bpy.context.scene.view_settings.exposure = 0.8
void_bricks(120, center=tuple(CENTER), spread=(110, 120, 80), min_dist=45, seed=21)
W.dust(200, ((-40, 40), (-30, 40), (-40, 40)), strength=1.0, size=0.06)
finish(a, post=lambda raw, out: overlay.compose(raw, out, 'p04'))
