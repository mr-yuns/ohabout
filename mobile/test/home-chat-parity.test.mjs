// 홈 대화를 Mac 과 같게(WP9): 수정해서 보내기·답을 받지 못함 규칙, 범위 상태의 목표·제안, 되감은 줄 지우기, 새 요청이 가는 길, 목표 줄·제안 칩·가져온 말·채널 정보·명령 붙임·승인 되돌리기·질문 카드 그리기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RemoteAi } from '../src/bridge/remote.js';
import { ScopeFeed, extraOf } from '../src/ui/aiFeed.js';
import { editableMine, unansweredMine } from '../src/ui/aiState.js';
import { join, line, mac } from './support/twoMacs.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
async function withVite(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}
const drawIn = async (load) => {
  const { I18nProvider } = await load('@app/lib/i18n.jsx');
  const { setLocale } = await load('@core/i18n/index.mjs');
  return (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
};
const turn = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => { setImmediate(r); }); };

test('수정해서 보내기는 글만 있는 마지막 내 말에만(Mac lastMe 와 같이 요약·끼워 넣은 말·예약 실행은 건너뜀)', () => {
  const me = (id, more = {}) => ({ id, type: 'me', text: '말', ...more });
  assert.equal(editableMine([me('a'), { id: 'b', type: 'ai', text: '답' }, me('c')]), 'c');
  assert.equal(editableMine([me('a'), me('s', { steered: true }), me('k', { compact: true }), me('r', { scheduled: true })]), 'a', '요약·끼워 넣은 말·예약 실행은 마지막 말로 보지 않음');
  for (const more of [{ local: true }, { failed: true }, { aside: true }, { handoff: { title: 'x' } }, { cut: true }, { files: [{ name: 'a.png' }] }, { quotes: 2 }, { text: '' }]) {
    assert.equal(editableMine([me('a', more)]), '', JSON.stringify(more));
  }
  assert.equal(editableMine([]), '');
});

test('파일을 붙인 말도 Mac 이 파일을 다시 붙여 주면(info.editFiles) 수정해서 보내기를 둬요. 고른 글은 여전히 빼요', () => {
  const me = (id, more = {}) => ({ id, type: 'me', text: '말', ...more });
  assert.equal(editableMine([me('a', { files: [{ name: 'a.png' }] })], { files: true }), 'a');
  assert.equal(editableMine([me('a', { text: '', files: [{ name: 'a.png' }] })], { files: true }), 'a', '파일만 보낸 말도(Mac 과 같음)');
  assert.equal(editableMine([me('a', { files: [{ name: 'a.png' }] })]), '', '옛 Mac 은 글만 있는 말에만');
  for (const more of [{ quotes: 1 }, { text: '' }, { local: true }, { cut: true }]) assert.equal(editableMine([me('a', { files: more.text === '' ? [] : [{ name: 'a.png' }], ...more })], { files: true }), '', JSON.stringify(more));
});

test('"답을 받지 못했어요": 마지막 답 뒤의 내 말만, 일하는 중이면 없음(Mac entryFlags 와 같음)', () => {
  const rows = [{ id: 'm0', type: 'me' }, { id: 'a0', type: 'ai' }, { id: 'm1', type: 'me' }, { id: 'h', type: 'me', handoff: { title: 'x' } }, { id: 'k', type: 'me', compact: true }, { id: 'l', type: 'me', local: true }, { id: 'm2', type: 'me' }];
  assert.deepEqual([...unansweredMine(rows)], ['m2', 'm1']);
  assert.deepEqual([...unansweredMine(rows, true)], []);
  assert.deepEqual([...unansweredMine([...rows, { id: 'e', type: 'error' }])], []);
  assert.deepEqual([...unansweredMine([{ id: 'm', type: 'me' }, { id: 'b', type: 'bgEdits' }])], [], '차례 사이 편집 줄도 답으로 봄');
});

test('범위 상태: 다음 요청 제안과 Codex 목표를 받고, 모양이 틀리면 버림', () => {
  const { extra } = extraOf({ suggestion: '테스트도 돌려 줘', goal: { objective: '모두 통과', status: 'paused' } });
  assert.deepEqual([extra.suggestion, extra.goal], ['테스트도 돌려 줘', { objective: '모두 통과', status: 'paused' }]);
  const bad = extraOf({ suggestion: 7, goal: { objective: '' } }).extra;
  assert.deepEqual(['suggestion' in bad, 'goal' in bad], [false, false]);
  assert.equal(extraOf({ suggestion: '가'.repeat(900) }).extra.suggestion.length, 500);
});

test('Mac 이 되감아 지운 줄(entry 의 gone)은 폰 기록에서도 빠져요', async () => {
  const KEY = 'solo:claude:k1';
  const scope = { kind: 'solo', key: KEY };
  const a = mac('a', { device: 'MacBook', key: KEY, log: [line('e1', '처음 말', 'me'), line('e2', '답')] });
  const p = join(RemoteAi, [a]);
  const feed = new ScopeFeed({ remote: p.remote, scope, room: { on() {}, off() {} }, timers: { set() {}, clear() {} } });
  feed.start(); await turn();
  assert.deepEqual(feed.state.entries.map((e) => e.id), ['e1', 'e2']);
  p.event(a, 'entry', { scope, entry: { id: 'e2', type: 'ai', text: '', gone: true } }); await turn();
  p.event(a, 'entry', { scope, entry: { id: 'e1', type: 'me', text: '', gone: true } }); await turn();
  assert.deepEqual(feed.state.entries.map((e) => e.id), []);
});

test('새 요청은 Mac 이 아는 이름과 모양으로 가요(범위는 key 나 roomId 하나)', async () => {
  const KEY = 'solo:claude:k1';
  const a = mac('a', { device: 'MacBook', key: KEY });
  const p = join(RemoteAi, [a]); await turn(); a.asked.length = 0;
  const solo = { kind: 'solo', key: KEY }, room = { kind: 'room', roomId: 5 };
  await p.remote.turn.rewind(solo, 'e1', { check: true });
  await p.remote.turn.rewind(room, 'e2', { files: true });
  await p.remote.turn.rewind(solo, 'e3');
  await p.remote.turn.rewind(room, 'e4', { attach: true });
  await p.remote.turn.editFiles(solo, 'e5');
  await p.remote.turn.shell(solo, 'npm test');
  await p.remote.turn.omitShell(room, 's1');
  await p.remote.turn.goal(solo, 'clear');
  await p.remote.approvals.undos();
  await p.remote.approvals.undos(solo);
  await p.remote.approvals.undos(room);
  await p.remote.approvals.undo('tok-1');
  const sent = a.asked.splice(0).map(([op, args]) => { const { consentProvider, ...rest } = args || {}; return [op, rest]; });
  assert.deepEqual(sent.filter(([op]) => op !== 'info'), [
    ['turn.rewind', { key: KEY, entryId: 'e1', check: true }],
    ['turn.rewind', { roomId: 5, entryId: 'e2', files: true }],
    ['turn.rewind', { key: KEY, entryId: 'e3', files: false }],
    ['turn.rewind', { roomId: 5, entryId: 'e4', files: false, attach: true }],
    ['turn.editFiles', { key: KEY, entryId: 'e5' }],
    ['turn.shell', { key: KEY, command: 'npm test' }],
    ['turn.omitShell', { roomId: 5, entryId: 's1' }],
    ['turn.goal', { key: KEY, action: 'clear' }],
    ['approval.undos', {}],
    ['approval.undos', { key: KEY }],
    ['approval.undos', { roomId: 5 }],
    ['approval.undo', { token: 'tok-1' }],
  ]);
});

test('목표 줄·제안 칩·명령 붙임 줄·채널 정보·가져온 말(ko·en)', async () => {
  await withVite(async (load) => {
    const { GoalLine, SuggestChip, ShellAttach, ContextNote, SentQuotes } = await load('/src/ui/AiChatMore.jsx');
    const draw = await drawIn(load);
    const fn = () => {};
    const goal = (status) => draw('ko', React.createElement(GoalLine, { goal: { objective: '테스트 모두 통과', status }, ready: true, working: false, onResume: fn, onEdit: fn, onClear: fn }));
    assert.match(goal('paused'), /테스트 모두 통과[^]*멈춤[^]*이어 하기[^]*수정[^]*지우기/);
    assert.doesNotMatch(goal('active'), /이어 하기/, '스스로 이어 가는 목표에는 [이어 하기]가 없음');
    assert.equal(draw('ko', React.createElement(GoalLine, { goal: null, onResume: fn, onEdit: fn, onClear: fn })), '');
    assert.match(draw('en', React.createElement(GoalLine, { goal: { objective: 'Ship it', status: 'blocked' }, ready: true, onResume: fn, onEdit: fn, onClear: fn })), /Ship it/);
    assert.match(draw('ko', React.createElement(SuggestChip, { text: '테스트도 돌려 줘', onPick: fn })), /class="ai-sugg"[^]*테스트도 돌려 줘/);
    assert.equal(draw('ko', React.createElement(SuggestChip, { text: '', onPick: fn })), '');
    const shell = (attach, onOmit = fn) => draw('ko', React.createElement(ShellAttach, { e: { id: 's1', attach }, onOmit }));
    assert.match(shell('next'), /다음 요청에 함께 보내요[^]*다음 요청에서 빼기/);
    assert.doesNotMatch(shell('sent'), /빼기/, '이미 보낸 결과는 뺄 수 없음');
    assert.doesNotMatch(shell('next', null), /빼기/, '뺄 길이 없으면(Mac 꺼짐) 글만');
    assert.equal(shell('weird'), '');
    assert.match(draw('ko', React.createElement(ContextNote, { info: { fields: ['room', 'tasks'] }, dm: { id: 5, dm: false } })), /aria-expanded="false"[^]*전달한 채널 정보/);
    assert.match(draw('ko', React.createElement(ContextNote, { info: { fields: ['room'] }, dm: { id: 6, dm: true } })), /전달한 다이렉트 메시지 정보/);
    assert.match(draw('ko', React.createElement(SentQuotes, { e: { quotes: 2, quoted: [{ author: '박서준', at: '', text: '배포는 금요일' }] } })), /ai-quotes-head[^]*선택한 메시지 2개/);
    assert.match(draw('ko', React.createElement(SentQuotes, { e: { quotes: 1 } })), /class="ai-file"/, '내용을 모르는 옛 Mac 은 칩만');
  });
});

test('답한 승인의 [되돌리기]·여러 질문 카드의 제목·답하지 않은 질문(ko·en)', async () => {
  await withVite(async (load) => {
    const { AskLines, AskUndo, QuestionCard } = await load('/src/ui/AiSteps.jsx');
    const draw = await drawIn(load);
    const wanted = [];
    const undo = (state) => ({ state: () => state, want: (x) => wanted.push(x), run: async () => {} });
    const p = { id: 't', kind: 'tool', group: 'command', asked: [{ id: 'q1', approvalId: 'a1', state: 'rule', ruleLabel: 'npm test', undo: 'tok-1' }] };
    const lines = (value) => draw('ko', React.createElement(AskUndo.Provider, { value }, React.createElement(AskLines, { p })));
    assert.match(lines(undo('can')), /이제 npm test[^]*묻지 않아요[^]*>되돌리기</);
    assert.match(lines(undo('done')), /npm test[^]*다시 물어봐요/);
    assert.doesNotMatch(lines(undo('done')), />되돌리기</);
    assert.doesNotMatch(lines(null), />되돌리기</, '옛 Mac: 글만');
    const card = { kind: 'question', state: 'answered', title: '배포 준비', questions: [{ id: 'a', question: '언제 배포할까요?', options: [{ label: '오늘' }] }, { id: 'b', question: '누가 볼까요?', options: [{ label: '나' }] }], answers: { a: '오늘' } };
    const html = draw('ko', React.createElement(QuestionCard, { p: card }));
    assert.match(html, /class="ai-q-title selectable">배포 준비</);
    assert.match(html, /누가 볼까요\?[^]*이 질문에는 답하지 않았어요\./, '고르지 않은 질문');
    assert.doesNotMatch(draw('ko', React.createElement(QuestionCard, { p: { ...card, questions: card.questions.slice(0, 1) } })), /ai-q-title/, '질문 하나면 제목을 따로 두지 않음(Mac 과 같음)');
    assert.match(draw('en', React.createElement(QuestionCard, { p: card })), /ai-q-none/);
  });
});

test('대화 화면 연결: 이 Mac 이 아는 것만 단추로, 보조 에이전트 판의 [대화에서 보기], 말 걸기 칸 없음', () => {
  const parts = src('../src/ui/AiParts.jsx');
  for (const flag of ['rewind', 'shell', 'goal', 'askUndo']) assert.match(parts, new RegExp(`useMacFlag\\(remote, '${flag}'\\)`), flag);
  assert.match(parts, /const editFilesOn = useMacFlag\(remote, 'editFiles'\) && !!attach\.limits/, '파일을 다시 붙이는 Mac 에서만 파일이 든 말을 고쳐 보냄');
  assert.match(parts, /remote\.turn\.editFiles\(scope, e\.id\)\.then\(\(got\) => filesRef\.current\(got\)/, '고쳐 보내기: Mac 이 붙인 번호로(다시 올리지 않음)');
  assert.match(parts, /s\.draft\.giveBack\('', list, attach\.limits\.count\)/, '줄에서 취소한 파일과 같은 길로 입력칸에');
  assert.match(parts, /toast\(t\('main\.aiFiles\.couldntFindFileRecord'\), 'bad'\)/, '찾지 못한 파일은 Mac 과 같은 알림');
  assert.match(parts, /remote\.turn\.rewind\(scope, e\.id, \{ files, attach: editFilesOn && !!e\.files\?\.length \}\)/, '되감기도 Mac 처럼 파일을 다시 붙임');
  assert.match(parts, /<RewindConfirm ask=\{rewindAsk\} onRun=\{doRewind\}/);
  assert.match(parts, /\['undo_conflict', 'undo_missing'\]\.includes\(err\?\.code\)/, '파일 충돌이면 기록만 되감을지 다시 물음(Mac 과 같음)');
  assert.match(parts, /<FindBar f=\{finder\} \/>/);
  assert.match(parts, /<AskUndo\.Provider value=\{askUndo\}>/);
  assert.match(parts, /goTurn \}\} \/>/, '작업 판에 대화로 가는 길');
  const sheet = src('../src/ui/WorkSheet.jsx');
  assert.match(sheet, /onShow=\{snap\.goTurn \? \(ref\) => \{ close\(\); snap\.goTurn\(ref\); \} : null\}/);
  const detail = src('../src/ui/AgentDetail.jsx');
  assert.doesNotMatch(detail, /AgentSay|work-say|tasks\.say/, '어느 플랫폼도 받지 않는 말 걸기 칸은 뺐어요');
  assert.match(src('../src/ui/routes.jsx'), /'homeAi\.chat': \(p, c\) => <SoloChat [^\n]*rooms=\{c\.rooms\} spaces=\{c\.spaces\}/, '홈 대화 답 [공유]의 보낼 곳');
});

test('대화 안 찾기: 접힌 일 줄(도구 입력·출력·생각) 안의 글도 찾고, 찾는 동안만 그 줄을 펼쳐요(간단히·자세히 모두)', async () => {
  await withVite(async (load) => {
    const { FindText, TurnParts } = await load('/src/ui/AiSteps.jsx');
    const draw = await drawIn(load);
    const parts = [
      { id: 't1', kind: 'tool', group: 'command', tool: 'Bash', status: 'done', input: 'echo 숨은바늘', output: '출력바늘', target: 'echo' },
      { id: 'k1', kind: 'thinking', done: true, text: '생각바늘 입니다' },
      { id: 't2', kind: 'tool', group: 'command', tool: 'Bash', status: 'done', input: 'ls', output: '없음', target: 'ls' },
    ];
    for (const mode of ['compact', 'verbose']) {
      const html = (q) => draw('ko', React.createElement(FindText.Provider, { value: q }, React.createElement(TurnParts, { foldKey: `k-${mode}`, parts, mode })));
      assert.doesNotMatch(html(''), /숨은바늘|출력바늘|생각바늘/, `${mode}: 안 찾으면 접힌 채`);
      assert.match(html('숨은바늘'), /숨은바늘/, `${mode}: 도구 입력`);
      assert.match(html('출력바늘'), /출력바늘/, `${mode}: 도구 출력`);
      if (mode === 'verbose') assert.match(html('생각바늘'), /생각바늘/, '자세히: 생각'); // 간단히 보기는 Mac 처럼 생각을 보이지 않아요
      assert.doesNotMatch(html('전혀없는말'), /숨은바늘|출력바늘|생각바늘/, `${mode}: 없는 말은 펼치지 않음`);
    }
  });
});
