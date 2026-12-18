/**
 * Modal factory for the giveaway module
 * Reduces duplication in modal creation across handlers
 */

import {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import { buildGwModalId, MODAL_TITLE, MODAL_DURATION, MODAL_WINNERS, MODAL_REACTION, MODAL_TRIVIA_ATTEMPTS } from '../constants';
import { LIMIT } from '../form/texts';
import { createLogger } from '@internal/utils/logger';

const logger = createLogger('Giveaway');

/** Type guard for checking if interaction supports showing modals */
function hasShowModal(interaction: unknown): interaction is { showModal: (modal: ModalBuilder) => Promise<void> } {
  return (
    interaction !== null &&
    interaction !== undefined &&
    typeof interaction === 'object' &&
    'showModal' in interaction &&
    typeof (interaction as { showModal: unknown }).showModal === 'function'
  );
}

// ============================================================================
// Modal Configuration Types
// ============================================================================

export interface TextInputConfig {
  customId: string;
  label: string;
  style?: 'short' | 'paragraph';
  placeholder?: string;
  value?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
}

export interface ModalConfig {
  customId: string;
  title: string;
  inputs: TextInputConfig[];
}

// ============================================================================
// Generic Modal Builder
// ============================================================================

/**
 * Create a modal from configuration
 */
export function createModal(config: ModalConfig): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(config.customId)
    .setTitle(config.title);

  for (const input of config.inputs) {
    const textInput = new TextInputBuilder()
      .setCustomId(input.customId)
      .setLabel(input.label)
      .setStyle(input.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short);

    if (input.placeholder) textInput.setPlaceholder(input.placeholder);
    // Discord refuses a pop-up whose value is longer than its field
    const value = input.value !== undefined && input.maxLength !== undefined ? input.value.slice(0, input.maxLength) : input.value;
    if (value) textInput.setValue(value);
    if (input.required !== undefined) textInput.setRequired(input.required);
    if (input.minLength !== undefined) textInput.setMinLength(input.minLength);
    if (input.maxLength !== undefined) textInput.setMaxLength(input.maxLength);

    modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(textInput));
  }

  return modal;
}

/**
 * Create a simple single-input modal
 */
export function createSingleInputModal(
  customId: string,
  title: string,
  inputConfig: TextInputConfig
): ModalBuilder {
  return createModal({
    customId,
    title,
    inputs: [inputConfig],
  });
}

// ============================================================================
// Giveaway-Specific Modal Builders
// ============================================================================

/**
 * Create title edit modal
 */
export function createTitleModal(pendingId: string, currentTitle?: string): ModalBuilder {
  return createSingleInputModal(
    buildGwModalId(pendingId, MODAL_TITLE),
    'Set Giveaway Title',
    {
      customId: 'title',
      label: 'Giveaway Title',
      placeholder: 'Enter the giveaway title...',
      value: currentTitle !== 'Untitled Giveaway' ? currentTitle || '' : '',
      required: true,
      maxLength: 100,
    }
  );
}

/**
 * Create duration edit modal
 */
export function createDurationModal(pendingId: string, currentDuration?: string): ModalBuilder {
  return createSingleInputModal(
    buildGwModalId(pendingId, MODAL_DURATION),
    'Set Duration',
    {
      customId: 'duration',
      label: 'Duration (e.g. 1h 30m, 1.5h, 2 days)',
      placeholder: '1h 30m, 1.5h, 2 days, or 90 for minutes',
      value: currentDuration || '',
      required: true,
      maxLength: LIMIT.duration,
    }
  );
}

/**
 * Create winner count modal
 */
export function createWinnersModal(pendingId: string, currentCount?: string): ModalBuilder {
  return createSingleInputModal(
    buildGwModalId(pendingId, MODAL_WINNERS),
    'Set Winner Count',
    {
      customId: 'winners',
      label: 'Number of Winners (1-100)',
      placeholder: '1',
      value: currentCount || '1',
      required: true,
      maxLength: 3,
    }
  );
}

/**
 * Create reaction emoji modal
 */
export function createReactionModal(pendingId: string, currentEmoji?: string): ModalBuilder {
  return createSingleInputModal(
    buildGwModalId(pendingId, MODAL_REACTION),
    'Set Reaction Emoji',
    {
      customId: 'emoji',
      label: 'Emoji (:name: or :name:id)',
      placeholder: '\uD83C\uDF89 or :myEmoji: or myEmoji:123456',
      value: currentEmoji || '',
      required: true,
      maxLength: 50,
    }
  );
}

/**
 * Create max trivia attempts modal
 */
export function createTriviaAttemptsModal(pendingId: string, value: string): ModalBuilder {
  return createSingleInputModal(
    buildGwModalId(pendingId, MODAL_TRIVIA_ATTEMPTS),
    'Set Max Trivia Attempts',
    {
      customId: 'attempts',
      label: 'Max Attempts (0 or empty = unlimited)',
      placeholder: '3',
      value,
      required: false,
      maxLength: LIMIT.attempts,
    }
  );
}

// ============================================================================
// Modal Show Helper
// ============================================================================

/**
 * Show a modal on the interaction
 * @param interaction - Must be an interaction that supports showing modals (button, select menu, etc.)
 * @param modal - The modal to show
 */
export async function showModal(
  interaction: unknown,
  modal: ModalBuilder
): Promise<void> {
  if (!hasShowModal(interaction)) {
    logger.error('Cannot show modal - interaction missing showModal method');
    return;
  }
  await interaction.showModal(modal);
}
