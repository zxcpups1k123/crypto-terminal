import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import type { Analysis, Candle, DemoEvent, HistoryItem, Interval, KlinesResponse, ScanItem, Ticker, Toast } from './types';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useMarketStream } from './hooks/useMarketStream';
import { demoStats, useDemoAccount } from './hooks/useDemoAccount';
import MiniChart from './components/MiniChart';
import DemoTradePanel from './components/DemoTradePanel';
import DemoAccountPanel from './components/DemoAccountPanel';
import SignalHistory from './components/SignalHistory';
import Toasts from './components/Toasts';
import { baseAsset, fmtDateTime, fmtNum, fmtPct, fmtPrice } from './format';
import { haptic, initTelegram, startParams, tg } from './telegram';

const INTERVALS: Interval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const SECONDS: Record<Interval, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
type Tab = 'signal' | 'demo' | 'history';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Неизвестная ошибка');

function usePolling(fn: () => void, ms: number, deps: unknown[]) {
  useEffect(() => {
    let last = 0;
    const tick = () => { if (document.visibilityState !== 'hidden') { last = Date.now(); fn(); } };
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - last > Math.min(ms, 15000)) tick(); };
    tick();
    const id = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Секунды до закрытия текущей свечи (свечи Binance выровнены по UTC). */
function useCandleCountdown(interval: Interval) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const step = SECONDS[interval];
    const tick = () => { const now = Date.now() / 1000; setLeft(Math.max(0, Math.ceil((Math.floor(now / step) + 1) * step - now))); };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [interval]);
  return left;
}

const fmtCountdown = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
};

export default function MobileApp() {
  const start = useMemo(startParams, []);
  const [prefs, setPrefs] = useLocalStorage('cst.mobile.v1', { symbol: 'BTCUSDT', interval: '1h' as Interval });
  const [symbol, setSymbol] = useState(start.symbol ?? prefs.symbol);
  const [interval, setIntervalState] = useState<Interval>(
    INTERVALS.includes(start.interval as Interval) ? (start.interval as Interval) : INTERVALS.includes(prefs.interval) ? prefs.interval : '1h');
  const [tab, setTab] = useState<Tab>('signal');
  const [showAll, setShowAll] = useState(false);

  const [symbols, setSymbols] = useState<string[]>([]);
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [klines, setKlines] = useState<KlinesResponse | null>(null);
  const [live, setLive] = useState<Candle | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [scan, setScan] = useState<Record<string, ScanItem>>({});
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAll, setHistoryAll] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const reqKey = useRef('');
  const prevSignal = useRef<string | null>(null);

  useEffect(() => { initTelegram(); }, []);
  useEffect(() => { setPrefs({ symbol, interval }); }, [symbol, interval, setPrefs]);

  const pushToast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
    window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 6000);
  }, []);

  // ---- данные ----
  useEffect(() => {
    api.symbols().then((r) => {
      setSymbols(r.symbols);
      if (!r.symbols.includes(symbol)) setSymbol(r.symbols[0]);
    }).catch((e) => setError(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  usePolling(() => {
    api.tickers().then((l) => setTickers((p) => { const n = { ...p }; l.forEach((t) => (n[t.symbol] = t)); return n; })).catch(() => {});
  }, 60000, []);

  const key = `${symbol}|${interval}`;
  reqKey.current = key;
  useEffect(() => { setKlines(null); setLive(null); setAnalysis(null); setError(null); prevSignal.current = null; }, [key]);

  const loadKlines = useCallback(() => {
    const k = `${symbol}|${interval}`;
    api.klines(symbol, interval, 300).then((d) => reqKey.current === k && setKlines(d)).catch((e) => reqKey.current === k && setError(errMsg(e)));
  }, [symbol, interval]);

  const loadAnalysis = useCallback(() => {
    const k = `${symbol}|${interval}`;
    setLoading(true);
    api.analysis(symbol, interval)
      .then((a) => {
        if (reqKey.current !== k) return;
        if (prevSignal.current && prevSignal.current !== a.signal) haptic.notify(a.signal === 'WAIT' ? 'warning' : 'success');
        prevSignal.current = a.signal;
        setAnalysis(a); setError(null);
      })
      .catch((e) => { if (reqKey.current === k) { setAnalysis(null); setError(errMsg(e)); } })
      .finally(() => reqKey.current === k && setLoading(false));
  }, [symbol, interval]);

  const loadHistory = useCallback(() => {
    api.history(historyAll ? undefined : symbol, undefined, 50).then((h) => { setHistory(h); setHistoryError(null); }).catch((e) => setHistoryError(errMsg(e)));
  }, [symbol, historyAll]);

  usePolling(loadKlines, 60000, [loadKlines]);
  usePolling(loadAnalysis, 30000, [loadAnalysis]);
  useEffect(() => { if (tab === 'history') loadHistory(); }, [tab, loadHistory]);
  usePolling(() => {
    api.scan(interval).then((r) => { const m: Record<string, ScanItem> = {}; r.results.forEach((x) => (m[x.symbol] = x)); setScan(m); }).catch(() => {});
  }, 60000, [interval]);

  const closeTimer = useRef<number>();
  const stream = useMarketStream(symbol, interval, {
    onTicker: (t) => setTickers((p) => ({ ...p, [t.symbol]: { ...p[t.symbol], ...t } })),
    onKline: (c, closed, sym, itv) => {
      if (sym !== symbol || itv !== interval) return;
      setLive(c);
      if (closed) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => { loadKlines(); loadAnalysis(); }, 1500);
      }
    },
  });
  const priceLive = stream.socket === 'open' && stream.upstream === 'connected';

  // ---- демо-счёт ----
  const demo = useDemoAccount();
  const prices = useMemo(() => {
    const m: Record<string, number> = {};
    Object.values(tickers).forEach((t) => { if (t?.price > 0) m[t.symbol] = t.price; });
    if (live && klines?.symbol === symbol) m[symbol] = live.close;
    return m;
  }, [tickers, live, klines, symbol]);
  const demoToast = useCallback((events: DemoEvent[]) => {
    const r = { sl: 'стоп-лосс', tp: 'тейк-профит', liquidation: 'ликвидация', manual: 'закрыта' } as const;
    events.forEach(({ trade: t, offline }) => {
      haptic.notify(t.pnl > 0 ? 'success' : 'error');
      pushToast({
        title: `Демо: ${t.side} ${baseAsset(t.symbol)} — ${r[t.reason]}`,
        body: `${t.pnl > 0 ? '+' : ''}${fmtNum(t.pnl)} USDT${offline ? ' (пока приложение было закрыто)' : ''}`,
        tone: t.pnl > 0 ? 'LONG' : 'SHORT',
      });
    });
  }, [pushToast]);
  useEffect(() => { const ev = demo.checkPrices(prices); if (ev.length) demoToast(ev); }, [prices]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    demo.reconcileOffline((s) => api.klines(s, '1m', 1000).then((r) => r.candles)).then(demoToast).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const st = demoStats(demo.account, prices);

  const countdown = useCandleCountdown(interval);
  const t = tickers[symbol];
  const price = prices[symbol] ?? null;
  const a = analysis;
  const ref = a?.indicators?.close ?? price ?? undefined;

  const selectSymbol = (s: string) => { haptic.tap(); setSymbol(s); setTab('signal'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const statusOk = priceLive && !error;

  return (
    <div className="min-h-[100dvh] text-white pb-28" style={{
      background: 'radial-gradient(120% 60% at 50% -10%, #1b2a55 0%, #0b1328 45%, #070b14 100%)',
      paddingTop: 'env(safe-area-inset-top)',
    }}>
      {/* шапка */}
      <header className="flex items-center justify-between px-4 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-600 grid place-items-center shadow-lg shadow-indigo-900/50">
            <svg width="18" height="18" viewBox="0 0 32 32"><path d="M4 23l7-8 6 5 11-13" stroke="#fff" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          <div>
            <div className="text-[15px] font-extrabold tracking-wide">SIGNAL <span className="text-sky-400">TERMINAL</span></div>
            <div className="text-[10px] text-slate-400 -mt-0.5">Binance Spot · анализ рынка</div>
          </div>
        </div>
        <div className={`flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${statusOk ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10' : 'border-amber-500/40 text-amber-300 bg-amber-500/10'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${statusOk ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'}`} />
          {statusOk ? 'онлайн' : stream.socket === 'open' ? 'Binance…' : 'подключение'}
        </div>
      </header>

      {tab === 'signal' && (
        <main className="px-3 space-y-3">
          {/* монеты */}
          <div className="-mx-3 px-3 flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {symbols.map((s) => {
              const tk = tickers[s];
              const sig = scan[s]?.signal;
              const act = s === symbol;
              return (
                <button key={s} onClick={() => selectSymbol(s)}
                  className={`shrink-0 text-left rounded-2xl px-3 py-2 border transition ${act ? 'bg-sky-500/20 border-sky-400/60 shadow-lg shadow-sky-900/40' : 'bg-white/[0.04] border-white/10'}`}>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm">{baseAsset(s)}</span>
                    {sig && sig !== 'WAIT' && <span className={`text-[9px] font-black px-1 rounded ${sig === 'LONG' ? 'bg-emerald-500 text-black' : 'bg-rose-500'}`}>{sig}</span>}
                  </div>
                  <div className="num text-[11px] text-slate-300">{tk ? fmtPrice(tk.price) : '—'}</div>
                  <div className={`num text-[10px] ${!tk ? 'text-slate-500' : tk.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{tk ? fmtPct(tk.changePct) : ''}</div>
                </button>
              );
            })}
          </div>

          {/* таймфрейм */}
          <div className="grid grid-cols-6 gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/10">
            {INTERVALS.map((i) => (
              <button key={i} onClick={() => { haptic.tap(); setIntervalState(i); }}
                className={`py-1.5 rounded-xl text-xs font-semibold ${i === interval ? 'bg-sky-500 text-white shadow' : 'text-slate-400'}`}>{i}</button>
            ))}
          </div>

          {/* результат анализа */}
          <section className="rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.07] to-white/[0.02] p-3 shadow-2xl shadow-black/40">
            <div className="flex items-start justify-between px-1">
              <div>
                <div className="text-[10px] font-bold tracking-[0.15em] text-slate-400">ТОРГОВЫЙ СЦЕНАРИЙ</div>
                <div className="text-lg font-extrabold">Результат анализа</div>
              </div>
              {a && <span className={`mt-1 text-xs font-black px-3 py-1 rounded-full border ${a.signal === 'LONG' ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300' : a.signal === 'SHORT' ? 'border-rose-400/60 bg-rose-500/15 text-rose-300' : 'border-amber-400/50 bg-amber-500/10 text-amber-300'}`}>{a.signal}</span>}
            </div>
            <div className="mt-2 rounded-2xl bg-[#0a1124] border border-white/5 overflow-hidden relative">
              <div className="absolute left-2 top-1.5 z-10 text-[10px] font-bold text-slate-300">{baseAsset(symbol)}/USDT · {interval}</div>
              <MiniChart data={klines} live={live} trade={a?.trade ?? null} demo={demo.account.positions.filter((p) => p.symbol === symbol)} />
              {!klines && <div className="absolute inset-0 grid place-items-center text-xs text-slate-400">{error ? 'Нет данных' : 'Загрузка графика…'}</div>}
            </div>
          </section>

          {error ? (
            <section className="rounded-3xl p-4 bg-gradient-to-br from-rose-700/40 to-rose-900/40 border border-rose-400/30">
              <div className="font-bold">Анализ недоступен</div>
              <div className="text-sm text-rose-100/90 mt-1">{error}</div>
              <div className="text-xs text-rose-100/60 mt-2">Сигналы не показываются без реальных данных.</div>
              <button className="mt-3 px-4 py-2 rounded-xl bg-white/15 text-sm font-semibold" onClick={() => { loadAnalysis(); loadKlines(); }}>Повторить</button>
            </section>
          ) : (
            <>
              {/* направление */}
              <DirectionCard analysis={a} loading={loading} />

              {/* пересчёт и баланс сил */}
              <section className="rounded-3xl p-4 border border-white/10 bg-gradient-to-br from-slate-700/30 to-slate-900/40">
                <div className="flex items-end justify-between">
                  <div className="text-[11px] font-bold tracking-[0.12em] text-slate-300">ПЕРЕСЧЁТ ЧЕРЕЗ</div>
                  <div className="num text-3xl font-black">{fmtCountdown(countdown)}</div>
                </div>
                {a && (
                  <>
                    <div className="flex items-center gap-2 mt-3 text-[11px]">
                      <span className="text-emerald-300 num w-14">LONG {a.long_score}</span>
                      <div className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden flex">
                        <div className="bg-emerald-400 h-full" style={{ width: `${a.long_score}%` }} />
                        <div className="flex-1" />
                        <div className="bg-rose-500 h-full" style={{ width: `${a.short_score}%` }} />
                      </div>
                      <span className="text-rose-300 num w-16 text-right">SHORT {a.short_score}</span>
                    </div>
                  </>
                )}
                <div className="text-xs text-slate-400 mt-3 leading-snug">
                  Сигнал считается по закрытым свечам. Текущая свеча {interval} закроется через {fmtCountdown(countdown)} — после этого анализ обновится.
                </div>
              </section>

              {/* плитки */}
              <div className="grid grid-cols-3 gap-2">
                <Tile label="Актив" value={`${baseAsset(symbol)}/USDT`} />
                <Tile label="Цена" value={fmtPrice(price)} accent={t ? (t.changePct >= 0 ? 'text-emerald-300' : 'text-rose-300') : ''} />
                <Tile label="24 ч" value={t ? fmtPct(t.changePct) : '—'} accent={t ? (t.changePct >= 0 ? 'text-emerald-300' : 'text-rose-300') : ''} />
              </div>
              {a?.trade && (
                <div className="grid grid-cols-2 gap-2">
                  <Tile label="Вход" value={fmtPrice(a.trade.entry, ref)} />
                  <Tile label="Прибыль / риск" value={`1 : ${fmtNum(a.trade.risk_reward)}`} />
                  <Tile label="Стоп-лосс" value={fmtPrice(a.trade.stop_loss, ref)} accent="text-rose-300"
                    sub={fmtPct((a.trade.stop_loss - a.trade.entry) / a.trade.entry * 100)} />
                  <Tile label="Тейк-профит" value={fmtPrice(a.trade.take_profit, ref)} accent="text-emerald-300"
                    sub={fmtPct((a.trade.take_profit - a.trade.entry) / a.trade.entry * 100)} />
                </div>
              )}

              {/* оценка рынка */}
              {a && (
                <section className="rounded-3xl p-4 border border-white/10 bg-white/[0.04]">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-7 h-7 rounded-lg bg-sky-500/20 border border-sky-400/40 grid place-items-center text-sky-300 text-xs font-black">i</div>
                    <div className="font-bold">Оценка рынка</div>
                  </div>
                  <p className="text-sm text-slate-200 leading-relaxed">{a.summary}</p>
                  <button className="mt-3 text-xs font-semibold text-sky-300" onClick={() => { haptic.tap(); setShowAll((v) => !v); }}>
                    {showAll ? 'Скрыть условия ▲' : `Показать условия (${a.criteria.length}) ▼`}
                  </button>
                  {showAll && (
                    <ul className="mt-2 space-y-2">
                      {a.criteria.map((c) => {
                        const side = a.signal !== 'WAIT' ? a.signal : a.long_score >= a.short_score ? 'LONG' : 'SHORT';
                        const met = c.supports === side, against = c.supports && c.supports !== side;
                        return (
                          <li key={c.key} className="flex gap-2 text-xs">
                            <span className={`mt-0.5 ${met ? 'text-emerald-400' : against ? 'text-rose-400' : 'text-slate-500'}`}>{met ? '✓' : against ? '✗' : '○'}</span>
                            <div className="flex-1">
                              <div className="flex justify-between"><span className="font-semibold text-slate-100">{c.name}</span><span className="num text-slate-400">{met ? `+${c.weight}` : `0/${c.weight}`}</span></div>
                              <div className="text-slate-400">{c.detail}</div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              <button onClick={() => { haptic.impact(); setTab('demo'); window.scrollTo({ top: 0 }); }}
                className="w-full py-3.5 rounded-2xl font-bold bg-gradient-to-r from-sky-500 to-indigo-600 shadow-lg shadow-indigo-900/50">
                Потренироваться на демо-счёте →
              </button>
              <p className="text-[10px] text-slate-500 text-center px-4 leading-snug">
                Оценка — сумма баллов за совпавшие технические условия, а не вероятность прибыли. Не инвестиционная рекомендация.
                {a?.candle_time ? ` Последняя закрытая свеча: ${fmtDateTime(a.candle_time)}.` : ''}
              </p>
            </>
          )}
        </main>
      )}

      {tab === 'demo' && (
        <main className="px-3 space-y-3">
          <div className="rounded-3xl p-4 border border-white/10 bg-gradient-to-br from-indigo-600/30 to-sky-700/20">
            <div className="text-[10px] font-bold tracking-[0.15em] text-sky-200">ДЕМО-СЧЁТ · ВИРТУАЛЬНЫЕ ДЕНЬГИ</div>
            <div className="num text-3xl font-black mt-1">{fmtNum(st.equity)} $</div>
            <div className={`num text-sm ${st.totalPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fmtPct(st.totalPct)} с начала</div>
          </div>
          <div className="dark-panels space-y-3">
            <DemoTradePanel symbol={symbol} price={price} priceLive={priceLive} balance={demo.account.balance} equity={st.equity}
              trade={a?.trade ?? null} onOpen={(o) => { const e = demo.open(o); if (!e) haptic.notify('success'); return e; }}
              onOpened={(m) => pushToast({ title: 'Демо-сделка открыта', body: m, tone: 'info' })} />
            <DemoAccountPanel account={demo.account} prices={prices}
              onClose={(id) => { const p = demo.account.positions.find((x) => x.id === id); const tr = p ? demo.close(id, prices[p.symbol]) : null; if (tr) demoToast([{ trade: tr, offline: false }]); }}
              onEditLevels={demo.updateLevels} onReset={(s) => demo.reset(s)} onSelect={selectSymbol} />
          </div>
        </main>
      )}

      {tab === 'history' && (
        <main className="px-3 dark-panels">
          <SignalHistory items={history} error={historyError} onlyCurrent={!historyAll}
            onToggleScope={() => setHistoryAll((v) => !v)} onRefresh={loadHistory} onSelect={selectSymbol} />
        </main>
      )}

      {/* нижнее меню */}
      <nav className="fixed bottom-0 inset-x-0 z-40 px-3 pt-2 bg-[#070b14]/90 backdrop-blur border-t border-white/10"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)' }}>
        <div className="grid grid-cols-3 gap-2">
          {([['signal', 'Сигнал', '📈'], ['demo', 'Демо-счёт', '💼'], ['history', 'История', '🕘']] as const).map(([id, label, icon]) => (
            <button key={id} onClick={() => { haptic.tap(); setTab(id); window.scrollTo({ top: 0 }); }}
              className={`py-2 rounded-2xl text-xs font-semibold flex flex-col items-center gap-0.5 ${tab === id ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400'}`}>
              <span className="text-lg leading-none">{icon}</span>{label}
              {id === 'demo' && demo.account.positions.length > 0 && <span className="text-[9px] text-sky-300">{demo.account.positions.length} откр.</span>}
            </button>
          ))}
        </div>
      </nav>

      <div className="fixed top-2 inset-x-2 z-50 pointer-events-none [&>*]:pointer-events-auto">
        <Toasts items={toasts} onClose={(id) => setToasts((ts) => ts.filter((x) => x.id !== id))} />
      </div>
      {!tg() && <div className="hidden" data-outside-telegram />}
    </div>
  );
}

function DirectionCard({ analysis: a, loading }: { analysis: Analysis | null; loading: boolean }) {
  if (!a) {
    return <section className="rounded-3xl p-5 bg-white/[0.04] border border-white/10 text-slate-400 text-sm">{loading ? 'Анализирую рынок…' : 'Нет данных'}</section>;
  }
  const cfg = {
    LONG: { bg: 'from-emerald-500 via-emerald-600 to-emerald-800', glow: 'shadow-emerald-900/60', word: 'ВВЕРХ', sub: 'Покупка · LONG', arrow: 'M7 17L17 7M17 7H9M17 7v8' },
    SHORT: { bg: 'from-rose-500 via-rose-600 to-red-800', glow: 'shadow-rose-900/60', word: 'ВНИЗ', sub: 'Продажа · SHORT', arrow: 'M7 7l10 10M17 17H9M17 17V9' },
    WAIT: { bg: 'from-amber-500 via-amber-600 to-orange-800', glow: 'shadow-amber-900/50', word: 'ЖДАТЬ', sub: 'Условия не совпали · WAIT', arrow: 'M6 12h12' },
  }[a.signal];
  const score = a.signal === 'SHORT' ? a.short_score : a.signal === 'LONG' ? a.long_score : Math.max(a.long_score, a.short_score);
  return (
    <section className={`rounded-3xl p-4 bg-gradient-to-br ${cfg.bg} shadow-2xl ${cfg.glow} border border-white/20 relative overflow-hidden`}>
      <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
      <div className="flex items-center gap-3 relative">
        <div className="w-14 h-14 rounded-2xl bg-white/20 border border-white/30 grid place-items-center shrink-0">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={cfg.arrow} /></svg>
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[10px] font-bold tracking-[0.15em] text-white/80">НАПРАВЛЕНИЕ</div>
          <div className="text-3xl font-black leading-none">{cfg.word}</div>
          <div className="text-xs text-white/85 mt-1">{cfg.sub}</div>
        </div>
        <div className="text-right pl-3 border-l border-white/25">
          <div className="text-[10px] font-bold tracking-[0.1em] text-white/80">ОЦЕНКА</div>
          <div className="num text-2xl font-black">{score}<span className="text-sm text-white/70">/100</span></div>
          <div className="text-[9px] text-white/70">порог {a.threshold}</div>
        </div>
      </div>
    </section>
  );
}

function Tile({ label, value, accent = '', sub }: { label: string; value: string; accent?: string; sub?: string }) {
  return (
    <div className="rounded-2xl px-3 py-2.5 bg-white/[0.05] border border-white/10">
      <div className="text-[10px] text-slate-400">{label}</div>
      <div className={`num text-sm font-bold truncate ${accent}`}>{value}</div>
      {sub && <div className="num text-[10px] text-slate-400">{sub}</div>}
    </div>
  );
}
