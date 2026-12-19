import { ButtonBuilder, ButtonStyle } from 'discord.js';

export const WARNING_EMOJI = '⚠️';

/** A part of a panel: green when valid, grey with the warning sign while it is missing or wrong. */
export function partButton(button: ButtonBuilder, valid: boolean): ButtonBuilder {
  return valid ? button.setStyle(ButtonStyle.Success) : button.setStyle(ButtonStyle.Secondary).setEmoji(WARNING_EMOJI);
}
