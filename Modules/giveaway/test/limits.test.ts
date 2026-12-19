import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countV2Components, injectReturnButtonIfNeeded } from '@internal/utils/panel/panelResponseUtils';
import type { PanelResponse } from '@bot/types/panelTypes';
import { onUnload } from '../hooks';
import { handleCheckPrizeButton } from '../handlers/createEdit/checkPrize';
import { handleClaimPrizeButton } from '../handlers/live/claim';
import { addGiveaway } from '../manager/data/crud';
import giveawayMainPanel from '../panels/main/mainPanel';
import { buildPrizeManagerResponse, buildPrizeResultsResponse } from '../panels/prizeManager';
import { GiveawayRecord } from '../types';
import { GUILD, ID, USER, client, context, jsonOf, resetDrafts, resetStarted, textsOf, walk } from './fakes';

const EMOJI = '<a:abcdefghijklmnopqrstuvwxyz12345:123456789012345678>';
const WINNERS = Array.from({ length: 100 }, (_, index) => `4${String(index).padStart(17, '0')}`);

/** 105 prizes for 100 winners: plain ones of 1000 characters, and ones of 1000 typed characters whose emojis resolved much longer. */
const PRIZES = Array.from({ length: 105 }, (_, index) =>
  index % 2 === 0 ? `${index}`.padEnd(1000, 'p') : `${index} ${EMOJI.repeat(60)}`);

function measure(response: PanelResponse, label: string): void {
  const own = countV2Components(jsonOf(response));
  assert.ok(own <= 36, `${label}: ${own} components`);
  const shown = countV2Components(injectReturnButtonIfNeeded(response, context('guild_panel')).components ?? []);
  assert.ok(shown <= 40, `${label}: ${shown} components with the Return row`);
  let characters = 0;
  walk(jsonOf(response), node => {
    if (typeof node.content === 'string') characters += node.content.length;
    if (typeof node.label === 'string') characters += node.label.length;
  });
  assert.ok(characters < 4000, `${label}: ${characters} characters`);
}

/** Every custom emoji in a text is whole: no cut one is left. */
function emojisWhole(text: string): boolean {
  return (text.match(/<a:/g) ?? []).length === (text.match(/<a:[a-z0-9]+:\d+>/g) ?? []).length;
}

test('the Prize List with 5 prizes of 1000 characters on a page fits one message in every mode, with the leftover-prizes row, and marks the cut prizes', () => {
  for (const entryMode of ['button', 'reaction', 'trivia', 'competition'] as const) {
    for (const extraPrizes of ['unclaimed', 'shared'] as const) {
      resetDrafts({ title: `${EMOJI.repeat(40)}`, winnerCount: 100, prizes: [...PRIZES], entryMode, extraPrizes });
      for (const page of [0, 20]) {
        const response = buildPrizeManagerResponse(context('guild_panel'), ID, page);
        measure(response, `${entryMode} ${extraPrizes} page ${page}`);
        const texts = textsOf(response);
        assert.ok(texts.includes('5 prizes more than winners'), texts.slice(0, 300));
        assert.equal((texts.match(/\(longer than shown\)/g) ?? []).length, 5, `${entryMode} page ${page}`);
        assert.ok(emojisWhole(texts));
      }
    }
  }
  resetDrafts({ title: 'Short', winnerCount: 2, prizes: ['Key one', 'Key two'] });
  assert.ok(!textsOf(buildPrizeManagerResponse(context(), ID, 0)).includes('longer than shown'));
});

function ended(fields: Partial<GiveawayRecord> = {}): GiveawayRecord {
  return {
    guildId: GUILD, channelId: '200000000000000001', messageId: '500000000000000009', id: ID, title: EMOJI.repeat(40), prizes: [...PRIZES],
    endTime: Date.now() - 1000, startTime: Date.now() - 3_600_000, creatorId: USER, entryMode: 'button', winnerCount: 100,
    participants: [...WINNERS], winners: [...WINNERS], ended: true, cancelled: false, extraPrizes: 'unclaimed',
    prizeWinners: PRIZES.map((_, index) => WINNERS[index] ?? null), claimedPrizes: WINNERS.slice(0, 50), ...fields,
  };
}

test('the Prize Results panel with long titles, the longest prizes and every row fits one message on every page', () => {
  for (const isEnded of [true, false]) {
    resetStarted();
    assert.ok(addGiveaway(ended({ ended: isEnded }), GUILD));
    for (const page of [0, 10, 20]) {
      const response = buildPrizeResultsResponse(context('guild_panel'), ID, page, 99);
      measure(response, `ended ${isEnded} page ${page}`);
      assert.ok(emojisWhole(textsOf(response)));
    }
  }
  onUnload();
});

/** The prize text of private answers, in order, with each prize's pieces joined. */
function hidden(contents: string[]): string {
  return contents.join('\n').match(/\|\|[^|]*\|\|/g)!.map(part => part.slice(2, -2)).join('');
}

function presser(customId: string, userId: string, admin = false) {
  const replies: any[] = [];
  const interaction = {
    customId, guildId: GUILD, user: { id: userId }, member: { permissions: { has: () => admin } }, deferred: false, replied: false,
    reply: async (payload: any) => { replies.push(payload); interaction.replied = true; },
    followUp: async (payload: any) => { replies.push(payload); },
  };
  return { interaction, replies };
}

function fitsAndWhole(replies: any[], expected: string[], label: string): string {
  const contents = replies.map(reply => reply.content as string);
  assert.ok(contents.length > 1, label);
  for (const content of contents) assert.ok(content.length <= 2000, `${label}: ${content.length}`);
  assert.ok(replies.every(reply => reply.flags === 64), label);
  assert.equal(hidden(contents), expected.join(''), label);
  return contents.join('\n');
}

test('every private answer with the most and longest prizes stays at 2000 characters a message and loses no prize', async () => {
  resetStarted();
  assert.ok(addGiveaway(ended({ extraPrizes: 'shared', winners: [WINNERS[0]], prizeWinners: PRIZES.map(() => WINNERS[0]), claimedPrizes: [] }), GUILD));
  const winner = presser(`gw_claim_prize_btn_${ID}`, WINNERS[0]);
  await handleClaimPrizeButton(client, winner.interaction as any);
  fitsAndWhole(winner.replies, PRIZES, 'winner');

  resetStarted();
  assert.ok(addGiveaway(ended(), GUILD));
  const admin = presser(`gw_claim_prize_btn_${ID}`, USER, true);
  await handleClaimPrizeButton(client, admin.interaction as any);
  const all = fitsAndWhole(admin.replies, PRIZES, 'admin');
  assert.ok(WINNERS.every(id => all.includes(`<@${id}>`)), 'every winner named');

  const lone = presser(`gw_claim_prize_btn_${ID}`, WINNERS[0]);
  resetStarted();
  assert.ok(addGiveaway(ended({ prizes: [PRIZES[1]], winners: [WINNERS[0]], prizeWinners: [WINNERS[0]], winnerCount: 1 }), GUILD));
  await handleClaimPrizeButton(client, lone.interaction as any);
  fitsAndWhole(lone.replies, [PRIZES[1]], 'one long prize');

  resetStarted();
  assert.ok(addGiveaway(ended({ winners: [], prizeWinners: PRIZES.map(() => null) }), GUILD));
  const pressed = presser('', USER);
  assert.equal(await giveawayMainPanel.handleButton!(context('direct_command', pressed.interaction), `detail_${ID}_unclaimed_0`), null);
  fitsAndWhole(pressed.replies, PRIZES, 'prizes without winner');

  resetDrafts({ title: 'Codes', winnerCount: 100, prizes: [...PRIZES] });
  const check = presser(`gw_check_prize_${ID}`, USER);
  await handleCheckPrizeButton(client, check.interaction as any);
  fitsAndWhole(check.replies, PRIZES, 'check prize');
  resetDrafts({ title: 'Codes', winnerCount: 1, prizes: [PRIZES[1]] });
  const checkOne = presser(`gw_check_prize_${ID}`, USER);
  await handleCheckPrizeButton(client, checkOne.interaction as any);
  fitsAndWhole(checkOne.replies, [PRIZES[1]], 'check one long prize');
  onUnload();
});
