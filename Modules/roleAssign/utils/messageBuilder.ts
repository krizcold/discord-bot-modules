import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Guild,
  MessageCreateOptions,
  ContainerBuilder,
  TextDisplayBuilder,
  MessageFlags,
} from 'discord.js';
import { resolveEmojisInText, simplifyEmojisForPlainText, truncateWithEmojis } from '@internal/utils/emojiHandler';
import {
  RoleAssignmentGroup,
  RoleAssignmentEntry,
  PendingRoleAssignment,
  LIMITS,
} from '../types/roleAssign';
import { RA_ROLE_BTN_PREFIX } from '../constants/prefixes';

/** Where typed `:name:` emojis are looked up: the client's emojis and the server's own. */
export interface EmojiScope {
  client: Client;
  guild: Guild | null;
}

export interface ShownTexts {
  title?: string;
  description?: string;
  footer?: string;
  text?: string;
}

function shown(text: string | undefined, scope: EmojiScope): string | undefined {
  return text ? resolveEmojisInText(text, scope.client, scope.guild) : text;
}

/** The group's typed texts as they are posted, with their emojis resolved. */
export function shownTexts(group: RoleAssignmentGroup | PendingRoleAssignment, scope: EmojiScope): ShownTexts {
  return {
    title: shown(group.embedTitle, scope),
    description: shown(group.embedDescription, scope),
    footer: shown(group.embedFooter, scope),
    text: shown(group.textContent, scope),
  };
}

export const BUTTON_LABEL_MAX = 80;

/** A role's button label as it is posted: emojis resolved, server emojis as plain `:name:` since a label cannot draw them. */
export function shownLabel(label: string, scope: EmojiScope): string {
  return simplifyEmojisForPlainText(resolveEmojisInText(label, scope.client, scope.guild));
}

export function v2Heading(title: string | undefined): string {
  return title ? `# ${title}` : '';
}

/** The text of the Components V2 message: its heading and description, one line apart. */
export function v2Text(texts: ShownTexts): string {
  return [v2Heading(texts.title), texts.description || ''].filter(Boolean).join('\n');
}

export function calculateMessageCount(
  roleCount: number,
  interactionMode: 'button' | 'reaction'
): number {
  const limit = interactionMode === 'button'
    ? LIMITS.BUTTONS_PER_MESSAGE
    : LIMITS.REACTIONS_PER_MESSAGE;
  return Math.ceil(roleCount / limit);
}

export function buildRoleButtons(
  groupId: string,
  roles: RoleAssignmentEntry[],
  scope: EmojiScope
): ActionRowBuilder<ButtonBuilder>[] {
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  let currentRow = new ActionRowBuilder<ButtonBuilder>();
  let buttonsInRow = 0;

  for (const role of roles) {
    const button = new ButtonBuilder()
      .setCustomId(`${RA_ROLE_BTN_PREFIX}_${groupId}_${role.roleId}`)
      .setStyle(role.style || ButtonStyle.Secondary);

    if (role.label) {
      button.setLabel(truncateWithEmojis(shownLabel(role.label, scope), BUTTON_LABEL_MAX));
    }
    if (role.emoji) {
      button.setEmoji(role.emoji);
    }

    currentRow.addComponents(button);
    buttonsInRow++;

    if (buttonsInRow === 5) {
      rows.push(currentRow);
      currentRow = new ActionRowBuilder<ButtonBuilder>();
      buttonsInRow = 0;
    }
  }

  if (buttonsInRow > 0) {
    rows.push(currentRow);
  }

  return rows;
}

export function buildRoleEmbed(
  group: RoleAssignmentGroup | PendingRoleAssignment,
  scope: EmojiScope
): EmbedBuilder {
  const embed = new EmbedBuilder();
  const texts = shownTexts(group, scope);

  if (texts.title) {
    embed.setTitle(texts.title);
  }

  if (texts.description) {
    embed.setDescription(texts.description);
  }

  if (group.embedColor) {
    const colorInt = parseInt(group.embedColor.replace('0x', ''), 16);
    embed.setColor(colorInt);
  } else {
    embed.setColor(0x5865F2);
  }

  if (group.embedThumbnail) {
    embed.setThumbnail(group.embedThumbnail);
  }

  if (texts.footer) {
    embed.setFooter({ text: texts.footer });
  }

  return embed;
}

// Invisible character for "empty" messages that can still have reactions
// Experiment options:
// '\u200B' - Zero-width space
// '\u2800' - Braille blank pattern (designed to display as empty)
// '\u2060' - Word joiner
// '\u200C' - Zero-width non-joiner
// '\u200D' - Zero-width joiner
const INVISIBLE_CHAR = '\u2060'; // Currently testing: Word joiner

export interface GroupMessagePayload {
  content?: string;
  embeds?: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  container?: ContainerBuilder;
  useV2?: boolean;
  roleSubset: RoleAssignmentEntry[];
}

function buildV2Container(
  group: RoleAssignmentGroup | PendingRoleAssignment,
  groupId: string,
  roleSubset: RoleAssignmentEntry[],
  interactionMode: 'button' | 'reaction',
  scope: EmojiScope
): ContainerBuilder {
  const container = new ContainerBuilder();

  if (group.embedColor) {
    const colorInt = parseInt(group.embedColor.replace('0x', ''), 16);
    container.setAccentColor(colorInt);
  } else {
    container.setAccentColor(0x5865F2);
  }

  const content = v2Text(shownTexts(group, scope));
  if (content) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
  }

  // Only add buttons for button interaction mode, NOT for reactions
  if (interactionMode === 'button') {
    const buttonRows = buildRoleButtons(groupId, roleSubset, scope);
    for (const row of buttonRows) {
      container.addActionRowComponents(row);
    }
  }

  return container;
}

export function buildGroupMessages(
  group: RoleAssignmentGroup | PendingRoleAssignment,
  groupId: string,
  scope: EmojiScope
): GroupMessagePayload[] {
  const roles = group.roles || [];
  const displayMode = group.displayMode || 'embed-inside';
  const interactionMode = group.interactionMode || 'button';

  if (roles.length === 0) {
    return [];
  }

  const limit = interactionMode === 'button'
    ? LIMITS.BUTTONS_PER_MESSAGE
    : LIMITS.REACTIONS_PER_MESSAGE;

  const messageCount = calculateMessageCount(roles.length, interactionMode);
  const messages: GroupMessagePayload[] = [];

  for (let i = 0; i < messageCount; i++) {
    const startIdx = i * limit;
    const roleSubset = roles.slice(startIdx, startIdx + limit);
    const payload: GroupMessagePayload = {
      components: [],
      roleSubset,
    };

    if (displayMode === 'embed-inside') {
      if (i === 0) {
        payload.useV2 = true;
        payload.container = buildV2Container(group, groupId, roleSubset, interactionMode, scope);
      }
    } else if (displayMode === 'embed-outside') {
      if (i === 0) {
        payload.embeds = [buildRoleEmbed(group, scope)];
      } else if (interactionMode === 'reaction') {
        // Overflow messages for reaction mode use invisible character
        payload.content = INVISIBLE_CHAR;
      }
      if (interactionMode === 'button') {
        payload.components = buildRoleButtons(groupId, roleSubset, scope);
      }
    } else if (displayMode === 'text-only') {
      if (i === 0 && group.textContent) {
        payload.content = shown(group.textContent, scope);
      } else if (i > 0 && interactionMode === 'reaction') {
        // Overflow messages for reaction mode use invisible character
        payload.content = INVISIBLE_CHAR;
      }
      if (interactionMode === 'button') {
        payload.components = buildRoleButtons(groupId, roleSubset, scope);
      }
    }

    messages.push(payload);
  }

  return messages;
}

export function toMessageCreateOptions(payload: GroupMessagePayload): MessageCreateOptions {
  const options: MessageCreateOptions = {};

  if (payload.useV2 && payload.container) {
    options.components = [payload.container];
    options.flags = MessageFlags.IsComponentsV2;
    return options;
  }

  if (payload.content) {
    options.content = payload.content;
  }

  if (payload.embeds && payload.embeds.length > 0) {
    options.embeds = payload.embeds;
  }

  if (payload.components && payload.components.length > 0) {
    options.components = payload.components;
  }

  return options;
}

export function getSelectionModeDescription(mode: string): string {
  switch (mode) {
    case 'single':
      return 'One role only (cannot change once assigned)';
    case 'exclusive':
      return 'One at a time (selecting another removes previous)';
    case 'multiple':
      return 'Multiple allowed (toggle on/off)';
    default:
      return 'Unknown mode';
  }
}

export function getDisplayModeDescription(mode: string): string {
  switch (mode) {
    case 'embed-inside':
      return 'Embed with buttons (no overflow)';
    case 'embed-outside':
      return 'Embed + buttons below (overflow enabled)';
    case 'text-only':
      return 'Plain text (overflow enabled)';
    default:
      return 'Unknown mode';
  }
}

export function getInteractionModeDescription(mode: string): string {
  switch (mode) {
    case 'button':
      return 'Click buttons to assign roles';
    case 'reaction':
      return 'React with emojis to assign roles';
    default:
      return 'Unknown mode';
  }
}
