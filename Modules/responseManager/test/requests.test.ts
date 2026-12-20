import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { GUILD, USER, context, editing, files, json, textOf } from './panelFakes';
import { ResponseItem } from '../types/responseManager';
import { getGroup, saveGroups } from '../utils/storage';
import { clearPanelState, getPanelState, updatePanelState } from '../utils/pageState';
import { BTN, COOLDOWN_PANEL_ID, EDITOR_PANEL_ID, LIST_PANEL_ID, RESPONSE_CONFIG_PANEL_ID } from '../panels/constants';
import editorPanel from '../panels/editor';
import listPanel from '../panels/list';
import cooldownConfigPanel from '../panels/cooldownConfig';
import responseConfigPanel from '../panels/responseConfig';
import { group } from './fakes';

const dataManager = require('@internal/utils/dataManager');

const STICKER = { id: '400000000000000009', name: 'Party', available: true };
const stickerClient = {
  guilds: { fetch: async () => ({ stickers: { fetch: async () => new Map([[STICKER.id, STICKER]]) } }) },
  application: null,
} as unknown as Client;

const WAVE: ResponseItem = { value: '500000000000000001', displayValue: '<:wave:500000000000000001>', inputValue: ':wave:' };
const DANCE: ResponseItem = { value: '500000000000000002', displayValue: '<a:dance:500000000000000002>', inputValue: ':dance:' };
const KEPT: ResponseItem = { value: '', inputValue: 'nope', problem: 'notEmoji' };
const rc = (interaction: unknown = null, client?: Client) => context(RESPONSE_CONFIG_PANEL_ID, interaction, client);

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

function typeMenu(response: PanelResponse, panelId: string): any {
  let found: any;
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const record = node as Record<string, any>;
      if (record.type === 3 && record.custom_id === `panel_${panelId}_dropdown_response_type`) found = record;
      Object.values(record).forEach(walk);
    }
  };
  walk(json(response));
  return found;
}

test('icon: a React group shows its first usable emoji beside React in the list and in the editor', async () => {
  saveGroups(GUILD, { groups: [
    group({ id: 'g1', name: 'Custom', responseType: 'react', responses: [KEPT, WAVE, { value: '😭', displayValue: '😭' }] }),
    group({ id: 'g2', name: 'Animated', responseType: 'react', responses: [DANCE] }),
    group({ id: 'g3', name: 'Unicode', responseType: 'react', responses: [{ value: '😭', displayValue: '😭', inputValue: ':sob:' }] }),
    group({ id: 'g4', name: 'Nothing usable', responseType: 'react', responses: [KEPT] }),
    group({ id: 'g5', name: 'Empty', responseType: 'react', responses: [] }),
  ] });
  const list = textOf(await listPanel.callback(context(LIST_PANEL_ID)) as PanelResponse);
  assert.match(list, /\*\*Custom\*\*\n-# <:wave:500000000000000001> React · /);
  assert.match(list, /\*\*Animated\*\*\n-# <a:dance:500000000000000002> React · /);
  assert.match(list, /\*\*Unicode\*\*\n-# 😭 React · /);
  assert.match(list, /\*\*Nothing usable\*\*\n-# 😀 React · /);
  assert.match(list, /\*\*Empty\*\*\n-# 😀 React · /);

  await listPanel.handleButton!(context(LIST_PANEL_ID), `${BTN.EDIT}_g1`);
  const editor = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.match(textOf(editor), /^<:wave:500000000000000001> React with Emoji$/m);
  assert.equal(typeMenu(editor, EDITOR_PANEL_ID).options[0].label, '😀 React with Emoji', 'the menu names the type, with the smiley');
  assert.match(textOf(await responseConfigPanel.callback(rc()) as PanelResponse), /^## 😀 Emoji Reactions/, 'the responses panel title keeps the smiley');

  await listPanel.handleButton!(context(LIST_PANEL_ID), `${BTN.EDIT}_g4`);
  assert.match(textOf(await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse), /^😀 React with Emoji$/m);
});

test('icon: the group cooldown has the hourglass and the per-keyword cooldown the timer clock', async () => {
  editing({});
  const limits = textOf(await cooldownConfigPanel.callback(context(COOLDOWN_PANEL_ID)) as PanelResponse);
  assert.match(limits, /\*\*\u231B Group Cooldown\*\*/);
  assert.match(limits, /\*\*\u23F2\uFE0F Per-Keyword Cooldown\*\*/);
  assert.ok(!/[\u{1F537}\u{1F539}]/u.test(limits), 'no blue squares are left');
});

test('type menu: the responses panel offers the same menu as the editor', async () => {
  editing({ responseType: 'react', responses: [WAVE] });
  const fromEditor = typeMenu(await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse, EDITOR_PANEL_ID);
  const fromResponses = typeMenu(await responseConfigPanel.callback(rc()) as PanelResponse, RESPONSE_CONFIG_PANEL_ID);
  assert.ok(fromResponses, 'the responses panel has the menu');
  assert.deepEqual(fromResponses.options, fromEditor.options);
  assert.equal(fromResponses.placeholder, 'Change response type...');
});

test('type menu: a change from the responses panel converts the answers in one write and shows the new list at page 1', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ value: i === 0 ? 'Party' : `answer ${i}` }));
  const stored = editing({ responseType: 'reply', responses: nine });
  await responseConfigPanel.handleButton!(rc(), BTN.RESP_NEXT);
  assert.equal(getPanelState(GUILD, USER).responsesPage, 1);

  let writes = 0;
  const save = dataManager.saveModuleData;
  dataManager.saveModuleData = (...args: unknown[]) => { if (args[0] === 'groups.json') writes++; return save(...args); };
  let shown: PanelResponse;
  try {
    shown = await responseConfigPanel.handleDropdown!(rc(null, stickerClient), ['sticker'], 'response_type');
  } finally {
    dataManager.saveModuleData = save;
  }
  assert.equal(writes, 1);
  const switched = getGroup(GUILD, stored.id)!;
  assert.equal(switched.responseType, 'sticker');
  assert.deepEqual(switched.responses[0], { value: STICKER.id, displayValue: 'Party', inputValue: 'Party' });
  assert.equal(switched.responses[1].problem, 'unknown');
  const text = textOf(shown);
  assert.match(text, /^## 🏷️ Stickers\n-# Reply to matching messages with a sticker of this server/);
  assert.match(text, /`1\.` \*\*Party\*\*/);
  assert.equal(typeMenu(shown, RESPONSE_CONFIG_PANEL_ID).options.find((o: any) => o.default)?.value, 'sticker');
  assert.ok(!/Variables/.test(JSON.stringify(json(shown))), 'no Variables button for a sticker');
});

test('type menu: a new group changes type from the responses panel too, and Trigger Command opens the command panel', async () => {
  updatePanelState(GUILD, USER, { pendingGroup: { name: 'P', enabled: true, responseType: 'react', responses: [WAVE] } });
  const reply = await responseConfigPanel.handleDropdown!(rc(), ['reply'], 'response_type');
  assert.deepEqual(getPanelState(GUILD, USER).pendingGroup!.responses, [{ value: ':wave:', inputValue: ':wave:' }]);
  assert.match(textOf(reply), /^## 💬 Reply Messages/);

  const command = await responseConfigPanel.handleDropdown!(rc(), ['command'], 'response_type');
  assert.equal(getPanelState(GUILD, USER).pendingGroup!.responseType, 'command');
  assert.ok(JSON.stringify(json(command)).includes('panel_response_manager_command_config_'), 'the command panel is shown');
  assert.deepEqual(getPanelState(GUILD, USER).pendingGroup!.responses, [{ value: ':wave:', inputValue: ':wave:' }], 'the answers are kept');
});
