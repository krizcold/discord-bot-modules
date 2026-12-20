import { ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import type { Client, Guild } from 'discord.js';
import type { PanelContext } from '@bot/types/panelTypes';
import { parseEmoji } from '@internal/utils/emojiHandler';
import type { ResponseGroup, ResponseItem, ResponseType } from '../types/responseManager';
import { DROPDOWN } from '../panels/constants';
import { fetchGuildStickers, quoted, resolveSticker } from './stickers';
import { getPanelState, updatePanelState } from './pageState';
import { updateGroup } from './storage';

export const MAX_EMOJI_TYPED = 100;

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\u{FE0F}?\u{20E3}|\p{Emoji_Modifier}|\u{200D}|\u{FE0F}|[\u{E0020}-\u{E007F}])+$/u;

export const typedText = (item: ResponseItem): string => item.inputValue ?? item.displayValue ?? item.value;

export function guildOf(context: PanelContext): Guild | null {
  return context.interaction && 'guild' in context.interaction ? (context.interaction as { guild?: Guild | null }).guild ?? null : null;
}

/** Reads a typed emoji; a text that is not one is kept whole as typed with its reason and never used as a reaction. */
export function readEmoji(typed: string, client: Client | undefined, guild: Guild | null): ResponseItem {
  const text = typed.trim();
  if (text.length > MAX_EMOJI_TYPED) return { value: '', inputValue: text, problem: 'notEmoji' };
  const result = client ? parseEmoji(text, client, guild) : null;
  if (!result?.success || !result.identifier) return { value: '', inputValue: text, problem: 'notEmoji' };
  if (!/^\d+$/.test(result.identifier) && !EMOJI_ONLY.test(result.identifier)) return { value: '', inputValue: text, problem: 'notEmoji' };
  return { value: result.identifier, displayValue: result.displayEmoji ?? result.identifier, inputValue: text };
}

/** The characters an answer takes from the group's length limit: a kept answer counts by what was typed. */
export function responseLength(item: ResponseItem): number {
  return item.problem ? (item.inputValue ?? '').length : item.value.length;
}

export function totalResponseLength(responses: ResponseItem[] | undefined): number {
  return (responses ?? []).reduce((sum, r) => sum + responseLength(r), 0);
}

/**
 * The answers a group keeps when its response type changes: read again as a sticker or an emoji on the way into Sticker
 * or React, turned back into what was typed on the way into Reply or Respond. Null when the answers stay as they are,
 * which is also the case into Trigger Command.
 */
export async function carriedResponses(
  client: Client | undefined,
  guildId: string,
  guild: Guild | null,
  from: ResponseType,
  to: ResponseType,
  responses: ResponseItem[] | undefined,
): Promise<ResponseItem[] | null> {
  const items = (responses ?? []).filter(r => typedText(r).trim().length > 0);
  if (from === to || items.length === 0 || to === 'command') return null;
  if (to === 'sticker') {
    const stickers = await fetchGuildStickers(client, guildId);
    return items.map(r => stickers
      ? resolveSticker(typedText(r), stickers)
      : { value: '', inputValue: typedText(r).trim(), problem: 'unread' as const });
  }
  if (to === 'react') return items.map(r => readEmoji(typedText(r), client, guild));
  return items.map(r => ({ value: typedText(r), inputValue: typedText(r) }));
}

/** Writes a new response type with the answers read again for it, into the new group or the stored one, and shows page 1. */
export async function changeResponseType(
  context: PanelContext,
  group: Partial<ResponseGroup>,
  isNew: boolean,
  newType: ResponseType,
): Promise<void> {
  const guildId = context.guildId!;
  const userId = context.userId;
  const responses = await carriedResponses(context.client, guildId, guildOf(context), group.responseType || 'react', newType, group.responses);
  const updates: Partial<ResponseGroup> = responses ? { responseType: newType, responses } : { responseType: newType };
  if (isNew) {
    updatePanelState(guildId, userId, { pendingGroup: { ...getPanelState(guildId, userId).pendingGroup, ...updates }, responsesPage: 0 });
  } else {
    if (group.id) updateGroup(guildId, group.id, updates);
    updatePanelState(guildId, userId, { responsesPage: 0 });
  }
}

/** The "Change response type..." menu of the editor and of the responses panel. */
export function responseTypeMenu(panelId: string, type: ResponseType | undefined): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`panel_${panelId}_dropdown_${DROPDOWN.RESPONSE_TYPE}`)
      .setPlaceholder('Change response type...')
      .addOptions([
        { label: '😀 React with Emoji', value: 'react', description: 'Add emoji reaction to message', default: type === 'react' },
        { label: '💬 Reply to Message', value: 'reply', description: 'Reply directly to the message', default: type === 'reply' },
        { label: '📤 Send Response', value: 'respond', description: 'Send a new message in channel', default: type === 'respond' },
        { label: '⚡ Trigger Command', value: 'command', description: 'Execute a slash command', default: type === 'command' },
        { label: '🏷️ Reply with Sticker', value: 'sticker', description: 'Reply with a sticker of this server', default: type === 'sticker' },
      ])
  );
}

const SMILEY = '😀';

/** The icon of a React group: its first emoji that can be used, in the form Discord draws in a text, or the smiley. */
export function reactIcon(responses: ResponseItem[] | undefined): string {
  const first = (responses ?? []).find(r => !r.problem && (r.displayValue || (r.value && !/^\d+$/.test(r.value))));
  return first ? (first.displayValue || first.value) : SMILEY;
}

/** How one React answer reads in a list: the emoji, or the kept text with the warning sign and its reason. */
export function emojiLine(item: ResponseItem): string {
  if (item.problem) return `⚠️ ${quoted(item.inputValue ?? '')} is not an emoji this bot can react with. Press Edit to fix it; it is never used as a reaction.`;
  return item.displayValue || item.value;
}

/** What a new group lacks when every answer it has is a kept text, in words for the line beside Create. */
export function keptOnlyBlocker(group: Partial<ResponseGroup>): string | null {
  const responses = group.responses ?? [];
  if (group.responseType === 'command' || responses.length === 0 || responses.some(r => !r.problem)) return null;
  return group.responseType === 'sticker' ? 'a sticker of this server in Response' : 'an emoji in Response that can be read';
}
