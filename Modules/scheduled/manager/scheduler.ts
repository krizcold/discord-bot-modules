/**
 * Scheduler - Timer management for scheduled messages
 */

import {
  Client,
  TextChannel,
  MessageFlags,
  PermissionFlagsBits,
  MessageCreateOptions,
  MessageMentionOptions,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  Message,
} from 'discord.js';
import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import {
  getAllGroups,
  getGroup,
  updateGroup,
  markMessageSent,
  markMessageRefused,
  setGroupError,
  updateLastPinnedMessage,
  isDraft,
} from '../utils/storage';
import { ComposedMessage, Resolve, checkMessage, composeMessage, emojiResolver, intervalOf } from '../utils/checks';
import { allowedMentionsFor, postTexts, roleMentionable } from '../utils/mentions';
import { selectNext } from './selection';

const groupTimers = new Map<string, NodeJS.Timeout>();
const running = new Set<Promise<void>>();
const STOP_WAIT_MS = 10_000;
let stopped = false;

// Max setTimeout value (~24.8 days)
const MAX_TIMEOUT = 2147483647;

// ================== PIN MANAGEMENT ==================

export function botLacksPinPermission(client: Client, guildId: string, channelId: string | undefined): boolean {
  if (!channelId) return false;
  const guild = client.guilds.cache.get(guildId);
  const channel = guild?.channels.cache.get(channelId);
  const me = guild?.members.me;
  if (!channel || !me) return false;
  const perms = channel.permissionsFor(me);
  if (!perms) return false;
  return !perms.has(PermissionFlagsBits.PinMessages);
}

function discordErrorCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

function discordErrorStatus(error: unknown): unknown {
  return (error as { status?: unknown } | null)?.status;
}

function isMissingPermission(error: unknown): boolean {
  return discordErrorCode(error) === 50013;
}

const UNKNOWN_CHANNEL = 10003;
const UNKNOWN_MESSAGE = 10008;
const MISSING_ACCESS = 50001;
const MISSING_PERMISSIONS = 50013;

export type UnpinResult = 'unpinned' | 'cleared' | 'failed';

function logPinRefused(action: 'pin' | 'unpin', channelId: string, groupName?: string): void {
  const group = groupName ? ` for group "${groupName}"` : '';
  console.error(`[Scheduled] Could not ${action} in channel ${channelId}${group}: the bot needs the Pin Messages permission there`);
}

/**
 * Verify a message exists and is pinned, then unpin it.
 * 'cleared' means nothing of it is left pinned (channel or message gone, or not pinned);
 * 'failed' means it may still be pinned, so its id must stay tracked.
 */
export async function verifyAndUnpinMessage(
  client: Client,
  channelId: string,
  messageId: string,
  groupName?: string
): Promise<UnpinResult> {
  try {
    let channel: TextChannel | null;
    try {
      channel = await client.channels.fetch(channelId) as TextChannel | null;
    } catch (error) {
      if (discordErrorCode(error) !== UNKNOWN_CHANNEL) throw error;
      channel = null;
    }
    if (!channel || !channel.isTextBased()) {
      console.log(`[Scheduled] Cannot unpin: Channel ${channelId} not found or not text-based`);
      return 'cleared';
    }

    let message;
    try {
      message = await channel.messages.fetch(messageId);
    } catch (error) {
      if (discordErrorCode(error) !== UNKNOWN_MESSAGE) throw error;
      console.log(`[Scheduled] Cannot unpin: Message ${messageId} not found in channel ${channelId}`);
      return 'cleared';
    }

    if (!message.pinned) {
      console.log(`[Scheduled] Message ${messageId} exists but is not pinned, skipping unpin`);
      return 'cleared';
    }

    await message.unpin();
    console.log(`[Scheduled] Successfully unpinned message ${messageId}`);
    return 'unpinned';
  } catch (error) {
    if (isMissingPermission(error)) {
      logPinRefused('unpin', channelId, groupName);
    } else {
      console.error(`[Scheduled] Error verifying/unpinning message ${messageId}:`, error);
    }
    return 'failed';
  }
}

// ================== GROUP SCHEDULING ==================

/** Sets the group's timer from its nextSendAt. The timer keeps only the ids and reads the group when it fires. */
export function scheduleGroup(client: Client, group: Pick<ScheduledGroup, 'id' | 'guildId' | 'enabled' | 'nextSendAt' | 'draft'>): void {
  cancelGroup(group.id);

  if (stopped || isDraft(group) || !group.enabled || !group.nextSendAt) return;

  const { id: groupId, guildId } = group;
  const delay = group.nextSendAt - Date.now();

  if (delay <= 0) {
    fire(client, guildId, groupId);
    return;
  }

  const timer = delay > MAX_TIMEOUT
    ? setTimeout(() => {
      groupTimers.delete(groupId);
      const fresh = getGroup(guildId, groupId);
      if (fresh) scheduleGroup(client, fresh);
    }, MAX_TIMEOUT)
    : setTimeout(() => fire(client, guildId, groupId), delay);
  groupTimers.set(groupId, timer);
}

export function cancelGroup(groupId: string): void {
  const timer = groupTimers.get(groupId);
  if (timer) {
    clearTimeout(timer);
    groupTimers.delete(groupId);
  }
}

/**
 * Handle auto-pin: unpin old message, pin new message
 * Uses stored channel ID for unpinning to handle channel changes correctly
 */
async function handleAutoPin(
  client: Client,
  channel: TextChannel,
  group: ScheduledGroup,
  newMessage: Message
): Promise<void> {
  if (group.lastPinnedMessageId) {
    const unpinChannelId = group.lastPinnedChannelId || group.channelId;
    const result = await verifyAndUnpinMessage(client, unpinChannelId, group.lastPinnedMessageId, group.name);
    if (result === 'failed') {
      console.error(`[Scheduled] Skipped pinning message ${newMessage.id}: the previous pinned message ${group.lastPinnedMessageId} could not be unpinned and stays tracked`);
      return;
    }
  }

  try {
    await newMessage.pin();
    updateLastPinnedMessage(group.guildId, group.id, newMessage.id, channel.id);
    console.log(`[Scheduled] Pinned new message ${newMessage.id} in channel ${channel.id}`);
  } catch (error) {
    if (isMissingPermission(error)) {
      logPinRefused('pin', channel.id, group.name);
    } else {
      console.error('[Scheduled] Failed to handle auto-pin:', error);
    }
  }
}

function toCreateOptions(composed: ComposedMessage, allowedMentions: MessageMentionOptions): MessageCreateOptions {
  if (composed.type === 'message') {
    return { content: composed.content, allowedMentions };
  }

  const container = new ContainerBuilder();
  if (composed.color !== undefined) container.setAccentColor(composed.color);
  if (composed.prefix) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(composed.prefix));
  if (composed.title) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(composed.title));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(composed.body));
  // Separate galleries so each image shows at full size, the message's own image first
  for (const url of composed.images) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url)));
  }
  if (composed.footer) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(composed.footer));

  // Components V2 doesn't allow content field
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions };
}

// ================== SENDING ==================

export type SendFailure =
  | 'missing'       // the group no longer exists
  | 'draft'         // a draft never sends
  | 'paused'        // Send Now on a paused group
  | 'no_message'    // nothing left to send (loop off and all sent, or none fits or Discord refused every one)
  | 'no_channel'    // no channel is set
  | 'channel_gone'  // the channel no longer exists
  | 'no_access'     // the bot may not post in the channel
  | 'refused'       // Discord refused the message; it is marked
  | 'failed';       // any other error; the group's error is stored

export type SendResult =
  | { sent: true; messageId: string; postedId: string }
  | { sent: false; reason: SendFailure; detail: string; messageId?: string };

const DETAIL = {
  missing: 'This group no longer exists.',
  draft: 'This group is a draft; create it first.',
  noMessage: 'There is no message left to send.',
  allRefused: 'No message can be sent: Discord refused every one.',
  noneFits: 'No message can be sent: none fits Discord\'s limits in the group\'s design, or Discord refused it. Messages shows each one.',
  paused: 'This group is paused; enable it first.',
  noChannel: 'No channel is set.',
  channelGone: 'The channel no longer exists.',
  noAccess: (channelId: string) => `I may not post in <#${channelId}>: I need View Channel and Send Messages there.`,
  refused: (why: string) => `Discord refused this message: ${why}`,
  failed: (why: string) => `The send failed: ${why}`,
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function groupFailure(group: ScheduledGroup, reason: SendFailure, detail: string): SendResult {
  setGroupError(group.guildId, group.id, detail);
  console.error(`[Scheduled] Group ${group.id} did not send: ${detail}`);
  return { sent: false, reason, detail };
}

/** Posts the group's next message, read as stored now, and records what happened on the group or the message. */
async function deliver(client: Client, group: ScheduledGroup): Promise<SendResult> {
  const guild = client.guilds.cache.get(group.guildId);
  const resolve: Resolve = emojiResolver(client, guild);
  const fits = (m: ScheduledMessage) => !checkMessage(group.design, m, resolve).problem;
  const selection = selectNext(group, fits);
  if (!selection) {
    const left = group.messages.filter(m => !m.refused);
    const detail = group.messages.length === 0 || left.some(fits) ? DETAIL.noMessage
      : left.length === 0 ? DETAIL.allRefused
      : DETAIL.noneFits;
    return { sent: false, reason: 'no_message', detail };
  }
  const { message, inOrder } = selection;

  if (!group.channelId) return groupFailure(group, 'no_channel', DETAIL.noChannel);

  let channel: TextChannel | null;
  try {
    channel = await client.channels.fetch(group.channelId) as TextChannel | null;
  } catch (error) {
    const code = discordErrorCode(error);
    if (code === UNKNOWN_CHANNEL) return groupFailure(group, 'channel_gone', DETAIL.channelGone);
    if (code === MISSING_ACCESS || code === MISSING_PERMISSIONS) return groupFailure(group, 'no_access', DETAIL.noAccess(group.channelId));
    return groupFailure(group, 'failed', DETAIL.failed(errorText(error)));
  }
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    return groupFailure(group, 'channel_gone', DETAIL.channelGone);
  }

  let posted: Message;
  try {
    const allowedMentions = allowedMentionsFor(postTexts(group.design, message), roleMentionable(guild));
    posted = await channel.send(toCreateOptions(composeMessage(group.design, message.content, message.image, resolve), allowedMentions));
  } catch (error) {
    const code = discordErrorCode(error);
    if (code === UNKNOWN_CHANNEL) return groupFailure(group, 'channel_gone', DETAIL.channelGone);
    if (code === MISSING_ACCESS || code === MISSING_PERMISSIONS) return groupFailure(group, 'no_access', DETAIL.noAccess(group.channelId));
    if (discordErrorStatus(error) === 400) {
      const detail = DETAIL.refused(errorText(error));
      markMessageRefused(group.guildId, group.id, message.id, detail, inOrder);
      console.error(`[Scheduled] Group ${group.id} message ${message.id} refused: ${errorText(error)}`);
      return { sent: false, reason: 'refused', detail, messageId: message.id };
    }
    return groupFailure(group, 'failed', DETAIL.failed(errorText(error)));
  }

  if (group.autoPin) {
    await handleAutoPin(client, channel, group, posted);
  }
  markMessageSent(group.guildId, group.id, message.id, inOrder);
  return { sent: true, messageId: message.id, postedId: posted.id };
}

function fire(client: Client, guildId: string, groupId: string): void {
  const run: Promise<void> = runTimer(client, guildId, groupId).finally(() => running.delete(run));
  running.add(run);
}

/**
 * The module is unloaded: no timer of this copy fires any more, and a send in progress is waited for, so the next copy
 * reads what it stored and does not send the same message again.
 */
export async function stopScheduler(): Promise<void> {
  stopped = true;
  for (const timer of groupTimers.values()) clearTimeout(timer);
  groupTimers.clear();
  if (running.size === 0) return;
  let limit: NodeJS.Timeout | undefined;
  await Promise.race([Promise.all(running), new Promise<void>(resolve => { limit = setTimeout(resolve, STOP_WAIT_MS); })]);
  clearTimeout(limit);
}

/** A timer fired: read the group fresh, send unless it is a draft, paused or gone, and set the next timer. */
async function runTimer(client: Client, guildId: string, groupId: string): Promise<void> {
  groupTimers.delete(groupId);

  try {
    const group = getGroup(guildId, groupId);
    if (!group || isDraft(group) || !group.enabled || !group.nextSendAt) return;
    if (group.nextSendAt > Date.now() + 1000) {
      scheduleGroup(client, group);
      return;
    }

    const result = await deliver(client, group);

    if (!result.sent && result.reason === 'no_message' && !group.loop && result.detail === DETAIL.noMessage) {
      updateGroup(guildId, groupId, { enabled: false, nextSendAt: null });
      return;
    }
    if (!result.sent && result.reason === 'no_message') {
      setGroupError(guildId, groupId, result.detail);
    }

    const after = getGroup(guildId, groupId);
    if (!after) return;
    const nextSendAt = calculateNextSend(after.schedule, Date.now());
    const updated = updateGroup(guildId, groupId, { nextSendAt });
    if (updated) scheduleGroup(client, updated);
  } catch (error) {
    console.error(`[Scheduled] Timer of group ${groupId} failed:`, error);
  }
}

/**
 * Send the group's next message now (Send Now), and say what happened.
 * @param skipNext - If true, push the next scheduled time by one interval
 */
export async function sendNow(client: Client, guildId: string, groupId: string, skipNext: boolean = false): Promise<SendResult> {
  const group = getGroup(guildId, groupId);
  if (!group) return { sent: false, reason: 'missing', detail: DETAIL.missing };
  if (isDraft(group)) return { sent: false, reason: 'draft', detail: DETAIL.draft };
  if (!group.enabled) return { sent: false, reason: 'paused', detail: DETAIL.paused };

  let result: SendResult;
  try {
    result = await deliver(client, group);
  } catch (error) {
    console.error('[Scheduled] Send now error:', error);
    return { sent: false, reason: 'failed', detail: DETAIL.failed(errorText(error)) };
  }

  // Skip counts from the current nextSendAt, which pushes the schedule one interval on
  if (result.sent && skipNext && group.enabled) {
    const newNextSendAt = calculateNextSend(group.schedule, group.nextSendAt || Date.now());
    const updated = updateGroup(guildId, groupId, { nextSendAt: newNextSendAt });
    if (updated) scheduleGroup(client, updated);
  }

  return result;
}

// ================== SCHEDULE CALCULATION ==================

/**
 * Convert user's local time to UTC timestamp
 * User inputs timeHour:timeMinute in their local timezone.
 * We need to calculate when that is in UTC.
 *
 * If user is at UTC-3 and wants 12:00 local:
 * - Their local time is 3 hours behind UTC
 * - So 12:00 local = 15:00 UTC
 * - Formula: UTC = local - utcOffset (where offset is negative for UTC-3)
 */
function localTimeToUTC(
  baseDate: Date,
  timeHour: number,
  timeMinute: number,
  utcOffset: number,
  minuteModifier: number
): Date {
  // Convert user's local time to UTC
  // Total offset in minutes: if UTC-3, this is -180
  const totalOffsetMinutes = utcOffset * 60 + minuteModifier;

  // Target time in minutes past midnight (in user's local time)
  const localMinutes = timeHour * 60 + timeMinute;

  // Convert to UTC minutes (subtract offset because UTC = local - offset)
  // For UTC-3: UTC = local - (-180) = local + 180
  let utcMinutes = localMinutes - totalOffsetMinutes;

  // Start with the base date at midnight UTC
  const result = new Date(Date.UTC(
    baseDate.getUTCFullYear(),
    baseDate.getUTCMonth(),
    baseDate.getUTCDate(),
    0, 0, 0, 0
  ));

  // Handle day rollover
  while (utcMinutes < 0) {
    utcMinutes += 24 * 60;
    result.setUTCDate(result.getUTCDate() - 1);
  }
  while (utcMinutes >= 24 * 60) {
    utcMinutes -= 24 * 60;
    result.setUTCDate(result.getUTCDate() + 1);
  }

  result.setUTCHours(Math.floor(utcMinutes / 60), utcMinutes % 60, 0, 0);
  return result;
}

/**
 * Get the day of week in user's local timezone
 */
function getLocalDayOfWeek(timestamp: number, utcOffset: number, minuteModifier: number): number {
  const offsetMs = (utcOffset * 60 + minuteModifier) * 60 * 1000;
  const localDate = new Date(timestamp + offsetMs);
  return localDate.getUTCDay();
}

/** Where an interval schedule's steps are counted from, so each send is one interval after the last one. */
function anchorTime(schedule: ScheduledGroup['schedule'], fromTime: number): number {
  return typeof schedule.startDate === 'number' && Number.isFinite(schedule.startDate) ? schedule.startDate : fromTime;
}

/** The first time after fromTime on the grid anchor + k * intervalMs; the anchor itself when it is still ahead. */
function nextOnGrid(anchor: number, intervalMs: number, fromTime: number): number {
  if (anchor > fromTime) return anchor;
  return anchor + (Math.floor((fromTime - anchor) / intervalMs) + 1) * intervalMs;
}

export function calculateNextSend(schedule: ScheduledGroup['schedule'], fromTime: number = Date.now()): number | null {
  const { type, timeHour, timeMinute, utcOffset, minuteModifier } = schedule;
  const now = new Date(fromTime);

  let nextDate: Date;

  switch (type) {
    case 'hourly': {
      // The target minute in the hour the group was created, accounting for timezone
      const anchor = new Date(anchorTime(schedule, fromTime));
      anchor.setUTCSeconds(0, 0);
      const totalOffsetMinutes = utcOffset * 60 + minuteModifier;
      let targetMinuteUTC = timeMinute - (totalOffsetMinutes % 60);
      if (targetMinuteUTC < 0) targetMinuteUTC += 60;
      if (targetMinuteUTC >= 60) targetMinuteUTC -= 60;
      anchor.setUTCMinutes(targetMinuteUTC);

      nextDate = new Date(nextOnGrid(anchor.getTime(), intervalOf(schedule), fromTime));
      break;
    }

    case 'daily': {
      nextDate = localTimeToUTC(now, timeHour, timeMinute, utcOffset, minuteModifier);
      if (nextDate.getTime() <= fromTime) {
        nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      }
      break;
    }

    case 'weekly': {
      const weekdays = schedule.weekdays || [0]; // Default Sunday
      nextDate = localTimeToUTC(now, timeHour, timeMinute, utcOffset, minuteModifier);

      // Find next matching weekday
      let found = false;
      for (let i = 0; i < 8; i++) {
        const checkDate = new Date(nextDate);
        checkDate.setUTCDate(nextDate.getUTCDate() + i);
        // Get day of week in user's local timezone
        const localDay = getLocalDayOfWeek(checkDate.getTime(), utcOffset, minuteModifier);

        if (weekdays.includes(localDay)) {
          nextDate.setUTCDate(nextDate.getUTCDate() + i);
          if (nextDate.getTime() > fromTime) {
            found = true;
            break;
          }
        }
      }
      if (!found) {
        nextDate.setUTCDate(nextDate.getUTCDate() + 7);
      }
      break;
    }

    case 'monthly': {
      const dayOfMonth = schedule.dayOfMonth || 1;
      // Create date with the target day of month
      const targetDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        dayOfMonth,
        0, 0, 0, 0
      ));
      nextDate = localTimeToUTC(targetDate, timeHour, timeMinute, utcOffset, minuteModifier);

      if (nextDate.getTime() <= fromTime) {
        targetDate.setUTCMonth(targetDate.getUTCMonth() + 1);
        targetDate.setUTCDate(dayOfMonth);
        nextDate = localTimeToUTC(targetDate, timeHour, timeMinute, utcOffset, minuteModifier);
      }
      break;
    }

    case 'custom': {
      // The time of day on the day the group was created
      const anchor = localTimeToUTC(new Date(anchorTime(schedule, fromTime)), timeHour, timeMinute, utcOffset, minuteModifier);
      nextDate = new Date(nextOnGrid(anchor.getTime(), intervalOf(schedule), fromTime));
      break;
    }

    default:
      return null;
  }

  // Check end date
  if (schedule.endDate && nextDate.getTime() > schedule.endDate) {
    return null;
  }

  return nextDate.getTime();
}

// ================== INITIALIZATION ==================

export function initializeScheduler(client: Client): void {
  stopped = false;
  // Load all guilds from data and schedule existing groups
  const { listGuilds } = require('@internal/utils/dataManager');

  const guildIds = listGuilds();
  let groupCount = 0;

  for (const guildId of guildIds) {
    const groups = getAllGroups(guildId).filter(g => !isDraft(g) && g.enabled && g.nextSendAt);
    for (const group of groups) {
      scheduleGroup(client, group);
      groupCount++;
    }
  }

  if (groupCount > 0) {
    console.log(`[Scheduled] Initialized ${groupCount} scheduled groups`);
  }
}
