"""Concept 04 — Léo alone: headset on the desk, screen off, bridges gone, the others far away in the dark (S04)."""
from universe import *
import overlay

a = args('concept_04_protagonista_sozinho')
start(a, bloom=0.4, vignette=0.45)
u = build('apart', sky='night', variants={'dudu': 'office', 'biel': 'study'}, outfits={'leo': 'hoodie_nohs', 'dudu': 'office'},
          lights={k: False for k in LAYOUT},
          actions={'leo': (['sit', 'slump'], 'sad', {'head': (2, 0, 16), 'spine': (6, 0, 0)}),
                   'dudu': (['sit', 'type'], 'tired', {}), 'biel': (['sit', 'think'], 'tired', {}),
                   'tavinho': (['sit'], 'tired', {}), 'rafa': (['sit'], 'tired', {})})
lp, _ = island_pos('leo', 1.6)
isl = u['islands']['leo']['root']
P.headset_prop('leo_hs_desk', isl, (-5.3, 3.4, 3.15), (0, 0, 70))
universe_lights('cold')
set_collection(collection('Lights'))
# moonlight through the window + a faint cold rim on Léo
W.area('moonwin', tuple(lp + Vector((-1, 14, 9))), tuple(lp + Vector((-3, 1, 3))), 5, 9000, '#7F9CC8')
W.area('moonkey', tuple(lp + Vector((14, -16, 18))), tuple(lp + Vector((-2, 1, 3))), 8, 9000, '#8FA6D0')
bpy.context.scene.view_settings.exposure = 0.9
W.area('facefill', tuple(lp + Vector((-6.5, -2.0, 5.5))), tuple(lp + Vector((-3.2, 1.5, 4.8))), 1.5, 220, '#8FA6D0')
CAM = lp + Vector((-6.9, -4.0, 5.1))
T = lp + Vector((-2.8, 1.8, 3.6))
W.camera(loc=tuple(CAM), target=tuple(lp + Vector((-1.8, 2.4, 4.2))), lens=24, fstop=8, focus=(CAM - T).length)
void_bricks(90, center=tuple(CENTER), spread=(130, 140, 90), min_dist=50, seed=41, cols=('#151920', '#1D222B', '#272C37', '#272C37'))
W.dust(160, ((-50, 50), (-80, 40), (-30, 40)), strength=0.6, size=0.06)
finish(a, post=lambda raw, out: overlay.compose(raw, out, 'p10'))
