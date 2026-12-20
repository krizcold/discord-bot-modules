/**
 * Response Manager - Command Config Panel
 *
 * Configure command trigger settings.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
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

import { getGroup, updateGroup } from '../utils/storage';
import {
  getPanelState,
  updatePanelState,
  getEditingGroupId,
} from '../utils/pageState';
import {
  getAvailableCommands,
  filterMappableCommands,
  getOptionTypeDisplay,
  CommandInfo,
} from '../utils/commandUtils';
import { resolveEmojisInText, truncateWithEmojis } from '@internal/utils/emojiHandler';
import { ArgumentMapping, ResponseGroup, activeKeywords } from '../types/responseManager';
import {
  COMMAND_CONFIG_PANEL_ID,
  EDITOR_PANEL_ID,
  BTN,
  DROPDOWN,
} from './constants';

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

const MAPPING_VALUE_CHARS = 100;
const MAPPING_NAME_CHARS = 32;
const MAPPINGS_TEXT_CHARS = 1800;

/** The Current Mappings text, kept within one text display, with a count of the mappings it cuts. */
function mappingsText(context: PanelContext, mapping: Record<string, ArgumentMapping>): string {
  const guild = context.client?.guilds?.cache?.get(context.guildId ?? '') ?? null;
  const entries = Object.entries(mapping);
  const lines: string[] = [];
  let used = 0;
  let cut = 0;
  for (const [arg, m] of entries) {
    const full = m.source === 'variable' || !context.client ? m.value : resolveEmojisInText(m.value, context.client, guild);
    const shown = truncateWithEmojis(full, MAPPING_VALUE_CHARS);
    const name = truncateWithEmojis(arg, MAPPING_NAME_CHARS);
    const line = `• ${name} → ${m.source === 'variable' ? `\`{${shown}}\`` : `"${shown}"`}`;
    if (used + line.length + 1 > MAPPINGS_TEXT_CHARS) break;
    lines.push(line);
    used += line.length + 1;
    if (shown !== full || name !== arg) cut++;
  }
  const notFull = cut + entries.length - lines.length;
  const note = notFull === 0
    ? ''
    : `\n-# ${notFull} of ${entries.length} mappings ${notFull === 1 ? 'is' : 'are'} not shown in full here; Map Arguments shows each one.`;
  return `**Current Mappings:**\n${lines.join('\n')}${note}`;
}

const OPTION_NAME_CHARS = 32;
const OPTIONS_TEXT_CHARS = 1000;
const VARIABLE_NAME_CHARS = 32;
const VARIABLES_TEXT_CHARS = 600;

function fitEntries(entries: Array<{ text: string; cut: boolean }>, separator: string, cap: number): { shown: string[]; notFull: number } {
  const shown: string[] = [];
  let used = 0;
  let cut = 0;
  for (const entry of entries) {
    if (used + entry.text.length + separator.length > cap) break;
    shown.push(entry.text);
    used += entry.text.length + separator.length;
    if (entry.cut) cut++;
  }
  return { shown, notFull: cut + entries.length - shown.length };
}

function optionsText(options: CommandInfo['options']): string {
  const { shown, notFull } = fitEntries(options.map(o => {
    const name = truncateWithEmojis(o.name, OPTION_NAME_CHARS);
    return { text: `• **${name}**${o.required ? '*' : ''} (${getOptionTypeDisplay(o.type)})`, cut: name !== o.name };
  }), '\n', OPTIONS_TEXT_CHARS);
  const note = notFull === 0
    ? ''
    : `\n-# ${notFull} of ${options.length} arguments ${notFull === 1 ? 'is' : 'are'} not shown in full here; Map Arguments shows each one.`;
  return `**Arguments:**\n${shown.join('\n')}${note}\n-# *\\* = required*`;
}

function variablesText(variables: string[]): string {
  const { shown, notFull } = fitEntries(variables.map(v => {
    const name = truncateWithEmojis(v, VARIABLE_NAME_CHARS);
    return { text: `\`{${name}}\``, cut: name !== v };
  }), ', ', VARIABLES_TEXT_CHARS);
  const note = notFull === 0
    ? ''
    : `\n-# ${notFull} of ${variables.length} variables ${notFull === 1 ? 'is' : 'are'} not shown in full here.`;
  return `**Available Variables:** ${shown.join(', ')}${note}`;
}

/**
 * Build command config container
 */
async function buildCommandConfigContainer(
  context: PanelContext,
  group: ResponseGroup,
  commands: CommandInfo[]
): Promise<ContainerBuilder> {
  const container = createContainer(V2Colors.warning);

  // Title
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('## Configure Command Trigger')
  );

  // Help text
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      '-# Select a command to trigger when this group matches a message. ' +
      'Pattern variables like `{hour}` can be mapped to command arguments.'
    )
  );

  container.addSeparatorComponents(createSeparator());

  // Current command
  if (group.commandName) {
    const cmdInfo = commands.find(c => c.name === group.commandName);
    if (cmdInfo) {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**Selected Command:** \`/${cmdInfo.name}\`\n${cmdInfo.description}`)
      );

      // Show command options
      if (cmdInfo.options.length > 0) {
        container.addTextDisplayComponents(
          new TextDisplayBuilder().setContent(optionsText(cmdInfo.options))
        );
      } else {
        container.addTextDisplayComponents(
          new TextDisplayBuilder().setContent('**Arguments:** *No arguments*')
        );
      }

      // Show current mappings if any
      if (group.argumentMapping && Object.keys(group.argumentMapping).length > 0) {
        container.addTextDisplayComponents(
          new TextDisplayBuilder().setContent(mappingsText(context, group.argumentMapping))
        );
      }

      // Show pattern variables available
      const allVars = new Set<string>();
      activeKeywords(group).forEach(k => k.variables.forEach(v => allVars.add(v)));

      if (allVars.size > 0) {
        container.addTextDisplayComponents(
          new TextDisplayBuilder().setContent(variablesText([...allVars]))
        );
      }
    } else {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**Selected Command:** \`/${group.commandName}\` *(not found)*`)
      );
    }
  } else {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent('**No command selected**\n*Select a command from the dropdown below.*')
    );
  }

  container.addSeparatorComponents(createSeparator());

  // Command dropdown
  const mappableCommands = filterMappableCommands(commands);
  const commandOptions = mappableCommands.slice(0, 25).map(cmd =>
    new StringSelectMenuOptionBuilder()
      .setLabel(`/${cmd.name}`)
      .setValue(cmd.name)
      .setDescription(cmd.description.substring(0, 100) || 'No description')
      .setDefault(cmd.name === group.commandName)
  );

  if (commandOptions.length > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`panel_${COMMAND_CONFIG_PANEL_ID}_dropdown_${DROPDOWN.COMMAND}`)
          .setPlaceholder(group.commandName ? `/${group.commandName}` : 'Select a command...')
          .addOptions(commandOptions)
      )
    );
  } else {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent('*No compatible commands found*')
    );
  }

  // Action buttons
  const actionButtons: ButtonBuilder[] = [];

  // Map arguments button (only if command selected and has options)
  if (group.commandName) {
    const cmdInfo = commands.find(c => c.name === group.commandName);
    if (cmdInfo && cmdInfo.options.length > 0) {
      actionButtons.push(
        createButton(`panel_${COMMAND_CONFIG_PANEL_ID}_btn_${BTN.MAP_ARGS}`, 'Map Arguments', ButtonStyle.Primary)
      );
    }
  }

  actionButtons.push(
    createButton(`panel_${COMMAND_CONFIG_PANEL_ID}_btn_${BTN.BACK}`, 'Back', ButtonStyle.Secondary)
  );

  container.addActionRowComponents(createButtonRow(...actionButtons));

  return container;
}

/**
 * Build command config response
 */
async function buildCommandConfigResponse(context: PanelContext): Promise<PanelResponse> {
  const group = getEditingGroup(context);

  if (!group) {
    return createV2Response([
      createContainer(V2Colors.danger)
        .addTextDisplayComponents(createText('## Error'))
        .addTextDisplayComponents(createText('No group selected for editing.'))
    ]);
  }

  // Fetch available commands
  const commands = await getAvailableCommands(context.client, context.guildId || undefined);
  const container = await buildCommandConfigContainer(context, group, commands);

  return createV2Response([container]);
}

const commandConfigPanel: PanelOptions = {
  id: COMMAND_CONFIG_PANEL_ID,
  name: 'Command Configuration',
  description: 'Configure command trigger settings',
  category: 'Settings',

  showInAdminPanel: false,
  requiredIntents: [GatewayIntentBits.Guilds],

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    return buildCommandConfigResponse(context);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse> => {
    // Map arguments
    if (buttonId === BTN.MAP_ARGS) {
      const argMappingPanel = await import('./argumentMapping');
      return argMappingPanel.default.callback(context);
    }

    // Back - return to editor
    if (buttonId === BTN.BACK) {
      const editorPanel = await import('./editor');
      return editorPanel.default.callback(context);
    }

    return buildCommandConfigResponse(context);
  },

  handleDropdown: async (context: PanelContext, values: string[], dropdownId?: string): Promise<PanelResponse> => {
    const guildId = context.guildId!;
    const userId = context.userId;
    const group = getEditingGroup(context);

    if (!group) {
      return buildCommandConfigResponse(context);
    }

    if (dropdownId === DROPDOWN.COMMAND) {
      const commandName = values[0];

      if (isPendingGroup(context)) {
        const state = getPanelState(guildId, userId);
        updatePanelState(guildId, userId, {
          pendingGroup: {
            ...state.pendingGroup,
            commandName,
            argumentMapping: {}, // Clear mappings when command changes
          }
        });
      } else {
        updateGroup(guildId, group.id, {
          commandName,
          argumentMapping: {},
        });
      }
    }

    return buildCommandConfigResponse(context);
  },
};

export default commandConfigPanel;
