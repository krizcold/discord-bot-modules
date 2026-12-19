/**
 * The module's forms. Each opens through the panel system with its group, message, page and view in its id,
 * and opens with what was typed before when that could not be used, its reason under the field.
 */

import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { formatDuration } from '@internal/utils/duration';
import { ScheduledGroup, ScheduledMessage } from '../types/scheduled';
import { getMessageQueueMode } from '../utils/storage';
import { INTERVAL_BOUNDS, LIMITS, intervalOf } from '../utils/checks';
import { NAME_MAX, TypedProblem, groupFieldProblem, messageTypedProblems, newMessageReason } from '../utils/typed';
import { calculateNextSend } from '../manager/scheduler';
import { modalId } from './common';
import { EDITOR_PANEL_ID, MESSAGES_PANEL_ID, MODAL, SCHEDULE_PANEL_ID } from './constants';

interface FieldOptions {
  style?: TextInputStyle;
  max: number;
  required?: boolean;
  placeholder?: string;
}

function help(text: string): string {
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

export function textField(id: string, label: string, description: string, value: string, options: FieldOptions): LabelBuilder {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(options.style ?? TextInputStyle.Short)
    .setPlaceholder((options.placeholder ?? label).slice(0, 100))
    .setRequired(options.required ?? false)
    .setMaxLength(options.max);
  if (value) input.setValue(value.slice(0, options.max));
  return new LabelBuilder().setLabel(label).setDescription(help(description)).setTextInputComponent(input);
}

function reasonOr(problem: TypedProblem | null | undefined, usual: string): string {
  return problem ? `Not used as typed: ${problem.reason}` : usual;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function renameForm(group: ScheduledGroup, otherNames: string[]): ModalBuilder {
  const problem = groupFieldProblem(group, 'name', otherNames);
  return new ModalBuilder()
    .setCustomId(modalId(EDITOR_PANEL_ID, MODAL.GROUP_NAME, group.id))
    .setTitle('Rename Group')
    .addLabelComponents(textField('name', 'Group name', reasonOr(problem, 'Shown in the list and at the top of each panel.'),
      group.invalid?.name ?? group.name, { max: NAME_MAX, required: true }));
}

function utcText(timestamp: number): string {
  return new Date(timestamp).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC',
  }) + ' UTC';
}

export function sendNowForm(group: ScheduledGroup): ModalBuilder {
  // Skip counts from the stored next send, not from now, or it would land on the same time
  const skipTo = calculateNextSend(group.schedule, group.nextSendAt || Date.now());
  const select = new StringSelectMenuBuilder()
    .setCustomId('skip_option')
    .setPlaceholder('Send Behavior')
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel("Don't Skip")
        .setValue('keep')
        .setDescription(group.nextSendAt ? `Next: ${utcText(group.nextSendAt)}` : 'Keep the scheduled time')
        .setEmoji('📨')
        .setDefault(true),
      new StringSelectMenuOptionBuilder()
        .setLabel('Skip Next')
        .setValue('skip')
        .setDescription(skipTo ? `Next: ${utcText(skipTo)}` : 'Move the next send one step on')
        .setEmoji('⏭️'),
    );
  return new ModalBuilder()
    .setCustomId(modalId(EDITOR_PANEL_ID, MODAL.SEND_NOW, group.id))
    .setTitle('Send Now')
    .addLabelComponents(new LabelBuilder()
      .setLabel('Send Behavior')
      .setDescription('Keep the next scheduled send, or skip it because this one replaces it')
      .setStringSelectMenuComponent(select));
}

const EMPTY_DELETES = 'Empty deletes the message.';

const IMAGE_HELP ='Optional; shown in embed mode. An address that starts with https://';

export function addMessageForm(group: ScheduledGroup, page: number, view: string, maxMessages: number): ModalBuilder {
  const reason = newMessageReason(group, maxMessages);
  return new ModalBuilder()
    .setCustomId(modalId(MESSAGES_PANEL_ID, MODAL.ADD_MESSAGE, group.id, page, view))
    .setTitle('Add Message')
    .addLabelComponents(
      textField('content', 'Message text', reason ? `Not added: ${reason}` : 'What the group posts, with the design around it.',
        group.invalid?.newContent ?? '', { style: TextInputStyle.Paragraph, max: LIMITS.messageText, required: true }),
      textField('image', 'Image address', IMAGE_HELP, group.invalid?.newImage ?? '', { max: LIMITS.imageUrl, placeholder: 'https://example.com/image.png' }),
    );
}

export function editMessageForm(group: ScheduledGroup, message: ScheduledMessage, index: number, page: number, view: string): ModalBuilder {
  const problems = messageTypedProblems(group, message.id);
  const problemOf = (field: string) => problems.find(p => p.field === field);
  const textProblem = problemOf('Text');
  const typed = message.invalid ?? {};
  const mode = getMessageQueueMode(message);
  const queue = new StringSelectMenuBuilder()
    .setCustomId('queue_mode')
    .setPlaceholder('Queue Priority')
    .addOptions(
      new StringSelectMenuOptionBuilder().setLabel('Normal').setValue('none').setDescription('Use normal selection order').setDefault(mode === 'none'),
      new StringSelectMenuOptionBuilder().setLabel('Force Next').setValue('force').setDescription('Send this message next (only one at a time)').setDefault(mode === 'force'),
      new StringSelectMenuOptionBuilder().setLabel('Queue Next').setValue('queue').setDescription('Add to priority queue (stackable)').setDefault(mode === 'queue'),
    );
  return new ModalBuilder()
    .setCustomId(modalId(MESSAGES_PANEL_ID, MODAL.EDIT_MESSAGE, group.id, message.id, page, view))
    .setTitle(`Edit Message #${index + 1}`)
    .addLabelComponents(
      textField('content', 'Message text', textProblem ? `${EMPTY_DELETES} Not used: ${textProblem.reason}` : 'Leave it empty and send to delete this message.',
        typed.content ?? message.content, { style: TextInputStyle.Paragraph, max: LIMITS.messageText }),
      textField('image', 'Image address', reasonOr(problemOf('Image'), IMAGE_HELP), typed.image ?? message.image ?? '',
        { max: LIMITS.imageUrl, placeholder: 'https://example.com/image.png' }),
      textField('sent_count', 'Times sent', reasonOr(problemOf('Times sent'), 'How often this message was posted; a whole number from 0.'),
        typed.sentCount ?? String(message.sentCount), { max: 10 }),
      new LabelBuilder().setLabel('Queue Priority').setDescription('Control when this message is sent').setStringSelectMenuComponent(queue),
    );
}

export function timeForm(group: ScheduledGroup): ModalBuilder {
  const problem = groupFieldProblem(group, 'time', []);
  const { timeHour, timeMinute } = group.schedule;
  const usual = group.schedule.type === 'hourly'
    ? 'Hourly sends use the minute of this time. 24-hour clock, such as 09:30.'
    : 'The time of day of each send, 24-hour clock, such as 09:30 or 21:05.';
  return new ModalBuilder()
    .setCustomId(modalId(SCHEDULE_PANEL_ID, MODAL.EDIT_TIME, group.id))
    .setTitle('Set Time')
    .addLabelComponents(textField('time', 'Time of day', reasonOr(problem, usual),
      group.invalid?.time ?? `${pad(timeHour)}:${pad(timeMinute)}`, { max: 10, required: true, placeholder: 'Time of day, such as 09:30' }));
}

export function intervalForm(group: ScheduledGroup): ModalBuilder {
  const kind = group.schedule.type === 'hourly' ? 'hourly' : 'custom';
  const { min, max } = INTERVAL_BOUNDS[kind];
  const problem = groupFieldProblem(group, 'interval', []);
  return new ModalBuilder()
    .setCustomId(modalId(SCHEDULE_PANEL_ID, MODAL.EDIT_INTERVAL, group.id))
    .setTitle('Set Interval')
    .addLabelComponents(textField('interval', 'Time between sends',
      reasonOr(problem, `Such as 90m, 1.5h or 1d 12h; from ${formatDuration(min)} to ${formatDuration(max)}.`),
      group.invalid?.interval ?? formatDuration(intervalOf(group.schedule)), { max: 40, required: true, placeholder: 'Time between sends, such as 1.5h' }));
}

export function dayOfMonthForm(group: ScheduledGroup): ModalBuilder {
  const problem = groupFieldProblem(group, 'dayOfMonth', []);
  return new ModalBuilder()
    .setCustomId(modalId(SCHEDULE_PANEL_ID, MODAL.EDIT_DAY_OF_MONTH, group.id))
    .setTitle('Set Day of Month')
    .addLabelComponents(textField('day', 'Day of month', reasonOr(problem, 'A day from 1 to 31.'),
      group.invalid?.dayOfMonth ?? String(group.schedule.dayOfMonth ?? 1), { max: 3, required: true }));
}

export function percentForm(group: ScheduledGroup): ModalBuilder {
  const problem = groupFieldProblem(group, 'randomPercent', []);
  return new ModalBuilder()
    .setCustomId(modalId(SCHEDULE_PANEL_ID, MODAL.EDIT_RANDOM_PERCENT, group.id))
    .setTitle('Set Random Pool Size')
    .addLabelComponents(textField('percent', 'Random pool (%)',
      reasonOr(problem, 'Pick from the oldest share of messages; 0 picks messages never sent, else the oldest.'),
      group.invalid?.randomPercent ?? String(group.randomOldestPercent), { max: 4, required: true }));
}
