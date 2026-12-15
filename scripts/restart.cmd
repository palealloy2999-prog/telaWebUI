@echo off
cd /d "%~dp0.."
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0restart-launcher.ps1"
if errorlevel 1 (pause & exit /b 1)
".\start-ui.cmd"
