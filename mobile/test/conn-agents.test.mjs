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
      { id: 'cursor', name: 'Cursor', connected: true, ok: false },
      { id: 'llm', connected: true, ok: true },
    ]);
    assert.deepEqual(rows.map((r) => r.id), ['claude', 'codex', 'cursor'], 'llm 같은 내부 항목은 뺌');
    assert.equal(rows[0].label, '사용 가능');
    assert.equal(rows[0].tone, 'ok');
    assert.match(rows[0].sub, /claude · Anthropic/);
    assert.equal(rows[1].label, '로그인 필요');
    assert.equal(rows[2].label, '설치 필요', '옛 Mac(available 없음)은 ok 로 판단');
    assert.deepEqual(agentConnRows(null), []);
  } finally { await server.close(); }
});

test('설정 › 연결(폰): 서버 공개 주소를 그리지 않고 에이전트 연결은 읽기 전용', () => {
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /settings\.connections\.(publicUrl|thisServer)/);
  assert.doesNotMatch(src, /srv\.publicUrl/);
  const at = src.indexOf('export function AgentConnections');
  const body = src.slice(at, src.indexOf('export function ConnectionsPage'));
  assert.doesNotMatch(body, /<button|Busy|room\.api|connectLocalAgents|disconnect/, '폰은 에이전트를 잇거나 끊지 않음');
});
