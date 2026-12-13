@echo off
chcp 936 >nul
title 璃月生肖卡 - 本地服务器

cd /d "%~dp0"

echo.
echo   ================================================
echo    璃月生肖卡 · 一键启动
echo   ================================================
echo.
echo   本窗口就是本地服务器，玩游戏时请保持打开。
echo   关闭窗口即停止服务器。
echo.

rem 依次找 python / py 启动器，都没有就给出安装提示
where python >nul 2>nul
if not errorlevel 1 goto :have_python
where py >nul 2>nul
if not errorlevel 1 goto :have_py

echo   [错误] 没找到 Python。
echo   请安装 Python 3，安装时勾选 "Add Python to PATH"，再重新双击本文件。
echo.
pause
exit /b 1

:have_python
echo   使用 python 启动，地址 http://localhost:8000
start "" "http://localhost:8000"
python -m http.server 8000
goto :stopped

:have_py
echo   使用 py -3 启动，地址 http://localhost:8000
start "" "http://localhost:8000"
py -3 -m http.server 8000
goto :stopped

:stopped
echo.
echo   服务器已停止。
echo.
pause
