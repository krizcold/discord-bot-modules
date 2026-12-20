/**
 * Response Manager - Response Config Panel
 *
 * Configure responses for react/reply/respond types.
 * Features pagination and edit buttons for each response.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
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
  createButton,
  createButtonRow,
  V2Colors,
} from '@internal/utils/panel/v2';
import { paginate } from '@internal/utils/panel/paginationUtils';
import { getModuleSetting } from '@internal/utils/settings/settingsStorage';

import { getGroup, updateGroup } from '../utils/storage';
import {
  getPanelState,
  updatePanelState,
  getEditingGroupId,
  groupKeyOf,
  isOpenGroup,
  otherGroupWarning,
} from '../utils/pageState';
import { formatVariablesHelp, formatResponsePreview } from '../utils/responseVariables';
import { RefusedResponse, ResponseGroup, ResponseItem, ResponseType, SelectionMode } from '../types/responseManager';
import { resolveTypedSticker, stickerLine } from '../utils/stickers';
import {
  changeResponseType, emojiLine, guildOf, readEmoji, responseLength, responseTypeMenu, totalResponseLength, typedText,
} from '../utils/typedResponses';
import {
  RESPONSE_CONFIG_PANEL_ID,
  BTN,
  DROPDOWN,
  MODAL,
  RESPONSES_PER_PAGE,
  DEFAULT_MAX_RESPONSE_LENGTH,
} from './constants';

const MODULE_NAME = 'response-manager';

/**
 * Get max response length from settings
 */
function getMaxResponseLength(guildId: string): number {
  return getModuleSetting<number>(MODULE_NAME, 'maxResponseLength', guildId) ?? DEFAULT_MAX_RESPONSE_LENGTH;
}

/**
 * Get response type label with emoji
 */
function getResponseTypeLabel(type: string): string {
  switch (type) {
    case 'react': return '😀 Emoji Reactions';
    case 'reply': return '💬 Reply Messages';
    case 'respond': return '📤 Response Messages';
    case 'sticker': return '🏷️ Stickers';
    default: return 'Responses';
  }
}

/**
 * Get response type help text
 */
function getResponseTypeHelp(type: string): string {
  switch (type) {
    case 'react':
      return 'Add emoji reactions to matching messages.';
    case 'reply':
      return 'Reply directly to matching messages.';
    case 'respond':
      return 'Send a new message in the channel.';
    case 'sticker':
      return 'Reply to matching messages with a sticker of this server. Type its name or its id.';
    default:
      return 'Configure responses for this trigger.';
  }
}

function isShortType(type: string): boolean {
  return type === 'react' || type === 'sticker';
}

function itemLabel(type: string): string {
  return type === 'react' ? 'Emoji' : type === 'sticker' ? 'Sticker' : 'Message';
}

/**
 * Get the group being edited
 */
function getEditingGroup(context: PanelContext): ResponseGroup | null {
  const guildId = context.guildId!;
  const userId = context.userId;

  const editingId = getEditingGroupId(guildId, userId);
  if (!editingId) {
    const state = getPanelState(guildId, userId);
    if (state.pendingGroup) {
      return state.pendingGroup as ResponseGroup;
    }
    return null;
  }

  return getGroup(guildId, editingId) || null;
}

/**
 * Check if editing a pending (unsaved) group
 */
function isPendingGroup(context: PanelContext): boolean {
  const guildId = context.guildId!;
  const userId = context.userId;
  return !getEditingGroupId(guildId, userId);
}

function groupKey(context: PanelContext): string {
  return groupKeyOf(context.guildId!, context.userId);
}

/**
 * The refused text of this group for the Add pop-up or for one answer, only while the group has the response type it was
 * typed for and that answer is still the one it was typed for. It stays kept under another type, so switching back offers it again.
 */
function refusedOf(context: PanelContext, group: Partial<ResponseGroup>): RefusedResponse | undefined {
  const refused = getPanelState(context.guildId!, context.userId).refusedResponse;
  if (!refused || refused.groupKey !== groupKey(context) || refused.responseType !== group.responseType) return undefined;
  if (refused.slot === 'add') return refused;
  const current = (group.responses || [])[refused.slot];
  return current && typedText(current) === refused.answer ? refused : undefined;
}

function refusedFor(context: PanelContext, slot: 'add' | number, group: Partial<ResponseGroup>): string | undefined {
  const refused = refusedOf(context, group);
  return refused && refused.slot === slot ? refused.text : undefined;
}

/** The pop-up's id names the group and the answer, so a pop-up of one group is never taken for one of another. */
const editFormId = (key: string, idx: number) => `${MODAL.EDIT_RESPONSE}_${key}_${idx}`;
const addFormId = (key: string) => `${MODAL.ADD_RESPONSE}_${key}`;

function readFormId(modalId: string): { key: string; slot: 'add' | number } | null {
  const edit = modalId.match(new RegExp(`^${MODAL.EDIT_RESPONSE}_(.+)_(\\d+)$`));
  if (edit) return { key: edit[1], slot: parseInt(edit[2], 10) };
  const add = modalId.match(new RegExp(`^${MODAL.ADD_RESPONSE}_(.+)$`));
  return add ? { key: add[1], slot: 'add' } : null;
}

function refusedLine(context: PanelContext, group: ResponseGroup, maxLength: number): string | null {
  const responses = group.responses || [];
  const refused = refusedOf(context, group);
  if (!refused) return null;
  const typed = refused.text.length;
  if (refused.slot === 'add') {
    const used = totalResponseLength(responses);
    return `⚠️ Nothing was added: the text has ${typed} characters, and with the ${used} already used it would pass the Max Response Length of ${maxLength}. Press Add to shorten it.`;
  }
  const current = responses[refused.slot];
  const others = totalResponseLength(responses) - responseLength(current);
  return `⚠️ Response ${refused.slot + 1} was not changed: the new text has ${typed} characters, and with the ${others} the other responses use it would pass the Max Response Length of ${maxLength}. Press its Edit to shorten it.`;
}

/**
 * Create small separator
 */
function createSmallSeparator(): SeparatorBuilder {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
}

/**
 * Build response config container
 */
function buildResponseConfigContainer(context: PanelContext, group: ResponseGroup): ContainerBuilder {
  const guildId = context.guildId!;
  const userId = context.userId;
  const state = getPanelState(guildId, userId);
  const maxLength = getMaxResponseLength(guildId);

  const container = createContainer(V2Colors.info);
  const responses = group.responses || [];
  const totalLength = totalResponseLength(responses);
  const refused = refusedLine(context, group, maxLength);
  const help = `-# ${getResponseTypeHelp(group.responseType)}${refused ? `\n${refused}` : ''}`;

  // Pagination using standard utility
  const currentPage = state.responsesPage || 0;
  const paginated = paginate(responses, currentPage, {
    itemsPerPage: RESPONSES_PER_PAGE,
    buttonPrefix: `panel_${RESPONSE_CONFIG_PANEL_ID}_resp`,
  });

  // Title with Add button as accessory
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`## ${getResponseTypeLabel(group.responseType)}\n${help}`)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.ADD_RESPONSE}`)
          .setLabel('Add')
          .setStyle(ButtonStyle.Success)
          .setDisabled(totalLength >= maxLength)
      )
  );

  container.addSeparatorComponents(createSmallSeparator());

  container.addActionRowComponents(responseTypeMenu(RESPONSE_CONFIG_PANEL_ID, group.responseType));

  // Selection mode dropdown
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`panel_${RESPONSE_CONFIG_PANEL_ID}_dropdown_selection_mode`)
        .setPlaceholder(`Mode: ${group.selectionMode === 'random' ? 'Random' : 'Sequential'}`)
        .addOptions([
          { label: '🎲 Random', value: 'random', description: 'Pick a random response each time', default: group.selectionMode === 'random' },
          { label: '📋 Sequential', value: 'sequential', description: 'Cycle through responses in order', default: group.selectionMode === 'sequential' },
        ])
    )
  );

  container.addSeparatorComponents(createSmallSeparator());

  // Response list with edit buttons
  if (responses.length > 0) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**Responses** (${responses.length}) - ${totalLength}/${maxLength} chars`)
    );

    paginated.items.forEach((response, idx) => {
      const globalIdx = paginated.currentPage * RESPONSES_PER_PAGE + idx;
      // Use displayValue for emojis, formatted preview for messages (highlights variables)
      const displayText = group.responseType === 'react'
        ? emojiLine(response)
        : group.responseType === 'sticker'
          ? stickerLine(response)
          : formatResponsePreview(response.value, 60);

      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`\`${globalIdx + 1}.\` ${displayText}`)
          )
          .setButtonAccessory(
            new ButtonBuilder()
              .setCustomId(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.EDIT_RESPONSE}_${globalIdx}`)
              .setLabel('Edit')
              .setStyle(ButtonStyle.Secondary)
          )
      );
    });

    // Tip about removing
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# *Submit empty to remove*`)
    );
  } else {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent('**No responses configured**')
    );
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# *Add at least one response to activate this trigger.*`)
    );
  }

  container.addSeparatorComponents(createSmallSeparator());

  // History tracking toggle (default: true)
  const trackHistory = group.trackHistory !== false;
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`📜 **Track History:** ${trackHistory ? 'Enabled' : 'Disabled'}\n-# *Enable to record triggers for reply-based lookups*`)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.TOGGLE_HISTORY}`)
          .setLabel(trackHistory ? 'Disable' : 'Enable')
          .setStyle(trackHistory ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
  );

  // Variables help button (only for reply/respond types)
  if (group.responseType === 'reply' || group.responseType === 'respond') {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# 💡 *Use \\{variables\\} in your messages for dynamic content*`)
    );
  }

  // Pagination and action controls
  const actionButtons: ButtonBuilder[] = [
    createButton(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.RESP_PREV}`, '◀️', ButtonStyle.Secondary)
      .setDisabled(!paginated.hasPrev),
    createButton(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_resp_page`, `${paginated.currentPage + 1}/${paginated.totalPages}`, ButtonStyle.Secondary)
      .setDisabled(true),
    createButton(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.RESP_NEXT}`, '▶️', ButtonStyle.Secondary)
      .setDisabled(!paginated.hasNext),
  ];

  // Add Variables Help button for text response types
  if (group.responseType === 'reply' || group.responseType === 'respond') {
    actionButtons.push(
      createButton(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.VARS_HELP}`, '❓ Variables', ButtonStyle.Secondary)
    );
  }

  actionButtons.push(
    createButton(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.BACK}`, '◀ Back', ButtonStyle.Secondary)
  );

  container.addActionRowComponents(createButtonRow(...actionButtons));

  return container;
}

/**
 * Build response config response
 */
function buildResponseConfigResponse(context: PanelContext): PanelResponse {
  const group = getEditingGroup(context);

  if (!group) {
    return createV2Response([
      createContainer(V2Colors.danger)
        .addTextDisplayComponents(createText('## Error'))
        .addTextDisplayComponents(createText('No group selected for editing.'))
    ]);
  }

  const container = buildResponseConfigContainer(context, group);
  return createV2Response([container]);
}

const responseConfigPanel: PanelOptions = {
  id: RESPONSE_CONFIG_PANEL_ID,
  name: 'Response Configuration',
  description: 'Configure response messages or reactions',
  category: 'Settings',

  showInAdminPanel: false,
  requiredIntents: [GatewayIntentBits.Guilds],

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    return buildResponseConfigResponse(context);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse | null> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const group = getEditingGroup(context);
    const state = getPanelState(guildId, userId);

    if (!group) {
      const editorPanel = await import('./editor');
      return editorPanel.default.callback(context);
    }

    // Pagination - Previous
    if (buttonId === BTN.RESP_PREV) {
      const currentPage = state.responsesPage || 0;
      const paginated = paginate(group.responses || [], currentPage, {
        itemsPerPage: RESPONSES_PER_PAGE,
        buttonPrefix: '',
      });
      if (paginated.hasPrev) {
        updatePanelState(guildId, userId, { responsesPage: paginated.currentPage - 1 });
      }
      return buildResponseConfigResponse(context);
    }

    // Pagination - Next
    if (buttonId === BTN.RESP_NEXT) {
      const currentPage = state.responsesPage || 0;
      const paginated = paginate(group.responses || [], currentPage, {
        itemsPerPage: RESPONSES_PER_PAGE,
        buttonPrefix: '',
      });
      if (paginated.hasNext) {
        updatePanelState(guildId, userId, { responsesPage: paginated.currentPage + 1 });
      }
      return buildResponseConfigResponse(context);
    }

    // Edit response - show modal
    if (buttonId.startsWith(BTN.EDIT_RESPONSE + '_')) {
      const idx = parseInt(buttonId.replace(BTN.EDIT_RESPONSE + '_', ''), 10);
      const responses = group.responses || [];

      if (idx >= 0 && idx < responses.length) {
        const responseItem = responses[idx];
        const short = isShortType(group.responseType);
        const label = itemLabel(group.responseType);

        // For emojis and stickers, show inputValue (what user typed); for messages, show value
        const modalValue = refusedFor(context, idx, group) ?? (short
          ? (responseItem.inputValue || responseItem.displayValue || responseItem.value)
          : responseItem.value);

        const modal = new ModalBuilder()
          .setCustomId(`panel_${RESPONSE_CONFIG_PANEL_ID}_modal_${editFormId(groupKey(context), idx)}`)
          .setTitle(`Edit ${label} #${idx + 1}`)
          .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId('response')
                .setLabel(`${label} (empty to remove)`)
                .setStyle(short ? TextInputStyle.Short : TextInputStyle.Paragraph)
                .setRequired(false)
                .setMaxLength(short ? 100 : 2000)
                .setValue(modalValue.slice(0, short ? 100 : 2000))
            )
          );

        if (context.interaction && 'showModal' in context.interaction) {
          await context.interaction.showModal(modal);
        }
        return null;
      }
    }

    // Add response - show modal
    if (buttonId === BTN.ADD_RESPONSE) {
      const placeholder = group.responseType === 'react'
        ? '👍 or :thumbsup: or custom emoji ID'
        : group.responseType === 'sticker'
          ? 'The name or id of a sticker of this server'
          : 'Enter your response message...';

      const short = isShortType(group.responseType);
      const label = itemLabel(group.responseType);
      const input = new TextInputBuilder()
        .setCustomId('response')
        .setLabel(label)
        .setStyle(short ? TextInputStyle.Short : TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(short ? 100 : 2000)
        .setPlaceholder(placeholder);
      const refused = refusedFor(context, 'add', group);
      if (refused) input.setValue(refused.slice(0, short ? 100 : 2000));

      const modal = new ModalBuilder()
        .setCustomId(`panel_${RESPONSE_CONFIG_PANEL_ID}_modal_${addFormId(groupKey(context))}`)
        .setTitle(`Add ${label}`)
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));

      if (context.interaction && 'showModal' in context.interaction) {
        await context.interaction.showModal(modal);
      }
      return null;
    }

    // Toggle history tracking
    if (buttonId === BTN.TOGGLE_HISTORY) {
      const currentValue = group.trackHistory !== false;
      const newValue = !currentValue;

      if (isPendingGroup(context)) {
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, trackHistory: newValue }
        });
      } else {
        updateGroup(guildId, group.id, { trackHistory: newValue });
      }
      return buildResponseConfigResponse(context);
    }

    // Variables help - show help panel
    if (buttonId === BTN.VARS_HELP) {
      const helpText = formatVariablesHelp();
      const helpContainer = createContainer(V2Colors.info)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('## Available Variables')
        )
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(helpText)
        )
        .addActionRowComponents(
          createButtonRow(
            createButton(`panel_${RESPONSE_CONFIG_PANEL_ID}_btn_${BTN.VARS_BACK}`, '◀ Back', ButtonStyle.Secondary)
          )
        );

      return createV2Response([helpContainer]);
    }

    // Back from variables help - return to response config
    if (buttonId === BTN.VARS_BACK) {
      return buildResponseConfigResponse(context);
    }

    // Back - return to editor
    if (buttonId === BTN.BACK) {
      updatePanelState(guildId, userId, { responsesPage: 0, refusedResponse: undefined });
      const editorPanel = await import('./editor');
      return editorPanel.default.callback(context);
    }

    return buildResponseConfigResponse(context);
  },

  handleDropdown: async (context: PanelContext, values: string[], dropdownId?: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const group = getEditingGroup(context);
    const state = getPanelState(guildId, userId);

    if (!group) {
      return buildResponseConfigResponse(context);
    }

    if (dropdownId === DROPDOWN.RESPONSE_TYPE) {
      const newType = values[0] as ResponseType;
      await changeResponseType(context, group, isPendingGroup(context), newType);
      if (newType === 'command') {
        const commandConfig = await import('./commandConfig');
        return commandConfig.default.callback(context);
      }
      return buildResponseConfigResponse(context);
    }

    if (dropdownId === 'selection_mode') {
      const newMode = values[0] as SelectionMode;

      if (isPendingGroup(context)) {
        updatePanelState(guildId, userId, {
          pendingGroup: { ...state.pendingGroup, selectionMode: newMode }
        });
      } else {
        updateGroup(guildId, group.id, { selectionMode: newMode });
      }
    }

    return buildResponseConfigResponse(context);
  },

  handleModal: async (context: PanelContext, modalId: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const group = getEditingGroup(context);
    const state = getPanelState(guildId, userId);
    const maxLength = getMaxResponseLength(guildId);

    if (!group) {
      return buildResponseConfigResponse(context);
    }

    const interaction = context.interaction;
    if (!interaction || !('fields' in interaction)) {
      return buildResponseConfigResponse(context);
    }

    const form = readFormId(modalId);
    if (!form) return buildResponseConfigResponse(context);
    if (!isOpenGroup(guildId, context.userId, form.key)) {
      return { ...buildResponseConfigResponse(context), notification: otherGroupWarning(interaction.fields.getTextInputValue('response')) };
    }

    const kept = state.refusedResponse;
    if (!(kept && kept.groupKey === form.key && kept.responseType !== group.responseType)) {
      updatePanelState(guildId, userId, { refusedResponse: undefined });
    }

    // Edit existing response (or delete if empty)
    if (form.slot !== 'add') {
      const idx = form.slot;
      const responses = [...(group.responses || [])];

      if (idx >= 0 && idx < responses.length) {
        const inputValue = interaction.fields.getTextInputValue('response').trim();

        // If empty, delete the response
        if (!inputValue) {
          responses.splice(idx, 1);

          if (isPendingGroup(context)) {
            updatePanelState(guildId, userId, {
              pendingGroup: { ...state.pendingGroup, responses }
            });
          } else {
            updateGroup(guildId, group.id, { responses });
          }

          // Adjust page if needed
          const totalPages = Math.max(1, Math.ceil(responses.length / RESPONSES_PER_PAGE));
          const currentPage = state.responsesPage || 0;
          if (currentPage >= totalPages) {
            updatePanelState(guildId, userId, { responsesPage: Math.max(0, totalPages - 1) });
          }

          return buildResponseConfigResponse(context);
        }

        let newItem: ResponseItem;

        if (group.responseType === 'sticker') {
          newItem = await resolveTypedSticker(context.client, guildId, inputValue);
        } else if (group.responseType === 'react') {
          newItem = readEmoji(inputValue, context.client, guildOf(context));
        } else {
          newItem = { value: inputValue };
        }

        const newTotalLength = totalResponseLength(responses) - responseLength(responses[idx]) + responseLength(newItem);
        if (newTotalLength > maxLength) {
          updatePanelState(guildId, userId, { refusedResponse: { groupKey: groupKey(context), responseType: group.responseType, slot: idx, text: inputValue, answer: typedText(responses[idx]) } });
          return buildResponseConfigResponse(context);
        }

        responses[idx] = newItem;

        if (isPendingGroup(context)) {
          updatePanelState(guildId, userId, {
            pendingGroup: { ...state.pendingGroup, responses }
          });
        } else {
          updateGroup(guildId, group.id, { responses });
        }
      }
    }

    // Add new response
    if (form.slot === 'add') {
      const inputValue = interaction.fields.getTextInputValue('response').trim();
      const currentLength = totalResponseLength(group.responses);

      if (inputValue && currentLength + inputValue.length > maxLength) {
        updatePanelState(guildId, userId, { refusedResponse: { groupKey: groupKey(context), responseType: group.responseType, slot: 'add', text: inputValue } });
      } else if (inputValue) {
        let newItem: ResponseItem;

        if (group.responseType === 'sticker') {
          newItem = await resolveTypedSticker(context.client, guildId, inputValue);
        } else if (group.responseType === 'react') {
          newItem = readEmoji(inputValue, context.client, guildOf(context));
        } else {
          newItem = { value: inputValue };
        }

        const responses = [...(group.responses || []), newItem];

        if (isPendingGroup(context)) {
          updatePanelState(guildId, userId, {
            pendingGroup: { ...state.pendingGroup, responses }
          });
        } else {
          updateGroup(guildId, group.id, { responses });
        }
      }
    }

    return buildResponseConfigResponse(context);
  },
};

export default responseConfigPanel;
