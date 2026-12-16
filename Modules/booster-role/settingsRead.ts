export interface BoosterRoleSettings {
  enabled: boolean;
  roleId: string;
  months: number;
}

/** Reads one setting's stored value for the server in question. */
export type SettingReader = (key: string) => unknown;

export const MONTHS = { min: 0, max: 1200, fallback: 3 } as const;

export function settingsFrom(read: SettingReader): BoosterRoleSettings {
  const enabled = read('enabled') === true;
  const role = read('roleId');
  const months = read('months');
  return {
    enabled,
    roleId: typeof role === 'string' ? role.trim() : '',
    months: typeof months === 'number' && Number.isFinite(months)
      ? Math.min(MONTHS.max, Math.max(MONTHS.min, Math.floor(months)))
      : MONTHS.fallback,
  };
}
