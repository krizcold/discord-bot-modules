/**
 * Response Manager - Message Handler
 *
 * Processes incoming messages and triggers configured responses.
 */

import { Client, Message, CommandInteraction, PermissionsBitField } from 'discord.js';
import { loadModuleData, updateModuleData } from '@internal/utils/dataManager';
import { getEnabledGroups, updateSequenceIndex, MODULE_NAME } from '../../utils/storage';
import { canTrigger, recordTrigger } from '../../utils/cooldownManager';
import { createCommandProxy } from '../../utils/interactionProxy';
import { recordResponse } from '../../utils/historyManager';
import { resolveHistoryForReply, canSatisfyVariables, injectVariables } from '../../utils/responseVariables';
import { AnsweredFile, AnsweredStore, answeredFileName, emptyAnswered } from '../../utils/answered';
import { makeRespond } from '../../utils/responders';
import { makeMessageHandler } from '../../utils/messageFlow';
import { ResponseGroup, PatternMatchResult } from '../../types/responseManager';
import getLocalCommands from '@internal/utils/getLocalCommands';
import { getConfigProperty } from '@internal/utils/configManager';

/**
 * Handle command response type
 *
 * Executes a slash command callback using a MessageInteractionProxy.
 * The proxy mimics a CommandInteraction, allowing existing command
 * callbacks to work transparently with message-triggered invocations.
 *
 * Validation checks performed:
 * - devOnly: Only developers can trigger
 * - permissionsRequired: User must have required permissions
 * - botPermissions: Bot must have required permissions
 *
 * Returns true when the command callback ran without throwing.
 */
async function handleCommand(
  client: Client,
  message: Message,
  group: ResponseGroup,
  matchResult: PatternMatchResult
): Promise<boolean> {
  if (!group.commandName) {
    console.warn(`[ResponseManager] Group ${group.name} has command type but no command name`);
    return false;
  }

  // Find the command callback
  const commands = getLocalCommands();
  const commandObject = commands.find(cmd => cmd.name === group.commandName);

  if (!commandObject) {
    console.warn(`[ResponseManager] Command not found: /${group.commandName}`);
    return false;
  }

  if (!commandObject.callback) {
    console.warn(`[ResponseManager] Command has no callback: /${group.commandName}`);
    return false;
  }

  // Check developer-only condition
  if (commandObject.devOnly) {
    const devs = getConfigProperty<(string | number)[]>('DEVS') || [];
    const userId = String(message.author.id);
    const isDevUser = devs.some(dev => String(dev) === userId);

    if (!isDevUser) {
      // Silently ignore - user doesn't have dev access
      return false;
    }
  }

  // Check if the user has required permissions
  if (commandObject.permissionsRequired?.length && message.member) {
    for (const permission of commandObject.permissionsRequired) {
      const permKey = permission as keyof typeof PermissionsBitField.Flags;
      if (!message.member.permissions.has(PermissionsBitField.Flags[permKey])) {
        // Silently ignore - user doesn't have required permissions
        return false;
      }
    }
  }

  // Check if the bot has required permissions
  if (commandObject.botPermissions?.length && message.guild) {
    const bot = message.guild.members.me;
    if (bot) {
      for (const permission of commandObject.botPermissions) {
        const permKey = permission as keyof typeof PermissionsBitField.Flags;
        if (!bot.permissions.has(PermissionsBitField.Flags[permKey])) {
          // Silently ignore - bot doesn't have required permissions
          return false;
        }
      }
    }
  }

  // Create the interaction proxy
  const proxy = createCommandProxy(
    client,
    message,
    group,
    matchResult.variables || {}
  );

  if (!proxy) {
    console.error(`[ResponseManager] Failed to create command proxy for /${group.commandName}`);
    return false;
  }

  try {
    // Execute the command callback with the proxy as if it were a CommandInteraction
    await commandObject.callback(client, proxy as unknown as CommandInteraction);
    return true;
  } catch (error) {
    console.error(`[ResponseManager] Error executing command /${group.commandName}:`, error);

    // Try to send error feedback
    try {
      if (!proxy.replied && !proxy.deferred) {
        await message.reply({
          content: `❌ Error executing command \`/${group.commandName}\``,
        });
      }
    } catch {
      // Ignore reply errors
    }
    return false;
  }
}

const answeredStore: AnsweredStore = {
  read: (guildId, groupId, channelId) =>
    loadModuleData<unknown>(answeredFileName(groupId, channelId), guildId, MODULE_NAME, emptyAnswered()),
  update: (guildId, groupId, channelId, fn) => {
    const result = updateModuleData<unknown>(
      answeredFileName(groupId, channelId),
      guildId,
      MODULE_NAME,
      emptyAnswered(),
      stored => fn(stored) as AnsweredFile
    );
    return result.outcome === 'saved' ? { outcome: 'saved' } : result;
  },
};

const handleMessage = makeMessageHandler({
  getEnabledGroups,
  resolveHistory: resolveHistoryForReply,
  canSatisfy: canSatisfyVariables,
  canTrigger,
  recordTrigger,
  answered: answeredStore,
  respond: makeRespond({
    inject: injectVariables,
    setSequenceIndex: updateSequenceIndex,
    runCommand: handleCommand,
    pickIndex: count => Math.floor(Math.random() * count),
    log: line => console.error(line),
  }),
  recordHistory: recordResponse,
  log: line => console.warn(line),
  random: () => Math.random(),
});

/**
 * Main message handler
 */
export default async function handler(client: Client, message: Message): Promise<void> {
  await handleMessage(client, message);
}
