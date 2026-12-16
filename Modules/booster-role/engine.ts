import { BoosterRoleSettings } from './settingsRead';
import {
  BoosterRoleFile,
  MemberFacts,
  PROBLEM_TEXT,
  RoleProblem,
  decide,
  dropEnded,
  normalizeFile,
  recordGiven,
} from './logic';

export const DAY_MS = 24 * 60 * 60_000;

export type WriteAnswer =
  | { outcome: 'saved' }
  | { outcome: 'frozen' }
  | { outcome: 'refused'; cause: string; reason?: string };

export interface BoosterRoleStore {
  /** Saves what fn returns from what is stored, in one step. May throw when the bot cannot serve data. */
  update(guildId: string, fn: (stored: unknown) => BoosterRoleFile): WriteAnswer;
}

export interface GuildPort {
  id: string;
  roleProblem(roleId: string): Promise<RoleProblem | null>;
  fetchMembers(): Promise<MemberFacts[]>;
  giveRole(userId: string, roleId: string): Promise<void>;
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface EngineDeps {
  now: () => number;
  store: BoosterRoleStore;
  readSettings: (guildId: string) => BoosterRoleSettings;
  guilds: () => GuildPort[];
  timers: Timers;
  log: (line: string) => void;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeAnswer(answer: WriteAnswer): string {
  if (answer.outcome === 'refused') return `refused (${answer.cause}${answer.reason ? `: ${answer.reason}` : ''})`;
  return answer.outcome;
}

export class BoosterRoleEngine {
  private generation = 0;
  private timer: unknown = null;
  private readonly logged = new Set<string>();

  constructor(private readonly deps: EngineDeps) {}

  /** Checks every server now, then once a day, each check armed after the one before has finished. */
  start(): void {
    this.stop();
    this.logged.clear();
    const generation = this.generation;
    void this.cycle(generation);
  }

  stop(): void {
    this.generation++;
    if (this.timer !== null) this.deps.timers.clear(this.timer);
    this.timer = null;
  }

  private live(generation: number): boolean {
    return generation === this.generation;
  }

  private async cycle(generation: number): Promise<void> {
    await this.checkAll(generation);
    if (!this.live(generation)) return;
    this.timer = this.deps.timers.set(() => {
      this.timer = null;
      if (this.live(generation)) void this.cycle(generation);
    }, DAY_MS);
  }

  async checkAll(generation = this.generation): Promise<void> {
    let guilds: GuildPort[];
    try {
      guilds = this.deps.guilds();
    } catch (error) {
      this.deps.log(`[BoosterRole] Could not list the servers to check: ${describe(error)}`);
      return;
    }
    for (const guild of guilds) {
      if (!this.live(generation)) return;
      try {
        await this.checkGuild(guild, generation);
      } catch (error) {
        this.deps.log(`[BoosterRole] The check of server ${guild.id} stopped: ${describe(error)}`);
      }
    }
  }

  private readSettings(guildId: string): BoosterRoleSettings | null {
    try {
      const settings = this.deps.readSettings(guildId);
      return settings.enabled && settings.roleId !== '' ? settings : null;
    } catch (error) {
      this.deps.log(`[BoosterRole] Could not read the settings of server ${guildId}: ${describe(error)}`);
      return null;
    }
  }

  private async usable(guild: GuildPort, roleId: string): Promise<boolean> {
    const problem = await guild.roleProblem(roleId);
    if (!problem) return true;
    const key = `${guild.id}:${roleId}:${problem}`;
    if (!this.logged.has(key)) {
      this.logged.add(key);
      this.deps.log(`[BoosterRole] The role for boosters on server ${guild.id} is not given: ${PROBLEM_TEXT[problem]}`);
    }
    return false;
  }

  /** Reads through an update, which refuses when the data cannot be served where a plain read would give the default. */
  private loadFile(guildId: string): BoosterRoleFile | null {
    let file: BoosterRoleFile | null = null;
    try {
      const answer = this.deps.store.update(guildId, stored => {
        file = normalizeFile(stored);
        return normalizeFile(stored);
      });
      if (answer.outcome !== 'saved') {
        this.deps.log(`[BoosterRole] Could not read who got the role on server ${guildId}: ${describeAnswer(answer)}`);
        return null;
      }
    } catch (error) {
      this.deps.log(`[BoosterRole] Could not read who got the role on server ${guildId}: ${describe(error)}`);
      return null;
    }
    return file;
  }

  private store(guildId: string, userId: string, roleId: string, boostStart: number, failure: string): boolean {
    try {
      const answer = this.deps.store.update(guildId, stored => {
        const file = normalizeFile(stored);
        recordGiven(file, userId, roleId, boostStart);
        return file;
      });
      if (answer.outcome === 'saved') return true;
      this.deps.log(`[BoosterRole] Server ${guildId}: ${failure}: ${describeAnswer(answer)}`);
    } catch (error) {
      this.deps.log(`[BoosterRole] Server ${guildId}: ${failure}: ${describe(error)}`);
    }
    return false;
  }

  private recordHeld(guildId: string, member: MemberFacts, roleId: string): void {
    this.store(guildId, member.id, roleId, member.premiumSince as number,
      'a booster already holds the role, but that could not be stored, so the bot may give it back if it is taken away during this boost');
  }

  /** Gives the role and records it once Discord confirmed it. Answers the error when the role was not given. */
  private async give(guild: GuildPort, member: MemberFacts, roleId: string): Promise<unknown> {
    try {
      await guild.giveRole(member.id, roleId);
    } catch (error) {
      return error ?? new Error('unknown error');
    }
    const boostStart = member.premiumSince as number;
    const notStored = 'gave the role to a member, but could not store that it was given, so the bot may give it again during this boost';
    this.store(guild.id, member.id, roleId, boostStart, notStored);
    return null;
  }

  async checkGuild(guild: GuildPort, generation = this.generation): Promise<void> {
    const settings = this.readSettings(guild.id);
    if (!settings || !(await this.usable(guild, settings.roleId))) return;
    const snapshotAt = this.deps.now();
    let members: MemberFacts[];
    try {
      members = await guild.fetchMembers();
    } catch (error) {
      this.deps.log(`[BoosterRole] Could not fetch the members of server ${guild.id}; the next check tries again: ${describe(error)}`);
      return;
    }
    if (!this.live(generation)) return;
    const file = this.loadFile(guild.id);
    if (!file) return;

    let failed = 0;
    let firstError: unknown = null;
    for (const member of members) {
      if (!this.live(generation)) return;
      const decision = decide(member, settings, file, this.deps.now());
      if (decision === 'record') this.recordHeld(guild.id, member, settings.roleId);
      if (decision !== 'give') continue;
      const error = await this.give(guild, member, settings.roleId);
      if (error !== null) {
        failed++;
        firstError ??= error;
      }
    }
    if (failed > 0) {
      this.deps.log(`[BoosterRole] Could not give the role to ${failed} member(s) on server ${guild.id}; the next check tries again: ${describe(firstError)}`);
    }

    const boostStarts = new Map(members.map(member => [member.id, member.premiumSince]));
    if (dropEnded(normalizeFile(file), boostStarts, snapshotAt) === 0) return;
    try {
      const answer = this.deps.store.update(guild.id, stored => {
        const current = normalizeFile(stored);
        dropEnded(current, boostStarts, snapshotAt);
        return current;
      });
      if (answer.outcome !== 'saved') this.deps.log(`[BoosterRole] Could not drop the records of ended boosts on server ${guild.id}: ${describeAnswer(answer)}`);
    } catch (error) {
      this.deps.log(`[BoosterRole] Could not drop the records of ended boosts on server ${guild.id}: ${describe(error)}`);
    }
  }

  /** Called when a member's boost changed; never throws. */
  async memberChanged(guild: GuildPort, member: MemberFacts): Promise<void> {
    try {
      const settings = this.readSettings(guild.id);
      if (!settings || member.premiumSince === null || !(await this.usable(guild, settings.roleId))) return;
      const file = this.loadFile(guild.id);
      if (!file) return;
      const decision = decide(member, settings, file, this.deps.now());
      if (decision === 'record') this.recordHeld(guild.id, member, settings.roleId);
      if (decision !== 'give') return;
      const error = await this.give(guild, member, settings.roleId);
      if (error !== null) {
        this.deps.log(`[BoosterRole] Could not give the role to a member on server ${guild.id}; the next check tries again: ${describe(error)}`);
      }
    } catch (error) {
      this.deps.log(`[BoosterRole] A boost change on server ${guild.id} was not handled: ${describe(error)}`);
    }
  }
}
