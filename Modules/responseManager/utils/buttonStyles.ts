import { ButtonBuilder, ButtonStyle } from 'discord.js';
import { activeKeywords, usesKeywords, type ResponseGroup } from '../types/responseManager';
import { keptOnlyBlocker } from './typedResponses';

export const WARNING_EMOJI = '⚠️';

/** A part of a panel: green once filled, grey with the warning sign while it is missing. */
export function partButton(button: ButtonBuilder, filled: boolean): ButtonBuilder {
  return filled ? button.setStyle(ButtonStyle.Success) : button.setStyle(ButtonStyle.Secondary).setEmoji(WARNING_EMOJI);
}

/** Keywords are a part for every mode but Any Message, which needs none and stays grey. */
export function keywordsButton(button: ButtonBuilder, group: Partial<ResponseGroup>): ButtonBuilder {
  return usesKeywords(group) ? partButton(button, activeKeywords(group).length > 0) : button.setStyle(ButtonStyle.Secondary);
}

/** Whether the group has what it answers with: a command for Trigger Command, at least one usable response otherwise. */
export function hasResponse(group: Partial<ResponseGroup>): boolean {
  return group.responseType === 'command' ? !!group.commandName : (group.responses ?? []).some(r => !r.problem);
}

/** Whether a typed group or keyword cooldown could not be used and is kept on the group. */
export function hasKeptCooldown(group: Partial<ResponseGroup>): boolean {
  const typed = group.cooldownTyped;
  return [typed?.group, typed?.keyword].some(t => !!t && (t.charges !== null || t.reload !== null));
}

/** What keeps a new group from being created, in words for the line beside the Create button. */
export function createBlockers(group: Partial<ResponseGroup>): string[] {
  const missing: string[] = [];
  if (!group.name || group.name.trim().length === 0) missing.push('a name');
  if (hasKeptCooldown(group)) missing.push('a cooldown in Limits that can be read');
  if (group.chanceTyped !== undefined) missing.push('a chance in Limits that can be read');
  const keptOnly = keptOnlyBlocker(group);
  if (keptOnly) missing.push(keptOnly);
  return missing;
}
