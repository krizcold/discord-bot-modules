import { USER, client, context, files, keyOf } from './fakes';
import { MAIN, pressMain } from './helpers';
import { describe, test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import timestampCommand from '../commands/timestamp';
import mainPanel from '../panels/main';
import { decodeMain } from '../utils/panelIds';
import { calculateUnixTimestamp, calculateUnixTimestampFromPrefs } from '../utils/timeUtils';
import { calculateUnixTimestampFromIANA } from '../utils/timezoneUtils';
import { DEFAULT_USER_PREFS, UserTimestampPrefs } from '../types/timestamp';

const PREFS = keyOf('userPrefs.json', 'global', 'timestamp');
const MACHINE_ZONES = ['Etc/UTC', 'Asia/Tokyo', 'America/Los_Angeles'];
const ORIGINAL_TZ = process.env.TZ;

// 2026-12-18 22:10:00 UTC: 2026-12-19 00:10 for a person at UTC+2 or in Athens, still 2026-12-18 on a UTC machine
const LATE = Date.UTC(2026, 11, 18, 22, 10, 0);
// hour:9 alone keeps the person's current minute
const NEXT_DAY_NINE = Date.UTC(2026, 11, 19, 7, 10, 0) / 1000;

const OFFSET_PREFS: UserTimestampPrefs = { ...DEFAULT_USER_PREFS, setupComplete: true, timezoneMethod: 'utc', utcOffset: 2, minuteModifier: 0 };
const REGION_PREFS: UserTimestampPrefs = { ...DEFAULT_USER_PREFS, setupComplete: true, timezoneMethod: 'region', ianaTimezone: 'Europe/Athens' };

function atMoment(ms: number, machineZone: string) {
  process.env.TZ = machineZone;
  mock.timers.enable({ apis: ['Date'], now: ms });
}

function usePrefs(prefs: UserTimestampPrefs) {
  files.set(PREFS, { [USER]: prefs });
}

async function slash(options: Record<string, number> = {}, extra: Record<string, unknown> = {}): Promise<string> {
  const sent: any[] = [];
  const interaction: any = {
    id: '500000000000009001',
    user: { id: USER },
    channelId: '200000000000000001',
    options: {
      getInteger: (name: string) => (typeof options[name] === 'number' ? options[name] : null),
      getString: () => null,
    },
    reply: async (payload: any) => { sent.push(payload); },
    ...extra,
  };
  await timestampCommand.callback!(client, interaction);
  return sent[0].content;
}

function formValues(modal: any): Record<string, string> {
  const values: Record<string, string> = {};
  for (const row of modal.toJSON().components) for (const field of row.components) values[field.custom_id] = field.value;
  return values;
}

describe('the machine zone does not change a timestamp', () => {
  beforeEach(() => {
    files.clear();
  });

  afterEach(() => {
    mock.timers.reset();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  test('the same calculations give the same result on machines in three zones', () => {
    const results = MACHINE_ZONES.map(zone => {
      atMoment(LATE, zone);
      const row = [
        calculateUnixTimestamp({}, 2, 0),
        calculateUnixTimestamp({ hour: 9 }, -3, 0),
        calculateUnixTimestamp({ day: 5, minute: 15 }, 5, 30),
        calculateUnixTimestampFromIANA({}, 'America/Sao_Paulo'),
        calculateUnixTimestampFromIANA({ hour: 9 }, 'Asia/Kolkata'),
        calculateUnixTimestampFromIANA({ month: 7, day: 1, hour: 12 }, 'Europe/Madrid'),
      ];
      mock.timers.reset();
      return row;
    });
    assert.deepEqual(results[1], results[0], 'Tokyo machine');
    assert.deepEqual(results[2], results[0], 'Los Angeles machine');
  });

  test('a named zone reads a summer date with its summer offset', () => {
    atMoment(LATE, 'Asia/Tokyo');
    assert.equal(calculateUnixTimestampFromIANA({ month: 7, day: 1, hour: 12, minute: 0 }, 'Europe/Madrid'), Date.UTC(2026, 6, 1, 10, 0, 0) / 1000);
  });

  for (const machineZone of MACHINE_ZONES) {
    test(`from a message with no option, /timestamp gives the present moment for UTC+2 and for a named zone (machine ${machineZone})`, async () => {
      atMoment(LATE, machineZone);
      const fromMessage = { message: { id: '400000000000009000' } };
      usePrefs(OFFSET_PREFS);
      assert.equal(await slash({}, fromMessage), `<t:${LATE / 1000}:t>`);
      usePrefs(REGION_PREFS);
      assert.equal(await slash({}, fromMessage), `<t:${LATE / 1000}:t>`);
    });

    test(`hour:9 just after the person's midnight lands on the person's day (machine ${machineZone})`, async () => {
      atMoment(LATE, machineZone);
      usePrefs(OFFSET_PREFS);
      assert.equal(await slash({ hour: 9 }), `<t:${NEXT_DAY_NINE}:t>`);
      usePrefs(REGION_PREFS);
      assert.equal(await slash({ hour: 9 }), `<t:${NEXT_DAY_NINE}:t>`);
      assert.equal(calculateUnixTimestampFromPrefs({ hour: 9 }, REGION_PREFS), NEXT_DAY_NINE);
    });
  }

  test('the main panel opens on the person\'s clock and shows their day', async () => {
    atMoment(LATE, 'America/Los_Angeles');
    usePrefs(OFFSET_PREFS);
    const response = await mainPanel.callback(context(MAIN));
    const id = JSON.stringify(response.components!.map((c: any) => c.toJSON())).match(/panel_timestamp_main_btn_print_([^"]+)/)![1];
    const state = decodeMain(id)!;
    assert.equal(state.input.hour, 0);
    assert.equal(state.input.minute, 10);
    assert.equal(calculateUnixTimestampFromPrefs(state.input, OFFSET_PREFS), LATE / 1000);
  });

  test('the Edit Time and Edit Date forms open with the person\'s time and day', async () => {
    atMoment(LATE, 'Etc/UTC');
    usePrefs(REGION_PREFS);
    const panel = await mainPanel.callback(context(MAIN));
    assert.deepEqual(formValues((await pressMain(panel, 'edittime')).result.modal), { hour: '0', minute: '10', second: '0' });
    assert.deepEqual(formValues((await pressMain(panel, 'editdate')).result.modal), { day: '19', month: '12', year: '2026' });
  });
});
