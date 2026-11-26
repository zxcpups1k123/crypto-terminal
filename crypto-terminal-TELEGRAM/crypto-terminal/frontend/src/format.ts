export function pricePrecision(p: number): number {
  const a = Math.abs(p);
  if (a >= 1000) return 2;
  if (a >= 10) return 3;
  if (a >= 1) return 4;
  if (a >= 0.01) return 6;
  return 8;
}

export function fmtPrice(p: number | null | undefined, ref?: number): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  return p.toLocaleString('ru-RU', {
    minimumFractionDigits: pricePrecision(ref ?? p),
    maximumFractionDigits: pricePrecision(ref ?? p),
  });
}

export function fmtNum(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function fmtCompact(n: number): string {
  return new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function fmtDateTime(sec: number): string {
  return new Date(sec * 1000).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

export function baseAsset(symbol: string): string {
  return symbol.replace(/(USDT|USDC|BUSD|FDUSD)$/, '');
}

export const signalColor = {
  LONG: 'text-long',
  SHORT: 'text-short',
  WAIT: 'text-wait',
} as const;

export const signalBg = {
  LONG: 'bg-long/15 text-long border-long/40',
  SHORT: 'bg-short/15 text-short border-short/40',
  WAIT: 'bg-wait/15 text-wait border-wait/40',
} as const;
