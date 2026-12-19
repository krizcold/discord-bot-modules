export interface SendProblem {
  reason: string;
  at: number;
}

// Reminder Types

export interface UserReminder {
  id: string;
  guildId: string;
  channelId: string;
  userId: string;
  messageId: string;      // Original bot reply (to delete later)
  message: string;        // User's reminder text
  createdAt: number;      // Unix ms
  triggerAt: number;      // Unix ms
  // The last delivery that failed; the reminder is kept and tried again at the bot's next start
  lastError?: SendProblem;
}

export interface ReminderStorage {
  reminders: UserReminder[];
}

export type EmbedBehavior = 'never' | 'with_perms' | 'always';

// Scheduled Messages Types

export interface ScheduledGroup {
  id: string;
  guildId: string;
  name: string;
  // A draft never sends; enabled holds what it will be once created
  draft?: boolean;
  enabled: boolean;
  channelId: string;
  // The last send that failed for the whole group (channel gone, no access); cleared by a good send
  lastError?: SendProblem;
  // What was typed in a form that cannot be used; the value in force stays in its own field
  invalid?: GroupTyped;

  // Messages
  messages: ScheduledMessage[];
  selectionMode: 'random' | 'sequential';
  randomOldestPercent: number;  // Default 30
  loop: boolean;                // true = loop forever, false = stop after all sent
  currentIndex: number;         // For sequential mode

  // Pin behavior
  autoPin: boolean;
  lastPinnedMessageId?: string;
  lastPinnedChannelId?: string;

  // Design (optional)
  design?: MessageDesign;

  // Schedule
  schedule: ScheduleConfig;
  // A draft's Schedule panel was saved at least once
  scheduleSaved?: boolean;

  // Timestamps
  createdAt: number;
  lastSentAt: number | null;
  nextSendAt: number | null;
}

export interface ScheduledMessage {
  id: string;
  content: string;
  sentCount: number;
  lastSentAt: number | null;
  createdAt: number;

  // Optional per-message image (shown alongside group design image if both exist)
  image?: string;

  // Queue system
  forceNext?: boolean;       // If true, this message is forced to be next (only one at a time)
  queuePosition?: number;    // Queue position (lower = earlier in queue, 0 = not queued)

  // Discord refused this message; it is skipped until its text or image changes
  refused?: SendProblem;

  // What was typed in Edit Message that cannot be used; the text, image or count in force stays
  invalid?: MessageTyped;

  // The person who saved the text had Mention Everyone in the group's channel then; left out means they had not
  mentionRight?: true;
}

export type DesignText = 'title' | 'prefix' | 'footer';

/** Text typed in a group's forms that cannot be used, kept as typed until it is fixed or discarded. */
export interface GroupTyped {
  name?: string;
  time?: string;
  interval?: string;
  dayOfMonth?: string;
  randomPercent?: string;
  // An Add Message that could not be added
  newContent?: string;
  newImage?: string;
  // A Bulk Edit list that could not be saved, and the messagesVersion of the list it was typed over
  bulk?: string;
  bulkVersion?: string;
}

export interface MessageTyped {
  content?: string;
  image?: string;
  sentCount?: string;
}

/** One entry of a list that replaces a group's messages (Bulk Edit). */
export interface MessageEntry {
  id?: string;
  content: string;
  // Left out (undefined) keeps a matched message's image; null removes it
  image?: string | null;
  sentCount?: number;
}

export interface ScheduleConfig {
  type: 'hourly' | 'daily' | 'weekly' | 'monthly' | 'custom';

  // Time of day (24h format)
  timeHour: number;
  timeMinute: number;

  // For hourly and custom: the length between sends in ms
  intervalMs?: number;

  // For weekly (0=Sun, 6=Sat)
  weekdays?: number[];

  // For monthly
  dayOfMonth?: number;

  // Schedule bounds
  startDate: number;        // Unix ms
  endDate?: number;         // Unix ms (optional)

  // Timezone
  utcOffset: number;        // Hours from UTC
  minuteModifier: number;   // Additional minutes (for half-hour zones)
}

export type TextFormat = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'code' | 'codeblock' | 'spoiler' | 'quote';

export interface MessageDesign {
  messageType: 'message' | 'embed';
  title?: string;         // Plain text, prepended to message
  footer?: string;        // Plain text, appended to message
  prefix?: string;        // Text/emoji before each message
  formats?: TextFormat[]; // Text formatting to apply

  // Embed-only options
  color?: number;         // Embed color (hex as number)
  image?: string;         // Image URL at bottom of embed

  // What was typed for a colour or an image that cannot be used; the value in force stays above
  invalid?: { color?: string; image?: string };

  // Which texts were saved by someone with Mention Everyone, as on a message
  mentionRight?: { [K in DesignText]?: true };
}

export interface GroupStorage {
  groups: ScheduledGroup[];
}

export type MessagesViewMode = 'detailed' | 'compact';
