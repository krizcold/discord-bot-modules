/**
 * Scheduled Messages - the editor's view of one group, draft or live.
 */

import {
  ActionRowBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  SectionBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, createContainer, createSeparator, createButton, createButtonRow } from '@internal/utils/panel/v2';
import { formatDuration } from '@internal/utils/duration';

import { MessageDesign, ScheduledGroup } from '../types/scheduled';
import { getMaxMessagesPerGroup, isDraft } from '../utils/storage';
import { Resolve, intervalOf } from '../utils/checks';
import { allTypedProblems, draftBlockers, groupFieldProblem, newMessageReason } from '../utils/typed';
import { designProblems } from '../utils/designForm';
import { messageWarnings } from './messagesView';
import { previewNextMessage, getCompletionProgress } from '../manager/selection';
import { calculateNextSend, botLacksPinPermission } from '../manager/scheduler';
import { BTN, CHANNELS_PER_PAGE, DOT, DROPDOWN, EDITOR_PANEL_ID, STATUS_ICONS, WEEKDAY_LABELS } from './constants';
import { btnId, dropdownId, footer, groupName, groupState, guildOf, inCode, otherNames, plain, relative, resolverOf, said, shown, stateStyle } from './common';

export interface EditorOptions {
  notice?: string;
  confirmDelete?: boolean;
  channelPage?: number;
}

export function scheduleText(group: ScheduledGroup): string {
  const schedule = group.schedule;
  switch (schedule.type) {
    case 'hourly':
    case 'custom':
      return `Every ${formatDuration(intervalOf(schedule))}`;
    case 'daily':
      return 'Daily';
    case 'weekly':
      return (schedule.weekdays || [0]).map(d => WEEKDAY_LABELS[d]).join(', ');
    case 'monthly':
      return `Day ${schedule.dayOfMonth || 1} of each month`;
    default:
      return schedule.type;
  }
}

function statusText(context: PanelContext, group: ScheduledGroup, options: EditorOptions): string {
  const state = groupState(group);
  const resolve = resolverOf(context);
  const lines: string[] = [];
  if (isDraft(group)) {
    const blockers = draftBlockers(group, otherNames(group.guildId, group.id), getMaxMessagesPerGroup(group.guildId), resolve);
    lines.push(blockers.length === 0
      ? `**Status:** ${state.icon} Draft ${DOT} ready: press Create to start it.`
      : `**Status:** ${state.icon} Draft ${DOT} Create is off until each of these is fixed:`);
    for (const blocker of blockers.slice(0, 12)) lines.push(`-# ${STATUS_ICONS.WARNING} ${inCode(blocker, 160)}`);
    if (blockers.length > 12) lines.push(`-# ... and ${blockers.length - 12} more.`);
    if (!group.enabled) lines.push('-# It starts paused once created.');
  } else {
    lines.push(`**Status:** ${state.icon} ${state.words}`);
    if (group.lastError) {
      lines.push(`-# ${STATUS_ICONS.WARNING} The last send failed ${relative(group.lastError.at)}: ${said(group.lastError.reason, 200)} The next send is scheduled as usual.`);
    }
    const typed = allTypedProblems(group, otherNames(group.guildId, group.id), getMaxMessagesPerGroup(group.guildId), resolve);
    for (const problem of typed.slice(0, 8)) {
      lines.push(`-# ${STATUS_ICONS.WARNING} ${problem.field}: ${inCode(problem.typed, 40)} is not used: ${inCode(problem.reason.split('\n')[0], 140)}`);
    }
    if (typed.length > 8) lines.push(`-# ... and ${typed.length - 8} more kept values.`);
    if (typed.some(p => p.field === 'Name')) lines.push(`-# The name in force: ${groupName(group, resolve)}`);
  }
  if (options.notice) lines.push(options.notice);
  return lines.join('\n');
}

function factsText(context: PanelContext, group: ScheduledGroup): string {
  const count = group.messages.length;
  const mode = group.selectionMode === 'random' ? `Random \`${group.randomOldestPercent}\`%` : 'Sequential';
  let messages = `${STATUS_ICONS.MESSAGES} **Messages:** \`${count}\` ${DOT} ${mode}`;
  if (!group.loop && !isDraft(group)) {
    const { sent, total } = getCompletionProgress(group);
    messages += ` ${DOT} \`${sent}\`/\`${total}\` sent`;
  }
  let schedule = `${STATUS_ICONS.SCHEDULE} **Schedule:** ${scheduleText(group)}`;
  const next = isDraft(group) ? calculateNextSend(group.schedule) : group.enabled ? group.nextSendAt : null;
  if (next) schedule += ` ${DOT} ${isDraft(group) ? 'First send' : 'Next send'} <t:${Math.floor(next / 1000)}:f> (${relative(next)})`;
  const channel = `📢 **Channel:** ${group.channelId ? `<#${group.channelId}>` : `${STATUS_ICONS.WARNING} Not set`}`;
  const pin = `${STATUS_ICONS.PIN} **Pin:** ${group.autoPin ? 'On' : 'Off'}`;
  const lines = [messages, schedule, channel, pin];

  const guildId = group.guildId;
  if (group.autoPin && botLacksPinPermission(context.client, guildId, group.channelId)) {
    lines.push(`-# ${STATUS_ICONS.WARNING} I need the Pin Messages permission in <#${group.channelId}> to pin.`);
  }
  const tracked = group.lastPinnedMessageId ? (group.lastPinnedChannelId || group.channelId) : undefined;
  if (tracked && tracked !== group.channelId && botLacksPinPermission(context.client, guildId, tracked)) {
    lines.push(`-# ${STATUS_ICONS.WARNING} I need the Pin Messages permission in <#${tracked}> to unpin the last pinned message.`);
  }
  return lines.join('\n');
}

interface ChannelOption { id: string; name: string }

export function textChannels(context: PanelContext): ChannelOption[] {
  const guild = guildOf(context);
  if (!guild) return [];
  return [...guild.channels.cache.values()]
    .filter(c => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
    .sort((a, b) => ('position' in a && 'position' in b ? (a.position as number) - (b.position as number) : 0))
    .map(c => ({ id: c.id, name: c.name }));
}

/** The channel picker: Discord's channel menu, or in the web UI (which does not send that menu back) a text menu in pages. */
function addChannelPicker(context: PanelContext, container: ReturnType<typeof createContainer>, group: ScheduledGroup, page: number): void {
  if (context.accessMethod !== 'web_ui') {
    const select = new ChannelSelectMenuBuilder()
      .setCustomId(dropdownId(EDITOR_PANEL_ID, DROPDOWN.CHANNEL_SELECT, group.id))
      .setPlaceholder('Select a channel')
      .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
    if (group.channelId) select.setDefaultChannels([group.channelId]);
    container.addActionRowComponents(new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select));
    return;
  }

  const channels = textChannels(context);
  if (channels.length === 0) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${STATUS_ICONS.WARNING} I can see no text channel in this server.`));
    return;
  }
  const pages = Math.max(1, Math.ceil(channels.length / CHANNELS_PER_PAGE));
  const current = Math.min(Math.max(1, page), pages);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(dropdownId(EDITOR_PANEL_ID, DROPDOWN.CHANNEL_MENU, group.id, current))
    .setPlaceholder(pages > 1 ? `Select a channel (page ${current} of ${pages})` : 'Select a channel')
    .addOptions(channels.slice((current - 1) * CHANNELS_PER_PAGE, current * CHANNELS_PER_PAGE).map(c =>
      new StringSelectMenuOptionBuilder().setLabel(plain(`#${c.name}`, 100)).setValue(c.id).setDefault(c.id === group.channelId)
    ));
  container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  if (pages > 1) {
    container.addActionRowComponents(createButtonRow(
      createButton(btnId(EDITOR_PANEL_ID, BTN.CHANNEL_PAGE, group.id, current - 1), '◀ Channels', ButtonStyle.Secondary).setDisabled(current <= 1),
      createButton(btnId(EDITOR_PANEL_ID, BTN.CHANNEL_PAGE, group.id, current + 1), 'Channels ▶', ButtonStyle.Secondary).setDisabled(current >= pages),
    ));
  }
}

export interface PartState {
  filled: boolean;
  warn: boolean;
}

const SCHEDULE_KEPT = ['time', 'interval', 'dayOfMonth', 'randomPercent'] as const;

function designSet(design: MessageDesign | undefined): boolean {
  if (!design) return false;
  return design.messageType === 'embed' || !!design.title || !!design.prefix || !!design.footer
    || (design.formats?.length ?? 0) > 0 || design.color !== undefined || !!design.image;
}

/**
 * Whether Schedule, Messages and Design are filled, and whether something in each is missing or cannot be used:
 * the same things the status line names.
 */
export function partStates(group: ScheduledGroup, resolve: Resolve, maxMessages: number): Record<'schedule' | 'messages' | 'design', PartState> {
  const draft = isDraft(group);
  const messagesWarn = (draft && group.messages.length === 0)
    || group.messages.some(m => messageWarnings(group, m, resolve).length > 0)
    || newMessageReason(group, maxMessages, resolve) !== null
    || group.invalid?.bulk !== undefined;
  const design = group.design;
  return {
    schedule: {
      filled: !draft || group.scheduleSaved === true,
      warn: SCHEDULE_KEPT.some(key => groupFieldProblem(group, key, []) !== null),
    },
    messages: { filled: group.messages.length > 0 && !messagesWarn, warn: messagesWarn },
    design: { filled: designSet(design), warn: design?.messageType === 'embed' && designProblems(design).length > 0 },
  };
}

export function sendNowOff(group: ScheduledGroup): string | null {
  if (!group.enabled) return 'the group is paused';
  if (!group.channelId) return 'no channel is set';
  if (group.messages.length === 0) return 'the group has no message';
  return null;
}

export function buildEditorView(context: PanelContext, group: ScheduledGroup, options: EditorOptions = {}): PanelResponse {
  const resolve = resolverOf(context);
  const draft = isDraft(group);
  const state = groupState(group);
  const container = createContainer(state.color);

  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${state.icon} ${groupName(group, resolve, 60)}`))
      .setButtonAccessory(createButton(btnId(EDITOR_PANEL_ID, BTN.EDIT_NAME, group.id), 'Rename', ButtonStyle.Secondary).setEmoji('✏️'))
  );
  container.addSeparatorComponents(createSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(statusText(context, group, options)));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(factsText(context, group)));
  addChannelPicker(context, container, group, options.channelPage ?? 1);

  const next = !draft && group.messages.length > 0 ? previewNextMessage(group) : null;
  if (next) {
    container.addSeparatorComponents(createSeparator());
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**Next message:**\n> ${shown(resolve, next.content, 100)}`));
  }
  container.addSeparatorComponents(createSeparator());

  if (options.confirmDelete) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**Delete this group?**\nIts \`${group.messages.length}\` messages and its schedule are removed, and it stops sending.`
    ));
    container.addActionRowComponents(createButtonRow(
      createButton(btnId(EDITOR_PANEL_ID, BTN.CONFIRM_DELETE, group.id), 'Delete', ButtonStyle.Danger).setEmoji('🗑️'),
      createButton(btnId(EDITOR_PANEL_ID, BTN.CANCEL_DELETE, group.id), 'Cancel', ButtonStyle.Secondary),
    ));
    container.addTextDisplayComponents(footer(group));
    return createV2Response([container]);
  }

  const parts = partStates(group, resolve, getMaxMessagesPerGroup(group.guildId));
  const partButton = (action: string, label: string, icon: string, state: PartState) =>
    createButton(btnId(EDITOR_PANEL_ID, action, group.id), label, stateStyle(state.filled))
      .setEmoji(state.warn ? STATUS_ICONS.WARNING : icon);
  container.addActionRowComponents(createButtonRow(
    partButton(BTN.EDIT_SCHEDULE, 'Schedule', STATUS_ICONS.SCHEDULE, parts.schedule),
    partButton(BTN.EDIT_MESSAGES, 'Messages', STATUS_ICONS.MESSAGES, parts.messages),
    partButton(BTN.EDIT_DESIGN, 'Design', STATUS_ICONS.DESIGN, parts.design),
  ));

  const off = draft ? null : sendNowOff(group);
  if (off) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Send Now is off: ${off}.`));
  const actions = [];
  if (!draft) {
    actions.push(createButton(btnId(EDITOR_PANEL_ID, BTN.SEND_NOW, group.id), 'Send Now', ButtonStyle.Success).setEmoji('📨').setDisabled(!!off));
  }
  actions.push(
    createButton(btnId(EDITOR_PANEL_ID, BTN.TOGGLE, group.id), group.enabled ? 'Pause' : 'Enable', stateStyle(group.enabled)).setEmoji(group.enabled ? '⏸️' : '▶️'),
    createButton(btnId(EDITOR_PANEL_ID, BTN.TOGGLE_PIN, group.id), group.autoPin ? 'Pin: ON' : 'Pin: OFF', stateStyle(group.autoPin)).setEmoji(STATUS_ICONS.PIN),
  );
  container.addActionRowComponents(createButtonRow(...actions));

  const nav = [createButton(btnId(EDITOR_PANEL_ID, BTN.DELETE, group.id), 'Delete', ButtonStyle.Danger).setEmoji('🗑️')];
  if (draft) {
    const blocked = draftBlockers(group, otherNames(group.guildId, group.id), getMaxMessagesPerGroup(group.guildId), resolve).length > 0;
    nav.push(createButton(btnId(EDITOR_PANEL_ID, BTN.CREATE, group.id), 'Create', ButtonStyle.Success).setEmoji('✅').setDisabled(blocked));
  }
  nav.push(createButton(btnId(EDITOR_PANEL_ID, BTN.BACK, group.id), 'Back', ButtonStyle.Secondary));
  container.addActionRowComponents(createButtonRow(...nav));
  container.addTextDisplayComponents(footer(group));
  return createV2Response([container]);
}
