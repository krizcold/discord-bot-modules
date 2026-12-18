/**
 * Response Manager Storage Utilities
 */

import { deleteModuleData, listGuildDataFiles, loadModuleData, saveModuleData } from '@internal/utils/dataManager';
import { getModuleSetting } from '@internal/utils/settings/settingsStorage';
import {
  ResponseGroup,
  ResponseManagerStorage,
  createDefaultStorage,
} from '../types/responseManager';
import { DEFAULT_MAX_GROUPS } from '../panels/constants';
import { answeredPrefix, describeError } from './answered';

export const MODULE_NAME = 'response-manager';
const STORAGE_FILE = 'groups.json';

/**
 * Get max groups from settings (with default fallback)
 */
function getMaxGroups(guildId: string): number {
  return getModuleSetting<number>(MODULE_NAME, 'maxGroups', guildId) ?? DEFAULT_MAX_GROUPS;
}

/**
 * Load response groups for a guild
 */
export function loadGroups(guildId: string): ResponseManagerStorage {
  return loadModuleData<ResponseManagerStorage>(
    STORAGE_FILE,
    guildId,
    MODULE_NAME,
    createDefaultStorage()
  );
}

/**
 * Save response groups for a guild
 */
export function saveGroups(guildId: string, storage: ResponseManagerStorage): void {
  saveModuleData(STORAGE_FILE, guildId, MODULE_NAME, storage);
}

/**
 * Get all groups for a guild
 */
export function getAllGroups(guildId: string): ResponseGroup[] {
  return loadGroups(guildId).groups;
}

/**
 * Get enabled groups for a guild
 */
export function getEnabledGroups(guildId: string): ResponseGroup[] {
  return getAllGroups(guildId).filter(g => g.enabled);
}

/**
 * Get a specific group by ID
 */
export function getGroup(guildId: string, groupId: string): ResponseGroup | undefined {
  return getAllGroups(guildId).find(g => g.id === groupId);
}

/**
 * Create a new group
 */
export function createGroup(guildId: string, group: Partial<ResponseGroup>): ResponseGroup | null {
  const storage = loadGroups(guildId);
  const maxGroups = getMaxGroups(guildId);

  if (storage.groups.length >= maxGroups) {
    return null;
  }

  const newGroup: ResponseGroup = {
    id: generateGroupId(),
    name: group.name || 'New Group',
    enabled: group.enabled ?? true,
    keywords: group.keywords || [],
    matchMode: group.matchMode || 'word',
    responseType: group.responseType || 'react',
    responses: group.responses || [],
    selectionMode: group.selectionMode || 'random',
    enabledChannels: group.enabledChannels || [],
    commandName: group.commandName,
    argumentMapping: group.argumentMapping,
    groupCooldown: group.groupCooldown || { charges: 0, reloadSeconds: 1 },
    keywordCooldown: group.keywordCooldown || { charges: 0, reloadSeconds: 0 },
    cooldownTyped: group.cooldownTyped,
    trackHistory: group.trackHistory,
    oncePerMember: group.oncePerMember === true,
  };

  storage.groups.push(newGroup);
  saveGroups(guildId, storage);

  return newGroup;
}

/**
 * Update an existing group
 */
export function updateGroup(guildId: string, groupId: string, updates: Partial<ResponseGroup>): ResponseGroup | null {
  const storage = loadGroups(guildId);
  const index = storage.groups.findIndex(g => g.id === groupId);

  if (index === -1) {
    return null;
  }

  storage.groups[index] = {
    ...storage.groups[index],
    ...updates,
    id: groupId, // Prevent ID change
  };

  saveGroups(guildId, storage);
  return storage.groups[index];
}

/**
 * Delete a group
 */
export function deleteGroup(guildId: string, groupId: string): boolean {
  const storage = loadGroups(guildId);
  const index = storage.groups.findIndex(g => g.id === groupId);

  if (index === -1) {
    return false;
  }

  storage.groups.splice(index, 1);
  saveGroups(guildId, storage);
  deleteAnswered(guildId, groupId);
  return true;
}

function deleteAnswered(guildId: string, groupId: string): void {
  const prefix = answeredPrefix(groupId);
  try {
    const files = listGuildDataFiles(guildId, MODULE_NAME).filter(name => name.startsWith(prefix));
    const kept = files.filter(name => !deleteModuleData(name, guildId, MODULE_NAME)).length;
    if (kept > 0) {
      console.warn(`[ResponseManager] ${kept} of ${files.length} records of who a deleted group answered were not deleted`);
    }
  } catch (error) {
    console.warn(`[ResponseManager] The record of who a deleted group answered was not deleted: ${describeError(error)}`);
  }
}

/**
 * Toggle group enabled state
 */
export function toggleGroup(guildId: string, groupId: string): boolean | null {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);

  if (!group) {
    return null;
  }

  group.enabled = !group.enabled;
  saveGroups(guildId, storage);
  return group.enabled;
}

/**
 * Update sequence index for sequential selection mode
 */
export function updateSequenceIndex(guildId: string, groupId: string, newIndex: number): void {
  const storage = loadGroups(guildId);
  const group = storage.groups.find(g => g.id === groupId);

  if (group) {
    group.lastSequenceIndex = newIndex;
    saveGroups(guildId, storage);
  }
}

/**
 * Generate a unique group ID
 */
function generateGroupId(): string {
  return `grp_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
}

/**
 * Check if a group name already exists
 */
export function groupNameExists(guildId: string, name: string, excludeId?: string): boolean {
  return getAllGroups(guildId).some(g =>
    g.name.toLowerCase() === name.toLowerCase() && g.id !== excludeId
  );
}
