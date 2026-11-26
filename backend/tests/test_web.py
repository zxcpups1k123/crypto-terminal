"""Тесты веб-слоя: health, ошибки, раздача фронтенда, проверка Origin у WebSocket.
Binance в этих тестах не нужен (подставлен недоступный адрес)."""
import os
import sys
import tempfile

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

_dist = tempfile.mkdtemp()
os.makedirs(os.path.join(_dist, "assets"))
with open(os.path.join(_dist, "index.html"), "w") as f:
    f.write("<!doctype html><title>t</title><div id=root></div>")
with open(os.path.join(_dist, "assets", "app-abc123.js"), "w") as f:
    f.write("console.log(1)")

os.environ.update(
    FRONTEND_DIST=_dist,
    DB_PATH=os.path.join(_dist, "test.db"),
    BINANCE_REST_URL="http://127.0.0.1:9",
    BINANCE_WS_URL="ws://127.0.0.1:9",
    REQUEST_TIMEOUT="1",
    CORS_ORIGINS="https://allowed.example",
    TELEGRAM_BOT_TOKEN="123:TEST",
    TELEGRAM_API_URL="http://127.0.0.1:9",
    PUBLIC_URL="https://signals.example.com",
)

from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_live(client):
    r = client.get("/api/live")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert r.headers["cache-control"] == "no-cache"


def test_index_and_spa_fallback(client):
    assert "root" in client.get("/").text
    r = client.get("/some/client/route")
    assert r.status_code == 200 and "root" in r.text


def test_assets_cached(client):
    r = client.get("/assets/app-abc123.js")
    assert r.status_code == 200 and "immutable" in r.headers["cache-control"]


def test_api_404_is_json(client):
    r = client.get("/api/does-not-exist")
    assert r.status_code == 404 and r.json()["detail"]


def test_validation_messages(client):
    r = client.get("/api/analysis?symbol=FOO&interval=1h")
    assert r.status_code == 400 and "Неизвестная пара" in r.json()["detail"]
    r = client.get("/api/klines?symbol=BTCUSDT&interval=1h&limit=5")
    assert r.status_code == 422 and isinstance(r.json()["detail"], str)


def test_binance_down_returns_503_not_fake_data(client):
    r = client.get("/api/analysis?symbol=BTCUSDT&interval=1h")
    assert r.status_code == 503 and "Binance" in r.json()["detail"]


def test_ws_same_origin_allowed(client):
    with client.websocket_connect("/ws/market?symbol=BTCUSDT&interval=1h",
                                  headers={"origin": "http://testserver"}) as ws:
        msg = ws.receive_json()
        assert msg["type"] == "status"


def test_ws_listed_origin_allowed(client):
    with client.websocket_connect("/ws/market?symbol=ETHUSDT&interval=4h",
                                  headers={"origin": "https://allowed.example"}) as ws:
        assert ws.receive_json()["type"] == "status"


def test_ws_foreign_origin_rejected(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/market", headers={"origin": "https://evil.example"}) as ws:
            ws.receive_json()


def test_telegram_webhook_requires_secret(client):
    from app.main import state
    assert client.post("/api/telegram/webhook", json={"update_id": 1}).status_code == 403
    r = client.post("/api/telegram/webhook", json={"update_id": 1},
                    headers={"X-Telegram-Bot-Api-Secret-Token": state["bot"].secret})
    assert r.status_code == 200


def test_health_reports_telegram(client):
    t = client.get("/api/health").json()["telegram"]
    assert t["enabled"] is True and t["mode"] == "webhook"
