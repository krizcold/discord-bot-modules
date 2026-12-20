import {
  Client,
  MessageContextMenuCommandInteraction,
  ApplicationCommandType,
  GatewayIntentBits,
  MessageFlags,
  PermissionsBitField,
} from 'discord.js';
import { ContextMenuCommandOptions } from '@bot/types/commandTypes';
import { getAllGroups, getGroupByMessageId } from '../manager/data';
import { getPanelManager } from '@internal/utils/panelManager';
import { PANEL_ID } from '../constants/prefixes';
import { draftForGroup } from '../state';
import { LIST_TEXT } from '../panels/listPanel';

const editRoleAssignmentCommand: ContextMenuCommandOptions<MessageContextMenuCommandInteraction> = {
  name: 'Edit Role Assignment',
  type: ApplicationCommandType.Message,
  testOnly: true,
  dm_permission: false,
  requiredIntents: [GatewayIntentBits.Guilds],
  permissionsRequired: [PermissionsBitField.Flags.ManageRoles],
  staffTool: true,

  fitsTarget: (client: Client, interaction: MessageContextMenuCommandInteraction) => {
    const message = interaction.targetMessage;
    if (!interaction.guildId || message.author.id !== client.user?.id) return false;
    return getGroupByMessageId(message.id, interaction.guildId) !== undefined;
  },

  callback: async (client: Client, interaction: MessageContextMenuCommandInteraction) => {
    const targetMessage = interaction.targetMessage;
    const guildId = interaction.guildId;

    if (!guildId) {
      await interaction.reply({
        content: 'This can only be used in a server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (targetMessage.author.id !== client.user?.id) {
      await interaction.reply({
        content: 'This is not a message created by me.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const group = getGroupByMessageId(targetMessage.id, guildId);
    if (!group) {
      await interaction.reply({
        content: 'This message is not a role assignment message.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const result = draftForGroup(guildId, interaction.user.id, group, getAllGroups(guildId));
    if ('full' in result) {
      await interaction.reply({ content: LIST_TEXT.draftsFull, flags: MessageFlags.Ephemeral });
      return;
    }
    const pending = result.pending;

    const panelManager = getPanelManager(client);
    const context = panelManager.createDirectCommandContext(PANEL_ID, interaction, client);
    context.data = { pendingId: pending.id, isEditing: true };

    const response = await panelManager.handlePanelInteraction(context);
    await interaction.reply(response);
  },
};

export = editRoleAssignmentCommand;
