import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCalendarMonths, decide, dropEnded, emptyFile, normalizeFile, recordGiven, roleProblemOf } from '../logic';
import { ROLE, at } from './fakes';

const iso = (ms: number) => new Date(ms).toISOString();

test('calendar months keep the day, or take the last day of a shorter month', () => {
  assert.equal(iso(addCalendarMonths(at('2025-01-31T10:20:30.400Z'), 1)), '2025-02-28T10:20:30.400Z');
  assert.equal(iso(addCalendarMonths(at('2024-01-31T00:00:00Z'), 1)), '2024-02-29T00:00:00.000Z');
  assert.equal(iso(addCalendarMonths(at('2024-02-29T08:00:00Z'), 12)), '2025-02-28T08:00:00.000Z');
  assert.equal(iso(addCalendarMonths(at('2023-11-30T00:00:00Z'), 3)), '2024-02-29T00:00:00.000Z');
  assert.equal(iso(addCalendarMonths(at('2025-03-31T00:00:00Z'), 1)), '2025-04-30T00:00:00.000Z');
  assert.equal(iso(addCalendarMonths(at('2025-12-15T23:59:59Z'), 1)), '2026-01-15T23:59:59.000Z');
  assert.equal(iso(addCalendarMonths(at('2025-01-15T00:00:00Z'), 60)), '2030-01-15T00:00:00.000Z');
});

test('0 months is the start of the boost itself', () => {
  const start = at('2026-05-05T05:05:05Z');
  assert.equal(addCalendarMonths(start, 0), start);
});

test('0 months is due at once, also when the host clock is behind the boost start', () => {
  const settings = { enabled: true, roleId: ROLE, months: 0 };
  const start = at('2026-05-05T05:05:05Z');
  assert.equal(decide({ id: 'm', premiumSince: start, roleIds: [] }, settings, emptyFile(), start - 1000), 'give');
});

test('a member is due the moment the months are over, not a millisecond before', () => {
  const settings = { enabled: true, roleId: ROLE, months: 1 };
  const member = { id: 'm', premiumSince: at('2025-01-31T12:00:00Z'), roleIds: [] };
  assert.equal(decide(member, settings, emptyFile(), at('2025-02-28T11:59:59.999Z')), 'not-yet');
  assert.equal(decide(member, settings, emptyFile(), at('2025-02-28T12:00:00Z')), 'give');
});

test('decide: off, not boosting, given this boost, already has the role', () => {
  const now = at('2026-06-01T00:00:00Z');
  const start = at('2026-01-01T00:00:00Z');
  const on = { enabled: true, roleId: ROLE, months: 3 };
  const member = { id: 'm', premiumSince: start, roleIds: [] as string[] };
  assert.equal(decide(member, { ...on, enabled: false }, emptyFile(), now), 'off');
  assert.equal(decide(member, { ...on, roleId: '' }, emptyFile(), now), 'off');
  assert.equal(decide({ ...member, premiumSince: null }, on, emptyFile(), now), 'not-boosting');
  const file = emptyFile();
  recordGiven(file, 'm', ROLE, start);
  assert.equal(decide(member, on, file, now), 'given-this-boost');
  assert.equal(decide({ ...member, premiumSince: start + 1 }, on, file, now), 'give');
  assert.equal(decide({ ...member, roleIds: [ROLE] }, on, emptyFile(), now), 'record');
  assert.equal(decide({ ...member, roleIds: [ROLE] }, on, emptyFile(), start + 1), 'has-role');
  assert.equal(decide(member, { ...on, roleId: 'other' }, file, now), 'give');
});

test('ended boosts are dropped, a boost that began after the member list was read is kept', () => {
  const file = emptyFile();
  recordGiven(file, 'same', ROLE, 100);
  recordGiven(file, 'ended', ROLE, 100);
  recordGiven(file, 'restarted', ROLE, 100);
  recordGiven(file, 'gone', ROLE, 100);
  recordGiven(file, 'fresh', ROLE, 500);
  const starts = new Map<string, number | null>([['same', 100], ['ended', null], ['restarted', 300], ['fresh', null]]);
  assert.equal(dropEnded(file, starts, 400), 3);
  assert.deepEqual(Object.values(file.given).map(entry => entry.userId).sort(), ['fresh', 'same']);
});

test('a stored file out of shape is read as far as it is valid', () => {
  assert.deepEqual(normalizeFile(null), emptyFile());
  assert.deepEqual(normalizeFile({ given: [] }), emptyFile());
  const file = normalizeFile({ given: { a: { userId: 'u', roleId: ROLE, boostStart: 5 }, b: { userId: 'v', roleId: ROLE }, c: 3 } });
  assert.deepEqual(Object.values(file.given), [{ userId: 'u', roleId: ROLE, boostStart: 5 }]);
});

test('each role the bot may not give has its reason', () => {
  const fine = { isEveryone: false, managed: false, belowBot: true };
  assert.equal(roleProblemOf(fine, true), null);
  assert.equal(roleProblemOf(null, true), 'missing');
  assert.equal(roleProblemOf({ ...fine, isEveryone: true }, true), 'everyone');
  assert.equal(roleProblemOf({ ...fine, managed: true }, true), 'managed');
  assert.equal(roleProblemOf({ ...fine, belowBot: false }, true), 'above-bot');
  assert.equal(roleProblemOf(fine, false), 'no-permission');
});
