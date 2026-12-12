@echo off
cd /d "%~dp0"
set "PATH=%~dp0runtime\node;%~dp0runtime\tools;%PATH%"
set "NODE_USE_SYSTEM_CA=1"
if not exist "dist\index.html" (
  echo Building WebUI...
  pushd "%~dp0webui"
  call "%~dp0runtime\node\npm.cmd" run build
  if errorlevel 1 (popd & pause & exit /b 1)
  popd
)
"%~dp0runtime\node\node.exe" launcher\server.mjs --open-browser
pause
