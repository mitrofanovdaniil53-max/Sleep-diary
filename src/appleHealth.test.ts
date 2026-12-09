import { describe, expect, it } from 'vitest';
import { parseAppleHealthXml } from './appleHealth';

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-12-07 23:00:00 +0300" endDate="2026-12-08 02:00:00 +0300" value="HKCategoryValueSleepAnalysisAsleepCore"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-12-08 02:30:00 +0300" endDate="2026-12-08 07:00:00 +0300" value="HKCategoryValueSleepAnalysisAsleepDeep"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-12-08 00:30:00 +0300" endDate="2026-12-08 01:30:00 +0300" value="HKCategoryValueSleepAnalysisAsleepREM"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="iPhone" startDate="2026-12-08 00:00:00 +0300" endDate="2026-12-08 06:00:00 +0300" value="HKCategoryValueSleepAnalysisAsleepUnspecified"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-12-08 14:00:00 +0300" endDate="2026-12-08 14:30:00 +0300" value="HKCategoryValueSleepAnalysisAsleepUnspecified"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-12-08 03:00:00 +0300" endDate="2026-12-08 04:00:00 +0300" value="HKCategoryValueSleepAnalysisAwake"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-12-08 22:00:00 +0300" endDate="2026-12-09 07:00:00 +0300" value="HKCategoryValueSleepAnalysisInBed"/>
  <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Apple Watch" startDate="2026-12-08 03:00:00 +0300" endDate="2026-12-08 03:01:00 +0300" value="60"/>
</HealthData>`;

describe('Apple Health XML import', () => {
  it('groups sleep stages by source and merges short gaps without double-counting overlaps', () => {
    const result = parseAppleHealthXml(xml);
    expect(result.sources).toEqual(['Apple Watch', 'iPhone']);
    const watchNight = result.sessions.find((item) => item.sourceName === 'Apple Watch' && item.kind === 'night');
    expect(watchNight).toMatchObject({
      date: '2026-12-08',
      startTime: '23:00',
      endTime: '07:00',
      durationMin: 450,
      awakeMin: 30,
      latencyMin: 0,
    });
  });

  it('classifies a daytime sleep block as a nap', () => {
    const result = parseAppleHealthXml(xml);
    expect(result.sessions.find((item) => item.startTime === '14:00')).toMatchObject({
      kind: 'nap', durationMin: 30, date: '2026-12-08',
    });
  });

  it('splits separate sleep episodes when the gap exceeds 30 minutes', () => {
    const input = `<HealthData>
      <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-04-16 15:51:00 +0300" endDate="2026-04-16 16:20:00 +0300" value="HKCategoryValueSleepAnalysisAsleepCore"/>
      <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-04-16 17:03:00 +0300" endDate="2026-04-16 17:30:00 +0300" value="HKCategoryValueSleepAnalysisAsleepREM"/>
    </HealthData>`;
    const result = parseAppleHealthXml(input);
    expect(result.sessions).toHaveLength(2);
    expect(result.sessions.map((item) => [item.startTime, item.endTime])).toEqual([
      ['15:51', '16:20'],
      ['17:03', '17:30'],
    ]);
  });

  it('ignores awake, in-bed, and non-sleep records', () => {
    const result = parseAppleHealthXml(xml);
    expect(result.sessions.some((item) => item.startTime === '03:00')).toBe(false);
  });

  it('rejects invalid files and exports without recognized sleep records', () => {
    expect(() => parseAppleHealthXml('<root/>')).toThrow('не похож');
    expect(() => parseAppleHealthXml('<HealthData><Record type="HKQuantityTypeIdentifierHeartRate"/></HealthData>')).toThrow('не найдены');
  });

  it('handles escaped source names and timezone offsets', () => {
    const input = `<HealthData><Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch &amp; Phone" startDate="2026-01-01 22:00:00 -0500" endDate="2026-01-02 06:00:00 -0500" value="HKCategoryValueSleepAnalysisAsleep"/></HealthData>`;
    const result = parseAppleHealthXml(input);
    expect(result.sessions[0]).toMatchObject({
      sourceName: 'Watch & Phone', date: '2026-01-02', startTime: '22:00', endTime: '06:00',
      durationMin: 480, awakeMin: 0,
    });
  });
});
