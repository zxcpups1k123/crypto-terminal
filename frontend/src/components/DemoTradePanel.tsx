import { useEffect, useState } from 'react';
import type { Side, TradePlan } from '../types';
import { DEMO_FEE, liquidationPrice, type OpenParams } from '../hooks/useDemoAccount';
import { baseAsset, fmtNum, fmtPrice, pricePrecision } from '../format';

interface Props {
  symbol: string;
  price: number | null;
  priceLive: boolean;
  balance: number;
  equity: number;
  trade: TradePlan | null;
  onOpen: (o: OpenParams) => string | null;
  onOpened: (msg: string) => void;
}

const LEVERAGES = [1, 2, 3, 5, 10];
const parse = (v: string) => {
  const n = Number(v.replace(',', '.').replace(/\s/g, ''));
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
};

export default function DemoTradePanel({ symbol, price, priceLive, balance, equity, trade, onOpen, onOpened }: Props) {
  const [side, setSide] = useState<Side>('LONG');
  const [amount, setAmount] = useState('500');
  const [leverage, setLeverage] = useState(1);
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [fromSignal, setFromSignal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setSl(''); setTp(''); setFromSignal(false); setError(null); }, [symbol]);

  const m = parse(amount);
  const slN = parse(sl);
  const tpN = parse(tp);
  const notional = m && m > 0 ? m * leverage : 0;
  const qty = price && notional ? notional / price : 0;
  const fee = notional * DEMO_FEE;
  const liq = price ? liquidationPrice({ side, entry: price, leverage }) : null;
  const riskAtSl = price && slN !== null && qty ? Math.abs(price - slN) * qty + fee * 2 : null;
  const rewardAtTp = price && tpN !== null && qty ? Math.abs(tpN - price) * qty - fee * 2 : null;
  const slBeyondLiq = liq !== null && slN !== null && (side === 'LONG' ? slN <= liq : slN >= liq);

  const fillFromSignal = () => {
    if (!trade) return;
    const p = pricePrecision(trade.entry);
    setSide(trade.side);
    setSl(trade.stop_loss.toFixed(p));
    setTp(trade.take_profit.toFixed(p));
    setFromSignal(true);
    setError(null);
  };

  /** Размер, при котором срабатывание стопа стоит 1% капитала — главное правило управления риском. */
  const sizeByRisk = () => {
    if (!price || slN === null) { setError('Сначала укажите стоп-лосс.'); return; }
    const dist = Math.abs(price - slN);
    if (dist <= 0) return;
    const q = (equity * 0.01) / (dist + price * DEMO_FEE * 2);
    const margin = Math.min((q * price) / leverage, balance / (1 + DEMO_FEE * leverage));
    setAmount(margin.toFixed(2));
    setError(null);
  };

  const submit = () => {
    if (!price || !priceLive) { setError('Нет живой цены — дождитесь подключения («Поток: онлайн»).'); return; }
    if (m === null) { setError('Укажите сумму.'); return; }
    if (sl.trim() && slN === null) { setError('Стоп-лосс — некорректное число.'); return; }
    if (tp.trim() && tpN === null) { setError('Тейк-профит — некорректное число.'); return; }
    const err = onOpen({ symbol, side, price, margin: m, leverage, stopLoss: slN, takeProfit: tpN, fromSignal });
    setError(err);
    if (!err) {
      onOpened(`${side} ${baseAsset(symbol)} по ${fmtPrice(price)} на ${fmtNum(m)} USDT${leverage > 1 ? ` ×${leverage}` : ''}`);
      setFromSignal(false);
    }
  };

  return (
    <div className="panel p-4 space-y-3 border-accent/40">
      <div className="flex items-center justify-between">
        <div className="panel-title">Демо-сделка · {baseAsset(symbol)}</div>
        <span className="text-[10px] font-bold text-accent border border-accent/50 rounded px-1.5 py-0.5">ВИРТУАЛЬНЫЕ ДЕНЬГИ</span>
      </div>

      <div className="flex justify-between text-xs">
        <span className="text-muted">Свободно: <span className="num text-gray-200">{fmtNum(balance)} USDT</span></span>
        <span className="text-muted">Цена: <span className="num text-gray-200">{fmtPrice(price)}</span></span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button className={`py-2 rounded font-bold text-sm border ${side === 'LONG' ? 'bg-long text-black border-long' : 'border-line text-long hover:bg-long/10'}`}
          onClick={() => setSide('LONG')}>LONG ↑</button>
        <button className={`py-2 rounded font-bold text-sm border ${side === 'SHORT' ? 'bg-short text-white border-short' : 'border-line text-short hover:bg-short/10'}`}
          onClick={() => setSide('SHORT')}>SHORT ↓</button>
      </div>

      <label className="block">
        <span className="text-[10px] text-muted">Сумма (маржа), USDT</span>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.slice(0, 20))} />
      </label>
      <div className="flex gap-1">
        {[10, 25, 50, 100].map((p) => (
          <button key={p} className="btn flex-1" onClick={() => setAmount(((balance / (1 + DEMO_FEE * leverage)) * p / 100).toFixed(2))}>{p}%</button>
        ))}
      </div>

      <div>
        <span className="text-[10px] text-muted">Плечо</span>
        <div className="flex gap-1 mt-0.5">
          {LEVERAGES.map((l) => (
            <button key={l} className={`btn flex-1 ${leverage === l ? 'btn-active' : ''}`} onClick={() => setLeverage(l)}>{l}×</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-[10px] text-muted">Стоп-лосс</span>
          <input className="input" inputMode="decimal" placeholder="необязательно" value={sl} onChange={(e) => { setSl(e.target.value.slice(0, 20)); setFromSignal(false); }} />
        </label>
        <label className="block">
          <span className="text-[10px] text-muted">Тейк-профит</span>
          <input className="input" inputMode="decimal" placeholder="необязательно" value={tp} onChange={(e) => { setTp(e.target.value.slice(0, 20)); setFromSignal(false); }} />
        </label>
      </div>
      <div className="flex gap-1">
        <button className="btn flex-1" onClick={fillFromSignal} disabled={!trade} title={trade ? '' : 'Сейчас нет сигнала с планом сделки'}>Из сигнала</button>
        <button className="btn flex-1" onClick={sizeByRisk} title="Сумма, при которой стоп-лосс стоит 1% капитала">Риск 1%</button>
      </div>

      {notional > 0 && price && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <span className="text-muted">Объём позиции</span><span className="num text-right">{fmtNum(notional)} USDT</span>
          <span className="text-muted">Количество</span><span className="num text-right">{fmtNum(qty, qty >= 100 ? 2 : 6)} {baseAsset(symbol)}</span>
          <span className="text-muted">Комиссия входа</span><span className="num text-right">{fmtNum(fee)} USDT</span>
          {liq !== null && <><span className="text-muted">Ликвидация</span><span className="num text-right text-wait">{fmtPrice(liq, price)}</span></>}
          {riskAtSl !== null && <><span className="text-muted">Убыток при стопе</span><span className="num text-right text-short">−{fmtNum(riskAtSl)} ({fmtNum(riskAtSl / equity * 100)}%)</span></>}
          {rewardAtTp !== null && <><span className="text-muted">Результат при цели</span><span className={`num text-right ${rewardAtTp > 0 ? 'text-long' : 'text-short'}`}>{rewardAtTp > 0 ? '+' : ''}{fmtNum(rewardAtTp)}</span></>}
        </div>
      )}
      {rewardAtTp !== null && rewardAtTp <= 0 && <div className="text-xs text-wait">Цель слишком близко: комиссии больше прибыли.</div>}
      {slBeyondLiq && <div className="text-xs text-wait">Стоп-лосс дальше цены ликвидации — позицию закроет ликвидация. Уменьшите плечо.</div>}
      {riskAtSl !== null && riskAtSl / equity > 0.03 && <div className="text-xs text-wait">Риск больше 3% капитала на одну сделку — это много.</div>}
      {slN === null && <div className="text-[11px] text-muted">Совет: всегда ставьте стоп-лосс — так учатся управлять риском.</div>}
      {error && <div className="text-xs text-short">{error}</div>}

      <button
        className={`w-full py-2.5 rounded font-bold text-sm disabled:opacity-40 ${side === 'LONG' ? 'bg-long text-black hover:bg-long/90' : 'bg-short text-white hover:bg-short/90'}`}
        onClick={submit}
        disabled={!price || !priceLive}
      >
        {side === 'LONG' ? 'Открыть LONG (купить)' : 'Открыть SHORT (продать)'}
      </button>
      <div className="text-[10px] text-muted leading-snug">
        Демо: реальные цены Binance, виртуальный баланс. Исполнение по текущей цене без проскальзывания, комиссия {DEMO_FEE * 100}% за вход и выход.
        Счёт хранится в этом браузере.
      </div>
    </div>
  );
}
