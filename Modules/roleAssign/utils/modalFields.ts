import { PanelContext } from '@bot/types/panelTypes';

export function getModalFieldValue(context: PanelContext, fieldId: string): string {
  const interaction = context.interaction as any;
  if (!interaction?.fields) return '';
  try {
    return interaction.fields.getTextInputValue(fieldId) || '';
  } catch {
    return '';
  }
}

export function getModalSelectValues(context: PanelContext, fieldId: string): string[] {
  const interaction = context.interaction as any;
  if (!interaction?.fields) return [];
  try {
    return interaction.fields.getStringSelectValues(fieldId) || [];
  } catch {
    return [];
  }
}

export function getModalEntityValues(context: PanelContext, fieldId: string): string[] {
  const interaction = context.interaction as any;
  if (!interaction?.fields) return [];
  try {
    const field = interaction.fields.getField(fieldId);
    if (field && 'values' in field) {
      const values = (field as any).values;
      return Array.isArray(values) ? values : values ? [values] : [];
    }
    return [];
  } catch {
    return [];
  }
}
