import { GUILD, USER, buttonsOf, context, files } from './fakes';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { HOF_PANEL_ID } from '../constants';
import { buildBoardCreateResponse, clearPendingBoard, getPendingBoard, handleBoardCreateButton, setPendingBoard } from '../panels/boardCreate';
import { buildBoardDetailResponse } from '../panels/boardDetail';
import { buildMainPanelResponse } from '../panels/main';
import { createBoard } from '../manager/boardManager';
import type { Board } from '../types';

const WARNING = '⚠️';
const ctx = () => context(HOF_PANEL_ID);
const press = async (id: string) => (await handleBoardCreateButton(ctx(), id)) as PanelResponse;
const button = (response: PanelResponse, action: string) => {
  const found = buttonsOf(response).find(b => b.id === `panel_${HOF_PANEL_ID}_btn_${action}`);
  assert.ok(found, `button ${action} is on the panel`);
  return found;
};

const DEST = '200000000000000001';
const filled = { name: 'Stars', emojiIdentifier: '⭐', emojiDisplay: '⭐', emojiInput: '⭐', destinationChannelId: DEST };

beforeEach(() => {
  files.clear();
  clearPendingBoard(GUILD, USER);
});

test('colours: Basic Info is grey with the warning sign while its name, emoji or channel is missing, green once filled', () => {
  const empty = button(buildBoardCreateResponse(ctx(), null), 'subpanel_basic');
  assert.deepEqual([empty.style, empty.emoji], [ButtonStyle.Secondary, WARNING]);

  for (const missing of ['name', 'emojiDisplay', 'destinationChannelId'] as const) {
    clearPendingBoard(GUILD, USER);
    buildBoardCreateResponse(ctx(), null);
    setPendingBoard(GUILD, USER, { ...getPendingBoard(GUILD, USER), ...filled, [missing]: '' });
    const part = button(buildBoardCreateResponse(ctx(), null), 'subpanel_basic');
    assert.deepEqual([part.style, part.emoji], [ButtonStyle.Secondary, WARNING], `${missing} missing`);
  }

  clearPendingBoard(GUILD, USER);
  buildBoardCreateResponse(ctx(), null);
  setPendingBoard(GUILD, USER, { ...getPendingBoard(GUILD, USER), ...filled, emojiDisplay: 'not an emoji' });
  const wrong = button(buildBoardCreateResponse(ctx(), null), 'subpanel_basic');
  assert.deepEqual([wrong.style, wrong.emoji], [ButtonStyle.Secondary, WARNING], 'a wrong emoji');

  clearPendingBoard(GUILD, USER);
  buildBoardCreateResponse(ctx(), null);
  setPendingBoard(GUILD, USER, { ...getPendingBoard(GUILD, USER), ...filled });
  const done = button(buildBoardCreateResponse(ctx(), null), 'subpanel_basic');
  assert.deepEqual([done.style, done.emoji], [ButtonStyle.Success, undefined]);
});

test('colours: Basic Info is grey with the warning sign while another active board uses its emoji', () => {
  const other = createBoard(GUILD, USER, { ...filled, name: 'Other' });
  assert.notEqual(other.enabled, false);
  buildBoardCreateResponse(ctx(), null);
  setPendingBoard(GUILD, USER, { ...getPendingBoard(GUILD, USER), ...filled });
  const taken = button(buildBoardCreateResponse(ctx(), null), 'subpanel_basic');
  assert.deepEqual([taken.style, taken.emoji], [ButtonStyle.Secondary, WARNING]);

  clearPendingBoard(GUILD, USER);
  const own = button(buildBoardCreateResponse(ctx(), other), 'subpanel_basic');
  assert.deepEqual([own.style, own.emoji], [ButtonStyle.Success, undefined], 'the board being edited keeps its own emoji');
});

test('colours: the parts with working defaults stay grey', () => {
  const response = buildBoardCreateResponse(ctx(), null);
  for (const action of ['edit_thresholds', 'subpanel_options', 'subpanel_advanced']) {
    assert.equal(button(response, action).style, ButtonStyle.Secondary, action);
  }
});

function board(enabled: boolean): Board {
  return { ...createBoard(GUILD, USER, { ...filled }), enabled };
}

test('colours: the board\'s Enable switch is green while the board is on and grey while it is off', () => {
  const on = board(true);
  const shownOn = button(buildBoardDetailResponse(ctx(), on), `toggle_${on.id}`);
  assert.deepEqual([shownOn.label, shownOn.style], ['Disable', ButtonStyle.Success]);
  const off = board(false);
  const shownOff = button(buildBoardDetailResponse(ctx(), off), `toggle_${off.id}`);
  assert.deepEqual([shownOff.label, shownOff.style], ['Enable', ButtonStyle.Secondary]);
});

test('colours: no staff panel of Hall of Fame has more than one blue button', async () => {
  const views: Array<[string, PanelResponse]> = [['main, empty', await buildMainPanelResponse(ctx(), 0)]];
  const saved = board(true);
  views.push(['main, a board', await buildMainPanelResponse(ctx(), 0)]);
  views.push(['detail, on', buildBoardDetailResponse(ctx(), saved)]);
  views.push(['detail, off', buildBoardDetailResponse(ctx(), { ...saved, enabled: false })]);
  views.push(['new board', buildBoardCreateResponse(ctx(), null)]);
  setPendingBoard(GUILD, USER, { ...getPendingBoard(GUILD, USER), ...filled, sourceChannelIds: [DEST], lockSourceEnabled: true });
  views.push(['ready board', buildBoardCreateResponse(ctx(), null)]);
  for (const sub of ['subpanel_basic', 'subpanel_options', 'subpanel_advanced', 'subpanel_excluded', 'subpanel_lock_formats']) {
    views.push([sub, await press(sub)]);
  }
  clearPendingBoard(GUILD, USER);
  views.push(['editing a board', buildBoardCreateResponse(ctx(), saved)]);
  for (const [name, response] of views) {
    const blue = buttonsOf(response).filter(b => b.style === ButtonStyle.Primary);
    assert.ok(blue.length <= 1, `${name} has ${blue.length} blue buttons: ${blue.map(b => b.label).join(', ')}`);
  }
});
