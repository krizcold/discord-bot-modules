import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import { countV2Components, injectReturnButtonIfNeeded } from '@internal/utils/panel/panelResponseUtils';
import { onUnload } from '../hooks';
import { handleClaimPrizeButton } from '../handlers/live/claim';
import { addGiveaway, getGiveaway } from '../manager/data/crud';
import { prizeWinnersOf } from '../manager/prizes';
import { processEndedGiveaway } from '../manager/scheduling/ending';
import { buildCreatePanelResponse } from '../panels/create';
import giveawayMainPanel from '../panels/main/mainPanel';
import { buildPrizeManagerResponse, buildPrizeResultsResponse } from '../panels/prizeManager';
import { ExtraPrizes, GiveawayRecord } from '../types';
import { GUILD, ID, USER, WEB_USER, buttonsOf, client, context, draft, fakeChannel, jsonOf, resetDrafts, resetStarted, stored, textsOf, walk, webAdapter } from './fakes';

const W1 = '400000000000000001';
const W2 = '400000000000000002';
const PRIZES = ['Gold code', 'Silver code', 'Bronze code'];

function record(fields: Partial<GiveawayRecord> = {}): GiveawayRecord {
  return {
    guildId: GUILD, channelId: '200000000000000001', messageId: '500000000000000009', id: ID, title: 'Codes', prizes: [...PRIZES],
    endTime: Date.now() - 1000, startTime: Date.now() - 3_600_000, creatorId: USER, entryMode: 'button', winnerCount: 2,
    participants: [W1, W2], winners: [], ended: false, cancelled: false, ...fields,
  };
}

/** Ends a stored giveaway through the module's own end, with the draw in the order the entries came. */
async function end(fields: Partial<GiveawayRecord>, unfetchable: string[] = []) {
  resetStarted();
  assert.ok(addGiveaway(record(fields), GUILD));
  const channel = fakeChannel();
  const users = client.users as any;
  const channels = client.channels as any;
  const fetchUser = users.fetch;
  const fetchChannel = channels.fetch;
  users.fetch = async (id: string) => {
    if (unfetchable.includes(id)) throw new Error('Unknown User');
    return { id, tag: `user${id.slice(-1)}`, toString: () => `<@${id}>` };
  };
  channels.fetch = async () => channel.channel;
  const random = mock.method(Math, 'random', () => 0.999);
  try {
    await processEndedGiveaway(client, ID, GUILD);
  } finally {
    random.mock.restore();
    users.fetch = fetchUser;
    channels.fetch = fetchChannel;
  }
  return { giveaway: getGiveaway(ID, GUILD)!, sent: channel.sends };
}

function claim(userId: string) {
  const replies: any[] = [];
  const interaction = {
    customId: `gw_claim_prize_btn_${ID}`, guildId: GUILD, user: { id: userId }, member: { permissions: { has: () => false } },
    reply: async (payload: unknown) => {
      replies.push(payload);
    },
    followUp: async (payload: unknown) => {
      replies.push(payload);
    },
  };
  return { interaction, replies };
}

async function claimed(userId: string): Promise<string> {
  const { interaction, replies } = claim(userId);
  await handleClaimPrizeButton(client, interaction as any);
  return replies.map(reply => reply.content).join('\n');
}

function sentText(payload: any): string {
  const texts: string[] = [];
  walk(payload.components.map((component: any) => (component.toJSON ? component.toJSON() : component)), node => {
    if (typeof node.content === 'string') texts.push(node.content);
    if (typeof node.label === 'string') texts.push(node.label);
  });
  return texts.join('\n');
}

test('the Prize List panel has the choice for prizes without a winner: two buttons, the chosen one green, one line under them', async () => {
  resetDrafts({ title: 'Codes', winnerCount: 2, prizes: [...PRIZES] });
  const choice = (response: Parameters<typeof buttonsOf>[0]) => buttonsOf(response).filter(button => button.id.includes('_extra_')).map(button => [button.label, button.style]);
  const before = buildPrizeManagerResponse(context(), ID, 0);
  assert.deepEqual(choice(before), [['Keep Unclaimed', ButtonStyle.Success], ['Share Among Winners', ButtonStyle.Secondary]]);
  assert.ok(textsOf(before).includes('**Prizes without a winner**\n'.trim()));
  assert.ok(textsOf(before).includes('-# A prize without a winner stays unclaimed: Prize Results keeps it for you to use again.'));

  const shared = (await giveawayMainPanel.handleButton!(context(), `create_${ID}_extra_shared_0`))!;
  assert.equal(stored()!.extraPrizes, 'shared');
  assert.deepEqual(choice(shared), [['Keep Unclaimed', ButtonStyle.Secondary], ['Share Among Winners', ButtonStyle.Success]]);
  assert.ok(textsOf(shared).includes('-# A prize without a winner goes to the winners in order, one each, starting again from the first.'));
  assert.match(textsOf(buildCreatePanelResponse(context(), stored()!)), /ℹ️ 1 prize more than winners: it goes to the winners in order, one each\./);

  const web = await webAdapter().handleWebUIButton('giveaway', `panel_giveaway_btn_create_${ID}_extra_unclaimed_0`, WEB_USER, GUILD);
  assert.equal(web.success, true, web.error);
  assert.equal(stored()!.extraPrizes, 'unclaimed');
});

test('ended with shared: winner 1 holds prizes 1 and 3, winner 2 prize 2, and a claim shows both of winner 1', async () => {
  const { giveaway, sent } = await end({ extraPrizes: 'shared' });
  assert.deepEqual(giveaway.prizeWinners, [W1, W2, W1]);
  assert.deepEqual(giveaway.winners, [W1, W2]);
  const one = await claimed(W1);
  assert.ok(one.includes('||Gold code||') && one.includes('||Bronze code||') && !one.includes('Silver'), one);
  assert.match(one, /You won 2 prizes/);
  const two = await claimed(W2);
  assert.ok(two.includes('||Silver code||') && !two.includes('Gold') && !two.includes('Bronze'), two);
  assert.deepEqual(getGiveaway(ID, GUILD)!.claimedPrizes, [W1, W2]);
  assert.match(sentText(sent[0]), /claim your prizes\./);
  assert.ok(!sentText(sent[0]).includes('code'), 'the ended message names no prize');
  onUnload();
});

test('ended with unclaimed: prize 3 is listed without a winner, never in the panel, and the grey button shows it only privately', async () => {
  const { giveaway, sent } = await end({});
  assert.deepEqual(giveaway.prizeWinners, [W1, W2, null]);
  assert.match(sentText(sent[0]), /claim your prize\./);
  assert.ok(!(await claimed(W1)).includes('Bronze'));

  const results = buildPrizeResultsResponse(context(), ID, 0, 0);
  const shown = textsOf(results);
  assert.ok(shown.includes('**3.** *No winner*'), shown);
  assert.ok(!shown.includes('Bronze'), shown);
  assert.ok(shown.includes('ℹ️ 1 prize has no winner'), shown);
  const button = buttonsOf(results).find(entry => entry.label === 'Prizes Without Winner')!;
  assert.equal(button.style, ButtonStyle.Secondary);
  assert.equal(button.id, `panel_giveaway_btn_detail_${ID}_unclaimed_0`);

  const replies: any[] = [];
  const pressed = { deferred: false, replied: false, reply: async (payload: unknown) => { replies.push(payload); }, followUp: async (payload: unknown) => { replies.push(payload); } };
  const answer = await giveawayMainPanel.handleButton!(context('direct_command', pressed), `detail_${ID}_unclaimed_0`);
  assert.equal(answer, null);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, 64);
  assert.ok(replies[0].content.includes('**3.** ||Bronze code||') && !replies[0].content.includes('Gold'), replies[0].content);

  const web = await webAdapter().handleWebUIButton('giveaway', button.id, WEB_USER, GUILD);
  assert.equal(web.success, true, web.error);
  const modal = (web.data as any).modal;
  assert.ok(modal, JSON.stringify(web.data));
  assert.equal((web as any).liveUpdate, undefined);
  assert.equal(modal.components[0].components[0].value, '3. Bronze code');
  const back = await webAdapter().handleWebUIModal('giveaway', `unclaimed_${ID}_0`, { unclaimed_0: '3. Bronze code' }, WEB_USER, GUILD);
  assert.equal(back.success, true, back.error);
  assert.ok(!JSON.stringify(back.data).includes('Bronze'));
  onUnload();
});

test('three places and one entry: unclaimed leaves places 2 and 3 without a winner, shared gives the one winner all three', async () => {
  for (const [mode, owners] of [['unclaimed', [W1, null, null]], ['shared', [W1, W1, W1]]] as Array<[ExtraPrizes, Array<string | null>]>) {
    const { giveaway, sent } = await end({ extraPrizes: mode, winnerCount: 3, participants: [W1] });
    assert.deepEqual(giveaway.prizeWinners, owners, mode);
    const prizes = await claimed(W1);
    assert.equal(PRIZES.filter(prize => prizes.includes(`||${prize}||`)).length, mode === 'shared' ? 3 : 1, prizes);
    assert.match(sentText(sent[0]), mode === 'shared' ? /claim your prizes\./ : /claim your prize\./);
    onUnload();
  }
});

test('a competition with fewer correct answers than places hands out prizes by place, in both choices', async () => {
  for (const [mode, owners] of [['unclaimed', [W2, W1, null]], ['shared', [W2, W1, W2]]] as Array<[ExtraPrizes, Array<string | null>]>) {
    const { giveaway } = await end({ extraPrizes: mode, entryMode: 'competition', winnerCount: 3, participants: [W1, W2], competitionPlacements: { [W1]: 1, [W2]: 0 } });
    assert.deepEqual(giveaway.prizeWinners, owners, mode);
    onUnload();
  }
});

test('a competition placer who cannot be fetched leaves their place empty; the others keep the prize of their place', async () => {
  const W3 = '400000000000000003';
  for (const [mode, owners] of [['unclaimed', [null, W2, W3]], ['shared', [W2, W2, W3]]] as Array<[ExtraPrizes, Array<string | null>]>) {
    const { giveaway } = await end(
      { extraPrizes: mode, entryMode: 'competition', winnerCount: 3, participants: [W1, W2, W3], competitionPlacements: { [W1]: 0, [W2]: 1, [W3]: 2 } },
      [W1],
    );
    assert.deepEqual(giveaway.prizeWinners, owners, mode);
    assert.deepEqual(giveaway.winners, [W2, W3], mode);
    onUnload();
  }
});

test('no entry at all: every prize stays without a winner in both choices, and the ended message has no claim button', async () => {
  for (const mode of ['unclaimed', 'shared'] as ExtraPrizes[]) {
    const { giveaway, sent } = await end({ extraPrizes: mode, participants: [] });
    assert.deepEqual(giveaway.prizeWinners, [null, null, null], mode);
    assert.match(sentText(sent[0]), /no participants/);
    assert.ok(!sentText(sent[0]).includes('Claim Prize'), mode);
    const results = buildPrizeResultsResponse(context(), ID, 0, 0);
    assert.ok(buttonsOf(results).some(button => button.label === 'Prizes Without Winner'), mode);
    assert.ok(!textsOf(results).includes('code'), mode);
    onUnload();
  }
});

test('a giveaway stored before this change reads as unclaimed, and one that ended then keeps its winners and prizes', async () => {
  const running = await end({ winnerCount: 1, participants: [W1] });
  assert.equal((running.giveaway as any).extraPrizes, undefined);
  assert.deepEqual(running.giveaway.prizeWinners, [W1, null, null]);
  onUnload();

  const old = record({ ended: true, winners: [W1, W2], prizeAssignments: { [W1]: 'Silver code', [W2]: 'Gold code' }, claimedPrizes: [W2] });
  assert.deepEqual(prizeWinnersOf(old), [W2, W1, null]);
  resetStarted();
  assert.ok(addGiveaway(old, GUILD));
  const prizes = await claimed(W1);
  assert.ok(prizes.includes('||Silver code||') && !prizes.includes('Gold'), prizes);
  const shown = textsOf(buildPrizeResultsResponse(context(), ID, 0, 0));
  assert.ok(shown.includes(`**1.** <@${W2}>`) && shown.includes('**3.** *No winner*') && !shown.includes('Bronze'), shown);
});

test('the draft panel and the Prize List panel stay at 36 components of their own in every mode, 40 with the Return row', () => {
  const big = { title: '🎉'.repeat(50), winnerCount: 100, prizes: Array.from({ length: 120 }, (_, index) => `${index}`.repeat(200)), extraPrizes: 'shared' as const };
  for (const mode of ['button', 'reaction', 'trivia', 'competition'] as const) {
    resetDrafts({ ...big, entryMode: mode });
    for (const response of [buildCreatePanelResponse(context('guild_panel'), draft({ ...big, entryMode: mode }), 'n'.repeat(300)), buildPrizeManagerResponse(context('guild_panel'), ID, 20)]) {
      const own = countV2Components(jsonOf(response));
      const shown = countV2Components(injectReturnButtonIfNeeded(response, context('guild_panel')).components ?? []);
      assert.ok(own <= 36 && shown <= 40, `${mode}: ${own}, ${shown}`);
    }
  }
});
