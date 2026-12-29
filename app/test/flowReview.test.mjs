// 다시 검토의 순수 모델(review.mjs): 지문·고른 글 출처·인용 검사·변경 합치기.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_LINKS_MAX, SECTION_KEYS, SECTION_LABELS, alreadyIn, checkReviewQuotes, chatSources, diffSections, mergeChanges, newLinks, pickKeys, reviewFingerprint } from '../electron/review.mjs';
import { quoteOf } from '../core/quotes.mjs';

const at = (min) => new Date(Date.UTC(2026, 10, 16, 5, min)).toISOString();
const msg = (id, extra = {}) => ({ id, roomId: 7, kind: 'chat', authorId: 2, authorName: '나래', authorIsAi: false, body: `글 ${id}`, createdAt: at(id), bodyRev: 0, meta: {}, ...extra });
const mark = { hash: 'h1', key: 'k1', source: 'ai', revision: 3 };
const base = (o = {}) => ({ mark, basisId: 10, picks: [{ id: 1, rev: 0 }, { id: 2, rev: 0 }], links: [], files: [], decisionId: null, ...o });

test('fingerprint stable under pick order; changes with bodyRev, new link, decision id', () => {
  const a = reviewFingerprint(base());
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(reviewFingerprint(base({ picks: [{ id: 2, rev: 0 }, { id: 1, rev: 0 }] })), a);
  assert.notEqual(reviewFingerprint(base({ picks: [{ id: 1, rev: 1 }, { id: 2, rev: 0 }] })), a);
  assert.notEqual(reviewFingerprint(base({ links: ['https://example.com/a'] })), a);
  assert.notEqual(reviewFingerprint(base({ decisionId: 55 })), a);
  assert.notEqual(reviewFingerprint(base({ basisId: 11 })), a);
  assert.notEqual(reviewFingerprint(base({ mark: { ...mark, revision: 4 } })), a);
  assert.notEqual(reviewFingerprint(base({ files: [3] })), a);
});

test('pickKeys: sorted, deleted/locked/missing excluded', () => {
  const o = new Map([[3, msg(3, { bodyRev: 2 })], [1, msg(1)], [2, msg(2, { deleted: true })], [4, msg(4, { locked: 'gone', body: '' })], [5, null]]);
  assert.deepEqual(pickKeys(o), [{ id: 1, rev: 0 }, { id: 3, rev: 2 }]);
});

test('chatSources uses original text, not the screen copy; edited → diff; deleted → absent', () => {
  const orig = new Map([[1, msg(1, { body: '원본 글' })], [2, msg(2, { body: '고친 글' })], [3, msg(3, { deleted: true })]]);
  const screen = [{ ...quoteOf(orig.get(1)), text: '화면 사본' }, { ...quoteOf(msg(2, { body: '고치기 전' })) }, { ...quoteOf(msg(3)) }];
  const out = chatSources(screen, orig);
  assert.deepEqual(out.map((s) => s.ref), ['M1', 'M2']);
  assert.equal(out[0].text, '원본 글');
  assert.equal(out[0].state, 'diff');
  assert.equal(out[1].text, '고친 글');
  assert.equal(out[1].state, 'diff');
  const okOut = chatSources([quoteOf(orig.get(1))], orig);
  assert.equal(okOut[0].state, 'ok');
  assert.equal(okOut[0].rev, 0);
  assert.equal(okOut[0].tentative, false);
});

test('chatSources kinds: decision only when asked; tentative endings', () => {
  const orig = new Map([[1, msg(1, { kind: 'decision', body: '이걸로 가요' })], [2, msg(2, { body: '이렇게 할까요' })], [3, msg(3, { body: '누가 하나요?' })], [4, msg(4, { body: '그렇게 해요' })]]);
  const picks = [1, 2, 3, 4].map((i) => quoteOf(orig.get(i)));
  assert.equal(chatSources(picks, orig).length, 3);
  const withDecision = chatSources(picks, orig, { kinds: ['chat', 'decision'] });
  assert.equal(withDecision.length, 4);
  assert.deepEqual(withDecision.map((s) => s.tentative), [false, true, true, false]);
});

test('checkReviewQuotes drops M quote from a diff source and S quote without grounds; no reportedLink', () => {
  const chat = [{ ref: 'M1', state: 'ok', text: '목요일까지 해요', tentative: false }, { ref: 'M2', state: 'diff', text: '금요일까지 해요', tentative: false }];
  const quoteGrounds = (text) => (text === '지침 문장' ? { text } : null);
  const changes = [
    { section: 'requirements', op: 'add', text: 'a', certainty: 'firm', quotes: [{ src: 'M1', text: '목요일까지 해요' }, { src: 'M2', text: '금요일까지' }, { src: 'S1', text: '지침 문장' }, { src: 'S2', text: '없는 문장' }, { src: 'M9', text: 'x' }] },
    { section: 'gaps', op: 'add', text: 'b', certainty: 'firm', quotes: [{ src: 'M2', text: '금요일까지' }] },
    { section: 'gaps', op: 'add', text: 'c', certainty: 'firm', quotes: [{ src: 'S2', text: '없는 문장' }], reportedLink: true },
  ];
  const out = checkReviewQuotes(changes, { chat, room: {}, sourceTexts: [], quoteGrounds });
  assert.deepEqual(out[0].quotes.map((q) => q.src), ['M1', 'S1']);
  assert.equal(out[0].certainty, 'firm');
  assert.equal(out[1].quotes.length, 0);
  assert.equal(out[1].certainty, 'guess');
  assert.equal(out[2].certainty, 'guess');
  assert.equal('reportedLink' in out[2], false);
  const noFn = checkReviewQuotes([changes[0]], { chat, room: {}, sourceTexts: [] });
  assert.deepEqual(noFn[0].quotes.map((q) => q.src), ['M1']);
});

test('tentative-only change → guess', () => {
  const chat = [{ ref: 'M1', state: 'ok', text: '이렇게 할까요', tentative: true }, { ref: 'M2', state: 'ok', text: '그렇게 해요', tentative: false }];
  const out = checkReviewQuotes([
    { section: 'decided', op: 'add', text: 'a', certainty: 'firm', quotes: [{ src: 'M1', text: '이렇게 할까요' }] },
    { section: 'decided', op: 'add', text: 'b', certainty: 'firm', quotes: [{ src: 'M1', text: '이렇게 할까요' }, { src: 'M2', text: '그렇게 해요' }] },
  ], { chat, room: {}, sourceTexts: [] });
  assert.equal(out[0].certainty, 'guess');
  assert.equal(out[0].quotes.length, 1);
  assert.equal(out[1].certainty, 'firm');
});

test('diffSections compares section lines', () => {
  const prev = '[요구사항]\n- 가\n- 나\n\n[빈칸]\n- 다';
  const next = '[요구사항]\n- 가\n- 라\n\n[빈칸]\n없음\n\n[현재 상태]\n- 마';
  const d = diffSections(prev, next);
  assert.ok(d.some((x) => x.section === 'requirements' && x.op === 'change' && x.before === '- 나' && x.after === '- 라'));
  assert.ok(d.some((x) => x.section === 'current' && x.op === 'add' && x.after === '- 마'));
  assert.ok(d.some((x) => x.section === 'gaps' && x.op === 'remove' && x.before === '- 다'));
  assert.deepEqual(diffSections(prev, prev), []);
});

test('mergeChanges drops an AI change absent from both texts; adds a missed one as guess', () => {
  const app = [{ section: 'requirements', op: 'change', before: '- 나', after: '- 라' }, { section: 'current', op: 'add', before: '', after: '- 마' }];
  const ai = [
    { section: 'requirements', op: 'change', text: '라', certainty: 'firm', quotes: [{ src: 'M1', text: 'q' }] },
    { section: 'external', op: 'add', text: 'ghost', certainty: 'firm', quotes: [{ src: 'M1', text: 'q' }] },
  ];
  const out = mergeChanges(ai, app);
  assert.equal(out.length, 2);
  assert.equal(out[0].text, '라');
  assert.equal(out[0].certainty, 'firm');
  assert.equal(out[0].before, '- 나');
  const wrong = mergeChanges([{ section: 'requirements', op: 'change', text: '전혀 다른 말', quotes: [], certainty: 'firm' }], app);
  assert.equal(wrong.every((c) => c.certainty === 'guess'), true);
  assert.equal(out[1].section, 'current');
  assert.equal(out[1].certainty, 'guess');
  assert.deepEqual(out[1].quotes, []);
});

test('alreadyIn true only when every {id,rev} is in the chain', () => {
  const chain = [{ picks: [{ id: 1, rev: 0 }] }, { picks: [{ id: 2, rev: 1 }, { id: 3, rev: 0 }] }];
  assert.equal(alreadyIn([{ id: 1, rev: 0 }, { id: 3, rev: 0 }], chain), true);
  assert.equal(alreadyIn([{ id: 2, rev: 0 }], chain), false);
  assert.equal(alreadyIn([{ id: 1, rev: 0 }, { id: 4, rev: 0 }], chain), false);
  assert.equal(alreadyIn([], chain), false);
});

test('newLinks: http(s) only, not channel links, deduped, capped', () => {
  const texts = ['보세요 https://a.example/x, 그리고 (http://b.example/y). ftp://c.example/z javascript:alert(1)', 'https://a.example/x again https://room.example/g'];
  assert.deepEqual(newLinks(texts, ['https://room.example/g']), ['https://a.example/x', 'http://b.example/y']);
  const many = [Array.from({ length: 9 }, (_, i) => `https://e.example/${i}`).join(' ')];
  assert.equal(newLinks(many, []).length, REVIEW_LINKS_MAX);
  assert.equal(SECTION_KEYS.length, 6);
});

test('question/ai_draft kinds and full-width or decorated question endings are tentative', () => {
  const orig = new Map([[1, msg(1, { kind: 'question', body: '이렇게 가요' })], [2, msg(2, { kind: 'ai_draft', authorIsAi: true, body: '초안이에요' })], [3, msg(3, { body: '이게 맞나요？' })], [4, msg(4, { body: '언제 하죠? ㅎㅎ' })], [5, msg(5, { body: '할까요?😊)' })], [6, msg(6, { body: '그렇게 해요' })]]);
  const s = chatSources([1, 2, 3, 4, 5, 6].map((i) => quoteOf(orig.get(i))), orig);
  assert.deepEqual(s.map((x) => x.tentative), [true, true, true, true, true, false]);
  const out = checkReviewQuotes([{ section: 'decided', op: 'add', text: 'a', certainty: 'firm', quotes: [{ src: 'M1', text: '이렇게 가요' }] }, { section: 'decided', op: 'add', text: 'b', certainty: 'firm', quotes: [{ src: 'M2', text: '초안이에요' }] }], { chat: s });
  assert.deepEqual(out.map((c) => c.certainty), ['guess', 'guess']);
});

test('alreadyIn false with a decision id, new links or files', () => {
  const chain = [{ picks: [{ id: 1, rev: 0 }] }];
  const p = [{ id: 1, rev: 0 }];
  assert.equal(alreadyIn(p, chain), true);
  assert.equal(alreadyIn(p, chain, { decisionId: 5 }), false);
  assert.equal(alreadyIn(p, chain, { links: ['https://a.example/'] }), false);
  assert.equal(alreadyIn(p, chain, { files: [2] }), false);
});

test('pickKeys honors kinds; chatSources dedupes ids; short M quote and unknown certainty', () => {
  const o = new Map([[1, msg(1)], [2, msg(2, { kind: 'decision' })]]);
  assert.deepEqual(pickKeys(o), [{ id: 1, rev: 0 }]);
  assert.equal(pickKeys(o, { kinds: ['chat', 'decision'] }).length, 2);
  const s = chatSources([quoteOf(o.get(1)), quoteOf(o.get(1))], o);
  assert.deepEqual(s.map((x) => x.ref), ['M1']);
  const chat = [{ ref: 'M1', state: 'ok', text: '네 해요 좋아요', tentative: false }];
  const out = checkReviewQuotes([{ section: 'decided', op: 'add', certainty: 'sure', quotes: [{ src: 'M1', text: '네' }] }, { section: 'decided', op: 'add', certainty: 'weird', quotes: [{ src: 'M1', text: '해요 좋아요' }] }], { chat });
  assert.equal(out[0].quotes.length, 0);
  assert.equal(out[1].quotes.length, 1);
  assert.equal(out[1].certainty, 'guess');
});

test('section labels match BRIEF_SECTIONS in flow.mjs', () => {
  const src = readFileSync(new URL('../electron/flow.mjs', import.meta.url), 'utf8');
  const m = src.match(/const BRIEF_SECTIONS = (\[[^\]]*\])/);
  assert.ok(m);
  assert.deepEqual(SECTION_LABELS, JSON.parse(m[1].replace(/'/g, '"')));
});
