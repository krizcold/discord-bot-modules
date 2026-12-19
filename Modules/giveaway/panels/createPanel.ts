/**
 * Giveaway Create Panel Handlers
 *
 * Handles button and modal interactions for the create panel sub-panel.
 * Uses modal factory for consistent modal creation.
 */

import {
  ModalSubmitInteraction,
  ContainerBuilder,
  TextDisplayBuilder,
  ButtonInteraction,
} from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { ExtraPrizes, GiveawayRecord, StoredPendingGiveaway, isSendableChannel } from '../types';
import { Giveaway } from '@bot/types/commandTypes';
import { extraPrizesOf } from '../manager/prizes';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { closePanelWithSuccess } from '@internal/utils/panel/panelResponseUtils';
import * as giveawayManager from '../manager/giveawayManager';
import { buildGiveawayAnnouncementV2, MessageFlags } from '../utils/embedBuilder';
import {
  getPendingGiveaway,
  updatePendingGiveaway,
  deletePendingGiveaway,
  isUntouchedDraft,
} from '../state';
import { buildCreatePanelResponse } from './create';
import { hasOwnEmoji, isReadyToStart, prizesToStart } from '../form/status';
import { getDefaultReactionEmoji } from '../utils/configUtils';
import { EXTRA_PRIZE_CHOICES, PANEL_TEXT } from '../form/texts';
import { buildMainPanelResponse } from './main';
import { buildPrizeManagerResponse } from './prizeManager';
import {
  MAIN_PANEL_ID,
  parseCreateButtonId,
  parseCreateModalId,
  CREATE_BTN_TITLE,
  CREATE_BTN_PRIZE,
  CREATE_BTN_DURATION,
  CREATE_BTN_WINNERS,
  CREATE_BTN_READY,
  CREATE_BTN_START,
  CREATE_BTN_DELETE,
  CREATE_BTN_BACK,
  CREATE_BTN_REACTION,
  CREATE_BTN_TRIVIA_QA,
  CREATE_BTN_TRIVIA_ATTEMPTS,
  CREATE_BTN_COMPETITION_LEADERBOARD,
  CREATE_MODE_DROPDOWN_PREFIX,
  MODAL_SETUP,
  PRIZE_PANEL_PREFIX,
} from '../constants';
import { setOnePrize } from '../form/apply';
import { openForm } from '../form/open';
import { discordTools, submitForm } from '../form/submit';
import { resolveEmojisInText } from '@internal/utils/emojiHandler';
import { createLogger } from '@internal/utils/logger';

const logger = createLogger('Giveaway');

/** The drafts whose Start is running, so a second press cannot post the giveaway twice. */
const starting = new Set<string>();

/** A nonce Discord uses to refuse a second post of the same draft (at most 25 characters). */
export function startNonce(pendingId: string): string {
  return pendingId.replace(/-/g, '').slice(0, 25);
}

function notPosted(context: PanelContext, pending: StoredPendingGiveaway, why: string): PanelResponse {
  return buildCreatePanelResponse(context, pending, PANEL_TEXT.notPosted(why));
}

/**
 * Start pressed: the draft is read again and checked once more, and one Start at a time runs for a draft.
 */
async function handleStartGiveaway(context: PanelContext, pendingId: string): Promise<PanelResponse> {
  const guildId = context.guildId!;
  const pending = getPendingGiveaway(guildId, pendingId);
  if (!pending) return buildErrorResponse('Giveaway not found. It may have been deleted.');
  if (starting.has(pendingId)) return buildCreatePanelResponse(context, pending, PANEL_TEXT.starting);
  if (!isReadyToStart(pending)) return buildCreatePanelResponse(context, pending);
  starting.add(pendingId);
  try {
    return await postGiveaway(context, pending);
  } finally {
    starting.delete(pendingId);
  }
}

/**
 * Sends announcement to the current channel and registers the giveaway.
 * When it cannot be posted or recorded, the draft stays and the create panel says why.
 */
async function postGiveaway(
  context: PanelContext,
  pending: StoredPendingGiveaway
): Promise<PanelResponse> {
  const guildId = context.guildId!;
  const { client, interaction, channelId } = context;

  if (giveawayManager.getGiveaway(pending.id, guildId)) {
    return notPosted(context, pending, 'a giveaway started from this draft is already running; it is in the list of giveaways.');
  }

  // Get the channel - prefer context.channelId (Web-UI), fall back to interaction.channel (Discord)
  let channel: any = null;

  if (channelId && client) {
    try {
      const fetchedChannel = await client.channels.fetch(channelId);
      if (fetchedChannel && isSendableChannel(fetchedChannel)) {
        channel = fetchedChannel as any;
      }
    } catch (error) {
      logger.error('Failed to fetch channel:', error);
      return notPosted(context, pending, 'the bot could not open the selected channel; it may have been deleted.');
    }
  } else if (interaction && 'channel' in interaction && interaction.channel) {
    channel = interaction.channel as any;
  }

  if (!channel) {
    return notPosted(context, pending, 'the bot could not tell which channel to post in.');
  }

  if (!isSendableChannel(channel)) {
    return notPosted(context, pending, 'the bot cannot post a giveaway in this kind of channel.');
  }

  // Create the giveaway object
  const actualEndTime = Date.now() + (pending.durationMs || 3600000);
  const winnerCount = pending.winnerCount || 1;
  const prizes = prizesToStart(pending);
  const reaction = pending.entryMode !== 'reaction' || hasOwnEmoji(pending)
    ? { identifier: pending.reactionIdentifier, display: pending.reactionDisplayEmoji }
    : getDefaultReactionEmoji(guildId, client);

  const giveaway: GiveawayRecord = {
    guildId,
    channelId: channel.id,
    messageId: '', // Will be set after sending
    id: pending.id,
    title: pending.title || 'Untitled Giveaway',
    prizes,
    endTime: actualEndTime,
    startTime: Date.now(),
    creatorId: pending.createdBy,
    entryMode: pending.entryMode || 'button',
    winnerCount,
    participants: [],
    winners: [],
    ended: false,
    cancelled: false,
    triviaQuestion: pending.triviaQuestion,
    triviaAnswer: pending.triviaAnswer,
    maxTriviaAttempts: (pending.maxTriviaAttempts === undefined || pending.maxTriviaAttempts <= 0) ? -1 : pending.maxTriviaAttempts,
    reactionIdentifier: reaction.identifier,
    reactionDisplayEmoji: reaction.display,
    requiredRoles: pending.requiredRoles,
    blockedRoles: pending.blockedRoles,
    scheduledStartTime: undefined,
    liveLeaderboard: pending.liveLeaderboard,
    competitionPlacements: pending.entryMode === 'competition' ? {} : undefined,
    extraPrizes: extraPrizesOf(pending),
  };

  // Get the user from interaction (Discord) or fetch by creatorId (Web-UI)
  let user = interaction?.user;
  if (!user && client && pending.createdBy) {
    try {
      user = await client.users.fetch(pending.createdBy);
    } catch (e) {
      logger.warn('Could not fetch user for giveaway announcement:', e);
    }
  }

  // Build V2 announcement container and components
  const { container, components } = buildGiveawayAnnouncementV2(giveaway, user, guildId);

  let announcementMessage: any;
  try {
    announcementMessage = await channel.send({
      components: components.length > 0 ? [container, ...components] : [container],
      flags: MessageFlags.IsComponentsV2,
      nonce: startNonce(pending.id),
      enforceNonce: true,
    });
  } catch (error) {
    logger.error('Error posting giveaway:', error);
    const reason = error instanceof Error && error.message ? error.message : 'Discord refused the message.';
    return notPosted(context, pending, reason.replace(/\.?$/, '.'));
  }
  if (!announcementMessage) {
    return notPosted(context, pending, 'Discord did not return the message.');
  }

  giveaway.messageId = announcementMessage.id;
  giveaway.channelId = announcementMessage.channelId;

  let createdGiveaway: Giveaway | null = null;
  try {
    createdGiveaway = giveawayManager.addGiveaway(giveaway, guildId);
  } catch (error) {
    logger.error('Error recording giveaway:', error);
  }
  if (!createdGiveaway) {
    try {
      await announcementMessage.delete();
    } catch (error) {
      logger.error('Could not take back the giveaway message after its record failed:', error);
      return notPosted(context, pending, 'its record could not be saved, and the bot could not delete the message it posted; delete that message by hand.');
    }
    return notPosted(context, pending, 'its record could not be saved, so the bot took the message back.');
  }

  try {
    const draftRemoved = deletePendingGiveaway(guildId, pending.id);

    // Register reaction tracking (add + remove handlers) if needed
    if (createdGiveaway.entryMode === 'reaction' && createdGiveaway.reactionIdentifier && createdGiveaway.reactionDisplayEmoji) {
      giveawayManager.registerGiveawayReactionTracking(context.client, createdGiveaway);

      // Add initial reaction
      try {
        await announcementMessage.react(createdGiveaway.reactionDisplayEmoji);
      } catch (e) {
        logger.error('Failed to add reaction to giveaway:', e);
      }
    }

    // Schedule the giveaway end
    giveawayManager.scheduleGiveawayEnd(context.client, createdGiveaway);

    if (!draftRemoved) {
      return buildErrorResponse('The giveaway was posted and recorded, but its draft could not be removed from the list. The draft cannot start it a second time; delete it by hand.');
    }

    // Return success with notification - close the panel
    // Silent on Discord (just defer+delete), Web-UI still shows popup
    return closePanelWithSuccess('Giveaway started successfully!', undefined, true);
  } catch (error) {
    logger.error('Error after posting giveaway:', error);
    return buildErrorResponse('The giveaway was posted and recorded, but setting up its end failed. Check the list: it may not end on time.');
  }
}

/**
 * Build an error response using V2 components
 */
function buildErrorResponse(message: string): PanelResponse {
  const container = new ContainerBuilder()
    .setAccentColor(V2Colors.danger)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ❌ Error\n${message}`)
    );

  return createV2Response([container]);
}

/**
 * Handle create panel button interactions
 * @returns PanelResponse or null if button showed a modal
 */
export async function handleCreatePanelButton(
  context: PanelContext,
  buttonId: string
): Promise<PanelResponse | null> {
  const parsed = parseCreateButtonId(`panel_${MAIN_PANEL_ID}_btn_${buttonId}`);

  if (!parsed) {
    // Fallback: Try parsing directly from buttonId
    const parts = buttonId.split('_');
    if (parts[0] !== 'create' || parts.length < 3) {
      return null;
    }
    const pendingId = parts[1];
    const action = parts.slice(2).join('_');
    return handleCreateAction(context, pendingId, action);
  }

  return handleCreateAction(context, parsed.pendingId, parsed.action);
}

/**
 * Handle a specific create action
 */
async function handleCreateAction(
  context: PanelContext,
  pendingId: string,
  action: string
): Promise<PanelResponse | null> {
  const guildId = context.guildId!;
  const pending = getPendingGiveaway(guildId, pendingId);

  if (!pending) {
    return buildErrorResponse('Giveaway not found. It may have been deleted.');
  }

  const formActions = [CREATE_BTN_TITLE, CREATE_BTN_PRIZE, CREATE_BTN_DURATION, CREATE_BTN_WINNERS, CREATE_BTN_REACTION, CREATE_BTN_TRIVIA_QA, CREATE_BTN_TRIVIA_ATTEMPTS, MODAL_SETUP];
  if (formActions.includes(action)) {
    const modal = openForm(pending, action, context.accessMethod === 'web_ui');
    const interaction = context.interaction as { showModal?: (modal: unknown) => Promise<unknown> } | null;
    if (modal && interaction?.showModal) await interaction.showModal(modal);
    return null;
  }

  // Handle leaderboard toggle for competition mode
  if (action === CREATE_BTN_COMPETITION_LEADERBOARD) {
    const currentValue = pending.liveLeaderboard !== false; // Default true
    updatePendingGiveaway(guildId, pendingId, { liveLeaderboard: !currentValue });
    const updatedPending = getPendingGiveaway(guildId, pendingId);
    if (updatedPending) return buildCreatePanelResponse(context, updatedPending);
  }

  // Handle back button
  if (action === CREATE_BTN_BACK) {
    if (isUntouchedDraft(pending)) {
      deletePendingGiveaway(guildId, pendingId);
    }
    return buildMainPanelResponse(context, 0);
  }

  // Handle delete button
  if (action === CREATE_BTN_DELETE) {
    deletePendingGiveaway(guildId, pendingId);
    return buildMainPanelResponse(context, 0);
  }

  // Handle ready button (save for later)
  if (action === CREATE_BTN_READY) {
    if (!isReadyToStart(pending)) return buildCreatePanelResponse(context, pending);
    updatePendingGiveaway(guildId, pendingId, { status: 'ready' });
    return buildMainPanelResponse(context, 0);
  }

  // Handle start button - actually start the giveaway in the current channel
  if (action === CREATE_BTN_START) {
    return await handleStartGiveaway(context, pendingId);
  }

  // Handle prizes button (navigate to Prize Manager for multi-winner)
  if (action === PRIZE_PANEL_PREFIX) {
    return buildPrizeManagerResponse(context, pendingId, 0);
  }

  // The Prize Manager's choice for prizes without a winner: extra_{value}_{page}
  const extra = /^extra_([a-z]+)_(\d+)$/.exec(action);
  if (extra) {
    const choice = EXTRA_PRIZE_CHOICES.find(entry => entry.value === extra[1]);
    if (choice) updatePendingGiveaway(guildId, pendingId, { extraPrizes: choice.value as ExtraPrizes });
    return buildPrizeManagerResponse(context, pendingId, Number(extra[2]));
  }

  // Handle back from Prize Manager
  if (action === 'back_from_prizes') {
    return buildCreatePanelResponse(context, pending);
  }

  // Default: refresh create panel
  return buildCreatePanelResponse(context, pending);
}

/**
 * Handle create panel modal submissions
 */
export async function handleCreatePanelModal(
  context: PanelContext,
  modalId: string
): Promise<PanelResponse> {
  const parsed = parseCreateModalId(`panel_${MAIN_PANEL_ID}_modal_${modalId}`);

  if (!parsed) {
    // Fallback: modalId format is {modalType}_{pendingId}
    // UUID is always 36 characters, modalType can contain underscores (e.g., trivia_qa)
    if (modalId.length < 38) { // at least 1 char + underscore + 36 UUID
      return buildErrorResponse('Invalid modal ID.');
    }
    const pendingId = modalId.slice(-36); // Last 36 chars is UUID
    const modalType = modalId.slice(0, modalId.length - 37); // Everything before underscore and UUID
    if (!modalType) {
      return buildErrorResponse('Invalid modal ID.');
    }
    return processModalSubmission(context, modalType, pendingId);
  }

  return processModalSubmission(context, parsed.modalType, parsed.pendingId);
}

/**
 * Process modal submission data
 */
async function processModalSubmission(
  context: PanelContext,
  modalType: string,
  pendingId: string
): Promise<PanelResponse> {
  const guildId = context.guildId!;
  const pending = getPendingGiveaway(guildId, pendingId);

  if (!pending) {
    return buildErrorResponse('Giveaway not found. It may have been deleted.');
  }

  const interaction = context.interaction;
  if (!interaction || !('fields' in interaction)) {
    return buildCreatePanelResponse(context, pending);
  }

  // Type-safe access to modal fields after type guard
  const modalInteraction = interaction as ModalSubmitInteraction;
  const fields = modalInteraction.fields;

  if (!modalType.startsWith('prize_')) {
    const guild = interaction && 'guild' in interaction ? interaction.guild : null;
    const result = submitForm(guildId, pendingId, modalType, fields, context.accessMethod === 'web_ui', discordTools(context.client, guild));
    if (result.kind === 'missing') return buildErrorResponse('Giveaway not found. It may have been deleted.');
    if (result.kind === 'done') return buildCreatePanelResponse(context, result.pending);
  } else {
    // Handle prize_{index} modal submissions from Prize Manager
    const prizeIndex = parseInt(modalType.slice(6), 10);
    if (!isNaN(prizeIndex)) {
      let prize = fields.getTextInputValue('prize')?.trim();
      if (prize && context.client) {
        // Resolve emoji shortcodes in prize text
        const guild = context.interaction && 'guild' in context.interaction
          ? context.interaction.guild
          : null;
        prize = resolveEmojisInText(prize, context.client, guild);
        updatePendingGiveaway(guildId, pendingId, setOnePrize(pending, prizeIndex, prize));

        // Return to Prize Manager panel after saving
        const updatedPending = getPendingGiveaway(guildId, pendingId);
        if (updatedPending) {
          return buildPrizeManagerResponse(context, pendingId, Math.floor(prizeIndex / 5)); // 5 prizes per page
        }
      }
    }
  }

  // Return updated panel
  const updatedPending = getPendingGiveaway(guildId, pendingId);
  if (!updatedPending) return buildMainPanelResponse(context, 0);
  return buildCreatePanelResponse(context, updatedPending);
}

/**
 * Handle create panel dropdown interactions (mode selection)
 * This handles the web UI path - Discord uses a direct handler in registry.ts
 */
export async function handleCreatePanelDropdown(
  context: PanelContext,
  dropdownId: string,
  values: string[]
): Promise<PanelResponse | null> {
  const guildId = context.guildId;
  if (!guildId) {
    return buildErrorResponse('This panel can only be used in a server.');
  }

  // Check if this is the mode dropdown
  // dropdownId format from panel system: "gw_create_mode_{pendingId}" or just the dropdown ID part
  let pendingId: string | null = null;

  if (dropdownId.startsWith(CREATE_MODE_DROPDOWN_PREFIX)) {
    // Full customId: gw_create_mode_{pendingId}
    pendingId = dropdownId.slice(CREATE_MODE_DROPDOWN_PREFIX.length + 1);
  } else if (dropdownId.startsWith('mode_')) {
    // Panel-style: mode_{pendingId}
    pendingId = dropdownId.slice(5);
  }

  if (!pendingId || values.length === 0) {
    logger.warn(`[CreatePanelDropdown] Invalid dropdown: id=${dropdownId}, values=${values}`);
    return null;
  }

  const selectedMode = values[0] as 'button' | 'reaction' | 'trivia' | 'competition';
  const pending = getPendingGiveaway(guildId, pendingId);

  if (!pending) {
    return buildErrorResponse('Giveaway not found. It may have been deleted.');
  }

  // Update the mode
  updatePendingGiveaway(guildId, pendingId, { entryMode: selectedMode });
  const updatedPending = getPendingGiveaway(guildId, pendingId);

  if (!updatedPending) {
    return buildErrorResponse('Failed to update giveaway mode.');
  }

  logger.info(`[CreatePanelDropdown] Updated mode to ${selectedMode} for pending ${pendingId}`);
  return buildCreatePanelResponse(context, updatedPending);
}
