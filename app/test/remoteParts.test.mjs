// 폰으로 보내는 끝난 차례의 조각(기록 줄의 parts·took)과 지금 진행의 줄인 모양(docs/remote-ai.md 4·5절)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TURN_PARTS_MAX, liveView, slimEntry, slimPage, slimPart, slimTurnParts } from '../electron/remoteAi.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { finalParts, liveFeed } from '../electron/ai/feed.mjs';
import { turnFold } from '../src/lib/aiParts.js';

const tool = (i, extra = {}) => ({ id: `t${i}`, kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: `npm test -- case-${i}`, status: 'done', input: 'x'.repeat(5000), output: 'SECRET-OUT'.repeat(500), ms: 1200 + i, exit: 0, ...extra });

test('조각 줄이기: 이름·대상·상태·+/− 만 남기고 출력·입력·diff 본문·생각 글·그림 참조는 뺌(그림은 개수만)', () => {
  const ref = `${'a'.repeat(64)}.png`;
  const input = [
    { id: 'th', kind: 'thinking', text: '**파일 먼저 보기**\n비밀스러운 긴 생각 글', done: true, ms: 4200 },
    { id: 'x1', kind: 'text', text: '먼저 볼게요.' },
    tool(1, { images: [{ ref }, { ref }] }),
    { id: 'df', kind: 'diff', file: 'a.js', path: '/abs/a.js', added: 3, removed: 1, diff: '+SECRET-DIFF', status: 'done', created: true },
    { id: 'td', kind: 'todo', items: [{ text: '고치기', status: 'running' }] },
    { id: 'q', kind: 'question', state: 'answered', title: '어느 쪽?', questions: [{ id: 'q1', question: '긴 질문' }] },
    { id: 'no', kind: 'notice', tone: 'error', text: '실패' },
    { id: 'ap', kind: 'approval', approvalId: 7, tool: 'Bash', summary: '명령 실행', state: 'once', detail: 'SECRET-DETAIL' },
    { id: 'zz', kind: 'secret' },
  ];
  const { parts } = slimTurnParts({ id: 'e', type: 'ai', text: '끝', parts: input });
  assert.deepEqual(parts.map((p) => p.kind), ['thinking', 'text', 'tool', 'diff', 'todo', 'question', 'notice', 'approval']);
  assert.deepEqual(parts[0], { id: 'th', kind: 'thinking', done: true, title: '파일 먼저 보기', ms: 4200 });
  assert.deepEqual(parts[2], { id: 't1', kind: 'tool', label: '명령 실행', target: 'npm test -- case-1', status: 'done', group: 'command', images: 2, exit: 0, ms: 1201 });
  assert.deepEqual(parts[3], { id: 'df', kind: 'diff', file: 'a.js', added: 3, removed: 1, status: 'done', created: true });
  assert.deepEqual(parts[5], { id: 'q', kind: 'question', state: 'answered', title: '어느 쪽?' });
  const json = JSON.stringify(parts);
  for (const secret of ['SECRET', '비밀스러운', ref, 'input', '/abs/a.js']) assert.ok(!json.includes(secret), `${secret} 은 보내지 않음`);
});

test('조각이 없는 줄(옛 줄·내 말)은 parts 를 싣지 않아 폰이 note 한 줄을 그대로 그림', () => {
  assert.equal('parts' in slimEntry({ id: 'a', type: 'ai', text: '답' }), false);
  assert.equal('parts' in slimEntry({ id: 'a', type: 'ai', text: '답', activity: '파일 읽음' }), false);
  assert.equal('parts' in slimEntry({ id: 'm', type: 'me', text: '말', parts: [tool(1)] }), false);
  assert.deepEqual(slimTurnParts({ id: 'a', type: 'ai', text: '답', parts: [{ id: 't', kind: 'text', text: '답' }] }), {}, '답과 같은 글만 있으면 조각 없음');
});

test('한 차례에 60개까지(뒤쪽을 남기고 앞은 개수만), 크기는 작게 유지', () => {
  const parts = Array.from({ length: 150 }, (_, i) => tool(i));
  const e = slimEntry({ id: 'a', type: 'ai', text: '끝', parts, took: 192_000 });
  assert.equal(e.parts.length, TURN_PARTS_MAX);
  assert.equal(e.partsDropped, 90);
  assert.equal(e.parts[0].id, 't90');
  assert.equal(e.parts.at(-1).id, 't149');
  assert.equal(e.took, 192_000);
  assert.ok(e.note, '전체로 센 한 줄 요약(note)은 그대로');
  const size = JSON.stringify(e).length;
  assert.ok(size < 12_000, `60단계 한 줄이 12KB 안이어야 해요(지금 ${size})`);
  // 대상·이름이 길어도 한계가 있음(최악)
  const worst = slimEntry({ id: 'w', type: 'ai', text: '끝', parts: Array.from({ length: 60 }, (_, i) => tool(i, { label: 'L'.repeat(500), target: 'T'.repeat(500), id: `id-${'x'.repeat(200)}-${i}` })) });
  assert.ok(JSON.stringify(worst).length < 24_000, `최악도 24KB 안(지금 ${JSON.stringify(worst).length})`);
});

test('답이 따로 없는 줄은 끝의 글을 더 길게(밖에 두는 답), 답이 있으면 중간 글은 첫머리만. 멈춘 줄은 글을 said 로만 보냄', () => {
  const long = '가'.repeat(900);
  const noAnswer = slimTurnParts({ id: 'a', type: 'ai', text: '', parts: [tool(1), { id: 'x', kind: 'text', text: long }] });
  assert.equal(noAnswer.parts[1].text.length, 900);
  const withAnswer = slimTurnParts({ id: 'a', type: 'ai', text: '최종 답', parts: [{ id: 'x', kind: 'text', text: long }, tool(1)] });
  assert.equal(withAnswer.parts[0].text.length, 160);
  const stopped = slimEntry({ id: 's', type: 'error', stopped: true, text: '멈췄어요', parts: [tool(1), { id: 'x', kind: 'text', text: '쓰던 답' }] });
  assert.deepEqual(stopped.parts.map((p) => p.kind), ['tool']);
  assert.equal(stopped.said, '쓰던 답');
});

test('차례의 일이 폰에서도 Mac 과 같이 접힘(turnFold 에 줄인 조각을 그대로 넣음), ACP 차례 포함', () => {
  const feed = liveFeed();
  const tr = updateTranslator(feed, { cwd: '/WORK' });
  tr({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '파일을 먼저 본다' } });
  tr({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '먼저 읽어 볼게요.' } });
  for (const u of JSON.parse(readFileSync(new URL('./fixtures/acp-kiro-tools.json', import.meta.url), 'utf8'))) tr(u);
  tr({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '다 고쳤어요.' } });
  const e = slimEntry({ id: 'acp1', type: 'ai', text: '다 고쳤어요.', parts: finalParts(feed.parts(), '다 고쳤어요.'), took: 75_000 });
  const { work, after } = turnFold(e.parts, { mode: 'compact', answer: true });
  assert.deepEqual(work.map((p) => p.kind), ['thinking', 'text', 'tool', 'diff', 'tool']);
  assert.deepEqual(after, []);
  assert.equal(e.took, 75_000);
});

test('기록 한 쪽(30줄)의 조각이 예산을 넘으면 오래된 줄부터 조각을 뺌(note 는 남음), 내 말 시각으로 took 을 채움', () => {
  const at = (s) => new Date(Date.UTC(2026, 11, 8, 3, 0, s)).toISOString();
  const entries = [];
  for (let i = 0; i < 30; i++) {
    entries.push({ id: `m${i}`, type: 'me', text: `질문 ${i}`, at: at(i * 100) });
    entries.push({ id: `a${i}`, type: 'ai', text: `답 ${i}`, at: at(i * 100 + 40), parts: Array.from({ length: 60 }, (_, k) => tool(k, { id: `p${i}-${k}` })) });
  }
  const page = slimPage(entries);
  const withParts = page.filter((e) => e.parts);
  assert.ok(withParts.length > 0 && withParts.length < 30, `일부만 조각을 가짐(${withParts.length}줄)`);
  assert.equal(page.at(-1).parts?.length, 60, '가장 새 줄은 조각이 있음');
  assert.ok(page.every((e) => e.type !== 'ai' || e.note), '조각이 빠진 줄도 note 가 있음');
  assert.equal(page.find((e) => e.id === 'a0').took, 40_000, 'took 이 없으면 내 말 시각부터');
  assert.ok(JSON.stringify(page.map((e) => e.parts || [])).length <= 60_000 + 12_000);
});

test('지금 진행: 조각 60개까지·시작 뒤 흐른 시간(elapsed)을 싣고, 새 조각에 parent·생각 제목이 있음', () => {
  const parts = Array.from({ length: 75 }, (_, i) => ({ id: `t${i}`, kind: 'tool', label: 'x', target: 'y', status: 'done', group: 'read', ...(i === 74 ? { parent: 'ag1' } : {}) }));
  const v = liveView({ streamId: 's1', kind: 'chat', startedAt: 1_000_000, parts }, 1_063_000);
  assert.equal(v.parts.length, TURN_PARTS_MAX);
  assert.equal(v.partsDropped, 15);
  assert.equal(v.elapsed, 63_000);
  assert.equal(v.startedAt, 1_000_000);
  assert.equal(v.parts.at(-1).parent, 'ag1');
  assert.equal(liveView({ streamId: 's', parts: [] }).elapsed, undefined, '시작을 모르면 elapsed 없음');
  assert.deepEqual(slimPart({ id: 'th', kind: 'thinking', text: '**계획 세우기**\n긴 글', done: false }), { id: 'th', kind: 'thinking', done: false, title: '계획 세우기' });
});
