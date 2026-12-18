/**
 * Edit Modal Submit Handler
 * Processes modal submissions and updates panel
 */

import { ModalSubmitInteraction, Client, MessageFlags } from 'discord.js';
import { MAIN_PANEL_ID, parseGwModalId } from '../../constants';
import { buildCreatePanelResponse } from '../../panels/create';
import { PanelContext } from '@bot/types/panelTypes';
import { discordTools, submitForm } from '../../form/submit';
import { createLogger } from '@internal/utils/logger';
import { handlePrizeModalSubmit } from './prizeModal';

const logger = createLogger('Giveaway');

/**
 * Handle gw_modal_* submissions: store what the form sent (refused fields with what was typed) and redraw the panel
 */
export async function handleEditModalSubmit(
  client: Client,
  interaction: ModalSubmitInteraction
): Promise<void> {
  const parsed = parseGwModalId(interaction.customId);
  if (!parsed) {
    logger.error('Failed to parse modal ID:', interaction.customId);
    return;
  }

  const { pendingId, modalType } = parsed;
  const guildId = interaction.guildId;

  if (!guildId) {
    await interaction.reply({ content: 'This can only be used in a server.', flags: MessageFlags.Ephemeral });
    return;
  }

  if (modalType.startsWith('prize_')) {
    const prizeIndex = parseInt(modalType.slice(6), 10);
    if (!isNaN(prizeIndex)) {
      await handlePrizeModalSubmit(client, interaction, pendingId, prizeIndex);
      return;
    }
  }

  try {
    const result = submitForm(guildId, pendingId, modalType, interaction.fields, false, discordTools(client, interaction.guild));
    if (result.kind === 'unknown') {
      logger.error('Unknown modal type:', modalType);
      await interaction.reply({ content: 'Unknown action.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (result.kind === 'missing') {
      await interaction.reply({ content: 'Giveaway not found. It may have been deleted.', flags: MessageFlags.Ephemeral });
      return;
    }

    const context: PanelContext = {
      client,
      interaction,
      panelId: MAIN_PANEL_ID,
      userId: interaction.user.id,
      guildId,
      accessMethod: 'direct_command',
      navigationStack: [],
    };

    await interaction.deferUpdate();
    await interaction.editReply(buildCreatePanelResponse(context, result.pending));
  } catch (error) {
    logger.error('Error processing modal:', error);
    try {
      await interaction.reply({ content: 'An error occurred while processing your input.', flags: MessageFlags.Ephemeral });
    } catch {
      // Interaction may have already been handled
    }
  }
}
