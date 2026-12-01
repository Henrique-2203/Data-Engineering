"""Concept 05 — the notification brick flies out of Léo's room; behind it the bridge snaps back together, piece by
piece, and the next room lights up (S05, the film's biggest visual moment)."""
from universe import *
import overlay
from rbc import bridges as BR

a = args('concept_05_reconstrucao_pontes')
start(a, bloom=0.6)
S0 = 0.58
u = build('rebuild', sky='night', rebuild_pairs={('leo', 'dudu'): S0, ('tavinho', 'leo'): 0.95},
          variants={'biel': 'study'}, outfits={'dudu': 'office'},
          lights={'rafa': False, 'biel': False},
          actions={'leo': (['sit', 'type'], 'grin', {'head': (-6, 0, 30)}),
                   'dudu': (['stand'], 'surprised', {'shoulder_L': (-10, -160, 0), 'shoulder_R': (-10, 160, 0), 'elbow_L': (-40, 0, 0), 'elbow_R': (-40, 0, 0)}),
                   'tavinho': (['sit', 'cheer'], 'laugh', {}), 'rafa': (['sit'], 'smile', {}), 'biel': (['sit', 'think'], 'tired', {})})
path = u['bridges'][('leo', 'dudu')][2]
bp = BR.point_on(path, S0) + Vector((0, 0, 1.4))
tg = (BR.point_on(path, S0 + 0.02) - BR.point_on(path, S0)).normalized()
set_collection(collection('Hero'))
hero = new_obj('notif_brick', brick_mesh(2, 2, 3), M.glow_plastic('#3DDC97', 4.0, name='notif'), tuple(bp), (8, -12, math.degrees(math.atan2(tg.y, tg.x))))
L = W.point('notifL', tuple(bp + Vector((0, 0, 0.6))), 500, '#3DDC97', 0.6)
# comet trail of tiny studs
r = random.Random(7)
for i in range(40):
    s = S0 - 0.005 * i - r.uniform(0, 0.01)
    p = BR.point_on(path, max(0.0, s)) + Vector((r.uniform(-0.6, 0.6), r.uniform(-0.6, 0.6), 1.4 + r.uniform(-0.5, 0.5)))
    o = new_obj(f'trail{i}', brick_mesh(1, 1, 1), M.glow_plastic('#3DDC97', max(0.4, 3.5 - i * 0.08), name=f'trail{i // 5}'), tuple(p),
                (r.uniform(0, 360), r.uniform(0, 360), r.uniform(0, 360)))
    sc = max(0.25, 0.7 - i * 0.012); o.scale = (sc, sc, sc)
universe_lights('night')
dp = u['pos']['dudu']
side = Vector((tg.y, -tg.x, 0)).normalized()
CAM = bp + side * 15.0 - tg * 3.0 + Vector((0, 0, 6.5))
lp_ = u['pos']['leo']
W.camera(loc=tuple(CAM), target=tuple(bp + (lp_ - bp) * 0.12 + Vector((0, 0, 0.5))), lens=27, fstop=8.0, focus=(CAM - bp).length)
bpy.context.scene.view_settings.exposure = 0.6
void_bricks(110, center=tuple(CENTER), spread=(110, 120, 80), min_dist=40, seed=51)
W.dust(220, ((-40, 50), (-50, 40), (-20, 40)), strength=1.2, size=0.05)
finish(a, post=lambda raw, out: overlay.compose(raw, out, 'p12'))
