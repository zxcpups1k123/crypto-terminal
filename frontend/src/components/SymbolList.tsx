import type { ListFilter, ScanItem, Ticker } from '../types';
import { baseAsset, fmtCompact, fmtPct, fmtPrice, signalBg } from '../format';

interface Props {
  symbols: string[];
  tickers: Record<string, Ticker>;
  scan: Record<string, ScanItem>;
  scanLoading: boolean;
  scanError: string | null;
  selected: string;
  favorites: string[];
  filter: ListFilter;
  onFilter: (f: ListFilter) => void;
  onSelect: (s: string) => void;
  onToggleFavorite: (s: string) => void;
}

const FILTERS: { id: ListFilter; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'favorites', label: '★ Избранное' },
  { id: 'LONG', label: 'LONG' },
  { id: 'SHORT', label: 'SHORT' },
];

export default function SymbolList(p: Props) {
  const list = p.symbols.filter((s) => {
    if (p.filter === 'favorites') return p.favorites.includes(s);
    if (p.filter === 'LONG' || p.filter === 'SHORT') return p.scan[s]?.signal === p.filter;
    return true;
  });
  const sorted = [...list].sort((a, b) => Number(p.favorites.includes(b)) - Number(p.favorites.includes(a)));

  return (
    <div className="panel flex flex-col min-h-0 h-full">
      <div className="p-3 border-b border-line space-y-2">
        <div className="flex items-center justify-between">
          <span className="panel-title">Рынки</span>
          {p.scanLoading && <span className="text-[10px] text-muted">сканирование…</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} className={`btn ${p.filter === f.id ? 'btn-active' : ''}`} onClick={() => p.onFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        {p.scanError && <div className="text-[11px] text-short">Сканер: {p.scanError}</div>}
      </div>
      <div className="overflow-y-auto min-h-0 flex-1">
        {sorted.length === 0 && (
          <div className="p-4 text-sm text-muted">
            {p.filter === 'favorites' ? 'Нажмите ☆ рядом с монетой, чтобы добавить её в избранное.'
              : p.filter === 'all' ? 'Список пуст.' : `Сейчас нет пар с сигналом ${p.filter} на этом таймфрейме.`}
          </div>
        )}
        {sorted.map((sym) => {
          const t = p.tickers[sym];
          const sc = p.scan[sym];
          const fav = p.favorites.includes(sym);
          const active = sym === p.selected;
          return (
            <div
              key={sym}
              role="button"
              tabIndex={0}
              onClick={() => p.onSelect(sym)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && p.onSelect(sym)}
              className={`flex items-center gap-2 px-3 py-2 border-b border-line/60 cursor-pointer hover:bg-panel2 ${active ? 'bg-panel2 border-l-2 border-l-accent' : ''}`}
            >
              <button
                aria-label={fav ? 'Убрать из избранного' : 'Добавить в избранное'}
                className={`text-base leading-none ${fav ? 'text-wait' : 'text-muted hover:text-gray-300'}`}
                onClick={(e) => { e.stopPropagation(); p.onToggleFavorite(sym); }}
              >
                {fav ? '★' : '☆'}
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-sm">{baseAsset(sym)}</span>
                  <span className="text-[10px] text-muted">/USDT</span>
                </div>
                <div className="text-[10px] text-muted">
                  {t ? `Об. ${fmtCompact(t.quoteVolume)} $` : '—'}
                </div>
              </div>
              <div className="text-right">
                <div className="num text-sm">{t ? fmtPrice(t.price) : '—'}</div>
                <div className={`num text-[11px] ${!t ? 'text-muted' : t.changePct >= 0 ? 'text-long' : 'text-short'}`}>
                  {t ? fmtPct(t.changePct) : ''}
                </div>
              </div>
              <span
                title={sc?.error ?? (sc?.signal ? `LONG ${sc.long_score} / SHORT ${sc.short_score}` : 'нет данных')}
                className={`w-14 text-center text-[10px] font-bold border rounded px-1 py-0.5 ${sc?.signal ? signalBg[sc.signal] : 'text-muted border-line'}`}
              >
                {sc?.signal ?? (sc?.error ? 'ERR' : '…')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
