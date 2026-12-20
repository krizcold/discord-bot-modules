import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' || entry.name === 'node_modules' ? [] : sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

interface Schema {
  sections: Array<{ id: string; order: number }>;
  settings: Record<string, { label: string; section: string; order: number }>;
}

test('the manifest asks for Read Message History, which a reply needs', () => {
  const manifest = JSON.parse(read('module.json'));
  assert.ok(manifest.requiredPermissions.includes('ReadMessageHistory'));
});

test('every setting in the schema is read by the module, and every section holds one in order', () => {
  const schema: Schema = JSON.parse(read('settingsSchema.json'));
  const sources = sourceFiles(ROOT).map(file => fs.readFileSync(file, 'utf8'));
  for (const key of Object.keys(schema.settings)) {
    assert.ok(sources.some(text => text.includes(`'${key}'`)), `no source file reads the setting ${key}`);
  }
  assert.deepEqual(schema.sections.map(s => s.order), schema.sections.map((_, i) => i + 1));
  for (const section of schema.sections) {
    const orders = Object.values(schema.settings).filter(s => s.section === section.id).map(s => s.order);
    assert.ok(orders.length > 0, `section ${section.id} is empty`);
    assert.deepEqual(orders, orders.map((_, i) => i + 1), `section ${section.id} is numbered in order`);
  }
});

test('the README describes the command, the parts of a group and every setting, with no long dash', () => {
  const readme = read('README.md');
  assert.ok(!/[\u2013\u2014]/.test(readme), 'no en or em dash');
  for (const words of ['/response-manager', 'Any Message', 'Sticker', 'Limits', 'Chance', 'Once per Member', 'groups.json', 'history.json']) {
    assert.ok(readme.includes(words), `the README names ${words}`);
  }
  const schema: Schema = JSON.parse(read('settingsSchema.json'));
  for (const setting of Object.values(schema.settings)) assert.ok(readme.includes(setting.label), `the README names the setting ${setting.label}`);
  for (const heading of readme.split('\n').filter(line => line.startsWith('#'))) {
    const words = heading.replace(/^#+\s*/, '').split(' ').slice(1);
    assert.ok(words.every(w => !/^[A-Z][a-z]/.test(w) || ['Response', 'Manager', 'Discord'].includes(w)), `"${heading}" is in sentence case`);
  }
});
