import { ExtraPrizes, GiveawayRecord } from '../types';

export function extraPrizesOf(holder: { extraPrizes?: unknown }): ExtraPrizes {
  return holder.extraPrizes === 'shared' ? 'shared' : 'unclaimed';
}

/**
 * The winner of each prize. The prize of place i goes to places[i]; a prize whose place has no winner goes to the
 * winners in order, one each and from the first again, when shared, and to nobody when unclaimed.
 */
export function assignPrizes(prizeCount: number, places: Array<string | null>, mode: ExtraPrizes): Array<string | null> {
  const winnerIds = places.filter((id): id is string => !!id);
  let next = 0;
  return Array.from({ length: prizeCount }, (_, index) => {
    const placed = places[index];
    if (placed) return placed;
    if (mode === 'shared' && winnerIds.length > 0) return winnerIds[next++ % winnerIds.length];
    return null;
  });
}

/** The winner of each prize of a giveaway; one that ended before prizeWinners was stored is read from prizeAssignments. */
export function prizeWinnersOf(giveaway: GiveawayRecord): Array<string | null> {
  const prizes = giveaway.prizes ?? [];
  if (Array.isArray(giveaway.prizeWinners)) return prizes.map((_, index) => giveaway.prizeWinners![index] ?? null);
  const assignments = giveaway.prizeAssignments;
  const winners = giveaway.winners ?? [];
  const used = new Set<string>();
  return prizes.map((prize, index) => {
    const assigned = assignments
      ? Object.entries(assignments).find(([userId, given]) => given === prize && !used.has(userId))?.[0]
      : winners[index];
    if (!assigned || used.has(assigned)) return null;
    used.add(assigned);
    return assigned;
  });
}

export function prizesOfWinner(giveaway: GiveawayRecord, userId: string): string[] {
  const owners = prizeWinnersOf(giveaway);
  return (giveaway.prizes ?? []).filter((_, index) => owners[index] === userId);
}

export function prizesWithoutWinner(giveaway: GiveawayRecord): Array<{ index: number; prize: string }> {
  const owners = prizeWinnersOf(giveaway);
  return (giveaway.prizes ?? []).flatMap((prize, index) => (owners[index] ? [] : [{ index, prize }]));
}

/** Text in pieces of at most max characters each, never split inside a custom emoji or a character. */
export function splitText(text: string, max: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const token of text.match(/<a?:[a-zA-Z0-9_]+:\d+>|[\s\S]/gu) ?? []) {
    if (current !== '' && current.length + token.length > max) {
      pieces.push(current);
      current = '';
    }
    current += token;
  }
  if (current !== '') pieces.push(current);
  return pieces;
}

/** Numbered hidden prizes as lines of at most max characters; a longer prize goes on as many lines as it needs. */
export function prizeLines(entries: Array<{ number: number; prize: string }>, max: number): string[] {
  return entries.flatMap(({ number, prize }) => {
    const label = `**${number}.** `;
    return splitText(prize, max - label.length - 4).map((piece, index) => `${index === 0 ? label : ''}||${piece}||`);
  });
}

/** Items joined with a comma after a lead, as lines of at most max characters. */
export function listLines(lead: string, items: string[], max: number): string[] {
  const lines: string[] = [];
  let current = lead;
  items.forEach((item, index) => {
    const part = index === items.length - 1 ? item : `${item},`;
    if (current !== '' && current !== lead && current.length + 1 + part.length > max) {
      lines.push(current);
      current = part;
    } else {
      current = current === '' ? part : `${current} ${part}`;
    }
  });
  if (current !== '') lines.push(current);
  return lines;
}

/** Lines joined into as few texts as possible, each at most max characters; a line longer than max is cut. */
export function chunkLines(lines: string[], max: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const raw of lines) {
    const line = raw.length > max ? raw.slice(0, max) : raw;
    if (current !== '' && current.length + 1 + line.length > max) {
      chunks.push(current);
      current = line;
    } else {
      current = current === '' ? line : `${current}\n${line}`;
    }
  }
  if (current !== '') chunks.push(current);
  return chunks;
}
