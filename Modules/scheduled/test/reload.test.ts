import { GUILD, client, files, keyOf } from './fakes';
import { describe, test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import type { ScheduledGroup } from '../types/scheduled';

const dataManager = require('@internal/utils/dataManager');
const FILE = keyOf('groups.json', GUILD, 'scheduled');
const MODULE = path.join(__dirname, '..') + path.sep;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Copy = { start(): void; unload(): Promise<void> };

/** The module's files read again, as the bot does at a reload: a copy with timers of its own. */
function freshCopy(): Copy {
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(MODULE) && !file.startsWith(__dirname + path.sep)) delete require.cache[file];
  }
  const { initializeScheduler } = require('../manager/scheduler');
  const { onUnload } = require('../hooks');
  return { start: () => initializeScheduler(client), unload: onUnload };
}

let posted = 0;
let sendTakes = 0;
let copies: Copy[] = [];
let oldFetch: unknown;

const stored = () => (files.get(FILE) as { groups: ScheduledGroup[] }).groups[0];

function copy(): Copy {
  const made = freshCopy();
  copies.push(made);
  return made;
}

function seed(nextSendAt: number): void {
  files.set(FILE, { groups: [{
    id: 'grp_reload', guildId: GUILD, name: 'Tips', enabled: true, channelId: '200000000000000001',
    messages: [{ id: 'msg_1', content: 'Hello', sentCount: 0, lastSentAt: null, createdAt: 1 }], selectionMode: 'sequential', randomOldestPercent: 30,
    loop: true, currentIndex: 0, autoPin: false, schedule: { type: 'daily', timeHour: 9, timeMinute: 0, startDate: 0, utcOffset: 0, minuteModifier: 0 },
    createdAt: 0, lastSentAt: null, nextSendAt,
  }] });
}

describe('a reload or an uninstall of the module', () => {
  beforeEach(() => {
    posted = 0;
    sendTakes = 0;
    copies = [];
    files.clear();
    dataManager.listGuilds = () => [GUILD];
    oldFetch = (client.channels as any).fetch;
    (client.channels as any).fetch = async (id: string) => ({
      id, isTextBased: () => true, send: async () => { await wait(sendTakes); posted++; return { id: `posted_${posted}` }; },
    });
  });

  afterEach(async () => {
    for (const made of copies) await made.unload();
    (client.channels as any).fetch = oldFetch;
  });

  test('after a reload the message goes out once, from the new copy', async () => {
    const old = copy();
    const next = copy();
    seed(Date.now() + 80);
    old.start();
    await old.unload();
    next.start();
    assert.equal(posted, 0);
    await wait(200);
    assert.equal(posted, 1);
    assert.equal(stored().messages[0].sentCount, 1);
  });

  test('a send in progress at the reload is waited for and not sent again', async () => {
    sendTakes = 80;
    const old = copy();
    const next = copy();
    seed(Date.now() - 1);
    old.start();
    await wait(10);
    const set = mock.method(global, 'setTimeout');
    await old.unload();
    const delays = set.mock.calls.map(call => call.arguments[1] as number);
    set.mock.restore();
    assert.equal(posted, 1, 'the unload ends after the send');
    assert.deepEqual(delays.filter(ms => ms > 10_000), [], 'the old copy sets no timer for the next message');
    assert.ok(stored().nextSendAt! > Date.now(), 'the next time is stored');
    next.start();
    await wait(150);
    assert.equal(posted, 1);
  });

  test('an uninstalled module sends nothing more', async () => {
    const old = copy();
    seed(Date.now() + 40);
    old.start();
    await old.unload();
    await wait(120);
    assert.equal(posted, 0);
  });
});
