import * as fs from 'fs';
import * as path from 'path';
import { Client } from 'discord.js';
import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { countV2Components } from '@internal/utils/panel/panelResponseUtils';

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

/** The string literals of one source file; each static piece of a template literal counts as one. */
export function literalsIn(source: string): string[] {
  const found: string[] = [];
  const templates: number[] = [];
  let depth = 0;
  let i = 0;
  const readTemplatePiece = () => {
    let piece = '';
    while (i < source.length) {
      const c = source[i];
      if (c === '\\') { piece += source.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; found.push(piece); templates.pop(); return; }
      if (c === '$' && source[i + 1] === '{') { i += 2; found.push(piece); depth++; templates[templates.length - 1] = depth; return; }
      piece += c;
      i++;
    }
  };
  while (i < source.length) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i++; continue; }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end === -1 ? source.length : end + 2; continue; }
    if (c === "'" || c === '"') {
      let piece = '';
      i++;
      while (i < source.length && source[i] !== c && source[i] !== '\n') {
        if (source[i] === '\\') { piece += source.slice(i, i + 2); i += 2; continue; }
        piece += source[i++];
      }
      i++;
      found.push(piece);
      continue;
    }
    if (c === '`') { i++; templates.push(-1); readTemplatePiece(); continue; }
    if (c === '{') { depth++; i++; continue; }
    if (c === '}') {
      i++;
      if (templates.length > 0 && templates[templates.length - 1] === depth) { depth--; readTemplatePiece(); continue; }
      depth--;
      continue;
    }
    i++;
  }
  return found;
}

/** The string literals of a module's source, its tests left out. */
export function literalsOf(dir: string): Set<string> {
  const found = new Set<string>();
  const visit = (folder: string) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test') visit(full);
      } else if (entry.name.endsWith('.ts')) {
        for (const literal of literalsIn(fs.readFileSync(full, 'utf8'))) found.add(literal);
      }
    }
  };
  visit(dir);
  return found;
}

export function readJson(file: string): any {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
