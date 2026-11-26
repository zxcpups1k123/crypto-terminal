import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import type {
  Analysis, Candle, Health, HistoryItem, Interval, KlinesResponse, ScanItem, Ticker, Toast, UserSettings,
} from './types';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useMarketStream } from './hooks/useMarketStream';
import Header from './components/Header';
import SymbolList from './components/SymbolList';
import PriceChart from './components/PriceChart';
import SignalPanel from './components/SignalPanel';
import PositionCalculator from './components/PositionCalculator';
import SignalHistory from './components/SignalHistory';
import Toasts from './components/Toasts';
import DemoTradePanel from './components/DemoTradePanel';
import DemoAccountPanel from './components/DemoAccountPanel';
import { demoStats, useDemoAccount } from './hooks/useDemoAccount';
import type { DemoEvent } from './types';
import { baseAsset, fmtNum, fmtPct, fmtPrice } from './format';

const INTERVALS: Interval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

const DEFAULTS: UserSettings = {
  symbol: 'BTCUSDT',
  interval: '1h',
  favorites: ['BTCUSDT', 'ETHUSDT'],
  filter: 'all',
  notifications: false,
  showEma: { ema20: true, ema50: true, ema200: true },
  showLevels: true,
  balance: '1000',
  riskPct: '1',
};

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Неизвестная ошибка');

/** Повторяет fn каждые ms миллисекунд. Пока вкладка скрыта, запросы не отправляются;
 *  при возвращении на вкладку данные обновляются сразу (экономит трафик и лимиты на телефонах). */
function usePolling(fn: () => void, ms: number, deps: unknown[]) {
  useEffect(() => {
    let last = 0;
    const tick = () => {
      if (document.visibilityState === 'hidden') return;
      last = Date.now();
      fn();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > Math.min(ms, 15000)) tick();
    };
    tick();
    const id = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export default function App() {
  const [settings, setSettings] = useLocalStorage<UserSettings>('cst.settings.v1', DEFAULTS);
  const symbol = settings.symbol;
  const interval: Interval = INTERVALS.includes(settings.interval) ? settings.interval : '1h';
  const update = useCallback((patch: Partial<UserSettings>) => setSettings((s) => ({ ...s, ...patch })), [setSettings]);

  const [symbols, setSymbols] = useState<string[]>([]);
  const [symbolsError, setSymbolsError] = useState<string | null>(null);
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [klines, setKlines] = useState<KlinesResponse | null>(null);
  const [klinesError, setKlinesError] = useState<string | null>(null);
  const [live, setLive] = useState<Candle | null>(null);

  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);

  const [scan, setScan] = useState<Record<string, ScanItem>>({});
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanLoading, setScanLoading] = useState(false);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyOnlyCurrent, setHistoryOnlyCurrent] = useState(true);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const reqKey = useRef('');
  const prevScan = useRef<{ interval: string; map: Record<string, string | null> } | null>(null);
  const notifyRef = useRef(settings.notifications);
  notifyRef.current = settings.notifications;

  const pushToast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts.slice(-4), { ...t, id }]);
    window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 9000);
  }, []);

  // ---- Список пар ----
  useEffect(() => {
    let timer: number | undefined;
    const load = () =>
      api.symbols()
        .then((r) => {
          setSymbols(r.symbols);
          setSymbolsError(null);
          setSettings((s) => (r.symbols.includes(s.symbol) ? s : { ...s, symbol: r.symbols[0] }));
        })
        .catch((e) => {
          setSymbolsError(errMsg(e));
          timer = window.setTimeout(load, 10000);
        });
    load();
    return () => window.clearTimeout(timer);
  }, [setSettings]);

  // ---- Состояние API ----
  usePolling(() => {
    api.health().then((h) => { setHealth(h); setHealthError(null); }).catch((e) => setHealthError(errMsg(e)));
  }, 20000, []);

  // ---- Тикеры 24ч ----
  usePolling(() => {
    api.tickers()
      .then((list) => setTickers((prev) => {
        const next = { ...prev };
        list.forEach((t) => (next[t.symbol] = t));
        return next;
      }))
      .catch(() => { /* статус ошибки виден в шапке; цены не подменяются */ });
  }, 60000, []);

  // ---- Свечи ----
  const key = `${symbol}|${interval}`;
  reqKey.current = key;

  const loadKlines = useCallback(() => {
    const k = `${symbol}|${interval}`;
    api.klines(symbol, interval)
      .then((d) => { if (reqKey.current === k) { setKlines(d); setKlinesError(null); } })
      .catch((e) => { if (reqKey.current === k) setKlinesError(errMsg(e)); });
  }, [symbol, interval]);

  const loadAnalysis = useCallback(() => {
    const k = `${symbol}|${interval}`;
    setAnalysisLoading(true);
    api.analysis(symbol, interval)
      .then((a) => { if (reqKey.current === k) { setAnalysis(a); setAnalysisError(null); } })
      .catch((e) => {
        if (reqKey.current === k) {
          setAnalysis(null); // без реальных данных сигнал не показываем
          setAnalysisError(errMsg(e));
        }
      })
      .finally(() => reqKey.current === k && setAnalysisLoading(false));
  }, [symbol, interval]);

  const loadHistory = useCallback(() => {
    api.history(historyOnlyCurrent ? symbol : undefined, undefined, 100)
      .then((h) => { setHistory(h); setHistoryError(null); })
      .catch((e) => setHistoryError(errMsg(e)));
  }, [symbol, historyOnlyCurrent]);

  useEffect(() => {
    setKlines(null);
    setLive(null);
    setAnalysis(null);
    setKlinesError(null);
    setAnalysisError(null);
  }, [key]);

  usePolling(loadKlines, 60000, [loadKlines]);
  usePolling(loadAnalysis, 30000, [loadAnalysis]);
  usePolling(loadHistory, 60000, [loadHistory]);
  useEffect(() => { if (analysis) loadHistory(); }, [analysis?.signal, analysis?.symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Сканер всех пар (для фильтров и уведомлений) ----
  usePolling(() => {
    setScanLoading(true);
    api.scan(interval)
      .then((r) => {
        const map: Record<string, ScanItem> = {};
        r.results.forEach((x) => (map[x.symbol] = x));
        setScan(map);
        setScanError(null);

        const prev = prevScan.current;
        if (prev && prev.interval === r.interval && notifyRef.current) {
          r.results.forEach((x) => {
            const before = prev.map[x.symbol];
            if (x.signal && before && before !== x.signal) {
              const title = `${baseAsset(x.symbol)} ${r.interval}: ${before} → ${x.signal}`;
              const body = `Оценка LONG ${x.long_score} / SHORT ${x.short_score}` +
                (x.risk_reward ? `, R:R ${x.risk_reward.toFixed(2)}` : '');
              pushToast({ title, body, tone: x.signal });
              if ('Notification' in window && Notification.permission === 'granted') {
                try { new Notification(title, { body, tag: `${x.symbol}-${r.interval}` }); } catch { /* не поддерживается */ }
              }
            }
          });
        }
        prevScan.current = {
          interval: r.interval,
          map: Object.fromEntries(r.results.map((x) => [x.symbol, x.signal ?? prev?.map[x.symbol] ?? null])),
        };
      })
      .catch((e) => setScanError(errMsg(e)))
      .finally(() => setScanLoading(false));
  }, 60000, [interval]);

  useEffect(() => { setScan({}); prevScan.current = null; }, [interval]);

  // ---- WebSocket ----
  const closeTimer = useRef<number>();
  const stream = useMarketStream(symbol, interval, {
    onTicker: (t) => setTickers((prev) => ({ ...prev, [t.symbol]: { ...prev[t.symbol], ...t } })),
    onKline: (c, closed, sym, itv) => {
      if (sym !== symbol || itv !== interval) return;
      setLive(c);
      if (closed) {
        // свеча закрылась — пересчитываем индикаторы и сигнал по закрытым данным
        window.clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => { loadKlines(); loadAnalysis(); }, 1500);
      }
    },
  });

  // ---- Демо-счёт ----
  const demo = useDemoAccount();
  const prices = useMemo(() => {
    const m: Record<string, number> = {};
    Object.values(tickers).forEach((t) => { if (t?.price > 0) m[t.symbol] = t.price; });
    if (live && klines?.symbol === symbol) m[symbol] = live.close;
    return m;
  }, [tickers, live, klines, symbol]);
  const priceLive = stream.socket === 'open' && stream.upstream === 'connected';

  const demoToast = useCallback((events: DemoEvent[]) => {
    const reasonText = { sl: 'сработал стоп-лосс', tp: 'сработал тейк-профит', liquidation: 'ликвидация', manual: 'закрыта' } as const;
    events.forEach(({ trade: t, offline }) => {
      const title = `Демо: ${t.side} ${baseAsset(t.symbol)} — ${reasonText[t.reason]}`;
      const body = `${fmtPrice(t.entry)} → ${fmtPrice(t.exit, t.entry)}, результат ${t.pnl > 0 ? '+' : ''}${fmtNum(t.pnl)} USDT` +
        (offline ? ' (пока сайт был закрыт)' : '');
      pushToast({ title, body, tone: t.pnl > 0 ? 'LONG' : 'SHORT' });
      if (notifyRef.current && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification(title, { body, tag: `demo-${t.id}` }); } catch { /* не поддерживается */ }
      }
    });
  }, [pushToast]);

  useEffect(() => {
    const events = demo.checkPrices(prices);
    if (events.length) demoToast(events);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prices]);

  useEffect(() => {
    demo.reconcileOffline((s) => api.klines(s, '1m', 1000).then((r) => r.candles)).then(demoToast).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const demoEquity = demoStats(demo.account, prices).equity;

  // ---- Уведомления ----
  const toggleNotifications = async () => {
    if (settings.notifications) {
      update({ notifications: false });
      return;
    }
    update({ notifications: true });
    if ('Notification' in window) {
      if (Notification.permission === 'default') {
        const p = await Notification.requestPermission();
        pushToast({
          title: 'Уведомления включены',
          body: p === 'granted' ? 'Будут приходить системные уведомления и сообщения на странице.'
            : 'Браузер запретил системные уведомления — будут только сообщения на странице.',
          tone: 'info',
        });
        return;
      }
      if (Notification.permission === 'denied') {
        pushToast({ title: 'Уведомления включены', body: 'Системные уведомления запрещены в браузере, показываю сообщения на странице.', tone: 'info' });
        return;
      }
    }
    pushToast({ title: 'Уведомления включены', body: 'Сообщим, когда сигнал по любой паре изменится.', tone: 'info' });
  };

  const toggleFavorite = (s: string) =>
    update({ favorites: settings.favorites.includes(s) ? settings.favorites.filter((x) => x !== s) : [...settings.favorites, s] });

  const t = tickers[symbol];
  const lastPrice = live?.close ?? t?.price ?? null;

  return (
    <div className="min-h-full flex flex-col">
      <Header
        health={health}
        healthError={healthError}
        socket={stream.socket}
        upstream={stream.upstream}
        streamMessage={stream.message}
        notifications={settings.notifications}
        onToggleNotifications={toggleNotifications}
      />

      {symbolsError && (
        <div className="m-3 mb-0 panel border-short/50 bg-short/10 p-3 text-sm text-short">
          {symbolsError} Повторная попытка через 10 секунд…
        </div>
      )}

      <main className="flex-1 grid gap-3 p-3 grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)_360px] xl:grid-cols-[280px_minmax(0,1fr)_400px]">
        <aside className="h-72 lg:h-auto lg:row-span-2 lg:max-h-[calc(100vh-80px)] lg:sticky lg:top-3">
          <SymbolList
            symbols={symbols}
            tickers={tickers}
            scan={scan}
            scanLoading={scanLoading}
            scanError={scanError}
            selected={symbol}
            favorites={settings.favorites}
            filter={settings.filter}
            onFilter={(f) => update({ filter: f })}
            onSelect={(s) => update({ symbol: s })}
            onToggleFavorite={toggleFavorite}
          />
        </aside>

        <section className="panel flex flex-col min-w-0 self-start w-full lg:col-start-2 lg:row-start-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 border-b border-line">
            <div className="flex items-baseline gap-2">
              <button className="text-lg font-bold" onClick={() => toggleFavorite(symbol)} title="Избранное">
                <span className={settings.favorites.includes(symbol) ? 'text-wait' : 'text-muted'}>
                  {settings.favorites.includes(symbol) ? '★' : '☆'}
                </span>{' '}
                {baseAsset(symbol)}<span className="text-muted text-sm">/USDT</span>
              </button>
              <span className="num text-lg">{fmtPrice(lastPrice)}</span>
              {t && <span className={`num text-sm ${t.changePct >= 0 ? 'text-long' : 'text-short'}`}>{fmtPct(t.changePct)}</span>}
            </div>
            <div className="flex gap-1">
              {INTERVALS.map((i) => (
                <button key={i} className={`btn ${i === interval ? 'btn-active' : ''}`} onClick={() => update({ interval: i })}>{i}</button>
              ))}
            </div>
            <div className="flex gap-1 text-[11px]">
              {(['ema20', 'ema50', 'ema200'] as const).map((k) => (
                <button key={k}
                  className={`btn ${settings.showEma[k] ? 'btn-active' : ''}`}
                  onClick={() => update({ showEma: { ...settings.showEma, [k]: !settings.showEma[k] } })}>
                  <span style={{ color: { ema20: '#f0b90b', ema50: '#3b82f6', ema200: '#c084fc' }[k] }}>●</span> {k.toUpperCase()}
                </button>
              ))}
              <button className={`btn ${settings.showLevels ? 'btn-active' : ''}`} onClick={() => update({ showLevels: !settings.showLevels })}>
                Уровни S/R
              </button>
            </div>
          </div>
          <div className="relative h-[520px] sm:h-[600px]">
            <PriceChart
              data={klines}
              live={live}
              analysis={analysis}
              show={settings.showEma}
              showLevels={settings.showLevels}
              viewKey={key}
              demoPositions={demo.account.positions.filter((p) => p.symbol === symbol)}
            />
            {!klines && (
              <div className="absolute inset-0 flex items-center justify-center bg-bg/70 text-sm">
                {klinesError ? (
                  <div className="text-center space-y-2 p-4">
                    <div className="text-short">Не удалось загрузить график: {klinesError}</div>
                    <button className="btn" onClick={loadKlines}>Повторить</button>
                  </div>
                ) : <span className="text-muted">Загрузка свечей…</span>}
              </div>
            )}
            {klines && klinesError && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 text-xs bg-short/20 border border-short/50 text-short rounded px-2 py-1">
                Данные не обновляются: {klinesError}
              </div>
            )}
          </div>
        </section>

        <aside className="flex flex-col gap-3 lg:col-start-3 lg:row-start-1 lg:row-span-2">
          <SignalPanel analysis={analysis} loading={analysisLoading} error={analysisError} onRetry={loadAnalysis} />
          <DemoTradePanel
            symbol={symbol}
            price={prices[symbol] ?? null}
            priceLive={priceLive}
            balance={demo.account.balance}
            equity={demoEquity}
            trade={analysis?.trade ?? null}
            onOpen={demo.open}
            onOpened={(msg) => pushToast({ title: 'Демо-сделка открыта', body: msg, tone: 'info' })}
          />
          <PositionCalculator
            balance={settings.balance}
            riskPct={settings.riskPct}
            onChange={(balance, riskPct) => update({ balance, riskPct })}
            trade={analysis?.trade ?? null}
            symbol={symbol}
            lastPrice={lastPrice}
          />
        </aside>

        <div className="lg:col-start-2 lg:row-start-2 min-w-0 flex flex-col gap-3">
          <DemoAccountPanel
            account={demo.account}
            prices={prices}
            onClose={(id) => {
              const pos = demo.account.positions.find((p) => p.id === id);
              const t = pos ? demo.close(id, prices[pos.symbol]) : null;
              if (t) demoToast([{ trade: t, offline: false }]);
            }}
            onEditLevels={demo.updateLevels}
            onReset={(start) => { demo.reset(start); pushToast({ title: 'Демо-счёт сброшен', body: `Новый баланс: ${fmtNum(start)} USDT`, tone: 'info' }); }}
            onSelect={(s) => update({ symbol: s })}
          />
          <SignalHistory
            items={history}
            error={historyError}
            onlyCurrent={historyOnlyCurrent}
            onToggleScope={() => setHistoryOnlyCurrent((v) => !v)}
            onRefresh={loadHistory}
            onSelect={(s) => update({ symbol: s })}
          />
        </div>
      </main>

      <footer className="px-4 py-3 text-[11px] text-muted border-t border-line">
        Данные: публичный API Binance. Сайт только анализирует рынок и не открывает сделки.
        Информация не является инвестиционной рекомендацией; торговля криптовалютой связана с высоким риском.
      </footer>

      <Toasts items={toasts} onClose={(id) => setToasts((ts) => ts.filter((x) => x.id !== id))} />
    </div>
  );
}
