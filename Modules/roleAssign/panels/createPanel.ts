import {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  LabelBuilder,
  TextChannel,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { withNotification, closePanelWithSuccess } from '@internal/utils/panel/panelResponseUtils';
import { PendingRoleAssignment, LIMITS, ReactionPersistMode } from '../types/roleAssign';
import { COLOR_PRESETS } from '@bot/types/settingsTypes';
import { getAllGroups, removeGroup } from '../manager/data';
import { unregisterReactionHandlersForGroup } from '../handlers/registry';
import {
  createPendingAssignment,
  getPendingAssignment,
  updatePendingAssignment,
  deletePendingAssignment,
  deleteDraftsOfGroup,
  editedGroup,
  holdsNothing,
} from '../state';
import { getModalFieldValue, getModalSelectValues } from '../utils/modalFields';
import {
  PANEL_ID,
  BTN_APPEARANCE_BACK,
  BTN_EDIT_EMBED,
  BTN_EDIT_TEXT,
  parseButtonId,
  DROPDOWN_SELECTION_MODE,
  DROPDOWN_INTERACTION_MODE,
  DROPDOWN_DISPLAY_MODE,
  DROPDOWN_REACTION_PERSIST,
  DROPDOWN_REMOVE_ROLE,
  buildButtonId,
} from '../constants/prefixes';
import { parsePageFromCustomId } from '@internal/utils/panel/paginationUtils';
import { buildCreatePanelResponse, buildDraftGoneResponse, guildOf } from './createView';
import { truncateWithEmojis } from '@internal/utils/emojiHandler';
import { EmojiScope, shownTexts } from '../utils/messageBuilder';
import { buildAddRoleModal, buildEditRoleModal, handleAddRoleModal, handleEditRoleModal, handleRemoveRole } from './roleForms';
import { handlePublishAction, handleSaveEditAction } from './publish';

export { buildCreatePanelResponse } from './createView';

const roleAssignPanel: PanelOptions = {
  id: PANEL_ID,
  name: 'Create Role Assignment',
  description: 'Create or edit role assignment messages',
  category: 'Moderation',
  panelScope: 'guild',
  showInAdminPanel: false, // List panel is the main entry point
  registerAsCommand: false,
  requiredPermissions: ['ManageRoles'],

  // Web-UI requires channel selection - role assignment is published to the selected channel
  requiresChannel: true,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    const { guildId, userId, data } = context;

    if (!guildId) {
      return createV2Response(buildErrorContainer('This panel can only be used in a server.'));
    }

    const pendingId = data?.pendingId;
    const pending = pendingId ? getPendingAssignment(guildId, pendingId) : createPendingAssignment(guildId, userId);
    if (!pending) return buildDraftGoneResponse();

    if (data?.view === 'appearance') {
      return buildAppearancePanelResponse(context, pending);
    }

    return buildCreatePanelResponse(context, pending, typeof data?.currentPage === 'number' ? data.currentPage : 0);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse | null> => {
    const { guildId } = context;
    if (!guildId) return null;

    const parsed = parseButtonId(buttonId);
    if (!parsed) return null;

    const { action, data } = parsed;

    // Handle navigation (pagination)
    if (action === 'nav') {
      const pendingId = data[0];
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();

      const navPrefix = `nav_${pendingId}`;
      const newPage = parsePageFromCustomId(buttonId, navPrefix);
      if (newPage === null) return null;

      context.data = { ...context.data, currentPage: newPage, pendingId };
      return buildCreatePanelResponse(context, pending, newPage);
    }

    if (action === 'cancel') {
      if (data[0]) leaveDraft(guildId, data[0]);
      return { closePanel: true };
    }

    if (action === 'back_list') {
      if (data[0]) leaveDraft(guildId, data[0]);
      return openList(context);
    }

    if (action === 'discard') {
      deletePendingAssignment(guildId, data[0]);
      return openList(context);
    }

    if (action === 'add_role') {
      const pendingId = data[0];
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();
      return { modal: buildAddRoleModal(pendingId, (pending.interactionMode || 'button') === 'reaction') };
    }

    if (action === 'edit_role') {
      const pendingId = data[0];
      const roleIndex = parseInt(data[1], 10);
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();
      if (!pending.roles || !pending.roles[roleIndex]) {
        return buildCreatePanelResponse(context, pending, 0, 'That role is no longer in the list.');
      }
      return { modal: buildEditRoleModal(context, pending, roleIndex) };
    }

    // Handle Edit Embed - show modal
    if (action === 'edit_embed') {
      const pendingId = data[0];
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();

      return { modal: buildEditEmbedModal(pendingId, pending) };
    }

    // Handle Edit Text - show modal
    if (action === 'edit_text') {
      const pendingId = data[0];
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();

      return { modal: buildEditTextModal(pendingId, pending) };
    }

    // Handle Appearance - navigate to appearance view
    if (action === 'appearance') {
      const pendingId = data[0];
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();

      return buildAppearancePanelResponse(context, pending);
    }

    // Handle Appearance Back - return to main create view
    if (action === 'appearance_back') {
      const pendingId = data[0];
      const pending = getPendingAssignment(guildId, pendingId);
      if (!pending) return buildDraftGoneResponse();

      return buildCreatePanelResponse(context, pending);
    }

    if (action === 'publish') {
      return (await handlePublishAction(context, data[0])) ?? buildDraftGoneResponse();
    }

    if (action === 'save_edit') {
      return (await handleSaveEditAction(context, data[0])) ?? buildDraftGoneResponse();
    }

    // Handle Delete - delete pending/group and close panel
    if (action === 'delete') {
      const pendingId = data[0];
      return await handleDeleteAction(context, pendingId);
    }

    return null;
  },

  handleDropdown: async (
    context: PanelContext,
    values: string[],
    dropdownId?: string
  ): Promise<PanelResponse> => {
    const { guildId } = context;
    if (!guildId || !dropdownId) {
      return createV2Response(buildErrorContainer('Invalid dropdown interaction.'));
    }

    const lastUnderscore = dropdownId.lastIndexOf('_');
    if (lastUnderscore === -1) {
      return createV2Response(buildErrorContainer('Invalid dropdown format.'));
    }
    const type = dropdownId.substring(0, lastUnderscore);
    const pendingId = dropdownId.substring(lastUnderscore + 1);

    if (!pendingId) {
      return createV2Response(buildErrorContainer('Missing pending ID.'));
    }

    const value = values[0];

    if (type === DROPDOWN_REMOVE_ROLE) {
      return (await handleRemoveRole(context, pendingId, value ?? '')) ?? buildDraftGoneResponse();
    }

    if (!getPendingAssignment(guildId, pendingId)) return buildDraftGoneResponse();

    if (!getPendingAssignment(guildId, pendingId)) return buildDraftGoneResponse();

    if (type === DROPDOWN_SELECTION_MODE) {
      updatePendingAssignment(guildId, pendingId, {
        selectionMode: value as 'single' | 'exclusive' | 'multiple',
      });
    } else if (type === DROPDOWN_INTERACTION_MODE) {
      updatePendingAssignment(guildId, pendingId, {
        interactionMode: value as 'button' | 'reaction',
      });
    } else if (type === DROPDOWN_DISPLAY_MODE) {
      const current = getPendingAssignment(guildId, pendingId);
      const newMode = value as 'embed-inside' | 'embed-outside' | 'text-only';
      const updates: Partial<PendingRoleAssignment> = { displayMode: newMode };

      if (current) {
        const wasTextMode = current.displayMode === 'text-only';
        const isTextMode = newMode === 'text-only';

        if (wasTextMode && !isTextMode) {
          // Switching FROM text-only TO embed: carry the typed text over so the user doesn't lose it
          if (current.textContent && !current.embedDescription) {
            updates.embedDescription = current.textContent;
          }
        } else if (!wasTextMode && isTextMode) {
          // Switching TO text-only FROM embed: carry the embed description over
          if (current.embedDescription && !current.textContent) {
            updates.textContent = current.embedDescription;
          }
        }
      }

      updatePendingAssignment(guildId, pendingId, updates);
    } else if (type === DROPDOWN_REACTION_PERSIST) {
      updatePendingAssignment(guildId, pendingId, {
        reactionPersist: value as ReactionPersistMode,
      });
    }

    const updated = getPendingAssignment(guildId, pendingId);
    if (!updated) return buildDraftGoneResponse();

    return buildAppearancePanelResponse(context, updated);
  },

  handleModal: async (context: PanelContext, modalId: string): Promise<PanelResponse> => {
    const { guildId, interaction } = context;
    if (!guildId || !interaction) {
      return createV2Response(buildErrorContainer('Invalid modal interaction.'));
    }

    const parts = modalId.split('_');
    const action = parts[0];

    if (action === 'add' && parts[1] === 'role') {
      return (await handleAddRoleModal(context, parts[2])) ?? buildDraftGoneResponse();
    }

    if (action === 'edit' && parts[1] === 'role') {
      return (await handleEditRoleModal(context, parts[2], parseInt(parts[3], 10), parts[4] ?? '')) ?? buildDraftGoneResponse();
    }

    if (action === 'edit' && parts[1] === 'embed') {
      return handleEditEmbedModal(context, parts[2]);
    }

    if (action === 'edit' && parts[1] === 'text') {
      return handleEditTextModal(context, parts[2]);
    }

    return createV2Response(buildErrorContainer('Unknown modal action.'));
  },
};

function buildEditEmbedModal(pendingId: string, pending: PendingRoleAssignment): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`panel_${PANEL_ID}_modal_edit_embed_${pendingId}`)
    .setTitle('Edit Embed');

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId('title')
        .setLabel('Title')
        .setStyle(TextInputStyle.Short)
        .setValue(pending.embedTitle || '')
        .setRequired(false)
        .setMaxLength(256)
    )
  );

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId('description')
        .setLabel('Description')
        .setStyle(TextInputStyle.Paragraph)
        .setValue(pending.embedDescription || '')
        .setRequired(false)
        .setMaxLength(4000)
    )
  );

  const colorOptions = COLOR_PRESETS.map(preset =>
    new StringSelectMenuOptionBuilder()
      .setLabel(`${preset.name}`)
      .setValue(preset.hex)
      .setEmoji(preset.emoji)
      .setDefault(pending.embedColor === preset.hex)
  );

  const colorSelect = new StringSelectMenuBuilder()
    .setCustomId('color')
    .setPlaceholder('Select embed color...')
    .addOptions(colorOptions);

  const colorLabel = new LabelBuilder()
    .setLabel('Embed Color')
    .setDescription('Choose a color for the embed')
    .setStringSelectMenuComponent(colorSelect);

  modal.addLabelComponents(colorLabel);

  return modal;
}

function buildEditTextModal(pendingId: string, pending: PendingRoleAssignment): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`panel_${PANEL_ID}_modal_edit_text_${pendingId}`)
    .setTitle('Edit Message Text');

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId('text_content')
        .setLabel('Message Content')
        .setStyle(TextInputStyle.Paragraph)
        .setValue(pending.textContent || '')
        .setRequired(true)
        .setMaxLength(2000)
    )
  );

  return modal;
}

async function handleDeleteAction(
  context: PanelContext,
  pendingId: string
): Promise<PanelResponse> {
  const { guildId, client } = context;
  if (!guildId) {
    return createV2Response(buildErrorContainer('No guild context.'));
  }

  const pending = getPendingAssignment(guildId, pendingId);
  if (!pending) return buildDraftGoneResponse();

  const oldGroup = editedGroup(pending, getAllGroups(guildId));
  if (!oldGroup) {
    deletePendingAssignment(guildId, pendingId);
    return openList(context);
  }

  unregisterReactionHandlersForGroup(client, oldGroup);
  for (const oldMsgId of oldGroup.messageIds) {
    try {
      const oldChannel = await client.channels.fetch(oldGroup.channelId);
      if (oldChannel && 'messages' in oldChannel) {
        const oldMsg = await (oldChannel as TextChannel).messages.fetch(oldMsgId);
        await oldMsg.delete();
      }
    } catch {}
  }
  removeGroup(oldGroup.id, guildId);

  deletePendingAssignment(guildId, pendingId);
  deleteDraftsOfGroup(guildId, oldGroup.id);

  // Close the panel with success notification
  // Silent on Discord (just defer+delete), Web-UI still shows popup
  return closePanelWithSuccess('Role assignment deleted successfully!', undefined, true);
}

async function handleErrorWithPanel(
  context: PanelContext,
  pendingId: string,
  errorMessage: string
): Promise<PanelResponse> {
  const pending = context.guildId ? getPendingAssignment(context.guildId, pendingId) : undefined;
  if (!pending) return buildDraftGoneResponse();
  return withNotification(await buildCreatePanelResponse(context, pending), 'error', errorMessage);
}

/** Back and Close keep the draft, except one that holds nothing (an empty new draft, or changes that change nothing). */
function leaveDraft(guildId: string, pendingId: string): void {
  const pending = getPendingAssignment(guildId, pendingId);
  if (pending && holdsNothing(pending, getAllGroups(guildId))) deletePendingAssignment(guildId, pendingId);
}

async function openList(context: PanelContext): Promise<PanelResponse> {
  const listPanel = await import('./listPanel');
  return listPanel.default.callback(context);
}

async function handleEditEmbedModal(
  context: PanelContext,
  pendingId: string
): Promise<PanelResponse> {
  const { guildId } = context;
  if (!guildId) {
    return await handleErrorWithPanel(context, pendingId, 'No guild context.');
  }

  const title = getModalFieldValue(context, 'title').trim() || undefined;
  const description = getModalFieldValue(context, 'description').trim() || undefined;
  const colorValues = getModalSelectValues(context, 'color');
  const color = colorValues[0] || undefined;

  updatePendingAssignment(guildId, pendingId, {
    embedTitle: title,
    embedDescription: description,
    embedColor: color,
  });

  const updated = getPendingAssignment(guildId, pendingId);
  if (!updated) {
    return await handleErrorWithPanel(context, pendingId, 'Failed to update.');
  }

  return buildAppearancePanelResponse(context, updated);
}

async function handleEditTextModal(
  context: PanelContext,
  pendingId: string
): Promise<PanelResponse> {
  const { guildId } = context;
  if (!guildId) {
    return await handleErrorWithPanel(context, pendingId, 'No guild context.');
  }

  const textContent = getModalFieldValue(context, 'text_content').trim();

  updatePendingAssignment(guildId, pendingId, { textContent });

  const updated = getPendingAssignment(guildId, pendingId);
  if (!updated) {
    return await handleErrorWithPanel(context, pendingId, 'Failed to update.');
  }

  return buildAppearancePanelResponse(context, updated);
}

function buildErrorContainer(message: string): ContainerBuilder[] {
  const container = new ContainerBuilder()
    .setAccentColor(V2Colors.danger)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**Error**\n${message}`));
  return [container];
}

function buildButtonPreviewText(count: number): string {
  if (count === 0) {
    return '`[●]` `[●]` `[●]`';
  }

  const perMessage = LIMITS.BUTTONS_PER_MESSAGE;
  const perRow = 5;
  const lines: string[] = [];
  let remaining = count;
  let messageIndex = 0;

  while (remaining > 0) {
    if (messageIndex > 0) {
      lines.push('');  // Blank line for message separation
    }

    const inThisMessage = Math.min(remaining, perMessage);
    let inMessageRemaining = inThisMessage;

    while (inMessageRemaining > 0) {
      const inThisRow = Math.min(inMessageRemaining, perRow);
      lines.push(Array(inThisRow).fill('`[●]`').join(' '));
      inMessageRemaining -= inThisRow;
    }

    remaining -= inThisMessage;
    messageIndex++;
  }

  return lines.join('\n');
}

function buildReactionPreviewText(count: number): string {
  if (count === 0) {
    return '⬜ ⬜ ⬜';
  }

  const perMessage = LIMITS.REACTIONS_PER_MESSAGE;
  const perRow = 10;
  const lines: string[] = [];
  let remaining = count;
  let messageIndex = 0;

  while (remaining > 0) {
    if (messageIndex > 0) {
      lines.push('');  // Blank line for message separation
    }

    const inThisMessage = Math.min(remaining, perMessage);
    let inMessageRemaining = inThisMessage;

    while (inMessageRemaining > 0) {
      const inThisRow = Math.min(inMessageRemaining, perRow);
      lines.push(Array(inThisRow).fill('⬜').join(' '));
      inMessageRemaining -= inThisRow;
    }

    remaining -= inThisMessage;
    messageIndex++;
  }

  return lines.join('\n');
}

function addPreviewContent(container: ContainerBuilder, pending: PendingRoleAssignment, scope: EmojiScope): void {
  const displayMode = pending.displayMode || 'embed-inside';
  const interactionMode = pending.interactionMode || 'button';
  const roleCount = pending.roles?.length || 0;
  const texts = shownTexts(pending, scope);

  const buttonPreview = interactionMode === 'button'
    ? buildButtonPreviewText(roleCount)
    : buildReactionPreviewText(roleCount);

  if (displayMode === 'embed-inside') {
    const title = texts.title ? truncateWithEmojis(texts.title, 80) : '_Title_';
    const desc = texts.description ? truncateWithEmojis(texts.description, 63) : '_Description_';

    // Buttons live inside the embed container, so their placeholders are
    // blockquoted with it; reactions are always physically below the message
    if (interactionMode === 'button') {
      const quotedButtonPreview = buttonPreview.split('\n').map(line => `> ${line}`).join('\n');
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `> **${title}**\n> ${desc}\n${quotedButtonPreview}`
        )
      );
    } else {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `> **${title}**\n> ${desc}\n\n${buttonPreview}`
        )
      );
    }
  } else if (displayMode === 'embed-outside') {
    const title = texts.title ? truncateWithEmojis(texts.title, 80) : '_Title_';
    const desc = texts.description ? truncateWithEmojis(texts.description, 63) : '_Description_';

    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `> **${title}** *(embed)*\n> ${desc}\n\n${buttonPreview}`
      )
    );
  } else {
    const preview = texts.text ? truncateWithEmojis(texts.text, 83) : '_Your message text_';

    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${preview}\n${buttonPreview}`
      )
    );
  }
}

function buildAppearancePanelResponse(
  context: PanelContext,
  pending: PendingRoleAssignment
): PanelResponse {
  const container = new ContainerBuilder().setAccentColor(V2Colors.primary);
  const isTextMode = pending.displayMode === 'text-only';
  const isReactionMode = (pending.interactionMode || 'button') === 'reaction';

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('## Appearance Settings')
  );

  // 1. Interaction Mode (how users interact - affects other options)
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('🎛️ **Interaction Type**\n-# How users will select roles')
  );
  container.addActionRowComponents(buildInteractionModeDropdown(pending));
  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  // 2. Display Mode (visual format - options depend on interaction mode)
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('🖼️ **Display Format**\n-# Choose how your role message will look')
  );
  container.addActionRowComponents(buildDisplayModeDropdown(pending, isReactionMode));
  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  // 3. Reaction Persist Mode (only for reaction mode)
  if (isReactionMode) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent('🔄 **Reaction Behavior**\n-# What happens when a user reacts')
    );
    container.addActionRowComponents(buildReactionPersistDropdown(pending));
    container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
  }

  // 4. Selection Mode (assignment behavior)
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('✅ **Selection Behavior**\n-# How many roles can be assigned')
  );
  container.addActionRowComponents(buildSelectionModeDropdown(pending));

  // Preview Section
  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true));
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('**Preview**')
  );
  addPreviewContent(container, pending, { client: context.client, guild: guildOf(context) });

  // Action Buttons
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(isTextMode ? buildButtonId(BTN_EDIT_TEXT, pending.id) : buildButtonId(BTN_EDIT_EMBED, pending.id))
        .setLabel(isTextMode ? 'Edit Text Content' : 'Edit Embed Content')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(buildButtonId(BTN_APPEARANCE_BACK, pending.id))
        .setLabel('Back')
        .setStyle(ButtonStyle.Secondary),
    )
  );

  return createV2Response([container]);
}

function buildSelectionModeDropdown(pending: PendingRoleAssignment): ActionRowBuilder<StringSelectMenuBuilder> {
  const current = pending.selectionMode || 'multiple';
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`panel_${PANEL_ID}_dropdown_${DROPDOWN_SELECTION_MODE}_${pending.id}`)
      .setPlaceholder('Selection Mode')
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel('Single')
          .setValue('single')
          .setDescription('One role only, cannot change')
          .setDefault(current === 'single'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Exclusive')
          .setValue('exclusive')
          .setDescription('One at a time, can switch')
          .setDefault(current === 'exclusive'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Multiple')
          .setValue('multiple')
          .setDescription('Can have many, toggle on/off')
          .setDefault(current === 'multiple'),
      )
  );
}

function buildInteractionModeDropdown(pending: PendingRoleAssignment): ActionRowBuilder<StringSelectMenuBuilder> {
  const current = pending.interactionMode || 'button';
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`panel_${PANEL_ID}_dropdown_${DROPDOWN_INTERACTION_MODE}_${pending.id}`)
      .setPlaceholder('Interaction Mode')
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel('Buttons')
          .setValue('button')
          .setDescription('Click buttons to assign roles')
          .setDefault(current === 'button'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Reactions')
          .setValue('reaction')
          .setDescription('React with emojis to assign roles')
          .setDefault(current === 'reaction'),
      )
  );
}

function buildDisplayModeDropdown(pending: PendingRoleAssignment, isReactionMode: boolean): ActionRowBuilder<StringSelectMenuBuilder> {
  const current = pending.displayMode || 'embed-inside';

  const options = isReactionMode
    ? [
        new StringSelectMenuOptionBuilder()
          .setLabel('Embed')
          .setValue('embed-inside')
          .setDescription('Single message, max 20 reactions')
          .setDefault(current === 'embed-inside'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Embed + Overflow')
          .setValue('embed-outside')
          .setDescription('Multiple messages if needed')
          .setDefault(current === 'embed-outside'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Text Only')
          .setValue('text-only')
          .setDescription('Plain text, multiple messages if needed')
          .setDefault(current === 'text-only'),
      ]
    : [
        new StringSelectMenuOptionBuilder()
          .setLabel('Embed + Buttons Inside')
          .setValue('embed-inside')
          .setDescription('No overflow, max 25 roles')
          .setDefault(current === 'embed-inside'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Embed + Buttons Outside')
          .setValue('embed-outside')
          .setDescription('Overflow enabled')
          .setDefault(current === 'embed-outside'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Text Only')
          .setValue('text-only')
          .setDescription('Plain text, overflow enabled')
          .setDefault(current === 'text-only'),
      ];

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`panel_${PANEL_ID}_dropdown_${DROPDOWN_DISPLAY_MODE}_${pending.id}`)
      .setPlaceholder('Display Mode')
      .addOptions(options)
  );
}

function buildReactionPersistDropdown(pending: PendingRoleAssignment): ActionRowBuilder<StringSelectMenuBuilder> {
  const current = pending.reactionPersist || 'persistent';
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`panel_${PANEL_ID}_dropdown_${DROPDOWN_REACTION_PERSIST}_${pending.id}`)
      .setPlaceholder('Reaction Behavior')
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel('Persistent Reactions')
          .setValue('persistent')
          .setDescription('Keep reaction, role syncs with reaction state')
          .setDefault(current === 'persistent'),
        new StringSelectMenuOptionBuilder()
          .setLabel('Clear on React')
          .setValue('clear')
          .setDescription('Remove reaction after toggling role')
          .setDefault(current === 'clear'),
      )
  );
}

export default roleAssignPanel;
