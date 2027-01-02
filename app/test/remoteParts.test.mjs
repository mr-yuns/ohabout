// 폰으로 보내는 끝난 차례의 조각(기록 줄의 parts·took)과 지금 진행의 줄인 모양(docs/remote-ai.md 4·5절)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGE_BYTES, PARTS_TEXT_MAX, STEP_IN_BYTES, STEP_OUT_BYTES, TURN_PARTS_MAX, capParts, clipStepText, liveView, slimEntry, slimPage, slimPart, slimTurnParts } from '../electron/remoteAi.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { finalParts, liveFeed } from '../electron/ai/feed.mjs';
import { flowTurn } from '../src/lib/turnProgress.js';

const tool = (i, extra = {}) => ({ id: `t${i}`, kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: `npm test -- case-${i}`, status: 'done', input: 'x'.repeat(5000), output: 'SECRET-OUT'.repeat(500), ms: 1200 + i, exit: 0, ...extra });

// 입력·출력을 뺀 조각(크기 셈용)
const noIO = (list) => list.map(({ input, output, ...rest }) => rest);

test('조각 줄이기: 이름·대상·상태·+/− 만 남기고 생각 글·큰 diff 는 빼고 more 만(그림은 참조만, 폰도 낸 일 아래 제자리에). 입력·출력은 명령 단계만 앞뒤를 남겨 실음', () => {
  const ref = `${'a'.repeat(64)}.png`;
  const input = [
    { id: 'th', kind: 'thinking', text: '**파일 먼저 보기**\n비밀스러운 긴 생각 글', done: true, ms: 4200 },
    { id: 'x1', kind: 'text', text: '먼저 볼게요.' },
    tool(1, { images: [{ ref }, { ref }, { ref: '../x.png' }] }),
    { id: 'rd', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', status: 'done', input: '/abs/a.js', output: 'SECRET-READ' },
    { id: 'df', kind: 'diff', file: 'a.js', path: '/abs/a.js', added: 3, removed: 1, diff: '+SECRET-DIFF', status: 'done', created: true },
    { id: 'td', kind: 'todo', items: [{ text: '고치기', status: 'running' }] },
    { id: 'q', kind: 'question', state: 'answered', title: '어느 쪽?', questions: [{ id: 'q1', question: '긴 질문' }] },
    { id: 'no', kind: 'notice', tone: 'error', text: '실패' },
    { id: 'ap', kind: 'approval', approvalId: 7, tool: 'Bash', summary: '명령 실행', state: 'once', detail: 'SECRET-DETAIL' },
    { id: 'zz', kind: 'secret' },
  ];
  const { parts } = slimTurnParts({ id: 'e', type: 'ai', text: '끝', parts: input });
  assert.deepEqual(parts.map((p) => p.kind), ['thinking', 'text', 'tool', 'tool', 'diff', 'todo', 'question', 'notice', 'approval']);
  assert.deepEqual(parts[0], { id: 'p1', kind: 'thinking', done: true, title: '파일 먼저 보기', ms: 4200, more: true }, '생각 글은 폰이 펼칠 때 turn.part 로');
  // 명령 단계: 명령(2KB 까지)과 출력(앞뒤만)
  assert.deepEqual(parts[2], { id: 'p3', kind: 'tool', tool: 'Bash', label: '명령 실행', target: 'npm test -- case-1', status: 'done', group: 'command', ref: 't1', images: [ref, ref], exit: 0, ms: 1201, // ref: 작업판의 명령 줄과 이음
    input: clipStepText('x'.repeat(5000), { lines: 20, bytes: STEP_IN_BYTES }), output: 'SECRET-OUT'.repeat(500), more: true }); // 명령이 잘려 나머지가 Mac 에 있음
  assert.ok(Buffer.byteLength(parts[2].input) <= STEP_IN_BYTES && parts[2].input.includes('…'), '긴 명령은 앞뒤만');
  // 다른 단계(파일 읽기)는 입력·출력을 싣지 않음
  assert.deepEqual(parts[3], { id: 'p4', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.js', status: 'done', group: 'read', more: true });
  // 작은 diff 는 바로(폰이 줄마다 그림). 경로는 싣지 않아요
  assert.deepEqual(parts[4], { id: 'p5', kind: 'diff', file: 'a.js', added: 3, removed: 1, status: 'done', created: true, diff: '+SECRET-DIFF' });
  assert.deepEqual(parts[6], { id: 'p7', kind: 'question', ref: 'q', state: 'answered', title: '어느 쪽?' });
  const json = JSON.stringify(parts);
  for (const secret of ['SECRET-READ', 'SECRET-DETAIL', '비밀스러운', '/abs/a.js', '../x.png']) assert.ok(!json.includes(secret), `${secret} 은 보내지 않음`);
  assert.equal(parts.filter((p) => 'input' in p || 'output' in p).length, 1, '입력·출력은 명령 단계 하나에만');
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
  assert.equal(e.parts[0].id, 'p1', '번호는 차례 안에서 새로 매김');
  assert.equal(e.parts.length, 60);
  assert.deepEqual(e.counts.kinds, [['command', 150]], '앞을 뺀 차례는 전체로 센 종류별 개수를 보냄(폰이 자기 언어로 요약)');
  assert.equal(e.took, 192_000);
  assert.ok(e.note, '전체로 센 한 줄 요약(note)은 그대로');
  const size = JSON.stringify({ ...e, parts: noIO(e.parts) }).length;
  assert.ok(size < 12_000, `60단계 한 줄(입력·출력 빼고)이 12KB 안이어야 해요(지금 ${size})`);
  // 명령 출력은 한 줄에 48KB 까지(새 단계부터), 넘는 오래된 단계는 출력 없이
  const io = Buffer.byteLength(JSON.stringify(e)) - Buffer.byteLength(JSON.stringify({ ...e, parts: noIO(e.parts) }));
  assert.ok(io > 0 && io <= 48 * 1024, `입력·출력 합 ${io}`);
  assert.equal(typeof e.parts.at(-1).output, 'string', '가장 새 단계는 출력이 있음');
  assert.equal(e.parts[0].output, undefined, '자리가 모자란 오래된 단계는 출력 없음');
  // 대상·이름이 길어도 한계가 있음(최악)
  const worst = slimEntry({ id: 'w', type: 'ai', text: '끝', parts: Array.from({ length: 60 }, (_, i) => tool(i, { label: 'L'.repeat(500), target: 'T'.repeat(500), id: `id-${'x'.repeat(200)}-${i}` })) });
  assert.ok(JSON.stringify({ ...worst, parts: noIO(worst.parts) }).length < 24_000, `최악도 24KB 안(지금 ${JSON.stringify(worst).length})`);
  assert.ok(Buffer.byteLength(JSON.stringify(worst)) < 24_000 + 48 * 1024);
});

// 쓴 글 조각의 JSON 바이트 합(첫머리로 줄인 것까지)
const saidBytes = (parts) => parts.filter((p) => p.kind === 'text').reduce((n, p) => n + Buffer.byteLength(JSON.stringify(p.text)), 0);

test('중간 글도 Mac 처럼 온전히 보냄. 멈춘 줄은 쓴 글과 한 일을 그 자리에, said 도 함께', () => {
  const long = '가'.repeat(900);
  for (const text of ['', '최종 답']) {
    const { parts } = slimTurnParts({ id: 'a', type: 'ai', text, parts: [{ id: 'x0', kind: 'text', text: long }, tool(1), { id: 'x', kind: 'text', text: long }] });
    assert.deepEqual([parts[0].text, parts[2].text], [long, long]);
    assert.deepEqual([parts[0].cut, parts[2].cut], [undefined, undefined]);
  }
  const stopped = slimEntry({ id: 's', type: 'error', stopped: true, text: '멈췄어요', parts: [tool(1), { id: 'x', kind: 'text', text: '쓰던 답' }] });
  assert.deepEqual(stopped.parts.map((p) => p.kind), ['tool', 'text']);
  assert.equal(stopped.said, '쓰던 답');
});

test('글 하나는 상한까지, 다 합친 자리가 모자라면 새 글부터 온전히 두고 오래된 글은 첫머리만(cut)', () => {
  const [one] = slimTurnParts({ type: 'ai', text: '끝', parts: [{ id: 'x', kind: 'text', text: 'a'.repeat(PARTS_TEXT_MAX + 5000) }] }).parts;
  assert.deepEqual([one.text.length, one.cut], [PARTS_TEXT_MAX, true]);
  const full = '가'.repeat(10000); // 글 하나 30KB, 한 차례의 자리는 60KB
  const { parts } = slimTurnParts({ type: 'ai', text: '끝', parts: Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, kind: 'text', text: full })) });
  assert.deepEqual(parts.slice(3).map((p) => [p.text.length, p.cut]), [[10000, undefined], [10000, undefined]], '새 글 둘은 온전히');
  assert.ok(parts[2].text.length > 160 && parts[2].text.length < 10000 && parts[2].cut, '그 앞 글은 들어가는 데까지');
  assert.deepEqual(parts.slice(0, 2).map((p) => [p.text.length, p.cut]), [[160, true], [160, true]]);
  assert.ok(saidBytes(parts) <= 60 * 1024 + 5 * 500);
});

test('단계가 많아도 쓴 글은 빠지지 않음: 글과 단계를 따로 60개까지', () => {
  const list = [{ id: 'say', kind: 'text', text: '먼저 볼게요' }, ...Array.from({ length: 100 }, (_, i) => ({ id: `k${i}`, kind: 'tool', status: 'done' }))];
  const { parts, dropped } = capParts(list);
  assert.equal(parts[0].id, 'say');
  assert.deepEqual([parts.length, dropped.length], [61, 40]);
  const many = capParts(Array.from({ length: 200 }, (_, i) => ({ id: `x${i}`, kind: 'text', text: 'a' })));
  assert.deepEqual([many.parts.length, many.parts.at(-1).id], [60, 'x199']);
});

test('기록 한 쪽의 최악(아주 긴 답과 중간 글이 줄마다): 보낼 수 있는 크기를 넘지 않고, 새 줄의 답부터 온전히', () => {
  const at = (s) => new Date(Date.UTC(2026, 11, 8, 3, 0, s)).toISOString();
  const huge = '가'.repeat(20000);
  const entries = [];
  for (let i = 0; i < 30; i++) {
    entries.push({ id: `m${i}`, type: 'me', text: huge, at: at(i * 100) });
    entries.push({ id: `a${i}`, type: i % 7 ? 'ai' : 'error', ...(i % 7 ? {} : { stopped: true }), text: huge, at: at(i * 100 + 40), parts: [...Array.from({ length: 5 }, (_, k) => ({ id: `x${k}`, kind: 'text', text: huge })), tool(1), tool(2)] });
  }
  const page = slimPage(entries);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= PAGE_BYTES, `${Buffer.byteLength(JSON.stringify(page))} / ${PAGE_BYTES}`);
  assert.equal(page.length, 60);
  assert.equal(page.at(-1).text.length, 20000, '가장 새 답은 온전히');
  assert.ok(page[0].text.length < 1000 && page[0].text.length >= 300, `오래된 줄은 짧게(${page[0].text.length}자)`);
  // 줄이 많아도 긴 답이 새것이면 줄 수로 똑같이 나눠 자르지 않아요
  const short = Array.from({ length: 29 }, (_, i) => ({ id: `s${i}`, type: 'ai', at: at(i), text: '네' }));
  assert.equal(slimPage([...short, { id: 'last', type: 'ai', at: at(99), text: '가'.repeat(12000) }]).at(-1).text.length, 12000);
});

test('60개 줄이기: 마지막 할 일·기다리는 승인·돌고 있는 조각·부모는 늘 남기고, 도구·sub 표시는 기록에도 남음', () => {
  const list = [{ id: 'ag', kind: 'tool', label: '보조', status: 'running' }, { id: 'td', kind: 'todo', items: [] }, { id: 'ap', kind: 'approval', state: 'pending' },
    ...Array.from({ length: 100 }, (_, i) => ({ id: `k${i}`, kind: 'tool', status: 'done', ...(i === 99 ? { parent: 'old' } : {}) })), { id: 'old', kind: 'tool', status: 'done' }];
  // 부모는 목록 뒤에 있어도 byId 로 찾아 남김
  const { parts, dropped } = capParts(list, 10);
  const ids = parts.map((p) => p.id);
  for (const id of ['ag', 'td', 'ap', 'k99', 'old']) assert.ok(ids.includes(id), id);
  assert.equal(parts.length + dropped.length, list.length);
  assert.ok(parts.length <= 12);
  const e = slimTurnParts({ id: 'a', type: 'ai', text: '끝', parts: [{ id: 'g', kind: 'tool', tool: 'Task', label: 'x', group: 'agent', status: 'done' }, { id: 'c', kind: 'tool', tool: 'Bash', label: 'x', group: 'command', sub: true, parent: 'g', status: 'done', ms: 2000 }] });
  assert.equal(e.parts[0].tool, 'Task');
  assert.deepEqual([e.parts[1].sub, e.parts[1].parent, e.parts[1].tool], [true, 'p1', 'Bash'], 'parent 도 새 번호로');
});

test('기록 한 쪽: 안 들어가는 큰 줄 하나가 더 오래된 줄의 조각을 지우지 않음(건너뛰고 계속)', () => {
  const at = (s) => new Date(Date.UTC(2026, 11, 8, 3, 0, s)).toISOString();
  const rows = (n, len) => Array.from({ length: n }, (_, k) => tool(k, { target: 'T'.repeat(len), id: `r${k}` }));
  const entries = [
    { id: 'm0', type: 'me', text: 'q', at: at(0) }, { id: 'a0', type: 'ai', text: '답', at: at(5), parts: rows(3, 20) },
    { id: 'm1', type: 'me', text: 'q', at: at(10) }, { id: 'a1', type: 'ai', text: '답', at: at(15), parts: rows(60, 120) },
    { id: 'm2', type: 'me', text: 'q', at: at(20) }, { id: 'a2', type: 'ai', text: '답', at: at(25), parts: rows(3, 20) },
  ];
  const page = slimPage(entries, { room: 9_000 });
  const by = Object.fromEntries(page.map((e) => [e.id, e]));
  assert.ok(by.a2.parts && by.a0.parts, '작은 줄은 새것·옛것 모두 들어감');
  assert.equal(by.a1.parts, undefined, '큰 줄만 조각 없음');
  assert.ok(by.a1.note);
});

test('차례의 흐름이 폰에서도 Mac 과 같음(flowTurn 에 줄인 조각을 그대로 넣음), ACP 차례 포함', () => {
  const feed = liveFeed();
  const tr = updateTranslator(feed, { cwd: '/WORK' });
  tr({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '파일을 먼저 본다' } });
  tr({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '먼저 읽어 볼게요.' } });
  for (const u of JSON.parse(readFileSync(new URL('./fixtures/acp-kiro-tools.json', import.meta.url), 'utf8'))) tr(u);
  tr({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '다 고쳤어요.' } });
  const e = slimEntry({ id: 'acp1', type: 'ai', text: '다 고쳤어요.', parts: finalParts(feed.parts(), '다 고쳤어요.'), took: 75_000 });
  assert.deepEqual(flowTurn(e.parts).map((b) => [b.kind, b.parts.map((p) => p.kind)]), [['show', ['text']], ['steps', ['tool', 'diff', 'tool']]]);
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
  assert.ok(JSON.stringify(page.map((e) => noIO(e.parts || []))).length <= 60_000 + 12_000);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= PAGE_BYTES, '쪽 전체는 보낼 수 있는 크기 안');
  // 명령 출력은 조각을 다 얹고 남은 자리에 새 줄·새 단계부터: 가장 새 줄의 마지막 단계는 출력이 있고, 오래된 줄은 출력 없음
  assert.equal(typeof page.at(-1).parts.at(-1).output, 'string');
  const oldest = withParts[0];
  assert.ok(oldest.parts.every((p) => p.output === undefined), '오래된 줄은 출력 없이(폰은 "Mac에서 볼 수 있어요")');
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
  assert.deepEqual(slimPart({ id: 'th', kind: 'thinking', text: '**계획 세우기**\n긴 글', done: false }), { id: 'th', kind: 'thinking', done: false, title: '계획 세우기', more: true });
});

test('지금 진행(watch 의 live): 명령 단계의 출력은 새 단계부터 24KB 까지, 넘는 오래된 단계는 출력 없이', () => {
  const v = liveView({ streamId: 's', parts: Array.from({ length: 10 }, (_, i) => tool(i, { output: `${i}`.repeat(STEP_OUT_BYTES) })) });
  const withOut = v.parts.filter((p) => typeof p.output === 'string');
  assert.ok(withOut.length > 0 && withOut.length < 10);
  assert.equal(withOut.at(-1).id, 't9', '가장 새 단계는 출력이 있음');
  assert.equal(v.parts[0].output, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(v.parts)) - Buffer.byteLength(JSON.stringify(noIO(v.parts))) <= 24 * 1024);
});

test('지금 도는 긴 차례도 보낼 수 있는 크기: 새 글부터 온전히, 지금 쓰는 글은 자르지 않음(폰이 길이로 이어 붙임)', () => {
  const list = Array.from({ length: 70 }, (_, i) => [{ id: `x${i}`, kind: 'text', text: '가'.repeat(1200) }, tool(i, { group: 'command', input: '명'.repeat(900), output: '출'.repeat(4000), target: '긴'.repeat(300) })]).flat();
  const live = liveView({ streamId: 's', kind: 'chat', startedAt: 1, parts: list });
  assert.ok(Buffer.byteLength(JSON.stringify(live)) < PAGE_BYTES * 0.75, `${Buffer.byteLength(JSON.stringify(live))}`);
  const texts = live.parts.filter((p) => p.kind === 'text');
  assert.deepEqual([texts.length, texts.at(-1).text.length, texts.at(-1).cut, texts[0].cut], [60, 1200, undefined, true]);
  const writing = liveView({ streamId: 's', parts: [...list, { id: 'now', kind: 'text', text: '나'.repeat(25000) }] });
  assert.deepEqual([writing.parts.at(-1).text.length, writing.parts.at(-1).cut], [25000, undefined]);
  // 보조 에이전트의 긴 글이 많아도 안에 들고, 뺀 번호를 모두 알려요
  const kids = liveView({ streamId: 's', parts: [tool(999, { status: 'running', id: 'ag' }), ...Array.from({ length: 50 }, (_, i) => ({ id: `k${i}`, kind: 'text', text: '가'.repeat(3000), sub: true, parent: 'ag' }))] });
  assert.ok(Buffer.byteLength(JSON.stringify(kids)) < PAGE_BYTES * 0.75);
  assert.equal(kids.partsDropped, kids.droppedIds.length);
  assert.equal(kids.parts.length + kids.partsDropped, 51);
});

test('글을 줄일 때 자리를 다 쓰고, 이모지를 반으로 자르지 않음', () => {
  const mixed = `${'a'.repeat(9000)}${'가'.repeat(18000)}`; // 앞뒤의 글자당 바이트가 다름
  const { parts } = slimTurnParts({ type: 'ai', text: '끝', parts: [{ id: 'a', kind: 'text', text: mixed.slice(0, 20000) }, { id: 'b', kind: 'text', text: '나'.repeat(12000) }] });
  assert.ok(parts[0].cut && parts[0].text.length > 5000, `${parts[0].text.length}`);
  assert.ok(60 * 1024 - saidBytes(parts) < 600, `남긴 자리 ${60 * 1024 - saidBytes(parts)}`);
  const emoji = slimTurnParts({ type: 'ai', text: '끝', parts: [{ id: 'a', kind: 'text', text: `x${'😀'.repeat(9000)}` }, ...Array.from({ length: 2 }, (_, i) => ({ id: `b${i}`, kind: 'text', text: '가'.repeat(10200) }))] }, { text: 61300 }).parts[0];
  assert.ok(emoji.cut);
  assert.equal(emoji.text, emoji.text.toWellFormed());
});
