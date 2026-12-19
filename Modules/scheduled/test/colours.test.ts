import { buttonsOf } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import listPanel from '../panels/list';
import editorPanel from '../panels/editor';
import messagesPanel from '../panels/messages';
import schedulePanel from '../panels/schedule';
import designPanel, { buildDesignView } from '../panels/design';
import bulkPanel, { buildBulkView } from '../panels/bulkEdit';
import { buildEditorView } from '../panels/editorView';
import { buildMessagesView } from '../panels/messagesView';
import { buildScheduleView } from '../panels/schedule';
import { groupGone, oldPanel } from '../panels/common';
import { EDITOR_PANEL_ID, LIST_PANEL_ID } from '../panels/constants';
import { ScheduledGroup } from '../types/scheduled';
import { contextFor, group, pressId, putGroups, resetWorld, stored, usePanels } from './world';

usePanels(listPanel, editorPanel, messagesPanel, schedulePanel, designPanel, bulkPanel);

const GREY = ButtonStyle.Secondary;
const GREEN = ButtonStyle.Success;

function button(response: PanelResponse, label: string): { style: number; emoji?: string } {
  const found = buttonsOf(response).find(b => b.label === label);
  assert.ok(found, `no button ${label}: ${buttonsOf(response).map(b => b.label).join(', ')}`);
  return { style: found.style, emoji: found.emoji };
}

function editor(fields: Partial<ScheduledGroup>): PanelResponse {
  resetWorld();
  putGroups([group('grp_col_1', fields)]);
  return buildEditorView(contextFor('x'), stored('grp_col_1'));
}

test('the Pause/Enable switch is green while the group is enabled, grey while paused, also on a draft', () => {
  assert.deepEqual(button(editor({ enabled: true }), 'Pause'), { style: GREEN, emoji: '⏸️' });
  assert.deepEqual(button(editor({ enabled: false }), 'Enable'), { style: GREY, emoji: '▶️' });
  assert.deepEqual(button(editor({ draft: true, enabled: true }), 'Pause'), { style: GREEN, emoji: '⏸️' });
  assert.deepEqual(button(editor({ draft: true, enabled: false }), 'Enable'), { style: GREY, emoji: '▶️' });
});

test('the Loop switch is green while the loop is on, grey while off', () => {
  resetWorld();
  putGroups([group('grp_col_2', { loop: true }), group('grp_col_3', { loop: false })]);
  assert.deepEqual(button(buildScheduleView(contextFor('x'), stored('grp_col_2')), 'Disable'), { style: GREEN, emoji: '🔁' });
  assert.deepEqual(button(buildScheduleView(contextFor('x'), stored('grp_col_3')), 'Enable'), { style: GREY, emoji: '➡️' });
});

test('the lone Open the list button of the gone and out-of-date panels is grey', async () => {
  resetWorld();
  for (const response of [groupGone(), oldPanel(), await pressId(`panel_${EDITOR_PANEL_ID}_btn_toggle:grp_gone_1`), await pressId(`panel_${EDITOR_PANEL_ID}_btn_toggle`)]) {
    assert.equal(buttonsOf(response).length, 1);
    assert.equal(button(response, 'Open the list').style, GREY);
  }
});

test('every staff panel of the module has one blue button at most, at its usual states', async () => {
  resetWorld();
  const live = group('grp_col_4');
  const paused = group('grp_col_5', { enabled: false, loop: false, autoPin: true });
  const draft = group('grp_col_6', { draft: true, name: '', channelId: '', messages: [] });
  const embed = group('grp_col_7', { design: { messageType: 'embed', title: 'T', invalid: { color: 'nope' } }, invalid: { bulk: '[{' } });
  putGroups([live, paused, draft, embed]);
  const panels: Array<[string, PanelResponse]> = [
    ['list', await listPanel.callback(contextFor(LIST_PANEL_ID))],
    ['bulk picker', await pressId(`panel_${LIST_PANEL_ID}_btn_bulk_all:1`)],
    ['gone', groupGone()],
    ['old panel', oldPanel()],
  ];
  for (const g of [live, paused, draft, embed].map(x => stored(x.id))) {
    panels.push([`editor ${g.id}`, buildEditorView(contextFor('x'), g)]);
    panels.push([`editor ${g.id} delete`, buildEditorView(contextFor('x'), g, { confirmDelete: true })]);
    panels.push([`editor ${g.id} web`, buildEditorView(contextFor('x', { web: true }), g)]);
    for (const view of ['d', 'c'] as const) {
      panels.push([`messages ${g.id} ${view}`, buildMessagesView(contextFor('x'), g, { page: 1, view })]);
      panels.push([`messages ${g.id} ${view} reset`, buildMessagesView(contextFor('x'), g, { page: 1, view }, { confirmReset: true })]);
    }
    for (const type of ['hourly', 'daily', 'weekly', 'monthly', 'custom'] as const) {
      panels.push([`schedule ${g.id} ${type}`, buildScheduleView(contextFor('x'), { ...g, schedule: { ...g.schedule, type }, selectionMode: 'random' })]);
    }
    panels.push([`design ${g.id}`, buildDesignView(contextFor('x'), g)]);
    panels.push([`bulk ${g.id} list`, buildBulkView(contextFor('x'), g, 'l')]);
    panels.push([`bulk ${g.id} messages`, buildBulkView(contextFor('x'), g, 'm1d')]);
  }
  for (const [what, response] of panels) {
    const blue = buttonsOf(response).filter(b => b.style === ButtonStyle.Primary);
    assert.ok(blue.length <= 1, `${what}: blue ${blue.map(b => b.label).join(', ')}`);
  }
});
