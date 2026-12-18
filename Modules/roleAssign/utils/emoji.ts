import { Client, Guild } from 'discord.js';
import { parseEmoji } from '@internal/utils/emojiHandler';
import { RoleAssignmentEntry } from '../types/roleAssign';

const PART = '\\p{Extended_Pictographic}[\\u{E0020}-\\u{E007F}]*(?:\\uFE0F|\\p{Emoji_Modifier})*';
const STANDARD_EMOJI = new RegExp(
  `^(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|${PART}(?:\\u200D${PART})*)$`,
  'u'
);

export function isStandardEmoji(text: string): boolean {
  return STANDARD_EMOJI.test(text);
}

export type EmojiState =
  | { kind: 'none' }
  | { kind: 'ok'; identifier: string; display: string }
  | { kind: 'unknown'; input: string }
  | { kind: 'gone'; input: string };

export function entryEmojiInput(entry: RoleAssignmentEntry): string {
  return (entry.emojiInput ?? entry.displayEmoji ?? entry.emoji ?? '').trim();
}

const CUSTOM_INPUT = /^(?:<a?:[a-zA-Z0-9_]+:\d+>|<[a-zA-Z0-9_]+:\d+>|:?[a-zA-Z0-9_]+:\d+:?)$/;

/** The emoji an entry stands for now, read again from what was typed: an emoji can appear or vanish after it was stored. */
export function resolveEntryEmoji(entry: RoleAssignmentEntry, client: Client, guild: Guild | null): EmojiState {
  const input = entryEmojiInput(entry);
  if (!input) return { kind: 'none' };
  const result = parseEmoji(input, client, guild);
  if (result.success && result.identifier && result.displayEmoji) {
    if (/^\d+$/.test(result.identifier) || isStandardEmoji(result.identifier)) {
      return { kind: 'ok', identifier: result.identifier, display: result.displayEmoji };
    }
    return { kind: 'unknown', input };
  }
  const wasCustom = (!!entry.emoji && /^\d+$/.test(entry.emoji)) || CUSTOM_INPUT.test(input);
  return wasCustom ? { kind: 'gone', input } : { kind: 'unknown', input };
}

/** The entry with its emoji fields set from what was typed; the typed text is always kept. */
export function withResolvedEmoji(entry: RoleAssignmentEntry, client: Client, guild: Guild | null): RoleAssignmentEntry {
  const state = resolveEntryEmoji(entry, client, guild);
  const input = entryEmojiInput(entry);
  if (state.kind === 'gone') return { ...entry, emojiInput: input };
  return {
    ...entry,
    emojiInput: input || undefined,
    emoji: state.kind === 'ok' ? state.identifier : undefined,
    displayEmoji: state.kind === 'ok' ? state.display : undefined,
  };
}
