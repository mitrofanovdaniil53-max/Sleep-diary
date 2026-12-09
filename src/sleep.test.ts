import { describe, expect, it } from 'vitest';
import { calculateSleepDuration, formatDuration, isSleepSession, minutesBetween, summarizeClockTimes, summarizeNightSessions, isNearDuplicateSleepSession } from './sleep';
describe('sleep duration calculations', () => {
  it('calculates overnight interval across midnight', () => {
    expect(minutesBetween('23:30', '07:30', 'night')).toBe(480);
    expect(calculateSleepDuration('23:30', '07:30', 'night', 15, 20)).toBe(445);
  });
  it('does not wrap daytime naps across midnight', () => {
    expect(minutesBetween('13:00', '14:30', 'nap')).toBe(90);
    expect(minutesBetween('14:30', '13:00', 'nap')).toBeNull();
  });
  it('rejects invalid time and impossible intervals', () => {
    expect(minutesBetween('25:00', '07:00', 'night')).toBeNull();
    expect(minutesBetween('23:00', '23:00', 'night')).toBeNull();
    expect(calculateSleepDuration('23:00', '07:00', 'night', 300, 180)).toBeNull();
    expect(calculateSleepDuration('23:00', '07:00', 'night', -1, 0)).toBeNull();
  });
  it('formats duration in hours and minutes', () => {
    expect(formatDuration(485)).toBe('8 ч 05 мин');
  });
});
describe('backup record validation', () => {
  const valid = { id:1,date:'2026-12-08',kind:'night',startTime:'23:30',endTime:'07:30',latencyMin:15,awakeMin:20,durationMin:445,quality:4,rested:3,note:'',createdAt:'2026-12-09T08:00:00.000Z',updatedAt:'2026-12-09T08:00:00.000Z' };
  it('accepts a valid session record', () => expect(isSleepSession(valid)).toBe(true));
  it('rejects impossible dates and inconsistent duration values', () => {
    expect(isSleepSession({ ...valid, date:'2026-02-31' })).toBe(false);
    expect(isSleepSession({ ...valid, durationMin:480 })).toBe(false);
  });
});


describe('daily night summaries', () => {
  const session = (date: string, startTime: string, endTime: string, durationMin: number) => ({
    date, kind: 'night' as const, startTime, endTime, durationMin,
    latencyMin: 0, awakeMin: 0, quality: null, rested: null, note: '',
    createdAt: '2026-12-09T00:00:00.000Z', updatedAt: '2026-12-09T00:00:00.000Z',
  });

  it('combines separate sleep segments ending on the same date', () => {
    expect(summarizeNightSessions([
      session('2026-12-09', '23:00', '03:00', 240),
      session('2026-12-09', '03:35', '07:00', 205),
    ])).toEqual([{ date: '2026-12-09', startTime: '23:00', endTime: '07:00', durationMin: 445, quality: null, rested: null }]);
  });

  it('does not double-count near-identical overlapping records', () => {
    expect(summarizeNightSessions([
      session('2026-12-09', '21:51', '06:00', 477),
      session('2026-12-09', '22:01', '05:59', 476),
    ])).toEqual([{ date: '2026-12-09', startTime: '21:51', endTime: '06:00', durationMin: 477, quality: null, rested: null }]);
  });
});

describe('clock-time summaries', () => {
  it('averages times correctly across midnight', () => {
    expect(summarizeClockTimes(['22:00', '23:00', '01:00'])).toEqual({
      averageTime: '23:19', spreadMin: 180, count: 3,
    });
  });
  it('returns zero spread for one valid record and ignores invalid values', () => {
    expect(summarizeClockTimes(['invalid', '08:15', '25:00'])).toEqual({
      averageTime: '08:15', spreadMin: 0, count: 1,
    });
  });
  it('marks an ambiguous circular average as unavailable', () => {
    expect(summarizeClockTimes(['00:00', '12:00'])?.averageTime).toBeNull();
  });
  it('returns null when no valid times exist', () => {
    expect(summarizeClockTimes(['', '24:00', '12:60'])).toBeNull();
  });
});

describe('near-duplicate sleep detection', () => {
  const interval = (date: string, startTime: string, endTime: string, kind: 'night' | 'nap' = 'night') => ({
    date, startTime, endTime, kind,
  });

  it('detects records with slightly shifted boundaries across midnight', () => {
    expect(isNearDuplicateSleepSession(
      interval('2026-12-09', '21:51', '06:00'),
      interval('2026-12-09', '22:01', '05:59'),
    )).toBe(true);
  });

  it('does not classify separate sleep episodes as duplicates', () => {
    expect(isNearDuplicateSleepSession(
      interval('2026-12-09', '23:00', '03:00'),
      interval('2026-12-09', '03:35', '07:00'),
    )).toBe(false);
  });

  it('compares intervals that cross a date boundary', () => {
    expect(isNearDuplicateSleepSession(
      interval('2026-12-10', '23:50', '00:20'),
      interval('2026-12-10', '23:55', '00:25'),
    )).toBe(true);
  });

  it('does not compare night sleep with naps', () => {
    expect(isNearDuplicateSleepSession(
      interval('2026-12-09', '22:00', '06:00', 'night'),
      interval('2026-12-09', '22:01', '05:59', 'nap'),
    )).toBe(false);
  });
});
