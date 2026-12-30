// 에이전트 작업 목록 꼬리(단계 C G2): 내 차례면 '승인 기다림'·'답 기다림'(주의 색), 진행 중이면 스피너 옆 지난 시간, 목록 위 기다림 띠는 개수만.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
async function screens(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}

test('작업 줄 꼬리: 기다림 꼬리표(승인·답), 진행 중 지난 시간, 시작 시각을 모르면 스피너만', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { TaskList } = await load('/src/ui/HomeAi.jsx');
    const now = Date.now();
    const rows = [
      { key: 'solo:claude:a', ai: 'claude', name: '승인 줄', at: now - 1000, busy: true, busyAt: now - 5 * 60e3 },
      { key: 'solo:codex:b', ai: 'codex', name: '질문 줄', at: now - 2000 },
      { key: 'solo:claude:c', ai: 'claude', name: '도는 줄', at: now - 3000, busy: true, busyAt: now - 65 * 60e3 },
      { key: 'solo:claude:d', ai: 'claude', name: '옛 Mac 줄', at: now - 4000, busy: true },
    ];
    // 요청은 Mac 이 폰에 보내는 모양 그대로(remoteAi.mjs: 종류는 kind). 질문도 '승인 기다림'으로 보였어요(S2I-06)
    const { waitingSessions } = await load('@app/lib/soloList.js');
    const waiting = waitingSessions([{ kind: 'tool', tool: 'Bash', roomId: 'solo:claude:a' }, { kind: 'choice', questions: [], roomId: 'solo:codex:b' }]);
    const html = renderToStaticMarkup(React.createElement(TaskList, { rows, onOpen() {}, waiting, now }));
    assert.match(html, /<span class="task-tail wait">승인 기다림<\/span>/);
    assert.match(html, /<span class="task-tail wait">답 기다림<\/span>/);
    assert.match(html, /class="task-tail busy"><i class="spin md work"[^>]*>(<b style="[^"]+"><\/b>){6}<\/i>1시간 5분<\/span>/);
    assert.match(html, /aria-label="승인 줄[^"]*승인 기다림/);
    assert.match(html, /aria-label="도는 줄[^"]*진행 중 1시간 5분/);
    assert.doesNotMatch(html, /aria-label="승인 줄[^"]*5분/, '기다림이 진행 중보다 먼저');
    assert.equal([...html.matchAll(/class="spin md work"/g)].length, 2, '진행 중 두 줄(시간을 아는 줄·모르는 줄)에 일하는 중 O 고리');
  });
});

test('작업 줄: 끝나지 못한 작업과 지난번이 실패한 되풀이는 "실패", 되풀이하는 작업은 시각 앞에 시계', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    const { TaskList } = await load('/src/ui/HomeAi.jsx');
    const now = Date.now();
    const rows = [
      { key: 'solo:claude:a', ai: 'claude', name: '실패한 줄', at: now - 1000, failed: true },
      { key: 'solo:claude:b', ai: 'claude', name: '되풀이 줄', at: now - 2000, routine: 'on' },
      { key: 'solo:claude:c', ai: 'claude', name: '실패한 되풀이', at: now - 3000, routine: 'failed' },
      { key: 'solo:claude:d', ai: 'claude', name: '다시 도는 줄', at: now - 4000, failed: true, busy: true },
      { key: 'solo:claude:e', ai: 'claude', name: '보통 줄', at: now - 5000 },
    ];
    setLocale('en');
    assert.match(renderToStaticMarkup(React.createElement(TaskList, { rows: rows.slice(0, 1), onOpen() {}, now })), /<span class="task-tail failed">Failed<\/span>/);
    setLocale('ko');
    const lines = renderToStaticMarkup(React.createElement(TaskList, { rows, onOpen() {}, now })).split('<li').slice(1);
    const bad = (s) => /<span class="task-tail failed">실패<\/span>/.test(s);
    const clock = (s) => /<span class="task-when"><svg/.test(s);
    assert.deepEqual(lines.map((s) => [bad(s), clock(s)]), [[true, false], [false, true], [true, true], [false, false], [false, false]]);
    assert.match(lines[0], /aria-label="실패한 줄[^"]*실패[^"]*"/);
    assert.match(lines[1], /aria-label="되풀이 줄[^"]*되풀이[^"]*"/);
  });
});

test('기다림 띠: 개수만 말하고, 누르면 승인 목록이 바로 열려요. 기다리는 작업만 모아 보기는 거르기 시트에', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { WaitBand } = await load('/src/ui/HomeAi.jsx');
    const closed = renderToStaticMarkup(React.createElement(WaitBand, { n: 3, onOpen() {} }));
    assert.match(closed, /class="ap-strip inline wait-band"/);
    assert.doesNotMatch(closed, /aria-expanded/, '펼치는 단추가 아니라 목록을 여는 단추');
    assert.match(closed, />답을 기다리는 작업 3개</);
    assert.doesNotMatch(closed, /‘/, '첫 요청 제목은 넣지 않음(개수만)');
  });
  const { createI18n } = await import('@core/i18n/index.mjs');
  const { t: en } = createI18n('en');
  assert.equal(en('mobile.approvals.waitTasks', { n: 1 }), '1 task waiting on you');
  assert.equal(en('mobile.approvals.waitTasks', { n: 3 }), '3 tasks waiting on you');
  assert.equal(en('mobile.approvals.waitTasks', { n: 1234 }), '1,234 tasks waiting on you');
  const home = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(home, /waitingSessions\(taskApprovals\.map\(\(a\) => \(\{ \.\.\.a, roomId: a\.scope\?\.kind === 'solo' \? a\.scope\.key : null \}\)\)\)/);
  // 요청이 하나여도 여럿이어도 목록으로(정하신 것 28). 모아 보기는 거르기 시트의 고르기로 남음
  assert.match(home, /const openApprovals = \(\) => \{ if \(onApprovals\) onApprovals\(\); else/);
  assert.equal((home.match(/onOpen=\{openApprovals\}/g) || []).length, 2);
  assert.match(home, /name="task-sort" checked=\{gather\} [^\n]*onChange=\{\(\) => \{ setGathered\(true\);/);
  assert.match(home, /\{t\('mobile\.aiHome\.showAll'\)\}/);
  assert.match(home, /<TaskList rows=\{visibleRows\}[^>]*waiting=\{waiting\}/);
});

test('작업 정보: 기록 길이에 토큰 수까지, 되풀이는 때와 다음 실행을 한 줄로, 실패했으면 까닭도 글로. 받은 것이 없으면(옛 Mac) 줄도 없음', async () => {
  await screens(async (load) => {
    const { setLocale, loadLocale } = await load('@core/i18n/index.mjs');
    const { TaskFacts } = await load('/src/ui/HomeAi.jsx');
    const routine = { repeat: 'weekdays', time: '09:00', text: '빌드 확인', on: true, next: Date.now() + 864e5, last: { at: Date.now() - 864e5, result: 'failed', why: '폴더가 없어요.' } };
    const draw = (props) => renderToStaticMarkup(React.createElement(TaskFacts, props));
    setLocale('ko');
    const html = draw({ routine, usage: { used: 84000, window: 200000 } });
    assert.match(html, /기록 길이 42%<\/span><span class="nav-sub">84,000 \/ 200,000 토큰</);
    assert.match(html, /평일 오전 9:00 · 다음은 내일</);
    assert.match(html, /빌드 확인<span class="task-fact-end bad">[^<]*(?:오전|오후)[^<]*실패 · 폴더가 없어요\.</);
    assert.doesNotMatch(html, /<button/, '보기만(바꾸기는 Mac 에서)');
    assert.equal(draw({}), '');
    await loadLocale('en');
    setLocale('en');
    assert.match(draw({ routine: { ...routine, text: 'Check', last: { ...routine.last, result: 'stopped', why: '' } } }), /Weekdays 9:00 AM · next: tomorrow[\s\S]*<span class="task-fact-end">Stopped /);
    setLocale('ko');
  });
});

test('첫 화면의 작업 줄: 실패·기다림은 둘째 줄 맨 앞에 한 번만, 기다리는 동안은 도는 표시가 없고, 일하는 중은 지난 시간과 오른쪽의 도는 표시', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { TaskRow } = await load('/src/ui/HomeAi.jsx');
    const { SlimContext } = await load('/src/ui/slimRow.jsx');
    const now = Date.now();
    const line = (row, wait = '') => renderToStaticMarkup(React.createElement(SlimContext.Provider, { value: true }, React.createElement('ul', null, React.createElement(TaskRow, { row: { key: 'solo:claude:a', ai: 'claude', name: '작업', cwd: '/w/shop', at: now, ...row }, wait, now, onOpen() {} }))));
    const failed = line({ failed: true });
    assert.match(failed, /<span class="side-sub"><b class="failed">실패<\/b> · shop<\/span>/);
    assert.doesNotMatch(failed, /spin/);
    const waits = line({ busy: true, busyAt: now - 5 * 60e3 }, 'approval');
    assert.match(waits, /<span class="side-sub"><b class="wait">승인 기다림<\/b> · shop<\/span>/);
    assert.doesNotMatch(waits, /spin|진행 중|5분/, '기다리는 중에는 일하는 표시가 없음');
    assert.match(line({ busy: true, busyAt: now - 5 * 60e3 }), /<span class="side-sub"><b class="busy">5분<\/b> · shop<\/span>[\s\S]*<span class="side-state run"[^>]*><span class="spin md/);
    assert.match(waits, /class="side-state wait"/);
    assert.match(failed, /class="side-state failed"/);
    assert.match(line({ unread: true }), /class="side-row unread"[^>]*새 답변[\s\S]*class="side-state new"/);
  });
});
