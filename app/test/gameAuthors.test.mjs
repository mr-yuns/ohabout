import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameAuthors, gameModule } from '../core/games/index.mjs';

const ctx = (type, task, job = {}, state = {}) => ({
  type, createdBy: 1, hiddenBy: 2, referee: { userId: 3 }, players: [4, 5],
  state: { ...state, job: { task, ...job } },
});

test('주제 카드가 포함되는 출제는 카드 작성자를 확인해요', () => {
  for (const type of ['choseong', 'quiz', 'twenty']) {
    const g = ctx(type, `make_${type}`);
    assert.equal(gameModule(type).jobInput(g).task, g.state.job.task);
    assert.deepEqual(gameAuthors(g), [1]);
    assert.equal(gameAuthors({ ...g, createdBy: null }), null);
  }
});

test('끝말잇기와 스무고개는 실제 전송되는 이력만 검사하고 탈퇴자도 포함해요', () => {
  for (const [type, task, field, count] of [
    ['wordchain', 'judge_word', 'chain', 20],
    ['twenty', 'answer_question', 'log', 10],
  ]) {
    const entries = Array.from({ length: count + 1 }, (_, i) => ({ by: i + 10, w: String(i), text: String(i) }));
    const g = ctx(type, task, { userId: 4, word: 'x', text: 'x' }, { [field]: entries, letter: '' });
    const history = gameModule(type).jobInput(g).history;
    const authors = history.map((entry) => Number(entry.text ?? entry) + 10);
    assert.equal(authors.length, count);
    assert.deepEqual(gameAuthors(g), [...(type === 'twenty' ? [2] : []), 4, ...authors]);
    delete entries[1].by;
    assert.equal(gameAuthors(g), null);
    delete g.state[field];
    assert.equal(gameAuthors(g), null);
  }
});

test('주관식 채점은 출제 당시 심판과 실제 채점할 답의 작성자만 포함해요', () => {
  const g = ctx('quiz', 'judge_answers', { keys: ['4', '6'] }, { n: 1 });
  g.hidden = { items: [{ q: 'q', answer: 'a' }], answers: { 4: { text: 'b' }, 5: { text: 'a' }, 6: { text: 'c' } } };
  assert.deepEqual(gameModule(g.type).jobInput(g).answers.map((a) => a.key), ['4', '6']);
  assert.deepEqual(gameAuthors(g), [2, 4, 6]);
  assert.equal(gameAuthors({ ...g, hiddenBy: undefined }), null);
  for (const key of [null, '', 4, ' 4', '04', '4.0', '4e0', '9007199254740993', '7']) {
    g.state.job.keys = ['4', key];
    assert.equal(gameAuthors(g), null, String(key));
  }
});

test('정답 시도에는 이번 작성자와 전송되는 출제자만 포함하고 중복은 없애요', () => {
  const guess = ctx('twenty', 'judge_guess', { userId: 4 }, { log: [{ by: 6 }] });
  assert.deepEqual(gameAuthors(guess), [2, 4]);
  assert.deepEqual(gameAuthors({ ...guess, hiddenBy: 4 }), [4]);
  assert.deepEqual(gameAuthors(ctx('liar', 'judge_liar', { userId: 5 }, { lines: [{ by: 6 }] })), [5]);
});

test('마피아는 진행 멘트에 실리는 생존자와 직전 공개 사건의 당사자만 포함해요', () => {
  const events = [{ kind: 'night', n: 1, died: 6 }, { kind: 'vote', n: 1, out: 7 }, { kind: 'night', n: 2, died: 8 }];
  for (const [moment, n, history, expected] of [
    ['night', 1, [], [4, 5]],
    ['night', 2, events.slice(0, 2), [4, 5, 7]],
    ['morning', 2, events, [4, 5, 8]],
    ['vote', 2, events, [4, 5]],
  ]) {
    const g = ctx('mafia', 'host_line', { moment }, { n, alive: [4, 5], events: history });
    const publicIds = [...JSON.stringify(gameModule('mafia').jobInput(g)).matchAll(/\{u:(\d+)\}/g)].map((m) => Number(m[1]));
    assert.deepEqual(publicIds, expected);
    assert.deepEqual(gameAuthors(g), publicIds);
  }
  assert.equal(gameAuthors(ctx('mafia', 'host_line', { moment: 'morning' }, { n: 2, alive: [4], events: [] })), null);
});

test('알 수 없는 게임과 작업, 작성자 번호가 불명확한 입력은 거부해요', () => {
  for (const userId of [0, -1, null, '4', undefined, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(gameAuthors(ctx('wordchain', 'judge_word', { userId }, { chain: [] })), null);
  }
  for (const g of [null, {}, ctx('dice', 'judge_word'), ctx('quiz', 'make_twenty'), ctx('wordchain', 'unknown')]) {
    assert.equal(gameAuthors(g), null);
  }
});
