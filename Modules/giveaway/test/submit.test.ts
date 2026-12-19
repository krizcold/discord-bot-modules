import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyForm, readGiveawayDuration, FormInput, FormTools } from '../form/apply';
import { openForm } from '../form/open';
import { isReadyToStart, statusText } from '../form/status';
import { handleEditModalSubmit } from '../handlers/createEdit/editModal';
import { StoredPendingGiveaway } from '../types';
import { GUILD, ID, WEB_USER, check, client, draft, partsOf, radio, resetDrafts, stored, submitted, text, webAdapter } from './fakes';

const tools: FormTools = {
  resolve: value => value.replace(/:wave:/g, '👋'),
  parseEmoji: value => (value === ':party:' ? { ok: true, identifier: '123', display: '<:party:123>' } : { ok: false, why: 'no emoji of that name.' }),
};

async function send(type: string, components: unknown[]) {
  const sent = submitted(`gw_modal_${type}_${ID}`, components);
  await handleEditModalSubmit(client, sent.interaction);
  return sent;
}

const buttonForm = (values: { title?: string; duration?: string; winners?: string; mode?: string | null; prize?: string }) => [
  text('title', values.title ?? 'Nitro'),
  text('duration', values.duration ?? '2h'),
  text('winners', values.winners ?? '1'),
  ...(values.mode === undefined ? [radio('mode', 'button')] : values.mode === null ? [] : [radio('mode', values.mode)]),
  text('prize', values.prize ?? 'A key'),
];

const value = (pending: StoredPendingGiveaway, type: string, index: number) => partsOf(openForm(pending, type, false))[index][3];

test('durations are read by the shared reader: 1.5h, a bare number as minutes, a clock, words; 0 and too long are refused', () => {
  const ms = (typed: string) => {
    const result = readGiveawayDuration(typed);
    return 'ms' in result ? result.ms : result.reason;
  };
  assert.equal(ms('1.5h'), 5_400_000);
  assert.equal(ms('90'), 5_400_000);
  assert.equal(ms('1:30:00'), 5_400_000);
  assert.equal(ms('1:30'), 90_000);
  assert.equal(ms('2 hours and 30 minutes'), 9_000_000);
  assert.equal(ms('1d 12h'), 129_600_000);
  assert.equal(ms('2D'), 172_800_000);
  assert.equal(ms('0'), '**Duration** must be longer than 0.');
  assert.equal(ms('0m'), '**Duration** must be longer than 0.');
  assert.equal(ms('25d'), '**Duration** is longer than 24d 20h 31m 23s, the longest the bot can wait.');
  assert.equal(ms('24d 20h 31m 23s'), 2_147_483_000);
  for (const typed of ['abc', '1h30x', '1h 1h', 'soon']) assert.match(String(ms(typed)), /was not understood/, typed);
  assert.equal(ms('  '), '**Duration** is empty.');
});

test('discord.js reads the button-mode Edit All (labels, a radio group) and the draft takes every field; the panel is redrawn', async () => {
  resetDrafts({});
  const sent = await send('setup', buttonForm({ title: 'Nitro :wave:', duration: '1.5h', winners: '1', mode: 'trivia', prize: 'Code :wave:\nsecond line' }));
  const after = stored()!;
  assert.deepEqual(
    { title: after.title, durationMs: after.durationMs, winners: after.winnerCount, mode: after.entryMode, prizes: after.prizes, refused: after.refused },
    { title: 'Nitro :wave:', durationMs: 5_400_000, winners: 1, mode: 'trivia', prizes: ['Code 👋', 'second line'], refused: undefined },
  );
  assert.equal(sent.edits.length, 1);
  assert.equal(sent.replies.length, 0);
  assert.match(JSON.stringify(sent.edits[0]), /Draft: missing Q&A\\nℹ️ 1 prize more than winners: it stays unclaimed/);
  assert.deepEqual(partsOf(openForm(after, 'setup', false)).map(part => part[2]), ['title', 'settings', 'mode', 'qa', 'prize']);
});

test('the reaction-mode Edit All takes duration, winners and the emoji through discord.js', async () => {
  resetDrafts({ entryMode: 'reaction' });
  await send('setup', [text('title', 'React'), text('settings', 'winners: 2\nDURATION: 2 days'), radio('mode', 'reaction'), text('emoji', '🎉'), text('prize', 'A\nB')]);
  const after = stored()!;
  assert.deepEqual([after.title, after.durationMs, after.winnerCount, after.reactionDisplayEmoji, after.prizes, after.refused], ['React', 172_800_000, 2, '🎉', ['A', 'B'], undefined]);
});

test('the quiz Edit All takes duration, winners, attempts and the question and answer; the competition choices set the live standings', async () => {
  resetDrafts({ entryMode: 'trivia' });
  await send('setup', [text('title', 'Quiz'), text('settings', 'Duration: 1:30:00\nWinners: 3\nAttempts: 2'), radio('mode', 'competition_quiet'), text('qa', 'What is\nthe capital?\n\nParis\n\n'), text('prize', 'A\nB\nC')]);
  const after = stored()!;
  assert.deepEqual(
    [after.durationMs, after.winnerCount, after.maxTriviaAttempts, after.entryMode, after.liveLeaderboard, after.triviaQuestion, after.triviaAnswer, after.refused],
    [5_400_000, 3, 2, 'competition', false, 'What is\nthe capital?', 'Paris', undefined],
  );
  await send('setup', [text('title', 'Quiz'), text('settings', 'Attempts: unlimited'), radio('mode', 'competition'), text('qa', ''), text('prize', '')]);
  assert.deepEqual([stored()!.maxTriviaAttempts, stored()!.liveLeaderboard, stored()!.triviaAnswer, stored()!.winnerCount, stored()!.prizes], [-1, true, 'Paris', 3, ['A', 'B', 'C']]);
});

test('the Q&A form takes question, answer, attempts and the leaderboard checkbox', async () => {
  resetDrafts({ entryMode: 'competition' });
  await send('trivia_qa', [text('question', 'Capital?'), text('answer', 'Paris'), text('attempts', '3'), check('leaderboard', false)]);
  const after = stored()!;
  assert.deepEqual([after.triviaQuestion, after.triviaAnswer, after.maxTriviaAttempts, after.liveLeaderboard], ['Capital?', 'Paris', 3, false]);
});

test('the shared fields refuse what they cannot read, keep what was typed, and take the rest', () => {
  const quiz = draft({ entryMode: 'trivia', winnerCount: 2, durationMs: 3_600_000 });
  const apply = (input: Partial<FormInput>, pending = quiz) => applyForm(pending, { web: false, ...input }, tools);
  const reasons = (updates: Partial<StoredPendingGiveaway>) => Object.values(updates.refused ?? {}).map(entry => entry!.reason);

  const unknown = apply({ settings: 'Duration: 3h\nColour: red\nWinners: 4\nnonsense' });
  assert.deepEqual([unknown.durationMs, unknown.winnerCount], [10_800_000, 4]);
  assert.deepEqual(reasons(unknown), ['"Colour", "nonsense" are not one of **Duration**, **Winners**, **Attempts**: write one per line as Name: value.']);
  assert.equal(unknown.refused!.settings!.typed, 'Colour: red\nnonsense');
  assert.equal(value({ ...quiz, ...unknown }, 'setup', 1), 'Duration: 3h\nWinners: 4\nAttempts: unlimited\nColour: red\nnonsense');

  const reaction = apply({ settings: 'Attempts: 3' }, draft({ entryMode: 'reaction' }));
  assert.deepEqual(reasons(reaction), ['"Attempts" is not one of **Duration**, **Winners**: write one per line as Name: value.']);

  const wrong = apply({ settings: 'Duration: 1.5x\nWinners: 0\nAttempts: lots' });
  assert.deepEqual(reasons(wrong), [
    '**Duration** was not understood: write it like 1h 30m, 1.5h, 2 days, or 90 for minutes.',
    '**Winners** must be a whole number from 1 to 100.',
    '**Attempts** must be a whole number, or empty, 0 or unlimited for no limit.',
  ]);
  assert.equal(value({ ...quiz, ...wrong }, 'setup', 1), 'Duration: 1.5x\nWinners: 0\nAttempts: lots');

  const blank = apply({ settings: 'Duration:\n\nWinners:   ' });
  assert.deepEqual([blank.durationMs, blank.winnerCount, blank.refused], [undefined, undefined, undefined]);
  assert.equal(apply({ settings: 'attempts: 0' }).maxTriviaAttempts, -1);

  for (const typed of ['Only one line', '\n\nParis\n']) {
    const refused = apply({ qa: typed });
    assert.deepEqual(reasons(refused), ['**Question and answer** needs the question, then the answer on the last line.'], typed);
    assert.equal(refused.triviaQuestion, undefined);
    assert.equal(value({ ...quiz, ...refused }, 'setup', 3), typed.slice(0, 1000));
  }
  assert.deepEqual(reasons(apply({ qa: `${'q'.repeat(501)}\nParis` })), ['The **question** is longer than 500 characters.']);
  assert.deepEqual(reasons(apply({ qa: `Capital?\n${'a'.repeat(101)}` })), ['The **answer** on the last line is longer than 100 characters.']);
  const fixed = apply({ qa: 'Capital?\nParis' }, { ...quiz, refused: { qa: { typed: 'x', reason: 'r' }, answer: { typed: '', reason: 'r' } } });
  assert.deepEqual([fixed.triviaQuestion, fixed.triviaAnswer, fixed.refused], ['Capital?', 'Paris', undefined]);
});

test('each refusal of each single field, through the rules the forms share', () => {
  const refusal = (input: Partial<FormInput>, pending = draft({ winnerCount: 2 })) => {
    const updates = applyForm(pending, { web: false, ...input }, tools);
    return Object.values(updates.refused ?? {}).map(entry => entry!.reason);
  };
  assert.deepEqual(refusal({ title: '   ' }), ['**Title** is empty.']);
  assert.deepEqual(refusal({ title: 'x'.repeat(101) }), ['**Title** is longer than 100 characters.']);
  for (const typed of ['abc', '1h30x', '0m', '', '0', '30d']) assert.equal(refusal({ duration: typed }).length, 1, typed);
  for (const typed of ['1.5h', '90', '1:30:00', '1h 30m']) assert.deepEqual(refusal({ duration: typed }), [], typed);
  for (const typed of ['0', '101', '3x', '-1', '', '2.5']) assert.deepEqual(refusal({ winners: typed }), ['**Winners** must be a whole number from 1 to 100.'], typed);
  assert.deepEqual(refusal({ mode: 'lottery' }), ['**How to enter** needs one of the ways.']);
  assert.deepEqual(refusal({ mode: null }), ['**How to enter** needs one of the ways.']);
  assert.deepEqual(refusal({ mode: null, web: true }), []);
  assert.deepEqual(refusal({ prize: 'a\nb\nc' }), []);
  assert.deepEqual(refusal({ prize: `ok\n${'y'.repeat(1001)}` }), ['**Prize** line 2 is longer than 1000 characters.']);
  assert.deepEqual(refusal({ prize: 'z'.repeat(1001) }, draft()), ['**Prize** is longer than 1000 characters.']);
  assert.deepEqual(refusal({ question: ' ' }), ['**Question** is empty.']);
  assert.deepEqual(refusal({ answer: '' }), ['**Answer** is empty.']);
  assert.deepEqual(refusal({ answer: 'a'.repeat(101) }), ['**Answer** is longer than 100 characters.']);
  assert.deepEqual(refusal({ attempts: 'x' }), ['**Attempts** must be a whole number, or empty, 0 or unlimited for no limit.']);
  assert.deepEqual(refusal({ emoji: 'nope' }), ['**Emoji** was not understood: no emoji of that name.']);
  assert.deepEqual(refusal({ attempts: 'Unlimited', emoji: ':party:', duration: '2h30m', winners: '100', title: 'T' }), []);
});

test('a refused Edit All names every refused field, stores what was understood, and opens again with what was typed', async () => {
  resetDrafts({ title: 'Old', winnerCount: 2 });
  const sent = await send('setup', buttonForm({ title: 'New title', duration: 'soon', winners: '0', mode: null, prize: `a\n${'y'.repeat(1001)}` }));
  const after = stored()!;
  assert.deepEqual([after.title, after.durationMs, after.winnerCount, after.prizes], ['New title', 3_600_000, 2, []]);
  assert.deepEqual(Object.keys(after.refused!), ['duration', 'winners', 'mode', 'prize']);
  const panel = JSON.stringify(sent.edits[0]);
  for (const reason of ['**Duration** was not understood', '**Winners** must be a whole number from 1 to 100.', '**How to enter** needs one of the ways.', '**Prize** line 2 is longer than 1000 characters.']) {
    assert.ok(panel.includes(reason), reason);
  }
  assert.deepEqual(partsOf(openForm(after, 'setup', false)).map(part => part[3]), ['New title', 'soon', '0', 'button', `a\n${'y'.repeat(1001)}`]);
  assert.equal(value(after, 'duration', 0), 'soon');

  await send('setup', buttonForm({ title: 'New title', duration: '90', winners: '3', prize: 'a\nb\nc' }));
  const fixed = stored()!;
  assert.deepEqual([fixed.durationMs, fixed.winnerCount, fixed.prizes, fixed.refused], [5_400_000, 3, ['a', 'b', 'c'], undefined]);
});

test('a single-field form refuses too: the duration form names it and keeps what was typed', async () => {
  resetDrafts({ title: 'Nitro' });
  const sent = await send('duration', [{ type: 1, id: 1, components: [{ type: 4, id: 2, custom_id: 'duration', value: '0' }] }]);
  assert.equal(stored()!.refused?.duration?.typed, '0');
  assert.match(JSON.stringify(sent.edits[0]), /Duration\*\* must be longer than 0/);
  await send('winners', [{ type: 1, id: 3, components: [{ type: 4, id: 4, custom_id: 'winners', value: '7a' }] }]);
  assert.equal(stored()!.winnerCount, 1);
  assert.equal(value(stored()!, 'winners', 0), '7a');
});

test('the Prize button reads its text box like Edit All: one prize per line whatever the winner count, refusals kept', async () => {
  resetDrafts({ winnerCount: 3 });
  await send('prize', [text('prize', 'Gold\n\n  Silver  \n')]);
  assert.deepEqual(stored()!.prizes, ['Gold', 'Silver']);
  assert.match(statusText(stored()!), /Draft: missing Title, Prize \(2 of 3 set\)/);
  const long = `a\n${'b'.repeat(1001)}`;
  await send('prize', [text('prize', long)]);
  assert.deepEqual([stored()!.prizes, stored()!.refused?.prize?.typed], [['Gold', 'Silver'], long]);
  assert.equal(value(stored()!, 'prize', 0), long);
  await send('prize', [text('prize', 'a\nb\nc\nd')]);
  assert.deepEqual([stored()!.prizes, stored()!.refused], [['a', 'b', 'c', 'd'], undefined]);
});

test('one winner and two prize lines: two prizes stored, ready, and the status says the extra one stays unclaimed; one line drops the line', async () => {
  resetDrafts({ title: 'Nitro', winnerCount: 1 });
  await send('prize', [text('prize', 'One\nprize')]);
  assert.deepEqual(stored()!.prizes, ['One', 'prize']);
  assert.equal(stored()!.refused, undefined);
  assert.deepEqual(statusText(stored()!).split('\n'), ['🟡 Ready to start', 'ℹ️ 1 prize more than winners: it stays unclaimed, and Prize Results keeps it for you to use again.']);
  assert.equal(isReadyToStart(stored()!), true);
  await send('prize', [text('prize', 'One')]);
  assert.deepEqual(stored()!.prizes, ['One']);
  assert.equal(statusText(stored()!), '🟡 Ready to start');
});

test('a present prize of several lines is kept when the prize field is sent empty', async () => {
  resetDrafts({ winnerCount: 2, prizes: ['Line one\nline two', 'B'] });
  await send('setup', buttonForm({ winners: '2', prize: '' }));
  assert.deepEqual([stored()!.prizes, stored()!.refused], [['Line one\nline two', 'B'], undefined]);
  await send('prize', [text('prize', '')]);
  assert.deepEqual(stored()!.prizes, ['Line one\nline two', 'B']);
});

test('lowering the winners below the prizes keeps every prize, and the draft counts the extra ones until they go', async () => {
  resetDrafts({ title: 'Codes', winnerCount: 3, prizes: ['A', 'B', 'C'] });
  const prefill = String(value(stored()!, 'setup', 4));
  assert.equal(prefill, 'A\nB\nC');
  await send('setup', buttonForm({ title: 'Codes', winners: '2', prize: prefill }));
  assert.deepEqual([stored()!.winnerCount, stored()!.prizes, stored()!.refused], [2, ['A', 'B', 'C'], undefined]);
  assert.match(statusText(stored()!), /^🟡 Ready to start\nℹ️ 1 prize more than winners/);
  await send('setup', buttonForm({ title: 'Codes', winners: '1', prize: 'A\r\nB\r\nC' }));
  assert.match(statusText(stored()!), /ℹ️ 2 prizes more than winners: they stay unclaimed/);
  assert.deepEqual(stored()!.prizes, ['A', 'B', 'C']);
  await send('prize', [text('prize', 'A')]);
  assert.deepEqual([stored()!.prizes, stored()!.refused], [['A'], undefined]);
});

test('setting prizes in the Prize Manager drops a refused prize text, through Discord and through the web UI', async () => {
  const refusedDraft = { winnerCount: 2, refused: { prize: { typed: 'A\nB\nC', reason: '**Prize** has 3 lines for 2 winners: write one line per winner.' } } };
  resetDrafts(refusedDraft);
  for (const [index, prize] of [[0, 'X'], [1, 'Y']] as const) {
    await handleEditModalSubmit(client, submitted(`gw_modal_prize_${index}_${ID}`, [text('prize', prize)]).interaction);
  }
  assert.deepEqual([stored()!.prizes, stored()!.refused], [['X', 'Y'], undefined]);
  assert.equal(value(stored()!, 'setup', 4), 'X\nY');

  resetDrafts(refusedDraft);
  const answer = await webAdapter().handleWebUIModal('giveaway', `prize_0_${ID}`, { prize: 'W' }, WEB_USER, GUILD);
  assert.equal(answer.success, true, answer.error);
  assert.deepEqual([stored()!.prizes, stored()!.refused], [['W'], undefined]);
});

test('a duration with seconds comes back to the second when the form is sent unchanged', async () => {
  resetDrafts({ title: 'Nitro', durationMs: 90_000 });
  assert.equal(value(stored()!, 'setup', 1), '1m 30s');
  await send('setup', buttonForm({ title: 'Fixed', duration: String(value(stored()!, 'setup', 1)) }));
  assert.equal(stored()!.durationMs, 90_000);
});

test('the web UI sends each form through its own door; an unchanged menu is not sent, so the way to enter stays', async () => {
  const web = (modalId: string, fields: Record<string, string>) => webAdapter().handleWebUIModal('giveaway', `${modalId}_${ID}`, fields, WEB_USER, GUILD);
  resetDrafts({ entryMode: 'button' });
  let answer = await web('setup', { title: 'Web title', duration: '45m', winners: '2', prize: 'A\nB' });
  assert.equal(answer.success, true, answer.error);
  assert.deepEqual([stored()!.title, stored()!.durationMs, stored()!.winnerCount, stored()!.entryMode, stored()!.prizes], ['Web title', 2_700_000, 2, 'button', ['A', 'B']]);

  resetDrafts({ entryMode: 'reaction' });
  answer = await web('setup', { title: 'Web', settings: 'Duration: 1.5h\nWinners: 2', emoji: 'nope', prize: '' });
  assert.deepEqual([stored()!.durationMs, stored()!.winnerCount, stored()!.entryMode, stored()!.refused?.emoji?.typed], [5_400_000, 2, 'reaction', 'nope']);
  assert.match(JSON.stringify(answer.data), /Emoji\*\* was not understood/);

  resetDrafts({ entryMode: 'trivia' });
  answer = await web('setup', { title: 'Web', settings: 'Attempts: 2', mode: 'competition_quiet', qa: 'Capital?\nParis', prize: 'P' });
  assert.deepEqual([stored()!.maxTriviaAttempts, stored()!.entryMode, stored()!.liveLeaderboard, stored()!.triviaAnswer, stored()!.prizes], [2, 'competition', false, 'Paris', ['P']]);

  answer = await web('trivia_qa', { question: 'Q2', answer: 'A2', attempts: '' });
  assert.deepEqual([stored()!.triviaQuestion, stored()!.triviaAnswer, stored()!.maxTriviaAttempts], ['Q2', 'A2', -1]);
  for (const [modalId, fields, check] of [
    ['title', { title: 'T2' }, () => stored()!.title === 'T2'],
    ['duration', { duration: '1:30:00' }, () => stored()!.durationMs === 5_400_000],
    ['winners', { winners: '3' }, () => stored()!.winnerCount === 3],
    ['prize', { prize: 'x\ny\nz' }, () => stored()!.prizes!.join() === 'x,y,z'],
    ['trivia_attempts', { attempts: '5' }, () => stored()!.maxTriviaAttempts === 5],
  ] as const) {
    answer = await web(modalId, fields);
    assert.equal(answer.success, true, answer.error);
    assert.ok(check(), modalId);
  }
});
