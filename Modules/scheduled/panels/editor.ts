/**
 * Scheduled Messages - Editor Panel
 *
 * One group, named by the id of every press: a draft until Create, a live group after.
 */

import { GatewayIntentBits } from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';

import {
  getGroup,
  getMaxMessagesPerGroup,
  isDraft,
  toggleAutoPin,
  updateGroupField,
  updateGroupTyped,
  clearLastPinnedMessage,
} from '../utils/storage';
import { ScheduledGroup } from '../types/scheduled';
import { readName, draftBlockers } from '../utils/typed';
import { createRefusals } from '../utils/rights';
import { verifyAndUnpinMessage, sendNow } from '../manager/scheduler';
import { publishDraft, refreshSchedule, removeGroup } from '../manager/groups';
import { BTN, DROPDOWN, EDITOR_PANEL_ID, MODAL, PANEL_PERMISSIONS, STATUS_ICONS } from './constants';
import { formSelect, formValue, groupFor, groupGone, isResponse, otherNames, pageArg, parseAction, relative, resolverOf, serverOnly } from './common';
import { renameForm, sendNowForm } from './forms';
import { buildEditorView, sendNowOff } from './editorView';
import { buildListView, listPageOf, LIST_TEXT } from './list';

export const EDITOR_TEXT = {
  created: (next: number | null) => `✅ Created.${next ? ` The first send is ${relative(next)}.` : ''}`,
  notCreated: (reasons: string[]) => `${STATUS_ICONS.WARNING} Nothing was created: ${reasons.join(' ')}`,
  fixFirst: 'fix each line marked ⚠️ first.',
  sent: (position: number) => `✅ Sent message ${position}.`,
  notSent: (detail: string) => `${STATUS_ICONS.WARNING} Not sent: ${detail}`,
  nameKept: (reason: string) => `${STATUS_ICONS.WARNING} The name was not changed: ${reason} What you typed is kept; Rename opens with it.`,
};

async function unpinTracked(context: PanelContext, group: ScheduledGroup, channelId?: string): Promise<void> {
  const unpinChannelId = channelId || group.lastPinnedChannelId || group.channelId;
  if (!group.lastPinnedMessageId || !unpinChannelId) return;
  const result = await verifyAndUnpinMessage(context.client, unpinChannelId, group.lastPinnedMessageId, group.name);
  if (result !== 'failed') clearLastPinnedMessage(group.guildId, group.id);
}

async function create(context: PanelContext, group: ScheduledGroup): Promise<PanelResponse> {
  if (!isDraft(group)) return buildEditorView(context, group);
  const blockers = draftBlockers(group, otherNames(group.guildId, group.id), getMaxMessagesPerGroup(group.guildId), resolverOf(context));
  if (blockers.length > 0) return buildEditorView(context, group, { notice: EDITOR_TEXT.notCreated([EDITOR_TEXT.fixFirst]) });

  const refusals = await createRefusals(context, group);
  const fresh = getGroup(group.guildId, group.id);
  if (!fresh) return groupGone();
  if (refusals.length > 0) return buildEditorView(context, fresh, { notice: EDITOR_TEXT.notCreated(refusals) });

  const published = publishDraft(context.client, group.guildId, group.id);
  if (!published.ok) {
    const current = getGroup(group.guildId, group.id);
    return current ? buildEditorView(context, current, { notice: EDITOR_TEXT.notCreated(published.problems) }) : groupGone();
  }
  return buildEditorView(context, published.group, { notice: EDITOR_TEXT.created(published.group.nextSendAt) });
}

async function changeChannel(context: PanelContext, group: ScheduledGroup, channelId: string): Promise<PanelResponse> {
  if (!isDraft(group) && group.channelId && group.channelId !== channelId && group.autoPin) {
    await unpinTracked(context, group);
  }
  const updated = updateGroupField(group.guildId, group.id, 'channelId', channelId);
  return updated ? buildEditorView(context, updated) : groupGone();
}

async function openPanel(context: PanelContext, group: ScheduledGroup, which: string): Promise<PanelResponse> {
  if (which === BTN.EDIT_SCHEDULE) return (await import('./schedule')).buildScheduleView(context, group);
  if (which === BTN.EDIT_MESSAGES) return (await import('./messagesView')).buildMessagesView(context, group, { page: 1, view: 'd' });
  return (await import('./design')).buildDesignView(context, group);
}

const editorPanel: PanelOptions = {
  id: EDITOR_PANEL_ID,
  name: 'Edit Scheduled Group',
  description: 'Configure a scheduled message group',
  category: 'Chat',
  panelScope: 'guild',
  requiredIntents: [GatewayIntentBits.Guilds],
  requiredPermissions: PANEL_PERMISSIONS,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    return buildListView(context, 1);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(buttonId);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const group = found;
    const guildId = context.guildId;

    switch (action) {
      case BTN.BACK:
        return buildListView(context, listPageOf(guildId, group.id));
      case BTN.EDIT_NAME:
        return { modal: renameForm(group, otherNames(guildId, group.id)) };
      case BTN.SEND_NOW: {
        const off = sendNowOff(group);
        if (off) return buildEditorView(context, group, { notice: EDITOR_TEXT.notSent(`${off.charAt(0).toUpperCase()}${off.slice(1)}.`) });
        return { modal: sendNowForm(group) };
      }
      case BTN.EDIT_SCHEDULE:
      case BTN.EDIT_MESSAGES:
      case BTN.EDIT_DESIGN:
        return openPanel(context, group, action);
      case BTN.CHANNEL_PAGE:
        return buildEditorView(context, group, { channelPage: pageArg(args[1]) });
      case BTN.DELETE:
        return buildEditorView(context, group, { confirmDelete: true });
      case BTN.CANCEL_DELETE:
        return buildEditorView(context, group);
      case BTN.CONFIRM_DELETE: {
        await unpinTracked(context, group);
        const page = listPageOf(guildId, group.id);
        removeGroup(guildId, group.id);
        return buildListView(context, page, `✅ ${LIST_TEXT.deleted}`);
      }
      case BTN.CREATE:
        return create(context, group);
      case BTN.TOGGLE:
        updateGroupField(guildId, group.id, 'enabled', !group.enabled);
        refreshSchedule(context.client, guildId, group.id);
        break;
      case BTN.TOGGLE_PIN: {
        if (!isDraft(group) && group.autoPin) await unpinTracked(context, group);
        toggleAutoPin(guildId, group.id);
        break;
      }
    }
    const fresh = getGroup(guildId, group.id);
    return fresh ? buildEditorView(context, fresh) : groupGone();
  },

  handleModal: async (context: PanelContext, modalId: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(modalId);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const group = found;
    const guildId = context.guildId;

    if (action === MODAL.GROUP_NAME) {
      const typed = formValue(context, 'name');
      if (typed === undefined) return buildEditorView(context, group);
      const read = readName(typed, otherNames(guildId, group.id));
      const updated = read.ok
        ? updateGroupTyped(guildId, group.id, { name: read.value }, { name: null })
        : updateGroupTyped(guildId, group.id, {}, { name: typed });
      if (!updated) return groupGone();
      return buildEditorView(context, updated, { notice: read.ok || isDraft(updated) ? undefined : EDITOR_TEXT.nameKept(read.reason) });
    }

    if (action === MODAL.SEND_NOW) {
      const skip = formSelect(context, 'skip_option')[0] === 'skip';
      const result = await sendNow(context.client, guildId, group.id, skip);
      const after = getGroup(guildId, group.id);
      if (!after) return groupGone();
      const noticeText = result.sent
        ? EDITOR_TEXT.sent(after.messages.findIndex(m => m.id === result.messageId) + 1)
        : EDITOR_TEXT.notSent(result.detail);
      return buildEditorView(context, after, { notice: noticeText });
    }

    return buildEditorView(context, group);
  },

  handleDropdown: async (context: PanelContext, values: string[], dropdownIdText?: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(dropdownIdText);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;

    if ((action === DROPDOWN.CHANNEL_SELECT || action === DROPDOWN.CHANNEL_MENU) && values[0]) {
      return changeChannel(context, found, values[0]);
    }
    return buildEditorView(context, found, { channelPage: pageArg(args[1]) });
  },
};

export default editorPanel;
