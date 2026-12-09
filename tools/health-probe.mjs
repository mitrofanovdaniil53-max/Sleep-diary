import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { parseAppleTime } from './apple-time.mjs';

const path = process.argv[2];
if (!path) {
  console.error('Использование: node tools/health-probe.mjs <путь к export.xml>');
  process.exit(1);
}
const sha = (value) => createHash('sha256').update(String(value)).digest('hex');
const attr = (line, name) => {
  const match = line.match(new RegExp('\\b' + name + '="([^"]*)"'));
  return match ? match[1] : null;
};
const report = { totalLines:0, sleepRecords:0, values:{}, unparsedTimes:0, badRange:0, zeroLength:0, missingCreationDate:0, offsets:{}, months:{min:null,max:null}, duplicates:0, sources:{} };
const seen = new Set();
let current = null;
function finalize() {
  if (!current) return;
  const record = current;
  current = null;
  report.sleepRecords += 1;
  report.values[record.value ?? 'null'] = (report.values[record.value ?? 'null'] ?? 0) + 1;
  const start = parseAppleTime(record.start);
  const end = parseAppleTime(record.end);
  const created = parseAppleTime(record.created);
  if (!start || !end) report.unparsedTimes += 1;
  if (!record.created) report.missingCreationDate += 1;
  if (start && end) {
    if (end.ms < start.ms) report.badRange += 1;
    if (end.ms === start.ms) report.zeroLength += 1;
    const fingerprint = sha([record.source, record.device, record.value, start.ms, end.ms, created?.ms ?? ''].join('|'));
    if (seen.has(fingerprint)) report.duplicates += 1;
    else seen.add(fingerprint);
  }
  if (record.start) {
    const offset = record.start.slice(-5);
    report.offsets[offset] = (report.offsets[offset] ?? 0) + 1;
    const month = record.start.slice(0, 7);
    if (!report.months.min || month < report.months.min) report.months.min = month;
    if (!report.months.max || month > report.months.max) report.months.max = month;
  }
  const sourceKey = 'source#' + sha([record.source, record.device].join('|')).slice(0, 6);
  report.sources[sourceKey] = (report.sources[sourceKey] ?? 0) + 1;
}
const reader = createInterface({ input:createReadStream(path,{encoding:'utf8'}), crlfDelay:Infinity });
for await (const line of reader) {
  report.totalLines += 1;
  const value = line.trim();
  if (value.startsWith('<Record ') && value.includes('HKCategoryTypeIdentifierSleepAnalysis')) {
    current = {
      start:attr(value,'startDate'), end:attr(value,'endDate'), created:attr(value,'creationDate'),
      value:attr(value,'value'), source:attr(value,'sourceName'), device:attr(value,'device')
    };
    if (value.endsWith('/>')) finalize();
  } else if (current && value.startsWith('</Record>')) finalize();
}
console.log(JSON.stringify(report,null,2));
if (report.sleepRecords === 0) console.warn('Записи сна не найдены; структура экспорта может отличаться.');
