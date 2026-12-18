import { getModuleSetting } from '@internal/utils/settings/settingsStorage';
import { MODULE_NAME } from '../constants/prefixes';

const DEFAULT_MAX_GROUPS = 8;

export const groupLimit = {
  read: (guildId: string): number => getModuleSetting<number>(MODULE_NAME, 'limits.maxGroups', guildId) ?? DEFAULT_MAX_GROUPS,
};

export function getMaxGroups(guildId: string): number {
  return groupLimit.read(guildId);
}
