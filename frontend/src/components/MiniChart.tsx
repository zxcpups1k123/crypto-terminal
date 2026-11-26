import { useEffect, useRef } from 'react';
import { ColorType, LineStyle, createChart, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import type { Candle, DemoPosition, KlinesResponse, TradePlan } from '../types';
import { pricePrecision } from '../format';

interface Props {
  data: KlinesResponse | null;
  live: Candle | null;
  trade: TradePlan | null;
  demo: DemoPosition[];
  height?: number;
}

/** Компактный график свечей для мобильного приложения: свечи, EMA20/50, уровни сделки. */
export default function MiniChart({ data, live, trade, demo, height = 220 }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<{ c?: ISeriesApi<'Candlestick'>; e20?: ISeriesApi<'Line'>; e50?: ISeriesApi<'Line'> }>({});
  const lines = useRef<IPriceLine[]>([]);
  const lastTime = useRef(0);
  const fitted = useRef('');

  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#7d8aa5', fontSize: 10 },
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 3 },
      crosshair: { horzLine: { visible: false, labelVisible: false }, vertLine: { labelVisible: false } },
      handleScroll: { vertTouchDrag: false },
      localization: { locale: 'ru-RU' },
    });
    chart.current = c;
    series.current.c = c.addCandlestickSeries({
      upColor: '#22d48b', downColor: '#ff4d5e', borderVisible: false, wickUpColor: '#22d48b', wickDownColor: '#ff4d5e',
    });
    const lo = { lineWidth: 1 as const, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    series.current.e20 = c.addLineSeries({ ...lo, color: 'rgba(240,185,11,0.8)' });
    series.current.e50 = c.addLineSeries({ ...lo, color: 'rgba(96,165,250,0.8)' });
    return () => { c.remove(); chart.current = null; series.current = {}; lines.current = []; };
  }, []);

  useEffect(() => {
    const s = series.current;
    if (!data || !s.c || !data.candles.length) return;
    const n = data.candles.length;
    const prec = pricePrecision(data.candles[n - 1].close);
    s.c.applyOptions({ priceFormat: { type: 'price', precision: prec, minMove: 10 ** -prec } });
    s.c.setData(data.candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
    const toLine = (vals: (number | null)[]) => data.candles.map((c, i) =>
      vals[i] == null ? { time: c.time as UTCTimestamp } : { time: c.time as UTCTimestamp, value: vals[i] as number });
    s.e20!.setData(toLine(data.indicators.ema20));
    s.e50!.setData(toLine(data.indicators.ema50));
    lastTime.current = data.candles[n - 1].time;
    const key = `${data.symbol}|${data.interval}`;
    if (fitted.current !== key) {
      fitted.current = key;
      chart.current?.timeScale().setVisibleLogicalRange({ from: n - 60, to: n + 3 });
    }
  }, [data]);

  useEffect(() => {
    const s = series.current;
    if (!live || !s.c || !data || live.time < lastTime.current) return;
    s.c.update({ ...live, time: live.time as UTCTimestamp });
    if (live.time > lastTime.current) {
      s.e20!.update({ time: live.time as UTCTimestamp });
      s.e50!.update({ time: live.time as UTCTimestamp });
      lastTime.current = live.time;
    }
  }, [live, data]);

  const key = `${trade?.entry}|${trade?.stop_loss}|${trade?.take_profit}|${demo.map((d) => d.id + d.stopLoss + d.takeProfit).join()}`;
  useEffect(() => {
    const c = series.current.c;
    if (!c) return;
    lines.current.forEach((l) => c.removePriceLine(l));
    lines.current = [];
    const add = (price: number, color: string, title: string, style: LineStyle) =>
      lines.current.push(c.createPriceLine({ price, color, title, lineStyle: style, lineWidth: 1, axisLabelVisible: true }));
    if (trade) {
      add(trade.entry, '#e5e7eb', 'Вход', LineStyle.Dashed);
      add(trade.stop_loss, '#ff4d5e', 'SL', LineStyle.Dashed);
      add(trade.take_profit, '#22d48b', 'TP', LineStyle.Dashed);
    }
    for (const p of demo) {
      add(p.entry, p.side === 'LONG' ? '#22d48b' : '#ff4d5e', `Демо ${p.side}`, LineStyle.Solid);
      if (p.stopLoss !== null) add(p.stopLoss, '#ff4d5e', 'Демо SL', LineStyle.LargeDashed);
      if (p.takeProfit !== null) add(p.takeProfit, '#22d48b', 'Демо TP', LineStyle.LargeDashed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, data]);

  return <div ref={box} style={{ height }} className="w-full" />;
}
