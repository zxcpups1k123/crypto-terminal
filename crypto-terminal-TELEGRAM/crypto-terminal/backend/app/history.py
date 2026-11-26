"""История сигналов в SQLite. Запись добавляется, когда сигнал по паре/таймфрейму меняется."""
from __future__ import annotations

import os
import sqlite3
import threading
import time
from typing import Optional

SCHEMA = """
CREATE TABLE IF NOT EXISTS signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    interval TEXT NOT NULL,
    signal TEXT NOT NULL,
    long_score INTEGER NOT NULL,
    short_score INTEGER NOT NULL,
    entry REAL,
    stop_loss REAL,
    take_profit REAL,
    risk_reward REAL,
    price REAL,
    candle_time INTEGER,
    created_at INTEGER NOT NULL,
    summary TEXT
);
CREATE INDEX IF NOT EXISTS idx_signals_pair ON signals(symbol, interval, id);
"""


class SignalHistory:
    def __init__(self, path: str):
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def record_if_changed(self, a: dict) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT signal FROM signals WHERE symbol=? AND interval=? ORDER BY id DESC LIMIT 1",
                (a["symbol"], a["interval"]),
            ).fetchone()
            if row and row["signal"] == a["signal"]:
                return False
            t = a.get("trade") or {}
            price = (a.get("indicators") or {}).get("close")
            self._conn.execute(
                "INSERT INTO signals (symbol, interval, signal, long_score, short_score, entry, stop_loss, "
                "take_profit, risk_reward, price, candle_time, created_at, summary) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    a["symbol"], a["interval"], a["signal"], a["long_score"], a["short_score"],
                    t.get("entry"), t.get("stop_loss"), t.get("take_profit"), t.get("risk_reward"),
                    price, a.get("candle_time"), int(time.time()), a.get("summary"),
                ),
            )
            self._conn.commit()
            return True

    def list(self, symbol: Optional[str], interval: Optional[str], limit: int) -> list[dict]:
        query = "SELECT * FROM signals"
        cond, params = [], []
        if symbol:
            cond.append("symbol=?")
            params.append(symbol)
        if interval:
            cond.append("interval=?")
            params.append(interval)
        if cond:
            query += " WHERE " + " AND ".join(cond)
        query += " ORDER BY id DESC LIMIT ?"
        params.append(limit)
        with self._lock:
            return [dict(r) for r in self._conn.execute(query, params).fetchall()]
