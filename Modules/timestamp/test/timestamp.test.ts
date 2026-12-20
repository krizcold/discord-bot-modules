import { USER, buttonsOf, charactersOf, componentsOf, context, files, jsonOf, sentForm, shownOf, textsOf, walk } from './fakes';
import { MAIN, PREFS, buttonPress, ephemeral, idsOf, pressMain, routed } from './helpers';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import mainPanel, { DATE_CHOICES, TIME_CHOICES } from '../panels/main';
import { calculateUnixTimestampFromPrefs, formatTimestampResult } from '../utils/timeUtils';
import { DEFAULT_USER_PREFS } from '../types/timestamp';

const PREFS_VALUE = { ...DEFAULT_USER_PREFS, setupComplete: true, utcOffset: -3 };
const formatButtons = (response: PanelResponse | null, kind: 'time' | 'date') =>
  buttonsOf(response).filter(b => b.id.startsWith(`panel_${MAIN}_btn_${kind}_`));
const button = (response: PanelResponse | null, action: string) => buttonsOf(response).find(b => b.id.startsWith(`panel_${MAIN}_btn_${action}_`))!;
const open = () => mainPanel.callback(context(MAIN));
const press = async (response: PanelResponse | null, action: string) => (await pressMain(response, action)).result;

beforeEach(() => {
  files.clear();
  files.set(PREFS, { [USER]: PREFS_VALUE });
});

test('the panel keeps the real ids', () => {
  assert.equal(mainPanel.id, MAIN);
  assert.equal(mainPanel.name, 'Timestamp Generator');
});

test('the formats are a row of three and a row of four buttons, the chosen one green, none disabled', async () => {
  const response = await open();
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
  for (const action of ['edittime', 'editdate', 'print']) assert.ok(button(response, action), `${action} is on the panel`);
});

test('the button colours: Edit Time and Edit Date blue, chosen and Print green, the rest grey', async () => {
  const response = await open();
  assert.equal(button(response, 'edittime').style, ButtonStyle.Primary);
  assert.equal(button(response, 'editdate').style, ButtonStyle.Primary);
  assert.equal(button(response, 'print').style, ButtonStyle.Success);
  assert.equal(button(response, 'cancel').style, ButtonStyle.Secondary);
  assert.equal(button(response, 'relative').style, ButtonStyle.Secondary);
  assert.equal(button(await press(response, 'relative'), 'relative').style, ButtonStyle.Success);
  assert.equal(buttonsOf(response).filter(b => b.style === ButtonStyle.Primary).length, 2);
});

test('a press marks the choice, changes the heading, and the next press keeps it', async () => {
  const long = await press(await open(), 'time_long');
  assert.equal(formatButtons(long, 'time')[2].style, ButtonStyle.Success);
  assert.equal(formatButtons(long, 'time')[1].style, ButtonStyle.Secondary);
  assert.match(textsOf(long), /Time format\*\* · Long \(16:20:30\)/);

  const full = await press(long, 'date_full');
  assert.equal(formatButtons(full, 'time')[2].style, ButtonStyle.Success, 'the time choice travels with the panel');
  assert.match(textsOf(full), /Date format\*\* · Full \(Tuesday, 20 April 2021\)/);
  assert.equal(button(full, 'print').disabled, true);
  assert.match(textsOf(full), /Print Result is off/);
  assert.equal(formatButtons(full, 'date')[3].emoji, '⚠️');

  const fixed = await press(full, 'time_short');
  assert.equal(button(fixed, 'print').disabled, false);
  assert.doesNotMatch(textsOf(fixed), /Print Result is off/);
});

test('every choice is pressable and marked', async () => {
  let response = await open();
  for (const choice of TIME_CHOICES) {
    response = await press(response, `time_${choice.value}`);
    assert.equal(formatButtons(response, 'time').find(b => b.label === choice.label)!.style, ButtonStyle.Success);
  }
  for (const choice of DATE_CHOICES) {
    response = await press(response, `date_${choice.value}`);
    assert.equal(formatButtons(response, 'date').find(b => b.label === choice.label)!.style, ButtonStyle.Success);
  }
});

test('two open panels of one person never mix', async () => {
  const first = await press(await open(), 'time_long');
  const second = await press(await open(), 'relative');
  assert.equal(button(second, 'relative').label, 'Relative: ON');
  const firstAgain = await press(first, 'date_long');
  assert.equal(button(firstAgain, 'relative').label, 'Relative: OFF');
  assert.equal(formatButtons(firstAgain, 'time')[2].style, ButtonStyle.Success, 'the first panel keeps its own time choice');
  const secondAgain = await press(second, 'relative');
  assert.equal(formatButtons(secondAgain, 'time')[1].style, ButtonStyle.Success, 'the second panel never got the first one\'s choice');
});

test('Edit Time opens its form through the panel, and the sent form changes the panel', async () => {
  const response = await mainPanel.callback({ ...context(MAIN), data: { input: { hour: 10, minute: 20 } } });
  const formResponse = await press(response, 'edittime');
  const modal = (formResponse.modal as any).toJSON();
  assert.equal(modal.title, 'Edit Time');
  assert.ok(modal.custom_id.length <= 100);
  const values: Record<string, string> = {};
  for (const row of modal.components) for (const field of row.components) values[field.custom_id] = field.value;
  assert.deepEqual(values, { hour: '10', minute: '20', second: '0' });

  const modalId = modal.custom_id.slice(`panel_${MAIN}_modal_`.length);
  const sent = await mainPanel.handleModal!({ ...context(MAIN), interaction: sentForm({ hour: '7', minute: '5', second: '9' }) as any }, modalId);
  assert.match(textsOf(sent), /07:05:09/);

  const date = (await press(sent, 'editdate')).modal as any;
  const dateId = date.toJSON().custom_id.slice(`panel_${MAIN}_modal_`.length);
  const dated = await mainPanel.handleModal!({ ...context(MAIN), interaction: sentForm({ day: '4', month: '7', year: '2030' }) as any }, dateId);
  assert.match(textsOf(dated), /04\/07\/2030/);
  assert.match(textsOf(dated), /07:05:09/, 'the time from the first form is kept');
});

test('Print Result sends the result privately and keeps the panel', async () => {
  const response = await open();
  const at = buttonPress();
  const kept = await mainPanel.handleButton!(context(MAIN, at.interaction), routed(response, MAIN, 'btn', 'print'));
  const post = at.sent.find(s => s.kind === 'followUp')!;
  assert.ok(ephemeral(post.payload));
  const input = { hour: Number(/(\d{2}):(\d{2}):00/.exec(textsOf(response))![1]), minute: Number(/(\d{2}):(\d{2}):00/.exec(textsOf(response))![2]), second: 0 };
  assert.equal(post.payload.content, formatTimestampResult(calculateUnixTimestampFromPrefs(input, PREFS_VALUE), 't'));
  assert.equal(textsOf(kept), textsOf(response));

  const web = await mainPanel.handleButton!(context(MAIN, null, 'web_ui'), routed(response, MAIN, 'btn', 'print'));
  assert.equal(web!.notification!.message, post.payload.content, 'the web UI shows the result too');
});

test('the largest timestamp panel fits Discord with room for the Return row', async () => {
  const response = await press(await press(await open(), 'date_full'), 'time_long');
  const own = componentsOf(response);
  assert.ok(own <= 36, `${own} components`);
  const { shown, tooLarge } = shownOf(response, MAIN);
  assert.ok(shown === own + 4 && shown <= 40 && !tooLarge, `${shown} with the Return row`);
  assert.ok(charactersOf(response) <= 4000, `${charactersOf(response)} characters`);
  for (const id of idsOf(response)) assert.ok(id.length <= 100);
});
