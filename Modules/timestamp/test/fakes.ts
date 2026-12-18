import { Client } from 'discord.js';
import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { countV2Components, injectReturnButtonIfNeeded } from '@internal/utils/panel/panelResponseUtils';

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
dataManager.loadGlobalModuleData = (filename: string, moduleName: string, defaultValue: unknown) =>
  structuredClone(files.get(keyOf(filename, 'global', moduleName)) ?? defaultValue);
dataManager.saveGlobalModuleData = (filename: string, moduleName: string, data: unknown) => {
  files.set(keyOf(filename, 'global', moduleName), structuredClone(data));
  return true;
};
settingsStorage.getModuleSetting = () => undefined;

export const GUILD = '100000000000000001';
export const USER = '300000000000000001';
export const client = new Client({ intents: [] });

export function context(panelId: string, interaction: unknown = null, accessMethod: PanelContext['accessMethod'] = 'direct_command'): PanelContext {
  return { client, interaction: interaction as PanelContext['interaction'], panelId, userId: USER, guildId: GUILD, accessMethod, navigationStack: [] };
}

/** A sent form as discord.js reads it: a field that is not in the form throws. */
export function sentForm(values: Record<string, string>): unknown {
  return {
    fields: {
      getTextInputValue(id: string): string {
        if (!(id in values)) throw new Error(`Field with custom id "${id}" not found`);
        return values[id];
      },
    },
  };
}

/** A sent form as the web UI delivers it: a missing field reads as empty. */
export function webForm(values: Record<string, string>): unknown {
  return { fields: { getTextInputValue: (id: string) => values[id] || '' } };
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

export function textsOf(response: PanelResponse | null): string {
  const texts: string[] = [];
  walk(jsonOf(response), node => {
    if (node.type === 10 && typeof node.content === 'string') texts.push(node.content);
  });
  return texts.join('\n');
}

export function buttonsOf(response: PanelResponse | null): Array<{ id: string; label: string; style: number; disabled: boolean; emoji?: string }> {
  const found: Array<{ id: string; label: string; style: number; disabled: boolean; emoji?: string }> = [];
  walk(jsonOf(response), node => {
    if (node.type === 2) found.push({ id: node.custom_id, label: node.label, style: node.style, disabled: node.disabled === true, emoji: node.emoji?.name });
  });
  return found;
}

/** Every character Discord counts toward a message's 4000: texts, labels, placeholders and option texts. */
export function charactersOf(response: PanelResponse | null): number {
  let total = 0;
  walk(jsonOf(response), node => {
    for (const key of ['content', 'label', 'placeholder', 'description']) {
      if (typeof node[key] === 'string') total += node[key].length;
    }
  });
  return total;
}

export function componentsOf(response: PanelResponse | null): number {
  return countV2Components(response?.components ?? []);
}

/** The count once the bot adds its Return row as /guild-panel does, and whether it showed "Panel too large". */
export function shownOf(response: PanelResponse, panelId: string): { shown: number; tooLarge: boolean } {
  const shown = injectReturnButtonIfNeeded({ ...response, components: [...(response.components ?? [])] }, context(panelId, null, 'guild_panel'));
  return { shown: countV2Components(shown.components ?? []), tooLarge: textsOf(shown).includes('Panel too large') };
}

