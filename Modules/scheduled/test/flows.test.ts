import { buttonsOf, textsOf } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { buildScheduleView } from '../panels/schedule';
import listPanel from '../panels/list';
import editorPanel from '../panels/editor';
import messagesPanel from '../panels/messages';
import schedulePanel from '../panels/schedule';
import designPanel from '../panels/design';
import bulkPanel from '../panels/bulkEdit';
import { BULK_EDIT_PANEL_ID, EDITOR_PANEL_ID, LIST_PANEL_ID, MESSAGES_PANEL_ID } from '../panels/constants';
import {
  CHANNEL, CHANNEL_B, COMMAND_CHANNEL, OTHER_ADMIN, contextFor, formFields, group, menusOf, modalOf, pick, press, pressId,
  putGroups, resetWorld, stopTimers, stored, storedGroups, submit, submitWith, usePanels, world,
} from './world';

const ALL = [listPanel, editorPanel, messagesPanel, schedulePanel, designPanel, bulkPanel];
usePanels(...ALL);

const openList = () => listPanel.callback(contextFor(LIST_PANEL_ID));
const openEditor = (id: string) => pressId(`panel_${LIST_PANEL_ID}_btn_open:${id}`);
const openMessages = (id: string, page = 1, view = 'd') => pressId(`panel_${MESSAGES_PANEL_ID}_btn_msg_page:${id}:${page}:${view}`);

test('the owner\'s sequence: New Group, Messages, Bulk Edit, three messages, and Back all the way to the draft in the list', async () => {
  resetWorld();
  let view = await press(await openList(), 'New Group');
  const id = storedGroups()[0].id;
  assert.equal(stored(id).draft, true);
  assert.equal(stored(id).channelId, COMMAND_CHANNEL);

  view = await press(await press(view, 'Messages'), 'Bulk Edit');
  assert.match(textsOf(view), /An example, not saved/);
  const form = modalOf(await press(view, 'Edit'));
  assert.equal(formFields(form).data_json.value, '[]');
  view = await submit(form.custom_id, { data_json: JSON.stringify([{ content: 'One' }, { content: 'Two' }, { content: 'Three' }]) });
  assert.match(textsOf(view), /Saved: `3` messages/);

  view = await press(view, 'Back');
  for (const text of ['One', 'Two', 'Three']) assert.match(textsOf(view), new RegExp(`\\*\\*0\\d\\.\\*\\* ${text}`));
  view = await press(view, 'Back');
  assert.ok(buttonsOf(view).some(b => b.label === 'Create'), 'Back from Messages shows the editor');
  view = await press(view, 'Back');
  assert.match(textsOf(view), /📝 Unnamed group · Draft/);
  view = await press(await press(view, 'Open'), 'Messages');
  assert.deepEqual(stored(id).messages.map(m => m.content), ['One', 'Two', 'Three']);
  assert.match(textsOf(view), /One[\s\S]*Two[\s\S]*Three/);
});

test('a press on an old panel after the module\'s memory is emptied acts on the group and message its id names', async () => {
  resetWorld();
  putGroups([group('grp_a_1', { enabled: false }), group('grp_b_1', { enabled: false })]);
  const editorA = await openEditor('grp_a_1');
  const pin = buttonsOf(editorA).find(b => b.label === 'Pin: OFF')!.id;
  const editForm = modalOf(await pressId(`panel_${MESSAGES_PANEL_ID}_btn_edit_msg:grp_a_1:msg_grp_a_1_2:1:d`)).custom_id;

  const copy = path.resolve(__dirname, '..');
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(copy) && !key.includes(`${path.sep}test${path.sep}`)) delete require.cache[key];
  }
  const fresh = ['list', 'editor', 'messages', 'schedule', 'design', 'bulkEdit'].map(name => require(`../panels/${name}`).default);
  usePanels(...fresh);
  try {
    await openEditor('grp_b_1');
    await submit(editForm, { content: 'Edited after the restart', image: '', sent_count: '2' });
    await pressId(pin);
    assert.equal(stored('grp_a_1').messages[2].content, 'Edited after the restart');
    assert.equal(stored('grp_a_1').autoPin, true);
    assert.equal(stored('grp_b_1').autoPin, false);
    assert.deepEqual(stored('grp_b_1').messages.map(m => m.content), ['Message 0', 'Message 1', 'Message 2']);
  } finally {
    usePanels(...ALL);
  }
});

test('two panels on two groups never cross, and an Edit Message changes its own message after another admin deletes the one above', async () => {
  resetWorld();
  putGroups([group('grp_a_1', { enabled: false }), group('grp_b_1', { enabled: false })]);
  const panelA = await openEditor('grp_a_1');
  const messagesB = await openMessages('grp_b_1');
  await press(panelA, 'Enable');
  stopTimers();
  const addB = modalOf(await press(messagesB, 'Add Message'));
  await submit(addB.custom_id, { content: 'Only for B', image: '' });
  assert.equal(stored('grp_a_1').enabled, true);
  assert.equal(stored('grp_b_1').enabled, false);
  assert.equal(stored('grp_a_1').messages.length, 3);
  assert.equal(stored('grp_b_1').messages[3].content, 'Only for B');

  const mine = modalOf(await pressId(`panel_${MESSAGES_PANEL_ID}_btn_edit_msg:grp_a_1:msg_grp_a_1_2:1:d`));
  assert.equal(mine.title, 'Edit Message #3');
  const theirs = modalOf(await pressId(`panel_${MESSAGES_PANEL_ID}_btn_edit_msg:grp_a_1:msg_grp_a_1_1:1:d`, { userId: OTHER_ADMIN }));
  const deleted = await submit(theirs.custom_id, { content: '', image: '', sent_count: '1' }, { userId: OTHER_ADMIN });
  assert.match(textsOf(deleted), /Message 2 deleted/);
  await submit(mine.custom_id, { content: 'Third, edited', image: '', sent_count: '2' });
  assert.deepEqual(stored('grp_a_1').messages.map(m => [m.id, m.content]), [['msg_grp_a_1_0', 'Message 0'], ['msg_grp_a_1_2', 'Third, edited']]);
});

test('every form keeps a wrong value, shows it, locks Create on a draft, and stores a valid value sent beside it', async () => {
  resetWorld();
  putGroups([group('grp_other', { name: 'Tips' })]);
  let view = await press(await openList(), 'New Group');
  const id = storedGroups()[1].id;
  const createOff = (response: any) => buttonsOf(response).find(b => b.label === 'Create')!.disabled;
  const at = (panel: string, action: string) => `panel_${panel}_modal_${action}:${id}`;

  view = await submit(at(EDITOR_PANEL_ID, 'group_name'), { name: '   ' });
  assert.equal(stored(id).invalid?.name, '   ');
  assert.match(textsOf(view), /Name: The name is empty/);
  view = await submit(at(EDITOR_PANEL_ID, 'group_name'), { name: 'tips' });
  assert.match(textsOf(view), /Name: Another group has this name/);
  assert.equal(formFields(modalOf(await press(view, 'Rename'))).name.value, 'tips');
  assert.equal(createOff(view), true);

  const scheduleAt = (action: string) => `panel_scheduled_schedule_${action}:${id}`;
  await submit(scheduleAt('modal_edit_time'), { time: '25:61' });
  await pick(scheduleAt('dropdown_freq_type'), ['hourly']);
  await submit(scheduleAt('modal_edit_interval'), { interval: 'soon' });
  await pick(scheduleAt('dropdown_selection_mode'), ['random']);
  view = await submit(scheduleAt('modal_edit_random_percent'), { percent: '150' });
  assert.deepEqual(stored(id).invalid, { name: 'tips', time: '25:61', interval: 'soon', randomPercent: '150' });
  assert.equal(stored(id).schedule.timeHour, 9);
  assert.match(textsOf(view), /⚠️ `25:61`\n-# Not used: Type a time of day/);
  assert.match(textsOf(view), /⚠️ `150`\n-# Not used: Type a whole number from 0 to 100\. In force: Oldest `30`% of messages/);
  const timeForm = formFields(modalOf(await pressId(`panel_scheduled_schedule_btn_edit_time:${id}`)));
  assert.equal(timeForm.time.value, '25:61');
  assert.match(timeForm.time.description!, /Not used as typed: Type a time of day/);
  await pick(scheduleAt('dropdown_freq_type'), ['monthly']);
  await submit(scheduleAt('modal_edit_day_of_month'), { day: '40' });

  const messages = await openMessages(id);
  const added = await submit(modalOf(await press(messages, 'Add Message')).custom_id, { content: 'Hello', image: 'ftp://x/a.png' });
  assert.match(textsOf(added), /Not added: The image address must start with http/);
  assert.deepEqual(formFields(modalOf(await press(added, 'Add Message'))).image.value, 'ftp://x/a.png');
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:${id}:1:d`, { content: 'Hello', image: '' });
  assert.equal(stored(id).invalid?.newContent, undefined);
  const msgId = stored(id).messages[0].id;
  const edited = await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:${id}:${msgId}:1:d`, { content: 'Hello there', image: '', sent_count: 'many' });
  assert.equal(stored(id).messages[0].content, 'Hello there', 'the valid text is stored');
  assert.deepEqual(stored(id).messages[0].invalid, { sentCount: 'many' });
  assert.match(textsOf(edited), /Times sent `many` kept, not used: Times sent is a whole number/);

  view = await openEditor(id);
  assert.equal(createOff(view), true);
  for (const field of ['Name', 'Time', 'Day of month', 'Random pool', 'Message 1 times sent']) assert.match(textsOf(view), new RegExp(`⚠️ ${field}:`), field);

  await submit(at(EDITOR_PANEL_ID, 'group_name'), { name: 'Morning' });
  await submit(scheduleAt('modal_edit_time'), { time: '7:30' });
  await submit(scheduleAt('modal_edit_day_of_month'), { day: '15' });
  await submit(scheduleAt('modal_edit_random_percent'), { percent: '0' });
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:${id}:${msgId}:1:d`, { content: 'Hello there', image: '', sent_count: '0' });
  view = await openEditor(id);
  assert.equal(createOff(view), false, textsOf(view));
  assert.deepEqual(stored(id).invalid, { interval: 'soon' }, 'an interval kept for an hourly schedule does not count for a monthly one');
  assert.equal(stored(id).randomOldestPercent, 0);
  assert.match(textsOf(buildScheduleView(contextFor('scheduled_schedule'), stored(id))), /`0`%: messages never sent first/);
  assert.equal(formFields(modalOf(await pressId(`panel_scheduled_schedule_btn_edit_random_percent:${id}`))).percent.value, '0');

  view = await press(view, 'Create');
  stopTimers();
  assert.equal(stored(id).draft, undefined, textsOf(view));
  assert.match(textsOf(view), /✅ Created/);

  view = await submit(scheduleAt('modal_edit_time'), { time: 'noon' });
  assert.equal(stored(id).schedule.timeHour, 7);
  assert.match(textsOf(view), /⚠️ `noon`[\s\S]*In force: `07:30`/);
  stopTimers();
});

test('Create checks again with the rights of the person and of the bot in the channel, and says why it refuses', async () => {
  resetWorld();
  putGroups([group('grp_d_1', { draft: true, autoPin: true, design: { messageType: 'embed' } })]);
  const channel = world.channels.get(CHANNEL)!;
  const tryCreate = async () => textsOf(await pressId(`panel_${EDITOR_PANEL_ID}_btn_create:grp_d_1`));

  channel.bot.remove(['SendMessages', 'EmbedLinks', 'PinMessages']);
  assert.match(await tryCreate(), /Nothing was created: I need Send Messages, Embed Links, Pin Messages in <#200000000000000001>/);
  channel.bot.add(['SendMessages', 'EmbedLinks', 'PinMessages']);
  channel.person.remove('ManageMessages');
  assert.match(await tryCreate(), /You need Manage Messages in <#200000000000000001> to create a group there/);
  assert.equal(stored('grp_d_1').draft, true);

  const web = textsOf(await pressId(`panel_${EDITOR_PANEL_ID}_btn_create:grp_d_1`, { web: true }));
  stopTimers();
  assert.match(web, /✅ Created/, 'the web UI has checked its person already');
  assert.equal(stored('grp_d_1').draft, undefined);
});

test('the web UI path: no channel at first, a text menu of channels in pages, and every form read without interaction.user', async () => {
  resetWorld(30);
  const web = { web: true };
  let view = await press(await listPanel.callback(contextFor(LIST_PANEL_ID, web)), 'New Group', web);
  const id = storedGroups()[0].id;
  assert.equal(stored(id).channelId, '');
  assert.ok(!menusOf(view).some(m => m.type === 8), 'no channel menu, which the web UI does not send back');
  const menu = menusOf(view).find(m => m.type === 3)!;
  assert.equal(menu.options.length, 25);
  view = await press(view, 'Channels ▶', web);
  const page2 = menusOf(view).find(m => m.type === 3)!;
  assert.equal(page2.options.length, 5);
  view = await pick(page2.id, [page2.options[4].value], web);
  assert.equal(stored(id).channelId, page2.options[4].value);

  await submit(modalOf(await press(view, 'Rename', web)).custom_id, { name: 'From the web' }, web);
  await submit(`panel_scheduled_schedule_modal_edit_time:${id}`, { time: '18:45' }, web);
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_add_message:${id}:1:d`, { content: 'Web text' }, web);
  const msgId = stored(id).messages[0].id;
  await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:${id}:${msgId}:1:d`, { content: 'Web text, edited', sent_count: '3' }, web);
  await submit(`panel_${BULK_EDIT_PANEL_ID}_modal_bulk_json:${id}:l`, { data_json: JSON.stringify([{ id: msgId, content: 'Web text, edited' }, { content: 'Second' }]) }, web);
  const after = stored(id);
  assert.equal(after.name, 'From the web');
  assert.deepEqual([after.schedule.timeHour, after.schedule.timeMinute], [18, 45]);
  assert.deepEqual(after.messages.map(m => [m.content, m.sentCount]), [['Web text, edited', 3], ['Second', 0]]);
  assert.equal(after.messages[0].id, msgId);

  view = await press(await openEditor(id), 'Create', web);
  stopTimers();
  assert.equal(stored(id).draft, undefined, textsOf(view));
  const sent = await submitWith(`panel_${EDITOR_PANEL_ID}_modal_send_now:${id}`, {}, { skip_option: ['keep'] }, web);
  assert.match(textsOf(sent), /✅ Sent message 1/);
});

test('Send Now says what happened in the panel', async () => {
  resetWorld();
  putGroups([group('grp_s_1', { channelId: '200000000000000099' })]);
  const failed = await submitWith(`panel_${EDITOR_PANEL_ID}_modal_send_now:grp_s_1`, {}, { skip_option: ['keep'] });
  assert.match(textsOf(failed), /Not sent: The channel no longer exists/);
  assert.match(textsOf(failed), /The last send failed/);
  await pick(`panel_${EDITOR_PANEL_ID}_dropdown_channel_select:grp_s_1`, [CHANNEL_B]);
  const sent = await submitWith(`panel_${EDITOR_PANEL_ID}_modal_send_now:grp_s_1`, {}, { skip_option: ['keep'] });
  assert.match(textsOf(sent), /✅ Sent message 1/);
  assert.equal(world.channels.get(CHANNEL_B)!.posted.length, 1);
});

test('a press on a group or a message that no longer exists says so and offers the list', async () => {
  resetWorld();
  putGroups([group('grp_g_1')]);
  const gone = await pressId(`panel_${EDITOR_PANEL_ID}_btn_toggle:grp_nothing`);
  assert.match(textsOf(gone), /This group no longer exists/);
  assert.equal(buttonsOf(gone)[0].id, `panel_${LIST_PANEL_ID}_btn_page:1`);
  for (const id of [`panel_${MESSAGES_PANEL_ID}_btn_add_msg:grp_nothing:1:d`, `panel_scheduled_schedule_btn_back:grp_nothing`, `panel_scheduled_design_btn_edit_all:grp_nothing`, `panel_${BULK_EDIT_PANEL_ID}_btn_bulk_form:grp_nothing:l`]) {
    assert.match(textsOf(await pressId(id)), /This group no longer exists/, id);
  }
  const noMessage = await pressId(`panel_${MESSAGES_PANEL_ID}_btn_edit_msg:grp_g_1:msg_nothing:1:d`);
  assert.match(textsOf(noMessage), /That message no longer exists/);
  const typedForGone = await submit(`panel_${MESSAGES_PANEL_ID}_modal_edit_message:grp_g_1:msg_nothing:1:d`, { content: 'Do not lose me', image: '', sent_count: '0' });
  assert.match(textsOf(typedForGone), /Your text is kept as a new message/);
  assert.equal(stored('grp_g_1').invalid?.newContent, 'Do not lose me');
});

test('the compact view has a number button per message that opens that message', async () => {
  resetWorld();
  const messages = Array.from({ length: 12 }, (_, i) => ({ id: `msg_c_${i}`, content: `Note ${i + 1}`, sentCount: 0, lastSentAt: null, createdAt: i }));
  putGroups([group('grp_c_1', { messages })]);
  const page2 = await openMessages('grp_c_1', 2, 'c');
  const numbers = buttonsOf(page2).filter(b => /^\d\d$/.test(b.label));
  assert.deepEqual(numbers.map(b => b.label), ['11', '12']);
  const form = modalOf(await pressId(numbers[1].id));
  assert.equal(form.title, 'Edit Message #12');
  assert.equal(formFields(form).content.value, 'Note 12');
  assert.match(form.custom_id, /:msg_c_11:2:c$/);
  const back = await submit(form.custom_id, { content: 'Note twelve', image: '', sent_count: '0' });
  assert.match(textsOf(back), /Page 2 of 2 · Compact view/);
});

test('every panel asks for Manage Messages, as the command does', async () => {
  const { checkPanelPermissions } = require('@internal/utils/panel/panelPermissions');
  for (const panel of ALL) {
    assert.deepEqual(panel.requiredPermissions, ['ManageMessages'], panel.id);
    const without = { ...contextFor(panel.id), interaction: { guild: {}, member: {}, memberPermissions: { has: () => false } } };
    assert.equal(checkPanelPermissions(panel, without), false, panel.id);
  }
});

test('Auto-Pin by Default and Random Pool % reach a group made with New Group', async () => {
  resetWorld();
  const settingsStorage = require('@internal/utils/settings/settingsStorage');
  const before = settingsStorage.getModuleSetting;
  settingsStorage.getModuleSetting = (_module: string, key: string) => ({ 'scheduled.defaultAutoPin': true, 'scheduled.randomPercent': 0 } as Record<string, unknown>)[key];
  try {
    const view = await press(await openList(), 'New Group');
    const made = storedGroups()[0];
    assert.equal(made.autoPin, true);
    assert.equal(made.randomOldestPercent, 0);
    assert.ok(buttonsOf(view).some(b => b.label === 'Pin: ON'));
  } finally {
    settingsStorage.getModuleSetting = before;
  }
});
