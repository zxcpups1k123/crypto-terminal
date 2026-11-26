"""Настройки приложения. Все значения можно переопределить через .env или переменные окружения."""
from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict

ALLOWED_INTERVALS = ("1m", "5m", "15m", "1h", "4h", "1d")

# Старший таймфрейм для каждого рабочего таймфрейма
HIGHER_TIMEFRAME = {
    "1m": "15m",
    "5m": "1h",
    "15m": "4h",
    "1h": "4h",
    "4h": "1d",
    "1d": "1w",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Публичные эндпоинты Binance только с рыночными данными (ключи не нужны)
    binance_rest_url: str = "https://data-api.binance.vision"
    binance_ws_url: str = "wss://data-stream.binance.vision"
    request_timeout: float = 10.0
    # Порог «используемого веса» за минуту, после которого новые запросы не отправляются (лимит Binance 6000)
    weight_soft_limit: int = 5000

    symbols: str = "BTCUSDT,ETHUSDT,BNBUSDT,SOLUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,DOTUSDT,TRXUSDT,LTCUSDT"
    # Дополнительные адреса фронтенда, которым разрешено обращаться к API и WebSocket.
    # Сайт, открытый с того же домена, что и backend, разрешён всегда — для обычного
    # развёртывания (фронтенд раздаёт FastAPI) здесь ничего добавлять не нужно.
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # true — принимать WebSocket с любых сайтов (не рекомендуется в интернете)
    ws_allow_any_origin: bool = False
    log_level: str = "INFO"
    db_path: str = "data/signals.db"
    frontend_dist: str = "../frontend/dist"

    # Правила сигнала
    signal_threshold: int = 70  # минимальная оценка (из 100) за направление
    max_opposite_score: int = 20  # максимум баллов в пользу противоположной стороны
    min_risk_reward: float = 1.5

    scan_cache_seconds: int = 30

    # ---- Telegram (необязательно) ----
    telegram_bot_token: str = ""           # токен от @BotFather; пусто — бот выключен
    public_url: str = ""                   # https://ваш-сайт; на Render определяется сам (RENDER_EXTERNAL_URL)
    render_external_url: str = ""          # задаётся Render автоматически
    telegram_channel_id: str = ""          # необязательно: @канал, куда бот будет публиковать сигналы
    telegram_channel_interval: str = "1h"
    telegram_api_url: str = "https://api.telegram.org"
    telegram_check_seconds: int = 60

    @property
    def site_url(self) -> str:
        return (self.public_url or self.render_external_url).strip().rstrip("/")

    @property
    def symbol_list(self) -> list[str]:
        return [s.strip().upper() for s in self.symbols.split(",") if s.strip()]

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
