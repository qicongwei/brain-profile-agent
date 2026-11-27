# -*- coding: utf-8 -*-
"""生成 启动.bat。

中文 Windows 控制台默认代码页是 936，.bat 用 GBK + CRLF 存最稳；
用 UTF-8 存再 chcp 65001，在部分机器上「chcp 生效前的行」仍会乱码。
"""

CONTENT = '''@echo off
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
'''

raw = CONTENT.replace('\n', '\r\n').encode('gbk', errors='replace')
with open(r'C:\Users\i\WorkBuddy\2026-10-29-13-52-34\启动.bat', 'wb') as f:
    f.write(raw)
print('启动.bat 已写为 GBK / CRLF，%d 字节' % len(raw))
