/**
 * Prize Claim Handler
 * Handles prize claim button for ended giveaways
 */

import { Client, ButtonInteraction, PermissionsBitField } from 'discord.js';
import * as giveawayManager from '../../manager/giveawayManager';
import { DISCORD_EPHEMERAL_FLAG } from '@bot/constants';
import { chunkLines, listLines, prizeLines, prizesOfWinner } from '../../manager/prizes';

/** The most characters Discord takes in a plain message. */
const MESSAGE_LIMIT = 2000;

function numberedPrizes(prizes: string[]): string[] {
  return prizeLines(prizes.map((prize, index) => ({ number: index + 1, prize })), MESSAGE_LIMIT);
}

/** Lines sent privately in as few messages as Discord's limit allows: the reply, then follow-ups. */
async function replyInParts(interaction: ButtonInteraction, lines: string[]): Promise<void> {
  const [first, ...rest] = chunkLines(lines, MESSAGE_LIMIT);
  await interaction.reply({ content: first, flags: DISCORD_EPHEMERAL_FLAG });
  for (const content of rest) await interaction.followUp({ content, flags: DISCORD_EPHEMERAL_FLAG });
}

/**
 * Handle gw_claim_prize_btn_* button clicks - claim prize for winners
 */
export async function handleClaimPrizeButton(client: Client, interaction: ButtonInteraction): Promise<void> {
  const giveawayId = giveawayManager.getSessionIdFromCustomId(interaction.customId, 'gw_claim_prize_btn');
  if (!giveawayId || !interaction.guildId) {
    await interaction.reply({ content: "Error identifying this giveaway.", flags: DISCORD_EPHEMERAL_FLAG });
    return;
  }

  const giveaway = giveawayManager.getGiveaway(giveawayId, interaction.guildId);
  if (!giveaway) {
    await interaction.reply({ content: "This giveaway could not be found.", flags: DISCORD_EPHEMERAL_FLAG });
    return;
  }
  if (!giveaway.ended) {
    await interaction.reply({ content: "This giveaway has not ended yet. Winners will be announced once it concludes.", flags: DISCORD_EPHEMERAL_FLAG });
    return;
  }
  if (giveaway.cancelled) {
    await interaction.reply({ content: "This giveaway was cancelled, so no prizes can be claimed.", flags: DISCORD_EPHEMERAL_FLAG });
    return;
  }

  const memberPermissions = interaction.member?.permissions as PermissionsBitField | undefined;
  const isAdmin = memberPermissions?.has(PermissionsBitField.Flags.ManageGuild);
  const isCreator = interaction.user.id === giveaway.creatorId;
  const isWinner = giveaway.winners.includes(interaction.user.id);

  if (isWinner) {
    // Check if already claimed
    const alreadyClaimed = giveaway.claimedPrizes?.includes(interaction.user.id);

    const myPrizes = prizesOfWinner(giveaway, interaction.user.id);

    // Mark as claimed if not already
    if (!alreadyClaimed) {
      const claimedPrizes = [...(giveaway.claimedPrizes || []), interaction.user.id];
      giveawayManager.updateGiveaway(giveawayId, { claimedPrizes }, interaction.guildId);
    }

    const claimStatus = alreadyClaimed ? ' (previously claimed)' : '';
    const single = `🎁 Congratulations! Your prize is: ||${myPrizes[0] ?? 'Prize not available'}||${claimStatus}`;
    if (myPrizes.length <= 1 && single.length <= MESSAGE_LIMIT) {
      await interaction.reply({ content: single, flags: DISCORD_EPHEMERAL_FLAG });
      return;
    }
    const head = myPrizes.length === 1 ? `🎁 Congratulations! Your prize is${claimStatus}:` : `🎁 Congratulations! You won ${myPrizes.length} prizes${claimStatus}:`;
    await replyInParts(interaction, [head, ...numberedPrizes(myPrizes)]);
  } else if (isAdmin || isCreator) {
    const winners = giveaway.winners.map((id: string) => `<@${id}>`);
    await replyInParts(interaction, [
      giveaway.prizes.length > 0 ? `You didn't win this one. As an admin or the creator, you can see the prizes (${giveaway.prizes.length}):` : `You didn't win this one. No prizes are set.`,
      ...numberedPrizes(giveaway.prizes),
      ...(winners.length > 0 ? listLines('Winners:', winners, MESSAGE_LIMIT) : ['Winners: none']),
    ]);
  } else {
    await interaction.reply({ content: "Nice try! But you are not a winner of this giveaway... Maybe next time!", flags: DISCORD_EPHEMERAL_FLAG });
  }
}
