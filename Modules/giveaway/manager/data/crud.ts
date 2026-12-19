import { Giveaway } from '@bot/types/commandTypes';
import type { GiveawayRecord } from '../../types';
import { loadModuleData, saveModuleData } from '@internal/utils/dataManager';
import { giveawaysCache, cacheLoaded, activeTimers } from '../cache';
import { createLogger } from '@internal/utils/logger';

const logger = createLogger('Giveaway');

/** Where the giveaways are read and written; the tests put a store in memory here. */
export const giveawayStore = {
  load: (guildId: string): Giveaway[] => loadModuleData<Giveaway[]>('giveaways.json', guildId, 'giveaway', []),
  save: (guildId: string, giveaways: Giveaway[]): boolean => saveModuleData('giveaways.json', guildId, 'giveaway', giveaways),
};

/**
 * Load giveaways from data manager (guild-specific)
 */
function loadGiveaways(guildId: string, forceReload = false): Giveaway[] {
  if (cacheLoaded.has(guildId) && !forceReload) {
    return giveawaysCache.get(guildId) || [];
  }

  const giveaways: Giveaway[] = giveawayStore.load(guildId);

  giveawaysCache.set(guildId, giveaways);
  cacheLoaded.add(guildId);

  return giveaways;
}

/**
 * Save giveaways to data manager (guild-specific)
 */
function saveGiveaways(guildId: string): boolean {
  const giveaways = giveawaysCache.get(guildId) || [];
  return giveawayStore.save(guildId, giveaways);
}

export function addGiveaway(giveawayData: GiveawayRecord, guildId: string): GiveawayRecord | null {
  const giveaways = loadGiveaways(guildId);

  if (giveaways.some(g => g.id === giveawayData.id)) {
    logger.warn(`Rejected giveaway with duplicate ID: ${giveawayData.id}`);
    return null;
  }
  if (giveawayData.entryMode === 'trivia' && (giveawayData.maxTriviaAttempts === undefined || giveawayData.maxTriviaAttempts === 0)) {
    giveawayData.maxTriviaAttempts = -1;
  }

  giveaways.push(giveawayData);
  giveawaysCache.set(guildId, giveaways);
  if (!saveGiveaways(guildId)) {
    giveawaysCache.set(guildId, giveaways.filter(g => g !== giveawayData));
    logger.warn(`Giveaway ${giveawayData.id} was not saved: the data layer refused the write`);
    return null;
  }

  logger.info(`Added new giveaway: ${giveawayData.id} (${giveawayData.title})`);
  return giveawayData;
}

export function getGiveaway(giveawayId: string, guildId: string): GiveawayRecord | undefined {
  const giveaways = loadGiveaways(guildId);
  return giveaways.find(g => g.id === giveawayId);
}

export function updateGiveaway(giveawayId: string, updatedData: Partial<GiveawayRecord>, guildId: string): boolean {
  const giveaways = loadGiveaways(guildId);

  const index = giveaways.findIndex(g => g.id === giveawayId);
  if (index === -1) return false;

  giveaways[index] = { ...giveaways[index], ...updatedData };
  giveawaysCache.set(guildId, giveaways);
  saveGiveaways(guildId);

  return true;
}

export function removeGiveaway(giveawayId: string, guildId: string): boolean {
  const giveaways = loadGiveaways(guildId);

  const initialLength = giveaways.length;
  const filtered = giveaways.filter(g => g.id !== giveawayId);

  if (activeTimers.has(giveawayId)) {
    clearTimeout(activeTimers.get(giveawayId));
    activeTimers.delete(giveawayId);
  }

  if (filtered.length < initialLength) {
    giveawaysCache.set(guildId, filtered);
    saveGiveaways(guildId);
    return true;
  }
  return false;
}

export function getAllGiveaways(guildId: string, activeOnly = false): Giveaway[] {
  let filtered = loadGiveaways(guildId);

  if (activeOnly) {
    const now = Date.now();
    filtered = filtered.filter(g => !g.ended && !g.cancelled && g.endTime > now);
  }

  // Sort by startTime descending (newer first)
  return filtered.sort((a, b) => b.startTime - a.startTime);
}

export function addParticipant(giveawayId: string, userId: string, guildId: string): boolean {
  const giveaway = getGiveaway(giveawayId, guildId);
  if (!giveaway || giveaway.ended || giveaway.cancelled || giveaway.endTime <= Date.now()) return false;
  if (giveaway.participants.includes(userId)) return false;
  giveaway.participants.push(userId);
  return updateGiveaway(giveawayId, { participants: giveaway.participants }, guildId);
}

export function removeParticipant(giveawayId: string, userId: string, guildId: string): boolean {
  const giveaway = getGiveaway(giveawayId, guildId);
  if (!giveaway || giveaway.ended || giveaway.cancelled || giveaway.endTime <= Date.now()) return false;
  if (!giveaway.participants.includes(userId)) return false;
  const participants = giveaway.participants.filter(id => id !== userId);
  return updateGiveaway(giveawayId, { participants }, guildId);
}
