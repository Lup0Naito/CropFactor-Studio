@echo off
setlocal
title Cropfactor Studio - OM-System and Fujifilm AI Photo Editor
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=

if not exist "dist\index.html" (
  echo Building Cropfactor Studio...
  call npm.cmd run build
  if errorlevel 1 (
    echo.
    echo Build failed! Press any key to close.
    pause >nul
    exit /b 1
  )
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo Error: Electron runtime not found at node_modules\electron\dist\electron.exe
  echo Press any key to close.
  pause >nul
  exit /b 1
)

echo Launching Cropfactor Studio for Windows...
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
