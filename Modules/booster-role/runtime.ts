import { Client, Guild, GuildMember, PermissionFlagsBits } from 'discord.js';
import { updateModuleData } from '@internal/utils/dataManager';
import { getModuleSetting } from '@internal/utils/settings/settingsStorage';
import { BoosterRoleEngine, BoosterRoleStore, GuildPort } from './engine';
import { BoosterRoleFile, DATA_FILE, MODULE_NAME, MemberFacts, emptyFile, roleProblemOf } from './logic';
import { BoosterRoleSettings, settingsFrom } from './settingsRead';
const GIVE_REASON = 'Booster Role: boosted the server for the set number of months';

interface RuntimeSlot {
  engine: BoosterRoleEngine | null;
}

const SLOT_KEY = Symbol.for('smdb.booster-role.runtime');

/** One slot per process, kept on globalThis because a reload imports the module's files again. */
function slot(): RuntimeSlot {
  const holder = globalThis as unknown as Record<symbol, RuntimeSlot | undefined>;
  let current = holder[SLOT_KEY];
  if (!current) {
    current = { engine: null };
    holder[SLOT_KEY] = current;
  }
  return current;
}

export function readSettings(guildId: string): BoosterRoleSettings {
  return settingsFrom(key => getModuleSetting(MODULE_NAME, key, guildId));
}

const store: BoosterRoleStore = {
  update: (guildId, fn) => {
    const result = updateModuleData<unknown>(DATA_FILE, guildId, MODULE_NAME, emptyFile(), stored => fn(stored) as BoosterRoleFile);
    return result.outcome === 'saved' ? { outcome: 'saved' } : result;
  },
};

export function memberFacts(member: GuildMember): MemberFacts {
  return { id: member.id, premiumSince: member.premiumSinceTimestamp, roleIds: [...member.roles.cache.keys()] };
}

function guildPort(guild: Guild): GuildPort {
  return {
    id: guild.id,
    async roleProblem(roleId) {
      const me = guild.members.me ?? await guild.members.fetchMe();
      const role = guild.roles.cache.get(roleId);
      return roleProblemOf(
        role ? { isEveryone: role.id === guild.id, managed: role.managed, belowBot: role.comparePositionTo(me.roles.highest) < 0 } : null,
        me.permissions.has(PermissionFlagsBits.ManageRoles),
      );
    },
    async fetchMembers() {
      const members = await guild.members.fetch();
      return [...members.values()].map(memberFacts);
    },
    async giveRole(userId, roleId) {
      await guild.members.addRole({ user: userId, role: roleId, reason: GIVE_REASON });
    },
  };
}

export function startBoosterRole(client: Client): void {
  stopBoosterRole();
  const engine = new BoosterRoleEngine({
    now: () => Date.now(),
    store,
    readSettings,
    guilds: () => [...client.guilds.cache.values()].map(guildPort),
    timers: {
      set: (fn, ms) => {
        const handle = setTimeout(fn, ms);
        handle.unref?.();
        return handle;
      },
      clear: handle => clearTimeout(handle as NodeJS.Timeout),
    },
    log: line => console.warn(line),
  });
  slot().engine = engine;
  engine.start();
}

export function stopBoosterRole(): void {
  const current = slot();
  current.engine?.stop();
  current.engine = null;
}

export async function boostChanged(member: GuildMember): Promise<void> {
  const engine = slot().engine;
  if (engine) await engine.memberChanged(guildPort(member.guild), memberFacts(member));
}
