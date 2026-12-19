/**
 * Reading the Design panel's forms: what was typed is kept, what can be used is stored.
 */

import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { MessageDesign } from '../types/scheduled';

export type Reading<T> = { ok: true; value: T | undefined } | { ok: false; reason: string };

export interface DesignInput {
  title?: string;
  prefix?: string;
  footer?: string;
  color?: string;
  image?: string;
}

export type CheckedField = 'color' | 'image';

export interface DesignProblem {
  field: CheckedField;
  typed: string;
  reason: string;
}

export const FIELD_NAMES: Record<CheckedField, string> = { color: 'Color', image: 'Image' };

export function readColor(typed: string): Reading<number> {
  const text = typed.trim();
  if (!text) return { ok: true, value: undefined };
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (!hex) return { ok: false, reason: 'a color is a hex code of six digits, such as #FF5733' };
  const digits = hex[1].length === 3 ? hex[1].split('').map(d => d + d).join('') : hex[1];
  return { ok: true, value: parseInt(digits, 16) };
}

export function readImage(typed: string): Reading<string> {
  const text = typed.trim();
  if (!text) return { ok: true, value: undefined };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: 'it is not a web address, which starts with https://' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'the address must start with http:// or https://' };
  }
  return { ok: true, value: text };
}

/** Stores every value that can be used; a colour or an image that cannot is kept as typed and the value in force stays. */
export function applyDesignInput(design: MessageDesign, input: DesignInput): MessageDesign {
  const next: MessageDesign = { ...design };
  const invalid = { ...design.invalid };

  for (const key of ['title', 'prefix', 'footer'] as const) {
    const typed = input[key];
    if (typed !== undefined) next[key] = typed.trim() || undefined;
  }

  if (input.color !== undefined) {
    const reading = readColor(input.color);
    if (reading.ok) {
      next.color = reading.value;
      delete invalid.color;
    } else {
      invalid.color = input.color.trim();
    }
  }

  if (input.image !== undefined) {
    const reading = readImage(input.image);
    if (reading.ok) {
      next.image = reading.value;
      delete invalid.image;
    } else {
      invalid.image = input.image.trim();
    }
  }

  if (invalid.color === undefined && invalid.image === undefined) delete next.invalid;
  else next.invalid = invalid;
  return next;
}

export function designProblems(design: MessageDesign): DesignProblem[] {
  const problems: DesignProblem[] = [];
  const typedColor = design.invalid?.color;
  if (typedColor !== undefined) {
    const reading = readColor(typedColor);
    if (!reading.ok) problems.push({ field: 'color', typed: typedColor, reason: reading.reason });
  }
  const typedImage = design.invalid?.image;
  if (typedImage !== undefined) {
    const reading = readImage(typedImage);
    if (!reading.ok) problems.push({ field: 'image', typed: typedImage, reason: reading.reason });
  }
  return problems;
}

export function formatColor(color: number | undefined): string {
  if (color === undefined) return '';
  return `#${color.toString(16).padStart(6, '0').toUpperCase()}`;
}

/** What the colour field shows when its form opens: the typed text that could not be used, or the colour in force. */
export function colorFieldValue(design: MessageDesign | undefined): string {
  return design?.invalid?.color ?? formatColor(design?.color);
}

export function imageFieldValue(design: MessageDesign | undefined): string {
  return design?.invalid?.image ?? design?.image ?? '';
}

function field(id: string, label: string, style: TextInputStyle, maxLength: number, value: string, placeholder: string): ActionRowBuilder<TextInputBuilder> {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(style)
    .setMaxLength(maxLength)
    .setRequired(false)
    .setPlaceholder(placeholder);
  if (value) input.setValue(value.slice(0, maxLength));
  return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
}

export const EDIT_ALL_LIMITS = { title: 500, prefix: 100, footer: 500, color: 7, image: 500 } as const;

/** One form with every value of the present mode: three in Message mode, five in Embed mode. */
export function buildEditAllModal(customId: string, design: MessageDesign | undefined): ModalBuilder {
  const isEmbed = design?.messageType === 'embed';
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(isEmbed ? 'Edit All: Embed design' : 'Edit All: Message design')
    .addComponents(
      field('title', 'Title (before each message)', TextInputStyle.Paragraph, EDIT_ALL_LIMITS.title, design?.title ?? '', 'Leave empty for no title'),
      field('prefix', 'Prefix (before the text)', TextInputStyle.Short, EDIT_ALL_LIMITS.prefix, design?.prefix ?? '', 'Such as 📢 or "Tip: "; leave empty for none'),
      field('footer', 'Footer (after each message)', TextInputStyle.Paragraph, EDIT_ALL_LIMITS.footer, design?.footer ?? '', 'Leave empty for no footer'),
    );
  if (isEmbed) {
    modal.addComponents(
      field('color', 'Color (hex code)', TextInputStyle.Short, EDIT_ALL_LIMITS.color, colorFieldValue(design), '#FF5733, or empty for the default'),
      field('image', 'Image address', TextInputStyle.Short, EDIT_ALL_LIMITS.image, imageFieldValue(design), 'https://example.com/image.png, or empty for none'),
    );
  }
  return modal;
}
