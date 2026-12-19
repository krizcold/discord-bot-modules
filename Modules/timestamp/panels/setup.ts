// Timezone Setup Panel - one page: a city or a UTC offset, stored on Save

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  GatewayIntentBits,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
} from 'discord.js';
import { PanelOptions, PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { loadUserPrefs, saveUserPrefs, markSetupComplete } from '../utils/storage';
import { generateUtcOptions, generateMinuteOptions, getUserCurrentTimeFromPrefs, getTimezoneDisplayFromPrefs, formatInputDisplay } from '../utils/timeUtils';
import { MainToken, PageKind, PageToken, decodePage, encodeMain, encodePage, pickedPrefs, splitToken, zoneOfPrefs } from '../utils/panelIds';
import { markPosted, postTimestamp, timestampText, unmarkPosted, wasPosted } from '../utils/posting';
import { TIMEZONE_REGIONS, buildTimezoneOptions, getRegionFromTimezone } from '../utils/timezoneUtils';
import { TimezoneRegion } from '../types/timestamp';

const PANEL_ID = 'timestamp_setup';

function buttonId(action: string, page: PageToken): string {
  return `panel_${PANEL_ID}_btn_${action}_${encodePage(page)}`;
}

function menuId(name: string, page: PageToken): string {
  return `panel_${PANEL_ID}_dropdown_${name}_${encodePage(page)}`;
}

function hasValues(page: PageToken): boolean {
  return Object.keys(page.main.input).length > 0;
}

function buildPage(context: PanelContext, page: PageToken): ContainerBuilder {
  const picked = pickedPrefs(page.zone, loadUserPrefs(context.userId));
  const container = new ContainerBuilder().setAccentColor(V2Colors.primary);

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent('## Timestamp Setup'));

  const pending = page.kind === 'p' && hasValues(page)
    ? `\n-# Once you save, the bot posts your timestamp of **${formatInputDisplay(page.main.input)}**.`
    : '';
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      picked
        ? `**Your Time: [[${getUserCurrentTimeFromPrefs(picked)}](https://time.is/)]**\n` +
          `-# \`${getTimezoneDisplayFromPrefs(picked)}\`\n\n` +
          `*If this isn't your current time, pick another one below*` + pending
        : `Choose how you want to set your timezone: by city, or by UTC offset.` + pending
    )
  );

  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('**🌍 Region/City**\n-# Select by location (automatic DST)')
  );
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(menuId('region', page))
        .setPlaceholder('Select your region')
        .addOptions(
          TIMEZONE_REGIONS.map(r => ({
            label: r.label,
            value: r.value,
            description: r.description,
            emoji: r.emoji,
            default: r.value === page.region,
          }))
        )
    )
  );

  if (page.region) {
    const city = page.zone?.kind === 'city' ? page.zone.ianaTimezone : undefined;
    container.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(menuId('city', page))
          .setPlaceholder('Select your city')
          .addOptions(
            buildTimezoneOptions(page.region).map(opt => ({
              label: opt.label,
              value: opt.value,
              description: opt.description,
              default: opt.value === city,
            }))
          )
      )
    );
  }

  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  const utc = page.zone?.kind === 'utc' ? page.zone : undefined;
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent('**⌚ Custom UTC**\n-# Manual UTC offset (you manage DST)')
  );
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(menuId('utc', page))
        .setPlaceholder('Select UTC timezone')
        .addOptions(
          generateUtcOptions().slice(0, 25).map(opt => ({
            label: opt.label,
            value: opt.value,
            description: opt.description,
            default: utc?.utcOffset !== undefined && opt.value === String(utc.utcOffset),
          }))
        )
    )
  );
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(menuId('minute', page))
        .setPlaceholder('Minute offset (optional)')
        .addOptions(
          generateMinuteOptions().map(opt => ({
            label: opt.label,
            value: opt.value,
            description: opt.description,
            default: utc !== undefined && opt.value === String(utc.minuteModifier),
          }))
        )
    )
  );

  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

  if (!picked) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent('-# ⚠️ Save is off: pick a city or a UTC offset first.')
    );
  }

  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buttonId('save', page))
        .setLabel('Save')
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅')
        .setDisabled(!picked),
      page.kind === 'b'
        ? new ButtonBuilder()
            .setCustomId(buttonId('back', page))
            .setLabel('Back')
            .setStyle(ButtonStyle.Secondary)
        : new ButtonBuilder()
            .setCustomId(buttonId('cancel', page))
            .setLabel('Cancel')
            .setStyle(ButtonStyle.Secondary)
            .setEmoji('❌')
    )
  );

  return container;
}

function drawPage(context: PanelContext, page: PageToken): PanelResponse {
  return createV2Response([buildPage(context, page)]);
}

/** A new page; its first picks are the stored zone, if the person has one. */
export function startPage(userId: string, kind: PageKind, main: MainToken, key = ''): PageToken {
  const zone = zoneOfPrefs(loadUserPrefs(userId));
  const region = zone?.kind === 'city' ? getRegionFromTimezone(zone.ianaTimezone) : undefined;
  return { kind, key, zone, region, main };
}

export function openSetupPage(context: PanelContext, kind: PageKind, main: MainToken, key = ''): PanelResponse {
  return drawPage(context, startPage(context.userId, kind, main, key));
}

async function openMain(context: PanelContext, main: MainToken): Promise<PanelResponse> {
  const mainPanel = await import('./main');
  context.data = { mainToken: encodeMain(main) };
  return mainPanel.default.callback(context);
}

async function save(context: PanelContext, page: PageToken): Promise<PanelResponse> {
  const picked = pickedPrefs(page.zone, loadUserPrefs(context.userId));
  if (!picked) return drawPage(context, page);

  if (page.kind === 'p' && wasPosted(page.key)) {
    return {
      closePanel: true,
      notification: { type: 'info', message: 'This timestamp is already posted, and your time zone is saved.' },
    };
  }

  saveUserPrefs(context.userId, picked);
  const saved = markSetupComplete(context.userId);

  if (page.kind !== 'p' || !hasValues(page)) return await openMain(context, page.main);

  try {
    markPosted(page.key);
    await postTimestamp(context.interaction, timestampText(page.main.input, saved));
    return { closePanel: true };
  } catch (error) {
    console.error('[Timestamp] Could not post the timestamp after the time zone was saved:', error);
    unmarkPosted(page.key);
    const response = await openMain(context, { input: page.main.input });
    return {
      ...response,
      notification: { type: 'error', message: 'Your time zone is saved, but the timestamp could not be posted. Print Result shows it.' },
    };
  }
}

const setupPanel: PanelOptions = {
  id: PANEL_ID,
  name: 'Timestamp Setup',
  description: 'Configure your timezone',
  category: 'Utilities',
  showInAdminPanel: false,
  requiredIntents: [GatewayIntentBits.Guilds],

  callback: async (context: PanelContext): Promise<PanelResponse> => {
    const page = typeof context.data?.pageToken === 'string' ? decodePage(context.data.pageToken) : null;
    return page ? drawPage(context, page) : openSetupPage(context, 'm', { input: {} });
  },

  handleDropdown: async (context: PanelContext, values: string[], pressedId?: string): Promise<PanelResponse> => {
    const { action, token } = splitToken(pressedId, decodePage);
    if (!token) return openSetupPage(context, 'm', { input: {} });
    const page: PageToken = { ...token };
    const value = values[0];

    switch (action) {
      case 'region':
        if (TIMEZONE_REGIONS.some(r => r.value === value)) page.region = value as TimezoneRegion;
        break;
      case 'city':
        if (getRegionFromTimezone(value)) page.zone = { kind: 'city', ianaTimezone: value };
        break;
      case 'utc': {
        const offset = parseInt(value, 10);
        if (!isNaN(offset) && offset >= -12 && offset <= 14) {
          page.zone = { kind: 'utc', utcOffset: offset, minuteModifier: page.zone?.kind === 'utc' ? page.zone.minuteModifier : 0 };
        }
        break;
      }
      case 'minute': {
        const minute = parseInt(value, 10);
        if ([0, 15, 30, 45].includes(minute) && page.zone?.kind !== 'city') {
          page.zone = { kind: 'utc', utcOffset: page.zone?.kind === 'utc' ? page.zone.utcOffset : undefined, minuteModifier: minute };
        }
        break;
      }
    }

    return drawPage(context, page);
  },

  handleButton: async (context: PanelContext, pressedId: string): Promise<PanelResponse> => {
    const { action, token } = splitToken(pressedId, decodePage);
    if (!token) return openSetupPage(context, 'm', { input: {} });

    switch (action) {
      case 'save':
        return await save(context, token);
      case 'back':
        return await openMain(context, token.main);
      case 'cancel':
        return { closePanel: true };
      default:
        return drawPage(context, token);
    }
  },
};

export default setupPanel;
