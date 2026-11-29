@echo off
REM Render a shot on Windows with an AMD Radeon (HIP). Not tested yet: see docs/07_render_windows_rx6600.md
REM Usage: windows_render_final.bat s01_opening final
set BLENDER="C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"
set RBC_DEVICE=HIP
cd /d %~dp0..
%BLENDER% -b --python blender\render_shot.py -- %1 --profile %2
