import type { Health } from '../types';
import type { SocketState, UpstreamState } from '../hooks/useMarketStream';

interface Props {
  health: Health | null;
  healthError: string | null;
  socket: SocketState;
  upstream: UpstreamState;
  streamMessage: string | null;
  notifications: boolean;
  onToggleNotifications: () => void;
}

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className={`inline-block w-2 h-2 rounded-full ${ok ? 'bg-long' : warn ? 'bg-wait animate-pulse' : 'bg-short'}`} />;
}

export default function Header(p: Props) {
  const apiOk = !!p.health && !p.healthError;
  const binanceOk = !!p.health?.binance.ok;
  const streamOk = p.socket === 'open' && p.upstream === 'connected';
  const streamWarn = p.socket === 'connecting' || p.upstream === 'reconnecting' || p.upstream === 'unknown';

  const apiTitle = p.healthError ?? (p.health?.binance.error ?? `Вес запросов за минуту: ${p.health?.used_weight_1m ?? 0}`);
  const streamText =
    p.socket !== 'open' ? (p.socket === 'connecting' ? 'подключение…' : 'нет связи')
      : p.upstream === 'connected' ? 'онлайн' : p.upstream === 'reconnecting' ? 'переподключение' : 'ожидание';

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 border-b border-line bg-panel">
      <div className="flex items-center gap-2 mr-auto">
        <svg width="22" height="22" viewBox="0 0 32 32"><path d="M4 23l7-8 6 5 11-13" stroke="#16c784" strokeWidth="3" fill="none" /></svg>
        <span className="font-bold tracking-tight">Signal Terminal</span>
        <span className="hidden sm:inline text-[10px] text-muted border border-line rounded px-1.5 py-0.5">Binance Spot · анализ без торговли</span>
      </div>
      <div className="flex items-center gap-3 text-xs">
        <span className="flex items-center gap-1.5" title={apiTitle}>
          <Dot ok={apiOk} />
          <span className="text-muted">Сервер</span>
        </span>
        <span className="flex items-center gap-1.5" title={apiTitle}>
          <Dot ok={binanceOk} warn={!p.health} />
          <span className="text-muted">Binance API</span>
        </span>
        <span className="flex items-center gap-1.5" title={p.streamMessage ?? ''}>
          <Dot ok={streamOk} warn={!streamOk && streamWarn} />
          <span className="text-muted">Поток: {streamText}</span>
        </span>
        <button className={`btn ${p.notifications ? 'btn-active' : ''}`} onClick={p.onToggleNotifications}
          title="Уведомлять об изменении сигналов">
          {p.notifications ? '🔔 Уведомления вкл.' : '🔕 Уведомления выкл.'}
        </button>
      </div>
    </header>
  );
}
