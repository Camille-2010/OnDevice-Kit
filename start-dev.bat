@echo off
chcp 936 >nul

REM ============================================================
REM  OnDevice Kit 一键开发环境  (项目: F:\pp)
REM  拔插手机后，双击本脚本 = 重建端口转发 + 起 Metro + 装 App
REM  可选参数: /auto   跑完不等待按键（给快捷方式/自动化用）
REM ============================================================

set "PROJ=F:\pp"
set "TOOLS=F:\OnDevice Kit\tools"
set "JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.20.101-hotspot"
set "ANDROID_HOME=%TOOLS%\android-sdk\sdk"
set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
set "GRADLE_USER_HOME=%TOOLS%\gradle-home"
REM adb 优先用 C 盘那份：F 盘 android-sdk 自带的版本较旧，
REM 一旦 C 盘的 adb 已经把 server 跑起来，旧 adb 就会报 no devices。
set "ADB=%ANDROID_HOME%\platform-tools\adb.exe"
if exist "C:\platform-tools\platform-tools\adb.exe" set "ADB=C:\platform-tools\platform-tools\adb.exe"
set "PATH=%TOOLS%\node;%TOOLS%\git\cmd;%ANDROID_HOME%\platform-tools;%PATH%"

set "NOPAUSE="
if /i "%~1"=="/auto" set "NOPAUSE=1"

title OnDevice Kit - Dev

echo ============================================================
echo   OnDevice Kit 一键开发环境
echo   项目: %PROJ%
echo ============================================================
echo.

cd /d "%PROJ%"
if errorlevel 1 (
  echo [错误] 找不到项目目录 %PROJ%
  if not defined NOPAUSE pause
  exit /b 1
)

echo [1/4] 检查手机连接 ...
"%ADB%" devices 2>nul
echo.

set "DEVICE="
for /f "skip=1 tokens=1,2" %%a in ('"%ADB%" devices 2^>nul') do (
  if /i "%%b"=="device" set "DEVICE=%%a"
)

if not defined DEVICE (
  echo [错误] 没有检测到已授权的手机。请检查:
  echo        1. USB 线插好, 手机已解锁
  echo        2. 手机若弹出 允许USB调试 提示, 点允许
  echo        3. 还不行就拔掉重插, 再双击本脚本
  echo.
  if not defined NOPAUSE pause
  exit /b 1
)
echo [OK] 已连接设备: %DEVICE%
echo.

echo [2/4] 重建端口转发 tcp:8081 ...
"%ADB%" reverse tcp:8081 tcp:8081
if errorlevel 1 echo [警告] 端口转发失败, 仍会继续, 但 App 可能连不上 Metro。
"%ADB%" reverse --list
echo.

echo [3/4] 启动 Metro 开发服务器 ...
netstat -ano | findstr /r /c:":8081 .*LISTENING" >nul
if errorlevel 1 (
  echo       正在新窗口启动 Metro ...
  start "Metro - OnDevice Kit" cmd /k "npx react-native start"
  echo       等待 Metro 启动, 约 10 秒 ...
  ping -n 11 127.0.0.1 >nul
) else (
  echo       8081 已在监听, Metro 已经在跑, 跳过启动。
)
echo.

echo [4/4] 编译并安装 App ...
echo       首次或改过原生代码会比较久, 5-10 分钟, 请耐心等。
echo.
call npx react-native run-android --mode=prodDebug
set "RC=%errorlevel%"
echo.

REM 判定是否成功: 直接看包有没有装上, 比只看退出码可靠
"%ADB%" shell pm list packages 2>nul | findstr /c:"com.pocketpalai" >nul
if errorlevel 1 (
  echo [失败] App 好像没装上, run-android 退出码 = %RC%
  echo        把上面的报错发我。
  if not defined NOPAUSE pause
  exit /b 1
)

echo ============================================================
echo   [成功] App 已安装并启动。
echo   Metro 那个窗口不要关, 改代码保存即可热更新。
echo   改完没反应时, 在 Metro 窗口按一下 r 重新加载。
echo ============================================================
if not defined NOPAUSE pause
