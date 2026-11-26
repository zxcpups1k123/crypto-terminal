import type { HistoryItem } from '../types';
import { baseAsset, fmtDateTime, fmtNum, fmtPrice, signalColor } from '../format';

interface Props {
  items: HistoryItem[];
  error: string | null;
  onlyCurrent: boolean;
  onToggleScope: () => void;
  onRefresh: () => void;
  onSelect: (symbol: string) => void;
}

export default function SignalHistory({ items, error, onlyCurrent, onToggleScope, onRefresh, onSelect }: Props) {
  return (
    <div className="panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="panel-title">История сигналов</div>
        <div className="flex gap-1">
          <button className={`btn ${onlyCurrent ? 'btn-active' : ''}`} onClick={onToggleScope}>
            {onlyCurrent ? 'Текущая пара' : 'Все пары'}
          </button>
          <button className="btn" onClick={onRefresh}>Обновить</button>
        </div>
      </div>
      {error && <div className="text-sm text-short mb-2">{error}</div>}
      {items.length === 0 && !error && (
        <div className="text-sm text-muted">Записей пока нет. Запись появляется, когда сигнал по паре и таймфрейму меняется.</div>
      )}
      {items.length > 0 && (
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-xs">
            <thead className="text-muted sticky top-0 bg-panel">
              <tr className="text-left">
                <th className="py-1 pr-2 font-medium">Время</th>
                <th className="py-1 pr-2 font-medium">Пара</th>
                <th className="py-1 pr-2 font-medium">ТФ</th>
                <th className="py-1 pr-2 font-medium">Сигнал</th>
                <th className="py-1 pr-2 font-medium">L/S</th>
                <th className="py-1 pr-2 font-medium text-right">Цена</th>
                <th className="py-1 pr-2 font-medium text-right">SL</th>
                <th className="py-1 pr-2 font-medium text-right">TP</th>
                <th className="py-1 font-medium text-right">R:R</th>
              </tr>
            </thead>
            <tbody>
              {items.map((h) => (
                <tr key={h.id} className="border-t border-line/60 hover:bg-panel2 cursor-pointer" onClick={() => onSelect(h.symbol)} title={h.summary ?? ''}>
                  <td className="py-1.5 pr-2 num whitespace-nowrap">{fmtDateTime(h.created_at)}</td>
                  <td className="py-1.5 pr-2 font-semibold">{baseAsset(h.symbol)}</td>
                  <td className="py-1.5 pr-2">{h.interval}</td>
                  <td className={`py-1.5 pr-2 font-bold ${signalColor[h.signal]}`}>{h.signal}</td>
                  <td className="py-1.5 pr-2 num">{h.long_score}/{h.short_score}</td>
                  <td className="py-1.5 pr-2 num text-right">{fmtPrice(h.entry ?? h.price)}</td>
                  <td className="py-1.5 pr-2 num text-right text-short">{fmtPrice(h.stop_loss, h.entry ?? undefined)}</td>
                  <td className="py-1.5 pr-2 num text-right text-long">{fmtPrice(h.take_profit, h.entry ?? undefined)}</td>
                  <td className="py-1.5 num text-right">{h.risk_reward ? fmtNum(h.risk_reward) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
