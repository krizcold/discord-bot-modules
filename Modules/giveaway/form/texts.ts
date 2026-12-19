import { formatDuration } from '@internal/utils/duration';
import { ExtraPrizes, FormField } from '../types';

export type EntryMode = 'button' | 'reaction' | 'trivia' | 'competition';

export const ENTRY_MODE_OPTIONS: Array<{ value: EntryMode; label: string; emoji: string; description: string }> = [
  { value: 'button', label: 'Button', emoji: '🔘', description: 'Click a button to enter' },
  { value: 'reaction', label: 'Reaction', emoji: '😀', description: 'React to enter' },
  { value: 'trivia', label: 'Trivia', emoji: '❓', description: 'Answer a question to enter (random winner)' },
  { value: 'competition', label: 'Competition', emoji: '🏆', description: 'First correct answers win (ordered prizes)' },
];

export const QUIET_COMPETITION = 'competition_quiet';

/** The ways to enter a form offers: the four modes, and a competition whose standings stay hidden while it runs. */
export const ENTRY_CHOICES: Array<{ value: string; mode: EntryMode; liveLeaderboard?: boolean; label: string; description: string }> = [
  { value: 'button', mode: 'button', label: '🔘 Button', description: 'Click a button to enter' },
  { value: 'reaction', mode: 'reaction', label: '😀 Reaction', description: 'React to enter' },
  { value: 'trivia', mode: 'trivia', label: '❓ Trivia', description: 'Answer a question to enter (random winner)' },
  { value: 'competition', mode: 'competition', liveLeaderboard: true, label: '🏆 Competition', description: 'First correct answers win (ordered prizes); the standings show while it runs' },
  { value: QUIET_COMPETITION, mode: 'competition', liveLeaderboard: false, label: '🏆 Competition without live standings', description: 'First correct answers win (ordered prizes); the standings show when it ends' },
];

export const FIELD_ID = {
  title: 'title',
  duration: 'duration',
  winners: 'winners',
  mode: 'mode',
  prize: 'prize',
  question: 'question',
  answer: 'answer',
  attempts: 'attempts',
  leaderboard: 'leaderboard',
  emoji: 'emoji',
  settings: 'settings',
  qa: 'qa',
} as const;

export const LIMIT = {
  title: 100,
  duration: 100,
  winners: 3,
  prizeText: 4000,
  prize: 1000,
  question: 500,
  answer: 100,
  attempts: 9,
  emoji: 50,
  settings: 300,
  qa: 1000,
  maxWinners: 100,
  /** The longest wait the scheduler sets in one timer (setTimeout's limit). */
  maxDurationMs: 2_147_483_647,
};

export const FORM_TEXT = {
  setupTitle: 'Set up the giveaway',
  qaTitle: 'Q&A',
  prizeTitle: 'Set Prize (Confidential)',
  title: 'Title',
  duration: 'Duration',
  durationHint: '1h 30m, 1.5h, 2 days, or 90 for minutes',
  durationWeb: 'Duration (1h 30m, 1.5h, 2 days)',
  winners: 'Winners',
  winnersHint: '1 to 100',
  winnersWeb: 'Winners (1 to 100)',
  mode: 'How to enter',
  prize: 'Prize',
  prizeHint: 'Hidden until claimed. One prize per line, in winner order.',
  prizeWeb: 'Prize (one per line, in winner order)',
  prizeKept: 'Empty keeps the present prizes; type here to replace them all.',
  question: 'Question',
  answer: 'Answer',
  answerHint: 'Not case sensitive',
  attempts: 'Attempts',
  attemptsHint: 'Empty, 0 or unlimited for no limit',
  attemptsWeb: 'Attempts (empty or 0 for unlimited)',
  leaderboard: 'Live leaderboard',
  leaderboardHint: 'Show the winners in the message as they answer',
  emoji: 'Emoji',
  emojiHint: 'An emoji, :name: or name:id',
  emojiWeb: 'Emoji (an emoji, :name: or name:id)',
  settingsReaction: 'Duration and winners',
  settingsQuiz: 'Duration, winners and attempts',
  settingsHint: 'One per line as Name: value. A value left empty stays as it is.',
  qa: 'Question and answer',
  qaHint: 'The last line is the answer; the lines above it are the question.',
  qaWeb: 'Question and answer (answer on the last line)',
};

export const PANEL_TEXT = {
  setUp: 'Set Up',
  editAll: 'Edit All',
  setUpIcon: '✏️',
  prizeList: 'Prize List',
  prizeListIcon: '📋',
  emojiDefault: 'Default',
  ready: 'Ready to start',
  missing: (items: string[]) => `Draft: missing ${items.join(', ')}`,
  prizeCount: (set: number, winners: number) => `Prize (${set} of ${winners} set)`,
  extraPrizes: (count: number, mode: ExtraPrizes) => {
    const head = count === 1 ? '1 prize more than winners: it' : `${count} prizes more than winners: they`;
    if (mode === 'shared') return `${head} ${count === 1 ? 'goes' : 'go'} to the winners in order, one each.`;
    return `${head} ${count === 1 ? 'stays' : 'stay'} unclaimed, and Prize Results keeps ${count === 1 ? 'it' : 'them'} for you to use again.`;
  },
  extraHeading: '**Prizes without a winner**',
  fixHint: '-# Press the field or Set Up to fix it: the form keeps what you typed.',
  starting: 'This giveaway is already being started.',
  notPosted: (why: string) => `The giveaway was not posted: ${why} It is still a draft.`,
};

/** The two answers to what happens to a prize without a winner of its own: too many prizes, or too few winners. */
export const EXTRA_PRIZE_CHOICES: Array<{ value: ExtraPrizes; label: string; emoji: string; description: string }> = [
  { value: 'unclaimed', label: 'Keep Unclaimed', emoji: '📦', description: 'A prize without a winner stays unclaimed: Prize Results keeps it for you to use again.' },
  { value: 'shared', label: 'Share Among Winners', emoji: '🔁', description: 'A prize without a winner goes to the winners in order, one each, starting again from the first.' },
];

export const NAMES: Record<FormField, string> = {
  title: 'Title',
  duration: 'Duration',
  winners: 'Winners',
  mode: 'How to enter',
  prize: 'Prize',
  question: 'Question',
  answer: 'Answer',
  attempts: 'Attempts',
  emoji: 'Emoji',
  settings: 'Duration and winners',
  qa: 'Question and answer',
};

export const REFUSAL = {
  empty: (field: FormField) => `**${NAMES[field]}** is empty.`,
  tooLong: (field: FormField, limit: number) => `**${NAMES[field]}** is longer than ${limit} characters.`,
  duration: '**Duration** was not understood: write it like 1h 30m, 1.5h, 2 days, or 90 for minutes.',
  durationZero: '**Duration** must be longer than 0.',
  durationLong: `**Duration** is longer than ${formatDuration(LIMIT.maxDurationMs)}, the longest the bot can wait.`,
  winners: `**Winners** must be a whole number from 1 to ${LIMIT.maxWinners}.`,
  mode: '**How to enter** needs one of the ways.',
  prizeLine: (line: number) => `**Prize** line ${line} is longer than ${LIMIT.prize} characters.`,
  attempts: '**Attempts** must be a whole number, or empty, 0 or unlimited for no limit.',
  emoji: (why: string) => `**Emoji** was not understood: ${why}`,
  unknownNames: (names: string[], allowed: string[]) =>
    `${names.map(name => `"${name}"`).join(', ')} ${names.length === 1 ? 'is' : 'are'} not one of ${allowed.map(name => `**${name}**`).join(', ')}: write one per line as Name: value.`,
  qaLines: '**Question and answer** needs the question, then the answer on the last line.',
  qaQuestionLong: `The **question** is longer than ${LIMIT.question} characters.`,
  qaAnswerLong: `The **answer** on the last line is longer than ${LIMIT.answer} characters.`,
};
