@echo off
rem Starts FlowIDE. Double-click this file (after running "npm install" once).
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo First-time setup: downloading what FlowIDE needs. This takes a few minutes.
  call npm install || (echo. & echo Setup failed. Install Node.js from https://nodejs.org and try again. & pause & exit /b 1)
)
start "" "node_modules\electron\dist\electron.exe" .
