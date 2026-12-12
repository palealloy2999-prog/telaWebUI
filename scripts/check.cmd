@echo off
cd /d "%~dp0.."
set "PATH=%CD%\runtime\node;%CD%\runtime\tools;%PATH%"
pushd "%CD%\webui"
call "..\runtime\node\npm.cmd" run check
set "TASK_EXIT=%ERRORLEVEL%"
popd
pause
exit /b %TASK_EXIT%
