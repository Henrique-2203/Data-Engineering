"""Probe Cycles compute devices (run inside Blender): blender -b --python tools/windows/probe_gpu.py -- out.json"""
import bpy, json, sys, platform
out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else None
prefs = bpy.context.preferences.addons['cycles'].preferences
res = dict(blender=bpy.app.version_string, os=platform.platform(), types={})
for t in ('HIP', 'CUDA', 'OPTIX', 'ONEAPI', 'METAL'):
    try:
        prefs.compute_device_type = t
        prefs.refresh_devices() if hasattr(prefs, 'refresh_devices') else prefs.get_devices()
        res['types'][t] = [dict(name=d.name, type=d.type) for d in prefs.devices if d.type == t]
    except Exception as e:
        res['types'][t] = f'unavailable: {e}'
res['hip_ok'] = isinstance(res['types'].get('HIP'), list) and len(res['types']['HIP']) > 0
print('GPU_PROBE', json.dumps(res, ensure_ascii=False))
if out:
    json.dump(res, open(out, 'w'), indent=1, ensure_ascii=False)
