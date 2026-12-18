import { Client, Guild } from 'discord.js';
import { parseEmoji, resolveEmojisInText } from '@internal/utils/emojiHandler';
import { MODAL_DURATION, MODAL_PRIZE, MODAL_REACTION, MODAL_SETUP, MODAL_TITLE, MODAL_TRIVIA_ATTEMPTS, MODAL_TRIVIA_QA, MODAL_WINNERS } from '../constants';
import { getPendingGiveaway, updatePendingGiveaway } from '../state';
import { StoredPendingGiveaway } from '../types';
import { FormInput, FormTools, applyForm } from './apply';
import { readCheck, readChoice, readText } from './raw';
import { FIELD_ID } from './texts';

type Fields = Parameters<typeof readText>[0];

const blankAsNull = (value: string | null) => (value === null || value.trim() === '' ? null : value);

/** What a form of the given type sent; undefined for a form this panel does not have. */
export function readForm(modalType: string, fields: Fields, web: boolean): FormInput | undefined {
  const text = (id: string) => readText(fields, id);
  switch (modalType) {
    case MODAL_SETUP:
      return {
        web,
        title: text(FIELD_ID.title),
        duration: text(FIELD_ID.duration),
        winners: text(FIELD_ID.winners),
        mode: readChoice(fields, FIELD_ID.mode),
        prize: text(FIELD_ID.prize),
        settings: text(FIELD_ID.settings),
        qa: text(FIELD_ID.qa),
        emoji: blankAsNull(text(FIELD_ID.emoji)),
      };
    case MODAL_TRIVIA_QA:
      return {
        web,
        question: text(FIELD_ID.question),
        answer: text(FIELD_ID.answer),
        attempts: text(FIELD_ID.attempts),
        leaderboard: readCheck(fields, FIELD_ID.leaderboard),
      };
    case MODAL_TITLE:
      return { web, title: text(FIELD_ID.title) };
    case MODAL_PRIZE:
      return { web, prize: text(FIELD_ID.prize) };
    case MODAL_DURATION:
      return { web, duration: text(FIELD_ID.duration) };
    case MODAL_WINNERS:
      return { web, winners: text(FIELD_ID.winners) };
    case MODAL_REACTION:
      return { web, emoji: text(FIELD_ID.emoji) };
    case MODAL_TRIVIA_ATTEMPTS:
      return { web, attempts: text(FIELD_ID.attempts) };
    default:
      return undefined;
  }
}

export function discordTools(client: Client | null | undefined, guild: Guild | null | undefined): FormTools {
  return {
    resolve: text => (client ? resolveEmojisInText(text, client, guild ?? null) : text),
    parseEmoji: text => {
      if (!client) return { ok: false, why: 'the bot cannot look up emojis right now.' };
      const result = parseEmoji(text, client, guild ?? null);
      return result.success && result.identifier && result.displayEmoji
        ? { ok: true, identifier: result.identifier, display: result.displayEmoji }
        : { ok: false, why: result.errorMessage || 'use an emoji, :name: or name:id.' };
    },
  };
}

export type SubmitResult = { kind: 'done'; pending: StoredPendingGiveaway } | { kind: 'missing' } | { kind: 'unknown' };

/** Applies a form to a stored draft: what was understood is stored, each refused field is stored with what was typed. */
export function submitForm(guildId: string, pendingId: string, modalType: string, fields: Fields, web: boolean, tools: FormTools): SubmitResult {
  const pending = getPendingGiveaway(guildId, pendingId);
  if (!pending) return { kind: 'missing' };
  const input = readForm(modalType, fields, web);
  if (!input) return { kind: 'unknown' };
  const updated = updatePendingGiveaway(guildId, pendingId, applyForm(pending, input, tools));
  return updated ? { kind: 'done', pending: updated } : { kind: 'missing' };
}
