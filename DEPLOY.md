# Размещение сайта на VPS с HTTPS

Итог: сайт открывается по адресу `https://ваш-домен` на любом устройстве, сертификат Let's Encrypt выпускается и продлевается автоматически.

## Что понадобится

- **VPS** с Ubuntu 22.04/24.04, от 1 vCPU и 1 ГБ RAM (Hetzner, DigitalOcean, Timeweb, Selectel и т.п.).
- **Регион сервера, где Binance не заблокирован.** С IP-адресов США (и ряда других стран) Binance отвечает ошибкой 451 — сайт будет показывать «Binance API недоступен». Подойдёт, например, Германия, Финляндия или Нидерланды.
- **Домен** (например, `signals.example.com`) с доступом к DNS-записям.

## Шаг 1. DNS

В панели регистратора домена создайте запись:

| Тип | Имя | Значение |
|---|---|---|
| A | `signals` (или `@` для корня) | IPv4-адрес сервера |
| AAAA | то же | IPv6-адрес сервера (если есть) |

Проверка (через 5–30 минут): `ping signals.example.com` — должен отвечать IP сервера.

## Шаг 2. Подготовка сервера

```bash
ssh root@<IP-сервера>

# Docker и плагин compose
curl -fsSL https://get.docker.com | sh

# Файрвол: только SSH, HTTP и HTTPS
apt-get install -y ufw
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
```

> Docker публикует порты в обход ufw. Поэтому порт приложения 8000 мы привязываем к `127.0.0.1` (шаг 4) — тогда снаружи доступны только 80 и 443 через Caddy.

## Шаг 3. Загрузка проекта

Через git:
```bash
git clone https://github.com/<вы>/crypto-terminal.git /opt/crypto-terminal
```
Или архивом с вашего компьютера:
```bash
# на своём компьютере
scp crypto-terminal.zip root@<IP-сервера>:/opt/
# на сервере
apt-get install -y unzip && cd /opt && unzip crypto-terminal.zip
```

## Шаг 4. Настройка

```bash
cd /opt/crypto-terminal
cp .env.example .env
cp backend/.env.example backend/.env
nano .env
```
В `.env` укажите:
```
DOMAIN=signals.example.com
APP_BIND=127.0.0.1
APP_PORT=8000
```
В `backend/.env` обычно ничего менять не нужно. Если сайт открывается с того же домена — `CORS_ORIGINS` можно оставить как есть.

## Шаг 5. Запуск

```bash
docker compose --profile https up -d --build
```
Первая сборка занимает 2–5 минут. Caddy получит сертификат при первом обращении к домену (нужно, чтобы порты 80 и 443 были открыты и DNS уже указывал на сервер).

Состояние и логи:
```bash
docker compose ps                         # app должен быть (healthy)
docker compose logs -f app                # «Подключено к потоку Binance»
docker compose logs -f caddy              # «certificate obtained successfully»
```

## Шаг 6. Проверка через публичный домен

С **любого** компьютера (не с сервера):
```bash
pip install websockets
python scripts/check_deploy.py https://signals.example.com
```
Все пункты должны быть с ✓: страница, файлы сборки, HSTS, редирект с http, API, Binance, поток, WebSocket по `wss://`.

Затем откройте `https://signals.example.com` на телефоне через мобильный интернет (не Wi-Fi), чтобы проверить доступ извне. В шапке — «Сервер», «Binance API» и «Поток: онлайн» зелёные. Чтобы добавить сайт на главный экран: Safari → «Поделиться» → «На экран Домой», Chrome → меню → «Добавить на главный экран».

## Обновление сайта

```bash
cd /opt/crypto-terminal
git pull                  # или загрузите новый архив и распакуйте поверх
docker compose --profile https up -d --build
```
История сигналов хранится в томе `signals-data` и при обновлении не теряется. Сертификаты — в томе `caddy-data`.

Резервная копия истории:
```bash
docker compose cp app:/app/data/signals.db ./signals-backup.db
```

## Вариант с Nginx вместо Caddy

Если на сервере уже есть Nginx:
1. Запустите только приложение: `docker compose up -d --build` (в `.env` оставьте `APP_BIND=127.0.0.1`).
2. Скопируйте `deploy/nginx.conf` в `/etc/nginx/sites-available/crypto-terminal`, замените домен, включите сайт.
3. Выпустите сертификат: `apt install certbot python3-certbot-nginx && certbot --nginx -d signals.example.com`.

Обязательно оставьте в конфиге заголовки `Upgrade`/`Connection` и `proxy_read_timeout 3600s` для `/ws/` — без них живые цены не будут работать.

## Без Docker (systemd)

```bash
apt-get install -y python3-venv nodejs npm
cd /opt/crypto-terminal/frontend && npm ci && npm run build
cd ../backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && cp .env.example .env
```
`/etc/systemd/system/crypto-terminal.service`:
```ini
[Unit]
Description=Crypto Signal Terminal
After=network-online.target

[Service]
WorkingDirectory=/opt/crypto-terminal/backend
ExecStart=/opt/crypto-terminal/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --proxy-headers
Restart=always
User=www-data

[Install]
WantedBy=multi-user.target
```
```bash
chown -R www-data /opt/crypto-terminal/backend
systemctl enable --now crypto-terminal
```
Перед приложением — Nginx по `deploy/nginx.conf` или Caddy (`caddy reverse-proxy --from signals.example.com --to 127.0.0.1:8000`).

## Частые проблемы

| Симптом | Причина и решение |
|---|---|
| «Binance API недоступен», в логах 451 | Регион сервера заблокирован Binance — нужен сервер в другой стране. Можно попробовать `BINANCE_REST_URL=https://api.binance.com` и `BINANCE_WS_URL=wss://stream.binance.com:9443` в `backend/.env`. |
| Сертификат не выпускается | DNS ещё не обновился или закрыты порты 80/443. Проверьте `ping домен` и `ufw status`, затем `docker compose restart caddy`. |
| Сайт открывается, но «Поток: нет связи» | Прокси не пропускает WebSocket. Для Nginx — см. заголовки `Upgrade` в `deploy/nginx.conf`. В Cloudflare включите WebSockets (Network → WebSockets). |
| WebSocket отклонён (403) | Фронтенд открыт с другого домена. Добавьте его адрес в `CORS_ORIGINS` в `backend/.env` и перезапустите `docker compose up -d`. |
| Фронтенд на отдельном хостинге (Vercel/Netlify) | Соберите его с `VITE_API_URL=https://api-домен` и добавьте адрес фронтенда в `CORS_ORIGINS`. |
| После обновления видна старая версия | Обновите страницу: `index.html` не кэшируется, файлы сборки имеют новые имена. |

## Масштабирование

Приложение запускается одним процессом uvicorn: в нём общий поток Binance, кэш и база истории. Для сотен одновременных посетителей этого достаточно (нагрузка на Binance не растёт с числом посетителей). Не запускайте несколько воркеров (`--workers`) без переноса кэша и истории во внешнее хранилище (Redis/PostgreSQL).
