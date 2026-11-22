import type { Analysis } from '../types';
import { fmtDateTime, fmtNum, fmtPrice, signalBg } from '../format';

interface Props {
  analysis: Analysis | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export default function SignalPanel({ analysis: a, loading, error, onRetry }: Props) {
  if (error) {
    return (
      <div className="panel p-4 space-y-3">
        <div className="panel-title">Торговый сигнал</div>
        <div className="rounded border border-short/40 bg-short/10 p-3 text-sm text-short">
          <div className="font-semibold mb-1">Анализ недоступен</div>
          <div className="text-gray-300">{error}</div>
          <div className="text-xs text-muted mt-2">Сигналы не показываются, пока нет реальных данных.</div>
        </div>
        <button className="btn" onClick={onRetry}>Повторить</button>
      </div>
    );
  }
  if (!a) {
    return (
      <div className="panel p-4">
        <div className="panel-title mb-2">Торговый сигнал</div>
        <div className="text-sm text-muted">{loading ? 'Загрузка анализа…' : 'Нет данных'}</div>
      </div>
    );
  }

  const ref = a.indicators?.close;
  const sideForChecks = a.signal !== 'WAIT' ? a.signal : a.long_score >= a.short_score ? 'LONG' : 'SHORT';

  return (
    <div className="panel p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div className="panel-title">Торговый сигнал · {a.interval}</div>
        <button className="btn" onClick={onRetry} disabled={loading}>{loading ? 'Обновление…' : 'Обновить'}</button>
      </div>

      <div className="flex items-center gap-4">
        <div className={`text-2xl font-extrabold border rounded-lg px-4 py-2 ${signalBg[a.signal]}`}>{a.signal}</div>
        <div className="flex-1 space-y-1.5">
          <ScoreBar label="LONG" value={a.long_score} max={a.max_score} threshold={a.threshold} color="bg-long" />
          <ScoreBar label="SHORT" value={a.short_score} max={a.max_score} threshold={a.threshold} color="bg-short" />
        </div>
      </div>

      <p className="text-sm leading-relaxed text-gray-300">{a.summary}</p>

      {a.trade && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Stat label="Вход" value={fmtPrice(a.trade.entry, ref)} />
          <Stat label="Стоп-лосс" value={fmtPrice(a.trade.stop_loss, ref)} tone="text-short"
            hint={`${a.trade.sl_basis} · ${fmtNum(Math.abs(a.trade.entry - a.trade.stop_loss) / a.trade.entry * 100)}%`} />
          <Stat label="Тейк-профит" value={fmtPrice(a.trade.take_profit, ref)} tone="text-long"
            hint={`${a.trade.tp_basis} · ${fmtNum(Math.abs(a.trade.take_profit - a.trade.entry) / a.trade.entry * 100)}%`} />
          <Stat label="Прибыль / риск" value={`1 : ${fmtNum(a.trade.risk_reward)}`} />
        </div>
      )}

      <div>
        <div className="panel-title mb-2">Условия (для {sideForChecks})</div>
        <ul className="space-y-1.5">
          {a.criteria.map((c) => {
            const met = c.supports === sideForChecks;
            const against = c.supports !== null && c.supports !== sideForChecks;
            return (
              <li key={c.key} className="flex gap-2 text-sm">
                <span className={`mt-0.5 w-4 text-center ${met ? 'text-long' : against ? 'text-short' : 'text-muted'}`}>
                  {met ? '✓' : against ? '✗' : '○'}
                </span>
                <div className="flex-1">
                  <div className="flex justify-between gap-2">
                    <span className={met ? 'text-gray-100' : 'text-gray-400'}>{c.name}</span>
                    <span className="num text-xs text-muted whitespace-nowrap">{met ? `+${c.weight}` : `0/${c.weight}`}</span>
                  </div>
                  <div className="text-xs text-muted">{c.detail}</div>
                </div>
              </li>
            );
          })}
          {a.criteria.length === 0 && <li className="text-sm text-muted">Условия не рассчитаны — недостаточно данных.</li>}
        </ul>
      </div>

      {a.gates.length > 0 && (
        <div>
          <div className="panel-title mb-2">Правила допуска сигнала</div>
          <ul className="space-y-1">
            {a.gates.map((g) => (
              <li key={g.name} className="flex gap-2 text-xs">
                <span className={g.passed ? 'text-long' : 'text-short'}>{g.passed ? '✓' : '✗'}</span>
                <span className={g.passed ? 'text-gray-300' : 'text-gray-400'}>{g.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(a.levels.supports.length > 0 || a.levels.resistances.length > 0) && (
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <div className="panel-title mb-1">Сопротивления</div>
            {a.levels.resistances.map((l) => (
              <div key={l.price} className="num text-short">{fmtPrice(l.price, ref)} <span className="text-muted">×{l.touches}</span></div>
            ))}
            {a.levels.resistances.length === 0 && <div className="text-muted">выше не найдено</div>}
          </div>
          <div>
            <div className="panel-title mb-1">Поддержки</div>
            {a.levels.supports.map((l) => (
              <div key={l.price} className="num text-long">{fmtPrice(l.price, ref)} <span className="text-muted">×{l.touches}</span></div>
            ))}
            {a.levels.supports.length === 0 && <div className="text-muted">ниже не найдено</div>}
          </div>
        </div>
      )}

      {a.indicators && (
        <div className="grid grid-cols-3 gap-2 text-xs">
          <Mini label="RSI" value={fmtNum(a.indicators.rsi, 1)} />
          <Mini label="MACD hist" value={fmtNum(a.indicators.macd_hist, 4)} />
          <Mini label="Объём" value={`${fmtNum(a.indicators.volume_ratio)}×`} />
          <Mini label="EMA20" value={fmtPrice(a.indicators.ema20, ref)} />
          <Mini label="EMA50" value={fmtPrice(a.indicators.ema50, ref)} />
          <Mini label="EMA200" value={fmtPrice(a.indicators.ema200, ref)} />
        </div>
      )}

      <div className="text-[11px] text-muted border-t border-line pt-2 space-y-1">
        <div>
          Оценка — это сумма баллов за совпадение технических условий, а не вероятность прибыльной сделки.
          Система не обучена на истории и не предсказывает будущее. Расчёт по закрытым свечам
          {a.candle_time ? ` (последняя: ${fmtDateTime(a.candle_time)})` : ''}, старший ТФ — {a.htf_interval}.
        </div>
        <div>Не является инвестиционной рекомендацией.</div>
      </div>
    </div>
  );
}

function ScoreBar({ label, value, max, threshold, color }: { label: string; value: number; max: number; threshold: number; color: string }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-11 text-muted">{label}</span>
      <div className="relative flex-1 h-2 bg-bg rounded">
        <div className={`absolute inset-y-0 left-0 rounded ${color}`} style={{ width: `${(value / max) * 100}%` }} />
        <div className="absolute inset-y-[-2px] w-px bg-gray-400" style={{ left: `${(threshold / max) * 100}%` }} title={`Порог ${threshold}`} />
      </div>
      <span className="num w-12 text-right">{value}/{max}</span>
    </div>
  );
}

function Stat({ label, value, tone = '', hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <div className="bg-bg border border-line rounded p-2" title={hint}>
      <div className="text-[10px] text-muted">{label}</div>
      <div className={`num text-sm font-semibold ${tone}`}>{value}</div>
      {hint && <div className="text-[10px] text-muted leading-tight mt-0.5">{hint}</div>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-bg border border-line rounded px-2 py-1">
      <div className="text-[10px] text-muted">{label}</div>
      <div className="num">{value}</div>
    </div>
  );
}
