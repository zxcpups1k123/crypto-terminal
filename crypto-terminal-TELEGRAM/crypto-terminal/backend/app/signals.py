"""Прозрачная система оценки условий и генерации сигналов LONG / SHORT / WAIT.

Важно: оценка — это сумма баллов за выполненные технические условия, а не вероятность
прибыльной сделки. Система не обучалась на исторических данных и не предсказывает будущее.
"""
from __future__ import annotations

import time
from typing import Optional, Sequence

from . import indicators as ind
from .models import Candle

MIN_CANDLES = 210  # EMA200 + запас
MIN_HTF_CANDLES = 205

WEIGHTS = {
    "ema_alignment": 20,
    "price_position": 10,
    "rsi": 15,
    "macd": 20,
    "volume": 15,
    "htf_trend": 20,
}
MAX_SCORE = sum(WEIGHTS.values())  # 100


def fmt(p: float) -> str:
    a = abs(p)
    prec = 2 if a >= 1000 else 3 if a >= 10 else 4 if a >= 1 else 6 if a >= 0.01 else 8
    return f"{p:.{prec}f}"


def closed_candles(candles: Sequence[Candle], now_ms: Optional[int] = None) -> list[Candle]:
    """Оставляет только закрытые свечи — сигнал не «перерисовывается» внутри свечи."""
    now_ms = now_ms if now_ms is not None else int(time.time() * 1000)
    return [c for c in candles if c.close_time_ms < now_ms]


def _criterion(key: str, name: str, supports: Optional[str], detail: str) -> dict:
    return {"key": key, "name": name, "weight": WEIGHTS[key], "supports": supports, "detail": detail}


def _htf_trend(htf: Sequence[Candle]) -> tuple[Optional[str], str]:
    if len(htf) < MIN_HTF_CANDLES:
        return None, f"Недостаточно истории на старшем таймфрейме ({len(htf)} свечей) — условие не засчитывается."
    closes = [c.close for c in htf]
    e50, e200 = ind.ema(closes, 50)[-1], ind.ema(closes, 200)[-1]
    c = closes[-1]
    assert e50 is not None and e200 is not None
    if c > e50 > e200:
        return "LONG", f"Старший ТФ: цена {fmt(c)} выше EMA50 ({fmt(e50)}), EMA50 выше EMA200 ({fmt(e200)}) — восходящий тренд."
    if c < e50 < e200:
        return "SHORT", f"Старший ТФ: цена {fmt(c)} ниже EMA50 ({fmt(e50)}), EMA50 ниже EMA200 ({fmt(e200)}) — нисходящий тренд."
    return None, "Старший ТФ: тренд смешанный (цена и EMA50/EMA200 не выстроены в одну сторону)."


def evaluate(
    symbol: str,
    interval: str,
    htf_interval: str,
    candles: Sequence[Candle],
    htf_candles: Sequence[Candle],
    threshold: int = 70,
    max_opposite: int = 20,
    min_rr: float = 1.5,
) -> dict:
    """candles и htf_candles должны содержать только закрытые свечи."""
    base = {
        "symbol": symbol,
        "interval": interval,
        "htf_interval": htf_interval,
        "signal": "WAIT",
        "long_score": 0,
        "short_score": 0,
        "max_score": MAX_SCORE,
        "threshold": threshold,
        "min_risk_reward": min_rr,
        "criteria": [],
        "gates": [],
        "trade": None,
        "levels": {"supports": [], "resistances": []},
        "indicators": None,
        "reasons": [],
        "summary": "",
        "candle_time": candles[-1].time if candles else None,
        "data_points": len(candles),
        "generated_at": int(time.time()),
    }

    if len(candles) < MIN_CANDLES:
        base["summary"] = (
            f"Недостаточно данных: доступно {len(candles)} закрытых свечей, нужно минимум {MIN_CANDLES} "
            "для расчёта EMA200. Сигнал не формируется — WAIT."
        )
        base["reasons"] = [base["summary"]]
        return base

    closes = [c.close for c in candles]
    volumes = [c.volume for c in candles]
    e20, e50, e200 = (ind.ema(closes, p)[-1] for p in (20, 50, 200))
    rsi_v = ind.rsi(closes)[-1]
    m_line, m_sig, m_hist = ind.macd(closes)
    atr_v = ind.atr(candles)[-1]
    last = candles[-1]
    vol_avg = sum(volumes[-21:-1]) / 20
    vol_ratio = last.volume / vol_avg if vol_avg > 0 else 0.0

    assert None not in (e20, e50, e200, rsi_v, m_line[-1], m_sig[-1], m_hist[-1], m_hist[-2], atr_v)
    price = last.close
    criteria: list[dict] = []

    # 1. Выстраивание EMA
    if e20 > e50 > e200:
        criteria.append(_criterion("ema_alignment", "Направление EMA 20/50/200", "LONG",
                                   f"EMA20 ({fmt(e20)}) > EMA50 ({fmt(e50)}) > EMA200 ({fmt(e200)}) — восходящая структура."))
    elif e20 < e50 < e200:
        criteria.append(_criterion("ema_alignment", "Направление EMA 20/50/200", "SHORT",
                                   f"EMA20 ({fmt(e20)}) < EMA50 ({fmt(e50)}) < EMA200 ({fmt(e200)}) — нисходящая структура."))
    else:
        criteria.append(_criterion("ema_alignment", "Направление EMA 20/50/200", None,
                                   "EMA не выстроены в одну сторону — явного тренда нет."))

    # 2. Положение цены относительно EMA50/EMA200
    if price > e50 and price > e200:
        criteria.append(_criterion("price_position", "Цена относительно EMA50 и EMA200", "LONG",
                                   f"Цена {fmt(price)} выше EMA50 и EMA200."))
    elif price < e50 and price < e200:
        criteria.append(_criterion("price_position", "Цена относительно EMA50 и EMA200", "SHORT",
                                   f"Цена {fmt(price)} ниже EMA50 и EMA200."))
    else:
        criteria.append(_criterion("price_position", "Цена относительно EMA50 и EMA200", None,
                                   f"Цена {fmt(price)} находится между EMA50 и EMA200."))

    # 3. RSI
    if 50 <= rsi_v <= 70:
        criteria.append(_criterion("rsi", "Подтверждение RSI (14)", "LONG",
                                   f"RSI {rsi_v:.1f}: бычий импульс без перекупленности."))
    elif 30 <= rsi_v < 50:
        criteria.append(_criterion("rsi", "Подтверждение RSI (14)", "SHORT",
                                   f"RSI {rsi_v:.1f}: медвежий импульс без перепроданности."))
    elif rsi_v > 70:
        criteria.append(_criterion("rsi", "Подтверждение RSI (14)", None,
                                   f"RSI {rsi_v:.1f}: перекупленность — покупать поздно, продавать против импульса."))
    else:
        criteria.append(_criterion("rsi", "Подтверждение RSI (14)", None,
                                   f"RSI {rsi_v:.1f}: перепроданность — продавать поздно, покупать против импульса."))

    # 4. MACD
    hist_now, hist_prev = m_hist[-1], m_hist[-2]
    if m_line[-1] > m_sig[-1] and hist_now > hist_prev:
        criteria.append(_criterion("macd", "Подтверждение MACD (12, 26, 9)", "LONG",
                                   "MACD выше сигнальной линии, гистограмма растёт — импульс усиливается вверх."))
    elif m_line[-1] < m_sig[-1] and hist_now < hist_prev:
        criteria.append(_criterion("macd", "Подтверждение MACD (12, 26, 9)", "SHORT",
                                   "MACD ниже сигнальной линии, гистограмма снижается — импульс усиливается вниз."))
    else:
        side = "выше" if m_line[-1] > m_sig[-1] else "ниже"
        criteria.append(_criterion("macd", "Подтверждение MACD (12, 26, 9)", None,
                                   f"MACD {side} сигнальной линии, но импульс ослабевает — подтверждения нет."))

    # 5. Объём
    candle_dir = "LONG" if last.close > last.open else "SHORT" if last.close < last.open else None
    candle_word = {"LONG": "бычья", "SHORT": "медвежья", None: "без направления"}[candle_dir]
    if vol_ratio >= 1.2 and candle_dir:
        criteria.append(_criterion("volume", "Объём торгов", candle_dir,
                                   f"Объём последней закрытой свечи в {vol_ratio:.2f}× выше среднего за 20 свечей, свеча {candle_word}."))
    else:
        criteria.append(_criterion("volume", "Объём торгов", None,
                                   f"Объём {vol_ratio:.2f}× от среднего за 20 свечей (нужно ≥ 1.2×), свеча {candle_word} — движение объёмом не подтверждено."))

    # 6. Тренд старшего таймфрейма
    htf_side, htf_detail = _htf_trend(htf_candles)
    criteria.append(_criterion("htf_trend", f"Тренд старшего таймфрейма ({htf_interval})", htf_side, htf_detail))

    long_score = sum(c["weight"] for c in criteria if c["supports"] == "LONG")
    short_score = sum(c["weight"] for c in criteria if c["supports"] == "SHORT")
    by_key = {c["key"]: c for c in criteria}

    supports, resistances = ind.support_resistance(candles, atr_v)
    base.update(
        long_score=long_score,
        short_score=short_score,
        criteria=criteria,
        levels={"supports": supports, "resistances": resistances},
        indicators={
            "close": price, "ema20": e20, "ema50": e50, "ema200": e200, "rsi": rsi_v,
            "macd": m_line[-1], "macd_signal": m_sig[-1], "macd_hist": hist_now,
            "atr": atr_v, "volume_ratio": vol_ratio,
        },
    )

    side = "LONG" if long_score >= short_score else "SHORT"
    score, opposite = (long_score, short_score) if side == "LONG" else (short_score, long_score)
    opp_side = "SHORT" if side == "LONG" else "LONG"
    side_ru = "LONG" if side == "LONG" else "SHORT"

    gates = [
        {"name": f"Оценка за {side_ru} ≥ {threshold} (сейчас {score})", "passed": score >= threshold},
        {"name": f"Баллы за {opp_side} ≤ {max_opposite} (сейчас {opposite})", "passed": opposite <= max_opposite},
        {"name": "EMA выстроены в сторону сделки", "passed": by_key["ema_alignment"]["supports"] == side},
        {"name": "Старший ТФ не против сделки", "passed": by_key["htf_trend"]["supports"] != opp_side},
        {
            "name": f"RSI не в зоне экстремума ({'≤ 75' if side == 'LONG' else '≥ 25'}, сейчас {rsi_v:.1f})",
            "passed": rsi_v <= 75 if side == "LONG" else rsi_v >= 25,
        },
    ]
    base["gates"] = gates
    reasons: list[str] = [c["detail"] for c in criteria if c["supports"] == side]

    if not all(g["passed"] for g in gates):
        failed = [g["name"] for g in gates if not g["passed"]]
        base["summary"] = (
            f"Условий недостаточно для входа. Перевес в сторону {side_ru} ({score} из {MAX_SCORE}), "
            f"но не выполнено: {'; '.join(failed)}. Лучше подождать — WAIT."
        )
        base["reasons"] = [base["summary"]] + [c["detail"] for c in criteria]
        return base

    # Расчёт точки входа, стоп-лосса и тейк-профита
    entry = price
    if side == "LONG":
        sup = next((s["price"] for s in supports if entry - s["price"] <= 3 * atr_v), None)
        if sup is not None:
            sl = min(sup - 0.3 * atr_v, entry - 0.5 * atr_v)
            sl_basis = f"под поддержкой {fmt(sup)} с запасом 0.3 ATR"
        else:
            sl = entry - 1.5 * atr_v
            sl_basis = "1.5 ATR ниже входа, близкой поддержки нет"
        risk = entry - sl
        res = next((r["price"] for r in resistances if r["price"] - entry > 0.2 * atr_v), None)
        if res is not None:
            tp = res - 0.1 * atr_v
            tp_basis = f"перед сопротивлением {fmt(res)}"
        else:
            tp = entry + 2 * risk
            tp_basis = "проекция 2R, сопротивлений выше в окне анализа нет"
        reward = tp - entry
    else:
        res = next((r["price"] for r in resistances if r["price"] - entry <= 3 * atr_v), None)
        if res is not None:
            sl = max(res + 0.3 * atr_v, entry + 0.5 * atr_v)
            sl_basis = f"над сопротивлением {fmt(res)} с запасом 0.3 ATR"
        else:
            sl = entry + 1.5 * atr_v
            sl_basis = "1.5 ATR выше входа, близкого сопротивления нет"
        risk = sl - entry
        sup = next((s["price"] for s in supports if entry - s["price"] > 0.2 * atr_v), None)
        if sup is not None:
            tp = sup + 0.1 * atr_v
            tp_basis = f"перед поддержкой {fmt(sup)}"
        else:
            tp = entry - 2 * risk
            tp_basis = "проекция 2R, поддержек ниже в окне анализа нет"
        reward = entry - tp

    rr = reward / risk if risk > 0 else 0.0
    trade = {
        "side": side, "entry": entry, "stop_loss": sl, "take_profit": tp,
        "risk_reward": rr, "sl_basis": sl_basis, "tp_basis": tp_basis,
    }
    rr_gate = {"name": f"Соотношение прибыль/риск ≥ {min_rr} (сейчас {rr:.2f})", "passed": rr >= min_rr and reward > 0}
    base["gates"].append(rr_gate)

    if not rr_gate["passed"]:
        base["summary"] = (
            f"Технические условия за {side_ru} выполнены ({score} из {MAX_SCORE}), но цель слишком близко: "
            f"R:R {rr:.2f} меньше {min_rr}. Вход невыгоден по соотношению риска — WAIT."
        )
        base["reasons"] = [base["summary"]] + reasons
        return base

    base["signal"] = side
    base["trade"] = trade
    direction_word = "рост" if side == "LONG" else "снижение"
    base["summary"] = (
        f"{side_ru}: выполнено условий на {score} из {MAX_SCORE} баллов в пользу {direction_word}а. "
        f"Вход около {fmt(entry)}; стоп {fmt(sl)} — {sl_basis}; цель {fmt(tp)} — {tp_basis}; R:R {rr:.2f}. "
        "Это оценка совпадения индикаторов, а не вероятность прибыли."
    )
    base["reasons"] = reasons
    return base
