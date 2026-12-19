/**
 * Scheduled Messages - Design Panel
 *
 * Configure optional design elements: title, type, footer, prefix, format, color, image.
 */

import {
  ButtonStyle,
  ModalBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ActionRowBuilder,
  GatewayIntentBits,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, createContainer, createSeparator, createButton, createButtonRow, V2Colors } from '@internal/utils/panel/v2';

import { getGroup, updateGroupField } from '../utils/storage';
import { ScheduledGroup, MessageDesign, TextFormat, DesignText } from '../types/scheduled';
import { mentionNotice, postTexts, roleMentionable, roleNames } from '../utils/mentions';
import { mayMentionEveryone } from '../utils/rights';
import {
  DesignInput,
  DesignProblem,
  EDIT_ALL_LIMITS,
  FIELD_NAMES,
  applyDesignInput,
  buildEditAllModal,
  colorFieldValue,
  designProblems,
  formatColor,
  imageFieldValue,
} from '../utils/designForm';
import { Resolve } from '../utils/checks';
import { DESIGN_PANEL_ID, BTN, MODAL, DROPDOWN, DOT, PANEL_PERMISSIONS, STATUS_ICONS } from './constants';
import { btnId, dropdownId, footer, groupFor, groupGone, groupName, groupState, guildOf, inCode, isResponse, modalId, parseAction, resolverOf, said, serverOnly, shown, stateStyle } from './common';
import { textField } from './forms';

// Format labels for display
const FORMAT_LABELS: Record<TextFormat, string> = {
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strikethrough: 'Strikethrough',
  code: 'Code',
  codeblock: 'Code Block',
  spoiler: 'Spoiler',
  quote: 'Quote',
};

// Format emojis for dropdown
const FORMAT_EMOJIS: Record<TextFormat, string> = {
  bold: '🔷',
  italic: '🔶',
  underline: '➖',
  strikethrough: '❌',
  code: '💻',
  codeblock: '📄',
  spoiler: '👁️',
  quote: '💬',
};

export const MESSAGE_TYPES = [
  { type: 'message', button: BTN.TYPE_MESSAGE, label: 'Message', emoji: '💬', description: 'Sent as a regular text message' },
  { type: 'embed', button: BTN.TYPE_EMBED, label: 'Embed', emoji: '🖼️', description: 'Sent as an embed with a color and an image' },
] as const;

const WARNING = STATUS_ICONS.WARNING;

function colorLine(design: MessageDesign, problem: DesignProblem | undefined): string {
  const inForce = design.color === undefined ? 'the default' : formatColor(design.color);
  if (!problem) return `**Color** · ${design.color === undefined ? '_Default_' : inForce}`;
  return `**Color** · ${WARNING} \`${inCode(problem.typed, 40)}\`\n-# Not used: ${problem.reason}. In force: ${inForce}.`;
}

function imageLine(design: MessageDesign, problem: DesignProblem | undefined): string {
  const inForce = design.image ? `\`${inCode(design.image, 40)}\`` : 'none';
  if (!problem) return `**Image** · ${design.image ? `\`${inCode(design.image, 28)}\`` : '_None_'}`;
  return `**Image** · ${WARNING} \`${inCode(problem.typed, 40)}\`\n-# Not used: ${problem.reason}. In force: ${inForce}.`;
}

function textLine(label: string, value: string | undefined, resolve: Resolve, max: number, mention: string | null): string {
  const line = `**${label}** · ${value ? shown(resolve, value, max) : '_Empty_'}`;
  return mention ? `${line}\n-# ${STATUS_ICONS.INFO} ${said(mention, MENTION_MAX)}` : line;
}

const MENTION_MAX = 360;

/** Marks each design text the form sent as saved with Mention Everyone or not. */
function markMentions(design: MessageDesign, input: DesignInput, right: boolean): MessageDesign {
  const marks = { ...design.mentionRight };
  for (const part of DESIGN_TEXTS) {
    if (input[part] === undefined) continue;
    if (right) marks[part] = true;
    else delete marks[part];
  }
  const next = { ...design };
  if (Object.keys(marks).length > 0) next.mentionRight = marks;
  else delete next.mentionRight;
  return next;
}

const DESIGN_TEXTS: DesignText[] = ['title', 'prefix', 'footer'];

function editSection(content: string, id: string): SectionBuilder {
  return new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .setButtonAccessory(createButton(id, 'Edit', ButtonStyle.Secondary).setEmoji('✏️'));
}

export function buildDesignView(context: PanelContext, group: ScheduledGroup): PanelResponse {
  const resolve = resolverOf(context);
  const design = group.design || { messageType: 'message' };
  const isEmbed = design.messageType === 'embed';
  const problems = isEmbed ? designProblems(design) : [];
  const container = createContainer(problems.length > 0 ? V2Colors.warning : groupState(group).color);
  const id = (action: string) => btnId(DESIGN_PANEL_ID, action, group.id);

  const head = [`## ${STATUS_ICONS.DESIGN} Design ${DOT} ${groupName(group, resolve, 50)}`];
  if (problems.length > 0) {
    head.push(`${WARNING} ${problems.map(p => FIELD_NAMES[p.field]).join(' and ')} cannot be used as typed; the value in force is said on its line.`);
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(head.join('\n')));
  container.addSeparatorComponents(createSeparator());

  const chosen = MESSAGE_TYPES.find(t => t.type === design.messageType) ?? MESSAGE_TYPES[0];
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent('**Message Type**'));
  container.addActionRowComponents(createButtonRow(
    ...MESSAGE_TYPES.map(t =>
      createButton(id(t.button), t.label, stateStyle(t.type === chosen.type)).setEmoji(t.emoji)
    )
  ));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${chosen.description}`));

  const guild = guildOf(context);
  const texts = postTexts(design, null);
  const mention = (part: DesignText) => mentionNotice(texts, part, roleMentionable(guild), roleNames(guild));
  container.addSectionComponents(editSection(textLine('Title', design.title, resolve, 40, mention('title')), id(BTN.EDIT_TITLE)));
  container.addSectionComponents(editSection(textLine('Prefix', design.prefix, resolve, 25, mention('prefix')), id(BTN.EDIT_PREFIX)));
  container.addSectionComponents(editSection(textLine('Footer', design.footer, resolve, 40, mention('footer')), id(BTN.EDIT_FOOTER)));

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent('**Text Format**'));
  const allFormats: TextFormat[] = ['bold', 'italic', 'underline', 'strikethrough', 'code', 'codeblock', 'spoiler', 'quote'];
  const currentFormats = design.formats || [];
  container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(dropdownId(DESIGN_PANEL_ID, DROPDOWN.TEXT_FORMAT, group.id))
      .setPlaceholder('Select formatting options...')
      .setMinValues(0)
      .setMaxValues(allFormats.length)
      .addOptions(allFormats.map(fmt =>
        new StringSelectMenuOptionBuilder()
          .setLabel(FORMAT_LABELS[fmt])
          .setValue(fmt)
          .setEmoji(FORMAT_EMOJIS[fmt])
          .setDefault(currentFormats.includes(fmt))
      ))
  ));

  if (isEmbed) {
    container.addSeparatorComponents(createSeparator());
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent('-# **Embed-only options**'));
    container.addSectionComponents(editSection(colorLine(design, problems.find(p => p.field === 'color')), id(BTN.EDIT_COLOR)));
    container.addSectionComponents(editSection(imageLine(design, problems.find(p => p.field === 'image')), id(BTN.EDIT_IMAGE)));
  }

  container.addSeparatorComponents(createSeparator());
  container.addActionRowComponents(createButtonRow(
    createButton(id(BTN.EDIT_ALL), 'Edit All', ButtonStyle.Primary).setEmoji('✏️'),
    createButton(id(BTN.BACK), 'Back', ButtonStyle.Secondary),
  ));
  container.addTextDisplayComponents(footer(group));
  return createV2Response([container]);
}

type FormFields = { getTextInputValue(customId: string): string };

function typedValue(fields: FormFields, fieldId: string): string | undefined {
  try {
    return fields.getTextInputValue(fieldId);
  } catch {
    return undefined;
  }
}

const SINGLE_FIELD_FORMS: Record<string, keyof DesignInput> = {
  [MODAL.EDIT_TITLE]: 'title',
  [MODAL.EDIT_FOOTER]: 'footer',
  [MODAL.EDIT_PREFIX]: 'prefix',
  [MODAL.EDIT_COLOR]: 'color',
  [MODAL.EDIT_IMAGE]: 'image',
};

/** What a sent form changes; a form opened in Embed mode and sent after a switch to Message mode keeps its colour and image unread. */
export function readDesignForm(modal: string, fields: FormFields, design: MessageDesign): DesignInput | null {
  if (modal === MODAL.EDIT_ALL) {
    const keys: Array<keyof DesignInput> = design.messageType === 'embed'
      ? ['title', 'prefix', 'footer', 'color', 'image']
      : ['title', 'prefix', 'footer'];
    const input: DesignInput = {};
    for (const key of keys) {
      const typed = typedValue(fields, key);
      if (typed !== undefined) input[key] = typed;
    }
    return input;
  }
  const key = SINGLE_FIELD_FORMS[modal];
  if (!key) return null;
  if ((key === 'color' || key === 'image') && design.messageType !== 'embed') return null;
  const typed = typedValue(fields, key);
  return typed === undefined ? null : { [key]: typed };
}

const SINGLE_FORMS: Record<string, { modal: string; key: keyof DesignInput; title: string; label: string; help: string; style: TextInputStyle }> = {
  [BTN.EDIT_TITLE]: { modal: MODAL.EDIT_TITLE, key: 'title', title: 'Edit Message Title', label: 'Title', help: 'Before each message; leave it empty for no title.', style: TextInputStyle.Paragraph },
  [BTN.EDIT_PREFIX]: { modal: MODAL.EDIT_PREFIX, key: 'prefix', title: 'Edit Message Prefix', label: 'Prefix', help: 'Before the text, such as 📢 or "Tip: "; empty for none.', style: TextInputStyle.Short },
  [BTN.EDIT_FOOTER]: { modal: MODAL.EDIT_FOOTER, key: 'footer', title: 'Edit Message Footer', label: 'Footer', help: 'After each message; leave it empty for no footer.', style: TextInputStyle.Paragraph },
  [BTN.EDIT_COLOR]: { modal: MODAL.EDIT_COLOR, key: 'color', title: 'Edit Embed Color', label: 'Color (hex code)', help: 'Such as #FF5733; empty for the default.', style: TextInputStyle.Short },
  [BTN.EDIT_IMAGE]: { modal: MODAL.EDIT_IMAGE, key: 'image', title: 'Edit Embed Image', label: 'Image address', help: 'Shown at the bottom of the embed; empty for none.', style: TextInputStyle.Short },
};

function singleForm(group: ScheduledGroup, action: string): ModalBuilder | null {
  const form = SINGLE_FORMS[action];
  if (!form) return null;
  const design = group.design;
  const value = form.key === 'color' ? colorFieldValue(design) : form.key === 'image' ? imageFieldValue(design) : design?.[form.key] ?? '';
  return new ModalBuilder()
    .setCustomId(modalId(DESIGN_PANEL_ID, form.modal, group.id))
    .setTitle(form.title)
    .addLabelComponents(textField(form.key, form.label, form.help, value, { style: form.style, max: EDIT_ALL_LIMITS[form.key] }));
}

function saveDesign(group: ScheduledGroup, design: MessageDesign): PanelResponse | ScheduledGroup {
  return updateGroupField(group.guildId, group.id, 'design', design) ?? groupGone();
}

const designPanel: PanelOptions = {
  id: DESIGN_PANEL_ID,
  name: 'Design Settings',
  description: 'Configure message design elements',
  category: 'Chat',
  panelScope: 'guild',
  requiredIntents: [GatewayIntentBits.Guilds],
  requiredPermissions: PANEL_PERMISSIONS,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { buildListView } = await import('./list');
    return buildListView(context, 1);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(buttonId);
    const group = groupFor(context, args[0]);
    if (isResponse(group)) return group;
    const design = group.design || { messageType: 'message' };

    if (action === BTN.BACK) {
      const { buildEditorView } = await import('./editorView');
      return buildEditorView(context, group);
    }
    if (action === BTN.EDIT_ALL) {
      return { modal: buildEditAllModal(modalId(DESIGN_PANEL_ID, MODAL.EDIT_ALL, group.id), design) };
    }
    const form = singleForm(group, action);
    if (form) return { modal: form };

    const type = MESSAGE_TYPES.find(t => t.button === action);
    if (type) {
      const saved = saveDesign(group, { ...design, messageType: type.type });
      return isResponse(saved) ? saved : buildDesignView(context, saved);
    }
    return buildDesignView(context, group);
  },

  handleModal: async (context: PanelContext, modalIdText: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(modalIdText);
    const group = groupFor(context, args[0]);
    if (isResponse(group)) return group;
    const fields = (context.interaction as { fields?: FormFields } | null)?.fields;
    if (!fields) return buildDesignView(context, group);

    const mentionRight = await mayMentionEveryone(context, group);
    const fresh = getGroup(group.guildId, group.id);
    if (!fresh) return groupGone();
    const design = fresh.design || { messageType: 'message' };
    const input = readDesignForm(action, fields, design);
    if (!input) return buildDesignView(context, fresh);
    const marked = markMentions(applyDesignInput(design, input), input, mentionRight);
    const saved = saveDesign(fresh, marked);
    return isResponse(saved) ? saved : buildDesignView(context, saved);
  },

  handleDropdown: async (context: PanelContext, values: string[], dropdownIdText?: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(dropdownIdText);
    const group = groupFor(context, args[0]);
    if (isResponse(group)) return group;
    if (action === DROPDOWN.TEXT_FORMAT) {
      const formats = values.filter((v): v is TextFormat => v in FORMAT_LABELS);
      const saved = saveDesign(group, { ...(group.design || { messageType: 'message' }), formats: formats.length > 0 ? formats : undefined });
      return isResponse(saved) ? saved : buildDesignView(context, saved);
    }
    return buildDesignView(context, group);
  },
};

export default designPanel;
