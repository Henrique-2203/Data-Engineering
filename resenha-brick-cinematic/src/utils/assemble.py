"""Assemble a rendered shot: subtitles over each frame, SFX + original narration mix, H.264/AAC MP4 (Rec.709).

  /opt/bpyenv/bin/python src/utils/assemble.py renders/preview/s01_opening [--out file.mp4]
Narration: assets/audio/narration_original.mp3, unchanged, delayed by narration.json film_offset_s.
"""
import os, sys, json, argparse, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
_PYDEPS = os.path.join(ROOT, 'tools', 'windows', 'pydeps')
if os.path.isdir(_PYDEPS):
    sys.path.insert(0, _PYDEPS)   # Pillow installed locally by tools/windows/run_local_test.ps1
sys.path.insert(0, os.path.join(ROOT, 'blender', 'scenes')); sys.path.insert(0, HERE)
from PIL import Image
import overlay, sfx
ap = argparse.ArgumentParser(); ap.add_argument('shotdir'); ap.add_argument('--out', default=None); ap.add_argument('--no-subs', action='store_true')
ap.add_argument('--stills', action='store_true', help='only composite subtitles onto the rendered frames (no video)')
a = ap.parse_args()
meta = json.load(open(os.path.join(a.shotdir, 'shot.json')))
NARR = overlay.NARR
off = NARR['film_offset_s']
fps = meta['fps']
raw = os.path.join(a.shotdir, 'raw'); comp = os.path.join(a.shotdir, 'comp'); os.makedirs(comp, exist_ok=True)
subs = []
for pid in meta.get('subtitles', []):
    p = overlay.phrase(pid)
    subs.append((p['start'] + off - 0.08, p['end'] + off + 0.25, p))
frames = sorted(f for f in os.listdir(raw) if f.startswith('frame_'))
W, H = meta['resolution']
k = W / 1080.0
for fn in frames:
    n = int(fn[6:10]); t = (n - 1) / fps
    img = Image.open(os.path.join(raw, fn)).convert('RGBA')
    big = img.resize((1080, 1920), Image.LANCZOS) if W != 1080 else img   # subtitles drawn at delivery resolution
    if not a.no_subs:
        for t0, t1, p in subs:
            if t0 <= t < t1:
                overlay.subtitle(big, p['text'], p.get('highlight', []))
    if W != 1080:
        big = big.resize((W, H), Image.LANCZOS)   # deliver at the profile's resolution
    big.convert('RGB').save(os.path.join(comp, fn))
if a.stills:
    print('STILLS', comp); sys.exit(0)
# audio: SFX layer + narration layer (works for excerpts: frames may start anywhere in the shot)
n0 = int(frames[0][6:10]); t0 = (n0 - 1) / fps
dur = len(frames) / fps
sfx_wav = os.path.join(a.shotdir, 'sfx.wav')
sfx.mix([(e[0] - t0, *e[1:]) for e in meta['events'] if e[0] - t0 >= 0], dur, sfx_wav)
delay_ms = int(round((off - t0) * 1000))
vo_in = f"adelay={delay_ms}|{delay_ms}" if delay_ms >= 0 else f"atrim=start={-delay_ms / 1000:.3f},asetpts=PTS-STARTPTS"
narr = os.path.join(ROOT, NARR['file'])
out = a.out or os.path.join(a.shotdir, f"{meta['shot']}_{meta['profile']}.mp4")
cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(fps), '-start_number', str(n0), '-i', os.path.join(comp, 'frame_%04d.png'),
       '-i', sfx_wav, '-i', narr,
       '-filter_complex', f"[2:a]{vo_in},aresample=48000,pan=stereo|c0=c0|c1=c0,volume=1.0[vo];"
                          f"[1:a]volume=0.9[fx];[vo][fx]amix=inputs=2:duration=first:normalize=0,atrim=0:{dur:.3f},loudnorm=I=-14:TP=-1.5:LRA=11[aud]",
       '-map', '0:v', '-map', '[aud]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p',
       '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
       '-vf', 'scale=in_range=full:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
       '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', f'{dur:.3f}', out]
subprocess.run(cmd, check=True)
print('MP4', out)
