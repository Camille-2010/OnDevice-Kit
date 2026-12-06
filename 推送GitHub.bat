@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
title 推送到 GitHub - OnDev-Kit
cd /d "F:/pp"
set "LOG=F:/pp/推送日志.txt"
echo ==== %date% %time% ==== > "%LOG%"

set "GITEXE=D:/软件/WorkBuddy/resources/vendor/PortableGit/cmd/git.exe"
if not exist "%GITEXE%" set "GITEXE=git"

set "TOKEN="
if exist "F:/pp/.gh_token" set /p TOKEN=<"F:/pp/.gh_token"
if "%TOKEN%"=="" (
  echo 未找到 .gh_token，请粘贴 GitHub Token 后回车：
  set /p TOKEN=
)
if "%TOKEN%"=="" ( echo 没有 Token。 & pause & exit /b 1 )

set "URL=https://Camille-2010:%TOKEN%@github.com/Camille-2010/OnDev-Kit.git"
set "BR=github-clean-2026:main"

echo 读取系统代理...
set "SYSP="
for /f "tokens=2,*" %%a in ('reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer 2^>nul ^| findstr /i ProxyServer') do set "SYSP=%%b"
if defined SYSP echo   系统代理: %SYSP%

echo.
echo [1] 系统代理
if defined SYSP (
  "%GITEXE%" -c http.proxy=http://%SYSP% -c https.proxy=http://%SYSP% push -f -u "%URL%" %BR% >>"%LOG%" 2>&1
  if !errorlevel!==0 goto OK
)

for %%P in (7890 7891 10809 10808 1080 2080 8889) do (
  echo [port %%P] 尝试...
  "%GITEXE%" -c http.proxy=http://127.0.0.1:%%P -c https.proxy=http://127.0.0.1:%%P push -f -u "%URL%" %BR% >>"%LOG%" 2>&1
  if !errorlevel!==0 goto OK
)

echo [direct] 直连尝试（可能较慢）...
"%GITEXE%" -c http.lowSpeedLimit=1 -c http.lowSpeedTime=8 push -f -u "%URL%" %BR% >>"%LOG%" 2>&1
if %errorlevel%==0 goto OK

echo.
echo ============ 失败 ============
echo 日志已保存: %LOG%
echo 常见原因:
echo   1) VPN 未开 / 只代理了浏览器（需开 TUN/全局 或系统代理）
echo   2) Token 无 Contents 写权限（fine-grained 需设 Read and write）
echo   3) 代理端口不是常见端口（把日志发我）
echo.
type "%LOG%" | more
pause
exit /b 1

:OK
echo.
echo ============ 推送成功 ============
echo https://github.com/Camille-2010/OnDev-Kit
pause
exit /b 0
