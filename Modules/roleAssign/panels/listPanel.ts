/**
 * Role Assignment - List Panel
 *
 * Main panel showing all role assignment groups with pagination.
 * Entry point for Role Assignment management.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  GatewayIntentBits,
  Client,
  TextChannel,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import {
  createV2Response,
  createContainer,
  createText,
  createSeparator,
  createButton,
  createButtonRow,
  V2Colors,
} from '@internal/utils/panel/v2';
import { getAllGroups } from '../manager/data';
import { PendingRoleAssignment, RoleAssignmentGroup } from '../types/roleAssign';
import {
  LIST_PANEL_ID,
  BTN_LIST_NEW,
  BTN_LIST_EDIT,
  BTN_LIST_OPEN,
  BTN_LIST_PREV,
  BTN_LIST_NEXT,
  BTN_LIST_PAGE,
  GROUPS_PER_PAGE,
} from '../constants/prefixes';
import {
  MAX_DRAFTS,
  countDrafts,
  createPendingAssignment,
  draftForGroup,
  editedGroup,
  getPendingAssignment,
  holdsNothing,
  loadPendingAssignments,
  removeOldEmptyDrafts,
} from '../state';
import { getMaxGroups } from '../utils/limits';
import { resolveActor, Actor } from '../utils/actor';
import { buildDraftGoneResponse, checkFor, guildOf } from './createView';
import { resolveEmojisInText, truncateWithEmojis } from '@internal/utils/emojiHandler';
import { EmojiScope } from '../utils/messageBuilder';

export const LIST_TEXT = {
  unsaved: 'unsaved changes',
  open: 'Open',
  drafts: (count: number) => `-# *\`${count}\` Draft${count === 1 ? '' : 's'}*`,
  published: (count: number) => `-# *\`${count}\` Published*`,
  newOffGroups: (max: number) => `New Group is off: this server has ${max} published groups, the most allowed. Delete one first.`,
  newOffDrafts: `New Group is off: this server has ${MAX_DRAFTS} drafts, the most allowed. Publish or delete one first.`,
  draftsFull: `Nothing was opened: this server has ${MAX_DRAFTS} drafts, the most allowed. Publish or delete one first.`,
  groupGone: 'That group no longer exists. It may have been deleted.',
};

// State storage for list panel pagination
const listPanelState = new Map<string, { currentPage: number }>();

function getListState(guildId: string, userId: string): { currentPage: number } {
  const key = `${guildId}:${userId}`;
  return listPanelState.get(key) || { currentPage: 1 };
}

function updateListState(guildId: string, userId: string, updates: Partial<{ currentPage: number }>): void {
  const key = `${guildId}:${userId}`;
  const current = getListState(guildId, userId);
  listPanelState.set(key, { ...current, ...updates });
}

/**
 * Get display mode icon
 */
function getDisplayModeIcon(mode: string): string {
  switch (mode) {
    case 'embed-inside': return '📦';
    case 'embed-outside': return '📋';
    case 'text-only': return '📝';
    default: return '📦';
  }
}

/**
 * Get interaction mode icon
 */
function getInteractionModeIcon(mode: string): string {
  return mode === 'reaction' ? '😀' : '🔘';
}

/**
 * Format group summary for list display
 */
function formatGroupSummary(group: RoleAssignmentGroup): string {
  const parts: string[] = [];

  // Display mode
  parts.push(getDisplayModeIcon(group.displayMode));

  // Interaction mode
  parts.push(getInteractionModeIcon(group.interactionMode));

  // Selection mode
  const selLabel = group.selectionMode === 'single' ? 'Single' :
                   group.selectionMode === 'exclusive' ? 'Exclusive' : 'Multiple';
  parts.push(selLabel);

  // Role count
  parts.push(`${group.roles.length} role(s)`);

  return parts.join(' \u00B7 ');
}

/**
 * Check if a message exists in the channel
 */
async function checkMessageExists(client: Client, channelId: string, messageId: string): Promise<boolean> {
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !('messages' in channel)) return false;
    await (channel as TextChannel).messages.fetch(messageId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build message link or deleted indicator
 */
function buildMessageLink(guildId: string, channelId: string, messageId: string, exists: boolean): string {
  if (exists) {
    return `[View](https://discord.com/channels/${guildId}/${channelId}/${messageId})`;
  }
  return '\u274C Deleted';
}

/**
 * Get group display name
 */
function getGroupName(group: RoleAssignmentGroup, scope: EmojiScope): string {
  if (group.embedTitle) {
    return truncateWithEmojis(resolveEmojisInText(group.embedTitle, scope.client, scope.guild), 100);
  }
  if (group.textContent) {
    const firstLine = group.textContent.split('\n')[0];
    return truncateWithEmojis(resolveEmojisInText(firstLine, scope.client, scope.guild), 30);
  }
  return `Group ${group.id.substring(0, 8)}`;
}

function getDraftName(pending: PendingRoleAssignment, scope: EmojiScope): string {
  const name = pending.embedTitle || (pending.textContent ? pending.textContent.split('\n')[0] : '');
  if (!name) return `Draft ${pending.id.substring(0, 8)}`;
  return truncateWithEmojis(resolveEmojisInText(name, scope.client, scope.guild), 30);
}

type ListRow =
  | { kind: 'draft'; pending: PendingRoleAssignment }
  | { kind: 'group'; group: RoleAssignmentGroup; changed: boolean };

interface ListData {
  rows: ListRow[];
  groups: RoleAssignmentGroup[];
  draftCount: number;
  storedDrafts: number;
}

/** Drafts first (newest first), then published groups, as the giveaway lists its pending giveaways before the rest. */
function listData(guildId: string): ListData {
  const groups = getAllGroups(guildId);
  removeOldEmptyDrafts(guildId, groups);
  const pendings = loadPendingAssignments(guildId).filter(pending => !holdsNothing(pending, groups));
  const drafts = pendings.filter(pending => !editedGroup(pending, groups)).sort((a, b) => b.createdAt - a.createdAt);
  const changed = new Set(pendings.map(pending => editedGroup(pending, groups)).filter((group): group is RoleAssignmentGroup => !!group).map(group => group.id));
  const rows: ListRow[] = [
    ...drafts.map(pending => ({ kind: 'draft' as const, pending })),
    ...groups.map(group => ({ kind: 'group' as const, group, changed: changed.has(group.id) })),
  ];
  return { rows, groups, draftCount: drafts.length, storedDrafts: countDrafts(guildId, groups) };
}

/**
 * Build the list panel container
 */
async function buildListContainer(
  context: PanelContext,
  data: ListData,
  currentPage: number,
  totalPages: number,
  maxGroups: number,
  notice?: string
): Promise<ContainerBuilder> {
  const container = createContainer(V2Colors.primary);
  const guildId = context.guildId!;
  const { rows, groups } = data;
  const atLimit = groups.length >= maxGroups;
  const draftsFull = data.storedDrafts >= MAX_DRAFTS;

  // Title with count
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('## Role Assignment Groups')
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# ${groups.length}/${maxGroups} groups \u00B7 Manage role assignment messages${notice ? `\n\u274C ${notice}` : ''}`)
  );

  container.addSeparatorComponents(createSeparator());

  // Empty state
  if (rows.length === 0) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '**No role assignment groups**\n\n' +
        'Create a role assignment group to let users self-assign roles ' +
        'via buttons or reactions.'
      )
    );
  } else {
    // Calculate pagination
    const startIdx = (currentPage - 1) * GROUPS_PER_PAGE;
    const endIdx = Math.min(startIdx + GROUPS_PER_PAGE, rows.length);
    const pageRows = rows.slice(startIdx, endIdx);
    const guild = guildOf(context);
    const actor: Actor = guild ? await resolveActor(context, guild) : { kind: 'owner' };
    const scope: EmojiScope = { client: context.client, guild };

    const sections = await Promise.all(pageRows.map(async (row): Promise<SectionBuilder> => {
      if (row.kind === 'draft') {
        const { check } = await checkFor(context, row.pending, { guild, actor });
        return new SectionBuilder()
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`${check.icon} **${getDraftName(row.pending, scope)}**`),
            new TextDisplayBuilder().setContent(`-# ${check.summary}`)
          )
          .setButtonAccessory(
            new ButtonBuilder()
              .setCustomId(`panel_${LIST_PANEL_ID}_btn_${BTN_LIST_OPEN}_${row.pending.id}`)
              .setLabel(LIST_TEXT.open)
              .setStyle(ButtonStyle.Secondary)
          );
      }
      const { group } = row;
      const firstMessageId = group.messageIds[0];
      let messageLink = '\u274C Deleted';
      if (firstMessageId) {
        const exists = await checkMessageExists(context.client, group.channelId, firstMessageId);
        messageLink = buildMessageLink(guildId, group.channelId, firstMessageId, exists);
      }
      const changes = row.changed ? ` \u00B7 ${LIST_TEXT.unsaved}` : '';
      return new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`**${getGroupName(group, scope)}**`),
          new TextDisplayBuilder().setContent(`-# ${formatGroupSummary(group)} \u00B7 ${messageLink}${changes}`)
        )
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(`panel_${LIST_PANEL_ID}_btn_${BTN_LIST_EDIT}_${group.id}`)
            .setLabel('Edit')
            .setStyle(ButtonStyle.Secondary)
        );
    }));
    for (const section of sections) container.addSectionComponents(section);

    const summaryLines: string[] = [];
    if (data.draftCount > 0) summaryLines.push(LIST_TEXT.drafts(data.draftCount));
    if (groups.length > 0) summaryLines.push(LIST_TEXT.published(groups.length));
    if (summaryLines.length > 0) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(summaryLines.join('\n')));

    // Page indicator (always show for consistency)
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# Page ${currentPage} of ${totalPages}`)
    );
  }

  container.addSeparatorComponents(createSeparator());
  if (atLimit) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${LIST_TEXT.newOffGroups(maxGroups)}`));
  else if (draftsFull) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${LIST_TEXT.newOffDrafts}`));

  // Action buttons - pagination always visible, disabled at boundaries
  const actionButtons: ButtonBuilder[] = [];

  // Pagination buttons (always show, disable at boundaries per DEV.md)
  actionButtons.push(
    createButton(`panel_${LIST_PANEL_ID}_btn_${BTN_LIST_PREV}`, '\u25C0', ButtonStyle.Secondary)
      .setDisabled(currentPage <= 1),
    createButton(`panel_${LIST_PANEL_ID}_btn_${BTN_LIST_PAGE}`, `${currentPage}/${totalPages}`, ButtonStyle.Secondary)
      .setDisabled(true),
    createButton(`panel_${LIST_PANEL_ID}_btn_${BTN_LIST_NEXT}`, '\u25B6', ButtonStyle.Secondary)
      .setDisabled(currentPage >= totalPages)
  );

  // New group button (disabled if at limit)
  actionButtons.push(
    createButton(`panel_${LIST_PANEL_ID}_btn_${BTN_LIST_NEW}`, '+ New Group', ButtonStyle.Primary)
      .setDisabled(atLimit || draftsFull)
  );

  container.addActionRowComponents(createButtonRow(...actionButtons));

  return container;
}

/**
 * Build the list panel response
 */
async function buildListResponse(context: PanelContext, notice?: string): Promise<PanelResponse> {
  const guildId = context.guildId!;
  const userId = context.userId;

  const data = listData(guildId);
  const maxGroups = getMaxGroups(guildId);
  const totalPages = Math.max(1, Math.ceil(data.rows.length / GROUPS_PER_PAGE));

  // Get current page from state
  let currentPage = getListState(guildId, userId).currentPage;
  if (currentPage > totalPages) {
    currentPage = totalPages;
    updateListState(guildId, userId, { currentPage });
  }

  const container = await buildListContainer(context, data, currentPage, totalPages, maxGroups, notice);
  return createV2Response([container]);
}

const listPanel: PanelOptions = {
  id: LIST_PANEL_ID,
  name: 'Role Assignment',
  description: 'Create and manage role assignment messages',
  category: 'Moderation',

  showInAdminPanel: true,
  adminPanelOrder: 30,
  adminPanelIcon: '\uD83C\uDFF7\uFE0F',

  panelScope: 'guild',
  requiredIntents: [GatewayIntentBits.Guilds],
  requiredPermissions: ['ManageRoles'],

  // Web-UI requires channel selection for publishing role assignments
  requiresChannel: true,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!context.guildId) {
      return createV2Response([
        createContainer(V2Colors.danger)
          .addTextDisplayComponents(createText('## Error'))
          .addTextDisplayComponents(createText('This panel can only be used in a server.'))
      ]);
    }

    return buildListResponse(context);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const state = getListState(guildId, userId);

    // Handle pagination
    if (buttonId === BTN_LIST_PREV) {
      updateListState(guildId, userId, { currentPage: Math.max(1, state.currentPage - 1) });
      return await buildListResponse(context);
    }

    if (buttonId === BTN_LIST_NEXT) {
      const totalPages = Math.max(1, Math.ceil(listData(guildId).rows.length / GROUPS_PER_PAGE));
      updateListState(guildId, userId, { currentPage: Math.min(totalPages, state.currentPage + 1) });
      return await buildListResponse(context);
    }

    // Handle new group - create pending and navigate to create panel
    if (buttonId === BTN_LIST_NEW) {
      const groups = getAllGroups(guildId);
      const maxGroups = getMaxGroups(guildId);
      if (groups.length >= maxGroups) return await buildListResponse(context, LIST_TEXT.newOffGroups(maxGroups));
      if (countDrafts(guildId, groups) >= MAX_DRAFTS) return await buildListResponse(context, LIST_TEXT.newOffDrafts);

      const pending = createPendingAssignment(guildId, userId);

      // Navigate to create panel with the pending ID
      context.data = { pendingId: pending.id };

      // Import and call the create panel
      const createPanel = await import('./createPanel');
      return createPanel.default.callback(context);
    }

    if (buttonId.startsWith(BTN_LIST_OPEN + '_')) {
      const pendingId = buttonId.substring(BTN_LIST_OPEN.length + 1);
      if (!getPendingAssignment(guildId, pendingId)) return buildDraftGoneResponse();
      context.data = { pendingId };
      const createPanel = await import('./createPanel');
      return createPanel.default.callback(context);
    }

    if (buttonId.startsWith(BTN_LIST_EDIT + '_')) {
      const groupId = buttonId.substring(BTN_LIST_EDIT.length + 1);
      const groups = getAllGroups(guildId);
      const group = groups.find(g => g.id === groupId);
      if (!group) return await buildListResponse(context, LIST_TEXT.groupGone);

      const result = draftForGroup(guildId, userId, group, groups);
      if ('full' in result) return await buildListResponse(context, LIST_TEXT.draftsFull);
      context.data = { pendingId: result.pending.id };

      // Import and call the create panel
      const createPanel = await import('./createPanel');
      return createPanel.default.callback(context);
    }

    return await buildListResponse(context);
  },
};

export default listPanel;
