@echo off
REM Double-click or run from cmd. Passes all arguments to run_local_test.ps1 (e.g. -AllowCPU -SkipBenchmark).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run_local_test.ps1" %*
pause
