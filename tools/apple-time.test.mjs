import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAppleTime } from './apple-time.mjs';

test('UTC offsets are compared as instants, not strings', () => {
  const a = parseAppleTime('2026-10-25 02:30:00 +0200');
  const b = parseAppleTime('2026-10-25 02:15:00 +0100');
  assert.equal(b.ms - a.ms, 45 * 60000);
});
test('equivalent instants with different offsets', () => {
  const a = parseAppleTime('2026-11-02 00:10:00 +0300');
  const b = parseAppleTime('2026-11-01 21:10:00 +0000');
  assert.equal(a.ms, b.ms);
  assert.equal(a.offsetMin, 180);
});
test('negative and half-hour offsets', () => {
  const a = parseAppleTime('2026-01-01 00:00:00 -0500');
  assert.equal(a.ms, Date.UTC(2026, 0, 1, 5, 0, 0));
  const b = parseAppleTime('2026-01-01 05:30:00 +0530');
  assert.equal(b.ms, Date.UTC(2026, 0, 1, 0, 0, 0));
});
test('invalid format returns null', () => {
  assert.equal(parseAppleTime('2026-11-02T00:10:00Z'), null);
  assert.equal(parseAppleTime(null), null);
});
test('strict calendar validation', () => {
  assert.equal(parseAppleTime('2026-13-01 00:00:00 +0000'), null);
  assert.equal(parseAppleTime('2026-02-31 00:00:00 +0000'), null);
  assert.equal(parseAppleTime('2025-02-29 00:00:00 +0000'), null);
  assert.ok(parseAppleTime('2024-02-29 00:00:00 +0000'));
  assert.equal(parseAppleTime('0000-01-01 00:00:00 +0000'), null);
});
test('strict time-of-day validation', () => {
  assert.equal(parseAppleTime('2026-01-01 24:00:00 +0000'), null);
  assert.equal(parseAppleTime('2026-01-01 00:60:00 +0000'), null);
  assert.equal(parseAppleTime('2026-01-01 00:00:60 +0000'), null);
  assert.ok(parseAppleTime('2026-01-01 23:59:59 +0000'));
});
test('strict UTC offset validation', () => {
  assert.equal(parseAppleTime('2026-01-01 00:00:00 +9960'), null);
  assert.equal(parseAppleTime('2026-01-01 00:00:00 +0060'), null);
  assert.equal(parseAppleTime('2026-01-01 00:00:00 +1401'), null);
  assert.equal(parseAppleTime('2026-01-01 00:00:00 +1500'), null);
  assert.ok(parseAppleTime('2026-01-01 00:00:00 +1400'));
  assert.ok(parseAppleTime('2026-01-01 00:00:00 -1200'));
});
