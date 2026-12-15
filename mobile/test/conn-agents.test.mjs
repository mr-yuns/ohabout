// 설정 › 연결(폰): 서버 공개 주소는 보이지 않고, 내 Mac에서 연결한 에이전트를 보기만 해요(PLAN task 9a)
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));

test('에이전트 연결 줄: 이름·만든 곳·Mac과 같은 상태', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { agentConnRows } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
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

test('설정 › 연결(폰): 서버 공개 주소를 그리지 않고 에이전트 연결은 읽기 전용', () => {
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /settings\.connections\.(publicUrl|thisServer)/);
  assert.doesNotMatch(src, /srv\.publicUrl/);
  const at = src.indexOf('export function AgentConnections');
  const body = src.slice(at, src.indexOf('export function ConnectionsPage'));
  assert.doesNotMatch(body, /Busy|room\.api|connectLocalAgents|disconnect/, '폰은 에이전트를 잇거나 끊지 않음');
  assert.equal((body.match(/<button/g) || []).length, 0, '잇기·끊기 단추 없음');
  assert.match(body, /useScreenFail\(failed \? t\('mobile\.svc\.agentsFailed'\) : '', \(\) => setAgain\(\(n\) => n \+ 1\)\)/, '실패하면 앱 맨 위 안내 띠(↻ = 다시 읽기)');
  assert.doesNotMatch(body, /ErrorLine/, '화면 안 [다시 시도] 줄 없음');
});

test('서비스 연결 기능이 꺼져도 Mac 이 있으면 연결 화면이 열리고 에이전트만 보여요', async () => {
  const root = new URL('../src/ui/', import.meta.url);
  assert.match(readFileSync(new URL('Me.jsx', root), 'utf8'), /svcBotConnectors === true \|\| room\?\.remote \? <NavRow/);
  assert.match(readFileSync(new URL('routes.jsx', root), 'utf8'), /svcOn=\{c\.user\?\.features\?\.svcBotConnectors === true\}/);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ConnectionsPage } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const remote = { macs: [], mac: null, macGen: 0, on() {}, off() {}, info: async () => ({ ais: [] }) };
    const calls = [];
    const room = { remote, api: async (...a) => { calls.push(a); throw new Error('404'); }, on() {}, off() {} };
    const off = renderToStaticMarkup(React.createElement(ConnectionsPage, { room, svcOn: false, onBack() {} }));
    assert.match(off, /에이전트 연결/);
    assert.doesNotMatch(off, /내 연결|내 외부 계정|불러오는 중|inline-error/, '서비스 부분(내 연결·외부 계정·오류 줄)은 숨김');
    assert.equal(calls.length, 0);
    const on = renderToStaticMarkup(React.createElement(ConnectionsPage, { room, svcOn: true, onBack() {} }));
    assert.match(on, /불러오는 중/, '기능이 켜져 있으면 서비스 연결 자료를 기다림');
  } finally { await server.close(); }
});

test('첫 info 를 기다리는 동안 불러오는 중 표시', () => {
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function AgentConnections'), src.indexOf('export function ConnectionsPage'));
  assert.match(body, /!rows && !failed \? <p className="svc-loading"><Spinner small \/>/);
  assert.match(body, /!rows && !failed \? <MacWaitNotice mac=\{mac\} \/>/, '기다리는 Mac 안내는 묶음 카드 밖');
});
