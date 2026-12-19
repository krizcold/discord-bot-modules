/**
 * Check Prize Button Handler
 * Shows prize as ephemeral spoilered message
 */

import { ButtonInteraction, Client, MessageFlags } from 'discord.js';
import { parseCheckPrizeButtonId } from '../../constants';
import { getPendingGiveaway } from '../../state';
import { createLogger } from '@internal/utils/logger';
import { chunkLines, prizeLines, splitText } from '../../manager/prizes';

const logger = createLogger('Giveaway');

/** The most characters Discord takes in a plain message. */
const MESSAGE_LIMIT = 2000;

/**
 * Handle gw_check_prize_* button clicks - show prize as ephemeral spoilered message
 * Supports both single prize and multi-prize giveaways
 */
export async function handleCheckPrizeButton(
  client: Client,
  interaction: ButtonInteraction
): Promise<void> {
  const pendingId = parseCheckPrizeButtonId(interaction.customId);
  if (!pendingId) {
    logger.error('Failed to parse check prize button ID:', interaction.customId);
    return;
  }

  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({ content: 'This can only be used in a server.', flags: MessageFlags.Ephemeral });
    return;
  }

  const pending = getPendingGiveaway(guildId, pendingId);
  if (!pending) {
    await interaction.reply({ content: 'Giveaway not found. It may have been deleted.', flags: MessageFlags.Ephemeral });
    return;
  }

  const winnerCount = pending.winnerCount || 1;
  const prizes = pending.prizes || [];
  let lines: string[];

  if (winnerCount > 1 || prizes.length > 1) {
    lines = [];
    for (let i = 0; i < Math.max(winnerCount, prizes.length); i++) {
      const prize = prizes[i];
      if (prize && prize.trim()) lines.push(...prizeLines([{ number: i + 1, prize }], MESSAGE_LIMIT));
      else if (i < winnerCount) lines.push(`**${i + 1}.** *Not set*`);
    }
  } else {
    const singlePrize = prizes[0];
    lines = singlePrize && singlePrize.trim()
      ? splitText(singlePrize, MESSAGE_LIMIT - 4).map(piece => `||${piece}||`)
      : ['*No prize set*'];
  }

  const [first, ...rest] = chunkLines(lines, MESSAGE_LIMIT);
  await interaction.reply({ content: first, flags: MessageFlags.Ephemeral });
  for (const content of rest) await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
}
