// Timestamp Setup Slash Command - Opens the visual panel for timezone config and timestamp generation

import {
  Client,
  CommandInteraction,
  ChatInputCommandInteraction,
  GatewayIntentBits,
  ApplicationCommandOptionType,
  ApplicationIntegrationType,
  InteractionContextType,
} from 'discord.js';
import { CommandOptions } from '@bot/types/commandTypes';
import { hasCompletedSetup } from '../utils/storage';
import { readInput, replyWithMainPanel, replyWithSetupPage } from './timestamp';
import { MONTH_NAMES } from '../types/timestamp';

const timestampSetupCommand: CommandOptions = {
  name: 'timestamp-setup',
  description: 'Configure your timezone and generate timestamps with a visual panel',
  testOnly: true,
  requiredIntents: [GatewayIntentBits.Guilds],

  integration_types: [
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall,
  ],
  contexts: [
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel,
  ],

  options: [
    {
      name: 'hour',
      description: 'Hour (0-23)',
      type: ApplicationCommandOptionType.Integer,
      required: false,
      minValue: 0,
      maxValue: 23,
    },
    {
      name: 'minute',
      description: 'Minute (0-59)',
      type: ApplicationCommandOptionType.Integer,
      required: false,
      minValue: 0,
      maxValue: 59,
    },
    {
      name: 'second',
      description: 'Second (0-59)',
      type: ApplicationCommandOptionType.Integer,
      required: false,
      minValue: 0,
      maxValue: 59,
    },
    {
      name: 'day',
      description: 'Day of month (1-31)',
      type: ApplicationCommandOptionType.Integer,
      required: false,
      minValue: 1,
      maxValue: 31,
    },
    {
      name: 'month',
      description: 'Month',
      type: ApplicationCommandOptionType.String,
      required: false,
      choices: MONTH_NAMES.map(name => ({ name, value: name })),
    },
    {
      name: 'year',
      description: 'Year (e.g., 2024)',
      type: ApplicationCommandOptionType.Integer,
      required: false,
      minValue: 1970,
      maxValue: 2100,
    },
  ],

  callback: async (client: Client, interaction: CommandInteraction) => {
    const input = readInput(interaction as ChatInputCommandInteraction);

    if (!hasCompletedSetup(interaction.user.id)) {
      await replyWithSetupPage(client, interaction, input, false);
      return;
    }

    await replyWithMainPanel(client, interaction, input);
  },
};

export default timestampSetupCommand;
