import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onUnload } from '../hooks';
import { openForm } from '../form/open';
import { isReadyToStart } from '../form/status';
import { handleEditModalSubmit } from '../handlers/createEdit/editModal';
import { buildCreatePanelResponse } from '../panels/create';
import giveawayMainPanel from '../panels/main/mainPanel';
import { settingSource } from '../utils/configUtils';
import { StoredPendingGiveaway } from '../types';
import { ID, client, context, draft, fakeChannel, jsonOf, partsOf, resetDrafts, resetStarted, startedGiveaways, stored, submitted, text, textsOf, walk } from './fakes';

const READY = { title: 'Nitro', prizes: ['Key'], entryMode: 'reaction' as const };
const press = async (action: string, interaction: unknown = null) => (await giveawayMainPanel.handleButton!(context('direct_command', interaction), `create_${ID}_${action}`))!;
const readSetting = settingSource.read;

function withSetting(value: unknown, run: () => Promise<void> | void) {
  settingSource.read = (key, guildId) => (key === 'defaultReactionEmoji' ? value : readSetting(key, guildId));
  return Promise.resolve(run()).finally(() => {
    settingSource.read = readSetting;
  });
}

function emojiField(pending: StoredPendingGiveaway) {
  const response = buildCreatePanelResponse(context(), pending);
  let found: { label: string; emoji: string; text: string } | undefined;
  walk(jsonOf(response), node => {
    if (node.type === 9 && node.accessory?.custom_id === `gw_edit_reaction_${ID}`) {
      found = { label: node.accessory.label, emoji: node.accessory.emoji?.id ?? node.accessory.emoji?.name, text: node.components[0].content };
    }
  });
  const bottom = (jsonOf(response)[0].components.at(-1).components as any[]).map(button => [button.label, button.disabled === true]);
  return { ...found!, status: textsOf(response).split('\n')[1], bottom };
}

async function start(): Promise<{ identifier?: string; display?: string; sent: string }> {
  resetStarted();
  const channel = fakeChannel();
  await press('start', channel.interaction);
  assert.equal(channel.sends.length, 1);
  const started = startedGiveaways().find(entry => entry.id === ID)!;
  const result = { identifier: started.reactionIdentifier, display: started.reactionDisplayEmoji, sent: JSON.stringify(channel.sends[0]) };
  onUnload();
  resetStarted();
  return result;
}

test('a reaction draft with no emoji is ready: the Emoji field shows the default 🎉 without a warning, Start is on, and it starts with 🎉', async () => {
  const pending = draft(READY);
  assert.equal(isReadyToStart(pending), true);
  const field = emojiField(pending);
  assert.deepEqual([field.text, field.label, field.emoji, field.status], ['**😀 Emoji**', 'Default', '🎉', '🟡 Ready to start']);
  assert.deepEqual(field.bottom.at(-1), ['Start', false]);
  resetDrafts(READY);
  const started = await start();
  assert.deepEqual([started.identifier, started.display], ['🎉', '🎉']);
  assert.ok(started.sent.includes('React with 🎉 to participate.'), started.sent);
});

test('the server setting changes the default, a :name: of a standard emoji too; the giveaway starts with it', async () => {
  await withSetting('🔥', async () => {
    assert.deepEqual([emojiField(draft(READY)).emoji, emojiField(draft(READY)).label], ['🔥', 'Default']);
    resetDrafts(READY);
    const started = await start();
    assert.deepEqual([started.identifier, started.display], ['🔥', '🔥']);
  });
  await withSetting(':tada:', () => {
    assert.equal(emojiField(draft(READY)).emoji, '🎉');
  });
  await withSetting(':star:', () => {
    assert.equal(emojiField(draft(READY)).emoji, '⭐');
  });
  for (const single of ['👍🏽', '🇺🇸', '👨‍👩‍👧']) {
    await withSetting(single, () => {
      assert.equal(emojiField(draft(READY)).emoji, single);
    });
  }
});

test('a setting that is not an emoji the bot can use falls back to 🎉', async () => {
  for (const value of ['not an emoji', 'hello', 'ab!', '🎉🎉', '👍👎', '🔥 🔥', '', '   ', 42, null, true, ['🔥'], '<:gone:123456789012345678>', 'gone:123456789012345678']) {
    await withSetting(value, async () => {
      const field = emojiField(draft(READY));
      assert.deepEqual([field.emoji, field.text, field.status], ['🎉', '**😀 Emoji**', '🟡 Ready to start'], JSON.stringify(value));
    });
  }
  await withSetting('nope', async () => {
    resetDrafts(READY);
    const started = await start();
    assert.equal(started.identifier, '🎉');
  });
});

test('a typed emoji that cannot be used is kept as typed with the warning and its reason, and keeps Start off', () => {
  const pending = draft({ ...READY, refused: { emoji: { typed: 'nope', reason: '**Emoji** was not understood: no emoji of that name.' } } });
  assert.equal(isReadyToStart(pending), false);
  const field = emojiField(pending);
  assert.deepEqual([field.text, field.label, field.emoji, field.status], ['**😀 Emoji** ⚠️', 'nope', '⚠️', '⚠️ Draft: missing Emoji']);
  assert.ok(textsOf(buildCreatePanelResponse(context(), pending)).includes('⚠️ **Emoji** was not understood: no emoji of that name.'));
  assert.deepEqual(field.bottom.at(-1), ['Not Ready', true]);
  assert.equal(partsOf(openForm(pending, 'setup', false))[3][3], 'nope');
});

test('Set Up opens with the emoji empty while the default is in use; sending it empty keeps the default, and clearing an own emoji returns to it', async () => {
  resetDrafts(READY);
  assert.deepEqual(partsOf(openForm(stored()!, 'setup', false))[3].slice(2).map(part => part ?? ''), ['emoji', '']);
  const setUp = (emoji: string) => [text('title', 'Nitro'), text('settings', 'Duration: 1h\nWinners: 1'), { type: 18, id: 90, component: { type: 21, id: 91, custom_id: 'mode', value: 'reaction' } }, text('emoji', emoji), text('prize', 'Key')];
  await handleEditModalSubmit(client, submitted(`gw_modal_setup_${ID}`, setUp('')).interaction);
  assert.deepEqual([stored()!.reactionIdentifier, stored()!.refused, isReadyToStart(stored()!)], [undefined, undefined, true]);

  await handleEditModalSubmit(client, submitted(`gw_modal_setup_${ID}`, setUp('🍕')).interaction);
  assert.deepEqual([stored()!.reactionIdentifier, emojiField(stored()!).label, emojiField(stored()!).emoji], ['🍕', 'Change', '🍕']);
  assert.equal(partsOf(openForm(stored()!, 'setup', false))[3][3], '🍕');
  const started = await (async () => {
    const copy = stored()!;
    resetDrafts(copy);
    return start();
  })();
  assert.equal(started.identifier, '🍕');

  resetDrafts({ ...READY, reactionIdentifier: '🍕', reactionDisplayEmoji: '🍕', reactionEmojiInput: '🍕', refused: { emoji: { typed: 'nope', reason: 'r' } } });
  await handleEditModalSubmit(client, submitted(`gw_modal_setup_${ID}`, setUp('')).interaction);
  assert.deepEqual([stored()!.reactionIdentifier, stored()!.refused, emojiField(stored()!).label, isReadyToStart(stored()!)], [undefined, undefined, 'Default', true]);
});

test('a draft and a giveaway stored with their own emoji behave as before', async () => {
  const pending = draft({ ...READY, reactionIdentifier: '123456789012345678', reactionDisplayEmoji: '<:party:123456789012345678>', reactionEmojiInput: ':party:' });
  const field = emojiField(pending);
  assert.deepEqual([field.text, field.label, field.emoji], ['**😀 Emoji**', 'Change', '123456789012345678']);
  resetDrafts({ ...READY, reactionIdentifier: '123456789012345678', reactionDisplayEmoji: '<:party:123456789012345678>', reactionEmojiInput: ':party:' });
  const started = await start();
  assert.deepEqual([started.identifier, started.display], ['123456789012345678', '<:party:123456789012345678>']);

  const broken = draft({ ...READY, reactionIdentifier: '', reactionDisplayEmoji: 'xx' });
  assert.equal(isReadyToStart(broken), false);
  assert.deepEqual([emojiField(broken).text, emojiField(broken).emoji], ['**😀 Emoji** ⚠️', '⚠️']);

  resetDrafts({ ...READY, entryMode: 'button' });
  const button = await start();
  assert.deepEqual([button.identifier, button.display], [undefined, undefined]);
});
