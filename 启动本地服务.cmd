@echo off
chcp 65001 >nul
setlocal
title Stronger Local Server
cd /d "%~dp0"

rem -- if a server already holds port 8765, just open the browser
netstat -ano | findstr /c:":8765 " | findstr /c:"LISTEN" >nul 2>nul
if not errorlevel 1 (
  echo A server is already running on port 8765 - opening browser only.
  start "" "http://127.0.0.1:8765/"
  ping -n 3 127.0.0.1 >nul
  exit /b 0
)

rem -- prefer Node (zero dependency), fall back to Python
set "RUNNER="
where node >nul 2>nul && set "RUNNER=node server.mjs"
if not defined RUNNER (
  where python >nul 2>nul && set "RUNNER=python server.py"
)
if not defined RUNNER (
  where py >nul 2>nul && set "RUNNER=py -3 server.py"
)
if not defined RUNNER (
  echo [ERROR] Neither Node.js nor Python 3 was found on PATH.
  echo Install Node.js from https://nodejs.org/  or  Python 3 from https://www.python.org/downloads/
  pause
  exit /b 1
)

echo Starting Stronger local server: http://127.0.0.1:8765/
echo Data file: assets\data\state.json
echo Close this window to stop the server.
start "opener" /min cmd /c "ping -n 3 127.0.0.1 >nul & start http://127.0.0.1:8765/"
%RUNNER%
echo.
echo Server stopped.
pause
