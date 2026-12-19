import { CHANNEL, GUILD, USER, buttonsOf, context, files } from './fakes';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import sendHistoryPanel, { refreshButton } from '../panels/sendHistory';
import { addMessageRecord } from '../utils/historyManager';

const PANEL_ID = 'bot-chat-history';
const open = () => sendHistoryPanel.callback(context(PANEL_ID)) as Promise<PanelResponse>;

function record(n: number) {
  addMessageRecord(GUILD, {
    messageId: String(500000000000000000n + BigInt(n)), channelId: CHANNEL, guildId: GUILD, content: `Message ${n}`,
    sentBy: USER, sentByTag: 'user', sentAt: 1_700_000_000_000 + n, isReply: n % 2 === 0,
  });
}

beforeEach(() => files.clear());

test('colours: Refresh is grey on the history panel and on the panel shown after Clear All', async () => {
  const refresh = buttonsOf(await open()).find(b => b.id === `panel_${PANEL_ID}_btn_refresh`);
  assert.equal(refresh?.style, ButtonStyle.Secondary);
  record(1);
  assert.equal(buttonsOf(await open()).find(b => b.label === 'Refresh')?.style, ButtonStyle.Secondary);
  assert.equal(refreshButton().toJSON().style, ButtonStyle.Secondary);
});

test('colours: no view of the history panel has more than one blue button', async () => {
  const views: Array<[string, PanelResponse]> = [['empty', await open()]];
  for (let n = 1; n <= 14; n++) record(n);
  views.push(['detailed', await open()]);
  const toggle = buttonsOf(views[1][1]).find(b => b.label === 'Switch View');
  if (toggle) {
    const compact = await sendHistoryPanel.handleButton!(context(PANEL_ID), toggle.id.slice(`panel_${PANEL_ID}_btn_`.length));
    views.push(['compact', compact as PanelResponse]);
  }
  for (const [name, response] of views) {
    const blue = buttonsOf(response).filter(b => b.style === ButtonStyle.Primary);
    assert.ok(blue.length <= 1, `${name} has ${blue.length} blue buttons: ${blue.map(b => b.label).join(', ')}`);
  }
});
