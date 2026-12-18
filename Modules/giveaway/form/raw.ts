import { APIModalInteractionResponseCallbackData, ComponentType, JSONEncodable, TextInputStyle } from 'discord.js';

export const RADIO_GROUP = 21;
export const CHECKBOX = 23;
export const LABEL_LIMIT = 45;
export const DESCRIPTION_LIMIT = 100;
export const PLACEHOLDER_LIMIT = 100;
export const TITLE_LIMIT = 45;
const OPTION_LIMIT = 100;
const RADIO_OPTIONS_LIMIT = 10;

export type FormModal = JSONEncodable<APIModalInteractionResponseCallbackData>;

export interface TextSpec {
  kind: 'text';
  id: string;
  label: string;
  webLabel: string;
  description?: string;
  placeholder?: string;
  value: string;
  required: boolean;
  maxLength: number;
  paragraph?: boolean;
}

export interface ChoiceSpec {
  kind: 'choice';
  id: string;
  label: string;
  options: Array<{ value: string; label: string; description: string }>;
  value: string;
}

export interface CheckSpec {
  kind: 'check';
  id: string;
  label: string;
  description: string;
  value: boolean;
}

export type FieldSpec = TextSpec | ChoiceSpec | CheckSpec;

const cut = (text: string, limit: number) => (text.length > limit ? text.slice(0, limit) : text);

function textInput(spec: TextSpec, label?: string) {
  const input: Record<string, unknown> = {
    type: ComponentType.TextInput,
    custom_id: spec.id,
    style: spec.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short,
    required: spec.required,
    max_length: spec.maxLength,
  };
  if (label !== undefined) input.label = cut(label, LABEL_LIMIT);
  if (spec.placeholder) input.placeholder = cut(spec.placeholder, PLACEHOLDER_LIMIT);
  const value = cut(spec.value, spec.maxLength);
  if (value !== '') input.value = value;
  return input;
}

function choiceOptions(spec: ChoiceSpec) {
  return spec.options.slice(0, RADIO_OPTIONS_LIMIT).map(option => ({
    value: cut(option.value, OPTION_LIMIT),
    label: cut(option.label, OPTION_LIMIT),
    description: cut(option.description, OPTION_LIMIT),
    default: option.value === spec.value,
  }));
}

/** One field as Discord draws it: every field in a Label, the choice as a radio group (type 21) and the tick as a checkbox (type 23). */
function discordField(spec: FieldSpec): object {
  const label = cut(spec.label, LABEL_LIMIT);
  if (spec.kind === 'text') {
    const json: Record<string, unknown> = { type: ComponentType.Label, label, component: textInput(spec) };
    if (spec.description) json.description = cut(spec.description, DESCRIPTION_LIMIT);
    return json;
  }
  if (spec.kind === 'choice') {
    return { type: ComponentType.Label, label, component: { type: RADIO_GROUP, custom_id: spec.id, required: true, options: choiceOptions(spec) } };
  }
  return { type: ComponentType.Label, label, description: cut(spec.description, DESCRIPTION_LIMIT), component: { type: CHECKBOX, custom_id: spec.id, default: spec.value } };
}

/** One field as the web UI draws it: a text field with its label on the field, the choice as a text menu, no checkbox. */
function webField(spec: FieldSpec): object | null {
  if (spec.kind === 'text') return { type: ComponentType.ActionRow, components: [textInput(spec, spec.webLabel)] };
  if (spec.kind === 'choice') {
    return {
      type: ComponentType.Label,
      label: cut(spec.label, LABEL_LIMIT),
      component: { type: ComponentType.StringSelect, custom_id: spec.id, placeholder: cut(spec.label, PLACEHOLDER_LIMIT), min_values: 1, max_values: 1, options: choiceOptions(spec) },
    };
  }
  return null;
}

/** A pop-up as raw JSON: discord.js 14.25 has no builder for radio groups and checkboxes. */
export function formModal(customId: string, title: string, specs: FieldSpec[], web: boolean): FormModal {
  const components = specs.map(spec => (web ? webField(spec) : discordField(spec))).filter((part): part is object => part !== null);
  const data = { custom_id: customId, title: cut(title, TITLE_LIMIT), components };
  return { toJSON: () => data as unknown as APIModalInteractionResponseCallbackData };
}

type ModalFields = { getField?(customId: string): unknown; getTextInputValue?(customId: string): unknown; getStringSelectValues?(customId: string): unknown };

function fieldOf(fields: ModalFields, customId: string): { type?: unknown; value?: unknown } | null {
  try {
    const field = fields.getField?.(customId);
    return field && typeof field === 'object' ? field as { type?: unknown; value?: unknown } : null;
  } catch {
    return null;
  }
}

/** A text field's value; null when the form has no such field. */
export function readText(fields: ModalFields, customId: string): string | null {
  try {
    const value = fields.getTextInputValue?.(customId);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** The radio group's value on Discord, or the text menu's pick in the web UI; null when nothing came. */
export function readChoice(fields: ModalFields, customId: string): string | null {
  const field = fieldOf(fields, customId);
  if (field?.type === RADIO_GROUP) return typeof field.value === 'string' && field.value !== '' ? field.value : null;
  try {
    const values = fields.getStringSelectValues?.(customId);
    return Array.isArray(values) && typeof values[0] === 'string' && values[0] !== '' ? values[0] : null;
  } catch {
    return null;
  }
}

/** Whether the checkbox was ticked; null when the form has no checkbox of that id. */
export function readCheck(fields: ModalFields, customId: string): boolean | null {
  const field = fieldOf(fields, customId);
  return field?.type === CHECKBOX && typeof field.value === 'boolean' ? field.value : null;
}
