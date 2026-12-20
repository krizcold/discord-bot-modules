import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PanelResponse } from '@bot/types/panelTypes';
import listPanel, { LIST_TEXT } from '../panels/listPanel';
import { VIEW_TEXT } from '../panels/createView';
import { FORM_TEXT } from '../panels/roleForms';
import { PUBLISH_TEXT } from '../panels/publish';
import { STATUS_TEXT } from '../utils/problems';
import { groupLimit } from '../utils/limits';
import { MAX_DRAFTS, createPendingAssignment, deletePendingAssignment, draftForGroup, updatePendingAssignment } from '../state';
import { addGroup, getAllGroups, removeGroup } from '../manager/data';
import { RoleAssignmentGroup } from '../types/roleAssign';
import {
  AS_OWNER, BLUE, BOT, CHANNEL, GUILD, MOD_ROLE, OWNER, RED, Who, addRoleByForm, buttonsOf, contextFor, draft, draftId,
  editFormId, newDraft, panelSize, pick, press, pressId, setEmbed, storedDrafts, storedGroups, submit, textsOf, walk, world, reset,
} from './fakes';

const LIST_PREFIX = 'panel_role-assign-list_btn_';
const DAY = 24 * 60 * 60 * 1000;

function listButton(customId: string, who: Who = AS_OWNER): Promise<PanelResponse> {
  return listPanel.handleButton!(contextFor(who), customId.slice(LIST_PREFIX.length)) as Promise<PanelResponse>;
}

async function openList(who: Who = AS_OWNER): Promise<PanelResponse> {
  for (let i = 0; i < 5; i++) await listPanel.handleButton!(contextFor(who), 'prev');
  return listPanel.callback(contextFor(who));
}

function view(id: string): Promise<PanelResponse> {
  return pressId(`panel_role-assign_btn_appearance_back_${id}`);
}

function button(response: PanelResponse, label: string) {
  return buttonsOf(response).find(entry => entry.label === label);
}

function styleOf(response: PanelResponse, label: string): number | undefined {
  let style: number | undefined;
  walk((response.components ?? []).map((component: any) => component.toJSON()), node => {
    if (node.type === 2 && node.label === label) style = node.style;
  });
  return style;
}

let groupSeq = 0;
function group(extra: Partial<RoleAssignmentGroup> = {}): RoleAssignmentGroup {
  groupSeq++;
  const made: RoleAssignmentGroup = {
    id: `g${groupSeq}`, guildId: GUILD, channelId: CHANNEL, messageIds: [`7${String(groupSeq).padStart(17, '0')}`], creatorId: OWNER,
    displayMode: 'embed-inside', interactionMode: 'button', selectionMode: 'multiple', embedTitle: `Group ${groupSeq}`,
    roles: [{ roleId: RED, label: 'Red' }], createdAt: groupSeq, updatedAt: groupSeq, ...extra,
  };
  addGroup(made);
  return made;
}

function freshWorld(): void {
  reset();
  groupLimit.read = () => 8;
}

test('D1. Back keeps a draft that holds something and removes an empty one; Close does the same', async () => {
  freshWorld();
  const empty = await newDraft();
  await press(empty, '◀ Back');
  assert.equal(storedDrafts().length, 0, 'an empty draft was kept');

  await newDraft();
  const id = draftId();
  await addRoleByForm(id, { role_id: RED, label: '', emoji: 'hello!', style: 'Secondary' });
  const back = await press(await view(id), '◀ Back');
  assert.equal(storedDrafts().length, 1, 'Back deleted the draft');
  assert.equal(draft(id).roles![0].emojiInput, 'hello!');
  assert.ok(button(back, LIST_TEXT.open), 'the list does not show the draft');

  await pressId(`panel_role-assign_btn_cancel_${id}`);
  assert.equal(storedDrafts().length, 1, 'Close deleted the draft');
});

test('D2. the list shows drafts first, then published groups, with names, status, counts and pages over both', async () => {
  freshWorld();
  group();
  group({ embedTitle: undefined, textContent: 'First line\nsecond' });
  group();
  const older = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, older.id, { embedTitle: 'Older draft', createdAt: Date.now() - 1000 });
  const ready = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, ready.id, { embedTitle: 'Ready one', roles: [{ roleId: RED, label: 'Red' }] });
  const unnamed = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, unnamed.id, { selectionMode: 'single', createdAt: Date.now() - 2000 });
  createPendingAssignment(GUILD, OWNER);

  const list = await openList();
  const text = textsOf(list);
  const order = ['Ready one', 'Older draft', `Draft ${unnamed.id.substring(0, 8)}`, 'Group 3', 'First line'];
  const places = order.map(name => text.indexOf(name));
  assert.ok(places.every(place => place >= 0), text);
  assert.deepEqual([...places].sort((a, b) => a - b), places, `order: ${text}`);
  assert.ok(text.includes(`🟡 **Ready one**\n-# ${STATUS_TEXT.readyPublish}`), text);
  assert.ok(text.includes(`⚠️ **Older draft**\n-# ${STATUS_TEXT.draft([STATUS_TEXT.noRoles])}`), text);
  assert.ok(text.includes(LIST_TEXT.drafts(3)) && text.includes(LIST_TEXT.published(3)), text);
  assert.equal(buttonsOf(list).filter(entry => entry.label === LIST_TEXT.open).length, 3, 'the empty draft is listed');
  assert.ok(button(list, '1/2'), 'pages do not count drafts and groups together');
  const next = (await listPanel.handleButton!(contextFor(), 'next'))!;
  assert.ok(textsOf(next).includes('Group 1'), textsOf(next));

  const opened = await listButton(button(list, LIST_TEXT.open)!.id);
  assert.ok(textsOf(opened).includes('## Create Role Assignment'));
  assert.equal(draft(ready.id).embedTitle, 'Ready one');
});

test('D2b. an empty draft older than a day is removed when the list is drawn; no other draft is removed by age', async () => {
  freshWorld();
  const oldEmpty = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, oldEmpty.id, { createdAt: Date.now() - 2 * DAY });
  const youngEmpty = createPendingAssignment(GUILD, OWNER);
  const oldFull = createPendingAssignment(GUILD, OWNER);
  updatePendingAssignment(GUILD, oldFull.id, { embedTitle: 'Kept', createdAt: Date.now() - 300 * DAY });
  await openList();
  assert.deepEqual(storedDrafts().map(entry => entry.id).sort(), [youngEmpty.id, oldFull.id].sort());
});

test('D3. a new draft has a red Delete button that removes only the draft', async () => {
  freshWorld();
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  const shown = await view(id);
  assert.equal(styleOf(shown, 'Delete'), 4);
  const after = await press(shown, 'Delete');
  assert.equal(storedDrafts().length, 0);
  assert.ok(textsOf(after).includes('## Role Assignment Groups'), textsOf(after));
});

test('D4. a published group has at most one draft, for the list and the right-click command alike', async () => {
  freshWorld();
  const published = group({ interactionMode: 'reaction', reactionPersist: 'clear', roles: [{ roleId: RED, label: '', emoji: '🔴' }] });

  const list = await openList();
  const editId = button(list, 'Edit')!.id;
  const opened = await listButton(editId);
  assert.equal(storedDrafts().length, 1);
  assert.equal(draft().reactionPersist, 'clear');
  await press(opened, '◀ Back');
  assert.equal(storedDrafts().length, 0, 'Back without a change left a draft');

  await listButton(editId);
  const id = draftId();
  await setEmbed(id, 'Changed title');
  assert.ok(!textsOf(await openList()).includes(LIST_TEXT.open), 'the change draft is listed as a second row');
  assert.ok(textsOf(await openList()).includes(LIST_TEXT.unsaved));
  await listButton(editId);
  assert.equal(storedDrafts().length, 1, 'Edit made a second draft of the group');
  assert.equal(draft(id).embedTitle, 'Changed title');

  const replies: any[] = [];
  // The real panel manager starts timers that keep the test process alive, so a stand-in takes its place in the cache.
  const managerPath = require.resolve('@internal/utils/panelManager');
  const realEntry = require.cache[managerPath];
  require.cache[managerPath] = {
    id: managerPath, filename: managerPath, loaded: true,
    exports: {
      getPanelManager: () => ({
        createDirectCommandContext: () => contextFor(),
        handlePanelInteraction: async (context: any) => ({ pendingId: context.data.pendingId }),
      }),
    },
  } as any;
  try {
    const command = require('../commands/editRoleAssignment');
    const interaction = {
      targetMessage: { id: published.messageIds[0], author: { id: BOT } },
      guildId: GUILD,
      user: { id: OWNER },
      reply: async (response: any) => void replies.push(response),
    };
    world.client.user = { id: BOT };
    await command.callback(world.client, interaction);
    assert.equal(storedDrafts().length, 1, 'the command made a second draft of the group');
    assert.equal(replies[0].pendingId, id);
    deletePendingAssignment(GUILD, id);
    await command.callback(world.client, interaction);
    assert.equal(storedDrafts().length, 1);
    assert.equal(draft().reactionPersist, 'clear', 'the command forgot the reaction behaviour');
  } finally {
    if (realEntry) require.cache[managerPath] = realEntry;
    else delete require.cache[managerPath];
  }
});

test('D4b. Discard removes only the draft; saving or deleting the group removes its draft; a draft whose group is gone is a new one', async () => {
  freshWorld();
  const kept = group();
  let result = draftForGroup(GUILD, OWNER, kept, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  await setEmbed(result.pending.id, 'Other');
  const changeView = await view(result.pending.id);
  assert.equal(styleOf(changeView, VIEW_TEXT.discard), 4);
  const discarded = await press(changeView, VIEW_TEXT.discard);
  assert.ok(textsOf(discarded).includes('## Role Assignment Groups'));
  assert.equal(storedDrafts().length, 0);
  assert.equal(storedGroups().length, 1);

  result = draftForGroup(GUILD, OWNER, kept, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  await world.channel.send({ content: 'old' });
  removeGroup(kept.id, GUILD);
  addGroup({ ...kept, messageIds: [world.channel.sent[0].id] });
  await setEmbed(result.pending.id, 'Saved title');
  const saved = await press(await view(result.pending.id), 'Save + Edit');
  assert.equal(saved.closePanel, true, textsOf(saved));
  assert.equal(storedDrafts().length, 0, 'Save + Edit left the draft');

  const doomed = group();
  result = draftForGroup(GUILD, OWNER, doomed, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  await press(await view(result.pending.id), 'Delete');
  assert.ok(!storedGroups().some(entry => entry.id === doomed.id));
  assert.equal(storedDrafts().length, 0, 'deleting the group left its draft');

  const orphan = group();
  result = draftForGroup(GUILD, OWNER, orphan, getAllGroups(GUILD));
  assert.ok(!('full' in result));
  removeGroup(orphan.id, GUILD);
  const list = await openList();
  assert.ok(button(list, LIST_TEXT.open), 'a draft whose group is gone is not listed');
  const shown = await listButton(button(list, LIST_TEXT.open)!.id);
  assert.ok(button(shown, 'Publish') && !button(shown, 'Save + Edit'), buttonsOf(shown).map(entry => entry.label).join(', '));
  const published = await press(shown, 'Publish');
  assert.equal(published.closePanel, true, textsOf(published));
});

test('D5. the group limit locks New Group and the Publish of a new group, checked again at the press; 25 drafts lock New Group', async () => {
  freshWorld();
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  await addRoleByForm(id, { role_id: RED, label: 'Red', emoji: '', style: 'Secondary' });
  const before = await view(id);
  assert.equal(button(before, 'Publish')!.disabled, false);
  groupLimit.read = () => 1;
  group();
  const list = await openList();
  assert.equal(button(list, '+ New Group')!.disabled, true);
  assert.ok(textsOf(list).includes(LIST_TEXT.newOffGroups(1)), textsOf(list));
  const count = storedDrafts().length;
  await listButton(`${LIST_PREFIX}new`);
  assert.equal(storedDrafts().length, count, 'New Group made a draft at the limit');
  const locked = await view(id);
  assert.equal(button(locked, 'Publish')!.disabled, true);
  assert.ok(textsOf(locked).includes(STATUS_TEXT.groupLimit(1)), textsOf(locked));
  const pressed = await press(before, 'Publish');
  assert.equal(world.channel.sent.length, 0);
  assert.ok(textsOf(pressed).includes(PUBLISH_TEXT.problems(false)));

  freshWorld();
  const target = group();
  for (let i = 0; i < MAX_DRAFTS; i++) {
    const made = createPendingAssignment(GUILD, OWNER);
    updatePendingAssignment(GUILD, made.id, { embedTitle: `Draft ${i}` });
  }
  const full = await openList();
  assert.equal(button(full, '+ New Group')!.disabled, true);
  assert.ok(textsOf(full).includes(LIST_TEXT.newOffDrafts));
  await listButton(`${LIST_PREFIX}new`);
  assert.equal(storedDrafts().length, MAX_DRAFTS);
  const refused = await listButton(`${LIST_PREFIX}edit_${target.id}`);
  assert.equal(storedDrafts().length, MAX_DRAFTS);
  assert.ok(textsOf(refused).includes(LIST_TEXT.draftsFull));
});

test('D6. a press on a draft that someone else removed says so and leads back to the list', async () => {
  freshWorld();
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  const mine = await view(id);
  await press(await view(id), 'Delete');
  for (const response of [
    await press(mine, 'Add Role'),
    await press(mine, 'Appearance ✓'),
    await addRoleByForm(id, { role_id: RED, label: 'Red', emoji: '', style: 'Secondary' }),
    await pick('selection_mode', id, ['single']),
    await submit(`panel_role-assign_modal_edit_text_${id}`, { text_content: 'x' }),
  ]) {
    assert.ok(textsOf(response).includes(VIEW_TEXT.gone), textsOf(response));
    const back = await press(response, '◀ Back');
    assert.ok(textsOf(back).includes('## Role Assignment Groups'));
  }
  assert.equal(storedDrafts().length, 0, 'a press on a gone draft made a new one');
  const reopened = contextFor();
  reopened.data = { pendingId: id };
  const { default: panel } = await import('../panels/createPanel');
  assert.ok(textsOf(await panel.callback(reopened)).includes(VIEW_TEXT.gone));
  assert.equal(storedDrafts().length, 0);
});

function textLength(response: PanelResponse): number {
  let total = 0;
  walk((response.components ?? []).map((component: any) => component.toJSON()), node => {
    if (node.type === 10 && typeof node.content === 'string') total += node.content.length;
  });
  return total;
}

test('D7. the list at its largest has 36 components of its own, 40 with the bot\'s Return row, and 4000 characters', async () => {
  freshWorld();
  groupLimit.read = () => 3;
  for (let i = 0; i < 3; i++) {
    const made = group({ embedTitle: 'T'.repeat(256) });
    const result = draftForGroup(GUILD, OWNER, made, getAllGroups(GUILD));
    if (!('full' in result)) updatePendingAssignment(GUILD, result.pending.id, { embedTitle: 'changed' });
  }
  for (let i = 0; i < 5; i++) {
    const made = createPendingAssignment(GUILD, OWNER);
    updatePendingAssignment(GUILD, made.id, {
      embedTitle: 'D'.repeat(256), displayMode: 'embed-inside', interactionMode: 'reaction',
      roles: Array.from({ length: 101 }, () => ({ roleId: MOD_ROLE, label: '', emoji: 'x' })),
    });
  }
  await openList();
  const pages = [await listButton(`${LIST_PREFIX}edit_missing`), await listPanel.handleButton!(contextFor(), 'next') as PanelResponse];
  assert.ok(textsOf(pages[0]).includes(LIST_TEXT.groupGone) && textsOf(pages[1]).includes(LIST_TEXT.unsaved));
  for (const response of pages) {
    assert.ok(textLength(response) <= 4000, `${textLength(response)} characters`);
    for (const entry of buttonsOf(response)) assert.ok(entry.id.length <= 100 && (entry.label ?? '').length <= 80, entry.id);
    const size = panelSize(response);
    assert.ok(size.own <= 36, `${size.own} components of its own`);
    assert.ok(size.shown <= 40 && !size.tooLarge, `${size.shown} components with the Return row`);
  }
});

test('F2. a web UI request row from another machine gets no operator pass: Publish stays locked and nothing is posted', async () => {
  freshWorld();
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  await addRoleByForm(id, { role_id: RED, label: 'Red', emoji: '', style: 'Secondary' });
  const remote: Who = { userId: 'web-ui-owner', web: true, fromRequest: true };
  const shown = await pressId(`panel_role-assign_btn_appearance_back_${id}`, remote);
  assert.equal(button(shown, 'Publish')!.disabled, true);
  assert.ok(textsOf(shown).includes(STATUS_TEXT.noActor), textsOf(shown));
  const pressed = await press(await view(id), 'Publish', remote);
  assert.equal(world.channel.sent.length, 0, 'a request row published as the operator');
  assert.ok(textsOf(pressed).includes(STATUS_TEXT.noActor));
  const local = await press(await view(id), 'Publish', { userId: 'web-ui-owner', web: true });
  assert.equal(local.closePanel, true, textsOf(local));
});

test('F3. an Edit form submitted after the list changed edits the entry it was opened on, or adds what was typed', async () => {
  freshWorld();
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  for (const [roleId, label] of [[RED, 'A'], [BLUE, 'B'], [MOD_ROLE, 'C']]) {
    await addRoleByForm(id, { role_id: roleId, label, emoji: '', style: 'Secondary' });
  }
  const formOnB = editFormId(id, 1);
  await pick('remove_role', id, [`0:${RED}`]);
  await submit(formOnB, { role_id: BLUE, label: 'B new', emoji: '🎉', style: 'Primary' });
  assert.deepEqual(draft(id).roles!.map(entry => [entry.roleId, entry.label]), [[BLUE, 'B new'], [MOD_ROLE, 'C']]);

  const formOnC = editFormId(id, 1);
  await pick('remove_role', id, [`1:${MOD_ROLE}`]);
  const shown = await submit(formOnC, { label: 'C typed', emoji: 'hello!', style: 'Danger' });
  assert.ok(textsOf(shown).includes(FORM_TEXT.listChanged), textsOf(shown));
  const roles = draft(id).roles!;
  assert.equal(roles.length, 2);
  assert.deepEqual([roles[1].roleId, roles[1].label, roles[1].emojiInput], [MOD_ROLE, 'C typed', 'hello!']);
  assert.equal(roles[0].label, 'B new');
});

test('M1. Edit Role Assignment is a staff tool listed only on a role message the bot posted in this server', async () => {
  freshWorld();
  const published = group();
  const managerPath = require.resolve('@internal/utils/panelManager');
  const realEntry = require.cache[managerPath];
  require.cache[managerPath] = { id: managerPath, filename: managerPath, loaded: true, exports: { getPanelManager: () => ({}) } } as any;
  try {
    const command = require('../commands/editRoleAssignment');
    assert.equal(command.staffTool, true);
    world.client.user = { id: BOT };
    const on = (id: string, author: string, guildId: string | null = GUILD) =>
      command.fitsTarget(world.client, { targetMessage: { id, author: { id: author } }, guildId });
    assert.equal(await on(published.messageIds[0], BOT), true);
    assert.equal(await on(published.messageIds[0], OWNER), false, 'a message of the same id by someone else');
    assert.equal(await on('799999999999999999', BOT), false, 'a message of the bot that is no role message');
    assert.equal(await on(published.messageIds[0], BOT, null), false, 'outside a server');
    removeGroup(published.id, GUILD);
    assert.equal(await on(published.messageIds[0], BOT), false, 'the group was deleted');
  } finally {
    if (realEntry) require.cache[managerPath] = realEntry;
    else delete require.cache[managerPath];
  }
});
