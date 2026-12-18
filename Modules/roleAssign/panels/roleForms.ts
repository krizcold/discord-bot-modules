import {
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { PendingRoleAssignment, RoleAssignmentEntry } from '../types/roleAssign';
import { draftForGroup, getPendingAssignment, updatePendingAssignment } from '../state';
import { getAllGroups } from '../manager/data';
import { withResolvedEmoji } from '../utils/emoji';
import { getModalEntityValues, getModalFieldValue, getModalSelectValues } from '../utils/modalFields';
import { PANEL_ID } from '../constants/prefixes';
import { buildCreatePanelResponse, guildOf, pageOfIndex } from './createView';

export const FORM_TEXT = {
  addTitle: 'Add Role',
  editTitle: 'Edit Role',
  role: 'Role',
  roleAdd: 'The role people get from this button or reaction.',
  roleEdit: 'The role people get. Leave it as it is to keep it.',
  roleGone: 'The role chosen before no longer exists: pick another.',
  label: 'Button label',
  labelHelp: 'Text on the button. A button needs a label, an emoji, or both.',
  emoji: 'Emoji',
  emojiHelpButton: 'Shown on the button: a standard emoji, :name: or a server emoji.',
  emojiHelpReaction: 'The reaction people add: a standard emoji, :name: or a server emoji.',
  colour: 'Button colour',
  colourHelp: 'The colour of the button.',
  staleRemove: 'Nothing was removed: the list changed since this panel was drawn.',
  roleNotFound: 'That role is no longer in the list.',
  listChanged: 'The list changed while the form was open, so your entry was added at the end of the list.',
};

const COLOURS: Array<[string, keyof typeof ButtonStyle]> = [
  ['Gray', 'Secondary'],
  ['Blue', 'Primary'],
  ['Green', 'Success'],
  ['Red', 'Danger'],
];

function roleLabel(roleId: string | null, guildHasRole: boolean): LabelBuilder {
  const menu = new RoleSelectMenuBuilder().setCustomId('role_id').setPlaceholder(FORM_TEXT.role);
  if (roleId && guildHasRole) {
    menu.setDefaultRoles(roleId).setRequired(true);
  } else {
    menu.setRequired(roleId === null);
  }
  const description = !roleId ? FORM_TEXT.roleAdd : guildHasRole ? FORM_TEXT.roleEdit : FORM_TEXT.roleGone;
  return new LabelBuilder().setLabel(FORM_TEXT.role).setDescription(description).setRoleSelectMenuComponent(menu);
}

function textLabel(id: string, label: string, help: string, value: string, max: number): LabelBuilder {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(label)
    .setRequired(false)
    .setMaxLength(max);
  if (value) input.setValue(value.slice(0, max));
  return new LabelBuilder().setLabel(label).setDescription(help).setTextInputComponent(input);
}

function colourLabel(current: ButtonStyle | undefined): LabelBuilder {
  const chosen = current ? ButtonStyle[current] : 'Secondary';
  const menu = new StringSelectMenuBuilder()
    .setCustomId('style')
    .setPlaceholder(FORM_TEXT.colour)
    .addOptions(COLOURS.map(([name, value]) =>
      new StringSelectMenuOptionBuilder().setLabel(name).setValue(value).setDefault(chosen === value)
    ));
  return new LabelBuilder().setLabel(FORM_TEXT.colour).setDescription(FORM_TEXT.colourHelp).setStringSelectMenuComponent(menu);
}

function roleModal(customId: string, title: string, entry: RoleAssignmentEntry | null, reactionMode: boolean, guildHasRole: boolean): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(customId).setTitle(title);
  modal.addLabelComponents(roleLabel(entry ? entry.roleId : null, guildHasRole));
  const emojiValue = entry ? (entry.emojiInput ?? entry.displayEmoji ?? entry.emoji ?? '') : '';
  if (reactionMode) {
    modal.addLabelComponents(textLabel('emoji', FORM_TEXT.emoji, FORM_TEXT.emojiHelpReaction, emojiValue, 100));
    return modal;
  }
  modal.addLabelComponents(
    textLabel('label', FORM_TEXT.label, FORM_TEXT.labelHelp, entry?.label ?? '', 80),
    textLabel('emoji', FORM_TEXT.emoji, FORM_TEXT.emojiHelpButton, emojiValue, 100),
    colourLabel(entry?.style),
  );
  return modal;
}

export function buildAddRoleModal(pendingId: string, reactionMode: boolean): ModalBuilder {
  return roleModal(`panel_${PANEL_ID}_modal_add_role_${pendingId}`, FORM_TEXT.addTitle, null, reactionMode, false);
}

export function buildEditRoleModal(
  context: PanelContext,
  pending: PendingRoleAssignment,
  roleIndex: number
): ModalBuilder {
  const entry = (pending.roles || [])[roleIndex];
  const guild = guildOf(context);
  const exists = !!entry.roleId && !!guild?.roles.cache.get(entry.roleId) && entry.roleId !== guild?.id;
  const reactionMode = (pending.interactionMode || 'button') === 'reaction';
  return roleModal(`panel_${PANEL_ID}_modal_edit_role_${pending.id}_${roleIndex}_${entry.roleId}`, FORM_TEXT.editTitle, entry, reactionMode, exists);
}

function sentStyle(context: PanelContext): ButtonStyle | undefined {
  const value = getModalSelectValues(context, 'style')[0];
  if (!value || !(value in ButtonStyle)) return undefined;
  const style = ButtonStyle[value as keyof typeof ButtonStyle];
  return typeof style === 'number' ? style : undefined;
}

function roleNameOf(context: PanelContext, roleId: string): string | undefined {
  return roleId ? guildOf(context)?.roles.cache.get(roleId)?.name : undefined;
}

/** The draft a form was opened on; a change draft that someone removed meanwhile is made again from its group. */
function draftForForm(context: PanelContext, pendingId: string): PendingRoleAssignment | undefined {
  const guildId = context.guildId!;
  const pending = getPendingAssignment(guildId, pendingId);
  if (pending) return pending;
  const groups = getAllGroups(guildId);
  const group = groups.find(entry => entry.id === pendingId);
  if (!group) return undefined;
  const result = draftForGroup(guildId, context.userId, group, groups);
  return 'full' in result ? undefined : result.pending;
}

/** Among the entries with the form's role, the one nearest to the place the form was opened on. */
function entryForForm(roles: RoleAssignmentEntry[], formIndex: number, formRoleId: string): number {
  if (roles[formIndex]?.roleId === formRoleId) return formIndex;
  if (!formRoleId) return -1;
  let best = -1;
  roles.forEach((entry, index) => {
    if (entry.roleId === formRoleId && (best === -1 || Math.abs(index - formIndex) < Math.abs(best - formIndex))) best = index;
  });
  return best;
}

export async function handleAddRoleModal(context: PanelContext, pendingId: string): Promise<PanelResponse | null> {
  const guildId = context.guildId!;
  const pending = draftForForm(context, pendingId);
  if (!pending) return null;
  const reactionMode = (pending.interactionMode || 'button') === 'reaction';
  const roleId = getModalEntityValues(context, 'role_id')[0] ?? '';
  const entry = withResolvedEmoji({
    roleId,
    roleName: roleNameOf(context, roleId),
    label: reactionMode ? '' : getModalFieldValue(context, 'label').trim(),
    emojiInput: getModalFieldValue(context, 'emoji').trim() || undefined,
    style: sentStyle(context) ?? ButtonStyle.Secondary,
  }, context.client, guildOf(context));
  const roles = [...(pending.roles || []), entry];
  const updated = updatePendingAssignment(guildId, pendingId, { roles }) ?? { ...pending, roles };
  return buildCreatePanelResponse(context, updated, pageOfIndex(roles.length - 1, roles.length));
}

/**
 * The form names the entry by its place and its role id. When someone changed the list while it was open, the entry is
 * found by its role id (the nearest such entry), or the submitted values are added at the end: what was typed is never thrown away.
 */
export async function handleEditRoleModal(context: PanelContext, pendingId: string, formIndex: number, formRoleId: string): Promise<PanelResponse | null> {
  const guildId = context.guildId!;
  const pending = draftForForm(context, pendingId);
  if (!pending) return null;
  const roles = [...(pending.roles || [])];
  let roleIndex = entryForForm(roles, formIndex, formRoleId);
  let notice: string | undefined;
  if (roleIndex === -1) {
    roleIndex = roles.length;
    notice = FORM_TEXT.listChanged;
  }
  const old: RoleAssignmentEntry = roles[roleIndex] ?? { roleId: formRoleId, label: '', style: ButtonStyle.Secondary };
  const reactionMode = (pending.interactionMode || 'button') === 'reaction';
  const roleId = getModalEntityValues(context, 'role_id')[0] || old.roleId;
  roles[roleIndex] = withResolvedEmoji({
    ...old,
    roleId,
    roleName: roleNameOf(context, roleId) ?? (roleId === old.roleId ? old.roleName : undefined),
    label: reactionMode ? old.label : getModalFieldValue(context, 'label').trim(),
    emojiInput: getModalFieldValue(context, 'emoji').trim() || undefined,
    emoji: undefined,
    displayEmoji: undefined,
    style: reactionMode ? old.style : (sentStyle(context) ?? old.style),
  }, context.client, guildOf(context));
  const updated = updatePendingAssignment(guildId, pendingId, { roles }) ?? { ...pending, roles };
  return buildCreatePanelResponse(context, updated, pageOfIndex(roleIndex, roles.length), notice);
}

/** The remove menu's value is `<place>:<role id>`; nothing is removed when the place holds another role now. */
export async function handleRemoveRole(context: PanelContext, pendingId: string, value: string): Promise<PanelResponse | null> {
  const guildId = context.guildId!;
  const pending = getPendingAssignment(guildId, pendingId);
  if (!pending) return null;
  const roles = [...(pending.roles || [])];
  const separator = value.indexOf(':');
  const index = separator > 0 ? Number(value.slice(0, separator)) : NaN;
  const roleId = separator > 0 ? value.slice(separator + 1) : '';
  if (!Number.isInteger(index) || !roles[index] || roles[index].roleId !== roleId) {
    const near = Number.isInteger(index) ? index : 0;
    return buildCreatePanelResponse(context, pending, pageOfIndex(near, roles.length), FORM_TEXT.staleRemove);
  }
  roles.splice(index, 1);
  const updated = updatePendingAssignment(guildId, pendingId, { roles }) ?? { ...pending, roles };
  return buildCreatePanelResponse(context, updated, pageOfIndex(index, roles.length));
}
