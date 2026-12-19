import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { Client, Collection } from 'discord.js';

// An interval a module starts when it loads is unref'd so the test run can end.
const start = global.setInterval;
global.setInterval = ((...args: Parameters<typeof start>) => start(...args).unref()) as typeof start;

const dataManager = require('@internal/utils/dataManager');
const settingsStorage = require('@internal/utils/settings/settingsStorage');

export const files = new Map<string, unknown>();
export const keyOf = (filename: string, guildId: string, moduleName: string) => `${moduleName}/${guildId}/${filename}`;

dataManager.loadModuleData = (filename: string, guildId: string, moduleName: string, defaultValue: unknown) =>
  structuredClone(files.get(keyOf(filename, guildId, moduleName)) ?? defaultValue);
dataManager.saveModuleData = (filename: string, guildId: string, moduleName: string, data: unknown) => {
  files.set(keyOf(filename, guildId, moduleName), structuredClone(data));
  return true;
};
settingsStorage.getModuleSetting = () => undefined;

export const GUILD = '100000000000000001';
export const USER = '300000000000000001';
export const CHANNEL = '200000000000000001';

/** A client with no channels: every message reads as deleted, and nothing reaches Discord. */
export const client = {
  guilds: { cache: new Collection() },
  emojis: { cache: new Collection() },
  channels: { fetch: async () => null },
} as unknown as Client;

export function context(panelId: string, accessMethod: PanelContext['accessMethod'] = 'direct_command'): PanelContext {
  return { client, interaction: null, panelId, userId: USER, guildId: GUILD, accessMethod, navigationStack: [] } as PanelContext;
}

export function jsonOf(response: PanelResponse | null): any[] {
  return (response?.components ?? []).map((component: any) => (typeof component.toJSON === 'function' ? component.toJSON() : component));
}

export function walk(node: unknown, visit: (node: Record<string, any>) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach(item => walk(item, visit));
  const record = node as Record<string, any>;
  visit(record);
  for (const value of Object.values(record)) walk(value, visit);
}

export function buttonsOf(response: PanelResponse | null): Array<{ id: string; label: string; style: number; disabled: boolean }> {
  const found: Array<{ id: string; label: string; style: number; disabled: boolean }> = [];
  walk(jsonOf(response), node => {
    if (node.type === 2) found.push({ id: node.custom_id, label: node.label, style: node.style, disabled: node.disabled === true });
  });
  return found;
}
