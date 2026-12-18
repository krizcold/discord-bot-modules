import { Client, Guild } from 'discord.js';
import { LIMITS, PendingRoleAssignment, RoleAssignmentEntry } from '../types/roleAssign';
import { Actor } from './actor';
import { EmojiState, resolveEntryEmoji } from './emoji';
import { BUTTON_LABEL_MAX, shownLabel, shownTexts, v2Heading, v2Text } from './messageBuilder';

const DISCORD_TEXT = {
  embedTitle: 256,
  embedDescription: 4096,
  embedFooter: 2048,
  content: 2000,
  componentsText: 4000,
};

export const PROBLEM_TEXT = {
  noRole: 'No role is chosen. Press Edit to pick one.',
  roleGone: 'This role no longer exists. Press Edit to pick another.',
  everyone: '@everyone cannot be handed out.',
  managed: 'This role belongs to a bot or an integration; Discord lets nobody hand it out.',
  aboveBot: 'This role is at or above my highest role. Move my role higher in Server Settings.',
  noBotMember: "Can't confirm that I may hand out this role: I could not read my own roles.",
  aboveYou: 'This role is at or above your highest role, so you cannot hand it out.',
  duplicateRole: 'This role is in the list more than once.',
  noLabelOrEmoji: 'The button needs a label or an emoji.',
  labelTooLong: (length: number) => `The label is too long once its emojis are shown (${length} of ${BUTTON_LABEL_MAX} characters).`,
  noEmoji: 'Reactions need an emoji.',
  duplicateEmoji: 'Another role uses the same emoji.',
  emojiUnknown: (input: string) => `The emoji \`${codeSafe(input)}\` was not understood.`,
  emojiGone: (input: string) => `The custom emoji \`${codeSafe(input)}\` is not one I can see any more.`,
};

export const STATUS_TEXT = {
  noRoles: 'missing Roles',
  noAppearance: 'missing Appearance',
  tooManyInside: (limit: number) => `more than ${limit} roles for one message (pick a format with overflow in Appearance)`,
  tooMany: (count: number) => `${count} roles, the most is ${LIMITS.MAX_ROLES_PER_GROUP}`,
  noGuild: "can't confirm the roles: I do not see this server right now",
  noActor: "can't confirm your rights: I could not find you in this server",
  groupLimit: (max: number) => `this server has ${max} published groups, the most allowed (delete one first)`,
  changedMeanwhile: 'the published message was changed after this draft was made (press Discard changes, then Edit it again)',
  tooLong: (field: string, length: number, max: number) => `the ${field} is too long once its emojis are shown (${length} of ${max} characters)`,
  needAttention: (count: number) => `${count} role${count === 1 ? ' needs' : 's need'} attention`,
  draft: (parts: string[]) => `Draft: ${parts.join(', ')}`,
  readyPublish: 'Ready to publish',
  readySave: 'Ready to save',
};

export function codeSafe(text: string): string {
  return text.replace(/`/g, "'");
}

export interface RoleCheck {
  reasons: string[];
  emoji: EmojiState;
  roleName: string | null;
}

export interface DraftCheck {
  roles: RoleCheck[];
  draftProblems: string[];
  /** The typed texts that are longer than Discord takes once their emojis are resolved. */
  textProblems: string[];
  rolesNeedingAttention: number;
  ready: boolean;
  icon: string;
  summary: string;
  status: string;
}

export interface CheckInput {
  pending: PendingRoleAssignment;
  client: Client;
  guild: Guild | null;
  /** The person looking or pressing; their own rank is checked only for roles that were not published before. */
  actor: Actor;
  publishedRoleIds: Set<string>;
  /** True when the draft changes a group that is still published. */
  editing: boolean;
  /** Set to the limit when a new group could not be published because the server has that many already. */
  groupLimitReached?: number;
  /** True when the group this draft changes was changed after the draft was made from it. */
  stale?: boolean;
}

export function hasValidAppearance(pending: PendingRoleAssignment): boolean {
  if (pending.displayMode === 'text-only') return !!pending.textContent;
  return !!(pending.embedTitle || pending.embedDescription);
}

export function roleLimitPerMessage(pending: PendingRoleAssignment): number {
  return (pending.interactionMode || 'button') === 'button' ? LIMITS.BUTTONS_PER_MESSAGE : LIMITS.REACTIONS_PER_MESSAGE;
}

/** Measures the texts as they would be posted in the draft's display mode, against Discord's limits for that message. */
export function textLengthProblems(pending: PendingRoleAssignment, client: Client, guild: Guild | null): string[] {
  const texts = shownTexts(pending, { client, guild });
  const problems: string[] = [];
  const over = (field: string, text: string | undefined, max: number) => {
    if (text && text.length > max) problems.push(STATUS_TEXT.tooLong(field, text.length, max));
  };
  const mode = pending.displayMode || 'embed-inside';
  if (mode === 'text-only') {
    over('message text', texts.text, DISCORD_TEXT.content);
  } else if (mode === 'embed-outside') {
    over('title', texts.title, DISCORD_TEXT.embedTitle);
    over('description', texts.description, DISCORD_TEXT.embedDescription);
    over('footer', texts.footer, DISCORD_TEXT.embedFooter);
  } else {
    const heading = v2Heading(texts.title);
    if (heading.length > DISCORD_TEXT.componentsText) {
      over('title', heading, DISCORD_TEXT.componentsText);
    } else if (v2Text(texts).length > DISCORD_TEXT.componentsText) {
      over('description', texts.description, DISCORD_TEXT.componentsText - (heading ? heading.length + 1 : 0));
    }
  }
  return problems;
}

function countBy(values: Array<string | undefined>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function roleReasons(entry: RoleAssignmentEntry, input: CheckInput): { reasons: string[]; name: string | null } {
  const { guild, actor, publishedRoleIds } = input;
  if (!entry.roleId) return { reasons: [PROBLEM_TEXT.noRole], name: null };
  if (!guild) return { reasons: [], name: entry.roleName ?? null };
  const role = guild.roles.cache.get(entry.roleId);
  if (!role) return { reasons: [PROBLEM_TEXT.roleGone], name: entry.roleName ?? null };
  if (role.id === guild.id) return { reasons: [PROBLEM_TEXT.everyone], name: role.name };
  if (role.managed) return { reasons: [PROBLEM_TEXT.managed], name: role.name };
  const reasons: string[] = [];
  const me = guild.members.me;
  if (!me) reasons.push(PROBLEM_TEXT.noBotMember);
  else if (role.position >= me.roles.highest.position) reasons.push(PROBLEM_TEXT.aboveBot);
  if (actor.kind === 'member' && !publishedRoleIds.has(entry.roleId) && role.position >= actor.highest) {
    reasons.push(PROBLEM_TEXT.aboveYou);
  }
  return { reasons, name: role.name };
}

/** Every problem of the draft, worked out from what is stored and from the server as it is now. */
export function checkDraft(input: CheckInput): DraftCheck {
  const { pending, client, guild } = input;
  const roles = pending.roles || [];
  const reactionMode = (pending.interactionMode || 'button') === 'reaction';
  const emojis = roles.map(entry => resolveEntryEmoji(entry, client, guild));
  const roleCounts = countBy(roles.map(entry => entry.roleId));
  const emojiCounts = countBy(emojis.map(state => (state.kind === 'ok' ? state.identifier : undefined)));

  const checks: RoleCheck[] = roles.map((entry, index) => {
    const { reasons, name } = roleReasons(entry, input);
    const emoji = emojis[index];
    if (entry.roleId && (roleCounts.get(entry.roleId) ?? 0) > 1) reasons.push(PROBLEM_TEXT.duplicateRole);
    if (emoji.kind === 'unknown') reasons.push(PROBLEM_TEXT.emojiUnknown(emoji.input));
    if (emoji.kind === 'gone') reasons.push(PROBLEM_TEXT.emojiGone(emoji.input));
    if (reactionMode) {
      if (emoji.kind === 'none') reasons.push(PROBLEM_TEXT.noEmoji);
      if (emoji.kind === 'ok' && (emojiCounts.get(emoji.identifier) ?? 0) > 1) reasons.push(PROBLEM_TEXT.duplicateEmoji);
    } else if (!entry.label && emoji.kind === 'none') {
      reasons.push(PROBLEM_TEXT.noLabelOrEmoji);
    } else if (entry.label) {
      const length = shownLabel(entry.label, { client, guild }).length;
      if (length > BUTTON_LABEL_MAX) reasons.push(PROBLEM_TEXT.labelTooLong(length));
    }
    return { reasons, emoji, roleName: name };
  });

  const draftProblems: string[] = [];
  if (input.stale) draftProblems.push(STATUS_TEXT.changedMeanwhile);
  if (!guild && roles.length > 0) draftProblems.push(STATUS_TEXT.noGuild);
  if (input.actor.kind === 'unknown') draftProblems.push(STATUS_TEXT.noActor);
  if (!input.editing && input.groupLimitReached !== undefined) draftProblems.push(STATUS_TEXT.groupLimit(input.groupLimitReached));
  if (roles.length === 0) draftProblems.push(STATUS_TEXT.noRoles);
  if (!hasValidAppearance(pending)) draftProblems.push(STATUS_TEXT.noAppearance);
  const textProblems = textLengthProblems(pending, client, guild);
  draftProblems.push(...textProblems);
  if (roles.length > LIMITS.MAX_ROLES_PER_GROUP) draftProblems.push(STATUS_TEXT.tooMany(roles.length));
  const limit = roleLimitPerMessage(pending);
  if ((pending.displayMode || 'embed-inside') === 'embed-inside' && roles.length > limit) {
    draftProblems.push(STATUS_TEXT.tooManyInside(limit));
  }

  const rolesNeedingAttention = checks.filter(check => check.reasons.length > 0).length;
  const parts = [...draftProblems];
  if (rolesNeedingAttention > 0) parts.push(STATUS_TEXT.needAttention(rolesNeedingAttention));
  const ready = parts.length === 0;
  const icon = ready ? '🟡' : '⚠️';
  const summary = ready ? (input.editing ? STATUS_TEXT.readySave : STATUS_TEXT.readyPublish) : STATUS_TEXT.draft(parts);
  return { roles: checks, draftProblems, textProblems, rolesNeedingAttention, ready, icon, summary, status: `${icon} ${summary}` };
}

/** The entries as they are posted: each emoji read again from what was typed. Only called on a draft without problems. */
export function rolesForPosting(pending: PendingRoleAssignment, check: DraftCheck): RoleAssignmentEntry[] {
  return (pending.roles || []).map((entry, index) => {
    const emoji = check.roles[index].emoji;
    const roleName = check.roles[index].roleName ?? entry.roleName;
    if (emoji.kind !== 'ok') return { ...entry, roleName, emoji: undefined, displayEmoji: undefined };
    return { ...entry, roleName, emoji: emoji.identifier, displayEmoji: emoji.display };
  });
}
