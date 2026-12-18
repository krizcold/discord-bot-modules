import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openForm } from '../form/open';
import { ID, WEB_USER, GUILD, draft, partsOf, resetDrafts, webAdapter } from './fakes';

const json = (modal: { toJSON(): unknown } | null) => modal!.toJSON() as any;

function checkLimits(form: any): void {
  assert.ok(form.components.length >= 1 && form.components.length <= 5);
  assert.ok(form.title.length <= 45, form.title);
  assert.ok(form.custom_id.length < 100);
  for (const part of form.components) {
    assert.ok(part.label.length <= 45, part.label);
    if (part.description !== undefined) assert.ok(part.description.length <= 100, part.description);
    const component = part.component;
    if (component.placeholder !== undefined) assert.ok(component.placeholder.length <= 100, component.placeholder);
    if (component.value !== undefined) assert.ok(component.value.length <= component.max_length, component.custom_id);
    for (const option of component.options ?? []) {
      assert.ok(option.label.length <= 100 && option.description.length <= 100, option.label);
    }
    if (component.type === 21) assert.ok(component.options.length >= 2 && component.options.length <= 10);
  }
}

const CHOICES = ['button', 'reaction', 'trivia', 'competition', 'competition_quiet'];

test('Edit All in the button mode: title, duration, winners, a radio group of five ways to enter, and the prize', () => {
  const form = json(openForm(draft({ title: 'Nitro', durationMs: 5_400_000, winnerCount: 3, prizes: ['Key A', 'Key B'] }), 'setup', false));
  checkLimits(form);
  assert.equal(form.custom_id, `gw_modal_setup_${ID}`);
  assert.equal(form.title, 'Set up the giveaway');
  assert.deepEqual(partsOf(openForm(draft({ title: 'Nitro', durationMs: 5_400_000, winnerCount: 3, prizes: ['Key A', 'Key B'] }), 'setup', false)), [
    ['Title', 4, 'title', 'Nitro'], ['Duration', 4, 'duration', '1h 30m'], ['Winners', 4, 'winners', '3'], ['How to enter', 21, 'mode', 'button'], ['Prize', 4, 'prize', 'Key A\nKey B'],
  ]);
  assert.deepEqual(form.components[3].component.options.map((option: any) => option.value), CHOICES);
  assert.equal(form.components[3].component.options[4].label, '🏆 Competition without live standings');
  assert.deepEqual(
    { style: form.components[4].component.style, required: form.components[4].component.required, max: form.components[4].component.max_length },
    { style: 2, required: false, max: 4000 },
  );
  assert.equal(form.components[1].component.max_length, 100);
});

test('Edit All in the reaction mode: title, duration and winners in one field, how to enter, the emoji, and the prize', () => {
  const pending = draft({ title: 'Nitro', durationMs: 129_600_000, winnerCount: 3, entryMode: 'reaction', reactionEmojiInput: ':party:', reactionDisplayEmoji: '<:party:123>' });
  checkLimits(json(openForm(pending, 'setup', false)));
  assert.deepEqual(partsOf(openForm(pending, 'setup', false)), [
    ['Title', 4, 'title', 'Nitro'],
    ['Duration and winners', 4, 'settings', 'Duration: 1d 12h\nWinners: 3'],
    ['How to enter', 21, 'mode', 'reaction'],
    ['Emoji', 4, 'emoji', ':party:'],
    ['Prize', 4, 'prize', undefined],
  ]);
});

test('Edit All in the trivia and competition modes: duration, winners and attempts in one field, and the question and answer in one', () => {
  const trivia = draft({ entryMode: 'trivia', durationMs: 129_600_000, winnerCount: 3, triviaQuestion: 'Capital\nof France?', triviaAnswer: 'Paris', prizes: ['A', 'B', 'C'] });
  const form = json(openForm(trivia, 'setup', false));
  checkLimits(form);
  assert.deepEqual(partsOf(openForm(trivia, 'setup', false)), [
    ['Title', 4, 'title', undefined],
    ['Duration, winners and attempts', 4, 'settings', 'Duration: 1d 12h\nWinners: 3\nAttempts: unlimited'],
    ['How to enter', 21, 'mode', 'trivia'],
    ['Question and answer', 4, 'qa', 'Capital\nof France?\nParis'],
    ['Prize', 4, 'prize', 'A\nB\nC'],
  ]);
  assert.equal(form.components[3].description, 'The last line is the answer; the lines above it are the question.');
  assert.equal(partsOf(openForm({ ...trivia, maxTriviaAttempts: 4 }, 'setup', false))[1][3], 'Duration: 1d 12h\nWinners: 3\nAttempts: 4');
  assert.equal(partsOf(openForm({ ...trivia, entryMode: 'competition' }, 'setup', false))[2][3], 'competition');
  assert.equal(partsOf(openForm({ ...trivia, entryMode: 'competition', liveLeaderboard: false }, 'setup', false))[2][3], 'competition_quiet');
});

test('a present prize of several lines leaves the prize field empty with a placeholder that says the prizes are kept', () => {
  for (const prizes of [['Line one\nline two', 'B'], ['', 'B'], ['x'.repeat(1000), 'y'.repeat(1000), 'z'.repeat(1000), 'w'.repeat(1000), 'v']]) {
    for (const type of ['setup', 'prize']) {
      const parts = json(openForm(draft({ winnerCount: 5, prizes }), type, false)).components;
      const prize = parts[parts.length - 1].component;
      assert.equal(prize.value, undefined);
      assert.equal(prize.placeholder, 'Empty keeps the present prizes; type here to replace them all.');
    }
  }
  assert.equal(partsOf(openForm(draft({ prizes: ['One\nprize'] }), 'prize', false))[0][3], undefined);
  assert.equal(partsOf(openForm(draft({ prizes: ['One'] }), 'prize', false))[0][3], 'One');
});

test('the Prize button opens one multi-line text box, filled like the prize field of Edit All', () => {
  const form = json(openForm(draft({ winnerCount: 3, prizes: ['Gold', 'Silver'] }), 'prize', false));
  checkLimits(form);
  assert.equal(form.custom_id, `gw_modal_prize_${ID}`);
  assert.deepEqual(form.components, [{
    type: 18, label: 'Prize', description: 'Hidden until claimed. One prize per line, in winner order.',
    component: { type: 4, custom_id: 'prize', style: 2, required: false, max_length: 4000, placeholder: 'Hidden until claimed. One prize per line, in winner order.', value: 'Gold\nSilver' },
  }]);
});

test('the Q&A form keeps its separate fields, and for a competition the live leaderboard checkbox', () => {
  const trivia = json(openForm(draft({ entryMode: 'trivia', triviaQuestion: 'Capital?', triviaAnswer: 'Paris', maxTriviaAttempts: 3 }), 'trivia_qa', false));
  assert.equal(trivia.custom_id, `gw_modal_trivia_qa_${ID}`);
  assert.deepEqual(trivia.components.map((part: any) => [part.label, part.component.type, part.component.value]), [
    ['Question', 4, 'Capital?'], ['Answer', 4, 'Paris'], ['Attempts', 4, '3'],
  ]);
  const competition = json(openForm(draft({ entryMode: 'competition', liveLeaderboard: false }), 'trivia_qa', false));
  assert.deepEqual(competition.components[3], {
    type: 18, label: 'Live leaderboard', description: 'Show the winners in the message as they answer', component: { type: 23, custom_id: 'leaderboard', default: false },
  });
});

test('the web UI opens Edit All of each mode through its own door: labelled text fields and a text menu in place of the radio group', async () => {
  const expected: Record<string, Array<[string, string, string]>> = {
    button: [['text_input', 'title', 'Title'], ['text_input', 'duration', 'Duration (1h 30m, 1.5h, 2 days)'], ['text_input', 'winners', 'Winners (1 to 100)'], ['select', 'mode', 'How to enter'], ['text_input', 'prize', 'Prize (one per line, in winner order)']],
    reaction: [['text_input', 'title', 'Title'], ['text_input', 'settings', 'Duration and winners'], ['select', 'mode', 'How to enter'], ['text_input', 'emoji', 'Emoji (an emoji, :name: or name:id)'], ['text_input', 'prize', 'Prize (one per line, in winner order)']],
    trivia: [['text_input', 'title', 'Title'], ['text_input', 'settings', 'Duration, winners and attempts'], ['select', 'mode', 'How to enter'], ['text_input', 'qa', 'Question and answer (answer on the last line)'], ['text_input', 'prize', 'Prize (one per line, in winner order)']],
  };
  for (const mode of ['button', 'reaction', 'trivia'] as const) {
    resetDrafts({ title: 'Nitro', winnerCount: 2, prizes: ['A', 'B'], entryMode: mode });
    const answer = await webAdapter().handleWebUIButton('giveaway', `gw_edit_setup_${ID}`, WEB_USER, GUILD);
    assert.equal(answer.success, true, answer.error);
    const modal = (answer.data as any).modal;
    assert.equal(modal.customId, `gw_modal_setup_${ID}`);
    const parts = modal.components.map((row: any) => row.components[0]);
    assert.deepEqual(parts.map((part: any) => [part.type, part.customId, part.label ?? part.placeholder]), expected[mode], mode);
    assert.equal(parts[2 + (mode === 'button' ? 1 : 0)].options.length, 5);
    assert.equal(parts[4].value, 'A\nB');
  }
  const qa = await webAdapter().handleWebUIButton('giveaway', `gw_edit_trivia_qa_${ID}`, WEB_USER, GUILD);
  assert.deepEqual((qa.data as any).modal.components.map((row: any) => row.components[0].customId), ['question', 'answer', 'attempts']);
  const prize = await webAdapter().handleWebUIButton('giveaway', `gw_edit_prize_${ID}`, WEB_USER, GUILD);
  const box = (prize.data as any).modal.components[0].components[0];
  assert.deepEqual([box.customId, box.value], ['prize', 'A\nB']);
});
