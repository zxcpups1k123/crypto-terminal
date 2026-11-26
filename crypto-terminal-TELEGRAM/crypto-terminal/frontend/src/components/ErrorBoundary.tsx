import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/** Не даёт странице «побелеть» при ошибке в интерфейсе: показывает сообщение и кнопку перезагрузки. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Ошибка интерфейса:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-full flex items-center justify-center p-6">
        <div className="panel p-6 max-w-md text-center space-y-3">
          <div className="text-lg font-semibold">Что-то пошло не так</div>
          <div className="text-sm text-muted">
            В интерфейсе произошла ошибка. Данные и настройки не потеряны — попробуйте перезагрузить страницу.
          </div>
          <div className="text-xs text-short font-mono break-words">{this.state.error.message}</div>
          <div className="flex gap-2 justify-center">
            <button className="btn" onClick={() => window.location.reload()}>Перезагрузить</button>
            <button
              className="btn"
              onClick={() => {
                try {
                  localStorage.removeItem('cst.settings.v1');
                } catch {
                  /* недоступно */
                }
                window.location.reload();
              }}
            >
              Сбросить настройки
            </button>
          </div>
        </div>
      </div>
    );
  }
}
