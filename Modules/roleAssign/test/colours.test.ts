import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import listPanel from '../panels/listPanel';
import { VIEW_TEXT } from '../panels/createView';
import { draftForGroup } from '../state';
import { addGroup, getAllGroups } from '../manager/data';
import { RoleAssignmentGroup } from '../types/roleAssign';
import { AS_OWNER, BLUE, CHANNEL, GUILD, OWNER, RED, addRoleByForm, contextFor, draftId, jsonOf, newDraft, press, pressId, reset, setEmbed, walk } from './fakes';

const WARNING = '⚠️';

interface ButtonInfo { id: string; label: string; style: number; emoji?: string }

function buttonsOf(response: PanelResponse): ButtonInfo[] {
  const found: ButtonInfo[] = [];
  walk(jsonOf(response), node => {
    if (node.type === 2) found.push({ id: node.custom_id, label: node.label, style: node.style, emoji: node.emoji?.name });
  });
  return found;
}

function byLabel(response: PanelResponse, label: string): ButtonInfo {
  const found = buttonsOf(response).find(b => b.label === label);
  assert.ok(found, `no button ${label}: ${buttonsOf(response).map(b => b.label).join(', ')}`);
  return found;
}

const view = (id: string) => pressId(`panel_role-assign_btn_appearance_back_${id}`);

function editingDraft(): string {
  const made: RoleAssignmentGroup = {
    id: 'g1', guildId: GUILD, channelId: CHANNEL, messageIds: ['700000000000000001'], creatorId: OWNER,
    displayMode: 'embed-inside', interactionMode: 'button', selectionMode: 'multiple', embedTitle: 'Teams',
    roles: [{ roleId: RED, label: 'Red' }], createdAt: 1, updatedAt: 1,
  };
  addGroup(made);
  const result = draftForGroup(GUILD, OWNER, made, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  return result.pending.id;
}

test('colours: Appearance is grey with the warning sign while it is missing or wrong, green when valid; Add Role is green', async () => {
  reset();
  await newDraft();
  const id = draftId();
  const missing = byLabel(await view(id), 'Appearance');
  assert.deepEqual([missing.style, missing.emoji], [ButtonStyle.Secondary, WARNING]);
  assert.equal(byLabel(await view(id), 'Add Role').style, ButtonStyle.Success);

  await setEmbed(id, 'x'.repeat(4100));
  const wrong = byLabel(await view(id), 'Appearance');
  assert.deepEqual([wrong.style, wrong.emoji], [ButtonStyle.Secondary, WARNING], 'a title over the limit');

  await setEmbed(id);
  const valid = byLabel(await view(id), 'Appearance ✓');
  assert.deepEqual([valid.style, valid.emoji], [ButtonStyle.Success, undefined]);
});

test('colours: on a draft of a published group, Save & Replace is green and Discard red', async () => {
  reset();
  const id = editingDraft();
  const shown = await view(id);
  assert.equal(byLabel(shown, 'Save & Replace').style, ButtonStyle.Success);
  assert.equal(byLabel(shown, 'Save + Edit').style, ButtonStyle.Success);
  assert.equal(byLabel(shown, VIEW_TEXT.discard).style, ButtonStyle.Danger);
});

test('colours: New Group on the list is green', async () => {
  reset();
  assert.equal(byLabel(await listPanel.callback(contextFor(AS_OWNER)), '+ New Group').style, ButtonStyle.Success);
});

test('colours: no staff panel of Role Assignment has more than one blue button beside the role buttons staff coloured', async () => {
  reset();
  const views: Array<[string, PanelResponse]> = [['empty list', await listPanel.callback(contextFor(AS_OWNER))]];
  await newDraft();
  const id = draftId();
  views.push(['new draft', await view(id)]);
  await setEmbed(id);
  await addRoleByForm(id, { role_id: RED, label: 'Red', emoji: '', style: 'Primary' });
  await addRoleByForm(id, { role_id: BLUE, label: 'Blue', emoji: '', style: 'Primary' });
  const ready = await view(id);
  views.push(['ready draft', ready]);
  views.push(['appearance', await press(ready, 'Appearance ✓')]);
  views.push(['delete question', await press(ready, 'Delete')]);
  const editing = editingDraft();
  views.push(['draft of a published group', await view(editing)]);
  views.push(['list with drafts and a group', await listPanel.callback(contextFor(AS_OWNER))]);
  for (const [name, response] of views) {
    const blue = buttonsOf(response).filter(b => b.style === ButtonStyle.Primary && !b.id.includes('_btn_edit_role_'));
    assert.ok(blue.length <= 1, `${name} has ${blue.length} blue buttons: ${blue.map(b => b.label).join(', ')}`);
  }
});
