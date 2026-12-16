import { test } from 'node:test';
import assert from 'node:assert/strict';
import { group } from './fakes';
import { answeredFileName, answeredPrefix, claimTurn, giveBackTurn, hasAnswered, normalizeAnswered } from '../utils/answered';
import { matchGroup, parsePatterns } from '../utils/patternParser';
import { detectOverlaps } from '../utils/overlapDetector';
import { canTrigger, checkKeywordCooldown, recordTrigger } from '../utils/cooldownManager';
import { activeKeywords, usesKeywords } from '../types/responseManager';

test('the record of a group in a channel keeps only member ids', () => {
  assert.deepEqual(normalizeAnswered(undefined), { members: [] });
  assert.deepEqual(normalizeAnswered({ members: 'u1' }), { members: [] });
  assert.deepEqual(normalizeAnswered({ members: ['u1', 'u1', 7, '', 'u2'], other: 1 }), { members: ['u1', 'u2'] });
});

test('a turn is claimed once and given back', () => {
  const file = normalizeAnswered({});
  assert.equal(claimTurn(file, 'u1'), true);
  assert.equal(claimTurn(file, 'u1'), false);
  assert.equal(claimTurn(file, 'u2'), true);
  giveBackTurn(file, 'u1');
  assert.equal(hasAnswered(file, 'u1'), false);
  assert.deepEqual(file, { members: ['u2'] });
});

test('each group has its own record file in each channel', () => {
  assert.equal(answeredFileName('grp_a', '123'), 'answered-grp_a-123.json');
  assert.notEqual(answeredFileName('grp_a', '1'), answeredFileName('grp_a', '2'));
  assert.notEqual(answeredFileName('grp_a', '1'), answeredFileName('grp_b', '1'));
  assert.ok(answeredFileName('grp_a', '1').startsWith(answeredPrefix('grp_a')));
  assert.ok(!answeredFileName('grp_ab', '1').startsWith(answeredPrefix('grp_a')));
});

test('Any Message matches every text, an empty one too, with a plain keyword name', () => {
  const g = group({ keywords: parsePatterns('hello {name}') });
  for (const content of ['', 'hello', 'anything at all']) {
    const result = matchGroup(g, content, 'c1');
    assert.equal(result.matched, true);
    assert.deepEqual(result.variables, {});
    assert.deepEqual(result.pattern, { pattern: 'Any message', variables: [] });
  }
  assert.equal(matchGroup(group({ enabledChannels: ['c1'] }), 'x', 'c2').matched, false);
});

test('the keyword match modes are unchanged', () => {
  const g = group({ matchMode: 'word', keywords: parsePatterns('ts {hour}') });
  assert.deepEqual(matchGroup(g, 'ts 10', 'c1').variables, { hour: '10' });
  assert.equal(matchGroup(g, '', 'c1').matched, false);
  assert.equal(matchGroup(group({ matchMode: 'contains', keywords: [] }), 'x', 'c1').matched, false);
});

test('only keyword modes use their keywords', () => {
  const keywords = parsePatterns('a, b');
  assert.equal(usesKeywords({ matchMode: 'any' }), false);
  assert.equal(usesKeywords({ matchMode: 'word' }), true);
  assert.equal(usesKeywords({}), true);
  assert.deepEqual(activeKeywords({ matchMode: 'any', keywords }), []);
  assert.deepEqual(activeKeywords({ matchMode: 'exact', keywords }), keywords);
});

test('the overlap detector ignores the keywords an Any Message group keeps', () => {
  const keywordGroup = group({ matchMode: 'word', keywords: parsePatterns('hello') });
  const anyGroup = group({ keywords: parsePatterns('hello') });
  assert.equal(detectOverlaps([keywordGroup, anyGroup]).length, 0);
  const second = group({ matchMode: 'contains', keywords: parsePatterns('hello') });
  assert.equal(detectOverlaps([keywordGroup, second]).length, 1);
});

test('the per-keyword cooldown does not apply to Any Message', () => {
  const cooldown = { charges: 1, reloadSeconds: 3600 };
  const anyGroup = group({ keywords: parsePatterns('a, b'), keywordCooldown: cooldown });
  recordTrigger('g', anyGroup, 'Any message');
  assert.equal(checkKeywordCooldown('g', anyGroup, 'Any message'), true);
  assert.equal(canTrigger('g', anyGroup, 'Any message'), true);

  const wordGroup = group({ matchMode: 'word', keywords: parsePatterns('a, b'), keywordCooldown: cooldown });
  recordTrigger('g', wordGroup, 'a');
  assert.equal(checkKeywordCooldown('g', wordGroup, 'a'), false);
  assert.equal(checkKeywordCooldown('g', wordGroup, 'b'), true);
});
