import { useEffect, useRef } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Analysis, Candle, DemoPosition, KlinesResponse, Nullable, UserSettings } from '../types';
import { liquidationPrice } from '../hooks/useDemoAccount';
import { pricePrecision } from '../format';

const COLORS = { up: '#16c784', down: '#ea3943', ema20: '#f0b90b', ema50: '#3b82f6', ema200: '#c084fc' };

const baseOptions = {
  autoSize: true,
  layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8b949e', fontSize: 11 },
  grid: { vertLines: { color: '#1a1f27' }, horzLines: { color: '#1a1f27' } },
  rightPriceScale: { borderColor: '#232a34', minimumWidth: 80 },
  timeScale: { borderColor: '#232a34', timeVisible: true, secondsVisible: false },
  crosshair: { mode: CrosshairMode.Normal },
  localization: {
    locale: 'ru-RU',
    timeFormatter: (t: Time) => new Date((t as number) * 1000).toLocaleString('ru-RU'),
  },
};

const lineOpts = (color: string) => ({
  color, lineWidth: 1 as const, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
});

function toLine(candles: Candle[], values: Nullable) {
  // Пустые точки (whitespace) сохраняют выравнивание по времени между панелями
  return candles.map((c, i) =>
    values[i] === null || values[i] === undefined
      ? { time: c.time as UTCTimestamp }
      : { time: c.time as UTCTimestamp, value: values[i] as number },
  );
}

interface Props {
  data: KlinesResponse | null;
  live: Candle | null;
  analysis: Analysis | null;
  show: UserSettings['showEma'];
  showLevels: boolean;
  viewKey: string;
  demoPositions?: DemoPosition[];
}

export default function PriceChart({ data, live, analysis, show, showLevels, viewKey, demoPositions = [] }: Props) {
  const mainRef = useRef<HTMLDivElement>(null);
  const rsiRef = useRef<HTMLDivElement>(null);
  const macdRef = useRef<HTMLDivElement>(null);
  const charts = useRef<IChartApi[]>([]);
  const s = useRef<{
    candle?: ISeriesApi<'Candlestick'>;
    volume?: ISeriesApi<'Histogram'>;
    ema20?: ISeriesApi<'Line'>;
    ema50?: ISeriesApi<'Line'>;
    ema200?: ISeriesApi<'Line'>;
    rsi?: ISeriesApi<'Line'>;
    macd?: ISeriesApi<'Line'>;
    macdSignal?: ISeriesApi<'Line'>;
    macdHist?: ISeriesApi<'Histogram'>;
  }>({});
  const priceLines = useRef<IPriceLine[]>([]);
  const demoLines = useRef<IPriceLine[]>([]);
  const lastTime = useRef<number>(0);
  const fittedKey = useRef<string>('');

  // Создание графиков
  useEffect(() => {
    if (!mainRef.current || !rsiRef.current || !macdRef.current) return;
    const main = createChart(mainRef.current, baseOptions);
    const rsiC = createChart(rsiRef.current, { ...baseOptions, timeScale: { ...baseOptions.timeScale, visible: false } });
    const macdC = createChart(macdRef.current, baseOptions);
    charts.current = [main, rsiC, macdC];

    s.current.candle = main.addCandlestickSeries({
      upColor: COLORS.up, downColor: COLORS.down, borderVisible: false,
      wickUpColor: COLORS.up, wickDownColor: COLORS.down,
    });
    s.current.candle.priceScale().applyOptions({ scaleMargins: { top: 0.05, bottom: 0.22 } });
    s.current.volume = main.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
    main.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    s.current.ema20 = main.addLineSeries(lineOpts(COLORS.ema20));
    s.current.ema50 = main.addLineSeries(lineOpts(COLORS.ema50));
    s.current.ema200 = main.addLineSeries({ ...lineOpts(COLORS.ema200), lineWidth: 2 });

    s.current.rsi = rsiC.addLineSeries({ color: '#a78bfa', lineWidth: 1, priceLineVisible: false });
    for (const [v, c] of [[70, '#ea3943'], [50, '#4b5563'], [30, '#16c784']] as const) {
      s.current.rsi.createPriceLine({ price: v, color: c, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' });
    }
    s.current.macdHist = macdC.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
    s.current.macd = macdC.addLineSeries({ ...lineOpts('#3b82f6'), lastValueVisible: true });
    s.current.macdSignal = macdC.addLineSeries({ ...lineOpts('#f59e0b'), lastValueVisible: true });

    // Синхронизация прокрутки/масштаба трёх панелей
    let syncing = false;
    const handlers = charts.current.map((src) => {
      const h = (range: LogicalRange | null) => {
        if (syncing || !range) return;
        syncing = true;
        charts.current.forEach((c) => c !== src && c.timeScale().setVisibleLogicalRange(range));
        syncing = false;
      };
      src.timeScale().subscribeVisibleLogicalRangeChange(h);
      return h;
    });

    return () => {
      charts.current.forEach((c, i) => c.timeScale().unsubscribeVisibleLogicalRangeChange(handlers[i]));
      charts.current.forEach((c) => c.remove());
      charts.current = [];
      s.current = {};
      priceLines.current = [];
      demoLines.current = [];
    };
  }, []);

  // Данные
  useEffect(() => {
    const ser = s.current;
    if (!data || !ser.candle || data.candles.length === 0) return;
    const { candles, indicators } = data;
    const prec = pricePrecision(candles[candles.length - 1].close);
    ser.candle.applyOptions({ priceFormat: { type: 'price', precision: prec, minMove: 10 ** -prec } });
    ser.candle.setData(candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
    ser.volume!.setData(candles.map((c) => ({
      time: c.time as UTCTimestamp, value: c.volume,
      color: c.close >= c.open ? 'rgba(22,199,132,0.35)' : 'rgba(234,57,67,0.35)',
    })));
    ser.ema20!.setData(toLine(candles, indicators.ema20));
    ser.ema50!.setData(toLine(candles, indicators.ema50));
    ser.ema200!.setData(toLine(candles, indicators.ema200));
    ser.rsi!.setData(toLine(candles, indicators.rsi));
    ser.macd!.setData(toLine(candles, indicators.macd));
    ser.macdSignal!.setData(toLine(candles, indicators.macd_signal));
    ser.macdHist!.setData(candles.map((c, i) => {
      const v = indicators.macd_hist[i];
      return v === null ? { time: c.time as UTCTimestamp } : {
        time: c.time as UTCTimestamp, value: v, color: v >= 0 ? 'rgba(22,199,132,0.6)' : 'rgba(234,57,67,0.6)',
      };
    }));
    lastTime.current = candles[candles.length - 1].time;

    if (fittedKey.current !== viewKey) {
      fittedKey.current = viewKey;
      const n = candles.length;
      charts.current[0]?.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 150), to: n + 5 });
    }
  }, [data, viewKey]);

  // Живое обновление текущей свечи из WebSocket
  useEffect(() => {
    const ser = s.current;
    if (!live || !ser.candle || !data || live.time < lastTime.current) return;
    const t = live.time as UTCTimestamp;
    ser.candle.update({ ...live, time: t });
    ser.volume!.update({ time: t, value: live.volume, color: live.close >= live.open ? 'rgba(22,199,132,0.35)' : 'rgba(234,57,67,0.35)' });
    if (live.time > lastTime.current) {
      // новая свеча: добавляем пустые точки, чтобы панели индикаторов остались выровнены до перезагрузки данных
      for (const k of ['ema20', 'ema50', 'ema200', 'rsi', 'macd', 'macdSignal'] as const) ser[k]!.update({ time: t });
      ser.macdHist!.update({ time: t });
      lastTime.current = live.time;
    }
  }, [live, data]);

  // Видимость EMA
  useEffect(() => {
    s.current.ema20?.applyOptions({ visible: show.ema20 });
    s.current.ema50?.applyOptions({ visible: show.ema50 });
    s.current.ema200?.applyOptions({ visible: show.ema200 });
  }, [show]);

  // Уровни и план сделки
  useEffect(() => {
    const candle = s.current.candle;
    if (!candle) return;
    priceLines.current.forEach((l) => candle.removePriceLine(l));
    priceLines.current = [];
    if (!analysis || analysis.symbol !== data?.symbol || analysis.interval !== data?.interval) return;
    const add = (price: number, color: string, title: string, style = LineStyle.Dashed, width: 1 | 2 = 1) =>
      priceLines.current.push(candle.createPriceLine({ price, color, title, lineStyle: style, lineWidth: width, axisLabelVisible: true }));
    if (showLevels) {
      analysis.levels.supports.forEach((l) => add(l.price, 'rgba(22,199,132,0.55)', `S ×${l.touches}`, LineStyle.Dotted));
      analysis.levels.resistances.forEach((l) => add(l.price, 'rgba(234,57,67,0.55)', `R ×${l.touches}`, LineStyle.Dotted));
    }
    if (analysis.trade) {
      add(analysis.trade.entry, '#e5e7eb', 'Вход', LineStyle.Solid, 1);
      add(analysis.trade.stop_loss, COLORS.down, 'SL', LineStyle.Solid, 2);
      add(analysis.trade.take_profit, COLORS.up, 'TP', LineStyle.Solid, 2);
    }
  }, [analysis, data, showLevels]);

  // Открытые демо-позиции по текущей паре
  const demoKey = demoPositions.map((p) => `${p.id}:${p.stopLoss}:${p.takeProfit}`).join('|');
  useEffect(() => {
    const candle = s.current.candle;
    if (!candle) return;
    demoLines.current.forEach((l) => candle.removePriceLine(l));
    demoLines.current = [];
    const add = (price: number, color: string, title: string, style: LineStyle) =>
      demoLines.current.push(candle.createPriceLine({ price, color, title, lineStyle: style, lineWidth: 2, axisLabelVisible: true }));
    for (const p of demoPositions) {
      add(p.entry, p.side === 'LONG' ? '#16c784' : '#ea3943', `Демо ${p.side}`, LineStyle.Solid);
      if (p.stopLoss !== null) add(p.stopLoss, '#ea3943', 'Демо SL', LineStyle.LargeDashed);
      if (p.takeProfit !== null) add(p.takeProfit, '#16c784', 'Демо TP', LineStyle.LargeDashed);
      const liq = liquidationPrice(p);
      if (liq !== null) add(liq, '#f0b90b', 'Ликв.', LineStyle.SparseDotted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoKey, data]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="relative flex-[3] min-h-[260px]" ref={mainRef} />
      <div className="relative border-t border-line flex-1 min-h-[90px]">
        <span className="absolute left-2 top-1 z-10 text-[10px] text-muted pointer-events-none">RSI 14</span>
        <div className="absolute inset-0" ref={rsiRef} />
      </div>
      <div className="relative border-t border-line flex-1 min-h-[110px]">
        <span className="absolute left-2 top-1 z-10 text-[10px] text-muted pointer-events-none">
          MACD 12·26·9 <span className="text-[#3b82f6]">MACD</span> <span className="text-[#f59e0b]">Signal</span>
        </span>
        <div className="absolute inset-0" ref={macdRef} />
      </div>
    </div>
  );
}
