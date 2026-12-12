@echo off
cd /d "%~dp0.."
"%CD%\runtime\node\node.exe" scripts\doctor.mjs
pause
