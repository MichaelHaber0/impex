@echo off
rem IMPEX: one-step install and start for Windows (ADR-0103). Double-click this file.
rem It checks Node.js, installs IMPEX's parts the first time, makes its own settings, and opens the window.
rem It asks for nothing: provider keys are added later, inside the window, only if they are needed.
setlocal
cd /d "%~dp0"
title IMPEX

where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 goto nonode

if not exist node_modules\.package-lock.json (
  echo First start: installing IMPEX's parts. This takes a few minutes, once.
  call npm install --no-audit --no-fund
  if errorlevel 1 goto npmfail
)

call npm run setup
if errorlevel 1 goto setupfail
call npm run app
if errorlevel 1 goto appfail
exit /b 0

:nonode
echo.
echo IMPEX needs Node.js 24 or newer, and this computer does not have it yet.
where winget >nul 2>nul
if errorlevel 1 goto nowinget
echo Installing it now with Windows' own installer (free). Say yes if Windows asks.
winget install -e --id OpenJS.NodeJS --accept-package-agreements --accept-source-agreements
echo.
echo Done. Close this window and double-click start-impex.cmd once more.
pause
exit /b 1

:nowinget
echo Install the current version from https://nodejs.org (the big green button), then double-click start-impex.cmd again.
pause
exit /b 1

:npmfail
echo.
echo The install did not finish. Check the internet connection, then double-click start-impex.cmd again.
pause
exit /b 1

:setupfail
echo.
echo Setup stopped: read the lines above, fix the file called .env if one is named, then start again.
pause
exit /b 1

:appfail
echo.
echo IMPEX stopped: read the lines above. "npm run doctor" checks the whole setup and says what to change.
pause
exit /b 1
