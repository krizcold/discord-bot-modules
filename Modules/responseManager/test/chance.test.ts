import { test } from 'node:test';
import assert from 'node:assert/strict';
import { group, setup } from './fakes';
import { ResponseGroup } from '../types/responseManager';
import { parsePatterns } from '../utils/patternParser';
import { chanceInput, chanceKeptLine, chanceText, readChance, readChanceForm } from '../utils/chance';

const hello = (fields: Partial<ResponseGroup> = {}) => group({ matchMode: 'word', keywords: parsePatterns('hello'), ...fields });

test('chance: every understood form and the value it stores', () => {
  const cases: Array<[string, number | undefined]> = [
    ['25%', 0.25], ['0.1%', 0.001], ['25', 0.25], [' 25 % ', 0.25], ['.5%', 0.005],
    ['1 in 1000', 0.001], ['1/1000', 0.001], ['1 IN 4', 0.25], ['1 in 1,000', 0.001], ['1 in 1,000,000', 0.000001],
    ['0.0001%', 0.000001], ['100%', undefined], ['100', undefined], ['1 in 1', undefined], ['', undefined], ['   ', undefined],
  ];
  for (const [typed, stored] of cases) {
    const read = readChance(typed);
    assert.ok('chance' in read, `"${typed}" is understood`);
    if (stored === undefined) assert.equal(read.chance, undefined, `"${typed}" is every time`);
    else assert.ok(Math.abs(read.chance! - stored) < 1e-12, `"${typed}" stores ${stored}, got ${read.chance}`);
  }
});

test('chance: refused forms carry their reason', () => {
  const cases: Array<[string, string]> = [
    ['often', 'notChance'], ['1 in 0', 'notChance'], ['1 in 1,00', 'notChance'], ['25%%', 'notChance'],
    ['0', 'tooSmall'], ['0%', 'tooSmall'], ['1 in 2,000,000', 'tooSmall'], ['0.00001%', 'tooSmall'], ['-5%', 'tooSmall'],
    ['150%', 'tooLarge'], ['3 in 2', 'tooLarge'],
  ];
  for (const [typed, problem] of cases) assert.deepEqual(readChance(typed), { problem }, `"${typed}"`);
});

test('chance: a sent form keeps a refused text with the stored chance, and empty clears both', () => {
  assert.deepEqual(readChanceForm('soon', 0.5), { chance: 0.5, chanceTyped: 'soon' });
  assert.deepEqual(readChanceForm('soon', undefined), { chance: undefined, chanceTyped: 'soon' });
  assert.deepEqual(readChanceForm('1 in 10', 0.5), { chance: 0.1, chanceTyped: undefined });
  assert.deepEqual(readChanceForm('', 0.5), { chance: undefined, chanceTyped: undefined });
  assert.equal(readChanceForm('x'.repeat(60), undefined).chanceTyped, 'x'.repeat(40));
  assert.match(chanceKeptLine('150%', 0.25)!, /^⚠️ Chance "150%" is above 100%, so `25%` is in force\. Press Edit to fix it\.$/);
  assert.match(chanceKeptLine('often', undefined)!, /"often" is not a percentage or "1 in N", so `every time` is in force/);
  assert.match(chanceKeptLine('1 in 9,000,000', 0.001)!, /is below 1 in 1,000,000, so `1 in 1,000 \(0\.1%\)`/);
  assert.equal(chanceKeptLine(undefined, 0.5), null);
});

test('chance: shown as 1 in N with the percentage below 1%, as a percentage from there on, and read back by the form', () => {
  assert.equal(chanceText(0.001), '1 in 1,000 (0.1%)');
  assert.equal(chanceText(0.000001), '1 in 1,000,000 (0.0001%)');
  assert.equal(chanceText(0.0015), 'about 1 in 667 (0.15%)');
  assert.equal(chanceText(0.25), '25%');
  assert.equal(chanceText(1 / 3), '33.33%');
  assert.equal(chanceText(undefined), 'every time');
  for (const share of [0.001, 0.25, 1 / 3, 0.0015, 0.000001, 0.999]) {
    const read = readChance(chanceInput(share));
    assert.ok('chance' in read && Math.abs(read.chance! - share) < 1e-12, `${share} reads back from "${chanceInput(share)}"`);
  }
  assert.equal(chanceInput(undefined), '');
});

test('chance: a roll equal to the chance loses, a roll just under it wins', async () => {
  const lose = setup([group({ chance: 0.25 })], { rolls: [0.25] });
  await lose.send();
  assert.equal(lose.sent.length, 0);
  const win = setup([group({ chance: 0.25 })], { rolls: [0.25 - 1e-12] });
  await win.send();
  assert.equal(win.sent.length, 1);
  assert.deepEqual(win.rolled, [0.25 - 1e-12]);
});

test('chance: a lost roll takes no charge, claims no turn, writes no history and lets a later group answer', async () => {
  const first = hello({ chance: 0.5, oncePerMember: true, groupCooldown: { charges: 1, reloadSeconds: 3600 } });
  const later = hello({ responseType: 'respond', responses: [{ value: 'later' }] });
  const s = setup([first, later], { rolls: [0.9, 0.1] });
  await s.send({ content: 'hello' });
  assert.deepEqual(s.sent.map(x => x.value), ['later']);
  assert.equal(s.store.updates, 0, 'no turn claimed');
  assert.deepEqual(s.store.file(first.id), { members: [] });
  assert.deepEqual(s.history.map(h => h.groupId), [later.id]);
  await s.send({ content: 'hello' });
  assert.deepEqual(s.sent.map(x => x.value), ['later', 'wave'], 'the charge and the turn were still there');
  assert.deepEqual(s.store.file(first.id), { members: ['u1'] });
});

test('chance: a won roll on cooldown stops the later groups, as a group without a chance does', async () => {
  const first = hello({ chance: 0.5, groupCooldown: { charges: 1, reloadSeconds: 3600 } });
  const later = hello({ responses: [{ value: 'later' }] });
  const s = setup([first, later], { rolls: [0.1, 0.1] });
  await s.send({ content: 'hello' });
  await s.send({ content: 'hello' });
  assert.deepEqual(s.sent.map(x => x.value), ['wave']);
  assert.equal(s.rolled.length, 2);
});

test('chance: a group without the field never rolls', async () => {
  const s = setup([group(), group({ chance: undefined })]);
  await s.send();
  await s.send();
  assert.equal(s.sent.length, 2);
  assert.equal(s.rolled.length, 0);
});

test('chance: a group that did not match, or whose member used the turn, does not roll', async () => {
  const s = setup([hello({ chance: 0.5 })]);
  await s.send({ content: 'goodbye' });
  assert.equal(s.rolled.length, 0);
  const used = hello({ chance: 0.5, oncePerMember: true });
  const t = setup([used], { rolls: [0.1] });
  await t.send({ content: 'hello' });
  await t.send({ content: 'hello' });
  assert.deepEqual(t.rolled, [0.1]);
  assert.equal(t.sent.length, 1);
});

test('chance: while a typed text is kept, the stored chance before it keeps working', async () => {
  const s = setup([group({ chance: 0.5, chanceTyped: 'soon' })], { rolls: [0.6, 0.4] });
  await s.send();
  assert.equal(s.sent.length, 0);
  await s.send();
  assert.equal(s.sent.length, 1);
  const none = setup([group({ chanceTyped: 'soon' })]);
  await none.send();
  assert.equal(none.sent.length, 1);
  assert.equal(none.rolled.length, 0);
});
