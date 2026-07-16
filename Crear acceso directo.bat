@echo off
title Crear acceso directo - Billar Music
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0crear-acceso-directo.ps1"
echo.
pause
