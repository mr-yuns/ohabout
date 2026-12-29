// 승인한 요청이 그 도구의 줄에 들어간 Mac 화면(정함 151): 줄은 하나, 펼치면 어떻게 승인했는지와 [되돌리기]. 거절도 한 줄, 옛 기록은 두 줄 그대로. 묶음을 펼치면 단계가 바로, 파일 줄은 늘 파일 칸으로(정함 166). 일 하나를 가리키는 줄은 이름을 되풀이하지 않고 내용을 바로, AI 에게 하는 말은 보이지 않게(셋째 판).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { openScreen } from './support/screen.mjs';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = resolve(root, 'test', `.tmp-askRowsUi-${process.pid}.mjs`);
test.after(() => rmSync(out, { force: true }));
await build({
  stdin: { contents: `
    export { renderToStaticMarkup } from 'react-dom/server';
    export { createElement } from 'react';
    export { StepList, QuietTurn } from './src/components/TurnProgress.jsx';
    export { default as AgentPane } from './src/components/AgentPane.jsx';
    export { AgentOpen, FileOpener, FindQuery, PartList, TaskBoardCtx, TurnParts, PartsView } from './src/components/AiParts.jsx';
    export { default as FilePane } from './src/components/FilePane.jsx';
    export { filePaneOpen, openFilePane } from './src/lib/filePane.js';
    export { stepRows } from './src/lib/turnProgress.js';
    export { I18nProvider } from './src/lib/i18n.jsx';
    export { setLocale } from './core/i18n/index.mjs';
  `, resolveDir: root, loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
});
const M = await import(pathToFileURL(out).href);
const { createElement: h, renderToStaticMarkup: html } = M;
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const count = (s, x) => s.split(x).length - 1;

const run = { id: 't1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', input: 'npm test', output: 'PASS', status: 'done' };
const click = { id: 't2', kind: 'tool', tool: 'mcp__claude-in-chrome__computer', group: 'browser', label: '브라우저', target: '클릭', status: 'done', input: '{"action":"left_click"}' };
const edit = { id: 't3', kind: 'diff', file: 'a.js', path: '/w/a.js', added: 1, removed: 0, diff: '@@ -1 +1 @@\n+a', status: 'done' };
const ask = (n, call, state, x = {}) => ({ id: `a${n}`, kind: 'approval', approvalId: n, tool: 'Bash', summary: 'npm test', state, expiresAt: null, ...(call ? { call } : {}), ...x });
const site = { tool: 'mcp__claude-in-chrome__computer', summary: '클릭 · localhost:7970', site: 'localhost:7970' };
// 찾는 말이 든 줄은 펼쳐진 채 그려져요(누르지 않고 펼친 모양을 봄)
const found = (q, el) => html(h(M.FindQuery.Provider, { value: q }, el));

test('보통·자세히 보기: 승인한 도구는 한 줄이고 "승인함"이 줄에 없음. 거절도 한 줄, 옛 기록은 제 줄', () => {
  const s = html(h(M.PartList, { parts: [run, ask(1, 't1', 'once'), click, ask(2, 't2', 'once', site)], sid: 's', runs: false }));
  assert.equal(count(s, 'part-head'), 2, plain(s));
  assert.doesNotMatch(plain(s), /승인/);
  assert.match(plain(s), /클릭 · localhost:7970/);
  const no = html(h(M.PartList, { parts: [{ ...run, status: 'denied' }, ask(1, 't1', 'deny')], sid: 's', runs: false }));
  assert.deepEqual([count(no, 'part-head'), count(plain(no), '거절함')], [1, 1], plain(no));
  assert.match(plain(html(h(M.PartList, { parts: [run, ask(1, '', 'once')], sid: 's', runs: false }))), /승인함/);
});

test('펼치면 어떻게 승인했는지: 이번만, 계속(범위), 고친 파일도', () => {
  assert.match(plain(found('PASS', h(M.PartList, { parts: [run, ask(1, 't1', 'once')], sid: 's', runs: false }))), /이번만 승인했어요/);
  assert.match(plain(found('PASS', h(M.PartList, { parts: [run, ask(1, 't1', 'rule', { ruleLabel: 'npm test 명령' })], sid: 's', runs: false }))), /npm test 명령/);
  assert.match(plain(found('a.js', h(M.PartList, { parts: [edit, ask(1, 't3', 'once')], sid: 's', runs: false }))), /이번만 승인했어요/);
});

const BOTH = [run, ask(1, 't1', 'once'), click, ask(2, 't2', 'once', site)];
test('간단히 보기의 펼친 목록: 도구마다 한 줄이고 승인이라고 적지 않아요', () => {
  assert.equal(M.stepRows(BOTH).length, 2);
  const s = html(h(M.StepList, { parts: BOTH, sid: 's' }));
  assert.equal(count(s, 'turn-step-line'), 2);
  assert.doesNotMatch(plain(s), /승인/);
  assert.match(plain(s), /클릭 · localhost:7970/);
});

// 되돌릴 수 있는 번호는 창마다 처음 한 번만 받아 와요(lib/approvalUndo.js). 그래서 시험들이 같은 길을 써요
let push = () => {};
const undone = [];
const undoRoom = async (v, token) => {
  const live = { live: [{ token, approvalId: 1 }], undone: [] };
  v.view.room = { onApprovalUndos: (fn) => { push = fn; }, approvalUndos: async () => live, undoApproval: async (x) => { undone.push(x); push({ live: [], undone: [x] }); return true; } };
  await act(async () => push(live));
};
test('줄을 눌러 열면 한 번 더 누르지 않아도 어떻게 승인했는지 보이고, 거기서 되돌려요', async (t) => {
  const v = await openScreen(t, { React, act });
  undone.length = 0;
  await undoRoom(v, 'u1');
  const parts = [run, ask(1, 't1', 'rule', { ruleLabel: '모든 시험', undo: 'u1' })];
  await v.draw(h(M.I18nProvider, { locale: 'ko' }, h(M.StepList, { parts, sid: 'press' })));
  assert.doesNotMatch(v.text(), /승인|모든 시험/);
  await v.press(/npm test/);
  await v.settle();
  assert.match(v.text(), /모든 시험/);
  const before = v.text();
  await v.press('되돌리기');
  assert.deepEqual(undone, ['u1']);
  assert.notEqual(v.text(), before);
  assert.equal(v.button('되돌리기'), null, '되돌린 뒤에는 단추가 없어요');
});

const no = { ...run, id: 't9', target: '묶음 지우기', input: 'rm -rf dist', output: '거절했어요', status: 'denied' };
const cmds = [run, ask(1, 't1', 'once'), { ...run, id: 't8', target: '글 검사', input: 'npm run lint' }, ask(2, 't8', 'once'), no, ask(3, 't9', 'deny', { summary: '에이전트 설명: 묶음 지우기' })];
const NAMED = { command: [cmds, /명령 2개/], browser: [[click, ask(1, 't2', 'once', site), { ...click, id: 't4' }, ask(2, 't4', 'once', site)], /브라우저 2번/] };
for (const [kind, [parts, name]] of Object.entries(NAMED)) {
  test(`묶음을 누르면 단계가 바로 보이고 요약을 다시 보이지 않아요: ${kind}`, async (t) => {
    const v = await openScreen(t, { React, act });
    await v.draw(h(M.I18nProvider, { locale: 'ko' }, h(M.StepList, { parts, sid: `flat-${kind}` })));
    await v.press(name);
    assert.equal(v.text().match(new RegExp(name, 'g')).length, 1, v.text());
    assert.deepEqual(['.part-group', '.part-run', '.part-tool'].map((x) => v.all(x).length), [0, 0, 2]);
  });
}
test('보통 보기에서 이어진 일을 펼쳐도 단계가 바로 보여요', () => {
  const s = found('PASS', h(M.PartList, { parts: [...cmds, edit], sid: 'normal' }));
  assert.equal(count(s, 'part-run'), 1);
  assert.equal(count(s, 'part-group'), 0, plain(s));
  assert.equal(count(s, 'class="part part-tool'), 3);
});
test('거절한 일: "거절함 · 묶음 지우기" 한 줄이고, 펼치면 무엇을 왜 거절했는지 남아 있어요', () => {
  const s = plain(html(h(M.StepList, { parts: cmds, sid: 's' })));
  assert.equal(count(s, '묶음 지우기'), 1, s);
  assert.match(s, /명령 2개 실행 .*거절함 · 묶음 지우기/);
  assert.match(plain(found('rm -rf dist', h(M.StepList, { parts: cmds, sid: 's' }))), /rm -rf dist .*거절했어요/);
});

test('파일 줄은 승인을 거쳤든 아니든 바로 파일 칸을 열고, 어떻게 승인했는지를 함께 넘겨요', async (t) => {
  const v = await openScreen(t, { React, act });
  const seen = [];
  const opener = { folder: '/w', open: (...a) => seen.push(a) };
  const show = (parts, sid) => v.draw(h(M.I18nProvider, { locale: 'ko' }, h(M.FileOpener.Provider, { value: opener }, h(M.StepList, { key: sid, parts, sid }))));
  await show([edit], 'f1');
  await v.press(/a\.js/);
  await show([edit, ask(1, 't3', 'once')], 'f2');
  await v.press(/a\.js/);
  assert.deepEqual(seen.map(([file, , , part]) => [file, part.diff, part.asked.map((a) => a.id)]), [['/w/a.js', edit.diff, []], ['/w/a.js', edit.diff, ['a1']]]);
  assert.equal(v.all('.turn-step-body').length, 0, '그 자리에서 펼치지 않아요');
});

test('파일 칸: 이름 아래에 승인 글과 [되돌리기]. 승인하지 않은 파일에는 없어요', async (t) => {
  const v = await openScreen(t, { React, act });
  undone.length = 0;
  await undoRoom(v, 'u7');
  const source = { key: 'x', preview: async () => ({ kind: 'text', text: 'a' }) };
  const open = async (asked) => {
    M.openFilePane('k', { file: { id: '/w/a.js', name: 'a.js', path: '/w/a.js' }, source, diff: edit.diff, asked });
    const request = M.filePaneOpen('k');
    await v.draw(h(M.I18nProvider, { locale: 'ko' }, h(M.FilePane, { key: request.n, request, onClose() {} })));
    await v.settle();
  };
  await open(undefined);
  assert.equal(v.all('.file-asked').length, 0);
  await open([ask(1, 't3', 'rule', { ruleLabel: '이 폴더의 파일 수정', undo: 'u7' })]);
  assert.equal(v.all('.file-asked').length, 1);
  assert.match(v.text(), /^a\.js.*닫기.*이 폴더의 파일 수정.*\+a$/);
  await v.press('되돌리기');
  assert.deepEqual(undone, ['u7']);
  assert.equal(v.button('되돌리기'), null);
  // 칸이 닫히며 포커스를 돌려주는 다음 그리기까지 마친 뒤에 문서를 치워요
  await v.draw(h('div'));
  await new Promise((ok) => { setTimeout(ok, 50); });
});

// ---- 셋째 판: 일 하나를 가리키는 줄
const DENY = '담당자가 허용하지 않았습니다. 다른 방법으로 이어 가거나, 필요한 것을 담당자에게 알려 주세요.';
const list = (parts, sid, locale = 'ko') => h(M.I18nProvider, { key: sid, locale }, h(M.StepList, { parts, sid }));
const opened = async (t, parts, sid, name, locale) => {
  const v = await openScreen(t, { React, act });
  await v.draw(list(parts, sid, locale));
  await v.press(name);
  return v;
};
test('명령 하나인 줄: 한 번 누르면 이름을 되풀이하지 않고 명령·걸린 시간·결과·승인이 바로 보여요', async (t) => {
  const v = await opened(t, [{ ...run, ms: 3800 }, ask(1, 't1', 'once')], 'one-cmd', /npm test/);
  assert.equal(v.all('.part-head').length, 0, '그 안에 또 누르는 줄이 없어요');
  assert.match(v.text(), /^npm test.*이번만 승인했어요.*\$ npm test.*결과.*3\.8초.*PASS$/);
});
test('실패한 명령: 종료 코드와 시간이 결과 옆에. 멈춘 명령은 멈춤', async (t) => {
  const v = await opened(t, [{ ...run, status: 'error', exit: 1, ms: 3200, output: 'FAIL' }], 'bad-cmd', /npm test/);
  assert.match(v.text(), /실패.*종료 1 · 3\.2초.*FAIL/);
  assert.equal(v.text().match(/실패/g).length, 1);
  await v.draw(list([{ ...run, status: 'stopped', output: '' }], 'cut-cmd'));
  await v.press(/npm test/);
  assert.match(v.text(), /멈춤/);
});
test('명령이 아닌 일 하나: 이름에 없는 입력·결과만 바로', async (t) => {
  const v = await opened(t, [{ ...click, output: '눌렀어요' }, ask(2, 't2', 'once', site)], 'one-click', /클릭/);
  assert.equal(v.all('.part-head').length, 0);
  assert.equal(v.text().match(/localhost:7970/g).length, 1, v.text());
  assert.match(v.text(), /이번만 승인했어요.*left_click.*눌렀어요/);
});
test('못 여는 파일의 실패한 고침: 바뀔 내용과 실패한 까닭이 바로', async (t) => {
  const v = await opened(t, [{ ...edit, status: 'error', output: 'String to replace not found' }], 'bad-edit', /a\.js/);
  assert.equal(v.all('.part-head').length, 0);
  assert.equal(v.text().match(/a\.js/g).length, 1);
  assert.match(v.text(), /실패한 까닭.*String to replace not found/);
});
test('펼쳐도 보일 것이 없는 일은 빈 칸 대신 끝남 한 줄', async (t) => {
  const v = await opened(t, [{ id: 'x1', kind: 'tool', tool: 'mcp__a__b', group: 'other', label: '도구 찾기', target: '', status: 'done' }], 'bare', /도구 찾기/);
  assert.match(v.text(), /끝남/);
});
test('이름이 AI 의 말인 줄: 그 일의 줄을 남기고, 하나뿐이면 내용까지 펼친 채로. 둘이면 접힌 채', async (t) => {
  const said = { id: 'm1', kind: 'text', text: '먼저 시험을 돌려 볼게요.' };
  const v = await opened(t, [said, run], 'said-1', /시험을 돌려/);
  assert.equal(v.all('.part-head').length, 1);
  assert.match(v.text(), /PASS/);
  await v.draw(list([said, run, { ...run, id: 't8', target: '글 검사', output: 'LINT' }], 'said-2'));
  await v.press(/시험을 돌려/);
  assert.equal(v.all('.part-head').length, 2);
  assert.doesNotMatch(v.text(), /PASS|LINT/);
});
for (const [locale, word] of [['ko', /거절함 · 묶음 지우기/], ['en', /Declined · 묶음 지우기/]]) {
  test(`거절한 명령을 펼치면 명령만. AI 에게 하는 말은 없어요: ${locale}`, async (t) => {
    M.setLocale(locale);
    t.after(() => M.setLocale('ko'));
    const v = await opened(t, [{ ...no, output: DENY }, ask(3, 't9', 'deny')], `deny-${locale}`, word, locale);
    assert.match(v.text(), /rm -rf dist$/);
    assert.doesNotMatch(v.text(), /담당자|결과|Result/);
  });
}
test('거절한 고침의 "거절한 까닭"에도 AI 에게 하는 말은 없고, 사람이 적은 까닭은 남아요', () => {
  const show = (output) => plain(found('a.js', h(M.PartList, { parts: [{ ...edit, status: 'denied', output }], sid: 's', runs: false })));
  assert.doesNotMatch(show(DENY), /담당자|거절한 까닭/);
  assert.match(show("The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n다른 파일이에요"), /거절한 까닭 다른 파일이에요$/);
});
test('찾는 말이 든 줄은 누르지 않아도 내용이 펼쳐지고, 가린 글로는 찾지 않아요', () => {
  assert.match(plain(found('PASS', h(M.StepList, { parts: [run], sid: 'q1' }))), /\$ npm test .*PASS/);
  assert.doesNotMatch(plain(found('담당자', h(M.StepList, { parts: [{ ...no, output: DENY }], sid: 'q2' }))), /rm -rf dist/);
});

// ---- 넷째 판: 보조 에이전트 칸 · 막힘 · 종료 코드가 있는 실패 · 도는 중 펼침
const agent = { id: 'g1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '점검', input: '점검해 줘', output: '', status: 'done' };
const kid = { ...run, id: 'k1', parent: 'g1', sub: true };
const screen = (el, locale = 'ko') => h(M.I18nProvider, { locale }, el);
const pane = (parts, log) => screen(h(M.AgentPane, { api: log ? { agentLog: async () => log } : {}, scopeKey: `solo:claude:${log ? 'log' : 'live'}`, request: { partId: 'g1', toolUseId: 'g1', n: 1 }, entries: [{ id: 'e1', type: 'ai', parts }], onClose() {} }));
const logOf = (items) => ({ id: 'g1', title: '점검', state: 'done', source: 'claude', rev: 'r1', items });
for (const [name, log, token] of [['대화의 조각으로 그린 칸', null, 'k-live'], ['기록에서 읽은 칸', logOf([{ ...run, id: 'e0:k1' }]), 'k-log']]) {
  test(`보조 에이전트 안에서 승인한 것: 줄을 누르면 열리는 칸에서 승인 글과 [되돌리기]에 닿아요 · ${name}`, async (t) => {
    const v = await openScreen(t, { React, act });
    undone.length = 0;
    await undoRoom(v, token);
    const parts = [agent, kid, ask(1, 'k1', 'rule', { ruleLabel: '모든 시험', undo: token })];
    await v.draw(pane(parts, log));
    await v.settle();
    await v.press(/명령 1개 실행/);
    await v.press(/npm test/);
    assert.match(v.text(), /모든 시험/);
    assert.equal(v.all('button').filter((b) => b.textContent === '되돌리기').length, 1);
    await v.press('되돌리기');
    assert.deepEqual(undone, [token]);
  });
}
test('기록의 앞부분이 잘려 그 명령이 없어도 승인 줄에서 [되돌리기]에 닿아요', async (t) => {
  const v = await openScreen(t, { React, act });
  await undoRoom(v, 'k-cut');
  await v.draw(pane([agent, kid, ask(1, 'k1', 'rule', { ruleLabel: '모든 시험', undo: 'k-cut' })], { ...logOf([{ ...run, id: 'e4:k2', target: '글 검사' }]), more: true, dropped: 3 }));
  await v.settle();
  await v.press(/승인/);
  if (!v.button('되돌리기')) await v.press(/모든 시험|npm test/);
  assert.ok(v.button('되돌리기'), v.text());
});
test('오른쪽 칸이 없는 자리에서 보조 에이전트를 펼치면, 안의 명령은 접힌 채이고 그것을 펼친 자리에 승인 글이 있어요', async (t) => {
  const v = await openScreen(t, { React, act });
  await v.draw(list([agent, kid, ask(1, 'k1', 'once')], 'inside'));
  await v.press(/점검/);
  await v.on(v.all('.part-head')[0], 'onClick');
  assert.match(v.text(), /npm test/);
  assert.doesNotMatch(v.text(), /이번만 승인했어요|PASS/);
  await v.on(v.all('.part-head')[1], 'onClick');
  assert.equal(count(v.text(), '이번만 승인했어요'), 1, v.text());
});

const secret = { ...run, id: 'r1', tool: 'Read', group: 'read', label: '파일 읽기', target: '.env', input: '', status: 'denied', output: '비밀값이 들어 있을 수 있는 파일(.env, 키·인증서, 자격 증명 등)은 질문 조사에서 읽을 수 없습니다. 이 파일 없이 답하고, 필요하면 담당자가 직접 확인해야 한다고 메모에 적으세요.' };
for (const [locale, row, why] of [['ko', /^막힘 · \.env/, '앱의 보호 규칙이 막았어요'], ['en', /^Blocked · \.env/, "The app's protection rules blocked this"]]) {
  test(`앱의 규칙이 막은 일: 줄은 막힘, 펼치면 무엇이 막았는지 한 줄: ${locale}`, async (t) => {
    M.setLocale(locale);
    t.after(() => M.setLocale('ko'));
    const v = await opened(t, [secret], `block-${locale}`, row, locale);
    assert.equal(v.text().split(why).length, 2, v.text());
    assert.doesNotMatch(v.text(), /거절|Declined|비밀값|결과|Result/);
    // 보통 보기: 접힌 줄에도 색이 아닌 낱말로
    await v.draw(screen(h(M.PartList, { key: 'n', parts: [secret], sid: `block-n-${locale}`, runs: false }), locale));
    assert.match(v.text(), locale === 'ko' ? /막힘/ : /Blocked/);
  });
}
test('훅이 막은 고침: 무엇이 막았는지와 훅이 적은 까닭이 함께. "거절한 까닭"이라고 하지 않아요', () => {
  const s = plain(found('a.js', h(M.PartList, { parts: [{ ...edit, status: 'denied', output: 'PreToolUse:Edit hook error: [./guard.sh]: 이 폴더에서는 쓰지 않아요' }], sid: 's', runs: false })));
  assert.match(s, /막힘 .*훅이 막았어요.*이 폴더에서는 쓰지 않아요$/);
  assert.doesNotMatch(s, /거절/);
});
test('안쪽 명령을 거절해도 바깥 명령이 돌고 실패했으면 "실패"와 종료 코드. 거절한 요청은 제 줄로 남아요', async (t) => {
  const deploy = { ...run, target: './deploy.sh', input: './deploy.sh', status: 'error', exit: 126, ms: 90000, output: 'uploaded 12 files' };
  const v = await opened(t, [deploy, ask(1, 't1', 'once'), ask(2, 't1', 'deny', { summary: 'rm -rf /srv' })], 'inner', /deploy/);
  assert.match(v.text(), /^\.\/deploy\.sh실패.*이번만 승인했어요.*종료 126.*uploaded 12 files/);
  assert.equal(count(v.text(), '거절함'), 1, v.text());
});
test('승인과 거절이 섞인 명령에는 "이번만 승인했어요"를 적지 않아요', async (t) => {
  const v = await opened(t, [{ ...no, output: DENY }, ask(1, 't9', 'once'), ask(2, 't9', 'deny')], 'mixed', /거절함/);
  assert.doesNotMatch(v.text(), /승인했어요/);
});
test('이름에 "멈춤"이 든 멈춘 명령도 멈춤이라고 말해요', async (t) => {
  const v = await opened(t, [{ ...run, target: '멈춤 상태 확인', status: 'stopped', output: '' }], 'cut-name', /멈춤 상태/);
  assert.equal(count(v.text(), '멈춤'), 2, v.text());
});
test('한 승인에 [되돌리기]는 하나: 한 번의 호출이 같은 파일을 두 군데 고쳐도', async (t) => {
  const v = await openScreen(t, { React, act });
  await undoRoom(v, 'two');
  const seen = [], twice = ['e1#0', 'e1#1'].map((id) => ({ ...edit, id }));
  await v.draw(screen(h(M.FileOpener.Provider, { value: { folder: '/w', open: (...a) => seen.push(a[3]) } }, h(M.StepList, { parts: [{ id: 's', kind: 'text', text: '두 군데를 고쳐요.' }, ...twice, ask(1, 'e1', 'room', { undo: 'two' })], sid: 'two' }))));
  await v.press(/두 군데/);
  M.openFilePane('k', { file: { id: '/w/a.js', name: 'a.js', path: '/w/a.js' }, source: { key: 'x', preview: async () => ({ kind: 'text', text: 'a' }) }, diff: '+a', asked: seen[0].asked });
  await v.draw(screen(h(M.FilePane, { key: 'two', request: M.filePaneOpen('k'), onClose() {} })));
  await v.settle();
  assert.equal(v.all('button').filter((b) => b.textContent === '되돌리기').length, 1);
  await v.draw(h('div'));
  await new Promise((ok) => { setTimeout(ok, 50); });
});

test('하나뿐인 줄: 백그라운드 명령은 지금 상태를, 웹 페이지는 [열기]를 잃지 않아요', async (t) => {
  const v = await openScreen(t, { React, act });
  const back = { ...run, output: 'Command running in background with ID: b1', task: { id: 'b1', state: 'running' } };
  const board = new Map([['b1', { id: 'b1', kind: 'shell', state: 'running', title: 'npm test', toolUseId: 't1', startedAt: Date.now() - 65e3 }]]);
  await v.draw(screen(h(M.TaskBoardCtx.Provider, { value: board }, h(M.StepList, { parts: [back], sid: 'back' }))));
  await v.press(/npm test/);
  assert.equal(v.all('.part-head').length, 0);
  assert.deepEqual(v.all('.part-lone-line').map((x) => /^일하는 중/.test(x.textContent)), [true], v.text());
  await v.draw(list([{ id: 'w1', kind: 'tool', tool: 'WebFetch', group: 'web', label: '웹 읽기', target: 'example.com', url: 'https://example.com/a', input: '', output: '본문', status: 'done' }], 'page'));
  await v.press(/example\.com/);
  assert.deepEqual([v.all('.part-lone').length, v.all('.part-open').map((x) => x.textContent).join()], [1, '열기'], v.text());
});

const cmd = (id, x = {}) => ({ ...run, id, target: `npm ${id}`, input: `npm ${id}`, output: `OUT-${id}`, ...x });
const said = { id: 'm1', kind: 'text', text: '먼저 시험을 돌려 볼게요.' };
const quiet = (parts, sid) => screen(h(M.QuietTurn, { parts, sid }));
test('도는 중에 펼쳐 읽던 결과는 다음 명령이 시작되고 끝나도 펼친 채예요. 새 명령은 접힌 채', async (t) => {
  const v = await openScreen(t, { React, act });
  await v.draw(quiet([cmd('q1')], 'live'));
  await v.press(/명령 1개/);
  await v.press(/npm q1/);
  assert.match(v.text(), /OUT-q1/);
  for (const next of [cmd('q2', { status: 'running', output: '' }), cmd('q2')]) { await v.draw(quiet([cmd('q1'), next], 'live')); assert.match(v.text(), /OUT-q1/, v.text()); }
  assert.doesNotMatch(v.text(), /OUT-q2/);
  // 접었다 다시 펼치면 저절로 펼쳐 둔 것은 잊어요
  await v.press(/^명령 2개 실행$/);
  await v.draw(quiet([cmd('q1'), cmd('q2'), cmd('q3')], 'live'));
  assert.doesNotMatch(v.text(), /OUT-/);
});
test('말에 딸린 줄도: 둘째 일이 붙어도 읽던 결과가 접히지 않아요', async (t) => {
  const v = await openScreen(t, { React, act });
  const list2 = (parts) => screen(h(M.StepList, { parts, sid: 'said-live' }));
  await v.draw(list2([said, cmd('s1')]));
  await v.press(/시험을 돌려/);
  assert.match(v.text(), /OUT-s1/);
  await v.draw(list2([said, cmd('s1'), cmd('s2', { status: 'running', output: '' })]));
  assert.match(v.text(), /OUT-s1/);
  await v.draw(list2([said, cmd('s1'), cmd('s2')]));
  assert.match(v.text(), /OUT-s1/);
  assert.doesNotMatch(v.text(), /OUT-s2/);
});
test('도는 하나뿐인 일은 펼쳐도 그 줄만. 끝나면 결과가 보여요', async (t) => {
  const v = await openScreen(t, { React, act });
  const at = (x) => screen(h(M.StepList, { parts: [said, cmd('d1', x)], sid: 'doing' }));
  await v.draw(at({ status: 'running', output: 'OUT-half' }));
  await v.press(/시험을 돌려/);
  assert.doesNotMatch(v.text(), /OUT-half/, '도는 중의 출력이 저절로 쏟아지지 않아요');
  await v.draw(at({}));
  assert.match(v.text(), /OUT-d1/);
});
