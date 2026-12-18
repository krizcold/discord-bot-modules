import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PanelResponse } from '@bot/types/panelTypes';
import { STATUS_TEXT } from '../utils/problems';
import { updatePendingAssignment } from '../state';
import { addGroup } from '../manager/data';
import {
  AS_OWNER, BLUE, CHANNEL, GUILD, OWNER, PASTAPOG, RED, addRoleByForm, buttonsOf, draft, draftId, newDraft, pick, press, pressId,
  publishButton, removeOptions, reset, storedDrafts, storedGroups, submit, textsOf, validatePayload, world,
} from './fakes';

const CUSTOM = `<:pastapog:${PASTAPOG}>`;
const TITLE = 'Pick :wave: a team :pastapog:';
const DESCRIPTION = 'Press :pastapog: below :tada:';
const FOOTER = 'Footer :pastapog:';
const TEXT = 'Teams :pastapog: here :wave:';

function view(id: string): Promise<PanelResponse> {
  return pressId(`panel_role-assign_btn_appearance_back_${id}`);
}

function appearance(id: string): Promise<PanelResponse> {
  return pressId(`panel_role-assign_btn_appearance_${id}`);
}

async function draftWith(mode: string, title = TITLE, description = DESCRIPTION): Promise<string> {
  await newDraft();
  const id = draftId();
  await submit(`panel_role-assign_modal_edit_embed_${id}`, { title, description, color: [] });
  await addRoleByForm(id, { role_id: RED, label: 'Red :wave:', emoji: '', style: 'Secondary' });
  await addRoleByForm(id, { role_id: BLUE, label: 'Blue', emoji: ':pastapog:', style: 'Primary' });
  if (mode !== 'embed-inside') await pick('display_mode', id, [mode]);
  if (mode === 'text-only') await submit(`panel_role-assign_modal_edit_text_${id}`, { text_content: TEXT });
  updatePendingAssignment(GUILD, id, { embedFooter: FOOTER });
  return id;
}

function postedJson(index = 0): string {
  return JSON.stringify(validatePayload(world.channel.sent[index].payload));
}

function assertResolved(json: string, mode: string): void {
  assert.ok(json.includes(CUSTOM), `${mode}: the server emoji is missing: ${json}`);
  const rest = json.split(CUSTOM).join('');
  assert.ok(!rest.includes(':pastapog:'), `${mode}: a typed custom emoji was posted: ${json}`);
  assert.ok(!rest.includes(':wave:') && !rest.includes(':tada:'), `${mode}: a typed standard emoji was posted: ${json}`);
}

test('E1. the posted message shows the emojis of title, description, footer and text in every display mode; the stored text stays as typed', async () => {
  for (const mode of ['embed-inside', 'embed-outside', 'text-only']) {
    reset();
    const id = await draftWith(mode);
    assert.equal(draft(id).embedTitle, TITLE);
    const shown = await view(id);
    assert.equal(publishButton(shown)?.disabled, false, `${mode}: ${textsOf(shown)}`);
    const result = await press(shown, 'Publish');
    assert.equal(result.closePanel, true, `${mode}: ${textsOf(result)}`);
    const json = postedJson();
    assertResolved(json, mode);
    const payload = validatePayload(world.channel.sent[0].payload);
    assert.ok(json.includes('"label":"Red 👋"'), `${mode}: the button label was posted as typed: ${json}`);
    if (mode === 'embed-inside') {
      assert.ok(json.includes(`# Pick 👋 a team ${CUSTOM}`), json);
      assert.ok(json.includes(`Press ${CUSTOM} below 🎉`), json);
    } else if (mode === 'embed-outside') {
      assert.equal(payload.embeds[0].title, `Pick 👋 a team ${CUSTOM}`);
      assert.equal(payload.embeds[0].description, `Press ${CUSTOM} below 🎉`);
      assert.equal(payload.embeds[0].footer.text, `Footer ${CUSTOM}`);
    } else {
      assert.equal(payload.content, `Teams ${CUSTOM} here 👋`);
    }
    const group = storedGroups()[0];
    assert.equal(group.embedTitle, TITLE, `${mode}: the stored title was changed`);
    assert.equal(group.embedDescription, DESCRIPTION);
    assert.equal(group.embedFooter, FOOTER);
    if (mode === 'text-only') assert.equal(group.textContent, TEXT);
  }
});

test('E2. Save + Edit posts resolved text', async () => {
  reset();
  const old = await world.channel.send({ content: 'old' });
  world.channel.sent.length = 0;
  world.channel.sendCalls = 0;
  addGroup({
    id: 'g1', guildId: GUILD, channelId: CHANNEL, messageIds: [old.id], creatorId: OWNER, displayMode: 'embed-outside',
    interactionMode: 'button', selectionMode: 'multiple', embedTitle: 'Old :pastapog:', roles: [{ roleId: RED, label: 'Red' }], createdAt: 1, updatedAt: 1,
  });
  await newDraft();
  const id = draftId();
  updatePendingAssignment(GUILD, id, {
    displayMode: 'embed-outside', interactionMode: 'button', embedTitle: TITLE, embedDescription: DESCRIPTION, embedFooter: FOOTER,
    roles: [{ roleId: RED, label: 'Red' }], isEditing: true, originalGroupId: 'g1', originalUpdatedAt: 1,
  });
  const saved = await press(await view(id), 'Save + Edit');
  assert.equal(saved.closePanel, true, textsOf(saved));
  const json = JSON.stringify(validatePayload(world.channel.live.get(old.id)!.payload));
  assertResolved(json, 'Save + Edit');
  assert.equal(storedGroups()[0].embedTitle, TITLE);
});

test('E3. a text that fits as typed and is too long once its emojis are shown keeps Publish off and names the field', async () => {
  const cases = [
    { mode: 'embed-outside', field: 'title', title: 'T'.repeat(240) + ':pastapog:', description: 'Short', text: '', max: 256 },
    { mode: 'embed-inside', field: 'description', title: 'Teams', description: 'D'.repeat(3980) + ':pastapog:', text: '', max: 4000 - '# Teams\n'.length },
    { mode: 'text-only', field: 'message text', title: 'Teams', description: '', text: 'X'.repeat(1985) + ':pastapog:', max: 2000 },
  ];
  for (const entry of cases) {
    reset();
    await newDraft();
    const id = draftId();
    await submit(`panel_role-assign_modal_edit_embed_${id}`, { title: entry.title, description: entry.description, color: [] });
    await addRoleByForm(id, { role_id: RED, label: 'Red', emoji: '', style: 'Secondary' });
    if (entry.mode !== 'embed-inside') await pick('display_mode', id, [entry.mode]);
    if (entry.text) await submit(`panel_role-assign_modal_edit_text_${id}`, { text_content: entry.text });
    const typed = entry.mode === 'text-only' ? entry.text : entry.field === 'title' ? entry.title : entry.description;
    assert.ok(typed.length <= (entry.mode === 'text-only' ? 2000 : entry.field === 'title' ? 256 : 4000), `${entry.mode}: the typed text is already too long`);
    const shown = await view(id);
    const text = textsOf(shown);
    assert.ok(text.includes(`the ${entry.field} is too long once its emojis are shown`), `${entry.mode}: ${text}`);
    assert.equal(publishButton(shown)?.disabled, true, `${entry.mode}: Publish is on`);
    const resolvedLength = typed.length - ':pastapog:'.length + CUSTOM.length;
    assert.ok(text.includes(STATUS_TEXT.tooLong(entry.field, resolvedLength, entry.max)), `${entry.mode}: ${text}`);
    const pressed = await pressId(publishButton(shown)!.id);
    assert.equal(world.channel.sent.length, 0, `${entry.mode}: something was posted`);
    assert.ok(textsOf(pressed).includes('Nothing was published'), textsOf(pressed));
    assert.equal(storedDrafts().length, 1);
    const appearanceButton = buttonsOf(shown).find(button => button.label.startsWith('Appearance'));
    assert.equal(appearanceButton?.label, 'Appearance ⚠', `${entry.mode}: the Appearance field has no warning`);
  }
});

test('E4. the preview and the list show the emojis; menu values are plain text', async () => {
  reset();
  const id = await draftWith('embed-inside');
  const preview = textsOf(await appearance(id));
  assert.ok(preview.includes(`Pick 👋 a team ${CUSTOM}`), preview);
  assert.ok(preview.includes(`Press ${CUSTOM} below 🎉`), preview);
  const list = await import('../panels/listPanel');
  const { contextFor } = await import('./fakes');
  const draftList = textsOf(await list.default.callback(contextFor(AS_OWNER)));
  assert.ok(draftList.includes(`Pick 👋 a team ${CUSTOM}`), draftList);
  const options = removeOptions(await view(id));
  assert.equal(options[0].label.includes('<'), false);
  const menu = JSON.stringify(options);
  assert.ok(menu.includes('Red 👋'), menu);
  await press(await view(id), 'Publish');
  const groupList = textsOf(await list.default.callback(contextFor(AS_OWNER)));
  assert.ok(groupList.includes(`**Pick 👋 a team ${CUSTOM}**`), groupList);
});

test('E5. a button label that fits as typed and is too long once its emojis are shown keeps Publish off and names the label', async () => {
  reset();
  await newDraft();
  const id = draftId();
  await submit(`panel_role-assign_modal_edit_embed_${id}`, { title: 'Teams', description: 'Pick one', color: [] });
  const label = ':wales:'.repeat(11);
  assert.ok(label.length <= 80, 'the typed label is already too long');
  await addRoleByForm(id, { role_id: RED, label, emoji: '', style: 'Secondary' });
  const shown = await view(id);
  const text = textsOf(shown);
  assert.ok(text.includes('The label is too long once its emojis are shown (154 of 80 characters).'), text);
  assert.equal(publishButton(shown)?.disabled, true, 'Publish is on');
  assert.equal(draft(id).roles?.[0].label, label);
  await pressId(publishButton(shown)!.id);
  assert.equal(world.channel.sent.length, 0, 'something was posted');
});
