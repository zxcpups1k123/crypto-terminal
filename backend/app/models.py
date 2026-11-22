from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Candle:
    time: int  # время открытия, секунды UTC
    open: float
    high: float
    low: float
    close: float
    volume: float
    close_time_ms: int

    @classmethod
    def from_binance(cls, row: list) -> "Candle":
        return cls(
            time=int(row[0]) // 1000,
            open=float(row[1]),
            high=float(row[2]),
            low=float(row[3]),
            close=float(row[4]),
            volume=float(row[5]),
            close_time_ms=int(row[6]),
        )

    def to_dict(self) -> dict:
        return {
            "time": self.time,
            "open": self.open,
            "high": self.high,
            "low": self.low,
            "close": self.close,
            "volume": self.volume,
        }
