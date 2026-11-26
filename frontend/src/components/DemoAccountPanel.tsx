import { useState } from 'react';
import type { DemoAccount, DemoCloseReason, DemoPosition } from '../types';
import { DEMO_DEFAULT_BALANCE, demoStats, liquidationPrice, unrealizedPnl } from '../hooks/useDemoAccount';
import { baseAsset, fmtDateTime, fmtNum, fmtPct, fmtPrice } from '../format';

interface Props {
  account: DemoAccount;
  prices: Record<string, number>;
  onClose: (id: string) => void;
  onEditLevels: (id: string, sl: number | null, tp: number | null) => void;
  onReset: (start: number) => void;
  onSelect: (symbol: string) => void;
}

const REASON: Record<DemoCloseReason, string> = {
  manual: 'вручную', sl: 'стоп-лосс', tp: 'тейк-профит', liquidation: 'ликвидация',
};

const pnlClass = (v: number) => (v > 0 ? 'text-long' : v < 0 ? 'text-short' : 'text-gray-300');
const signed = (v: number) => `${v > 0 ? '+' : ''}${fmtNum(v)}`;

export default function DemoAccountPanel({ account, prices, onClose, onEditLevels, onReset, onSelect }: Props) {
  const [tab, setTab] = useState<'open' | 'history'>('open');
  const [confirmReset, setConfirmReset] = useState(false);
  const [startInput, setStartInput] = useState(String(account.startBalance));
  const [editing, setEditing] = useState<string | null>(null);
  const st = demoStats(account, prices);

  return (
    <div className="panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <div className="panel-title">Демо-счёт</div>
          <span className="text-[10px] font-bold text-accent border border-accent/50 rounded px-1.5 py-0.5">ВИРТУАЛЬНЫЕ ДЕНЬГИ</span>
        </div>
        {!confirmReset ? (
          <button className="btn" onClick={() => { setConfirmReset(true); setStartInput(String(account.startBalance)); }}>Начать заново</button>
        ) : (
          <div className="flex items-center gap-1">
            <input className="input !w-24 !py-1 text-xs" inputMode="decimal" value={startInput} onChange={(e) => setStartInput(e.target.value.slice(0, 12))} aria-label="Стартовый баланс" />
            <button className="btn !border-short text-short" onClick={() => {
              const v = Number(startInput.replace(',', '.'));
              onReset(Number.isFinite(v) && v >= 10 && v <= 10_000_000 ? v : DEMO_DEFAULT_BALANCE);
              setConfirmReset(false);
            }}>Сбросить счёт</button>
            <button className="btn" onClick={() => setConfirmReset(false)}>Отмена</button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        <Stat label="Капитал" value={`${fmtNum(st.equity)} $`} sub={fmtPct(st.totalPct)} subClass={pnlClass(st.totalPct)} />
        <Stat label="Свободно" value={`${fmtNum(account.balance)} $`} sub={`в позициях ${fmtNum(st.inPositions)}`} />
        <Stat label="Открытый P&L" value={signed(st.unrealized)} valueClass={pnlClass(st.unrealized)} sub={`закрытые: ${signed(st.realized)}`} subClass={pnlClass(st.realized)} />
        <Stat label="Сделок / прибыльных" value={`${st.trades} / ${st.winRate === null ? '—' : fmtNum(st.winRate, 0) + '%'}`}
          sub={st.profitFactor === null ? 'профит-фактор —' : `профит-фактор ${fmtNum(st.profitFactor)}`} />
      </div>

      <div className="flex gap-1 mb-2">
        <button className={`btn ${tab === 'open' ? 'btn-active' : ''}`} onClick={() => setTab('open')}>Открытые ({account.positions.length})</button>
        <button className={`btn ${tab === 'history' ? 'btn-active' : ''}`} onClick={() => setTab('history')}>История ({account.history.length})</button>
      </div>

      {tab === 'open' && (
        account.positions.length === 0 ? (
          <div className="text-sm text-muted py-2">Открытых сделок нет. Откройте демо-сделку в панели справа (на телефоне — выше).</div>
        ) : (
          <>
          {/* телефон: карточки */}
          <div className="sm:hidden space-y-2">
            {account.positions.map((p) => (
              <PositionCard key={p.id} p={p} price={prices[p.symbol]} onClose={() => onClose(p.id)}
                onSave={(sl, tp) => onEditLevels(p.id, sl, tp)} onSelect={() => onSelect(p.symbol)} />
            ))}
          </div>
          {/* компьютер: таблица */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted text-left">
                <tr>
                  <th className="py-1 pr-2 font-medium">Пара</th>
                  <th className="py-1 pr-2 font-medium text-right">Вход</th>
                  <th className="py-1 pr-2 font-medium text-right">Цена</th>
                  <th className="py-1 pr-2 font-medium text-right">SL / TP</th>
                  <th className="py-1 pr-2 font-medium text-right">P&L</th>
                  <th className="py-1 font-medium" />
                </tr>
              </thead>
              <tbody>
                {account.positions.map((p) => (
                  <PositionRow key={p.id} p={p} price={prices[p.symbol]} editing={editing === p.id}
                    onEdit={() => setEditing(editing === p.id ? null : p.id)}
                    onSave={(sl, tp) => { onEditLevels(p.id, sl, tp); setEditing(null); }}
                    onClose={() => onClose(p.id)} onSelect={() => onSelect(p.symbol)} />
                ))}
              </tbody>
            </table>
          </div>
          </>
        )
      )}

      {tab === 'history' && (
        account.history.length === 0 ? (
          <div className="text-sm text-muted py-2">Закрытых сделок пока нет.</div>
        ) : (
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-xs">
              <thead className="text-muted text-left sticky top-0 bg-panel">
                <tr>
                  <th className="py-1 pr-2 font-medium">Закрыта</th>
                  <th className="py-1 pr-2 font-medium">Пара</th>
                  <th className="py-1 pr-2 font-medium text-right">Вход → выход</th>
                  <th className="py-1 pr-2 font-medium">Причина</th>
                  <th className="py-1 font-medium text-right">Результат</th>
                </tr>
              </thead>
              <tbody>
                {account.history.map((t) => (
                  <tr key={t.id} className="border-t border-line/60 hover:bg-panel2 cursor-pointer" onClick={() => onSelect(t.symbol)}>
                    <td className="py-1.5 pr-2 num whitespace-nowrap">{fmtDateTime(t.closedAt / 1000)}</td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">
                      <span className={t.side === 'LONG' ? 'text-long' : 'text-short'}>{t.side}</span> {baseAsset(t.symbol)}
                      {t.leverage > 1 && <span className="text-muted"> ×{t.leverage}</span>}
                      {t.fromSignal && <span className="text-accent" title="Открыта по сигналу"> ●</span>}
                    </td>
                    <td className="py-1.5 pr-2 num text-right whitespace-nowrap">{fmtPrice(t.entry)} → {fmtPrice(t.exit, t.entry)}</td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{REASON[t.reason]}</td>
                    <td className={`py-1.5 num text-right whitespace-nowrap ${pnlClass(t.pnl)}`}>
                      {signed(t.pnl)} <span className="text-[10px]">({fmtPct((t.pnl / t.margin) * 100)})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
      <div className="text-[10px] text-muted mt-2">● — сделка открыта по сигналу сайта. Результаты учитывают комиссию 0,1% за вход и выход.</div>
    </div>
  );
}

function validateLevels(p: DemoPosition, price: number | undefined, sl: string, tp: string): { error: string | null; sl: number | null; tp: number | null } {
  const parse = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  const s = parse(sl), t = parse(tp);
  if ((s !== null && !Number.isFinite(s)) || (t !== null && !Number.isFinite(t))) return { error: 'Некорректное число', sl: null, tp: null };
  const ref = price ?? p.entry;
  const d = p.side === 'LONG' ? 1 : -1;
  if (s !== null && (s - ref) * d >= 0) return { error: `Стоп должен быть ${d > 0 ? 'ниже' : 'выше'} текущей цены`, sl: null, tp: null };
  if (t !== null && (t - ref) * d <= 0) return { error: `Цель должна быть ${d > 0 ? 'выше' : 'ниже'} текущей цены`, sl: null, tp: null };
  return { error: null, sl: s, tp: t };
}

function PositionCard({ p, price, onClose, onSave, onSelect }: {
  p: DemoPosition; price: number | undefined; onClose: () => void; onSave: (sl: number | null, tp: number | null) => void; onSelect: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [sl, setSl] = useState(p.stopLoss?.toString() ?? '');
  const [tp, setTp] = useState(p.takeProfit?.toString() ?? '');
  const [err, setErr] = useState<string | null>(null);
  const pnl = price ? unrealizedPnl(p, price) : null;
  const liq = liquidationPrice(p);
  return (
    <div className="rounded-2xl border border-line bg-bg/60 p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <button className="text-left" onClick={onSelect}>
          <div className="text-sm"><span className={`font-black ${p.side === 'LONG' ? 'text-long' : 'text-short'}`}>{p.side}</span>{' '}
            <span className="font-bold">{baseAsset(p.symbol)}</span>{p.leverage > 1 && <span className="text-muted"> ×{p.leverage}</span>}</div>
          <div className="text-[10px] text-muted">{fmtNum(p.margin)} $ · {fmtDateTime(p.openedAt / 1000)}</div>
        </button>
        <div className={`text-right num ${pnl === null ? 'text-muted' : pnlClass(pnl)}`}>
          <div className="text-base font-bold">{pnl === null ? '—' : signed(pnl)}</div>
          {pnl !== null && <div className="text-[10px]">{fmtPct((pnl / p.margin) * 100)}</div>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mt-2 num">
        <span className="text-muted">Вход</span><span className="text-right">{fmtPrice(p.entry)}</span>
        <span className="text-muted">Сейчас</span><span className="text-right">{fmtPrice(price, p.entry)}</span>
        <span className="text-muted">Стоп / цель</span>
        <span className="text-right"><span className="text-short">{p.stopLoss !== null ? fmtPrice(p.stopLoss, p.entry) : '—'}</span> / <span className="text-long">{p.takeProfit !== null ? fmtPrice(p.takeProfit, p.entry) : '—'}</span></span>
        {liq !== null && <><span className="text-muted">Ликвидация</span><span className="text-right text-wait">{fmtPrice(liq, p.entry)}</span></>}
      </div>
      {editing && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-[10px] text-muted">Стоп-лосс<input className="input !py-1 text-xs" inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value.slice(0, 20))} /></label>
          <label className="text-[10px] text-muted">Тейк-профит<input className="input !py-1 text-xs" inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value.slice(0, 20))} /></label>
          {err && <div className="col-span-2 text-short">{err}</div>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 mt-2">
        {editing ? (
          <button className="btn btn-active !py-2" onClick={() => { const v = validateLevels(p, price, sl, tp); setErr(v.error); if (!v.error) { onSave(v.sl, v.tp); setEditing(false); } }}>Сохранить</button>
        ) : (
          <button className="btn !py-2" onClick={() => setEditing(true)}>Изменить SL/TP</button>
        )}
        <button className="btn !py-2 !border-short/60 text-short" onClick={onClose} disabled={!price}>Закрыть</button>
      </div>
    </div>
  );
}

function PositionRow({ p, price, editing, onEdit, onSave, onClose, onSelect }: {
  p: DemoPosition; price: number | undefined; editing: boolean;
  onEdit: () => void; onSave: (sl: number | null, tp: number | null) => void; onClose: () => void; onSelect: () => void;
}) {
  const [sl, setSl] = useState(p.stopLoss?.toString() ?? '');
  const [tp, setTp] = useState(p.takeProfit?.toString() ?? '');
  const [err, setErr] = useState<string | null>(null);
  const pnl = price ? unrealizedPnl(p, price) : null;
  const liq = liquidationPrice(p);

  const save = () => {
    const v = validateLevels(p, price, sl, tp);
    setErr(v.error);
    if (!v.error) onSave(v.sl, v.tp);
  };

  return (
    <>
      <tr className="border-t border-line/60">
        <td className="py-1.5 pr-2 whitespace-nowrap cursor-pointer" onClick={onSelect}>
          <span className={`font-bold ${p.side === 'LONG' ? 'text-long' : 'text-short'}`}>{p.side}</span> {baseAsset(p.symbol)}
          {p.leverage > 1 && <span className="text-muted"> ×{p.leverage}</span>}
          <div className="text-[10px] text-muted">{fmtNum(p.margin)} $ · {fmtDateTime(p.openedAt / 1000)}</div>
        </td>
        <td className="py-1.5 pr-2 num text-right">{fmtPrice(p.entry)}</td>
        <td className="py-1.5 pr-2 num text-right">{fmtPrice(price, p.entry)}</td>
        <td className="py-1.5 pr-2 num text-right whitespace-nowrap">
          <span className="text-short">{p.stopLoss !== null ? fmtPrice(p.stopLoss, p.entry) : '—'}</span>
          {' / '}
          <span className="text-long">{p.takeProfit !== null ? fmtPrice(p.takeProfit, p.entry) : '—'}</span>
          {liq !== null && <div className="text-[10px] text-wait">ликв. {fmtPrice(liq, p.entry)}</div>}
        </td>
        <td className={`py-1.5 pr-2 num text-right whitespace-nowrap ${pnl === null ? 'text-muted' : pnlClass(pnl)}`}>
          {pnl === null ? '—' : signed(pnl)}
          {pnl !== null && <div className="text-[10px]">{fmtPct((pnl / p.margin) * 100)}</div>}
        </td>
        <td className="py-1.5 text-right whitespace-nowrap">
          <button className="btn mr-1" onClick={onEdit}>SL/TP</button>
          <button className="btn !border-short/60 text-short" onClick={onClose} disabled={!price} title={price ? '' : 'Нет текущей цены'}>Закрыть</button>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={6} className="pb-2">
            <div className="flex flex-wrap items-center gap-2 bg-bg border border-line rounded p-2">
              <label className="text-[10px] text-muted">SL <input className="input !w-28 !py-1 text-xs" inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value.slice(0, 20))} /></label>
              <label className="text-[10px] text-muted">TP <input className="input !w-28 !py-1 text-xs" inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value.slice(0, 20))} /></label>
              <button className="btn btn-active" onClick={save}>Сохранить</button>
              <span className="text-[10px] text-muted">Пустое поле — без уровня</span>
              {err && <span className="text-xs text-short">{err}</span>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Stat({ label, value, sub, valueClass = '', subClass = 'text-muted' }: { label: string; value: string; sub?: string; valueClass?: string; subClass?: string }) {
  return (
    <div className="bg-bg border border-line rounded px-2 py-1.5">
      <div className="text-[10px] text-muted">{label}</div>
      <div className={`num text-sm font-semibold ${valueClass}`}>{value}</div>
      {sub && <div className={`num text-[10px] ${subClass}`}>{sub}</div>}
    </div>
  );
}
