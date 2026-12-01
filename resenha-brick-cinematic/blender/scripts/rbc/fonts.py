"""Portable font lookup (Linux container, Windows, macOS). Inter is vendored in assets/fonts (SIL OFL, see LICENSE-Inter.txt)."""
import os
_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_DIRS = [os.environ.get('RBC_FONT_DIR', ''), os.path.join(_ROOT, 'assets', 'fonts'), '/usr/share/fonts/opentype/inter',
         os.path.join(os.environ.get('WINDIR', 'C:\\Windows'), 'Fonts'), os.path.expanduser('~/Library/Fonts')]


def font(name):
    for d in _DIRS:
        p = os.path.join(d, name) if d else ''
        if p and os.path.exists(p):
            return p
    raise FileNotFoundError(f'{name} not found; put Inter .otf files in assets/fonts or set RBC_FONT_DIR')


BOLD, EXTRABOLD, SEMIBOLD, MEDIUM = (font(f'Inter-{w}.otf') for w in ('Bold', 'ExtraBold', 'SemiBold', 'Medium'))
