import { ChannelType, Collection, PermissionsBitField } from 'discord.js';
import type { ModalBuilder } from 'discord.js';
import type { PanelContext, PanelOptions, PanelResponse } from '@bot/types/panelTypes';
import { countV2Components, injectReturnButtonIfNeeded } from '@internal/utils/panel/panelResponseUtils';
import { parseButtonCustomId, parseDropdownCustomId, parseModalCustomId } from '@internal/utils/panel/panelCustomIds';
import { GUILD, USER, files, keyOf, textsOf, buttonsOf, walk, jsonOf } from './fakes';
import { ScheduledGroup } from '../types/scheduled';
import { cancelGroup } from '../manager/scheduler';

export const FILE = keyOf('groups.json', GUILD, 'scheduled');
export const BOT = '300000000000000002';
export const OTHER_ADMIN = '300000000000000003';
export const CHANNEL = '200000000000000001';
export const CHANNEL_B = '200000000000000002';
export const COMMAND_CHANNEL = '200000000000000005';

export interface FakeChannel {
  id: string;
  name: string;
  type: ChannelType;
  position: number;
  bot: PermissionsBitField;
  person: PermissionsBitField;
  posted: any[];
  isTextBased(): boolean;
  permissionsFor(member: { id: string }): PermissionsBitField;
  send(options: any): Promise<any>;
}

export function fakeChannel(id: string, name: string, position: number): FakeChannel {
  const channel: FakeChannel = {
    id, name, type: ChannelType.GuildText, position,
    bot: new PermissionsBitField(PermissionsBitField.All).remove('Administrator'),
    person: new PermissionsBitField(PermissionsBitField.All).remove('Administrator'),
    posted: [],
    isTextBased: () => true,
    permissionsFor: member => (member.id === BOT ? channel.bot : channel.person),
    send: async options => {
      channel.posted.push(options);
      return { id: `6000000000000000${channel.posted.length}`, pin: async () => undefined };
    },
  };
  return channel;
}

export const world = {
  channels: new Collection<string, FakeChannel>(),
  client: null as any,
  guild: null as any,
};

export function resetWorld(channelCount = 3): void {
  files.clear();
  world.channels = new Collection();
  world.channels.set(CHANNEL, fakeChannel(CHANNEL, 'general', 0));
  world.channels.set(CHANNEL_B, fakeChannel(CHANNEL_B, 'news', 1));
  world.channels.set(COMMAND_CHANNEL, fakeChannel(COMMAND_CHANNEL, 'commands', 2));
  for (let i = 3; i < channelCount; i++) {
    const id = `2100000000000000${String(i).padStart(2, '0')}`;
    world.channels.set(id, fakeChannel(id, `channel-${i}`, i));
  }
  const members = new Collection<string, any>([[USER, { id: USER }], [OTHER_ADMIN, { id: OTHER_ADMIN }]]);
  world.guild = {
    id: GUILD,
    ownerId: '300000000000000009',
    channels: {
      cache: world.channels,
      fetch: async (id: string) => {
        const found = world.channels.get(id);
        if (!found) throw Object.assign(new Error('Unknown Channel'), { code: 10003 });
        return found;
      },
    },
    members: { me: { id: BOT }, cache: members, fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error('Unknown Member')) },
    emojis: { cache: new Collection() },
  };
  world.client = {
    guilds: { cache: new Collection([[GUILD, world.guild]]) },
    emojis: { cache: new Collection() },
    channels: {
      fetch: async (id: string) => {
        const found = world.channels.get(id);
        if (!found) throw Object.assign(new Error('Unknown Channel'), { status: 404, code: 10003 });
        return found;
      },
    },
  };
}

export function stopTimers(): void {
  for (const group of storedGroups()) cancelGroup(group.id);
}

export function storedGroups(): ScheduledGroup[] {
  return (files.get(FILE) as { groups: ScheduledGroup[] } | undefined)?.groups ?? [];
}

export function stored(id: string): ScheduledGroup {
  return storedGroups().find(g => g.id === id)!;
}

export function putGroups(groups: ScheduledGroup[]): void {
  files.set(FILE, { groups: structuredClone(groups) });
}

export function group(id: string, fields: Partial<ScheduledGroup> = {}): ScheduledGroup {
  return {
    id, guildId: GUILD, name: `Group ${id}`, enabled: true, channelId: CHANNEL,
    messages: [0, 1, 2].map(i => ({ id: `msg_${id}_${i}`, content: `Message ${i}`, sentCount: i, lastSentAt: i > 0 ? 1000 + i : null, createdAt: 500 + i })),
    selectionMode: 'sequential', randomOldestPercent: 30, loop: true, currentIndex: 0, autoPin: false,
    schedule: { type: 'daily', timeHour: 9, timeMinute: 0, startDate: 0, utcOffset: 0, minuteModifier: 0 },
    createdAt: 0, lastSentAt: null, nextSendAt: null, ...fields,
  };
}

export interface Who {
  userId?: string;
  web?: boolean;
  fields?: Record<string, string>;
  selects?: Record<string, string[]>;
}

export function contextFor(panelId: string, who: Who = {}): PanelContext {
  const fields = who.fields || who.selects ? {
    getTextInputValue: (id: string) => {
      const value = who.fields?.[id];
      if (value === undefined) {
        if (who.web) return '';
        throw new Error(`Field with custom id "${id}" not found`);
      }
      return value;
    },
    getStringSelectValues: (id: string) => who.selects?.[id] ?? [],
  } : undefined;
  if (who.web) {
    const interaction: any = { guild: world.guild, member: { id: world.guild.ownerId, permissions: { has: () => true } }, fields };
    return { client: world.client, interaction, panelId, userId: who.userId ?? 'web-ui-owner', guildId: GUILD, accessMethod: 'web_ui', navigationStack: [] };
  }
  const userId = who.userId ?? USER;
  const interaction: any = { guild: world.guild, member: { id: userId }, channelId: COMMAND_CHANNEL, fields };
  return { client: world.client, interaction, panelId, userId, guildId: GUILD, accessMethod: 'direct_command', navigationStack: [] };
}

const panels = new Map<string, PanelOptions>();

export function usePanels(...list: PanelOptions[]): void {
  for (const panel of list) panels.set(panel.id, panel);
}

function panelOf(panelId: string): PanelOptions {
  const panel = panels.get(panelId);
  if (!panel) throw new Error(`no panel ${panelId}`);
  return panel;
}

/** Presses a button by its full custom id, as the panel system hands it to the panel. */
export async function pressId(customId: string, who: Who = {}): Promise<PanelResponse> {
  const parsed = parseButtonCustomId(customId)!;
  return (await panelOf(parsed.panelId).handleButton!(contextFor(parsed.panelId, who), parsed.buttonId))!;
}

export async function press(response: PanelResponse, label: string, who: Who = {}): Promise<PanelResponse> {
  const button = buttonsOf(response).find(entry => entry.label === label);
  if (!button) throw new Error(`no button ${label}: ${buttonsOf(response).map(entry => entry.label).join(', ')}`);
  if (button.disabled) throw new Error(`button ${label} is off`);
  return pressId(button.id, who);
}

export function modalOf(response: PanelResponse): any {
  if (!response.modal) throw new Error(`no form opened: ${textsOf(response).slice(0, 300)}`);
  return (response.modal as ModalBuilder).toJSON();
}

/** Every text field of a form, by id: its value, label and description. */
export function formFields(modal: any): Record<string, { value?: string; label?: string; description?: string; max: number }> {
  const found: Record<string, { value?: string; label?: string; description?: string; max: number }> = {};
  for (const part of modal.components) {
    const input = part.component ?? part.components?.[0];
    if (input?.type === 4) found[input.custom_id] = { value: input.value, label: part.label ?? input.label, description: part.description, max: input.max_length };
  }
  return found;
}

export async function submit(modalCustomId: string, fields: Record<string, string>, who: Who = {}): Promise<PanelResponse> {
  const parsed = parseModalCustomId(modalCustomId)!;
  return panelOf(parsed.panelId).handleModal!(contextFor(parsed.panelId, { ...who, fields }), parsed.modalId);
}

export async function submitWith(modalCustomId: string, fields: Record<string, string>, selects: Record<string, string[]>, who: Who = {}): Promise<PanelResponse> {
  const parsed = parseModalCustomId(modalCustomId)!;
  return panelOf(parsed.panelId).handleModal!(contextFor(parsed.panelId, { ...who, fields, selects }), parsed.modalId);
}

export async function pick(dropdownCustomId: string, values: string[], who: Who = {}): Promise<PanelResponse> {
  const parsed = parseDropdownCustomId(dropdownCustomId)!;
  return panelOf(parsed.panelId).handleDropdown!(contextFor(parsed.panelId, who), values, parsed.dropdownId);
}

export function menusOf(response: PanelResponse): Array<{ id: string; type: number; options: any[] }> {
  const found: Array<{ id: string; type: number; options: any[] }> = [];
  walk(jsonOf(response), node => {
    if ([3, 5, 6, 7, 8].includes(node.type) && typeof node.custom_id === 'string') found.push({ id: node.custom_id, type: node.type, options: node.options ?? [] });
  });
  return found;
}

export function idsOf(response: PanelResponse): string[] {
  const found: string[] = [];
  walk(jsonOf(response), node => {
    if (typeof node.custom_id === 'string') found.push(node.custom_id);
  });
  return found;
}

/** The panel's own component count, and the count once /guild-panel adds its Return row. Changes the response. */
export function panelSize(response: PanelResponse): { own: number; shown: number; tooLarge: boolean } {
  const own = countV2Components(response.components ?? []);
  const shown = injectReturnButtonIfNeeded(response, { ...contextFor('x'), accessMethod: 'guild_panel' });
  return { own, shown: countV2Components(shown.components ?? []), tooLarge: textsOf(shown).includes('Panel too large') };
}
