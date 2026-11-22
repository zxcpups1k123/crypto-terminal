#!/bin/bash
cd "$(dirname "$0")"
echo "Запуск сайта... Первый раз это займёт 3-5 минут. Не закрывайте это окно."
if ! docker info >/dev/null 2>&1; then
  echo; echo "ОШИБКА: Docker Desktop не запущен. Откройте Docker Desktop, подождите минуту и запустите этот файл снова."
  read -p "Нажмите Enter для выхода"; exit 1
fi
[ -f backend/.env ] || cp backend/.env.example backend/.env
if docker compose up -d --build; then
  echo; echo "ГОТОВО! Сайт открывается в браузере: http://localhost:8000"
  sleep 5; open http://localhost:8000
else
  echo; echo "ОШИБКА при запуске. Сделайте скриншот этого окна."
fi
read -p "Нажмите Enter, чтобы закрыть окно"
