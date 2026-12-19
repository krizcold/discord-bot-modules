/**
 * Whom a post may notify. Discord's own rule is the model: @everyone, @here and a role that is not mentionable
 * notify only when the text was saved by someone with Mention Everyone; a mentionable role and a user always do.
 */

import type { Guild, MessageMentionOptions } from 'discord.js';
import { DesignText, MessageDesign, ScheduledMessage } from '../types/scheduled';

export type TextPart = 'message' | DesignText;

export interface PostText {
  part: TextPart;
  text: string;
  /** Saved by someone with Mention Everyone. */
  saved: boolean;
}

export type Mentionable = (roleId: string) => boolean;
export type RoleName = (roleId: string) => string | undefined;

const EVERYONE = /@(everyone|here)(?![\w])/g;
const ROLE = /<@&(\d{15,25})>/g;
const ROLES_MAX = 100;

const PART_NAMES: Record<TextPart, string> = { message: 'message text', title: 'design title', prefix: 'design prefix', footer: 'design footer' };

export function everyoneIn(text: string): Array<'everyone' | 'here'> {
  return [...new Set([...text.matchAll(EVERYONE)].map(match => match[1] as 'everyone' | 'here'))];
}

export function rolesIn(text: string): string[] {
  return [...new Set([...text.matchAll(ROLE)].map(match => match[1]))];
}

/** The texts one post is made of: the message's text and each design text that is set, with how each was saved. */
export function postTexts(design: MessageDesign | undefined, message: Pick<ScheduledMessage, 'content' | 'mentionRight'> | null): PostText[] {
  const texts: PostText[] = [];
  if (message) texts.push({ part: 'message', text: message.content, saved: message.mentionRight === true });
  for (const part of ['title', 'prefix', 'footer'] as const) {
    const text = design?.[part];
    if (text) texts.push({ part, text, saved: design?.mentionRight?.[part] === true });
  }
  return texts;
}

export function roleMentionable(guild: Guild | null | undefined): Mentionable {
  return roleId => guild?.roles?.cache?.get(roleId)?.mentionable === true;
}

export function roleNames(guild: Guild | null | undefined): RoleName {
  return roleId => guild?.roles?.cache?.get(roleId)?.name;
}

/** Users always; @everyone and @here when every text that holds them was saved with the right; a role when it is mentionable or every text that holds it was. */
export function allowedMentionsFor(texts: PostText[], mentionable: Mentionable): MessageMentionOptions {
  const withEveryone = texts.filter(t => everyoneIn(t.text).length > 0);
  const everyone = withEveryone.length > 0 && withEveryone.every(t => t.saved);
  const roleIds = [...new Set(texts.flatMap(t => rolesIn(t.text)))];
  const roles = roleIds.filter(id => mentionable(id) || texts.filter(t => rolesIn(t.text).includes(id)).every(t => t.saved));
  return { parse: everyone ? ['users', 'everyone'] : ['users'], roles: roles.slice(0, ROLES_MAX) };
}

function named(name: string): string {
  return `\`@${name.replace(/`/g, "'").slice(0, 25)}\``;
}

function listOf(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0];
}

function namesOf(everyone: string[], roles: string[], roleName: RoleName): string {
  const names = everyone.map(named);
  if (roles.length === 1) names.push(named(roleName(roles[0]) ?? 'a role'));
  if (roles.length > 1) names.push(`${roles.length} roles`);
  return listOf(names);
}

/** What in one text will not notify because the text was saved without the right: the reason is the text's own. */
function blockedIn(text: PostText, mentionable: Mentionable): { everyone: string[]; roles: string[] } {
  if (text.saved) return { everyone: [], roles: [] };
  return { everyone: everyoneIn(text.text), roles: rolesIn(text.text).filter(id => !mentionable(id)) };
}

/**
 * Why a mention in one text will not notify, as information, or null when the text itself does not hold it back.
 * A design text that holds one back for every message is said once, by designMentionNotice.
 */
export function mentionNotice(texts: PostText[], part: TextPart, mentionable: Mentionable, roleName: RoleName): string | null {
  const own = texts.find(t => t.part === part);
  if (!own) return null;
  const blocked = blockedIn(own, mentionable);
  if (blocked.everyone.length === 0 && blocked.roles.length === 0) return null;
  return `posts without notifying ${namesOf(blocked.everyone, blocked.roles, roleName)}: saved by someone without the Mention Everyone permission`;
}

/** The design texts saved without the right that hold a mention back, which then does not notify in any message either. */
export function designMentionNotice(design: MessageDesign | undefined, mentionable: Mentionable, roleName: RoleName): string | null {
  const parts: string[] = [];
  const everyone = new Set<string>();
  const roles = new Set<string>();
  for (const text of postTexts(design, null)) {
    const blocked = blockedIn(text, mentionable);
    if (blocked.everyone.length === 0 && blocked.roles.length === 0) continue;
    parts.push(PART_NAMES[text.part].replace('design ', ''));
    blocked.everyone.forEach(name => everyone.add(name));
    blocked.roles.forEach(id => roles.add(id));
  }
  if (parts.length === 0) return null;
  const names = namesOf([...everyone], [...roles], roleName);
  return `No message notifies ${names}: the design's ${listOf(parts)} ${parts.length > 1 ? 'were' : 'was'} saved by someone without the Mention Everyone permission.`;
}
