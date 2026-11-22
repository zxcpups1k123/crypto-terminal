"""Модульные тесты индикаторов и логики сигналов.
Тестовые ряды свечей генерируются детерминированно и используются ТОЛЬКО в тестах."""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import indicators as ind  # noqa: E402
from app.history import SignalHistory  # noqa: E402
from app.models import Candle  # noqa: E402
from app.signals import MIN_CANDLES, closed_candles, evaluate  # noqa: E402


def make_series(n, start=100.0, drift=0.002, wave=0.01, vol=1000.0, last_vol_mult=1.0):
    candles, price = [], start
    for i in range(n):
        o = price
        c = o * (1 + drift + wave * math.sin(i / 3))
        h, l = max(o, c) * 1.003, min(o, c) * 0.997
        v = vol * (last_vol_mult if i == n - 1 else 1.0)
        candles.append(Candle(i * 3600, o, h, l, c, v, i * 3600 * 1000 + 3599999))
        price = c
    return candles


def test_ema_sma_basic():
    vals = [1, 2, 3, 4, 5, 6]
    assert ind.sma(vals, 3)[2] == 2 and ind.sma(vals, 3)[-1] == 5
    e = ind.ema(vals, 3)
    assert e[1] is None and e[2] == 2 and abs(e[-1] - 5.0) < 1e-9


def test_rsi_bounds():
    up = [float(i) for i in range(1, 40)]
    assert ind.rsi(up)[-1] == 100.0
    down = up[::-1]
    assert ind.rsi(down)[-1] == 0.0


def test_macd_alignment():
    closes = [float(i) for i in range(100)]
    line, sig, hist = ind.macd(closes)
    assert len(line) == len(sig) == len(hist) == 100
    assert line[24] is None and line[25] is not None
    assert sig[33] is not None and sig[32] is None


def test_insufficient_data_is_wait():
    c = make_series(MIN_CANDLES - 1)
    r = evaluate("BTCUSDT", "1h", "4h", c, c)
    assert r["signal"] == "WAIT" and "Недостаточно" in r["summary"]


def test_flat_market_is_wait():
    c = make_series(400, drift=0.0, wave=0.004)
    r = evaluate("BTCUSDT", "1h", "4h", c, c)
    assert r["signal"] == "WAIT"
    assert r["long_score"] + r["short_score"] <= 100


def test_scores_and_trade_consistency():
    up = make_series(400, drift=0.003, wave=0.004, last_vol_mult=2.0)
    r = evaluate("BTCUSDT", "1h", "4h", up, up)
    assert r["long_score"] > r["short_score"]
    if r["signal"] == "LONG":
        t = r["trade"]
        assert t["stop_loss"] < t["entry"] < t["take_profit"]
        assert t["risk_reward"] >= r["min_risk_reward"]
    down = make_series(400, start=500, drift=-0.003, wave=0.004, last_vol_mult=2.0)
    r2 = evaluate("BTCUSDT", "1h", "4h", down, down)
    assert r2["short_score"] > r2["long_score"]
    if r2["signal"] == "SHORT":
        t = r2["trade"]
        assert t["take_profit"] < t["entry"] < t["stop_loss"]


def test_closed_candles_filter():
    c = make_series(5)
    assert len(closed_candles(c, now_ms=c[-1].close_time_ms)) == 4


def test_history_dedup():
    h = SignalHistory(":memory:")
    a = {"symbol": "BTCUSDT", "interval": "1h", "signal": "WAIT", "long_score": 10, "short_score": 0,
         "trade": None, "indicators": {"close": 1.0}, "candle_time": 1, "summary": "x"}
    assert h.record_if_changed(a) is True
    assert h.record_if_changed(a) is False
    assert h.record_if_changed({**a, "signal": "LONG"}) is True
    assert len(h.list("BTCUSDT", "1h", 10)) == 2


def test_long_signal_trade_plan():
    c = make_series(386, drift=0.0005, wave=0.005, last_vol_mult=2.0)
    r = evaluate("BTCUSDT", "1h", "4h", c, c)
    assert r["signal"] == "LONG"
    t = r["trade"]
    assert t["stop_loss"] < t["entry"] < t["take_profit"]
    assert t["risk_reward"] >= 1.5
    assert all(g["passed"] for g in r["gates"])
    assert r["long_score"] >= r["threshold"]
