import { BoosterRoleSettings } from './settingsRead';

export const MODULE_NAME = 'booster-role';
export const DATA_FILE = 'given.json';

export interface GivenEntry {
  userId: string;
  roleId: string;
  boostStart: number;
}

export interface BoosterRoleFile {
  given: Record<string, GivenEntry>;
}

export interface MemberFacts {
  id: string;
  premiumSince: number | null;
  roleIds: readonly string[];
}

export function emptyFile(): BoosterRoleFile {
  return { given: {} };
}

export function entryKey(userId: string, roleId: string): string {
  return `${userId}:${roleId}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function normalizeFile(stored: unknown): BoosterRoleFile {
  const file = emptyFile();
  const given = isRecord(stored) ? stored.given : undefined;
  if (!isRecord(given)) return file;
  for (const value of Object.values(given)) {
    if (!isRecord(value)) continue;
    const { userId, roleId, boostStart } = value;
    if (typeof userId !== 'string' || typeof roleId !== 'string' || typeof boostStart !== 'number' || !Number.isFinite(boostStart)) continue;
    file.given[entryKey(userId, roleId)] = { userId, roleId, boostStart };
  }
  return file;
}

/** The same time of day `months` calendar months later in UTC; a day the target month lacks becomes its last day. */
export function addCalendarMonths(ms: number, months: number): number {
  const start = new Date(ms);
  const monthIndex = start.getUTCMonth() + months;
  const year = start.getUTCFullYear() + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    month,
    Math.min(start.getUTCDate(), lastDay),
    start.getUTCHours(),
    start.getUTCMinutes(),
    start.getUTCSeconds(),
    start.getUTCMilliseconds(),
  );
}

export type Decision = 'off' | 'not-boosting' | 'given-this-boost' | 'has-role' | 'record' | 'not-yet' | 'give';

/** 'record': the member is due and already holds the role, so this boost's turn is stored as used. */
export function decide(member: MemberFacts, settings: BoosterRoleSettings, file: BoosterRoleFile, now: number): Decision {
  if (!settings.enabled || settings.roleId === '') return 'off';
  if (member.premiumSince === null) return 'not-boosting';
  if (file.given[entryKey(member.id, settings.roleId)]?.boostStart === member.premiumSince) return 'given-this-boost';
  const due = settings.months === 0 || now >= addCalendarMonths(member.premiumSince, settings.months);
  if (member.roleIds.includes(settings.roleId)) return due ? 'record' : 'has-role';
  return due ? 'give' : 'not-yet';
}

export function recordGiven(file: BoosterRoleFile, userId: string, roleId: string, boostStart: number): void {
  file.given[entryKey(userId, roleId)] = { userId, roleId, boostStart };
}

/**
 * Drops the entries whose boost is over: the member is gone, no longer boosts, or boosts since another start.
 * An entry for a boost that began at or after `snapshotAt` is kept, since the member list cannot show it yet.
 */
export function dropEnded(file: BoosterRoleFile, boostStarts: ReadonlyMap<string, number | null>, snapshotAt: number): number {
  let dropped = 0;
  for (const [key, entry] of Object.entries(file.given)) {
    if (entry.boostStart >= snapshotAt) continue;
    if (boostStarts.get(entry.userId) === entry.boostStart) continue;
    delete file.given[key];
    dropped++;
  }
  return dropped;
}

export interface RoleFacts {
  isEveryone: boolean;
  managed: boolean;
  belowBot: boolean;
}

export type RoleProblem = 'missing' | 'everyone' | 'managed' | 'above-bot' | 'no-permission';

export function roleProblemOf(role: RoleFacts | null, botManagesRoles: boolean): RoleProblem | null {
  if (!role) return 'missing';
  if (role.isEveryone) return 'everyone';
  if (role.managed) return 'managed';
  if (!botManagesRoles) return 'no-permission';
  if (!role.belowBot) return 'above-bot';
  return null;
}

export const PROBLEM_TEXT: Record<RoleProblem, string> = {
  missing: 'the role no longer exists',
  everyone: 'it is @everyone',
  managed: 'Discord or another bot manages it',
  'no-permission': 'the bot does not have the Manage Roles permission',
  'above-bot': 'it is not below the bot\'s highest role',
};
