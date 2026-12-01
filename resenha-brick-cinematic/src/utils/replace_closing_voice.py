"""Replace the closing narration in a finished Resenha MP4 without encoding video."""
import argparse
import json
from pathlib import Path
import subprocess


def metadata(path):
    info = subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_format', '-of', 'json', str(path),
    ])
    return float(json.loads(info)['format']['duration'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('voice', type=Path, help='Replacement voiceover, with silence trimmed')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.resolve() in (args.video.resolve(), args.voice.resolve()):
        parser.error('Choose a separate output file.')
    duration = metadata(args.video)
    if abs(duration - 47) > .05:
        parser.error('Expected the 47-second animated-logo master.')
    # Keep the existing spoken "Resenha." and replace the taglines that follow.
    cut = 41.0
    start = 41.12
    if metadata(args.voice) > 45.7 - start:
        parser.error('The new line must fit in 4.58 seconds, including any pauses.')
    audio = (
        f'[0:a]atrim=end={cut},afade=t=out:st=40.988:d=0.012[body];'
        '[1:a]aresample=48000,aformat=channel_layouts=stereo,'
        'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,'
        f'adelay={round(start*1000)}:all=1[line];'
        '[body][line]amix=inputs=2:duration=longest:normalize=0,'
        'apad,atrim=end=47[audio]'
    )
    subprocess.run([
        'ffmpeg', '-n', '-v', 'error', '-i', str(args.video), '-i', str(args.voice),
        '-filter_complex', audio, '-map', '0:v:0', '-map', '[audio]', '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', str(args.output),
    ], check=True)


if __name__ == '__main__':
    main()
