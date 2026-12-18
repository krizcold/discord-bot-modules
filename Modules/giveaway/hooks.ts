import { cacheService } from './manager/cache';

export function onUnload(): void {
  cacheService.clearAllTimers();
}
