/**
 * Scheduled Messages - List Panel
 *
 * Every group of the server, drafts among them, a page at a time; the page travels in the ids.
 */

import { ButtonBuilder, ButtonStyle, ContainerBuilder, GatewayIntentBits, SectionBuilder, TextDisplayBuilder } from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, createContainer, createSeparator, createButton, createButtonRow, V2Colors } from '@internal/utils/panel/v2';

import { createDraft, getAllGroups, getMaxGroups, getMaxMessagesPerGroup, getUserTimezone, isDraft } from '../utils/storage';
import { ScheduledGroup } from '../types/scheduled';
import { Resolve } from '../utils/checks';
import { draftBlockers } from '../utils/typed';
import { calculateNextSend, botLacksPinPermission } from '../manager/scheduler';
import { BTN, DOT, GROUPS_PER_PAGE, LIST_PANEL_ID, PANEL_PERMISSIONS, STATUS_ICONS } from './constants';
import { btnId, groupFor, groupName, groupState, inCode, isResponse, pageArg, parseAction, relative, resolverOf, said, serverOnly } from './common';

export const LIST_TEXT = {
  empty: '**No scheduled message groups**\n\nCreate a group to send messages on a schedule.',
  newOff: (max: number) => `New Group is off: this server allows ${max} groups, drafts included. Delete one first.`,
  bulkOff: 'Bulk Edit All is off: there is no group yet.',
  deleted: 'Group deleted.',
};

function totalPages(count: number, perPage: number): number {
  return Math.max(1, Math.ceil(count / perPage));
}

export function listPageOf(guildId: string, groupId: string): number {
  const index = getAllGroups(guildId).findIndex(g => g.id === groupId);
  return index === -1 ? 1 : Math.floor(index / GROUPS_PER_PAGE) + 1;
}

function rowDetails(context: PanelContext, group: ScheduledGroup, groups: ScheduledGroup[], resolve: Resolve): string {
  const count = group.messages.length;
  const mode = group.selectionMode === 'random' ? `Random \`${group.randomOldestPercent}\`%` : 'Sequential';
  const facts = `\`${count}\` message${count === 1 ? '' : 's'} ${DOT} ${mode}`;
  if (isDraft(group)) {
    const others = groups.filter(g => g.id !== group.id).map(g => g.name);
    const blockers = draftBlockers(group, others, getMaxMessagesPerGroup(group.guildId), resolve);
    if (blockers.length === 0) return `-# Ready to create ${DOT} ${facts}`;
    const more = blockers.length > 2 ? ` (+${blockers.length - 2} more)` : '';
    return `-# ${STATUS_ICONS.WARNING} ${inCode(blockers.slice(0, 2).join(' '), 150)}${more}`;
  }
  const parts: string[] = [];
  if (group.lastError) parts.push(`${STATUS_ICONS.WARNING} ${said(group.lastError.reason, 120)} ${relative(group.lastError.at)}`);
  if (group.enabled) {
    const next = group.nextSendAt ?? calculateNextSend(group.schedule);
    if (next) parts.push(`Next ${relative(next)}`);
  }
  parts.push(facts);
  if (group.autoPin) {
    parts.push(botLacksPinPermission(context.client, group.guildId, group.channelId) ? `${STATUS_ICONS.PIN}${STATUS_ICONS.WARNING}` : STATUS_ICONS.PIN);
  }
  return `-# ${parts.join(` ${DOT} `)}`;
}

function countsLine(groups: ScheduledGroup[]): string {
  const counts = new Map<string, number>();
  for (const group of groups) {
    const { words } = groupState(group);
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  return [...counts.entries()].map(([words, n]) => `\`${n}\` ${words}`).join(` ${DOT} `);
}

function pageRow(panelId: string, action: string, page: number, pages: number, ...extra: ButtonBuilder[]) {
  return createButtonRow(
    createButton(btnId(panelId, action, page - 1), '◀', ButtonStyle.Secondary).setDisabled(page <= 1),
    createButton(btnId(panelId, `${action}_at`, page), `${page}/${pages}`, ButtonStyle.Secondary).setDisabled(true),
    createButton(btnId(panelId, action, page + 1), '▶', ButtonStyle.Secondary).setDisabled(page >= pages),
    ...extra,
  );
}

export function buildListView(context: PanelContext, requestedPage: number, noticeText?: string): PanelResponse {
  const guildId = context.guildId!;
  const groups = getAllGroups(guildId);
  const pages = totalPages(groups.length, GROUPS_PER_PAGE);
  const page = Math.min(Math.max(1, requestedPage), pages);
  const resolve = resolverOf(context);
  const maxGroups = getMaxGroups(guildId);
  const atLimit = groups.length >= maxGroups;

  const container: ContainerBuilder = createContainer(V2Colors.primary);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `## ${STATUS_ICONS.TITLE} Scheduled Messages\n-# \`${groups.length}\`/\`${maxGroups}\` groups${noticeText ? `\n${noticeText}` : ''}`
  ));
  container.addSeparatorComponents(createSeparator());

  if (groups.length === 0) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(LIST_TEXT.empty));
  } else {
    for (const group of groups.slice((page - 1) * GROUPS_PER_PAGE, page * GROUPS_PER_PAGE)) {
      const state = groupState(group);
      const draft = isDraft(group);
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(
            `### ${state.icon} ${groupName(group, resolve, 60)} ${DOT} ${state.words}\n${rowDetails(context, group, groups, resolve)}`
          ))
          .setButtonAccessory(
            createButton(btnId(LIST_PANEL_ID, BTN.OPEN, group.id), draft ? 'Open' : 'View', ButtonStyle.Secondary)
          )
      );
    }
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${countsLine(groups)}\n-# Page ${page} of ${pages}`));
  }

  container.addSeparatorComponents(createSeparator());
  const reasons = [atLimit ? LIST_TEXT.newOff(maxGroups) : '', groups.length === 0 ? LIST_TEXT.bulkOff : ''].filter(Boolean);
  if (reasons.length > 0) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(reasons.map(r => `-# ${r}`).join('\n')));
  container.addActionRowComponents(pageRow(LIST_PANEL_ID, BTN.PAGE, page, pages));
  container.addActionRowComponents(createButtonRow(
    createButton(btnId(LIST_PANEL_ID, BTN.NEW, page), 'New Group', ButtonStyle.Success).setEmoji('➕').setDisabled(atLimit),
    createButton(btnId(LIST_PANEL_ID, BTN.BULK_ALL, 1), 'Bulk Edit All', ButtonStyle.Secondary).setEmoji(STATUS_ICONS.BULK).setDisabled(groups.length === 0),
  ));
  return createV2Response([container]);
}

function buildBulkPicker(context: PanelContext, requestedPage: number): PanelResponse {
  const groups = getAllGroups(context.guildId!);
  const pages = totalPages(groups.length, GROUPS_PER_PAGE);
  const page = Math.min(Math.max(1, requestedPage), pages);
  const resolve = resolverOf(context);

  const container = createContainer(V2Colors.primary)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${STATUS_ICONS.BULK} Bulk Edit: pick a group\n-# Each group's messages are edited as one JSON list.`))
    .addSeparatorComponents(createSeparator());
  for (const group of groups.slice((page - 1) * GROUPS_PER_PAGE, page * GROUPS_PER_PAGE)) {
    const state = groupState(group);
    const count = group.messages.length;
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(
          `**${state.icon} ${groupName(group, resolve, 60)}**\n-# \`${count}\` message${count === 1 ? '' : 's'} ${DOT} ${state.words}`
        ))
        .setButtonAccessory(createButton(btnId(LIST_PANEL_ID, BTN.BULK_SELECT, group.id), 'Bulk Edit', ButtonStyle.Secondary).setEmoji(STATUS_ICONS.BULK))
    );
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Page ${page} of ${pages}`));
  container.addSeparatorComponents(createSeparator());
  container.addActionRowComponents(pageRow(LIST_PANEL_ID, BTN.BULK_ALL, page, pages,
    createButton(btnId(LIST_PANEL_ID, BTN.PAGE, 1), 'Back', ButtonStyle.Secondary)));
  return createV2Response([container]);
}

async function openEditor(context: PanelContext, group: ScheduledGroup, noticeText?: string): Promise<PanelResponse> {
  const { buildEditorView } = await import('./editorView');
  return buildEditorView(context, group, { notice: noticeText });
}

async function openBulk(context: PanelContext, group: ScheduledGroup): Promise<PanelResponse> {
  const { buildBulkView } = await import('./bulkEdit');
  return buildBulkView(context, group, 'l');
}

const listPanel: PanelOptions = {
  id: LIST_PANEL_ID,
  name: 'Scheduled Messages',
  description: 'Manage scheduled messages and announcements',
  category: 'Chat',

  showInAdminPanel: true,
  adminPanelOrder: 60,
  adminPanelIcon: '⏰',

  panelScope: 'guild',
  requiredIntents: [GatewayIntentBits.Guilds],
  requiredPermissions: PANEL_PERMISSIONS,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    return buildListView(context, 1);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(buttonId);
    const guildId = context.guildId;

    if (action === BTN.NEW) {
      const timezone = getUserTimezone(context.userId);
      const channelId = context.accessMethod === 'web_ui' ? '' : (context.interaction?.channelId ?? '');
      const draft = createDraft(guildId, {
        channelId,
        schedule: { type: 'daily', timeHour: 9, timeMinute: 0, startDate: Date.now(), utcOffset: timezone.utcOffset, minuteModifier: timezone.minuteModifier },
      });
      if (!draft) return buildListView(context, pageArg(args[0]), `${STATUS_ICONS.WARNING} Nothing was made: ${LIST_TEXT.newOff(getMaxGroups(guildId))}`);
      return openEditor(context, draft);
    }

    if (action === BTN.OPEN || action === BTN.BULK_SELECT) {
      const found = groupFor(context, args[0]);
      if (isResponse(found)) return found;
      return action === BTN.OPEN ? openEditor(context, found) : openBulk(context, found);
    }

    if (action === BTN.BULK_ALL) {
      const groups = getAllGroups(guildId);
      if (groups.length === 1) return openBulk(context, groups[0]);
      if (groups.length === 0) return buildListView(context, 1, `${STATUS_ICONS.WARNING} ${LIST_TEXT.bulkOff}`);
      return buildBulkPicker(context, pageArg(args[0]));
    }

    return buildListView(context, pageArg(args[0]));
  },
};

export default listPanel;
