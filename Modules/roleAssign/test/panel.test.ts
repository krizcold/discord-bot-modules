import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { isStandardEmoji } from '../utils/emoji';
import { PROBLEM_TEXT, STATUS_TEXT } from '../utils/problems';
import { PUBLISH_TEXT } from '../panels/publish';
import { FORM_TEXT } from '../panels/roleForms';
import { ROLES_PER_PAGE, VIEW_TEXT } from '../panels/createView';
import { updatePendingAssignment } from '../state';
import { addGroup, removeGroup } from '../manager/data';
import { RoleAssignmentEntry } from '../types/roleAssign';
import {
  ABOVE_BOT, ABOVE_MOD, AS_MOD, AS_OWNER, BLUE, GUILD, MANAGED, MOD, PASTAPOG, RED, STRANGER, OWNER, CHANNEL,
  Who, addRole, addRoleByForm, buttonsOf, draft, draftId, editRoleByForm, newDraft, panelSize, pick, press, pressId,
  publishButton, removeOptions, reset, setEmbed, storedDrafts, storedGroups, submit, textsOf, validatePayload, walk, world,
} from './fakes';

type Row = Record<string, string | string[]>;

const OWNERS_CASE: Row[] = [
  { role_id: RED, label: ':pastapog:', emoji: '', style: 'Secondary' },
  { role_id: BLUE, label: '', emoji: '🎉', style: 'Primary' },
];

function view(id: string, who: Who = AS_OWNER): Promise<PanelResponse> {
  return pressId(`panel_role-assign_btn_appearance_back_${id}`, who);
}

async function readyDraft(rows: Row[] = OWNERS_CASE, who: Who = AS_OWNER): Promise<{ id: string; response: PanelResponse }> {
  await newDraft(who);
  const id = draftId();
  await setEmbed(id);
  for (const row of rows) await addRoleByForm(id, row, who);
  return { id, response: await view(id, who) };
}

function sentButtons(index = 0): any[] {
  const found: any[] = [];
  walk(validatePayload(world.channel.sent[index].payload), node => {
    if (node.type === 2) found.push(node);
  });
  return found;
}

function locked(response: PanelResponse): boolean {
  return publishButton(response)?.disabled === true;
}

test('1. the owner\'s case publishes in all three display formats: a text label without emoji, an emoji without label', async () => {
  for (const mode of ['embed-inside', 'embed-outside', 'text-only']) {
    reset();
    const { id } = await readyDraft();
    if (mode !== 'embed-inside') await pick('display_mode', id, [mode]);
    if (mode === 'text-only') await submit(`panel_role-assign_modal_edit_text_${id}`, { text_content: 'Pick one' });
    const shown = await view(id);
    assert.ok(!textsOf(shown).includes('``'), `${mode}: the panel shows empty code marks`);
    assert.ok(textsOf(shown).includes('**`:pastapog:`**'), `${mode}: a label is shown as typed`);
    assert.equal(locked(shown), false, `${mode}: ${textsOf(shown)}`);
    const result = await press(shown, 'Publish');
    assert.equal(result.closePanel, true, `${mode}: ${textsOf(result)}`);
    assert.equal(world.channel.sent.length, 1);
    const buttons = sentButtons();
    assert.equal(buttons[0].label, ':pastapog:');
    assert.equal(buttons[0].emoji, undefined);
    assert.equal(buttons[1].label, undefined);
    assert.equal(buttons[1].emoji?.name, '🎉');
    assert.equal(storedGroups().length, 1);
    assert.equal(storedDrafts().length, 0);
  }
});

test('2. a standard emoji must really be one: pictographs, flags and keycaps pass, words do not', () => {
  for (const ok of ['🎉', '❤️', '👍🏽', '👨‍👩‍👧', '🇦🇷', '1️⃣', '🏴󠁧󠁢󠁥󠁮󠁧󠁿']) assert.ok(isStandardEmoji(ok), ok);
  for (const bad of ['hello!', 'a', '12', '🎉🎉', '🎉x', ':)']) assert.ok(!isStandardEmoji(bad), bad);
});

interface ProblemCase {
  name: string;
  rows: Row[];
  reason: string;
  reaction?: boolean;
  who?: Who;
  before?: (id: string) => Promise<void> | void;
  fix: (id: string) => Promise<unknown>;
}

const CASES: ProblemCase[] = [
  {
    name: 'a role that no longer exists',
    rows: [{ role_id: RED, label: 'Red', emoji: '', style: 'Danger' }],
    before: () => void world.roles.delete(RED),
    reason: PROBLEM_TEXT.roleGone,
    fix: id => editRoleByForm(id, 0, { role_id: BLUE, label: 'Red', emoji: '', style: 'Danger' }),
  },
  {
    name: '@everyone',
    rows: [{ role_id: GUILD, label: 'All', emoji: '', style: 'Secondary' }],
    reason: PROBLEM_TEXT.everyone,
    fix: id => editRoleByForm(id, 0, { role_id: RED, label: 'All', emoji: '', style: 'Secondary' }),
  },
  {
    name: 'a role of an integration',
    rows: [{ role_id: MANAGED, label: 'Bots', emoji: '', style: 'Secondary' }],
    reason: PROBLEM_TEXT.managed,
    fix: id => editRoleByForm(id, 0, { role_id: RED, label: 'Bots', emoji: '', style: 'Secondary' }),
  },
  {
    name: 'a role at or above the bot\'s',
    rows: [{ role_id: ABOVE_BOT, label: 'Admins', emoji: '', style: 'Secondary' }],
    reason: PROBLEM_TEXT.aboveBot,
    fix: async () => {
      world.guild.members.me.roles.highest.position = 10;
    },
  },
  {
    name: 'a role at or above the member\'s own',
    rows: [{ role_id: ABOVE_MOD, label: 'Staff', emoji: '', style: 'Secondary' }],
    who: AS_MOD,
    reason: PROBLEM_TEXT.aboveYou,
    fix: id => editRoleByForm(id, 0, { role_id: RED, label: 'Staff', emoji: '', style: 'Secondary' }, AS_MOD),
  },
  {
    name: 'the same role twice',
    rows: [{ role_id: RED, label: 'A', emoji: '', style: 'Secondary' }, { role_id: RED, label: 'B', emoji: '', style: 'Secondary' }],
    reason: PROBLEM_TEXT.duplicateRole,
    fix: id => editRoleByForm(id, 1, { role_id: BLUE, label: 'B', emoji: '', style: 'Secondary' }),
  },
  {
    name: 'a button with neither label nor emoji',
    rows: [{ role_id: RED, label: '', emoji: '', style: 'Secondary' }],
    reason: PROBLEM_TEXT.noLabelOrEmoji,
    fix: id => editRoleByForm(id, 0, { role_id: RED, label: 'Red', emoji: '', style: 'Secondary' }),
  },
  {
    name: 'a reaction without emoji',
    reaction: true,
    rows: [{ role_id: RED, emoji: '' }],
    reason: PROBLEM_TEXT.noEmoji,
    fix: id => editRoleByForm(id, 0, { role_id: RED, emoji: '🔴' }),
  },
  {
    name: 'the same emoji twice for reactions',
    reaction: true,
    rows: [{ role_id: RED, emoji: '🔴' }, { role_id: BLUE, emoji: '🔴' }],
    reason: PROBLEM_TEXT.duplicateEmoji,
    fix: id => editRoleByForm(id, 1, { role_id: BLUE, emoji: '🔵' }),
  },
  {
    name: 'an emoji that was not understood',
    rows: [{ role_id: RED, label: '', emoji: 'hello!', style: 'Secondary' }],
    reason: PROBLEM_TEXT.emojiUnknown('hello!'),
    fix: id => editRoleByForm(id, 0, { role_id: RED, label: '', emoji: '🎉', style: 'Secondary' }),
  },
  {
    name: 'a custom emoji the bot can no longer see',
    rows: [{ role_id: RED, label: 'Pasta', emoji: ':pastapog:', style: 'Secondary' }],
    before: () => void world.client.emojis.cache.delete(PASTAPOG),
    reason: PROBLEM_TEXT.emojiGone(':pastapog:'),
    fix: id => editRoleByForm(id, 0, { role_id: RED, label: 'Pasta', emoji: '', style: 'Secondary' }),
  },
];

test('3. every problem is stored as typed, shown under its role, locks Publish and is checked again at the press; fixing it unlocks', async () => {
  for (const entry of CASES) {
    reset();
    const who = entry.who ?? AS_OWNER;
    await newDraft(who);
    const id = draftId();
    await setEmbed(id);
    if (entry.reaction) await pick('interaction_mode', id, ['reaction'], who);
    for (const row of entry.rows) await addRoleByForm(id, row, who);
    await entry.before?.(id);
    assert.equal(draft(id).roles!.length, entry.rows.length, `${entry.name}: the role was refused`);
    const shown = await view(id, who);
    assert.ok(textsOf(shown).includes(`⚠️ ${entry.reason}`), `${entry.name}: ${textsOf(shown)}`);
    assert.ok(textsOf(shown).includes('role') && textsOf(shown).includes('attention'), `${entry.name}: status line`);
    assert.ok(locked(shown), `${entry.name}: Publish is not locked`);
    const pressed = await pressId(publishButton(shown)!.id, who);
    assert.equal(world.channel.sent.length, 0, `${entry.name}: something was posted`);
    assert.ok(textsOf(pressed).includes(PUBLISH_TEXT.problems(false)), `${entry.name}: no notice`);
    assert.equal(storedDrafts().length, 1);
    await entry.fix(id);
    const fixed = await view(id, who);
    assert.equal(locked(fixed), false, `${entry.name} after the fix: ${textsOf(fixed)}`);
  }
});

test('4. the status line names the kind and count of problems in the manner of the giveaway', async () => {
  reset();
  await newDraft();
  const id = draftId();
  await addRoleByForm(id, { role_id: RED, label: '', emoji: '', style: 'Secondary' });
  await addRoleByForm(id, { role_id: GUILD, label: 'x', emoji: '', style: 'Secondary' });
  const shown = await view(id);
  assert.ok(textsOf(shown).includes(`⚠️ ${STATUS_TEXT.draft([STATUS_TEXT.noAppearance, STATUS_TEXT.needAttention(2)])}`), textsOf(shown));
  assert.ok(textsOf(shown).includes(VIEW_TEXT.locked(false)));
});

test('5. the rights check holds at the press: a member, the server\'s owner, the web UI\'s member site and its local operator', async () => {
  reset();
  const { id } = await readyDraft([{ role_id: ABOVE_MOD, label: 'Staff', emoji: '', style: 'Secondary' }]);
  const ownerView = await view(id);
  assert.equal(locked(ownerView), false);
  const byMod = await pressId(publishButton(ownerView)!.id, AS_MOD);
  assert.equal(world.channel.sent.length, 0);
  assert.ok(textsOf(byMod).includes(PROBLEM_TEXT.aboveYou));
  const byWebMod = await pressId(publishButton(ownerView)!.id, { userId: MOD, web: true });
  assert.equal(world.channel.sent.length, 0, 'the web UI stand-in member let a moderator through');
  assert.ok(textsOf(byWebMod).includes(PROBLEM_TEXT.aboveYou));
  const byStranger = await pressId(publishButton(ownerView)!.id, { userId: STRANGER, web: true });
  assert.equal(world.channel.sent.length, 0);
  assert.ok(textsOf(byStranger).includes(STATUS_TEXT.noActor));
  const byOperator = await pressId(publishButton(ownerView)!.id, { userId: 'web-ui-owner', web: true });
  assert.equal(byOperator.closePanel, true, textsOf(byOperator));
  assert.equal(world.channel.sent.length, 1);

  reset();
  const again = await readyDraft([{ role_id: ABOVE_MOD, label: 'Staff', emoji: '', style: 'Secondary' }]);
  const byOwner = await pressId(publishButton(again.response)!.id, { userId: OWNER });
  assert.equal(byOwner.closePanel, true, textsOf(byOwner));
});

async function publishedGroup(roles: RoleAssignmentEntry[], messages = 1): Promise<string> {
  const ids: string[] = [];
  for (let i = 0; i < messages; i++) ids.push((await world.channel.send({ content: 'old' })).id);
  world.channel.sent.length = 0;
  world.channel.sendCalls = 0;
  const group = {
    id: 'g1', guildId: GUILD, channelId: CHANNEL, messageIds: ids, creatorId: OWNER, displayMode: 'embed-outside' as const,
    interactionMode: 'button' as const, selectionMode: 'multiple' as const, embedTitle: 'Teams', roles, createdAt: 1, updatedAt: 1,
  };
  addGroup(group);
  await newDraft(AS_MOD);
  const id = draftId();
  updatePendingAssignment(GUILD, id, {
    displayMode: 'embed-outside', interactionMode: 'button', embedTitle: 'Teams', roles: structuredClone(roles), isEditing: true, originalGroupId: 'g1', originalUpdatedAt: 1,
  });
  return id;
}

test('6. a role that was published before is not held against a member with a lower rank; a new one is', async () => {
  reset();
  const id = await publishedGroup([{ roleId: ABOVE_MOD, label: 'Staff' }]);
  const shown = await view(id, AS_MOD);
  assert.equal(locked(shown), false, textsOf(shown));
  const saved = await press(shown, 'Save + Edit', AS_MOD);
  assert.equal(saved.closePanel, true, textsOf(saved));
  reset();
  const other = await publishedGroup([{ roleId: RED, label: 'Red' }]);
  await editRoleByForm(other, 0, { role_id: ABOVE_MOD, label: 'Red', emoji: '', style: 'Secondary' }, AS_MOD);
  assert.ok(locked(await view(other, AS_MOD)));
});

test('7. Edit changes the role too: the menu starts on the present role, is empty and optional for a role that is gone, and keeps the role when none is sent', async () => {
  reset();
  const { id } = await readyDraft();
  const opened = await pressId(`panel_role-assign_btn_edit_role_${id}_0`);
  const modal = (opened.modal as any).toJSON();
  const menu = modal.components[0].component;
  assert.equal(menu.type, 6);
  assert.deepEqual(menu.default_values, [{ id: RED, type: 'role' }]);
  assert.ok(!JSON.stringify(modal).includes('remove this role'), 'the old hint about removing is still there');
  await editRoleByForm(id, 0, { role_id: BLUE, label: 'Now blue', emoji: '', style: 'Primary' });
  assert.equal(draft(id).roles![0].roleId, BLUE);
  assert.equal(draft(id).roles![0].roleName, 'Blue Team');
  await editRoleByForm(id, 0, { label: 'Kept', emoji: '', style: 'Primary' });
  assert.equal(draft(id).roles![0].roleId, BLUE);
  await editRoleByForm(id, 0, { role_id: BLUE, label: '', emoji: '', style: 'Primary' });
  assert.equal(draft(id).roles!.length, 2, 'clearing label and emoji removed the role');
  world.roles.delete(BLUE);
  const gone = (await pressId(`panel_role-assign_btn_edit_role_${id}_0`)).modal as any;
  const goneMenu = gone.toJSON().components[0].component;
  assert.equal(goneMenu.default_values, undefined);
  assert.equal(goneMenu.required, false);
  assert.equal(gone.toJSON().components[0].description, FORM_TEXT.roleGone);
  await editRoleByForm(id, 0, { role_id: RED, label: 'Back', emoji: '', style: 'Primary' }, { userId: OWNER, web: true });
  assert.equal(draft(id).roles![0].roleId, RED);
});

test('8. Remove takes a role away at once; a stale choice removes nothing; an emptied page goes back one; Add shows the page of the new role', async () => {
  reset();
  const rows: Row[] = [];
  for (let i = 0; i < 7; i++) {
    addRole(`41000000000000000${i}`, `Role ${i}`, 2);
    rows.push({ role_id: `41000000000000000${i}`, label: `L${i}`, emoji: '', style: 'Secondary' });
  }
  await newDraft();
  const id = draftId();
  await setEmbed(id);
  let last: PanelResponse | null = null;
  for (const row of rows) last = await addRoleByForm(id, row);
  assert.ok(textsOf(last!).includes('L6') && !textsOf(last!).includes('L0'), 'Add did not show the page of the new role');
  assert.deepEqual(removeOptions(last!).map(option => option.value), [`5:410000000000000005`, `6:410000000000000006`]);
  const stale = await pick('remove_role', id, ['6:410000000000000001']);
  assert.equal(draft(id).roles!.length, 7);
  assert.ok(textsOf(stale).includes(FORM_TEXT.staleRemove));
  const kept = await pick('remove_role', id, ['6:410000000000000006']);
  assert.ok(textsOf(kept).includes('L5') && !textsOf(kept).includes('L0'), 'the page did not stay');
  const after = await pick('remove_role', id, ['5:410000000000000005']);
  assert.equal(draft(id).roles!.length, 5);
  assert.ok(textsOf(after).includes('L0'), 'the emptied page did not go back one');
  const first = removeOptions(after)[1];
  await pick('remove_role', id, [first.value], { userId: OWNER, web: true });
  assert.deepEqual(draft(id).roles!.map(entry => entry.label), ['L0', 'L2', 'L3', 'L4']);
});

async function manyRoles(count: number): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < count; i++) {
    const roleId = `42${String(i).padStart(16, '0')}`;
    addRole(roleId, `Team ${i}`, 2);
    rows.push({ role_id: roleId, label: `Team ${i}`, emoji: '', style: 'Secondary' });
  }
  return rows;
}

test('9. a publish that Discord refuses at the second message takes the first back and keeps the draft in reach', async () => {
  reset();
  const { id } = await readyDraft(await manyRoles(30));
  await pick('display_mode', id, ['embed-outside']);
  const shown = await view(id);
  assert.equal(locked(shown), false, textsOf(shown));
  world.channel.failAtSend = 2;
  const result = await press(shown, 'Publish');
  assert.notEqual(result.closePanel, true);
  assert.equal(world.channel.sent.length, 1);
  assert.equal(world.channel.sent[0].deleted, true);
  assert.equal(storedGroups().length, 0);
  assert.equal(storedDrafts().length, 1);
  const text = textsOf(result);
  assert.ok(text.includes('Discord refused message 2 of 2'), text);
  assert.ok(text.includes(PUBLISH_TEXT.takenBack(1).trim()), text);
  assert.ok(publishButton(result), 'the panel lost its buttons');
});

test('10. a channel where the bot may not post keeps the draft and says which right is missing', async () => {
  reset();
  const { response } = await readyDraft();
  world.channel.permissions = new PermissionsBitField(PermissionsBitField.All).remove('SendMessages', 'Administrator');
  const result = await press(response, 'Publish');
  assert.equal(world.channel.sent.length, 0);
  assert.ok(textsOf(result).includes('missing Send Messages'), textsOf(result));
  assert.equal(storedDrafts().length, 1);
});

test('11. Save + Edit that fails on the second message changes the first back and stores nothing', async () => {
  reset();
  const rows = await manyRoles(30);
  const roles: RoleAssignmentEntry[] = rows.map(row => ({ roleId: row.role_id as string, label: row.label as string }));
  const id = await publishedGroup(roles, 2);
  await editRoleByForm(id, 0, { role_id: roles[0].roleId, label: 'Renamed', emoji: '', style: 'Secondary' });
  world.channel.live.get(storedGroups()[0].messageIds[1])!.failEdit = true;
  const result = await press(await view(id), 'Save + Edit');
  assert.notEqual(result.closePanel, true);
  const text = textsOf(result);
  assert.ok(text.includes('changing message 2 of 2 failed'), text);
  assert.ok(text.includes(PUBLISH_TEXT.changedBack(1).trim()), text);
  const first = world.channel.live.get(storedGroups()[0].messageIds[0])!;
  assert.ok(JSON.stringify(validatePayload(first.payload)).includes('Team 0'));
  assert.equal(storedGroups()[0].roles[0].label, 'Team 0');
  assert.equal(storedDrafts().length, 1);
});

function textLength(response: PanelResponse): number {
  let total = 0;
  walk(response.components?.map((component: any) => component.toJSON()), node => {
    if (node.type === 10 && typeof node.content === 'string') total += node.content.length;
  });
  return total;
}

test('12. the largest draft panel has 36 components of its own, 40 with the bot\'s Return row, and 4000 characters, in every state', async () => {
  for (const state of ['new', 'changes', 'stale']) {
    reset();
    const longName = 'N'.repeat(100);
    const rows: Row[] = [];
    for (let i = 0; i < 6; i++) {
      const roleId = `43${String(i).padStart(16, '0')}`;
      addRole(roleId, longName, 9);
      rows.push({ role_id: roleId, label: 'L'.repeat(80), emoji: 'x'.repeat(50), style: 'Secondary' });
      rows.push({ role_id: roleId, label: 'L'.repeat(80), emoji: 'x'.repeat(50), style: 'Secondary' });
    }
    let id: string;
    if (state === 'new') {
      await newDraft(AS_MOD);
      id = draftId();
    } else {
      id = await publishedGroup([]);
    }
    for (const row of rows) await addRoleByForm(id, row, AS_MOD);
    if (state === 'stale') {
      const group = storedGroups()[0];
      removeGroup(group.id, GUILD);
      addGroup({ ...group, updatedAt: 2 });
    }
    const longNotice = `${PUBLISH_TEXT.refused(10, 10, 'r'.repeat(300))}${PUBLISH_TEXT.takenBack(9)}${PUBLISH_TEXT.notTakenBack(9)}`;
    const { buildCreatePanelResponse } = await import('../panels/createView');
    const { contextFor } = await import('./fakes');
    const response = await buildCreatePanelResponse(contextFor(AS_MOD), draft(id), 1, longNotice);
    assert.ok(textLength(response) <= 4000, `${state}: ${textLength(response)} characters`);
    assert.equal(buttonsOf(response).filter(button => button.label === 'Edit').length, ROLES_PER_PAGE, state);
    assert.equal(buttonsOf(response).some(button => button.label === VIEW_TEXT.discard), state !== 'new', `${state}: Discard`);
    assert.equal(textsOf(response).includes(STATUS_TEXT.changedMeanwhile), state === 'stale', `${state}: the stale reason line`);
    const ids: string[] = [];
    walk(response.components?.map((component: any) => component.toJSON()), node => {
      if (typeof node.custom_id === 'string') ids.push(node.custom_id);
      if (node.type === 3) for (const option of node.options) assert.ok(option.label.length <= 100 && (option.description ?? '').length <= 100);
    });
    for (const customId of ids) assert.ok(customId.length <= 100, customId);
    const size = panelSize(response);
    assert.ok(size.own <= 36, `${state}: ${size.own} components of its own`);
    assert.ok(size.shown <= 40 && !size.tooLarge, `${state}: ${size.shown} components with the Return row`);
  }
});

test('13. every role form is within Discord\'s limits with the longest values, in both modes', async () => {
  reset();
  addRole('440000000000000000', 'N'.repeat(100), 2);
  const { id } = await readyDraft([{ role_id: '440000000000000000', label: 'L'.repeat(80), emoji: 'E'.repeat(100), style: 'Danger' }]);
  for (const mode of ['button', 'reaction']) {
    await pick('interaction_mode', id, [mode]);
    const forms = [
      (await pressId(`panel_role-assign_btn_add_role_${id}`)).modal as any,
      (await pressId(`panel_role-assign_btn_edit_role_${id}_0`)).modal as any,
    ];
    for (const form of forms) {
      const json = form.toJSON();
      assert.ok(json.title.length <= 45);
      assert.ok(json.custom_id.length <= 100);
      assert.ok(json.components.length >= 1 && json.components.length <= 5);
      for (const part of json.components) {
        assert.equal(part.type, 18);
        assert.ok(part.label.length <= 45, part.label);
        assert.ok((part.description ?? '').length <= 100, part.description);
        assert.ok((part.component.placeholder ?? '').length <= 100);
        assert.ok(part.component.custom_id.length <= 100);
        if (typeof part.component.value === 'string') assert.ok(part.component.value.length <= part.component.max_length);
      }
    }
  }
});
