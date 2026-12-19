/**
 * Scheduled Messages - Schedule Configuration Panel
 *
 * When a group sends and how it picks the next message. A typed value that cannot be used is kept as typed
 * and shown on its line; the value in force stays.
 */

import {
  ActionRowBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  GatewayIntentBits,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, createContainer, createSeparator, createButton, createButtonRow } from '@internal/utils/panel/v2';
import { formatDuration } from '@internal/utils/duration';

import { getGroup, isDraft, updateGroupTyped } from '../utils/storage';
import { GroupTyped, ScheduledGroup, ScheduleConfig } from '../types/scheduled';
import { intervalOf, readInterval } from '../utils/checks';
import { groupFieldProblem, readDayOfMonth, readPercent, readTime } from '../utils/typed';
import { refreshSchedule } from '../manager/groups';
import { calculateNextSend } from '../manager/scheduler';
import { BTN, DOT, DROPDOWN, MODAL, PANEL_PERMISSIONS, SCHEDULE_PANEL_ID, STATUS_ICONS, WEEKDAY_LABELS } from './constants';
import { btnId, dropdownId, footer, formValue, groupFor, groupGone, groupName, groupState, inCode, isResponse, parseAction, resolverOf, serverOnly, stateStyle } from './common';
import { dayOfMonthForm, intervalForm, percentForm, timeForm } from './forms';

function kept(group: ScheduledGroup, key: keyof GroupTyped, inForce: string): string {
  const problem = groupFieldProblem(group, key, []);
  if (!problem) return inForce;
  return `${STATUS_ICONS.WARNING} \`${inCode(problem.typed, 40)}\`\n-# Not used: ${inCode(problem.reason, 160)} In force: ${inForce}.`;
}

function editSection(label: string, value: string, id: string): SectionBuilder {
  return new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${label}:** ${value}`))
    .setButtonAccessory(createButton(id, 'Edit', ButtonStyle.Secondary).setEmoji('✏️'));
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function buildScheduleView(context: PanelContext, group: ScheduledGroup, noticeText?: string): PanelResponse {
  const schedule = group.schedule;
  const state = groupState(group);
  const container = createContainer(state.color);
  const id = (action: string) => btnId(SCHEDULE_PANEL_ID, action, group.id);

  const typedCount = (['time', 'interval', 'dayOfMonth', 'randomPercent'] as const).filter(k => groupFieldProblem(group, k, [])).length;
  const status = typedCount > 0
    ? `${STATUS_ICONS.WARNING} \`${typedCount}\` value${typedCount === 1 ? '' : 's'} typed below cannot be used${isDraft(group) ? '; Create stays off until fixed' : ''}.`
    : `-# ${state.icon} ${state.words}`;
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `## ${STATUS_ICONS.SCHEDULE} Schedule ${DOT} ${groupName(group, resolverOf(context), 50)}\n${status}${noticeText ? `\n${noticeText}` : ''}`
  ));
  container.addSeparatorComponents(createSeparator());

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent('**Frequency**'));
  container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(dropdownId(SCHEDULE_PANEL_ID, DROPDOWN.FREQ_TYPE, group.id))
      .setPlaceholder('Select frequency type')
      .addOptions([
        { label: 'Hourly', value: 'hourly', description: 'Every few hours', default: schedule.type === 'hourly' },
        { label: 'Daily', value: 'daily', description: 'Every day at a specific time', default: schedule.type === 'daily' },
        { label: 'Weekly', value: 'weekly', description: 'Specific days each week', default: schedule.type === 'weekly' },
        { label: 'Monthly', value: 'monthly', description: 'Specific day each month', default: schedule.type === 'monthly' },
        { label: 'Custom', value: 'custom', description: 'Any length of time between sends', default: schedule.type === 'custom' },
      ])
  ));

  const preview = calculateNextSend(schedule);
  const timeShown = `\`${pad(schedule.timeHour)}:${pad(schedule.timeMinute)}\`${preview ? ` (<t:${Math.floor(preview / 1000)}:t> for you)` : ''}`;
  container.addSectionComponents(editSection('Time', kept(group, 'time', timeShown), id(BTN.EDIT_TIME)));

  if (schedule.type === 'hourly' || schedule.type === 'custom') {
    container.addSectionComponents(editSection('Interval', kept(group, 'interval', `Every ${formatDuration(intervalOf(schedule))}`), id(BTN.EDIT_INTERVAL)));
  } else if (schedule.type === 'weekly') {
    const days = schedule.weekdays || [0];
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**Days:** ${days.map(d => WEEKDAY_LABELS[d]).join(', ')}`));
    container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(dropdownId(SCHEDULE_PANEL_ID, DROPDOWN.WEEKDAYS, group.id))
        .setPlaceholder('Select days')
        .setMinValues(1)
        .setMaxValues(7)
        .addOptions(WEEKDAY_LABELS.map((label, i) => ({ label, value: String(i), default: days.includes(i) })))
    ));
  } else if (schedule.type === 'monthly') {
    container.addSectionComponents(editSection('Day of month', kept(group, 'dayOfMonth', `\`${schedule.dayOfMonth || 1}\``), id(BTN.EDIT_DAY_OF_MONTH)));
  }

  container.addSeparatorComponents(createSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent('**Selection Mode**'));
  container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(dropdownId(SCHEDULE_PANEL_ID, DROPDOWN.SELECTION_MODE, group.id))
      .setPlaceholder('Select mode')
      .addOptions([
        { label: 'Sequential', value: 'sequential', description: 'Send messages in order', default: group.selectionMode === 'sequential' },
        { label: 'Random', value: 'random', description: 'Pick randomly from oldest messages', default: group.selectionMode === 'random' },
      ])
  ));
  if (group.selectionMode === 'random') {
    const pool = group.randomOldestPercent === 0
      ? '`0`%: messages never sent first, else the oldest one'
      : `Oldest \`${group.randomOldestPercent}\`% of messages`;
    container.addSectionComponents(editSection('Pool size', kept(group, 'randomPercent', pool), id(BTN.EDIT_RANDOM_PERCENT)));
  }

  const loop = group.loop !== false;
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**Loop:** ${loop ? 'Enabled (repeat forever)' : 'Disabled (stop after all sent)'}`))
      .setButtonAccessory(createButton(id(BTN.TOGGLE_ONCE), loop ? 'Disable' : 'Enable', stateStyle(loop)).setEmoji(loop ? '🔁' : '➡️'))
  );

  if (preview) {
    container.addSeparatorComponents(createSeparator());
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**${isDraft(group) ? 'First send' : 'Next send'}:** <t:${Math.floor(preview / 1000)}:f> (<t:${Math.floor(preview / 1000)}:R>)`
    ));
  }
  container.addSeparatorComponents(createSeparator());
  container.addActionRowComponents(createButtonRow(createButton(btnId(SCHEDULE_PANEL_ID, BTN.BACK, group.id), 'Back', ButtonStyle.Secondary)));
  container.addTextDisplayComponents(footer(group));
  return createV2Response([container]);
}

/** What a save in this panel stores; a draft also remembers that its schedule was saved once. */
function withSaved(group: ScheduledGroup, values: Partial<ScheduledGroup>): Partial<ScheduledGroup> {
  return isDraft(group) ? { ...values, scheduleSaved: true } : values;
}

/** Stores a schedule change and keeps the timer in step with it. */
function saveSchedule(context: PanelContext, group: ScheduledGroup, values: Partial<ScheduledGroup>, typed: { [K in keyof GroupTyped]?: string | null }): ScheduledGroup | null {
  const updated = updateGroupTyped(group.guildId, group.id, withSaved(group, values), typed);
  if (!updated) return null;
  if (values.schedule && !isDraft(updated)) return refreshSchedule(context.client, group.guildId, group.id);
  return updated;
}

function readForm(context: PanelContext, group: ScheduledGroup, modal: string): ScheduledGroup | null {
  const schedule = group.schedule;
  if (modal === MODAL.EDIT_TIME) {
    const typed = formValue(context, 'time') ?? '';
    const read = readTime(typed);
    return read.ok
      ? saveSchedule(context, group, { schedule: { ...schedule, timeHour: read.value.hour, timeMinute: read.value.minute } }, { time: null })
      : saveSchedule(context, group, {}, { time: typed });
  }
  if (modal === MODAL.EDIT_INTERVAL) {
    if (schedule.type !== 'hourly' && schedule.type !== 'custom') return group;
    const typed = formValue(context, 'interval') ?? '';
    const read = readInterval(schedule.type, typed);
    return read.ok
      ? saveSchedule(context, group, { schedule: { ...schedule, intervalMs: read.ms } }, { interval: null })
      : saveSchedule(context, group, {}, { interval: typed });
  }
  if (modal === MODAL.EDIT_DAY_OF_MONTH) {
    const typed = formValue(context, 'day') ?? '';
    const read = readDayOfMonth(typed);
    return read.ok
      ? saveSchedule(context, group, { schedule: { ...schedule, dayOfMonth: read.value } }, { dayOfMonth: null })
      : saveSchedule(context, group, {}, { dayOfMonth: typed });
  }
  if (modal === MODAL.EDIT_RANDOM_PERCENT) {
    const typed = formValue(context, 'percent') ?? '';
    const read = readPercent(typed);
    return read.ok
      ? saveSchedule(context, group, { randomOldestPercent: read.value }, { randomPercent: null })
      : saveSchedule(context, group, {}, { randomPercent: typed });
  }
  return group;
}

const FORMS: Record<string, (group: ScheduledGroup) => ReturnType<typeof timeForm>> = {
  [BTN.EDIT_TIME]: timeForm,
  [BTN.EDIT_INTERVAL]: intervalForm,
  [BTN.EDIT_DAY_OF_MONTH]: dayOfMonthForm,
  [BTN.EDIT_RANDOM_PERCENT]: percentForm,
};

const schedulePanel: PanelOptions = {
  id: SCHEDULE_PANEL_ID,
  name: 'Schedule Configuration',
  description: 'Configure message schedule',
  category: 'Chat',
  panelScope: 'guild',
  requiredIntents: [GatewayIntentBits.Guilds],
  requiredPermissions: PANEL_PERMISSIONS,

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { buildListView } = await import('./list');
    return buildListView(context, 1);
  },

  handleButton: async (context: PanelContext, buttonId: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(buttonId);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;

    if (action === BTN.BACK) {
      const { buildEditorView } = await import('./editorView');
      return buildEditorView(context, found);
    }
    const form = FORMS[action];
    if (form) return { modal: form(found) };
    if (action === BTN.TOGGLE_ONCE) {
      const updated = updateGroupTyped(context.guildId, found.id, withSaved(found, { loop: found.loop === false }), {});
      return updated ? buildScheduleView(context, updated) : groupGone();
    }
    return buildScheduleView(context, found);
  },

  handleDropdown: async (context: PanelContext, values: string[], dropdownIdText?: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(dropdownIdText);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const group = found;
    let updated: ScheduledGroup | null = group;

    if (action === DROPDOWN.FREQ_TYPE && values[0]) {
      const type = values[0] as ScheduleConfig['type'];
      const schedule: ScheduleConfig = { ...group.schedule, type };
      if (type === 'hourly' || type === 'custom') schedule.intervalMs = intervalOf(schedule);
      else if (type === 'weekly') schedule.weekdays = schedule.weekdays || [0];
      else if (type === 'monthly') schedule.dayOfMonth = schedule.dayOfMonth || 1;
      updated = saveSchedule(context, group, { schedule }, {});
    } else if (action === DROPDOWN.WEEKDAYS && values.length > 0) {
      const weekdays = values.map(v => parseInt(v, 10)).filter(d => d >= 0 && d <= 6).sort();
      updated = saveSchedule(context, group, { schedule: { ...group.schedule, weekdays } }, {});
    } else if (action === DROPDOWN.SELECTION_MODE && (values[0] === 'random' || values[0] === 'sequential')) {
      updated = updateGroupTyped(context.guildId, group.id, withSaved(group, { selectionMode: values[0] }), {});
    }
    return updated ? buildScheduleView(context, updated) : groupGone();
  },

  handleModal: async (context: PanelContext, modalIdText: string): Promise<PanelResponse> => {
    if (!context.guildId) return serverOnly();
    const { action, args } = parseAction(modalIdText);
    const found = groupFor(context, args[0]);
    if (isResponse(found)) return found;
    const updated = readForm(context, found, action);
    const fresh = updated ?? getGroup(context.guildId, found.id);
    return fresh ? buildScheduleView(context, fresh) : groupGone();
  },
};

export default schedulePanel;
