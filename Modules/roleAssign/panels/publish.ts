import { randomUUID } from 'crypto';
import { Guild, Message, MessageEditOptions, MessageFlags, PermissionFlagsBits, PermissionsBitField, TextChannel } from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { closePanelWithSuccess } from '@internal/utils/panel/panelResponseUtils';
import { PendingRoleAssignment, RoleAssignmentGroup } from '../types/roleAssign';
import { addGroup, getGroup, removeGroup } from '../manager/data';
import { buildGroupMessages, GroupMessagePayload, toMessageCreateOptions } from '../utils/messageBuilder';
import { registerReactionHandlersForGroup, unregisterReactionHandlersForGroup } from '../handlers/registry';
import { deleteDraftsOfGroup, deletePendingAssignment, getPendingAssignment, keepAsChangeDraft, sameAsGroup } from '../state';
import { codeSafe, rolesForPosting } from '../utils/problems';
import { buildCreatePanelResponse, checkFor } from './createView';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export const PUBLISH_TEXT = {
  changedMeanwhile: 'Nothing was saved: the published message was changed after this draft was made.',
  keptChanges: ' The draft was changed while this was being sent to Discord: those changes were not posted, and they are kept as unsaved changes of this role assignment.',
  problems: (editing: boolean) => `${editing ? 'Nothing was saved' : 'Nothing was published'}: fix the problems marked ⚠️ first.`,
  noChannel: (reason: string) => `Nothing was published: I could not open the channel (${reason}).`,
  notSendable: 'Nothing was published: this channel does not take messages.',
  missingRights: (channelId: string, rights: string[]) => `Nothing was published: I may not post in <#${channelId}> (missing ${rights.join(', ')}).`,
  buildFailed: (editing: boolean, reason: string) => `${editing ? 'Nothing was saved' : 'Nothing was published'}: the message could not be built (${reason}).`,
  refused: (step: number, total: number, reason: string) => `Nothing was published: Discord refused message ${step} of ${total} (${reason}).`,
  saveFailed: (reason: string) => `Nothing was published: the role assignment could not be saved (${reason}).`,
  takenBack: (count: number) => ` ${plural(count, 'message already posted was', 'messages already posted were')} taken back.`,
  notTakenBack: (count: number) => ` ${plural(count, 'posted message', 'posted messages')} could not be taken back: delete ${count === 1 ? 'it' : 'them'} in the channel by hand.`,
  published: 'Role assignment published.',
  oldNotRemoved: (count: number) => `Role assignment published. ${plural(count, 'old message', 'old messages')} could not be deleted: delete ${count === 1 ? 'it' : 'them'} by hand.`,
  originalGone: 'Nothing was saved: the published role assignment is no longer stored. Use Save & Replace to post it again.',
  oldChannel: (reason: string) => `Nothing was saved: I could not open the channel of the published messages (${reason}).`,
  editFailed: (what: string, step: number, total: number, reason: string) => `Nothing was saved: ${what} message ${step} of ${total} failed (${reason}).`,
  editNotStored: (reason: string) => `Nothing was saved: the changes could not be stored (${reason}).`,
  changedBack: (count: number) => ` ${plural(count, 'message that was already changed was', 'messages that were already changed were')} changed back.`,
  notChangedBack: (count: number) => ` ${plural(count, 'message', 'messages')} could not be changed back and ${count === 1 ? 'shows' : 'show'} the new roles; press Save + Edit again.`,
  newTakenBack: (count: number) => ` ${plural(count, 'new message was', 'new messages were')} taken back.`,
  saved: 'Role assignment updated.',
  extraNotRemoved: (count: number) => `Role assignment updated. ${plural(count, 'message that is no longer needed', 'messages that are no longer needed')} could not be deleted: delete ${count === 1 ? 'it' : 'them'} by hand.`,
};

function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return codeSafe(text.replace(/\s+/g, ' ').trim()).slice(0, 300) || 'no reason given';
}

async function failWithPanel(context: PanelContext, pending: PendingRoleAssignment, notice: string): Promise<PanelResponse> {
  const current = getPendingAssignment(context.guildId!, pending.id) ?? pending;
  return buildCreatePanelResponse(context, current, 0, notice);
}

function neededRights(pending: PendingRoleAssignment): Array<[bigint, string]> {
  const rights: Array<[bigint, string]> = [
    [PermissionFlagsBits.ViewChannel, 'View Channel'],
    [PermissionFlagsBits.SendMessages, 'Send Messages'],
  ];
  if ((pending.displayMode || 'embed-inside') === 'embed-outside') rights.push([PermissionFlagsBits.EmbedLinks, 'Embed Links']);
  if (pending.interactionMode === 'reaction') {
    rights.push([PermissionFlagsBits.AddReactions, 'Add Reactions'], [PermissionFlagsBits.ReadMessageHistory, 'Read Message History']);
  }
  return rights;
}

function missingRights(channel: TextChannel, guild: Guild | null, pending: PendingRoleAssignment): string[] {
  const me = guild?.members.me;
  if (!me || typeof (channel as any).permissionsFor !== 'function') return [];
  const permissions = channel.permissionsFor(me) as PermissionsBitField | null;
  if (!permissions) return [];
  return neededRights(pending).filter(([flag]) => !permissions.has(flag)).map(([, name]) => name);
}

async function addReactions(message: Message, payload: GroupMessagePayload): Promise<void> {
  for (const role of payload.roleSubset) {
    if (role.emoji) await message.react(role.emoji);
  }
}

async function takeBack(messages: Message[]): Promise<{ removed: number; left: number }> {
  let removed = 0;
  for (const message of messages) {
    try {
      await message.delete();
      removed++;
    } catch (error) {
      console.error('[RoleAssign] Could not take back a posted message:', error);
    }
  }
  return { removed, left: messages.length - removed };
}

function takeBackText(result: { removed: number; left: number }): string {
  return (result.removed > 0 ? PUBLISH_TEXT.takenBack(result.removed) : '') + (result.left > 0 ? PUBLISH_TEXT.notTakenBack(result.left) : '');
}

async function resolveChannel(context: PanelContext): Promise<TextChannel | string> {
  const { client, interaction, channelId } = context;
  if (channelId) {
    try {
      const fetched = await client.channels.fetch(channelId);
      return fetched && 'send' in fetched ? (fetched as TextChannel) : PUBLISH_TEXT.notSendable;
    } catch (error) {
      return PUBLISH_TEXT.noChannel(reasonOf(error));
    }
  }
  const channel = interaction && 'channel' in interaction ? (interaction as any).channel : null;
  return channel && 'send' in channel ? (channel as TextChannel) : PUBLISH_TEXT.notSendable;
}

function groupFrom(id: string, pending: PendingRoleAssignment, guildId: string, channelId: string, messageIds: string[], roles: RoleAssignmentGroup['roles']): RoleAssignmentGroup {
  return {
    id,
    guildId,
    channelId,
    messageIds,
    creatorId: pending.creatorId,
    displayMode: pending.displayMode || 'embed-inside',
    interactionMode: pending.interactionMode || 'button',
    selectionMode: pending.selectionMode || 'multiple',
    reactionPersist: pending.reactionPersist,
    embedTitle: pending.embedTitle,
    embedDescription: pending.embedDescription,
    embedColor: pending.embedColor,
    embedThumbnail: pending.embedThumbnail,
    embedFooter: pending.embedFooter,
    textContent: pending.textContent,
    roles,
    createdAt: pending.createdAt,
    updatedAt: Date.now(),
  };
}

async function deleteGroupMessages(context: PanelContext, group: RoleAssignmentGroup): Promise<number> {
  let failed = 0;
  for (const messageId of group.messageIds) {
    try {
      const channel = await context.client.channels.fetch(group.channelId);
      if (!channel || !('messages' in channel)) throw new Error('channel not readable');
      const message = await (channel as TextChannel).messages.fetch(messageId);
      await message.delete();
    } catch (error) {
      if ((error as { code?: number })?.code !== 10008) failed++;
    }
  }
  return failed;
}

/**
 * After a publish or a save: removes the draft and every other change draft of the replaced group. When the stored draft
 * no longer holds what was read before posting, its content is kept as the change draft of the group just stored.
 */
function settleDraft(guildId: string, read: PendingRoleAssignment, group: RoleAssignmentGroup, replacedGroupId?: string): boolean {
  const stored = getPendingAssignment(guildId, read.id);
  deletePendingAssignment(guildId, read.id);
  if (replacedGroupId) deleteDraftsOfGroup(guildId, replacedGroupId);
  if (!stored || JSON.stringify(stored) === JSON.stringify(read) || sameAsGroup(stored, group)) return false;
  keepAsChangeDraft(guildId, stored, group);
  return true;
}

/** Publish, and Save & Replace when editing: post every message, then store; any failure takes the posted ones back. */
export async function handlePublishAction(context: PanelContext, pendingId: string): Promise<PanelResponse | null> {
  const guildId = context.guildId!;
  const pending = getPendingAssignment(guildId, pendingId);
  if (!pending) return null;

  const { check, guild, stale } = await checkFor(context, pending);
  if (stale) return failWithPanel(context, pending, PUBLISH_TEXT.changedMeanwhile);
  if (!check.ready) return failWithPanel(context, pending, PUBLISH_TEXT.problems(false));
  const groupId = getGroup(pending.id, guildId) ? randomUUID() : pending.id;

  const channel = await resolveChannel(context);
  if (typeof channel === 'string') return failWithPanel(context, pending, channel);
  const missing = missingRights(channel, guild, pending);
  if (missing.length > 0) return failWithPanel(context, pending, PUBLISH_TEXT.missingRights(channel.id, missing));

  const roles = rolesForPosting(pending, check);
  let messages: GroupMessagePayload[];
  let payloads: ReturnType<typeof toMessageCreateOptions>[];
  try {
    messages = buildGroupMessages({ ...pending, roles }, groupId, { client: context.client, guild });
    payloads = messages.map(message => toMessageCreateOptions(message));
  } catch (error) {
    return failWithPanel(context, pending, PUBLISH_TEXT.buildFailed(false, reasonOf(error)));
  }

  const posted: Message[] = [];
  for (let i = 0; i < messages.length; i++) {
    try {
      const sent = await channel.send({ ...payloads[i], allowedMentions: { parse: [] } });
      posted.push(sent);
      if (pending.interactionMode === 'reaction') await addReactions(sent, messages[i]);
    } catch (error) {
      console.error('[RoleAssign] Publish refused:', error);
      const back = await takeBack(posted);
      return failWithPanel(context, pending, PUBLISH_TEXT.refused(i + 1, messages.length, reasonOf(error)) + takeBackText(back));
    }
  }

  const group = groupFrom(groupId, pending, guildId, channel.id, posted.map(message => message.id), roles);
  try {
    if (!addGroup(group)) throw new Error('a role assignment with this id is already stored');
  } catch (error) {
    console.error('[RoleAssign] Publish not stored:', error);
    const back = await takeBack(posted);
    return failWithPanel(context, pending, PUBLISH_TEXT.saveFailed(reasonOf(error)) + takeBackText(back));
  }
  if (group.interactionMode === 'reaction') registerReactionHandlersForGroup(context.client, group);

  let oldLeft = 0;
  if (pending.isEditing && pending.originalGroupId) {
    const oldGroup = getGroup(pending.originalGroupId, guildId);
    if (oldGroup) {
      unregisterReactionHandlersForGroup(context.client, oldGroup);
      oldLeft = await deleteGroupMessages(context, oldGroup);
      removeGroup(oldGroup.id, guildId);
    }
  }

  const kept = settleDraft(guildId, pending, group, pending.isEditing ? pending.originalGroupId : undefined);
  const done = oldLeft > 0 ? PUBLISH_TEXT.oldNotRemoved(oldLeft) : PUBLISH_TEXT.published;
  if (kept) return closePanelWithSuccess(done + PUBLISH_TEXT.keptChanges);
  return oldLeft > 0 ? closePanelWithSuccess(done) : closePanelWithSuccess(done, undefined, true);
}

function editOptions(payload: GroupMessagePayload): MessageEditOptions {
  const options = toMessageCreateOptions(payload);
  if (payload.useV2 && payload.container) {
    return { content: null, embeds: [], components: options.components || [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
  }
  return { content: options.content || null, embeds: options.embeds || [], components: options.components || [], allowedMentions: { parse: [] } };
}

/** Save + Edit: change the published messages in place; a failure changes back what was already changed. */
export async function handleSaveEditAction(context: PanelContext, pendingId: string): Promise<PanelResponse | null> {
  const guildId = context.guildId!;
  const pending = getPendingAssignment(guildId, pendingId);
  if (!pending) return null;

  const { check, guild, stale } = await checkFor(context, pending);
  if (stale) return failWithPanel(context, pending, PUBLISH_TEXT.changedMeanwhile);
  if (!check.ready) return failWithPanel(context, pending, PUBLISH_TEXT.problems(true));
  const oldGroup = pending.originalGroupId ? getGroup(pending.originalGroupId, guildId) : undefined;
  if (!pending.isEditing || !oldGroup) return failWithPanel(context, pending, PUBLISH_TEXT.originalGone);

  let channel: TextChannel;
  try {
    const fetched = await context.client.channels.fetch(oldGroup.channelId);
    if (!fetched || !('messages' in fetched)) throw new Error('this channel does not hold messages');
    channel = fetched as TextChannel;
  } catch (error) {
    return failWithPanel(context, pending, PUBLISH_TEXT.oldChannel(reasonOf(error)));
  }

  const roles = rolesForPosting(pending, check);
  let messages: GroupMessagePayload[];
  let oldMessages: GroupMessagePayload[];
  try {
    const scope = { client: context.client, guild };
    messages = buildGroupMessages({ ...pending, roles }, oldGroup.id, scope);
    oldMessages = buildGroupMessages(oldGroup, oldGroup.id, scope);
    messages.forEach(message => toMessageCreateOptions(message));
  } catch (error) {
    return failWithPanel(context, pending, PUBLISH_TEXT.buildFailed(true, reasonOf(error)));
  }

  const reaction = pending.interactionMode === 'reaction';
  const edited: Array<{ message: Message; index: number }> = [];
  const added: Message[] = [];
  const total = messages.length;
  const shared = Math.min(oldGroup.messageIds.length, total);

  const undo = async (head: string, error: unknown): Promise<PanelResponse> => {
    console.error('[RoleAssign] Save + Edit failed:', error);
    let back = 0;
    for (const { message, index } of edited) {
      try {
        if (!oldMessages[index]) throw new Error('no old content');
        await message.edit(editOptions(oldMessages[index]));
        back++;
      } catch (undoError) {
        console.error('[RoleAssign] Could not change a message back:', undoError);
      }
    }
    const removed = await takeBack(added);
    let text = head;
    if (back > 0) text += PUBLISH_TEXT.changedBack(back);
    if (edited.length - back > 0) text += PUBLISH_TEXT.notChangedBack(edited.length - back);
    if (removed.removed > 0) text += PUBLISH_TEXT.newTakenBack(removed.removed);
    if (removed.left > 0) text += PUBLISH_TEXT.notTakenBack(removed.left);
    return failWithPanel(context, pending, text);
  };

  for (let i = 0; i < shared; i++) {
    let message: Message;
    try {
      message = await channel.messages.fetch(oldGroup.messageIds[i]);
    } catch (error) {
      return undo(PUBLISH_TEXT.editFailed('opening', i + 1, total, reasonOf(error)), error);
    }
    try {
      await message.edit(editOptions(messages[i]));
      edited.push({ message, index: i });
      if (reaction) await addReactions(message, messages[i]);
    } catch (error) {
      return undo(PUBLISH_TEXT.editFailed('changing', i + 1, total, reasonOf(error)), error);
    }
  }
  for (let i = shared; i < total; i++) {
    try {
      const sent = await channel.send({ ...toMessageCreateOptions(messages[i]), allowedMentions: { parse: [] } });
      added.push(sent);
      if (reaction) await addReactions(sent, messages[i]);
    } catch (error) {
      return undo(PUBLISH_TEXT.editFailed('posting', i + 1, total, reasonOf(error)), error);
    }
  }

  const updatedGroup: RoleAssignmentGroup = {
    ...groupFrom(oldGroup.id, pending, guildId, oldGroup.channelId, [...oldGroup.messageIds.slice(0, shared), ...added.map(message => message.id)], roles),
    id: oldGroup.id,
    creatorId: oldGroup.creatorId,
    createdAt: oldGroup.createdAt,
  };
  try {
    unregisterReactionHandlersForGroup(context.client, oldGroup);
    removeGroup(oldGroup.id, guildId);
    if (!addGroup(updatedGroup)) throw new Error('the role assignment could not be stored');
  } catch (error) {
    console.error('[RoleAssign] Save + Edit not stored:', error);
    try {
      addGroup(oldGroup);
    } catch {}
    if (oldGroup.interactionMode === 'reaction') registerReactionHandlersForGroup(context.client, oldGroup);
    return undo(PUBLISH_TEXT.editNotStored(reasonOf(error)), error);
  }
  if (updatedGroup.interactionMode === 'reaction') registerReactionHandlersForGroup(context.client, updatedGroup);

  let extraLeft = 0;
  for (let i = shared; i < oldGroup.messageIds.length; i++) {
    try {
      const extra = await channel.messages.fetch(oldGroup.messageIds[i]);
      await extra.delete();
    } catch (error) {
      if ((error as { code?: number })?.code !== 10008) extraLeft++;
    }
  }

  const kept = settleDraft(guildId, pending, updatedGroup, oldGroup.id);
  const done = extraLeft > 0 ? PUBLISH_TEXT.extraNotRemoved(extraLeft) : PUBLISH_TEXT.saved;
  if (kept) return closePanelWithSuccess(done + PUBLISH_TEXT.keptChanges);
  return extraLeft > 0 ? closePanelWithSuccess(done) : closePanelWithSuccess(done, undefined, true);
}
