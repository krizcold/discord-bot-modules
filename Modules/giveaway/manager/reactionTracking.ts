import { Client } from 'discord.js';
import { Giveaway } from '@bot/types/commandTypes';
import { registerReactionHandler, unregisterReactionHandler } from '@internal/events/messageReactionAdd/reactionHandler';
import { registerReactionRemoveHandler, unregisterReactionRemoveHandler } from '@internal/events/messageReactionRemove/reactionRemoveHandler';
import { addParticipant, removeParticipant } from './data/crud';

/**
 * Register the add + remove reaction handlers that track live entries for a
 * reaction-mode giveaway. Called on giveaway creation AND on boot for every
 * active reaction giveaway (handlers are in-memory only and die with the
 * process). Idempotent: re-registering replaces any existing handlers.
 */
export function registerGiveawayReactionTracking(client: Client, giveaway: Giveaway): void {
  if (giveaway.entryMode !== 'reaction' || !giveaway.messageId || !giveaway.reactionIdentifier) return;
  if (giveaway.ended || giveaway.cancelled) return;

  const guildId = giveaway.guildId;
  const messageId = giveaway.messageId;
  const reactionIdentifier = giveaway.reactionIdentifier;
  const handlerKey = `${messageId}_${reactionIdentifier}`;

  unregisterReactionHandler(client, messageId, reactionIdentifier);
  unregisterReactionRemoveHandler(client, messageId);

  registerReactionHandler(
    client,
    messageId,
    reactionIdentifier,
    async (c, reaction, user) => {
      if (reaction.message.id === messageId && !user.bot) {
        addParticipant(giveaway.id, user.id, guildId);
      }
    },
    { endTime: giveaway.endTime, guildId }
  );

  // Seed the dedup set with stored participants so re-reactions from users
  // who entered before a restart stay no-ops
  const info = client.reactionHandlers?.get(handlerKey);
  if (info) {
    info._moduleName = 'giveaway';
    for (const userId of giveaway.participants || []) {
      info.collectedUsers.add(userId);
    }
  }

  registerReactionRemoveHandler(
    client,
    messageId,
    reactionIdentifier,
    async (c, reaction, user) => {
      if (reaction.message.id === messageId && !user.bot) {
        removeParticipant(giveaway.id, user.id, guildId);
        // Clear the add-handler dedup so the user can re-enter by reacting again
        client.reactionHandlers?.get(handlerKey)?.collectedUsers.delete(user.id);
      }
    },
    { guildId }
  );
  const removeInfos = client.reactionRemoveHandlers?.get(messageId);
  if (removeInfos) {
    for (const removeInfo of removeInfos) removeInfo._moduleName = 'giveaway';
  }
}
