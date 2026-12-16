import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MONTHS, settingsFrom } from '../settingsRead';
import { DATA_FILE, MODULE_NAME } from '../logic';

const schema = JSON.parse(readFileSync(join(__dirname, '..', 'settingsSchema.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'module.json'), 'utf8'));

test('off by default, with no role and 3 months', () => {
  assert.deepEqual(settingsFrom(() => undefined), { enabled: false, roleId: '', months: 3 });
  assert.equal(schema.settings.enabled.default, false);
  assert.equal(settingsFrom(key => (key === 'enabled' ? 'true' : undefined)).enabled, false);
});

test('months are whole, at least 0, and fall back to 3 when not a number', () => {
  const months = (value: unknown) => settingsFrom(key => (key === 'months' ? value : undefined)).months;
  assert.equal(months(0), 0);
  assert.equal(months(60), 60);
  assert.equal(months(-1), 0);
  assert.equal(months(2.9), 2);
  assert.equal(months(1e9), MONTHS.max);
  assert.equal(months('6'), 3);
  assert.equal(months(Number.NaN), 3);
  assert.equal(settingsFrom(key => (key === 'roleId' ? 42 : undefined)).roleId, '');
});

test('the schema holds the design limits and agrees with the reader', () => {
  const months = schema.settings.months;
  assert.equal(months.default, MONTHS.fallback);
  assert.equal(months.validation.min, 0);
  assert.equal(months.validation.max, 60);
  assert.equal(months.validation.absoluteMin, MONTHS.min);
  assert.ok(months.validation.max <= MONTHS.max);
  assert.equal(schema.settings.roleId.type, 'role');
  assert.equal(schema.settings.enabled.type, 'boolean');
  assert.equal(schema.scope, 'guild');
  for (const definition of Object.values(schema.settings) as { label: string }[]) {
    assert.ok(definition.label.length <= 45, definition.label);
  }
});

test('the manifest names the module, its data file and the intents it needs', () => {
  assert.equal(manifest.name, MODULE_NAME);
  assert.equal(MODULE_NAME, 'booster-role');
  assert.deepEqual(manifest.dataSchema.files.map((file: { id: string }) => file.id), [DATA_FILE]);
  assert.ok(manifest.requiredIntents.includes('GuildMembers'));
  assert.ok(manifest.requiredPermissions.includes('ManageRoles'));
});
