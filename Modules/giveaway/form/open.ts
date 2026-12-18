import { formatDuration } from '@internal/utils/duration';
import { buildGwModalId, MODAL_DURATION, MODAL_PRIZE, MODAL_REACTION, MODAL_SETUP, MODAL_TITLE, MODAL_TRIVIA_ATTEMPTS, MODAL_TRIVIA_QA, MODAL_WINNERS } from '../constants';
import { FormField, StoredPendingGiveaway } from '../types';
import {
  createDurationModal,
  createReactionModal,
  createTitleModal,
  createTriviaAttemptsModal,
  createWinnersModal,
} from '../utils/modalFactory';
import { settingNames } from './apply';
import { FieldSpec, FormModal, formModal } from './raw';
import { prizePrefill, settingsName, titleMissing } from './status';
import { ENTRY_CHOICES, FIELD_ID, FORM_TEXT, LIMIT, NAMES, QUIET_COMPETITION } from './texts';

function typedOr(pending: StoredPendingGiveaway, field: FormField, present: string): string {
  return pending.refused?.[field]?.typed ?? present;
}

/** The duration to the second, so a form sent back unchanged keeps it. */
export function exactDuration(durationMs: number | undefined): string {
  return durationMs && durationMs >= 1000 ? formatDuration(durationMs) : '';
}

function durationValue(pending: StoredPendingGiveaway): string {
  return typedOr(pending, 'duration', exactDuration(pending.durationMs));
}

function winnersValue(pending: StoredPendingGiveaway): string {
  return typedOr(pending, 'winners', String(pending.winnerCount || 1));
}

function attemptsValue(pending: StoredPendingGiveaway, unlimited = ''): string {
  const attempts = pending.maxTriviaAttempts;
  return typedOr(pending, 'attempts', attempts && attempts > 0 ? String(attempts) : unlimited);
}

/** "Duration: 1d 12h", "Winners: 3" and, for a quiz, "Attempts: unlimited", then the lines a form sent that had no known name. */
export function settingsValue(pending: StoredPendingGiveaway): string {
  const values: Record<string, string> = {
    duration: durationValue(pending),
    winners: winnersValue(pending),
    attempts: attemptsValue(pending, 'unlimited'),
  };
  const lines = settingNames(pending).map(name => `${NAMES[name]}: ${values[name]}`);
  const kept = pending.refused?.settings?.typed;
  return kept ? [...lines, kept].join('\n') : lines.join('\n');
}

function qaValue(pending: StoredPendingGiveaway): string {
  const kept = pending.refused?.qa?.typed;
  if (kept !== undefined) return kept;
  const question = typedOr(pending, 'question', pending.triviaQuestion || '');
  const answer = typedOr(pending, 'answer', pending.triviaAnswer || '');
  return [question, answer].filter(part => part.trim() !== '').join('\n');
}

function modeValue(pending: StoredPendingGiveaway): string {
  if (pending.entryMode === 'competition' && pending.liveLeaderboard === false) return QUIET_COMPETITION;
  return pending.entryMode || 'button';
}

/** The prize field of Set Up and of the Prize button: one way to fill it and one way to read it. */
export function prizeSpec(pending: StoredPendingGiveaway): FieldSpec {
  const prize = prizePrefill(pending);
  return {
    kind: 'text', id: FIELD_ID.prize, label: FORM_TEXT.prize, webLabel: FORM_TEXT.prizeWeb, description: FORM_TEXT.prizeHint,
    placeholder: prize.kept ? FORM_TEXT.prizeKept : FORM_TEXT.prizeHint, value: prize.value, required: false, maxLength: LIMIT.prizeText, paragraph: true,
  };
}

/** The five parts of Set Up in the draft's present way to enter, filled with what is set or with what a refused form held. */
export function setupSpecs(pending: StoredPendingGiveaway): FieldSpec[] {
  const mode = pending.entryMode || 'button';
  const title: FieldSpec = {
    kind: 'text', id: FIELD_ID.title, label: FORM_TEXT.title, webLabel: FORM_TEXT.title, placeholder: FORM_TEXT.title,
    value: typedOr(pending, 'title', titleMissing(pending) ? '' : pending.title || ''), required: true, maxLength: LIMIT.title,
  };
  const howToEnter: FieldSpec = {
    kind: 'choice', id: FIELD_ID.mode, label: FORM_TEXT.mode, value: modeValue(pending),
    options: ENTRY_CHOICES.map(choice => ({ value: choice.value, label: choice.label, description: choice.description })),
  };
  if (mode === 'button') {
    return [
      title,
      {
        kind: 'text', id: FIELD_ID.duration, label: FORM_TEXT.duration, webLabel: FORM_TEXT.durationWeb, description: FORM_TEXT.durationHint,
        placeholder: FORM_TEXT.durationHint, value: durationValue(pending), required: true, maxLength: LIMIT.duration,
      },
      {
        kind: 'text', id: FIELD_ID.winners, label: FORM_TEXT.winners, webLabel: FORM_TEXT.winnersWeb, description: FORM_TEXT.winnersHint,
        placeholder: FORM_TEXT.winnersHint, value: winnersValue(pending), required: true, maxLength: LIMIT.winners,
      },
      howToEnter,
      prizeSpec(pending),
    ];
  }
  const settings: FieldSpec = {
    kind: 'text', id: FIELD_ID.settings, label: settingsName(pending), webLabel: settingsName(pending), description: FORM_TEXT.settingsHint,
    placeholder: FORM_TEXT.settingsHint, value: settingsValue(pending), required: false, maxLength: LIMIT.settings, paragraph: true,
  };
  const own: FieldSpec = mode === 'reaction'
    ? {
      kind: 'text', id: FIELD_ID.emoji, label: FORM_TEXT.emoji, webLabel: FORM_TEXT.emojiWeb, description: FORM_TEXT.emojiHint,
      placeholder: FORM_TEXT.emojiHint, value: typedOr(pending, 'emoji', pending.reactionEmojiInput || pending.reactionDisplayEmoji || ''), required: false, maxLength: LIMIT.emoji,
    }
    : {
      kind: 'text', id: FIELD_ID.qa, label: FORM_TEXT.qa, webLabel: FORM_TEXT.qaWeb, description: FORM_TEXT.qaHint,
      placeholder: FORM_TEXT.qaHint, value: qaValue(pending), required: false, maxLength: LIMIT.qa, paragraph: true,
    };
  return [title, settings, howToEnter, own, prizeSpec(pending)];
}

/** Question, answer and attempts, and for a competition the live leaderboard (a checkbox Discord draws; the web UI keeps its button). */
export function qaSpecs(pending: StoredPendingGiveaway): FieldSpec[] {
  const specs: FieldSpec[] = [
    {
      kind: 'text', id: FIELD_ID.question, label: FORM_TEXT.question, webLabel: FORM_TEXT.question, placeholder: 'What is the capital of France?',
      value: typedOr(pending, 'question', pending.triviaQuestion || ''), required: true, maxLength: LIMIT.question, paragraph: true,
    },
    {
      kind: 'text', id: FIELD_ID.answer, label: FORM_TEXT.answer, webLabel: `${FORM_TEXT.answer} (${FORM_TEXT.answerHint.toLowerCase()})`,
      description: FORM_TEXT.answerHint, placeholder: 'Paris', value: typedOr(pending, 'answer', pending.triviaAnswer || ''), required: true, maxLength: LIMIT.answer,
    },
    {
      kind: 'text', id: FIELD_ID.attempts, label: FORM_TEXT.attempts, webLabel: FORM_TEXT.attemptsWeb, description: FORM_TEXT.attemptsHint,
      placeholder: FORM_TEXT.attemptsHint, value: attemptsValue(pending), required: false, maxLength: LIMIT.attempts,
    },
  ];
  if (pending.entryMode === 'competition') {
    specs.push({ kind: 'check', id: FIELD_ID.leaderboard, label: FORM_TEXT.leaderboard, description: FORM_TEXT.leaderboardHint, value: pending.liveLeaderboard !== false });
  }
  return specs;
}

/** The form a field's button or Set Up opens; null for a form this panel does not have. */
export function openForm(pending: StoredPendingGiveaway, modalType: string, web: boolean): FormModal | null {
  const id = pending.id;
  switch (modalType) {
    case MODAL_SETUP:
      return formModal(buildGwModalId(id, MODAL_SETUP), FORM_TEXT.setupTitle, setupSpecs(pending), web);
    case MODAL_TRIVIA_QA:
      return formModal(buildGwModalId(id, MODAL_TRIVIA_QA), FORM_TEXT.qaTitle, qaSpecs(pending), web);
    case MODAL_PRIZE:
      return formModal(buildGwModalId(id, MODAL_PRIZE), FORM_TEXT.prizeTitle, [prizeSpec(pending)], web);
    case MODAL_TITLE:
      return createTitleModal(id, typedOr(pending, 'title', pending.title || ''));
    case MODAL_DURATION:
      return createDurationModal(id, durationValue(pending));
    case MODAL_WINNERS:
      return createWinnersModal(id, winnersValue(pending));
    case MODAL_REACTION:
      return createReactionModal(id, typedOr(pending, 'emoji', pending.reactionEmojiInput || pending.reactionDisplayEmoji || ''));
    case MODAL_TRIVIA_ATTEMPTS:
      return createTriviaAttemptsModal(id, attemptsValue(pending));
    default:
      return null;
  }
}
