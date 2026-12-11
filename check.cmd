@echo off
cd /d "%~dp0"
set "PATH=%~dp0runtime\node;%~dp0runtime\tools;%PATH%"
call "%~dp0runtime\node\npm.cmd" run check
pause
