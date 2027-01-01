// 간단히 보기의 진행 화면 그리기(design/agent-progress): 글은 그대로·글 사이의 일은 한 줄·할 일 카드·펼친 목록
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { t } from '../core/i18n/index.mjs';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = resolve(root, 'test', `.tmp-turnProgressUi-${process.pid}.mjs`);
test.after(() => rmSync(out, { force: true }));
await build({
  stdin: { contents: `
    export { renderToStaticMarkup } from 'react-dom/server';
    export { createElement } from 'react';
    export { ProgressCard, TurnFlow, StepList, StepsLine } from './src/components/TurnProgress.jsx';
    export { FindQuery, AgentOpen, FileOpener } from './src/components/AiParts.jsx';
    export { progressCard, stepsLine } from './src/lib/turnProgress.js';
  `, resolveDir: root, loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
});
const M = await import(pathToFileURL(out).href);
const { createElement: h, renderToStaticMarkup: html } = M;
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const tool = (id, group, target, x = {}) => ({ id, kind: 'tool', tool: group, label: group, group, target, status: 'done', ...x });
const say = (id, text) => ({ id, kind: 'text', text });
const todo = (items) => ({ id: 'todo', kind: 'todo', items });
const agent = (id, target, x = {}) => tool(id, 'agent', target, { status: 'running', task: { id: `t-${id}`, state: 'running' }, ...x });
const NOW = Date.now();
// 화면이 지난 시간을 지금 시각으로 세요. 시계를 멈춰 두지 않으면 바쁜 컴퓨터에서 '1분 47초'가 48초가 돼요.
mock.timers.enable({ apis: ['Date'], now: NOW });
const row = (id, title, x = {}) => ({ id: `t-${id}`, kind: 'agent', title, state: 'running', startedAt: NOW - 107e3, summary: '합계를 견주는 중', toolUseId: id, steps: [], ...x });
const ITEMS = [{ text: '지난 기록 읽기', status: 'done' }, { text: '시험 돌리기', status: 'done' }, { text: '합계와 문서 확인하기', status: 'running' }, { text: '반영하기', status: 'pending' }];
const card = (parts, board, x = {}) => M.progressCard(parts, { board, boardKnown: true, now: NOW, ...x });

test('답: 쓴 글은 모두 그대로, 글 사이의 일만 한 줄. 할 일은 도는 중에는 카드가 보여 여기에는 없음', () => {
  const parts = [say('a', '기록부터 볼게요.'), tool('r1', 'read', 'a.js'), tool('r2', 'read', 'b.js'), tool('c1', 'command', 'npm test'), todo(ITEMS), say('b', '시험은 통과했어요.'), tool('c2', 'command', 'node x.mjs', { status: 'running' })];
  const s = html(h(M.TurnFlow, { live: true, parts, sid: 's' }));
  assert.match(s, /class="turn-fold-line" aria-expanded="false"/);
  assert.match(plain(s), /기록부터 볼게요\. 파일 2개 읽음, 명령 1개 실행 시험은 통과했어요\./);
  assert.doesNotMatch(plain(s), /npm test|node x\.mjs|지난 기록 읽기/, '명령·할 일은 접힌 채');
  const done = html(h(M.TurnFlow, { parts: parts.map((p) => (p.status === 'running' ? { ...p, status: 'done' } : p)), sid: 's' }));
  assert.match(plain(done), /기록부터 볼게요\. .*시험은 통과했어요\. 명령 1개 실행$/, '끝난 뒤에도 같은 모양, 마지막 일(과 할 일)도 제 줄로');
});

test('할 일 카드: 개수와 막대, 맡은 항목 아래 보조 에이전트, 둘 이상이면 모두 멈추기', () => {
  const parts = [todo(ITEMS), agent('g1', '합계 확인'), agent('g2', '문서 확인')];
  const s = html(h(M.ProgressCard, { card: card(parts, [row('g1', '합계 확인'), row('g2', '문서 확인')]), onStop() {} }));
  assert.match(s, /<span class="turn-count" role="img" aria-label="[^"]*4[^"]*2[^"]*">2\/4<\/span>/);
  assert.equal((s.match(/<i class="done"><\/i>/g) || []).length, 2);
  assert.equal((s.match(/<i class="running"><\/i>/g) || []).length, 1);
  const li = s.slice(s.indexOf('<li class="running">'), s.indexOf('<li class="todo">'));
  assert.match(li, /합계 확인/); assert.match(li, /문서 확인/); assert.match(li, /turn-stop-all/);
  assert.match(li, /<span class="turn-time">1분 47초<\/span>/);
  const one = html(h(M.ProgressCard, { card: card(parts.slice(0, 2), [row('g1', '합계 확인')]), onStop() {} }));
  assert.doesNotMatch(one, /turn-stop-all/, '하나뿐이면 그 줄을 눌러 멈춤');
  assert.doesNotMatch(html(h(M.ProgressCard, { card: card(parts, [row('g1', '합계 확인'), row('g2', '문서 확인')]) })), /turn-stop-all/, '멈출 수 없으면 단추 없음');
});

test('할 일 표시는 보기만: 화면 읽기에서 고르는 단추가 아니라 "끝남·하는 중·아직"으로 들려요', () => {
  const s = html(h(M.ProgressCard, { card: card([todo(ITEMS)], []), onStop() {} }));
  assert.deepEqual([...s.matchAll(/class="turn-dot" role="img" aria-label="([^"]*)"/g)].map((m) => m[1]), ['ai.did.itemDone', 'ai.did.itemDone', 'ai.did.itemRun', 'ai.did.itemTodo'].map((k) => t(k)));
  assert.doesNotMatch(s, /<button|<input|aria-checked|aria-selected|aria-pressed|role="(?:radio|checkbox|option|button)"|tabindex/i);
});

test('할 일이 없으면 보조 에이전트만, 다섯 줄을 넘으면 더 보기, 아무것도 없으면 카드 없음', () => {
  const ids = Array.from({ length: 7 }, (_, i) => `g${i}`);
  const c = card(ids.map((x) => agent(x, `확인 ${x}`)), ids.map((x) => row(x, `확인 ${x}`)));
  const s = html(h(M.ProgressCard, { card: c, onStop() {} }));
  assert.equal((s.match(/class="turn-agent-line"/g) || []).length, 5);
  assert.ok(s.includes(t('ai.did.more', { n: 2 })));
  assert.doesNotMatch(s, /turn-todos|turn-count/);
  assert.equal(html(h(M.ProgressCard, { card: card([tool('r', 'read', 'a.js')], []) })), '');
});

test('접혀서 다 보이지 않으면 몇 개를 멈추는지 말하고, 개발 서버는 카드 아래에 따로 두고 [모두 멈추기]에 넣지 않음', async () => {
  const ids = Array.from({ length: 7 }, (_, i) => `g${i}`);
  const board = [...ids.map((x) => row(x, `확인 ${x}`)), row('sv', 'npm run dev', { kind: 'shell', toolUseId: '' })];
  let sent = null;
  const c = card([todo(ITEMS)], board);
  const s = html(h(M.ProgressCard, { card: c, onStop: (x) => { sent = x; } }));
  assert.ok(s.includes(t('ai.tasks.stopAllN', { n: 7 })), '보조 에이전트 일곱(서버는 빼고)');
  assert.match(s, new RegExp(`<div class="turn-card-sub"><b>${t('ai.did.bgTitle')}</b></div><ul class="turn-agents"[^>]*>(?:(?!</ul>).)*npm run dev`));
  assert.equal(s.split('npm run dev').length, 2, '할 일 아래에는 없음');
  assert.equal(c.stoppable.length, 7); assert.equal(sent, null);
  const three = html(h(M.ProgressCard, { card: card([], board.slice(5)), onStop() {} }));
  assert.match(three, new RegExp(`>${t('ai.tasks.stopAll')}<`), '모두 보이면 그냥 모두 멈추기');
});

test('실패한 백그라운드 일은 카드에 남고 닫을 수 있음', () => {
  const c = card([agent('g1', '합계 확인')], [row('g1', '합계 확인'), row('g2', '링크 확인', { state: 'failed', endedAt: NOW, error: '주소를 읽지 못했어요', fg: false })]);
  const s = html(h(M.ProgressCard, { card: c, onDismiss() {} }));
  assert.match(s, /class="turn-agent bad"/);
  assert.match(plain(s), /링크 확인/);
  assert.match(s, new RegExp(`aria-label="${t('ai.tasks.dismiss')}"`));
});

test('펼친 목록: 보조 에이전트와 파일 줄은 칸을 여는 줄(펼침 표시 없음), 찾는 말이 든 줄은 펼침', () => {
  const parts = [{ id: 'd1', kind: 'diff', file: 'cart.js', path: '/w/src/cart.js', diff: '+a', added: 1, removed: 0, status: 'done' }, tool('c1', 'command', 'npm test', { output: '통과 42' }), agent('g1', '합계 확인', { status: 'done' })];
  const opener = { folder: '/w', open() {} };
  const wrap = (el, q = '') => h(M.FindQuery.Provider, { value: q }, h(M.AgentOpen.Provider, { value: () => {} }, h(M.FileOpener.Provider, { value: opener }, el)));
  const s = html(wrap(h(M.StepList, { parts, sid: 's' })));
  assert.equal((s.match(/<li class="turn-step"/g) || []).length, 3);
  assert.equal((s.match(/aria-expanded="false"/g) || []).length, 1, '그 자리에서 펼치는 줄은 명령 하나');
  assert.doesNotMatch(plain(s), /통과 42/);
  const found = html(wrap(h(M.StepsLine, { line: M.stepsLine(parts), k: 'x', parts, sid: 's' }), '통과 42'));
  assert.match(found, /class="turn-fold-line" aria-expanded="true"/);
  assert.match(plain(found), /통과 42/);
});

test('펼친 목록: 생각은 넣지 않고, 끝난 할 일 목록은 카드와 같은 모양', () => {
  assert.doesNotMatch(plain(html(h(M.StepList, { parts: [{ id: 'th', kind: 'thinking', done: true, ms: 3000, text: '합계부터 볼게요' }, tool('r', 'read', 'a.js')], sid: 's' }))), /생각함|합계부터/);
  const list = html(h(M.FindQuery.Provider, { value: '고치기' }, h(M.StepList, { parts: [todo([{ text: '읽기', status: 'done' }, { text: '고치기', status: 'done' }])], sid: 's', withTodo: true })));
  assert.match(list, /class="turn-step-body"><ul class="turn-todos" role="list"><li class="done">/);
  assert.doesNotMatch(list, /part-todo/);
});

test('작업 정보 줄은 :has() 로 고르지 않아요(글을 칠 때마다 화면 전체의 스타일을 다시 계산해 보조 에이전트가 많은 대화의 입력이 느려졌음)', () => {
  const css = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.sinfo[^{}]*:has\(/);
  const info = readFileSync(new URL('../src/components/SessionInfo.jsx', import.meta.url), 'utf8');
  assert.match(info, /`sinfo-line\$\{sub \? ' two' : ''\}`/);
});

test('답: 도구 결과 그림은 낸 일의 줄 오른쪽 끝에 작게, 만든 그림은 그 아래 크게, 뒤의 글은 그 아래로(2027-01-01 소유자)', () => {
  const ref = (c) => `${c.repeat(64)}.png`;
  const draw = (group) => html(h(M.TurnFlow, { parts: [say('a', '화면을 찍어 볼게요.'), tool('s1', group, '화면 캡처', { images: [{ ref: ref('a') }, { ref: ref('b') }] }), say('b', '버튼이 보여요.'), tool('r1', 'read', 'c.js')], sid: 's' }));
  for (const [group, row] of [['browser', 'class="part-images on-line"'], ['imageGen', 'class="part-images"']]) {
    const s = draw(group), at = (x) => s.indexOf(x);
    assert.ok(at('화면을 찍어 볼게요') < at(row) && at(row) < at('버튼이 보여요'), `그림은 글 사이 제자리에: ${group}`);
    assert.equal((s.match(/class="part-images/g) || []).length, 1, `그림 줄 하나: ${group}`);
    assert.equal((s.match(/class="part-image[ "]/g) || []).length, 2, `그림 둘: ${group}`);
    assert.doesNotMatch(s, /그림 2장/, '그림이 보이니 수를 따로 적지 않음');
  }
});
