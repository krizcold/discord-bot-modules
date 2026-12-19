import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Giveaway } from '@bot/types/commandTypes';
import { onUnload } from '../hooks';
import { LIMIT } from '../form/texts';
import { activeTimers } from '../manager/cache';
import { addGiveaway, getGiveaway } from '../manager/data/crud';
import { scheduleGiveawayEnd } from '../manager/scheduling/scheduler';
import { buildCreatePanelResponse } from '../panels/create';
import giveawayMainPanel from '../panels/main/mainPanel';
import { buildPrizeManagerResponse } from '../panels/prizeManager';
import { GUILD, ID, client, context, fakeChannel, refuseWrites, resetDrafts, resetStarted, startedGiveaways, stored, textsOf } from './fakes';

const READY = { title: 'Nitro', prizes: ['Key'] };
const press = async (action: string, interaction: unknown = null) => (await giveawayMainPanel.handleButton!(context('direct_command', interaction), `create_${ID}_${action}`))!;

test('a Start whose giveaway record is refused takes the message back, keeps the draft, and a later Start posts it', async () => {
  resetDrafts(READY);
  resetStarted();
  const channel = fakeChannel();
  refuseWrites.giveaways = true;
  let response;
  try {
    response = await press('start', channel.interaction);
  } finally {
    refuseWrites.giveaways = false;
  }
  assert.equal((response as any).closePanel, undefined);
  assert.equal(channel.sends.length, 1);
  assert.equal(channel.deleted.length, 1);
  assert.ok(textsOf(response).includes('its record could not be saved, so the bot took the message back.'), textsOf(response));
  assert.ok(stored());
  assert.equal(getGiveaway(ID, GUILD), undefined);
  assert.equal(startedGiveaways().length, 0);

  const again = await press('start', channel.interaction);
  assert.equal((again as any).closePanel, true);
  assert.equal(channel.sends.length, 2);
  assert.deepEqual(startedGiveaways().map(entry => entry.id), [ID]);
  onUnload();
});

test('a Start whose draft delete is refused says so, and the draft left in the list cannot post a second giveaway', async () => {
  resetDrafts(READY);
  resetStarted();
  const channel = fakeChannel();
  refuseWrites.drafts = true;
  let response;
  try {
    response = await press('start', channel.interaction);
  } finally {
    refuseWrites.drafts = false;
  }
  assert.equal((response as any).closePanel, undefined);
  assert.match(textsOf(response), /posted and recorded, but its draft could not be removed/);
  assert.ok(stored());
  assert.deepEqual(startedGiveaways().map(entry => entry.id), [ID]);

  const again = await press('start', channel.interaction);
  assert.equal(channel.sends.length, 1);
  assert.match(textsOf(again), /a giveaway started from this draft is already running/);
  onUnload();
});

test('a giveaway longer than one timer keeps a live timer after its re-check', () => {
  resetStarted();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const long = {
      guildId: GUILD, channelId: '200000000000000001', messageId: '500', id: 'long-one', title: 'Long', prizes: ['Key'],
      endTime: Date.now() + LIMIT.maxDurationMs + 3_600_000, startTime: Date.now(), creatorId: '300000000000000001', entryMode: 'button',
      winnerCount: 1, participants: [], winners: [], ended: false, cancelled: false,
    } as Giveaway;
    assert.ok(addGiveaway(long, GUILD));
    scheduleGiveawayEnd(client, long);
    assert.equal(activeTimers.has(long.id), true);
    mock.timers.tick(LIMIT.maxDurationMs);
    assert.equal(activeTimers.has(long.id), true);
  } finally {
    onUnload();
    mock.timers.reset();
  }
});

test('a stored duration longer than the scheduler can wait counts as a missing Duration and says why', async () => {
  resetDrafts({ ...READY, durationMs: 30 * 86_400_000, status: 'ready' });
  const lines = textsOf(buildCreatePanelResponse(context(), stored()!)).split('\n');
  assert.equal(lines[1], '⚠️ Draft: missing Duration');
  assert.match(lines[2], /^⚠️ \*\*Duration\*\* is longer than /);
  const channel = fakeChannel();
  await press('start', channel.interaction);
  assert.equal(channel.sends.length, 0);
});

test('Back keeps a draft that holds anything typed, and drops only one that is exactly as Create made it', async () => {
  resetDrafts({ entryMode: 'trivia', triviaQuestion: 'Capital of France?', triviaAnswer: 'Paris', refused: { duration: { typed: '1h30 maybe', reason: 'r' } } });
  await press('back');
  assert.ok(stored());
  resetDrafts({ refused: { title: { typed: 'x'.repeat(200), reason: 'r' } } });
  await press('back');
  assert.ok(stored());
  resetDrafts({ durationMs: 7_200_000 });
  await press('back');
  assert.ok(stored());
  resetDrafts({});
  await press('back');
  assert.equal(stored(), undefined);
});

test('the Prize Manager shows prizes past the winner count, marked as extra, with the information line of the panel', () => {
  resetDrafts({ title: 'Codes', winnerCount: 2, prizes: ['A', 'B', 'C'] });
  const shown = textsOf(buildPrizeManagerResponse(context(), ID, 0));
  assert.ok(shown.includes('ℹ️ 1 prize more than winners: it stays unclaimed'), shown);
  assert.ok(shown.includes('**3.** ||C|| *(extra)*'), shown);
  assert.ok(!shown.includes('⚠️'), shown);
  assert.ok(!shown.includes('-1'), shown);
  assert.ok(shown.includes('-# 3 prizes set for 2 winners'), shown);
});
