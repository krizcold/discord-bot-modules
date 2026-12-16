/** The members one group answered in one channel. */
export interface AnsweredFile {
  members: string[];
}

export type WriteAnswer =
  | { outcome: 'saved' }
  | { outcome: 'frozen' }
  | { outcome: 'refused'; cause: string; reason?: string };

export interface AnsweredStore {
  /** What is stored for the group in the channel. May throw when the bot cannot serve data. */
  read(guildId: string, groupId: string, channelId: string): unknown;
  /** Saves what fn returns from what is stored, in one step. May throw when the bot cannot serve data. */
  update(guildId: string, groupId: string, channelId: string, fn: (stored: unknown) => AnsweredFile): WriteAnswer;
}

/** Group ids hold no '-', so the prefix of one group never matches another group's files. */
export function answeredPrefix(groupId: string): string {
  return `answered-${groupId}-`;
}

export function answeredFileName(groupId: string, channelId: string): string {
  return `${answeredPrefix(groupId)}${channelId}.json`;
}

export function emptyAnswered(): AnsweredFile {
  return { members: [] };
}

export function normalizeAnswered(stored: unknown): AnsweredFile {
  const ids = typeof stored === 'object' && stored !== null && Array.isArray((stored as { members?: unknown }).members)
    ? (stored as { members: unknown[] }).members
    : [];
  return { members: [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))] };
}

export function hasAnswered(file: AnsweredFile, userId: string): boolean {
  return file.members.includes(userId);
}

export function claimTurn(file: AnsweredFile, userId: string): boolean {
  if (hasAnswered(file, userId)) return false;
  file.members.push(userId);
  return true;
}

export function giveBackTurn(file: AnsweredFile, userId: string): void {
  file.members = file.members.filter(id => id !== userId);
}

export function describeAnswer(answer: WriteAnswer): string {
  if (answer.outcome === 'refused') return `refused (${answer.cause}${answer.reason ? `: ${answer.reason}` : ''})`;
  return answer.outcome;
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
