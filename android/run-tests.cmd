@echo off
chcp 65001 >nul
setlocal
title Stronger - Android unit tests (no device needed)
set "TC=D:\Coding WorkSpace\.android-toolchain"
set "ROOT=%~dp0"
cd /d "%ROOT%.."

set "JAVA_HOME=%TC%\jdk17"
set "ANDROID_HOME=%TC%\sdk"
set "ANDROID_SDK_ROOT=%TC%\sdk"
set "ANDROID_USER_HOME=%TC%\android-home"
set "GRADLE_USER_HOME=%TC%\gradle-home"
set "TEMP=%TC%\tmp"
set "TMP=%TC%\tmp"
set "PATH=%JAVA_HOME%\bin;%ANDROID_SDK_ROOT%\platform-tools;%ANDROID_SDK_ROOT%\build-tools\34.0.0;%TC%\gradle-8.9\bin;%PATH%"

echo Running Robolectric tests:
echo   - no INTERNET / no permissions at all
echo   - WebView only loads bundled assets over the local asset domain
echo   - state is stored in the app private files dir
call "%TC%\gradle-8.9\bin\gradle.bat" --no-daemon --console=plain -p android :app:testReleaseUnitTest
if errorlevel 1 (
  echo.
  echo [FAILED] Some tests failed.
  exit /b 1
)
echo.
echo All passed. Report: android\app\build\reports\tests\testReleaseUnitTest\index.html
exit /b 0
