import fs from 'node:fs';
import path from 'node:path';
import { USER, buttonsOf, client, context, files, sentForm, textsOf } from './fakes';
import { MAIN, PREFS, pick, pressMain, pressSetup, slash } from './helpers';
import { describe, test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PanelResponse } from '@bot/types/panelTypes';
import mainPanel from '../panels/main';
import timestampCommand from '../commands/timestamp';
import timestampSetupCommand from '../commands/timestamp-setup';
import { DEFAULT_USER_PREFS } from '../types/timestamp';

// The look the owner asked to keep (2026-12-18), recorded from the module before its setup became one page.
// Raw Input lost its colours on 2026-12-24: cyan was hard to read on some themes.
const before = JSON.parse(fs.readFileSync(path.join(__dirname, 'look.json'), 'utf8'));

const MOMENT = Date.UTC(2026, 11, 18, 22, 10, 0);
const ZONES = [
  { ...DEFAULT_USER_PREFS, setupComplete: true, timezoneMethod: 'utc' as const, utcOffset: 5, minuteModifier: 30 },
  { ...DEFAULT_USER_PREFS, setupComplete: true, timezoneMethod: 'region' as const, ianaTimezone: 'America/Santiago' },
];

/** Everything a person sees on a button: its label, its icon, and whether it is off. */
const faces = (response: PanelResponse | null) => buttonsOf(response).map(b => `${b.label}|${b.emoji ?? ''}|${b.disabled}`);
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

async function reply(command: any, options: Record<string, number | string> = {}) {
  const { interaction, sent } = slash(options);
  await command.callback(client, interaction);
  return sent[0].payload;
}

describe('the main panel and the posted message look as they did', () => {
  beforeEach(() => {
    files.clear();
    mock.timers.enable({ apis: ['Date'], now: MOMENT });
  });
  afterEach(() => mock.timers.reset());

  for (const zone of ZONES) {
    const key = zone.timezoneMethod;

    test(`the main panel's text is the same at every step (${key})`, async () => {
      files.set(PREFS, { [USER]: zone });
      const steps = before[`main ${key}`];
      let ours = await mainPanel.callback(context(MAIN));
      assert.equal(textsOf(ours), steps[0].text);
      assert.deepEqual(faces(ours), steps[0].faces);

      const actions = ['date_long', 'time_long', 'date_full', 'time_none', 'date_short', 'relative', 'relative', 'time_short'];
      for (let i = 0; i < actions.length; i++) {
        ours = (await pressMain(ours, actions[i])).result;
        assert.equal(steps[i + 1].after, actions[i]);
        assert.equal(textsOf(ours), steps[i + 1].text, `after ${actions[i]}`);
        assert.deepEqual(faces(ours), steps[i + 1].faces, `buttons after ${actions[i]}`);
      }

      const form = (await pressMain(ours, 'edittime')).result.modal as any;
      const modalId = form.toJSON().custom_id.slice(`panel_${MAIN}_modal_`.length);
      ours = await mainPanel.handleModal!({ ...context(MAIN), interaction: sentForm({ hour: '18', minute: '45', second: '12' }) as any }, modalId);
      assert.equal(textsOf(ours), steps[actions.length + 1].text, 'after Edit Time');
    });

    test(`/timestamp with values posts the same message (${key})`, async () => {
      files.set(PREFS, { [USER]: zone });
      const cases: Array<Record<string, number | string>> = [{ hour: 14 }, { hour: 14, minute: 30, second: 15 }, { day: 3, month: 'June', year: 2027, hour: 8 }];
      for (let i = 0; i < cases.length; i++) {
        assert.deepEqual(plain(await reply(timestampCommand, cases[i])), before[`posts ${key}`][i]);
      }
    });

    test(`/timestamp-setup opens the same main panel (${key})`, async () => {
      files.set(PREFS, { [USER]: zone });
      const ours = await reply(timestampSetupCommand, { hour: 9, minute: 5 });
      assert.equal(textsOf(ours), before[`setup ${key}`].text);
      assert.equal(ours.flags, before[`setup ${key}`].flags);
    });
  }

  test('Raw Input shows the date before the time, with no colour codes', async () => {
    files.set(PREFS, { [USER]: ZONES[0] });
    const page = await reply(timestampSetupCommand, { day: 3, month: 'June', year: 2027, hour: 9, minute: 5 });
    assert.ok(textsOf(page).includes('**Raw Input**\n```\n03/06/2027 09:05:00\n```'), textsOf(page));
  });

  test('what Save posts is what /timestamp posts once the zone is stored', async () => {
    const page = await reply(timestampCommand, { hour: 14, minute: 30, day: 2 });
    const done = await pressSetup(await pick(page, 'utc', '4'), 'save');
    const posted = done.sent.find(s => s.kind === 'followUp')!.payload;
    assert.deepEqual(plain(posted), before['post after save']);
  });
});
