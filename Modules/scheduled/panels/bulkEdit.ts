/**
 * Scheduled Messages - Bulk Edit Panel
 *
 * A group's messages as one JSON list, saved through replaceMessages so each message keeps its history.
 * A list that cannot be saved is kept with the group as typed; Back returns to where the panel was opened.
 */

import { ButtonStyle, GatewayIntentBits, LabelBuilder, ModalBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, createContainer, createSeparator, createButton, createButtonRow, V2Colors } from '@internal/utils/panel/v2';
import { buildJsonUploadModal, handleJsonDownload, handleJsonUpload, validateAndSanitizeJson } from '@internal/utils/json';

import { getGroup, getMaxMessagesPerGroup, replaceMessages, updateGroupTyped } from '../utils/storage';
import { ScheduledGroup } from '../types/scheduled';
import { messagesVersion } from '../utils/checks';
import { bulkReason } from '../utils/typed';
import { mayMentionEveryone } from '../utils/rights';
import { BTN, BULK_EDIT_PANEL_ID, DOT, MODAL, PANEL_PERMISSIONS, STATUS_ICONS } from './constants';
import { btnId, footer, formValue, groupFor, groupGone, groupName, isResponse, modalId, pageArg, parseAction, resolverOf, said, serverOnly } from './common';
import { viewArg } from './messagesView';

/** Where Bulk Edit was opened: 'l' for the list, 'm<page><view>' for the Messages panel. */
export type BulkSource = string;

const FORM_MAX = 4000;
const SHOWN_MAX = 1200;
const REASON_LINES = 5;
const REASON_MAX = 150;
const NOTICE_MAX = 400;

export const BULK_TEXT = {
  example: [{ content: 'First scheduled message' }, { content: 'Second scheduled message', image: 'https://example.com/picture.png' }],
  saved: (count: number) => `✅ Saved: \`${count}\` message${count === 1 ? '' : 's'}.`,
  notSaved: `${STATUS_ICONS.WARNING} Nothing was saved.`,
  uploadRefused: (reason: string) => `${STATUS_ICONS.WARNING} The upload was not saved and nothing changed: ${reason}`,
  uploadChanged: 'the messages changed after this panel showed them or gave the download (a send or another admin). Download the list again, make your changes in that file and upload it.',
  tooLong: 'Edit is off: the list is too long for the form; use Download and Upload.',
};

function listOf(group: ScheduledGroup): Array<Record<string, unknown>> {
  return group.messages.map(m => ({ id: m.id, content: m.content, image: m.image ?? '', sentCount: m.sentCount }));
}

function codeBlock(text: string, max: number): string {
  const cut = text.length > max ? `${text.slice(0, max)}\n... (cut here; ${text.length} characters in all)` : text;
  return `\`\`\`json\n${cut.replace(/```/g, "'''")}\n\`\`\``;
}

/** Reasons one per line, as many as fit, and how many more there are. */
export function reasonLines(reasons: string[], prefix: string): string {
  const lines = reasons.slice(0, REASON_LINES).map(line => `${prefix}${said(line, REASON_MAX)}`);
  if (reasons.length > REASON_LINES) lines.push(`${prefix}... and ${reasons.length - REASON_LINES} more.`);
  return lines.join('\n');
}

/**
 * uploadVersion is the messagesVersion an Upload from this panel is checked against: the list as the panel shows
 * it and as Download gives it. After a refused upload it stays the old one, so only a new Download clears it.
 */
export function buildBulkView(context: PanelContext, group: ScheduledGroup, source: BulkSource, noticeText?: string, uploadVersion?: string): PanelResponse {
  const kept = group.invalid?.bulk;
  const current = JSON.stringify(listOf(group), null, 2);
  const editable = (kept ?? current).length <= FORM_MAX;
  const container = createContainer(kept !== undefined ? V2Colors.warning : V2Colors.primary);
  const id = (action: string) => btnId(BULK_EDIT_PANEL_ID, action, group.id, source);
  const count = group.messages.length;

  // The kept text's block carries the panel's one warning sign, so a notice drawn beside it drops its own
  const shownNotice = noticeText && kept !== undefined ? noticeText.replace(new RegExp(`^${STATUS_ICONS.WARNING}\\s*`), '') : noticeText;
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `## ${STATUS_ICONS.BULK} Bulk Edit ${DOT} ${groupName(group, resolverOf(context), 50)}\n-# \`${count}\` message${count === 1 ? '' : 's'}${shownNotice ? `\n${said(shownNotice, NOTICE_MAX)}` : ''}`
  ));
  container.addSeparatorComponents(createSeparator());

  if (kept !== undefined) {
    const [first, ...more] = bulkReason(group, kept, getMaxMessagesPerGroup(group.guildId), resolverOf(context)).split('\n');
    const moreLines = more.length > 0 ? `\n${reasonLines(more, '-# ')}` : '';
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `${STATUS_ICONS.WARNING} **Not saved:** ${said(first, REASON_MAX)}${moreLines}\n${codeBlock(kept, SHOWN_MAX)}\n-# Edit opens with this text; Discard drops it.`
    ));
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(count > 0
      ? `**Current list:**\n${codeBlock(current, SHOWN_MAX)}`
      : `**No messages yet.** The form opens with an empty list. An example, not saved:\n${codeBlock(JSON.stringify(BULK_TEXT.example, null, 2), SHOWN_MAX)}`
    ));
  }
  container.addSeparatorComponents(createSeparator());

  const off = [!editable ? BULK_TEXT.tooLong : '', count === 0 ? 'Download is off: there is no message.' : ''].filter(Boolean);
  if (off.length > 0) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(off.map(line => `-# ${line}`).join('\n')));
  const tools = [
    createButton(id(BTN.BULK_FORM), 'Edit', ButtonStyle.Primary).setEmoji('✏️').setDisabled(!editable),
    createButton(btnId(BULK_EDIT_PANEL_ID, BTN.BULK_UPLOAD, group.id, source, uploadVersion ?? messagesVersion(group)), 'Upload', ButtonStyle.Secondary),
    createButton(id(BTN.BULK_DOWNLOAD), 'Download', ButtonStyle.Secondary).setDisabled(count === 0),
  ];
  if (kept !== undefined) tools.push(createButton(id(BTN.BULK_DISCARD), 'Discard', ButtonStyle.Danger));
  tools.push(createButton(id(BTN.BACK), 'Back', ButtonStyle.Secondary));
  container.addActionRowComponents(createButtonRow(...tools));
  container.addTextDisplayComponents(footer(group));
  return createV2Response([container]);
}

/** A kept text opens with the version of the list it was typed over, so it cannot be saved over a list that changed since. */
function editForm(group: ScheduledGroup, source: BulkSource): ModalBuilder {
  const kept = group.invalid?.bulk;
  const value = kept ?? JSON.stringify(listOf(group), null, 2);
  const version = (kept !== undefined ? group.invalid?.bulkVersion : undefined) ?? messagesVersion(group);
  const input = new TextInputBuilder()
    .setCustomId('data_json')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('[ { "content": "First message" } ]')
    .setRequired(true)
    .setMaxLength(FORM_MAX)
    .setValue(value.slice(0, FORM_MAX));
  return new ModalBuilder()
    .setCustomId(modalId(BULK_EDIT_PANEL_ID, MODAL.BULK_JSON, group.id, source, version))
    .setTitle('Bulk Edit Messages')
    .addLabelComponents(new LabelBuilder()
      .setLabel('Messages (JSON list)')
      .setTextInputComponent(input));
}

async function back(context: PanelContext, group: ScheduledGroup, source: BulkSource): Promise<PanelResponse> {
  if (source.startsWith('m')) {
    const { buildMessagesView } = await import('./messagesView');
    const match = /^m(\d+)([dc])$/.exec(source);
    return buildMessagesView(context, group, { page: pageArg(match?.[1]), view: viewArg(match?.[2]) });
  }
  const { buildListView, listPageOf } = await import('./list');
  return buildListView(context, listPageOf(group.guildId, group.id));
}

function redraw(context: PanelContext, groupId: string, source: BulkSource, noticeText?: string, uploadVersion?: string): PanelResponse {
  const fresh = getGroup(context.guildId!, groupId);
  return fresh ? buildBulkView(context, fresh, source, noticeText, uploadVersion) : groupGone();
}

const bulkEditPanel: PanelOptions = {
  id: BULK_EDIT_PANEL_ID,
  name: 'Bulk Edit',
  description: 'Edit messages in bulk',
  category: 'Chat',
  panelScope: 'guild',
  requiredIntents: [GatewayIntentBits.Guilds],
  requiredPermissions: PANEL_PERMISSIONS,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { buildListView } = await import('./list');
    return buildListView(context, 1);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse | null> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(buttonId);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const source = args[1] ?? 'l';

    switch (action) {
      case BTN.BACK:
        return back(context, found, source);
      case BTN.BULK_FORM:
        return { modal: editForm(found, source) };
      case BTN.BULK_UPLOAD:
        return {
          modal: buildJsonUploadModal({
            customIdPrefix: `panel_${BULK_EDIT_PANEL_ID}_modal`,
            actionSuffix: [MODAL.BULK_FILE, found.id, source, args[2] || messagesVersion(found)].join(':'),
            title: 'Upload Messages',
            description: 'A .json file with one list of messages, as Download gives it',
          }),
        };
      case BTN.BULK_DOWNLOAD: {
        const failed = await handleJsonDownload(context, listOf(found), { filename: `messages-${found.id}.json`, description: 'Scheduled messages' });
        return failed ?? buildBulkView(context, found, source);
      }
      case BTN.BULK_DISCARD:
        updateGroupTyped(context.guildId, found.id, {}, { bulk: null, bulkVersion: null });
        return redraw(context, found.id, source);
    }
    return buildBulkView(context, found, source);
  },

  handleModal: async (context: PanelContext, modalIdText: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(modalIdText);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const guildId = context.guildId;
    const source = args[1] ?? 'l';
    const expectedVersion = args[2];
    const resolve = resolverOf(context);

    if (action === MODAL.BULK_JSON) {
      const text = formValue(context, 'data_json') ?? '';
      const parsed = validateAndSanitizeJson(text, { requiredType: 'array' });
      const mentionRight = parsed.valid ? await mayMentionEveryone(context, found) : false;
      const result = parsed.valid ? replaceMessages(guildId, found.id, parsed.data, { expectedVersion, resolve, mentionRight }) : null;
      if (result?.ok) {
        updateGroupTyped(guildId, found.id, {}, { bulk: null, bulkVersion: null });
        return redraw(context, found.id, source, BULK_TEXT.saved(result.group.messages.length));
      }
      updateGroupTyped(guildId, found.id, {}, { bulk: text, bulkVersion: expectedVersion ?? null });
      return redraw(context, found.id, source, BULK_TEXT.notSaved);
    }

    if (action === MODAL.BULK_FILE) {
      const upload = await handleJsonUpload(context, 'json_file', { requiredType: 'array' });
      if (!upload.success) return redraw(context, found.id, source, BULK_TEXT.uploadRefused(upload.error), expectedVersion);
      const result = replaceMessages(guildId, found.id, upload.data, { expectedVersion, resolve, mentionRight: await mayMentionEveryone(context, found) });
      if (!result.ok && result.changed) return redraw(context, found.id, source, BULK_TEXT.uploadRefused(BULK_TEXT.uploadChanged), expectedVersion);
      if (!result.ok) {
        const more = result.problems.length > 2 ? ` ... and ${result.problems.length - 2} more.` : '';
        const shown = result.problems.slice(0, 2).map(problem => said(problem, 150)).join(' ');
        return redraw(context, found.id, source, BULK_TEXT.uploadRefused(`${shown}${more}`), expectedVersion);
      }
      updateGroupTyped(guildId, found.id, {}, { bulk: null, bulkVersion: null });
      return redraw(context, found.id, source, BULK_TEXT.saved(result.group.messages.length));
    }

    return buildBulkView(context, found, source);
  },
};

export default bulkEditPanel;
