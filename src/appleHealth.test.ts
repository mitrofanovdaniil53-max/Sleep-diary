import { describe, expect, it } from 'vitest';
import { parseAppleHealthXml, parseAppleHealthXmlStream } from './appleHealth';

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
      startAt:'2026-12-07T20:00:00.000Z',
      endAt:'2026-12-08T04:00:00.000Z',
    });
  });

  it('preserves actual elapsed time when the local clock jumps forward', () => {
    const input = `<HealthData><Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-03-29 01:30:00 +0100" endDate="2026-03-29 08:00:00 +0200" value="HKCategoryValueSleepAnalysisAsleep"/></HealthData>`;
    const result = parseAppleHealthXml(input);
    expect(result.sessions[0]).toMatchObject({
      date:'2026-03-29', startTime:'01:30', endTime:'08:00', durationMin:330, awakeMin:0,
      startAt:'2026-03-29T00:30:00.000Z', endAt:'2026-03-29T06:00:00.000Z',
    });
  });

  it('preserves actual elapsed time when the local clock moves backward', () => {
    const input = `<HealthData><Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-10-25 01:30:00 +0200" endDate="2026-10-25 08:00:00 +0100" value="HKCategoryValueSleepAnalysisAsleep"/></HealthData>`;
    const result = parseAppleHealthXml(input);
    expect(result.sessions[0]).toMatchObject({
      date:'2026-10-25', startTime:'01:30', endTime:'08:00', durationMin:450, awakeMin:0,
      startAt:'2026-10-24T23:30:00.000Z', endAt:'2026-10-25T07:00:00.000Z',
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


  it('produces the same result when XML arrives in small chunks', async () => {
    const bytes = new TextEncoder().encode(xml);
    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < bytes.length; offset += 37) chunks.push(bytes.slice(offset, offset + 37));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    await expect(parseAppleHealthXmlStream(stream)).resolves.toEqual(parseAppleHealthXml(xml));
  });

  it('parses split tags and UTF-8 attributes', async () => {
    const input = '<HealthData><Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Часы &amp; телефон" startDate="2026-01-01 22:00:00 +0300" endDate="2026-01-02 06:00:00 +0300" value="HKCategoryValueSleepAnalysisAsleep" /></HealthData>';
    const bytes = new TextEncoder().encode(input);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let offset = 0; offset < bytes.length; offset += 5) controller.enqueue(bytes.slice(offset, offset + 5));
        controller.close();
      },
    });
    const result = await parseAppleHealthXmlStream(stream);
    expect(result.sessions[0]).toMatchObject({
      sourceName: 'Часы & телефон', date: '2026-01-02', startTime: '22:00', endTime: '06:00',
      durationMin: 480,
    });
  });

  it('reports progress while consuming the stream', async () => {
    const bytes = new TextEncoder().encode(xml);
    const progress: number[] = [];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 40));
        controller.enqueue(bytes.slice(40));
        controller.close();
      },
    });
    await parseAppleHealthXmlStream(stream, (count) => progress.push(count));
    expect(progress).toEqual([40, bytes.length]);
  });

  it('rejects a stream that is not an Apple Health export', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<root/>'));
        controller.close();
      },
    });
    await expect(parseAppleHealthXmlStream(stream)).rejects.toThrow('не похож');
  });


  it('does not skip adjacent Record tags without whitespace', async () => {
    const record = '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2026-01-01 22:00:00 +0300" endDate="2026-01-02 06:00:00 +0300" value="HKCategoryValueSleepAnalysisAsleep"/>';
    const input = '<HealthData>' + record + record.replace('2026-01-01 22:00:00', '2026-01-02 22:00:00').replace('2026-01-02 06:00:00', '2026-01-03 06:00:00') + '</HealthData>';
    const bytes = new TextEncoder().encode(input);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const result = await parseAppleHealthXmlStream(stream);
    expect(result.sessions).toHaveLength(2);
  });

  it('classifies a daytime-starting session that crosses midnight as a valid night session', () => {
    const input = `<HealthData>
      <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="2026-04-16 17:30:00 +0300" endDate="2026-04-17 00:15:00 +0300" value="HKCategoryValueSleepAnalysisAsleepCore"/>
    </HealthData>`;
    const result = parseAppleHealthXml(input);
    expect(result.sessions[0]).toMatchObject({
      kind: 'night',
      date: '2026-04-17',
      startTime: '17:30',
      endTime: '00:15',
      durationMin: 405,
      awakeMin: 0,
    });
  });

});
