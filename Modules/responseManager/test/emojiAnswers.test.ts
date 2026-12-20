import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { group, setup } from './fakes';
import { GUILD, USER, WARNING, addFormOf, context, editFormOf, editing, files, find, formSent, press, textOf } from './panelFakes';
import { ResponseItem } from '../types/responseManager';
import { getAllGroups, getGroup } from '../utils/storage';
import { clearPanelState, getPanelState, updatePanelState } from '../utils/pageState';
import { BTN, EDITOR_PANEL_ID, RESPONSE_CONFIG_PANEL_ID } from '../panels/constants';
import editorPanel from '../panels/editor';
import responseConfigPanel from '../panels/responseConfig';

const dataManager = require('@internal/utils/dataManager');

const emojiClient = {
  emojis: { cache: { get: () => undefined, find: () => undefined } },
  guilds: { fetch: async () => { throw new Error('no Discord in tests'); } },
  application: null,
} as unknown as Client;

const kept = (typed: string): ResponseItem => ({ value: '', inputValue: typed, problem: 'notEmoji' });

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

async function addEmoji(typed: string, start: ResponseItem[] = []): Promise<ResponseItem[]> {
  const stored = editing({ responseType: 'react', responses: start });
  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: typed }), emojiClient), addFormOf());
  return getGroup(GUILD, stored.id)!.responses;
}

test('emoji: a typed text that is no emoji is kept with its reason on Add and on Edit', async () => {
  assert.deepEqual(await addEmoji(' nope_emoji '), [kept('nope_emoji')]);
  assert.deepEqual(await addEmoji('👍'), [{ value: '👍', displayValue: '👍', inputValue: '👍' }]);

  const stored = editing({ responseType: 'react', responses: [{ value: '👍', displayValue: '👍', inputValue: '👍' }] });
  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: 'not an emoji at all' }), emojiClient), editFormOf(0));
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [kept('not an emoji at all')]);
});

test('emoji: a kept text is shown with the warning sign, offered again by Edit and fixed there', async () => {
  const stored = editing({ responseType: 'react', responses: [kept('nope_emoji')] });
  const shown = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.match(shown, /`1\.` ⚠️ "nope_emoji" is not an emoji this bot can react with\. Press Edit to fix it; it is never used as a reaction\./);

  const opened = press();
  await responseConfigPanel.handleButton!(context(RESPONSE_CONFIG_PANEL_ID, opened.interaction), `${BTN.EDIT_RESPONSE}_0`);
  assert.equal(opened.shown[0].components[0].components[0].value, 'nope_emoji');

  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: '👍' }), emojiClient), editFormOf(0));
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [{ value: '👍', displayValue: '👍', inputValue: '👍' }]);
  assert.ok(!textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse).includes(WARNING));
});

test('emoji: a kept text counts toward the length limit by what was typed', async () => {
  editing({ responseType: 'react', responses: [kept('nope_emoji'), { value: '👍', displayValue: '👍', inputValue: ':thumbsup:' }] });
  const shown = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.match(shown, /\*\*Responses\*\* \(2\) - 12\/10000 chars/);
});

test('emoji: a kept text is never used as a reaction, by random or in-sequence selection', async () => {
  const good = { value: '👍', displayValue: '👍' };
  const random = setup([group({ responseType: 'react', selectionMode: 'random', responses: [kept('nope'), good] })]);
  await random.send();
  assert.deepEqual(random.sent.map(x => [x.kind, x.value]), [['react', '👍']]);

  const sequence = setup([group({ responseType: 'react', selectionMode: 'sequential', responses: [kept('nope'), good, kept('nada')] })]);
  await sequence.send();
  await sequence.send();
  assert.deepEqual(sequence.sent.map(x => x.value), ['👍', '👍']);

  const only = setup([group({ responseType: 'react', oncePerMember: true, responses: [kept('nope')] })]);
  await only.send();
  assert.equal(only.sent.length, 0);
  assert.equal(only.store.updates, 0, 'a group with only kept texts has no response and claims no turn');
});

test('emoji: a new group whose only answers are kept texts shows the warning sign and cannot be created', async () => {
  updatePanelState(GUILD, USER, { pendingGroup: { name: 'Clanker', enabled: true, responseType: 'react', responses: [kept('nope_emoji')] } });
  const editor = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  const response = find(editor, EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE);
  assert.deepEqual([response.style, response.emoji], [2, WARNING]);
  assert.match(textOf(editor), /-# Responses: ⚠️ 1 to fix/);
  assert.equal(find(editor, EDITOR_PANEL_ID, BTN.SAVE).disabled, true);
  assert.match(textOf(editor), /Create is off until the group has an emoji in Response that can be read\./);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 0);
});

async function switchType(to: string, client: Client = emojiClient): Promise<number> {
  let writes = 0;
  const save = dataManager.saveModuleData;
  dataManager.saveModuleData = (...args: unknown[]) => { if (args[0] === 'groups.json') writes++; return save(...args); };
  try {
    await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID, null, client), [to], 'response_type');
  } finally {
    dataManager.saveModuleData = save;
  }
  return writes;
}

test('type change: into React each answer is read as an emoji, in the same write as the new type', async () => {
  const stored = editing({ responseType: 'reply', responses: [{ value: '👍' }, { value: 'hello there, friend' }] });
  assert.equal(await switchType('react'), 1);
  const switched = getGroup(GUILD, stored.id)!;
  assert.equal(switched.responseType, 'react');
  assert.deepEqual(switched.responses, [{ value: '👍', displayValue: '👍', inputValue: '👍' }, kept('hello there, friend')]);

  clearPanelState(GUILD, USER);
  updatePanelState(GUILD, USER, { pendingGroup: { name: 'P', responseType: 'respond', responses: [{ value: 'nope_emoji' }] } });
  await switchType('react');
  assert.deepEqual(getPanelState(GUILD, USER).pendingGroup?.responses, [kept('nope_emoji')]);
});

test('type change: into Reply or Respond each answer becomes what was typed and loses its problem', async () => {
  const stored = editing({ responseType: 'react', responses: [{ value: '500000000000000001', displayValue: '<:wave:500000000000000001>', inputValue: ':wave:' }, kept('nope')] });
  assert.equal(await switchType('respond'), 1);
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [{ value: ':wave:', inputValue: ':wave:' }, { value: 'nope', inputValue: 'nope' }]);
  await switchType('reply');
  const back = getGroup(GUILD, stored.id)!;
  assert.equal(back.responseType, 'reply');
  assert.deepEqual(back.responses, [{ value: ':wave:', inputValue: ':wave:' }, { value: 'nope', inputValue: 'nope' }]);
  assert.ok(!textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse).includes(WARNING));
});

test('type change: into Trigger Command the answers stay as they are, out of it they are converted', async () => {
  const answers: ResponseItem[] = [kept('nope'), { value: '👍', displayValue: '👍', inputValue: '👍' }];
  const stored = editing({ responseType: 'react', responses: answers });
  await switchType('command');
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, answers);
  await switchType('reply');
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [{ value: 'nope', inputValue: 'nope' }, { value: '👍', inputValue: '👍' }]);
});

const THUMBS = '\u{1F44D}';
const customClient = {
  emojis: { cache: { get: (id: string) => id === '500000000000000001' ? { id, available: true, toString: () => '<:wave:500000000000000001>' } : undefined, find: () => undefined } },
  guilds: { fetch: async () => { throw new Error('no Discord in tests'); } },
  application: null,
} as unknown as Client;

test('emoji: a plain text that passes the length check but is no emoji is kept on Add and on the way into React', async () => {
  assert.deepEqual(await addEmoji('hi there'), [kept('hi there')]);
  assert.deepEqual(await addEmoji('lol ok'), [kept('lol ok')]);

  const stored = editing({ responseType: 'reply', responses: [{ value: 'hi there' }] });
  await switchType('react');
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [kept('hi there')]);
});

test('emoji: unicode emoji sequences and a custom emoji are accepted', async () => {
  const accepted = [
    THUMBS,
    `${THUMBS}\u{1F3FD}`,
    '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}',
    '\u{1F1FA}\u{1F1F8}',
    '1\u{FE0F}\u{20E3}',
  ];
  for (const typed of accepted) {
    files.clear();
    clearPanelState(GUILD, USER);
    assert.deepEqual(await addEmoji(typed), [{ value: typed, displayValue: typed, inputValue: typed }], typed);
  }

  files.clear();
  clearPanelState(GUILD, USER);
  const stored = editing({ responseType: 'react', responses: [] });
  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: '<:wave:500000000000000001>' }), customClient), addFormOf());
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [{ value: '500000000000000001', displayValue: '<:wave:500000000000000001>', inputValue: '<:wave:500000000000000001>' }]);
});
