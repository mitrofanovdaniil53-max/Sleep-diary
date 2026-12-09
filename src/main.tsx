import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './styles.css';

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.dispatchEvent(new Event('sleep-os:update-ready'));
  },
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
          <button type="button" className="update-action" onClick={() => void updateSW(true)}>Обновить</button>
          <button type="button" className="update-dismiss" aria-label="Позже" onClick={() => setUpdateReady(false)}>×</button>
        </aside>
      )}
    </StrictMode>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Root />);
