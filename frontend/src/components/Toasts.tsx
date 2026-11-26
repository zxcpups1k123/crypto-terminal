import type { Toast } from '../types';

const tone: Record<Toast['tone'], string> = {
  LONG: 'border-long', SHORT: 'border-short', WAIT: 'border-wait', error: 'border-short', info: 'border-accent',
};

export default function Toasts({ items, onClose }: { items: Toast[]; onClose: (id: number) => void }) {
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] [.fixed_&]:static [.fixed_&]:w-full [.fixed_&]:max-w-none">
      {items.map((t) => (
        <div key={t.id} className={`panel border-l-4 ${tone[t.tone]} p-3 shadow-xl`}>
          <div className="flex justify-between gap-2">
            <div className="text-sm font-semibold">{t.title}</div>
            <button className="text-muted hover:text-white" aria-label="Закрыть" onClick={() => onClose(t.id)}>×</button>
          </div>
          <div className="text-xs text-gray-300 mt-1">{t.body}</div>
        </div>
      ))}
    </div>
  );
}
