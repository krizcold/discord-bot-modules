import { Client } from 'discord.js';
import { startBoosterRole } from '../../runtime';

export default async function boosterRoleStart(client: Client): Promise<void> {
  startBoosterRole(client);
}
