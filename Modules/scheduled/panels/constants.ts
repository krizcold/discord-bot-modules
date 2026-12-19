/**
 * Scheduled Messages Panel Constants
 */

import type { PermissionResolvable } from 'discord.js';

// Panel IDs
export const LIST_PANEL_ID = 'scheduled_list';
export const EDITOR_PANEL_ID = 'scheduled_editor';
export const MESSAGES_PANEL_ID = 'scheduled_messages_list';
export const SCHEDULE_PANEL_ID = 'scheduled_schedule';
export const BULK_EDIT_PANEL_ID = 'scheduled_bulk';
export const DESIGN_PANEL_ID = 'scheduled_design';

// What every panel of the module asks of the person, as the command does
export const PANEL_PERMISSIONS: PermissionResolvable[] = ['ManageMessages'];

// Actions of buttons, menus and forms; the ids carry their arguments after them (see ids.ts)
export const BTN = {
  // List panel
  PAGE: 'page',
  NEW: 'new',
  OPEN: 'open',
  BULK_ALL: 'bulk_all',
  BULK_SELECT: 'bulksel',

  // Editor panel
  TOGGLE: 'toggle',
  TOGGLE_PIN: 'toggle_pin',
  EDIT_NAME: 'edit_name',
  EDIT_SCHEDULE: 'edit_schedule',
  EDIT_MESSAGES: 'edit_messages',
  EDIT_DESIGN: 'edit_design',
  CHANNEL_PAGE: 'channel_page',
  SEND_NOW: 'send_now',
  DELETE: 'delete',
  CONFIRM_DELETE: 'confirm_delete',
  CANCEL_DELETE: 'cancel_delete',
  BACK: 'back',
  CREATE: 'create',

  // Messages panel
  MSG_PAGE: 'msg_page',
  ADD_MSG: 'add_msg',
  EDIT_MSG: 'edit_msg',
  DISCARD_NEW: 'discard_new',
  BULK_EDIT: 'bulk_edit',
  TOGGLE_VIEW: 'toggle_view',
  RESET_COUNTERS: 'reset_counters',
  CONFIRM_RESET: 'confirm_reset',
  CANCEL_RESET: 'cancel_reset',

  // Design panel
  TYPE_MESSAGE: 'type_message',
  TYPE_EMBED: 'type_embed',
  EDIT_ALL: 'edit_all',
  EDIT_TITLE: 'edit_title',
  EDIT_PREFIX: 'edit_prefix',
  EDIT_FOOTER: 'edit_footer',
  EDIT_COLOR: 'edit_color',
  EDIT_IMAGE: 'edit_image',

  // Schedule panel
  EDIT_TIME: 'edit_time',
  TOGGLE_ONCE: 'toggle_once',
  EDIT_INTERVAL: 'edit_interval',
  EDIT_DAY_OF_MONTH: 'edit_day_of_month',
  EDIT_RANDOM_PERCENT: 'edit_random_percent',

  // Bulk edit panel
  BULK_FORM: 'bulk_form',
  BULK_UPLOAD: 'bulk_upload',
  BULK_DOWNLOAD: 'bulk_download',
  BULK_DISCARD: 'bulk_discard',
} as const;

// Dropdown IDs
export const DROPDOWN = {
  FREQ_TYPE: 'freq_type',
  WEEKDAYS: 'weekdays',
  SELECTION_MODE: 'selection_mode',
  CHANNEL_SELECT: 'channel_select',
  CHANNEL_MENU: 'channel_menu',
  TEXT_FORMAT: 'text_format',
} as const;

// Modal IDs
export const MODAL = {
  GROUP_NAME: 'group_name',
  ADD_MESSAGE: 'add_message',
  EDIT_MESSAGE: 'edit_message',
  EDIT_TIME: 'edit_time',
  EDIT_INTERVAL: 'edit_interval',
  EDIT_DAY_OF_MONTH: 'edit_day_of_month',
  EDIT_RANDOM_PERCENT: 'edit_random_percent',
  BULK_JSON: 'bulk_json',
  BULK_FILE: 'bulk_file',
  SEND_NOW: 'send_now',
  EDIT_TITLE: 'edit_title',
  EDIT_FOOTER: 'edit_footer',
  EDIT_PREFIX: 'edit_prefix',
  EDIT_COLOR: 'edit_color',
  EDIT_IMAGE: 'edit_image',
  EDIT_ALL: 'edit_all',
} as const;

// Pagination
export const GROUPS_PER_PAGE = 6;
export const MESSAGES_PER_PAGE = 5;
export const COMPACT_MESSAGES_PER_PAGE = 10;
export const CHANNELS_PER_PAGE = 25;

// Schedule type labels
export const SCHEDULE_TYPE_LABELS: Record<string, string> = {
  hourly: 'Every X hours',
  daily: 'Every day',
  weekly: 'Weekly',
  monthly: 'Monthly',
  custom: 'Custom interval',
};

// Weekday labels (full names)
export const WEEKDAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Status icons
export const STATUS_ICONS = {
  TITLE: '⏰',
  ACTIVE: '⏰',
  RUNNING: '🟢',
  DRAFT: '📝',
  PAUSED: '⏸️',
  ERROR: '❗',
  COMPLETE: '✅',
  PIN: '📌',
  WARNING: '⚠️',
  INFO: 'ℹ️',
  NEXT: '→',
  SENT: '✓',
  NEVER: '·',
  MESSAGES: '💬',
  SCHEDULE: '📅',
  DESIGN: '🎨',
  BULK: '🗂️',
} as const;

export const DOT = '·';
