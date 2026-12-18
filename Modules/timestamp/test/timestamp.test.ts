import { USER, buttonsOf, charactersOf, componentsOf, context, files, jsonOf, keyOf, shownOf, textsOf, walk } from './fakes';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import mainPanel, { DATE_CHOICES, TIME_CHOICES } from '../panels/main';
import { clearPanelState, getPanelState } from '../utils/panelState';
import { DEFAULT_USER_PREFS } from '../types/timestamp';

const PANEL = 'timestamp_main';
const press = (id: string) => mainPanel.handleButton!(context(PANEL), id);
const formatButtons = (response: PanelResponse | null, kind: 'time' | 'date') =>
  buttonsOf(response).filter(b => b.id.startsWith(`panel_${PANEL}_btn_${kind}_`));

beforeEach(() => {
  files.clear();
  files.set(keyOf('userPrefs.json', 'global', 'timestamp'), { [USER]: { ...DEFAULT_USER_PREFS, setupComplete: true, utcOffset: -3 } });
  clearPanelState(USER);
});

test('the panel keeps the real ids', () => {
  assert.equal(mainPanel.id, PANEL);
  assert.equal(mainPanel.name, 'Timestamp Generator');
});

test('the formats are a row of three and a row of four buttons, the chosen one green, none disabled', async () => {
  const response = await mainPanel.callback(context(PANEL));
  const time = formatButtons(response, 'time');
  const date = formatButtons(response, 'date');
  assert.deepEqual(time.map(b => b.label), ['None', 'Short', 'Long']);
  assert.deepEqual(date.map(b => b.label), ['None', 'Short', 'Long', 'Full']);
  assert.ok([...time, ...date].every(b => !b.disabled));
  assert.deepEqual(time.map(b => b.style), [ButtonStyle.Secondary, ButtonStyle.Success, ButtonStyle.Secondary]);
  assert.deepEqual(date.map(b => b.style), [ButtonStyle.Success, ButtonStyle.Secondary, ButtonStyle.Secondary, ButtonStyle.Secondary]);
  const text = textsOf(response);
  assert.match(text, /\*\*🕐 Time format\*\* · Short \(16:20\)/);
  assert.match(text, /\*\*📅 Date format\*\* · None \(no date shown\)/);
  walk(jsonOf(response), node => assert.notEqual(node.type, 3, 'no format menu is left'));
  for (const id of ['ts_edit_time', 'ts_edit_date', 'ts_print_result']) {
    assert.ok(buttonsOf(response).some(b => b.id === id), `${id} is on the panel`);
  }
});

test('a press stores the choice, marks it and changes the heading', async () => {
  const long = await press('time_long');
  assert.equal(getPanelState(USER)!.timeFormat, 'long');
  assert.equal(formatButtons(long, 'time')[2].style, ButtonStyle.Success);
  assert.equal(formatButtons(long, 'time')[1].style, ButtonStyle.Secondary);
  assert.match(textsOf(long), /Time format\*\* · Long \(16:20:30\)/);

  const full = await press('date_full');
  assert.equal(getPanelState(USER)!.dateFormat, 'full');
  assert.match(textsOf(full), /Date format\*\* · Full \(Tuesday, 20 April 2021\)/);
  const print = buttonsOf(full).find(b => b.id === 'ts_print_result')!;
  assert.equal(print.disabled, true);
  assert.match(textsOf(full), /Print Result is off/);
  assert.equal(formatButtons(full, 'date')[3].emoji, '⚠️');

  const fixed = await press('time_short');
  assert.equal(buttonsOf(fixed).find(b => b.id === 'ts_print_result')!.disabled, false);
  assert.doesNotMatch(textsOf(fixed), /Print Result is off/);
});

test('every choice is pressable and stored', async () => {
  for (const choice of TIME_CHOICES) {
    await press(`time_${choice.value}`);
    assert.equal(getPanelState(USER)!.timeFormat, choice.value);
  }
  for (const choice of DATE_CHOICES) {
    await press(`date_${choice.value}`);
    assert.equal(getPanelState(USER)!.dateFormat, choice.value);
  }
});

test('the largest timestamp panel fits Discord with room for the Return row', async () => {
  await press('date_full');
  const response = (await press('time_long'))!;
  const own = componentsOf(response);
  assert.ok(own <= 36, `${own} components`);
  const { shown, tooLarge } = shownOf(response, PANEL);
  assert.ok(shown === own + 4 && shown <= 40 && !tooLarge, `${shown} with the Return row`);
  assert.ok(charactersOf(response) <= 4000, `${charactersOf(response)} characters`);
});
