#!/usr/bin/env python3
"""Проверка развёрнутого сайта по публичному адресу.

    python scripts/check_deploy.py https://signals.example.com
    python scripts/check_deploy.py http://192.168.1.20:8000

Проверяет: главную страницу и файлы сборки, API, связь сервера с Binance,
WebSocket через тот же адрес (wss:// для https) и что API не отдаёт HTML вместо JSON.
Нужен только Python 3.9+ и пакет websockets (pip install websockets).
"""
from __future__ import annotations

import asyncio
import json
import re
import ssl
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

OK, FAIL, WARN = "\033[32m✓\033[0m", "\033[31m✗\033[0m", "\033[33m!\033[0m"
problems = 0


def report(ok: bool | None, text: str) -> None:
    global problems
    print(f"  {OK if ok else WARN if ok is None else FAIL} {text}")
    if ok is False:
        problems += 1


def get(url: str, timeout: float = 20):
    req = urllib.request.Request(url, headers={"User-Agent": "deploy-check"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def main(base: str) -> None:
    base = base.rstrip("/")
    u = urlparse(base)
    print(f"Проверка {base}\n")

    print("Сайт")
    try:
        status, headers, body = get(base + "/")
    except Exception as e:  # noqa: BLE001
        report(False, f"главная страница недоступна: {e}")
        return
    html = body.decode("utf-8", "replace")
    report(status == 200 and 'id="root"' in html, f"главная страница отдаётся (HTTP {status})")
    assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
    report(bool(assets), f"в странице есть файлы сборки ({len(assets)})")
    for a in assets[:3]:
        s, h, _ = get(base + a)
        report(s == 200 and "immutable" in h.get("Cache-Control", ""), f"{a} → HTTP {s}, кэш: {h.get('Cache-Control')}")
    s, h, _ = get(base + "/manifest.webmanifest")
    report(s == 200, f"manifest для телефона (HTTP {s})")
    if u.scheme == "https":
        report("max-age" in headers.get("Strict-Transport-Security", ""), "заголовок HSTS")
        try:
            with urllib.request.urlopen(f"http://{u.netloc}/", timeout=15) as r:
                final = r.geturl()
            report(final.startswith("https://"), f"http:// перенаправляет на https:// ({final})")
        except Exception as e:  # noqa: BLE001
            report(None, f"не удалось проверить редирект с http://: {e}")
    else:
        report(None, "сайт открыт по http:// — для публичного домена нужен https://")

    print("\nAPI")
    s, h, b = get(base + "/api/live")
    report(s == 200 and h.get("Content-Type", "").startswith("application/json"), f"/api/live (HTTP {s})")
    s, h, b = get(base + "/api/does-not-exist")
    report(s == 404 and h.get("Content-Type", "").startswith("application/json"), "неизвестный /api/ отвечает JSON 404, а не страницей")
    s, h, b = get(base + "/api/health")
    health = json.loads(b) if s == 200 else {}
    bn = health.get("binance", {})
    report(bool(bn.get("ok")), "сервер получает данные Binance" + ("" if bn.get("ok") else f": {bn.get('error')}"))
    stream = health.get("stream", {})
    report(stream.get("status") == "connected", f"поток Binance на сервере: {stream.get('status')} {stream.get('message') or ''}".rstrip())
    t0 = time.time()
    s, h, b = get(base + "/api/analysis?symbol=BTCUSDT&interval=1h", timeout=40)
    if s == 200:
        a = json.loads(b)
        report(True, f"анализ BTCUSDT 1h: {a['signal']} (LONG {a['long_score']} / SHORT {a['short_score']}), {time.time() - t0:.1f} с")
    else:
        report(False, f"анализ недоступен: HTTP {s} {b[:200].decode('utf-8', 'replace')}")

    print("\nWebSocket")
    try:
        import websockets
    except ImportError:
        report(None, "пакет websockets не установлен (pip install websockets) — проверка пропущена")
        return

    async def ws_check() -> None:
        ws_url = ("wss" if u.scheme == "https" else "ws") + f"://{u.netloc}/ws/market?symbol=BTCUSDT&interval=1m"
        async with websockets.connect(ws_url, open_timeout=15, origin=base) as ws:
            report(True, f"подключение {ws_url}")
            got: dict[str, int] = {}
            deadline = time.time() + 15
            while time.time() < deadline and not (got.get("ticker") and got.get("kline")):
                try:
                    msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=deadline - time.time()))
                except asyncio.TimeoutError:
                    break
                got[msg.get("type", "?")] = got.get(msg.get("type", "?"), 0) + 1
            report(bool(got.get("ticker")), f"живые цены приходят ({got.get('ticker', 0)} сообщений)")
            report(bool(got.get("kline")), f"текущая свеча обновляется ({got.get('kline', 0)} сообщений)")

    try:
        asyncio.run(ws_check())
    except Exception as e:  # noqa: BLE001
        report(False, f"WebSocket не работает: {type(e).__name__}: {e}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    main(sys.argv[1])
    print("\nИтог:", "всё в порядке" if problems == 0 else f"проблем: {problems}")
    sys.exit(1 if problems else 0)
