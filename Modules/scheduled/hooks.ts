import { stopScheduler } from './manager/scheduler';

export async function onUnload(): Promise<void> {
  await stopScheduler();
}
