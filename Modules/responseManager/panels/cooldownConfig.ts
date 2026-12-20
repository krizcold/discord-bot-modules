/**
 * Response Manager - Limits Panel
 *
 * Group and per-keyword cooldowns with charges, the chance to answer, and once per member.
 * - Group cooldown: applies to all triggers (default 1s, infinite charges)
 * - Keyword cooldown: per-keyword rate limit (only if >1 keyword)
 * - 0 charges = infinite (no limit)
 */

import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  GatewayIntentBits,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import {
  createV2Response,
  createContainer,
  createSeparator,
  createButton,
  createButtonRow,
  V2Colors,
} from '@internal/utils/panel/v2';

import { getGroup, updateGroup } from '../utils/storage';
import {
  getPanelState,
  updatePanelState,
  getEditingGroupId,
  groupKeyOf,
  isOpenGroup,
  formKeyOf,
  otherGroupWarning,
} from '../utils/pageState';
import { ResponseGroup, CooldownConfig, CooldownTyped, usesKeywords, activeKeywords } from '../types/responseManager';
import { createChanceModal, createCooldownModal, keptLines, readCooldownForm, reloadText } from '../utils/cooldownForm';
import { chanceKeptLine, chanceText, readChanceForm } from '../utils/chance';
import { WARNING_EMOJI } from '../utils/buttonStyles';
import {
  COOLDOWN_PANEL_ID,
  BTN,
  MODAL,
} from './constants';

/**
 * Get the group being edited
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
 * Format cooldown for display
 */
function formatCooldown(config: CooldownConfig | undefined): string {
  if (!config) {
    return '`∞ charges` `1s reload`';
  }

  const chargesText = config.charges === 0 ? '∞' : config.charges.toString();
  return `\`${chargesText} charges\` \`${reloadText(config.reloadSeconds)} reload\``;
}

/**
 * Build cooldown config container
 */
function buildCooldownContainer(
  context: PanelContext,
  group: ResponseGroup | Partial<ResponseGroup>
): ContainerBuilder {
  const container = createContainer(V2Colors.info);
  const hasMultipleKeywords = activeKeywords(group).length > 1;

  // Title
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ⏱️ Limits`)
  );
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# How often this group answers`)
  );

  container.addSeparatorComponents(createSeparator());

  // Group Cooldown Section
  const groupCooldown = group.groupCooldown || { charges: 0, reloadSeconds: 1 };
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**⌛ Group Cooldown**`),
        new TextDisplayBuilder().setContent(`-# ${formatCooldown(groupCooldown)}`),
        new TextDisplayBuilder().setContent(withKept(`-# *Applies to all triggers from this group*`, group.cooldownTyped?.group, groupCooldown))
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${COOLDOWN_PANEL_ID}_btn_${BTN.EDIT_GROUP_COOLDOWN}`)
          .setLabel('Edit')
          .setStyle(ButtonStyle.Secondary)
      )
  );

  // Keyword Cooldown Section (always visible, disabled if only 1 keyword)
  const keywordCooldown = group.keywordCooldown || { charges: 0, reloadSeconds: 0 };
  const keywordDisabled = keywordCooldown.charges === 0 && keywordCooldown.reloadSeconds === 0;
  const keywordStatusText = hasMultipleKeywords
    ? (keywordDisabled ? '`Disabled`' : formatCooldown(keywordCooldown))
    : usesKeywords(group) ? '`Requires >1 keyword`' : '`Not used with Any Message`';

  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**⏲️ Per-Keyword Cooldown**`),
        new TextDisplayBuilder().setContent(`-# ${keywordStatusText}`),
        new TextDisplayBuilder().setContent(withKept(`-# *Independent cooldown for each keyword*`, group.cooldownTyped?.keyword, keywordCooldown))
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${COOLDOWN_PANEL_ID}_btn_${BTN.EDIT_KEYWORD_COOLDOWN}`)
          .setLabel('Edit')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!hasMultipleKeywords)
      )
  );

  const chanceKept = chanceKeptLine(group.chanceTyped, group.chance);
  const chanceEdit = new ButtonBuilder()
    .setCustomId(`panel_${COOLDOWN_PANEL_ID}_btn_${BTN.EDIT_CHANCE}`)
    .setLabel('Edit')
    .setStyle(ButtonStyle.Secondary);
  if (chanceKept) chanceEdit.setEmoji(WARNING_EMOJI);
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**🎲 Chance**`),
        new TextDisplayBuilder().setContent(`-# \`${chanceText(group.chance)}\``),
        new TextDisplayBuilder().setContent([`-# *Share of matching messages this group answers*`, ...(chanceKept ? [`-# ${chanceKept}`] : [])].join('\n'))
      )
      .setButtonAccessory(chanceEdit)
  );

  const oncePerMember = group.oncePerMember === true;
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`👤 **Once per Member:** ${oncePerMember ? 'Enabled' : 'Disabled'}`),
        new TextDisplayBuilder().setContent(oncePerMember
          ? '-# Each member is answered once in each channel. Members who wrote before this was enabled are answered once too, since the bot has no list of them. Disabling it keeps the list of who was answered.'
          : '-# When enabled, each member is answered once in each channel, also members who wrote before, since the bot has no list of them.')
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`panel_${COOLDOWN_PANEL_ID}_btn_${BTN.TOGGLE_ONCE}`)
          .setLabel(oncePerMember ? 'Disable' : 'Enable')
          .setStyle(oncePerMember ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
  );

  container.addSeparatorComponents(createSeparator());

  // Help text
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# *Charges: Number of uses before cooldown (0 = unlimited)*\n` +
      `-# *Reload: Time to restore 1 charge*`
    )
  );

  // Back button
  container.addActionRowComponents(
    createButtonRow(
      createButton(`panel_${COOLDOWN_PANEL_ID}_btn_${BTN.BACK}`, '◀ Back', ButtonStyle.Secondary)
    )
  );

  return container;
}

/**
 * Build cooldown config response
 */
function buildCooldownResponse(context: PanelContext): PanelResponse {
  const { group } = getEditingGroup(context);
  const container = buildCooldownContainer(context, group);
  return createV2Response([container]);
}

function withKept(line: string, typed: CooldownTyped | undefined, inForce: CooldownConfig): string {
  return [line, ...keptLines(typed, inForce).map(kept => `-# ${kept}`)].join('\n');
}

const cooldownConfigPanel: PanelOptions = {
  id: COOLDOWN_PANEL_ID,
  name: 'Limits',
  description: 'Cooldowns, chance and once per member of a response group',
  category: 'Settings',

  showInAdminPanel: false,
  requiredIntents: [GatewayIntentBits.Guilds],

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    return buildCooldownResponse(context);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse | null> => {
    const { group, isNew } = getEditingGroup(context);
    const key = groupKeyOf(context.guildId!, context.userId);

    if (buttonId === BTN.EDIT_CHANCE) {
      const modal = createChanceModal(key, group.chance, group.chanceTyped);
      if (context.interaction && 'showModal' in context.interaction) {
        await context.interaction.showModal(modal);
      }
      return null;
    }

    if (buttonId === BTN.TOGGLE_ONCE) {
      const guildId = context.guildId!;
      const userId = context.userId;
      const oncePerMember = group.oncePerMember !== true;
      if (isNew) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, { pendingGroup: { ...state.pendingGroup, oncePerMember } });
      } else {
        updateGroup(guildId, (group as ResponseGroup).id, { oncePerMember });
      }
      return buildCooldownResponse(context);
    }

    // Edit group cooldown
    if (buttonId === BTN.EDIT_GROUP_COOLDOWN) {
      const modal = createCooldownModal(key, 'group', group.groupCooldown, group.cooldownTyped?.group);
      if (context.interaction && 'showModal' in context.interaction) {
        await context.interaction.showModal(modal);
      }
      return null;
    }

    // Edit keyword cooldown
    if (buttonId === BTN.EDIT_KEYWORD_COOLDOWN) {
      const modal = createCooldownModal(key, 'keyword', group.keywordCooldown, group.cooldownTyped?.keyword);
      if (context.interaction && 'showModal' in context.interaction) {
        await context.interaction.showModal(modal);
      }
      return null;
    }

    // Back - return to editor
    if (buttonId === BTN.BACK) {
      const editorPanel = await import('./editor');
      return editorPanel.default.callback(context);
    }

    return buildCooldownResponse(context);
  },

  handleModal: async (context: PanelContext, modalId: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const { group, isNew } = getEditingGroup(context);
    const state = getPanelState(guildId, userId);
    const interaction = context.interaction;

    if (!interaction || !('fields' in interaction)) {
      return buildCooldownResponse(context);
    }

    const chanceKey = formKeyOf(modalId, MODAL.CHANCE);
    const groupCooldownKey = formKeyOf(modalId, MODAL.GROUP_COOLDOWN);
    const keywordCooldownKey = formKeyOf(modalId, MODAL.KEYWORD_COOLDOWN);
    const sentKey = chanceKey ?? groupCooldownKey ?? keywordCooldownKey;
    if (sentKey === null) return buildCooldownResponse(context);
    if (!isOpenGroup(guildId, userId, sentKey)) {
      const typed = chanceKey !== null
        ? interaction.fields.getTextInputValue('chance') ?? ''
        : `Max charges ${interaction.fields.getTextInputValue('charges').trim()}, Reload time ${interaction.fields.getTextInputValue('reload').trim()}`;
      return { ...buildCooldownResponse(context), notification: otherGroupWarning(typed) };
    }

    if (chanceKey !== null) {
      const updates: Partial<ResponseGroup> = readChanceForm(interaction.fields.getTextInputValue('chance') ?? '', group.chance);
      if (isNew) {
        updatePanelState(guildId, userId, { pendingGroup: { ...state.pendingGroup, ...updates } });
      } else {
        updateGroup(guildId, (group as ResponseGroup).id, updates);
      }
      return buildCooldownResponse(context);
    }

    const kind = groupCooldownKey !== null ? 'group' : 'keyword';

    const configKey = kind === 'group' ? 'groupCooldown' : 'keywordCooldown';
    const stored = group[configKey] || { charges: 0, reloadSeconds: kind === 'group' ? 1 : 0 };
    const sent = readCooldownForm(
      interaction.fields.getTextInputValue('charges'),
      interaction.fields.getTextInputValue('reload'),
      stored,
    );
    const updates: Partial<ResponseGroup> = {
      [configKey]: sent.config,
      cooldownTyped: { ...group.cooldownTyped, [kind]: sent.typed },
    };

    if (isNew) {
      updatePanelState(guildId, userId, { pendingGroup: { ...state.pendingGroup, ...updates } });
    } else {
      updateGroup(guildId, (group as ResponseGroup).id, updates);
    }

    return buildCooldownResponse(context);
  },
};

export default cooldownConfigPanel;
