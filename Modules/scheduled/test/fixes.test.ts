import { buttonsOf, jsonOf, textsOf, walk, GUILD } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { parseButtonCustomId, parseModalCustomId } from '@internal/utils/panel/panelCustomIds';
import { sendNow } from '../manager/scheduler';
import { selectNextMessage } from '../manager/selection';
import listPanel, { buildListView } from '../panels/list';
import editorPanel from '../panels/editor';
import messagesPanel from '../panels/messages';
import schedulePanel, { buildScheduleView } from '../panels/schedule';
import designPanel, { buildDesignView } from '../panels/design';
import bulkPanel, { BULK_TEXT, buildBulkView } from '../panels/bulkEdit';
import { buildEditorView } from '../panels/editorView';
import { buildMessagesView } from '../panels/messagesView';
import { BULK_EDIT_PANEL_ID, EDITOR_PANEL_ID, LIST_PANEL_ID, MESSAGES_PANEL_ID } from '../panels/constants';
import { createDraft, getMaxMessagesPerGroup, replaceMessages } from '../utils/storage';
import { BULK_NOW_VALID, BULK_STALE, BULK_UNKNOWN_BASE, bulkReason } from '../utils/typed';
import { messagesVersion } from '../utils/checks';
import { ScheduledMessage } from '../types/scheduled';
import { assertFits } from './panels.test';
import { CHANNEL, contextFor, group, modalOf, panelSize, press, pressId, putGroups, resetWorld, stored, submit, usePanels, world } from './world';

usePanels(listPanel, editorPanel, messagesPanel, schedulePanel, designPanel, bulkPanel);

/** The last button of the panel's last action row. */
function lastButton(response: PanelResponse): { label: string; style: number } | undefined {
  const rows: any[] = [];
  walk(jsonOf(response), node => {
    if (node.type === 1 && Array.isArray(node.components)) rows.push(node);
  });
  const last = rows[rows.length - 1]?.components;
  const button = last?.[last.length - 1];
  return button?.type === 2 ? { label: button.label, style: button.style } : undefined;
}

test('Back is the last button of the last row, grey, on every panel of the module', async () => {
  resetWorld(30);
  putGroups([
    group('grp_b_1', { draft: true, invalid: { bulk: '[' } }),
    group('grp_b_2', { selectionMode: 'random', design: { messageType: 'embed', invalid: { color: 'q' } } }),
    group('grp_b_3', { messages: [] }),
  ]);
  const draft = stored('grp_b_1');
  const live = stored('grp_b_2');
  const empty = stored('grp_b_3');
  const cases: Array<[string, PanelResponse]> = [
    ['bulk picker', await pressId(`panel_${LIST_PANEL_ID}_btn_bulk_all:1`)],
    ['editor, draft', buildEditorView(contextFor('x'), draft)],
    ['editor, live', buildEditorView(contextFor('x'), live)],
    ['editor, draft, web UI', buildEditorView(contextFor('x', { web: true }), draft, { channelPage: 2 })],
    ['messages, detailed', buildMessagesView(contextFor('x'), live, { page: 1, view: 'd' })],
    ['messages, compact', buildMessagesView(contextFor('x'), live, { page: 1, view: 'c' })],
    ['messages, empty', buildMessagesView(contextFor('x'), empty, { page: 1, view: 'd' })],
    ['design, message', buildDesignView(contextFor('x'), draft)],
    ['design, embed', buildDesignView(contextFor('x'), live)],
    ['bulk', buildBulkView(contextFor('x'), live, 'l')],
    ['bulk, kept text', buildBulkView(contextFor('x'), draft, 'm1d')],
    ['bulk, empty', buildBulkView(contextFor('x'), empty, 'l')],
  ];
  for (const type of ['hourly', 'daily', 'weekly', 'monthly', 'custom'] as const) {
    cases.push([`schedule, ${type}`, buildScheduleView(contextFor('x'), { ...live, schedule: { ...live.schedule, type } })]);
  }
  for (const [what, response] of cases) {
    assert.deepEqual(lastButton(response), { label: 'Back', style: ButtonStyle.Secondary }, what);
    assert.ok(panelSize(response).own <= 36, what);
  }
});

test('Bulk Edit with a kept text that gives the longest reasons stays inside 4000 characters, and Discard can be pressed', async () => {
  resetWorld();
  const longId = 'i'.repeat(170);
  const entries = Array.from({ length: 19 }, (_, i) => `{"id":"${longId}","content":"${'c'.repeat(8)}${i}"}`);
  const kept = `[${entries.join(',')}]`;
  assert.ok(kept.length <= 4000, `${kept.length}`);
  const messages: ScheduledMessage[] = Array.from({ length: 100 }, (_, i) => ({
    id: `msg_${'z'.repeat(9)}_${String(i).padStart(5, '0')}`, content: `:wave: ${'x'.repeat(1990)}`, sentCount: 999999, lastSentAt: 1, createdAt: 1, image: `https://${'x'.repeat(480)}`,
  }));
  putGroups([group('grp_l_1', { name: `:wave: ${'n'.repeat(44)}`, messages, invalid: { bulk: kept, bulkVersion: 'stale' } })]);
  const reasons = bulkReason(stored('grp_l_1'), kept, getMaxMessagesPerGroup(GUILD)).split('\n');
  assert.ok(reasons.length >= 18 && reasons[0] === BULK_STALE, `${reasons.length} reasons`);
  assert.ok(reasons.slice(1).every(r => r.length > 170));

  const view = buildBulkView(contextFor(BULK_EDIT_PANEL_ID), stored('grp_l_1'), 'm20c', BULK_TEXT.uploadRefused('r'.repeat(3000)));
  assertFits(view, 'bulk, kept text with the longest reasons');
  assert.match(textsOf(view), /\.\.\. and \d+ more\./);
  assert.ok(buttonsOf(view).some(b => b.label === 'Discard' && !b.disabled));
});

/** A context whose interaction can send a download and hand an uploaded file, as Discord does. */
function fileContext(upload?: string): { context: PanelContext; downloads: string[] } {
  const downloads: string[] = [];
  const ctx = contextFor(BULK_EDIT_PANEL_ID, { fields: {} });
  const interaction = ctx.interaction as any;
  interaction.deferUpdate = async () => undefined;
  interaction.followUp = async (options: any) => { downloads.push(Buffer.from(options.files[0].attachment).toString('utf-8')); };
  interaction.fields.getUploadedFiles = () => (upload === undefined ? undefined : { size: 1, first: () => ({ content: upload }) });
  return { context: ctx, downloads };
}

test('a saved Upload drops a kept Bulk Edit text', async () => {
  resetWorld();
  putGroups([group('grp_v_1')]);
  const opened = await pressId(`panel_${BULK_EDIT_PANEL_ID}_btn_bulk_form:grp_v_1:l`);
  const refused = await submit(modalOf(opened).custom_id, { data_json: 'not json' });
  assert.equal(stored('grp_v_1').invalid?.bulk, 'not json');

  const { context, downloads } = fileContext();
  const download = buttonsOf(refused).find(b => b.label === 'Download')!.id;
  const afterDownload = (await bulkPanel.handleButton!(context, parseButtonCustomId(download)!.buttonId))!;
  const file = JSON.parse(downloads[0]);
  file[0].content = 'Uploaded text';
  const upload = modalOf(await pressId(buttonsOf(afterDownload).find(b => b.label === 'Upload')!.id)).custom_id;
  const saved = await bulkPanel.handleModal!(fileContext(JSON.stringify(file)).context, parseModalCustomId(upload)!.modalId);
  assert.match(textsOf(saved), /Saved: `3` messages/);
  assert.equal(stored('grp_v_1').messages[0].content, 'Uploaded text');
  assert.equal(stored('grp_v_1').invalid, undefined);
  assert.doesNotMatch(textsOf(saved), /Not saved/);
});

test('a kept Bulk Edit text that would be accepted now is not said to be over a changed list', () => {
  resetWorld();
  const text = JSON.stringify([{ content: 'Fits now' }]);
  putGroups([group('grp_w_1', { invalid: { bulk: text } })]);
  const noBase = bulkReason(stored('grp_w_1'), text, 100);
  assert.equal(noBase, BULK_UNKNOWN_BASE);
  assert.doesNotMatch(noBase, /changed after/);

  putGroups([group('grp_w_1', { invalid: { bulk: text } })]);
  const sameBase = { ...stored('grp_w_1'), invalid: { bulk: text, bulkVersion: messagesVersion(stored('grp_w_1')) } };
  assert.equal(bulkReason(sameBase, text, 100), BULK_NOW_VALID);
  assert.equal(bulkReason({ ...sameBase, invalid: { bulk: text, bulkVersion: 'other' } }, text, 100), BULK_STALE);
});

test('a press on a panel drawn before ids named their group says the panel is old; a deleted group says it is gone', async () => {
  resetWorld();
  putGroups([group('grp_o_1')]);
  const old = await pressId(`panel_${EDITOR_PANEL_ID}_btn_edit_schedule`);
  assert.match(textsOf(old), /older version of the module/);
  assert.doesNotMatch(textsOf(old), /no longer exists/);
  assert.ok(buttonsOf(old).some(b => b.label === 'Open the list'));

  const gone = await pressId(`panel_${EDITOR_PANEL_ID}_btn_edit_schedule:grp_gone_1`);
  assert.match(textsOf(gone), /This group no longer exists/);
  assert.ok(buttonsOf(gone).some(b => b.label === 'Open the list'));
});

test('the ID footer tells apart two groups made at the same moment', () => {
  resetWorld();
  const a = createDraft(GUILD)!;
  const b = createDraft(GUILD)!;
  const idOf = (response: PanelResponse) => /-# ID: `([^`]+)`/.exec(textsOf(response))?.[1];
  const shownA = idOf(buildEditorView(contextFor('x'), a));
  const shownB = idOf(buildEditorView(contextFor('x'), b));
  assert.ok(shownA && shownB);
  assert.notEqual(shownA, shownB);
});

test('a group\'s last error is plain text, so a channel mention in it is drawn', () => {
  resetWorld();
  const reason = `I may not post in <#${CHANNEL}>: I need View Channel and Send Messages there.`;
  putGroups([group('grp_x_1', { lastError: { reason, at: 1_700_000_000_000 } })]);
  for (const [what, text] of [
    ['editor', textsOf(buildEditorView(contextFor('x'), stored('grp_x_1')))],
    ['list', textsOf(buildListView(contextFor(LIST_PANEL_ID), 1))],
  ]) {
    assert.ok(text.includes(reason), what);
    assert.ok(!text.includes(`\`${reason}`), `${what}: the error is in code format`);
    assert.ok(text.includes('<t:1700000000:R>'), what);
  }
});

test('the compact view gives the reason of each marked message on the page, by its number', () => {
  resetWorld();
  putGroups([group('grp_y_1')]);
  const g = stored('grp_y_1');
  g.messages[1].refused = { reason: 'Discord refused this message: Invalid Form Body', at: 1 };
  g.design = { messageType: 'message', title: 't'.repeat(1995) };
  putGroups([g]);
  const text = textsOf(buildMessagesView(contextFor('x'), stored('grp_y_1'), { page: 1, view: 'c' }));
  assert.match(text, /-# ⚠️ `02` Discord refused it: Discord refused this message: Invalid Form Body/);
  assert.match(text, /-# ⚠️ `01` It cannot be sent: The message is \d+ characters/);
  assert.match(text, /-# ⚠️ `03` It cannot be sent/);
});

test('Edit Message says that an empty text deletes the message, also while a text problem is kept', async () => {
  resetWorld();
  putGroups([group('grp_z_1')]);
  const g = stored('grp_z_1');
  g.messages[0].invalid = { content: 'x'.repeat(2000) };
  g.design = { messageType: 'message', title: 'A title' };
  putGroups([g]);
  const form = modalOf(await pressId(`panel_${MESSAGES_PANEL_ID}_btn_edit_msg:grp_z_1:msg_grp_z_1_0:1:d`));
  const content = form.components.find((part: any) => part.component?.custom_id === 'content');
  assert.match(content.description, /^Empty deletes the message\. Not used: The message is 2008 characters/);
  assert.ok(content.description.length <= 100);
});

test('a send recorded after a Bulk Edit reordered the list moves on from where the sent message is now', async () => {
  resetWorld();
  putGroups([group('grp_s_1')]);
  const channel = world.channels.get(CHANNEL)!;
  let entered!: () => void;
  const inSend = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const send = channel.send;
  channel.send = async options => { entered(); await gate; return send(options); };

  const sending = sendNow(world.client, GUILD, 'grp_s_1');
  await inSend;
  const reordered = replaceMessages(GUILD, 'grp_s_1', ['msg_grp_s_1_2', 'msg_grp_s_1_0', 'msg_grp_s_1_1'].map((id, i) => ({ id, content: `Message ${[2, 0, 1][i]}` })));
  assert.ok(reordered.ok);
  release();
  const result = await sending;
  assert.equal(result.sent, true);
  assert.equal(result.messageId, 'msg_grp_s_1_0');

  const next = selectNextMessage(stored('grp_s_1'));
  assert.equal(next?.id, 'msg_grp_s_1_1', 'the message after the sent one in the list as it is now');
});
