import { buttonsOf, charactersOf, textsOf } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import designPanel from '../panels/design';
import messagesPanel from '../panels/messages';
import { DESIGN_PANEL_ID, MESSAGES_PANEL_ID } from '../panels/constants';
import { buildDesignView } from '../panels/design';
import { buildMessagesView } from '../panels/messagesView';
import { buildEditAllModal, readColor, readImage } from '../utils/designForm';
import { ScheduledGroup, ScheduledMessage, MessageDesign } from '../types/scheduled';
import { contextFor, group, modalOf, panelSize, pressId, putGroups, resetWorld, stored, submit, usePanels } from './world';

usePanels(designPanel, messagesPanel);

const GROUP_ID = 'grp_test_1';

function message(index: number, sentCount: number, content = `Message ${index}`): ScheduledMessage {
  return { id: `msg_${index}`, content, sentCount, lastSentAt: sentCount > 0 ? Date.UTC(2026, 11, 1) : null, createdAt: Date.UTC(2026, 10, 1) + index };
}

function seed(fields: Partial<ScheduledGroup> = {}): void {
  resetWorld();
  putGroups([group(GROUP_ID, {
    name: 'Tips', enabled: false, messages: [message(0, 2), message(1, 3), message(2, 0)], currentIndex: 2, ...fields,
  })]);
}

const designPress = (action: string) => pressId(`panel_${DESIGN_PANEL_ID}_btn_${action}:${GROUP_ID}`);
const designForm = (action: string, fields: Record<string, string>, web = false) =>
  submit(`panel_${DESIGN_PANEL_ID}_modal_${action}:${GROUP_ID}`, fields, { web });
const messagesPress = (action: string, page = 1, view = 'd') => pressId(`panel_${MESSAGES_PANEL_ID}_btn_${action}:${GROUP_ID}:${page}:${view}`);

function inputsOf(modal: any): Array<{ custom_id: string; label: string; value?: string; placeholder?: string; max_length: number }> {
  return modal.components.map((row: any) => row.components[0]);
}

test('Edit All in Message mode holds Title, Prefix and Footer', async () => {
  seed({ design: { messageType: 'message', title: 'Hello', prefix: 'Tip: ', footer: 'Bye' } });
  const modal = modalOf(await designPress('edit_all'));
  assert.equal(modal.custom_id, `panel_${DESIGN_PANEL_ID}_modal_edit_all:${GROUP_ID}`);
  const inputs = inputsOf(modal);
  assert.deepEqual(inputs.map(i => i.custom_id), ['title', 'prefix', 'footer']);
  assert.deepEqual(inputs.map(i => i.value), ['Hello', 'Tip: ', 'Bye']);
});

test('Edit All in Embed mode adds Colour and Image, and shows what was typed that could not be used', async () => {
  seed({ design: { messageType: 'embed', color: 0xff0000, invalid: { color: 'zz', image: 'ftp://x/a.png' } } });
  const modal = modalOf(await designPress('edit_all'));
  const inputs = inputsOf(modal);
  assert.deepEqual(inputs.map(i => i.custom_id), ['title', 'prefix', 'footer', 'color', 'image']);
  assert.equal(inputs[3].value, 'zz');
  assert.equal(inputs[4].value, 'ftp://x/a.png');
  assert.ok(modal.title.length <= 45);
  for (const input of inputs) {
    assert.ok(input.label.length <= 45, input.label);
    assert.ok((input.placeholder ?? '').length <= 100, input.placeholder);
  }
});

test('a sent Edit All stores every valid value and keeps a wrong colour and address as typed', async () => {
  seed({ design: { messageType: 'embed', color: 0xff0000, image: 'https://cdn.example.com/old.png' } });
  const response = await designForm('edit_all', { title: ' Hi ', prefix: '', footer: 'F', color: 'red', image: 'ftp://x/a.png' });
  const design = stored(GROUP_ID).design!;
  assert.equal(design.title, 'Hi');
  assert.equal(design.prefix, undefined);
  assert.equal(design.footer, 'F');
  assert.equal(design.color, 0xff0000);
  assert.equal(design.image, 'https://cdn.example.com/old.png');
  assert.deepEqual(design.invalid, { color: 'red', image: 'ftp://x/a.png' });

  const text = textsOf(response);
  assert.match(text, /Color and Image cannot be used as typed/);
  assert.match(text, /⚠️ `red`/);
  assert.match(text, /In force: #FF0000/);
  assert.match(text, /⚠️ `ftp:\/\/x\/a.png`/);
  assert.match(text, /must start with http:\/\/ or https:\/\//);

  await designForm('edit_all', { title: 'Hi', prefix: '', footer: 'F', color: '#00ff00', image: 'http://cdn.example.com/new.png' });
  const fixed = stored(GROUP_ID).design!;
  assert.equal(fixed.color, 0x00ff00);
  assert.equal(fixed.image, 'http://cdn.example.com/new.png');
  assert.equal(fixed.invalid, undefined);
});

test('a field\'s own form opens through the panel system and keeps a wrong colour too', async () => {
  seed({ design: { messageType: 'embed', color: 0x123456 } });
  const modal = modalOf(await designPress('edit_color'));
  assert.equal(modal.custom_id, `panel_${DESIGN_PANEL_ID}_modal_edit_color:${GROUP_ID}`);
  await designForm('edit_color', { color: 'GGGGGG' });
  assert.equal(stored(GROUP_ID).design!.color, 0x123456);
  assert.equal(stored(GROUP_ID).design!.invalid?.color, 'GGGGGG');
  await designForm('edit_color', { color: '' });
  assert.equal(stored(GROUP_ID).design!.color, undefined);
  assert.equal(stored(GROUP_ID).design!.invalid, undefined);
});

test('a Message mode Edit All leaves colour and image alone, also from the web UI', async () => {
  const design: MessageDesign = { messageType: 'message', color: 0xabcdef, image: 'https://a.example/b.png', invalid: { color: 'q' } };
  seed({ design });
  await designForm('edit_all', { title: 'T', prefix: 'P', footer: '' });
  await designForm('edit_all', { title: 'T', prefix: 'P', footer: '' }, true);
  const after = stored(GROUP_ID).design!;
  assert.equal(after.color, 0xabcdef);
  assert.equal(after.image, 'https://a.example/b.png');
  assert.deepEqual(after.invalid, { color: 'q' });
  assert.equal(after.title, 'T');
});

test('every refusal of a colour and an address, and what is accepted', () => {
  for (const bad of ['red', '12345', '#GGGGGG', '#1234567', 'ff00']) assert.equal(readColor(bad).ok, false, bad);
  assert.deepEqual(readColor('#F53'), { ok: true, value: 0xff5533 });
  assert.deepEqual(readColor('ff5733'), { ok: true, value: 0xff5733 });
  assert.deepEqual(readColor('  '), { ok: true, value: undefined });
  for (const bad of ['example.com/a.png', 'ftp://example.com/a.png', 'javascript:alert(1)', 'file:///c/a.png']) {
    assert.equal(readImage(bad).ok, false, bad);
  }
  assert.equal(readImage('http://example.com/a.png').ok, true);
  assert.equal(readImage('https://example.com/a.png').ok, true);
});

test('Message or Embed is a row of two buttons: the press stores the choice and marks it', async () => {
  seed({ design: { messageType: 'message' } });
  const before = buttonsOf(buildDesignView(contextFor(DESIGN_PANEL_ID), stored(GROUP_ID)));
  const messageButton = before.find(b => b.id === `panel_${DESIGN_PANEL_ID}_btn_type_message:${GROUP_ID}`)!;
  const embedButton = before.find(b => b.id === `panel_${DESIGN_PANEL_ID}_btn_type_embed:${GROUP_ID}`)!;
  assert.equal(messageButton.style, ButtonStyle.Success);
  assert.equal(embedButton.style, ButtonStyle.Secondary);

  const response = await designPress('type_embed');
  assert.equal(stored(GROUP_ID).design!.messageType, 'embed');
  const after = buttonsOf(response);
  assert.equal(after.find(b => b.id === `panel_${DESIGN_PANEL_ID}_btn_type_embed:${GROUP_ID}`)!.style, ButtonStyle.Success);
  assert.equal(after.find(b => b.id === `panel_${DESIGN_PANEL_ID}_btn_type_message:${GROUP_ID}`)!.style, ButtonStyle.Secondary);
  assert.match(textsOf(response), /-# Sent as an embed with a color and an image/);

  const editAll = after.find(b => b.id === `panel_${DESIGN_PANEL_ID}_btn_edit_all:${GROUP_ID}`)!;
  assert.equal(editAll.style, ButtonStyle.Primary);
  assert.equal(editAll.label, 'Edit All');
});

test('Reset Counters asks in the panel, nothing else can be pressed, and Cancel changes nothing', async () => {
  seed();
  const before = structuredClone(stored(GROUP_ID));
  const question = await messagesPress('reset_counters');
  assert.deepEqual(stored(GROUP_ID), before);
  assert.match(textsOf(question), /Reset the counters\?/);
  assert.match(textsOf(question), /`3` messages \(`5` sends in all\)/);
  const buttons = buttonsOf(question);
  const confirm = buttons.find(b => b.id === `panel_${MESSAGES_PANEL_ID}_btn_confirm_reset:${GROUP_ID}:1:d`)!;
  const cancel = buttons.find(b => b.id === `panel_${MESSAGES_PANEL_ID}_btn_cancel_reset:${GROUP_ID}:1:d`)!;
  assert.equal(confirm.style, ButtonStyle.Danger);
  assert.equal(cancel.style, ButtonStyle.Secondary);
  assert.deepEqual(buttons.filter(b => !b.disabled).map(b => b.label), ['Reset Counters', 'Cancel']);

  const compact = buttonsOf(await messagesPress('reset_counters', 1, 'c'));
  assert.deepEqual(compact.filter(b => !b.disabled).map(b => b.label), ['Reset Counters', 'Cancel']);

  const cancelled = await messagesPress('cancel_reset');
  assert.deepEqual(stored(GROUP_ID), before);
  assert.ok(buttonsOf(cancelled).some(b => b.id === `panel_${MESSAGES_PANEL_ID}_btn_reset_counters:${GROUP_ID}:1:d`));
});

test('the red confirm resets every count and the position in order', async () => {
  seed();
  await messagesPress('confirm_reset');
  assert.deepEqual(stored(GROUP_ID).messages.map(m => m.sentCount), [0, 0, 0]);
  assert.ok(stored(GROUP_ID).messages.every(m => m.lastSentAt === null));
  assert.equal(stored(GROUP_ID).currentIndex, 0);
});

const LIMIT_CHARACTERS = 4000;

export function assertFits(response: PanelResponse, what: string): void {
  const characters = charactersOf(response);
  const size = panelSize(response);
  assert.ok(size.own <= 36, `${what}: ${size.own} components of its own`);
  assert.ok(size.shown <= 40 && !size.tooLarge, `${what}: ${size.shown} components with the Return row`);
  assert.ok(characters <= LIMIT_CHARACTERS, `${what}: ${characters} characters`);
}

function manyMessages(): ScheduledMessage[] {
  return Array.from({ length: 100 }, (_, i) => ({
    ...message(i, 999999, `:wave: ${'x'.repeat(1990)}`), id: `msg_${'z'.repeat(9)}_${String(i).padStart(5, '0')}`,
    forceNext: i === 0, queuePosition: i, image: 'https://a.example/b.png',
    refused: { reason: `Discord refused this message: ${'r'.repeat(300)}`, at: 1 },
    invalid: { content: 'y'.repeat(2000), image: `ftp://${'i'.repeat(490)}`, sentCount: 'many' },
  }));
}

test('the largest Design panel and the largest Messages panels fit Discord with room for the Return row', async () => {
  const long = (n: number) => 'x'.repeat(n);
  seed({
    name: long(50),
    design: { messageType: 'embed', title: long(500), prefix: long(100), footer: long(500), color: 1, image: `https://${long(480)}`, invalid: { color: long(7), image: `ftp://${long(490)}` } },
  });
  assertFits(buildDesignView(contextFor(DESIGN_PANEL_ID), stored(GROUP_ID)), 'design');

  seed({ name: long(50), messages: manyMessages(), lastError: { reason: long(500), at: 1 }, invalid: { newContent: long(2000), newImage: 'nope', bulk: long(4000) } });
  for (const view of ['d', 'c'] as const) {
    assertFits(buildMessagesView(contextFor(MESSAGES_PANEL_ID), stored(GROUP_ID), { page: 1, view }, { notice: long(200) }), `messages ${view}`);
    assertFits(await messagesPress('reset_counters', 2, view), `messages ${view}, reset question`);
  }
});

test('the Edit All form fits its own limits at the longest values', () => {
  const modal = buildEditAllModal(`panel_${DESIGN_PANEL_ID}_modal_edit_all:grp_${'z'.repeat(9)}_zzzzz`, {
    messageType: 'embed', title: 'x'.repeat(600), prefix: 'x'.repeat(200), footer: 'x'.repeat(600), invalid: { color: 'x'.repeat(20), image: 'x'.repeat(900) },
  }).toJSON() as any;
  for (const input of inputsOf(modal)) assert.ok((input.value ?? '').length <= input.max_length, input.custom_id);
  assert.ok(modal.custom_id.length <= 100);
});
