/**
 * Configuration utility functions for the Giveaway module
 * This file provides centralized access to giveaway configuration settings
 * and avoids duplicating config loading logic across multiple files.
 */

import { Client } from 'discord.js';
import { getModuleSetting } from '@internal/utils/settings/settingsStorage';
import { isValidEmojiFormat, parseEmoji } from '@internal/utils/emojiHandler';

const MODULE_NAME = 'giveaway';

/** Where the settings are read; the tests put their own values here. */
export const settingSource = {
  read: (key: string, guildId: string | null): unknown => getModuleSetting(MODULE_NAME, key, guildId),
};

export const FALLBACK_REACTION_EMOJI = '🎉';

const CUSTOM_EMOJI = /^<a?:[a-zA-Z0-9_]+:\d+>$/;
const EMOJI_PARTS = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍️⃣#*0-9]/gu;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** A display form the bot can react with: a custom emoji it found, or one emoji made only of emoji characters. */
function isReactableDisplay(display: string): boolean {
  if (CUSTOM_EMOJI.test(display)) return true;
  if (!isValidEmojiFormat(display)) return false;
  if ([...GRAPHEMES.segment(display)].length !== 1) return false;
  if (!/[\p{Extended_Pictographic}\p{Regional_Indicator}⃣]/u.test(display)) return false;
  return display.replace(EMOJI_PARTS, '') === '';
}

/**
 * The emoji a reaction giveaway uses when none was typed: the server's setting when it is an emoji the bot can use, 🎉 otherwise.
 */
export function getDefaultReactionEmoji(guildId: string | null | undefined, client: Client | null | undefined): { identifier: string; display: string } {
  const fallback = { identifier: FALLBACK_REACTION_EMOJI, display: FALLBACK_REACTION_EMOJI };
  let value: unknown;
  try {
    value = settingSource.read('defaultReactionEmoji', guildId ?? null);
  } catch {
    return fallback;
  }
  if (typeof value !== 'string' || value.trim() === '' || !client) return fallback;
  const guild = guildId ? client.guilds.cache.get(guildId) ?? null : null;
  const result = parseEmoji(value, client, guild);
  if (!result.success || !result.identifier || !result.displayEmoji || !isReactableDisplay(result.displayEmoji)) return fallback;
  return { identifier: result.identifier, display: result.displayEmoji };
}

/**
 * Interface for Giveaway configuration
 */
export interface GiveawayConfig {
  // Display settings
  itemsPerPage: number;
  nameDisplayCap: number;

  // Color configuration for different panels/embeds
  colors: {
    createPanel: string;
    listPanel: string;
    mainPanel: string;
    detailPanelActive: string;
    detailPanelEnded: string;
    detailPanelCancelled: string;
    activeGiveaway: string;
  };

  // Button labels
  labels: {
    enterButton: string;
    triviaButton: string;
  };
}

/**
 * Get the giveaway configuration for a specific guild
 * Merges schema defaults with any guild-specific or global overrides
 *
 * @param guildId - The guild ID to get configuration for
 * @returns The merged configuration object
 */
export function getGiveawayConfig(guildId: string | null): GiveawayConfig {
  return {
    itemsPerPage: settingSource.read('itemsPerPage', guildId) as number | undefined ?? 8,
    nameDisplayCap: settingSource.read('nameDisplayCap', guildId) as number | undefined ?? 25,

    colors: {
      createPanel: settingSource.read('colorCreatePanel', guildId) as string | undefined ?? '0x5865F2',
      listPanel: settingSource.read('colorListPanel', guildId) as string | undefined ?? '0x1ABC9C',
      mainPanel: settingSource.read('colorMainPanel', guildId) as string | undefined ?? '0x5865F2',
      detailPanelActive: settingSource.read('colorDetailActive', guildId) as string | undefined ?? '0x2ECC71',
      detailPanelEnded: settingSource.read('colorDetailEnded', guildId) as string | undefined ?? '0xF39C12',
      detailPanelCancelled: settingSource.read('colorDetailCancelled', guildId) as string | undefined ?? '0xE91E63',
      activeGiveaway: settingSource.read('colorActiveGiveaway', guildId) as string | undefined ?? '0x2ECC71'
    },

    labels: {
      enterButton: settingSource.read('labelEnterButton', guildId) as string | undefined ?? '🎉 Enter Giveaway',
      triviaButton: settingSource.read('labelTriviaButton', guildId) as string | undefined ?? '✏️ Answer Trivia'
    }
  };
}

/**
 * Parse a hex color string to a number for Discord embeds
 *
 * @param colorStr - Hex color string (e.g., "0x5865F2" or "#5865F2")
 * @returns Parsed color number for Discord embeds
 */
export function parseColor(colorStr: string): number {
  // Handle both 0x and # prefixes
  if (colorStr.startsWith('#')) {
    return parseInt(colorStr.replace('#', '0x'));
  }
  if (colorStr.startsWith('0x')) {
    return parseInt(colorStr);
  }
  // Assume it's a hex string without prefix
  return parseInt(`0x${colorStr}`);
}

/**
 * Get a specific color from the configuration
 *
 * @param colorKey - The color key to retrieve
 * @param guildId - The guild ID for configuration
 * @returns The parsed color number
 */
export function getConfigColor(
  colorKey: keyof GiveawayConfig['colors'],
  guildId: string | null
): number {
  const config = getGiveawayConfig(guildId);
  return parseColor(config.colors[colorKey]);
}

/**
 * Get a specific label from the configuration
 *
 * @param labelKey - The label key to retrieve
 * @param guildId - The guild ID for configuration
 * @returns The label string
 */
export function getConfigLabel(
  labelKey: keyof GiveawayConfig['labels'],
  guildId: string | null
): string {
  const config = getGiveawayConfig(guildId);
  return config.labels[labelKey];
}