// 보조 에이전트 상세 화면(설계 agent-activity P4, src/ui/AgentDetail.jsx): Mac 이 상세를 못 읽어도(ACP·옛 Mac) 아래 대화의 조각과 작업판 줄로 그리고,
// 대화 안 보조 에이전트 줄은 누르면 상세로 가는 줄(펼치는 줄이 아님)이 됩니다. 가짜 remote·서버 그리기로만 돌립니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
async function withVite(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}

const agent = { id: 'p1', ref: 'toolu_a', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '폰 화면 점검', input: '폰 화면 문구를 모두 점검해 줘', status: 'running', task: { id: 'a1', state: 'running' }, startedAt: Date.now() - 65e3 };
const kids = [
  { id: 'p2', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'Home.jsx', status: 'done', sub: true, parent: 'p1' },
  { id: 'p3', kind: 'diff', file: 'home.css', added: 3, removed: 1, status: 'done', sub: true, parent: 'p1' },
];

test('상세 화면: Mac 이 기록을 못 읽어도 대화 조각·작업판 줄로 이름·지시·한 일·바뀐 파일·[멈추기]를 그림(ko·en)', async () => {
  await withVite(async (load) => {
    const { default: AgentDetail } = await load('/src/ui/AgentDetail.jsx');
    const { rememberScope } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const scope = { kind: 'solo', key: 'claude:k' };
    rememberScope(scope, { entries: [{ id: 'e1', type: 'ai', parts: [agent, ...kids] }], parts: [], tasks: [{ id: 'a1', kind: 'agent', title: '폰 화면 점검', state: 'running', toolUseId: 'toolu_a', startedAt: Date.now() - 65e3, summary: '문구를 비교하는 중' }], send: async () => {}, ready: true, stopTask: async () => ({ stopped: true }) });
    const room = { remote: { mac: { sid: 'x' }, tasks: { log: () => new Promise(() => {}) } } };
    const html = draw('ko', React.createElement(AgentDetail, { room, scope, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, toast() {}, onBack() {} }));
    assert.match(html, /폰 화면 점검/);
    assert.match(html, /돌고 있음/);
    assert.match(html, /문구를 비교하는 중/, '도는 동안 진행 요약');
    assert.match(html, /멈추기/);
    assert.match(html, /받은 지시[\s\S]*폰 화면 문구를 모두 점검해 줘/);
    assert.match(html, /한 일[\s\S]*Home\.jsx/);
    assert.match(html, /home\.css[\s\S]*\+3[\s\S]*−1/);
    assert.doesNotMatch(html, /결과/, '도는 중에는 결과 칸 없음');
    const en = draw('en', React.createElement(AgentDetail, { room, scope, agentRef: { toolUseId: 'toolu_a' }, toast() {}, onBack() {} }));
    assert.match(en, /Instructions[\s\S]*Work/);
  });
});

test('대화 안 보조 에이전트 줄: 상세로 가는 길이 있으면 누르면 가는 줄(›), 없으면 지금처럼 펼치는 줄', async () => {
  await withVite(async (load) => {
    const { AgentSteps } = await load('/src/ui/AiSteps.jsx');
    const { AgentOpen } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const draw = (el) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, el));
    const parts = [{ ...agent, status: 'done', task: { id: 'a1', state: 'done' } }, ...kids, { id: 'p9', kind: 'text', text: '다 봤어요' }];
    const plain = draw(React.createElement(AgentSteps, { parts }));
    const linked = draw(React.createElement(AgentOpen.Provider, { value: () => {} }, React.createElement(AgentSteps, { parts })));
    const row = (html) => html.slice(Math.max(0, html.indexOf('폰 화면 점검') - 600), html.indexOf('폰 화면 점검'));
    assert.match(row(plain), /aria-expanded/);
    assert.doesNotMatch(row(linked), /aria-expanded/);
  });
});

test('상세 화면 정리(Mac 과 같은 차례·문구): 상태 알약 O 고리, 접힌 지시, 칸 제목 없이 묶음 한 줄·요약 구분 줄·받은 말, 머리의 [멈추기] 아이콘(ko·en)', async () => {
  await withVite(async (load) => {
    const { default: AgentDetail } = await load('/src/ui/AgentDetail.jsx');
    const { rememberScope } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const kid = (p) => ({ ...p, sub: true, parent: 'p1' });
    const steps = [
      kid({ id: 'k1', kind: 'thinking', text: '어디부터', done: true }),
      kid({ id: 'k2', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', status: 'done' }),
      kid({ id: 'k3', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm run lint', status: 'error' }),
      kid({ id: 'k4', kind: 'text', text: '먼저 문구를 볼게요' }),
      kid({ id: 'k5', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: 'This session is being continued from a previous conversation' }),
      kid({ id: 'k6', kind: 'notice', message: true, text: '받은 말: 이것도 봐 줘', body: '이것도 봐 줘' }),
    ];
    const scope = { kind: 'solo', key: 'claude:tidy' };
    rememberScope(scope, { entries: [{ id: 'e1', type: 'ai', parts: [{ ...agent, input: '폰 화면 문구를 모두 점검해 줘\n둘째 줄' }, ...steps] }], parts: [], tasks: [{ id: 'a1', kind: 'agent', title: '폰 화면 점검', state: 'running', toolUseId: 'toolu_a', startedAt: Date.now() - 65e3, summary: '문구를 비교하는 중' }], send: async () => {}, ready: true, stopTask: async () => ({ stopped: true }) });
    const room = { remote: { mac: { sid: 'x' }, tasks: { log: () => new Promise(() => {}) } } };
    const el = React.createElement(AgentDetail, { room, scope, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, toast() {}, onBack() {} });
    const html = draw('ko', el);
    assert.match(html, /<header[^]*?aria-label="멈추기"[^]*?<\/header>/, '[멈추기]는 머리 줄의 아이콘 단추');
    assert.match(html, /agent-detail-pill"><i class="spin sm work"[^]*?돌고 있음 · 1분/);
    assert.match(html, /agent-detail-note"><i class="spin md work"[^]*?문구를 비교하는 중/);
    assert.match(html, /aria-expanded="false"[^]*?받은 지시<\/span><span class="agent-detail-quote-first">폰 화면 문구를 모두 점검해 줘<\/span>/);
    assert.doesNotMatch(html, /둘째 줄/);
    assert.match(html, /<h3 class="sr-only">한 일<\/h3>/);
    assert.match(html, /명령 2개 실행함 · 생각 1번<\/span>[^]*?1개 실패/);
    assert.doesNotMatch(html, /npm run lint/, '글 앞의 묶음은 접힘');
    assert.match(html, /먼저 문구를 볼게요/);
    assert.match(html, /class="agent-detail-rule" aria-expanded="false"><span>기록을 요약하고 이어 감<\/span>/);
    assert.doesNotMatch(html, /This session is being continued/);
    assert.match(html, /agent-detail-quote said[^]*?받은 말<\/span><span class="agent-detail-quote-first">이것도 봐 줘/);
    const en = draw('en', el);
    assert.match(en, /Ran 2 commands · Thought once/);
    assert.match(en, /Summarized the history and kept going/);
  });
});

test('단계 묶음 머리의 대상(지금 도는 명령)은 펼쳐도 한 줄 말줄임(좁은 폭에서 단어 중간이 꺾이지 않게)', () => {
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.ai-step\.agent-steps\.open > \.ai-step-head > \.ai-step-target \{ white-space: nowrap; overflow-wrap: normal; \}/);
  // 일반 단계는 그대로 펼치면 전체가 보여요
  assert.match(css, /\.ai-step\.open \.ai-step-target \{ white-space: normal; overflow-wrap: anywhere; \}/);
});
