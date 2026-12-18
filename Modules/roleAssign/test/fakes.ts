import { Collection, PermissionsBitField } from 'discord.js';
import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { countV2Components, injectReturnButtonIfNeeded } from '@internal/utils/panel/panelResponseUtils';
import { pendingStore } from '../state';
import { groupStore } from '../manager/data';
import { cacheService } from '../manager/cache';
import { PendingRoleAssignment, RoleAssignmentGroup } from '../types/roleAssign';
import panel from '../panels/createPanel';

export const GUILD = '100000000000000001';
export const CHANNEL = '200000000000000001';
export const OWNER = '300000000000000009';
export const MOD = '300000000000000001';
export const STRANGER = '300000000000000077';
export const BOT = '300000000000000002';
export const RED = '400000000000000001';
export const BLUE = '400000000000000002';
export const ABOVE_MOD = '400000000000000003';
export const ABOVE_BOT = '400000000000000004';
export const MANAGED = '400000000000000005';
export const MOD_ROLE = '400000000000000006';
export const BOT_ROLE = '400000000000000007';
export const PASTAPOG = '500000000000000001';

export interface FakeRole { id: string; name: string; position: number; managed: boolean }

export class FakeMessage {
  deleted = false;
  reactions: string[] = [];
  failEdit = false;
  failDelete = false;
  constructor(public id: string, public payload: any, private channel: FakeChannel) {}
  async delete() {
    if (this.failDelete) throw new Error('Missing Access');
    this.deleted = true;
    this.channel.live.delete(this.id);
  }
  async edit(payload: any) {
    if (this.failEdit) throw new Error('Invalid Form Body');
    validatePayload(payload);
    this.payload = payload;
  }
  async react(emoji: string) {
    this.reactions.push(emoji);
  }
}

/** Builds every component and embed as Discord would read it, so a builder that Discord refuses throws here. */
export function validatePayload(payload: any): any {
  const json = {
    content: payload.content,
    components: (payload.components ?? []).map((component: any) => (typeof component.toJSON === 'function' ? component.toJSON() : component)),
    embeds: (payload.embeds ?? []).map((embed: any) => (typeof embed.toJSON === 'function' ? embed.toJSON() : embed)),
  };
  if (typeof json.content === 'string' && json.content.length > 2000) throw new Error('content too long');
  return json;
}

export class FakeChannel {
  live = new Map<string, FakeMessage>();
  sent: FakeMessage[] = [];
  sendCalls = 0;
  failAtSend: number | null = null;
  permissions = new PermissionsBitField(PermissionsBitField.All);
  private seq = 0;
  constructor(public id: string) {}
  async send(payload: any) {
    this.sendCalls++;
    if (this.failAtSend === this.sendCalls) throw new Error('Invalid Form Body: components[0]');
    validatePayload(payload);
    const message = new FakeMessage(`6${String(++this.seq).padStart(17, '0')}`, payload, this);
    this.sent.push(message);
    this.live.set(message.id, message);
    return message;
  }
  messages = {
    fetch: async (id: string) => {
      const found = this.live.get(id);
      if (!found) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      return found;
    },
  };
  permissionsFor() {
    return this.permissions;
  }
}

function member(id: string, position: number, name: string) {
  return { id, roles: { highest: { position, name } } };
}

export interface World {
  client: any;
  guild: any;
  channel: FakeChannel;
  roles: Collection<string, FakeRole>;
}

export let world: World;

const drafts = new Map<string, PendingRoleAssignment[]>();
const groups = new Map<string, RoleAssignmentGroup[]>();
pendingStore.load = guildId => structuredClone(drafts.get(guildId) ?? []);
pendingStore.save = (guildId, list) => void drafts.set(guildId, structuredClone(list));
groupStore.load = guildId => structuredClone(groups.get(guildId) ?? []);
groupStore.save = (guildId, list) => void groups.set(guildId, structuredClone(list));

export function addRole(id: string, name: string, position: number, managed = false): void {
  world.roles.set(id, { id, name, position, managed });
}

export function reset(): World {
  drafts.clear();
  groups.clear();
  cacheService.clear();
  const roles = new Collection<string, FakeRole>();
  const emojis = new Collection<string, any>();
  const pastapog = { id: PASTAPOG, name: 'pastapog', available: true, toString: () => `<:pastapog:${PASTAPOG}>` };
  emojis.set(PASTAPOG, pastapog);
  const members = new Collection<string, any>();
  members.set(MOD, member(MOD, 5, 'Moderators'));
  members.set(OWNER, member(OWNER, 1, 'Owner role'));
  const guild = {
    id: GUILD,
    ownerId: OWNER,
    available: true,
    roles: { cache: roles },
    emojis: { cache: emojis },
    members: {
      me: member(BOT, 7, 'Bot'),
      cache: members,
      fetch: async (id: string) => {
        const found = members.get(id);
        if (!found) throw Object.assign(new Error('Unknown Member'), { code: 10007 });
        return found;
      },
    },
  };
  const channel = new FakeChannel(CHANNEL);
  const client = {
    guilds: { cache: new Collection([[GUILD, guild]]) },
    emojis: { cache: emojis },
    channels: {
      fetch: async (id: string) => {
        if (id !== CHANNEL) throw Object.assign(new Error('Unknown Channel'), { code: 10003 });
        return channel;
      },
    },
  };
  world = { client, guild, channel, roles };
  addRole(GUILD, '@everyone', 0);
  addRole(RED, 'Red Team', 2);
  addRole(BLUE, 'Blue Team', 3);
  addRole(MOD_ROLE, 'Moderators', 5);
  addRole(ABOVE_MOD, 'Senior Staff', 6);
  addRole(BOT_ROLE, 'Bot', 7, true);
  addRole(ABOVE_BOT, 'Admins', 9);
  addRole(MANAGED, 'Some Integration', 1, true);
  return world;
}

export function storedDrafts(): PendingRoleAssignment[] {
  return drafts.get(GUILD) ?? [];
}

export function storedGroups(): RoleAssignmentGroup[] {
  return groups.get(GUILD) ?? [];
}

type Fields = Record<string, string | string[]>;

function discordFields(fields: Fields) {
  return {
    getTextInputValue: (id: string) => {
      const value = fields[id];
      if (typeof value !== 'string') throw new Error(`no text field ${id}`);
      return value;
    },
    getField: (id: string) => {
      const value = fields[id];
      if (value === undefined) throw new Error(`no field ${id}`);
      return { customId: id, values: Array.isArray(value) ? value : [value] };
    },
    getStringSelectValues: (id: string) => {
      const value = fields[id];
      if (value === undefined) throw new Error(`no field ${id}`);
      return Array.isArray(value) ? value : [value];
    },
  };
}

function webFields(fields: Fields) {
  return {
    getTextInputValue: (id: string) => (fields[id] as string) || '',
    getField: (id: string) => {
      const value = fields[id];
      if (!value) return null;
      return { customId: id, type: 6, values: Array.isArray(value) ? value : [value], value };
    },
    getStringSelectValues: (id: string) => {
      const value = fields[id];
      return value ? [value as string] : [];
    },
  };
}

export interface Who {
  userId?: string;
  web?: boolean;
  /** A web UI request row from another machine. */
  fromRequest?: boolean;
  fields?: Fields;
}

export const AS_OWNER: Who = { userId: OWNER };
export const AS_MOD: Who = { userId: MOD };

export function contextFor(who: Who = AS_OWNER): PanelContext {
  const userId = who.userId ?? OWNER;
  if (who.web) {
    const interaction: any = {
      guild: world.guild,
      member: { id: OWNER, roles: { highest: { position: Infinity, name: 'Web-UI Admin' } } },
      fields: who.fields ? webFields(who.fields) : undefined,
    };
    return { client: world.client, interaction, panelId: 'role-assign', userId, guildId: GUILD, channelId: CHANNEL, accessMethod: 'web_ui', navigationStack: [], ...(who.fromRequest ? { fromRequest: true } : {}) };
  }
  const interaction: any = {
    guild: world.guild,
    member: world.guild.members.cache.get(userId) ?? null,
    channel: world.channel,
    fields: who.fields ? discordFields(who.fields) : undefined,
  };
  return { client: world.client, interaction, panelId: 'role-assign', userId, guildId: GUILD, accessMethod: 'direct_command', navigationStack: [] };
}

export function jsonOf(response: PanelResponse): any[] {
  return (response.components ?? []).map((component: any) => component.toJSON());
}

export function walk(node: unknown, visit: (node: Record<string, any>) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach(item => walk(item, visit));
  const record = node as Record<string, any>;
  visit(record);
  for (const value of Object.values(record)) walk(value, visit);
}

export function textsOf(response: PanelResponse): string {
  const texts: string[] = [];
  walk(jsonOf(response), node => {
    if (node.type === 10 && typeof node.content === 'string') texts.push(node.content);
  });
  return texts.join('\n');
}

/** The panel's own component count, and the count once the bot adds its Return row as /guild-panel does. Changes the response. */
export function panelSize(response: PanelResponse): { own: number; shown: number; tooLarge: boolean } {
  const own = countV2Components(response.components ?? []);
  const shown = injectReturnButtonIfNeeded(response, { ...contextFor(), accessMethod: 'guild_panel' });
  return { own, shown: countV2Components(shown.components ?? []), tooLarge: textsOf(shown).includes('Panel too large') };
}

export function buttonsOf(response: PanelResponse): Array<{ id: string; label: string; disabled: boolean }> {
  const found: Array<{ id: string; label: string; disabled: boolean }> = [];
  walk(jsonOf(response), node => {
    if (node.type === 2) found.push({ id: node.custom_id, label: node.label, disabled: node.disabled === true });
  });
  return found;
}

export function removeOptions(response: PanelResponse): Array<{ label: string; value: string }> {
  let options: Array<{ label: string; value: string }> = [];
  walk(jsonOf(response), node => {
    if (node.type === 3 && typeof node.custom_id === 'string' && node.custom_id.includes('_dropdown_remove_role_')) options = node.options;
  });
  return options;
}

const BTN_PREFIX = 'panel_role-assign_btn_';
const MODAL_PREFIX = 'panel_role-assign_modal_';

export function newDraft(who: Who = AS_OWNER): Promise<PanelResponse> {
  return panel.callback(contextFor(who));
}

export function draftId(): string {
  const list = storedDrafts();
  return list[list.length - 1].id;
}

export function draft(id = draftId()): PendingRoleAssignment {
  return storedDrafts().find(entry => entry.id === id)!;
}

export async function press(response: PanelResponse, label: string, who: Who = AS_OWNER): Promise<PanelResponse> {
  const button = buttonsOf(response).find(entry => entry.label === label);
  if (!button) throw new Error(`no button ${label}: ${buttonsOf(response).map(entry => entry.label).join(', ')}`);
  return (await panel.handleButton!(contextFor(who), button.id.slice(BTN_PREFIX.length)))!;
}

export async function pressId(customId: string, who: Who = AS_OWNER): Promise<PanelResponse> {
  return (await panel.handleButton!(contextFor(who), customId.slice(BTN_PREFIX.length)))!;
}

export async function submit(modalId: string, fields: Fields, who: Who = AS_OWNER): Promise<PanelResponse> {
  return panel.handleModal!(contextFor({ ...who, fields }), modalId.slice(MODAL_PREFIX.length));
}

export async function pick(dropdownType: string, id: string, values: string[], who: Who = AS_OWNER): Promise<PanelResponse> {
  return panel.handleDropdown!(contextFor(who), values, `${dropdownType}_${id}`);
}

export async function addRoleByForm(id: string, fields: Fields, who: Who = AS_OWNER): Promise<PanelResponse> {
  return submit(`${MODAL_PREFIX}add_role_${id}`, fields, who);
}

/** The form's id as the Edit button made it: the place and the role id the entry had when the form opened. */
export function editFormId(id: string, index: number): string {
  return `${MODAL_PREFIX}edit_role_${id}_${index}_${draft(id).roles![index]?.roleId ?? ''}`;
}

export async function editRoleByForm(id: string, index: number, fields: Fields, who: Who = AS_OWNER): Promise<PanelResponse> {
  return submit(editFormId(id, index), fields, who);
}

export async function setEmbed(id: string, title = 'Pick your team'): Promise<PanelResponse> {
  return submit(`${MODAL_PREFIX}edit_embed_${id}`, { title, description: 'Press a button', color: [] });
}

export function publishButton(response: PanelResponse) {
  return buttonsOf(response).find(entry => ['Publish', 'Save + Edit', 'Save & Replace'].includes(entry.label));
}
