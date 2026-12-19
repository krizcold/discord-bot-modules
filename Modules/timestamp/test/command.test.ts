import { GUILD, USER, buttonsOf, client, componentsOf, context, files, shownOf, textsOf } from './fakes';
import { MAIN, POSTED, PREFS, SETUP, buttonPress, ephemeral, has, idsOf, menusOf, pick, pressMain, pressSetup, routed, slash, storedPrefs } from './helpers';
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import timestampCommand from '../commands/timestamp';
import timestampSetupCommand from '../commands/timestamp-setup';
import { calculateUnixTimestamp, calculateUnixTimestampFromPrefs, determineSmartFormat, formatTimestamp } from '../utils/timeUtils';
import { DEFAULT_USER_PREFS, UserTimestampPrefs } from '../types/timestamp';

const settingsStorage = require('@internal/utils/settings/settingsStorage');
const ZONED: UserTimestampPrefs = { ...DEFAULT_USER_PREFS, setupComplete: true, timezoneMethod: 'utc', utcOffset: -3, minuteModifier: 0 };

async function run(command: typeof timestampCommand, options: Record<string, number | string> = {}, extra: Record<string, unknown> = {}) {
  const { interaction, sent } = slash(options, extra);
  await command.callback!(client, interaction);
  assert.equal(sent.length, 1, 'one answer');
  return sent[0].payload;
}

const isPage = (response: any) => /## Timestamp Setup/.test(textsOf(response)) && has(response, SETUP, 'btn', 'save');
const isMain = (response: any) => /## Timestamp Generator/.test(textsOf(response));
const saveButton = (response: any) => buttonsOf(response).find(b => b.id.startsWith(`panel_${SETUP}_btn_save_`))!;

describe('/timestamp and /timestamp-setup for a person with no time zone', () => {
  beforeEach(() => files.clear());

  test('/timestamp with no value opens the setup page privately and posts nothing', async () => {
    const page = await run(timestampCommand);
    assert.ok(ephemeral(page));
    assert.ok(isPage(page));
    assert.doesNotMatch(textsOf(page), /posts your timestamp/);
    assert.equal(saveButton(page).disabled, true, 'Save is off until a zone is picked');
    assert.match(textsOf(page), /Save is off: pick a city or a UTC offset first/);
    assert.equal(storedPrefs(), undefined);
  });

  test('/timestamp with values opens the same page and says what Save will post', async () => {
    const page = await run(timestampCommand, { hour: 14, minute: 30 });
    assert.ok(ephemeral(page));
    assert.ok(isPage(page));
    assert.match(textsOf(page), /Once you save, the bot posts your timestamp of \*\*14:30\*\*\./);
    assert.equal(storedPrefs(), undefined);
  });

  test('/timestamp-setup opens the page too', async () => {
    const page = await run(timestampSetupCommand, { hour: 9 });
    assert.ok(ephemeral(page));
    assert.ok(isPage(page));
    assert.doesNotMatch(textsOf(page), /posts your timestamp/);
  });

  test('both ways are on the one page, with no Next and no Back', async () => {
    const page = await run(timestampCommand, { hour: 14 });
    for (const menu of ['region', 'utc', 'minute']) assert.ok(has(page, SETUP, 'dropdown', menu), `${menu} menu`);
    assert.ok(!has(page, SETUP, 'dropdown', 'city'), 'no city menu before a region');
    assert.deepEqual(buttonsOf(page).map(b => b.label), ['Save', 'Cancel']);
  });

  test('a region pick draws its cities with the time now in each, and stores nothing', async () => {
    const page = await run(timestampCommand, { hour: 14 });
    const region = await pick(page, 'region', 'Europe');
    const cities = menusOf(region).find(m => m.id.startsWith(`panel_${SETUP}_dropdown_city_`))!;
    assert.ok(cities, 'the city menu is drawn');
    const madrid = cities.options.find(o => o.value === 'Europe/Madrid');
    assert.match(madrid.description, /^\d{2}:\d{2} [ap]m \(UTC[+-]\d+\)$/);
    assert.equal(menusOf(region).find(m => m.id.includes('_region_'))!.options.find(o => o.value === 'Europe').default, true);
    assert.equal(saveButton(region).disabled, true);
    assert.equal(storedPrefs(), undefined);

    const city = await pick(region, 'city', 'Europe/Madrid');
    assert.match(textsOf(city), /\*\*Your Time: \[\[\d{2}:\d{2} [ap]m\]\(https:\/\/time\.is\/\)\]\*\*\n-# `Madrid \(UTC[+-]\d+\)`/);
    assert.equal(saveButton(city).disabled, false);
    assert.doesNotMatch(textsOf(city), /Save is off/);
    assert.equal(storedPrefs(), undefined, 'a pick is not stored before Save');
  });

  test('a UTC offset pick shows the time, and a minute alone does not count as a pick', async () => {
    const page = await run(timestampCommand);
    const minute = await pick(page, 'minute', '30');
    assert.equal(saveButton(minute).disabled, true);
    const utc = await pick(minute, 'utc', '5');
    assert.match(textsOf(utc), /-# `UTC\+5:30`/);
    assert.equal(saveButton(utc).disabled, false);
    assert.equal(storedPrefs(), undefined);
  });

  test('a minute pick after a city keeps the city and Save', async () => {
    const page = await run(timestampCommand, { hour: 14 });
    const city = await pick(await pick(page, 'region', 'Europe'), 'city', 'Europe/Madrid');
    const minute = await pick(city, 'minute', '0');
    assert.match(textsOf(minute), /-# `Madrid \(UTC[+-]\d+\)`/);
    assert.equal(saveButton(minute).disabled, false);
    const done = await pressSetup(minute, 'save');
    assert.equal(storedPrefs().ianaTimezone, 'Europe/Madrid');
    assert.equal(storedPrefs().timezoneMethod, 'region');
    assert.equal(done.sent.filter(s => s.kind === 'followUp').length, 1);
  });

  test('UTC-3 with 30 minutes on the page is UTC-3:30, as the server setting reads it', async () => {
    const page = await run(timestampCommand, { hour: 14 });
    const picked = await pick(await pick(page, 'utc', '-3'), 'minute', '30');
    assert.match(textsOf(picked), /-# `UTC-3:30`/);
    const done = await pressSetup(picked, 'save');
    const posted = done.sent.find(s => s.kind === 'followUp')!.payload.content;
    const expected = formatTimestamp(calculateUnixTimestampFromPrefs({ hour: 14 }, { ...DEFAULT_USER_PREFS, timezoneMethod: 'utc', utcOffset: -3, minuteModifier: 30 }), 't');
    assert.equal(posted, expected);
    const hour = Math.floor(Date.now() / 3600000) * 3600000;
    assert.equal(calculateUnixTimestamp({ hour: 14, minute: 0, second: 0 }, -3, 30, new Date(hour)) % 86400, (14 * 3600 + 3 * 3600 + 30 * 60) % 86400);

    const realSetting = settingsStorage.getModuleSetting;
    settingsStorage.getModuleSetting = () => 'UTC-3:30';
    try {
      files.clear();
      const viaSetting = await run(timestampCommand, { hour: 14 }, { message: { id: '400000000000009100' } });
      assert.ok(viaSetting.content.startsWith(`${expected}\n`), viaSetting.content);
    } finally {
      settingsStorage.getModuleSetting = realSetting;
    }
  });

  test('Save after /timestamp with values posts the timestamp once and stores the zone', async () => {
    const page = await run(timestampCommand, { hour: 14, minute: 30 });
    const utc = await pick(page, 'utc', '2');
    const done = await pressSetup(utc, 'save');
    assert.deepEqual(done.result, { closePanel: true });
    const posts = done.sent.filter(s => s.kind === 'followUp');
    assert.equal(posts.length, 1);
    assert.ok(!ephemeral(posts[0].payload), 'the timestamp is public');
    assert.deepEqual(posts[0].payload, { content: formatTimestamp(calculateUnixTimestamp({ hour: 14, minute: 30 }, 2, 0), 't'), allowedMentions: { parse: [] } });
    assert.equal(storedPrefs().setupComplete, true);
    assert.equal(storedPrefs().utcOffset, 2);
    assert.equal(storedPrefs().timezoneMethod, 'utc');

    const late = await pressSetup(utc, 'save');
    assert.equal(late.sent.filter(s => s.kind === 'followUp').length, 0, 'a second press posts nothing');
    assert.equal(late.result.closePanel, true);
    assert.match(late.result.notification!.message, /already posted/);
  });

  test('Save with a city posts in that zone', async () => {
    const page = await run(timestampCommand, { hour: 9, day: 5, month: 'March', year: 2027 });
    const city = await pick(await pick(page, 'region', 'Europe'), 'city', 'Europe/Madrid');
    const done = await pressSetup(city, 'save');
    const input = { hour: 9, day: 5, month: 3, year: 2027 };
    const expected = formatTimestamp(calculateUnixTimestampFromPrefs(input, { ...DEFAULT_USER_PREFS, timezoneMethod: 'region', ianaTimezone: 'Europe/Madrid' }), 'f');
    assert.equal(done.sent.find(s => s.kind === 'followUp')!.payload.content, expected);
    assert.equal(storedPrefs().ianaTimezone, 'Europe/Madrid');
    assert.equal(storedPrefs().timezoneMethod, 'region');
  });

  test('Save after /timestamp with no value opens the main panel in place of the page', async () => {
    const page = await run(timestampCommand);
    const done = await pressSetup(await pick(page, 'utc', '1'), 'save');
    assert.equal(done.sent.filter(s => s.kind === 'followUp').length, 0, 'nothing is posted');
    assert.ok(isMain(done.result));
    assert.match(textsOf(done.result), /\(UTC\+1\)/);
    assert.equal(storedPrefs().utcOffset, 1);
  });

  test('Save after /timestamp-setup with values opens the main panel with those values', async () => {
    const page = await run(timestampSetupCommand, { hour: 8, minute: 5 });
    const done = await pressSetup(await pick(page, 'utc', '0'), 'save');
    assert.ok(isMain(done.result));
    assert.match(textsOf(done.result), /08:05:00/);
  });

  test('Cancel posts nothing and stores nothing', async () => {
    const page = await run(timestampCommand, { hour: 14 });
    const picked = await pick(page, 'utc', '5');
    const closed = await pressSetup(picked, 'cancel');
    assert.deepEqual(closed.result, { closePanel: true });
    assert.equal(closed.sent.length, 0);
    assert.equal(storedPrefs(), undefined);
    assert.equal(files.get(POSTED), undefined);
  });

  test('two open pages of one person keep their own values and picks', async () => {
    const first = await pick(await run(timestampCommand, { hour: 15 }), 'utc', '2');
    const second = await pick(await run(timestampCommand, { hour: 9 }), 'utc', '-4');

    const one = await pressSetup(first, 'save');
    assert.equal(one.sent.find(s => s.kind === 'followUp')!.payload.content, formatTimestamp(calculateUnixTimestamp({ hour: 15 }, 2, 0), 't'));
    const two = await pressSetup(second, 'save');
    assert.equal(two.sent.find(s => s.kind === 'followUp')!.payload.content, formatTimestamp(calculateUnixTimestamp({ hour: 9 }, -4, 0), 't'));
    assert.equal(storedPrefs().utcOffset, -4, 'the last Save is the stored zone');
  });

  test('a press after the module\'s memory is emptied works from its ids alone', async () => {
    const page = await run(timestampCommand, { hour: 14, minute: 30 });
    const picked = await pick(page, 'utc', '3');
    const loaded = require('../panels/setup').default;
    const moduleDir = path.join(__dirname, '..') + path.sep;
    const testDir = path.join(__dirname) + path.sep;
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(moduleDir) && !key.startsWith(testDir)) delete require.cache[key];
    }
    const freshSetup = require('../panels/setup').default;
    assert.notEqual(freshSetup, loaded, 'the panel module was loaded again');
    const done = await pressSetup(picked, 'save', USER, freshSetup);
    assert.equal(done.sent.find(s => s.kind === 'followUp')!.payload.content, formatTimestamp(calculateUnixTimestamp({ hour: 14, minute: 30 }, 3, 0), 't'));
    assert.equal(storedPrefs().utcOffset, 3);
  });

  test('a post that fails keeps the zone, leaves the page unposted and says so', async () => {
    const page = await pick(await run(timestampCommand, { hour: 10 }), 'utc', '1');
    const at = buttonPress();
    at.interaction.followUp = async () => { throw new Error('refused'); };
    const setupPanel = require('../panels/setup').default;
    const result = await setupPanel.handleButton(context(SETUP, at.interaction), routed(page, SETUP, 'btn', 'save'));
    assert.ok(isMain(result));
    assert.match(result.notification.message, /could not be posted/);
    assert.deepEqual(files.get(POSTED), {}, 'the page may post again');
    assert.equal(storedPrefs().utcOffset, 1);
  });
});

describe('/timestamp for a person with a time zone', () => {
  beforeEach(() => {
    files.clear();
    files.set(PREFS, { [USER]: ZONED });
  });

  test('with values it posts the timestamp message', async () => {
    const cases: Array<Record<string, number | string>> = [{ hour: 14, minute: 30, second: 15 }, { hour: 8, day: 1, month: 'January', year: 2030 }];
    for (const options of cases) {
      const payload = await run(timestampCommand, options);
      const input: any = { ...options };
      if (typeof input.month === 'string') input.month = 1;
      assert.ok(!ephemeral(payload));
      assert.deepEqual(payload, { content: formatTimestamp(calculateUnixTimestampFromPrefs(input, ZONED), determineSmartFormat(input)), allowedMentions: { parse: [] } });
    }
  });

  test('with no value it opens the main panel privately', async () => {
    const panel = await run(timestampCommand);
    assert.ok(ephemeral(panel));
    assert.ok(isMain(panel));
    assert.match(textsOf(panel), /UTC-3/);
  });

  test('/timestamp-setup opens the main panel with its values', async () => {
    const panel = await run(timestampSetupCommand, { hour: 7, minute: 45 });
    assert.ok(ephemeral(panel));
    assert.ok(isMain(panel));
    assert.match(textsOf(panel), /07:45:00/);
  });

  test('the main panel\'s zone button opens the page with the stored zone, and Back returns to the same panel', async () => {
    const panel = await run(timestampCommand);
    const relative = (await pressMain(panel, 'relative')).result;
    const page = (await pressMain(relative, 'settings')).result;
    assert.ok(isPage(page));
    assert.equal(menusOf(page).find(m => m.id.includes('_utc_'))!.options.find(o => o.value === '-3').default, true);
    assert.equal(saveButton(page).disabled, false);
    assert.deepEqual(buttonsOf(page).map(b => b.label), ['Save', 'Back']);

    const back = await pressSetup(page, 'back');
    assert.ok(isMain(back.result));
    const withoutClock = (shown: string) => shown.replace(/\d{1,2}:\d{2}:\d{2} [ap]m/g, 'now').replace(/time\.is\/\w+/g, 'time.is/now');
    assert.equal(withoutClock(textsOf(back.result)), withoutClock(textsOf(relative)), 'the panel comes back as it was');
    assert.equal(buttonsOf(back.result).find(b => b.label === 'Relative: ON')!.label, 'Relative: ON');
  });

  test('Save on the page opened from the main panel stores the new zone and returns to the main panel', async () => {
    const panel = await run(timestampCommand);
    const page = (await pressMain(panel, 'settings')).result;
    const city = await pick(await pick(page, 'region', 'Asia'), 'city', 'Asia/Tokyo');
    assert.equal(storedPrefs().utcOffset, -3, 'nothing stored before Save');
    const done = await pressSetup(city, 'save');
    assert.equal(done.sent.filter(s => s.kind === 'followUp').length, 0);
    assert.ok(isMain(done.result));
    assert.match(textsOf(done.result), /Tokyo \(UTC\+9\)/);
    assert.equal(storedPrefs().ianaTimezone, 'Asia/Tokyo');
  });
});

describe('/timestamp run from a message by Response Manager', () => {
  const realSetting = settingsStorage.getModuleSetting;
  const fromMessage = { message: { id: '400000000000000000' } };

  beforeEach(() => files.clear());
  afterEach(() => { settingsStorage.getModuleSetting = realSetting; });

  test('with values and no zone it posts the time read in UTC with a warning line, pinging nobody', async () => {
    const payload = await run(timestampCommand, { hour: 14, minute: 30 }, fromMessage);
    assert.equal(payload.content, `${formatTimestamp(calculateUnixTimestamp({ hour: 14, minute: 30 }, 0, 0), 't')}\n-# ⚠️ Read in UTC, as you have no time zone set. Set yours with \`/timestamp\`.`);
    assert.deepEqual(payload.allowedMentions, { parse: [], repliedUser: false });
    assert.equal(storedPrefs(), undefined);
    assert.ok(!idsOf(payload).length, 'no button');
  });

  test('the server\'s default zone from the settings is used and named', async () => {
    const asked: unknown[] = [];
    settingsStorage.getModuleSetting = (module: string, key: string, guildId: string) => { asked.push([module, key, guildId]); return 'Europe/Madrid'; };
    const madrid = await run(timestampCommand, { hour: 14, minute: 30 }, fromMessage);
    assert.deepEqual(asked, [['timestamp', 'defaultTimezone', GUILD]]);
    const prefs = { ...DEFAULT_USER_PREFS, timezoneMethod: 'region' as const, ianaTimezone: 'Europe/Madrid' };
    assert.match(madrid.content, new RegExp(`^${formatTimestamp(calculateUnixTimestampFromPrefs({ hour: 14, minute: 30 }, prefs), 't')}\\n-# ⚠️ Read in Madrid \\(UTC\\+\\d\\),`));

    settingsStorage.getModuleSetting = () => 'UTC-3:30';
    const offset = await run(timestampCommand, { hour: 14 }, fromMessage);
    assert.ok(offset.content.startsWith(`${formatTimestamp(calculateUnixTimestamp({ hour: 14 }, -3, -30), 't')}\n-# ⚠️ Read in UTC-3:30,`), offset.content);
  });

  test('a setting the bot cannot read counts as UTC', async () => {
    for (const value of ['Mars/Olympus', 'UTC+15', 42, null, 'UTC+2:10']) {
      settingsStorage.getModuleSetting = () => value;
      const payload = await run(timestampCommand, { hour: 6 }, fromMessage);
      assert.ok(payload.content.includes('Read in UTC, as'), `${value}: ${payload.content}`);
      assert.ok(payload.content.startsWith(formatTimestamp(calculateUnixTimestamp({ hour: 6 }, 0, 0), 't')));
    }
  });

  test('with no value it posts the timestamp of now', async () => {
    const before = Math.floor(Date.now() / 1000);
    const payload = await run(timestampCommand, {}, fromMessage);
    const match = /^<t:(\d+):t>$/.exec(payload.content);
    assert.ok(match, payload.content);
    assert.ok(Math.abs(Number(match![1]) - before) <= 2);
  });

  test('a person with a zone gets the timestamp in their zone, as before', async () => {
    files.set(PREFS, { [USER]: ZONED });
    const payload = await run(timestampCommand, { hour: 14 }, fromMessage);
    assert.equal(payload.content, formatTimestamp(calculateUnixTimestampFromPrefs({ hour: 14 }, ZONED), 't'));
    const now = await run(timestampCommand, {}, fromMessage);
    assert.match(now.content, /^<t:\d+:t>$/, 'no panel on the message path');
  });
});

describe('the page and the panel fit Discord', () => {
  beforeEach(() => files.clear());

  test('every state of the page stays inside 36 components with ids under 100', async () => {
    const page = await run(timestampCommand, { hour: 23, minute: 59, second: 59, day: 31, month: 'December', year: 2100 });
    const region = await pick(page, 'region', 'America');
    const city = await pick(region, 'city', 'America/Santo_Domingo');
    const utc = await pick(city, 'utc', '-12');
    const minute = await pick(utc, 'minute', '45');
    for (const response of [page, region, city, utc, minute]) {
      const own = componentsOf(response);
      assert.ok(own <= 36, `${own} components`);
      const { shown, tooLarge } = shownOf(response, SETUP);
      assert.ok(shown <= 40 && !tooLarge, `${shown} shown`);
      for (const id of idsOf(response)) assert.ok(id.length <= 100, `${id} is ${id.length} characters`);
    }
    for (const region of ['Europe', 'Asia', 'Africa', 'Australia', 'Pacific', 'Atlantic']) {
      const drawn = await pick(page, 'region', region);
      assert.ok(componentsOf(drawn) <= 36);
    }
  });

  test('the main panel at its longest values has ids under 100', async () => {
    files.set(PREFS, { [USER]: ZONED });
    const panel = await run(timestampSetupCommand, { hour: 23, minute: 59, second: 59, day: 31, month: 'December', year: 2100 });
    const page = (await pressMain(panel, 'settings')).result;
    for (const response of [panel, page]) {
      for (const id of idsOf(response)) assert.ok(id.length <= 100, `${id} is ${id.length} characters`);
    }
    assert.equal(routed(panel, MAIN, 'btn', 'cancel').startsWith('cancel_'), true);
  });
});
