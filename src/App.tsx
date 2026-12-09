import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type SessionKind, type SleepSession } from './db';
import { calculateSleepDuration, formatDuration, isSleepSession } from './sleep';

const today = () => {
  const date = new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const defaultForm = {
  date: today(), kind: 'night' as SessionKind, startTime: '23:30', endTime: '07:30',
  latencyMin: '15', awakeMin: '0', quality: '', rested: '', note: '',
};
const ratingLabel = (value: number | null) => value === null ? 'Не указано' : value + '/5';

export function App() {
  const sessions = useLiveQuery(() => db.sessions.orderBy('date').reverse().toArray(), []) ?? [];
  const [form, setForm] = useState(defaultForm);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const nights = useMemo(() => sessions.filter((item) => item.kind === 'night'), [sessions]);
  const recentNights = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 6);
    const cutoffDate = new Date(cutoff.getTime() - cutoff.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return nights.filter((item) => item.date >= cutoffDate);
  }, [nights]);
  const average = recentNights.length ? Math.round(recentNights.reduce((sum, item) => sum + item.durationMin, 0) / recentNights.length) : null;
  const rated = recentNights.filter((item) => item.quality !== null);
  const qualityMean = rated.length ? (rated.reduce((sum, item) => sum + (item.quality ?? 0), 0) / rated.length).toFixed(1) : null;

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  function resetForm() {
    setForm(defaultForm);
    setEditingId(null);
    setFormError('');
  }
  async function saveSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const latencyMin = Number(form.latencyMin);
    const awakeMin = Number(form.awakeMin);
    const durationMin = calculateSleepDuration(form.startTime, form.endTime, form.kind, latencyMin, awakeMin);
    if (!form.date || durationMin === null) {
      setFormError('Проверь дату, время и минуты бодрствования. Продолжительность должна быть больше нуля.');
      return;
    }
    const quality = form.quality === '' ? null : Number(form.quality);
    const rested = form.rested === '' ? null : Number(form.rested);
    if (![latencyMin, awakeMin].every((value) => Number.isInteger(value) && value >= 0) ||
      (quality !== null && (!Number.isInteger(quality) || quality < 1 || quality > 5)) ||
      (rested !== null && (!Number.isInteger(rested) || rested < 1 || rested > 5))) {
      setFormError('Проверь числовые поля и оценки от 1 до 5.');
      return;
    }
    const now = new Date().toISOString();
    const record: SleepSession = {
      date: form.date, kind: form.kind, startTime: form.startTime, endTime: form.endTime,
      latencyMin, awakeMin, durationMin, quality, rested, note: form.note.trim(),
      createdAt: now, updatedAt: now,
    };
    if (editingId !== null) {
      const existing = await db.sessions.get(editingId);
      await db.sessions.update(editingId, { ...record, createdAt: existing?.createdAt ?? now });
      setNotice('Запись обновлена.');
    } else {
      await db.sessions.add(record);
      setNotice('Запись сохранена на этом устройстве.');
    }
    resetForm();
  }
  function editSession(item: SleepSession) {
    if (item.id === undefined) return;
    setEditingId(item.id);
    setForm({
      date: item.date, kind: item.kind, startTime: item.startTime, endTime: item.endTime,
      latencyMin: String(item.latencyMin), awakeMin: String(item.awakeMin),
      quality: item.quality === null ? '' : String(item.quality),
      rested: item.rested === null ? '' : String(item.rested), note: item.note,
    });
    setFormError('');
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  async function deleteSession(item: SleepSession) {
    if (item.id === undefined || !window.confirm('Удалить эту запись?')) return;
    await db.sessions.delete(item.id);
    setNotice('Запись удалена.');
    if (editingId === item.id) resetForm();
  }
  async function exportBackup() {
    const data = await db.sessions.toArray();
    const backup = { format: 'sleep-os-backup', version: 1, exportedAt: new Date().toISOString(), sessions: data };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sleep-os-backup-' + today() + '.json';
    link.click();
    URL.revokeObjectURL(url);
    setNotice('Резервная копия подготовлена. Храни её отдельно от телефона.');
  }
  async function importBackup(file?: File) {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object') throw new Error('Неверный формат файла.');
      const backup = parsed as { format?: unknown; version?: unknown; sessions?: unknown };
      if (backup.format !== 'sleep-os-backup' || backup.version !== 1 || !Array.isArray(backup.sessions) || !backup.sessions.every(isSleepSession)) {
        throw new Error('Файл не является совместимой резервной копией Sleep OS.');
      }
      if (!window.confirm('Заменить текущие ' + sessions.length + ' записей данными из копии (' + backup.sessions.length + ')? Это действие нельзя отменить.')) return;
      await db.transaction('rw', db.sessions, async () => {
        await db.sessions.clear();
        await db.sessions.bulkAdd(backup.sessions as SleepSession[]);
      });
      setNotice('Резервная копия восстановлена.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось прочитать файл.');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  }
  const previewDuration = calculateSleepDuration(form.startTime, form.endTime, form.kind, Number(form.latencyMin), Number(form.awakeMin));

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="wordmark" href="#home" aria-label="Sleep OS — главная"><span className="mark">S</span> SLEEP OS</a>
        <span className="local-label"><span className="status-dot" /> Локальный режим</span>
      </header>
      <section className="hero" id="home">
        <div>
          <p className="eyebrow">ЛИЧНЫЙ ДНЕВНИК СНА</p>
          <h1>Сон — это данные.<br /><span>Наблюдай за своим режимом.</span></h1>
          <p className="hero-copy">Записывай сон, отмечай самочувствие и постепенно замечай закономерности. Без оценок и медицинских выводов.</p>
        </div>
        <div className="hero-orbit" aria-hidden="true"><div className="orbit moon" /><div className="orbit-line" /><span>01</span></div>
      </section>
      {notice && <div className="notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Закрыть уведомление">×</button></div>}
      <section className="metrics" aria-label="Сводка">
        <article className="metric-card metric-primary"><span className="metric-label">СРЕДНЯЯ ДЛИТЕЛЬНОСТЬ</span><strong>{average === null ? '—' : formatDuration(average)}</strong><small>{recentNights.length ? 'По ' + recentNights.length + ' ночным записям за 7 дней' : 'Появится после первой записи'}</small></article>
        <article className="metric-card"><span className="metric-label">КАЧЕСТВО ПО ОЩУЩЕНИЯМ</span><strong>{qualityMean === null ? '—' : qualityMean + ' / 5'}</strong><small>{rated.length ? 'По ' + rated.length + ' субъективным оценкам' : 'Пока нет оценок'}</small></article>
        <article className="metric-card"><span className="metric-label">ЗАПИСЕЙ ВСЕГО</span><strong>{sessions.length}</strong><small>{nights.length} ночных · {sessions.length - nights.length} дневных</small></article>
      </section>
      <div className="content-grid">
        <section className="panel entry-panel" id="entry">
          <div className="section-heading"><div><p className="eyebrow">ДНЕВНИК</p><h2>{editingId === null ? 'Добавить запись' : 'Изменить запись'}</h2></div><span className="step-number">01 / 02</span></div>
          <form onSubmit={saveSession}>
            <div className="segmented" role="group" aria-label="Тип записи">
              <button type="button" className={form.kind === 'night' ? 'selected' : ''} onClick={() => update('kind', 'night')}>Ночной сон</button>
              <button type="button" className={form.kind === 'nap' ? 'selected' : ''} onClick={() => update('kind', 'nap')}>Дневной сон</button>
            </div>
            <label className="field"><span>Дата {form.kind === 'night' ? 'пробуждения' : 'дневного сна'}</span><input type="date" value={form.date} onChange={(event) => update('date', event.target.value)} required /></label>
            <div className="field-row">
              <label className="field"><span>{form.kind === 'night' ? 'Лёг в постель' : 'Начало'}</span><input type="time" value={form.startTime} onChange={(event) => update('startTime', event.target.value)} required /></label>
              <label className="field"><span>{form.kind === 'night' ? 'Проснулся' : 'Окончание'}</span><input type="time" value={form.endTime} onChange={(event) => update('endTime', event.target.value)} required /></label>
            </div>
            <div className="field-row">
              <label className="field"><span>Засыпание, мин</span><input type="number" min="0" max="720" value={form.latencyMin} onChange={(event) => update('latencyMin', event.target.value)} /></label>
              <label className="field"><span>Бодрствовал ночью, мин</span><input type="number" min="0" max="720" value={form.awakeMin} onChange={(event) => update('awakeMin', event.target.value)} /></label>
            </div>
            <div className="duration-preview"><span>Расчётная длительность сна</span><strong>{previewDuration === null ? 'Проверь время' : formatDuration(previewDuration)}</strong></div>
            <div className="field-row">
              <label className="field"><span>Как оценишь сон?</span><select value={form.quality} onChange={(event) => update('quality', event.target.value)}><option value="">Не указывать</option>{[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} / 5</option>)}</select></label>
              <label className="field"><span>Насколько выспался?</span><select value={form.rested} onChange={(event) => update('rested', event.target.value)}><option value="">Не указывать</option>{[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} / 5</option>)}</select></label>
            </div>
            <label className="field"><span>Заметка <em>необязательно</em></span><textarea rows={3} maxLength={500} placeholder="Самочувствие, обстоятельства, что повлияло на сон…" value={form.note} onChange={(event) => update('note', event.target.value)} /></label>
            {formError && <p className="form-error" role="alert">{formError}</p>}
            <div className="form-actions"><button className="primary-button" type="submit">{editingId === null ? 'Сохранить запись' : 'Сохранить изменения'} <span>↗</span></button>{editingId !== null && <button className="text-button" type="button" onClick={resetForm}>Отмена</button>}</div>
          </form>
          <p className="privacy-note"><span>⌑</span> Записи хранятся в браузере на этом устройстве. Они не отправляются на сервер.</p>
        </section>
        <section className="panel history-panel">
          <div className="section-heading"><div><p className="eyebrow">ИСТОРИЯ</p><h2>Последние записи</h2></div><span className="step-number">{String(sessions.length).padStart(2, '0')}</span></div>
          {sessions.length === 0 ? <div className="empty-state"><div className="empty-icon">◷</div><h3>Пока нет записей</h3><p>Добавь первую запись о сне. Со временем здесь появится история и динамика.</p></div> : <div className="session-list">{sessions.slice(0, 30).map((item) => <article className="session-item" key={item.id}>
            <div className="session-date"><strong>{new Date(item.date + 'T12:00:00').toLocaleDateString('ru-RU', { day: '2-digit' })}</strong><span>{new Date(item.date + 'T12:00:00').toLocaleDateString('ru-RU', { month: 'short' })}</span></div>
            <div className="session-info"><div className="session-title"><strong>{item.kind === 'night' ? 'Ночной сон' : 'Дневной сон'}</strong><span>{item.startTime} — {item.endTime}</span></div><p>{formatDuration(item.durationMin)} · качество {ratingLabel(item.quality)} · самочувствие {ratingLabel(item.rested)}</p>{item.note && <small>{item.note}</small>}</div>
            <div className="session-actions"><button type="button" onClick={() => editSession(item)} aria-label="Изменить запись">↗</button><button type="button" onClick={() => deleteSession(item)} aria-label="Удалить запись">×</button></div>
          </article>)}</div>}
          {sessions.length > 30 && <p className="list-footnote">Показаны последние 30 записей.</p>}
          <div className="backup-tools"><div><strong>Твои данные — под твоим контролем</strong><p>Делай резервную копию, чтобы не потерять записи.</p></div><div className="backup-actions"><button type="button" className="secondary-button" onClick={exportBackup}>Экспорт JSON</button><button type="button" className="secondary-button" onClick={() => importRef.current?.click()}>Импорт JSON</button><input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => void importBackup(event.target.files?.[0])} /></div></div>
        </section>
      </div>
      <footer className="footer"><span>SLEEP OS <span className="footer-muted">/ PERSONAL BUILD 0.1</span></span><span>Дневник и наблюдение, не медицинский инструмент.</span></footer>
    </main>
  );
}