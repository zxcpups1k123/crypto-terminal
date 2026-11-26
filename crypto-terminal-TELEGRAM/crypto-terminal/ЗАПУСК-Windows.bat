@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Запуск сайта... Первый раз это займёт 3-5 минут. Не закрывайте это окно.
docker info >nul 2>&1
if errorlevel 1 (
  echo.
  echo ОШИБКА: Docker Desktop не запущен. Откройте Docker Desktop, подождите минуту и запустите этот файл снова.
  pause
  exit /b 1
)
if not exist "backend\.env" copy "backend\.env.example" "backend\.env" >nul
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo ОШИБКА при запуске. Сделайте скриншот этого окна.
  pause
  exit /b 1
)
echo.
echo ГОТОВО! Сайт открывается в браузере: http://localhost:8000
timeout /t 5 >nul
start http://localhost:8000
pause
