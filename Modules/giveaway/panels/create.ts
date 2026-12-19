/**
 * Create Panel Builder for Giveaway Module
 *
 * Uses shared utilities for consistent display and reduced duplication.
 * IMPORTANT: Prize is CONFIDENTIAL - never show the actual prize value!
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SectionBuilder,
} from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { FormField, StoredPendingGiveaway } from '../types';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { simplifyEmojisForPlainText } from '@internal/utils/emojiHandler';
import { formatDurationDisplay, formatTriviaAttempts } from '../utils/displayFormatters';
import {
  buildPrimaryButton,
  buildSecondaryButton,
  buildSuccessButton,
  buildBackButton,
  buildDeleteButton,
  buildDropdown,
  partStyle,
  WARNING_EMOJI,
} from '../utils/componentBuilders';
import { getDefaultReactionEmoji } from '../utils/configUtils';
import {
  buildCreateButtonId,
  buildEditButtonId,
  CREATE_BTN_READY,
  CREATE_BTN_START,
  CREATE_BTN_DELETE,
  CREATE_BTN_BACK,
  CREATE_MODE_DROPDOWN_PREFIX,
  CREATE_BTN_COMPETITION_LEADERBOARD,
  MODAL_TITLE,
  MODAL_PRIZE,
  MODAL_DURATION,
  MODAL_WINNERS,
  MODAL_REACTION,
  MODAL_TRIVIA_QA,
  MODAL_TRIVIA_ATTEMPTS,
  MODAL_SETUP,
  PRIZE_PANEL_PREFIX,
} from '../constants';
import { hasOwnEmoji, isReadyToStart, isRefused, ownEmojiBroken, prizeMissing, qaMissing, refusedTyped, setPrizeCount, statusText, titleMissing } from '../form/status';
import { ENTRY_MODE_OPTIONS, PANEL_TEXT } from '../form/texts';

export { isReadyToStart } from '../form/status';

const VALUE_LENGTH = 20;

/**
 * Build the create panel response with V2 components.
 * A notice (a post that failed, a second Start) is written under the status line.
 */
export function buildCreatePanelResponse(
  context: PanelContext,
  pending: StoredPendingGiveaway,
  notice?: string
): PanelResponse {
  const pendingId = pending.id;
  const isReady = isReadyToStart(pending);
  const winnerCount = pending.winnerCount || 1;

  const container = new ContainerBuilder()
    .setAccentColor(isReady ? V2Colors.success : V2Colors.warning);

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## Create New Giveaway\n${statusText(pending, notice)}`)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // A refused field shows what was typed on its button; the prize and the Q&A stay hidden
  const shown = (field: FormField, present: string): string => {
    const typed = refusedTyped(pending, field);
    if (typed === undefined) return present;
    const plain = simplifyEmojisForPlainText(typed.replace(/\s+/g, ' ').trim());
    return plain === '' ? '(empty)' : plain;
  };

  // A section with the label at the left and the present value on the button; a warning sign when missing or refused
  const createFieldSection = (
    label: string,
    value: string,
    customId: string,
    options?: { maxLength?: number; warning?: boolean; style?: ButtonStyle }
  ) => {
    const maxLength = options?.maxLength ?? VALUE_LENGTH;
    const warning = options?.warning ?? false;
    const displayValue = value.length > maxLength ? value.substring(0, maxLength - 2) + '..' : value;
    const labelText = warning ? `**${label}** ⚠️` : `**${label}**`;
    return new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(labelText)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(customId)
          .setLabel(displayValue)
          .setStyle(options?.style ?? ButtonStyle.Secondary)
      );
  };

  container.addSectionComponents(
    createFieldSection('📝 Title', shown('title', pending.title || 'Untitled'), buildEditButtonId(pendingId, MODAL_TITLE), { warning: titleMissing(pending) || isRefused(pending, 'title') })
  );

  const setCount = setPrizeCount(pending);
  const prizeLabel = `${setCount}/${winnerCount} set`;
  container.addSectionComponents(
    createFieldSection('🎁 Prize', prizeLabel, buildEditButtonId(pendingId, MODAL_PRIZE), { warning: prizeMissing(pending) || isRefused(pending, 'prize') })
  );

  container.addSectionComponents(
    createFieldSection('⏱️ Duration', shown('duration', formatDurationDisplay(pending.durationMs) || 'Not set'), buildEditButtonId(pendingId, MODAL_DURATION), { warning: isRefused(pending, 'duration') })
  );

  container.addSectionComponents(
    createFieldSection('🏆 Winners', shown('winners', String(winnerCount)), buildEditButtonId(pendingId, MODAL_WINNERS), { warning: isRefused(pending, 'winners') })
  );

  // The Prize List row stands where the separator would: the panel has 36 components of its own at most
  if (winnerCount > 1 || setCount > winnerCount) {
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        buildSecondaryButton({ customId: buildCreateButtonId(pendingId, PRIZE_PANEL_PREFIX), label: PANEL_TEXT.prizeList, emoji: PANEL_TEXT.prizeListIcon })
      )
    );
  } else {
    container.addSeparatorComponents(
      new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
    );
  }

  const modeDropdown = buildDropdown(
    `${CREATE_MODE_DROPDOWN_PREFIX}_${pendingId}`,
    'Select entry mode...',
    ENTRY_MODE_OPTIONS.map(opt => ({
      ...opt,
      isDefault: opt.value === (pending.entryMode || 'button'),
    }))
  );
  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(modeDropdown)
  );

  if (pending.entryMode === 'reaction') {
    const usesDefault = !hasOwnEmoji(pending);
    const hasValidEmoji = !usesDefault && !ownEmojiBroken(pending);
    const emojiRefused = isRefused(pending, 'emoji');
    const emojiLabel = (usesDefault || hasValidEmoji) && !emojiRefused ? '**😀 Emoji**' : '**😀 Emoji** ⚠️';
    const shownEmoji = usesDefault ? getDefaultReactionEmoji(pending.guildId ?? context.guildId, context.client).display : pending.reactionDisplayEmoji!;
    const buttonEmoji = usesDefault || hasValidEmoji ? shownEmoji : WARNING_EMOJI;
    const typed = shown('emoji', usesDefault ? PANEL_TEXT.emojiDefault : hasValidEmoji ? 'Change' : 'Not set');

    const emojiSection = new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(emojiLabel)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(buildEditButtonId(pendingId, MODAL_REACTION))
          .setLabel(typed.length > VALUE_LENGTH ? typed.substring(0, VALUE_LENGTH - 2) + '..' : typed)
          .setEmoji(emojiRefused ? WARNING_EMOJI : buttonEmoji)
          .setStyle(ButtonStyle.Secondary)
      );
    container.addSectionComponents(emojiSection);
  } else if (pending.entryMode === 'trivia' || pending.entryMode === 'competition') {
    const hasQA = !qaMissing(pending);
    container.addSectionComponents(
      createFieldSection('❓ Q&A', hasQA ? '✓ Set' : 'Not set', buildEditButtonId(pendingId, MODAL_TRIVIA_QA), { warning: !hasQA || isRefused(pending, 'qa', 'question', 'answer') })
    );
    container.addSectionComponents(
      createFieldSection('🔢 Attempts', shown('attempts', formatTriviaAttempts(pending.maxTriviaAttempts)), buildEditButtonId(pendingId, MODAL_TRIVIA_ATTEMPTS), { warning: isRefused(pending, 'attempts') })
    );

    if (pending.entryMode === 'competition') {
      const leaderboardEnabled = pending.liveLeaderboard !== false;
      container.addSectionComponents(
        createFieldSection('📊 Leaderboard', leaderboardEnabled ? 'ON' : 'OFF', buildCreateButtonId(pendingId, CREATE_BTN_COMPETITION_LEADERBOARD), { style: partStyle(leaderboardEnabled) })
      );
    }
  }

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  const createdDate = new Date(pending.createdAt);
  const formattedDate = createdDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# Created: ${formattedDate} • ID: ${pendingId.substring(0, 8)}`)
  );

  // Set Up opens one form for every field: first and blue while the draft is not ready, grey beside Save and Start once it is
  const setUpId = buildEditButtonId(pendingId, MODAL_SETUP);
  const back = buildBackButton(buildCreateButtonId(pendingId, CREATE_BTN_BACK));
  const remove = buildDeleteButton(buildCreateButtonId(pendingId, CREATE_BTN_DELETE));
  const actionButtons: ButtonBuilder[] = isReady
    ? [
      back,
      remove,
      buildSecondaryButton({ customId: setUpId, label: PANEL_TEXT.editAll, emoji: PANEL_TEXT.setUpIcon }),
      buildSuccessButton({ customId: buildCreateButtonId(pendingId, CREATE_BTN_READY), label: 'Save', emoji: '💾' }),
      buildSuccessButton({ customId: buildCreateButtonId(pendingId, CREATE_BTN_START), label: 'Start', emoji: '🏳' }),
    ]
    : [
      buildPrimaryButton({ customId: setUpId, label: PANEL_TEXT.setUp, emoji: PANEL_TEXT.setUpIcon }),
      back,
      remove,
      buildSecondaryButton({ customId: buildCreateButtonId(pendingId, CREATE_BTN_READY), label: 'Not Ready', emoji: '❌', disabled: true }),
    ];

  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(...actionButtons)
  );

  return createV2Response([container]);
}
