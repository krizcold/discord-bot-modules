/**
 * Panel State Management
 *
 * Tracks per-user panel state like current page, editing group, etc.
 */

import { ResponseManagerPanelState, createDefaultGroup } from '../types/responseManager';

// In-memory state storage (keyed by `${guildId}:${userId}`)
const panelStates = new Map<string, ResponseManagerPanelState>();

// State expiry time (30 minutes)
const STATE_EXPIRY_MS = 30 * 60 * 1000;

interface StateEntry {
  state: ResponseManagerPanelState;
  timestamp: number;
}

const stateEntries = new Map<string, StateEntry>();

/**
 * Get state key for a user in a guild
 */
function getKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

/**
 * Get panel state for a user
 */
export function getPanelState(guildId: string, userId: string): ResponseManagerPanelState {
  const key = getKey(guildId, userId);
  const entry = stateEntries.get(key);

  if (entry && Date.now() - entry.timestamp < STATE_EXPIRY_MS) {
    return entry.state;
  }

  // Return default state
  return {
    currentPage: 1,
  };
}

/**
 * Set panel state for a user
 */
export function setPanelState(guildId: string, userId: string, state: ResponseManagerPanelState): void {
  const key = getKey(guildId, userId);
  stateEntries.set(key, {
    state,
    timestamp: Date.now(),
  });
}

/**
 * Update partial panel state
 */
export function updatePanelState(
  guildId: string,
  userId: string,
  updates: Partial<ResponseManagerPanelState>
): ResponseManagerPanelState {
  const current = getPanelState(guildId, userId);
  const updated = { ...current, ...updates };
  setPanelState(guildId, userId, updated);
  return updated;
}

/**
 * Clear panel state for a user
 */
export function clearPanelState(guildId: string, userId: string): void {
  const key = getKey(guildId, userId);
  stateEntries.delete(key);
}

/**
 * Get current page for a user
 */
export function getCurrentPage(guildId: string, userId: string): number {
  return getPanelState(guildId, userId).currentPage;
}

/**
 * Set current page for a user
 */
export function setCurrentPage(guildId: string, userId: string, page: number): void {
  updatePanelState(guildId, userId, { currentPage: page });
}

/**
 * Get editing group ID
 */
export function getEditingGroupId(guildId: string, userId: string): string | undefined {
  return getPanelState(guildId, userId).editingGroupId;
}

/**
 * Set editing group ID
 */
export function setEditingGroupId(guildId: string, userId: string, groupId: string | undefined): void {
  updatePanelState(guildId, userId, { editingGroupId: groupId });
}

/** New Group: an empty group under a key of its own, with nothing kept from the group or the draft before it. */
export function startDraft(guildId: string, userId: string): void {
  updatePanelState(guildId, userId, {
    editingGroupId: undefined,
    pendingGroup: createDefaultGroup(),
    draftId: `draft_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`,
    createdFromDraft: undefined,
    refusedResponse: undefined,
    responsesPage: 0,
    keywordsPage: 0,
  });
}

/** Edit on the list: the stored group, opened at the first page of its answers. A refused text stays, keyed by its group. */
export function openGroup(guildId: string, userId: string, groupId: string): void {
  updatePanelState(guildId, userId, {
    editingGroupId: groupId,
    pendingGroup: undefined,
    draftId: undefined,
    createdFromDraft: undefined,
    responsesPage: 0,
    keywordsPage: 0,
  });
}

/** The group the panels show: the stored group's id, or the key of the new group. */
export function groupKeyOf(guildId: string, userId: string): string {
  const state = getPanelState(guildId, userId);
  return state.editingGroupId ?? state.draftId ?? 'new';
}

/** Whether a pop-up's key names the group the panels show, under its present key or the one it had before Create. */
export function isOpenGroup(guildId: string, userId: string, key: string): boolean {
  return key === groupKeyOf(guildId, userId) || key === getPanelState(guildId, userId).createdFromDraft;
}

/** A pop-up's id names the group it was opened for, so a pop-up sent after another group was opened changes nothing. */
export function formIdOf(guildId: string, userId: string, base: string): string {
  return `${base}_${groupKeyOf(guildId, userId)}`;
}

/** The key of the group a sent pop-up of this form was opened for, or null when the id is not this form. */
export function formKeyOf(modalId: string, base: string): string | null {
  return modalId.startsWith(`${base}_`) ? modalId.slice(base.length + 1) : null;
}

/** The warning for a pop-up opened for another group, with what was typed in it so nothing is lost. */
export function otherGroupWarning(typed: string): { type: 'warning'; message: string } {
  const text = typed.trim();
  return {
    type: 'warning',
    message: `Nothing was changed: that pop-up was opened for another group, which is no longer the one open here.${text ? ` What you typed: ${text.slice(0, 1800)}` : ''}`,
  };
}

/**
 * Clean up expired states (call periodically)
 */
export function cleanupExpiredStates(): void {
  const now = Date.now();
  for (const [key, entry] of stateEntries.entries()) {
    if (now - entry.timestamp >= STATE_EXPIRY_MS) {
      stateEntries.delete(key);
    }
  }
}

// Cleanup every 10 minutes
setInterval(cleanupExpiredStates, 10 * 60 * 1000);
