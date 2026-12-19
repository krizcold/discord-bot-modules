// The timestamp the command posts, the record of what a setup page already posted, and the zone used for a person with none

import { loadGlobalModuleData, saveGlobalModuleData } from '@internal/utils/dataManager';
import { getModuleSetting } from '@internal/utils/settings/settingsStorage';
import { DEFAULT_USER_PREFS, TimestampInput, UserTimestampPrefs } from '../types/timestamp';
import { calculateUnixTimestampFromPrefs, determineSmartFormat, formatTimestamp, getTimezoneDisplayFromPrefs } from './timeUtils';
import { isValidTimezone } from './timezoneUtils';

const MODULE_NAME = 'timestamp';
const POSTED_FILE = 'postedTimestamps.json';
const POSTED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const UTC_TEXT = /^UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?$/i;

type PostedStorage = Record<string, number>;

export function timestampText(input: TimestampInput, prefs: UserTimestampPrefs): string {
  return formatTimestamp(calculateUnixTimestampFromPrefs(input, prefs), determineSmartFormat(input));
}

export function nowTimestampText(): string {
  return formatTimestamp(Math.floor(Date.now() / 1000), determineSmartFormat({}));
}

/** Posts the timestamp publicly as a follow-up of the press, as the command posts it. */
export async function postTimestamp(interaction: any, content: string): Promise<void> {
  if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
  await interaction.followUp({ content, allowedMentions: { parse: [] } });
}

export function wasPosted(key: string): boolean {
  return key !== '' && loadGlobalModuleData<PostedStorage>(POSTED_FILE, MODULE_NAME, {})[key] !== undefined;
}

export function markPosted(key: string): void {
  if (key === '') return;
  const posted = loadGlobalModuleData<PostedStorage>(POSTED_FILE, MODULE_NAME, {});
  const now = Date.now();
  for (const [stored, at] of Object.entries(posted)) {
    if (now - at > POSTED_KEEP_MS) delete posted[stored];
  }
  posted[key] = now;
  saveGlobalModuleData(POSTED_FILE, MODULE_NAME, posted);
}

export function unmarkPosted(key: string): void {
  const posted = loadGlobalModuleData<PostedStorage>(POSTED_FILE, MODULE_NAME, {});
  if (posted[key] === undefined) return;
  delete posted[key];
  saveGlobalModuleData(POSTED_FILE, MODULE_NAME, posted);
}

/** The server's default zone from the settings; a value the bot cannot read counts as UTC. */
export function defaultZone(guildId: string | null | undefined): { prefs: UserTimestampPrefs; name: string } {
  const utc = { prefs: { ...DEFAULT_USER_PREFS, timezoneMethod: 'utc' as const, utcOffset: 0, minuteModifier: 0 }, name: 'UTC' };
  let value: unknown;
  try {
    value = getModuleSetting<string>(MODULE_NAME, 'defaultTimezone', guildId ?? null);
  } catch {
    return utc;
  }
  if (typeof value !== 'string') return utc;
  const text = value.trim();
  if (text === '' || text.toUpperCase() === 'UTC') return utc;

  const offset = UTC_TEXT.exec(text);
  if (offset) {
    const sign = offset[1] === '-' ? -1 : 1;
    const hours = parseInt(offset[2], 10);
    const minutes = offset[3] === undefined ? 0 : parseInt(offset[3], 10);
    if (hours > (sign > 0 ? 14 : 12) || ![0, 15, 30, 45].includes(minutes)) return utc;
    if (hours === 0 && minutes === 0) return utc;
    const name = `UTC${offset[1]}${hours}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
    return { prefs: { ...utc.prefs, utcOffset: sign * hours, minuteModifier: minutes }, name };
  }

  if (text.includes('/') && isValidTimezone(text)) {
    const prefs: UserTimestampPrefs = { ...utc.prefs, timezoneMethod: 'region', ianaTimezone: text };
    return { prefs, name: getTimezoneDisplayFromPrefs(prefs) };
  }
  return utc;
}

/** The timestamp for a person with no zone, read in the server's default, with the line that says so. */
export function defaultZoneText(input: TimestampInput, guildId: string | null | undefined): string {
  const zone = defaultZone(guildId);
  return `${timestampText(input, zone.prefs)}\n-# ⚠️ Read in ${zone.name}, as you have no time zone set. Set yours with \`/timestamp\`.`;
}
