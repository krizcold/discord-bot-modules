import { randomUUID } from 'crypto';
import { PendingRoleAssignment, RoleAssignmentGroup } from './types/roleAssign';
import { loadModuleData, saveModuleData } from '@internal/utils/dataManager';
import { MODULE_NAME } from './constants/prefixes';

const PENDING_FILE = 'pending-assignments.json';
const EMPTY_DRAFT_AGE_MS = 24 * 60 * 60 * 1000;

export const MAX_DRAFTS = 25;

export const pendingStore = {
  load: (guildId: string): PendingRoleAssignment[] => loadModuleData(PENDING_FILE, guildId, MODULE_NAME, []),
  save: (guildId: string, assignments: PendingRoleAssignment[]): void => {
    saveModuleData(PENDING_FILE, guildId, MODULE_NAME, assignments);
  },
};

export function loadPendingAssignments(guildId: string): PendingRoleAssignment[] {
  return pendingStore.load(guildId);
}

function savePendingAssignments(guildId: string, assignments: PendingRoleAssignment[]): void {
  pendingStore.save(guildId, assignments);
}

export function createPendingAssignment(
  guildId: string,
  userId: string
): PendingRoleAssignment {
  const pending: PendingRoleAssignment = {
    id: randomUUID(),
    guildId,
    creatorId: userId,
    createdAt: Date.now(),
    status: 'draft',
    displayMode: 'embed-inside',
    interactionMode: 'button',
    selectionMode: 'multiple',
    roles: [],
  };

  const assignments = loadPendingAssignments(guildId);
  assignments.push(pending);
  savePendingAssignments(guildId, assignments);

  return pending;
}

export function getPendingAssignment(
  guildId: string,
  pendingId: string
): PendingRoleAssignment | undefined {
  const assignments = loadPendingAssignments(guildId);
  return assignments.find(a => a.id === pendingId);
}

export function updatePendingAssignment(
  guildId: string,
  pendingId: string,
  updates: Partial<PendingRoleAssignment>
): PendingRoleAssignment | undefined {
  const assignments = loadPendingAssignments(guildId);
  const index = assignments.findIndex(a => a.id === pendingId);

  if (index === -1) {
    return undefined;
  }

  assignments[index] = { ...assignments[index], ...updates };

  const pending = assignments[index];
  if (pending.roles && pending.roles.length > 0) {
    assignments[index].status = 'ready';
  } else {
    assignments[index].status = 'draft';
  }

  savePendingAssignments(guildId, assignments);
  return assignments[index];
}

export function deletePendingAssignment(guildId: string, pendingId: string): boolean {
  const assignments = loadPendingAssignments(guildId);
  const index = assignments.findIndex(a => a.id === pendingId);

  if (index === -1) {
    return false;
  }

  assignments.splice(index, 1);
  savePendingAssignments(guildId, assignments);
  return true;
}

const COPIED_FIELDS = [
  'displayMode', 'interactionMode', 'selectionMode', 'reactionPersist',
  'embedTitle', 'embedDescription', 'embedColor', 'embedThumbnail', 'embedFooter', 'textContent',
] as const;

function copyOfGroup(group: RoleAssignmentGroup): Partial<PendingRoleAssignment> {
  const copy: Partial<PendingRoleAssignment> = { roles: structuredClone(group.roles) };
  for (const field of COPIED_FIELDS) (copy as Record<string, unknown>)[field] = group[field];
  return copy;
}

/** True when the draft holds what the group holds, so keeping it would keep nothing. */
export function sameAsGroup(pending: PendingRoleAssignment, group: RoleAssignmentGroup): boolean {
  for (const field of COPIED_FIELDS) {
    if ((pending[field] ?? undefined) !== (group[field] ?? undefined)) return false;
  }
  return JSON.stringify(pending.roles ?? []) === JSON.stringify(group.roles ?? []);
}

/** A new draft in which nothing was entered yet, as createPendingAssignment makes it. */
export function isEmptyNewDraft(pending: PendingRoleAssignment): boolean {
  if (pending.isEditing) return false;
  return (pending.roles?.length ?? 0) === 0
    && !pending.embedTitle && !pending.embedDescription && !pending.textContent
    && !pending.embedColor && !pending.embedThumbnail && !pending.embedFooter
    && (pending.displayMode ?? 'embed-inside') === 'embed-inside'
    && (pending.interactionMode ?? 'button') === 'button'
    && (pending.selectionMode ?? 'multiple') === 'multiple'
    && !pending.reactionPersist;
}

/** The group a change draft belongs to, or undefined for a new draft and for a draft whose group is gone. */
export function editedGroup(pending: PendingRoleAssignment, groups: RoleAssignmentGroup[]): RoleAssignmentGroup | undefined {
  if (!pending.isEditing || !pending.originalGroupId) return undefined;
  return groups.find(group => group.id === pending.originalGroupId);
}

/** A draft that holds nothing worth keeping: an empty new one, or changes that change nothing. */
export function holdsNothing(pending: PendingRoleAssignment, groups: RoleAssignmentGroup[]): boolean {
  if (pending.isEditing) {
    const group = editedGroup(pending, groups);
    return !!group && sameAsGroup(pending, group);
  }
  return isEmptyNewDraft(pending);
}

/** Removes the drafts that hold nothing and are older than a day; no other draft is removed by age. */
export function removeOldEmptyDrafts(guildId: string, groups: RoleAssignmentGroup[], now = Date.now()): number {
  const assignments = loadPendingAssignments(guildId);
  const kept = assignments.filter(a => !(holdsNothing(a, groups) && now - a.createdAt >= EMPTY_DRAFT_AGE_MS));
  const removed = assignments.length - kept.length;
  if (removed > 0) savePendingAssignments(guildId, kept);
  return removed;
}

/** Drafts that count against MAX_DRAFTS: every stored draft that holds something. */
export function countDrafts(guildId: string, groups: RoleAssignmentGroup[]): number {
  return loadPendingAssignments(guildId).filter(a => !holdsNothing(a, groups)).length;
}

export type GroupDraft = { pending: PendingRoleAssignment } | { full: true };

function isChangeDraftOf(pending: PendingRoleAssignment, groupId: string): boolean {
  return pending.id === groupId || (!!pending.isEditing && pending.originalGroupId === groupId);
}

/**
 * The one draft of a published group, stored under the group's id: the stored one when it was made from the group as it
 * is now, or a new copy of the group. Every other change draft of the group is removed.
 */
export function draftForGroup(guildId: string, userId: string, group: RoleAssignmentGroup, groups: RoleAssignmentGroup[]): GroupDraft {
  const assignments = loadPendingAssignments(guildId);
  const current = assignments.find(a => a.isEditing && a.originalGroupId === group.id && a.originalUpdatedAt === group.updatedAt);
  const kept = assignments.filter(a => a === current || !isChangeDraftOf(a, group.id));
  if (kept.length !== assignments.length) savePendingAssignments(guildId, kept);
  if (current) return { pending: current };
  if (countDrafts(guildId, groups) >= MAX_DRAFTS) return { full: true };
  const pending: PendingRoleAssignment = {
    ...copyOfGroup(group),
    id: group.id,
    guildId,
    creatorId: userId,
    createdAt: Date.now(),
    status: group.roles.length > 0 ? 'ready' : 'draft',
    isEditing: true,
    originalGroupId: group.id,
    originalUpdatedAt: group.updatedAt,
  };
  kept.push(pending);
  savePendingAssignments(guildId, kept);
  return { pending };
}

/** Stores what a draft holds as the one change draft of the group, made from the group as it is now. */
export function keepAsChangeDraft(guildId: string, content: PendingRoleAssignment, group: RoleAssignmentGroup): PendingRoleAssignment {
  const kept = loadPendingAssignments(guildId).filter(a => !isChangeDraftOf(a, group.id));
  const pending: PendingRoleAssignment = { ...content, id: group.id, isEditing: true, originalGroupId: group.id, originalUpdatedAt: group.updatedAt };
  kept.push(pending);
  savePendingAssignments(guildId, kept);
  return pending;
}

export function deleteDraftsOfGroup(guildId: string, groupId: string): void {
  const assignments = loadPendingAssignments(guildId);
  const kept = assignments.filter(a => !isChangeDraftOf(a, groupId));
  if (kept.length !== assignments.length) savePendingAssignments(guildId, kept);
}
