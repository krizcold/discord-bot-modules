import { Client, Message } from 'discord.js';
import { AnsweredFile, AnsweredStore, WriteAnswer, answeredFileName, emptyAnswered } from '../utils/answered';
import { makeRespond } from '../utils/responders';
import { makeMessageHandler } from '../utils/messageFlow';
import { canTrigger, recordTrigger } from '../utils/cooldownManager';
import { ResponseGroup, ResponseHistoryEntry } from '../types/responseManager';

let groupCount = 0;

/** A group as the panel saves it; each call gets a new id, so the in-memory cooldowns of one test do not reach another. */
export function group(fields: Partial<ResponseGroup> = {}): ResponseGroup {
  groupCount++;
  return {
    id: `grp_test_${groupCount}`,
    name: `Group ${groupCount}`,
    enabled: true,
    keywords: [],
    matchMode: 'any',
    responseType: 'react',
    responses: [{ value: 'wave', displayValue: ':wave:' }],
    selectionMode: 'random',
    enabledChannels: [],
    groupCooldown: { charges: 0, reloadSeconds: 1 },
    keywordCooldown: { charges: 0, reloadSeconds: 0 },
    ...fields,
  };
}

/** A store that keeps each group's file per channel as JSON, as the bot does; `answers` refuses or throws the next updates in order. */
export class FakeAnsweredStore implements AnsweredStore {
  readonly files = new Map<string, string>();
  readonly answers: (WriteAnswer | Error | undefined)[] = [];
  readonly touched: string[] = [];
  readError: Error | null = null;
  updates = 0;

  private key(guildId: string, groupId: string, channelId: string): string {
    const key = `${guildId}/${answeredFileName(groupId, channelId)}`;
    this.touched.push(key);
    return key;
  }

  read(guildId: string, groupId: string, channelId: string): unknown {
    if (this.readError) throw this.readError;
    const text = this.files.get(this.key(guildId, groupId, channelId));
    return text === undefined ? emptyAnswered() : JSON.parse(text);
  }

  update(guildId: string, groupId: string, channelId: string, fn: (stored: unknown) => AnsweredFile): WriteAnswer {
    this.updates++;
    const forced = this.answers.shift();
    if (forced instanceof Error) throw forced;
    if (forced) return forced;
    const key = this.key(guildId, groupId, channelId);
    const stored = this.files.get(key);
    this.files.set(key, JSON.stringify(fn(stored === undefined ? emptyAnswered() : JSON.parse(stored))));
    return { outcome: 'saved' };
  }

  file(groupId: string, channelId = 'c1', guildId = 'g'): AnsweredFile {
    const text = this.files.get(`${guildId}/${answeredFileName(groupId, channelId)}`);
    return text === undefined ? emptyAnswered() : JSON.parse(text);
  }
}

export interface Sent {
  kind: 'react' | 'reply' | 'send';
  value: unknown;
  messageId: string;
}

export interface MessageOptions {
  id?: string;
  userId?: string;
  channelId?: string;
  content?: string;
  bot?: boolean;
  system?: boolean;
  fails?: boolean;
  failCode?: number;
  delayMs?: number;
}

let messageCount = 0;

/** `rolls` are the random numbers the flow gets, in order; a roll nobody planned for fails the test. */
export function setup(groups: ResponseGroup[], options: { commandRuns?: boolean; rolls?: number[] } = {}) {
  const store = new FakeAnsweredStore();
  const sent: Sent[] = [];
  const logs: string[] = [];
  const history: Omit<ResponseHistoryEntry, 'timestamp'>[] = [];
  const commands: string[] = [];
  const rolls = [...(options.rolls ?? [])];
  const rolled: number[] = [];
  const random = () => {
    const next = rolls.shift();
    if (next === undefined) throw new Error('the flow rolled where no roll was planned');
    rolled.push(next);
    return next;
  };

  const handleMessage = makeMessageHandler({
    getEnabledGroups: () => groups.filter(g => g.enabled),
    resolveHistory: () => null,
    canSatisfy: () => true,
    canTrigger,
    recordTrigger,
    answered: store,
    respond: makeRespond({
      inject: template => template,
      setSequenceIndex: () => {},
      runCommand: async (_client, _message, g) => {
        commands.push(g.commandName || '');
        return options.commandRuns ?? true;
      },
      pickIndex: () => 0,
      log: line => { logs.push(line); },
    }),
    recordHistory: (_guildId, entry) => { history.push(entry); },
    log: line => { logs.push(line); },
    random,
  });

  function message(opts: MessageOptions = {}): Message {
    messageCount++;
    const id = opts.id ?? `m${messageCount}`;
    const act = async (kind: Sent['kind'], value: unknown) => {
      if (opts.delayMs) await new Promise(resolve => setTimeout(resolve, opts.delayMs));
      if (opts.failCode) throw Object.assign(new Error('Unknown Sticker'), { code: opts.failCode });
      if (opts.fails) throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
      sent.push({ kind, value, messageId: id });
    };
    return {
      id,
      guildId: 'g',
      channelId: opts.channelId ?? 'c1',
      content: opts.content ?? 'hello',
      system: opts.system ?? false,
      author: { id: opts.userId ?? 'u1', bot: opts.bot ?? false },
      reference: null,
      react: (emoji: unknown) => act('react', emoji),
      reply: (payload: unknown) => act('reply', payload),
      channel: { send: (payload: unknown) => act('send', payload) },
    } as unknown as Message;
  }

  const send = (opts: MessageOptions = {}) => handleMessage({} as Client, message(opts));

  return { store, sent, logs, history, commands, rolled, send, message, handleMessage };
}
