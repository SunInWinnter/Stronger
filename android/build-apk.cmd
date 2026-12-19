@echo off
chcp 65001 >nul
setlocal
title Stronger - Build Android APK
set "TC=D:\Coding WorkSpace\.android-toolchain"
set "ROOT=%~dp0"
cd /d "%ROOT%.."

if not exist "%TC%\jdk17\bin\java.exe" (
  echo [ERROR] Android toolchain not found at %TC%
  echo         See README section "Android build environment".
  pause
  exit /b 1
)

set "JAVA_HOME=%TC%\jdk17"
set "ANDROID_HOME=%TC%\sdk"
set "ANDROID_SDK_ROOT=%TC%\sdk"
set "ANDROID_USER_HOME=%TC%\android-home"
set "GRADLE_USER_HOME=%TC%\gradle-home"
set "TEMP=%TC%\tmp"
set "TMP=%TC%\tmp"
set "PATH=%JAVA_HOME%\bin;%ANDROID_SDK_ROOT%\platform-tools;%ANDROID_SDK_ROOT%\build-tools\34.0.0;%TC%\gradle-8.9\bin;%PATH%"

echo [1/4] Syncing web assets into the Android project...
call node tools\build-licenses.mjs
if errorlevel 1 goto fail
call node tools\sync-web.mjs
if errorlevel 1 goto fail

if not exist "android\keystore\stronger-release.jks" (
  echo [2/4] First build: generating signing key...
  call node tools\make-keystore.mjs
  if errorlevel 1 goto fail
) else (
  echo [2/4] Signing key already exists, skip.
)

echo [3/4] Compiling and signing the release APK ^(first run downloads deps^)...
call "%TC%\gradle-8.9\bin\gradle.bat" --no-daemon --console=plain -p android :app:assembleRelease
if errorlevel 1 goto fail

echo [4/4] Copying to android\Stronger-^<version^>.apk ...
call node tools\copy-apk.mjs
if errorlevel 1 goto fail

echo.
echo Done. Run install-phone.cmd to install it on the phone.
exit /b 0

:fail
echo.
echo [FAILED] Build did not complete. See the log above.
exit /b 1
