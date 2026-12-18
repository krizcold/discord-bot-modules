import { randomUUID } from 'crypto';
import { loadModuleData, saveModuleData } from '@internal/utils/dataManager';
import { StoredPendingGiveaway, PendingGiveawayData } from './types';
import { isReadyToStart } from './form/status';

const MODULE_NAME = 'giveaway';
const PENDING_FILE = 'pending-giveaways.json';

/** Where the drafts are read and written; the tests put a store in memory here. */
export const pendingStore = {
  load: (guildId: string): StoredPendingGiveaway[] => loadModuleData<StoredPendingGiveaway[]>(PENDING_FILE, guildId, MODULE_NAME, []),
  save: (guildId: string, giveaways: StoredPendingGiveaway[]): boolean => saveModuleData(PENDING_FILE, guildId, MODULE_NAME, giveaways),
};

/**
 * Load all pending giveaways for a guild
 */
export function loadPendingGiveaways(guildId: string): StoredPendingGiveaway[] {
  return pendingStore.load(guildId);
}

/**
 * Save all pending giveaways for a guild
 */
function savePendingGiveaways(guildId: string, giveaways: StoredPendingGiveaway[]): boolean {
  return pendingStore.save(guildId, giveaways);
}

/**
 * Get a single pending giveaway by ID
 */
export function getPendingGiveaway(guildId: string, pendingId: string): StoredPendingGiveaway | null {
  const giveaways = loadPendingGiveaways(guildId);
  return giveaways.find(g => g.id === pendingId) || null;
}

const DRAFT_DEFAULTS = {
  status: 'draft',
  title: 'Untitled Giveaway',
  prizes: [],
  durationMs: 3600000,
  winnerCount: 1,
  entryMode: 'button',
  participants: [],
  winners: [],
  ended: false,
  cancelled: false,
} as const;

const IDENTITY_KEYS = new Set(['id', 'guildId', 'createdAt', 'createdBy', 'status']);

/** True when the draft holds nothing but what Create put in it: no field changed and no refused value kept. */
export function isUntouchedDraft(pending: StoredPendingGiveaway): boolean {
  const defaults = DRAFT_DEFAULTS as Record<string, unknown>;
  return Object.entries(pending).every(([key, value]) =>
    IDENTITY_KEYS.has(key) || value === undefined || JSON.stringify(value) === JSON.stringify(defaults[key]));
}

/**
 * Create a new pending giveaway with default values
 */
export function createPendingGiveaway(guildId: string, userId: string): StoredPendingGiveaway {
  const pending: StoredPendingGiveaway = {
    ...structuredClone(DRAFT_DEFAULTS) as unknown as Omit<StoredPendingGiveaway, 'id' | 'guildId' | 'createdAt' | 'createdBy'>,
    id: randomUUID(),
    guildId,
    createdAt: Date.now(),
    createdBy: userId,
  };

  const giveaways = loadPendingGiveaways(guildId);
  giveaways.push(pending);
  savePendingGiveaways(guildId, giveaways);

  return pending;
}

/**
 * Update a pending giveaway
 */
export function updatePendingGiveaway(
  guildId: string,
  pendingId: string,
  updates: Partial<StoredPendingGiveaway>
): StoredPendingGiveaway | null {
  const giveaways = loadPendingGiveaways(guildId);
  const index = giveaways.findIndex(g => g.id === pendingId);

  if (index === -1) {
    return null;
  }

  // Merge updates
  giveaways[index] = { ...giveaways[index], ...updates };

  // Auto-determine status based on required fields using shared validation
  // Only auto-update status if not manually set to 'ready'
  if (updates.status !== 'ready') {
    giveaways[index].status = isReadyToStart(giveaways[index]) ? 'ready' : 'draft';
  }

  savePendingGiveaways(guildId, giveaways);
  return giveaways[index];
}

/**
 * Delete a pending giveaway; false when it is not there or the delete was not saved
 */
export function deletePendingGiveaway(guildId: string, pendingId: string): boolean {
  const giveaways = loadPendingGiveaways(guildId);
  const index = giveaways.findIndex(g => g.id === pendingId);

  if (index === -1) {
    return false;
  }

  giveaways.splice(index, 1);
  return savePendingGiveaways(guildId, giveaways);
}

/**
 * Get all "ready" pending giveaways (ready to start)
 */
export function getReadyGiveaways(guildId: string): StoredPendingGiveaway[] {
  const giveaways = loadPendingGiveaways(guildId);
  return giveaways.filter(g => g.status === 'ready');
}

/**
 * Check if a pending giveaway has a prize set
 */
export function hasPrizeSet(pending: StoredPendingGiveaway | null): boolean {
  if (!pending) return false;
  const prize = pending.prizes?.[0];
  return !!(prize && prize.trim().length > 0);
}

/**
 * Check if a pending giveaway is ready to start
 */
export function isPendingReady(pending: StoredPendingGiveaway | null): boolean {
  if (!pending) return false;
  return pending.status === 'ready';
}
