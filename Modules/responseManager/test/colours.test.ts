// An interval a module starts when it loads is unref'd so the test run can end.
const start = global.setInterval;
global.setInterval = ((...args: Parameters<typeof start>) => start(...args).unref()) as typeof start;

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { GUILD, USER, WARNING, buttonsOf, context, editing, files, find } from './panelFakes';
import { clearPanelState, updatePanelState } from '../utils/pageState';
import {
  ARG_MAPPING_PANEL_ID, BTN, COMMAND_CONFIG_PANEL_ID, COOLDOWN_PANEL_ID, EDITOR_PANEL_ID, KEYWORDS_PANEL_ID, LIST_PANEL_ID,
  RESPONSE_CONFIG_PANEL_ID,
} from '../panels/constants';
import editorPanel from '../panels/editor';
import listPanel from '../panels/list';
import cooldownConfigPanel from '../panels/cooldownConfig';
import responseConfigPanel from '../panels/responseConfig';
import keywordsConfigPanel from '../panels/keywordsConfig';
import commandConfigPanel from '../panels/commandConfig';
import argumentMappingPanel from '../panels/argumentMapping';

const editor = () => editorPanel.callback(context(EDITOR_PANEL_ID)) as Promise<PanelResponse>;

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

test('colours: Response is grey with the warning sign while there is no response, green once there is one', async () => {
  updatePanelState(GUILD, USER, { pendingGroup: { name: 'New', enabled: true, responseType: 'react', responses: [] } });
  const none = find(await editor(), EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE);
  assert.deepEqual([none.style, none.emoji], [ButtonStyle.Secondary, WARNING]);

  editing({ responseType: 'reply', responses: [{ value: 'Hello' }] });
  const some = find(await editor(), EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE);
  assert.deepEqual([some.style, some.emoji], [ButtonStyle.Success, undefined]);

  editing({ responseType: 'command', responses: [], commandName: undefined });
  const noCommand = find(await editor(), EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE);
  assert.deepEqual([noCommand.style, noCommand.emoji], [ButtonStyle.Secondary, WARNING]);

  editing({ responseType: 'command', responses: [], commandName: 'timestamp' });
  const command = find(await editor(), EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE);
  assert.deepEqual([command.style, command.emoji], [ButtonStyle.Success, undefined]);
});

test('colours: Keywords is grey with the warning sign while empty, green once set, plain grey for Any Message', async () => {
  editing({ matchMode: 'word', keywords: [] });
  const none = find(await editor(), EDITOR_PANEL_ID, BTN.EDIT_KEYWORDS);
  assert.deepEqual([none.style, none.emoji], [ButtonStyle.Secondary, WARNING]);

  editing({ matchMode: 'word', keywords: [{ pattern: 'hi', variables: [] }, { pattern: 'hey', variables: [] }] });
  const some = find(await editor(), EDITOR_PANEL_ID, BTN.EDIT_KEYWORDS);
  assert.deepEqual([some.style, some.emoji], [ButtonStyle.Success, undefined]);

  editing({ matchMode: 'any', keywords: [] });
  const any = find(await editor(), EDITOR_PANEL_ID, BTN.EDIT_KEYWORDS);
  assert.deepEqual([any.style, any.emoji], [ButtonStyle.Secondary, undefined]);
});

test('colours: Channels\' Clear is red; Cooldown, with its working default, stays grey', async () => {
  editing({ enabledChannels: ['200000000000000001'] });
  const shown = await editor();
  assert.equal(find(shown, EDITOR_PANEL_ID, BTN.EDIT_CHANNELS).style, ButtonStyle.Danger);
  assert.equal(find(shown, EDITOR_PANEL_ID, BTN.EDIT_COOLDOWN).style, ButtonStyle.Secondary);
  editing({ enabledChannels: [] });
  assert.equal(find(await editor(), EDITOR_PANEL_ID, BTN.EDIT_CHANNELS).style, ButtonStyle.Danger);
});

test('colours: the group cooldown\'s Edit is grey, New Group and Add are green', async () => {
  editing({});
  assert.equal(find(await cooldownConfigPanel.callback(context(COOLDOWN_PANEL_ID)) as PanelResponse, COOLDOWN_PANEL_ID, BTN.EDIT_GROUP_COOLDOWN).style, ButtonStyle.Secondary);
  assert.equal(find(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse, RESPONSE_CONFIG_PANEL_ID, BTN.ADD_RESPONSE).style, ButtonStyle.Success);
  assert.equal(find(await listPanel.callback(context(LIST_PANEL_ID)) as PanelResponse, LIST_PANEL_ID, BTN.NEW).style, ButtonStyle.Success);
});

test('colours: no staff panel of Response Manager has more than one blue button', async () => {
  const views: Array<[string, PanelResponse]> = [];
  const panels: Array<[string, typeof editorPanel, string]> = [
    ['list', listPanel, LIST_PANEL_ID],
    ['editor', editorPanel, EDITOR_PANEL_ID],
    ['keywords', keywordsConfigPanel, KEYWORDS_PANEL_ID],
    ['responses', responseConfigPanel, RESPONSE_CONFIG_PANEL_ID],
    ['cooldown', cooldownConfigPanel, COOLDOWN_PANEL_ID],
    ['command', commandConfigPanel, COMMAND_CONFIG_PANEL_ID],
    ['arguments', argumentMappingPanel, ARG_MAPPING_PANEL_ID],
  ];
  const states: Array<[string, () => void]> = [
    ['a new group', () => updatePanelState(GUILD, USER, { pendingGroup: { name: '', enabled: true, responseType: 'react', responses: [] } })],
    ['a react group', () => { editing({ keywords: [{ pattern: 'hi', variables: [] }, { pattern: 'hey', variables: [] }], enabledChannels: ['200000000000000001'] }); }],
    ['a disabled reply group', () => { editing({ enabled: false, responseType: 'reply', responses: [{ value: 'a' }, { value: 'b' }] }); }],
    ['a command group', () => { editing({ responseType: 'command', responses: [], commandName: 'timestamp' }); }],
  ];
  for (const [state, arrange] of states) {
    files.clear();
    clearPanelState(GUILD, USER);
    arrange();
    for (const [name, panel, id] of panels) views.push([`${name}, ${state}`, await panel.callback(context(id)) as PanelResponse]);
  }
  editing({});
  views.push(['delete question', await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.DELETE) as PanelResponse]);
  for (const [name, response] of views) {
    const blue = buttonsOf(response).filter(b => b.style === ButtonStyle.Primary);
    assert.ok(blue.length <= 1, `${name} has ${blue.length} blue buttons: ${blue.map(b => b.label).join(', ')}`);
  }
});
