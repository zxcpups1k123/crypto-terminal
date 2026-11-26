"""Тесты Telegram-бота на имитации Bot API (без сети)."""
import asyncio
import json
import os
import sys

import httpx

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app.telegram_bot import TelegramBot  # noqa: E402


class FakeTelegram:
    def __init__(self):
        self.calls = []
        self.blocked = set()

    def handler(self, request: httpx.Request) -> httpx.Response:
        method = request.url.path.rsplit("/", 1)[-1]
        body = json.loads(request.content or b"{}")
        self.calls.append((method, body))
        if method == "getMe":
            return httpx.Response(200, json={"ok": True, "result": {"username": "test_signals_bot"}})
        if method == "sendMessage" and body.get("chat_id") in self.blocked:
            return httpx.Response(403, json={"ok": False, "error_code": 403, "description": "Forbidden: bot was blocked by the user"})
        return httpx.Response(200, json={"ok": True, "result": True if method != "sendMessage" else {"message_id": 1}})

    def sent(self):
        return [b for m, b in self.calls if m == "sendMessage"]


def make_bot(fake, analysis_by_symbol, public_url="https://signals.example.com", channel=None):
    async def analyze(symbol, interval):
        a = analysis_by_symbol[symbol]
        return {**a, "symbol": symbol, "interval": interval}
    return TelegramBot("123:ABC", public_url, ":memory:", analyze, list(analysis_by_symbol),
                       channel_id=channel, transport=httpx.MockTransport(fake.handler), check_every=3600)


WAIT = {"signal": "WAIT", "long_score": 40, "short_score": 20, "trade": None}
LONG = {"signal": "LONG", "long_score": 80, "short_score": 0,
        "trade": {"entry": 60000.0, "stop_loss": 59000.0, "take_profit": 62000.0, "risk_reward": 2.0}}


def run(coro):
    return asyncio.run(coro)


def test_start_sets_webhook_menu_and_commands():
    fake = FakeTelegram()
    bot = make_bot(fake, {"BTCUSDT": WAIT})
    async def go():
        await bot.start()
        await bot.stop()
    run(go())
    methods = [m for m, _ in fake.calls]
    assert "setWebhook" in methods and "setChatMenuButton" in methods and "setMyCommands" in methods
    wh = dict(fake.calls)["setWebhook"]
    assert wh["url"] == "https://signals.example.com/api/telegram/webhook" and wh["secret_token"] == bot.secret
    menu = dict(fake.calls)["setChatMenuButton"]["menu_button"]
    assert menu["web_app"]["url"] == "https://signals.example.com/tg"
    assert bot.username == "test_signals_bot" and bot.mode == "webhook"


def test_start_command_shows_menu_with_web_app_button():
    fake = FakeTelegram()
    bot = make_bot(fake, {"BTCUSDT": WAIT})
    run(bot.handle_update({"message": {"chat": {"id": 7, "type": "private"}, "text": "/start"}}))
    msg = fake.sent()[-1]
    kb = msg["reply_markup"]["inline_keyboard"]
    assert kb[0][0]["web_app"]["url"] == "https://signals.example.com/tg"
    assert "Не инвестиционная рекомендация" in msg["text"]


def test_subscribe_via_button_and_timeframe():
    fake = FakeTelegram()
    bot = make_bot(fake, {"BTCUSDT": WAIT})
    cq = lambda data: {"callback_query": {"id": "q", "data": data, "message": {"chat": {"id": 7}, "message_id": 5}}}  # noqa: E731
    run(bot.handle_update(cq("sub")))
    run(bot.handle_update(cq("tf:4h")))
    assert bot.subs.get(7) == (True, "4h")
    run(bot.handle_update(cq("unsub")))
    assert bot.subs.get(7) == (False, "4h")
    assert any(m == "editMessageText" for m, _ in fake.calls)


def test_notification_only_on_new_signal():
    fake = FakeTelegram()
    data = {"BTCUSDT": dict(WAIT), "ETHUSDT": dict(WAIT)}
    bot = make_bot(fake, data, channel="@my_channel")
    bot.subs.set(7, enabled=True, interval="1h")
    assert run(bot.check_once()) == 0                      # первый проход — только запоминаем
    data["BTCUSDT"].update(LONG)
    assert run(bot.check_once()) == 2                      # подписчик + канал
    msgs = fake.sent()
    assert "LONG" in msgs[0]["text"] and "60 000.00" in msgs[0]["text"] and "+3.33%" in msgs[0]["text"]
    assert msgs[0]["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"].endswith("/tg?symbol=BTCUSDT&interval=1h")
    assert "url" in msgs[1]["reply_markup"]["inline_keyboard"][0][0]   # в канале — обычная ссылка
    assert run(bot.check_once()) == 0                      # тот же сигнал повторно не шлём


def test_blocked_user_is_unsubscribed():
    fake = FakeTelegram()
    fake.blocked.add(7)
    data = {"BTCUSDT": dict(WAIT)}
    bot = make_bot(fake, data)
    bot.subs.set(7, enabled=True, interval="1h")
    run(bot.check_once())
    data["BTCUSDT"].update(LONG)
    run(bot.check_once())
    assert bot.subs.get(7)[0] is False


def test_signals_command_lists_pairs():
    fake = FakeTelegram()
    bot = make_bot(fake, {"BTCUSDT": LONG, "ETHUSDT": WAIT})
    run(bot.handle_update({"message": {"chat": {"id": 9, "type": "private"}, "text": "/signals"}}))
    text = fake.sent()[-1]["text"]
    assert text.index("BTC") < text.index("ETH") and "🟢" in text


def test_polling_mode_without_public_url():
    fake = FakeTelegram()
    bot = make_bot(fake, {"BTCUSDT": WAIT}, public_url=None)
    run(bot.handle_update({"message": {"chat": {"id": 7, "type": "private"}, "text": "/start"}}))
    kb = fake.sent()[-1]["reply_markup"]["inline_keyboard"]
    assert all("web_app" not in b for row in kb for b in row)   # без https-адреса кнопки мини-приложения нет
    assert bot.mode == "polling"
