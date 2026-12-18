import { Guild } from 'discord.js';
import { PanelContext } from '@bot/types/panelTypes';

/** The web UI's local socket (the manager's Bot settings): the bot's operator, with every right. A request row from another machine gets no such pass. */
export const WEB_UI_OWNER = 'web-ui-owner';

export type Actor =
  | { kind: 'owner' }
  | { kind: 'member'; highest: number; highestName: string }
  | { kind: 'unknown' };

interface MemberLike {
  id: string;
  roles: { highest: { position: number; name: string } };
}

function asMember(value: unknown): MemberLike | null {
  const member = value as MemberLike | null | undefined;
  if (!member || typeof member.id !== 'string') return null;
  const highest = member.roles?.highest;
  return highest && typeof highest.position === 'number' ? member : null;
}

/**
 * The person who looks at the panel or presses its button, read from the server. In the web UI the interaction holds
 * a stand-in member with every right, so it is never read there: the member site's user is looked up by id.
 */
export async function resolveActor(context: PanelContext, guild: Guild): Promise<Actor> {
  if (context.accessMethod === 'web_ui' && context.userId === WEB_UI_OWNER) {
    return context.fromRequest === true ? { kind: 'unknown' } : { kind: 'owner' };
  }
  let member = context.accessMethod === 'web_ui' ? null : asMember(context.interaction?.member);
  if (!member && context.userId) {
    member = asMember(guild.members.cache.get(context.userId));
    if (!member) member = asMember(await guild.members.fetch(context.userId).catch(() => null));
  }
  if (!member) return { kind: 'unknown' };
  if (member.id === guild.ownerId) return { kind: 'owner' };
  return { kind: 'member', highest: member.roles.highest.position, highestName: member.roles.highest.name };
}
