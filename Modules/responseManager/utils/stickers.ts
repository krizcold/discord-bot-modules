import type { Client } from 'discord.js';
import { truncateWithEmojis } from '@internal/utils/emojiHandler';
import type { ResponseItem, ResponseProblem, StickerProblem } from '../types/responseManager';
import { describeError } from './answered';

export interface StickerInfo {
  id: string;
  name: string;
  available?: boolean | null;
}

export const MAX_STICKER_TYPED = 100;

/** Finds a typed name or id among the server's stickers; a text that finds no single usable sticker is kept with its reason. */
export function resolveSticker(typed: string, stickers: StickerInfo[]): ResponseItem {
  const text = typed.trim();
  const kept = (problem: StickerProblem): ResponseItem => ({ value: '', inputValue: text, problem });
  if (text.length > MAX_STICKER_TYPED) return kept('unknown');

  let found = stickers.find(s => s.id === text);
  if (!found) {
    const lower = text.toLowerCase();
    const named = stickers.filter(s => s.name.toLowerCase() === lower);
    const exact = named.filter(s => s.name === text);
    if (named.length === 1) found = named[0];
    else if (exact.length === 1) found = exact[0];
    else if (named.length > 1) return kept('ambiguous');
  }
  if (!found) return kept('unknown');
  if (found.available === false) return kept('unavailable');
  return { value: found.id, displayValue: found.name, inputValue: text };
}

/** Lists the server's stickers from Discord itself, so no gateway cache or intent is needed. */
export async function fetchGuildStickers(client: Client | undefined, guildId: string): Promise<StickerInfo[] | null> {
  if (!client) return null;
  try {
    const guild = await client.guilds.fetch(guildId);
    const listed = await guild.stickers.fetch();
    return [...listed.values()].map(s => ({ id: s.id, name: s.name, available: s.available }));
  } catch (error) {
    console.warn(`[ResponseManager] The server's stickers could not be read: ${describeError(error)}`);
    return null;
  }
}

export async function resolveTypedSticker(client: Client | undefined, guildId: string, typed: string): Promise<ResponseItem> {
  const stickers = await fetchGuildStickers(client, guildId);
  if (!stickers) return { value: '', inputValue: typed.trim(), problem: 'unread' };
  return resolveSticker(typed, stickers);
}

export function stickerProblemText(problem: ResponseProblem): string {
  switch (problem) {
    case 'ambiguous': return 'matches more than one sticker of this server by name; type its id instead';
    case 'unavailable': return 'is a sticker this server cannot use now, which happens when it loses Server Boosts';
    case 'unread': return 'could not be checked, since the server\'s stickers could not be read';
    default: return 'is not the name or id of a sticker of this server';
  }
}

const QUOTED_LENGTH = 100;

/** A kept text as a list shows it: on one line, cut for the list only; the whole text stays stored. */
export const quoted = (text: string) => `"${truncateWithEmojis(text.replace(/\s+/g, ' ').trim(), QUOTED_LENGTH)}"`;

/** How one sticker answer reads in a list: its name, or the kept text with the warning sign and its reason. */
export function stickerLine(item: ResponseItem): string {
  if (item.problem) return `⚠️ ${quoted(item.inputValue ?? '')} ${stickerProblemText(item.problem)}. Press Edit to fix it; it is never sent.`;
  return `**${item.displayValue ?? item.value}**`;
}

export function usableResponses(responses: ResponseItem[] | undefined): ResponseItem[] {
  return (responses ?? []).filter(r => !r.problem);
}
