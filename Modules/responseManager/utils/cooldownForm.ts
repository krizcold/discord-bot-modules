import { LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { formatDuration, parseDuration } from '@internal/utils/duration';
import { COOLDOWN_PANEL_ID, MODAL } from '../panels/constants';
import { CooldownConfig, CooldownTyped } from '../types/responseManager';
import { MAX_CHANCE_TYPED, chanceInput } from './chance';

export const MAX_TYPED = 40;

export type CooldownFieldProblem = 'notNumber' | 'negative' | 'notTime';

export interface CooldownForm {
  /** What is stored: each value that was understood, the stored one for each that was not. */
  config: CooldownConfig;
  /** The texts that were not understood, as typed; undefined when both were. */
  typed: CooldownTyped | undefined;
}

export function chargesProblem(text: string): CooldownFieldProblem | null {
  const value = text.trim();
  if (/^\d{1,9}$/.test(value)) return null;
  return /^-\s*\d+$/.test(value) ? 'negative' : 'notNumber';
}

/** Whole seconds, or the reason the text cannot be a reload time. A bare number counts as seconds. */
export function readReload(text: string): { seconds: number } | { problem: CooldownFieldProblem } {
  const value = text.trim();
  const ms = parseDuration(value, { bareUnit: 'second' });
  if (ms !== null) return { seconds: Math.round(ms / 1000) };
  if (value.startsWith('-') && parseDuration(value.slice(1), { bareUnit: 'second' }) !== null) return { problem: 'negative' };
  return { problem: 'notTime' };
}

/** Reads one sent cooldown form against the stored cooldown. */
export function readCooldownForm(chargesText: string, reloadText: string, stored: CooldownConfig): CooldownForm {
  const chargesBad = chargesProblem(chargesText) !== null;
  const reload = readReload(reloadText);
  const config: CooldownConfig = {
    charges: chargesBad ? stored.charges : Number(chargesText.trim()),
    reloadSeconds: 'seconds' in reload ? reload.seconds : stored.reloadSeconds,
  };
  const typed: CooldownTyped = {
    charges: chargesBad ? chargesText.slice(0, MAX_TYPED) : null,
    reload: 'seconds' in reload ? null : reloadText.slice(0, MAX_TYPED),
  };
  return { config, typed: typed.charges === null && typed.reload === null ? undefined : typed };
}

export function reloadText(seconds: number): string {
  return formatDuration(seconds * 1000);
}

const quoted = (text: string) => `"${text.replace(/\s+/g, ' ').trim()}"`;

/** One line per kept text: what was typed, why it was not used, and the value in force. */
export function keptLines(typed: CooldownTyped | undefined, inForce: CooldownConfig): string[] {
  if (!typed) return [];
  const lines: string[] = [];
  if (typed.charges !== null) {
    const why = chargesProblem(typed.charges) === 'negative' ? 'cannot be negative' : 'is not a whole number';
    const now = inForce.charges === 0 ? 'unlimited' : String(inForce.charges);
    lines.push(`⚠️ Max charges ${quoted(typed.charges)} ${why}, so \`${now}\` is in force. Press Edit to fix it.`);
  }
  if (typed.reload !== null) {
    const read = readReload(typed.reload);
    const why = 'problem' in read && read.problem === 'negative' ? 'cannot be negative' : 'is not a length of time';
    lines.push(`⚠️ Reload time ${quoted(typed.reload)} ${why}, so \`${reloadText(inForce.reloadSeconds)}\` is in force. Press Edit to fix it.`);
  }
  return lines;
}

/** The hint is the Label's description and the placeholder too, since the web UI shows a field without its Label. */
function cooldownField(id: string, label: string, hint: string, value: string): LabelBuilder {
  return new LabelBuilder()
    .setLabel(label)
    .setDescription(hint)
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId(id)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(MAX_TYPED)
        .setValue(value.slice(0, MAX_TYPED))
        .setPlaceholder(hint)
    );
}

export function createCooldownModal(groupKey: string, type: 'group' | 'keyword', currentConfig: CooldownConfig | undefined, typed?: CooldownTyped): ModalBuilder {
  const config = currentConfig || { charges: 0, reloadSeconds: type === 'group' ? 1 : 0 };
  const title = type === 'group' ? 'Group Cooldown' : 'Per-Keyword Cooldown';
  const modalId = type === 'group' ? MODAL.GROUP_COOLDOWN : MODAL.KEYWORD_COOLDOWN;

  return new ModalBuilder()
    .setCustomId(`panel_${COOLDOWN_PANEL_ID}_modal_${modalId}_${groupKey}`)
    .setTitle(title)
    .addLabelComponents(
      cooldownField('charges', 'Max charges', CHARGES_HINT, typed?.charges ?? config.charges.toString()),
      cooldownField('reload', 'Reload time', RELOAD_HINT, typed?.reload ?? reloadText(config.reloadSeconds)),
    );
}

export function createChanceModal(groupKey: string, chance: number | undefined, typed?: string): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId('chance')
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(MAX_CHANCE_TYPED)
    .setPlaceholder(CHANCE_HINT);
  const value = (typed ?? chanceInput(chance)).slice(0, MAX_CHANCE_TYPED);
  if (value) input.setValue(value);
  return new ModalBuilder()
    .setCustomId(`panel_${COOLDOWN_PANEL_ID}_modal_${MODAL.CHANCE}_${groupKey}`)
    .setTitle('Chance')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Chance to answer a matching message')
        .setDescription(CHANCE_HINT)
        .setTextInputComponent(input),
    );
}

const CHANCE_HINT = 'Like 25%, 0.1% or 1 in 1000. Empty answers every time.';
const CHARGES_HINT ='Uses before the cooldown starts, a whole number. 0 means unlimited.';
const RELOAD_HINT = 'Time to restore one charge, like 30s, 1m 30s or 1.5h. A bare number counts as seconds.';
