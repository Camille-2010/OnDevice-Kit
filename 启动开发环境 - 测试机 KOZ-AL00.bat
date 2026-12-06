@echo off
chcp 936 >nul
setlocal
title OnDevice Kit - 测试机专用 KOZ-AL00

REM ============================================================
REM   测试机专用（Honor KOZ-AL00 / Android 10）
REM   IP: 192.168.1.250  adb 端口: 5555
REM
REM   Android 10 没有系统级无线调试，手机每次重启后，
REM   都要插一次 USB 执行 adb tcpip 5555 才能重新无线连。
REM ============================================================

set "PROJ=F:\pp"
set "NODE=F:\OnDevice Kit\tools\node"
set "GIT=F:\OnDevice Kit\tools\git\cmd"

echo ============================================================
echo   OnDevice Kit 开发环境
echo   目标：测试机 KOZ-AL00（192.168.1.250:5555）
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

echo [2/3] 连接测试机（无线 adb）...
set "ADB=F:\OnDevice Kit\tools\android-sdk\sdk\platform-tools\adb.exe"
if exist "C:\platform-tools\platform-tools\adb.exe" set "ADB=C:\platform-tools\platform-tools\adb.exe"
"%ADB%" connect 192.168.1.250:5555 2>nul | findstr /i "connected" >nul
if errorlevel 1 (
  echo       没连上。Android 10 重启后需要插一次 USB 跑：
  echo         adb tcpip 5555
  echo       不影响热重载：手机走 Wi-Fi 直连 Metro
) else (
  echo       测试机已连上
  "%ADB%" -s 192.168.1.250:5555 reverse tcp:8081 tcp:8081 >nul 2>&1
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
echo   完成。改代码保存即热更新，不需要插线。
echo ============================================================
timeout /t 3 >nul
endlocal
