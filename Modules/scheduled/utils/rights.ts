/**
 * What the bot and the person pressing Create may do in a group's channel, and whether a person saving a text may
 * notify @everyone with it.
 */

import { GuildMember, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { PanelContext } from '@bot/types/panelTypes';
import { ScheduledGroup } from '../types/scheduled';

type Right = [bigint, string];

const VIEW: Right = [PermissionFlagsBits.ViewChannel, 'View Channel'];
const SEND: Right = [PermissionFlagsBits.SendMessages, 'Send Messages'];

function botRights(group: ScheduledGroup): Right[] {
  const rights = [VIEW, SEND];
  if (group.design?.messageType === 'embed') rights.push([PermissionFlagsBits.EmbedLinks, 'Embed Links']);
  if (group.autoPin) rights.push([PermissionFlagsBits.PinMessages, 'Pin Messages']);
  return rights;
}

const PERSON_RIGHTS: Right[] = [VIEW, SEND, [PermissionFlagsBits.ManageMessages, 'Manage Messages']];

interface ChannelLike {
  id: string;
  permissionsFor(member: unknown): PermissionsBitField | Readonly<PermissionsBitField> | null;
}

function missing(permissions: Readonly<PermissionsBitField> | null, rights: Right[]): string[] {
  if (!permissions) return rights.map(([, name]) => name);
  return rights.filter(([flag]) => !permissions.has(flag)).map(([, name]) => name);
}

/**
 * Why Create may not go on in the group's channel now: what the bot lacks there, and what the person pressing
 * lacks there. The web UI has already checked its person, so only the bot is read there.
 */
export async function createRefusals(context: PanelContext, group: ScheduledGroup): Promise<string[]> {
  const guild = context.guildId ? context.client.guilds?.cache?.get(context.guildId) : undefined;
  if (!guild) return ['Can\'t confirm that I may post there: I cannot read this server right now.'];

  let channel = guild.channels.cache.get(group.channelId) as unknown as ChannelLike | undefined;
  if (!channel) {
    channel = await guild.channels.fetch(group.channelId).catch(() => null) as unknown as ChannelLike | undefined;
  }
  if (!channel || typeof channel.permissionsFor !== 'function') return [`I cannot find the channel <#${group.channelId}>.`];

  const refusals: string[] = [];
  const me = guild.members.me;
  const botMissing = me ? missing(channel.permissionsFor(me), botRights(group)) : ['View Channel'];
  if (botMissing.length > 0) refusals.push(`I need ${botMissing.join(', ')} in <#${channel.id}>.`);

  if (context.accessMethod !== 'web_ui') {
    const fromInteraction = context.interaction?.member;
    const member = fromInteraction && typeof (fromInteraction as GuildMember).id === 'string'
      ? fromInteraction
      : await guild.members.fetch(context.userId).catch(() => null);
    if (!member) {
      refusals.push('Can\'t confirm your rights in that channel: I could not read your membership.');
    } else {
      const personMissing = missing(channel.permissionsFor(member), PERSON_RIGHTS);
      if (personMissing.length > 0) refusals.push(`You need ${personMissing.join(', ')} in <#${channel.id}> to create a group there.`);
    }
  }
  return refusals;
}

/** The web UI's local socket (the manager's Bot settings): the bot's operator, with every right. */
const WEB_UI_OWNER = 'web-ui-owner';

interface MemberLike {
  id: string;
  permissions?: Readonly<PermissionsBitField> | null;
}

function asMember(value: unknown): MemberLike | null {
  const member = value as MemberLike | null | undefined;
  return member && typeof member.id === 'string' ? member : null;
}

/**
 * Whether the person saving a text may notify @everyone and every role, read as roleAssign's actor reads its person:
 * the web UI's own operator may, a web UI request from another machine may not, a member by their rights in the
 * group's channel (the server's rights when no channel is set). Unknown counts as no.
 */
export async function mayMentionEveryone(context: PanelContext, group: Pick<ScheduledGroup, 'channelId'>): Promise<boolean> {
  if (context.accessMethod === 'web_ui' && context.userId === WEB_UI_OWNER) return context.fromRequest !== true;
  const guild = context.guildId ? context.client.guilds?.cache?.get(context.guildId) : undefined;
  if (!guild) return false;

  let member = context.accessMethod === 'web_ui' ? null : asMember(context.interaction?.member);
  if (!member && context.userId) {
    member = asMember(guild.members.cache.get(context.userId)) ?? asMember(await guild.members.fetch(context.userId).catch(() => null));
  }
  if (!member) return false;
  if (member.id === guild.ownerId) return true;

  let channel = group.channelId ? guild.channels.cache.get(group.channelId) as unknown as ChannelLike | undefined : undefined;
  if (group.channelId && !channel) {
    channel = await guild.channels.fetch(group.channelId).catch(() => null) as unknown as ChannelLike | undefined;
  }
  try {
    const permissions = channel && typeof channel.permissionsFor === 'function' ? channel.permissionsFor(member) : member.permissions;
    return permissions?.has(PermissionFlagsBits.MentionEveryone) === true;
  } catch {
    return false;
  }
}
