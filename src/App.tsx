import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type SessionKind, type SleepSession } from './db';
import { calculateSleepDuration, formatDuration, isSleepSession, summarizeClockTimes, summarizeNightSessions } from './sleep';
import { AppleHealthImport } from './AppleHealthImport';

type Section = 'overview' | 'diary' | 'insights' | 'settings';
interface BackupPreview {
  fileName: string;
  exportedAt: string | null;
  sessions: SleepSession[];
}
const today = () => {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const createDefaultForm = () => ({
  date: today(), kind: 'night' as SessionKind, startTime: '', endTime: '',
  latencyMin: '', awakeMin: '', quality: '', rested: '', note: '',
});
const ratingLabel = (value: number | null) => value === null ? 'Не указано' : value + ' / 5';
const dateLabel = (value: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }) =>
  new Date(value + 'T12:00:00').toLocaleDateString('ru-RU', options);

export function App() {
  const sessions = useLiveQuery(() => db.sessions.orderBy('date').reverse().toArray(), []) ?? [];
  const [section, setSection] = useState<Section>('overview');
  const [analyticsPeriod, setAnalyticsPeriod] = useState<7 | 30>(7);
  const [archiveExpanded, setArchiveExpanded] = useState(false);
  const [diaryQuery, setDiaryQuery] = useState('');
  const [diaryKindFilter, setDiaryKindFilter] = useState<'all' | SessionKind>('all');
  const [form, setForm] = useState(createDefaultForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [storageNoticeDismissed, setStorageNoticeDismissed] = useState(() => {
    try { return localStorage.getItem('sleep-os-storage-notice-dismissed') === '1'; }
    catch { return false; }
  });
  const [updateStatus, setUpdateStatus] = useState('Новые версии проверяются автоматически. Здесь также можно запустить проверку вручную.');
  useEffect(() => {
    const handleUpdateStatus = (event: Event) => setUpdateStatus((event as CustomEvent<string>).detail);
    window.addEventListener('sleep-os:update-status', handleUpdateStatus);
    return () => window.removeEventListener('sleep-os:update-status', handleUpdateStatus);
  }, []);
  useEffect(() => {
    const handleUpdateRequest = () => {
      const hasUnsavedChanges = editingId !== null || form.date !== today() || form.kind !== 'night' ||
        Boolean(form.startTime || form.endTime || form.latencyMin || form.awakeMin || form.quality || form.rested || form.note);
      if (hasUnsavedChanges && !window.confirm('В форме есть несохранённые изменения. Если обновить приложение сейчас, они будут потеряны. Продолжить обновление?')) return;
      window.dispatchEvent(new Event('sleep-os:apply-update'));
    };
    window.addEventListener('sleep-os:request-update', handleUpdateRequest);
    return () => window.removeEventListener('sleep-os:request-update', handleUpdateRequest);
  }, [editingId, form]);
  const [pendingBackup, setPendingBackup] = useState<BackupPreview | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const nights = useMemo(() => sessions.filter((item) => item.kind === 'night'), [sessions]);
  const nightSummaries = useMemo(() => summarizeNightSessions(nights), [nights]);
  const currentDate = today();
  const recentNights = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 6);
    const cutoffDate = new Date(cutoff.getTime() - cutoff.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return nightSummaries.filter((item) => item.date >= cutoffDate && item.date <= currentDate);
  }, [nightSummaries, currentDate]);
  const average = recentNights.length ? Math.round(recentNights.reduce((sum, item) => sum + item.durationMin, 0) / recentNights.length) : null;
  const rated = recentNights.filter((item) => item.quality !== null);
  const qualityMean = rated.length ? (rated.reduce((sum, item) => sum + (item.quality ?? 0), 0) / rated.length).toFixed(1) : null;
  const latestNight = nightSummaries.find((item) => item.date <= currentDate) ?? null;
  const recentBedtimeStats = useMemo(
    () => recentNights.length >= 2 ? summarizeClockTimes(recentNights.map((item) => item.startTime)) : null,
    [recentNights],
  );
  const recentWakeTimeStats = useMemo(
    () => recentNights.length >= 2 ? summarizeClockTimes(recentNights.map((item) => item.endTime)) : null,
    [recentNights],
  );
  const analyticsSeries = useMemo(() => {
    const result: { date: string; duration: number | null }[] = [];
    for (let offset = analyticsPeriod - 1; offset >= 0; offset--) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const key = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const record = nightSummaries.find((item) => item.date === key);
      result.push({ date: key, duration: record?.durationMin ?? null });
    }
    return result;
  }, [nightSummaries, analyticsPeriod]);
  const analyticsStartDate = analyticsSeries[0]?.date ?? currentDate;
  const analyticsNights = useMemo(
    () => nightSummaries.filter((item) => item.date >= analyticsStartDate && item.date <= currentDate),
    [nightSummaries, analyticsStartDate, currentDate],
  );
  const analyticsRated = analyticsNights.filter((item) => item.quality !== null);
  const analyticsAverage = analyticsNights.length
    ? Math.round(analyticsNights.reduce((sum, item) => sum + item.durationMin, 0) / analyticsNights.length)
    : null;
  const analyticsQualityMean = analyticsRated.length
    ? (analyticsRated.reduce((sum, item) => sum + (item.quality ?? 0), 0) / analyticsRated.length).toFixed(1)
    : null;
  const bedtimeStats = useMemo(
    () => summarizeClockTimes(analyticsNights.map((item) => item.startTime)),
    [analyticsNights],
  );
  const wakeTimeStats = useMemo(
    () => summarizeClockTimes(analyticsNights.map((item) => item.endTime)),
    [analyticsNights],
  );
  const latest = sessions.slice(0, 3);
  const filteredSessions = useMemo(() => {
    const query = diaryQuery.trim().toLocaleLowerCase('ru-RU');
    return sessions.filter((item) => {
      if (diaryKindFilter !== 'all' && item.kind !== diaryKindFilter) return false;
      if (!query) return true;
      const searchable = [
        item.date, dateLabel(item.date, { day: 'numeric', month: 'long', year: 'numeric' }), dateLabel(item.date, { day: '2-digit', month: '2-digit', year: 'numeric' }), item.startTime, item.endTime, item.note,
        item.kind === 'night' ? 'ночной ночной сон' : 'дневной дневной сон',
        item.quality === null ? '' : String(item.quality),
        item.rested === null ? '' : String(item.rested),
      ].join(' ').toLocaleLowerCase('ru-RU');
      return searchable.includes(query);
    });
  }, [sessions, diaryQuery, diaryKindFilter]);

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  function dismissStorageNotice() {
    setStorageNoticeDismissed(true);
    try { localStorage.setItem('sleep-os-storage-notice-dismissed', '1'); } catch { /* The notice can still be dismissed for this session. */ }
  }
  function openDiary() {
    setSection('diary');
    setNotice('');
  }
  function openDiaryArchive() {
    setSection('diary');
    setArchiveExpanded(true);
    setNotice('');
  }
  function resetForm() {
    setForm(createDefaultForm());
    setEditingId(null);
    setFormError('');
  }
  async function saveSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const latencyMin = Number(form.latencyMin);
    const awakeMin = Number(form.awakeMin);
    const durationMin = calculateSleepDuration(form.startTime, form.endTime, form.kind, latencyMin, awakeMin);
    if (!form.date || form.date > today() || durationMin === null) {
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
    const existing = editingId !== null ? await db.sessions.get(editingId) : undefined;
    const preserveElapsedTime = Boolean(existing?.startAt && existing.endAt &&
      existing.date === form.date && existing.kind === form.kind &&
      existing.startTime === form.startTime && existing.endTime === form.endTime &&
      existing.latencyMin === latencyMin && existing.awakeMin === awakeMin);
    const record: SleepSession = {
      date: form.date, kind: form.kind, startTime: form.startTime, endTime: form.endTime,
      ...(preserveElapsedTime ? { startAt: existing?.startAt, endAt: existing?.endAt } : {}),
      latencyMin, awakeMin, durationMin: preserveElapsedTime && existing ? existing.durationMin : durationMin,
      quality, rested, note: form.note.trim(), createdAt: now, updatedAt: now,
    };
    if (editingId !== null) {
      await db.sessions.update(editingId, { ...record, createdAt: existing?.createdAt ?? now });
      setNotice('Запись обновлена.');
    } else {
      await db.sessions.add(record);
      setNotice('Запись сохранена на этом устройстве.');
    }
    resetForm();
    setArchiveExpanded(true);
    setSection('diary');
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
    setSection('diary');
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
    setNotice('Резервная копия подготовлена. Сохрани файл отдельно от устройства.');
  }
  async function importBackup(file?: File) {
    if (!file) return;
    setPendingBackup(null);
    setNotice('');
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object') throw new Error('Неверный формат файла.');
      const backup = parsed as { format?: unknown; version?: unknown; exportedAt?: unknown; sessions?: unknown };
      if (backup.format !== 'sleep-os-backup' || backup.version !== 1 || !Array.isArray(backup.sessions) || !backup.sessions.every(isSleepSession)) {
        throw new Error('Файл не является совместимой резервной копией Sleep OS.');
      }
      const records = backup.sessions as SleepSession[];
      const ids = records.flatMap((item) => item.id === undefined ? [] : [item.id]);
      if (new Set(ids).size !== ids.length) throw new Error('В копии обнаружены повторяющиеся идентификаторы записей. Восстановление отменено.');
      setPendingBackup({
        fileName: file.name,
        exportedAt: typeof backup.exportedAt === 'string' && Number.isFinite(Date.parse(backup.exportedAt)) ? backup.exportedAt : null,
        sessions: records,
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось прочитать файл.');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  }
  async function restoreBackup() {
    if (!pendingBackup) return;
    try {
      const currentCount = await db.sessions.count();
      if (!window.confirm('Заменить все текущие ' + currentCount + ' записей данными из выбранной копии (' + pendingBackup.sessions.length + ')? Текущий дневник будет полностью заменён. Это действие нельзя отменить.')) return;
      await db.transaction('rw', db.sessions, async () => {
        await db.sessions.clear();
        if (pendingBackup.sessions.length > 0) await db.sessions.bulkAdd(pendingBackup.sessions);
      });
      setPendingBackup(null);
      setNotice('Резервная копия восстановлена.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось восстановить резервную копию.');
    }
  }
  const previewDuration = calculateSleepDuration(form.startTime, form.endTime, form.kind, Number(form.latencyMin), Number(form.awakeMin));
  const nav: { id: Section; label: string; icon: string }[] = [
    { id: 'overview', label: 'Обзор', icon: '⌂' },
    { id: 'diary', label: 'Дневник', icon: '◷' },
    { id: 'insights', label: 'Аналитика', icon: '⌁' },
    { id: 'settings', label: 'Настройки', icon: '⚙' },
  ];

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <a className="brand" href="#overview" onClick={(event) => { event.preventDefault(); setSection('overview'); }}>
          <span className="brand-mark">S</span><span><strong>sleep os</strong><small>PERSONAL SLEEP JOURNAL</small></span>
        </a>
        <div className="nav-caption">РАБОЧЕЕ ПРОСТРАНСТВО</div>
        <nav className="side-nav" aria-label="Основная навигация">
          {nav.map((item) => <button key={item.id} type="button" className={section === item.id ? 'nav-item active' : 'nav-item'} onClick={() => { setSection(item.id); setNotice(''); }}>
            <span className="nav-icon">{item.icon}</span>{item.label}{section === item.id && <span className="nav-indicator" />}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <span className="privacy-symbol">◈</span>
          <strong>Твои данные остаются твоими</strong>
          <p>Записи хранятся локально на этом устройстве.</p>
          <span className="local-status"><i /> Локальный режим</span>
        </div>
      </aside>

      <main className="main-area">
        <header className="mobile-header">
          <a className="brand compact" href="#overview" onClick={(event) => { event.preventDefault(); setSection('overview'); }}>
            <span className="brand-mark">S</span><strong>sleep os</strong>
          </a>
          <span className="local-status"><i /> Локально</span>
        </header>
        <div className="page-wrap">
          {notice && <div className="notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Закрыть уведомление">×</button></div>}

          {section === 'overview' && <section className="page-section">
            <div className="page-heading">
              <div><p className="eyebrow">СРЕДА НАБЛЮДЕНИЯ</p><h1>Обзор</h1><p className="page-description">Спокойный взгляд на твой режим сна. Данные важнее догадок.</p></div>
              <button className="button-primary" type="button" onClick={openDiary}>＋ Добавить запись</button>
            </div>
            {sessions.length === 0 && !storageNoticeDismissed && <div className="notice-inline first-run-storage-notice" role="note">
              <strong>Перед началом работы</strong>
              <p>Записи хранятся только в локальной базе этого приложения. На iPhone Safari и установленная иконка Sleep OS могут хранить данные отдельно. Выбери один вариант для ежедневного использования и периодически сохраняй JSON-копию.</p>
              <button type="button" className="text-link" onClick={dismissStorageNotice}>Понятно</button>
            </div>}
            <div className="welcome-panel">
              <div><span className="welcome-kicker">SLEEP OS / ЛИЧНЫЙ ДНЕВНИК</span><h2>Понимать свой сон<br /><span>начинается с наблюдения.</span></h2><p>Фиксируй продолжительность, ощущения и обстоятельства. Со временем записи помогут увидеть собственные закономерности.</p></div>
              <div className="welcome-orb" aria-hidden="true"><span>SO</span></div>
            </div>
            <div className="section-title-row"><div><p className="eyebrow">ПОСЛЕДНИЕ 7 ДНЕЙ</p><h2>Краткая сводка</h2></div><span className="muted-meta">{recentNights.length} ночных записей</span></div>
            <div className="stat-grid">
              <article className="stat-card featured"><span>СРЕДНЯЯ ДЛИТЕЛЬНОСТЬ</span><strong>{average === null ? '—' : formatDuration(average)}</strong><small>{average === null ? 'Недостаточно данных' : 'Среднее по внесённым ночным записям'}</small></article>
              <article className="stat-card"><span>КАЧЕСТВО ПО ОЩУЩЕНИЯМ</span><strong>{qualityMean === null ? '—' : qualityMean + ' / 5'}</strong><small>{rated.length ? 'По ' + rated.length + ' субъективным оценкам' : 'Оценки пока не указаны'}</small></article>
              <article className="stat-card"><span>ЗАПИСЕЙ В ДНЕВНИКЕ</span><strong>{sessions.length}</strong><small>{nights.length} ночных · {sessions.length - nights.length} дневных</small></article>
            </div>
            <div className="overview-detail-grid">
              <article className="surface overview-detail-card">
                <div className="overview-detail-heading"><span className="eyebrow">ПОСЛЕДНЯЯ НОЧНАЯ ЗАПИСЬ</span><button className="text-link" type="button" onClick={openDiaryArchive}>Дневник →</button></div>
                {latestNight ? <>
                  <strong className="overview-detail-value">{formatDuration(latestNight.durationMin)}</strong>
                  <span className="overview-detail-date">{dateLabel(latestNight.date, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                  <div className="overview-detail-meta"><span>{latestNight.startTime} — {latestNight.endTime}</span><span>{latestNight.quality === null ? 'Оценка не указана' : 'Качество: ' + latestNight.quality + ' / 5'}</span></div>
                </> : <div className="overview-detail-empty"><strong>Ночной записи пока нет</strong><span>Добавь сон вручную или импортируй историю из Apple Health.</span></div>}
              </article>
              <article className="surface overview-detail-card">
                <div className="overview-detail-heading"><span className="eyebrow">ВРЕМЯ СНА / 7 ДНЕЙ</span><button className="text-link" type="button" onClick={() => setSection('insights')}>Аналитика →</button></div>
                {recentBedtimeStats && recentWakeTimeStats ? <>
                  <div className="overview-time-pair">
                    <div><span>Отбой</span><strong>{recentBedtimeStats.averageTime}</strong><small>Разброс {formatDuration(recentBedtimeStats.spreadMin)}</small></div>
                    <div><span>Подъём</span><strong>{recentWakeTimeStats.averageTime}</strong><small>Разброс {formatDuration(recentWakeTimeStats.spreadMin)}</small></div>
                  </div>
                  <span className="overview-detail-date">По {recentNights.length} ночным записям</span>
                </> : <div className="overview-detail-empty"><strong>{recentNights.length === 1 ? 'Пока одна ночная запись' : 'Пока недостаточно данных'}</strong><span>Для сводки времени отбоя и подъёма нужны минимум две записи за последние 7 дней.</span></div>}
              </article>
            </div>
            <div className="section-title-row"><div><p className="eyebrow">ИСТОРИЯ</p><h2>Недавние записи</h2></div><button className="text-link" type="button" onClick={openDiaryArchive}>Весь дневник →</button></div>
            <div className="surface recent-surface">
              {latest.length === 0 ? <div className="empty-state"><span className="empty-symbol">◷</span><h3>Здесь появится твоя история</h3><p>Добавь первую запись, чтобы начать наблюдать за своим сном.</p><button className="button-secondary" type="button" onClick={openDiary}>Добавить первую запись</button></div> :
                latest.map((item) => <article className="recent-row" key={item.id}>
                  <div className="date-chip"><strong>{dateLabel(item.date, { day: '2-digit' })}</strong><span>{dateLabel(item.date, { month: 'short' })}</span></div>
                  <div className="recent-details"><strong>{item.kind === 'night' ? 'Ночной сон' : 'Дневной сон'}</strong><small>{item.startTime} — {item.endTime} · {ratingLabel(item.quality)} качество</small></div>
                  <strong className="recent-duration">{formatDuration(item.durationMin)}</strong>
                  <button className="icon-button" type="button" onClick={() => editSession(item)} aria-label="Изменить запись">↗</button>
                </article>)}
            </div>
          </section>}

          {section === 'diary' && <section className="page-section">
            <div className="page-heading"><div><p className="eyebrow">ЗАПИСИ И НАБЛЮДЕНИЯ</p><h1>Дневник</h1><p className="page-description">Добавляй ночной и дневной сон. Необязательные поля можно оставить пустыми.</p></div><span className="count-pill">{sessions.length} {sessions.length === 1 ? 'запись' : 'записей'}</span></div>
            <div className="diary-layout">
              <section className="surface form-surface">
                <div className="surface-heading"><div><p className="eyebrow">{editingId === null ? 'НОВАЯ ЗАПИСЬ' : 'РЕДАКТИРОВАНИЕ'}</p><h2>{editingId === null ? 'Зафиксировать сон' : 'Изменить запись'}</h2></div>{editingId !== null && <span className="editing-pill">Редактирование</span>}</div>
                <form onSubmit={saveSession}>
                  <div className="segmented" role="group" aria-label="Тип записи">
                    <button type="button" className={form.kind === 'night' ? 'selected' : ''} onClick={() => update('kind', 'night')}>Ночной сон</button>
                    <button type="button" className={form.kind === 'nap' ? 'selected' : ''} onClick={() => update('kind', 'nap')}>Дневной сон</button>
                  </div>
                  <label className="field"><span>Дата {form.kind === 'night' ? 'пробуждения' : 'дневного сна'}</span><input type="date" value={form.date} max={currentDate} onChange={(event) => update('date', event.target.value)} required /></label>
                  <div className="field-row">
                    <label className="field"><span>{form.kind === 'night' ? 'Лёг в постель' : 'Начало'}</span><input type="time" value={form.startTime} onChange={(event) => update('startTime', event.target.value)} required /></label>
                    <label className="field"><span>{form.kind === 'night' ? 'Проснулся' : 'Окончание'}</span><input type="time" value={form.endTime} onChange={(event) => update('endTime', event.target.value)} required /></label>
                  </div>
                  <div className="duration-preview"><span>Расчётная длительность сна</span><strong>{previewDuration === null ? (!form.startTime || !form.endTime ? 'Укажи время' : 'Проверь время') : formatDuration(previewDuration)}</strong></div>
                  <details className="optional-fields" open={Boolean(form.latencyMin || form.awakeMin || form.quality || form.rested || form.note)}>
                    <summary><span>Дополнительные данные</span><small>Необязательно</small></summary>
                    <div className="optional-fields-content">
                      <div className="field-row">
                        <label className="field"><span>Время засыпания, мин</span><input type="number" min="0" max="720" value={form.latencyMin} onChange={(event) => update('latencyMin', event.target.value)} /></label>
                        <label className="field"><span>Бодрствование ночью, мин</span><input type="number" min="0" max="720" value={form.awakeMin} onChange={(event) => update('awakeMin', event.target.value)} /></label>
                      </div>
                      <p className="field-hint">Если не знаешь точные значения, оставь поля пустыми: при расчёте они будут приняты за 0 минут.</p>
                      <div className="field-row">
                        <label className="field"><span>Качество сна</span><select value={form.quality} onChange={(event) => update('quality', event.target.value)}><option value="">Не указывать</option><option value="1">1 — очень низкое</option><option value="2">2 — низкое</option><option value="3">3 — среднее</option><option value="4">4 — хорошее</option><option value="5">5 — очень хорошее</option></select></label>
                        <label className="field"><span>Насколько выспался</span><select value={form.rested} onChange={(event) => update('rested', event.target.value)}><option value="">Не указывать</option><option value="1">1 — совсем нет</option><option value="2">2 — скорее нет</option><option value="3">3 — частично</option><option value="4">4 — в основном да</option><option value="5">5 — полностью</option></select></label>
                      </div>
                      <label className="field"><span>Заметка</span><textarea rows={3} maxLength={500} placeholder="Самочувствие, обстоятельства, что могло повлиять на сон…" value={form.note} onChange={(event) => update('note', event.target.value)} /></label>
                    </div>
                  </details>
                  {formError && <p className="form-error" role="alert">{formError}</p>}
                  <div className="form-actions"><button className="button-primary" type="submit">{editingId === null ? 'Сохранить запись' : 'Сохранить изменения'} <span>→</span></button>{editingId !== null && <button className="button-quiet" type="button" onClick={resetForm}>Отмена</button>}</div>
                </form>
                <p className="privacy-note">◈ Записи хранятся локально в приложении на этом устройстве и не отправляются на сервер.</p>
              </section>
              <section className="surface history-surface">
                <div className="surface-heading"><div><p className="eyebrow">АРХИВ</p><h2>Все записи</h2></div><div className="archive-heading-actions"><span className="muted-meta">{sessions.length} {sessions.length === 1 ? 'запись' : 'записей'}</span><button className="archive-toggle" type="button" aria-expanded={archiveExpanded} onClick={() => setArchiveExpanded((expanded) => !expanded)}>{archiveExpanded ? 'Свернуть' : 'Развернуть'} <span aria-hidden="true">{archiveExpanded ? '⌃' : '⌄'}</span></button></div></div>
                {archiveExpanded && <>
                  {sessions.length > 0 && <div className="diary-tools">
                    <label className="diary-search"><span className="visually-hidden">Поиск по дневнику</span><span aria-hidden="true">⌕</span><input type="search" value={diaryQuery} onChange={(event) => setDiaryQuery(event.target.value)} placeholder="Поиск по дате, времени или заметке" /></label>
                    <div className="diary-filter-row">
                      <div className="diary-kind-filter" role="group" aria-label="Тип записей">
                        <button type="button" className={diaryKindFilter === 'all' ? 'selected' : ''} aria-pressed={diaryKindFilter === 'all'} onClick={() => setDiaryKindFilter('all')}>Все</button>
                        <button type="button" className={diaryKindFilter === 'night' ? 'selected' : ''} aria-pressed={diaryKindFilter === 'night'} onClick={() => setDiaryKindFilter('night')}>Ночные</button>
                        <button type="button" className={diaryKindFilter === 'nap' ? 'selected' : ''} aria-pressed={diaryKindFilter === 'nap'} onClick={() => setDiaryKindFilter('nap')}>Дневные</button>
                      </div>
                      <span className="diary-result-count">Показано {filteredSessions.length} из {sessions.length}</span>
                    </div>
                  </div>}
                  {sessions.length === 0 ? <div className="empty-state compact-empty"><span className="empty-symbol">◷</span><h3>Записей пока нет</h3><p>Сохранённые наблюдения будут отображаться здесь.</p></div> :
                    filteredSessions.length === 0 ? <div className="empty-state compact-empty"><span className="empty-symbol">⌕</span><h3>Ничего не найдено</h3><p>Измени запрос или сбрось фильтры, чтобы увидеть записи.</p><button className="button-secondary" type="button" onClick={() => { setDiaryQuery(''); setDiaryKindFilter('all'); }}>Сбросить фильтры</button></div> :
                    <div className="session-list">{filteredSessions.map((item) => <article className="session-row" key={item.id}>
                      <div className="date-chip"><strong>{dateLabel(item.date, { day: '2-digit' })}</strong><span>{dateLabel(item.date, { month: 'short' })}</span></div>
                      <div className="session-main">
                        <strong>{item.kind === 'night' ? 'Ночной сон' : 'Дневной сон'}</strong>
                        <small>{item.startTime} — {item.endTime} · {formatDuration(item.durationMin)}</small>
                        <details className="session-extra">
                          <summary>Подробности</summary>
                          <div className="session-extra-grid">
                            <div><span>Качество</span><strong>{ratingLabel(item.quality)}</strong></div>
                            <div><span>Самочувствие</span><strong>{ratingLabel(item.rested)}</strong></div>
                            <div><span>Засыпание</span><strong>{item.latencyMin} мин</strong></div>
                            <div><span>Бодрствование</span><strong>{item.awakeMin} мин</strong></div>
                          </div>
                          {item.note && <p className="session-note">{item.note}</p>}
                        </details>
                      </div>
                      <div className="row-actions"><button className="icon-button" type="button" onClick={() => editSession(item)} aria-label="Изменить запись">↗</button><button className="icon-button" type="button" onClick={() => deleteSession(item)} aria-label="Удалить запись">×</button></div>
                    </article>)}</div>}
                </>}
              </section>
            </div>
          </section>}

          {section === 'insights' && <section className="page-section">
            <div className="page-heading"><div><p className="eyebrow">ДАННЫЕ БЕЗ ДОГАДОК</p><h1>Аналитика</h1><p className="page-description">Сводка построена только по тем наблюдениям, которые ты внёс в дневник.</p></div><div className="period-switch" role="group" aria-label="Период аналитики"><button type="button" className={analyticsPeriod === 7 ? 'selected' : ''} aria-pressed={analyticsPeriod === 7} onClick={() => setAnalyticsPeriod(7)}>7 дней</button><button type="button" className={analyticsPeriod === 30 ? 'selected' : ''} aria-pressed={analyticsPeriod === 30} onClick={() => setAnalyticsPeriod(30)}>30 дней</button></div></div>
            <div className="stat-grid insight-stats">
              <article className="stat-card featured"><span>СРЕДНЯЯ ДЛИТЕЛЬНОСТЬ</span><strong>{analyticsAverage === null ? '—' : formatDuration(analyticsAverage)}</strong><small>По {analyticsNights.length} ночам с записью</small></article>
              <article className="stat-card"><span>СРЕДНЕЕ КАЧЕСТВО</span><strong>{analyticsQualityMean === null ? '—' : analyticsQualityMean + ' / 5'}</strong><small>{analyticsRated.length ? analyticsRated.length + ' субъективных оценок' : 'Оценок пока нет'}</small></article>
              <article className="stat-card"><span>ДНЕВНЫЕ СНЫ</span><strong>{sessions.filter((item) => item.kind === 'nap' && item.date >= analyticsStartDate && item.date <= currentDate).length}</strong><small>Записей за выбранный период</small></article>
            </div>
            <div className="analytics-coverage" role="status">
              <div><strong>{analyticsNights.length} из {analyticsPeriod}</strong><span>дней с ночной записью</span></div>
              <div className="analytics-coverage-track" role="img" aria-label={`Есть записи за ${analyticsNights.length} из ${analyticsPeriod} дней`}><span style={{width: (analyticsNights.length / analyticsPeriod * 100) + '%'}} /></div>
              <small>{analyticsPeriod - analyticsNights.length === 0 ? 'Записи есть за каждый день периода.' : 'Нет записи за ' + (analyticsPeriod - analyticsNights.length) + ' ' + (analyticsPeriod - analyticsNights.length === 1 ? 'день' : analyticsPeriod - analyticsNights.length < 5 ? 'дня' : 'дней') + '. Это не означает, что ты не спал.'}</small>
            </div>
            <section className="surface chart-surface">
              <div className="surface-heading"><div><p className="eyebrow">ДЛИТЕЛЬНОСТЬ</p><h2>Ночные записи по дням</h2></div><span className="chart-legend"><i /> Сон</span></div>
              {analyticsNights.length === 0 ? <div className="empty-state chart-empty"><span className="empty-symbol">⌁</span><h3>Пока недостаточно данных</h3><p>Добавь первую ночную запись или импортируй историю из Apple Health, чтобы увидеть динамику сна.</p><button className="button-secondary" type="button" onClick={openDiary}>Добавить запись</button></div> : <div className={analyticsPeriod === 30 ? 'chart-scroll month-chart-scroll' : 'chart-scroll'}><div className={analyticsPeriod === 30 ? 'bar-chart month-chart' : 'bar-chart'} role="img" aria-label={`Длительность ночного сна за последние ${analyticsPeriod} дней`}>
                {analyticsSeries.map((item) => <div className="bar-column" key={item.date} title={dateLabel(item.date, { day: 'numeric', month: 'long', year: 'numeric' }) + ': ' + (item.duration === null ? 'нет записи' : formatDuration(item.duration))}><div className="bar-value">{item.duration === null ? '' : (item.duration / 60).toFixed(1).replace('.', ',') + ' ч'}</div><div className="bar-track"><div className={item.duration === null ? 'bar-fill empty' : 'bar-fill'} style={{ height: item.duration === null ? '0%' : Math.max(4, Math.min(100, item.duration / 720 * 100)) + '%' }} /></div><span>{analyticsPeriod === 7 ? dateLabel(item.date, { weekday: 'short' }) : dateLabel(item.date, { day: 'numeric' })}</span></div>)}
              </div></div>}
              <p className="chart-note">Пустой столбец означает, что запись за этот день не добавлена. График показывает длительность по дням; шкала столбцов — до 12 часов. Он не оценивает качество сна.</p>
            </section>
            <section className="surface regularity-surface">
              <div className="surface-heading"><div><p className="eyebrow">РЕЖИМ</p><h2>Регулярность сна</h2></div><span className="count-pill">{analyticsNights.length} ночей</span></div>
              <div className="regularity-grid">
                <article className="regularity-card"><span>ЛЁГ В ПОСТЕЛЬ</span><strong>{bedtimeStats?.averageTime ?? '—'}</strong><small>{bedtimeStats ? 'Разброс: ' + formatDuration(bedtimeStats.spreadMin) : 'Недостаточно данных'}</small></article>
                <article className="regularity-card"><span>ПРОБУЖДЕНИЕ</span><strong>{wakeTimeStats?.averageTime ?? '—'}</strong><small>{wakeTimeStats ? 'Разброс: ' + formatDuration(wakeTimeStats.spreadMin) : 'Недостаточно данных'}</small></article>
              </div>
              <p className="chart-note">Ориентир рассчитан по среднему времени на 24-часовом циферблате. Разброс показывает кратчайший временной интервал, в который попадают все записи периода. Это описание режима, а не медицинская оценка.</p>
            </section>
            <section className="surface interpretation-surface"><div className="info-icon">i</div><div><h3>Как читать эти данные</h3><p>Средние значения описывают только внесённые записи. Они не показывают причины изменений и не являются медицинской оценкой. Для осмысленных выводов важно регулярно фиксировать сон и собственные ощущения.</p></div></section>
          </section>}

          {section === 'settings' && <section className="page-section">
            <div className="page-heading"><div><p className="eyebrow">ПРИЛОЖЕНИЕ И ДАННЫЕ</p><h1>Настройки</h1><p className="page-description">Управление данными и информация о том, как работает Sleep OS.</p></div></div>
            <section className="surface settings-group"><div className="surface-heading"><div><p className="eyebrow">РЕЗЕРВНОЕ КОПИРОВАНИЕ</p><h2>Твои данные — под твоим контролем</h2></div><span className="settings-symbol">↗</span></div><p className="settings-copy">Экспортируй записи в JSON, чтобы хранить отдельную копию. При восстановлении данные в текущем приложении будут заменены содержимым файла.</p><div className="backup-actions"><button type="button" className="button-primary" onClick={() => void exportBackup()}>Экспортировать данные</button><button type="button" className="button-secondary" onClick={() => importRef.current?.click()}>Импортировать копию</button><input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => void importBackup(event.target.files?.[0])} /></div><p className="settings-footnote">Формат копии: JSON · Совместимость с резервными копиями Sleep OS версии 1.</p></section>
            {pendingBackup && <section className="surface settings-group backup-preview" aria-live="polite">
              <div className="surface-heading"><div><p className="eyebrow">ПРОВЕРКА ФАЙЛА</p><h2>Готово к восстановлению</h2></div><span className="settings-symbol">!</span></div>
              <p className="settings-copy">Файл: <strong>{pendingBackup.fileName}</strong></p>
              <div className="backup-preview-details">
                <span>Записей в копии</span><strong>{pendingBackup.sessions.length}</strong>
                <span>Период данных</span><strong>{pendingBackup.sessions.length ? dateLabel(pendingBackup.sessions.reduce((min, item) => item.date < min ? item.date : min, pendingBackup.sessions[0].date)) + ' — ' + dateLabel(pendingBackup.sessions.reduce((max, item) => item.date > max ? item.date : max, pendingBackup.sessions[0].date)) : 'Пустая копия'}</strong>
                <span>Дата экспорта</span><strong>{pendingBackup.exportedAt ? new Date(pendingBackup.exportedAt).toLocaleString('ru-RU') : 'Не указана'}</strong>
              </div>
              <p className="settings-footnote">Восстановление полностью заменит текущий дневник. Перед продолжением убедись, что выбран нужный файл. При необходимости сначала экспортируй текущие данные.</p>
              <div className="backup-actions"><button type="button" className="button-primary" onClick={() => void restoreBackup()}>Заменить дневник данными копии</button><button type="button" className="button-secondary" onClick={() => setPendingBackup(null)}>Отмена</button></div>
            </section>}
            <section className="surface settings-group"><div className="surface-heading"><div><p className="eyebrow">КОНФИДЕНЦИАЛЬНОСТЬ</p><h2>Локальное хранение</h2></div><span className="settings-symbol">◈</span></div><p className="settings-copy">Записи сохраняются в локальной базе данных приложения на этом устройстве. В текущей версии аккаунта и облачной синхронизации нет.</p><div className="notice-inline"><strong>Важно для iPhone</strong><p>Safari и приложение, добавленное на экран «Домой», могут хранить данные отдельно. Если пользуешься установленной версией, добавляй новые записи именно через неё. Для переноса используй экспорт и импорт JSON.</p></div></section>
            <section className="surface settings-group"><div className="surface-heading"><div><p className="eyebrow">ВЕРСИЯ ПРИЛОЖЕНИЯ</p><h2>Обновление Sleep OS</h2></div><span className="settings-symbol">↻</span></div><p className="settings-copy">Sleep OS проверяет наличие новых версий при открытии приложения, возвращении к нему и периодически во время работы. Если обновление найдено, здесь появится уведомление с кнопкой установки.</p><div className="backup-actions"><button type="button" className="button-secondary" onClick={() => window.dispatchEvent(new Event('sleep-os:check-update'))}>Проверить обновления</button></div><p className="settings-footnote" role="status" aria-live="polite">{updateStatus}</p></section>
            <AppleHealthImport />
            <section className="surface settings-group about-group"><div><p className="eyebrow">О ПРОЕКТЕ</p><h2>Sleep OS <span className="version-pill">0.1</span></h2><p className="settings-copy">Личный дневник сна и инструмент наблюдения за привычками. Не предназначен для диагностики, лечения или замены консультации специалиста.</p></div><div className="about-meta"><span>Язык интерфейса</span><strong>Русский</strong><span>Режим данных</span><strong>Локальный</strong></div></section>
          </section>}

          <footer className="page-footer"><span>SLEEP OS · PERSONAL BUILD</span><span>Наблюдение, а не медицинский инструмент.</span></footer>
        </div>
      </main>
      <nav className="bottom-nav" aria-label="Основная навигация">
        {nav.map((item) => <button key={item.id} type="button" className={section === item.id ? 'bottom-item active' : 'bottom-item'} onClick={() => { setSection(item.id); setNotice(''); }}><span>{item.icon}</span><small>{item.label}</small></button>)}
      </nav>
    </div>
  );
}
