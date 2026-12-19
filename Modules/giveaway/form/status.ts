import { isValidEmojiFormat } from '@internal/utils/emojiHandler';
import { FormField, StoredPendingGiveaway } from '../types';
import { FORM_TEXT, LIMIT, NAMES, PANEL_TEXT, REFUSAL } from './texts';
import { extraPrizesOf } from '../manager/prizes';

const UNTITLED = 'Untitled Giveaway';

export function titleMissing(pending: StoredPendingGiveaway): boolean {
  return !pending.title || pending.title === UNTITLED;
}

const isSet = (prize: string | undefined): boolean => !!prize && prize.trim() !== '';

export function setPrizeCount(pending: StoredPendingGiveaway): number {
  return pending.prizes?.filter(isSet).length ?? 0;
}

/** The prizes in the places of the winners that are set. */
export function placedPrizeCount(pending: StoredPendingGiveaway): number {
  return (pending.prizes ?? []).slice(0, pending.winnerCount || 1).filter(isSet).length;
}

/** A winner's place without its prize; prizes past the last winner are not missing. */
export function prizeMissing(pending: StoredPendingGiveaway): boolean {
  return placedPrizeCount(pending) < (pending.winnerCount || 1);
}

/** The set prizes past the last winner. */
export function extraPrizeCount(pending: StoredPendingGiveaway): number {
  return (pending.prizes ?? []).slice(pending.winnerCount || 1).filter(isSet).length;
}

/** The set prizes in order: those in the winners' places, then the extra ones. */
export function prizesToStart(pending: StoredPendingGiveaway): string[] {
  const winners = pending.winnerCount || 1;
  const prizes = pending.prizes ?? [];
  return [...prizes.slice(0, winners), ...prizes.slice(winners).filter(isSet)];
}

/** A stored duration longer than the scheduler can wait, from a draft saved before the limit was checked. */
export function durationTooLong(pending: StoredPendingGiveaway): boolean {
  return (pending.durationMs ?? 0) > LIMIT.maxDurationMs;
}

export function qaMissing(pending: StoredPendingGiveaway): boolean {
  return (pending.entryMode === 'trivia' || pending.entryMode === 'competition') && !(pending.triviaQuestion && pending.triviaAnswer);
}

/** True when the draft holds an emoji of its own; without one a reaction giveaway uses the server's default emoji. */
export function hasOwnEmoji(pending: StoredPendingGiveaway): boolean {
  return !!(pending.reactionIdentifier || pending.reactionDisplayEmoji);
}

/** An emoji of the draft's own that cannot be used, from a draft stored without a valid one. */
export function ownEmojiBroken(pending: StoredPendingGiveaway): boolean {
  return hasOwnEmoji(pending) && (!pending.reactionIdentifier || !isValidEmojiFormat(pending.reactionDisplayEmoji));
}

export function isQuiz(pending: StoredPendingGiveaway): boolean {
  return pending.entryMode === 'trivia' || pending.entryMode === 'competition';
}

/** The name of the shared field of Set Up in the draft's present way to enter. */
export function settingsName(pending: StoredPendingGiveaway): string {
  return isQuiz(pending) ? FORM_TEXT.settingsQuiz : FORM_TEXT.settingsReaction;
}

const MODE_FIELDS: Record<string, FormField[]> = {
  reaction: ['settings', 'emoji'],
  trivia: ['settings', 'qa', 'question', 'answer', 'attempts'],
  competition: ['settings', 'qa', 'question', 'answer', 'attempts'],
};
const COMMON_FIELDS: FormField[] = ['title', 'duration', 'winners', 'mode', 'prize'];

/** The refused fields that belong to the draft's present way to enter, in the order of the panel. */
export function shownRefusals(pending: StoredPendingGiveaway): Array<{ field: FormField; reason: string; typed: string }> {
  const fields = [...COMMON_FIELDS, ...(MODE_FIELDS[pending.entryMode || 'button'] ?? [])];
  return fields.flatMap(field => {
    const entry = pending.refused?.[field];
    return entry ? [{ field, reason: entry.reason, typed: entry.typed }] : [];
  });
}

export function isRefused(pending: StoredPendingGiveaway, ...fields: FormField[]): boolean {
  return shownRefusals(pending).some(entry => fields.includes(entry.field));
}

/** What was typed into a refused field of the present way to enter; undefined when the field holds no refusal. */
export function refusedTyped(pending: StoredPendingGiveaway, field: FormField): string | undefined {
  return shownRefusals(pending).find(entry => entry.field === field)?.typed;
}

/** What the draft still needs before it can start, in the order of the panel; a refused value counts as missing. */
export function missingItems(pending: StoredPendingGiveaway): string[] {
  const items: string[] = [];
  const add = (item: string) => {
    if (!items.includes(item)) items.push(item);
  };
  const winners = pending.winnerCount || 1;
  const refused = new Set(shownRefusals(pending).map(entry => entry.field));
  if (titleMissing(pending) || refused.has('title')) add('Title');
  if (prizeMissing(pending)) add(PANEL_TEXT.prizeCount(placedPrizeCount(pending), winners));
  else if (refused.has('prize')) add('Prize');
  if (!pending.durationMs || pending.durationMs <= 0 || durationTooLong(pending) || refused.has('duration')) add('Duration');
  if (!pending.winnerCount || pending.winnerCount <= 0 || refused.has('winners')) add('Winners');
  if (refused.has('mode')) add(NAMES.mode);
  if (refused.has('settings')) add(settingsName(pending));
  if (pending.entryMode === 'reaction' && (ownEmojiBroken(pending) || refused.has('emoji'))) add('Emoji');
  if (qaMissing(pending) || refused.has('qa') || refused.has('question') || refused.has('answer')) add('Q&A');
  if (refused.has('attempts')) add('Attempts');
  return items;
}

export function isReadyToStart(pending: StoredPendingGiveaway): boolean {
  return missingItems(pending).length === 0;
}

/** The status line, the prizes past the last winner, one line for each refused field, then a notice when there is one. */
export function statusText(pending: StoredPendingGiveaway, notice?: string): string {
  const missing = missingItems(pending);
  const lines = [missing.length === 0 ? `🟡 ${PANEL_TEXT.ready}` : `⚠️ ${PANEL_TEXT.missing(missing)}`];
  const extra = extraPrizeCount(pending);
  if (extra > 0) lines.push(`ℹ️ ${PANEL_TEXT.extraPrizes(extra, extraPrizesOf(pending))}`);
  const refusals = shownRefusals(pending);
  if (durationTooLong(pending) && !refusals.some(entry => entry.field === 'duration')) lines.push(`⚠️ ${REFUSAL.durationLong}`);
  if (refusals.length > 0) {
    lines.push(...refusals.map(entry => `⚠️ ${entry.reason}`));
    lines.push(PANEL_TEXT.fixHint);
  }
  if (notice) lines.push(`❌ ${notice}`);
  return lines.join('\n');
}

/**
 * The prize field's start: what was refused, or the present prizes one per line. It starts empty when a present prize
 * has several lines, a prize before the last one is not set, or the text would not fit.
 */
export function prizePrefill(pending: StoredPendingGiveaway): { value: string; kept: boolean } {
  const typed = pending.refused?.prize?.typed;
  if (typed !== undefined) return { value: typed, kept: false };
  return presentPrizeText(pending);
}

/** The present prizes one per line, as the prize field shows them when nothing was refused. */
export function presentPrizeText(pending: StoredPendingGiveaway): { value: string; kept: boolean } {
  const prizes = pending.prizes ?? [];
  let last = prizes.length - 1;
  while (last >= 0 && !isSet(prizes[last])) last--;
  if (last < 0) return { value: '', kept: false };
  const used = prizes.slice(0, last + 1);
  const joined = used.join('\n');
  if (joined.length > LIMIT.prizeText) return { value: '', kept: true };
  if (used.some(prize => !isSet(prize) || /\r|\n/.test(prize))) return { value: '', kept: true };
  return { value: joined, kept: false };
}
