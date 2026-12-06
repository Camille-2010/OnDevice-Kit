@echo off
chcp 936 >nul
setlocal
title OnDevice Kit - 主力机专用 小米12 daumier

REM ============================================================
REM   主力机专用（Xiaomi 12 / 2207122MC / Android 14）
REM   IP: 192.168.1.186   adb: 无线调试（mDNS 自动发现）
REM
REM   Android 11+ 有系统级无线调试，不需要插线。
REM   只要手机重启后在「开发者选项 → 无线调试」里保持开启，
REM   这条脚本就能直接认到它（mDNS 自动发现）。
REM
REM   如果列表里看不到它，去手机上确认「无线调试」开关是开的。
REM ============================================================

set "PROJ=F:\pp"
set "NODE=F:\OnDevice Kit\tools\node"
set "GIT=F:\OnDevice Kit\tools\git\cmd"

echo ============================================================
echo   OnDevice Kit 开发环境
echo   目标：主力机 小米12（192.168.1.186 / Android 14）
echo ============================================================
echo.

echo [1/3] 检查 Metro（8081）...
netstat -ano | findstr /r /c:":8081 .*LISTENING" >nul
if errorlevel 1 (
  echo       没在跑，正在新窗口启动 ...
  start "Metro - OnDevice Kit" cmd /k "cd /d %PROJ% && set PATH=%NODE%;%GIT%;%PATH% && npx react-native start"
  echo       等 12 秒让它起来 ...
  ping -n 13 127.0.0.1 >nul
) else (
  echo       已经在跑了，直接用
)
echo.

echo [2/3] 连接主力机（无线调试）...
set "ADB=F:\OnDevice Kit\tools\android-sdk\sdk\platform-tools\adb.exe"
if exist "C:\platform-tools\platform-tools\adb.exe" set "ADB=C:\platform-tools\platform-tools\adb.exe"
"%ADB%" start-server >nul 2>&1

REM 用 mDNS 自动发现的设备名找主力机（Android 14 的无线调试就是这个名字）
set "MAIN=adb-WOQ4XC8PGILBWSPN-jSZqS9 (2)._adb-tls-connect._tcp"
"%ADB%" devices | findstr /i "daumier" >nul
if errorlevel 1 (
  echo       mDNS 没自动发现，试一次直连 192.168.1.186 ...
  echo       （无线调试首页会显示一个连接端口，通常和配对端口不同）
  echo       如果一直连不上：手机重启后重开一次「无线调试」开关
) else (
  echo       主力机已连上
  "%ADB%" -s "%MAIN%" reverse tcp:8081 tcp:8081 >nul 2>&1
  echo       端口转发已建立
)
echo.

echo [3/3] 打开 VS Code ...
if exist "%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe" (
  start "" "%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe" "%PROJ%"
) else (
  start "" code "%PROJ%"
)

echo.
echo ============================================================
echo   完成。改代码保存即热更新，全程不需要插线。
echo ============================================================
timeout /t 3 >nul
endlocal
