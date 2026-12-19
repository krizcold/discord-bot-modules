// Timestamp Command - posts the timestamp of the values; opens the setup page or the main panel when it needs one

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
import { getPanelManager } from '@internal/utils/panelManager';
import { hasCompletedSetup, loadUserPrefs } from '../utils/storage';
import { defaultZoneText, nowTimestampText, timestampText } from '../utils/posting';
import { encodeMain, encodePage, shortKey } from '../utils/panelIds';
import { startPage } from '../panels/setup';
import { TimestampInput, MONTH_MAP, MONTH_NAMES } from '../types/timestamp';

const MAIN_PANEL_ID = 'timestamp_main';
const SETUP_PANEL_ID = 'timestamp_setup';

export function readInput(interaction: ChatInputCommandInteraction): TimestampInput {
  const input: TimestampInput = {};

  const hour = interaction.options.getInteger('hour');
  const minute = interaction.options.getInteger('minute');
  const second = interaction.options.getInteger('second');
  const day = interaction.options.getInteger('day');
  const monthName = interaction.options.getString('month');
  const year = interaction.options.getInteger('year');

  if (hour !== null) input.hour = hour;
  if (minute !== null) input.minute = minute;
  if (second !== null) input.second = second;
  if (day !== null) input.day = day;
  if (monthName !== null && MONTH_MAP[monthName] !== undefined) input.month = MONTH_MAP[monthName];
  if (year !== null) input.year = year;

  return input;
}

/** The setup page, privately; Save posts the values when postValues is set, else opens the main panel with them. */
export async function replyWithSetupPage(client: Client, interaction: any, input: TimestampInput, postValues: boolean): Promise<void> {
  const panelManager = getPanelManager(client);
  const context = panelManager.createDirectCommandContext(SETUP_PANEL_ID, interaction, client);
  const page = postValues
    ? startPage(context.userId, 'p', { input }, shortKey(String(interaction.id)))
    : startPage(context.userId, 'm', { input });
  context.data = { pageToken: encodePage(page) };
  const response = await panelManager.handlePanelInteraction(context);
  await interaction.reply(response);
}

export async function replyWithMainPanel(client: Client, interaction: any, input: TimestampInput): Promise<void> {
  const panelManager = getPanelManager(client);
  const context = panelManager.createDirectCommandContext(MAIN_PANEL_ID, interaction, client);
  context.data = { mainToken: encodeMain({ input }) };
  const response = await panelManager.handlePanelInteraction(context);
  await interaction.reply(response);
}

const timestampCommand: CommandOptions = {
  name: 'timestamp',
  description: 'Generate a Discord timestamp (use /timestamp-setup to configure timezone)',
  testOnly: true,
  requiredIntents: [GatewayIntentBits.Guilds],
  messageTriggerSafe: true,  // Safe to trigger from message responses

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
    const userId = interaction.user.id;
    const input = readInput(interaction as ChatInputCommandInteraction);
    const hasValues = Object.keys(input).length > 0;
    // A Response Manager trigger passes a stand-in that carries the message and can only post publicly.
    const fromMessage = 'message' in interaction;

    if (hasCompletedSetup(userId)) {
      if (!hasValues && !fromMessage) {
        await replyWithMainPanel(client, interaction, input);
        return;
      }
      await interaction.reply({ content: timestampText(input, loadUserPrefs(userId)), allowedMentions: { parse: [] } });
      return;
    }

    if (fromMessage) {
      const content = hasValues ? defaultZoneText(input, interaction.guildId) : nowTimestampText();
      await interaction.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
      return;
    }

    await replyWithSetupPage(client, interaction, input, hasValues);
  },
};

export default timestampCommand;
