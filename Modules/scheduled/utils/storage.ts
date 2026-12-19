/**
 * Scheduled Messages Storage Utilities
 */

import { loadModuleData, saveModuleData } from '@internal/utils/dataManager';
import { getModuleSetting } from '@internal/utils/settings/settingsStorage';
import {
  UserReminder,
  ReminderStorage,
  ScheduledGroup,
  ScheduledMessage,
  GroupStorage,
  GroupTyped,
  MessageTyped,
  ScheduleConfig,
} from '../types/scheduled';
import { Resolve, checkImageUrl, checkMessage, checkMessageEntries, messagesVersion } from './checks';

const MODULE_NAME = 'scheduled';
const REMINDERS_FILE = 'reminders.json';
const GROUPS_FILE = 'groups.json';

// ================== SETTINGS ==================

function numberSetting(key: string, guildId: string, fallback: number, min: number, max: number): number {
  const value = getModuleSetting<number>(MODULE_NAME, key, guildId);
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function booleanSetting(key: string, guildId: string, fallback: boolean): boolean {
  const value = getModuleSetting<boolean>(MODULE_NAME, key, guildId);
  return typeof value === 'boolean' ? value : fallback;
}

export function getMaxGroups(guildId: string): number {
  return numberSetting('scheduled.maxGroups', guildId, 10, 1, 50);
}

export function getMaxMessagesPerGroup(guildId: string): number {
  return numberSetting('scheduled.maxMessagesPerGroup', guildId, 100, 1, 500);
}

export function getDefaultRandomPercent(guildId: string): number {
  return numberSetting('scheduled.randomPercent', guildId, 30, 0, 100);
}

export function getDefaultAutoPin(guildId: string): boolean {
  return booleanSetting('scheduled.defaultAutoPin', guildId, false);
}

/** What the server's settings give a new group. */
export function newGroupDefaults(guildId: string): Pick<ScheduledGroup, 'autoPin' | 'randomOldestPercent'> {
  return { autoPin: getDefaultAutoPin(guildId), randomOldestPercent: getDefaultRandomPercent(guildId) };
}

export function getMaxRemindersPerUser(guildId: string): number {
  return numberSetting('reminder.maxPerUser', guildId, 1, 0, 10);
}

export function getMaxReminderDuration(guildId: string): number {
  return numberSetting('reminder.maxDuration', guildId, 1440, 1, 10080);
}

export function getBypassRoles(guildId: string): string[] {
  const value = getModuleSetting<string[]>(MODULE_NAME, 'reminder.bypassRoles', guildId);
  return Array.isArray(value) ? value.filter((role): role is string => typeof role === 'string') : [];
}

// ================== REMINDER STORAGE ==================

function createDefaultReminderStorage(): ReminderStorage {
  return { reminders: [] };
}

export function loadReminders(guildId: string): ReminderStorage {
  return loadModuleData<ReminderStorage>(
    REMINDERS_FILE,
    guildId,
    MODULE_NAME,
    createDefaultReminderStorage()
  );
}

export function saveReminders(guildId: string, storage: ReminderStorage): void {
  saveModuleData(REMINDERS_FILE, guildId, MODULE_NAME, storage);
}

export function getAllReminders(guildId: string): UserReminder[] {
  return loadReminders(guildId).reminders;
}

export function getUserReminders(guildId: string, userId: string): UserReminder[] {
  return getAllReminders(guildId).filter(r => r.userId === userId);
}

export function getReminder(guildId: string, reminderId: string): UserReminder | undefined {
  return getAllReminders(guildId).find(r => r.id === reminderId);
}

export function createReminder(guildId: string, reminder: Omit<UserReminder, 'id'>): UserReminder {
  const storage = loadReminders(guildId);

  const newReminder: UserReminder = {
    id: generateId('rem'),
    ...reminder,
  };

  storage.reminders.push(newReminder);
  saveReminders(guildId, storage);

  return newReminder;
}

export function deleteReminder(guildId: string, reminderId: string): boolean {
  const storage = loadReminders(guildId);
  const index = storage.reminders.findIndex(r => r.id === reminderId);

  if (index === -1) return false;

  storage.reminders.splice(index, 1);
  saveReminders(guildId, storage);
  return true;
}

/** Keeps a reminder whose delivery failed, with what went wrong and when. */
export function setReminderError(guildId: string, reminderId: string, reason: string): void {
  const storage = loadReminders(guildId);
  const reminder = storage.reminders.find(r => r.id === reminderId);
  if (!reminder) return;

  reminder.lastError = { reason, at: Date.now() };
  saveReminders(guildId, storage);
}

// ================== GROUP STORAGE ==================

function createDefaultGroupStorage(): GroupStorage {
  return { groups: [] };
}

export function loadGroups(guildId: string): GroupStorage {
  return loadModuleData<GroupStorage>(
    GROUPS_FILE,
    guildId,
    MODULE_NAME,
    createDefaultGroupStorage()
  );
}

export function saveGroups(guildId: string, storage: GroupStorage): void {
  saveModuleData(GROUPS_FILE, guildId, MODULE_NAME, storage);
}

export function getAllGroups(guildId: string): ScheduledGroup[] {
  return loadGroups(guildId).groups;
}

export function isDraft(group: Pick<ScheduledGroup, 'draft'>): boolean {
  return group.draft === true;
}

export function getEnabledGroups(guildId: string): ScheduledGroup[] {
  return getAllGroups(guildId).filter(g => g.enabled && !isDraft(g));
}

export function getGroup(guildId: string, groupId: string): ScheduledGroup | undefined {
  return getAllGroups(guildId).find(g => g.id === groupId);
}

/** Stores a new group as a draft at once; null when the server's group limit is reached (drafts count). */
export function createDraft(guildId: string, fields: Partial<ScheduledGroup> = {}): ScheduledGroup | null {
  const storage = loadGroups(guildId);
  if (storage.groups.length >= getMaxGroups(guildId)) return null;

  const defaults = newGroupDefaults(guildId);
  const draft: ScheduledGroup = {
    id: generateId('grp'),
    guildId,
    name: fields.name ?? '',
    draft: true,
    enabled: fields.enabled ?? true,
    channelId: fields.channelId ?? '',
    messages: fields.messages ?? [],
    selectionMode: fields.selectionMode ?? 'sequential',
    randomOldestPercent: fields.randomOldestPercent ?? defaults.randomOldestPercent,
    loop: fields.loop ?? true,
    currentIndex: fields.currentIndex ?? 0,
    autoPin: fields.autoPin ?? defaults.autoPin,
    design: fields.design,
    schedule: fields.schedule ?? createDefaultSchedule(),
    createdAt: Date.now(),
    lastSentAt: null,
    nextSendAt: null,
  };

  storage.groups.push(draft);
  saveGroups(guildId, storage);
  return draft;
}

export function updateGroup(guildId: string, groupId: string, updates: Partial<ScheduledGroup>): ScheduledGroup | null {
  const storage = loadGroups(guildId);
  const index = storage.groups.findIndex(g => g.id === groupId);

  if (index === -1) return null;

  storage.groups[index] = {
    ...storage.groups[index],
    ...updates,
    id: groupId,
    guildId,
  };

  saveGroups(guildId, storage);
  return storage.groups[index];
}

export type GroupField = Exclude<keyof ScheduledGroup, 'id' | 'guildId' | 'draft' | 'messages'>;

/** Changes one field of a stored group, read fresh; null when the group is gone. */
export function updateGroupField<K extends GroupField>(guildId: string, groupId: string, field: K, value: ScheduledGroup[K]): ScheduledGroup | null {
  return updateGroup(guildId, groupId, { [field]: value } as Partial<ScheduledGroup>);
}

/** Turns a stored draft into a live group with the given next send; null when it is gone or not a draft. */
export function markGroupLive(guildId: string, groupId: string, nextSendAt: number | null): ScheduledGroup | null {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group || !isDraft(group)) return null;

  delete group.draft;
  group.nextSendAt = group.enabled ? nextSendAt : null;
  saveGroups(guildId, storage);
  return group;
}

export function deleteGroup(guildId: string, groupId: string): boolean {
  const storage = loadGroups(guildId);
  const index = storage.groups.findIndex(g => g.id === groupId);

  if (index === -1) return false;

  storage.groups.splice(index, 1);
  saveGroups(guildId, storage);
  return true;
}

export function toggleGroup(guildId: string, groupId: string): boolean | null {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);

  if (!group) return null;

  group.enabled = !group.enabled;
  saveGroups(guildId, storage);
  return group.enabled;
}

export function toggleAutoPin(guildId: string, groupId: string): boolean | null {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);

  if (!group) return null;

  group.autoPin = !group.autoPin;
  saveGroups(guildId, storage);
  return group.autoPin;
}

function mergeTyped<T extends object>(current: T | undefined, changes: { [K in keyof T]?: string | null }): T | undefined {
  const next: Record<string, string> = { ...(current as Record<string, string> | undefined) };
  for (const [key, value] of Object.entries(changes)) {
    if (typeof value === 'string') next[key] = value;
    else if (value === null) delete next[key];
  }
  return Object.keys(next).length > 0 ? (next as T) : undefined;
}

/**
 * Stores the values of a form that can be used and keeps what cannot as typed, in one write.
 * A key set to null in typed drops what was kept for it; a key left out stays as it was.
 */
export function updateGroupTyped(
  guildId: string,
  groupId: string,
  values: Partial<ScheduledGroup>,
  typed: { [K in keyof GroupTyped]?: string | null },
): ScheduledGroup | null {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return null;

  Object.assign(group, values, { id: groupId, guildId });
  const invalid = mergeTyped(group.invalid, typed);
  if (invalid) group.invalid = invalid;
  else delete group.invalid;
  saveGroups(guildId, storage);
  return group;
}

/** Keeps what was typed in Edit Message that cannot be used; null for a key drops it. */
export function updateMessageTyped(
  guildId: string,
  groupId: string,
  messageId: string,
  typed: { [K in keyof MessageTyped]?: string | null },
): boolean {
  const storage = loadGroups(guildId);
  const message = storage.groups.find(g => g.id === groupId)?.messages.find(m => m.id === messageId);
  if (!message) return false;

  const invalid = mergeTyped(message.invalid, typed);
  if (invalid) message.invalid = invalid;
  else delete message.invalid;
  saveGroups(guildId, storage);
  return true;
}

export function setGroupError(guildId: string, groupId: string, reason: string): void {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return;

  group.lastError = { reason, at: Date.now() };
  saveGroups(guildId, storage);
}

// ================== MESSAGE OPERATIONS ==================

export type MessageWrite = { ok: true; message: ScheduledMessage } | { ok: false; reason: string };

function groupGone(): { ok: false; reason: string } {
  return { ok: false, reason: 'This group no longer exists.' };
}

/** Marks a message's text as saved with Mention Everyone, or not. */
function markMention(message: ScheduledMessage, right: boolean | undefined): void {
  if (right) message.mentionRight = true;
  else delete message.mentionRight;
}

export function addMessage(guildId: string, groupId: string, content: string, image?: string, resolve?: Resolve, mentionRight = false): MessageWrite {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return groupGone();

  const maxMessages = getMaxMessagesPerGroup(guildId);
  if (group.messages.length >= maxMessages) {
    return { ok: false, reason: `The group has ${group.messages.length} messages; this server allows ${maxMessages}.` };
  }

  const check = checkMessage(group.design, { content, image: image || undefined }, resolve);
  if (check.problem) return { ok: false, reason: check.problem };

  const newMessage: ScheduledMessage = {
    id: generateId('msg'),
    content,
    sentCount: 0,
    lastSentAt: null,
    createdAt: Date.now(),
    image: image || undefined,
  };
  markMention(newMessage, mentionRight);

  group.messages.push(newMessage);
  saveGroups(guildId, storage);

  return { ok: true, message: newMessage };
}

export function updateMessage(guildId: string, groupId: string, messageId: string, content: string, image?: string, resolve?: Resolve, mentionRight = false): MessageWrite {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return groupGone();

  const message = group.messages.find(m => m.id === messageId);
  if (!message) return { ok: false, reason: 'This message no longer exists.' };

  const check = checkMessage(group.design, { content, image: image || undefined }, resolve);
  if (check.problem) return { ok: false, reason: check.problem };

  if (message.content !== content || (message.image || undefined) !== (image || undefined)) {
    message.refused = undefined;
  }
  message.content = content;
  message.image = image || undefined;
  markMention(message, mentionRight);
  saveGroups(guildId, storage);

  return { ok: true, message };
}

/** Stores a usable image address on its own, whether or not the message's text fits the design now. */
export function updateMessageImage(guildId: string, groupId: string, messageId: string, image: string | undefined): MessageWrite {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return groupGone();

  const message = group.messages.find(m => m.id === messageId);
  if (!message) return { ok: false, reason: 'This message no longer exists.' };

  const problem = image ? checkImageUrl(image) : null;
  if (problem) return { ok: false, reason: problem };

  if ((message.image || undefined) !== (image || undefined)) message.refused = undefined;
  message.image = image || undefined;
  saveGroups(guildId, storage);
  return { ok: true, message };
}

/** Brings a sequential position back inside a list that changed, keeping the next message when it is still there. */
function positionAfterReplace(group: ScheduledGroup, oldMessages: ScheduledMessage[]): number {
  const oldLength = oldMessages.length;
  const newLength = group.messages.length;
  if (newLength === 0) return 0;
  if (oldLength === 0) return 0;
  if (!group.loop && group.currentIndex >= oldLength) return newLength;

  const next = oldMessages[group.currentIndex % oldLength];
  const kept = group.messages.findIndex(m => m.id === next.id);
  if (kept !== -1) return kept;
  return Math.min(group.currentIndex % oldLength, newLength - 1);
}

export type ReplaceResult =
  | { ok: true; group: ScheduledGroup }
  | { ok: false; problems: string[]; changed?: boolean };

/**
 * Replaces a group's messages with a Bulk Edit list. An entry keeps a stored message's id, sent count, last sent
 * time, created time and queue state when it names its id, else when its text equals a stored message not yet
 * matched; any other entry is a new message. A given sentCount or image replaces the stored one, a left-out one keeps
 * it, and an image of null or "" removes it. An entry whose text is unchanged keeps its Mention Everyone mark; a new
 * or changed one takes mentionRight. With expectedVersion, a list that changed since the form opened
 * (messagesVersion) is refused.
 */
export function replaceMessages(
  guildId: string,
  groupId: string,
  data: unknown,
  options: { expectedVersion?: string; resolve?: Resolve; mentionRight?: boolean } = {},
): ReplaceResult {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return { ok: false, problems: ['This group no longer exists.'] };

  if (options.expectedVersion !== undefined && options.expectedVersion !== messagesVersion(group)) {
    return { ok: false, problems: ['The messages changed after this list was taken from them (a send or another admin); nothing was saved.'], changed: true };
  }

  const read = checkMessageEntries(data, { design: group.design, maxMessages: getMaxMessagesPerGroup(guildId), resolve: options.resolve });
  if (!read.ok) return read;

  const oldMessages = group.messages;
  const unmatched = new Set(oldMessages.map(m => m.id));
  const matchOf = read.entries.map(entry => {
    if (entry.id && unmatched.has(entry.id)) {
      unmatched.delete(entry.id);
      return oldMessages.find(m => m.id === entry.id);
    }
    return undefined;
  });
  read.entries.forEach((entry, index) => {
    if (matchOf[index]) return;
    const sameText = oldMessages.find(m => unmatched.has(m.id) && m.content === entry.content);
    if (sameText) {
      unmatched.delete(sameText.id);
      matchOf[index] = sameText;
    }
  });

  const now = Date.now();
  const usedIds = new Set(matchOf.filter((m): m is ScheduledMessage => !!m).map(m => m.id));
  group.messages = read.entries.map((entry, index) => {
    const old = matchOf[index];
    if (old) {
      const image = (entry.image === undefined ? old.image : entry.image) || undefined;
      const changed = old.content !== entry.content || (old.image || undefined) !== image;
      const kept: ScheduledMessage = {
        ...old,
        content: entry.content,
        image,
        sentCount: entry.sentCount ?? old.sentCount,
        refused: changed ? undefined : old.refused,
      };
      if (old.content !== entry.content) markMention(kept, options.mentionRight);
      return kept;
    }
    let id = generateId('msg');
    while (usedIds.has(id)) id = generateId('msg');
    usedIds.add(id);
    const added: ScheduledMessage = { id, content: entry.content, image: entry.image || undefined, sentCount: entry.sentCount ?? 0, lastSentAt: null, createdAt: now };
    markMention(added, options.mentionRight);
    return added;
  });
  group.currentIndex = positionAfterReplace(group, oldMessages);

  saveGroups(guildId, storage);
  return { ok: true, group };
}

export function deleteMessage(guildId: string, groupId: string, messageId: string): boolean {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return false;

  const index = group.messages.findIndex(m => m.id === messageId);
  if (index === -1) return false;

  group.messages.splice(index, 1);

  // Adjust currentIndex if needed
  if (group.currentIndex >= group.messages.length && group.messages.length > 0) {
    group.currentIndex = group.messages.length - 1;
  }

  saveGroups(guildId, storage);
  return true;
}

/** Moves a sequential group past a message, from the list as stored now: a Bulk Edit may have reordered it during the send. */
function advance(group: ScheduledGroup, message: ScheduledMessage, inOrder: boolean): void {
  if (group.selectionMode !== 'sequential') return;
  group.currentIndex = inOrder ? group.messages.indexOf(message) + 1 : group.currentIndex + 1;
}

/** Counts a posted message, moves the order on and clears the group's error. */
export function markMessageSent(guildId: string, groupId: string, messageId: string, inOrder = true): void {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return;

  const message = group.messages.find(m => m.id === messageId);
  if (!message) return;

  const now = Date.now();
  message.sentCount++;
  message.lastSentAt = now;
  group.lastSentAt = now;
  group.lastError = undefined;

  message.forceNext = undefined;
  message.queuePosition = undefined;
  advance(group, message, inOrder);

  saveGroups(guildId, storage);
}

/** Marks a message Discord refused, and moves the group on to the next one. */
export function markMessageRefused(guildId: string, groupId: string, messageId: string, reason: string, inOrder = true): void {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return;

  const message = group.messages.find(m => m.id === messageId);
  if (!message) return;

  message.refused = { reason, at: Date.now() };
  message.forceNext = undefined;
  message.queuePosition = undefined;
  advance(group, message, inOrder);

  saveGroups(guildId, storage);
}

export function resetAllCounters(guildId: string, groupId: string): boolean {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return false;

  // Reset all message counters
  for (const message of group.messages) {
    message.sentCount = 0;
    message.lastSentAt = null;
  }

  // Reset group's sequential index
  group.currentIndex = 0;

  saveGroups(guildId, storage);
  return true;
}

export function updateMessageSentCount(guildId: string, groupId: string, messageId: string, sentCount: number): boolean {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return false;

  const message = group.messages.find(m => m.id === messageId);
  if (!message) return false;

  message.sentCount = Math.max(0, sentCount);
  saveGroups(guildId, storage);
  return true;
}

export function updateLastPinnedMessage(guildId: string, groupId: string, messageId: string, channelId: string): void {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return;

  group.lastPinnedMessageId = messageId;
  group.lastPinnedChannelId = channelId;
  saveGroups(guildId, storage);
}

export function clearLastPinnedMessage(guildId: string, groupId: string): void {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return;

  group.lastPinnedMessageId = undefined;
  group.lastPinnedChannelId = undefined;
  saveGroups(guildId, storage);
}

/**
 * Set message queue status
 * @param queueMode - 'none' | 'force' | 'queue'
 */
export function setMessageQueueStatus(
  guildId: string,
  groupId: string,
  messageId: string,
  queueMode: 'none' | 'force' | 'queue'
): boolean {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);
  if (!group) return false;

  const message = group.messages.find(m => m.id === messageId);
  if (!message) return false;

  if (queueMode === 'none') {
    // Clear all queue flags
    message.forceNext = undefined;
    message.queuePosition = undefined;
  } else if (queueMode === 'force') {
    // Clear any existing forceNext on other messages
    for (const msg of group.messages) {
      if (msg.forceNext) {
        msg.forceNext = undefined;
      }
    }
    // Set this message as forced next
    message.forceNext = true;
    message.queuePosition = undefined;
  } else if (queueMode === 'queue') {
    // A message already in the queue keeps its place
    if (!(message.queuePosition && message.queuePosition > 0)) {
      const maxQueuePos = Math.max(0, ...group.messages.map(m => m.queuePosition || 0));
      message.queuePosition = maxQueuePos + 1;
    }
    message.forceNext = undefined;
  }

  saveGroups(guildId, storage);
  return true;
}

/**
 * Get the current queue mode for a message
 */
export function getMessageQueueMode(message: ScheduledMessage): 'none' | 'force' | 'queue' {
  if (message.forceNext) return 'force';
  if (message.queuePosition && message.queuePosition > 0) return 'queue';
  return 'none';
}

// ================== TIMESTAMP MODULE INTEGRATION ==================

interface UserTimezone {
  utcOffset: number;
  minuteModifier: number;
}

/**
 * Get user's timezone from the timestamp module (if available)
 * Falls back to UTC if the module isn't available or user hasn't set up
 */
export function getUserTimezone(userId: string): UserTimezone {
  try {
    // Try to load from timestamp module's storage
    const timestampStorage = require('@modules/misc/timestamp/utils/storage');
    if (timestampStorage && timestampStorage.loadUserPrefs) {
      const prefs = timestampStorage.loadUserPrefs(userId);
      return {
        utcOffset: prefs.utcOffset ?? 0,
        minuteModifier: prefs.minuteModifier ?? 0,
      };
    }
  } catch {
    // Timestamp module not available
  }

  return { utcOffset: 0, minuteModifier: 0 };
}

// ================== HELPERS ==================

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
}

function createDefaultSchedule(): ScheduleConfig {
  return {
    type: 'daily',
    timeHour: 9,
    timeMinute: 0,
    startDate: Date.now(),
    utcOffset: 0,
    minuteModifier: 0,
  };
}

export function groupNameExists(guildId: string, name: string, excludeId?: string): boolean {
  return getAllGroups(guildId).some(g =>
    g.name.toLowerCase() === name.toLowerCase() && g.id !== excludeId
  );
}
