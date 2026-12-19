// What the panels need between two presses travels at the end of their ids, so a press after a restart works and two open panels never mix

import { DateFormatOption, TimeFormatOption, TimestampInput, TimestampSessionState, TimezoneRegion, UserTimestampPrefs } from '../types/timestamp';
import { TIMEZONE_REGIONS, getCuratedTimezonesForRegion, getRegionFromTimezone } from './timezoneUtils';

const INPUT_FIELDS = ['hour', 'minute', 'second', 'day', 'month', 'year'] as const;
const TIME_CODES: Record<TimeFormatOption, string> = { none: 'n', short: 's', long: 'l' };
const DATE_CODES: Record<DateFormatOption, string> = { none: 'n', short: 's', long: 'l', full: 'f' };
const MAIN_TOKEN = /^(\d*)\.(\d*)\.(\d*)\.(\d*)\.(\d*)\.(\d*)\.([nsl][nslf][01])?$/;
const PAGE_TOKEN = /^([pmb])\.([0-9a-z]*)\.(\d?)\.([cu]?)\.(\d*)\.(\d*)\.(.*)$/;
const UTC_SHIFT = 12;

/** The main panel's state: the values, and the chosen formats once the panel has drawn them. */
export interface MainToken {
  input: TimestampInput;
  formats?: Omit<TimestampSessionState, 'input'>;
}

/** Where the setup page goes after Save: post the values (p), open the main panel (m), or go back to the main panel it came from (b). */
export type PageKind = 'p' | 'm' | 'b';

export type ZonePick =
  | { kind: 'city'; ianaTimezone: string }
  | { kind: 'utc'; utcOffset?: number; minuteModifier: number };

export interface PageToken {
  kind: PageKind;
  key: string;
  region?: TimezoneRegion;
  zone?: ZonePick;
  main: MainToken;
}

export function encodeMain(token: MainToken): string {
  const values = INPUT_FIELDS.map(field => token.input[field] ?? '');
  const f = token.formats;
  const formats = f ? `${TIME_CODES[f.timeFormat]}${DATE_CODES[f.dateFormat]}${f.relative ? 1 : 0}` : '';
  return [...values, formats].join('.');
}

export function decodeMain(text: string): MainToken | null {
  const match = MAIN_TOKEN.exec(text);
  if (!match) return null;
  const input: TimestampInput = {};
  INPUT_FIELDS.forEach((field, index) => {
    if (match[index + 1] !== '') input[field] = parseInt(match[index + 1], 10);
  });
  const codes = match[7];
  if (!codes) return { input };
  const timeFormat = (Object.keys(TIME_CODES) as TimeFormatOption[]).find(k => TIME_CODES[k] === codes[0])!;
  const dateFormat = (Object.keys(DATE_CODES) as DateFormatOption[]).find(k => DATE_CODES[k] === codes[1])!;
  return { input, formats: { timeFormat, dateFormat, relative: codes[2] === '1' } };
}

function regionIndex(region: TimezoneRegion): number {
  return TIMEZONE_REGIONS.findIndex(r => r.value === region);
}

export function encodePage(token: PageToken): string {
  let zoneKind = '';
  let a = '';
  let b = '';
  if (token.zone?.kind === 'city') {
    const region = getRegionFromTimezone(token.zone.ianaTimezone);
    const city = region ? getCuratedTimezonesForRegion(region).indexOf(token.zone.ianaTimezone) : -1;
    if (region && city >= 0) {
      zoneKind = 'c';
      a = String(regionIndex(region));
      b = String(city);
    }
  } else if (token.zone?.kind === 'utc') {
    zoneKind = 'u';
    a = token.zone.utcOffset === undefined ? '' : String(token.zone.utcOffset + UTC_SHIFT);
    b = String(token.zone.minuteModifier);
  }
  const region = token.region ? String(regionIndex(token.region)) : '';
  return [token.kind, token.key, region, zoneKind, a, b, encodeMain(token.main)].join('.');
}

export function decodePage(text: string): PageToken | null {
  const match = PAGE_TOKEN.exec(text);
  if (!match) return null;
  const main = decodeMain(match[7]);
  if (!main) return null;
  const token: PageToken = { kind: match[1] as PageKind, key: match[2], main };
  if (match[3] !== '') token.region = TIMEZONE_REGIONS[parseInt(match[3], 10)]?.value;
  if (match[4] === 'c') {
    const region = TIMEZONE_REGIONS[parseInt(match[5], 10)]?.value;
    const city = region ? getCuratedTimezonesForRegion(region)[parseInt(match[6], 10)] : undefined;
    if (city) token.zone = { kind: 'city', ianaTimezone: city };
  } else if (match[4] === 'u') {
    const minute = parseInt(match[6], 10);
    token.zone = {
      kind: 'utc',
      utcOffset: match[5] === '' ? undefined : parseInt(match[5], 10) - UTC_SHIFT,
      minuteModifier: isNaN(minute) ? 0 : minute,
    };
  }
  return token;
}

/** The zone a page's picks name, or null while the person has not picked one. */
export function pickedPrefs(zone: ZonePick | undefined, base: UserTimestampPrefs): UserTimestampPrefs | null {
  if (zone?.kind === 'city') return { ...base, timezoneMethod: 'region', ianaTimezone: zone.ianaTimezone };
  if (zone?.kind === 'utc' && zone.utcOffset !== undefined) {
    return { ...base, timezoneMethod: 'utc', utcOffset: zone.utcOffset, minuteModifier: zone.minuteModifier };
  }
  return null;
}

/** The stored zone as a page's first picks. */
export function zoneOfPrefs(prefs: UserTimestampPrefs): ZonePick | undefined {
  if (!prefs.setupComplete) return undefined;
  if (prefs.timezoneMethod === 'region' && prefs.ianaTimezone) return { kind: 'city', ianaTimezone: prefs.ianaTimezone };
  return { kind: 'utc', utcOffset: prefs.utcOffset, minuteModifier: prefs.minuteModifier };
}

/** Splits a pressed id part into its action and the token at its end; an id without a token keeps its whole text as the action. */
export function splitToken<T>(id: string | undefined, decode: (text: string) => T | null): { action: string; token: T | null } {
  if (!id) return { action: '', token: null };
  const index = id.lastIndexOf('_');
  if (index < 0) return { action: id, token: null };
  const token = decode(id.slice(index + 1));
  return token ? { action: id.slice(0, index), token } : { action: id, token: null };
}

/** An interaction id, shorter, as the key that lets a page post its timestamp once. */
export function shortKey(interactionId: string): string {
  try {
    return BigInt(interactionId).toString(36);
  } catch {
    return '';
  }
}
