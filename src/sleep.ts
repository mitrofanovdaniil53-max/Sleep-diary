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
