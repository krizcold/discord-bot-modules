import type { ModuleContext } from '@bot/types/moduleTypes';
import { startBoosterRole, stopBoosterRole } from './runtime';

export function onReady(context: ModuleContext): void {
  if (context.client.isReady()) startBoosterRole(context.client);
}

export function onUnload(): void {
  stopBoosterRole();
}
