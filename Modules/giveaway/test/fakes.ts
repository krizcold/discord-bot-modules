// An interval a module starts when it loads is unref'd so the test run can end.
const start = global.setInterval;
global.setInterval = ((...args: Parameters<typeof start>) => start(...args).unref()) as typeof start;

import { Client, ModalSubmitInteraction } from 'discord.js';
import type { Giveaway } from '@bot/types/commandTypes';
import type { PanelContext, PanelOptions, PanelResponse } from '@bot/types/panelTypes';
import { PanelWebUIAdapter } from '@internal/utils/panel/panelWebUIAdapter';
import { MAIN_PANEL_ID } from '../constants';
import { cacheService } from '../manager/cache';
import { giveawayStore } from '../manager/data/crud';
import { pendingStore } from '../state';
import { StoredPendingGiveaway } from '../types';
import giveawayMainPanel from '../panels/main/mainPanel';

export const GUILD = '100000000000000001';
export const USER = '300000000000000001';
export const ID = '0f8fdc3a-5b1e-4c2a-9d47-3e6b1a2c4d5e';
export const client = new Client({ intents: [] });

/** Which stores refuse their writes, as the data layer does for a frozen guild or during maintenance. */
export const refuseWrites = { drafts: false, giveaways: false };

const drafts = new Map<string, StoredPendingGiveaway[]>();
pendingStore.load = guildId => structuredClone(drafts.get(guildId) ?? []);
pendingStore.save = (guildId, giveaways) => {
  if (refuseWrites.drafts) return false;
  drafts.set(guildId, structuredClone(giveaways));
  return true;
};

const started = new Map<string, Giveaway[]>();
giveawayStore.load = guildId => structuredClone(started.get(guildId) ?? []);
giveawayStore.save = (guildId, giveaways) => {
  if (refuseWrites.giveaways) return false;
  started.set(guildId, structuredClone(giveaways));
  return true;
};

export function startedGiveaways(): Giveaway[] {
  return started.get(GUILD) ?? [];
}

export function resetStarted(): void {
  started.clear();
  cacheService.invalidate(GUILD);
}

export function resetDrafts(...pending: Array<Partial<StoredPendingGiveaway>>): void {
  drafts.clear();
  drafts.set(GUILD, pending.map(entry => draft(entry)));
}

/** A draft as the module stores it. */
export function draft(fields: Partial<StoredPendingGiveaway> = {}): StoredPendingGiveaway {
  return {
    id: ID, guildId: GUILD, createdAt: Date.UTC(2026, 11, 17), createdBy: USER, status: 'draft', title: 'Untitled Giveaway', prizes: [],
    durationMs: 3_600_000, winnerCount: 1, entryMode: 'button', participants: [], winners: [], ended: false, cancelled: false, ...fields,
  };
}

/** Puts a draft into the store exactly as given. */
export function storeRaw(raw: unknown): void {
  drafts.clear();
  drafts.set(GUILD, [structuredClone(raw) as StoredPendingGiveaway]);
}

export function stored(id = ID): StoredPendingGiveaway | undefined {
  return drafts.get(GUILD)?.find(entry => entry.id === id);
}

export function allDrafts(): StoredPendingGiveaway[] {
  return drafts.get(GUILD) ?? [];
}

export function context(accessMethod: PanelContext['accessMethod'] = 'direct_command', interaction: unknown = null): PanelContext {
  return { client, interaction: interaction as PanelContext['interaction'], panelId: MAIN_PANEL_ID, userId: USER, guildId: GUILD, accessMethod, navigationStack: [] };
}

/** A text channel that records what is sent; send waits for release() when held, or fails with the given error. */
export function fakeChannel(options: { hold?: boolean; fail?: string } = {}) {
  const sends: any[] = [];
  const deleted: string[] = [];
  let release: () => void = () => undefined;
  const gate = options.hold ? new Promise<void>(resolve => {
    release = resolve;
  }) : Promise.resolve();
  const channel = {
    id: '200000000000000001',
    partial: false,
    isTextBased: () => true,
    send: async (payload: unknown) => {
      sends.push(payload);
      await gate;
      if (options.fail) throw new Error(options.fail);
      const id = `5000000000000000${sends.length}`;
      return {
        id, channelId: channel.id, react: async () => undefined,
        delete: async () => {
          deleted.push(id);
        },
      };
    },
  };
  const interaction = { channel, user: { id: USER, username: 'one', displayAvatarURL: () => '' }, guild: null };
  return { channel, interaction, sends, deleted, release: () => release() };
}

export function jsonOf(response: PanelResponse): any[] {
  return (response.components ?? []).map((component: { toJSON(): unknown }) => component.toJSON());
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

export function buttonsOf(response: PanelResponse): Array<{ id: string; label: string; style: number; disabled: boolean }> {
  const found: Array<{ id: string; label: string; style: number; disabled: boolean }> = [];
  walk(jsonOf(response), node => {
    if (node.type === 2) found.push({ id: node.custom_id, label: node.label, style: node.style, disabled: node.disabled === true });
  });
  return found;
}

export function customIds(node: unknown): string[] {
  const ids: string[] = [];
  walk(node, entry => {
    if (typeof entry.custom_id === 'string') ids.push(entry.custom_id);
  });
  return ids;
}

/** A pop-up's send as Discord delivers it, read by discord.js's own class; the answer to Discord is recorded. */
export function submitted(customId: string, components: unknown[]): { interaction: ModalSubmitInteraction; edits: unknown[]; replies: unknown[] } {
  const raw = {
    id: '900', application_id: '99', type: 5, token: 't', version: 1, guild_id: GUILD, channel_id: '200000000000000001', entitlements: [],
    authorizing_integration_owners: { 0: GUILD },
    user: { id: USER, username: 'one', discriminator: '0', avatar: null, global_name: null },
    data: { custom_id: customId, components },
  };
  const Submit = ModalSubmitInteraction as unknown as new (client: Client, data: unknown) => ModalSubmitInteraction;
  const interaction = new Submit(client, raw);
  const edits: unknown[] = [];
  const replies: unknown[] = [];
  Object.assign(interaction, {
    deferUpdate: async () => undefined,
    editReply: async (payload: unknown) => {
      edits.push(payload);
    },
    reply: async (payload: unknown) => {
      replies.push(payload);
    },
  });
  return { interaction, edits, replies };
}

let nextId = 10;
export const text = (customId: string, value: string) => ({ type: 18, id: nextId++, component: { type: 4, id: nextId++, custom_id: customId, value } });
export const radio = (customId: string, value: string | null) => ({ type: 18, id: nextId++, component: { type: 21, id: nextId++, custom_id: customId, value } });
export const check = (customId: string, value: boolean) => ({ type: 18, id: nextId++, component: { type: 23, id: nextId++, custom_id: customId, value } });

/** The web UI's own door: the panel manager's adapter with the owner's user, as the bot's web UI calls it. */
export function webAdapter(): PanelWebUIAdapter {
  const panels = new Map<string, PanelOptions>([[MAIN_PANEL_ID, giveawayMainPanel]]);
  return new PanelWebUIAdapter(client, panels, {} as never);
}

export const WEB_USER = 'web-ui-owner';

/** The parts of a Discord pop-up as [label, component type, field id, value]; a radio group's value is its default option. */
export function partsOf(modal: { toJSON(): unknown } | null): Array<[string, number, string, unknown]> {
  const json = (modal as { toJSON(): any }).toJSON();
  return json.components.map((part: any) => {
    const component = part.component ?? part.components[0];
    const value = component.type === 21 ? component.options.find((option: any) => option.default)?.value : component.value;
    return [part.label ?? component.label, component.type, component.custom_id, value];
  });
}
