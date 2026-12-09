import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './styles.css';

let swRegistration: ServiceWorkerRegistration | undefined;

function emitUpdateStatus(status: string) {
  window.dispatchEvent(new CustomEvent('sleep-os:update-status', { detail: status }));
}

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    emitUpdateStatus('Доступно обновление. Нажми «Обновить» в уведомлении.');
    window.dispatchEvent(new Event('sleep-os:update-ready'));
  },
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    swRegistration = registration;

    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void registration.update().catch(() => {
          emitUpdateStatus('Не удалось проверить обновления. Проверь подключение к интернету.');
        });
      }
    };

    window.setInterval(checkWhenVisible, 60 * 60 * 1000);
    document.addEventListener('visibilitychange', checkWhenVisible);
  },
  onRegisterError() {
    emitUpdateStatus('Не удалось подключить механизм обновления. Проверь подключение к интернету.');
  },
});

window.addEventListener('sleep-os:check-update', () => {
  void (async () => {
    emitUpdateStatus('Проверяю наличие новой версии…');
    try {
      const registration = swRegistration ?? await navigator.serviceWorker.getRegistration();
      if (!registration) {
        emitUpdateStatus('Механизм обновления пока не зарегистрирован. Перезапусти приложение и повтори проверку.');
        return;
      }
      swRegistration = registration;
      await registration.update();
      if (registration.waiting) {
        window.dispatchEvent(new Event('sleep-os:update-ready'));
        emitUpdateStatus('Доступно обновление. Нажми «Обновить» в уведомлении.');
        return;
      }
      emitUpdateStatus('Проверка завершена. Если найдена новая версия, появится уведомление с кнопкой «Обновить».');
    } catch {
      emitUpdateStatus('Не удалось проверить обновления. Проверь подключение к интернету.');
    }
  })();
});

window.addEventListener('sleep-os:apply-update', () => {
  void updateSW(true);
});

function Root() {
  const [updateReady, setUpdateReady] = useState(false);
  useEffect(() => {
    const showUpdate = () => setUpdateReady(true);
    window.addEventListener('sleep-os:update-ready', showUpdate);
    return () => window.removeEventListener('sleep-os:update-ready', showUpdate);
  }, []);

  return (
    <StrictMode>
      <App />
      {updateReady && (
        <aside className="update-prompt" role="status" aria-live="polite">
          <div className="update-prompt-copy">
            <strong>Доступно обновление Sleep OS</strong>
            <span>Сохрани изменения в форме, затем обнови приложение.</span>
          </div>
          <button type="button" className="update-action" onClick={() => window.dispatchEvent(new Event('sleep-os:request-update'))}>Обновить</button>
          <button type="button" className="update-dismiss" aria-label="Позже" onClick={() => setUpdateReady(false)}>×</button>
        </aside>
      )}
    </StrictMode>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Root />);
