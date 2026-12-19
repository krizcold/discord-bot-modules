import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { countV2Components } from '@internal/utils/panel/panelResponseUtils';
import { onUnload } from '../hooks';
import { addGiveaway } from '../manager/data/crud';
import { buildCreatePanelResponse } from '../panels/create';
import { buildDetailPanelResponse } from '../panels/detail';
import { buildMainPanelResponse } from '../panels/main/mainPanel';
import { buildPrizeManagerResponse, buildPrizeResultsResponse } from '../panels/prizeManager';
import { GiveawayRecord } from '../types';
import { GUILD, ID, USER, context, draft, jsonOf, resetDrafts, resetStarted, walk } from './fakes';

type Shown = { label: string; style: number; emoji?: string; disabled: boolean };

function buttons(response: PanelResponse): Shown[] {
  const found: Shown[] = [];
  walk(jsonOf(response), node => {
    if (node.type === 2) found.push({ label: node.label, style: node.style, emoji: node.emoji?.name, disabled: node.disabled === true });
  });
  return found;
}

const button = (response: PanelResponse, label: string) => buttons(response).find(entry => entry.label === label)!;

function record(fields: Partial<GiveawayRecord> = {}): GiveawayRecord {
  return {
    guildId: GUILD, channelId: '200000000000000001', messageId: '500000000000000009', id: ID, title: 'Codes', prizes: ['A', 'B'],
    endTime: Date.now() + 3_600_000, startTime: Date.now() - 1000, creatorId: USER, entryMode: 'button', winnerCount: 2,
    participants: [], winners: [], ended: false, cancelled: false, ...fields,
  };
}

test('the Leaderboard switch of a competition draft is green while ON and grey while OFF', () => {
  const base = { title: 'Quiz', prizes: ['Key'], entryMode: 'competition' as const, triviaQuestion: 'Q', triviaAnswer: 'A' };
  assert.equal(button(buildCreatePanelResponse(context(), draft({ ...base, liveLeaderboard: true })), 'ON').style, ButtonStyle.Success);
  assert.equal(button(buildCreatePanelResponse(context(), draft(base)), 'ON').style, ButtonStyle.Success);
  assert.equal(button(buildCreatePanelResponse(context(), draft({ ...base, liveLeaderboard: false })), 'OFF').style, ButtonStyle.Secondary);
});

test('Save on a ready draft is green beside Start; Set Up on an unfinished draft is the one blue button', () => {
  const ready = buildCreatePanelResponse(context(), draft({ title: 'Nitro', prizes: ['Key'] }));
  assert.deepEqual([button(ready, 'Save').style, button(ready, 'Start').style], [ButtonStyle.Success, ButtonStyle.Success]);
  const unfinished = buildCreatePanelResponse(context(), draft());
  assert.deepEqual(buttons(unfinished).filter(entry => entry.style === ButtonStyle.Primary).map(entry => entry.label), ['Set Up']);
});

test('in the Prize Manager a set prize is green, an empty winner place grey with the warning sign, an empty place past the winners grey without it', () => {
  resetDrafts({ title: 'Codes', winnerCount: 3, prizes: ['A', '', ''] });
  const three = buildPrizeManagerResponse(context(), ID, 0);
  assert.deepEqual(['Edit #1', 'Set #2', 'Set #3'].map(label => [button(three, label).style, button(three, label).emoji]), [
    [ButtonStyle.Success, undefined], [ButtonStyle.Secondary, '⚠️'], [ButtonStyle.Secondary, '⚠️'],
  ]);
  resetDrafts({ title: 'Codes', winnerCount: 1, prizes: ['A', '', 'C'] });
  const extra = buildPrizeManagerResponse(context(), ID, 0);
  assert.deepEqual(['Edit #1', 'Set #2', 'Edit #3'].map(label => [button(extra, label).style, button(extra, label).emoji]), [
    [ButtonStyle.Success, undefined], [ButtonStyle.Secondary, undefined], [ButtonStyle.Success, undefined],
  ]);
});

test('Finish Now on a running giveaway is green, Cancel beside it red', () => {
  const running = buildDetailPanelResponse(context(), record());
  assert.deepEqual([button(running, 'Finish Now').style, button(running, 'Cancel').style], [ButtonStyle.Success, ButtonStyle.Danger]);
});

test('every staff panel of the module, at its usual states, has one blue button at most and 36 components of its own at most', async () => {
  const panels: Array<[string, PanelResponse]> = [];
  const quiz = { triviaQuestion: 'Q', triviaAnswer: 'A' };
  for (const entryMode of ['button', 'reaction', 'trivia', 'competition'] as const) {
    for (const fields of [{}, { title: 'Nitro', prizes: ['Key'], ...quiz }, { title: 'Nitro', winnerCount: 3, prizes: ['A'], ...quiz }, { title: 'N', prizes: ['A', 'B', 'C'], ...quiz }]) {
      panels.push([`create ${entryMode} ${JSON.stringify(fields)}`, buildCreatePanelResponse(context(), draft({ ...fields, entryMode }))]);
    }
  }
  for (const prizes of [[], ['A'], ['A', 'B', 'C', 'D', 'E', 'F', 'G']]) {
    resetDrafts({ title: 'Codes', winnerCount: 5, prizes });
    for (const page of [0, 1]) panels.push([`prize manager ${prizes.length} page ${page}`, buildPrizeManagerResponse(context(), ID, page)]);
  }
  const states: Array<Partial<GiveawayRecord>> = [
    {}, { prizes: ['A'] }, { ended: true, winners: [USER], prizeWinners: [USER, null] }, { cancelled: true }, { ended: true, prizes: [] },
  ];
  for (const state of states) panels.push([`detail ${JSON.stringify(state)}`, buildDetailPanelResponse(context(), record(state))]);
  resetStarted();
  assert.ok(addGiveaway(record({ ended: true, winners: [USER], prizeWinners: [USER, null] }), GUILD));
  panels.push(['prize results', buildPrizeResultsResponse(context(), ID, 0, 0)]);
  resetDrafts({ title: 'Draft' });
  panels.push(['main list', await buildMainPanelResponse(context(), 0)]);
  onUnload();
  resetStarted();

  assert.ok(panels.length > 25);
  for (const [name, response] of panels) {
    const blue = buttons(response).filter(entry => entry.style === ButtonStyle.Primary).map(entry => entry.label);
    assert.ok(blue.length <= 1, `${name}: ${blue.join(', ')}`);
    assert.ok(countV2Components(jsonOf(response)) <= 36, name);
  }
});
