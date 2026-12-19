/**
 * What every panel of the module shares: ids that carry the group, message, page and view; the look of a
 * group's state; text people typed, resolved and cut; the answer to a press on a group that is gone.
 */

import { ButtonStyle, ContainerBuilder, Guild, TextDisplayBuilder } from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createButton, createButtonRow, createContainer, createSeparator, createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { simplifyEmojisForPlainText, truncateWithEmojis } from '@internal/utils/emojiHandler';
import { ScheduledGroup } from '../types/scheduled';
import { getAllGroups, getGroup, isDraft } from '../utils/storage';
import { Resolve, emojiResolver } from '../utils/checks';
import { isGroupComplete } from '../manager/selection';
import { BTN, LIST_PANEL_ID, STATUS_ICONS } from './constants';

const SEP = ':';

function joined(action: string, args: Array<string | number>): string {
  return [action, ...args.map(String)].join(SEP);
}

export function btnId(panelId: string, action: string, ...args: Array<string | number>): string {
  return `panel_${panelId}_btn_${joined(action, args)}`;
}

export function modalId(panelId: string, action: string, ...args: Array<string | number>): string {
  return `panel_${panelId}_modal_${joined(action, args)}`;
}

export function dropdownId(panelId: string, action: string, ...args: Array<string | number>): string {
  return `panel_${panelId}_dropdown_${joined(action, args)}`;
}

/** The action and the arguments of the part of an id the panel system hands to a handler. */
export function parseAction(id: string | undefined): { action: string; args: string[] } {
  const [action, ...args] = (id ?? '').split(SEP);
  return { action, args };
}

export function pageArg(value: string | undefined): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

export function guildOf(context: PanelContext): Guild | null {
  return (context.guildId && context.client.guilds?.cache?.get(context.guildId)) || null;
}

export function resolverOf(context: PanelContext): Resolve {
  return emojiResolver(context.client, guildOf(context));
}

/** Typed text as a person reads it in a panel: emojis resolved, then cut. */
export function shown(resolve: Resolve, text: string, max: number): string {
  return truncateWithEmojis(resolve(text).replace(/\s*\n\s*/g, ' '), max);
}

/** Typed text on a button or a menu option, which take plain text only. */
export function plain(text: string, max: number): string {
  return truncateWithEmojis(simplifyEmojisForPlainText(text).replace(/\s+/g, ' ').trim(), max);
}

/** Typed text inside `code`, where a backtick would end it. */
export function inCode(text: string, max: number): string {
  return truncateWithEmojis(text.replace(/`/g, "'").replace(/\s+/g, ' '), max);
}

/** Text the bot wrote (an error, a reason) on one line, cut, with its mentions left drawable. */
export function said(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

export function groupName(group: Pick<ScheduledGroup, 'name'>, resolve: Resolve, max = 50): string {
  return group.name?.trim() ? shown(resolve, group.name, max) : 'Unnamed group';
}

export function otherNames(guildId: string, groupId: string): string[] {
  return getAllGroups(guildId).filter(g => g.id !== groupId).map(g => g.name);
}

export function footer(group: Pick<ScheduledGroup, 'id'>): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(`-# ID: \`${inCode(group.id, 60)}\``);
}

export interface GroupState {
  icon: string;
  words: string;
  color: number;
}

/** A group's state as the list, the editor and the titles show it. */
export function groupState(group: ScheduledGroup): GroupState {
  if (isDraft(group)) return { icon: STATUS_ICONS.DRAFT, words: 'Draft', color: V2Colors.warning };
  if (!group.enabled) return { icon: STATUS_ICONS.PAUSED, words: 'Paused', color: V2Colors.secondary };
  if (isGroupComplete(group)) return { icon: STATUS_ICONS.COMPLETE, words: 'Complete', color: V2Colors.secondary };
  if (group.lastError) return { icon: STATUS_ICONS.ERROR, words: 'Error', color: V2Colors.danger };
  return { icon: STATUS_ICONS.RUNNING, words: 'Running', color: V2Colors.success };
}

/** A switch, a part or a choice: green when on, filled or chosen; grey otherwise. */
export function stateStyle(on: boolean): ButtonStyle {
  return on ? ButtonStyle.Success : ButtonStyle.Secondary;
}

export function relative(ms: number): string {
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

export const GONE_TEXT = {
  group: 'This group no longer exists. It may have been deleted.',
  message: 'That message no longer exists. It may have been deleted or replaced.',
  oldPanel: 'This panel was drawn by an older version of the module and does not say which group it shows. Open the list and pick the group again.',
};

function offerList(title: string, text: string): PanelResponse {
  const container: ContainerBuilder = createContainer(V2Colors.secondary)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${STATUS_ICONS.WARNING} ${title}`))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(createSeparator())
    .addActionRowComponents(createButtonRow(
      createButton(btnId(LIST_PANEL_ID, BTN.PAGE, 1), 'Open the list', ButtonStyle.Secondary).setEmoji(STATUS_ICONS.TITLE)
    ));
  return createV2Response([container]);
}

/** The answer to a press on a group that is gone: says so and offers the list. */
export function groupGone(): PanelResponse {
  return offerList('Group not found', GONE_TEXT.group);
}

/** The answer to a press on a panel whose ids carry no group, drawn before ids named their group. */
export function oldPanel(): PanelResponse {
  return offerList('Panel out of date', GONE_TEXT.oldPanel);
}

/** Every group id the storage makes starts with this. */
const GROUP_ID_PREFIX = 'grp_';

/** The group a press names, read fresh, or the answer that it is gone or that the panel names none. */
export function groupFor(context: PanelContext, groupId: string | undefined): ScheduledGroup | PanelResponse {
  if (!groupId || !groupId.startsWith(GROUP_ID_PREFIX)) return oldPanel();
  return getGroup(context.guildId!, groupId) ?? groupGone();
}

export function isResponse(value: ScheduledGroup | PanelResponse): value is PanelResponse {
  return !('messages' in value);
}

export function serverOnly(): PanelResponse {
  return createV2Response([
    createContainer(V2Colors.danger)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${STATUS_ICONS.WARNING} Error`))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent('This panel can only be used in a server.')),
  ]);
}

/** What a form sent, read the same way from Discord and from the web UI; a field the form did not hold is undefined. */
export function formValue(context: PanelContext, id: string): string | undefined {
  const fields = (context.interaction as { fields?: { getTextInputValue(id: string): string } } | null)?.fields;
  if (!fields) return undefined;
  try {
    return fields.getTextInputValue(id);
  } catch {
    return undefined;
  }
}

export function formSelect(context: PanelContext, id: string): string[] {
  const fields = (context.interaction as { fields?: { getStringSelectValues(id: string): string[] } } | null)?.fields;
  if (!fields) return [];
  try {
    return fields.getStringSelectValues(id) ?? [];
  } catch {
    return [];
  }
}

export function notice(text: string | undefined): string {
  return text ? `\n${text}` : '';
}
