import type { Client, Message } from 'discord.js';
import type { VariableContext } from './responseVariables';
import { PatternMatchResult, ResponseGroup, ResponseItem } from '../types/responseManager';
import { describeError } from './answered';

export type Answer = { sent: true; value: string | null } | { sent: false };

export interface ResponderDeps {
  inject(template: string, context: VariableContext): string;
  setSequenceIndex(guildId: string, groupId: string, index: number): void;
  runCommand(client: Client, message: Message, group: ResponseGroup, match: PatternMatchResult): Promise<boolean>;
  pickIndex(count: number): number;
  log(line: string): void;
}

export type Respond = (
  client: Client,
  message: Message,
  group: ResponseGroup,
  match: PatternMatchResult,
  context: VariableContext
) => Promise<Answer>;

function nextResponse(deps: ResponderDeps, group: ResponseGroup): { response: ResponseItem; newIndex?: number } | null {
  const responses = (group.responses ?? []).filter(r => !r.problem);
  if (responses.length === 0) return null;
  if (group.selectionMode === 'random') {
    return { response: responses[deps.pickIndex(responses.length)] };
  }
  const nextIdx = ((group.lastSequenceIndex ?? -1) + 1) % responses.length;
  return { response: responses[nextIdx], newIndex: nextIdx };
}

function advance(deps: ResponderDeps, guildId: string, group: ResponseGroup, newIndex: number | undefined): void {
  if (newIndex === undefined) return;
  try {
    deps.setSequenceIndex(guildId, group.id, newIndex);
  } catch (error) {
    deps.log(`[ResponseManager] The next response of group "${group.name}" was not stored: ${describeError(error)}`);
  }
}

export function makeRespond(deps: ResponderDeps): Respond {
  return async function respond(client, message, group, match, context) {
    const guildId = message.guildId!;

    if (group.responseType === 'command') {
      const ran = await deps.runCommand(client, message, group, match);
      return ran ? { sent: true, value: group.commandName || null } : { sent: false };
    }

    const next = nextResponse(deps, group);
    if (!next) return { sent: false };

    if (group.responseType === 'react') {
      try {
        await message.react(next.response.value);
      } catch (error) {
        deps.log(`[ResponseManager] Failed to react with ${next.response.value}: ${describeError(error)}`);
        return { sent: false };
      }
      advance(deps, guildId, group, next.newIndex);
      return { sent: true, value: next.response.displayValue ?? null };
    }

    if (group.responseType === 'sticker') {
      const name = next.response.displayValue ?? next.response.value;
      try {
        await message.reply({ stickers: [next.response.value], allowedMentions: { parse: [], repliedUser: false } });
      } catch (error) {
        const code = (error as { code?: unknown })?.code;
        deps.log(`[ResponseManager] Failed to reply with the sticker "${name}"${code !== undefined ? ` (Discord code ${code})` : ''}: ${describeError(error)}`);
        return { sent: false };
      }
      advance(deps, guildId, group, next.newIndex);
      return { sent: true, value: name };
    }

    const text = deps.inject(next.response.value, context);
    try {
      if (group.responseType === 'reply') {
        await message.reply(text);
      } else if (group.responseType === 'respond' && 'send' in message.channel) {
        await message.channel.send(text);
      } else {
        return { sent: false };
      }
    } catch (error) {
      deps.log(`[ResponseManager] Failed to ${group.responseType === 'reply' ? 'reply' : 'respond'}: ${describeError(error)}`);
      return { sent: false };
    }
    advance(deps, guildId, group, next.newIndex);
    return { sent: true, value: text };
  };
}
