"""Общий хаб рыночного потока.

Сервер держит ОДНО соединение с Binance WebSocket на всех посетителей и раздаёт
сообщения браузерам. Раньше каждый посетитель открывал своё соединение с Binance —
в интернете это быстро упирается в лимиты Binance (не более 300 подключений за 5 минут с IP).
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Optional

import websockets

log = logging.getLogger("stream_hub")


class StreamClient:
    """Подписчик (одна вкладка браузера). Сообщения идут через очередь, чтобы
    медленный клиент не тормозил остальных."""

    def __init__(self, symbol: str, interval: str, max_queue: int = 500):
        self.symbol = symbol
        self.interval = interval
        self.queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=max_queue)
        self.dropped = 0

    def offer(self, msg: dict) -> None:
        try:
            self.queue.put_nowait(msg)
        except asyncio.QueueFull:
            self.dropped += 1  # клиент не успевает — пропускаем, свежие данные придут следом


class StreamHub:
    def __init__(self, ws_url: str, symbols: list[str], intervals: list[str]):
        streams = [f"{s.lower()}@miniTicker" for s in symbols]
        streams += [f"{s.lower()}@kline_{i}" for s in symbols for i in intervals]
        self.url = f"{ws_url.rstrip('/')}/stream?streams={'/'.join(streams)}"
        self.clients: set[StreamClient] = set()
        self.tickers: dict[str, dict] = {}
        self.status = "connecting"
        self.message: Optional[str] = None
        self.messages_received = 0
        self._task: Optional[asyncio.Task] = None

    # ---- жизненный цикл ----
    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._run(), name="binance-stream-hub")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    # ---- подписчики ----
    def status_message(self) -> dict:
        return {"type": "status", "upstream": self.status, "message": self.message}

    def add(self, client: StreamClient) -> None:
        self.clients.add(client)
        client.offer(self.status_message())
        for t in self.tickers.values():  # мгновенный снимок последних цен
            client.offer(t)

    def remove(self, client: StreamClient) -> None:
        self.clients.discard(client)

    # ---- внутреннее ----
    def _set_status(self, status: str, message: Optional[str]) -> None:
        if status == self.status and message == self.message:
            return
        self.status, self.message = status, message
        msg = self.status_message()
        for c in list(self.clients):
            c.offer(msg)

    def _handle(self, raw: str | bytes) -> None:
        data = json.loads(raw).get("data", {})
        event = data.get("e")
        if event == "24hrMiniTicker":
            o, c = float(data["o"]), float(data["c"])
            msg = {
                "type": "ticker", "symbol": data["s"], "price": c, "open": o,
                "high": float(data["h"]), "low": float(data["l"]), "quoteVolume": float(data["q"]),
                "changePct": (c - o) / o * 100 if o else 0.0,
            }
            self.tickers[msg["symbol"]] = msg
            for cl in list(self.clients):
                cl.offer(msg)
        elif event == "kline":
            k = data["k"]
            symbol, interval = data["s"], k["i"]
            msg = {
                "type": "kline", "symbol": symbol, "interval": interval, "closed": k["x"],
                "candle": {
                    "time": int(k["t"]) // 1000, "open": float(k["o"]), "high": float(k["h"]),
                    "low": float(k["l"]), "close": float(k["c"]), "volume": float(k["v"]),
                },
            }
            for cl in list(self.clients):
                if cl.symbol == symbol and cl.interval == interval:
                    cl.offer(msg)

    async def _run(self) -> None:
        backoff = 1
        while True:
            try:
                async with websockets.connect(self.url, ping_interval=20, open_timeout=15, max_size=2**22) as up:
                    log.info("Подключено к потоку Binance")
                    self._set_status("connected", None)
                    backoff = 1
                    async for raw in up:
                        self.messages_received += 1
                        try:
                            self._handle(raw)
                        except (ValueError, KeyError, TypeError) as exc:
                            log.warning("Пропущено некорректное сообщение Binance: %s", exc)
                # Binance штатно закрывает соединения раз в 24 часа — переподключаемся
                raise ConnectionError("соединение закрыто Binance")
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # сеть, DNS, TLS, закрытие — всегда переподключаемся
                log.warning("Поток Binance недоступен: %s: %s", type(exc).__name__, exc)
                self._set_status(
                    "reconnecting",
                    f"Поток Binance недоступен ({type(exc).__name__}), переподключение через {backoff} с",
                )
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 60)
