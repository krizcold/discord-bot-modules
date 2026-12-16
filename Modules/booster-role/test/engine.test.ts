import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY_MS } from '../engine';
import { RoleProblem, entryKey } from '../logic';
import { settingsFrom } from '../settingsRead';
import { DAY, ROLE, at, flush, rig } from './fakes';

test('a booster of 3 months gets the role once and it is recorded with the boost start', async () => {
  const r = rig({ now: at('2026-06-01T12:00:00Z') });
  const start = at('2026-03-01T12:00:00Z');
  r.guild.add('long', start);
  r.guild.add('short', at('2026-03-02T00:00:00Z'));
  r.guild.add('none', null);
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, ['long']);
  assert.deepEqual(r.store.file().given, { [entryKey('long', ROLE)]: { userId: 'long', roleId: ROLE, boostStart: start } });
  r.clock.now = at('2026-06-02T00:00:00Z');
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, ['long', 'short']);
});

test('off by default: nothing is fetched or given', async () => {
  const defaults = settingsFrom(() => undefined);
  const r = rig({ settings: defaults });
  r.guild.add('m', at('2020-01-01T00:00:00Z'));
  await r.engine.checkAll();
  await r.engine.memberChanged(r.guild, r.guild.facts('m'));
  assert.equal(r.guild.fetches, 0);
  assert.deepEqual(r.guild.gives, []);
  assert.equal(r.store.updates, 0);
});

test('0 months gives the role when the boost starts', async () => {
  const r = rig({ settings: { months: 0 } });
  r.guild.add('m', r.clock.now);
  await r.engine.memberChanged(r.guild, r.guild.facts('m'));
  assert.deepEqual(r.guild.gives, ['m']);
  assert.equal(r.store.file().given[entryKey('m', ROLE)].boostStart, r.clock.now);
});

test('taken away by staff during the same boost, the role is not given again', async () => {
  const r = rig();
  r.guild.add('m', at('2026-01-01T00:00:00Z'));
  await r.engine.checkAll();
  r.guild.member('m').roleIds = [];
  r.clock.now += DAY;
  await r.engine.checkAll();
  await r.engine.memberChanged(r.guild, r.guild.facts('m'));
  assert.deepEqual(r.guild.gives, ['m']);
});

test('a restarted boost counts from the new start, and the old record is dropped', async () => {
  const r = rig({ now: at('2026-06-01T00:00:00Z') });
  r.guild.add('m', at('2026-01-01T00:00:00Z'));
  await r.engine.checkAll();
  const member = r.guild.member('m');
  member.roleIds = [];
  member.premiumSince = at('2026-05-15T00:00:00Z');
  r.clock.now = at('2026-06-02T00:00:00Z');
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, ['m']);
  assert.deepEqual(r.store.file().given, {});
  r.clock.now = at('2026-08-15T00:00:00Z');
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, ['m', 'm']);
  assert.equal(r.store.file().given[entryKey('m', ROLE)].boostStart, at('2026-05-15T00:00:00Z'));
});

test('a due member who already has the role is recorded, so a removal by staff is not undone', async () => {
  const r = rig();
  const start = at('2025-01-01T00:00:00Z');
  r.guild.add('m', start, [ROLE]);
  r.guild.add('early', at('2026-05-01T00:00:00Z'), [ROLE]);
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, []);
  assert.deepEqual(r.store.file().given, { [entryKey('m', ROLE)]: { userId: 'm', roleId: ROLE, boostStart: start } });
  r.guild.member('m').roleIds = [];
  r.clock.now += DAY;
  await r.engine.checkAll();
  await r.engine.memberChanged(r.guild, r.guild.facts('m'));
  assert.deepEqual(r.guild.gives, []);
});

test('when the record cannot be read the role is not given back, though a plain read would serve the default', async () => {
  for (const answer of [{ outcome: 'refused' as const, cause: 'not-ready' }, { outcome: 'refused' as const, cause: 'io' }, new Error('maintenance')]) {
    const r = rig();
    r.guild.add('m', at('2025-01-01T00:00:00Z'));
    await r.engine.checkAll();
    r.guild.member('m').roleIds = [];
    r.clock.now += DAY;
    r.store.answers.push(answer, answer);
    await r.engine.checkAll();
    await r.engine.memberChanged(r.guild, r.guild.facts('m'));
    assert.deepEqual(r.guild.gives, ['m']);
    assert.equal(Object.keys(r.store.file().given).length, 1);
    assert.equal(r.logs.length, 2);
  }
});

test('the record of an ended boost is dropped at a check, also for a member who left', async () => {
  const r = rig();
  r.guild.add('a', at('2025-01-01T00:00:00Z'));
  r.guild.add('b', at('2025-01-01T00:00:00Z'));
  await r.engine.checkAll();
  r.guild.member('a').premiumSince = null;
  r.guild.members = r.guild.members.filter(m => m.id !== 'b');
  r.clock.now += DAY;
  await r.engine.checkAll();
  assert.deepEqual(r.store.file().given, {});
});

const problems: RoleProblem[] = ['missing', 'everyone', 'managed', 'above-bot', 'no-permission'];

for (const problem of problems) {
  test(`a role the bot may not give (${problem}) is never given and logged once per start`, async () => {
    const r = rig();
    r.guild.problem = problem;
    r.guild.add('a', at('2025-01-01T00:00:00Z'));
    r.guild.add('b', at('2025-01-01T00:00:00Z'));
    r.engine.start();
    await flush();
    await r.engine.checkAll();
    await r.engine.memberChanged(r.guild, r.guild.facts('a'));
    assert.deepEqual(r.guild.gives, []);
    assert.equal(r.guild.fetches, 0);
    assert.equal(r.logs.length, 1, r.logs.join('\n'));
    r.engine.start();
    await flush();
    assert.equal(r.logs.length, 2);
    r.engine.stop();
  });
}

test('a failed give is not recorded and is tried again at the next check', async () => {
  const r = rig();
  r.guild.add('a', at('2025-01-01T00:00:00Z'));
  r.guild.add('b', at('2025-01-01T00:00:00Z'));
  r.guild.failGives = 2;
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, []);
  assert.deepEqual(r.store.file().given, {});
  assert.equal(r.logs.length, 1);
  assert.match(r.logs[0], /2 member\(s\).*next check tries again/);
  r.clock.now += DAY;
  await r.engine.checkAll();
  assert.deepEqual(r.guild.gives, ['a', 'b']);
  assert.equal(Object.keys(r.store.file().given).length, 2);
});

test('a record that cannot be stored is logged, and the next check finds the role in place', async () => {
  for (const answer of [{ outcome: 'refused' as const, cause: 'not-ready' }, new Error('the bot is stopping')]) {
    const r = rig();
    r.guild.add('m', at('2025-01-01T00:00:00Z'));
    r.store.answers.push(undefined, answer);
    await r.engine.checkAll();
    assert.deepEqual(r.guild.gives, ['m']);
    assert.deepEqual(r.store.file().given, {});
    assert.equal(r.logs.length, 1);
    assert.match(r.logs[0], /^\[BoosterRole\] .*could not store/);
    r.clock.now += DAY;
    await r.engine.checkAll();
    assert.deepEqual(r.guild.gives, ['m']);
  }
});

test('a member list or data that cannot be read stops that server\'s check without a give', async () => {
  const r = rig();
  r.guild.add('m', at('2025-01-01T00:00:00Z'));
  r.guild.fetchError = new Error('Members didn\'t arrive in time.');
  await r.engine.checkAll();
  r.guild.fetchError = null;
  r.store.answers.push(new Error('maintenance'), { outcome: 'refused', cause: 'not-ready' });
  await r.engine.checkAll();
  await r.engine.memberChanged(r.guild, r.guild.facts('m'));
  assert.deepEqual(r.guild.gives, []);
  assert.equal(r.logs.length, 3);
  for (const line of r.logs) assert.match(line, /^\[BoosterRole\] /);
});

test('a change of role counts from the next check', async () => {
  const r = rig();
  r.guild.add('m', at('2025-01-01T00:00:00Z'));
  await r.engine.checkAll();
  r.settings.roleId = 'r2';
  await r.engine.checkAll();
  assert.deepEqual(r.guild.member('m').roleIds, [ROLE, 'r2']);
});

test('the daily check is armed only after the last one finished, and stops on unload', async () => {
  const r = rig();
  r.guild.add('m', at('2025-01-01T00:00:00Z'));
  let release!: () => void;
  r.guild.fetchGate = new Promise(resolve => { release = resolve; });
  r.engine.start();
  await flush();
  assert.equal(r.guild.fetches, 1);
  assert.equal(r.timers.pending.size, 0);
  release();
  await flush();
  assert.equal(r.timers.pending.size, 1);
  assert.equal([...r.timers.pending.values()][0].ms, DAY_MS);
  r.guild.fetchGate = new Promise(resolve => { release = resolve; });
  r.timers.fire();
  await flush();
  assert.equal(r.guild.fetches, 2);
  r.engine.stop();
  release();
  await flush();
  assert.equal(r.timers.pending.size, 0);
  assert.equal(r.guild.gives.length, 1);
});

test('stop clears an armed check', async () => {
  const r = rig();
  r.engine.start();
  await flush();
  assert.equal(r.timers.pending.size, 1);
  r.engine.stop();
  assert.equal(r.timers.pending.size, 0);
});
