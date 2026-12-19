/**
 * Readers for what people type in the panels' forms, and the list of kept values that cannot be used.
 * A value that cannot be used is stored as typed (GroupTyped, MessageTyped, MessageDesign.invalid) and its
 * reason is read again here whenever a panel is drawn.
 */

import { validateAndSanitizeJson } from '@internal/utils/json';
import { GroupTyped, ScheduledGroup } from '../types/scheduled';
import { Resolve, checkImageUrl, checkMessage, checkMessageEntries, draftProblems, messagesVersion, readInterval } from './checks';
import { designProblems } from './designForm';

export type Read<T> = { ok: true; value: T } | { ok: false; reason: string };

export const NAME_MAX = 50;

export function readName(typed: string, otherNames: string[]): Read<string> {
  const name = typed.trim();
  if (!name) return { ok: false, reason: 'The name is empty.' };
  if (name.length > NAME_MAX) return { ok: false, reason: `The name is ${name.length} characters; ${NAME_MAX} at most.` };
  if (otherNames.some(other => other.trim().toLowerCase() === name.toLowerCase())) {
    return { ok: false, reason: 'Another group has this name.' };
  }
  return { ok: true, value: name };
}

export function readTime(typed: string): Read<{ hour: number; minute: number }> {
  const match = /^(\d{1,2})(?:[:.h](\d{2}))?$/i.exec(typed.trim());
  const hour = match ? Number(match[1]) : NaN;
  const minute = match ? Number(match[2] ?? '0') : NaN;
  if (!match || hour > 23 || minute > 59) {
    return { ok: false, reason: 'Type a time of day from 00:00 to 23:59, such as 09:30.' };
  }
  return { ok: true, value: { hour, minute } };
}

export function readDayOfMonth(typed: string): Read<number> {
  const text = typed.trim();
  const day = /^\d{1,2}$/.test(text) ? Number(text) : NaN;
  if (!(day >= 1 && day <= 31)) return { ok: false, reason: 'Type a day of the month from 1 to 31.' };
  return { ok: true, value: day };
}

export function readPercent(typed: string): Read<number> {
  const text = typed.trim().replace(/%$/, '').trim();
  const percent = /^\d{1,3}$/.test(text) ? Number(text) : NaN;
  if (!(percent >= 0 && percent <= 100)) return { ok: false, reason: 'Type a whole number from 0 to 100.' };
  return { ok: true, value: percent };
}

export function readSentCount(typed: string): Read<number> {
  const text = typed.trim();
  if (!/^\d{1,9}$/.test(text)) return { ok: false, reason: 'Times sent is a whole number from 0.' };
  return { ok: true, value: Number(text) };
}

export function readImage(typed: string): Read<string | undefined> {
  const text = typed.trim();
  if (!text) return { ok: true, value: undefined };
  const problem = checkImageUrl(text);
  return problem ? { ok: false, reason: problem } : { ok: true, value: text };
}

export const BULK_STALE = 'The messages changed after this text was typed (a send or another admin), so saving it would undo that. Copy what you need, press Discard, and Edit opens with the current list.';

export const BULK_NOW_VALID = 'Nothing in this text would be refused now, and the messages are as they were when it was typed. Edit opens with it; send the form to save it.';

export const BULK_UNKNOWN_BASE = 'It is not known which list this text was typed over, so it may undo a change made since. Compare it with the current list before you send it again.';

/**
 * Why a kept Bulk Edit text was not saved, read again from the text and the group as they are now. A text typed over
 * a list that has changed since (group.invalid.bulkVersion) can no longer be saved, and says so.
 */
export function bulkReason(group: ScheduledGroup, text: string, maxMessages: number, resolve?: Resolve): string {
  const base = group.invalid?.bulkVersion;
  const parsed = validateAndSanitizeJson(text, { requiredType: 'array' });
  const read = parsed.valid ? checkMessageEntries(parsed.data, { design: group.design, maxMessages, resolve }) : null;
  const problems = !parsed.valid ? [parsed.error] : read && !read.ok ? read.problems : [];
  if (base !== undefined && base !== messagesVersion(group)) problems.unshift(BULK_STALE);
  if (problems.length > 0) return problems.join('\n');
  return base === undefined ? BULK_UNKNOWN_BASE : BULK_NOW_VALID;
}

export interface TypedProblem {
  /** The field's name as the panel shows it. */
  field: string;
  typed: string;
  reason: string;
  messageId?: string;
}

const KEPT_UNUSED = 'Kept from the form and not in use: open the form and send it to use it.';

const GROUP_FIELDS: Array<[keyof GroupTyped, string]> = [
  ['name', 'Name'],
  ['time', 'Time'],
  ['interval', 'Interval'],
  ['dayOfMonth', 'Day of month'],
  ['randomPercent', 'Random pool'],
];

/** Whether a kept value applies to the group as it is set now: an interval only counts for an interval schedule. */
function applies(group: ScheduledGroup, key: keyof GroupTyped): boolean {
  if (key === 'interval') return group.schedule.type === 'hourly' || group.schedule.type === 'custom';
  if (key === 'dayOfMonth') return group.schedule.type === 'monthly';
  if (key === 'randomPercent') return group.selectionMode === 'random';
  return true;
}

function groupFieldReason(group: ScheduledGroup, key: keyof GroupTyped, typed: string, otherNames: string[]): string | null {
  let read: Read<unknown>;
  switch (key) {
    case 'name': read = readName(typed, otherNames); break;
    case 'time': read = readTime(typed); break;
    case 'dayOfMonth': read = readDayOfMonth(typed); break;
    case 'randomPercent': read = readPercent(typed); break;
    case 'interval': {
      const interval = readInterval(group.schedule.type === 'hourly' ? 'hourly' : 'custom', typed);
      read = interval.ok ? { ok: true, value: interval.ms } : { ok: false, reason: interval.problem };
      break;
    }
    default: return null;
  }
  return read.ok ? KEPT_UNUSED : read.reason;
}

/** The kept value of one group field and why it is not used, or null when nothing is kept for it. */
export function groupFieldProblem(group: ScheduledGroup, key: keyof GroupTyped, otherNames: string[]): TypedProblem | null {
  const typed = group.invalid?.[key];
  const label = GROUP_FIELDS.find(([k]) => k === key)?.[1];
  if (typed === undefined || !label || !applies(group, key)) return null;
  const reason = groupFieldReason(group, key, typed, otherNames);
  return reason ? { field: label, typed, reason } : null;
}

/** Why a kept Add Message was not added. */
export function newMessageReason(group: ScheduledGroup, maxMessages: number, resolve?: Resolve): string | null {
  const content = group.invalid?.newContent;
  if (content === undefined) return null;
  const image = group.invalid?.newImage;
  if (group.messages.length >= maxMessages) return `The group has ${group.messages.length} messages; this server allows ${maxMessages}.`;
  return checkMessage(group.design, { content, image: image || undefined }, resolve).problem ?? KEPT_UNUSED;
}

/** Why a message's kept Edit Message values are not used; one entry per field. */
export function messageTypedProblems(group: ScheduledGroup, messageId: string, resolve?: Resolve): TypedProblem[] {
  const message = group.messages.find(m => m.id === messageId);
  const typed = message?.invalid;
  if (!message || !typed) return [];
  const problems: TypedProblem[] = [];
  let image = message.image;
  if (typed.image !== undefined) {
    const read = readImage(typed.image);
    problems.push({ field: 'Image', typed: typed.image, reason: read.ok ? KEPT_UNUSED : read.reason, messageId });
    if (read.ok) image = read.value;
  }
  if (typed.content !== undefined) {
    const problem = checkMessage(group.design, { content: typed.content, image }, resolve).problem;
    problems.push({ field: 'Text', typed: typed.content, reason: problem ?? KEPT_UNUSED, messageId });
  }
  if (typed.sentCount !== undefined) {
    const read = readSentCount(typed.sentCount);
    problems.push({ field: 'Times sent', typed: typed.sentCount, reason: read.ok ? KEPT_UNUSED : read.reason, messageId });
  }
  return problems;
}

/**
 * Every kept value of a group that cannot be used, as the status lines name them: group fields, Add Message,
 * Bulk Edit, each message's Edit Message, and the Design colour and image.
 */
export function allTypedProblems(group: ScheduledGroup, otherNames: string[], maxMessages: number, resolve?: Resolve): TypedProblem[] {
  const problems: TypedProblem[] = [];
  for (const [key] of GROUP_FIELDS) {
    const problem = groupFieldProblem(group, key, otherNames);
    if (problem) problems.push(problem);
  }
  const newReason = newMessageReason(group, maxMessages, resolve);
  if (newReason) problems.push({ field: 'New message', typed: group.invalid!.newContent!, reason: newReason });
  if (group.invalid?.bulk !== undefined) {
    problems.push({ field: 'Bulk Edit', typed: group.invalid.bulk, reason: bulkReason(group, group.invalid.bulk, maxMessages, resolve) });
  }
  group.messages.forEach((message, index) => {
    for (const problem of messageTypedProblems(group, message.id, resolve)) {
      problems.push({ ...problem, field: `Message ${index + 1} ${problem.field.toLowerCase()}` });
    }
  });
  if (group.design?.messageType === 'embed') {
    for (const problem of designProblems(group.design)) {
      problems.push({ field: problem.field === 'color' ? 'Design color' : 'Design image', typed: problem.typed, reason: problem.reason });
    }
  }
  return problems;
}

/** Everything that keeps a draft from being created: what it lacks, and each kept value that cannot be used. */
export function draftBlockers(group: ScheduledGroup, otherNames: string[], maxMessages: number, resolve?: Resolve): string[] {
  const typed = allTypedProblems(group, otherNames, maxMessages, resolve);
  const lacks = draftProblems(group, resolve).filter(p => !(p === 'The group has no name.' && group.invalid?.name !== undefined));
  return [...lacks, ...typed.map(p => `${p.field}: ${p.reason.split('\n')[0]}`)];
}
