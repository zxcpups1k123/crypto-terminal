#!/bin/bash
cd "$(dirname "$0")"
docker compose down
echo "Сайт остановлен."
read -p "Нажмите Enter, чтобы закрыть окно"
