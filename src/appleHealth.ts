import type { SessionKind } from './db';

export interface AppleHealthSleepDraft {
  sourceName: string;
  date: string;
  kind: SessionKind;
  startTime: string;
  endTime: string;
  latencyMin: number;
  awakeMin: number;
  durationMin: number;
  note: string;
}

interface SleepInterval {
  sourceName: string;
  startMs: number;
  endMs: number;
  startDate: string;
  endDate: string;
}

interface ParsedAppleDate {
  ms: number;
  date: string;
  time: string;
}

const SLEEP_TYPE = 'HKCategoryTypeIdentifierSleepAnalysis';
const ASLEEP_VALUES = new Set([
  'HKCategoryValueSleepAnalysisAsleep',
  'HKCategoryValueSleepAnalysisAsleepUnspecified',
  'HKCategoryValueSleepAnalysisAsleepCore',
  'HKCategoryValueSleepAnalysisAsleepDeep',
  'HKCategoryValueSleepAnalysisAsleepREM',
]);
// Bridge short gaps between adjacent sleep-stage records, but keep separate
// sleep episodes apart. This is a grouping heuristic, not a medical threshold.
const MAX_MERGE_GAP_MS = 30 * 60_000;
const MAX_SESSION_SPAN_MS = 18 * 60 * 60_000;

function decodeXmlAttribute(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function parseAppleDate(value: string): ParsedAppleDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, sign, offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText);
  const offsetHour = Number(offsetHourText), offsetMinute = Number(offsetMinuteText);
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 ||
    offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > days[month - 1]) return null;
  const offset = (sign === '-' ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  const localAsUtc = new Date(0);
  localAsUtc.setUTCFullYear(year, month - 1, day);
  localAsUtc.setUTCHours(hour, minute, second, 0);
  const ms = localAsUtc.getTime() - offset * 60_000;
  if (!Number.isFinite(ms)) return null;
  return { ms, date: yearText + '-' + monthText + '-' + dayText, time: hourText + ':' + minuteText };
}

function attributesOf(record: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of record.matchAll(pattern)) {
    attributes[match[1]] = decodeXmlAttribute(match[2] ?? match[3] ?? '');
  }
  return attributes;
}

function readIntervals(xml: string): SleepInterval[] {
  const intervals: SleepInterval[] = [];
  const records = xml.matchAll(/<Record\b([^>]*)\/\s*>/g);
  for (const match of records) {
    const attributes = attributesOf(match[1]);
    if (attributes.type !== SLEEP_TYPE || !ASLEEP_VALUES.has(attributes.value ?? '')) continue;
    const start = parseAppleDate(attributes.startDate ?? '');
    const end = parseAppleDate(attributes.endDate ?? '');
    if (!start || !end || end.ms <= start.ms || end.ms - start.ms > MAX_SESSION_SPAN_MS) continue;
    intervals.push({
      sourceName: attributes.sourceName?.trim() || 'Неизвестный источник',
      startMs: start.ms,
      endMs: end.ms,
      startDate: start.date + 'T' + start.time,
      endDate: end.date + 'T' + end.time,
    });
  }
  return intervals;
}

function mergeBySource(intervals: SleepInterval[]): AppleHealthSleepDraft[] {
  const bySource = new Map<string, SleepInterval[]>();
  for (const interval of intervals) {
    const list = bySource.get(interval.sourceName) ?? [];
    list.push(interval);
    bySource.set(interval.sourceName, list);
  }
  const drafts: AppleHealthSleepDraft[] = [];
  for (const [sourceName, sourceIntervals] of bySource) {
    sourceIntervals.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    let group: SleepInterval[] = [];
    let groupEnd = 0;
    const flush = () => {
      if (group.length === 0) return;
      const first = group[0];
      const last = group.reduce((latest, item) => item.endMs > latest.endMs ? item : latest, group[0]);
      const startMs = first.startMs;
      const endMs = last.endMs;
      const spanMin = Math.round((endMs - startMs) / 60_000);
      const merged: { start: number; end: number }[] = [];
      for (const item of group) {
        const previous = merged[merged.length - 1];
        if (previous && item.startMs <= previous.end) previous.end = Math.max(previous.end, item.endMs);
        else merged.push({ start: item.startMs, end: item.endMs });
      }
      const asleepMin = Math.round(merged.reduce((sum, item) => sum + item.end - item.start, 0) / 60_000);
      const durationMin = Math.min(spanMin, asleepMin);
      if (spanMin > 0 && durationMin > 0) {
        const startHour = Number(first.startDate.slice(11, 13));
        const kind: SessionKind = startHour >= 18 || startHour < 6 ? 'night' : 'nap';
        drafts.push({
          sourceName,
          date: last.endDate.slice(0, 10),
          kind,
          startTime: first.startDate.slice(11, 16),
          endTime: last.endDate.slice(11, 16),
          latencyMin: 0,
          awakeMin: Math.max(0, spanMin - durationMin),
          durationMin,
          note: 'Импорт Apple Health. Время начала — первая отмеченная фаза сна; периоды без записей не обязательно означают бодрствование.',
        });
      }
      group = [];
    };
    for (const interval of sourceIntervals) {
      if (group.length === 0) {
        group = [interval];
        groupEnd = interval.endMs;
        continue;
      }
      const proposedEnd = Math.max(groupEnd, interval.endMs);
      if (interval.startMs - groupEnd <= MAX_MERGE_GAP_MS && proposedEnd - group[0].startMs <= MAX_SESSION_SPAN_MS) {
        group.push(interval);
        groupEnd = proposedEnd;
      } else {
        flush();
        group = [interval];
        groupEnd = interval.endMs;
      }
    }
    flush();
  }
  return drafts.sort((a, b) => b.date.localeCompare(a.date) || a.startTime.localeCompare(b.startTime));
}

export interface AppleHealthParseResult {
  sessions: AppleHealthSleepDraft[];
  sources: string[];
  ignoredNonSleepRecords: boolean;
}

export function parseAppleHealthXml(xml: string): AppleHealthParseResult {
  if (!xml.trim() || !/<HealthData\b/.test(xml) || !/<Record\b/.test(xml)) {
    throw new Error('Файл не похож на экспорт Apple Health export.xml.');
  }
  const intervals = readIntervals(xml);
  if (intervals.length === 0) {
    throw new Error('В файле не найдены распознанные интервалы сна. Проверь, что выбран export.xml с данными Sleep Analysis.');
  }
  const sessions = mergeBySource(intervals);
  return {
    sessions,
    sources: [...new Set(sessions.map((session) => session.sourceName))].sort((a, b) => a.localeCompare(b, 'ru')),
    ignoredNonSleepRecords: true,
  };
}
