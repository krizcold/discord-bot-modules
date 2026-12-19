import { buttonsOf, textsOf } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { parseButtonCustomId, parseModalCustomId } from '@internal/utils/panel/panelCustomIds';
import { GUILD } from './fakes';
import { sendNow } from '../manager/scheduler';
import listPanel, { buildListView } from '../panels/list';
import editorPanel from '../panels/editor';
import messagesPanel from '../panels/messages';
import schedulePanel, { buildScheduleView } from '../panels/schedule';
import designPanel, { buildDesignView } from '../panels/design';
import bulkPanel, { buildBulkView } from '../panels/bulkEdit';
import { buildEditorView } from '../panels/editorView';
import { buildMessagesView } from '../panels/messagesView';
import { BULK_EDIT_PANEL_ID, EDITOR_PANEL_ID, LIST_PANEL_ID, MESSAGES_PANEL_ID } from '../panels/constants';
import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import { assertFits } from './panels.test';
import {
  CHANNEL, contextFor, formFields, group, idsOf, modalOf, press, pressId, putGroups, resetWorld, stored, submit, submitWith, usePanels, world,
} from './world';

usePanels(listPanel, editorPanel, messagesPanel, schedulePanel, designPanel, bulkPanel);

const bulkAt = (id: string, source = 'l') => `panel_${BULK_EDIT_PANEL_ID}_btn_bulk_form:${id}:${source}`;

test('Bulk Edit keeps history, keeps each refused text with its reason, refuses a list that changed, and Discard drops it', async () => {
  resetWorld();
  putGroups([group('grp_k_1')]);
  const form = modalOf(await pressId(bulkAt('grp_k_1')));
  const listed = JSON.parse(formFields(form).data_json.value!);
  assert.deepEqual(Object.keys(listed[0]), ['id', 'content', 'image', 'sentCount']);

  let view = await submit(form.custom_id, { data_json: JSON.stringify([{ id: 'msg_grp_k_1_1', content: 'Changed one' }, { content: 'Brand new' }]) });
  assert.match(textsOf(view), /Saved: `2` messages/);
  assert.deepEqual(stored('grp_k_1').messages.map(m => [m.id, m.sentCount, m.lastSentAt]).slice(0, 1), [['msg_grp_k_1_1', 1, 1001]]);

  const before = structuredClone(stored('grp_k_1').messages);
  for (const [text, reason] of [
    ['[{', /Invalid JSON|JSON/],
    [JSON.stringify([{ content: 'Count', sentCount: -1 }]), /Entry 1: "sentCount" must be a whole number from 0/],
    [JSON.stringify([{ content: 'x'.repeat(2001) }]), /Entry 1: the text is 2001 characters/],
    [JSON.stringify([{ content: 'a', image: 'ftp://x' }]), /Entry 1: The image address must start with http/],
    [JSON.stringify([{ id: 'a', content: 'a' }, { id: 'a', content: 'b' }]), /Entry 2: the id "a" is used twice/],
    [JSON.stringify([1]), /Entry 1: must be an object/],
  ] as Array<[string, RegExp]>) {
    const kept = await submit(modalOf(await pressId(bulkAt('grp_k_1'))).custom_id, { data_json: text });
    assert.match(textsOf(kept), /Nothing was saved/);
    assert.match(textsOf(kept), reason, text.slice(0, 40));
    assert.equal(stored('grp_k_1').invalid?.bulk, text);
    assert.equal(formFields(modalOf(await press(kept, 'Edit'))).data_json.value, text, 'Edit opens with what was typed');
    assert.deepEqual(stored('grp_k_1').messages, before);
  }
  view = await press(await buildBulkView(contextFor(BULK_EDIT_PANEL_ID), stored('grp_k_1'), 'l'), 'Discard');
  assert.equal(stored('grp_k_1').invalid, undefined);
  assert.ok(!buttonsOf(view).some(b => b.label === 'Discard'));

  const open = modalOf(await pressId(bulkAt('grp_k_1')));
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:grp_k_1:1:d`, { content: 'Another admin added this', image: '' });
  view = await submit(open.custom_id, { data_json: JSON.stringify([{ content: 'Mine only' }]) });
  assert.match(textsOf(view), /The messages changed after this text was typed/);
  assert.equal(stored('grp_k_1').messages.length, 3);
  assert.equal(stored('grp_k_1').invalid?.bulk, JSON.stringify([{ content: 'Mine only' }]));

  const again = await submit(modalOf(await press(view, 'Edit')).custom_id, { data_json: JSON.stringify([{ content: 'Mine only' }]) });
  assert.match(textsOf(again), /The messages changed after this text was typed/, 'the kept text stays refused over the changed list');
  assert.equal(stored('grp_k_1').messages.length, 3);
  assert.ok(stored('grp_k_1').messages.some(m => m.content === 'Another admin added this'));

  const upload = await submit(`panel_${BULK_EDIT_PANEL_ID}_modal_bulk_file:grp_k_1:l:x`, {});
  assert.match(textsOf(upload), /The upload was not saved and nothing changed: No file uploaded/);
  assert.equal(stored('grp_k_1').messages.length, 3);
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

async function pressWithFile(customId: string): Promise<{ response: PanelResponse; downloads: string[] }> {
  const { context, downloads } = fileContext();
  const response = (await bulkPanel.handleButton!(context, parseButtonCustomId(customId)!.buttonId))!;
  return { response, downloads };
}

async function uploadFile(modalCustomId: string, text: string): Promise<PanelResponse> {
  return bulkPanel.handleModal!(fileContext(text).context, parseModalCustomId(modalCustomId)!.modalId);
}

const uploadButton = (response: PanelResponse) => buttonsOf(response).find(b => b.label === 'Upload')!.id;

test('an upload is checked against the list as it was downloaded, not as it is when Upload is pressed', async () => {
  resetWorld();
  putGroups([group('grp_u_1')]);
  const opened = await pressId(`panel_${MESSAGES_PANEL_ID}_btn_bulk_edit:grp_u_1:1:d`);
  const { response: afterDownload, downloads } = await pressWithFile(buttonsOf(opened).find(b => b.label === 'Download')!.id);
  const file = JSON.parse(downloads[0]);
  file[0].content = 'Edited offline';

  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:grp_u_1:1:d`, { content: 'Added by another admin', image: '' });
  assert.equal((await sendNow(world.client, GUILD, 'grp_u_1')).sent, true);
  const counts = stored('grp_u_1').messages.map(m => m.sentCount);

  const refused = await uploadFile(modalOf(await pressId(uploadButton(afterDownload))).custom_id, JSON.stringify(file));
  assert.match(textsOf(refused), /The upload was not saved and nothing changed: the messages changed after this panel showed them/);
  assert.equal(stored('grp_u_1').messages.length, 4, 'the added message stays');
  assert.deepEqual(stored('grp_u_1').messages.map(m => m.sentCount), counts, 'the counts stay');

  const stillRefused = await uploadFile(modalOf(await pressId(uploadButton(refused))).custom_id, JSON.stringify(file));
  assert.match(textsOf(stillRefused), /nothing changed/, 'Upload stays refused in this panel until a new Download');

  const { response: fresh, downloads: second } = await pressWithFile(buttonsOf(stillRefused).find(b => b.label === 'Download')!.id);
  const newFile = JSON.parse(second[0]);
  newFile[0].content = 'Edited offline';
  const saved = await uploadFile(modalOf(await pressId(uploadButton(fresh))).custom_id, JSON.stringify(newFile));
  assert.match(textsOf(saved), /Saved: `4` messages/);
  assert.equal(stored('grp_u_1').messages[0].content, 'Edited offline');
});

test('a Bulk Edit text refused because a send changed the list never writes its old counts back', async () => {
  resetWorld();
  putGroups([group('grp_c_1')]);
  const form = modalOf(await pressId(bulkAt('grp_c_1')));
  const typed = formFields(form).data_json.value!;
  assert.equal((await sendNow(world.client, GUILD, 'grp_c_1')).sent, true);
  const counts = stored('grp_c_1').messages.map(m => m.sentCount);

  const first = await submit(form.custom_id, { data_json: typed });
  assert.match(textsOf(first), /The messages changed after this text was typed/);
  const second = await submit(modalOf(await press(first, 'Edit')).custom_id, { data_json: typed });
  assert.match(textsOf(second), /Nothing was saved/);
  assert.deepEqual(stored('grp_c_1').messages.map(m => m.sentCount), counts);

  const after = await press(second, 'Discard');
  const current = modalOf(await press(after, 'Edit'));
  assert.match(textsOf(await submit(current.custom_id, { data_json: formFields(current).data_json.value! })), /Saved: `3` messages/);
});

test('Edit Message stores a valid image when the stored text no longer fits the design', async () => {
  resetWorld();
  const text = 'x'.repeat(1990);
  putGroups([group('grp_i_1', {
    design: { messageType: 'message', title: 'A title here' },
    messages: [{ id: 'msg_i_0', content: text, sentCount: 0, lastSentAt: null, createdAt: 1 }],
  })]);
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:grp_i_1:msg_i_0:1:d`, { content: text, image: 'https://cdn.example.com/b.png', sent_count: '0' });
  const message = stored('grp_i_1').messages[0];
  assert.equal(message.image, 'https://cdn.example.com/b.png');
  assert.equal(message.invalid?.image, undefined);
  assert.equal(message.invalid?.content, text, 'the text that does not fit is still kept as typed');
});

test('Send Now on a paused group opens no form and says why', async () => {
  resetWorld();
  putGroups([group('grp_n_1', { enabled: false })]);
  const response = await pressId(`panel_${EDITOR_PANEL_ID}_btn_send_now:grp_n_1`);
  assert.equal(response.modal, undefined);
  assert.match(textsOf(response), /Not sent: The group is paused\./);
  const submitted = await submitWith(`panel_${EDITOR_PANEL_ID}_modal_send_now:grp_n_1`, {}, { skip_option: ['keep'] });
  assert.match(textsOf(submitted), /Not sent: This group is paused; enable it first\./);
  assert.equal(world.channels.get(CHANNEL)!.posted.length, 0);
});

test('Bulk Edit on an empty group opens with an empty list, shows the example and saves nothing from it', async () => {
  resetWorld();
  putGroups([group('grp_e_1', { messages: [] })]);
  const view = await pressId(`panel_${MESSAGES_PANEL_ID}_btn_bulk_edit:grp_e_1:1:d`);
  assert.match(textsOf(view), /An example, not saved/);
  const form = modalOf(await press(view, 'Edit'));
  assert.equal(formFields(form).data_json.value, '[]');
  const after = await submit(form.custom_id, { data_json: formFields(form).data_json.value! });
  assert.deepEqual(stored('grp_e_1').messages, []);
  assert.match(textsOf(after), /Saved: `0` messages/);
});

test('Back from Bulk Edit returns to where it was opened, after a save and after a refusal', async () => {
  resetWorld();
  const messages = Array.from({ length: 12 }, (_, i) => ({ id: `msg_p_${i}`, content: `Note ${i + 1}`, sentCount: 0, lastSentAt: null, createdAt: i }));
  putGroups([group('grp_p_1', { messages }), group('grp_p_2')]);
  const fromMessages = await pressId(`panel_${MESSAGES_PANEL_ID}_btn_bulk_edit:grp_p_1:2:c`);
  const refused = await submit(modalOf(await press(fromMessages, 'Edit')).custom_id, { data_json: 'nope' });
  assert.match(textsOf(await press(refused, 'Back')), /Page 2 of 2 · Compact view/);

  const picker = await pressId(`panel_${LIST_PANEL_ID}_btn_bulk_all:1`);
  const fromList = await pressId(buttonsOf(picker).find(b => b.label === 'Bulk Edit')!.id);
  const saved = await submit(modalOf(await press(fromList, 'Edit')).custom_id, { data_json: JSON.stringify([{ content: 'Only' }]) });
  assert.match(textsOf(await press(saved, 'Back')), /## ⏰ Scheduled Messages/);
});

const LONG = (n: number) => 'x'.repeat(n);
const ID = (prefix: string, i: number) => `${prefix}_${'z'.repeat(9)}_${String(i).padStart(5, '0')}`;

function longMessages(count: number): ScheduledMessage[] {
  return Array.from({ length: count }, (_, i) => ({ id: ID('msg', i), content: `:wave: ${LONG(1990)}`, sentCount: 999999, lastSentAt: 1, createdAt: 1, image: `https://${LONG(480)}` }));
}

function worst(i: number, fields: Partial<ScheduledGroup> = {}): ScheduledGroup {
  return group(ID('grp', i), {
    name: `:wave: ${LONG(44)}`, messages: longMessages(100), lastError: { reason: LONG(500), at: 1 }, autoPin: true,
    lastPinnedMessageId: '1', lastPinnedChannelId: '2',
    invalid: { name: LONG(50), time: LONG(10), interval: LONG(40), dayOfMonth: '99', randomPercent: '999', newContent: LONG(2000), newImage: 'nope', bulk: `[${LONG(3998)}]` },
    design: { messageType: 'embed', title: LONG(500), prefix: LONG(100), footer: LONG(500), invalid: { color: LONG(7), image: LONG(500) } },
    ...fields,
  });
}

function assertIds(response: PanelResponse, what: string): void {
  for (const id of idsOf(response)) assert.ok(id.length < 100, `${what}: ${id} is ${id.length} characters`);
}

test('no panel passes 36 components or 4000 characters at its largest, and every id stays under 100', async () => {
  resetWorld(60);
  const groups = Array.from({ length: 6 }, (_, i) => worst(i, i % 2 === 0 ? { draft: true } : {}));
  putGroups(groups);
  const draft = stored(ID('grp', 0));
  const live = stored(ID('grp', 1));
  const cases: Array<[string, PanelResponse]> = [
    ['list, full page', buildListView(contextFor(LIST_PANEL_ID), 1, LONG(200))],
    ['bulk picker', await pressId(`panel_${LIST_PANEL_ID}_btn_bulk_all:1`)],
    ['editor, draft', buildEditorView(contextFor('x'), draft, { notice: LONG(300) })],
    ['editor, draft, web UI', buildEditorView(contextFor('x', { web: true }), draft, { notice: LONG(300), channelPage: 2 })],
    ['editor, live', buildEditorView(contextFor('x'), live, { notice: LONG(300) })],
    ['editor, delete question', buildEditorView(contextFor('x'), live, { confirmDelete: true })],
    ['design, embed', buildDesignView(contextFor('x'), draft)],
    ['bulk, kept text', buildBulkView(contextFor('x'), draft, 'm99c', LONG(200))],
  ];
  for (const type of ['hourly', 'weekly', 'monthly'] as const) {
    cases.push([`schedule, ${type}`, buildScheduleView(contextFor('x'), { ...draft, selectionMode: 'random', schedule: { ...draft.schedule, type } }, LONG(200))]);
  }
  for (const view of ['d', 'c'] as const) {
    cases.push([`messages ${view}`, buildMessagesView(contextFor('x'), draft, { page: 20, view }, { notice: LONG(200) })]);
    cases.push([`messages ${view}, reset`, buildMessagesView(contextFor('x'), draft, { page: 1, view }, { confirmReset: true })]);
  }
  for (const [what, response] of cases) {
    assertIds(response, what);
    assertFits(response, what);
  }

  const forms = [
    `panel_scheduled_editor_btn_edit_name:${draft.id}`,
    `panel_scheduled_editor_btn_send_now:${live.id}`,
    `panel_${MESSAGES_PANEL_ID}_btn_add_msg:${live.id}:20:c`,
    `panel_${MESSAGES_PANEL_ID}_btn_edit_msg:${draft.id}:${draft.messages[99].id}:20:c`,
    `panel_scheduled_schedule_btn_edit_time:${draft.id}`,
    `panel_${BULK_EDIT_PANEL_ID}_btn_bulk_upload:${draft.id}:m99c`,
    `panel_scheduled_design_btn_edit_all:${draft.id}`,
  ];
  putGroups([draft, { ...live, messages: longMessages(99) }]);
  for (const id of forms) {
    const modal = modalOf(await pressId(id));
    assert.ok(modal.custom_id.length < 100, `${modal.custom_id} is ${modal.custom_id.length}`);
    assert.ok(modal.title.length <= 45, modal.title);
    assert.ok(modal.components.length >= 1 && modal.components.length <= 5, id);
    for (const part of modal.components) {
      assert.ok((part.label ?? '').length <= 45, part.label);
      assert.ok((part.description ?? '').length <= 100, part.description);
      const input = part.component ?? part.components?.[0];
      if (input?.type === 4) assert.ok((input.value ?? '').length <= input.max_length, `${id} ${input.custom_id}`);
    }
  }
});
