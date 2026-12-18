/**
 * Edit Button Handler
 * Shows appropriate modal for giveaway editing
 */

import { ButtonInteraction, Client, MessageFlags } from 'discord.js';
import { parseEditButtonId } from '../../constants';
import { getPendingGiveaway } from '../../state';
import { openForm } from '../../form/open';
import { createLogger } from '@internal/utils/logger';

const logger = createLogger('Giveaway');

/**
 * Handle gw_edit_* button clicks - show the appropriate modal
 */
export async function handleEditButton(
  client: Client,
  interaction: ButtonInteraction
): Promise<void> {
  const parsed = parseEditButtonId(interaction.customId);
  if (!parsed) {
    logger.error('Failed to parse edit button ID:', interaction.customId);
    return;
  }

  const { pendingId, modalType } = parsed;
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

  const modal = openForm(pending, modalType, false);
  try {
    if (modal) {
      await interaction.showModal(modal);
    } else {
      logger.error('Unknown modal type:', modalType);
      await interaction.reply({ content: 'Unknown action.', flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    logger.error('Error showing modal:', error);
  }
}
