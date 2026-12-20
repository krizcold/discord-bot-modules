import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { group, setup } from './fakes';
import { GUILD, USER, WARNING, addFormOf, context, editFormOf, editing, files, find, formSent, json, textOf } from './panelFakes';
import { ResponseItem } from '../types/responseManager';
import { getAllGroups, getGroup } from '../utils/storage';
import { clearPanelState, updatePanelState } from '../utils/pageState';
import { resolveSticker } from '../utils/stickers';
import { BTN, EDITOR_PANEL_ID, LIST_PANEL_ID, RESPONSE_CONFIG_PANEL_ID } from '../panels/constants';
import editorPanel from '../panels/editor';
import listPanel from '../panels/list';
import responseConfigPanel from '../panels/responseConfig';

const STICKERS = [
  { id: '400000000000000001', name: 'WF Reference', available: true },
  { id: '400000000000000002', name: 'Twin', available: true },
  { id: '400000000000000003', name: 'twin', available: true },
  { id: '400000000000000004', name: 'Copy', available: true },
  { id: '400000000000000005', name: 'Copy', available: true },
  { id: '400000000000000006', name: 'Faded', available: false },
];

function stickerClient(fail = false) {
  const calls: string[] = [];
  const client = {
    guilds: {
      fetch: async (id: string) => {
        calls.push(`guild ${id}`);
        return {
          stickers: {
            fetch: async (...args: unknown[]) => {
              calls.push(`stickers ${args.length}`);
              if (fail) throw new Error('Missing Access');
              return new Map(STICKERS.map(s => [s.id, s]));
            },
          },
        };
      },
    },
    application: null,
  } as unknown as Client;
  return { client, calls };
}

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

async function addSticker(typed: string, client: Client): Promise<ResponseItem[]> {
  const stored = editing({ responseType: 'sticker', responses: [] });
  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: typed }), client), addFormOf());
  return getGroup(GUILD, stored.id)!.responses;
}

test('sticker: a name and an id resolve, looked up from Discord when the pop-up is sent', async () => {
  const { client, calls } = stickerClient();
  assert.deepEqual(await addSticker('wf reference', client), [{ value: '400000000000000001', displayValue: 'WF Reference', inputValue: 'wf reference' }]);
  assert.deepEqual(calls, [`guild ${GUILD}`, 'stickers 0'], 'the whole list is fetched, not read from a cache');
  assert.deepEqual((await addSticker(' 400000000000000004 ', client))[0], { value: '400000000000000004', displayValue: 'Copy', inputValue: '400000000000000004' });
  assert.equal((await addSticker('Twin', client))[0].value, '400000000000000002', 'one name in the same case wins over another case');
});

test('sticker: an unknown, an ambiguous, an unusable or an unread text is kept as typed with its reason', async () => {
  const { client } = stickerClient();
  assert.deepEqual(await addSticker('Nope', client), [{ value: '', inputValue: 'Nope', problem: 'unknown' }]);
  assert.deepEqual(await addSticker('copy', client), [{ value: '', inputValue: 'copy', problem: 'ambiguous' }]);
  assert.deepEqual(await addSticker('Faded', client), [{ value: '', inputValue: 'Faded', problem: 'unavailable' }]);
  assert.deepEqual(await addSticker('WF Reference', stickerClient(true).client), [{ value: '', inputValue: 'WF Reference', problem: 'unread' }]);
  assert.deepEqual(resolveSticker('twin', STICKERS), { value: '400000000000000003', displayValue: 'twin', inputValue: 'twin' });
});

test('sticker: a kept text is shown with the warning sign and its reason, and can be fixed by Edit', async () => {
  const { client } = stickerClient();
  const stored = editing({ responseType: 'sticker', responses: [{ value: '', inputValue: 'copy', problem: 'ambiguous' }] });
  const shown = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.match(shown, /⚠️ "copy" matches more than one sticker of this server by name; type its id instead\. Press Edit to fix it; it is never sent\./);
  const opened: any[] = [];
  await responseConfigPanel.handleButton!(context(RESPONSE_CONFIG_PANEL_ID, { showModal: async (m: any) => { opened.push(m.toJSON()); } }), `${BTN.EDIT_RESPONSE}_0`);
  assert.equal(opened[0].components[0].components[0].value, 'copy', 'the form opens with what was typed');
  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: '400000000000000005' }), client), editFormOf(0));
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [{ value: '400000000000000005', displayValue: 'Copy', inputValue: '400000000000000005' }]);
  assert.match(textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse), /`1\.` \*\*Copy\*\*/);
});

test('sticker: the reply carries the sticker and notifies nobody', async () => {
  const s = setup([group({ responseType: 'sticker', responses: [{ value: '400000000000000001', displayValue: 'WF Reference' }] })]);
  await s.send();
  assert.deepEqual(s.sent.map(x => [x.kind, x.value]), [['reply', { stickers: ['400000000000000001'], allowedMentions: { parse: [], repliedUser: false } }]]);
  assert.equal(s.history[0].response, 'WF Reference');
  assert.equal(s.history[0].responseType, 'sticker');
});

test('sticker: a kept text is never sent; a group with only kept texts has no response and claims nothing', async () => {
  const kept: ResponseItem = { value: '', inputValue: 'Nope', problem: 'unknown' };
  const only = setup([group({ responseType: 'sticker', oncePerMember: true, responses: [kept] })]);
  await only.send();
  assert.equal(only.sent.length, 0);
  assert.equal(only.store.updates, 0);
  const mixed = setup([group({ responseType: 'sticker', selectionMode: 'sequential', responses: [kept, { value: '400000000000000001', displayValue: 'WF Reference' }] })]);
  await mixed.send();
  await mixed.send();
  assert.deepEqual(mixed.sent.map(x => (x.value as any).stickers), [['400000000000000001'], ['400000000000000001']]);
});

test('sticker: a refused send gives the turn back and logs one line with Discord\'s code', async () => {
  const g = group({ responseType: 'sticker', oncePerMember: true, responses: [{ value: '400000000000000001', displayValue: 'WF Reference' }] });
  const s = setup([g]);
  for (const code of [10060, 50081, 50600]) {
    await s.send({ failCode: code });
    assert.deepEqual(s.store.file(g.id), { members: [] });
  }
  assert.equal(s.sent.length, 0);
  assert.equal(s.logs.length, 3);
  assert.match(s.logs[0], /^\[ResponseManager\] Failed to reply with the sticker "WF Reference" \(Discord code 10060\)/);
  await s.send();
  assert.equal(s.sent.length, 1);
});

test('sticker: the type shows in the editor\'s line and select, the list and the responses panel', async () => {
  editing({ name: 'Ref', responseType: 'sticker', responses: [{ value: '400000000000000001', displayValue: 'WF Reference' }] });
  const editor = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.match(textOf(editor), /🏷️ Reply with Sticker\n-# Responses: \*\*WF Reference\*\*/);
  const select = JSON.stringify(json(editor)).includes('"value":"sticker"');
  assert.ok(select, 'the response type select offers Sticker');
  assert.equal(find(editor, EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE).style, 3, 'Response is green with a sticker');
  assert.match(textOf(await listPanel.callback(context(LIST_PANEL_ID)) as PanelResponse), /🏷️ Sticker · random/);
  const responses = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.match(responses, /## 🏷️ Stickers\n-# Reply to matching messages with a sticker of this server\. Type its name or its id\./);
  assert.ok(!/variables/i.test(responses), 'no variables hint for a sticker');
});

test('sticker: switching a React group to Sticker looks its answers up; one that is no sticker is kept, blocks Create and is never sent', async () => {
  const { client, calls } = stickerClient();
  updatePanelState(GUILD, USER, { pendingGroup: { name: 'Ref', enabled: true, responseType: 'react', responses: [{ value: '👍', displayValue: '👍' }] } });
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID, null, client), ['sticker'], 'response_type');
  assert.deepEqual(calls, [`guild ${GUILD}`, 'stickers 0']);
  const editor = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.match(textOf(editor), /-# Responses: ⚠️ 1 to fix/);
  assert.deepEqual([find(editor, EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE).style, find(editor, EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE).emoji], [2, WARNING]);
  assert.equal(find(editor, EDITOR_PANEL_ID, BTN.SAVE).disabled, true);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 0);

  const stored = editing({ responseType: 'reply', responses: [{ value: 'WF Reference' }, { value: '👍', displayValue: '👍' }] });
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID, null, client), ['sticker'], 'response_type');
  const switched = getGroup(GUILD, stored.id)!;
  assert.deepEqual(switched.responses, [
    { value: '400000000000000001', displayValue: 'WF Reference', inputValue: 'WF Reference' },
    { value: '', inputValue: '👍', problem: 'unknown' },
  ]);
  const s = setup([{ ...switched, selectionMode: 'sequential' }]);
  await s.send();
  await s.send();
  assert.deepEqual(s.sent.map(x => (x.value as any).stickers), [['400000000000000001'], ['400000000000000001']], 'the kept text is never sent');
});

test('sticker: switching away from Sticker turns every answer back into what was typed, with no warning left', async () => {
  const stored = editing({ responseType: 'sticker', responses: [
    { value: '400000000000000001', displayValue: 'WF Reference', inputValue: 'wf reference' },
    { value: '', inputValue: 'Nope', problem: 'unknown' },
  ] });
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID), ['reply'], 'response_type');
  assert.deepEqual(getGroup(GUILD, stored.id)!.responses, [{ value: 'wf reference', inputValue: 'wf reference' }, { value: 'Nope', inputValue: 'Nope' }]);
  const responses = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.ok(!responses.includes(WARNING), 'no warning sign is left on the reply list');
  assert.match(responses, /Nope/);
});

test('sticker: a new group whose only answers are kept texts shows the warning sign and cannot be created', async () => {
  updatePanelState(GUILD, USER, { pendingGroup: { name: 'Ref', enabled: true, responseType: 'sticker', responses: [{ value: '', inputValue: 'Nope', problem: 'unknown' }] } });
  const editor = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  const response = find(editor, EDITOR_PANEL_ID, BTN.CONFIG_RESPONSE);
  assert.deepEqual([response.style, response.emoji], [2, WARNING]);
  assert.equal(find(editor, EDITOR_PANEL_ID, BTN.SAVE).disabled, true);
  assert.match(textOf(editor), /Create is off until the group has a sticker of this server in Response\./);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 0, 'the last button checks again and creates nothing');
});
