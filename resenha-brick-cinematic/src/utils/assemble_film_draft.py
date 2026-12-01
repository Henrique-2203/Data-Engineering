"""Assemble the complete 47s workprint from global frame ranges.
Supports the legacy end card and the rendered Resenha symbol.
"""
import argparse, json, shutil, sys, subprocess
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'tools/windows/pydeps'))
sys.path.insert(0, str(ROOT/'blender/scenes'))
sys.path.insert(0, str(Path(__file__).parent))
from PIL import Image
import overlay, sfx

RANGES = [('S01',1,180),('S02',181,459),('S03',460,783),
          ('S04',784,969),('S05',970,1098),('S06',1099,1191)]
FPS=30
TOTAL=1410

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('run',type=Path)
    ap.add_argument('--validate-only', action='store_true')
    ap.add_argument('--profile', choices=('film_draft','final'), default='film_draft')
    ap.add_argument('--narration', type=Path, help='UTF-8 narration JSON with file, film_offset_s and phrases')
    ap.add_argument('--signature-frames', type=Path,
                    help='Directory with rendered s07 frames 1192 through 1331')
    a=ap.parse_args()
    settings = json.loads((ROOT/'src/config/render.json').read_text(encoding='utf-8'))
    size = tuple(settings['profiles'][a.profile]['resolution'])
    run=a.run.resolve()
    comp=run/'comp'
    comp.mkdir(parents=True,exist_ok=True)
    narr = json.loads(a.narration.read_text(encoding='utf-8')) if a.narration else overlay.NARR
    off = narr['film_offset_s']
    voice = (a.narration.resolve().parent if a.narration else ROOT)/narr['file']
    if not voice.is_file():
        raise FileNotFoundError(voice)
    lead, linger = (0, 0) if a.narration else (.08, .2)
    events=[]
    for sid,start,end in RANGES:
        folder=run/sid
        meta=json.loads((folder/'shot.json').read_text(encoding='utf-8'))
        if meta['fps']!=FPS or tuple(meta['resolution'])!=size:
            raise ValueError(f'{sid}: incorrect render settings')
        for event in meta['events']:
            if (start-1)/FPS<=event[0]<end/FPS:
                events.append(event)
        frames = range(start, end+1)
        if a.validate_only:
            frames = sorted(int(path.stem.removeprefix('frame_'))
                            for path in (folder/'raw').glob('frame_*.png'))
        for n in frames:
            path=folder/'raw'/f'frame_{n:04d}.png'
            with Image.open(path) as im:
                pic=im.convert('RGBA').resize((1080,1920),Image.Resampling.LANCZOS)
            t=(n-1)/FPS
            for phrase in narr['phrases']:
                if phrase['start']+off-lead<=t<phrase['end']+off+linger:
                    overlay.subtitle(pic,phrase['text'],phrase.get('highlight',[]))
                    break
            pic.resize(size,Image.Resampling.LANCZOS).convert('RGB').save(comp/f'frame_{n:04d}.png')
        print(f'COMPOSED {sid}',flush=True)
    if a.signature_frames:
        names = [f'frame_{n:04d}.png' for n in range(1192, 1332)]
        for name in names:
            with Image.open(a.signature_frames/name) as frame:
                if frame.size != size:
                    raise ValueError(f'{name}: assinatura deve ter resolução {size}')
                frame.verify()
        if a.validate_only:
            shutil.copyfile(a.signature_frames/names[-1], comp/'end_card.png')
            return
        for n in range(1192, TOTAL + 1):
            source = a.signature_frames/f'frame_{min(n,1331):04d}.png'
            shutil.copyfile(source, comp/f'frame_{n:04d}.png')
    else:
        pic=Image.new('RGBA',(1080,1920),'#0B0D11')
        overlay.text_block(pic,['Resenha' if a.profile == 'final' else 'Resenha BR'],660,size=112,color='#3DDC97',shadow=False)
        overlay.text_block(pic,['Sua tropa. Seu lugar.','Suas histórias.'],850,size=62,shadow=False)
        overlay.text_block(pic,['Manda pra tropa.','resenhabr.com.br'],1120,size=51,shadow=False)
        if a.profile == 'film_draft':
            overlay.text_block(pic,['PRÉVIA — ASSINATURA PROVISÓRIA'],300,size=29,shadow=False)
        pic=pic.resize(size,Image.Resampling.LANCZOS).convert('RGBA')
        if a.validate_only:
            pic.save(comp/'end_card.png')
            return
        for n in range(1192,TOTAL+1):
            card = pic.copy()
            if a.narration:
                t = (n-1)/FPS
                for phrase in narr['phrases']:
                    if phrase['start']+off <= t < phrase['end']+off:
                        overlay.subtitle(card,phrase['text'],phrase.get('highlight',[]),y_center=1580)
                        break
            card.convert('RGB').save(comp/f'frame_{n:04d}.png')
    fx=run/'sfx.wav'
    sfx.mix(events,TOTAL/FPS,str(fx))
    ms=round(off*1000)
    filt=(f'[2:a]adelay={ms}:all=1,aresample=48000,pan=stereo|c0=c0|c1=c0[vo];'
          '[1:a]volume=0.9[fx];[vo][fx]amix=inputs=2:duration=longest:normalize=0,'
          'atrim=0:47,loudnorm=I=-14:TP=-1.5:LRA=11[aud]')
    out=run/('RESENHA_BR_FINAL.mp4' if a.profile == 'final' else 'PREVIA_COMPLETA.mp4')
    subprocess.run(['ffmpeg','-y','-loglevel','error','-framerate','30','-start_number','1',
                    '-i',str(comp/'frame_%04d.png'),'-i',str(fx),'-i',str(voice),
                    '-filter_complex',filt,'-map','0:v','-map','[aud]',
                    '-frames:v',str(TOTAL),'-c:v','libx264','-preset','fast','-crf','19',
                    '-pix_fmt','yuv420p','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
                    '-c:a','aac','-b:a','192k','-ar','48000','-movflags','+faststart','-t','47',str(out)],check=True)
    print('WORKPRINT',out)

if __name__=='__main__':
    main()
