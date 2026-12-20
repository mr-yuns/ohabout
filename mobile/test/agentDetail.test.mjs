// 보조 에이전트 상세 화면(설계 agent-activity P4, src/ui/AgentDetail.jsx): Mac 이 상세를 못 읽어도(ACP·옛 Mac) 아래 대화의 조각과 작업판 줄로 그리고,
// 대화 안 보조 에이전트 줄은 누르면 상세로 가는 줄(펼치는 줄이 아님)이 됩니다. 가짜 remote·서버 그리기로만 돌립니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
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
