import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { PanelResponse } from '@bot/types/panelTypes';
import { GUILD, USER, context, files, formOf, formSent, press } from './panelFakes';
import { BTN, EDITOR_PANEL_ID, LIST_PANEL_ID, MODAL, RESPONSE_CONFIG_PANEL_ID } from '../panels/constants';
import { clearPanelState } from '../utils/pageState';
import { getAllGroups } from '../utils/storage';
import { resolveSticker, stickerLine } from '../utils/stickers';
import { carriedResponses, emojiLine } from '../utils/typedResponses';
import editorPanel from '../panels/editor';
import listPanel from '../panels/list';
import responseConfigPanel from '../panels/responseConfig';

const LONG = 'A long reply that says many things. '.repeat(17).trim();

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

test('carried: a long reply keeps every character through React and back to Reply', async () => {
  assert.ok(LONG.length > 600);
  const asEmoji = await carriedResponses(undefined, GUILD, null, 'reply', 'react', [{ value: LONG }]);
  assert.equal(asEmoji?.[0].problem, 'notEmoji');
  assert.equal(asEmoji?.[0].value, '', 'never used as a reaction');
  const back = await carriedResponses(undefined, GUILD, null, 'react', 'reply', asEmoji!);
  assert.equal(back?.[0].value, LONG);
});

test('carried: a long reply keeps every character through Sticker and back, read or unread', async () => {
  const unread = await carriedResponses(undefined, GUILD, null, 'respond', 'sticker', [{ value: LONG }]);
  assert.equal(unread?.[0].problem, 'unread');
  const back = await carriedResponses(undefined, GUILD, null, 'sticker', 'respond', unread!);
  assert.equal(back?.[0].value, LONG);

  const read = resolveSticker(LONG, [{ id: '400000000000000009', name: 'Party', available: true }]);
  assert.equal(read.problem, 'unknown');
  assert.equal(read.inputValue, LONG);
});

test('carried: the list shows a long kept text cut, on one line', () => {
  for (const line of [emojiLine({ value: '', inputValue: LONG, problem: 'notEmoji' }), stickerLine({ value: '', inputValue: LONG, problem: 'unknown' })]) {
    assert.ok(line.length < 260, `the line has ${line.length} characters`);
    assert.match(line, /A long reply that says many things\./);
    assert.match(line, /\.\.\."/);
  }
});

test('carried: a pop-up opened in a new group and sent after Create is saved into the created group', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleModal!(context(EDITOR_PANEL_ID, formSent({ name: 'Made' })), formOf(MODAL.GROUP_NAME));
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID), ['reply'], 'response_type');
  const rc = (interaction: unknown = null) => context(RESPONSE_CONFIG_PANEL_ID, interaction);
  const first = press();
  await responseConfigPanel.handleButton!(rc(first.interaction), BTN.ADD_RESPONSE);
  const idOf = (form: any) => String(form.custom_id).replace(`panel_${RESPONSE_CONFIG_PANEL_ID}_modal_`, '');
  await responseConfigPanel.handleModal!(rc(formSent({ response: 'one' })), idOf(first.shown[0]));

  const beforeCreate = press();
  await responseConfigPanel.handleButton!(rc(beforeCreate.interaction), BTN.ADD_RESPONSE);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 1);

  const answer = await responseConfigPanel.handleModal!(rc(formSent({ response: 'two' })), idOf(beforeCreate.shown[0])) as PanelResponse;
  assert.equal(answer.notification?.type === 'warning', false, 'no warning about another group');
  assert.deepEqual(getAllGroups(GUILD)[0].responses.map(r => r.value), ['one', 'two']);
});
