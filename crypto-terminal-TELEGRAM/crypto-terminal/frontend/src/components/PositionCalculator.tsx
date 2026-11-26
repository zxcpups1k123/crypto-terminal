import { useEffect, useState } from 'react';
import type { TradePlan } from '../types';
import { fmtNum, fmtPrice, pricePrecision } from '../format';

interface Props {
  balance: string;
  riskPct: string;
  onChange: (balance: string, riskPct: string) => void;
  trade: TradePlan | null;
  symbol: string;
  lastPrice: number | null;
}

const parse = (v: string) => {
  const n = Number(v.replace(',', '.').replace(/\s/g, ''));
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
};

export default function PositionCalculator({ balance, riskPct, onChange, trade, symbol, lastPrice }: Props) {
  const [entry, setEntry] = useState('');
  const [stop, setStop] = useState('');
  const [target, setTarget] = useState('');

  const fillFromSignal = () => {
    if (!trade) return;
    const p = pricePrecision(trade.entry);
    setEntry(trade.entry.toFixed(p));
    setStop(trade.stop_loss.toFixed(p));
    setTarget(trade.take_profit.toFixed(p));
  };

  // При смене пары очищаем цены и подставляем план сигнала, если он есть
  useEffect(() => {
    setEntry('');
    setStop('');
    setTarget('');
  }, [symbol]);
  useEffect(() => {
    if (trade) fillFromSignal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trade?.entry, trade?.stop_loss, trade?.take_profit]);

  const b = parse(balance), r = parse(riskPct), e = parse(entry), s = parse(stop), t = parse(target);
  const errors: string[] = [];
  const accountErrors: string[] = [];
  if (b === null || b <= 0) accountErrors.push('Баланс должен быть положительным числом.');
  if (r === null || r <= 0 || r > 100) accountErrors.push('Риск на сделку — число от 0 до 100%.');
  errors.push(...accountErrors);
  if (e === null || e <= 0) errors.push('Укажите цену входа больше нуля.');
  if (s === null || s <= 0) errors.push('Укажите стоп-лосс больше нуля.');
  if (e !== null && s !== null && e === s) errors.push('Стоп-лосс не может совпадать с ценой входа.');
  const side = e !== null && s !== null ? (s < e ? 'LONG' : 'SHORT') : null;
  if (t !== null && e !== null && side && ((side === 'LONG' && t <= e) || (side === 'SHORT' && t >= e)))
    errors.push('Тейк-профит должен быть по направлению сделки.');

  const ok = errors.length === 0 && b !== null && r !== null && e !== null && s !== null;
  const riskAmount = ok ? (b! * r!) / 100 : 0;
  const perUnit = ok ? Math.abs(e! - s!) : 0;
  const qty = ok ? riskAmount / perUnit : 0;
  const notional = qty * (e ?? 0);
  const leverage = ok && b! > 0 ? notional / b! : 0;
  const profit = ok && t !== null ? qty * Math.abs(t - e!) : null;

  return (
    <div className="panel p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="panel-title">Калькулятор позиции</div>
        <button className="btn" onClick={fillFromSignal} disabled={!trade} title={trade ? '' : 'Нет активного сигнала с планом сделки'}>
          Из сигнала
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Баланс, USDT" value={balance} onChange={(v) => onChange(v, riskPct)} />
        <Field label="Риск на сделку, %" value={riskPct} onChange={(v) => onChange(balance, v)} />
        <Field label="Цена входа" value={entry} onChange={setEntry}
          action={lastPrice ? { label: 'тек.', onClick: () => setEntry(lastPrice.toFixed(pricePrecision(lastPrice))) } : undefined} />
        <Field label="Стоп-лосс" value={stop} onChange={setStop} />
        <div className="col-span-2"><Field label="Тейк-профит (необязательно)" value={target} onChange={setTarget} /></div>
      </div>

      {(() => {
        // ошибки баланса/риска видны сразу, ошибки цен — когда пользователь начал их вводить
        const shown = entry || stop ? errors : accountErrors;
        return shown.length > 0 ? (
          <ul className="text-xs text-short space-y-0.5">{shown.map((x) => <li key={x}>• {x}</li>)}</ul>
        ) : null;
      })()}
      {!entry && !stop && <div className="text-xs text-muted">Введите вход и стоп-лосс или подставьте их из сигнала.</div>}

      {ok && (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <Out label="Направление" value={side ?? '—'} tone={side === 'LONG' ? 'text-long' : 'text-short'} />
          <Out label="Риск, USDT" value={fmtNum(riskAmount)} />
          <Out label="Размер позиции" value={`${fmtNum(qty, qty >= 100 ? 2 : 6)} ${symbol.replace('USDT', '')}`} />
          <Out label="Объём позиции, USDT" value={fmtNum(notional)} />
          <Out label="Расстояние до стопа" value={`${fmtNum((perUnit / e!) * 100)}%`} />
          <Out label="Нужное плечо" value={leverage > 1 ? `${fmtNum(leverage, 1)}×` : 'без плеча'} tone={leverage > 1 ? 'text-wait' : ''} />
          {profit !== null && <Out label="Потенц. прибыль, USDT" value={fmtNum(profit)} tone="text-long" />}
          {profit !== null && <Out label="Прибыль / риск" value={`1 : ${fmtNum(profit / riskAmount)}`} />}
        </div>
      )}
      {ok && r! > 2 && <div className="text-xs text-wait">Риск больше 2% от баланса на одну сделку считается высоким.</div>}
      {ok && <div className="text-[11px] text-muted">Комиссии и проскальзывание не учтены. Вход {fmtPrice(e!)}, стоп {fmtPrice(s!, e!)}.</div>}
    </div>
  );
}

function Field({ label, value, onChange, action }: { label: string; value: string; onChange: (v: string) => void; action?: { label: string; onClick: () => void } }) {
  return (
    <label className="block">
      <span className="flex justify-between text-[10px] text-muted mb-0.5">
        {label}
        {action && <button type="button" className="text-accent hover:underline" onClick={action.onClick}>{action.label}</button>}
      </span>
      <input className="input" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.slice(0, 24))} />
    </label>
  );
}

function Out({ label, value, tone = '' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="bg-bg border border-line rounded px-2 py-1.5">
      <div className="text-[10px] text-muted">{label}</div>
      <div className={`num ${tone}`}>{value}</div>
    </div>
  );
}
