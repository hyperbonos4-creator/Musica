@echo off
title Empaquetar La Chula Musica
cd /d "%~dp0"
echo Creando BillarMusic.zip (liviano, para pasar a otra PC)...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0empaquetar.ps1"
echo.
pause
