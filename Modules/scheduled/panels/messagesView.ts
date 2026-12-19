/**
 * Scheduled Messages - the Messages panel's view: one group's messages, a page at a time, detailed or compact.
 */

import { ButtonStyle, SectionBuilder, TextDisplayBuilder } from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, createContainer, createSeparator, createButton, createButtonRow } from '@internal/utils/panel/v2';

import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import { getMaxMessagesPerGroup } from '../utils/storage';
import { Resolve, checkMessage } from '../utils/checks';
import { messageTypedProblems, newMessageReason } from '../utils/typed';
import { isMessageOnCooldown } from '../manager/selection';
import { BTN, COMPACT_MESSAGES_PER_PAGE, DOT, MESSAGES_PANEL_ID, MESSAGES_PER_PAGE, STATUS_ICONS } from './constants';
import { designMentionNotice, mentionNotice, postTexts, roleMentionable, roleNames } from '../utils/mentions';
import { btnId, footer, groupName, groupState, guildOf, inCode, resolverOf, said, shown } from './common';

export type MessagesView = 'd' | 'c';

const COMPACT_REASON_MAX = 140;
const MENTION_MAX = 360;

export interface MessagesPlace {
  page: number;
  view: MessagesView;
}

export function viewArg(value: string | undefined): MessagesView {
  return value === 'c' ? 'c' : 'd';
}

export function perPage(view: MessagesView): number {
  return view === 'c' ? COMPACT_MESSAGES_PER_PAGE : MESSAGES_PER_PAGE;
}

export function pagesOf(group: ScheduledGroup, view: MessagesView): number {
  return Math.max(1, Math.ceil(group.messages.length / perPage(view)));
}

export function resetQuestion(messages: ScheduledMessage[]): string {
  const sends = messages.reduce((sum, m) => sum + (m.sentCount || 0), 0);
  const messageWord = messages.length === 1 ? 'message' : 'messages';
  const sendWord = sends === 1 ? 'send' : 'sends';
  return `**Reset the counters?**\nThe sent count of \`${messages.length}\` ${messageWord} (\`${sends}\` ${sendWord} in all) goes back to \`0\`, and so does the position of the next message in order.`;
}

function queueStatus(msg: ScheduledMessage, index: number, group: ScheduledGroup): string | null {
  if (msg.forceNext) return '⚡ FORCE NEXT';
  if (msg.queuePosition && msg.queuePosition > 0) return `📋 Queued #${msg.queuePosition}`;
  const position = group.loop ? group.currentIndex % Math.max(1, group.messages.length) : group.currentIndex;
  if (group.selectionMode === 'sequential' && index === position) return `${STATUS_ICONS.NEXT} next`;
  return null;
}

function statusLine(msg: ScheduledMessage, index: number, group: ScheduledGroup): string {
  const parts: string[] = [];
  const queue = queueStatus(msg, index, group);
  if (queue) parts.push(queue);
  if (msg.image) parts.push('🖼️');
  if (msg.sentCount > 0) {
    const time = msg.lastSentAt ? ` <t:${Math.floor(msg.lastSentAt / 1000)}:d>` : '';
    parts.push(`${STATUS_ICONS.SENT} ${msg.sentCount}x${time}`);
  } else if (parts.length === 0) {
    parts.push(`${STATUS_ICONS.NEVER} never sent`);
  }
  return parts.join(` ${DOT} `);
}

/** What keeps one message from going out, and what was typed for it that is kept, one short line each. */
export function messageWarnings(group: ScheduledGroup, msg: ScheduledMessage, resolve: Resolve): string[] {
  const warnings: string[] = [];
  if (msg.refused) warnings.push(`Discord refused it: ${inCode(msg.refused.reason, 90)}`);
  else {
    const problem = checkMessage(group.design, msg, resolve).problem;
    if (problem) warnings.push(`It cannot be sent: ${problem}`);
  }
  for (const typed of messageTypedProblems(group, msg.id, resolve)) {
    warnings.push(`${typed.field} \`${inCode(typed.typed, 20)}\` kept, not used: ${inCode(typed.reason, 80)}`);
  }
  return warnings;
}

/**
 * Why a mention in the message's text will not notify because of how the text was saved; null when that does not
 * hold one back, and for a message that cannot be sent at all, whose warning says so.
 */
export function messageMentionNotice(context: PanelContext, group: ScheduledGroup, msg: ScheduledMessage): string | null {
  if (msg.refused || checkMessage(group.design, msg, resolverOf(context)).problem) return null;
  const guild = guildOf(context);
  return mentionNotice(postTexts(group.design, msg), 'message', roleMentionable(guild), roleNames(guild));
}

function headerText(context: PanelContext, group: ScheduledGroup, resolve: Resolve, maxMessages: number, notice?: string): string {
  const count = group.messages.length;
  const mode = group.selectionMode === 'random' ? `Random \`${group.randomOldestPercent}\`%` : 'Sequential';
  const lines = [
    `## ${STATUS_ICONS.MESSAGES} Messages ${DOT} ${groupName(group, resolve, 50)}`,
    `-# ${groupState(group).icon} ${groupState(group).words} ${DOT} \`${count}\`/\`${maxMessages}\` messages ${DOT} ${mode}`,
  ];
  const newReason = newMessageReason(group, maxMessages, resolve);
  if (newReason && group.invalid?.newContent !== undefined) {
    lines.push(`${STATUS_ICONS.WARNING} **Not added:** ${inCode(newReason, 200)}\n> ${shown(resolve, group.invalid.newContent || ' ', 80)}\n-# Add Message opens with this text; Discard drops it.`);
  }
  if (group.invalid?.bulk !== undefined) lines.push(`${STATUS_ICONS.WARNING} A Bulk Edit list was not saved; Bulk Edit shows it and why.`);
  const guild = guildOf(context);
  const design = designMentionNotice(group.design, roleMentionable(guild), roleNames(guild));
  if (design) lines.push(`-# ${STATUS_ICONS.INFO} ${design}`);
  if (notice) lines.push(notice);
  return lines.join('\n');
}

export function buildMessagesView(context: PanelContext, group: ScheduledGroup, place: MessagesPlace, options: { notice?: string; confirmReset?: boolean } = {}): PanelResponse {
  const resolve = resolverOf(context);
  const maxMessages = getMaxMessagesPerGroup(group.guildId);
  const { view } = place;
  const pages = pagesOf(group, view);
  const page = Math.min(Math.max(1, place.page), pages);
  const confirmReset = !!options.confirmReset && group.messages.length > 0;
  const messages = group.messages;
  const start = (page - 1) * perPage(view);
  const pageMessages = messages.slice(start, start + perPage(view));
  const container = createContainer(groupState(group).color);

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(headerText(context, group, resolve, maxMessages, options.notice)));
  container.addSeparatorComponents(createSeparator());

  const editId = (msg: ScheduledMessage) => btnId(MESSAGES_PANEL_ID, BTN.EDIT_MSG, group.id, msg.id, page, view);
  if (messages.length === 0) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent('**No messages yet**\n\nAdd messages to be sent on schedule.'));
  } else if (view === 'c') {
    const why: string[] = [];
    const lines = pageMessages.map((msg, i) => {
      const index = start + i;
      const number = String(index + 1).padStart(2, '0');
      const cooldown = isMessageOnCooldown(group, index) ? '🕒 ' : '';
      const warnings = messageWarnings(group, msg, resolve);
      const mention = messageMentionNotice(context, group, msg);
      if (warnings.length > 0) {
        why.push(`-# ${STATUS_ICONS.WARNING} \`${number}\` ${said([...warnings, ...(mention ? [mention] : [])].join('; ').replace(/`/g, ''), COMPACT_REASON_MAX)}`);
      } else if (mention) {
        why.push(`-# ${STATUS_ICONS.INFO} \`${number}\` ${said(mention.replace(/`/g, ''), COMPACT_REASON_MAX)}`);
      }
      const warn = warnings.length > 0 ? `${STATUS_ICONS.WARNING} ` : '';
      const queue = queueStatus(msg, index, group);
      const icons = `${queue ? queue.split(' ')[0] : ''}${msg.image ? '🖼️' : ''}${msg.sentCount > 0 ? `${STATUS_ICONS.SENT} ${msg.sentCount}x` : ''}`;
      return `${cooldown}${warn}\`${number}\` ${shown(resolve, msg.content, 35)}${icons ? ` ${icons}` : ''}`;
    });
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent([...lines, ...why].join('\n')));
    for (let row = 0; row < pageMessages.length; row += 5) {
      container.addActionRowComponents(createButtonRow(...pageMessages.slice(row, row + 5).map((msg, i) =>
        createButton(editId(msg), String(start + row + i + 1).padStart(2, '0'), ButtonStyle.Secondary).setDisabled(confirmReset)
      )));
    }
  } else {
    pageMessages.forEach((msg, i) => {
      const index = start + i;
      const cooldown = isMessageOnCooldown(group, index) ? '🕒 ' : '';
      const mention = messageMentionNotice(context, group, msg);
      const warnings = messageWarnings(group, msg, resolve).map(w => `\n-# ${STATUS_ICONS.WARNING} ${w}`).join('')
        + (mention ? `\n-# ${STATUS_ICONS.INFO} ${said(mention, MENTION_MAX)}` : '');
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(
            `${cooldown}**${String(index + 1).padStart(2, '0')}.** ${shown(resolve, msg.content, 60)}\n-# ${statusLine(msg, index, group)}${warnings}`
          ))
          .setButtonAccessory(createButton(editId(msg), 'Edit', ButtonStyle.Secondary).setDisabled(confirmReset))
      );
    });
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Page ${page} of ${pages} ${DOT} ${view === 'c' ? 'Compact' : 'Detailed'} view`));
  container.addSeparatorComponents(createSeparator());

  const at = (action: string, toPage = page, toView: MessagesView = view) => btnId(MESSAGES_PANEL_ID, action, group.id, toPage, toView);
  if (confirmReset) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(resetQuestion(messages)));
    container.addActionRowComponents(createButtonRow(
      createButton(at(BTN.CONFIRM_RESET), 'Reset Counters', ButtonStyle.Danger).setEmoji('🔄'),
      createButton(at(BTN.CANCEL_RESET), 'Cancel', ButtonStyle.Secondary),
    ));
    container.addTextDisplayComponents(footer(group));
    return createV2Response([container]);
  }

  container.addActionRowComponents(createButtonRow(
    createButton(at(BTN.MSG_PAGE, page - 1), '◀', ButtonStyle.Secondary).setDisabled(page <= 1),
    createButton(at(`${BTN.MSG_PAGE}_at`), `${page}/${pages}`, ButtonStyle.Secondary).setDisabled(true),
    createButton(at(BTN.MSG_PAGE, page + 1), '▶', ButtonStyle.Secondary).setDisabled(page >= pages),
    createButton(at(BTN.TOGGLE_VIEW, 1, view === 'c' ? 'd' : 'c'), view === 'c' ? 'Detailed View' : 'Compact View', ButtonStyle.Secondary),
  ));

  const full = messages.length >= maxMessages;
  const reasons: string[] = [];
  if (full) reasons.push(`Add Message is off: the group has \`${messages.length}\` messages; this server allows \`${maxMessages}\`.`);
  if (messages.length === 0) reasons.push('Reset Counters is off: there is no message.');
  if (reasons.length > 0) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(reasons.map(r => `-# ${r}`).join('\n')));

  const actions = [
    createButton(at(BTN.ADD_MSG), 'Add Message', ButtonStyle.Success).setEmoji('➕').setDisabled(full),
    createButton(at(BTN.BULK_EDIT), 'Bulk Edit', ButtonStyle.Secondary).setEmoji(STATUS_ICONS.BULK),
    createButton(at(BTN.RESET_COUNTERS), 'Reset Counters', ButtonStyle.Danger).setDisabled(messages.length === 0),
  ];
  if (group.invalid?.newContent !== undefined) actions.push(createButton(at(BTN.DISCARD_NEW), 'Discard', ButtonStyle.Danger));
  actions.push(createButton(btnId(MESSAGES_PANEL_ID, BTN.BACK, group.id), 'Back', ButtonStyle.Secondary));
  container.addActionRowComponents(createButtonRow(...actions));
  container.addTextDisplayComponents(footer(group));
  return createV2Response([container]);
}
