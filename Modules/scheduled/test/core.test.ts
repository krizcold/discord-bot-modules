import { GUILD, client, files, keyOf } from './fakes';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import { cancelGroup, calculateNextSend, initializeScheduler, scheduleGroup, sendNow } from '../manager/scheduler';
import { publishDraft } from '../manager/groups';
import { createDraft, replaceMessages, setMessageQueueStatus, updateGroup, updateMessage } from '../utils/storage';
import { checkMessage, checkMessageEntries, messagesVersion, readInterval } from '../utils/checks';

const dataManager = require('@internal/utils/dataManager');
const settingsStorage = require('@internal/utils/settings/settingsStorage');

const FILE = keyOf('groups.json', GUILD, 'scheduled');
const CHANNEL_A = '200000000000000001';
const CHANNEL_B = '200000000000000002';
const GROUP_ID = 'grp_core_1';

interface Posted { channelId: string; options: any }

let posted: Posted[] = [];
let channels = new Map<string, unknown>();
let refuseText: string | null = null;
let settings: Record<string, unknown> = {};

function channel(id: string) {
  return {
    id,
    isTextBased: () => true,
    send: async (options: any) => {
      const text = options.content ?? JSON.stringify(options.components?.map((c: any) => c.toJSON()));
      if (refuseText && text.includes(refuseText)) {
        throw Object.assign(new Error('Invalid Form Body'), { status: 400, code: 50035 });
      }
      posted.push({ channelId: id, options });
      return { id: `posted_${posted.length}`, pin: async () => undefined };
    },
  };
}

(client.channels as any).fetch = async (id: string) => {
  const found = channels.get(id);
  if (!found) throw Object.assign(new Error('Unknown Channel'), { status: 404, code: 10003 });
  return found;
};
settingsStorage.getModuleSetting = (_module: string, key: string) => settings[key];

function message(index: number, extra: Partial<ScheduledMessage> = {}): ScheduledMessage {
  return { id: `msg_${index}`, content: `Message ${index}`, sentCount: index, lastSentAt: index > 0 ? 1000 + index : null, createdAt: 500 + index, ...extra };
}

function seed(fields: Partial<ScheduledGroup> = {}): ScheduledGroup {
  const group: ScheduledGroup = {
    id: GROUP_ID, guildId: GUILD, name: 'Tips', enabled: true, channelId: CHANNEL_A,
    messages: [message(0), message(1), message(2)], selectionMode: 'sequential', randomOldestPercent: 30, loop: true,
    currentIndex: 0, autoPin: false, schedule: { type: 'daily', timeHour: 9, timeMinute: 0, startDate: 0, utcOffset: 0, minuteModifier: 0 },
    createdAt: 0, lastSentAt: null, nextSendAt: null, ...fields,
  };
  files.set(FILE, { groups: [group] });
  return group;
}

function stored(id = GROUP_ID): ScheduledGroup {
  return (files.get(FILE) as { groups: ScheduledGroup[] }).groups.find(g => g.id === id)!;
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

beforeEach(() => {
  files.clear();
  posted = [];
  channels = new Map([[CHANNEL_A, channel(CHANNEL_A)], [CHANNEL_B, channel(CHANNEL_B)]]);
  refuseText = null;
  settings = {};
});

afterEach(() => {
  for (const group of (files.get(FILE) as { groups: ScheduledGroup[] } | undefined)?.groups ?? []) cancelGroup(group.id);
});

test('a timer set before an edit sends the edited text to the new channel', async () => {
  const group = seed({ nextSendAt: Date.now() + 40 });
  scheduleGroup(client, group);
  updateGroup(GUILD, GROUP_ID, { channelId: CHANNEL_B, design: { messageType: 'message', prefix: 'Tip: ' } });
  assert.equal(updateMessage(GUILD, GROUP_ID, 'msg_0', 'Edited text').ok, true);
  await wait(120);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].channelId, CHANNEL_B);
  assert.equal(posted[0].options.content, 'Tip: Edited text');
  assert.equal(stored().messages[0].sentCount, 1);
  assert.equal(stored().currentIndex, 1);
});

test('a paused, deleted or draft group sends nothing when its timer fires', async () => {
  const group = seed({ nextSendAt: Date.now() + 30 });
  scheduleGroup(client, group);
  updateGroup(GUILD, GROUP_ID, { enabled: false });
  await wait(80);
  assert.equal(posted.length, 0);

  scheduleGroup(client, seed({ nextSendAt: Date.now() + 30 }));
  updateGroup(GUILD, GROUP_ID, { draft: true });
  await wait(80);
  assert.equal(posted.length, 0);

  scheduleGroup(client, seed({ nextSendAt: Date.now() + 30 }));
  files.set(FILE, { groups: [] });
  await wait(80);
  assert.equal(posted.length, 0);
});

test('a refused message is marked and the next send goes out with the following message', async () => {
  refuseText = 'Message 0';
  scheduleGroup(client, seed({ nextSendAt: Date.now() - 1 }));
  await wait(30);
  assert.equal(posted.length, 0);
  const after = stored();
  assert.match(after.messages[0].refused!.reason, /Discord refused this message: Invalid Form Body/);
  assert.equal(after.messages[0].sentCount, 0);
  assert.equal(after.currentIndex, 1);
  assert.ok(after.nextSendAt! > Date.now(), 'the next send is scheduled');
  assert.equal(after.lastError, undefined);

  cancelGroup(GROUP_ID);
  updateGroup(GUILD, GROUP_ID, { nextSendAt: Date.now() - 1 });
  scheduleGroup(client, stored());
  await wait(30);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].options.content, 'Message 1');

  cancelGroup(GROUP_ID);
  updateGroup(GUILD, GROUP_ID, { currentIndex: 3 });
  const result = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(result.sent, true);
  assert.equal(posted[1].options.content, 'Message 1', 'a loop skips the refused message on its next round');

  updateMessage(GUILD, GROUP_ID, 'msg_0', 'Message zero, fixed');
  assert.equal(stored().messages[0].refused, undefined, 'an edit clears the mark');
});

test('a message too long for its design is skipped without a mark, and goes out once the design fits', async () => {
  seed({ messages: [message(0, { content: 'x'.repeat(1990) }), message(1)], design: { messageType: 'message', title: 'A title here' } });
  const skipped = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(skipped.sent, true);
  assert.equal(posted[0].options.content, 'A title here\nMessage 1', 'the next message that fits goes out');
  assert.equal(stored().messages[0].refused, undefined, 'the length check leaves no mark');

  updateGroup(GUILD, GROUP_ID, { messages: [message(0, { content: 'x'.repeat(1990) })], currentIndex: 0 });
  const none = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(none.sent ? null : none.reason, 'no_message');
  assert.match(none.sent ? '' : none.detail, /none fits Discord's limits/);
  assert.equal(posted.length, 1);

  updateGroup(GUILD, GROUP_ID, { design: { messageType: 'message' } });
  const fixed = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(fixed.sent, true, 'fixing the design lets the message go out again');
  assert.equal(posted[1].options.content, 'x'.repeat(1990));
});

test('Send Now refuses a paused group', async () => {
  seed({ enabled: false });
  const result = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(result.sent ? null : result.reason, 'paused');
  assert.equal(result.sent ? '' : result.detail, 'This group is paused; enable it first.');
  assert.equal(posted.length, 0);
  assert.equal(stored().messages[0].sentCount, 0);
});

test('an interval schedule keeps its interval from one send to the next', () => {
  const minute = 60_000;
  const hourly = { type: 'hourly' as const, timeHour: 0, timeMinute: 0, startDate: Date.UTC(2026, 11, 18, 8, 10), utcOffset: 0, minuteModifier: 0, intervalMs: 90 * minute };
  const h1 = calculateNextSend(hourly, Date.UTC(2026, 11, 18, 11, 0))!;
  assert.equal(h1, Date.UTC(2026, 11, 18, 12, 30));
  const h2 = calculateNextSend(hourly, h1 + 500)!;
  assert.equal(h2 - h1, 90 * minute, '1.5h hourly posts every 90 minutes');

  const custom = { type: 'custom' as const, timeHour: 9, timeMinute: 0, startDate: Date.UTC(2026, 11, 18, 8, 0), utcOffset: 0, minuteModifier: 0, intervalMs: 36 * 60 * minute };
  const c1 = calculateNextSend(custom, Date.UTC(2026, 11, 18, 10, 0))!;
  assert.equal(c1, Date.UTC(2026, 11, 19, 21, 0));
  const c2 = calculateNextSend(custom, c1 + 500)!;
  assert.equal(c2 - c1, 36 * 60 * minute, '1d 12h custom posts every 36 hours');

  const often = { ...custom, intervalMs: 90 * minute };
  const midnight = Date.UTC(2026, 11, 19, 0, 0);
  assert.equal(calculateNextSend(often, midnight + 500), midnight + 90 * minute, '90m custom goes on through the night');
});

test('a bulk entry without an image keeps the stored image; an empty one removes it', () => {
  seed({ messages: [message(0, { image: 'https://cdn.example.com/a.png' }), message(1, { image: 'https://cdn.example.com/b.png' })] });
  assert.equal(replaceMessages(GUILD, GROUP_ID, [{ id: 'msg_0', content: 'New wording' }, { content: 'Message 1' }]).ok, true);
  assert.equal(stored().messages[0].image, 'https://cdn.example.com/a.png');
  assert.equal(stored().messages[1].image, 'https://cdn.example.com/b.png', 'matched by its text');

  assert.equal(replaceMessages(GUILD, GROUP_ID, [{ id: 'msg_0', content: 'New wording', image: '' }, { id: 'msg_1', content: 'Message 1', image: null }]).ok, true);
  assert.equal(stored().messages[0].image, undefined);
  assert.equal(stored().messages[1].image, undefined);
});

test('a missing channel stores the error, keeps the position and reschedules; a good send clears it', async () => {
  scheduleGroup(client, seed({ channelId: '200000000000000099', currentIndex: 1, nextSendAt: Date.now() - 1 }));
  await wait(30);
  const after = stored();
  assert.equal(posted.length, 0);
  assert.equal(after.lastError!.reason, 'The channel no longer exists.');
  assert.equal(after.currentIndex, 1);
  assert.deepEqual(after.messages.map(m => m.sentCount), [0, 1, 2]);
  assert.ok(after.nextSendAt! > Date.now());

  updateGroup(GUILD, GROUP_ID, { channelId: CHANNEL_A });
  const result = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(result.sent, true);
  assert.equal(stored().lastError, undefined);
});

test('Send Now says what happened', async () => {
  seed({ draft: true });
  const draft = await sendNow(client, GUILD, GROUP_ID);
  assert.deepEqual(draft.sent ? null : draft.reason, 'draft');
  assert.equal(posted.length, 0);

  const gone = await sendNow(client, GUILD, 'grp_nothing');
  assert.equal(gone.sent ? null : gone.reason, 'missing');

  seed({ channelId: '' });
  const noChannel = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(noChannel.sent ? null : noChannel.reason, 'no_channel');

  seed();
  channels.set(CHANNEL_A, { id: CHANNEL_A, isTextBased: () => true, send: async () => { throw Object.assign(new Error('Missing Permissions'), { status: 403, code: 50013 }); } });
  const noAccess = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(noAccess.sent ? null : noAccess.reason, 'no_access');
  assert.match(stored().lastError!.reason, /I may not post in <#200000000000000001>/);

  channels.set(CHANNEL_A, channel(CHANNEL_A));
  const ok = await sendNow(client, GUILD, GROUP_ID);
  assert.equal(ok.sent, true);
});

test('mentions are stated on every send, plain and embed', async () => {
  seed();
  await sendNow(client, GUILD, GROUP_ID);
  updateGroup(GUILD, GROUP_ID, { design: { messageType: 'embed', title: 'T' } });
  await sendNow(client, GUILD, GROUP_ID);
  assert.equal(posted.length, 2);
  for (const sent of posted) assert.deepEqual(sent.options.allowedMentions, { parse: ['users'], roles: [] });
});

test('a bulk write keeps ids, counts, last sent and queue state by id and by text, and keeps the position', () => {
  seed({
    currentIndex: 2,
    messages: [message(0), message(1, { queuePosition: 1 }), message(2, { forceNext: true })],
  });
  const result = replaceMessages(GUILD, GROUP_ID, [
    { id: 'msg_1', content: 'Changed one' },
    { content: 'Message 2', image: 'https://cdn.example.com/a.png' },
    { content: 'Brand new', sentCount: 4 },
  ]);
  assert.equal(result.ok, true);
  const [first, second, third] = stored().messages;

  assert.equal(first.id, 'msg_1');
  assert.equal(first.content, 'Changed one');
  assert.equal(first.sentCount, 1);
  assert.equal(first.lastSentAt, 1001);
  assert.equal(first.createdAt, 501);
  assert.equal(first.queuePosition, 1);

  assert.equal(second.id, 'msg_2');
  assert.equal(second.sentCount, 2);
  assert.equal(second.forceNext, true);
  assert.equal(second.image, 'https://cdn.example.com/a.png');

  assert.match(third.id, /^msg_/);
  assert.ok(!['msg_0', 'msg_1', 'msg_2'].includes(third.id));
  assert.equal(third.sentCount, 4);
  assert.equal(third.lastSentAt, null);

  assert.equal(stored().currentIndex, 1, 'the next message (msg_2) is still next');
});

test('a bulk write that drops the next message brings the position back inside the list', () => {
  seed({ currentIndex: 2, loop: false });
  replaceMessages(GUILD, GROUP_ID, [{ id: 'msg_0', content: 'Message 0' }]);
  assert.equal(stored().currentIndex, 0);

  seed({ currentIndex: 3, loop: false });
  replaceMessages(GUILD, GROUP_ID, [{ content: 'Message 0' }, { content: 'Message 1' }]);
  assert.equal(stored().currentIndex, 2, 'a finished group stays finished');
});

test('a bulk write is refused with every reason, and over a list that changed', () => {
  seed();
  const before = structuredClone(stored().messages);
  const refused = replaceMessages(GUILD, GROUP_ID, [
    { id: 'msg_0', content: 'One' },
    { id: 'msg_0', content: 'Two' },
    { content: 'x'.repeat(2001) },
    { content: 'Image', image: 'ftp://x/a.png' },
    { content: 'Count', sentCount: -1 },
    { content: 'Count', sentCount: 1.5 },
    1,
    { content: '   ' },
  ]);
  assert.equal(refused.ok, false);
  const problems = !refused.ok ? refused.problems : [];
  assert.deepEqual(problems.map(p => p.slice(0, 8)), ['Entry 2:', 'Entry 3:', 'Entry 4:', 'Entry 5:', 'Entry 6:', 'Entry 7:', 'Entry 8:']);
  assert.deepEqual(stored().messages, before);

  settings['scheduled.maxMessagesPerGroup'] = 2;
  const tooMany = replaceMessages(GUILD, GROUP_ID, [{ content: 'a' }, { content: 'b' }, { content: 'c' }]);
  assert.equal(tooMany.ok, false);

  const version = messagesVersion(stored());
  updateMessage(GUILD, GROUP_ID, 'msg_1', 'Someone else edited this');
  const changed = replaceMessages(GUILD, GROUP_ID, [{ content: 'Mine' }], { expectedVersion: version });
  assert.equal(changed.ok, false);
  assert.equal(!changed.ok && changed.changed, true);
  assert.equal(stored().messages.length, 3);
});

test('a draft is stored at once, is never scheduled, also at start-up, and goes live through publishDraft', async () => {
  const draft = createDraft(GUILD, { name: 'Draft', channelId: CHANNEL_A, messages: [message(0)] })!;
  assert.equal(stored(draft.id).draft, true);
  assert.equal(stored(draft.id).nextSendAt, null);

  updateGroup(GUILD, draft.id, { nextSendAt: Date.now() - 1 });
  scheduleGroup(client, stored(draft.id));
  dataManager.listGuilds = () => [GUILD];
  initializeScheduler(client);
  await wait(30);
  assert.equal(posted.length, 0);

  updateGroup(GUILD, draft.id, { nextSendAt: null, name: '' });
  const refused = publishDraft(client, GUILD, draft.id);
  assert.deepEqual(refused.ok ? [] : refused.problems, ['The group has no name.']);

  updateGroup(GUILD, draft.id, { name: 'Draft' });
  const published = publishDraft(client, GUILD, draft.id);
  assert.equal(published.ok, true);
  assert.equal(stored(draft.id).draft, undefined);
  assert.ok(stored(draft.id).nextSendAt! > Date.now());
});

test('stored groups are scheduled at start-up: an overdue one at once, a later one at its time, a paused one never', async () => {
  const overdue = seed({ id: 'grp_overdue', channelId: CHANNEL_A, nextSendAt: Date.now() - 5000 });
  const later = { ...structuredClone(overdue), id: 'grp_later', channelId: CHANNEL_B, nextSendAt: Date.now() + 60 };
  const paused = { ...structuredClone(overdue), id: 'grp_paused', enabled: false, nextSendAt: Date.now() - 5000 };
  files.set(FILE, { groups: [overdue, later, paused] });
  dataManager.listGuilds = () => [GUILD];
  initializeScheduler(client);
  await wait(20);
  assert.deepEqual(posted.map(p => p.channelId), [CHANNEL_A]);
  await wait(120);
  assert.deepEqual(posted.map(p => p.channelId), [CHANNEL_A, CHANNEL_B]);
  assert.equal(stored('grp_overdue').messages[0].sentCount, 1);
  assert.equal(stored('grp_later').messages[0].sentCount, 1);
  assert.equal(stored('grp_paused').messages[0].sentCount, 0);
  assert.ok(stored('grp_overdue').nextSendAt! > Date.now());
});

test('the two settings reach a new group; a setting of the wrong type is the default', () => {
  settings['scheduled.defaultAutoPin'] = true;
  settings['scheduled.randomPercent'] = 0;
  const group = createDraft(GUILD)!;
  assert.equal(group.autoPin, true);
  assert.equal(group.randomOldestPercent, 0);

  settings['scheduled.defaultAutoPin'] = 'yes';
  settings['scheduled.randomPercent'] = '50';
  settings['scheduled.maxGroups'] = 'three';
  const second = createDraft(GUILD)!;
  assert.equal(second.autoPin, false);
  assert.equal(second.randomOldestPercent, 30);
  for (let i = 2; i < 10; i++) assert.ok(createDraft(GUILD), `draft ${i + 1} fits the default limit of 10`);
  assert.equal(createDraft(GUILD), null, 'drafts count toward the limit');
});

test('editing a queued message keeps its place in the queue', () => {
  seed({ messages: [message(0, { queuePosition: 1 }), message(1, { queuePosition: 2 })] });
  setMessageQueueStatus(GUILD, GROUP_ID, 'msg_0', 'queue');
  assert.equal(stored().messages[0].queuePosition, 1);
});

test('interval values are read by the bot\'s reader', () => {
  assert.deepEqual(readInterval('custom', '90m'), { ok: true, ms: 90 * 60_000 });
  assert.deepEqual(readInterval('hourly', '1.5h'), { ok: true, ms: 90 * 60_000 });
  assert.deepEqual(readInterval('custom', '1d 12h'), { ok: true, ms: 36 * 3_600_000 });
  assert.deepEqual(readInterval('hourly', '3'), { ok: true, ms: 3 * 3_600_000 });
  const words = readInterval('custom', 'soon');
  assert.equal(words.ok, false);
  const short = readInterval('hourly', '30m');
  assert.deepEqual(short, { ok: false, problem: '30m is too short; 1h at least.' });
  assert.equal(readInterval('custom', '400d').ok, false);

  const from = Date.UTC(2026, 11, 18, 9, 30);
  const next = calculateNextSend({ type: 'custom', timeHour: 9, timeMinute: 0, startDate: 0, utcOffset: 0, minuteModifier: 0, intervalMs: 90 * 60_000 }, from);
  assert.equal(next, Date.UTC(2026, 11, 18, 10, 30));
});

test('the length check counts the design: plain 2000, embed title, text, footer and the whole', () => {
  assert.equal(checkMessage({ messageType: 'message', title: 'T', footer: 'F' }, { content: 'x'.repeat(1996) }).problem, null);
  assert.match(checkMessage({ messageType: 'message', title: 'T', footer: 'F', formats: ['italic'] }, { content: 'x'.repeat(1996) }).problem!, /2002 characters/);
  assert.match(checkMessage({ messageType: 'embed', title: 't'.repeat(257) }, { content: 'x' }).problem!, /The title is 257/);
  assert.match(checkMessage({ messageType: 'embed', footer: 'f'.repeat(2049) }, { content: 'x' }).problem!, /The footer is 2049/);
  assert.match(checkMessage({ messageType: 'embed', title: 't'.repeat(200), footer: 'f'.repeat(2000) }, { content: 'x'.repeat(2000) }).problem!, /The whole embed is 4200/);
  assert.match(checkMessage(undefined, { content: 'x', image: 'nope' }).problem!, /not a web address/);
  assert.equal(checkMessageEntries([], { design: undefined, maxMessages: 5 }).ok, true);
});
