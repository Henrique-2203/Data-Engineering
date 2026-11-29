"""Concept 03 — 'a vida aconteceu': Dudu's gamer desk is re-assembled into an office desk, Biel's room into a
study; bridges shed pieces into the void; the other rooms go dark (S03)."""
from universe import *
import overlay

a = args('concept_03_vida_aconteceu')
start(a, bloom=0.25)
u = build('life', sky='day', frac=0.45,
          variants={'dudu': 'office', 'biel': 'study'}, outfits={'dudu': 'office'},
          lights={'tavinho': False, 'rafa': False, 'leo': False},
          actions={'dudu': (['sit', 'type'], 'tired', {'head': (8, 0, -10)}),
                   'biel': (['sit', 'think'], 'tired', {'head': (14, 0, 0)}),
                   'leo': (['sit', 'slump'], 'nostalgic', {}),
                   'tavinho': (['stand'], 'smile', {}), 'rafa': (['stand'], 'focused', {})},
          hide_chars=('tavinho', 'rafa'))
# the old gamer desk pieces swirl up and re-assemble (mid-transformation)
r = random.Random(3)
dp, _ = island_pos('dudu', 1.18)
set_collection(collection('FX'))
for i in range(46):
    t = i / 46
    ang = t * 5.5 + r.uniform(-0.3, 0.3)
    rad = 2.2 + 2.8 * (1 - t)
    p = dp + Vector((-4.5 + math.cos(ang) * rad * 0.6, 1.5 + math.sin(ang) * rad, 3.6 + t * 5.5 + r.uniform(-0.4, 0.4)))
    col = r.choice(['#1B1E24', '#15171C', '#3DDC97', '#E6E8EE', '#9AA1AE'])
    new_obj(f'swirl{i}', brick_mesh(r.choice([1, 2, 2, 4]), r.choice([1, 2]), r.choice([1, 1, 3])), M.plastic(col, 0.3), tuple(p),
            (r.uniform(0, 360), r.uniform(0, 360), r.uniform(0, 360)))
# calendar sheets flying past
from rbc import rooms as R
cal = R._calendar_img()
for i in range(5):
    P.calendar(f'calfly{i}', None, tuple(dp + Vector((-12 + i * 3.2, -8 - i * 2.0, 12 - i * 1.6))), r.uniform(-30, 30), cal).rotation_euler.x = math.radians(r.uniform(-25, 25))
universe_lights('day')
TG = dp + Vector((-2.5, 1.5, 5.0))
CAM = dp + Vector((13.0, -25.0, 12.0))
W.camera(loc=tuple(CAM), target=tuple(TG), lens=31, fstop=11, focus=(CAM - TG).length)
bpy.context.scene.view_settings.exposure = 0.5
void_bricks(100, center=tuple(CENTER), spread=(110, 120, 80), min_dist=45, seed=31)
W.dust(150, ((-40, 60), (-40, 40), (-30, 40)), strength=0.8, size=0.06)
finish(a, post=lambda raw, out: overlay.compose(raw, out, 'p08'))
