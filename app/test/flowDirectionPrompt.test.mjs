// Channel direction in the brief, plan and work prompts, the quote check and the JSON readers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasFlowInput } from '../electron/flowGate.mjs';
import { briefPrompt, checkDirectionDiff, checkDirectionQuotes, planGrounds, planPrompt, quoteGrounds, workPrompt } from '../electron/flow.mjs';
import { directionDiff, directionDraft } from '../electron/flowBrief.mjs';

const stages = [
  { id: 'a', label: '요구 정리', roles: ['기획'] },
  { id: 'b', label: '시안', roles: ['디자인'] },
];
const members = [
  { userId: 1, name: '민수', role: '기획' },
  { userId: 2, name: '지아', role: '디자인' },
];
const guide = '환불 규정은 이번 범위가 아니에요. 시안은 두 가지를 만들어요.';
const rows = [
  { stageId: 'a', produce: '요구 목록 1장', decider: { role: '기획' }, done: '기획이 목록을 확정', quotes: [], certainty: 'sure', since: 1 },
  { stageId: 'b', produce: '화면 시안 2안', decider: { userId: 2 }, done: '1안을 고름', quotes: [], certainty: 'guess', since: 1 },
];
const direction = { rev: 1, rows };
const room = (over = {}) => ({ kind: 'feature', stage: 'a', stageSeq: 1, stages, aiGuide: guide, link: '', ...over });
const snap = (over = {}) => ({ room: room(over), members, tasks: [], messages: [], directionAnswers: [] });
const task = { id: 5, stageId: 'a', title: '요구 목록', status: 'doing', ownerId: 1, authors: {} };

test('quoteGrounds: finds a guide quote, and returns null for a missing one', () => {
  assert.ok(quoteGrounds('환불 규정은 이번 범위가 아니에요', room(), []).fromGuide);
  assert.equal(quoteGrounds('없는 문장입니다 정말로', room(), []), null);
});

test('planGrounds unchanged after extracting quoteGrounds', () => {
  const brief = '[요구사항]\n- 시안\n[빈칸]\n- 시안 두 가지 | 원문: "시안은 두 가지를 만들어요"\n- 지어낸 일 | 원문: "없는 문장입니다 정말로"\n- 환불 | 원문: "환불 규정은 이번 범위가 아니에요"\n[외부 대기]\n없음\n[못 읽은 것]\n없음';
  const out = planGrounds(brief, room(), []);
  assert.deepEqual(out.map((g) => [g.id, g.title, g.quote]), [['G1', '시안 두 가지', '시안은 두 가지를 만들어요'], ['G2', '환불', '환불 규정은 이번 범위가 아니에요']]);
});

test('checkDirectionQuotes drops a quote missing from guide and excerpts and marks the row guess', () => {
  const sure = { ...rows[0], certainty: 'sure', quotes: [{ src: 'x', text: '환불 규정은 이번 범위가 아니에요' }, { src: 'x', text: '지어낸 문장입니다 정말로' }] };
  const fake = { ...rows[1], certainty: 'sure', quotes: [{ src: 'x', text: '지어낸 문장입니다 정말로' }] };
  const [a, b] = checkDirectionQuotes([sure, fake], room(), []);
  assert.deepEqual(a.quotes, [{ src: 'guide', text: '환불 규정은 이번 범위가 아니에요' }]);
  assert.equal(a.certainty, 'sure');
  assert.deepEqual(b.quotes, []);
  assert.equal(b.certainty, 'guess');
  const doc = checkDirectionQuotes([{ ...rows[0], quotes: [{ src: 'x', text: '링크 문서에만 있는 문장입니다' }] }], room({ link: 'https://docs.example.test/a' }),
    [{ url: 'https://docs.example.test/a', text: '링크 문서에만 있는 문장입니다 그리고 이어지는 말', input: '' }]);
  assert.deepEqual(doc[0].quotes, [{ src: 'https://docs.example.test/a', text: '링크 문서에만 있는 문장입니다' }]);
});

test('checkDirectionQuotes ignores the reported-link fallback', () => {
  const link = 'https://docs.example.test/unread';
  const row = { ...rows[0], certainty: 'sure', quotes: [{ src: link, text: '읽지 못한 문서의 문장입니다' }] };
  const [out] = checkDirectionQuotes([row], room({ link }), []);
  assert.deepEqual(out.quotes, []);
  assert.equal(out.certainty, 'guess');
  // planGrounds still trusts an unread link with an empty unread section (unchanged behavior)
  const brief = '[요구사항]\n- a\n[빈칸]\n- 문서 정리 | 원문: "읽지 못한 문서의 문장입니다"\n[외부 대기]\n없음\n[못 읽은 것]\n없음';
  assert.equal(planGrounds(brief, room({ link }), []).length, 1);
});

test('briefPrompt draft asks for direction.rows; with direction asks only diff; personal [] adds nothing', () => {
  const base = { snap: snap(), meId: 1 };
  const plain = briefPrompt(base);
  assert.ok(!/direction/.test(plain));
  const draft = briefPrompt({ ...base, draft: true, personal: [] });
  assert.match(draft, /direction\.rows/);
  assert.match(draft, /한 글자도 바꾸지 않고/);
  assert.match(draft, /guess/);
  assert.ok(!/direction\.diff/.test(draft));
  assert.ok(!/my_style_/.test(draft));
  assert.match(briefPrompt({ ...base, draft: true, personal: [{ stageId: 'a', styleId: 'sty_aaaaaa', produceKind: '요구 목록', deciderRole: '기획', doneKind: '' }] }), /<my_style_[0-9a-z]+>[\s\S]*style: sty_aaaaaa/);
  const diff = briefPrompt({ ...base, direction, draft: true });
  assert.match(diff, /방향을 다시 만들지 않습니다/);
  assert.match(diff, /direction\.diff/);
  assert.ok(!/direction\.rows/.test(diff));
  assert.ok(diff.includes('요구 목록 1장') && !diff.includes('화면 시안 2안'), 'only the current stage row is compared');
});

test('directionDraft maps names and roles; directionDiff: missing block → null, empty list → []', () => {
  const json = { direction: { rows: [
    { stageId: 'a', produce: '요구 목록', decider: '민수', done: '확정', quotes: ['환불 규정은 이번 범위가 아니에요'], certainty: 'sure' },
    { stageId: 'zz', produce: '모르는 단계', decider: '기획' },
    { stageId: 'b', produce: '시안', decider: '디자인', done: '', quotes: [], certainty: 'wat' },
  ] } };
  const out = directionDraft(json, { stages, members });
  assert.deepEqual(out.map((r) => [r.stageId, r.decider, r.certainty]), [['a', { userId: 1 }, 'sure'], ['b', { role: '디자인' }, 'guess']]);
  assert.equal(out[0].quotes[0].text, '환불 규정은 이번 범위가 아니에요');
  assert.equal(directionDraft({}, { stages, members }), null);
  assert.equal(directionDraft({ direction: { rows: [] } }, { stages, members }), null);
  assert.equal(directionDiff({}, 'a'), null);
  assert.equal(directionDiff(null, 'a'), null);
  assert.deepEqual(directionDiff({ direction: { diff: [] } }, 'a'), []);
  const diff = directionDiff({ direction: { diff: [
    { stageId: 'a', field: 'done', says: '디자인 확인까지', quote: '시안은 두 가지를 만들어요' },
    { stageId: 'b', field: 'done', says: '다른 단계', quote: '' },
    { stageId: 'a', field: 'bogus', says: 'x', quote: '' },
  ] } }, 'a');
  assert.deepEqual(diff, [{ stageId: 'a', field: 'done', says: '디자인 확인까지', quote: '시안은 두 가지를 만들어요' }]);
});

test('planPrompt puts [질문] @decider when the decider is not me, and nothing without a direction', () => {
  const plain = planPrompt({ snap: snap(), meId: 1 });
  assert.ok(!/이 채널의 방향/.test(plain));
  const mine = planPrompt({ snap: snap(), meId: 1, direction });
  assert.match(mine, /만들 것: 요구 목록 1장/);
  assert.match(mine, /끝의 모습: 기획이 목록을 확정/);
  assert.match(mine, /제안\(합의 전\)/);
  assert.ok(!/\[질문\] @그 사람/.test(mine), 'I decide this row');
  const other = planPrompt({ snap: snap({ stage: 'b' }), meId: 1, direction });
  assert.match(other, /\[질문\] @그 사람/);
  assert.match(other, /정할 사람: 지아/);
  const vacant = planPrompt({ snap: snap(), meId: 1, direction: { rev: 1, rows: [{ ...rows[0], decider: { role: '' } }, rows[1]] } });
  assert.match(vacant, /정할 사람이 비어 있습니다/);
});

test('workPrompt puts done inside flow_input', () => {
  const text = workPrompt({ snap: snap(), meId: 1, task, direction });
  const m = /<flow_input_([0-9a-f]+)>\n([^]*?)\n<\/flow_input_\1>/g;
  const fenced = [...text.matchAll(m)].map((x) => x[2]);
  assert.ok(fenced.some((f) => f.includes('끝의 모습: 기획이 목록을 확정')));
  assert.match(text, /완료 기준으로 삼습니다/);
  assert.ok(!/끝의 모습: 기획이/.test(workPrompt({ snap: snap(), meId: 1, task })));
});

test('prompt text has no platform names', () => {
  const all = [briefPrompt({ snap: snap(), meId: 1, draft: true }), briefPrompt({ snap: snap(), meId: 1, direction }), planPrompt({ snap: snap(), meId: 1, direction }), workPrompt({ snap: snap(), meId: 1, task, direction })].join('\n');
  assert.ok(!/claude|codex|gemini|openai|anthropic|\bacp\b/i.test(all));
});

test('workPrompt: the direction fence is flow_input only when the channel is shared', () => {
  const plain = workPrompt({ snap: snap(), meId: 1, task, shared: false });
  assert.ok(!hasFlowInput(plain), 'baseline has no foreign fence');
  assert.ok(!hasFlowInput(workPrompt({ snap: snap(), meId: 1, task, direction, shared: false })));
  assert.ok(hasFlowInput(workPrompt({ snap: snap(), meId: 1, task, direction, shared: true })));
});

test('vacant deciders: unheld role, non-member userId, and the solo rule', () => {
  const at = (decider, over = {}, meId = 1) => planPrompt({ snap: { ...snap({ stage: 'a' }), ...over }, meId, direction: { rev: 1, rows: [{ ...rows[0], decider }, rows[1]] } });
  assert.match(at({ role: '법무' }), /정할 사람이 비어 있습니다/);
  assert.match(at({ userId: 99 }), /정할 사람이 비어 있습니다/);
  assert.ok(!/\[질문\] @그 사람/.test(at({ role: '법무' })));
  const solo = { members: [members[0]] };
  assert.ok(!/정할 사람이 비어 있습니다|\[질문\] @그 사람/.test(at({ role: '법무' }, solo)));
  assert.ok(!/정할 사람이 비어 있습니다|\[질문\] @그 사람/.test(at({ userId: 99 }, solo)));
  const out = directionDraft({ direction: { rows: [{ stageId: 'a', produce: 'x', decider: { userId: 99 } }] } }, { stages, members });
  assert.deepEqual(out[0].decider, { role: '' });
  assert.deepEqual(directionDraft({ direction: { rows: [{ stageId: 'a', produce: 'x', decider: { userId: 2 } }] } }, { stages, members })[0].decider, { userId: 2 });
});

test('directionDraft: an unknown decider falls back to the stage role; the prompt asks for a name', () => {
  const st = [{ id: 'a', label: '기획', roles: ['기획'] }, { id: 'b', label: '완료', roles: [] }];
  const out = directionDraft({ direction: { rows: [{ stageId: 'a', produce: 'x', decider: '' }, { stageId: 'b', produce: 'y', decider: '' }] } }, { stages: st, members });
  assert.deepEqual(out.map((r) => r.decider), [{ role: '기획' }, { role: '' }]);
  assert.match(briefPrompt({ snap: snap(), meId: 1, draft: true }), /구성원 이름 하나를 적습니다/);
});

test('checkDirectionDiff: real quote verified, invented quote dropped and marked guess', () => {
  const diff = [
    { stageId: 'a', field: 'done', says: '시안 두 가지', quote: '시안은 두 가지를 만들어요' },
    { stageId: 'a', field: 'done', says: '지어낸 것', quote: '지어낸 문장입니다 정말로' },
  ];
  const [real, fake] = checkDirectionDiff(diff, room(), []);
  assert.deepEqual([real.quote, real.src, real.certainty], ['시안은 두 가지를 만들어요', 'guide', 'sure']);
  assert.deepEqual([fake.quote, fake.certainty, fake.says], ['', 'guess', '지어낸 것']);
  assert.equal(checkDirectionDiff(null, room(), []), null);
  assert.deepEqual(checkDirectionDiff([], room(), []), []);
  const link = 'https://docs.example.test/unread';
  assert.equal(checkDirectionDiff([{ ...diff[1], quote: '읽지 못한 문서의 문장입니다' }], room({ link }), [])[0].certainty, 'guess');
});

test('a done row can quote a completion-criteria clause and stays firm; planGrounds still filters it', () => {
  const doneGuide = { aiGuide: '시안을 만든다. 완료 기준은: 1안을 고르면 끝난다.' };
  const row = { ...rows[0], certainty: 'sure', quotes: [{ src: 'x', text: '완료 기준은: 1안을 고르면 끝난다.' }] };
  const [out] = checkDirectionQuotes([row], room(doneGuide), []);
  assert.equal(out.certainty, 'sure');
  assert.equal(out.quotes.length, 1);
  assert.equal(quoteGrounds('완료 기준은: 1안을 고르면 끝난다.', room(doneGuide), []), null);
  const excl = checkDirectionQuotes([row], room({ aiGuide: '완료 기준은: 1안을 고르면 끝난다. 환불은 제외한다.' }), []);
  assert.equal(excl[0].certainty, 'sure');
});

test('briefPrompt with a direction but no row for the stage omits the already-set sentence', () => {
  const text = briefPrompt({ snap: snap({ stage: 'zz', stages: [...stages, { id: 'zz', label: '끝' }] }), meId: 1, direction });
  assert.ok(!/이미 정해져 있습니다/.test(text));
});
