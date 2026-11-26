"""Telegram-бот: кнопка мини-приложения, сигналы по команде и уведомления о новых сигналах.

Бот только присылает анализ и ссылки — сделок он не совершает.
Включается, если задан TELEGRAM_BOT_TOKEN. Режимы:
  * webhook — если известен публичный адрес сайта (на Render он определяется сам);
  * polling — для запуска на своём компьютере без публичного адреса.
"""
from __future__ import annotations

import asyncio
import hashlib
import html
import logging
import os
import sqlite3
import threading
import time
from typing import Awaitable, Callable, Optional
from urllib.parse import urlencode

import httpx

log = logging.getLogger("telegram")

NOTIFY_INTERVALS = ("15m", "1h", "4h")
DISCLAIMER = "Не инвестиционная рекомендация. Попрактикуйтесь на демо-счёте в приложении."


def fmt_price(p: float) -> str:
    a = abs(p)
    prec = 2 if a >= 1000 else 3 if a >= 10 else 4 if a >= 1 else 6 if a >= 0.01 else 8
    return f"{p:,.{prec}f}".replace(",", " ")


def base_asset(symbol: str) -> str:
    for q in ("USDT", "USDC", "FDUSD", "BUSD"):
        if symbol.endswith(q):
            return symbol[: -len(q)]
    return symbol


class Subscribers:
    """Подписчики на уведомления (SQLite рядом с историей сигналов)."""

    def __init__(self, path: str):
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        with self._lock:
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS tg_subscribers (chat_id INTEGER PRIMARY KEY, interval TEXT NOT NULL, "
                "enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)"
            )
            self._conn.commit()

    def get(self, chat_id: int) -> tuple[bool, str]:
        with self._lock:
            row = self._conn.execute("SELECT enabled, interval FROM tg_subscribers WHERE chat_id=?", (chat_id,)).fetchone()
        return (bool(row[0]), row[1]) if row else (False, "1h")

    def set(self, chat_id: int, enabled: Optional[bool] = None, interval: Optional[str] = None) -> tuple[bool, str]:
        cur_enabled, cur_interval = self.get(chat_id)
        enabled = cur_enabled if enabled is None else enabled
        interval = cur_interval if interval is None else interval
        with self._lock:
            self._conn.execute(
                "INSERT INTO tg_subscribers (chat_id, interval, enabled, created_at) VALUES (?,?,?,?) "
                "ON CONFLICT(chat_id) DO UPDATE SET interval=excluded.interval, enabled=excluded.enabled",
                (chat_id, interval, int(enabled), int(time.time())),
            )
            self._conn.commit()
        return enabled, interval

    def active(self) -> list[tuple[int, str]]:
        with self._lock:
            return [(r[0], r[1]) for r in self._conn.execute("SELECT chat_id, interval FROM tg_subscribers WHERE enabled=1")]

    def count(self) -> int:
        with self._lock:
            return self._conn.execute("SELECT COUNT(*) FROM tg_subscribers WHERE enabled=1").fetchone()[0]

    def close(self) -> None:
        with self._lock:
            self._conn.close()


AnalyzeFn = Callable[[str, str], Awaitable[dict]]


class TelegramBot:
    def __init__(
        self,
        token: str,
        public_url: Optional[str],
        db_path: str,
        analyze: AnalyzeFn,
        symbols: list[str],
        channel_id: Optional[str] = None,
        channel_interval: str = "1h",
        api_url: str = "https://api.telegram.org",
        check_every: int = 60,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ):
        self.token = token
        self.public_url = public_url.rstrip("/") if public_url else None
        self.analyze = analyze
        self.symbols = symbols
        self.channel_id = channel_id or None
        self.channel_interval = channel_interval if channel_interval in NOTIFY_INTERVALS else "1h"
        self.check_every = check_every
        self.subs = Subscribers(db_path)
        self.secret = hashlib.sha256(token.encode()).hexdigest()[:32]
        self.mode = "webhook" if self.public_url else "polling"
        self._http = httpx.AsyncClient(base_url=f"{api_url.rstrip('/')}/bot{token}/", timeout=35, transport=transport)
        self._tasks: list[asyncio.Task] = []
        self._last: dict[tuple[str, str], str] = {}  # (interval, symbol) -> последний сигнал
        self.username: Optional[str] = None
        self.status = "starting"
        self.error: Optional[str] = None

    # ---------- Telegram API ----------
    async def call(self, method: str, **params) -> dict:
        resp = await self._http.post(method, json={k: v for k, v in params.items() if v is not None})
        data = resp.json()
        if not data.get("ok"):
            raise TelegramError(data.get("description", f"HTTP {resp.status_code}"), data.get("error_code"), data.get("parameters"))
        return data.get("result")

    async def send(self, chat_id: int | str, text: str, buttons: Optional[list[list[dict]]] = None) -> bool:
        for attempt in range(3):
            try:
                await self.call(
                    "sendMessage", chat_id=chat_id, text=text, parse_mode="HTML",
                    disable_web_page_preview=True,
                    reply_markup={"inline_keyboard": buttons} if buttons else None,
                )
                return True
            except TelegramError as e:
                if e.code == 429:
                    await asyncio.sleep(int((e.parameters or {}).get("retry_after", 3)))
                    continue
                if e.code in (400, 403):  # пользователь заблокировал бота или чат недоступен
                    if isinstance(chat_id, int):
                        self.subs.set(chat_id, enabled=False)
                    log.info("Чат %s недоступен: %s", chat_id, e)
                    return False
                log.warning("sendMessage: %s", e)
                return False
            except httpx.HTTPError as e:
                log.warning("sendMessage: %s", e)
                await asyncio.sleep(1 + attempt)
        return False

    # ---------- жизненный цикл ----------
    async def start(self) -> None:
        try:
            me = await self.call("getMe")
            self.username = me.get("username")
            await self.call("setMyCommands", commands=[
                {"command": "start", "description": "Открыть терминал и меню"},
                {"command": "signals", "description": "Сигналы прямо сейчас"},
                {"command": "subscribe", "description": "Включить уведомления о сигналах"},
                {"command": "unsubscribe", "description": "Выключить уведомления"},
            ])
            if self.public_url:
                await self.call("setChatMenuButton", menu_button={
                    "type": "web_app", "text": "Терминал", "web_app": {"url": self.app_url()},
                })
                await self.call("setWebhook", url=f"{self.public_url}/api/telegram/webhook",
                                secret_token=self.secret, allowed_updates=["message", "callback_query"],
                                drop_pending_updates=False)
            else:
                await self.call("deleteWebhook", drop_pending_updates=False)
                self._tasks.append(asyncio.create_task(self._polling(), name="tg-polling"))
            self._tasks.append(asyncio.create_task(self._notifier(), name="tg-notifier"))
            self.status = "running"
            log.info("Telegram-бот @%s запущен (%s)", self.username, self.mode)
        except Exception as e:  # неверный токен, нет сети — сайт продолжает работать без бота
            self.status = "error"
            self.error = f"{type(e).__name__}: {e}"
            log.error("Telegram-бот не запущен: %s", self.error)

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        for t in self._tasks:
            try:
                await t
            except (asyncio.CancelledError, Exception):
                pass
        await self._http.aclose()
        self.subs.close()

    def app_url(self, symbol: Optional[str] = None, interval: Optional[str] = None) -> str:
        q = {k: v for k, v in (("symbol", symbol), ("interval", interval)) if v}
        return f"{self.public_url}/tg" + (f"?{urlencode(q)}" if q else "")

    # ---------- входящие ----------
    async def _polling(self) -> None:
        offset = None
        while True:
            try:
                updates = await self.call("getUpdates", offset=offset, timeout=25, allowed_updates=["message", "callback_query"])
                for u in updates:
                    offset = u["update_id"] + 1
                    await self.handle_update(u)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log.warning("getUpdates: %s", e)
                await asyncio.sleep(5)

    def _menu(self, chat_id: int) -> list[list[dict]]:
        enabled, interval = self.subs.get(chat_id)
        rows: list[list[dict]] = []
        if self.public_url:
            rows.append([{"text": "📊 Открыть терминал", "web_app": {"url": self.app_url()}}])
        rows.append([{"text": ("🔔 Уведомления: ВКЛ" if enabled else "🔕 Уведомления: ВЫКЛ"),
                      "callback_data": "unsub" if enabled else "sub"}])
        rows.append([{"text": ("✅ " if i == interval else "") + i, "callback_data": f"tf:{i}"} for i in NOTIFY_INTERVALS])
        rows.append([{"text": "📋 Сигналы сейчас", "callback_data": "signals"}])
        return rows

    def _menu_text(self, chat_id: int) -> str:
        enabled, interval = self.subs.get(chat_id)
        return (
            "<b>Signal Terminal</b> — анализ криптовалют по данным Binance.\n\n"
            "• <b>Терминал</b> — график, сигнал LONG / SHORT / WAIT, разбор условий и демо-счёт.\n"
            f"• <b>Уведомления</b> — сообщу, когда по одной из {len(self.symbols)} монет появится сигнал "
            f"(таймфрейм <b>{interval}</b>, сейчас {'включены' if enabled else 'выключены'}).\n\n"
            f"<i>{DISCLAIMER}</i>"
        )

    async def handle_update(self, u: dict) -> None:
        try:
            if "message" in u:
                msg = u["message"]
                chat_id = msg["chat"]["id"]
                if msg["chat"].get("type") != "private":
                    return
                text = (msg.get("text") or "").strip().split("@")[0]
                if text.startswith("/start") or text == "/menu":
                    await self.send(chat_id, self._menu_text(chat_id), self._menu(chat_id))
                elif text == "/signals":
                    await self._send_signals(chat_id)
                elif text == "/subscribe":
                    _, itv = self.subs.set(chat_id, enabled=True)
                    await self.send(chat_id, f"🔔 Уведомления включены (таймфрейм {itv}). Пришлю, когда появится сигнал.", self._menu(chat_id))
                elif text == "/unsubscribe":
                    self.subs.set(chat_id, enabled=False)
                    await self.send(chat_id, "🔕 Уведомления выключены.", self._menu(chat_id))
                else:
                    await self.send(chat_id, "Нажмите /start, чтобы открыть меню.")
            elif "callback_query" in u:
                await self._handle_callback(u["callback_query"])
        except Exception:
            log.exception("Ошибка обработки обновления Telegram")

    async def _handle_callback(self, cq: dict) -> None:
        data = cq.get("data", "")
        msg = cq.get("message") or {}
        chat_id = msg.get("chat", {}).get("id")
        note = None
        if chat_id is None:
            return
        if data == "sub":
            self.subs.set(chat_id, enabled=True)
            note = "Уведомления включены"
        elif data == "unsub":
            self.subs.set(chat_id, enabled=False)
            note = "Уведомления выключены"
        elif data.startswith("tf:") and data[3:] in NOTIFY_INTERVALS:
            self.subs.set(chat_id, interval=data[3:])
            note = f"Таймфрейм уведомлений: {data[3:]}"
        elif data == "signals":
            await self.call("answerCallbackQuery", callback_query_id=cq["id"], text="Собираю сигналы…")
            await self._send_signals(chat_id)
            return
        try:
            await self.call("answerCallbackQuery", callback_query_id=cq["id"], text=note)
            await self.call("editMessageText", chat_id=chat_id, message_id=msg.get("message_id"),
                            text=self._menu_text(chat_id), parse_mode="HTML",
                            reply_markup={"inline_keyboard": self._menu(chat_id)})
        except TelegramError as e:
            if "not modified" not in str(e):
                log.warning("callback: %s", e)

    async def _send_signals(self, chat_id: int) -> None:
        _, interval = self.subs.get(chat_id)
        results = await self._scan(interval)
        if not results:
            await self.send(chat_id, "⚠️ Сейчас нет связи с Binance — сигналы недоступны. Попробуйте через минуту.")
            return
        icon = {"LONG": "🟢", "SHORT": "🔴", "WAIT": "⚪"}
        lines = [f"<b>Сигналы · {interval}</b>\n"]
        for a in sorted(results, key=lambda r: {"LONG": 0, "SHORT": 1}.get(r["signal"], 2)):
            lines.append(f"{icon[a['signal']]} <b>{base_asset(a['symbol'])}</b> — {a['signal']}  "
                         f"<code>L {a['long_score']} / S {a['short_score']}</code>")
        active = [a for a in results if a["signal"] != "WAIT"]
        if not active:
            lines.append("\nСейчас все пары на WAIT: условия не совпадают. Это нормально — система ждёт подтверждения.")
        lines.append(f"\n<i>{DISCLAIMER}</i>")
        buttons = None
        if self.public_url:
            buttons = [[{"text": "📊 Открыть терминал", "web_app": {"url": self.app_url(interval=interval)}}]]
        await self.send(chat_id, "\n".join(lines), buttons)

    # ---------- уведомления ----------
    async def _scan(self, interval: str) -> list[dict]:
        sem = asyncio.Semaphore(4)

        async def one(sym: str) -> Optional[dict]:
            async with sem:
                try:
                    return await self.analyze(sym, interval)
                except Exception as e:
                    log.debug("анализ %s %s: %s", sym, interval, e)
                    return None

        return [r for r in await asyncio.gather(*(one(s) for s in self.symbols)) if r]

    def signal_message(self, a: dict) -> tuple[str, list[list[dict]]]:
        t = a["trade"] or {}
        side = a["signal"]
        head = "🟢 <b>LONG · ВВЕРХ</b>" if side == "LONG" else "🔴 <b>SHORT · ВНИЗ</b>"
        entry, sl, tp = t.get("entry"), t.get("stop_loss"), t.get("take_profit")
        pct = lambda x: f"{(x - entry) / entry * 100:+.2f}%"  # noqa: E731
        text = (
            f"{head}\n<b>{base_asset(a['symbol'])}/USDT · {a['interval']}</b>\n\n"
            f"Оценка условий: <b>{a['long_score'] if side == 'LONG' else a['short_score']}/100</b> "
            f"(против: {a['short_score'] if side == 'LONG' else a['long_score']})\n"
            f"Вход: <code>{fmt_price(entry)}</code>\n"
            f"Стоп-лосс: <code>{fmt_price(sl)}</code> ({pct(sl)})\n"
            f"Тейк-профит: <code>{fmt_price(tp)}</code> ({pct(tp)})\n"
            f"Прибыль / риск: <b>1 : {t.get('risk_reward', 0):.2f}</b>\n\n"
            f"<i>{html.escape(DISCLAIMER)}</i>"
        )
        buttons = []
        if self.public_url:
            buttons = [[{"text": "📊 Открыть анализ", "web_app": {"url": self.app_url(a["symbol"], a["interval"])}}]]
        return text, buttons

    async def check_once(self) -> int:
        """Один проход: ищет новые сигналы и рассылает. Возвращает число отправленных сообщений."""
        subs = self.subs.active()
        intervals = {itv for _, itv in subs}
        if self.channel_id:
            intervals.add(self.channel_interval)
        sent = 0
        for interval in intervals:
            for a in await self._scan(interval):
                key = (interval, a["symbol"])
                prev = self._last.get(key)
                self._last[key] = a["signal"]
                if prev is None or a["signal"] == prev or a["signal"] == "WAIT" or not a.get("trade"):
                    continue  # первый проход — только запоминаем; WAIT не рассылаем
                text, buttons = self.signal_message(a)
                for chat_id, itv in subs:
                    if itv == interval and await self.send(chat_id, text, buttons):
                        sent += 1
                        await asyncio.sleep(0.05)
                if self.channel_id and interval == self.channel_interval:
                    url_buttons = [[{"text": "📊 Открыть анализ", "url": self.app_url(a["symbol"], a["interval"])}]] if self.public_url else None
                    if await self.send(self.channel_id, text, url_buttons):
                        sent += 1
        return sent

    async def _notifier(self) -> None:
        while True:
            try:
                await self.check_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("Ошибка рассылки сигналов")
            await asyncio.sleep(self.check_every)


class TelegramError(Exception):
    def __init__(self, message: str, code: Optional[int] = None, parameters: Optional[dict] = None):
        super().__init__(message)
        self.code = code
        self.parameters = parameters
