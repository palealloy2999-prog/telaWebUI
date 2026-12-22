@echo off
cd /d "%~dp0"
set "PATH=%~dp0runtime\node;%~dp0runtime\tools;%PATH%"
set "NODE_USE_SYSTEM_CA=1"
"%~dp0runtime\node\node.exe" launcher\server.mjs --open-browser --ensure-build
if errorlevel 1 (pause & exit /b 1)
