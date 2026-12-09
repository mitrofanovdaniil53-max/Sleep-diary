import { describe, expect, it } from 'vitest';
import { calculateSleepDuration, formatDuration, isSleepSession, minutesBetween, summarizeClockTimes } from './sleep';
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

describe('clock-time summaries', () => {
  it('averages times correctly across midnight', () => {
    expect(summarizeClockTimes(['22:00', '23:00', '01:00'])).toEqual({
      averageTime: '23:20', spreadMin: 180, count: 3,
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
