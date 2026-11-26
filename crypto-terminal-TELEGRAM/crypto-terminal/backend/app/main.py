"""FastAPI-приложение: REST API анализа, история сигналов, WebSocket-поток и раздача фронтенда."""
from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import os
import time
from contextlib import asynccontextmanager
from typing import Optional
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import indicators as ind
from .binance import BinanceClient, BinanceError
from .config import ALLOWED_INTERVALS, HIGHER_TIMEFRAME, settings
from .history import SignalHistory
from .signals import closed_candles, evaluate
from .stream_hub import StreamClient, StreamHub
from .telegram_bot import TelegramBot

logging.basicConfig(level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("terminal")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("text/javascript", ".js")

state: dict = {}
STARTED_AT = time.time()
FRONTEND_DIST = settings.frontend_dist if os.path.isabs(settings.frontend_dist) else \
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", settings.frontend_dist))


@asynccontextmanager
async def lifespan(app: FastAPI):
    state["client"] = BinanceClient(settings.binance_rest_url, settings.request_timeout, settings.weight_soft_limit)
    state["history"] = SignalHistory(settings.db_path)
    state["scan_cache"] = {}
    state["scan_locks"] = {i: asyncio.Lock() for i in ALLOWED_INTERVALS}
    state["hub"] = StreamHub(settings.binance_ws_url, settings.symbol_list, list(ALLOWED_INTERVALS))
    state["hub"].start()
    state["bot"] = None
    if settings.telegram_bot_token.strip():
        site = settings.site_url
        if site and not site.startswith("https://"):
            log.warning("Telegram требует https-адрес для мини-приложения; PUBLIC_URL=%s — бот запущен без кнопки терминала", site)
            site = ""
        state["bot"] = TelegramBot(
            settings.telegram_bot_token.strip(), site or None, settings.db_path, run_analysis, settings.symbol_list,
            channel_id=settings.telegram_channel_id.strip() or None,
            channel_interval=settings.telegram_channel_interval,
            api_url=settings.telegram_api_url, check_every=settings.telegram_check_seconds,
        )
        asyncio.create_task(state["bot"].start())
    log.info("Сервер запущен. Фронтенд: %s", "раздаётся" if os.path.isdir(FRONTEND_DIST) else "НЕ найден (только API)")
    yield
    await state["hub"].stop()
    if state.get("bot"):
        await state["bot"].stop()
    await state["client"].close()
    state["history"].close()


app = FastAPI(title="Crypto Signal Terminal API", version="1.1.0", lifespan=lifespan,
              docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_methods=["GET"],  # webhook Telegram приходит с сервера, CORS его не касается
    allow_headers=["*"],
)


@app.middleware("http")
async def headers_middleware(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    # Кэширование: файлы сборки с хешем в имени — на год, index.html и API — без кэша
    if path.startswith("/assets/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif path.startswith("/api/") or response.headers.get("content-type", "").startswith("text/html"):
        response.headers["Cache-Control"] = "no-cache"
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return response


# ---------- Ошибки: всегда понятный JSON {"detail": "..."} ----------

@app.exception_handler(BinanceError)
async def binance_error_handler(_: Request, exc: BinanceError):
    return JSONResponse(status_code=exc.status, content={"detail": exc.message})


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError):
    parts = []
    for e in exc.errors():
        field = ".".join(str(x) for x in e.get("loc", []) if x not in ("query", "path", "body"))
        parts.append(f"{field}: {e.get('msg')}" if field else str(e.get("msg")))
    return JSONResponse(status_code=422, content={"detail": "Некорректные параметры запроса — " + "; ".join(parts)})


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(request: Request, exc: StarletteHTTPException):
    if exc.status_code == 404 and not request.url.path.startswith("/api/"):
        index = os.path.join(FRONTEND_DIST, "index.html")
        if os.path.isfile(index):  # SPA: неизвестные пути сайта отдают приложение
            return FileResponse(index, headers={"Cache-Control": "no-cache"})
    detail = exc.detail if isinstance(exc.detail, str) else "Ошибка запроса"
    if exc.status_code == 404 and detail == "Not Found":
        detail = "Не найдено"
    return JSONResponse(status_code=exc.status_code, content={"detail": detail})


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
    log.exception("Необработанная ошибка на %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Внутренняя ошибка сервера. Попробуйте позже."})


# ---------- Валидация ----------

def validate_symbol(symbol: str) -> str:
    s = symbol.strip().upper()
    if s not in settings.symbol_list:
        raise HTTPException(400, f"Неизвестная пара {symbol!r}. Доступно: {', '.join(settings.symbol_list)}")
    return s


def validate_interval(interval: str) -> str:
    if interval not in ALLOWED_INTERVALS:
        raise HTTPException(400, f"Недопустимый таймфрейм {interval!r}. Доступно: {', '.join(ALLOWED_INTERVALS)}")
    return interval


# ---------- Анализ ----------

async def run_analysis(symbol: str, interval: str) -> dict:
    client: BinanceClient = state["client"]
    htf = HIGHER_TIMEFRAME[interval]
    candles, htf_candles = await asyncio.gather(
        client.klines(symbol, interval, 500),
        client.klines(symbol, htf, 300),
    )
    now_ms = int(time.time() * 1000)
    result = evaluate(
        symbol, interval, htf,
        closed_candles(candles, now_ms), closed_candles(htf_candles, now_ms),
        threshold=settings.signal_threshold,
        max_opposite=settings.max_opposite_score,
        min_rr=settings.min_risk_reward,
    )
    await asyncio.to_thread(state["history"].record_if_changed, result)
    return result


@app.get("/api/live")
async def live():
    """Проверка, что процесс жив (без обращения к Binance) — для Docker healthcheck."""
    return {"status": "ok"}


@app.get("/api/health")
async def health():
    client: BinanceClient = state["client"]
    try:
        await client.ping()
        binance = {"ok": True, "error": None}
    except BinanceError as exc:
        binance = {"ok": False, "error": exc.message}
    hub: StreamHub = state["hub"]
    return {
        "status": "ok",
        "binance": binance,
        "stream": {"status": hub.status, "message": hub.message, "clients": len(hub.clients)},
        "uptime_s": int(time.time() - STARTED_AT),
        "telegram": (
            {"enabled": True, "status": state["bot"].status, "mode": state["bot"].mode,
             "username": state["bot"].username, "error": state["bot"].error, "subscribers": state["bot"].subs.count()}
            if state.get("bot") else {"enabled": False}
        ),
        "used_weight_1m": client.used_weight,
        "last_ok": client.last_ok,
        "server_time": int(time.time()),
    }


@app.get("/api/symbols")
async def symbols():
    return {"symbols": settings.symbol_list, "intervals": list(ALLOWED_INTERVALS), "higher_timeframes": HIGHER_TIMEFRAME}


@app.get("/api/tickers")
async def tickers():
    return await state["client"].tickers_24h(settings.symbol_list)


@app.get("/api/klines")
async def klines(symbol: str = Query(...), interval: str = Query("1h"), limit: int = Query(500, ge=50, le=1000)):
    symbol, interval = validate_symbol(symbol), validate_interval(interval)
    candles = await state["client"].klines(symbol, interval, limit)
    closes = [c.close for c in candles]
    m_line, m_sig, m_hist = ind.macd(closes)
    return {
        "symbol": symbol,
        "interval": interval,
        "candles": [c.to_dict() for c in candles],
        # Массивы выровнены по свечам; null — значение ещё не определено
        "indicators": {
            "ema20": ind.ema(closes, 20),
            "ema50": ind.ema(closes, 50),
            "ema200": ind.ema(closes, 200),
            "rsi": ind.rsi(closes),
            "macd": m_line,
            "macd_signal": m_sig,
            "macd_hist": m_hist,
        },
    }


@app.get("/api/analysis")
async def analysis(symbol: str = Query(...), interval: str = Query("1h")):
    return await run_analysis(validate_symbol(symbol), validate_interval(interval))


@app.get("/api/scan")
async def scan(interval: str = Query("1h")):
    interval = validate_interval(interval)
    cache = state["scan_cache"]
    async with state["scan_locks"][interval]:
        cached = cache.get(interval)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        sem = asyncio.Semaphore(4)

        async def one(sym: str) -> dict:
            async with sem:
                try:
                    a = await run_analysis(sym, interval)
                    return {"symbol": sym, "signal": a["signal"], "long_score": a["long_score"],
                            "short_score": a["short_score"], "risk_reward": (a["trade"] or {}).get("risk_reward"),
                            "error": None}
                except BinanceError as exc:
                    return {"symbol": sym, "signal": None, "long_score": None, "short_score": None,
                            "risk_reward": None, "error": exc.message}

        results = await asyncio.gather(*(one(s) for s in settings.symbol_list))
        if all(r["error"] for r in results):
            raise BinanceError(results[0]["error"] or "Binance API недоступен", 503)
        payload = {"interval": interval, "results": results, "generated_at": int(time.time())}
        cache[interval] = (time.monotonic() + settings.scan_cache_seconds, payload)
        return payload


@app.get("/api/history")
async def history(
    symbol: Optional[str] = Query(None),
    interval: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
):
    sym = validate_symbol(symbol) if symbol else None
    itv = validate_interval(interval) if interval else None
    return await asyncio.to_thread(state["history"].list, sym, itv, limit)


# ---------- Telegram ----------

@app.get("/api/telegram/info")
async def telegram_info():
    bot = state.get("bot")
    return {"enabled": bool(bot), "username": bot.username if bot else None}


@app.post("/api/telegram/webhook")
async def telegram_webhook(request: Request):
    bot: Optional[TelegramBot] = state.get("bot")
    if not bot or request.headers.get("x-telegram-bot-api-secret-token") != bot.secret:
        raise HTTPException(403, "Запрещено")
    try:
        update = await request.json()
    except ValueError:
        raise HTTPException(400, "Некорректные данные")
    asyncio.create_task(bot.handle_update(update))  # отвечаем Telegram сразу, обработка — в фоне
    return {"ok": True}


# ---------- WebSocket: рыночный поток через общий хаб ----------

def origin_allowed(ws: WebSocket) -> bool:
    """Защита от подключения к нашему WebSocket со сторонних сайтов.
    Разрешены: тот же домен, что и у сервера; адреса из CORS_ORIGINS; клиенты без Origin (не браузеры)."""
    if settings.ws_allow_any_origin:
        return True
    origin = ws.headers.get("origin")
    if not origin:
        return True
    if origin in settings.cors_list:
        return True
    host = ws.headers.get("x-forwarded-host") or ws.headers.get("host") or ""
    return urlparse(origin).netloc.lower() == host.split(",")[0].strip().lower()


@app.websocket("/ws/market")
async def ws_market(ws: WebSocket, symbol: str = "BTCUSDT", interval: str = "1h"):
    if not origin_allowed(ws):
        log.warning("WebSocket отклонён: Origin %s", ws.headers.get("origin"))
        await ws.close(code=1008)
        return
    await ws.accept()
    symbol = symbol.upper()
    if symbol not in settings.symbol_list or interval not in ALLOWED_INTERVALS:
        await ws.send_json({"type": "error", "message": "Неверная пара или таймфрейм"})
        await ws.close(code=1008)
        return

    hub: StreamHub = state["hub"]
    client = StreamClient(symbol, interval)
    hub.add(client)

    async def writer() -> None:
        while True:
            msg = await client.queue.get()
            await ws.send_json(msg)

    async def reader() -> None:
        # Клиент может сменить пару без переподключения: {"action":"subscribe","symbol":"ETHUSDT","interval":"4h"}
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if msg.get("action") == "subscribe":
                sym, itv = str(msg.get("symbol", "")).upper(), str(msg.get("interval", ""))
                if sym in settings.symbol_list and itv in ALLOWED_INTERVALS:
                    client.symbol, client.interval = sym, itv
                else:
                    client.offer({"type": "error", "message": "Неверная пара или таймфрейм"})
            elif msg.get("action") == "ping":
                client.offer({"type": "pong"})

    tasks = {asyncio.create_task(writer()), asyncio.create_task(reader())}
    try:
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()
        for t in done:
            exc = t.exception()
            if exc and not isinstance(exc, (WebSocketDisconnect, RuntimeError)):
                log.debug("WebSocket клиента завершён: %r", exc)
    finally:
        hub.remove(client)
        try:
            await ws.close()
        except Exception:
            pass


# ---------- Раздача собранного фронтенда ----------

if os.path.isdir(FRONTEND_DIST):
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
