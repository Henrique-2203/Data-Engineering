@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0validate_phase05.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo Validacao terminou com erro. Confira VALIDACAO.txt e a mensagem acima.
pause
exit /b %RC%
