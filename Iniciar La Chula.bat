@echo off
color 0E
title LICORERA LA CHULA :: MUSICA
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1"
echo.
color 0C
echo  [X] El sistema se cerro. Podes cerrar esta ventana.
pause >nul
