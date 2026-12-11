@echo off
cd /d "%~dp0"
set "PATH=%~dp0runtime\node;%~dp0runtime\tools;%PATH%"
"%~dp0runtime\node\node.exe" launcher\server.mjs --no-tela
pause
