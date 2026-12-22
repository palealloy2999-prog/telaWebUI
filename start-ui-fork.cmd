@echo off
cd /d "%~dp0"
setlocal
if not exist "%~dp0runtime\tela-fork\bin\tela.exe" (
  echo Run setup-fork.cmd first.
  pause
  exit /b 1
)
set "PATH=%~dp0runtime\node;%~dp0runtime\tools;%PATH%"
set "NODE_USE_SYSTEM_CA=1"
"%~dp0runtime\node\node.exe" launcher\server.mjs --open-browser --ensure-build --tela-fork
if errorlevel 1 (pause & exit /b 1)
