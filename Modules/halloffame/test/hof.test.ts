import { GUILD, USER, buttonsOf, charactersOf, componentsOf, context, jsonOf, shownOf, textsOf, walk } from './fakes';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { HOF_PANEL_ID } from '../constants';
import { buildBoardCreateResponse, clearPendingBoard, getPendingBoard, handleBoardCreateButton, setPendingBoard } from '../panels/boardCreate';

const ctx = () => context(HOF_PANEL_ID);
const press = async (id: string) => (await handleBoardCreateButton(ctx(), id)) as PanelResponse;
const unfeaturedButton = (response: PanelResponse, action: string) =>
  buttonsOf(response).find(b => b.id === `panel_halloffame_btn_unfeatured_${action}`);

beforeEach(() => clearPendingBoard(GUILD, USER));

test('When Unfeatured is a row of two buttons with the chosen one green and its description under it', async () => {
  const response = await press('subpanel_advanced');
  assert.equal(unfeaturedButton(response, 'delete')!.style, ButtonStyle.Success);
  assert.equal(unfeaturedButton(response, 'edit')!.style, ButtonStyle.Secondary);
  assert.equal(unfeaturedButton(response, 'edit')!.disabled, false);
  assert.match(textsOf(response), /-# The featured message is removed entirely/);
  walk(jsonOf(response), node => assert.notEqual(node.type, 3, 'no menu is left in the options'));
});

test('a press stores the choice and marks it', async () => {
  const edited = await press('unfeatured_edit');
  assert.equal(getPendingBoard(GUILD, USER).unfeaturedAction, 'edit');
  assert.equal(unfeaturedButton(edited, 'edit')!.style, ButtonStyle.Success);
  assert.equal(unfeaturedButton(edited, 'delete')!.style, ButtonStyle.Secondary);
  assert.match(textsOf(edited), /-# The featured message is edited to say it was unfeatured/);

  const deleted = await press('unfeatured_delete');
  assert.equal(getPendingBoard(GUILD, USER).unfeaturedAction, 'delete');
  assert.equal(unfeaturedButton(deleted, 'delete')!.style, ButtonStyle.Success);
});

test('a board stored with a choice shows that choice', async () => {
  setPendingBoard(GUILD, USER, { ...getPendingBoard(GUILD, USER), unfeaturedAction: 'edit' });
  const response = await press('subpanel_advanced');
  assert.equal(unfeaturedButton(response, 'edit')!.style, ButtonStyle.Success);
  assert.equal(unfeaturedButton(response, 'delete')!.style, ButtonStyle.Secondary);
});

test('the largest board panels fit Discord with room for the Return row', async () => {
  const many = Array.from({ length: 500 }, (_, i) => String(200000000000000000n + BigInt(i)));
  setPendingBoard(GUILD, USER, {
    ...getPendingBoard(GUILD, USER),
    name: 'x'.repeat(50), emojiIdentifier: '⭐', emojiDisplay: '⭐', emojiInput: '⭐', destinationChannelId: many[0],
    sourceChannelIds: many.slice(0, 25), excludedChannels: many, lockSourceEnabled: true, lockDestinationEnabled: true,
    lockSourceFormats: ['images', 'videos', 'audio', 'files', 'links'], unfeaturedAction: 'edit',
  });
  const views: Array<[string, PanelResponse]> = [
    ['board', buildBoardCreateResponse(ctx(), null)],
    ['advanced', await press('subpanel_advanced')],
    ['options', await press('subpanel_options')],
    ['basic', await press('subpanel_basic')],
    ['excluded', await press('subpanel_excluded')],
  ];
  for (const [what, response] of views) {
    const own = componentsOf(response);
    assert.ok(own <= 36, `${what}: ${own} components`);
    const { shown, tooLarge } = shownOf(response, HOF_PANEL_ID);
    assert.ok(shown === own + 4 && shown <= 40 && !tooLarge, `${what}: ${shown} with the Return row`);
    assert.ok(charactersOf(response) <= 4000, `${what}: ${charactersOf(response)} characters`);
  }
});
