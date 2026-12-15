@echo off
cd /d "%~dp0.."
set "PATH=%CD%\runtime\node;%CD%\runtime\tools;%PATH%"
pushd "%CD%\webui"
"..\runtime\node\node.exe" "..\runtime\node\node_modules\npm\bin\npm-cli.js" run check
set "TASK_EXIT=%ERRORLEVEL%"
popd
pause
exit /b %TASK_EXIT%
