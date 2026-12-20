/**
 * Response Manager - Editor Panel
 *
 * Edit a single response group's settings.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  GatewayIntentBits,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import {
  createV2Response,
  createContainer,
  createText,
  createSeparator,
  createButton,
  createButtonRow,
  V2Colors,
} from '@internal/utils/panel/v2';

import {
  getGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  toggleGroup,
  groupNameExists,
} from '../utils/storage';
import {
  getPanelState,
  updatePanelState,
  getEditingGroupId,
  clearPanelState,
  groupKeyOf,
  isOpenGroup,
  formIdOf,
  formKeyOf,
  otherGroupWarning,
} from '../utils/pageState';
import { ResponseGroup, MatchMode, ResponseType, usesKeywords, activeKeywords } from '../types/responseManager';
import { reloadText } from '../utils/cooldownForm';
import { WARNING_EMOJI, createBlockers, hasKeptCooldown, hasResponse, keywordsButton, partButton } from '../utils/buttonStyles';
import { chanceText, rolledChance } from '../utils/chance';
import { stickerLine } from '../utils/stickers';
import { changeResponseType, emojiLine, reactIcon, responseTypeMenu } from '../utils/typedResponses';
import { formatResponsePreview } from '../utils/responseVariables';
import {
  EDITOR_PANEL_ID,
  LIST_PANEL_ID,
  BTN,
  DROPDOWN,
  MODAL,
  MAX_CHANNELS,
} from './constants';

/**
 * Format keywords preview with character limit
 */
function formatKeywordsPreview(keywords: { pattern: string }[], maxChars: number = 80): string {
  if (keywords.length === 0) {
    return '-# No keywords set';
  }

  let result = '';
  let count = 0;

  for (const k of keywords) {
    const formatted = `\`${k.pattern}\``;
    const separator = count > 0 ? ', ' : '';

    // Check if adding this would exceed limit
    if (result.length + separator.length + formatted.length > maxChars) {
      const remaining = keywords.length - count;
      if (remaining > 0) {
        result += ` +${remaining} more`;
      }
      break;
    }

    result += separator + formatted;
    count++;
  }

  return result;
}

/**
 * Get match mode display
 */
function getMatchModeDisplay(mode: MatchMode): string {
  switch (mode) {
    case 'exact': return 'Exact Match';
    case 'contains': return 'Contains';
    case 'startsWith': return 'Starts With';
    case 'word': return 'Word Boundary';
    case 'any': return 'Any Message';
    default: return mode;
  }
}

/**
 * Get response type display with emoji
 */
function getResponseTypeDisplay(group: Partial<ResponseGroup>): string {
  const type = group.responseType || 'react';
  switch (type) {
    case 'react': return `${reactIcon(group.responses)} React with Emoji`;
    case 'reply': return '💬 Reply to Message';
    case 'respond': return '📤 Send Response';
    case 'command': return '⚡ Trigger Command';
    case 'sticker': return '🏷️ Reply with Sticker';
    default: return type;
  }
}

/** The Limits line in short: what is set of group cooldown, keyword cooldown, chance and once per member. */
function limitsSummary(group: Partial<ResponseGroup>): { text: string; kept: boolean } {
  const parts: string[] = [];
  const groupCd = group.groupCooldown || { charges: 0, reloadSeconds: 1 };
  const keywordCd = group.keywordCooldown || { charges: 0, reloadSeconds: 0 };
  if (groupCd.charges > 0) parts.push(`Group: ${groupCd.charges}/${reloadText(groupCd.reloadSeconds)}`);
  if (activeKeywords(group).length > 1 && keywordCd.charges > 0) {
    parts.push(`Keyword: ${keywordCd.charges}/${reloadText(keywordCd.reloadSeconds)}`);
  }
  if (rolledChance(group.chance) !== null) parts.push(`Chance: ${chanceText(group.chance)}`);
  if (group.oncePerMember === true) parts.push('Once per member');
  const kept = group.chanceTyped !== undefined || hasKeptCooldown(group);
  const text = parts.length > 0 ? parts.join(' | ') : 'None';
  return { text: kept ? `${text} | ${WARNING_EMOJI} a typed value was not used` : text, kept };
}

/**
 * Build editor container
 */
function buildEditorContainer(
  context: PanelContext,
  group: ResponseGroup | Partial<ResponseGroup>,
  isNew: boolean,
  confirmDelete: boolean = false
): ContainerBuilder {
  const accentColor = group.enabled !== false ? V2Colors.success : V2Colors.secondary;
  const container = createContainer(accentColor);

  // Title section with Rename button accessory
  const groupName = group.name?.trim();
  const title = groupName
    ? (isNew ? `New: ${groupName}` : `Editing: ${groupName}`)
    : (isNew ? 'New Response Group' : 'Unnamed Group');
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`## ${title}`)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${EDITOR_PANEL_ID}_btn_${BTN.EDIT_NAME}`)
          .setLabel('✏️ Rename')
          .setStyle(ButtonStyle.Secondary)
      )
  );

  container.addSeparatorComponents(createSeparator());

  // Status section with toggle button accessory
  const statusText = group.enabled !== false ? '✅ **Enabled**' : '⏸️ ~~Disabled~~';
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(statusText),
        new TextDisplayBuilder().setContent(`-# 🎯 Match: ${getMatchModeDisplay(group.matchMode || 'word')}`)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${EDITOR_PANEL_ID}_btn_${BTN.TOGGLE}`)
          .setLabel('Toggle')
          .setStyle(group.enabled !== false ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
  );

  // Keywords section with edit button accessory
  const keywordsDisplay = usesKeywords(group)
    ? formatKeywordsPreview(group.keywords || [])
    : '-# Not used: Any Message answers every message';
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`📝 **Keywords** (${group.keywords?.length || 0})`),
        new TextDisplayBuilder().setContent(keywordsDisplay)
      )
      .setButtonAccessory(
        keywordsButton(
          new ButtonBuilder()
            .setCustomId(`panel_${EDITOR_PANEL_ID}_btn_${BTN.EDIT_KEYWORDS}`)
            .setLabel('Edit'),
          group
        )
      )
  );

  // Channels section with clear button accessory
  const hasChannels = group.enabledChannels && group.enabledChannels.length > 0;
  const channelsDisplay = hasChannels
    ? group.enabledChannels!.slice(0, 3).map(c => `<#${c}>`).join(' ') +
      (group.enabledChannels!.length > 3 ? ` +${group.enabledChannels!.length - 3} more` : '')
    : '-# All channels';
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`📺 **Channels** (${group.enabledChannels?.length || 0})`),
        new TextDisplayBuilder().setContent(channelsDisplay)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${EDITOR_PANEL_ID}_btn_${BTN.EDIT_CHANNELS}`)
          .setLabel('Clear')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(!hasChannels)
      )
  );

  // Response type section with config button accessory
  let responsePreview = '';
  if (group.responseType === 'command' && group.commandName) {
    responsePreview = `-# Command: \`/${group.commandName}\``;
  } else if (group.responses && group.responses.length > 0) {
    let preview: string;
    if (group.responseType === 'react' || group.responseType === 'sticker') {
      const usable = group.responses.filter(r => !r.problem);
      const kept = group.responses.length - usable.length;
      const shown = group.responseType === 'react'
        ? usable.slice(0, 3).map(emojiLine).join(' ')
        : usable.slice(0, 3).map(stickerLine).join(', ');
      const names = shown + (usable.length > 3 ? ` +${usable.length - 3}` : '');
      preview = [names, kept > 0 ? `${WARNING_EMOJI} ${kept} to fix` : ''].filter(Boolean).join(' | ');
    } else {
      // Use formatted preview for reply/respond (highlights variables in bold)
      preview = group.responses.length === 1
        ? formatResponsePreview(group.responses[0].value, 50)
        : group.responses.length <= 2
          ? group.responses.map(r => formatResponsePreview(r.value, 30)).join(', ')
          : `${group.responses.length} configured`;
    }
    responsePreview = `-# Responses: ${preview}`;
  } else {
    responsePreview = '-# No responses configured';
  }
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(getResponseTypeDisplay(group)),
        new TextDisplayBuilder().setContent(responsePreview)
      )
      .setButtonAccessory(
        partButton(
          new ButtonBuilder()
            .setCustomId(`panel_${EDITOR_PANEL_ID}_btn_${BTN.CONFIG_RESPONSE}`)
            .setLabel('Configure'),
          hasResponse(group)
        )
      )
  );

  const limits = limitsSummary(group);
  const limitsButton = new ButtonBuilder()
    .setCustomId(`panel_${EDITOR_PANEL_ID}_btn_${BTN.EDIT_COOLDOWN}`)
    .setLabel('Configure')
    .setStyle(ButtonStyle.Secondary);
  if (limits.kept) limitsButton.setEmoji(WARNING_EMOJI);
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`⏱️ **Limits**`),
        new TextDisplayBuilder().setContent(`-# ${limits.text}`)
      )
      .setButtonAccessory(limitsButton)
  );

  container.addSeparatorComponents(createSeparator());

  container.addActionRowComponents(responseTypeMenu(EDITOR_PANEL_ID, group.responseType));

  // Match mode dropdown
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`panel_${EDITOR_PANEL_ID}_dropdown_${DROPDOWN.MATCH_MODE}`)
        .setPlaceholder('Change match mode...')
        .addOptions([
          { label: 'Exact Match', value: 'exact', description: 'Message must match exactly', default: group.matchMode === 'exact' },
          { label: 'Contains', value: 'contains', description: 'Keyword anywhere in message', default: group.matchMode === 'contains' },
          { label: 'Starts With', value: 'startsWith', description: 'Message starts with keyword', default: group.matchMode === 'startsWith' },
          { label: 'Word Boundary', value: 'word', description: 'Keyword as whole word', default: group.matchMode === 'word' || !group.matchMode },
          { label: 'Any Message', value: 'any', description: 'Every message, also a picture or sticker; no keywords needed', default: group.matchMode === 'any' },
        ])
    )
  );

  // Channel select menu (select channels or submit empty to clear)
  container.addActionRowComponents(
    new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId(`panel_${EDITOR_PANEL_ID}_dropdown_${DROPDOWN.CHANNEL_SELECT}`)
        .setPlaceholder('📺 Select channels (empty = all)')
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setMinValues(0)
        .setMaxValues(5)
        .setDefaultChannels(group.enabledChannels || [])
    )
  );

  // Delete confirmation or action buttons
  if (confirmDelete) {
    container.addActionRowComponents(
      createButtonRow(
        createButton(`panel_${EDITOR_PANEL_ID}_btn_${BTN.CONFIRM_DELETE}`, '🗑️ Confirm Delete', ButtonStyle.Danger),
        createButton(`panel_${EDITOR_PANEL_ID}_btn_${BTN.CANCEL_DELETE}`, 'Cancel', ButtonStyle.Secondary)
      )
    );
  } else {
    const blockers = isNew ? createBlockers(group) : [];
    if (blockers.length > 0) {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`-# ${WARNING_EMOJI} Create is off until the group has ${blockers.join(', ')}.`)
      );
    }
    const actionButtons: ButtonBuilder[] = [];

    actionButtons.push(
      createButton(`panel_${EDITOR_PANEL_ID}_btn_${BTN.BACK}`, '◀ Back', ButtonStyle.Secondary)
    );

    if (!isNew) {
      actionButtons.push(
        createButton(`panel_${EDITOR_PANEL_ID}_btn_${BTN.DELETE}`, '🗑️', ButtonStyle.Danger)
      );
    }

    if (isNew) {
      actionButtons.push(
        createButton(`panel_${EDITOR_PANEL_ID}_btn_${BTN.SAVE}`, '✅ Create', ButtonStyle.Success)
          .setDisabled(blockers.length > 0)
      );
    }

    container.addActionRowComponents(createButtonRow(...actionButtons));
  }

  return container;
}

/**
 * Get the group being edited (from storage or pending state)
 */
function getEditingGroup(context: PanelContext): { group: ResponseGroup | Partial<ResponseGroup>; isNew: boolean } {
  const guildId = context.guildId!;
  const userId = context.userId;
  const state = getPanelState(guildId, userId);

  const editingId = getEditingGroupId(guildId, userId);

  if (editingId) {
    const group = getGroup(guildId, editingId);
    if (group) {
      return { group, isNew: false };
    }
  }

  // New group or pending edits
  return {
    group: state.pendingGroup || {
      name: '',
      enabled: true,
      keywords: [],
      matchMode: 'word',
      responseType: 'react',
      responses: [],
      selectionMode: 'random',
      enabledChannels: [],
      groupCooldown: { charges: 0, reloadSeconds: 1 },
      keywordCooldown: { charges: 0, reloadSeconds: 0 },
    },
    isNew: true,
  };
}

/**
 * Build editor response
 */
function buildEditorResponse(context: PanelContext, confirmDelete: boolean = false): PanelResponse {
  const { group, isNew } = getEditingGroup(context);
  const container = buildEditorContainer(context, group, isNew, confirmDelete);
  return createV2Response([container]);
}

const editorPanel: PanelOptions = {
  id: EDITOR_PANEL_ID,
  name: 'Response Group Editor',
  description: 'Edit response group settings',
  category: 'Settings',

  showInAdminPanel: false,
  requiredIntents: [GatewayIntentBits.Guilds],

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    return buildEditorResponse(context);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse | null> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const { group, isNew } = getEditingGroup(context);

    // Toggle enabled
    if (buttonId === BTN.TOGGLE) {
      if (isNew) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, enabled: !group.enabled }
        });
      } else {
        toggleGroup(guildId, (group as ResponseGroup).id);
      }
      return buildEditorResponse(context);
    }

    // Edit name - show modal
    if (buttonId === BTN.EDIT_NAME) {
      const modal = new ModalBuilder()
        .setCustomId(`panel_${EDITOR_PANEL_ID}_modal_${formIdOf(guildId, userId, MODAL.GROUP_NAME)}`)
        .setTitle('Edit Group Name')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId('name')
              .setLabel('Group Name')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(50)
              .setValue(group.name || '')
          )
        );

      if (context.interaction && 'showModal' in context.interaction) {
        await context.interaction.showModal(modal);
      }
      return null; // Modal shown, don't update panel
    }

    // Edit keywords - navigate to keywords panel
    if (buttonId === BTN.EDIT_KEYWORDS) {
      const keywordsPanel = await import('./keywordsConfig');
      return keywordsPanel.default.callback(context);
    }

    // Edit cooldown - navigate to cooldown panel
    if (buttonId === BTN.EDIT_COOLDOWN) {
      const cooldownPanel = await import('./cooldownConfig');
      return cooldownPanel.default.callback(context);
    }

    // Clear channels
    if (buttonId === BTN.EDIT_CHANNELS) {
      if (isNew) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, enabledChannels: [] }
        });
      } else {
        updateGroup(guildId, (group as ResponseGroup).id, { enabledChannels: [] });
      }
      return buildEditorResponse(context);
    }

    // Configure response - navigate to response config
    if (buttonId === BTN.CONFIG_RESPONSE) {
      if (group.responseType === 'command') {
        const commandConfig = await import('./commandConfig');
        return commandConfig.default.callback(context);
      } else {
        const responseConfig = await import('./responseConfig');
        return responseConfig.default.callback(context);
      }
    }

    // Delete
    if (buttonId === BTN.DELETE) {
      return buildEditorResponse(context, true); // Show confirmation
    }

    // Confirm delete
    if (buttonId === BTN.CONFIRM_DELETE) {
      if (!isNew) {
        deleteGroup(guildId, (group as ResponseGroup).id);
      }
      clearPanelState(guildId, userId);
      const listPanel = await import('./list');
      return listPanel.default.callback(context);
    }

    // Cancel delete
    if (buttonId === BTN.CANCEL_DELETE) {
      return buildEditorResponse(context);
    }

    // Back - return to list
    if (buttonId === BTN.BACK) {
      clearPanelState(guildId, userId);
      const listPanel = await import('./list');
      return listPanel.default.callback(context);
    }

    // Save new group
    if (buttonId === BTN.SAVE && isNew) {
      if (createBlockers(group).length > 0) {
        return buildEditorResponse(context);
      }

      const draftKey = groupKeyOf(guildId, userId);
      const newGroup = createGroup(guildId, group);
      if (newGroup) {
        const refused = getPanelState(guildId, userId).refusedResponse;
        updatePanelState(guildId, userId, {
          editingGroupId: newGroup.id,
          pendingGroup: undefined,
          draftId: undefined,
          createdFromDraft: draftKey,
          refusedResponse: refused?.groupKey === draftKey ? { ...refused, groupKey: newGroup.id } : refused,
        });
      }
      return buildEditorResponse(context);
    }

    return buildEditorResponse(context);
  },

  handleDropdown: async (context: PanelContext, values: string[], dropdownId?: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const { group, isNew } = getEditingGroup(context);

    if (dropdownId === DROPDOWN.RESPONSE_TYPE) {
      await changeResponseType(context, group, isNew, values[0] as ResponseType);
    }

    if (dropdownId === DROPDOWN.MATCH_MODE) {
      const newMode = values[0] as MatchMode;

      if (isNew) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, matchMode: newMode }
        });
      } else {
        updateGroup(guildId, (group as ResponseGroup).id, { matchMode: newMode });
      }
    }

    // Handle channel selection - set channels to exactly what was selected
    // dropdownId may have a suffix like "channel_select_3" due to dynamic customId
    if (dropdownId?.startsWith(DROPDOWN.CHANNEL_SELECT)) {
      // Empty selection = clear all channels (all channels mode)
      // Non-empty selection = set to exactly those channels
      const newChannels = values && values.length > 0 ? values.slice(0, MAX_CHANNELS) : [];

      if (isNew) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, enabledChannels: newChannels }
        });
      } else {
        updateGroup(guildId, (group as ResponseGroup).id, { enabledChannels: newChannels });
      }
    }

    return buildEditorResponse(context);
  },

  handleModal: async (context: PanelContext, modalId: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const { group, isNew } = getEditingGroup(context);
    const interaction = context.interaction;

    if (!interaction || !('fields' in interaction)) {
      return buildEditorResponse(context);
    }

    const sentKey = formKeyOf(modalId, MODAL.GROUP_NAME);
    if (sentKey !== null) {
      const name = interaction.fields.getTextInputValue('name').trim();
      if (!isOpenGroup(guildId, userId, sentKey)) {
        return { ...buildEditorResponse(context), notification: otherGroupWarning(name) };
      }

      if (isNew) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, name }
        });
      } else {
        updateGroup(guildId, (group as ResponseGroup).id, { name });
      }
    }

    return buildEditorResponse(context);
  },
};

export default editorPanel;
