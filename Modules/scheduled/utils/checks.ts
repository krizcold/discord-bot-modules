/**
 * Checks shared by the scheduler, the storage and the panels: what a message will look like once posted,
 * whether Discord takes it, image addresses, lengths of time and Bulk Edit lists.
 */

import { createHash } from 'crypto';
import type { Client, Guild } from 'discord.js';
import { resolveEmojisInText } from '@internal/utils/emojiHandler';
import { formatDuration, parseDuration } from '@internal/utils/duration';
import { MessageDesign, MessageEntry, ScheduleConfig, ScheduledGroup, ScheduledMessage, TextFormat } from '../types/scheduled';

export const LIMITS = {
  messageContent: 2000,
  embedTitle: 256,
  embedDescription: 4096,
  embedFooter: 2048,
  // Every text of a Components V2 message together
  embedTotal: 4000,
  messageText: 2000,
  imageUrl: 500,
} as const;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type IntervalType = 'hourly' | 'custom';

export const INTERVAL_BOUNDS: Record<IntervalType, { min: number; max: number; fallback: number }> = {
  hourly: { min: HOUR, max: DAY, fallback: HOUR },
  custom: { min: MINUTE, max: 365 * DAY + 23 * HOUR + 59 * MINUTE, fallback: DAY },
};

export type Resolve = (text: string) => string;

const asIs: Resolve = text => text;

/** Resolves :name: shortcodes the way the posted message does. */
export function emojiResolver(client: Client, guild: Guild | null | undefined): Resolve {
  return text => resolveEmojisInText(text, client, guild ?? null);
}

export function applyTextFormats(content: string, formats: TextFormat[] | undefined): string {
  if (!formats || formats.length === 0) return content;

  let formatted = content;
  if (formats.includes('codeblock')) {
    formatted = `\`\`\`\n${formatted}\n\`\`\``;
  } else {
    if (formats.includes('code')) formatted = `\`${formatted}\``;
    if (formats.includes('spoiler')) formatted = `||${formatted}||`;
    if (formats.includes('strikethrough')) formatted = `~~${formatted}~~`;
    if (formats.includes('underline')) formatted = `__${formatted}__`;
    if (formats.includes('italic')) formatted = `*${formatted}*`;
    if (formats.includes('bold')) formatted = `**${formatted}**`;
    if (formats.includes('quote')) formatted = formatted.split('\n').map(line => `> ${line}`).join('\n');
  }
  return formatted;
}

export type ComposedMessage =
  | { type: 'message'; content: string }
  | { type: 'embed'; prefix?: string; title?: string; body: string; footer?: string; color?: number; images: string[] };

/** The message as it is posted: emojis resolved, formats applied to the text only, the design around it. */
export function composeMessage(design: MessageDesign | undefined, content: string, image: string | undefined, resolve: Resolve = asIs): ComposedMessage {
  const body = applyTextFormats(resolve(content), design?.formats);
  const title = design?.title ? resolve(design.title) : undefined;
  const prefix = design?.prefix ? resolve(design.prefix) : undefined;
  const footer = design?.footer ? resolve(design.footer) : undefined;

  if (design?.messageType === 'embed') {
    const images = [image, design.image].filter((url): url is string => !!url);
    return { type: 'embed', prefix, title, body, footer, color: design.color, images };
  }

  let text = body;
  if (prefix) text = `${prefix}${text}`;
  if (title) text = `${title}\n${text}`;
  if (footer) text = `${text}\n${footer}`;
  return { type: 'message', content: text };
}

export interface MessageCheck {
  /** The text that will be posted, the parts of an embed joined by new lines. */
  text: string;
  /** What keeps Discord from taking it, in the operator's words; null when it can be posted. */
  problem: string | null;
}

function tooLong(what: string, length: number, limit: number): string {
  return `${what} is ${length} characters with the design; Discord allows ${limit}.`;
}

/** Whether one message of a group can be posted in the group's design. */
export function checkMessage(
  design: MessageDesign | undefined,
  message: Pick<ScheduledMessage, 'content' | 'image'>,
  resolve: Resolve = asIs,
): MessageCheck {
  const composed = composeMessage(design, message.content, message.image, resolve);
  const text = composed.type === 'message'
    ? composed.content
    : [composed.prefix, composed.title, composed.body, composed.footer].filter(part => part !== undefined).join('\n');

  if (message.content.trim() === '') return { text, problem: 'The message has no text.' };
  const imageProblem = message.image ? checkImageUrl(message.image) : null;
  if (imageProblem) return { text, problem: imageProblem };

  if (composed.type === 'message') {
    const problem = composed.content.length > LIMITS.messageContent ? tooLong('The message', composed.content.length, LIMITS.messageContent) : null;
    return { text, problem };
  }

  const titleLength = composed.title?.length ?? 0;
  const description = composed.prefix ? `${composed.prefix}\n${composed.body}` : composed.body;
  const footerLength = composed.footer?.length ?? 0;
  const total = (composed.prefix?.length ?? 0) + titleLength + composed.body.length + footerLength;
  let problem: string | null = null;
  if (titleLength > LIMITS.embedTitle) problem = tooLong('The title', titleLength, LIMITS.embedTitle);
  else if (description.length > LIMITS.embedDescription) problem = tooLong('The text', description.length, LIMITS.embedDescription);
  else if (footerLength > LIMITS.embedFooter) problem = tooLong('The footer', footerLength, LIMITS.embedFooter);
  else if (total > LIMITS.embedTotal) problem = tooLong('The whole embed', total, LIMITS.embedTotal);
  return { text, problem };
}

/** Why an image address cannot be used, or null when it can. */
export function checkImageUrl(url: string): string | null {
  if (url.length > LIMITS.imageUrl) return `The image address is ${url.length} characters; ${LIMITS.imageUrl} at most.`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'The image address is not a web address.';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'The image address must start with http:// or https://.';
  return null;
}

/** The interval in force: the stored one when it is inside the bounds, else the type's default. */
export function intervalOf(schedule: ScheduleConfig): number {
  const kind: IntervalType = schedule.type === 'hourly' ? 'hourly' : 'custom';
  const { min, max, fallback } = INTERVAL_BOUNDS[kind];
  const ms = schedule.intervalMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= min && ms <= max ? ms : fallback;
}

export type IntervalRead = { ok: true; ms: number } | { ok: false; problem: string };

/** One typed length of time ("90m", "1.5h", "1d 12h"); a bare number counts as hours for the hourly schedule. */
export function readInterval(type: IntervalType, text: string): IntervalRead {
  const ms = parseDuration(text, type === 'hourly' ? { bareUnit: 'hour' } : {});
  if (ms === null) return { ok: false, problem: 'Type a length of time such as 90m, 1.5h or 1d 12h.' };
  const { min, max } = INTERVAL_BOUNDS[type];
  if (ms < min) return { ok: false, problem: `${formatDuration(ms)} is too short; ${formatDuration(min)} at least.` };
  if (ms > max) return { ok: false, problem: `${formatDuration(ms)} is too long; ${formatDuration(max)} at most.` };
  return { ok: true, ms };
}

/** A short fingerprint of a group's messages, to refuse a save over a list that changed since a form opened. */
export function messagesVersion(group: Pick<ScheduledGroup, 'messages'>): string {
  const shape = group.messages.map(m => [m.id, m.content, m.image ?? '', m.sentCount, m.lastSentAt, m.forceNext ? 1 : 0, m.queuePosition ?? 0]);
  return createHash('sha1').update(JSON.stringify(shape)).digest('hex').slice(0, 12);
}

export type EntriesRead = { ok: true; entries: MessageEntry[] } | { ok: false; problems: string[] };

/**
 * A Bulk Edit list under the same limits as the forms: every entry an object with a text of 1 to 2000 characters
 * that fits the design, a usable image address, a whole sent count from 0, no id twice, the group's message limit.
 */
export function checkMessageEntries(
  data: unknown,
  options: { design: MessageDesign | undefined; maxMessages: number; resolve?: Resolve },
): EntriesRead {
  if (!Array.isArray(data)) return { ok: false, problems: ['The list must be a JSON array of messages.'] };
  const problems: string[] = [];
  const entries: MessageEntry[] = [];
  const seenIds = new Set<string>();

  if (data.length > options.maxMessages) {
    problems.push(`The list has ${data.length} messages; this server allows ${options.maxMessages} in a group.`);
  }

  data.forEach((item, index) => {
    const at = `Entry ${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      problems.push(`${at}: must be an object with a "content" text.`);
      return;
    }
    const raw = item as Record<string, unknown>;
    if (typeof raw.content !== 'string') {
      problems.push(`${at}: "content" must be a text.`);
      return;
    }
    const content = raw.content.trim();
    if (content.length === 0) {
      problems.push(`${at}: the text is empty.`);
      return;
    }
    if (content.length > LIMITS.messageText) {
      problems.push(`${at}: the text is ${content.length} characters; ${LIMITS.messageText} at most.`);
      return;
    }

    let image: string | null | undefined;
    if (raw.image === null) image = null;
    else if (raw.image !== undefined) {
      if (typeof raw.image !== 'string') {
        problems.push(`${at}: "image" must be a text.`);
        return;
      }
      image = raw.image.trim() || null;
    }

    let sentCount: number | undefined;
    if (raw.sentCount !== undefined && raw.sentCount !== null) {
      if (typeof raw.sentCount !== 'number' || !Number.isSafeInteger(raw.sentCount) || raw.sentCount < 0) {
        problems.push(`${at}: "sentCount" must be a whole number from 0.`);
        return;
      }
      sentCount = raw.sentCount;
    }

    let id: string | undefined;
    if (raw.id !== undefined && raw.id !== null && raw.id !== '') {
      if (typeof raw.id !== 'string') {
        problems.push(`${at}: "id" must be a text.`);
        return;
      }
      if (seenIds.has(raw.id)) {
        problems.push(`${at}: the id "${raw.id}" is used twice.`);
        return;
      }
      seenIds.add(raw.id);
      id = raw.id;
    }

    const check = checkMessage(options.design, { content, image: image ?? undefined }, options.resolve);
    if (check.problem) {
      problems.push(`${at}: ${check.problem}`);
      return;
    }
    entries.push({ id, content, image, sentCount });
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, entries };
}

/** What keeps a draft from being created: a name, a channel, at least one message, every message postable. */
export function draftProblems(group: ScheduledGroup, resolve: Resolve = asIs): string[] {
  const problems: string[] = [];
  if (!group.name || group.name.trim() === '') problems.push('The group has no name.');
  if (!group.channelId) problems.push('No channel is set.');
  if (group.messages.length === 0) problems.push('The group has no message.');
  group.messages.forEach((message, index) => {
    const check = checkMessage(group.design, message, resolve);
    if (check.problem) problems.push(`Message ${index + 1}: ${check.problem}`);
  });
  return problems;
}
