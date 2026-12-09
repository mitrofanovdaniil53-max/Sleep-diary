import type { SessionKind, SleepSession } from './db';
export function minutesBetween(start: string, end: string, kind: SessionKind): number | null {
  const parse = (value: string) => {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    if (!match) return null;
    const hours = Number(match[1]), minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;
    return hours * 60 + minutes;
  };
  const startMin = parse(start), endMin = parse(end);
  if (startMin === null || endMin === null) return null;
  let difference = endMin - startMin;
  if (difference < 0 && kind === 'night') difference += 1440;
  if (difference <= 0 || difference > 1440) return null;
  return difference;
}
export function calculateSleepDuration(start: string, end: string, kind: SessionKind, latencyMin: number, awakeMin: number): number | null {
  const inBed = minutesBetween(start, end, kind);
  if (inBed === null || !Number.isInteger(latencyMin) || !Number.isInteger(awakeMin)) return null;
  if (latencyMin < 0 || awakeMin < 0 || latencyMin + awakeMin >= inBed) return null;
  return inBed - latencyMin - awakeMin;
}
export function formatDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60), minutes = totalMinutes % 60;
  return hours + ' ч ' + String(minutes).padStart(2, '0') + ' мин';
}
export function isSleepSession(value: unknown): value is SleepSession {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  if (item.kind !== 'night' && item.kind !== 'nap') return false;
  if (typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return false;
  const parsedDate = new Date(item.date + 'T00:00:00Z');
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== item.date) return false;
  if (typeof item.startTime !== 'string' || typeof item.endTime !== 'string') return false;
  const duration = calculateSleepDuration(item.startTime, item.endTime, item.kind, Number(item.latencyMin), Number(item.awakeMin));
  if (!Number.isInteger(item.latencyMin) || !Number.isInteger(item.awakeMin) || duration === null) return false;
  if (!Number.isInteger(item.durationMin) || item.durationMin !== duration) return false;
  if (item.id !== undefined && (!Number.isInteger(item.id) || Number(item.id) < 1)) return false;
  if (item.quality !== null && (!Number.isInteger(item.quality) || Number(item.quality) < 1 || Number(item.quality) > 5)) return false;
  if (item.rested !== null && (!Number.isInteger(item.rested) || Number(item.rested) < 1 || Number(item.rested) > 5)) return false;
  return typeof item.note === 'string' && item.note.length <= 500 &&
    typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt)) &&
    typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt));
}


export interface DailyNightSummary {
  date: string;
  startTime: string;
  endTime: string;
  durationMin: number;
  quality: number | null;
  rested: number | null;
}

/** Combines night segments ending on the same calendar date and suppresses near-identical overlapping imports. */
export function summarizeNightSessions(sessions: SleepSession[]): DailyNightSummary[] {
  const groups = new Map<string, SleepSession[]>();
  for (const session of sessions) {
    if (session.kind !== 'night') continue;
    const group = groups.get(session.date) ?? [];
    group.push(session);
    groups.set(session.date, group);
  }

  const summaries: DailyNightSummary[] = [];
  for (const [date, group] of groups) {
    const dayStart = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 60_000;
    const intervals = group.flatMap((session) => {
      const elapsed = minutesBetween(session.startTime, session.endTime, 'night');
      if (elapsed === null) return [];
      const endMinute = Number(session.endTime.slice(0, 2)) * 60 + Number(session.endTime.slice(3, 5));
      const end = dayStart + endMinute;
      return [{ session, start: end - elapsed, end, span: elapsed }];
    }).sort((a, b) => a.start - b.start);

    const unique: typeof intervals = [];
    for (const interval of intervals) {
      const duplicateIndex = unique.findIndex((existing) => {
        const overlap = Math.max(0, Math.min(existing.end, interval.end) - Math.max(existing.start, interval.start));
        return overlap / Math.min(existing.span, interval.span) >= 0.8;
      });
      if (duplicateIndex < 0) unique.push(interval);
      else if (interval.session.durationMin > unique[duplicateIndex].session.durationMin) unique[duplicateIndex] = interval;
    }
    if (unique.length === 0) continue;

    const firstStart = Math.min(...unique.map((item) => item.start));
    const lastEnd = Math.max(...unique.map((item) => item.end));
    const clock = (absoluteMinute: number) => {
      const minute = ((absoluteMinute % 1440) + 1440) % 1440;
      return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
    };
    summaries.push({
      date,
      startTime: clock(firstStart),
      endTime: clock(lastEnd),
      durationMin: unique.reduce((sum, item) => sum + item.session.durationMin, 0),
      quality: group.find((item) => item.quality !== null)?.quality ?? null,
      rested: group.find((item) => item.rested !== null)?.rested ?? null,
    });
  }
  return summaries.sort((a, b) => b.date.localeCompare(a.date));
}

export interface ClockTimeSummary {
  averageTime: string | null;
  spreadMin: number;
  count: number;
}
export function summarizeClockTimes(values: string[]): ClockTimeSummary | null {
  const minutes = values.flatMap((value) => {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    if (!match) return [];
    const hours = Number(match[1]);
    const mins = Number(match[2]);
    return hours <= 23 && mins <= 59 ? [hours * 60 + mins] : [];
  });
  if (minutes.length === 0) return null;
  const radians = minutes.map((value) => (value / 1440) * Math.PI * 2);
  const sin = radians.reduce((sum, value) => sum + Math.sin(value), 0);
  const cos = radians.reduce((sum, value) => sum + Math.cos(value), 0);
  const magnitude = Math.hypot(sin, cos);
  let averageTime: string | null = null;
  if (magnitude > 1e-6) {
    const angle = (Math.atan2(sin, cos) + Math.PI * 2) % (Math.PI * 2);
    const averageMinute = Math.round((angle / (Math.PI * 2)) * 1440) % 1440;
    averageTime = String(Math.floor(averageMinute / 60)).padStart(2, '0') + ':' +
      String(averageMinute % 60).padStart(2, '0');
  }
  const sorted = [...minutes].sort((a, b) => a - b);
  let largestGap = 0;
  for (let index = 0; index < sorted.length; index++) {
    const next = index === sorted.length - 1 ? sorted[0] + 1440 : sorted[index + 1];
    largestGap = Math.max(largestGap, next - sorted[index]);
  }
  return { averageTime, spreadMin: 1440 - largestGap, count: minutes.length };
}

export type SleepIntervalLike = Pick<SleepSession, 'date' | 'kind' | 'startTime' | 'endTime'>;

/** Returns true when two records of the same kind describe substantially the same clock interval. */
export function isNearDuplicateSleepSession(
  first: SleepIntervalLike,
  second: SleepIntervalLike,
  overlapThreshold = 0.8,
): boolean {
  if (first.kind !== second.kind || overlapThreshold <= 0 || overlapThreshold > 1) return false;
  const interval = (session: SleepIntervalLike) => {
    const elapsed = minutesBetween(session.startTime, session.endTime, session.kind);
    if (elapsed === null || !/^\\d{4}-\\d{2}-\\d{2}$/.test(session.date)) return null;
    const dayStart = Date.UTC(
      Number(session.date.slice(0, 4)),
      Number(session.date.slice(5, 7)) - 1,
      Number(session.date.slice(8, 10)),
    ) / 60_000;
    const endMinute = Number(session.endTime.slice(0, 2)) * 60 + Number(session.endTime.slice(3, 5));
    const end = dayStart + endMinute;
    return { start: end - elapsed, end, duration: elapsed };
  };
  const a = interval(first), b = interval(second);
  if (!a || !b) return false;
  const overlap = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  return overlap / Math.min(a.duration, b.duration) >= overlapThreshold;
}
