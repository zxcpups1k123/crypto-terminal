"""Технические индикаторы на чистом Python. Все функции возвращают списки той же длины,
что и входные данные; там, где значения ещё не определены, стоит None."""
from __future__ import annotations

from typing import Optional, Sequence

from .models import Candle

Series = list[Optional[float]]


def sma(values: Sequence[float], period: int) -> Series:
    out: Series = [None] * len(values)
    total = 0.0
    for i, v in enumerate(values):
        total += v
        if i >= period:
            total -= values[i - period]
        if i >= period - 1:
            out[i] = total / period
    return out


def ema(values: Sequence[float], period: int) -> Series:
    out: Series = [None] * len(values)
    if len(values) < period:
        return out
    k = 2 / (period + 1)
    prev = sum(values[:period]) / period
    out[period - 1] = prev
    for i in range(period, len(values)):
        prev = values[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def _ema_of_optional(values: Series, period: int) -> Series:
    out: Series = [None] * len(values)
    start = next((i for i, v in enumerate(values) if v is not None), None)
    if start is None:
        return out
    tail = [float(v) for v in values[start:]]  # после первого значения пропусков нет
    for j, v in enumerate(ema(tail, period)):
        out[start + j] = v
    return out


def _rsi_value(avg_gain: float, avg_loss: float) -> float:
    if avg_loss == 0:
        return 100.0 if avg_gain > 0 else 50.0
    rs = avg_gain / avg_loss
    return 100 - 100 / (1 + rs)


def rsi(closes: Sequence[float], period: int = 14) -> Series:
    """RSI по Уайлдеру."""
    out: Series = [None] * len(closes)
    if len(closes) <= period:
        return out
    gains = losses = 0.0
    for i in range(1, period + 1):
        d = closes[i] - closes[i - 1]
        gains += max(d, 0.0)
        losses += max(-d, 0.0)
    avg_gain, avg_loss = gains / period, losses / period
    out[period] = _rsi_value(avg_gain, avg_loss)
    for i in range(period + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        avg_gain = (avg_gain * (period - 1) + max(d, 0.0)) / period
        avg_loss = (avg_loss * (period - 1) + max(-d, 0.0)) / period
        out[i] = _rsi_value(avg_gain, avg_loss)
    return out


def macd(closes: Sequence[float], fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[Series, Series, Series]:
    ef, es = ema(closes, fast), ema(closes, slow)
    line: Series = [a - b if a is not None and b is not None else None for a, b in zip(ef, es)]
    sig = _ema_of_optional(line, signal)
    hist: Series = [a - b if a is not None and b is not None else None for a, b in zip(line, sig)]
    return line, sig, hist


def atr(candles: Sequence[Candle], period: int = 14) -> Series:
    n = len(candles)
    out: Series = [None] * n
    if n < period:
        return out
    trs = [candles[0].high - candles[0].low]
    for i in range(1, n):
        c, pc = candles[i], candles[i - 1].close
        trs.append(max(c.high - c.low, abs(c.high - pc), abs(c.low - pc)))
    prev = sum(trs[:period]) / period
    out[period - 1] = prev
    for i in range(period, n):
        prev = (prev * (period - 1) + trs[i]) / period
        out[i] = prev
    return out


def support_resistance(
    candles: Sequence[Candle], atr_value: float, window: int = 5, lookback: int = 300, max_levels: int = 3
) -> tuple[list[dict], list[dict]]:
    """Ищет локальные экстремумы (фракталы) и объединяет близкие в уровни.
    Возвращает (поддержки ниже цены по убыванию, сопротивления выше цены по возрастанию)."""
    data = list(candles[-lookback:])
    if len(data) < window * 2 + 1 or atr_value <= 0:
        return [], []
    pivots: list[float] = []
    for i in range(window, len(data) - window):
        seg = data[i - window : i + window + 1]
        if data[i].high == max(c.high for c in seg):
            pivots.append(data[i].high)
        if data[i].low == min(c.low for c in seg):
            pivots.append(data[i].low)
    if not pivots:
        return [], []

    pivots.sort()
    tolerance = atr_value * 0.5
    clusters: list[list[float]] = [[pivots[0]]]
    for p in pivots[1:]:
        if p - clusters[-1][-1] <= tolerance:
            clusters[-1].append(p)
        else:
            clusters.append([p])

    price = data[-1].close
    levels = [{"price": sum(c) / len(c), "touches": len(c)} for c in clusters]
    supports = sorted((l for l in levels if l["price"] < price), key=lambda l: -l["price"])[:max_levels]
    resistances = sorted((l for l in levels if l["price"] > price), key=lambda l: l["price"])[:max_levels]
    return supports, resistances
