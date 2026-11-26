import { useEffect, useState } from 'react';

/** Состояние, сохраняемое в localStorage. При недоступном хранилище работает как обычный useState. */
export function useLocalStorage<T extends object>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return initial;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? { ...initial, ...parsed } : initial;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* хранилище недоступно (приватный режим и т.п.) */
    }
  }, [key, value]);

  return [value, setValue] as const;
}
