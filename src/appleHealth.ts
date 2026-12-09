import type { SessionKind } from './db';

export interface AppleHealthSleepDraft {
  sourceName: string;
  date: string;
  kind: SessionKind;
  startTime: string;
  endTime: string;
  startAt: string;
  endAt: string;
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

export interface AppleHealthParseResult {
  sessions: AppleHealthSleepDraft[];
  sources: string[];
  ignoredNonSleepRecords: boolean;
}

export type AppleHealthProgress = (bytesRead: number) => void;

const SLEEP_TYPE = 'HKCategoryTypeIdentifierSleepAnalysis';
const ASLEEP_VALUES = new Set([
  'HKCategoryValueSleepAnalysisAsleep',
  'HKCategoryValueSleepAnalysisAsleepUnspecified',
  'HKCategoryValueSleepAnalysisAsleepCore',
  'HKCategoryValueSleepAnalysisAsleepDeep',
  'HKCategoryValueSleepAnalysisAsleepREM',
]);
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

function intervalFromRecord(record: string): SleepInterval | null {
  const attributes = attributesOf(record);
  if (attributes.type !== SLEEP_TYPE || !ASLEEP_VALUES.has(attributes.value ?? '')) return null;
  const start = parseAppleDate(attributes.startDate ?? '');
  const end = parseAppleDate(attributes.endDate ?? '');
  if (!start || !end || end.ms <= start.ms || end.ms - start.ms > MAX_SESSION_SPAN_MS) return null;
  return {
    sourceName: attributes.sourceName?.trim() || 'Неизвестный источник',
    startMs: start.ms,
    endMs: end.ms,
    startDate: start.date + 'T' + start.time,
    endDate: end.date + 'T' + end.time,
  };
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
        const crossesMidnight = first.startDate.slice(0, 10) !== last.endDate.slice(0, 10);
        const kind: SessionKind = crossesMidnight || startHour >= 18 || startHour < 6 ? 'night' : 'nap';
        drafts.push({
          sourceName,
          date: last.endDate.slice(0, 10),
          kind,
          startTime: first.startDate.slice(11, 16),
          endTime: last.endDate.slice(11, 16),
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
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

function createResult(intervals: SleepInterval[]): AppleHealthParseResult {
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

export function parseAppleHealthXml(xml: string): AppleHealthParseResult {
  if (!xml.trim() || !/<HealthData\b/.test(xml) || !/<Record\b/.test(xml)) {
    throw new Error('Файл не похож на экспорт Apple Health export.xml.');
  }
  const intervals: SleepInterval[] = [];
  for (const match of xml.matchAll(/<Record\b([^>]*)\/\s*>/g)) {
    const interval = intervalFromRecord(match[1]);
    if (interval) intervals.push(interval);
  }
  return createResult(intervals);
}

/**
 * Parses Apple Health XML incrementally. Only incomplete XML fragments and
 * recognized sleep intervals are retained in memory; unrelated health records
 * are discarded as the stream is read.
 */
export async function parseAppleHealthXmlStream(
  stream: ReadableStream<Uint8Array>,
  onProgress?: AppleHealthProgress,
): Promise<AppleHealthParseResult> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const intervals: SleepInterval[] = [];
  let buffer = '';
  let sawHealthData = false;
  let sawRecord = false;
  let bytesRead = 0;

  const consume = (chunk: string) => {
    buffer += chunk;
    sawHealthData ||= /<HealthData\b/.test(buffer);
    while (true) {
      const start = buffer.indexOf('<Record');
      if (start < 0) {
        buffer = buffer.slice(-32);
        return;
      }
      const end = buffer.indexOf('>', start + 7);
      if (end < 0) {
        buffer = buffer.slice(start);
        return;
      }
      sawRecord = true;
      const interval = intervalFromRecord(buffer.slice(start + 7, end));
      if (interval) intervals.push(interval);
      buffer = buffer.slice(end + 1);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      consume(decoder.decode(value, { stream: true }));
      onProgress?.(bytesRead);
    }
    consume(decoder.decode());
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  if (!sawHealthData || !sawRecord) {
    throw new Error('Файл не похож на экспорт Apple Health export.xml.');
  }
  return createResult(intervals);
}
