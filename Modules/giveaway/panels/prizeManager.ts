/**
 * Prize Manager Panel for Multi-Prize Giveaways
 *
 * Displays a paginated list of prizes for giveaways with multiple winners.
 * Each winner gets their own unique prize (exact match: prizes.length === winnerCount).
 *
 * Also provides Prize Results view for active/ended giveaways showing claim status.
 */

import {
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
} from 'discord.js';
import { PanelContext, PanelResponse } from '@bot/types/panelTypes';
import { Giveaway } from '@bot/types/commandTypes';
import { paginate, PAGINATION_DEFAULTS } from '@internal/utils/panel/paginationUtils';
import { createV2Response, V2Colors } from '@internal/utils/panel/v2';
import { createPanelCloseButton } from '@internal/utils/panel/panelResponseUtils';
import { truncateWithEmojis } from '@internal/utils/emojiHandler';
import { GiveawayRecord, StoredPendingGiveaway } from '../types';
import { getPendingGiveaway } from '../state';
import { EXTRA_PRIZE_CHOICES, PANEL_TEXT } from '../form/texts';
import { extraPrizeCount, placedPrizeCount, prizeMissing } from '../form/status';
import { FormModal, TextSpec, formModal } from '../form/raw';
import { WARNING_EMOJI, partStyle } from '../utils/componentBuilders';
import * as giveawayManager from '../manager/giveawayManager';
import { chunkLines, extraPrizesOf, prizeLines, prizeWinnersOf, prizesWithoutWinner } from '../manager/prizes';
import {
  PRIZES_PER_PAGE,
  buildCreateButtonId,
  buildDetailButtonId,
  DETAIL_BTN_UNCLAIMED,
  UNCLAIMED_MODAL,
  buildPrizeEditButtonId,
  buildPrizeNavButtonId,
  buildPrizeResultsBackButtonId,
  MAIN_PANEL_ID,
  CREATE_PANEL_PREFIX,
} from '../constants';

interface PrizeSlot {
  index: number;
  prize: string | null;
}

/** The most characters a prize and a title take in a panel, so that a page of the longest ones fits in one message. */
const SHOWN_PRIZE = 500;
const SHOWN_TITLE = 200;

/** Text cut to at most max characters, never inside an emoji; a custom emoji counts 2 toward truncateWithEmojis but is longer. */
export function cutText(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  let room = max;
  let shown = truncateWithEmojis(text, room);
  while (shown.length > max && room > 4) {
    room = Math.max(4, room - (shown.length - max));
    shown = truncateWithEmojis(text, room);
  }
  return { text: shown.length > max ? shown.slice(0, max) : shown, cut: shown !== text };
}

/** A prize as a panel shows it: hidden, and marked when it is longer than shown. */
function hiddenPrize(prize: string): string {
  const shown = cutText(prize, SHOWN_PRIZE);
  return shown.cut ? `||${shown.text}|| *${PRIZE_RESULTS_TEXT.longer}*` : `||${shown.text}||`;
}

/**
 * Build the Prize Manager panel response with V2 components
 *
 * @param context - Panel context
 * @param pendingId - The pending giveaway ID
 * @param page - Current page number (0-indexed)
 */
export function buildPrizeManagerResponse(
  context: PanelContext,
  pendingId: string,
  page: number = 0
): PanelResponse {
  const guildId = context.guildId;
  if (!guildId) {
    const container = new ContainerBuilder()
      .setAccentColor(V2Colors.danger)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## ❌ Error\nThis panel can only be used in a server.')
      );
    return createV2Response([container]);
  }

  const pending = getPendingGiveaway(guildId, pendingId);
  if (!pending) {
    const container = new ContainerBuilder()
      .setAccentColor(V2Colors.danger)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## ❌ Error\nGiveaway not found. It may have been deleted.')
      );
    return createV2Response([container]);
  }

  const winnerCount = pending.winnerCount || 1;
  const prizes = pending.prizes || [];

  let lastSet = prizes.length - 1;
  while (lastSet >= 0 && !prizes[lastSet]?.trim()) lastSet--;
  const prizeSlots: PrizeSlot[] = [];
  for (let i = 0; i < Math.max(winnerCount, lastSet + 1); i++) {
    prizeSlots.push({
      index: i,
      prize: prizes[i] || null,
    });
  }

  // Paginate the prize slots
  const paginated = paginate(prizeSlots, page, {
    itemsPerPage: PRIZES_PER_PAGE,
    buttonPrefix: `gw_prize_nav_${pendingId}`,
  });

  // Count configured prizes
  const configuredCount = prizes.filter(p => p && p.trim()).length;
  const isComplete = !prizeMissing(pending);
  const extraMode = extraPrizesOf(pending);

  // Build V2 container
  const container = new ContainerBuilder()
    .setAccentColor(isComplete ? V2Colors.success : V2Colors.warning);

  // Title
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## Prize Manager - ${cutText(pending.title || 'Untitled', SHOWN_TITLE).text}`)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Prize list description
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(buildPrizeListDescription(paginated.items, pending))
  );

  // Footer info
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(configuredCount > winnerCount
      ? `-# ${configuredCount} prizes set for ${winnerCount} ${winnerCount === 1 ? 'winner' : 'winners'}`
      : `-# ${configuredCount}/${winnerCount} prizes configured`)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Prize edit buttons (one per prize on current page)
  if (paginated.items.length > 0) {
    const editRow = new ActionRowBuilder<ButtonBuilder>();
    for (const slot of paginated.items) {
      const button = new ButtonBuilder()
        .setCustomId(buildPrizeEditButtonId(pendingId, slot.index))
        .setLabel(slot.prize ? `Edit #${slot.index + 1}` : `Set #${slot.index + 1}`)
        .setStyle(partStyle(!!slot.prize));
      if (!slot.prize && slot.index < winnerCount) button.setEmoji(WARNING_EMOJI);
      editRow.addComponents(button);
    }
    container.addActionRowComponents(editRow);
  }

  // What happens to a prize without a winner of its own, in the style of a two-way choice: the chosen one green
  const chosen = EXTRA_PRIZE_CHOICES.find(choice => choice.value === extraMode) ?? EXTRA_PRIZE_CHOICES[0];
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(PANEL_TEXT.extraHeading));
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...EXTRA_PRIZE_CHOICES.map(choice =>
        new ButtonBuilder()
          .setCustomId(buildCreateButtonId(pendingId, `extra_${choice.value}_${paginated.currentPage}`))
          .setLabel(choice.label)
          .setEmoji(choice.emoji)
          .setStyle(choice.value === chosen.value ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
    )
  );
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${chosen.description}`));

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Navigation row with pagination and back button
  const navRow = new ActionRowBuilder<ButtonBuilder>();

  // Previous button
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(buildPrizeNavButtonId(pendingId, 'prev', paginated.currentPage))
      .setLabel(PAGINATION_DEFAULTS.prevLabel)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!paginated.hasPrev)
  );

  // Page indicator
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`gw_prize_page_${pendingId}`)
      .setLabel(PAGINATION_DEFAULTS.pageFormat(paginated.currentPage + 1, paginated.totalPages))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true)
  );

  // Next button
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(buildPrizeNavButtonId(pendingId, 'next', paginated.currentPage))
      .setLabel(PAGINATION_DEFAULTS.nextLabel)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!paginated.hasNext)
  );

  // Back button (returns to create panel)
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`panel_${MAIN_PANEL_ID}_btn_${CREATE_PANEL_PREFIX}_${pendingId}_back_from_prizes`)
      .setLabel('Back')
      .setStyle(ButtonStyle.Secondary)
  );

  container.addActionRowComponents(navRow);

  return createV2Response([container]);
}

/**
 * Build the description text for the prize list
 */
function buildPrizeListDescription(
  slots: PrizeSlot[],
  pending: StoredPendingGiveaway
): string {
  const lines: string[] = [];
  const winnerCount = pending.winnerCount || 1;
  const placed = placedPrizeCount(pending);
  const extra = extraPrizeCount(pending);

  // Status header
  if (placed < winnerCount) {
    lines.push(`\u26A0\uFE0F **${winnerCount - placed} prize(s) still needed**`);
  } else {
    lines.push(`\u2705 **All prizes configured!**`);
  }
  if (extra > 0) lines.push(`\u2139\uFE0F ${PANEL_TEXT.extraPrizes(extra, extraPrizesOf(pending))}`);
  lines[lines.length - 1] += '\n';

  // Prize list
  for (const slot of slots) {
    const num = slot.index + 1;
    const over = slot.index >= winnerCount ? ' *(extra)*' : '';
    if (slot.prize) {
      // Show prize with spoiler tags (hidden by default)
      lines.push(`**${num}.** ${hiddenPrize(slot.prize)}${over}`);
    } else {
      lines.push(`**${num}.** \u274C *Not Set*`);
    }
  }

  return lines.join('\n');
}

// =============================================================================
// Prize Results Panel (for active/ended giveaways)
// =============================================================================

interface PrizeResultSlot {
  index: number;
  prize: string;
  winnerId: string | null;
  claimed: boolean;
}

/**
 * Build the Prize Results panel for active/ended giveaways with V2 components
 * Shows prizes with winners and claim status
 *
 * @param context - Panel context
 * @param giveawayId - The giveaway ID
 * @param page - Current page number (0-indexed)
 * @param returnPage - Page to return to in detail panel
 */
export function buildPrizeResultsResponse(
  context: PanelContext,
  giveawayId: string,
  page: number = 0,
  returnPage: number = 0
): PanelResponse {
  const guildId = context.guildId;
  if (!guildId) {
    const container = new ContainerBuilder()
      .setAccentColor(V2Colors.danger)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## ❌ Error\nThis panel can only be used in a server.')
      );
    return createV2Response([container]);
  }

  const giveaway = giveawayManager.getGiveaway(giveawayId, guildId);
  if (!giveaway) {
    const container = new ContainerBuilder()
      .setAccentColor(V2Colors.danger)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## ❌ Error\nGiveaway not found. It may have been deleted.')
      );
    return createV2Response([container]);
  }

  const prizes = giveaway.prizes || [];
  const claimedPrizes = giveaway.claimedPrizes || [];
  const owners = giveaway.ended ? prizeWinnersOf(giveaway) : prizes.map(() => null);

  // Create prize result slots
  const prizeSlots: PrizeResultSlot[] = [];
  for (let i = 0; i < prizes.length; i++) {
    const winnerId = owners[i];
    prizeSlots.push({
      index: i,
      prize: prizes[i],
      winnerId,
      claimed: winnerId ? claimedPrizes.includes(winnerId) : false,
    });
  }

  // Paginate
  const paginated = paginate(prizeSlots, page, {
    itemsPerPage: PRIZES_PER_PAGE,
    buttonPrefix: `gw_prize_results_${giveawayId}`,
  });

  // Count stats
  const totalPrizes = prizes.length;
  const claimedCount = prizeSlots.filter(s => s.claimed).length;
  const assignedCount = prizeSlots.filter(s => s.winnerId).length;

  // Determine color and title
  const isEnded = giveaway.ended;
  const shownTitle = cutText(giveaway.title || 'Untitled', SHOWN_TITLE).text;
  const title = isEnded
    ? `# Prize Results - ${shownTitle}`
    : `# Prizes - ${shownTitle}`;

  // Determine accent color: a prize without a winner is information, a winner who has not claimed is not
  const accentColor = isEnded
    ? (assignedCount > 0 && claimedCount === assignedCount ? V2Colors.success : V2Colors.warning)
    : V2Colors.primary;
  const withoutWinner = isEnded ? totalPrizes - assignedCount : 0;

  // Build V2 container
  const container = new ContainerBuilder()
    .setAccentColor(accentColor);

  // Title
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(title)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // Prize results description
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(buildPrizeResultsDescription(paginated.items, giveaway))
  );

  // Footer info
  const footerText = isEnded
    ? `${claimedCount}/${assignedCount} prizes claimed`
    : `${totalPrizes} prizes configured`;
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# ${footerText}`)
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
  );

  // The prizes without a winner are shown only to the person who presses this, never in the panel
  if (withoutWinner > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildDetailButtonId(giveawayId, DETAIL_BTN_UNCLAIMED, returnPage))
          .setLabel(PRIZE_RESULTS_TEXT.showButton)
          .setEmoji('👁️')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  // Navigation row
  const navRow = new ActionRowBuilder<ButtonBuilder>();

  // Previous button
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`gw_prize_results_nav_${giveawayId}_prev_${paginated.currentPage}`)
      .setLabel(PAGINATION_DEFAULTS.prevLabel)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!paginated.hasPrev)
  );

  // Page indicator
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`gw_prize_results_page_${giveawayId}`)
      .setLabel(PAGINATION_DEFAULTS.pageFormat(paginated.currentPage + 1, paginated.totalPages))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true)
  );

  // Next button
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`gw_prize_results_nav_${giveawayId}_next_${paginated.currentPage}`)
      .setLabel(PAGINATION_DEFAULTS.nextLabel)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!paginated.hasNext)
  );

  // Back button (returns to detail panel)
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(buildPrizeResultsBackButtonId(giveawayId, returnPage))
      .setLabel('Back')
      .setStyle(ButtonStyle.Secondary)
  );

  // Close button - only for direct command access
  // For guild_panel/system_panel access, injected row handles close
  const closeButton = createPanelCloseButton(context);
  if (closeButton) navRow.addComponents(closeButton);

  container.addActionRowComponents(navRow);

  return createV2Response([container]);
}

/**
 * Build description for prize results
 */
function buildPrizeResultsDescription(
  slots: PrizeResultSlot[],
  giveaway: Giveaway
): string {
  const lines: string[] = [];
  const isEnded = giveaway.ended;

  // Status header, counted over every prize of the giveaway
  if (isEnded) {
    const owners = prizeWinnersOf(giveaway);
    const claimed = giveaway.claimedPrizes || [];
    const totalPrizes = owners.length;
    const assignedCount = owners.filter(owner => owner).length;
    const claimedCount = owners.filter(owner => owner && claimed.includes(owner)).length;
    const unassignedCount = totalPrizes - assignedCount;
    const unclaimedCount = assignedCount - claimedCount;

    if (assignedCount === 0) {
      lines.push(`⚠️ **No winners selected**`);
    } else if (unclaimedCount === 0) {
      lines.push(`✅ **All prizes claimed!**`);
    } else {
      lines.push(`⚠️ **${unclaimedCount} not claimed yet**`);
    }
    if (unassignedCount > 0) lines.push(`ℹ️ ${PRIZE_RESULTS_TEXT.withoutWinner(unassignedCount)}`);
    lines[lines.length - 1] += '\n';
  } else {
    lines.push(`🔄 **Giveaway in progress**\n`);
  }

  // Prize list with winners and claim status
  for (const slot of slots) {
    const num = slot.index + 1;
    const prizeText = hiddenPrize(slot.prize);

    if (isEnded) {
      if (slot.winnerId) {
        const claimIcon = slot.claimed ? '\u2705' : '\u23F3';
        const claimText = slot.claimed ? 'Claimed' : 'Unclaimed';
        lines.push(`**${num}.** <@${slot.winnerId}> \u2192 ${prizeText} ${claimIcon} *${claimText}*`);
      } else {
        lines.push(`**${num}.** *No winner*`);
      }
    } else {
      // Active giveaway - just show prizes
      lines.push(`**${num}.** ${prizeText}`);
    }
  }

  return lines.join('\n');
}

export const PRIZE_RESULTS_TEXT = {
  showButton: 'Prizes Without Winner',
  withoutWinner: (count: number) => `${count} ${count === 1 ? 'prize has' : 'prizes have'} no winner: press **${PRIZE_RESULTS_TEXT.showButton}** to see ${count === 1 ? 'it' : 'them'}, only you.`,
  title: 'Prizes without a winner',
  none: 'Every prize of this giveaway has a winner.',
  longer: '(longer than shown)',
};

/** The most characters Discord takes in a plain message, and in one text field of a pop-up. */
const MESSAGE_LIMIT = 2000;
const FIELD_LIMIT = 4000;
const FIELDS_PER_FORM = 5;

/** The private messages that list the prizes without a winner, hidden as a winner's prize is. */
export function unclaimedPrizeMessages(giveaway: GiveawayRecord): string[] {
  const left = prizesWithoutWinner(giveaway);
  if (left.length === 0) return [PRIZE_RESULTS_TEXT.none];
  return chunkLines([`**${PRIZE_RESULTS_TEXT.title}** (${left.length}):`, ...prizeLines(left.map(entry => ({ number: entry.index + 1, prize: entry.prize })), MESSAGE_LIMIT)], MESSAGE_LIMIT);
}

/** The pop-up that shows the web UI the prizes without a winner; only the person who opened it sees it. */
export function buildUnclaimedForm(giveaway: GiveawayRecord, returnPage: number): FormModal {
  const left = prizesWithoutWinner(giveaway);
  const room = FIELD_LIMIT - 60;
  const shown: string[] = [];
  let listed = 0;
  for (const entry of left) {
    const line = `${entry.index + 1}. ${entry.prize}`;
    const last = shown.length - 1;
    if (last >= 0 && shown[last].length + 1 + line.length <= room) shown[last] += `\n${line}`;
    else if (shown.length < FIELDS_PER_FORM) shown.push(line);
    else break;
    listed++;
  }
  if (listed < left.length) shown[shown.length - 1] += `\n${left.length - listed} more did not fit in this form.`;
  const specs: TextSpec[] = (shown.length > 0 ? shown : [PRIZE_RESULTS_TEXT.none]).map((value, index) => ({
    kind: 'text', id: `unclaimed_${index}`, label: PRIZE_RESULTS_TEXT.title, webLabel: PRIZE_RESULTS_TEXT.title,
    placeholder: PRIZE_RESULTS_TEXT.title, value, required: false, maxLength: FIELD_LIMIT, paragraph: true,
  }));
  return formModal(`panel_${MAIN_PANEL_ID}_modal_${UNCLAIMED_MODAL}_${giveaway.id}_${returnPage}`, PRIZE_RESULTS_TEXT.title, specs, true);
}

/** unclaimed_{giveawayId}_{returnPage} from the pop-up's id after the panel's prefix. */
export function parseUnclaimedFormId(modalId: string): { giveawayId: string; returnPage: number } | null {
  const match = new RegExp(`^${UNCLAIMED_MODAL}_(.+)_(\\d+)$`).exec(modalId);
  return match ? { giveawayId: match[1], returnPage: Number(match[2]) } : null;
}
