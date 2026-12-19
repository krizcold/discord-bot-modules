import { parseDuration } from '@internal/utils/duration';
import { FormField, RefusedField, StoredPendingGiveaway } from '../types';
import { isQuiz } from './status';
import { ENTRY_CHOICES, LIMIT, NAMES, REFUSAL } from './texts';

export interface FormInput {
  title?: string | null;
  duration?: string | null;
  winners?: string | null;
  mode?: string | null;
  prize?: string | null;
  question?: string | null;
  answer?: string | null;
  attempts?: string | null;
  leaderboard?: boolean | null;
  emoji?: string | null;
  settings?: string | null;
  qa?: string | null;
  web: boolean;
}

export type EmojiResult = { ok: true; identifier: string; display: string } | { ok: false; why: string };

export interface FormTools {
  resolve(text: string): string;
  parseEmoji(text: string): EmojiResult;
}

/** A giveaway's length: a bare number counts as minutes and 1:30:00 as a clock, as the module has always read them. */
export function readGiveawayDuration(text: string): { ms: number } | { reason: string } {
  if (text.trim() === '') return { reason: REFUSAL.empty('duration') };
  const ms = parseDuration(text, { bareUnit: 'minute', clock: true });
  if (ms === null) return { reason: REFUSAL.duration };
  if (ms <= 0) return { reason: REFUSAL.durationZero };
  if (ms > LIMIT.maxDurationMs) return { reason: REFUSAL.durationLong };
  return { ms };
}

function readWinners(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const count = Number(trimmed);
  return count >= 1 && count <= LIMIT.maxWinners ? count : null;
}

function readAttempts(text: string): number | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === '' || trimmed === 'unlimited') return -1;
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const attempts = Number(trimmed);
  return attempts === 0 ? -1 : attempts;
}

type SettingName = 'duration' | 'winners' | 'attempts';

/** The names the shared field of Set Up holds in the draft's present way to enter. */
export function settingNames(pending: StoredPendingGiveaway): SettingName[] {
  return isQuiz(pending) ? ['duration', 'winners', 'attempts'] : ['duration', 'winners'];
}

/** "Name: value" lines, read by the name before the first colon in any case and order; an empty value is left out. */
export function readSettings(text: string, allowed: SettingName[]): { values: Partial<Record<SettingName, string>>; unknown: string[] } {
  const values: Partial<Record<SettingName, string>> = {};
  const unknown: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    const colon = line.indexOf(':');
    const name = (colon === -1 ? line : line.slice(0, colon)).trim().toLowerCase();
    const value = colon === -1 ? '' : line.slice(colon + 1).trim();
    const known = allowed.find(entry => NAMES[entry].toLowerCase() === name);
    if (!known) unknown.push(line);
    else if (value !== '') values[known] = value;
  }
  return { values, unknown };
}

/** The question and the answer from one text: the last line that is not empty is the answer, the lines above it the question. */
export function readQuestionAndAnswer(text: string): { question: string; answer: string } | { reason: string } {
  const lines = text.split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && lines[last].trim() === '') last--;
  const question = lines.slice(0, Math.max(last, 0)).join('\n').trim();
  if (last < 0 || question === '') return { reason: REFUSAL.qaLines };
  const answer = lines[last].trim();
  if (question.length > LIMIT.question) return { reason: REFUSAL.qaQuestionLong };
  if (answer.length > LIMIT.answer) return { reason: REFUSAL.qaAnswerLong };
  return { question, answer };
}

export type PrizeResult = { kind: 'keep' } | { kind: 'set'; prizes: string[] } | { kind: 'refused'; reason: string };

/** The prize text of every form: each non-empty line is one prize, in order; prizes past the winner count are kept for the Prize Manager. */
export function readPrizes(text: string, resolve: (text: string) => string): PrizeResult {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '');
  if (lines.length === 0) return { kind: 'keep' };
  const long = lines.findIndex(line => line.length > LIMIT.prize);
  if (long !== -1) return { kind: 'refused', reason: lines.length === 1 ? REFUSAL.tooLong('prize', LIMIT.prize) : REFUSAL.prizeLine(long + 1) };
  return { kind: 'set', prizes: lines.map(line => resolve(line)) };
}

/** One prize set through the Prize Manager; a refused prize text no longer applies. */
export function setOnePrize(pending: StoredPendingGiveaway, index: number, prize: string): Partial<StoredPendingGiveaway> {
  const prizes = [...(pending.prizes ?? [])];
  while (prizes.length <= index) prizes.push('');
  prizes[index] = prize;
  const refused = { ...(pending.refused ?? {}) };
  delete refused.prize;
  return { prizes, refused: Object.keys(refused).length > 0 ? refused : undefined };
}

/**
 * Applies what a form sent to a draft. Each field that came is either taken or refused with its reason; a refused field
 * keeps the draft's value and remembers what was typed. Fields that did not come are left as they are.
 */
export function applyForm(pending: StoredPendingGiveaway, sent: FormInput, tools: FormTools): Partial<StoredPendingGiveaway> {
  const input: FormInput = { ...sent };
  const updates: Partial<StoredPendingGiveaway> = {};
  const refused: Partial<Record<FormField, RefusedField>> = { ...(pending.refused ?? {}) };
  const refuse = (field: FormField, typed: string, reason: string, limit: number) => {
    refused[field] = { typed: typed.slice(0, limit), reason };
  };
  const accept = (...fields: FormField[]) => {
    for (const field of fields) delete refused[field];
  };

  if (input.settings != null) {
    const allowed = settingNames(pending);
    const { values, unknown } = readSettings(input.settings, allowed);
    for (const name of allowed) if (values[name] !== undefined) input[name] = values[name];
    if (unknown.length > 0) refuse('settings', unknown.join('\n'), REFUSAL.unknownNames(unknown.map(line => line.split(':')[0].trim()), allowed.map(name => NAMES[name])), LIMIT.settings);
    else accept('settings');
  }

  if (input.qa != null && input.qa.trim() !== '') {
    const result = readQuestionAndAnswer(input.qa);
    if ('reason' in result) refuse('qa', input.qa, result.reason, LIMIT.qa);
    else {
      updates.triviaQuestion = result.question;
      updates.triviaAnswer = result.answer;
      accept('qa', 'question', 'answer');
    }
  }

  if (input.title != null) {
    const title = input.title.trim();
    if (title === '') refuse('title', input.title, REFUSAL.empty('title'), LIMIT.title);
    else if (title.length > LIMIT.title) refuse('title', input.title, REFUSAL.tooLong('title', LIMIT.title), LIMIT.title);
    else {
      updates.title = title;
      accept('title');
    }
  }

  if (input.duration != null) {
    const result = readGiveawayDuration(input.duration);
    if ('reason' in result) refuse('duration', input.duration, result.reason, LIMIT.duration);
    else {
      updates.durationMs = result.ms;
      accept('duration');
    }
  }

  if (input.winners != null) {
    const winnerCount = readWinners(input.winners);
    if (winnerCount === null) refuse('winners', input.winners, REFUSAL.winners, LIMIT.winners);
    else {
      updates.winnerCount = winnerCount;
      accept('winners');
    }
  }

  if (input.mode !== undefined) {
    const choice = ENTRY_CHOICES.find(entry => entry.value === input.mode);
    if (choice) {
      updates.entryMode = choice.mode;
      if (choice.liveLeaderboard !== undefined) updates.liveLeaderboard = choice.liveLeaderboard;
      accept('mode');
    } else if (input.mode === null && input.web) {
      accept('mode');
    } else {
      refuse('mode', '', REFUSAL.mode, 0);
    }
  }

  if (input.prize != null) {
    const result = readPrizes(input.prize, tools.resolve);
    if (result.kind === 'refused') refuse('prize', input.prize, result.reason, LIMIT.prizeText);
    else {
      if (result.kind === 'set') updates.prizes = result.prizes;
      accept('prize');
    }
  }

  if (input.question != null) {
    const question = input.question.trim();
    if (question === '') refuse('question', input.question, REFUSAL.empty('question'), LIMIT.question);
    else if (question.length > LIMIT.question) refuse('question', input.question, REFUSAL.tooLong('question', LIMIT.question), LIMIT.question);
    else {
      updates.triviaQuestion = question;
      accept('question', 'qa');
    }
  }

  if (input.answer != null) {
    const answer = input.answer.trim();
    if (answer === '') refuse('answer', input.answer, REFUSAL.empty('answer'), LIMIT.answer);
    else if (answer.length > LIMIT.answer) refuse('answer', input.answer, REFUSAL.tooLong('answer', LIMIT.answer), LIMIT.answer);
    else if (/\r|\n/.test(answer)) refuse('answer', input.answer, REFUSAL.qaLines, LIMIT.answer);
    else {
      updates.triviaAnswer = answer;
      accept('answer', 'qa');
    }
  }

  if (input.attempts != null) {
    const attempts = readAttempts(input.attempts);
    if (attempts === null) refuse('attempts', input.attempts, REFUSAL.attempts, LIMIT.attempts);
    else {
      updates.maxTriviaAttempts = attempts;
      accept('attempts');
    }
  }

  if (input.leaderboard != null) updates.liveLeaderboard = input.leaderboard;

  if (input.emoji != null) {
    const typed = input.emoji.trim();
    const result = typed === '' ? null : tools.parseEmoji(typed);
    if (result === null) {
      updates.reactionIdentifier = undefined;
      updates.reactionDisplayEmoji = undefined;
      updates.reactionEmojiInput = undefined;
      accept('emoji');
    } else if (!result.ok) refuse('emoji', input.emoji, REFUSAL.emoji(result.why), LIMIT.emoji);
    else {
      updates.reactionIdentifier = result.identifier;
      updates.reactionDisplayEmoji = result.display;
      updates.reactionEmojiInput = typed;
      accept('emoji');
    }
  }

  updates.refused = Object.keys(refused).length > 0 ? refused : undefined;
  return updates;
}
