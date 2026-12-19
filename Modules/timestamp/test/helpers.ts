import { GUILD, USER, client, context, jsonOf, keyOf, walk, files } from './fakes';
import { MessageFlags } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { getPanelManager } from '@internal/utils/panelManager';
import { parseButtonCustomId, parseDropdownCustomId } from '@internal/utils/panel/panelCustomIds';
import mainPanel from '../panels/main';
import setupPanel from '../panels/setup';

export const PREFS = keyOf('userPrefs.json', 'global', 'timestamp');
export const POSTED = keyOf('postedTimestamps.json', 'global', 'timestamp');
export const SETUP = 'timestamp_setup';
export const MAIN = 'timestamp_main';

getPanelManager(client).registerPanel(setupPanel);
getPanelManager(client).registerPanel(mainPanel);

export interface Sent { kind: string; payload: any }

let nextId = 500000000000000000n;
export const freshId = () => String(nextId++);

export function slash(options: Record<string, number | string> = {}, extra: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const interaction: any = {
    id: freshId(),
    user: { id: USER },
    guildId: GUILD,
    channelId: '200000000000000001',
    options: {
      getInteger: (name: string) => (typeof options[name] === 'number' ? options[name] : null),
      getString: (name: string) => (typeof options[name] === 'string' ? options[name] : null),
    },
    reply: async (payload: any) => { sent.push({ kind: 'reply', payload }); },
    ...extra,
  };
  return { interaction, sent };
}

export function buttonPress(userId = USER) {
  const sent: Sent[] = [];
  const interaction: any = {
    id: freshId(),
    user: { id: userId },
    guildId: GUILD,
    channelId: '200000000000000001',
    deferred: false,
    replied: false,
    message: { id: '400000000000000001' },
    reply: async (payload: any) => { sent.push({ kind: 'reply', payload }); interaction.replied = true; },
    deferUpdate: async () => { sent.push({ kind: 'deferUpdate', payload: null }); interaction.deferred = true; },
    followUp: async (payload: any) => { sent.push({ kind: 'followUp', payload }); },
  };
  return { interaction, sent };
}

export const ephemeral = (payload: any) => typeof payload?.flags === 'number' && (payload.flags & MessageFlags.Ephemeral) !== 0;
export const storedPrefs = () => (files.get(PREFS) as any)?.[USER];

export function idsOf(response: PanelResponse | null): string[] {
  const found: string[] = [];
  walk(jsonOf(response), node => { if (typeof node.custom_id === 'string') found.push(node.custom_id); });
  return found;
}

export function menusOf(response: PanelResponse | null): Array<{ id: string; options: any[] }> {
  const found: Array<{ id: string; options: any[] }> = [];
  walk(jsonOf(response), node => { if (node.type === 3) found.push({ id: node.custom_id, options: node.options }); });
  return found;
}

/** The id part the panel router hands to the panel for the control of that action, as drawn in the response. */
export function routed(response: PanelResponse | null, panelId: string, kind: 'btn' | 'dropdown', action: string): string {
  for (const id of idsOf(response)) {
    const parsed = kind === 'btn' ? parseButtonCustomId(id) : parseDropdownCustomId(id);
    const part = parsed && ('buttonId' in parsed ? parsed.buttonId : (parsed as any).dropdownId);
    if (parsed?.panelId === panelId && typeof part === 'string' && part.startsWith(`${action}_`)) return part;
  }
  throw new Error(`no ${kind} ${action} in ${idsOf(response).join(', ')}`);
}

export function has(response: PanelResponse | null, panelId: string, kind: 'btn' | 'dropdown', action: string): boolean {
  try {
    routed(response, panelId, kind, action);
    return true;
  } catch {
    return false;
  }
}

export async function pick(response: PanelResponse | null, menu: string, value: string, panel = setupPanel) {
  return await panel.handleDropdown!(context(SETUP), [value], routed(response, SETUP, 'dropdown', menu));
}

export async function pressSetup(response: PanelResponse | null, action: string, userId = USER, panel = setupPanel) {
  const at = buttonPress(userId);
  const result = await panel.handleButton!(context(SETUP, at.interaction), routed(response, SETUP, 'btn', action));
  return { result: result as PanelResponse, sent: at.sent };
}

export async function pressMain(response: PanelResponse | null, action: string, panel = mainPanel) {
  const at = buttonPress();
  const result = await panel.handleButton!(context(MAIN, at.interaction), routed(response, MAIN, 'btn', action));
  return { result: result as PanelResponse, sent: at.sent };
}
