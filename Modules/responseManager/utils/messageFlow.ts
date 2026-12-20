import type { Client, Message } from 'discord.js';
import { ResponseGroup, ResponseHistoryEntry } from '../types/responseManager';
import { matchGroup } from './patternParser';
import {
  AnsweredStore,
  claimTurn,
  describeAnswer,
  describeError,
  giveBackTurn,
  hasAnswered,
  normalizeAnswered,
} from './answered';
import type { Respond } from './responders';
import { rolledChance, winsRoll } from './chance';

export interface MessageFlowDeps {
  getEnabledGroups(guildId: string): ResponseGroup[];
  resolveHistory(message: Message, guildId: string): ResponseHistoryEntry | null;
  canSatisfy(template: string, message: Message, historyEntry: ResponseHistoryEntry | null): boolean;
  canTrigger(guildId: string, group: ResponseGroup, keyword: string): boolean;
  recordTrigger(guildId: string, group: ResponseGroup, keyword: string): void;
  answered: AnsweredStore;
  respond: Respond;
  recordHistory(guildId: string, entry: Omit<ResponseHistoryEntry, 'timestamp'>): void;
  log(line: string): void;
  /** A number from 0 up to but not including 1, for a group with a chance. */
  random(): number;
}

type Claim = 'claimed' | 'used' | 'failed';

function hasResponse(group: ResponseGroup): boolean {
  if (group.responseType === 'command') return Boolean(group.commandName);
  return (group.responses ?? []).some(r => !r.problem);
}

function canSatisfyGroupResponses(
  deps: MessageFlowDeps,
  group: ResponseGroup,
  message: Message,
  historyEntry: ResponseHistoryEntry | null
): boolean {
  if (group.responseType !== 'reply' && group.responseType !== 'respond') return true;
  if (group.responses.length === 0) return true;
  return group.responses.some(response => deps.canSatisfy(response.value, message, historyEntry));
}

export function makeMessageHandler(deps: MessageFlowDeps) {
  function turnUsed(guildId: string, group: ResponseGroup, message: Message): boolean | null {
    try {
      return hasAnswered(normalizeAnswered(deps.answered.read(guildId, group.id, message.channelId)), message.author.id);
    } catch (error) {
      deps.log(`[ResponseManager] Group "${group.name}" did not answer a message: who it answered could not be read: ${describeError(error)}`);
      return null;
    }
  }

  function claim(guildId: string, group: ResponseGroup, message: Message): Claim {
    let claimed = false;
    try {
      const answer = deps.answered.update(guildId, group.id, message.channelId, stored => {
        const file = normalizeAnswered(stored);
        claimed = claimTurn(file, message.author.id);
        return file;
      });
      if (answer.outcome !== 'saved') {
        deps.log(`[ResponseManager] Group "${group.name}" did not answer a message: the member's turn could not be stored: ${describeAnswer(answer)}`);
        return 'failed';
      }
    } catch (error) {
      deps.log(`[ResponseManager] Group "${group.name}" did not answer a message: the member's turn could not be stored: ${describeError(error)}`);
      return 'failed';
    }
    return claimed ? 'claimed' : 'used';
  }

  function giveBack(guildId: string, group: ResponseGroup, message: Message): void {
    try {
      const answer = deps.answered.update(guildId, group.id, message.channelId, stored => {
        const file = normalizeAnswered(stored);
        giveBackTurn(file, message.author.id);
        return file;
      });
      if (answer.outcome !== 'saved') {
        deps.log(`[ResponseManager] Group "${group.name}" could not answer a member and did not give the turn back: ${describeAnswer(answer)}`);
      }
    } catch (error) {
      deps.log(`[ResponseManager] Group "${group.name}" could not answer a member and did not give the turn back: ${describeError(error)}`);
    }
  }

  return async function handleMessage(client: Client, message: Message): Promise<void> {
    if (message.author.bot) return;
    const guildId = message.guildId;
    if (!guildId) return;

    const groups = deps.getEnabledGroups(guildId);
    if (groups.length === 0) return;

    const historyEntry = deps.resolveHistory(message, guildId);

    for (const group of groups) {
      if (!group.enabled) continue;
      if (!canSatisfyGroupResponses(deps, group, message, historyEntry)) continue;
      if (group.matchMode === 'any' && message.system) continue;

      const match = matchGroup(group, message.content, message.channelId);
      if (!match.matched || !match.pattern) continue;
      const keyword = match.pattern.pattern;
      const once = group.oncePerMember === true;

      if (once && !hasResponse(group)) return;
      if (once) {
        const used = turnUsed(guildId, group, message);
        if (used === null) return;
        if (used) continue;
      }

      const chance = rolledChance(group.chance);
      if (chance !== null && !winsRoll(chance, deps.random())) continue;

      if (!deps.canTrigger(guildId, group, keyword)) return;

      if (once) {
        const claimed = claim(guildId, group, message);
        if (claimed === 'failed') return;
        if (claimed === 'used') continue;
      }

      deps.recordTrigger(guildId, group, keyword);

      let answer;
      try {
        answer = await deps.respond(client, message, group, match, { message, guildId, historyEntry });
      } catch (error) {
        if (once) giveBack(guildId, group, message);
        throw error;
      }
      if (!answer.sent) {
        if (once) giveBack(guildId, group, message);
        return;
      }

      if (group.trackHistory !== false && answer.value) {
        try {
          deps.recordHistory(guildId, {
            channelId: message.channelId,
            messageId: message.id,
            userId: message.author.id,
            groupId: group.id,
            groupName: group.name,
            keyword,
            responseType: group.responseType,
            response: answer.value,
          });
        } catch (error) {
          deps.log(`[ResponseManager] The answer of group "${group.name}" was not added to the history: ${describeError(error)}`);
        }
      }
      return;
    }
  };
}
