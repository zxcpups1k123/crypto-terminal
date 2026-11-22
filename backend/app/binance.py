"""Асинхронный клиент публичного REST API Binance с кэшем, повторами и учётом лимитов."""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

import httpx

from .models import Candle

log = logging.getLogger(__name__)

# Время жизни кэша свечей (сек) — чем меньше таймфрейм, тем чаще обновляем
KLINE_TTL = {"1m": 5, "5m": 10, "15m": 15, "1h": 20, "4h": 30, "1d": 60, "1w": 120}


class BinanceError(Exception):
    def __init__(self, message: str, status: int = 503):
        super().__init__(message)
        self.message = message
        self.status = status


class BinanceClient:
    def __init__(self, base_url: str, timeout: float, weight_soft_limit: int = 5000):
        self._client = httpx.AsyncClient(
            base_url=base_url,
            timeout=timeout,
            headers={"User-Agent": "crypto-signal-terminal/1.0"},
        )
        self._cache: dict[str, tuple[float, Any]] = {}
        self._locks: dict[str, asyncio.Lock] = {}
        self._blocked_until = 0.0
        self._weight_soft_limit = weight_soft_limit
        self._weight_minute = 0
        self.used_weight = 0
        self.last_ok: float | None = None
        self.last_error: str | None = None

    async def close(self) -> None:
        await self._client.aclose()

    def _check_limits(self) -> None:
        now = time.time()
        if now < self._blocked_until:
            wait = int(self._blocked_until - now) + 1
            raise BinanceError(f"Превышен лимит запросов Binance. Повтор через {wait} с.", 429)
        minute = int(now // 60)
        if minute != self._weight_minute:
            self._weight_minute = minute
            self.used_weight = 0
        if self.used_weight >= self._weight_soft_limit:
            raise BinanceError("Достигнут безопасный предел веса запросов Binance за минуту. Подождите.", 429)

    async def _get(self, path: str, params: dict | None, ttl: float) -> Any:
        key = path + json.dumps(params or {}, sort_keys=True)
        cached = self._cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            cached = self._cache.get(key)
            if cached and cached[0] > time.monotonic():
                return cached[1]

            last_problem = "нет ответа"
            for attempt in range(3):
                self._check_limits()
                try:
                    resp = await self._client.get(path, params=params)
                except httpx.HTTPError as exc:
                    last_problem = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
                    await asyncio.sleep(0.5 * 2**attempt)
                    continue

                weight = resp.headers.get("x-mbx-used-weight-1m")
                if weight and weight.isdigit():
                    self.used_weight = int(weight)

                if resp.status_code in (418, 429):
                    retry_after = resp.headers.get("Retry-After", "60")
                    seconds = int(retry_after) if retry_after.isdigit() else 60
                    self._blocked_until = time.time() + seconds
                    self.last_error = f"Лимит запросов Binance (HTTP {resp.status_code})"
                    raise BinanceError(
                        f"Binance ограничил частоту запросов (HTTP {resp.status_code}). Повтор через {seconds} с.",
                        429,
                    )
                if resp.status_code >= 500:
                    last_problem = f"HTTP {resp.status_code}"
                    await asyncio.sleep(0.5 * 2**attempt)
                    continue
                if resp.status_code >= 400:
                    try:
                        msg = resp.json().get("msg", resp.text)
                    except ValueError:
                        msg = resp.text
                    raise BinanceError(f"Binance отклонил запрос: {msg}", 400)

                data = resp.json()
                self._cache[key] = (time.monotonic() + ttl, data)
                self.last_ok = time.time()
                self.last_error = None
                return data

            self.last_error = last_problem
            raise BinanceError(f"Binance API недоступен ({last_problem}).", 503)

    async def ping(self) -> None:
        await self._get("/api/v3/ping", None, ttl=5)

    async def klines(self, symbol: str, interval: str, limit: int = 500) -> list[Candle]:
        raw = await self._get(
            "/api/v3/klines",
            {"symbol": symbol, "interval": interval, "limit": limit},
            ttl=KLINE_TTL.get(interval, 20),
        )
        try:
            return [Candle.from_binance(row) for row in raw]
        except (TypeError, ValueError, IndexError) as exc:
            raise BinanceError(f"Некорректный ответ Binance по свечам: {exc}", 502) from exc

    async def tickers_24h(self, symbols: list[str]) -> list[dict]:
        raw = await self._get(
            "/api/v3/ticker/24hr",
            {"symbols": json.dumps(symbols, separators=(",", ":"))},
            ttl=10,
        )
        out = []
        for t in raw:
            out.append(
                {
                    "symbol": t["symbol"],
                    "price": float(t["lastPrice"]),
                    "open": float(t["openPrice"]),
                    "changePct": float(t["priceChangePercent"]),
                    "high": float(t["highPrice"]),
                    "low": float(t["lowPrice"]),
                    "quoteVolume": float(t["quoteVolume"]),
                }
            )
        return out
