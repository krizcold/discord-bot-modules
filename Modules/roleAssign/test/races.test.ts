import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PanelResponse } from '@bot/types/panelTypes';
import { PUBLISH_TEXT } from '../panels/publish';
import { VIEW_TEXT } from '../panels/createView';
import { STATUS_TEXT } from '../utils/problems';
import { groupLimit } from '../utils/limits';
import { createPendingAssignment, draftForGroup, updatePendingAssignment } from '../state';
import { addGroup, getAllGroups, removeGroup } from '../manager/data';
import { PendingRoleAssignment, RoleAssignmentGroup } from '../types/roleAssign';
import {
  BLUE, CHANNEL, GUILD, MOD_ROLE, OWNER, RED, addRoleByForm, buttonsOf, draft, draftId, editFormId, newDraft, pick,
  press, pressId, publishButton, reset, setEmbed, storedDrafts, storedGroups, submit, textsOf, world,
} from './fakes';

function view(id: string): Promise<PanelResponse> {
  return pressId(`panel_role-assign_btn_appearance_back_${id}`);
}

function button(response: PanelResponse, label: string) {
  return buttonsOf(response).find(entry => entry.label === label);
}

async function published(extra: Partial<RoleAssignmentGroup> = {}): Promise<RoleAssignmentGroup> {
  reset();
  groupLimit.read = () => 8;
  const message = await world.channel.send({ content: 'old' });
  world.channel.sent.length = 0;
  world.channel.sendCalls = 0;
  const group: RoleAssignmentGroup = {
    id: 'g1', guildId: GUILD, channelId: CHANNEL, messageIds: [message.id], creatorId: OWNER, displayMode: 'embed-inside',
    interactionMode: 'button', selectionMode: 'multiple', embedTitle: 'Teams', roles: [{ roleId: RED, label: 'Red' }],
    createdAt: 1, updatedAt: 5, ...extra,
  };
  addGroup(group);
  return group;
}

function storeChangeDraft(group: RoleAssignmentGroup, fields: Partial<PendingRoleAssignment>): string {
  const made = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, made.id, { roles: structuredClone(group.roles), embedTitle: group.embedTitle, isEditing: true, originalGroupId: group.id, ...fields });
  return made.id;
}

function changeGroup(group: RoleAssignmentGroup, updates: Partial<RoleAssignmentGroup>): RoleAssignmentGroup {
  const current = storedGroups().find(entry => entry.id === group.id)!;
  removeGroup(group.id, GUILD);
  const changed = { ...current, ...updates };
  addGroup(changed);
  return changed;
}

test('R1. a group\'s draft is used only when it was made from the group as it is now; every other change draft of it is removed', async () => {
  const group = await published();
  storeChangeDraft(group, { embedTitle: 'older copy' });
  storeChangeDraft(group, { embedTitle: 'made from an older version', originalUpdatedAt: 3 });
  const unrelated = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, unrelated.id, { embedTitle: 'Another draft' });

  const result = draftForGroup(GUILD, OWNER, group, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  assert.equal(result.pending.embedTitle, 'Teams', 'older content was put over the newer group');
  assert.equal(result.pending.originalUpdatedAt, 5);
  assert.deepEqual(storedDrafts().map(entry => entry.embedTitle).sort(), ['Another draft', 'Teams']);

  updatePendingAssignment(GUILD, result.pending.id, { embedTitle: 'My change' });
  const again = draftForGroup(GUILD, OWNER, group, getAllGroups(GUILD));
  assert.ok(!('full' in again));
  assert.equal(again.pending.embedTitle, 'My change', 'the draft made from the present group was not reused');
  assert.equal(storedDrafts().length, 2);
});

test('R2. Save + Edit and Save & Replace remove every change draft of the group', async () => {
  for (const label of ['Save + Edit', 'Save & Replace']) {
    const group = await published();
    const result = draftForGroup(GUILD, OWNER, group, getAllGroups(GUILD));
    assert.ok(!('full' in result));
    storeChangeDraft(group, { embedTitle: 'leftover copy' });
    await setEmbed(result.pending.id, 'Saved title');
    const saved = await press(await view(result.pending.id), label);
    assert.equal(saved.closePanel, true, `${label}: ${textsOf(saved)}`);
    assert.equal(storedDrafts().length, 0, `${label} left a change draft of the group`);
  }
});

test('R3. a draft made from an older version of the group saves nothing, says why, and stays until Discard', async () => {
  const group = await published();
  const result = draftForGroup(GUILD, OWNER, group, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  const id = result.pending.id;
  await setEmbed(id, 'My title');
  const before = await view(id);
  assert.equal(button(before, 'Save + Edit')!.disabled, false);

  changeGroup(group, { embedTitle: 'Changed by someone', updatedAt: 9 });
  const shown = await view(id);
  for (const label of ['Save + Edit', 'Save & Replace']) assert.equal(button(shown, label)!.disabled, true, `${label} is on`);
  assert.ok(textsOf(shown).includes(STATUS_TEXT.changedMeanwhile), textsOf(shown));
  assert.ok(!textsOf(shown).includes(VIEW_TEXT.locked(true)), 'a second reason line is shown');

  for (const label of ['Save + Edit', 'Save & Replace']) {
    const pressed = await press(before, label);
    assert.ok(textsOf(pressed).includes(PUBLISH_TEXT.changedMeanwhile), `${label}: ${textsOf(pressed)}`);
  }
  assert.equal(world.channel.sent.length, 0);
  assert.equal(storedGroups()[0].embedTitle, 'Changed by someone');
  assert.equal(draft(id).embedTitle, 'My title', 'the draft was not kept');

  await press(shown, VIEW_TEXT.discard);
  assert.equal(storedDrafts().length, 0);
  const fresh = draftForGroup(GUILD, OWNER, storedGroups()[0], getAllGroups(GUILD));
  assert.ok(!('full' in fresh));
  assert.equal(fresh.pending.embedTitle, 'Changed by someone');
  assert.equal(publishButton(await view(fresh.pending.id))!.disabled, false);
});

test('R4. a role added to the draft while Publish or Save + Edit waits on Discord is kept as unsaved changes of the stored group', async () => {
  reset();
  groupLimit.read = () => 8;
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  await addRoleByForm(id, { role_id: RED, label: 'Red', emoji: '', style: 'Secondary' });
  const send = world.channel.send.bind(world.channel);
  world.channel.send = async (payload: any) => {
    const sent = await send(payload);
    await addRoleByForm(id, { role_id: BLUE, label: 'Blue', emoji: '', style: 'Secondary' });
    return sent;
  };
  const result = await press(await view(id), 'Publish');
  world.channel.send = send;
  assert.equal(result.closePanel, true, textsOf(result));
  assert.ok(result.notification?.message.includes(PUBLISH_TEXT.keptChanges.trim()), result.notification?.message);
  const group = storedGroups()[0];
  assert.deepEqual(group.roles.map(entry => entry.roleId), [RED]);
  assert.equal(storedDrafts().length, 1, 'the role added meanwhile was lost');
  const kept = storedDrafts()[0];
  assert.deepEqual([kept.isEditing, kept.originalGroupId, kept.originalUpdatedAt], [true, group.id, group.updatedAt]);
  assert.deepEqual(kept.roles!.map(entry => entry.roleId), [RED, BLUE]);
  assert.equal(button(await view(kept.id), 'Save + Edit')!.disabled, false);

  const fetch = world.channel.messages.fetch;
  world.channel.messages.fetch = async (messageId: string) => {
    const found = await fetch(messageId);
    await addRoleByForm(kept.id, { role_id: MOD_ROLE, label: 'Mods', emoji: '', style: 'Secondary' });
    return found;
  };
  const saved = await press(await view(kept.id), 'Save + Edit');
  world.channel.messages.fetch = fetch;
  assert.equal(saved.closePanel, true, textsOf(saved));
  assert.ok(saved.notification?.message.includes(PUBLISH_TEXT.keptChanges.trim()), saved.notification?.message);
  const updated = storedGroups()[0];
  assert.deepEqual(updated.roles.map(entry => entry.roleId), [RED, BLUE]);
  assert.equal(storedDrafts().length, 1, 'the role added meanwhile was lost');
  assert.equal(storedDrafts()[0].originalUpdatedAt, updated.updatedAt);
  assert.deepEqual(storedDrafts()[0].roles!.map(entry => entry.roleId), [RED, BLUE, MOD_ROLE]);
});

test('R5. an Add or Edit form for a change draft that someone else left with Back makes the draft again from the group', async () => {
  const group = await published();
  const result = draftForGroup(GUILD, OWNER, group, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  const id = result.pending.id;
  const editForm = editFormId(id, 0);
  await press(await view(id), '◀ Back');
  assert.equal(storedDrafts().length, 0);

  const added = await addRoleByForm(id, { role_id: BLUE, label: 'Blue', emoji: '', style: 'Secondary' });
  assert.ok(!textsOf(added).includes(VIEW_TEXT.gone), textsOf(added));
  assert.deepEqual(draft(id).roles!.map(entry => entry.roleId), [RED, BLUE]);
  assert.equal(draft(id).originalUpdatedAt, 5);

  await press(await view(id), VIEW_TEXT.discard);
  const edited = await submit(editForm, { role_id: RED, label: 'Red renamed', emoji: '', style: 'Danger' });
  assert.ok(!textsOf(edited).includes(VIEW_TEXT.gone), textsOf(edited));
  assert.deepEqual(draft(id).roles!.map(entry => entry.label), ['Red renamed']);
});

test('R6. the Edit form edits the entry with its role nearest to the place it was opened on', async () => {
  reset();
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  for (const [roleId, label] of [[RED, 'A'], [BLUE, 'B'], [RED, 'C']]) {
    await addRoleByForm(id, { role_id: roleId, label, emoji: '', style: 'Secondary' });
  }
  const formOnC = editFormId(id, 2);
  await pick('remove_role', id, [`1:${BLUE}`]);
  await submit(formOnC, { role_id: RED, label: 'C new', emoji: '', style: 'Secondary' });
  assert.deepEqual(draft(id).roles!.map(entry => entry.label), ['A', 'C new']);
});
