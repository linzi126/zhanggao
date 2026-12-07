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
echo Building the local PWA preview...
call npm.cmd run build
if errorlevel 1 (
  pause
  exit /b 1
)
echo Open http://127.0.0.1:4173/ and keep this window open.
echo Wait for the offline-ready indicator, then refresh before testing offline.
call npm.cmd run preview -- --port 4173 --strictPort --open
if errorlevel 1 pause
