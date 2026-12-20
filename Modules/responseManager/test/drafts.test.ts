import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from 'discord.js';
import type { PanelOptions, PanelResponse } from '@bot/types/panelTypes';
import { GUILD, USER, context, editing, files, formOf, formSent, press, textOf } from './panelFakes';
import type { ResponseGroup } from '../types/responseManager';
import { parsePatterns } from '../utils/patternParser';
import { getAllGroups, getGroup } from '../utils/storage';
import { clearPanelState, getPanelState, setEditingGroupId } from '../utils/pageState';
import {
  ARG_MAPPING_PANEL_ID, BTN, COOLDOWN_PANEL_ID, DROPDOWN, EDITOR_PANEL_ID, KEYWORDS_PANEL_ID, LIST_PANEL_ID, MODAL, RESPONSE_CONFIG_PANEL_ID,
} from '../panels/constants';
import editorPanel from '../panels/editor';
import listPanel from '../panels/list';
import responseConfigPanel from '../panels/responseConfig';
import keywordsConfigPanel from '../panels/keywordsConfig';
import cooldownConfigPanel from '../panels/cooldownConfig';
import argumentMappingPanel from '../panels/argumentMapping';

const STICKER = { id: '400000000000000009', name: 'Party', available: true };
const stickerClient = {
  guilds: { fetch: async () => ({ stickers: { fetch: async () => new Map([[STICKER.id, STICKER]]) } }) },
  application: null,
} as unknown as Client;

const emojiClient = {
  emojis: { cache: { get: () => undefined, find: () => undefined } },
  guilds: { fetch: async () => { throw new Error('no Discord in tests'); } },
  application: null,
} as unknown as Client;

const long = (n: number) => 'w'.repeat(n);
const rc = (interaction: unknown = null, client?: Client) => context(RESPONSE_CONFIG_PANEL_ID, interaction, client);

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

async function openEdit(slot: number): Promise<any> {
  const opened = press();
  await responseConfigPanel.handleButton!(rc(opened.interaction), `${BTN.EDIT_RESPONSE}_${slot}`);
  return opened.shown[0];
}

async function sendForm(form: any, text: string, client?: Client): Promise<PanelResponse> {
  const modalId = String(form.custom_id).replace(`panel_${RESPONSE_CONFIG_PANEL_ID}_modal_`, '');
  return await responseConfigPanel.handleModal!(rc(formSent({ response: text }), client), modalId) as PanelResponse;
}

async function addForm(): Promise<any> {
  const opened = press();
  await responseConfigPanel.handleButton!(rc(opened.interaction), BTN.ADD_RESPONSE);
  return opened.shown[0];
}

test('drafts: a new group never shows or offers a text refused in the new group before it', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID), ['reply'], 'response_type');
  await sendForm(await addForm(), long(9000));
  await sendForm(await addForm(), `:sob: ${long(1500)}`);
  assert.match(textOf(await responseConfigPanel.callback(rc()) as PanelResponse), /Nothing was added/);

  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID, null, stickerClient), ['sticker'], 'response_type');
  assert.ok(!/Nothing was added/.test(textOf(await responseConfigPanel.callback(rc()) as PanelResponse)), 'the line about the other group is gone');
  const add = await addForm();
  assert.equal(add.components[0].components[0].value, undefined, 'Add opens empty');

  await sendForm(add, 'first', stickerClient);
  await sendForm(await addForm(), STICKER.id, stickerClient);
  assert.equal(getPanelState(GUILD, USER).pendingGroup!.responses![1].value, STICKER.id, 'the sticker was added');
  const form = await openEdit(1);
  assert.equal(form.components[0].components[0].value, STICKER.id, 'the pop-up holds the sticker id that was typed in this group');
});

test('drafts: the Edit pop-ups of two groups are two different pop-ups, and one sent for a group no longer open changes nothing in the open one', async () => {
  const first = editing({ name: 'Sob', responseType: 'react', responses: [{ value: '😭', displayValue: '😭', inputValue: ':sob:' }] });
  const sobForm = await openEdit(0);
  assert.equal(sobForm.components[0].components[0].value, ':sob:');

  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID, null, stickerClient), ['sticker'], 'response_type');
  await sendForm(await addForm(), STICKER.id, stickerClient);
  const stickerForm = await openEdit(0);
  assert.notEqual(stickerForm.custom_id, sobForm.custom_id, 'Discord tells the two pop-ups apart by their ids');
  assert.equal(stickerForm.components[0].components[0].value, STICKER.id);

  const answer = await sendForm(sobForm, ':smile:', stickerClient);
  assert.equal(getPanelState(GUILD, USER).pendingGroup!.responses![0].value, STICKER.id, 'the open group keeps its sticker');
  assert.equal(getGroup(GUILD, first.id)!.responses[0].inputValue, ':sob:');
  assert.match(answer.notification?.message ?? '', /:smile:/, 'what was typed is shown back');
});

test('drafts: New Group starts empty after a group that was left without Create', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleModal!(context(EDITOR_PANEL_ID, formSent({ name: 'Left' })), formOf(MODAL.GROUP_NAME));
  await sendForm(await addForm(), '👍');
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  const pending = getPanelState(GUILD, USER).pendingGroup!;
  assert.deepEqual([pending.name, pending.responses], ['', []]);
  assert.match(textOf(await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse), /## New Response Group/);
});

test('drafts: a group opened from the list starts at the first page of its answers', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ value: `answer ${i}` }));
  const a = editing({ name: 'A', responseType: 'reply', responses: nine });
  await responseConfigPanel.handleButton!(rc(), BTN.RESP_NEXT);
  await responseConfigPanel.handleButton!(rc(), BTN.RESP_NEXT);
  assert.match(textOf(await responseConfigPanel.callback(rc()) as PanelResponse), /`9\.` answer 8/);
  const b = editing({ name: 'B', responseType: 'reply', responses: nine });
  files.set(`response-manager/${GUILD}/groups.json`, { groups: [a, b] });
  await listPanel.handleButton!(context(LIST_PANEL_ID), `${BTN.EDIT}_${b.id}`);
  assert.match(textOf(await responseConfigPanel.callback(rc()) as PanelResponse), /`1\.` answer 0/);
});

test('drafts: a refused text of a new group moves with it when it is created, and is not offered to another answer', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleModal!(context(EDITOR_PANEL_ID, formSent({ name: 'Kept' })), formOf(MODAL.GROUP_NAME));
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID), ['reply'], 'response_type');
  await sendForm(await addForm(), long(9500));
  const typed = long(600);
  await sendForm(await addForm(), typed);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 1);
  const again = await addForm();
  assert.equal(again.components[0].components[0].value, typed, 'the created group still offers the refused text');

  await sendForm(await openEdit(0), long(10001));
  assert.equal((await openEdit(0)).components[0].components[0].value, long(2000));
  const stored = getAllGroups(GUILD)[0];
  files.set(`response-manager/${GUILD}/groups.json`, { groups: [{ ...stored, responses: [{ value: 'other' }, ...stored.responses] }] });
  assert.equal((await openEdit(0)).components[0].components[0].value, 'other', 'answer 1 is now another answer');
});

test('drafts: a refused text stays with the response type it was typed for when the type changes from the responses panel', async () => {
  const answers = Array.from({ length: 100 }, () => ({ value: long(95) }));
  editing({ name: 'Long', responseType: 'reply', responses: answers });
  const typed = long(600);
  await sendForm(await addForm(), typed);
  assert.match(textOf(await responseConfigPanel.callback(rc()) as PanelResponse), /Nothing was added: the text has 600 characters/);

  const asReact = await responseConfigPanel.handleDropdown!(rc(null, emojiClient), ['react'], DROPDOWN.RESPONSE_TYPE) as PanelResponse;
  assert.ok(!/Nothing was added/.test(textOf(asReact)), 'the reply text is not offered as an emoji');
  assert.equal((await addForm()).components[0].components[0].value, undefined, 'Add opens empty for an emoji');
  await sendForm(await addForm(), '👍', emojiClient);

  await responseConfigPanel.handleDropdown!(rc(null, emojiClient), ['reply'], DROPDOWN.RESPONSE_TYPE);
  assert.match(textOf(await responseConfigPanel.callback(rc()) as PanelResponse), /Nothing was added: the text has 600 characters/);
  assert.equal((await addForm()).components[0].components[0].value, typed, 'the whole text is offered again');
});

const commandClient = {
  guilds: { fetch: async () => ({ commands: { fetch: async () => new Map([['1', { name: 'big', description: 'd', options: [{ name: 'option0', description: 'o', type: 3, required: false }] }]]) } }) },
  application: null,
} as unknown as Client;

function twoGroups(fields: Partial<ResponseGroup> = {}) {
  const a = editing({ name: 'A', keywords: parsePatterns('alpha'), ...fields });
  const b = editing({ name: 'B', keywords: parsePatterns('beta'), ...fields });
  files.set(`response-manager/${GUILD}/groups.json`, { groups: [a, b] });
  return { a, b };
}

async function openedFor(panel: PanelOptions, panelId: string, id: string, client?: Client): Promise<string> {
  const opened = press();
  if (id.startsWith('dropdown:')) await panel.handleDropdown!(context(panelId, opened.interaction, client), ['static:__prompt__'], id.slice(9));
  else await panel.handleButton!(context(panelId, opened.interaction, client), id);
  return String(opened.shown[0].custom_id).replace(`panel_${panelId}_modal_`, '');
}

const sentPopUps: { name: string; panel: PanelOptions; panelId: string; open: string; fields: Record<string, string>; group?: Partial<ResponseGroup>; client?: Client; typed: RegExp }[] = [
  { name: 'Rename', panel: editorPanel, panelId: EDITOR_PANEL_ID, open: BTN.EDIT_NAME, fields: { name: 'Renamed' }, typed: /Renamed/ },
  { name: 'Keywords', panel: keywordsConfigPanel, panelId: KEYWORDS_PANEL_ID, open: BTN.EDIT_KEYWORDS, fields: { keywords: 'gamma\ndelta' }, typed: /gamma/ },
  { name: 'Upload', panel: keywordsConfigPanel, panelId: KEYWORDS_PANEL_ID, open: BTN.UPLOAD_KEYWORDS, fields: {}, typed: /another group/ },
  { name: 'Group Cooldown', panel: cooldownConfigPanel, panelId: COOLDOWN_PANEL_ID, open: BTN.EDIT_GROUP_COOLDOWN, fields: { charges: '7', reload: '9m' }, typed: /Max charges 7, Reload time 9m/ },
  { name: 'Per-Keyword Cooldown', panel: cooldownConfigPanel, panelId: COOLDOWN_PANEL_ID, open: BTN.EDIT_KEYWORD_COOLDOWN, fields: { charges: '4', reload: '3m' }, typed: /Max charges 4/ },
  { name: 'Chance', panel: cooldownConfigPanel, panelId: COOLDOWN_PANEL_ID, open: BTN.EDIT_CHANCE, fields: { chance: '5%' }, typed: /5%/ },
  {
    name: 'Static Value', panel: argumentMappingPanel, panelId: ARG_MAPPING_PANEL_ID, open: `dropdown:${DROPDOWN.ARG_MAP}_option0`, fields: { value: 'fixed' },
    group: { responseType: 'command', commandName: 'big', responses: [] }, client: commandClient, typed: /fixed/,
  },
];

for (const popUp of sentPopUps) {
  test(`drafts: a ${popUp.name} pop-up sent after another group was opened changes neither group and shows what was typed`, async () => {
    const { a, b } = twoGroups(popUp.group);
    setEditingGroupId(GUILD, USER, a.id);
    const formId = await openedFor(popUp.panel, popUp.panelId, popUp.open, popUp.client);
    setEditingGroupId(GUILD, USER, b.id);
    assert.notEqual(await openedFor(popUp.panel, popUp.panelId, popUp.open, popUp.client), formId, 'the two groups get two different pop-ups');

    const before = structuredClone(getAllGroups(GUILD));
    const answer = await popUp.panel.handleModal!(context(popUp.panelId, formSent(popUp.fields), popUp.client), formId) as PanelResponse;
    assert.deepEqual(getAllGroups(GUILD), before, 'neither group changed');
    assert.equal(answer.notification?.type, 'warning');
    assert.match(answer.notification?.message ?? '', popUp.typed);
  });
}

test('drafts: a pop-up sent for the group still open is applied', async () => {
  const { a } = twoGroups();
  setEditingGroupId(GUILD, USER, a.id);
  const formId = await openedFor(keywordsConfigPanel, KEYWORDS_PANEL_ID, BTN.EDIT_KEYWORDS);
  await keywordsConfigPanel.handleModal!(context(KEYWORDS_PANEL_ID, formSent({ keywords: 'gamma' })), formId);
  assert.deepEqual(getGroup(GUILD, a.id)!.keywords.map(k => k.pattern), ['gamma']);
});
