import { readJson } from './fakes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { PermissionFlagsBits } from 'discord.js';
import { BULK_EDIT_PANEL_ID, DESIGN_PANEL_ID, EDITOR_PANEL_ID, LIST_PANEL_ID, MESSAGES_PANEL_ID, SCHEDULE_PANEL_ID } from '../panels/constants';

const MODULE = path.resolve(__dirname, '..');

test('the module has the real names: module, panels, commands and data files', () => {
  const moduleJson = readJson(path.join(MODULE, 'module.json'));
  assert.equal(moduleJson.name, 'scheduled');
  assert.equal(moduleJson.displayName, 'Scheduled Messages');
  assert.deepEqual(moduleJson.dataSchema.files.map((f: { id: string }) => f.id), ['reminders.json', 'groups.json']);
  assert.equal(readJson(path.join(MODULE, 'settingsSchema.json')).id, 'scheduled-settings');

  assert.deepEqual(
    [LIST_PANEL_ID, EDITOR_PANEL_ID, MESSAGES_PANEL_ID, SCHEDULE_PANEL_ID, BULK_EDIT_PANEL_ID, DESIGN_PANEL_ID],
    ['scheduled_list', 'scheduled_editor', 'scheduled_messages_list', 'scheduled_schedule', 'scheduled_bulk', 'scheduled_design'],
  );

  const panels = require('../commands/scheduled-messages');
  assert.equal(panels.name, 'scheduled-messages');
  assert.deepEqual(panels.permissionsRequired, [PermissionFlagsBits.ManageMessages]);

  const reminder = require('../commands/reminder');
  assert.equal(reminder.name, 'reminder');
  assert.deepEqual(reminder.options.map((o: { name: string }) => o.name), ['message', 'hours', 'minutes']);
});
