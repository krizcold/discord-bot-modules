import { BoosterRoleEngine, BoosterRoleStore, EngineDeps, GuildPort, WriteAnswer } from '../engine';
import { BoosterRoleFile, MemberFacts, RoleProblem, emptyFile } from '../logic';
import { BoosterRoleSettings } from '../settingsRead';

export const ROLE = 'r1';
export const DAY = 24 * 60 * 60_000;
export const at = (iso: string) => Date.parse(iso);

/** A store that keeps each server's file as JSON, as the bot does; `answers` refuses or throws the next updates in order. */
export class FakeStore implements BoosterRoleStore {
  readonly files = new Map<string, string>();
  readonly answers: (WriteAnswer | Error | undefined)[] = [];
  updates = 0;

  /** What the bot's plain read serves when the data is not ready: the default. The engine must not use it. */
  load(): unknown {
    return emptyFile();
  }

  update(guildId: string, fn: (stored: unknown) => BoosterRoleFile): WriteAnswer {
    this.updates++;
    const forced = this.answers.shift();
    if (forced instanceof Error) throw forced;
    if (forced) return forced;
    const text = this.files.get(guildId);
    this.files.set(guildId, JSON.stringify(fn(text === undefined ? emptyFile() : JSON.parse(text))));
    return { outcome: 'saved' };
  }

  file(guildId = 'g'): BoosterRoleFile {
    const text = this.files.get(guildId);
    return text === undefined ? emptyFile() : JSON.parse(text);
  }
}

export interface FakeMember {
  id: string;
  premiumSince: number | null;
  roleIds: string[];
}

/** A server whose members gain the role when it is given, as Discord does. */
export class FakeGuild implements GuildPort {
  members: FakeMember[] = [];
  problem: RoleProblem | null = null;
  failGives = 0;
  fetchError: Error | null = null;
  fetches = 0;
  gives: string[] = [];
  fetchGate: Promise<void> | null = null;

  constructor(readonly id = 'g') {}

  add(id: string, premiumSince: number | null, roleIds: string[] = []): FakeMember {
    const member = { id, premiumSince, roleIds };
    this.members.push(member);
    return member;
  }

  member(id: string): FakeMember {
    return this.members.find(m => m.id === id)!;
  }

  facts(id: string): MemberFacts {
    const member = this.member(id);
    return { id: member.id, premiumSince: member.premiumSince, roleIds: [...member.roleIds] };
  }

  async roleProblem(): Promise<RoleProblem | null> {
    return this.problem;
  }

  async fetchMembers(): Promise<MemberFacts[]> {
    this.fetches++;
    if (this.fetchGate) await this.fetchGate;
    if (this.fetchError) throw this.fetchError;
    return this.members.map(m => this.facts(m.id));
  }

  async giveRole(userId: string, roleId: string): Promise<void> {
    if (this.failGives > 0) {
      this.failGives--;
      throw new Error('Missing Permissions');
    }
    this.gives.push(userId);
    const member = this.member(userId);
    if (!member.roleIds.includes(roleId)) member.roleIds.push(roleId);
  }
}

export class FakeTimers {
  readonly pending = new Map<number, { fn: () => void; ms: number }>();
  private next = 1;

  set = (fn: () => void, ms: number): unknown => {
    const id = this.next++;
    this.pending.set(id, { fn, ms });
    return id;
  };

  clear = (handle: unknown): void => {
    this.pending.delete(handle as number);
  };

  /** Runs every armed timer once. */
  fire(): void {
    const due = [...this.pending.entries()];
    this.pending.clear();
    for (const [, timer] of due) timer.fn();
  }
}

export const flush = () => new Promise<void>(resolve => setImmediate(resolve));

export interface Rig {
  engine: BoosterRoleEngine;
  store: FakeStore;
  guild: FakeGuild;
  timers: FakeTimers;
  logs: string[];
  clock: { now: number };
  settings: BoosterRoleSettings;
}

export function rig(options: { settings?: Partial<BoosterRoleSettings>; now?: number; deps?: Partial<EngineDeps> } = {}): Rig {
  const store = new FakeStore();
  const guild = new FakeGuild();
  const timers = new FakeTimers();
  const logs: string[] = [];
  const clock = { now: options.now ?? at('2026-06-01T12:00:00Z') };
  const settings: BoosterRoleSettings = { enabled: true, roleId: ROLE, months: 3, ...options.settings };
  const engine = new BoosterRoleEngine({
    now: () => clock.now,
    store,
    readSettings: () => settings,
    guilds: () => [guild],
    timers,
    log: line => logs.push(line),
    ...options.deps,
  });
  return { engine, store, guild, timers, logs, clock, settings };
}
