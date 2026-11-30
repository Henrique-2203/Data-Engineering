@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0render_film_draft.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo Falha. Confira PREVIA_LOG.txt ou a mensagem acima.
pause
exit /b %RC%
