@echo off
chcp 65001 >nul
cd /d %~dp0
echo.
echo  一二布布小游戏 - 服务器启动器
echo.
where python >nul 2>nul
if %errorlevel%==0 (
  python -m http.server 8000
  goto :end
)
where node >nul 2>nul
if %errorlevel%==0 (
  node serve.js
  goto :end
)
echo  电脑上没有 Python 也没有 Node.js，装一个就行：
echo  Python: https://www.python.org/downloads/  （安装时勾选 Add to PATH）
:end
pause
