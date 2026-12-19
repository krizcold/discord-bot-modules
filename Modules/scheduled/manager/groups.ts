/**
 * What changes a group's life: a draft becomes live, a schedule or pause changes, a group goes.
 * Storage keeps the data; this file also keeps the timers in step with it.
 */

import { Client } from 'discord.js';
import { ScheduledGroup } from '../types/scheduled';
import { deleteGroup, getGroup, isDraft, markGroupLive, updateGroup } from '../utils/storage';
import { draftProblems, emojiResolver } from '../utils/checks';
import { calculateNextSend, cancelGroup, scheduleGroup } from './scheduler';

export type PublishResult = { ok: true; group: ScheduledGroup } | { ok: false; problems: string[] };

/** Turns a stored draft into a live group: refuses with every reason, else computes the next send and schedules it. */
export function publishDraft(client: Client, guildId: string, groupId: string): PublishResult {
  const group = getGroup(guildId, groupId);
  if (!group) return { ok: false, problems: ['This group no longer exists.'] };
  if (!isDraft(group)) return { ok: false, problems: ['This group is already created.'] };

  const problems = draftProblems(group, emojiResolver(client, client.guilds.cache.get(guildId)));
  if (problems.length > 0) return { ok: false, problems };

  const live = markGroupLive(guildId, groupId, calculateNextSend(group.schedule));
  if (!live) return { ok: false, problems: ['This group is already created.'] };
  scheduleGroup(client, live);
  return { ok: true, group: live };
}

/**
 * After a change of schedule or of pause: a live, enabled group gets a new next send and timer;
 * a paused group or a draft has none. Returns the stored group, or null when it is gone.
 */
export function refreshSchedule(client: Client, guildId: string, groupId: string): ScheduledGroup | null {
  const group = getGroup(guildId, groupId);
  if (!group) {
    cancelGroup(groupId);
    return null;
  }
  if (isDraft(group) || !group.enabled) {
    cancelGroup(groupId);
    return group.nextSendAt === null ? group : updateGroup(guildId, groupId, { nextSendAt: null });
  }
  const updated = updateGroup(guildId, groupId, { nextSendAt: calculateNextSend(group.schedule) });
  if (updated) scheduleGroup(client, updated);
  return updated;
}

/** Deletes a group and its timer. Unpinning its last pinned message is the caller's. */
export function removeGroup(guildId: string, groupId: string): boolean {
  cancelGroup(groupId);
  return deleteGroup(guildId, groupId);
}
