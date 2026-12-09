import { useMemo, useState, type ChangeEvent } from 'react';
import { db, type SleepSession } from './db';
import { parseAppleHealthXmlStream, type AppleHealthSleepDraft } from './appleHealth';
import { formatDuration } from './sleep';

interface ImportPreview {
  sessions: AppleHealthSleepDraft[];
  sources: string[];
}

function formatDate(value: string): string {
  return new Date(value + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function AppleHealthImport() {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [source, setSource] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');

  const selectedSessions = useMemo(
    () => preview?.sessions.filter((item) => item.sourceName === source) ?? [],
    [preview, source],
  );

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError('');
    setMessage('');
    setPreview(null);
    setProgress('');
    if (!file) return;
    setBusy(true);
    try {
      let lastReported = 0;
      const parsed = await parseAppleHealthXmlStream(file.stream(), (bytesRead) => {
        if (bytesRead - lastReported >= 5 * 1024 * 1024 || bytesRead === file.size) {
          lastReported = bytesRead;
          const readMb = (bytesRead / (1024 * 1024)).toFixed(1);
          const totalMb = (file.size / (1024 * 1024)).toFixed(1);
          setProgress('Прочитано ' + readMb + ' из ' + totalMb + ' МБ');
        }
      });
      setPreview(parsed);
      const watchSource = parsed.sources.find((item) => /watch/i.test(item));
      setSource(watchSource ?? parsed.sources[0] ?? '');
      setProgress('Файл обработан');
    } catch (reason) {
      setProgress('');
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать файл.');
    } finally {
      setBusy(false);
    }
  }

  async function importSelected() {
    if (selectedSessions.length === 0) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const existing = await db.sessions.toArray();
      const keys = new Set(existing.map((item) => [item.date, item.kind, item.startTime, item.endTime].join('|')));
      const now = new Date().toISOString();
      const records: SleepSession[] = [];
      let duplicates = 0;
      for (const item of selectedSessions) {
        const key = [item.date, item.kind, item.startTime, item.endTime].join('|');
        if (keys.has(key)) {
          duplicates++;
          continue;
        }
        keys.add(key);
        records.push({
          date: item.date,
          kind: item.kind,
          startTime: item.startTime,
          endTime: item.endTime,
          latencyMin: item.latencyMin,
          awakeMin: item.awakeMin,
          durationMin: item.durationMin,
          quality: null,
          rested: null,
          note: item.note,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (records.length > 0) await db.transaction('rw', db.sessions, () => db.sessions.bulkAdd(records));
      setMessage('Добавлено записей: ' + records.length + '. Пропущено совпадающих: ' + duplicates + '.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось добавить записи в дневник.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface settings-group apple-import-group">
      <div className="surface-heading">
        <div><p className="eyebrow">APPLE HEALTH</p><h2>Импорт сна с Apple Watch</h2></div>
        <span className="settings-symbol">↧</span>
      </div>
      <p className="settings-copy">Выбери файл export.xml из экспорта приложения «Здоровье». Sleep OS обработает его прямо на устройстве: на сервер файл не отправляется.</p>
      <label className="apple-file-picker">
        <span>{busy ? progress || 'Обработка файла…' : progress || 'Выбрать export.xml'}</span>
        <input type="file" accept=".xml,text/xml,application/xml" onChange={(event) => void readFile(event)} disabled={busy} />
      </label>
      <p className="settings-footnote">Если у тебя ZIP-архив, сначала открой его в приложении «Файлы» и извлеки export.xml. Файл читается частями прямо на устройстве; медицинские данные не отправляются на сервер.</p>
      {error && <p className="apple-import-error" role="alert">{error}</p>}
      {message && <p className="apple-import-success" role="status">{message}</p>}
      {preview && (
        <div className="apple-import-preview">
          <label className="field">
            <span>Источник данных</span>
            <select value={source} onChange={(event) => setSource(event.target.value)}>
              {preview.sources.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <div className="apple-import-summary">
            <strong>{selectedSessions.length}</strong>
            <span>интервалов сна из источника «{source}»</span>
          </div>
          <div className="apple-import-samples">
            {selectedSessions.slice(0, 4).map((item, index) => (
              <div className="apple-import-sample" key={item.date + item.startTime + index}>
                <span>{formatDate(item.date)} · {item.kind === 'night' ? 'Ночной сон' : 'Дневной сон'}</span>
                <strong>{item.startTime} — {item.endTime}</strong>
                <small>{formatDuration(item.durationMin)}</small>
              </div>
            ))}
            {selectedSessions.length > 4 && <p className="settings-footnote">И ещё {selectedSessions.length - 4} записей.</p>}
          </div>
          <button className="button-primary" type="button" onClick={() => void importSelected()} disabled={busy || selectedSessions.length === 0}>
            {busy ? 'Подожди…' : 'Добавить выбранный источник в дневник'}
          </button>
          <p className="settings-footnote">Повторные совпадающие записи пропускаются. Другие источники не объединяются, чтобы не складывать данные Apple Watch и iPhone дважды.</p>
          <p className="settings-footnote">Интервалы с разрывом до 30 минут объединяются в одну запись; более длинный разрыв разделяет эпизоды. Это техническое правило может ошибаться, поэтому проверь необычно длинные или короткие записи перед импортом.</p>
        </div>
      )}
    </section>
  );
}
