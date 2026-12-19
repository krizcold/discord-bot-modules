import { ButtonBuilder, ButtonStyle } from 'discord.js';

export const WARNING_EMOJI = '⚠️';

export function switchStyle(on: boolean): ButtonStyle {
  return on ? ButtonStyle.Success : ButtonStyle.Secondary;
}

/** A part of a panel: green once filled, grey with the warning sign while something it needs is missing or wrong. */
export function partButton(button: ButtonBuilder, filled: boolean): ButtonBuilder {
  return filled ? button.setStyle(ButtonStyle.Success) : button.setStyle(ButtonStyle.Secondary).setEmoji(WARNING_EMOJI);
}
