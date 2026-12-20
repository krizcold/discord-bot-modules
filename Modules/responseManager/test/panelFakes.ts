import assert from 'node:assert/strict';
import type { Client } from 'discord.js';
import type { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { group } from './fakes';
import type { ResponseGroup } from '../types/responseManager';
import { saveGroups } from '../utils/storage';
import { groupKeyOf, setEditingGroupId } from '../utils/pageState';
import { MODAL } from '../panels/constants';

const dataManager = require('@internal/utils/dataManager');
const settingsStorage = require('@internal/utils/settings/settingsStorage');

/** The module's data files, kept in memory; every panel test file shares this one store. */
export const files = new Map<string, unknown>();
dataManager.loadModuleData = (name: string, guildId: string, moduleName: string, fallback: unknown) =>
  structuredClone(files.get(`${moduleName}/${guildId}/${name}`) ?? fallback);
dataManager.saveModuleData = (name: string, guildId: string, moduleName: string, data: unknown) => {
  files.set(`${moduleName}/${guildId}/${name}`, structuredClone(data));
  return true;
};
settingsStorage.getModuleSetting = () => undefined;

export const GUILD = '100000000000000001';
export const USER = '300000000000000001';
export const WARNING = '⚠️';

export const noDiscord = {
  guilds: { fetch: async () => { throw new Error('no Discord in tests'); } },
  application: null,
} as unknown as Client;

export function context(panelId: string, interaction: unknown = null, client: Client = noDiscord): PanelContext {
  return { client, interaction, panelId, userId: USER, guildId: GUILD, accessMethod: 'direct_command', navigationStack: [] } as unknown as PanelContext;
}

export interface ButtonInfo { id: string; label: string; style: number; emoji?: string; disabled?: boolean }

export function json(response: PanelResponse): any[] {
  return (response.components ?? []).map((c: any) => (typeof c.toJSON === 'function' ? c.toJSON() : c));
}

export function buttonsOf(response: PanelResponse): ButtonInfo[] {
  const found: ButtonInfo[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const record = node as Record<string, any>;
      if (record.type === 2) found.push({ id: record.custom_id, label: record.label, style: record.style, emoji: record.emoji?.name, disabled: record.disabled });
      Object.values(record).forEach(walk);
    }
  };
  walk(json(response));
  return found;
}

export function textOf(response: PanelResponse): string {
  const parts: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const record = node as Record<string, any>;
      if (record.type === 10 && typeof record.content === 'string') parts.push(record.content);
      Object.values(record).forEach(walk);
    }
  };
  walk(json(response));
  return parts.join('\n');
}

export function find(response: PanelResponse, panelId: string, action: string): ButtonInfo {
  const found = buttonsOf(response).find(b => b.id === `panel_${panelId}_btn_${action}`);
  assert.ok(found, `button ${action} is on the panel`);
  return found;
}

export function editing(fields: Partial<ResponseGroup>): ResponseGroup {
  const stored = group(fields);
  saveGroups(GUILD, { groups: [stored] });
  setEditingGroupId(GUILD, USER, stored.id);
  return stored;
}

/** A sent pop-up: `values` holds what each text field returns. */
export function formSent(values: Record<string, string>) {
  return { fields: { getTextInputValue: (id: string) => values[id] ?? '' } };
}

/** The ids of the Add and Edit pop-ups of the open group, as the responses panel gives them. */
export const addFormOf = () => `${MODAL.ADD_RESPONSE}_${groupKeyOf(GUILD, USER)}`;
export const editFormOf = (slot: number) => `${MODAL.EDIT_RESPONSE}_${groupKeyOf(GUILD, USER)}_${slot}`;
/** The id of another pop-up of the open group: Rename, Keywords, Upload, a cooldown or Chance. */
export const formOf = (base: string) => `${base}_${groupKeyOf(GUILD, USER)}`;

/** A press that may open a pop-up; `shown` holds what was opened. */
export function press() {
  const shown: any[] = [];
  return { shown, interaction: { showModal: async (modal: any) => { shown.push(modal.toJSON()); } } };
}
