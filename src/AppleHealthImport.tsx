import { useMemo, useState, type ChangeEvent } from 'react';
import { db, type SleepSession } from './db';
import { parseAppleHealthXmlStream, type AppleHealthSleepDraft } from './appleHealth';
import { formatDuration, isNearDuplicateSleepSession } from './sleep';

interface ImportPreview {
  sessions: AppleHealthSleepDraft[];
  sources: string[];
}

interface ImportProgress {
  bytesRead: number;
  totalBytes: number;
  complete: boolean;
}

function formatDate(value: string): string {
  return new Date(value + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function AppleHealthImport() {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [source, setSource] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [existingSessions, setExistingSessions] = useState<SleepSession[]>([]);

  const selectedSessions = useMemo(
    () => preview?.sessions.filter((item) => item.sourceName === source) ?? [],
    [preview, source],
  );
  const previewDuplicateCount = useMemo(() => {
    const candidates: Array<Pick<SleepSession, 'date' | 'kind' | 'startTime' | 'endTime' | 'startAt' | 'endAt'>> = [...existingSessions];
    let duplicates = 0;
    for (const item of selectedSessions) {
      if (candidates.some((candidate) => isNearDuplicateSleepSession(item, candidate))) duplicates++;
      else candidates.push(item);
    }
    return duplicates;
  }, [selectedSessions, existingSessions]);
  const progressPercent = progress
    ? progress.complete ? 100 : Math.min(99, Math.floor((progress.bytesRead / Math.max(progress.totalBytes, 1)) * 100))
    : 0;

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError('');
    setMessage('');
    setPreview(null);
    setProgress(null);
    if (!file) return;
    setBusy(true);
    setReadingFile(true);
    setProgress({ bytesRead: 0, totalBytes: file.size, complete: false });
    try {
      let lastReported = 0;
      const parsed = await parseAppleHealthXmlStream(file.stream(), (bytesRead) => {
        if (bytesRead - lastReported >= 256 * 1024 || bytesRead === file.size) {
          lastReported = bytesRead;
          setProgress({ bytesRead, totalBytes: file.size, complete: false });
        }
      });
      setPreview(parsed);
      setExistingSessions(await db.sessions.toArray());
      const watchSource = parsed.sources.find((item) => /watch/i.test(item));
      setSource(watchSource ?? parsed.sources[0] ?? '');
      setProgress({ bytesRead: file.size, totalBytes: file.size, complete: true });
    } catch (reason) {
      setProgress(null);
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать файл.');
    } finally {
      setReadingFile(false);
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
      const candidates: SleepSession[] = [...existing];
      const now = new Date().toISOString();
      const records: SleepSession[] = [];
      let exactDuplicates = 0;
      let nearDuplicates = 0;
      for (const item of selectedSessions) {
        const exact = candidates.some((candidate) =>
          candidate.date === item.date && candidate.kind === item.kind &&
          ((candidate.startAt && candidate.endAt && item.startAt && item.endAt)
            ? candidate.startAt === item.startAt && candidate.endAt === item.endAt
            : !candidate.startAt && !candidate.endAt && candidate.startTime === item.startTime && candidate.endTime === item.endTime)
        );
        if (exact) {
          exactDuplicates++;
          continue;
        }
        if (candidates.some((candidate) => isNearDuplicateSleepSession(item, candidate))) {
          nearDuplicates++;
          continue;
        }
        const record: SleepSession = {
          date: item.date,
          kind: item.kind,
          startTime: item.startTime,
          endTime: item.endTime,
          startAt: item.startAt,
          endAt: item.endAt,
          latencyMin: item.latencyMin,
          awakeMin: item.awakeMin,
          durationMin: item.durationMin,
          quality: null,
          rested: null,
          note: item.note,
          createdAt: now,
          updatedAt: now,
        };
        records.push(record);
        candidates.push(record);
      }
      if (records.length > 0) await db.transaction('rw', db.sessions, () => db.sessions.bulkAdd(records));
      setMessage('Добавлено записей: ' + records.length + '. Пропущено точных совпадений: ' + exactDuplicates + ', похожих интервалов: ' + nearDuplicates + '.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось добавить записи в дневник.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface settings-group apple-import-group">
      <div className="surface-heading">
        <div><p className="eyebrow">APPLE HEALTH</p><h2>Импорт сна из Apple Health</h2></div>
        <span className="settings-symbol">↧</span>
      </div>
      <p className="settings-copy">Выбери файл export.xml из экспорта приложения «Здоровье». Sleep OS обработает его прямо на устройстве: на сервер файл не отправляется.</p>
      <label className="apple-file-picker">
        <span>{busy ? readingFile ? 'Чтение файла…' : 'Добавление записей…' : 'Выбрать export.xml'}</span>
        <input type="file" accept=".xml,text/xml,application/xml" onChange={(event) => void readFile(event)} disabled={busy} />
      </label>
      {progress && (
        <div className="apple-import-progress" aria-live="polite">
          <div className="apple-import-progress-track" role="progressbar" aria-label="Обработка файла Apple Health" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
            <span style={{ width: progressPercent + '%' }} />
          </div>
          <div className="apple-import-progress-meta">
            <span>{progress.complete ? 'Файл обработан' : 'Чтение XML-файла'}</span>
            <strong>{progressPercent}% · {formatMegabytes(progress.bytesRead)} из {formatMegabytes(progress.totalBytes)} МБ</strong>
          </div>
        </div>
      )}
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
          <p className="settings-footnote">{previewDuplicateCount > 0 ? 'По текущему дневнику будет пропущено примерно ' + previewDuplicateCount + ' повторяющихся или почти совпадающих интервалов. Точный результат проверяется ещё раз при добавлении.' : 'Похожих интервалов в текущем дневнике не найдено.'} Совпадения проверяются по времени и типу сна; другие источники не объединяются.</p>
          <p className="settings-footnote">Интервалы с перекрытием не менее 80% от более короткого считаются вероятным повтором. Отдельные эпизоды сна сохраняются, если перекрытие меньше.</p>
          <p className="settings-footnote">Интервалы с разрывом до 30 минут объединяются в одну запись; более длинный разрыв разделяет эпизоды. Это техническое правило может ошибаться, поэтому проверь необычно длинные или короткие записи перед импортом.</p>
        </div>
      )}
    </section>
  );
}
