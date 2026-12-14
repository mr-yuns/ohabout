// 서비스 봇 v2 PR 11(Slack 연결) 폰 쪽(설계안 7.8: 보기·[끊기]·[잊기]만, 구성 토큰 붙여 넣기·앱 만들기·설치는 Mac)
//   · 설정 › 연결의 Slack 줄 아래 글(워크스페이스·구성 토큰 보관/없음·봇 앱 수), 끊기 시트의 [토큰 잊기]·앱 지움 안내
//   · 봇 자세히 연결 상태 줄은 Slack 워크스페이스 이름, 설치 전·관리자 승인 대기면 "Mac에서 고쳐 주세요"
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));

test('설정 › 연결·봇 자세히: Slack 줄(보기만)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { extSubM, BotConnList } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const ext = { slack: { connections: [{ id: 5, teamName: 'Acme', hasToken: true, apps: 2 }, { id: 6, teamName: 'Side', hasToken: false, apps: 1 }] } };
    assert.equal(extSubM({ id: 5, provider: 'slack' }, ext), 'Acme 워크스페이스 · 구성 토큰 보관 중 · 봇 앱 2개');
    assert.equal(extSubM({ id: 6, provider: 'slack' }, ext), 'Side 워크스페이스 · 구성 토큰 없음 · 봇 앱 1개');
    assert.equal(extSubM({ id: 9, provider: 'slack' }, ext), '');
    const html = renderToStaticMarkup(React.createElement(BotConnList, { list: [
      { provider: 'slack', providerLabel: 'Slack', status: 'ok', connection: { label: 'Acme', extAccount: 'T0ACME' }, scopes: [] },
    ] }));
    assert.match(html, /Slack[\s\S]*Acme Slack 워크스페이스[\s\S]*연결됨/);
    assert.doesNotMatch(html, /T0ACME/, '팀 번호 대신 이름');
    const fix = renderToStaticMarkup(React.createElement(BotConnList, { list: [{ provider: 'slack', providerLabel: 'Slack', status: 'admin', connection: { label: 'Acme' }, scopes: [] }] }));
    assert.match(fix, /Mac에서 고쳐 주세요[\s\S]*관리자 승인 대기/);
  } finally { await server.close(); }
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(src, /\/api\/svc-connect\/slack\/\$\{c\.id\}\/forget/, '[토큰 잊기]');
  assert.match(src, /mobile\.svc\.dropSlack/);
  assert.match(ko('mobile.svc.dropSlack'), /이 워크스페이스에 만든 봇 앱은 Slack 에서 삭제해요/);
  assert.doesNotMatch(src, /'POST', '\/api\/svc-connect\/slack'/, '폰은 구성 토큰을 받지 않음');
});
