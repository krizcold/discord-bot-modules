import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCooldownModal, keptLines, readCooldownForm, readReload, reloadText } from '../utils/cooldownForm';

const STORED = { charges: 3, reloadSeconds: 60 };

test('a reload time is read by the shared reader in whole seconds; a bare number counts as seconds', () => {
  assert.deepEqual(readReload('1.5h'), { seconds: 5400 });
  assert.deepEqual(readReload('90'), { seconds: 90 });
  assert.deepEqual(readReload('1h30m'), { seconds: 5400 });
  assert.deepEqual(readReload('2 minutes and 5 seconds'), { seconds: 125 });
  assert.deepEqual(readReload('0'), { seconds: 0 });
  assert.deepEqual(readReload('1.4s'), { seconds: 1 });
  assert.deepEqual(readReload('soon'), { problem: 'notTime' });
  assert.deepEqual(readReload('-5m'), { problem: 'negative' });
  assert.deepEqual(readReload('-30'), { problem: 'negative' });
  assert.equal(reloadText(5400), '1h 30m');
  assert.deepEqual(readReload(reloadText(90061)), { seconds: 90061 }, 'what the panel writes is read back');
});

test('a sent form stores each value that was understood and keeps the others as typed', () => {
  assert.deepEqual(readCooldownForm('5', '1.5h', STORED), { config: { charges: 5, reloadSeconds: 5400 }, typed: undefined });
  assert.deepEqual(readCooldownForm(' 0 ', '30s', STORED), { config: { charges: 0, reloadSeconds: 30 }, typed: undefined });
  assert.deepEqual(readCooldownForm('5', 'soon', STORED), { config: { charges: 5, reloadSeconds: 60 }, typed: { charges: null, reload: 'soon' } });
  assert.deepEqual(readCooldownForm('-2', '2m', STORED), { config: { charges: 3, reloadSeconds: 120 }, typed: { charges: '-2', reload: null } });
  assert.deepEqual(readCooldownForm('many', '-1h', STORED), { config: STORED, typed: { charges: 'many', reload: '-1h' } });
});

test('the panel names each kept text with its reason and the value in force', () => {
  const lines = keptLines({ charges: '-2', reload: 'soon' }, STORED);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Max charges "-2" cannot be negative, so `3` is in force/);
  assert.match(lines[1], /Reload time "soon" is not a length of time, so `1m` is in force/);
  assert.match(keptLines({ charges: 'x', reload: '-5m' }, { charges: 0, reloadSeconds: 1 }).join('\n'), /"x" is not a whole number, so `unlimited`[^\n]*\n[^\n]*"-5m" cannot be negative, so `1s`/);
  assert.deepEqual(keptLines(undefined, STORED), []);
});

test('the form opens with what was typed, or with the stored values; each field has its hint as description and placeholder', () => {
  const read = (typed?: { charges: string | null; reload: string | null }) => {
    const json = createCooldownModal('grp_test', 'group', STORED, typed).toJSON() as any;
    return json.components.map((label: any) => ({ ...label.component, labelType: label.type, description: label.description }));
  };
  const plain = read();
  assert.deepEqual(plain.map((field: any) => field.value), ['3', '1m']);
  const kept = read({ charges: null, reload: '1.5x' });
  assert.deepEqual(kept.map((field: any) => field.value), ['3', '1.5x']);
  for (const field of plain) {
    assert.equal(field.labelType, 18);
    assert.ok(field.description.length <= 100);
    assert.equal(field.placeholder, field.description);
  }
  const keyword = createCooldownModal('grp_test', 'keyword', undefined).toJSON() as any;
  assert.equal(keyword.components[1].component.value, '0s');
});
