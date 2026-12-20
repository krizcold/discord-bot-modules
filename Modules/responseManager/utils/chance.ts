export const MIN_CHANCE = 1 / 1_000_000;
export const MAX_CHANCE_TYPED = 40;

export type ChanceProblem = 'notChance' | 'tooSmall' | 'tooLarge';

/** What a typed chance means: undefined is every time. */
export type ChanceRead = { chance: number | undefined } | { problem: ChanceProblem };

const WHOLE = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/;

function whole(text: string): number | null {
  return WHOLE.test(text) ? Number(text.replace(/,/g, '')) : null;
}

function checked(share: number): ChanceRead {
  if (!Number.isFinite(share)) return { problem: 'notChance' };
  if (share > 1 + 1e-12) return { problem: 'tooLarge' };
  if (share < MIN_CHANCE * (1 - 1e-9)) return { problem: 'tooSmall' };
  return { chance: share >= 1 - 1e-12 ? undefined : share };
}

/** Reads `25%`, `0.1%`, `25` (a percentage), `1 in 1000` or `1/1000`; empty is every time. */
export function readChance(text: string): ChanceRead {
  const value = text.trim().toLowerCase();
  if (value === '') return { chance: undefined };

  const percent = /^(\d+(?:\.\d+)?|\.\d+)\s*%?$/.exec(value);
  if (percent) return checked(Number(percent[1]) / 100);

  const oneIn = /^([\d,]+)\s*(?:in|\/)\s*([\d,]+)$/.exec(value);
  if (oneIn) {
    const times = whole(oneIn[1]);
    const out = whole(oneIn[2]);
    if (times === null || out === null || out === 0) return { problem: 'notChance' };
    return checked(times / out);
  }

  if (/^-\s*\d/.test(value)) return { problem: 'tooSmall' };
  return { problem: 'notChance' };
}

/** Reads one sent chance form: a text that is understood replaces the chance, any other is kept and the chance stays. */
export function readChanceForm(text: string, stored: number | undefined): { chance: number | undefined; chanceTyped: string | undefined } {
  const read = readChance(text);
  if ('chance' in read) return { chance: read.chance, chanceTyped: undefined };
  return { chance: stored, chanceTyped: text.trim().slice(0, MAX_CHANCE_TYPED) };
}

/** A stored chance that the flow rolls for; anything else answers every time. */
export function rolledChance(chance: unknown): number | null {
  return typeof chance === 'number' && Number.isFinite(chance) && chance > 0 && chance < 1 ? chance : null;
}

/** A roll from 0 up to but not including 1 wins when it is below the chance. */
export function winsRoll(chance: number, roll: number): boolean {
  return roll < chance;
}

function percentText(chance: number): string {
  return `${Number((chance * 100).toPrecision(4))}%`;
}

function oneInCount(chance: number): number | null {
  const count = 1 / chance;
  const rounded = Math.round(count);
  return Math.abs(count - rounded) < 1e-6 * rounded ? rounded : null;
}

/** `1 in 1,000 (0.1%)` below 1%, `25%` from there on, `every time` without a chance. */
export function chanceText(chance: number | undefined): string {
  const share = rolledChance(chance);
  if (share === null) return 'every time';
  if (share >= 0.01) return percentText(share);
  const count = oneInCount(share);
  const n = (count ?? Math.round(1 / share)).toLocaleString('en-US');
  return `${count === null ? 'about ' : ''}1 in ${n} (${percentText(share)})`;
}

/** What the form shows for a stored chance, in a form it reads back to the same value. */
export function chanceInput(chance: number | undefined): string {
  const share = rolledChance(chance);
  if (share === null) return '';
  const count = oneInCount(share);
  if (count !== null) return `1 in ${count}`;
  return `${Number((share * 100).toPrecision(12))}%`;
}

const quoted = (text: string) => `"${text.replace(/\s+/g, ' ').trim()}"`;

export function chanceProblemText(typed: string): string {
  const read = readChance(typed);
  const problem = 'problem' in read ? read.problem : 'notChance';
  if (problem === 'tooSmall') return 'is below 1 in 1,000,000';
  if (problem === 'tooLarge') return 'is above 100%';
  return 'is not a percentage or "1 in N"';
}

/** The line that names a kept chance text, its reason and the chance in force; null when nothing is kept. */
export function chanceKeptLine(typed: string | undefined, inForce: number | undefined): string | null {
  if (typed === undefined) return null;
  return `⚠️ Chance ${quoted(typed)} ${chanceProblemText(typed)}, so \`${chanceText(inForce)}\` is in force. Press Edit to fix it.`;
}
