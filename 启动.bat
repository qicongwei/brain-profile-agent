@echo off
setlocal
cd /d "%~dp0"
title 脑力画像 · 离线完整版

echo.
echo   ==================================================
echo      脑力画像 · 效能干预智能体（离线完整版）
echo   ==================================================
echo.
echo   正在启动本地服务，浏览器稍后会自动打开。
echo   请不要关闭这个黑色窗口 —— 关掉它网页就断了。
echo.
echo   如果不想用本地大模型，直接双击 index.html 也能用
echo   （单文件模式，规则引擎全部功能都可用）。
echo.

set PS=powershell
%PS% -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port 8765
if errorlevel 1 goto fail

echo.
echo   服务已停止。
echo   如果浏览器没有自动打开，请手动访问 http://127.0.0.1:8765/
pause
exit /b 0

:fail
echo.
echo   [错误] 本地服务启动失败。
echo          请改用同目录下的 index.html（不含本地模型）。
echo.
pause
exit /b 1
