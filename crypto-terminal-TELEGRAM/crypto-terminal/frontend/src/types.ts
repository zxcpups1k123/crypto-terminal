export type Interval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
export type SignalType = 'LONG' | 'SHORT' | 'WAIT';
export type Side = 'LONG' | 'SHORT';

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type Nullable = (number | null)[];

export interface KlinesResponse {
  symbol: string;
  interval: Interval;
  candles: Candle[];
  indicators: {
    ema20: Nullable;
    ema50: Nullable;
    ema200: Nullable;
    rsi: Nullable;
    macd: Nullable;
    macd_signal: Nullable;
    macd_hist: Nullable;
  };
}

export interface Ticker {
  symbol: string;
  price: number;
  open: number;
  changePct: number;
  high: number;
  low: number;
  quoteVolume: number;
}

export interface Criterion {
  key: string;
  name: string;
  weight: number;
  supports: Side | null;
  detail: string;
}

export interface Gate {
  name: string;
  passed: boolean;
}

export interface TradePlan {
  side: Side;
  entry: number;
  stop_loss: number;
  take_profit: number;
  risk_reward: number;
  sl_basis: string;
  tp_basis: string;
}

export interface Level {
  price: number;
  touches: number;
}

export interface Analysis {
  symbol: string;
  interval: Interval;
  htf_interval: string;
  signal: SignalType;
  long_score: number;
  short_score: number;
  max_score: number;
  threshold: number;
  min_risk_reward: number;
  criteria: Criterion[];
  gates: Gate[];
  trade: TradePlan | null;
  levels: { supports: Level[]; resistances: Level[] };
  indicators: {
    close: number;
    ema20: number;
    ema50: number;
    ema200: number;
    rsi: number;
    macd: number;
    macd_signal: number;
    macd_hist: number;
    atr: number;
    volume_ratio: number;
  } | null;
  reasons: string[];
  summary: string;
  candle_time: number | null;
  data_points: number;
  generated_at: number;
}

export interface ScanItem {
  symbol: string;
  signal: SignalType | null;
  long_score: number | null;
  short_score: number | null;
  risk_reward: number | null;
  error: string | null;
}

export interface ScanResponse {
  interval: Interval;
  results: ScanItem[];
  generated_at: number;
}

export interface HistoryItem {
  id: number;
  symbol: string;
  interval: Interval;
  signal: SignalType;
  long_score: number;
  short_score: number;
  entry: number | null;
  stop_loss: number | null;
  take_profit: number | null;
  risk_reward: number | null;
  price: number | null;
  candle_time: number | null;
  created_at: number;
  summary: string | null;
}

export interface Health {
  status: string;
  binance: { ok: boolean; error: string | null };
  used_weight_1m: number;
  last_ok: number | null;
  server_time: number;
}

export type ListFilter = 'all' | 'favorites' | 'LONG' | 'SHORT';

export interface UserSettings {
  symbol: string;
  interval: Interval;
  favorites: string[];
  filter: ListFilter;
  notifications: boolean;
  showEma: { ema20: boolean; ema50: boolean; ema200: boolean };
  showLevels: boolean;
  balance: string;
  riskPct: string;
}

export interface Toast {
  id: number;
  title: string;
  body: string;
  tone: SignalType | 'error' | 'info';
}

// ---------- Демо-счёт (виртуальные деньги, хранится в браузере) ----------

export type DemoCloseReason = 'manual' | 'sl' | 'tp' | 'liquidation';

export interface DemoPosition {
  id: string;
  symbol: string;
  side: Side;
  entry: number;
  qty: number;
  margin: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  feeOpen: number;
  openedAt: number; // мс
  fromSignal: boolean;
}

export interface DemoTrade extends DemoPosition {
  exit: number;
  feeClose: number;
  pnl: number; // чистый результат с учётом обеих комиссий
  reason: DemoCloseReason;
  closedAt: number;
}

export interface DemoAccount {
  version: 1;
  startBalance: number;
  balance: number; // свободные средства
  positions: DemoPosition[];
  history: DemoTrade[];
  lastSeen: number; // когда цены последний раз проверялись (мс)
  createdAt: number;
}

export interface DemoEvent {
  trade: DemoTrade;
  offline: boolean;
}
