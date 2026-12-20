import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ApplicationCommandOptionType, ButtonStyle, Client } from 'discord.js';
import type { PanelResponse } from '@bot/types/panelTypes';
import { countV2Components } from '@internal/utils/panel/panelResponseUtils';
import { GUILD, USER, WARNING, addFormOf, buttonsOf, context, editFormOf, editing, files, find, formOf, formSent, json, press, textOf } from './panelFakes';
import { ResponseGroup, ResponseItem } from '../types/responseManager';
import { parsePatterns } from '../utils/patternParser';
import { createGroup, getAllGroups, getGroup } from '../utils/storage';
import { clearPanelState, updatePanelState } from '../utils/pageState';
import {
  ARG_MAPPING_PANEL_ID, BTN, COMMAND_CONFIG_PANEL_ID, COOLDOWN_PANEL_ID, EDITOR_PANEL_ID, KEYWORDS_PANEL_ID, LIST_PANEL_ID, MODAL,
  RESPONSE_CONFIG_PANEL_ID,
} from '../panels/constants';
import editorPanel from '../panels/editor';
import listPanel from '../panels/list';
import cooldownConfigPanel from '../panels/cooldownConfig';
import responseConfigPanel from '../panels/responseConfig';
import keywordsConfigPanel from '../panels/keywordsConfig';
import commandConfigPanel from '../panels/commandConfig';
import argumentMappingPanel from '../panels/argumentMapping';

const MAX_OWN = 36;
const localCommands = require('@internal/utils/getLocalCommands');
localCommands.default = () => [{ name: 'big', messageTriggerSafe: true }];

const options = Array.from({ length: 10 }, (_, i) => ({
  name: `option${i}`, description: 'x'.repeat(100), type: ApplicationCommandOptionType.String, required: false,
}));
const commandClient = {
  guilds: { fetch: async () => ({ commands: { fetch: async () => new Map([['1', { name: 'big', description: 'd'.repeat(100), options }]]) } }) },
  application: null,
} as unknown as Client;

const widest = Array.from({ length: 25 }, (_, i) => ({
  name: `${'o'.repeat(30)}${String(i).padStart(2, '0')}`, description: 'x'.repeat(100), type: ApplicationCommandOptionType.Mentionable, required: true,
}));
const widestClient = {
  guilds: { fetch: async () => ({ commands: { fetch: async () => new Map([['1', { name: 'big', description: 'd'.repeat(100), options: widest }]]) } }) },
  application: null,
} as unknown as Client;

beforeEach(() => {
  files.clear();
  clearPanelState(GUILD, USER);
});

const long = (n: number) => 'w'.repeat(n);
const manyKeywords = parsePatterns(Array.from({ length: 10 }, (_, i) => `keyword number ${i} {v${i}}`).join('\n'));
const keptCooldowns = { group: { charges: 'many', reload: 'soon' }, keyword: { charges: '-1', reload: 'later' } };
const keptSticker: ResponseItem = { value: '', inputValue: long(100), problem: 'ambiguous' };

function fullest(fields: Partial<ResponseGroup>): Partial<ResponseGroup> {
  return {
    name: long(50), enabled: true, matchMode: 'word', keywords: manyKeywords, enabledChannels: ['1', '2', '3', '4', '5'],
    groupCooldown: { charges: 9, reloadSeconds: 90061 }, keywordCooldown: { charges: 9, reloadSeconds: 90061 },
    cooldownTyped: keptCooldowns, chance: 0.0015, chanceTyped: long(40), oncePerMember: true, trackHistory: true, ...fields,
  };
}

const responsesOf = (type: string): ResponseItem[] => type === 'sticker'
  ? [keptSticker, ...Array.from({ length: 19 }, (_, i) => ({ value: `40000000000000000${i}`, displayValue: long(30), inputValue: long(30) }))]
  : Array.from({ length: 20 }, () => ({ value: `{userMention} ${long(480)}`, displayValue: long(60), inputValue: long(100) }));

async function views(): Promise<Array<[string, PanelResponse]>> {
  const shown: Array<[string, PanelResponse]> = [];
  const show = async (name: string, panel: typeof editorPanel, id: string, client?: Client) =>
    shown.push([name, await panel.callback(context(id, null, client)) as PanelResponse]);

  for (const type of ['react', 'reply', 'respond', 'sticker'] as const) {
    files.clear();
    clearPanelState(GUILD, USER);
    updatePanelState(GUILD, USER, { pendingGroup: fullest({ name: '', responseType: type, responses: type === 'sticker' ? [keptSticker] : responsesOf(type) }) });
    await show(`editor, new ${type} group`, editorPanel, EDITOR_PANEL_ID);
    await show(`responses, new ${type} group`, responseConfigPanel, RESPONSE_CONFIG_PANEL_ID);
    await show(`limits, new ${type} group`, cooldownConfigPanel, COOLDOWN_PANEL_ID);
    await show(`keywords, new ${type} group`, keywordsConfigPanel, KEYWORDS_PANEL_ID);

    files.clear();
    clearPanelState(GUILD, USER);
    editing(fullest({ responseType: type, responses: responsesOf(type) }));
    await show(`editor, stored ${type} group`, editorPanel, EDITOR_PANEL_ID);
    await show(`responses, stored ${type} group`, responseConfigPanel, RESPONSE_CONFIG_PANEL_ID);
    await show(`limits, stored ${type} group`, cooldownConfigPanel, COOLDOWN_PANEL_ID);
    shown.push([`delete question, ${type}`, await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.DELETE) as PanelResponse]);
  }

  files.clear();
  clearPanelState(GUILD, USER);
  editing(fullest({ matchMode: 'any', keywords: parsePatterns(Array.from({ length: 40 }, (_, i) => `${long(80)}${i}`).join('\n')) }));
  await show('keywords, Any Message with many keywords', keywordsConfigPanel, KEYWORDS_PANEL_ID);

  files.clear();
  clearPanelState(GUILD, USER);
  editing(fullest({ responseType: 'command', responses: [], commandName: 'big', argumentMapping: Object.fromEntries(options.map(o => [o.name, { source: 'static' as const, value: long(500) }])) }));
  await show('command, a command with ten arguments', commandConfigPanel, COMMAND_CONFIG_PANEL_ID, commandClient);
  await show('arguments, a command with ten arguments', argumentMappingPanel, ARG_MAPPING_PANEL_ID, commandClient);
  await show('editor, stored command group', editorPanel, EDITOR_PANEL_ID);

  files.clear();
  clearPanelState(GUILD, USER);
  const longVariables = parsePatterns(Array.from({ length: 40 }, (_, i) => `k${i} {${long(90)}${i}a} {${long(90)}${i}b}`).join('\n'));
  editing(fullest({ responseType: 'command', responses: [], keywords: longVariables, commandName: 'big', argumentMapping: Object.fromEntries(widest.map(o => [o.name, { source: 'static' as const, value: long(500) }])) }));
  await show('command, 25 arguments and 80 long variables', commandConfigPanel, COMMAND_CONFIG_PANEL_ID, widestClient);

  files.clear();
  clearPanelState(GUILD, USER);
  const { saveGroups } = require('../utils/storage');
  saveGroups(GUILD, { groups: Array.from({ length: 12 }, (_, i) => ({ ...fullest({ name: `${long(48)}${i}`, responseType: 'reply', responses: [] }), id: `grp_${i}` })) });
  await show('list, three pages of groups that overlap', listPanel, LIST_PANEL_ID);
  return shown;
}

test('every panel of Response Manager has at most 36 components of its own at its fullest', async () => {
  const counts: string[] = [];
  for (const [name, response] of await views()) {
    const total = countV2Components(response.components ?? []);
    counts.push(`${name}: ${total}`);
    assert.ok(total <= MAX_OWN, `${name} has ${total} components, ${MAX_OWN} at most`);
    const text = textOf(response).length;
    assert.ok(text <= 4000, `${name} has ${text} characters of text, 4000 at most`);
  }
  const editorNew = counts.find(c => c.startsWith('editor, new react group'));
  assert.equal(editorNew, 'editor, new react group: 36', 'the fullest editor is the new group with the line beside Create');
  console.log(`[Counts] ${counts.join('; ')}`);
});

test('no staff panel has more than one blue button, in the fullest states too', async () => {
  for (const [name, response] of await views()) {
    const blue = buttonsOf(response).filter(b => b.style === ButtonStyle.Primary);
    assert.ok(blue.length <= 1, `${name} has ${blue.length} blue buttons: ${blue.map(b => b.label).join(', ')}`);
  }
});

test('the editor folds cooldowns, chance and once per member into Limits, with one grey Configure button', async () => {
  editing({ matchMode: 'word', keywords: parsePatterns('a, b') });
  const plain = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.match(textOf(plain), /⏱️ \*\*Limits\*\*\n-# None/);
  const configure = find(plain, EDITOR_PANEL_ID, BTN.EDIT_COOLDOWN);
  assert.deepEqual([configure.label, configure.style, configure.emoji], ['Configure', ButtonStyle.Secondary, undefined]);
  assert.ok(!buttonsOf(plain).some(b => b.id === `panel_${EDITOR_PANEL_ID}_btn_${BTN.TOGGLE_ONCE}`), 'Once per Member left the editor');
  assert.ok(!/Cooldown|Once per Member/.test(textOf(plain)));

  editing({
    matchMode: 'word', keywords: parsePatterns('a, b'), groupCooldown: { charges: 3, reloadSeconds: 60 },
    keywordCooldown: { charges: 1, reloadSeconds: 30 }, chance: 0.001, oncePerMember: true,
  });
  assert.match(textOf(await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse),
    /-# Group: 3\/1m \| Keyword: 1\/30s \| Chance: 1 in 1,000 \(0\.1%\) \| Once per member$/m);

  editing({ chance: 0.25, chanceTyped: 'often' });
  const kept = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.match(textOf(kept), /-# Chance: 25% \| ⚠️ a typed value was not used/);
  const warned = find(kept, EDITOR_PANEL_ID, BTN.EDIT_COOLDOWN);
  assert.deepEqual([warned.style, warned.emoji], [ButtonStyle.Secondary, WARNING]);
});

test('the Limits panel holds the cooldowns, the chance and the Once per Member switch, green while on', async () => {
  const stored = editing({ oncePerMember: false });
  const limits = () => cooldownConfigPanel.callback(context(COOLDOWN_PANEL_ID)) as Promise<PanelResponse>;
  const first = await limits();
  assert.match(textOf(first), /^## ⏱️ Limits/);
  assert.match(textOf(first), /\*\*🎲 Chance\*\*\n-# `every time`/);
  for (const action of [BTN.EDIT_GROUP_COOLDOWN, BTN.EDIT_KEYWORD_COOLDOWN, BTN.EDIT_CHANCE, BTN.TOGGLE_ONCE]) find(first, COOLDOWN_PANEL_ID, action);
  assert.equal(find(first, COOLDOWN_PANEL_ID, BTN.EDIT_CHANCE).style, ButtonStyle.Secondary);
  const off = find(first, COOLDOWN_PANEL_ID, BTN.TOGGLE_ONCE);
  assert.deepEqual([off.label, off.style], ['Enable', ButtonStyle.Secondary]);

  await cooldownConfigPanel.handleButton!(context(COOLDOWN_PANEL_ID), BTN.TOGGLE_ONCE);
  assert.equal(getGroup(GUILD, stored.id)!.oncePerMember, true);
  const on = find(await limits(), COOLDOWN_PANEL_ID, BTN.TOGGLE_ONCE);
  assert.deepEqual([on.label, on.style], ['Disable', ButtonStyle.Success]);
  assert.match(textOf(await limits()), /👤 \*\*Once per Member:\*\* Enabled\n-# Each member is answered once in each channel/);
});

test('the chance pop-up opens with the stored chance or the kept text, and keeps what it cannot read', async () => {
  const stored = editing({ chance: 0.001 });
  const opened = press();
  await cooldownConfigPanel.handleButton!(context(COOLDOWN_PANEL_ID, opened.interaction), BTN.EDIT_CHANCE);
  const field = opened.shown[0].components[0];
  assert.equal(opened.shown[0].custom_id, `panel_${COOLDOWN_PANEL_ID}_modal_${formOf(MODAL.CHANCE)}`);
  assert.equal(field.type, 18);
  assert.equal(field.component.value, '1 in 1000');
  assert.equal(field.component.required, false);
  assert.equal(field.component.placeholder, field.description);

  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ chance: 'now and then' })), formOf(MODAL.CHANCE));
  const kept = getGroup(GUILD, stored.id)!;
  assert.deepEqual([kept.chance, kept.chanceTyped], [0.001, 'now and then']);
  const shown = await cooldownConfigPanel.callback(context(COOLDOWN_PANEL_ID)) as PanelResponse;
  assert.match(textOf(shown), /-# ⚠️ Chance "now and then" is not a percentage or "1 in N", so `1 in 1,000 \(0\.1%\)` is in force\. Press Edit to fix it\./);
  const edit = find(shown, COOLDOWN_PANEL_ID, BTN.EDIT_CHANCE);
  assert.deepEqual([edit.style, edit.emoji], [ButtonStyle.Secondary, WARNING]);

  const again = press();
  await cooldownConfigPanel.handleButton!(context(COOLDOWN_PANEL_ID, again.interaction), BTN.EDIT_CHANCE);
  assert.equal(again.shown[0].components[0].component.value, 'now and then');

  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ chance: '25%' })), formOf(MODAL.CHANCE));
  assert.deepEqual([getGroup(GUILD, stored.id)!.chance, getGroup(GUILD, stored.id)!.chanceTyped], [0.25, undefined]);
  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ chance: '' })), formOf(MODAL.CHANCE));
  assert.equal(getGroup(GUILD, stored.id)!.chance, undefined);
  const empty = press();
  await cooldownConfigPanel.handleButton!(context(COOLDOWN_PANEL_ID, empty.interaction), BTN.EDIT_CHANCE);
  assert.equal(empty.shown[0].components[0].component.value, undefined);
});

async function createThroughPanels(start: 'list' | 'none'): Promise<ResponseGroup | undefined> {
  if (start === 'list') await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ chance: '1 in 1000' })), formOf(MODAL.CHANCE));
  await keywordsConfigPanel.handleModal!(context(KEYWORDS_PANEL_ID, formSent({ keywords: 'clanker' })), formOf(MODAL.KEYWORDS));
  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ charges: '2', reload: '1m' })), formOf(MODAL.GROUP_COOLDOWN));
  await cooldownConfigPanel.handleButton!(context(COOLDOWN_PANEL_ID), BTN.TOGGLE_ONCE);
  await responseConfigPanel.handleDropdown!(context(RESPONSE_CONFIG_PANEL_ID), ['sequential'], 'selection_mode');
  await editorPanel.handleDropdown!(context(EDITOR_PANEL_ID), ['contains'], 'match_mode');
  await editorPanel.handleModal!(context(EDITOR_PANEL_ID, formSent({ name: 'Clanker' })), formOf(MODAL.GROUP_NAME));
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  return getAllGroups(GUILD)[0];
}

test('the chance survives creation through every panel that holds a pending group', async () => {
  for (const start of ['list', 'none'] as const) {
    files.clear();
    clearPanelState(GUILD, USER);
    const created = await createThroughPanels(start);
    assert.ok(created, `a group was created, starting from ${start}`);
    assert.equal(created.chance, 0.001);
    assert.equal(created.chanceTyped, undefined);
    assert.equal(created.oncePerMember, true);
    assert.deepEqual(created.groupCooldown, { charges: 2, reloadSeconds: 60 });
    assert.deepEqual(created.keywords.map(k => k.pattern), ['clanker']);
    assert.deepEqual([created.selectionMode, created.matchMode, created.name], ['sequential', 'contains', 'Clanker']);
  }
});

test('a kept chance text keeps a new group from being created and is named beside Create', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleModal!(context(EDITOR_PANEL_ID, formSent({ name: 'Clanker' })), formOf(MODAL.GROUP_NAME));
  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ chance: 'sometimes' })), formOf(MODAL.CHANCE));
  const shown = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.equal(find(shown, EDITOR_PANEL_ID, BTN.SAVE).disabled, true);
  assert.match(textOf(shown), /-# ⚠️ Create is off until the group has a chance in Limits that can be read\./);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 0);

  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ chance: '5%' })), formOf(MODAL.CHANCE));
  const fixed = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.equal(find(fixed, EDITOR_PANEL_ID, BTN.SAVE).disabled, false);
  assert.ok(!/Create is off/.test(textOf(fixed)));
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD)[0].chance, 0.05);
});

test('a kept cooldown text keeps a new group from being created and is named beside Create', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  await editorPanel.handleModal!(context(EDITOR_PANEL_ID, formSent({ name: 'X' })), formOf(MODAL.GROUP_NAME));
  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ charges: 'many', reload: '1m' })), formOf(MODAL.GROUP_COOLDOWN));
  const shown = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.equal(find(shown, EDITOR_PANEL_ID, BTN.SAVE).disabled, true);
  assert.match(textOf(shown), /-# ⚠️ Create is off until the group has a cooldown in Limits that can be read\./);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.equal(getAllGroups(GUILD).length, 0);

  await cooldownConfigPanel.handleModal!(context(COOLDOWN_PANEL_ID, formSent({ charges: '2', reload: '1m' })), formOf(MODAL.GROUP_COOLDOWN));
  const fixed = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.equal(find(fixed, EDITOR_PANEL_ID, BTN.SAVE).disabled, false);
  await editorPanel.handleButton!(context(EDITOR_PANEL_ID), BTN.SAVE);
  assert.deepEqual(getAllGroups(GUILD)[0].groupCooldown, { charges: 2, reloadSeconds: 60 });
});

test('long mappings fit the command panel, which says how many are not shown in full', async () => {
  const mapped = (count: number, value: string) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`option${i}`, { source: 'static' as const, value }]));

  editing({ responseType: 'command', commandName: 'big', argumentMapping: mapped(10, long(500)) });
  const ten = textOf(await commandConfigPanel.callback(context(COMMAND_CONFIG_PANEL_ID, null, commandClient)) as PanelResponse);
  assert.match(ten, /• option0 → "w{97}\.\.\."/);
  assert.match(ten, /-# 10 of 10 mappings are not shown in full here; Map Arguments shows each one\./);

  editing({ responseType: 'command', commandName: 'big', argumentMapping: mapped(25, long(500)) });
  const many = await commandConfigPanel.callback(context(COMMAND_CONFIG_PANEL_ID, null, commandClient)) as PanelResponse;
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const record = node as Record<string, any>;
      if (record.type === 10) texts.push(record.content);
      Object.values(record).forEach(walk);
    }
  };
  walk(json(many));
  const mappings = texts.find(t => t.startsWith('**Current Mappings:**'))!;
  assert.ok(mappings.length <= 2000, `the mappings text has ${mappings.length} characters`);
  assert.ok(texts.join('').length <= 4000, 'the whole panel stays within the text Discord allows in one message');
  assert.match(mappings, /-# 25 of 25 mappings are not shown in full here/);

  editing({ responseType: 'command', commandName: 'big', argumentMapping: { option0: { source: 'static', value: 'short' }, option1: { source: 'variable', value: 'hour' } } });
  const short = textOf(await commandConfigPanel.callback(context(COMMAND_CONFIG_PANEL_ID, null, commandClient)) as PanelResponse);
  assert.match(short, /\*\*Current Mappings:\*\*\n• option0 → "short"\n• option1 → `\{hour\}`/);
  assert.ok(!/not shown in full/.test(short));
});

test('createGroup carries every field of a group', () => {
  const every: Required<Omit<ResponseGroup, 'id'>> = {
    name: 'Every', enabled: false, keywords: parsePatterns('a {x}'), matchMode: 'contains', responseType: 'reply',
    responses: [{ value: 'hi', displayValue: 'hi', inputValue: 'hi' }], selectionMode: 'sequential', enabledChannels: ['1'],
    lastSequenceIndex: 2, commandName: 'big', argumentMapping: { option0: { source: 'variable', value: 'x' } },
    groupCooldown: { charges: 3, reloadSeconds: 60 }, keywordCooldown: { charges: 2, reloadSeconds: 30 },
    cooldownTyped: { group: { charges: 'many', reload: null } }, trackHistory: false, oncePerMember: true,
    chance: 0.25, chanceTyped: 'often',
  };
  const created = createGroup(GUILD, structuredClone(every));
  assert.ok(created);
  const { id, ...rest } = created;
  assert.match(id, /^grp_/);
  assert.deepEqual(rest, every);
  const { id: storedId, ...stored } = getAllGroups(GUILD)[0];
  assert.equal(storedId, id);
  assert.deepEqual(stored, every);
});

test('a new group without a name says why Create is off', async () => {
  await listPanel.handleButton!(context(LIST_PANEL_ID), BTN.NEW);
  const shown = await editorPanel.callback(context(EDITOR_PANEL_ID)) as PanelResponse;
  assert.equal(find(shown, EDITOR_PANEL_ID, BTN.SAVE).disabled, true);
  assert.match(textOf(shown), /Create is off until the group has a name\./);
});

test('a text past the Max Response Length is not added or changed, the panel says so and the pop-up offers it again', async () => {
  const stored = editing({ responseType: 'reply', responses: [{ value: long(9000) }, { value: long(900) }] });
  const typed = `hello ${long(194)}`;
  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: typed })), addFormOf());
  assert.equal(getGroup(GUILD, stored.id)!.responses.length, 2);
  const added = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.match(added, /Nothing was added: the text has 200 characters, and with the 9900 already used it would pass the Max Response Length of 10000\. Press Add to shorten it\./);
  const addAgain = press();
  await responseConfigPanel.handleButton!(context(RESPONSE_CONFIG_PANEL_ID, addAgain.interaction), BTN.ADD_RESPONSE);
  assert.equal(addAgain.shown[0].components[0].components[0].value, typed);

  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: long(1200) })), editFormOf(1));
  assert.equal(getGroup(GUILD, stored.id)!.responses[1].value, long(900));
  const edited = textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse);
  assert.match(edited, /Response 2 was not changed: the new text has 1200 characters, and with the 9000 the other responses use it would pass the Max Response Length of 10000\./);
  assert.ok(!/Nothing was added/.test(edited));
  const editAgain = press();
  await responseConfigPanel.handleButton!(context(RESPONSE_CONFIG_PANEL_ID, editAgain.interaction), `${BTN.EDIT_RESPONSE}_1`);
  assert.equal(editAgain.shown[0].components[0].components[0].value, long(1200));

  await responseConfigPanel.handleModal!(context(RESPONSE_CONFIG_PANEL_ID, formSent({ response: 'fits' })), addFormOf());
  assert.equal(getGroup(GUILD, stored.id)!.responses.length, 3);
  assert.ok(!/was not changed|Nothing was added/.test(textOf(await responseConfigPanel.callback(context(RESPONSE_CONFIG_PANEL_ID)) as PanelResponse)));
});

test('the command panel fits 25 arguments and long keyword variables, and says how many are not shown in full', async () => {
  const keywords = parsePatterns(Array.from({ length: 40 }, (_, i) => `k${i} {${long(90)}${i}}`).join('\n'));
  editing({ responseType: 'command', commandName: 'big', matchMode: 'word', keywords });
  const shown = textOf(await commandConfigPanel.callback(context(COMMAND_CONFIG_PANEL_ID, null, widestClient)) as PanelResponse);
  assert.ok(shown.length <= 4000, `the panel has ${shown.length} characters`);
  assert.match(shown, /-# \d+ of 25 arguments are not shown in full here; Map Arguments shows each one\./);
  assert.match(shown, /-# 40 of 40 variables are not shown in full here\./);
  assert.match(shown, /`\{w{29}\.\.\.\}`/);
});
