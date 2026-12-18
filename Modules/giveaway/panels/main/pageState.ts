/**
 * Page State Management
 * Stores current page per user per guild for persistent panel state
 */

const PAGE_STATE_TTL = 30 * 60 * 1000; // 30 minutes

interface PageStateEntry {
  page: number;
  timestamp: number;
}

const userPageState = new Map<string, PageStateEntry>();

// Stale entries go when a page is set, so the module starts no timer of its own
function dropStale(now: number): void {
  for (const [key, value] of userPageState.entries()) {
    if (now - value.timestamp > PAGE_STATE_TTL) {
      userPageState.delete(key);
    }
  }
}

function getPageStateKey(userId: string, guildId: string): string {
  return `${guildId}:${userId}`;
}

export function setPageState(userId: string, guildId: string, page: number): void {
  const now = Date.now();
  dropStale(now);
  userPageState.set(getPageStateKey(userId, guildId), { page, timestamp: now });
}

export function getPageState(userId: string, guildId: string): number {
  const state = userPageState.get(getPageStateKey(userId, guildId));
  if (!state || Date.now() - state.timestamp > PAGE_STATE_TTL) return 0;
  return state.page;
}
