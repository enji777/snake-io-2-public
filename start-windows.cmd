@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Для игры нужен Node.js 24 или новее. Установи его с https://nodejs.org и запусти этот файл ещё раз.
  pause
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0])<24)process.exit(1)"
if errorlevel 1 (
  echo Установленная версия Node.js слишком старая. Нужен Node.js 24 или новее: https://nodejs.org
  pause
  exit /b 1
)
node launcher.mjs
set "snake_exit_code=%errorlevel%"
if not "%snake_exit_code%"=="0" pause
exit /b %snake_exit_code%
