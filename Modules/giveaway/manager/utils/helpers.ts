export function getSessionIdFromCustomId(customId: string, prefix: string): string | null {
  if (customId.startsWith(prefix + '_')) {
    const parts = customId.substring(prefix.length + 1).split('_');
    return parts[0]; // The first part after prefix_ is assumed to be the session/giveaway ID
  }
  return null;
}
