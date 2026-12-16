import { test } from 'node:test';
import assert from 'node:assert/strict';
import { group, setup } from './fakes';
import { ResponseGroup } from '../types/responseManager';
import { parsePatterns } from '../utils/patternParser';

const once = (fields: Partial<ResponseGroup> = {}) => group({ oncePerMember: true, ...fields });

test('once per member answers the first message of a member and not the second', async () => {
  const g = once();
  const s = setup([g]);
  await s.send({ userId: 'u1' });
  await s.send({ userId: 'u1' });
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.store.file(g.id), { members: ['u1'] });
});

test('once per member answers the same member again in another channel', async () => {
  const g = once();
  const s = setup([g]);
  await s.send({ channelId: 'c1' });
  await s.send({ channelId: 'c2' });
  await s.send({ channelId: 'c2' });
  assert.equal(s.sent.length, 2);
  assert.deepEqual(s.store.file(g.id, 'c1'), { members: ['u1'] });
  assert.deepEqual(s.store.file(g.id, 'c2'), { members: ['u1'] });
});

test('once per member answers another member in the same channel', async () => {
  const g = once();
  const s = setup([g]);
  await s.send({ userId: 'u1' });
  await s.send({ userId: 'u2' });
  assert.equal(s.sent.length, 2);
});

test('two messages of one member at once get one answer', async () => {
  const g = once();
  const s = setup([g]);
  await Promise.all([s.send({ delayMs: 20 }), s.send({ delayMs: 20 })]);
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.store.file(g.id), { members: ['u1'] });
});

test('a failed reaction gives the turn back, so the next message is answered', async () => {
  const g = once();
  const s = setup([g]);
  await s.send({ fails: true });
  assert.equal(s.sent.length, 0);
  assert.deepEqual(s.store.file(g.id), { members: [] });
  await s.send();
  assert.equal(s.sent.length, 1);
});

test('a failed reply gives the turn back', async () => {
  const g = once({ responseType: 'reply', responses: [{ value: 'Welcome!' }] });
  const s = setup([g]);
  await s.send({ fails: true });
  assert.deepEqual(s.store.file(g.id), { members: [] });
  await s.send();
  assert.deepEqual(s.sent.map(x => x.kind), ['reply']);
});

test('a command that did not run gives the turn back', async () => {
  const g = once({ responseType: 'command', commandName: 'hello', responses: [] });
  const s = setup([g], { commandRuns: false });
  await s.send();
  assert.deepEqual(s.commands, ['hello']);
  assert.deepEqual(s.store.file(g.id), { members: [] });
});

test('a group with no responses or no command claims no turn and writes nothing', async () => {
  for (const g of [once({ responses: [] }), once({ responseType: 'command', commandName: '', responses: [] })]) {
    const s = setup([g]);
    await s.send();
    await s.send();
    assert.equal(s.store.updates, 0);
    assert.equal(s.sent.length, 0);
  }
});

test('a message reads and writes only the record of its own channel', async () => {
  const g = once();
  const s = setup([g]);
  await s.send({ channelId: 'c1' });
  s.store.touched.length = 0;
  await s.send({ channelId: 'c2' });
  assert.ok(s.store.touched.length > 0);
  assert.ok(s.store.touched.every(key => key === `g/answered-${g.id}-c2.json`));
  assert.deepEqual(s.store.file(g.id, 'c2'), { members: ['u1'] });
});

test('Any Message answers a picture without text', async () => {
  const s = setup([group()]);
  await s.send({ content: '' });
  assert.equal(s.sent.length, 1);
});

test('Any Message without once per member answers every message', async () => {
  const s = setup([group()]);
  await s.send();
  await s.send();
  await s.send({ content: '' });
  assert.equal(s.sent.length, 3);
  assert.equal(s.store.updates, 0);
});

test('Any Message does not answer a system message or a bot', async () => {
  const s = setup([group()]);
  await s.send({ system: true, content: '' });
  await s.send({ bot: true });
  assert.equal(s.sent.length, 0);
});

test('Any Message keeps to its channels', async () => {
  const s = setup([group({ enabledChannels: ['c1'] })]);
  await s.send({ channelId: 'c2' });
  await s.send({ channelId: 'c1' });
  assert.deepEqual(s.sent.map(x => x.kind), ['react']);
});

test('Any Message ignores the keywords a group kept from another match mode', async () => {
  const s = setup([group({ keywords: parsePatterns('hello') })]);
  await s.send({ content: 'goodbye' });
  assert.equal(s.sent.length, 1);
});

test('a group whose turn the member used is passed over and a later group is tried', async () => {
  const first = once();
  const later = group({ matchMode: 'word', keywords: parsePatterns('hello'), responses: [{ value: 'later' }] });
  const s = setup([first, later]);
  await s.send({ content: 'hello' });
  await s.send({ content: 'hello' });
  await s.send({ content: 'something else' });
  assert.deepEqual(s.sent.map(x => x.value), ['wave', 'later']);
});

test('a group on cooldown does not use up the member\'s turn', async () => {
  const g = once({ groupCooldown: { charges: 1, reloadSeconds: 3600 } });
  const s = setup([g]);
  await s.send({ userId: 'u1' });
  await s.send({ userId: 'u2' });
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.store.file(g.id), { members: ['u1'] });
});

test('a group on cooldown still stops the later groups, as before', async () => {
  const first = group({ matchMode: 'word', keywords: parsePatterns('hello'), groupCooldown: { charges: 1, reloadSeconds: 3600 } });
  const later = group({ responses: [{ value: 'later' }] });
  const s = setup([first, later]);
  await s.send({ content: 'hello' });
  await s.send({ content: 'hello' });
  assert.deepEqual(s.sent.map(x => x.value), ['wave']);
});

test('a refused claim gets no answer and one log line', async () => {
  const g = once();
  const later = group({ responses: [{ value: 'later' }] });
  const s = setup([g, later]);
  s.store.answers.push({ outcome: 'refused', cause: 'io' });
  await s.send();
  assert.equal(s.sent.length, 0);
  assert.equal(s.logs.length, 1);
  assert.match(s.logs[0], /^\[ResponseManager\] .*refused \(io\)/);
});

test('a claim that throws gets no answer and one log line', async () => {
  const s = setup([once()]);
  s.store.answers.push(new Error('The bot is stopping'));
  await s.send();
  assert.equal(s.sent.length, 0);
  assert.equal(s.logs.length, 1);
  assert.match(s.logs[0], /^\[ResponseManager\] .*The bot is stopping/);
});

test('a record that cannot be read gets no answer and one log line', async () => {
  const s = setup([once()]);
  s.store.readError = new Error('maintenance');
  await s.send();
  assert.equal(s.sent.length, 0);
  assert.equal(s.logs.length, 1);
});

test('a turn that cannot be given back is logged', async () => {
  const g = once();
  const s = setup([g]);
  s.store.answers.push(undefined, { outcome: 'frozen' });
  await s.send({ fails: true });
  assert.equal(s.logs.filter(line => line.includes('did not give the turn back')).length, 1);
  assert.deepEqual(s.store.file(g.id), { members: ['u1'] });
});

test('history records Any Message as the keyword', async () => {
  const s = setup([group({ responseType: 'respond', responses: [{ value: 'Hi' }] })]);
  await s.send({ content: '' });
  assert.equal(s.history.length, 1);
  assert.equal(s.history[0].keyword, 'Any message');
  assert.equal(s.history[0].response, 'Hi');
});

test('an old stored group without the new fields behaves as before', async () => {
  const stored = JSON.parse(JSON.stringify({
    id: 'grp_old', name: 'Old', enabled: true, keywords: parsePatterns('hi'), matchMode: 'word',
    responseType: 'react', responses: [{ value: 'wave', displayValue: ':wave:' }], selectionMode: 'random',
    enabledChannels: [], groupCooldown: { charges: 0, reloadSeconds: 1 }, keywordCooldown: { charges: 0, reloadSeconds: 0 },
  })) as ResponseGroup;
  const s = setup([stored]);
  await s.send({ content: 'hi' });
  await s.send({ content: 'hi there' });
  await s.send({ content: 'hello' });
  await s.send({ content: '' });
  assert.equal(s.sent.length, 2);
  assert.equal(s.store.updates, 0);
  assert.equal(s.history[0].keyword, 'hi');
});
