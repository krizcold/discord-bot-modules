import { buttonsOf, textsOf, GUILD, USER } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle, Collection } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { parseModalCustomId } from '@internal/utils/panel/panelCustomIds';
import { sendNow } from '../manager/scheduler';
import listPanel from '../panels/list';
import editorPanel from '../panels/editor';
import messagesPanel from '../panels/messages';
import schedulePanel from '../panels/schedule';
import designPanel, { buildDesignView } from '../panels/design';
import bulkPanel, { buildBulkView } from '../panels/bulkEdit';
import { buildEditorView } from '../panels/editorView';
import { buildMessagesView } from '../panels/messagesView';
import { BULK_EDIT_PANEL_ID, DESIGN_PANEL_ID, EDITOR_PANEL_ID, LIST_PANEL_ID, MESSAGES_PANEL_ID, SCHEDULE_PANEL_ID, STATUS_ICONS } from '../panels/constants';
import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import { assertFits } from './panels.test';
import { CHANNEL, contextFor, group, modalOf, press, pressId, putGroups, resetWorld, stopTimers, stored, storedGroups, submit, usePanels, world } from './world';

usePanels(listPanel, editorPanel, messagesPanel, schedulePanel, designPanel, bulkPanel);

const OPEN_ROLE = '400000000000000001';
const CLOSED_ROLE = '400000000000000002';

function withRoles(): void {
  world.guild.roles = {
    cache: new Collection<string, any>([
      [OPEN_ROLE, { id: OPEN_ROLE, name: 'Helpers', mentionable: true }],
      [CLOSED_ROLE, { id: CLOSED_ROLE, name: 'Mods', mentionable: false }],
    ]),
  };
}

function withoutMentionRight(): void {
  world.channels.get(CHANNEL)!.person.remove('MentionEveryone');
}

const TEXT = `@everyone and <@&${OPEN_ROLE}> and <@&${CLOSED_ROLE}> and <@${USER}>`;

async function lastSendMentions(id: string): Promise<any> {
  const result = await sendNow(world.client, GUILD, id);
  assert.equal(result.sent, true, result.sent ? '' : result.detail);
  const posted = world.channels.get(CHANNEL)!.posted;
  return posted[posted.length - 1].allowedMentions;
}

function oneMessageGroup(id: string, message: Partial<ScheduledMessage> = {}, fields: Partial<ScheduledGroup> = {}): ScheduledGroup {
  return group(id, { messages: [{ id: `msg_${id}`, content: TEXT, sentCount: 0, lastSentAt: null, createdAt: 1, ...message }], ...fields });
}

test('Add Message by a person with Mention Everyone notifies everyone and every role; without it, users and mentionable roles only', async () => {
  resetWorld();
  withRoles();
  putGroups([group('grp_m_1', { messages: [] }), group('grp_m_2', { messages: [] })]);
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:grp_m_1:1:d`, { content: TEXT, image: '' });
  assert.equal(stored('grp_m_1').messages[0].mentionRight, true);
  assert.deepEqual(await lastSendMentions('grp_m_1'), { parse: ['users', 'everyone'], roles: [OPEN_ROLE, CLOSED_ROLE] });

  withoutMentionRight();
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:grp_m_2:1:d`, { content: TEXT, image: '' });
  assert.equal(stored('grp_m_2').messages[0].mentionRight, undefined);
  assert.deepEqual(await lastSendMentions('grp_m_2'), { parse: ['users'], roles: [OPEN_ROLE] });
  stopTimers();
});

test('a stored text from before has no mark and counts as saved without the right; Edit Message by a person with it clears that', async () => {
  resetWorld();
  withRoles();
  putGroups([oneMessageGroup('grp_m_3')]);
  assert.deepEqual(await lastSendMentions('grp_m_3'), { parse: ['users'], roles: [OPEN_ROLE] });

  const detailed = textsOf(buildMessagesView(contextFor('x'), stored('grp_m_3'), { page: 1, view: 'd' }));
  assert.match(detailed, /-# ℹ️ posts without notifying `@everyone` and `@Mods`: saved by someone without the Mention Everyone permission/);
  const compact = textsOf(buildMessagesView(contextFor('x'), stored('grp_m_3'), { page: 1, view: 'c' }));
  assert.match(compact, /-# ℹ️ `01` posts without notifying @everyone and @Mods: saved by someone without/);
  assert.ok(!compact.includes(STATUS_ICONS.WARNING), 'the notice is information, never a warning');

  await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:grp_m_3:msg_grp_m_3:1:d`, { content: TEXT, image: '', sent_count: '1' });
  assert.equal(stored('grp_m_3').messages[0].mentionRight, true);
  assert.doesNotMatch(textsOf(buildMessagesView(contextFor('x'), stored('grp_m_3'), { page: 1, view: 'd' })), /posts without notifying/);
  assert.deepEqual(await lastSendMentions('grp_m_3'), { parse: ['users', 'everyone'], roles: [OPEN_ROLE, CLOSED_ROLE] });
});

test('Bulk Edit keeps the mark of an entry whose text did not change and gives a new or changed one the saver\'s', async () => {
  resetWorld();
  withRoles();
  putGroups([group('grp_m_4', { messages: [
    { id: 'msg_a', content: '@everyone one', sentCount: 0, lastSentAt: null, createdAt: 1, mentionRight: true },
    { id: 'msg_b', content: '@everyone two', sentCount: 0, lastSentAt: null, createdAt: 2, mentionRight: true },
  ] })]);
  withoutMentionRight();
  const form = modalOf(await pressId(`panel_${BULK_EDIT_PANEL_ID}_btn_bulk_form:grp_m_4:l`));
  await submit(form.custom_id, { data_json: JSON.stringify([
    { id: 'msg_a', content: '@everyone one' },
    { id: 'msg_b', content: '@everyone two, changed' },
    { content: '@everyone three' },
  ]) });
  assert.deepEqual(stored('grp_m_4').messages.map(m => m.mentionRight), [true, undefined, undefined]);
  assert.deepEqual((await lastSendMentions('grp_m_4')).parse, ['users', 'everyone']);
  assert.deepEqual((await lastSendMentions('grp_m_4')).parse, ['users']);
});

test('in the web UI the operator saves with the right, a request from another machine and a member without it do not', async () => {
  resetWorld();
  withoutMentionRight();
  putGroups([group('grp_m_5', { messages: [] })]);
  const modal = `panel_${MESSAGES_PANEL_ID}_modal_add_message:grp_m_5:1:d`;
  await submit(modal, { content: '@here owner' }, { web: true });
  await submit(modal, { content: '@here member' }, { web: true, userId: USER });
  const fromRequest = { ...contextFor(MESSAGES_PANEL_ID, { web: true, fields: { content: '@here request' } }), fromRequest: true };
  await messagesPanel.handleModal!(fromRequest, parseModalCustomId(modal)!.modalId);
  assert.deepEqual(stored('grp_m_5').messages.map(m => [m.content, m.mentionRight]), [['@here owner', true], ['@here member', undefined], ['@here request', undefined]]);
});

test('a design text saved without the right holds back @everyone in a message saved with it, and both panels say why', async () => {
  resetWorld();
  withRoles();
  putGroups([oneMessageGroup('grp_m_6', { content: '@everyone news', mentionRight: true }, { design: { messageType: 'embed' } })]);
  withoutMentionRight();
  await submit(`panel_${DESIGN_PANEL_ID}_modal_edit_footer:grp_m_6`, { footer: `Ping @everyone and <@&${CLOSED_ROLE}>` });
  assert.equal(stored('grp_m_6').design?.mentionRight, undefined);
  assert.deepEqual(await lastSendMentions('grp_m_6'), { parse: ['users'], roles: [] });

  const design = textsOf(buildDesignView(contextFor('x'), stored('grp_m_6')));
  assert.match(design, /\*\*Footer\*\* · [^\n]+\n-# ℹ️ posts without notifying `@everyone` and `@Mods`: saved by someone without the Mention Everyone permission/);
  const messages = textsOf(buildMessagesView(contextFor('x'), stored('grp_m_6'), { page: 1, view: 'd' }));
  assert.match(messages, /-# ℹ️ No message notifies `@everyone` and `@Mods`: the design's footer was saved by someone without the Mention Everyone permission\./);
  assert.doesNotMatch(messages, /posts without notifying/, 'the message itself was saved with the right');

  world.channels.get(CHANNEL)!.person.add('MentionEveryone');
  await submit(`panel_${DESIGN_PANEL_ID}_modal_edit_all:grp_m_6`, { title: '', prefix: '', footer: `Ping @everyone and <@&${CLOSED_ROLE}>`, color: '', image: '' });
  assert.deepEqual(stored('grp_m_6').design?.mentionRight, { title: true, prefix: true, footer: true });
  assert.deepEqual(await lastSendMentions('grp_m_6'), { parse: ['users', 'everyone'], roles: [CLOSED_ROLE] });
  assert.doesNotMatch(textsOf(buildDesignView(contextFor('x'), stored('grp_m_6'))), /posts without notifying/);
});

test('a design form whose saver is fetched over the network keeps a design change another admin saved meanwhile', async () => {
  resetWorld();
  putGroups([group('grp_m_7', { design: { messageType: 'message' } })]);
  const absent = '300000000000000077';
  world.guild.members.fetch = async (id: string) => {
    await pressId(`panel_${DESIGN_PANEL_ID}_btn_type_embed:grp_m_7`);
    await submit(`panel_${DESIGN_PANEL_ID}_modal_edit_footer:grp_m_7`, { footer: 'Second admin' });
    return { id };
  };
  await submit(`panel_${DESIGN_PANEL_ID}_modal_edit_title:grp_m_7`, { title: 'First admin' }, { web: true, userId: absent });
  const design = stored('grp_m_7').design!;
  assert.equal(design.title, 'First admin');
  assert.equal(design.footer, 'Second admin');
  assert.equal(design.messageType, 'embed');
});

function part(response: PanelResponse, label: string): { style: number; emoji?: string } {
  const button = buttonsOf(response).find(b => b.label === label);
  assert.ok(button, label);
  return { style: button.style, emoji: button.emoji };
}

const GREY = ButtonStyle.Secondary;
const GREEN = ButtonStyle.Success;

test('Schedule, Messages and Design start grey on a new draft, turn green when filled and carry the warning sign when something is wrong', async () => {
  resetWorld();
  const view = await press(await listPanel.callback(contextFor(LIST_PANEL_ID)), 'New Group');
  const id = storedGroups()[0].id;
  assert.deepEqual(part(view, 'Schedule'), { style: GREY, emoji: STATUS_ICONS.SCHEDULE });
  assert.deepEqual(part(view, 'Messages'), { style: GREY, emoji: STATUS_ICONS.WARNING }, 'a draft needs a message');
  assert.deepEqual(part(view, 'Design'), { style: GREY, emoji: STATUS_ICONS.DESIGN });
  assert.deepEqual(part(view, 'Pin: OFF'), { style: GREY, emoji: STATUS_ICONS.PIN });

  const editor = () => buildEditorView(contextFor('x'), stored(id));
  await submit(`panel_${SCHEDULE_PANEL_ID}_modal_edit_time:${id}`, { time: '10:30' });
  assert.deepEqual(part(editor(), 'Schedule'), { style: GREEN, emoji: STATUS_ICONS.SCHEDULE });
  await submit(`panel_${SCHEDULE_PANEL_ID}_modal_edit_time:${id}`, { time: '25:99' });
  assert.deepEqual(part(editor(), 'Schedule'), { style: GREEN, emoji: STATUS_ICONS.WARNING });

  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:${id}:1:d`, { content: 'Hello', image: '' });
  assert.deepEqual(part(editor(), 'Messages'), { style: GREEN, emoji: STATUS_ICONS.MESSAGES });

  await submit(`panel_${DESIGN_PANEL_ID}_modal_edit_title:${id}`, { title: 'T'.repeat(500) });
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:${id}:${stored(id).messages[0].id}:1:d`, { content: 'x'.repeat(1990), image: '', sent_count: '0' });
  assert.deepEqual(part(editor(), 'Design'), { style: GREEN, emoji: STATUS_ICONS.DESIGN });
  assert.deepEqual(part(editor(), 'Messages'), { style: GREY, emoji: STATUS_ICONS.WARNING }, 'a message that cannot be sent');

  await pressId(`panel_${DESIGN_PANEL_ID}_btn_type_embed:${id}`);
  await submit(`panel_${DESIGN_PANEL_ID}_modal_edit_color:${id}`, { color: 'not a colour' });
  assert.deepEqual(part(editor(), 'Design'), { style: GREEN, emoji: STATUS_ICONS.WARNING });

  await press(editor(), 'Pin: OFF');
  assert.deepEqual(part(editor(), 'Pin: ON'), { style: GREEN, emoji: STATUS_ICONS.PIN });
});

test('a live group\'s Schedule is green; no button of the editor is blue', () => {
  resetWorld();
  putGroups([group('grp_c_1')]);
  const view = buildEditorView(contextFor('x'), stored('grp_c_1'));
  assert.deepEqual(part(view, 'Schedule'), { style: GREEN, emoji: STATUS_ICONS.SCHEDULE });
  assert.deepEqual(part(view, 'Messages'), { style: GREEN, emoji: STATUS_ICONS.MESSAGES });
  assert.deepEqual(part(view, 'Design'), { style: GREY, emoji: STATUS_ICONS.DESIGN });
  assert.ok(!buttonsOf(view).some(b => b.style === ButtonStyle.Primary));
  putGroups([group('grp_c_1', { invalid: { time: 'soon' } })]);
  assert.deepEqual(part(buildEditorView(contextFor('x'), stored('grp_c_1')), 'Schedule'), { style: GREEN, emoji: STATUS_ICONS.WARNING });
});

test('Bulk Edit with a kept text shows one list, one warning sign and no line that explains the entries', async () => {
  resetWorld();
  putGroups([group('grp_c_2')]);
  const form = modalOf(await pressId(`panel_${BULK_EDIT_PANEL_ID}_btn_bulk_form:grp_c_2:l`));
  assert.equal(form.components[0].description, undefined, 'the form does not explain the shape either');
  const view = await submit(form.custom_id, { data_json: '[{' });
  const text = textsOf(view);
  assert.match(text, /Nothing was saved/);
  assert.equal(text.split('```').length - 1, 2, 'one code block');
  assert.equal(text.split(STATUS_ICONS.WARNING).length - 1, 1, 'one warning sign');
  assert.match(text, /⚠️ \*\*Not saved:\*\* \S/);
  assert.match(text, /```json\n\[\{\n```/);
  assert.doesNotMatch(text, /Current list|"sentCount" \}|may be left out/);
  assert.match(text, /-# Edit opens with this text; Discard drops it\./);

  const discarded = textsOf(await press(view, 'Discard'));
  assert.match(discarded, /\*\*Current list:\*\*\n```json/);
  assert.equal(discarded.split('\n')[1], '-# `3` messages', 'the header is the title and the count');
});

test('the compact line gives how often a message was sent, without a date', () => {
  resetWorld();
  putGroups([group('grp_c_3')]);
  const text = textsOf(buildMessagesView(contextFor('x'), stored('grp_c_3'), { page: 1, view: 'c' }));
  assert.match(text, /`02` Message 1 ✓ 1x$/m);
  assert.match(text, /`03` Message 2 ✓ 2x$/m);
  assert.doesNotMatch(text, /`01` Message 0[^\n]*✓/);
});

test('the largest panels with a mention notice on every text stay inside 36 components and 4000 characters', () => {
  resetWorld(60);
  withRoles();
  const longRole = (i: number) => `<@&4000000000000001${String(i).padStart(2, '0')}>`;
  const mentions = `@everyone @here ${[0, 1, 2, 3, 4, 5].map(longRole).join(' ')}`;
  for (let i = 0; i < 6; i++) world.guild.roles.cache.set(`4000000000000001${String(i).padStart(2, '0')}`, { name: 'r'.repeat(100), mentionable: false });
  const messages: ScheduledMessage[] = Array.from({ length: 100 }, (_, i) => ({
    id: `msg_${'z'.repeat(9)}_${String(i).padStart(5, '0')}`, content: `${mentions} ${'x'.repeat(1700)}`, sentCount: 999999, lastSentAt: 1, createdAt: 1,
    image: `https://${'x'.repeat(480)}`, refused: { reason: 'r'.repeat(300), at: 1 }, invalid: { content: 'y'.repeat(2000), image: 'nope', sentCount: 'q' },
  }));
  const design = { messageType: 'embed' as const, title: `${mentions} ${'t'.repeat(300)}`, prefix: mentions.slice(0, 100), footer: `${mentions} ${'f'.repeat(300)}`, invalid: { color: 'x'.repeat(7), image: 'x'.repeat(500) } };
  putGroups([group(`grp_${'z'.repeat(9)}_00001`, { name: `:wave: ${'n'.repeat(44)}`, messages, design, invalid: { bulk: `[${'b'.repeat(3998)}]`, newContent: 'c'.repeat(2000) } })]);
  const g = storedGroups()[0];
  const saved = { ...g, messages: g.messages.map(m => ({ ...m, mentionRight: true as const })) };
  const sendable = { ...g, messages: g.messages.map(m => ({ ...m, refused: undefined })) };
  for (const [what, shape] of [['unmarked', g], ['messages marked, design not', saved], ['every message can be sent', sendable]] as const) {
    for (const view of ['d', 'c'] as const) {
      for (const page of [1, 20]) {
        const response = buildMessagesView(contextFor('x'), shape, { page, view }, { notice: 'n'.repeat(200) });
        if (view === 'd') assert.match(textsOf(response), /posts without notifying|No message notifies/, what);
        assertFits(response, `messages ${view} ${page}, ${what}`);
      }
    }
  }
  assertFits(buildDesignView(contextFor('x'), g), 'design');
  assertFits(buildEditorView(contextFor('x'), g, { notice: 'n'.repeat(300) }), 'editor');
  assertFits(buildBulkView(contextFor('x'), g, 'm99c', 'n'.repeat(400)), 'bulk');
});

test('no panel of the module draws a button blue except Edit in Bulk Edit and Edit All in Design', async () => {
  resetWorld();
  putGroups([group('grp_c_4'), group('grp_c_5')]);
  const g = stored('grp_c_4');
  const blue = (response: PanelResponse) => buttonsOf(response).filter(b => b.style === ButtonStyle.Primary).map(b => b.label);
  assert.deepEqual(blue(await pressId(`panel_${LIST_PANEL_ID}_btn_bulk_all:1`)), []);
  assert.deepEqual(blue(await listPanel.callback(contextFor(LIST_PANEL_ID))), []);
  assert.deepEqual(blue(buildEditorView(contextFor('x'), g)), []);
  assert.deepEqual(blue(buildMessagesView(contextFor('x'), g, { page: 1, view: 'd' })), []);
  assert.deepEqual(blue(buildBulkView(contextFor('x'), g, 'l')), ['Edit']);
  assert.deepEqual(blue(buildDesignView(contextFor('x'), g)), ['Edit All']);
  assert.deepEqual(blue(await pressId(`panel_${EDITOR_PANEL_ID}_btn_open:grp_gone_1`)), []);
});
