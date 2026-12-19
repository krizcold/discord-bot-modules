// Main Timestamp Generator Panel

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  GatewayIntentBits,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SectionBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { loadUserPrefs, hasCompletedSetup } from '../utils/storage';
import {
  calculateUnixTimestampFromPrefs,
  fillInputFromPrefs,
  getNowWallClockFromPrefs,
  getUserAdjustedDateFromPrefs,
  getTimezoneDisplayFromPrefs,
  formatDateTimeWithANSI,
  formatTimeOnlyWithANSI,
  getTimeIsLink,
  getFormatFromOptions,
  getTimeOptionStatus,
  getDateOptionStatus,
  isComboFormat,
  formatTimestampResult,
} from '../utils/timeUtils';
import {
  TimestampInput,
  TimestampSessionState,
  TimeFormatOption,
  DateFormatOption,
} from '../types/timestamp';
import { MainToken, decodeMain, encodeMain, splitToken } from '../utils/panelIds';

const PANEL_ID = 'timestamp_main';

export const TIME_CHOICES: ReadonlyArray<{ value: TimeFormatOption; label: string; example: string }> = [
  { value: 'none', label: 'None', example: 'no time shown' },
  { value: 'short', label: 'Short', example: '16:20' },
  { value: 'long', label: 'Long', example: '16:20:30' },
];

export const DATE_CHOICES: ReadonlyArray<{ value: DateFormatOption; label: string; example: string }> = [
  { value: 'none', label: 'None', example: 'no date shown' },
  { value: 'short', label: 'Short', example: '20/04/2021' },
  { value: 'long', label: 'Long', example: '20 April 2021' },
  { value: 'full', label: 'Full', example: 'Tuesday, 20 April 2021' },
];

function statusEmoji(status: ReturnType<typeof getTimeOptionStatus>, icon: string): string {
  return status === 'invalid' ? '⚠️' : status === 'combo' ? '🔗' : icon;
}

/** The state a press carries in its id, or the one a caller passed as `mainToken`, else the defaults for the given values. */
function getSessionState(context: PanelContext): TimestampSessionState {
  const token: MainToken | null = typeof context.data?.mainToken === 'string' ? decodeMain(context.data.mainToken) : null;
  if (token?.formats) return { input: token.input, ...token.formats };

  const input: TimestampInput = { ...(token?.input ?? context.data?.input ?? {}) };

  // If no input, use current time
  if (Object.keys(input).length === 0) {
    const now = getNowWallClockFromPrefs(loadUserPrefs(context.userId));
    input.hour = now.hour;
    input.minute = now.minute;
    input.second = 0;
  }

  // Determine smart defaults based on input
  const hasDate = input.day !== undefined || input.month !== undefined || input.year !== undefined;
  const hasSeconds = input.second !== undefined && input.second !== 0;

  return {
    input,
    timeFormat: hasSeconds ? 'long' : 'short',
    dateFormat: hasDate ? 'long' : 'none',
    relative: false,
  };
}

export function mainStateToken(state: TimestampSessionState): string {
  return encodeMain({
    input: state.input,
    formats: { timeFormat: state.timeFormat, dateFormat: state.dateFormat, relative: state.relative },
  });
}

function buttonId(action: string, state: TimestampSessionState): string {
  return `panel_${PANEL_ID}_btn_${action}_${mainStateToken(state)}`;
}

/**
 * Check if date is being used (any date field set)
 */
function isUsingDate(input: TimestampInput): boolean {
  return input.day !== undefined || input.month !== undefined || input.year !== undefined;
}

/**
 * Build the main panel V2 container
 */
function buildMainContainer(context: PanelContext, state: TimestampSessionState, userId: string): ContainerBuilder {
  const prefs = loadUserPrefs(userId);
  const tzDisplay = getTimezoneDisplayFromPrefs(prefs);

  // Get user's current time
  const userAdjustedTime = getUserAdjustedDateFromPrefs(prefs);
  const userTimeStr = userAdjustedTime.toLocaleTimeString('en-GB', { timeZone: 'UTC', hourCycle: 'h12' });
  const timeLink = getTimeIsLink(userAdjustedTime);

  const now = new Date();
  const wall = fillInputFromPrefs(state.input, prefs, now);
  const timestamp = calculateUnixTimestampFromPrefs(state.input, prefs, now);

  // Format raw input with ANSI
  const timeText = [wall.hour, wall.minute, wall.second].map(n => String(n).padStart(2, '0')).join(':');
  let formattedInput: string;
  if (isUsingDate(state.input)) {
    formattedInput = formatDateTimeWithANSI(
      wall.day,
      wall.month,
      wall.year,
      timeText
    );
  } else {
    formattedInput = formatTimeOnlyWithANSI(timeText);
  }

  // Get format code from options
  const format = getFormatFromOptions(state.timeFormat, state.dateFormat, state.relative);

  // Build copy-pasteable result
  const copyPasteable = format
    ? `**Timestamp Result (Copy this!):**\n\`\`\`${formatTimestampResult(timestamp, format)}\`\`\``
    : `**Timestamp Result (Copy this!):**\n\`\`\`Invalid format\`\`\``;

  // Build V2 container
  const container = new ContainerBuilder()
    .setAccentColor(format ? V2Colors.primary : V2Colors.warning);

  // Title with Settings button on the right
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## Timestamp Generator')
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(buttonId('settings', state))
          .setLabel('\u2699\uFE0F')
          .setStyle(ButtonStyle.Secondary)
      )
  );

  // User time info
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `**User Time [[${userTimeStr}](${timeLink})]** *(${tzDisplay})*\n` +
      `*Make sure it syncs with YOUR time!*`
    )
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Raw input
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`**Raw Input**\n${formattedInput}`)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Preview
  const comboNote = format && isComboFormat(format) ? ' 🔗' : '';
  const previewValue = format ? formatTimestampResult(timestamp, format) : '⚠️ Invalid format combination';
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`**Timestamp Preview:**${comboNote}\n${previewValue}`)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Copy-pasteable result
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(copyPasteable)
  );

  return container;
}

/**
 * Add components to the container based on state
 */
function addComponentsToContainer(container: ContainerBuilder, state: TimestampSessionState, context: PanelContext): void {
  const prefs = loadUserPrefs(context.userId);
  const tzDisplay = getTimezoneDisplayFromPrefs(prefs);
  const userAdjustedTime = getUserAdjustedDateFromPrefs(prefs);
  const userTimeStr = userAdjustedTime.toLocaleTimeString('en-GB', { timeZone: 'UTC', hourCycle: 'h12' });

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Edit buttons + Relative toggle
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buttonId('edittime', state))
        .setLabel('Edit Time')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('🕐'),
      new ButtonBuilder()
        .setCustomId(buttonId('editdate', state))
        .setLabel('Edit Date')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('📅'),
      new ButtonBuilder()
        .setCustomId(buttonId('relative', state))
        .setLabel(state.relative ? 'Relative: ON' : 'Relative: OFF')
        .setStyle(state.relative ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setEmoji('🔄')
    )
  );

  // Only show format rows if not in relative mode
  if (!state.relative) {
    const time = TIME_CHOICES.find(c => c.value === state.timeFormat) ?? TIME_CHOICES[0];
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**🕐 Time format** · ${time.label} (${time.example})`)
    );
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...TIME_CHOICES.map(choice =>
          new ButtonBuilder()
            .setCustomId(buttonId(`time_${choice.value}`, state))
            .setLabel(choice.label)
            .setEmoji(statusEmoji(getTimeOptionStatus(choice.value, state.dateFormat), '🕐'))
            .setStyle(choice.value === state.timeFormat ? ButtonStyle.Success : ButtonStyle.Secondary)
        )
      )
    );

    const date = DATE_CHOICES.find(c => c.value === state.dateFormat) ?? DATE_CHOICES[0];
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**📅 Date format** · ${date.label} (${date.example})`)
    );
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...DATE_CHOICES.map(choice =>
          new ButtonBuilder()
            .setCustomId(buttonId(`date_${choice.value}`, state))
            .setLabel(choice.label)
            .setEmoji(statusEmoji(getDateOptionStatus(choice.value, state.timeFormat), '📅'))
            .setStyle(choice.value === state.dateFormat ? ButtonStyle.Success : ButtonStyle.Secondary)
        )
      )
    );

    if (!getFormatFromOptions(state.timeFormat, state.dateFormat, state.relative)) {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent('-# ⚠️ Print Result is off: Discord has no timestamp for this time and date pair. Choose another one.')
      );
    }
  }

  // Print Result + Cancel buttons
  const format = getFormatFromOptions(state.timeFormat, state.dateFormat, state.relative);
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buttonId('print', state))
        .setLabel('Print Result')
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅')
        .setDisabled(!format),
      new ButtonBuilder()
        .setCustomId(buttonId('cancel', state))
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('❌')
    )
  );

  // Footer at the very bottom
  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# ${tzDisplay} · ${userTimeStr}`)
  );
}

/**
 * Build the complete main panel response
 */
function buildMainPanelResponse(context: PanelContext, state: TimestampSessionState): PanelResponse {
  const container = buildMainContainer(context, state, context.userId);
  addComponentsToContainer(container, state, context);
  return createV2Response([container]);
}

function field(id: string, label: string, value: number, required: boolean, maxLength: number): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setValue(String(value))
      .setRequired(required)
      .setMaxLength(maxLength)
  );
}

/** The Edit Time or Edit Date form, opened with the panel's values and the person's clock for the others. */
function buildForm(kind: 'time' | 'date', state: TimestampSessionState, userId: string): ModalBuilder {
  const now = getNowWallClockFromPrefs(loadUserPrefs(userId));
  const input = state.input;
  const modal = new ModalBuilder()
    .setCustomId(`panel_${PANEL_ID}_modal_${kind}_${mainStateToken(state)}`)
    .setTitle(kind === 'time' ? 'Edit Time' : 'Edit Date');

  if (kind === 'time') {
    return modal.addComponents(
      field('hour', 'Hour (0-23)', input.hour ?? now.hour, true, 2),
      field('minute', 'Minute (0-59)', input.minute ?? now.minute, true, 2),
      field('second', 'Second (0-59)', input.second ?? 0, false, 2)
    );
  }
  return modal.addComponents(
    field('day', 'Day (1-31)', input.day ?? now.day, true, 2),
    field('month', 'Month (1-12)', input.month ?? now.month, true, 2),
    field('year', 'Year', input.year ?? now.year, true, 4)
  );
}

const mainPanel: PanelOptions = {
  id: PANEL_ID,
  name: 'Timestamp Generator',
  description: 'Generate Discord timestamps',
  category: 'Utilities',

  showInAdminPanel: false,
  requiredIntents: [GatewayIntentBits.Guilds],

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    if (!hasCompletedSetup(context.userId)) {
      const setup = await import('./setup');
      const token = typeof context.data?.mainToken === 'string' ? decodeMain(context.data.mainToken) : null;
      return setup.openSetupPage(context, 'm', token ?? { input: { ...(context.data?.input ?? {}) } });
    }

    return buildMainPanelResponse(context, getSessionState(context));
  },

  handleButton: async (context: PanelContext, pressedId: string): Promise<PanelResponse> => {
    const { action, token } = splitToken(pressedId, decodeMain);
    if (token) context.data = { ...context.data, mainToken: encodeMain(token) };
    if (!hasCompletedSetup(context.userId)) return await mainPanel.callback(context);
    const state = getSessionState(context);

    if (action === 'settings') {
      const setup = await import('./setup');
      return setup.openSetupPage(context, 'b', decodeMain(mainStateToken(state))!);
    }

    if (action === 'edittime' || action === 'editdate') {
      return { modal: buildForm(action === 'edittime' ? 'time' : 'date', state, context.userId) };
    }

    if (action === 'print') {
      const format = getFormatFromOptions(state.timeFormat, state.dateFormat, state.relative);
      const timestamp = calculateUnixTimestampFromPrefs(state.input, loadUserPrefs(context.userId));
      const content = format ? formatTimestampResult(timestamp, format) : 'Invalid format combination';
      const response = buildMainPanelResponse(context, state);
      if (context.accessMethod === 'web_ui') {
        return { ...response, notification: { type: format ? 'success' : 'error', message: content } };
      }
      const interaction: any = context.interaction;
      if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
      return response;
    }

    const time = TIME_CHOICES.find(c => action === `time_${c.value}`);
    const date = DATE_CHOICES.find(c => action === `date_${c.value}`);
    if (time || date) {
      if (time) state.timeFormat = time.value;
      if (date) state.dateFormat = date.value;
      return buildMainPanelResponse(context, state);
    }

    if (action === 'relative') {
      state.relative = !state.relative;
      return buildMainPanelResponse(context, state);
    }

    if (action === 'cancel') {
      return { closePanel: true };
    }

    return buildMainPanelResponse(context, state);
  },

  handleModal: async (context: PanelContext, modalId: string): Promise<PanelResponse> => {
    const { action, token } = splitToken(modalId, decodeMain);
    if (token) context.data = { ...context.data, mainToken: encodeMain(token) };
    if (!hasCompletedSetup(context.userId)) return await mainPanel.callback(context);
    const state = getSessionState(context);
    const interaction = context.interaction;

    if (!interaction || !('fields' in interaction)) {
      return buildMainPanelResponse(context, state);
    }

    if (action === 'time') {
      const hour = parseInt(interaction.fields.getTextInputValue('hour'), 10);
      const minute = parseInt(interaction.fields.getTextInputValue('minute'), 10);
      const secondStr = interaction.fields.getTextInputValue('second');
      const second = secondStr ? parseInt(secondStr, 10) : 0;

      if (!isNaN(hour) && hour >= 0 && hour <= 23) state.input.hour = hour;
      if (!isNaN(minute) && minute >= 0 && minute <= 59) state.input.minute = minute;
      if (!isNaN(second) && second >= 0 && second <= 59) state.input.second = second;
    }

    if (action === 'date') {
      const day = parseInt(interaction.fields.getTextInputValue('day'), 10);
      const month = parseInt(interaction.fields.getTextInputValue('month'), 10);
      const year = parseInt(interaction.fields.getTextInputValue('year'), 10);

      if (!isNaN(day) && day >= 1 && day <= 31) state.input.day = day;
      if (!isNaN(month) && month >= 1 && month <= 12) state.input.month = month;
      if (!isNaN(year) && year >= 1970 && year <= 2100) state.input.year = year;
    }

    return buildMainPanelResponse(context, state);
  },
};

export default mainPanel;
