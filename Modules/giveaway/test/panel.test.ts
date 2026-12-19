import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { ButtonStyle } from 'discord.js';
import { countV2Components, injectReturnButtonIfNeeded } from '@internal/utils/panel/panelResponseUtils';
import { onUnload } from '../hooks';
import { openForm } from '../form/open';
import { activeTimers } from '../manager/cache';
import { buildCreatePanelResponse } from '../panels/create';
import giveawayMainPanel from '../panels/main/mainPanel';
import { buildPrizeManagerResponse } from '../panels/prizeManager';
import { FormField } from '../types';
import { ID, allDrafts, buttonsOf, client, context, customIds, draft, fakeChannel, jsonOf, partsOf, resetDrafts, resetStarted, startedGiveaways, storeRaw, stored, submitted, text, textsOf, walk } from './fakes';
import { handleEditModalSubmit } from '../handlers/createEdit/editModal';

const READY = { title: 'Nitro', prizes: ['Key'] };
const press = async (action: string, interaction: unknown = null) => (await giveawayMainPanel.handleButton!(context('direct_command', interaction), `create_${ID}_${action}`))!;
const statusLine = (response: Parameters<typeof textsOf>[0]) => textsOf(response).split('\n')[1];

test('Create in the list opens the panel as before, with a blue Set Up first in the bottom row', async () => {
  resetDrafts();
  const response = (await giveawayMainPanel.handleButton!(context(), 'create'))!;
  const made = allDrafts()[0];
  const bottom = buttonsOf(response).slice(-4);
  assert.deepEqual(bottom.map(button => [button.label, button.style, button.disabled]), [
    ['Set Up', ButtonStyle.Primary, false], ['Back', ButtonStyle.Secondary, false], ['Delete', ButtonStyle.Danger, false], ['Not Ready', ButtonStyle.Secondary, true],
  ]);
  assert.equal(bottom[0].id, `gw_edit_setup_${made.id}`);
  assert.match(textsOf(response), /⚠️ Draft: missing Title, Prize/);
});

test('once ready, Set Up becomes a grey Edit All beside a green Save and Start, five buttons in the row', () => {
  const response = buildCreatePanelResponse(context(), draft(READY));
  assert.match(textsOf(response), /🟡 Ready to start/);
  assert.deepEqual(buttonsOf(response).slice(-5).map(button => [button.label, button.style]), [
    ['Back', ButtonStyle.Secondary], ['Delete', ButtonStyle.Danger], ['Edit All', ButtonStyle.Secondary], ['Save', ButtonStyle.Success], ['Start', ButtonStyle.Success],
  ]);
});

test('the Prize button opens the text box; with several winners a grey Prize List button stands in its own row under the fields', () => {
  const one = buildCreatePanelResponse(context(), draft(READY));
  assert.equal(buttonsOf(one).find(button => button.label === '1/1 set')!.id, `gw_edit_prize_${ID}`);
  assert.ok(textsOf(one).includes('**🎁 Prize**') && !textsOf(one).includes('**🎁 Prize** ⚠️'));
  assert.equal(buttonsOf(one).some(button => button.label === 'Prize List'), false);
  assert.ok(buttonsOf(buildCreatePanelResponse(context(), draft({ title: 'Nitro' }))).some(button => button.label === '0/1 set'));

  const several = buildCreatePanelResponse(context(), draft({ winnerCount: 3, prizes: ['A', 'B'], entryMode: 'trivia' }));
  assert.equal(statusLine(several), '⚠️ Draft: missing Title, Prize (2 of 3 set), Q&A');
  const parts = jsonOf(several)[0].components;
  const row = parts.findIndex((part: any) => part.type === 1 && part.components[0].label === 'Prize List');
  assert.equal(parts[row - 1].accessory.custom_id, `gw_edit_winners_${ID}`);
  assert.deepEqual(parts[row].components.map((button: any) => [button.label, button.style, button.emoji.name, button.custom_id]), [
    ['Prize List', ButtonStyle.Secondary, '📋', `panel_giveaway_btn_create_${ID}_prizes`],
  ]);
  assert.equal(buttonsOf(several).find(button => button.label === '2/3 set')!.id, `gw_edit_prize_${ID}`);
  for (const label of ['Untitled Giveaway', '1h', '3', 'Not set', 'Unlimited']) assert.ok(buttonsOf(several).some(button => button.label === label), label);
});

test('one winner with two prizes: the button says 2/1 set without the warning, one information line says what happens to the extra one, Start is on, the Prize List row shows, 36 components at most in every mode', () => {
  for (const mode of ['button', 'reaction', 'trivia', 'competition'] as const) {
    const response = buildCreatePanelResponse(context('guild_panel'), draft({ title: 'Nitro', winnerCount: 1, prizes: ['One', 'prize'], entryMode: mode, reactionDisplayEmoji: '🎉', reactionIdentifier: '🎉', triviaQuestion: 'Q', triviaAnswer: 'A' }));
    assert.ok(buttonsOf(response).some(button => button.label === '2/1 set'), mode);
    assert.ok(textsOf(response).includes('**🎁 Prize**') && !textsOf(response).includes('**🎁 Prize** ⚠️'), mode);
    assert.deepEqual(textsOf(response).split('\n').slice(1, 3), ['🟡 Ready to start', 'ℹ️ 1 prize more than winners: it stays unclaimed, and Prize Results keeps it for you to use again.'], mode);
    assert.equal(textsOf(response).split('\n').filter(line => line.startsWith('ℹ️')).length, 1, mode);
    assert.deepEqual(buttonsOf(response).slice(-1).map(button => [button.label, button.disabled]), [['Start', false]], mode);
    assert.ok(buttonsOf(response).some(button => button.label === 'Prize List'), mode);
    assert.ok(countV2Components(jsonOf(response)) <= 36, mode);
  }
});

test('a refused value locks Start and Save: its button shows what was typed with the warning, and a fix unlocks it', async () => {
  resetDrafts({ ...READY, status: 'ready' });
  await handleEditModalSubmit(client, submitted(`gw_modal_duration_${ID}`, [{ type: 1, id: 1, components: [{ type: 4, id: 2, custom_id: 'duration', value: 'a very long time from now' }] }]).interaction);
  const locked = buildCreatePanelResponse(context(), stored()!);
  assert.equal(stored()!.status, 'draft');
  assert.equal(stored()!.durationMs, 3_600_000);
  assert.deepEqual(textsOf(locked).split('\n').slice(1, 3), [
    '⚠️ Draft: missing Duration',
    '⚠️ **Duration** was not understood: write it like 1h 30m, 1.5h, 2 days, or 90 for minutes.',
  ]);
  assert.ok(textsOf(locked).includes('**⏱️ Duration** ⚠️'));
  assert.ok(buttonsOf(locked).some(button => button.label === 'a very long time f..'));
  assert.deepEqual(buttonsOf(locked).slice(-1).map(button => [button.label, button.disabled]), [['Not Ready', true]]);
  assert.equal(buttonsOf(locked).some(button => button.label === 'Start' || button.label === 'Save'), false);

  const channel = fakeChannel();
  const pressed = await press('start', channel.interaction);
  assert.equal(channel.sends.length, 0);
  assert.match(textsOf(pressed), /Draft: missing Duration/);
  await press('ready');
  assert.equal(stored()!.status, 'draft');

  await handleEditModalSubmit(client, submitted(`gw_modal_duration_${ID}`, [{ type: 1, id: 1, components: [{ type: 4, id: 2, custom_id: 'duration', value: '2h' }] }]).interaction);
  const unlocked = buildCreatePanelResponse(context(), stored()!);
  assert.match(textsOf(unlocked), /🟡 Ready to start/);
  assert.deepEqual(buttonsOf(unlocked).slice(-1).map(button => [button.label, button.disabled]), [['Start', false]]);
});

test('a refused value of another way to enter locks nothing; an unknown name in the shared field of the present mode does', () => {
  const other = draft({ ...READY, refused: { emoji: { typed: 'nope', reason: '**Emoji** was not understood: x' }, qa: { typed: 'q', reason: 'r' } } });
  assert.match(textsOf(buildCreatePanelResponse(context(), other)), /🟡 Ready to start/);
  const reaction = { ...other, entryMode: 'reaction' as const, reactionDisplayEmoji: '🎉', reactionIdentifier: '🎉' };
  assert.equal(statusLine(buildCreatePanelResponse(context(), reaction)), '⚠️ Draft: missing Emoji');
  const quiz = draft({ ...READY, entryMode: 'trivia', triviaQuestion: 'Q', triviaAnswer: 'A', refused: { settings: { typed: 'Colour: red', reason: '"Colour" is not one of ...' } } });
  assert.equal(statusLine(buildCreatePanelResponse(context(), quiz)), '⚠️ Draft: missing Duration, winners and attempts');
});

test('three prizes and two winners: the draft starts with the information line, and the giveaway keeps all three prizes', async () => {
  resetDrafts({ title: 'Codes', winnerCount: 3, prizes: ['A', 'B', 'C'] });
  resetStarted();
  assert.match(textsOf(buildCreatePanelResponse(context(), stored()!)), /🟡 Ready to start/);
  await handleEditModalSubmit(client, submitted(`gw_modal_winners_${ID}`, [{ type: 1, id: 1, components: [{ type: 4, id: 2, custom_id: 'winners', value: '2' }] }]).interaction);
  assert.deepEqual(stored()!.prizes, ['A', 'B', 'C']);
  const panel = buildCreatePanelResponse(context(), stored()!);
  assert.deepEqual(textsOf(panel).split('\n').slice(1, 3), ['🟡 Ready to start', 'ℹ️ 1 prize more than winners: it stays unclaimed, and Prize Results keeps it for you to use again.']);
  assert.ok(buttonsOf(panel).some(button => button.label === '3/2 set'));
  assert.ok(!textsOf(panel).includes('⚠️'), textsOf(panel));
  assert.equal(partsOf(openForm(stored()!, 'prize', false))[0][3], 'A\nB\nC');
  const channel = fakeChannel();
  await press('start', channel.interaction);
  assert.equal(channel.sends.length, 1);
  assert.deepEqual(startedGiveaways().map(entry => [entry.prizes, (entry as any).extraPrizes]), [[['A', 'B', 'C'], 'unclaimed']]);
  onUnload();
  resetStarted();
});

test('two presses of Start on one draft post one giveaway; the second press says it is already being started', async () => {
  resetDrafts({ ...READY, durationMs: 7_200_000 });
  const channel = fakeChannel({ hold: true });
  const first = press('start', channel.interaction);
  await new Promise(resolve => setImmediate(resolve));
  const second = await press('start', channel.interaction);
  assert.match(textsOf(second), /This giveaway is already being started\./);
  channel.release();
  const done = await first;
  assert.equal(channel.sends.length, 1);
  assert.equal(channel.sends[0].nonce, ID.replace(/-/g, '').slice(0, 25));
  assert.equal(channel.sends[0].enforceNonce, true);
  assert.equal((done as any).closePanel, true);
  assert.deepEqual(startedGiveaways().map(entry => [entry.id, entry.prizes]), [[ID, ['Key']]]);
  assert.equal(stored(), undefined);
  const third = await press('start', channel.interaction);
  assert.equal(channel.sends.length, 1);
  assert.match(textsOf(third), /Giveaway not found/);
  assert.equal(activeTimers.has(ID), true);
  onUnload();
  assert.equal(activeTimers.has(ID), false);
});

test('a giveaway Discord refuses to post stays a draft, and the panel says why', async () => {
  resetDrafts(READY);
  resetStarted();
  const channel = fakeChannel({ fail: 'Missing Permissions' });
  const response = await press('start', channel.interaction);
  assert.equal(channel.sends.length, 1);
  assert.ok(stored());
  assert.ok(textsOf(response).includes('❌ The giveaway was not posted: Missing Permissions. It is still a draft.'), textsOf(response));
  assert.ok(buttonsOf(response).some(button => button.label === 'Start'));
});

test('a draft in the shape stored before this change opens, fills Edit All and starts', async () => {
  const before = {
    id: ID, guildId: '100000000000000001', createdAt: 1765929600000, createdBy: '300000000000000001', status: 'ready', title: 'Old quiz',
    prizes: ['Gift card', 'Sticker'], durationMs: 86_400_000, winnerCount: 2, entryMode: 'competition', participants: [], winners: [],
    ended: false, cancelled: false, triviaQuestion: 'Capital of France?', triviaAnswer: 'Paris', maxTriviaAttempts: -1, liveLeaderboard: false,
  };
  storeRaw(before);
  resetStarted();
  assert.match(textsOf(buildCreatePanelResponse(context(), stored()!)), /🟡 Ready to start/);
  assert.deepEqual(partsOf(openForm(stored()!, 'setup', false)).map(part => part[3]), [
    'Old quiz', 'Duration: 1d\nWinners: 2\nAttempts: unlimited', 'competition_quiet', 'Capital of France?\nParis', 'Gift card\nSticker',
  ]);
  const channel = fakeChannel();
  await press('start', channel.interaction);
  assert.equal(channel.sends.length, 1);
  assert.equal(startedGiveaways().find(entry => entry.id === ID)?.liveLeaderboard, false);
  onUnload();
});

const ALL_REFUSED: Partial<Record<FormField, { typed: string; reason: string }>> = Object.fromEntries(
  (['title', 'duration', 'winners', 'mode', 'prize', 'question', 'answer', 'attempts', 'emoji', 'settings', 'qa'] as FormField[])
    .map(field => [field, { typed: 'x'.repeat(4000), reason: `**${field}** ${'r'.repeat(200)}` }]),
);

function largest() {
  return draft({ title: '🎉'.repeat(50), winnerCount: 100, prizes: ['p'.repeat(1000), 'q'.repeat(1000)], entryMode: 'competition', refused: ALL_REFUSED });
}

test('the largest create panel, with the Prize List row and a notice, has 36 components of its own at most, 40 with the Return row of the bot, and under 4000 characters', () => {
  for (const mode of ['button', 'reaction', 'trivia', 'competition'] as const) {
    const response = buildCreatePanelResponse(context('guild_panel'), { ...largest(), entryMode: mode }, 'n'.repeat(300));
    assert.ok(buttonsOf(response).some(button => button.label === 'Prize List'));
    const own = countV2Components(jsonOf(response));
    assert.ok(own <= 36, `${mode}: ${own}`);
    const shown = countV2Components(injectReturnButtonIfNeeded(response, context('guild_panel')).components ?? []);
    assert.ok(shown === own + 4 && shown <= 40, `${mode}: ${shown} with the Return row`);
    let characters = 0;
    walk(jsonOf(response), node => {
      if (typeof node.content === 'string') characters += node.content.length;
      if (typeof node.label === 'string') characters += node.label.length;
    });
    assert.ok(characters < 4000, `${mode}: ${characters}`);
  }
});

test('every id the panels and forms make is under 100 characters, and every form value fits its field', async () => {
  resetDrafts(largest());
  const ids = [
    ...customIds(jsonOf(buildCreatePanelResponse(context(), largest()))),
    ...customIds(jsonOf(buildPrizeManagerResponse(context(), ID, 19))),
    ...customIds(jsonOf(await giveawayMainPanel.callback(context()))),
  ];
  for (const mode of ['button', 'reaction', 'trivia', 'competition'] as const) {
    for (const type of ['setup', 'trivia_qa', 'title', 'prize', 'duration', 'winners', 'reaction', 'trivia_attempts']) {
      for (const web of [false, true]) {
        const modal = openForm({ ...largest(), entryMode: mode }, type, web)!.toJSON() as any;
        ids.push(...customIds(modal));
        assert.ok(modal.components.length <= 5);
        walk(modal, node => {
          const max = node.max_length ?? node.maxLength;
          if (typeof node.value === 'string' && max !== undefined) assert.ok(node.value.length <= max, `${mode} ${type} ${node.custom_id ?? node.customId}`);
        });
      }
    }
  }
  assert.ok(ids.length > 20);
  for (const id of ids) assert.ok(id.length < 100, id);
  assert.ok(ids.some(id => id.startsWith('gw_edit_setup_')));
});

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sources(full);
    return /\.(ts|json)$/.test(entry.name) ? [full] : [];
  });
}

test('no name of the test copy is left in the module, and the module starts no timer when it loads', () => {
  const root = path.join(__dirname, '..');
  const copy = [/\bgwt_/, /giveaway-test/, /GiveawayTest/, /\(test\)/, /test-pending/, /test-giveaways/, /test-user-data/];
  const files = sources(root);
  assert.ok(files.length > 40);
  for (const file of files) {
    const body = fs.readFileSync(file, 'utf8');
    for (const pattern of copy) assert.equal(pattern.test(body), false, `${path.relative(root, file)}: ${pattern}`);
    assert.equal(/setInterval\(/.test(body), false, path.relative(root, file));
  }
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'module.json'), 'utf8')).dataSchema.files.map((file: { id: string }) => file.id);
  assert.deepEqual(schema, ['giveaways.json', 'userGiveawayData.json', 'pending-giveaways.json']);
  assert.equal(fs.existsSync(path.join(root, 'events', 'clientReady', 'giveawayStartupSync.ts')), false);
});
