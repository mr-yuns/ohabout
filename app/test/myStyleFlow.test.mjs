// Row kinds, the my_style fence and habit marks (piece 4, task 4). Made-up names and texts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRows, directionStatus } from '../electron/direction.mjs';
import { briefPrompt, checkDirectionQuotes, planPrompt, workPrompt } from '../electron/flow.mjs';
import { roomInfoParts, SYSTEM_RULES } from '../electron/prompts.mjs';
import { directionDraft, takeJson } from '../electron/flowBrief.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { markHabit, myStyleLines, pickPersonal, positionOf, stageRoleOf, styleRowsOf } from '../electron/myStyleFlow.mjs';

const stages = [
  { id: 'a', label: 'Intake', roles: ['기획'] },
  { id: 'b', label: 'Mockup', roles: ['디자인'] },
  { id: 'c', label: 'Ship', roles: ['QA'] },
];
const members = [
  { userId: 1, name: 'Alpha', role: '기획' },
  { userId: 2, name: 'Beta', role: '디자인' },
];
const guide = 'Refunds are out of scope. Two mockups are needed.';
const room = (over = {}) => ({ kind: 'feature', stage: 'a', stageSeq: 1, stages, aiGuide: guide, link: '', ...over });
const snap = (over = {}) => ({ room: room(over), members, tasks: [], messages: [], directionAnswers: [], me: { ai: 'claude' } });
const personal = [
  { stageId: 'a', styleId: 'sty_aaaaaa', produceKind: '요구 목록', deciderRole: '기획', doneKind: '확정 메모' },
  { stageId: 'b', styleId: 'sty_bbbbbb', produceKind: '화면 시안', deciderRole: '디자인', doneKind: '' },
];
const count = (s, needle) => s.split(needle).length - 1;

test('briefPrompt draft asks for kind/doneKind; personal [] adds no my_style fence; non-empty adds exactly one', () => {
  const none = briefPrompt({ snap: snap(), meId: 1, draft: true, personal: [] });
  assert.ok(none.includes('kind') && none.includes('doneKind'));
  assert.equal(count(none, '<my_style_'), 0);
  const some = briefPrompt({ snap: snap(), meId: 1, draft: true, personal });
  assert.equal(count(some, '<my_style_'), 1);
  assert.ok(some.includes('style: sty_aaaaaa') && some.includes('style: sty_bbbbbb'));
  assert.ok(some.includes('채널 쪽을 따르세요'));
  assert.equal(count(briefPrompt({ snap: snap(), meId: 1, personal }), '<my_style_'), 0, 'no fence unless drafting');
});

test('planPrompt/workPrompt/roomInfoParts never contain my_style', () => {
  const task = { id: 5, stageId: 'a', title: 'Task', status: 'doing', ownerId: 1, authors: {} };
  const texts = [
    planPrompt({ snap: snap(), meId: 1 }),
    workPrompt({ snap: snap(), meId: 1, task }),
    JSON.stringify(roomInfoParts(snap(), members[0], 'Alpha')),
    briefPrompt({ snap: snap(), meId: 1, draft: true, personal }).replace(/<my_style_[\s\S]*?<\/my_style_[^>]*>/, ''),
  ];
  for (const t of texts) assert.equal(t.includes('my_style_'), false);
  assert.ok(SYSTEM_RULES.includes('my_style_'), 'system rules know the marker');
  assert.ok(SYSTEM_RULES.includes('나의 일 방식'));
});

test('same input gives the same brief text for every platform id, with no platform names', () => {
  const norm = (s) => s.replace(/(<\/?my_style_)[0-9a-zA-Z]+>/g, '$1X>').replace(/(<\/?[a-z_]+_)[0-9a-f]{8,}>/g, '$1X>');
  const texts = CHAT_PLATFORM_IDS.map((id) => norm(briefPrompt({ snap: { ...snap(), me: { ai: id } }, meId: 1, draft: true, personal })));
  assert.ok(CHAT_PLATFORM_IDS.length >= 20);
  for (const t of texts) assert.equal(t, texts[0]);
  const words = new Set(texts[0].toLowerCase().match(/[a-z0-9-]+/g));
  for (const id of CHAT_PLATFORM_IDS) assert.equal(words.has(id), false, id);
});

test('directionDraft: AI certainty habit becomes guess; missing kind keeps the row with kind empty', () => {
  const out = directionDraft({ direction: { rows: [
    { stageId: 'a', produce: 'List', decider: '기획', done: 'Agreed', certainty: 'habit', kind: '요구 목록', doneKind: '확정 메모', style: 'sty_aaaaaa' },
    { stageId: 'b', produce: 'Mockup', decider: '디자인', done: 'Picked', certainty: 'sure' },
  ] } }, { stages, members });
  assert.equal(out[0].certainty, 'guess');
  assert.equal(out[0].kind, '요구 목록');
  assert.equal(out[0].doneKind, '확정 메모');
  assert.equal(out[0].style, 'sty_aaaaaa');
  assert.equal(out[1].kind ?? '', '');
  assert.equal(out[1].doneKind ?? '', '');
  assert.equal(out[1].style, undefined);
});

test('cleanRows keeps kind/doneKind/habit and cleans the kinds', () => {
  const [r] = cleanRows([{ stageId: 'a', produce: 'List', decider: { role: '기획' }, done: 'x', kind: '  요구   목록 ', doneKind: 'a b c d e f', certainty: 'habit', style: 'zzz' }], stages);
  assert.equal(r.kind, '요구 목록');
  assert.equal(r.doneKind, 'a b c d');
  assert.equal(r.certainty, 'habit');
  assert.equal('style' in r, false);
  const [s] = cleanRows([{ stageId: 'a', produce: 'List', decider: { role: '' }, certainty: 'weird' }], stages);
  assert.equal(s.certainty, 'guess');
  assert.equal(s.kind ?? '', '');
  assert.equal('kind' in s, false, 'an old row keeps its shape so withSince still matches');
});

const row = (over = {}) => ({ stageId: 'a', produce: 'List', decider: { role: '기획' }, done: 'x', quotes: [], certainty: 'guess', kind: '요구 목록', doneKind: '확정 메모', style: 'sty_aaaaaa', ...over });

test('markHabit: matching id and shape gives habit; fabricated id, mismatch and quoted rows do not; style is always stripped', () => {
  const ok = markHabit([row()], personal);
  assert.equal(ok.rows[0].certainty, 'habit');
  assert.equal('style' in ok.rows[0], false);
  assert.deepEqual(ok.applied, ['a']);
  const fake = markHabit([row({ style: 'sty_zzzzzz' })], personal);
  assert.equal(fake.rows[0].certainty, 'guess');
  assert.equal('style' in fake.rows[0], false);
  assert.deepEqual(fake.applied, []);
  const mism = markHabit([row({ doneKind: '다른 모습' })], personal);
  assert.equal(mism.rows[0].certainty, 'guess');
  assert.equal('style' in mism.rows[0], false);
  const quoted = markHabit([row({ certainty: 'sure', quotes: [{ src: 'guide', text: 'Refunds are out of scope.' }] })], personal);
  assert.equal(quoted.rows[0].certainty, 'sure');
  const wrongRole = markHabit([row({ decider: { role: 'QA' } })], personal);
  assert.equal(wrongRole.rows[0].certainty, 'guess');
  const none = markHabit([row()], []);
  assert.equal(none.rows[0].certainty, 'guess');
  assert.equal('style' in none.rows[0], false);
});

test('checkDirectionQuotes keeps habit on quote-less rows and a verified quote makes it sure', () => {
  const [a, b] = checkDirectionQuotes([row({ certainty: 'habit' }), row({ stageId: 'b', certainty: 'habit', quotes: [{ src: 'x', text: 'Refunds are out of scope.' }] })], room(), []);
  assert.equal(a.certainty, 'habit');
  assert.equal(b.certainty, 'sure');
  const [c] = checkDirectionQuotes([row({ certainty: 'habit', quotes: [{ src: 'x', text: 'made up sentence nobody wrote' }] })], room(), []);
  assert.equal(c.certainty, 'habit', 'a failed quote leaves it quote-less');
});

// styleRowsOf fixtures
const dir = { rev: 2, rows: [
  row({ stageId: 'a', since: 1 }),
  row({ stageId: 'b', since: 2, kind: '화면 시안', doneKind: '고른 안', decider: { role: '디자인' } }),
  row({ stageId: 'c', since: 1, kind: '점검 목록', doneKind: '통과 표시', decider: { userId: 2 } }),
] };
const ans = (userId, rev, rows) => ({ userId, rev, rows });
const base = { direction: dir, stages, members, meId: 1, ctx: { guide, roles: undefined } };

test('styleRowsOf counts only my agree with rev >= since', () => {
  const out = styleRowsOf({ ...base, answers: [ans(1, 2, { a: 'agree', b: 'agree', c: 'agree' })] });
  assert.deepEqual(out.map((x) => x.stageId), ['a', 'b', 'c']);
  assert.equal(out[0].item.when.stageRole, '기획');
  assert.equal(out[0].item.when.position, 'first');
  assert.equal(out[2].item.when.position, 'last');
  assert.equal(out[1].item.when.position, 'middle');
  assert.match(out[0].fp, /^[0-9a-f]{16}$/);
  assert.equal(out[0].item.produceKind, '요구 목록');
  // userId decider maps to that member's role
  assert.equal(out[2].item.deciderRole, '디자인');
  // too old for the row's since
  assert.deepEqual(styleRowsOf({ ...base, answers: [ans(1, 1, { b: 'agree' })] }), []);
  // object / change / others' agree are ignored
  assert.deepEqual(styleRowsOf({ ...base, answers: [ans(1, 2, { a: 'object', b: 'change' }), ans(2, 2, { a: 'agree', c: 'agree' })] }), []);
  // a newer change replaces an older agree
  assert.deepEqual(styleRowsOf({ ...base, answers: [ans(1, 1, { a: 'agree' }), ans(1, 2, { a: 'change' })] }), []);
});

test('styleRowsOf skips unmappable deciders, rows without kinds and rows hitting the safety filter', () => {
  const rows = [
    row({ stageId: 'a', since: 1, decider: { userId: 99 } }),
    row({ stageId: 'b', since: 1, kind: '', decider: { role: '디자인' } }),
    row({ stageId: 'c', since: 1, doneKind: '', decider: { role: 'QA' } }),
  ];
  const out = styleRowsOf({ ...base, direction: { rev: 1, rows }, answers: [ans(1, 1, { a: 'agree', b: 'agree', c: 'agree' })] });
  assert.deepEqual(out, []);
  const marker = [row({ stageId: 'a', since: 1, kind: 'refunds scope list' })];
  assert.deepEqual(styleRowsOf({ ...base, direction: { rev: 1, rows: marker }, answers: [ans(1, 1, { a: 'agree' })] }), [], 'words from the guide drop the row');
  assert.equal(styleRowsOf({ ...base, direction: { rev: 1, rows: [row({ stageId: 'a', since: 1 })] }, answers: [ans(1, 1, { a: 'agree' })] }).length, 1);
});

test('stageRoleOf and positionOf', () => {
  assert.equal(stageRoleOf(stages[0]), '기획');
  assert.equal(stageRoleOf({ id: 'x', label: 'Y', roles: [] }), '');
  assert.equal(positionOf(0, 3), 'first');
  assert.equal(positionOf(1, 3), 'middle');
  assert.equal(positionOf(2, 3), 'last');
  assert.equal(positionOf(0, 1), 'any');
  assert.equal(positionOf(0, 2), 'first');
  assert.equal(positionOf(1, 2), 'last');
});

test('pickPersonal: role match beats position, newest wins, one item per stage', () => {
  const it = (id, stageRole, position, updatedAt, extra = {}) => ({ id, when: { stageRole, position }, produceKind: `k ${id}`, deciderRole: '기획', doneKind: '', updatedAt, ...extra });
  const items = [
    it('posfirst1', '', 'first', '2026-12-08T00:00:00Z'),
    it('rolematch', '기획', 'last', '2026-12-01T00:00:00Z'),
    it('rolenew00', '기획', 'any', '2026-12-05T00:00:00Z'),
    it('anyany000', '', 'any', '2026-12-07T00:00:00Z'),
    it('midmatch0', '', 'middle', '2026-12-06T00:00:00Z'),
    it('deleted00', '디자인', 'any', '2026-12-09T00:00:00Z', { deleted: true }),
  ];
  const out = pickPersonal(items, stages);
  assert.deepEqual(out.map((x) => [x.stageId, x.styleId]), [['a', 'rolenew00'], ['b', 'midmatch0'], ['c', 'anyany000']]);
  assert.deepEqual(Object.keys(out[0]).sort(), ['deciderRole', 'doneKind', 'produceKind', 'stageId', 'styleId']);
  assert.deepEqual(pickPersonal([], stages), []);
});

test('myStyleLines: one line per entry', () => {
  const text = myStyleLines(personal);
  assert.equal(text.split('\n').length, 2);
  assert.ok(text.startsWith('- a · 만들 것 종류 요구 목록 · 정할 역할 기획 · 끝 확정 메모 · style: sty_aaaaaa'));
  assert.equal(myStyleLines([]), '');
});

// platform answers: the last json chunk, as takeJson reads it for claude, codex and ACP style output
const answers = {
  claude: (j) => `정리했어요.\n\n\`\`\`json\n${j}\n\`\`\``,
  codex: (j) => `{"type":"agent_message"}\n\`\`\`json\n${j}\n\`\`\``,
  acp: (j) => `[tool] read\n[chunk] ...\n~~~json\n${j}\n~~~`,
};
const draftOf = (text) => directionDraft(takeJson(text).json, { stages, members });
const good = (extra) => JSON.stringify({ direction: { rows: [{ stageId: 'a', produce: 'List', decider: '기획', done: 'Agreed', quotes: [], certainty: 'habit', ...extra }] } });

for (const [name, wrap] of Object.entries(answers)) {
  test(`${name} answer: missing kind, fabricated style and broken JSON keep today's direction and add no habit`, () => {
    const missing = draftOf(wrap(good({ style: 'sty_aaaaaa' })));
    assert.equal(missing[0].produce, 'List');
    assert.equal(markHabit(missing, personal).rows[0].certainty, 'guess');
    const fabricated = draftOf(wrap(good({ kind: '요구 목록', doneKind: '확정 메모', style: 'sty_nothere' })));
    assert.equal(markHabit(fabricated, personal).rows[0].certainty, 'guess');
    assert.equal(markHabit(fabricated, personal).rows[0].produce, 'List');
    assert.equal(draftOf(wrap('{"direction": {"rows": [')), null, 'broken JSON keeps no draft');
    const ok = draftOf(wrap(good({ kind: '요구 목록', doneKind: '확정 메모', style: 'sty_aaaaaa' })));
    assert.equal(markHabit(ok, personal).rows[0].certainty, 'habit');
  });
}

// ---- fix round 1 ----
test('styleRowsOf and directionStatus agree on who agreed (older-rev agree on a changed row is not counted)', () => {
  const d = { rev: 3, rows: [row({ stageId: 'a', since: 3 }), row({ stageId: 'b', since: 1, kind: '화면 시안', doneKind: '고른 안', decider: { role: '디자인' } })] };
  const answers = [ans(1, 2, { a: 'agree', b: 'agree' }), ans(1, 3, { b: 'change' })];
  const out = styleRowsOf({ ...base, direction: d, answers });
  assert.deepEqual(out, [], 'a: agree is older than since; b: newest answer is change');
  const st = directionStatus(d, answers, members, stages, 1);
  assert.deepEqual(st.rows.map((r) => r.agreed.includes(1)), [false, false]);
  const ok = [ans(1, 3, { a: 'agree', b: 'agree' })];
  assert.deepEqual(styleRowsOf({ ...base, direction: d, answers: ok }).map((x) => x.stageId), ['a', 'b']);
  assert.equal(directionStatus(d, ok, members, stages, 1).rows[0].agreed.includes(1), true, 'row a names me, so the status counts the same agree');
});

test('directionDraft: a style id counts only when written on the kept row of that stage', () => {
  const out = directionDraft({ direction: { rows: [
    { stageId: 'a', produce: 'List', decider: '기획', done: 'Agreed', kind: '요구 목록', doneKind: '확정 메모' },
    { stageId: 'a', produce: 'Other', decider: '기획', done: 'Agreed', kind: '요구 목록', doneKind: '확정 메모', style: 'sty_aaaaaa' },
  ] } }, { stages, members });
  assert.equal(out[0].style, undefined);
  assert.deepEqual(markHabit(out, personal).applied, []);
});

test('styleRowsOf skips a decider userId whose member is disabled', () => {
  const rows = [row({ stageId: 'c', since: 1, kind: '점검 목록', doneKind: '통과 표시', decider: { userId: 2 } })];
  const off = members.map((m) => (m.userId === 2 ? { ...m, disabled: true } : m));
  const input = { ...base, direction: { rev: 1, rows }, answers: [ans(1, 1, { c: 'agree' })] };
  assert.equal(styleRowsOf(input).length, 1);
  assert.deepEqual(styleRowsOf({ ...input, members: off }), []);
});
