import { Client, GuildMember, PartialGuildMember } from 'discord.js';
import { boostChanged } from '../../runtime';

export default async function boosterRoleBoostChange(
  _client: Client,
  oldMember: GuildMember | PartialGuildMember,
  newMember: GuildMember,
): Promise<void> {
  if (oldMember.partial || oldMember.premiumSinceTimestamp === newMember.premiumSinceTimestamp) return;
  await boostChanged(newMember);
}
