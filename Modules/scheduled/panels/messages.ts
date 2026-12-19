/**
 * Scheduled Messages - Messages Panel
 *
 * Every press names its group, its message, its page and its view, so two panels, two admins or a restart
 * never act on another message than the one the button shows.
 */

import { GatewayIntentBits } from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';

import {
  addMessage,
  deleteMessage,
  getGroup,
  getMaxMessagesPerGroup,
  resetAllCounters,
  setMessageQueueStatus,
  updateGroupTyped,
  updateMessage,
  updateMessageImage,
  updateMessageSentCount,
  updateMessageTyped,
} from '../utils/storage';
import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import { checkMessage, Resolve } from '../utils/checks';
import { readImage, readSentCount } from '../utils/typed';
import { mayMentionEveryone } from '../utils/rights';
import { BTN, MESSAGES_PANEL_ID, MODAL, PANEL_PERMISSIONS, STATUS_ICONS } from './constants';
import { GONE_TEXT, formSelect, formValue, groupFor, groupGone, isResponse, pageArg, parseAction, resolverOf, serverOnly } from './common';
import { addMessageForm, editMessageForm } from './forms';
import { MessagesPlace, buildMessagesView, viewArg } from './messagesView';

export const MESSAGES_TEXT = {
  gone: `${STATUS_ICONS.WARNING} ${GONE_TEXT.message}`,
  goneKept: `${STATUS_ICONS.WARNING} ${GONE_TEXT.message} Your text is kept as a new message: Add Message opens with it.`,
  notAdded: (reason: string) => `${STATUS_ICONS.WARNING} Not added: ${reason} What you typed is kept; Add Message opens with it.`,
  full: (count: number, max: number) => `${STATUS_ICONS.WARNING} Add Message is off: the group has \`${count}\` messages; this server allows \`${max}\`.`,
  deleted: (position: number) => `✅ Message ${position} deleted.`,
  keptEdit: (position: number) => `${STATUS_ICONS.WARNING} Message ${position}: a value could not be used and is kept as typed, marked below; Edit opens with it.`,
};

type QueueMode = 'none' | 'force' | 'queue';

/** Stores what Edit Message sent that can be used, keeps the rest as typed; returns whether something was kept. */
async function applyEdit(context: PanelContext, group: ScheduledGroup, message: ScheduledMessage, content: string, resolve: Resolve): Promise<boolean> {
  const guildId = group.guildId;
  const imageTyped = formValue(context, 'image');
  const countTyped = formValue(context, 'sent_count');

  const imageRead = imageTyped === undefined ? null : readImage(imageTyped);
  const image = imageRead?.ok ? imageRead.value : message.image;
  const contentFits = !checkMessage(group.design, { content, image }, resolve).problem;
  const imageChanged = (image || undefined) !== (message.image || undefined);

  const write = contentFits
    ? updateMessage(guildId, group.id, message.id, content, image, resolve, await mayMentionEveryone(context, group))
    : null;
  if (imageChanged && !write?.ok) updateMessageImage(guildId, group.id, message.id, image);

  let countKept: string | null = null;
  if (countTyped !== undefined && countTyped.trim() !== '') {
    const read = readSentCount(countTyped);
    if (read.ok && read.value !== message.sentCount) updateMessageSentCount(guildId, group.id, message.id, read.value);
    if (!read.ok) countKept = countTyped;
  }

  const mode = formSelect(context, 'queue_mode')[0] as QueueMode | undefined;
  if (mode === 'none' || mode === 'force' || mode === 'queue') setMessageQueueStatus(guildId, group.id, message.id, mode);

  const kept = {
    content: contentFits && write?.ok !== false ? null : content,
    image: imageRead && !imageRead.ok ? imageTyped! : null,
    sentCount: countKept,
  };
  updateMessageTyped(guildId, group.id, message.id, kept);
  return kept.content !== null || kept.image !== null || kept.sentCount !== null;
}

function placeOf(args: string[], at: number): MessagesPlace {
  return { page: pageArg(args[at]), view: viewArg(args[at + 1]) };
}

function redraw(context: PanelContext, groupId: string, place: MessagesPlace, notice?: string): PanelResponse {
  const fresh = getGroup(context.guildId!, groupId);
  return fresh ? buildMessagesView(context, fresh, place, { notice }) : groupGone();
}

const messagesPanel: PanelOptions = {
  id: MESSAGES_PANEL_ID,
  name: 'Edit Messages',
  description: 'Manage messages in a scheduled group',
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
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const group = found;
    const place = placeOf(args, 1);

    switch (action) {
      case BTN.BACK: {
        const { buildEditorView } = await import('./editorView');
        return buildEditorView(context, group);
      }
      case BTN.TOGGLE_VIEW:
      case BTN.MSG_PAGE:
      case BTN.CANCEL_RESET:
        return buildMessagesView(context, group, place);
      case BTN.RESET_COUNTERS:
        return buildMessagesView(context, group, place, { confirmReset: true });
      case BTN.CONFIRM_RESET:
        resetAllCounters(context.guildId, group.id);
        return redraw(context, group.id, place);
      case BTN.DISCARD_NEW:
        updateGroupTyped(context.guildId, group.id, {}, { newContent: null, newImage: null });
        return redraw(context, group.id, place);
      case BTN.ADD_MSG: {
        const max = getMaxMessagesPerGroup(context.guildId);
        if (group.messages.length >= max) return buildMessagesView(context, group, place, { notice: MESSAGES_TEXT.full(group.messages.length, max) });
        return { modal: addMessageForm(group, place.page, place.view, max) };
      }
      case BTN.EDIT_MSG: {
        const editPlace = placeOf(args, 2);
        const index = group.messages.findIndex(m => m.id === args[1]);
        if (index === -1) return buildMessagesView(context, group, editPlace, { notice: MESSAGES_TEXT.gone });
        return { modal: editMessageForm(group, group.messages[index], index, editPlace.page, editPlace.view) };
      }
      case BTN.BULK_EDIT: {
        const { buildBulkView } = await import('./bulkEdit');
        return buildBulkView(context, group, `m${place.page}${place.view}`);
      }
    }
    return buildMessagesView(context, group, place);
  },

  handleModal: async (context: PanelContext, modalIdText: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(modalIdText);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const group = found;
    const guildId = context.guildId;
    const resolve = resolverOf(context);

    if (action === MODAL.ADD_MESSAGE) {
      const place = placeOf(args, 1);
      const content = (formValue(context, 'content') ?? '').trim();
      const image = (formValue(context, 'image') ?? '').trim();
      if (!content && !image) {
        updateGroupTyped(guildId, group.id, {}, { newContent: null, newImage: null });
        return redraw(context, group.id, place);
      }
      const write = addMessage(guildId, group.id, content, image || undefined, resolve, await mayMentionEveryone(context, group));
      if (write.ok) {
        updateGroupTyped(guildId, group.id, {}, { newContent: null, newImage: null });
        return redraw(context, group.id, place);
      }
      updateGroupTyped(guildId, group.id, {}, { newContent: content, newImage: image || null });
      return redraw(context, group.id, place, MESSAGES_TEXT.notAdded(write.reason));
    }

    if (action === MODAL.EDIT_MESSAGE) {
      const place = placeOf(args, 2);
      const content = (formValue(context, 'content') ?? '').trim();
      const index = group.messages.findIndex(m => m.id === args[1]);
      if (index === -1) {
        if (!content) return buildMessagesView(context, group, place, { notice: MESSAGES_TEXT.gone });
        const image = (formValue(context, 'image') ?? '').trim();
        updateGroupTyped(guildId, group.id, {}, { newContent: content, newImage: image || null });
        return redraw(context, group.id, place, MESSAGES_TEXT.goneKept);
      }
      if (!content) {
        deleteMessage(guildId, group.id, args[1]);
        return redraw(context, group.id, place, MESSAGES_TEXT.deleted(index + 1));
      }
      const kept = await applyEdit(context, group, group.messages[index], content, resolve);
      return redraw(context, group.id, place, kept ? MESSAGES_TEXT.keptEdit(index + 1) : undefined);
    }

    return buildMessagesView(context, group, placeOf(args, 1));
  },
};

export default messagesPanel;
