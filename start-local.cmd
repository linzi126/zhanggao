@echo off
setlocal
cd /d "%~dp0"
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node.js 24 LTS, then run this file again.
  pause
  exit /b 1
)
if not exist "node_modules\.bin\vite.cmd" (
  echo Dependencies are missing. Run npm install in this folder first.
  pause
  exit /b 1
)
echo Starting GrowUp. Keep this window open while using the app.
echo Open the Local URL printed below. Do not double-click index.html.
call npm.cmd run dev -- --open --strictPort
if errorlevel 1 pause
