import { ButtonBuilder, ButtonStyle } from 'discord.js';
import { activeKeywords, usesKeywords, type ResponseGroup } from '../types/responseManager';

export const WARNING_EMOJI = '⚠️';

/** A part of a panel: green once filled, grey with the warning sign while it is missing. */
export function partButton(button: ButtonBuilder, filled: boolean): ButtonBuilder {
  return filled ? button.setStyle(ButtonStyle.Success) : button.setStyle(ButtonStyle.Secondary).setEmoji(WARNING_EMOJI);
}

/** Keywords are a part for every mode but Any Message, which needs none and stays grey. */
export function keywordsButton(button: ButtonBuilder, group: Partial<ResponseGroup>): ButtonBuilder {
  return usesKeywords(group) ? partButton(button, activeKeywords(group).length > 0) : button.setStyle(ButtonStyle.Secondary);
}

/** Whether the group has what it answers with: a command for Trigger Command, at least one response otherwise. */
export function hasResponse(group: Partial<ResponseGroup>): boolean {
  return group.responseType === 'command' ? !!group.commandName : (group.responses?.length ?? 0) > 0;
}
