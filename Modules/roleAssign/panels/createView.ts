import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  Guild,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { paginate, buildPaginationRow } from '@internal/utils/panel/paginationUtils';
import { resolveEmojisInText, simplifyEmojisForPlainText, truncateWithEmojis } from '@internal/utils/emojiHandler';
import { PendingRoleAssignment, RoleAssignmentEntry } from '../types/roleAssign';
import { getAllGroups } from '../manager/data';
import { editedGroup } from '../state';
import { getMaxGroups } from '../utils/limits';
import { Actor, resolveActor } from '../utils/actor';
import { checkDraft, codeSafe, DraftCheck, hasValidAppearance, RoleCheck } from '../utils/problems';
import { partButton } from '../utils/buttonStyles';
import {
  PANEL_ID,
  BTN_BACK_LIST,
  BTN_ADD_ROLE,
  BTN_EDIT_ROLE,
  BTN_APPEARANCE,
  BTN_PUBLISH,
  BTN_SAVE_EDIT,
  BTN_DELETE,
  BTN_DISCARD,
  DROPDOWN_REMOVE_ROLE,
  buildButtonId,
} from '../constants/prefixes';

export const ROLES_PER_PAGE = 5;

export const VIEW_TEXT = {
  removePlaceholder: '🗑️ Remove a role...',
  noRoles: '-# No roles added yet. Click "Add Role" to add one.',
  locked: (editing: boolean) => `-# ${editing ? 'Saving is' : 'Publish is'} off until the problems marked ⚠️ are fixed.`,
  noRoleChosen: 'No role',
  noLabelOrEmoji: '*(no label or emoji)*',
  noEmoji: '*(no emoji)*',
  gone: 'This draft no longer exists: it was published, discarded or deleted, perhaps in another panel.',
  discard: 'Discard changes',
};

export interface CheckedDraft {
  check: DraftCheck;
  guild: Guild | null;
  actor: Actor;
  /** True when the draft changes a group that is still published; a draft whose group is gone is a new one. */
  editing: boolean;
  /** True when that group was changed after the draft was made from it: nothing may be saved from the draft. */
  stale: boolean;
}

export function guildOf(context: PanelContext): Guild | null {
  if (!context.guildId) return null;
  return context.client.guilds.cache.get(context.guildId) ?? null;
}

/** The draft's problems for the person in this context, with their rank read from the server now. */
export async function checkFor(context: PanelContext, pending: PendingRoleAssignment, known?: { guild: Guild | null; actor: Actor }): Promise<CheckedDraft> {
  const guild = known ? known.guild : guildOf(context);
  const actor: Actor = known ? known.actor : guild ? await resolveActor(context, guild) : { kind: 'owner' };
  const groups = context.guildId ? getAllGroups(context.guildId) : [];
  const original = editedGroup(pending, groups);
  const editing = !!original;
  const stale = !!original && pending.originalUpdatedAt !== original.updatedAt;
  const max = context.guildId ? getMaxGroups(context.guildId) : Infinity;
  const publishedRoleIds = new Set((original?.roles ?? []).map(entry => entry.roleId));
  const check = checkDraft({
    pending, client: context.client, guild, actor, publishedRoleIds, editing, stale,
    groupLimitReached: !editing && groups.length >= max ? max : undefined,
  });
  return { check, guild, actor, editing, stale };
}

export function buildDraftGoneResponse(): PanelResponse {
  const container = new ContainerBuilder().setAccentColor(V2Colors.warning)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## Draft not found\n${VIEW_TEXT.gone}`))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(buildButtonId(BTN_BACK_LIST)).setLabel('◀ Back').setStyle(ButtonStyle.Secondary),
    ));
  return createV2Response([container]);
}

export function pageOfIndex(index: number, roleCount: number): number {
  const lastPage = Math.max(0, Math.ceil(roleCount / ROLES_PER_PAGE) - 1);
  return Math.max(0, Math.min(Math.floor(index / ROLES_PER_PAGE), lastPage));
}

function colourName(entry: RoleAssignmentEntry): string {
  return entry.style === ButtonStyle.Primary ? 'Blue'
    : entry.style === ButtonStyle.Success ? 'Green'
    : entry.style === ButtonStyle.Danger ? 'Red'
    : 'Gray';
}

function roleText(entry: RoleAssignmentEntry, check: RoleCheck): string {
  if (!entry.roleId) return VIEW_TEXT.noRoleChosen;
  const name = check.roleName ?? entry.roleName;
  return name ? `@${name}` : `<@&${entry.roleId}>`;
}

function roleSectionText(entry: RoleAssignmentEntry, check: RoleCheck, reactionMode: boolean): string {
  const emoji = check.emoji.kind === 'ok' ? check.emoji.display : '';
  const label = !reactionMode && entry.label ? `\`${codeSafe(entry.label)}\`` : '';
  let first: string;
  if (emoji && label) first = `**${emoji} ${label}**`;
  else if (emoji) first = emoji;
  else if (label) first = `**${label}**`;
  else first = reactionMode ? VIEW_TEXT.noEmoji : VIEW_TEXT.noLabelOrEmoji;
  const second = reactionMode ? roleText(entry, check) : `${roleText(entry, check)} · ${colourName(entry)}`;
  return [first, second, ...check.reasons.map(reason => `⚠️ ${reason}`)].join('\n');
}

function removeMenu(context: PanelContext, pending: PendingRoleAssignment, start: number, entries: RoleAssignmentEntry[], checks: RoleCheck[]) {
  const guild = guildOf(context);
  const options = entries.map((entry, offset) => {
    const index = start + offset;
    const name = entry.roleId ? (checks[index].roleName ?? entry.roleName ?? entry.roleId) : VIEW_TEXT.noRoleChosen;
    const option = new StringSelectMenuOptionBuilder()
      .setLabel(`${index + 1}. ${name}`.slice(0, 100))
      .setValue(`${index}:${entry.roleId}`);
    if (entry.label && (pending.interactionMode || 'button') === 'button') {
      option.setDescription(truncateWithEmojis(simplifyEmojisForPlainText(resolveEmojisInText(entry.label, context.client, guild)), 100));
    }
    return option;
  });
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`panel_${PANEL_ID}_dropdown_${DROPDOWN_REMOVE_ROLE}_${pending.id}`)
      .setPlaceholder(VIEW_TEXT.removePlaceholder)
      .addOptions(options)
  );
}

export async function buildCreatePanelResponse(
  context: PanelContext,
  pending: PendingRoleAssignment,
  currentPage: number = 0,
  notice?: string
): Promise<PanelResponse> {
  const { check, editing, stale } = await checkFor(context, pending);
  const roles = pending.roles || [];
  const page = Math.max(0, Math.min(currentPage, Math.max(0, Math.ceil(roles.length / ROLES_PER_PAGE) - 1)));
  const displayMode = pending.displayMode || 'embed-inside';
  const interactionMode = pending.interactionMode || 'button';
  const selectionMode = pending.selectionMode || 'multiple';
  const reactionMode = interactionMode === 'reaction';
  const appearanceValid = hasValidAppearance(pending) && check.textProblems.length === 0;

  const container = new ContainerBuilder().setAccentColor(check.ready ? V2Colors.success : V2Colors.warning);
  const headerText = editing ? '## Edit Role Assignment' : '## Create Role Assignment';
  const modeLabel = displayMode === 'text-only' ? 'Text' : displayMode === 'embed-outside' ? 'Embed+' : 'Embed';
  const interLabel = interactionMode === 'button' ? 'Buttons' : 'Reactions';
  const selLabel = selectionMode === 'single' ? 'Single' : selectionMode === 'exclusive' ? 'Exclusive' : 'Multiple';
  const header = [`${headerText}\n-# ${modeLabel} · ${interLabel} · ${selLabel}`, check.status];
  if (notice) header.push(`❌ ${notice}`);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(header.join('\n')));

  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(buildButtonId(BTN_ADD_ROLE, pending.id)).setLabel('Add Role').setStyle(ButtonStyle.Success),
      partButton(
        new ButtonBuilder()
          .setCustomId(buildButtonId(BTN_APPEARANCE, pending.id))
          .setLabel(appearanceValid ? 'Appearance ✓' : 'Appearance'),
        appearanceValid
      ),
    )
  );
  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  const paginationPrefix = `panel_${PANEL_ID}_btn_nav_${pending.id}`;
  const paginated = paginate(roles, page, { itemsPerPage: ROLES_PER_PAGE, buttonPrefix: paginationPrefix });
  const start = page * ROLES_PER_PAGE;

  paginated.items.forEach((entry, offset) => {
    const index = start + offset;
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(roleSectionText(entry, check.roles[index], reactionMode)))
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(buildButtonId(BTN_EDIT_ROLE, pending.id, String(index)))
            .setLabel('Edit')
            .setStyle(reactionMode ? ButtonStyle.Secondary : (entry.style || ButtonStyle.Secondary))
        )
    );
  });

  const footer = roles.length > 0
    ? [`-# ${roles.length} role${roles.length !== 1 ? 's' : ''} configured`]
    : [VIEW_TEXT.noRoles];
  if (!check.ready && !stale) footer.push(VIEW_TEXT.locked(editing));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(footer.join('\n')));
  container.addActionRowComponents(buildPaginationRow(paginated, paginationPrefix));
  if (paginated.items.length > 0) container.addActionRowComponents(removeMenu(context, pending, start, paginated.items, check.roles));
  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  const locked = !check.ready;
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...(editing
        ? [
            new ButtonBuilder().setCustomId(buildButtonId(BTN_SAVE_EDIT, pending.id)).setLabel('Save + Edit').setStyle(ButtonStyle.Success).setDisabled(locked),
            new ButtonBuilder().setCustomId(buildButtonId(BTN_PUBLISH, pending.id)).setLabel('Save & Replace').setStyle(ButtonStyle.Success).setDisabled(locked),
          ]
        : [
            new ButtonBuilder().setCustomId(buildButtonId(BTN_PUBLISH, pending.id)).setLabel('Publish').setStyle(ButtonStyle.Success).setDisabled(locked),
          ]),
      new ButtonBuilder().setCustomId(buildButtonId(BTN_BACK_LIST, pending.id)).setLabel('◀ Back').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(buildButtonId(BTN_DELETE, pending.id)).setLabel('Delete').setStyle(ButtonStyle.Danger),
      ...(editing
        ? [new ButtonBuilder().setCustomId(buildButtonId(BTN_DISCARD, pending.id)).setLabel(VIEW_TEXT.discard).setStyle(ButtonStyle.Danger)]
        : []),
    )
  );

  return createV2Response([container]);
}
