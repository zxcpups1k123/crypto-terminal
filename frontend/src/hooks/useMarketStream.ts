import { useEffect, useRef, useState } from 'react';
import { wsUrl } from '../api';
import type { Candle, Interval, Ticker } from '../types';

export type SocketState = 'connecting' | 'open' | 'closed';
export type UpstreamState = 'unknown' | 'connected' | 'reconnecting';

interface Handlers {
  onTicker: (t: Ticker) => void;
  onKline: (c: Candle, closed: boolean, symbol: string, interval: string) => void;
}

/** WebSocket к нашему backend, который ретранслирует публичный поток Binance.
 *  Переподключается с растущей паузой, сразу — при возвращении на вкладку или появлении сети
 *  (важно для телефонов: браузер обрывает соединения в фоне). Пинг раз в 20 с выявляет «зависшие» соединения. */
export function useMarketStream(symbol: string, interval: Interval, handlers: Handlers) {
  const [socket, setSocket] = useState<SocketState>('connecting');
  const [upstream, setUpstream] = useState<UpstreamState>('unknown');
  const [message, setMessage] = useState<string | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 1000;
    let timer: number | undefined;
    let disposed = false;
    let lastMessage = Date.now();
    let heartbeat: number | undefined;

    const reconnectNow = () => {
      if (disposed) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
      window.clearTimeout(timer);
      retry = 1000;
      connect();
    };

    const connect = () => {
      if (disposed) return;
      lastMessage = Date.now();
      setSocket('connecting');
      setUpstream('unknown');
      ws = new WebSocket(wsUrl(symbol, interval));
      ws.onopen = () => {
        setSocket('open');
        retry = 1000;
      };
      ws.onmessage = (ev) => {
        lastMessage = Date.now();
        let msg: any;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'ticker') {
          handlersRef.current.onTicker(msg as Ticker);
        } else if (msg.type === 'kline') {
          handlersRef.current.onKline(msg.candle as Candle, !!msg.closed, msg.symbol, msg.interval);
        } else if (msg.type === 'status') {
          setUpstream(msg.upstream === 'connected' ? 'connected' : msg.upstream === 'reconnecting' ? 'reconnecting' : 'unknown');
          setMessage(msg.message ?? null);
        } else if (msg.type === 'error') {
          setMessage(msg.message);
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setSocket('closed');
        setUpstream('unknown');
        timer = window.setTimeout(connect, retry);
        retry = Math.min(retry * 2, 30000);
      };
      ws.onerror = () => ws?.close();
    };

    const onVisible = () => document.visibilityState === 'visible' && reconnectNow();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', reconnectNow);
    heartbeat = window.setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastMessage > 45000) {
        ws.close(); // соединение «зависло» — onclose запустит переподключение
        return;
      }
      try {
        ws.send(JSON.stringify({ action: 'ping' }));
      } catch {
        /* закрывается */
      }
    }, 20000);

    connect();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', reconnectNow);
      ws?.close();
    };
  }, [symbol, interval]);

  return { socket, upstream, message };
}
