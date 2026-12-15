@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title Stronger - Install to phone
set "TC=D:\Coding WorkSpace\.android-toolchain"
set "ADB=%TC%\sdk\platform-tools\adb.exe"
set "APK="

rem 取最新版本包（tools\apk-path.mjs 会按版本号挑最新的 Stronger-<version>.apk）
for /f "usebackq delims=" %%A in (`node "%~dp0..\tools\apk-path.mjs"`) do set "APK=%%A"

if not exist "%ADB%" (
  echo [ERROR] adb not found: %ADB%
  pause
  exit /b 1
)
if "%APK%"=="" (
  echo [ERROR] No APK found. Run build-apk.cmd first.
  pause
  exit /b 1
)
if not exist "%APK%" (
  echo [ERROR] APK not found: %APK%
  pause
  exit /b 1
)

echo Using package:
echo   %APK%
echo.

echo Checking connected devices...
"%ADB%" start-server >nul 2>nul
"%ADB%" devices -l
echo.
echo If your phone is NOT listed above:
echo   1. Settings - About phone - tap "MIUI version" 7 times to enable Developer options
echo   2. Enable "USB debugging" and "Install via USB"
echo   3. Connect the cable and tap "Allow" on the phone popup
echo   (wireless: node android\pair-wifi.mjs ^<pairing code^>)
echo.
pause

echo Installing ^(overwrite keeps your data^)...
"%ADB%" install -r "%APK%"
if errorlevel 1 (
  echo.
  echo [FAILED] Install was rejected. Common reasons:
  echo   * "Allow USB debugging" was not accepted on the phone
  echo   * MIUI blocked it - choose "Install anyway"
  echo   * A differently-signed build is installed; uninstall it first ^(this deletes data^)
  pause
  exit /b 1
)

echo.
echo Launching...
"%ADB%" shell am start -n com.strongertrain.app/.MainActivity
echo.
echo Done. Logs:  adb logcat -s Stronger
echo Uninstall ^(deletes local training data^):  adb uninstall com.strongertrain.app
pause
