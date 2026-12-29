// 폰 에이전트 화면의 P3(전체 QA PA5-05·06·09·10): 폴더의 실제 승인 방식, 꺼진 Mac 의 목록, 첫 요청만 실패한 새 작업, 좁은 폭에서 잘리지 않는 기다림 띠.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { aiDraft } from '../src/ui/aiDraft.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { TaskList, WaitBand, namedRows, startMode, stillRows } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
const { StartModeChip } = await server.ssrLoadModule('/src/ui/AiTaskMeter.jsx');
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const h = React.createElement;
const draw = (node) => renderToStaticMarkup(node);

test('PA5-05 새 작업의 Codex 승인 방식은 고른 폴더의 실제 값이고, 칩은 짧은 이름', () => {
  const info = { startMode: true, defaultFolder: '/w/a', ais: [{ id: 'codex', last: { mode: 'by-trust', modes: { '/w/a': 'auto', '/w/b': 'read-only' } } }] };
  assert.deepEqual(startMode(info, 'codex', {}, ''), { on: true, shown: 'auto', send: undefined }, '기본 작업 폴더');
  assert.deepEqual(startMode(info, 'codex', {}, '/w/b'), { on: true, shown: 'read-only', send: undefined });
  assert.deepEqual(startMode(info, 'codex', { codex: 'auto' }, '/w/b'), { on: true, shown: 'auto', send: 'auto' }, '그 폴더의 값과 다르게 골랐으면 보냄');
  assert.equal(startMode(info, 'codex', {}, '/w/c').shown, 'by-trust', '모르는 폴더');
  assert.equal(startMode({ startMode: true, ais: [{ id: 'codex', last: { mode: 'by-trust' } }] }, 'codex', {}, '/w/b').shown, 'by-trust', '옛 Mac');
  const chip = draw(h(StartModeChip, { ai: 'codex', mode: 'by-trust', onPick() {} }));
  assert.match(chip, /<span>폴더 신뢰<\/span>/);
  assert.match(chip, /aria-label="[^"]*읽기 전용 또는 알아서 판단/, '화면 읽기는 긴 이름');
});

test('PA5-09 Mac 이 꺼진 동안의 목록: 도는 고리·지난 시간·백그라운드·이어 할 때 없이 옅게', () => {
  const at = Date.now() - 60e3;
  const rows = [{ key: 'a', ai: 'claude', name: '도는 일', at, busy: true, busyAt: at }, { key: 'b', ai: 'claude', name: '뒤에서', at, busy: true, bgTasks: 2 }, { key: 'c', ai: 'claude', name: '한도', at, limitWait: { state: 'scheduled', resetAt: Date.now() + 36e5 } }, { key: 'd', ai: 'claude', name: '새 답', at, unread: true }];
  const live = draw(h(TaskList, { rows, onOpen() {} }));
  for (const s of ['busy', 'bg', 'limit']) assert.ok(live.includes(`task-tail ${s}`), s);
  const html = draw(h(TaskList, { rows: stillRows(rows), onOpen() {} }));
  for (const s of ['task-tail', 'class="spin', 'task-line busy']) assert.ok(!html.includes(s), s);
  assert.match(html, /task-unread/, '받아 둔 새 답 표시는 그대로');
  assert.match(read('ui/HomeAi.jsx'), /<TaskList rows=\{stillRows\(lastRows\)\}/);
  assert.match(read('ui/tasks.css'), /\.task-offline \.task-text strong \{ color: var\(--sub\); \}/);
});

const c = { body: '- 고쳐 줘', typed: '• 고쳐 줘', list: [{ key: 'f1', name: 'a.pdf' }], img: null };
const why = (e) => e.message;

test('PA5-10 첫 요청을 보내지 못하면 글과 파일이 그 작업의 실패 줄로 남고, 목록에서도 그 글이 이름', async () => {
  const room = { epoch: 1 };
  const own = aiDraft(room, 7, 'solo:claude:new-1');
  const sent = await own.firstAsk(c, async () => { throw Object.assign(new Error('Mac이 답하지 않아요'), { code: 'timeout' }); }, { stay: () => false, why });
  assert.equal(sent, false);
  assert.deepEqual(own.failed.map((e) => [e.text, e.failed, e.failedCode, e.files]), [['- 고쳐 줘', 'Mac이 답하지 않아요', 'timeout', [{ name: 'a.pdf', image: false }]]]);
  assert.deepEqual(own.attach.links.get(own.failed[0].tag), { ...c, tag: own.failed[0].tag }, '↻ 가 글과 파일을 함께 다시 보냄');
  const unsent = (key) => aiDraft(room, 7, `solo:${key}`).failed[0]?.text;
  assert.deepEqual(namedRows([{ key: 'claude:new-1', name: '' }, { key: 'claude:x', name: '이름' }, { key: 'claude:y' }], unsent).map((r) => r.name), ['- 고쳐 줘', '이름', '']);
});

test('PA5-10 답만 늦었고 Mac 이 받은 요청이면 작업을 열 때 실패 줄이 사라져 두 번 보내지 않음', async () => {
  const own = aiDraft({ epoch: 1 }, 7, 'solo:claude:new-2');
  let log = [];
  await own.firstAsk({ ...c, list: [] }, async () => { log = [{ id: 'h1', type: 'me', text: '- 고쳐 줘', at: new Date().toISOString() }]; throw new Error('늦음'); }, { stay: () => false, why });
  assert.equal(own.failed.length, 1);
  const feed = new ScopeFeed({ remote: { mac: { sid: 'A' }, on() {}, off() {}, solo: { watch: async () => ({}), history: async () => ({ entries: log }), log: async () => ({ entries: log }), unwatch: async () => {} } }, scope: { kind: 'solo', key: 'claude:new-2' }, timers: { set: () => 1, clear() {} } });
  own.follow(feed); feed.start();
  await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual(own.failed, []);
});

test('PA5-10 보냈으면 남는 것이 없고, 다른 Mac 이나 다른 계정이 되었으면 그 작업에 줄을 만들지 않고 글은 시트에 남음', async () => {
  const own = aiDraft({ epoch: 1 }, 7, 'solo:claude:new-3');
  assert.equal(await own.firstAsk(c, async () => {}, { stay: () => false, why }), true);
  await assert.rejects(own.firstAsk(c, async () => { throw new Error('끊김'); }, { stay: () => true, why }), /끊김/);
  await assert.rejects(own.firstAsk(c, async () => { own.dispose(); throw new Error('끊김'); }, { stay: () => false, why }), /끊김/, '그사이 로그아웃');
  assert.deepEqual([own.failed, own.attach.links.size], [[], 0]);
});

test('기다림 띠: 몇 건인지는 줄을 나눠 다 보이고, 승인 띠의 내용만 한 줄 말줄임', () => {
  assert.match(draw(h(WaitBand, { n: 3, onOpen() {} })), /<span class="ap-strip-text"><b>답을 기다리는 작업 3개<\/b><\/span>/);
  const css = read('ui/permit.css');
  assert.match(css, /\.ap-strip-text > b \{[^}]*white-space: normal;/);
  assert.match(css, /\.ap-strip-text \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.ap-strip-text > span \{[^}]*text-overflow: ellipsis;/);
});

test('좁은 폭의 새 작업: 모델 칩이 빈 채로 남지 않고, 자리가 모자라면 승인 방식이 방패만 남음', () => {
  const css = read('ui/tasks.css');
  assert.match(css, /\.sheet-footer \.task-start-tools \.ai-chip \.ai-chip-model:not\(\.main\) \{ display: inline; \}/); // 감추는 규칙(aiChip.css 359px)보다 앞서는지는 task-mode.test 가 봐요
  assert.match(css, /@media \(max-width: 359px\) \{ \.sheet-footer \.task-start-tools \.ai-meter > span \{ display: none; \} \}/);
});

test('묶음 제목은 두 보기 모두 같은 색·같은 시작선이고, 쓰지 않는 규칙은 없음', () => {
  const css = read('ui/tasks.css');
  assert.doesNotMatch(css, /task-remember|task-agent-group/);
  assert.match(draw(h(TaskList, { rows: [{ key: 'a', ai: 'claude', name: '가', at: 1, pinned: true }], onOpen() {}, groupByAgent: true })), /<h2>고정한 작업 <span>1<\/span><\/h2>/);
  assert.match(read('mobile.css'), /\.up-tile\.is-file \.up-busy \{ place-items: start end;/, 'PA5-06 파일 이름을 가리지 않는 보내는 중 표시');
});

const { LimitNote } = await server.ssrLoadModule('/src/ui/AiLimits.jsx');
const { platformUnlinked } = await server.ssrLoadModule('/src/ui/AiChip.jsx');

test('PA5-12 연결을 끊은 플랫폼의 지난 작업: 보내기 전에 한 줄로 알리고, 아직 모를 때는 말하지 않음', () => {
  const ais = [{ id: 'claude', ok: true }, { id: 'codex', ok: false, login: 'needed' }, { id: 'kiro', ok: false }];
  assert.deepEqual(['claude', 'codex', 'kiro', 'cursor', ''].map((id) => platformUnlinked(ais, id)), [false, true, false, true, false]);
  for (const unknown of [null, 'off', []]) assert.equal(platformUnlinked(unknown, 'cursor'), false);
  assert.match(read('ui/AiParts.jsx'), /\{note && !offline \? <p className="ai-conn-note" role="status">\{note\}<\/p> : null\}/);
  assert.match(read('ui/AiTaskMeter.jsx'), /\{unlinked \? <p className="bs-note">\{unlinked\}<\/p> : opts \? <ModelPane/, '빈 "모델" 제목 대신');
  assert.match(read('ui/AiChip.jsx'), /room\.on\?\.\('foreground', again\);/, 'Mac 에서 연결하고 돌아오면 다시 읽음');
});

test('PA5-21 한도 시트를 연 채 새로 읽어 경고가 풀려도 시트는 남음: 줄만 숨기고 시트는 늘 그림', () => {
  const data = (used) => ({ warnAt: 80, platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '주간', used }] }] });
  assert.match(draw(h(LimitNote, { warnOnly: true, data: data(97), ai: 'claude' })), /limit-note/);
  assert.equal(draw(h(LimitNote, { warnOnly: true, data: data(12), ai: 'claude' })), '');
  for (const f of ['ui/AiParts.jsx', 'ui/HomeAi.jsx']) {
    assert.match(read(f), /<LimitNote warnOnly /, f);
    assert.doesNotMatch(read(f), /warnLine\([^\n]*<LimitNote/, `${f}: 기준 아래가 되면 통째로 사라지던 것`);
  }
});

test('PA5-18 에이전트 입력칸 둘 다 이미지를 붙여넣을 수 있고, 읽는 사이 다른 작업이 되면 붙이지 않음', () => {
  const hook = read('ui/useImagePaste.js');
  assert.match(hook, /const here = \(\) => now\.current\?\.owner === mine;/);
  assert.match(hook, /document\.activeElement !== field\.current\) return;/, 'iOS 는 쓰고 있는 칸에만');
  assert.match(read('ui/AiParts.jsx'), /paste\.onPaste\(e\); \}\} onFocus=\{paste\.onFocus\} onBlur=\{paste\.onBlur\}/);
  assert.match(read('ui/HomeAi.jsx'), /<AutoTextarea ref=\{setField\} data-scratch \{\.\.\.paste\} /);
});

test('작업 줄의 폴더: 좁아도 그림은 줄지 않고, 이름은 말줄임, 몇 글자도 못 쓰면 묶음째 빠져요(PA5-37)', () => {
  const css = read('ui/tasks.css');
  assert.match(read('ui/HomeAi.jsx'), /<span className="task-where"><span className="task-dot">·<\/span>\{r\.channel \? <Icon\.Chat size=\{13\} \/> : <Icon\.Folder size=\{13\} \/>\}<span className="task-folder">\{place\}<\/span><\/span>/);
  assert.match(css, /\.task-line \.task-text small svg \{ flex: none; \}/);
  assert.match(css, /\.task-line \.task-where \{[^}]*flex: 1 1 0;[^}]*min-width: 5\.5em;/);
  assert.match(css, /\.task-folder \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(read('ui/workSheet.css'), /\.agent-detail \.step-card-meta \{ white-space: normal;/, '보조 에이전트 상세의 역할·모델 이름은 잘리지 않고 다음 줄로(PA5-24)');
});

test('제목을 준 묶음은 날짜로 나누지 않고 제목 하나만(꺼진 Mac 의 목록에서 폰에만 있는 작업, "오늘"이 두 번 나오지 않게)', () => {
  const now = Date.now(); const rows = [0, 1, 40].map((d) => ({ key: `claude:k${d}`, ai: 'claude', name: `작업 ${d}`, cwd: '/w', at: now - d * 86400e3, unsent: true, failed: true }));
  const html = draw(h(TaskList, { title: '이 폰에만 있는 작업', rows, onOpen() {} }));
  assert.deepEqual([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]), ['이 폰에만 있는 작업']);
  assert.equal(html.match(/class="task-line/g).length, 3);
});
