// 설정 › 에이전트 연결(폰): 내 Mac에서 연결한 에이전트를 보기만 해요(PLAN task 9a). 서비스 봇 외부 연결은 폰에 없어요(결정 D2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const src = () => readFileSync(new URL('../src/ui/AgentConnections.jsx', import.meta.url), 'utf8');

test('에이전트 연결 줄: 이름·만든 곳·Mac과 같은 상태', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { agentConnRows } = await server.ssrLoadModule('/src/ui/AgentConnections.jsx');
    const rows = agentConnRows([
      { id: 'claude', name: 'Claude Code', connected: true, ok: true, available: true },
      { id: 'codex', name: 'Codex', connected: true, ok: false, available: true, login: 'needed' },
      { id: 'cursor', name: 'Cursor', connected: true, available: false },
      { id: 'llm', connected: true, ok: true },
    ]);
    assert.deepEqual(rows.map((r) => r.id), ['claude', 'codex', 'cursor'], 'llm 같은 내부 항목은 뺌');
    assert.equal(rows[0].label, '사용 가능');
    assert.equal(rows[0].tone, 'ok');
    assert.match(rows[0].sub, /claude · Anthropic/);
    assert.equal(rows[1].label, '로그인 필요');
    assert.equal(rows[2].label, '설치 필요', '설치 안 됨');
    assert.deepEqual(agentConnRows(null), []);
  } finally { await server.close(); }
});

test('에이전트 연결은 읽기 전용: 잇기·끊기 단추 없음, 실패는 앱 맨 위 안내 띠, 앱이 앞에 오면 다시 읽음', () => {
  const body = src();
  assert.doesNotMatch(body, /Busy|room\.api|connectLocalAgents|disconnect|svc-connect/, '폰은 에이전트를 잇거나 끊지 않고 서비스 연결도 읽지 않음');
  assert.equal((body.match(/<button/g) || []).length, 0, '잇기·끊기 단추 없음');
  assert.match(body, /useScreenFail\(failed \? t\('mobile\.svc\.agentsFailed'\) : '', \(\) => setAgain\(\(n\) => n \+ 1\)\)/, '실패하면 앱 맨 위 안내 띠(↻ = 다시 읽기)');
  assert.doesNotMatch(body, /ErrorLine/, '화면 안 [다시 시도] 줄 없음');
  assert.match(body, /room\.on\?\.\('foreground', front\)/);
});

test('설정의 에이전트 연결 줄은 Mac 이 이어져 있을 때만, 화면 제목이 곧 묶음 이름(머리글 겹침 없음)', async () => {
  assert.match(readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8'), /\{room\?\.remote \? <NavRow icon="Link" tone="mono" title=\{t\('settings\.nav\.ai'\)\}/);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AgentConnectionsPage } = await server.ssrLoadModule('/src/ui/AgentConnections.jsx');
    const remote = { macs: [], mac: null, macGen: 0, on() {}, off() {}, info: async () => ({ ais: [] }) };
    const room = { remote, api: async () => assert.fail('서버를 읽지 않아요'), on() {}, off() {} };
    const html = renderToStaticMarkup(React.createElement(AgentConnectionsPage, { room, onBack() {} }));
    assert.equal((html.match(/에이전트 연결/g) || []).length, 1, '화면 제목 하나');
    assert.match(html, /Mac이 켜져 있으면 연결한 에이전트를 볼 수 있어요/);
    assert.doesNotMatch(html, /내 연결|내 외부 계정|section-title/);
  } finally { await server.close(); }
});

test('첫 info 를 기다리는 동안 불러오는 중 표시', () => {
  const body = src();
  assert.match(body, /!rows && !failed \? <p className="agent-conn-loading"><Spinner small \/>/);
  assert.match(body, /!rows && !failed \? <MacWaitNotice mac=\{mac\} \/>/, '기다리는 Mac 안내는 묶음 카드 밖');
});
