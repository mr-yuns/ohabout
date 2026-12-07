// 서비스 봇 v2 PR 12(Google: Gmail·Calendar) 폰 쪽(설계안 7.8: 보기·[끊기]만, 로그인·마법사·허용 바꾸기는 Mac)
//   · 설정 › 연결의 Google 줄 아래 글(메일·이은 Mac·테스트 모드·다시 로그인은 Mac), 줄에 기기 번호를 보이지 않음, 끊기 시트의 "그 Mac 이 폐기" 안내
//   · 봇 자세히 연결 상태 줄: Gmail·Google Calendar 계정·확인하는 Mac·허용(답장 초안만/보내기 허용), 다시 로그인 필요면 "Mac에서 고쳐 주세요"
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));

test('설정 › 연결·봇 자세히: Google 줄(보기만)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { extSubM, BotConnList, connRowSub } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const google = { device: 'dev-1f2e', deviceName: 'MacBook Pro', testing: true, scopes: [] };
    assert.equal(extSubM({ id: 3, provider: 'google', extAccount: 'kim@example.com', status: 'expiring', google }), 'kim@example.com · MacBook Pro에서 연결 · 테스트 모드(7일마다 다시 로그인)');
    assert.equal(extSubM({ id: 3, provider: 'google', extAccount: 'kim@example.com', status: 'relogin', google: { ...google, testing: false } }), 'kim@example.com · MacBook Pro에서 연결 · 다시 로그인은 Mac에서');
    const conn = { extAccount: 'kim@example.com', label: 'MacBook Pro', google };
    assert.equal(connRowSub({ provider: 'gmail', state: 'on', scopes: [], connection: conn }), 'kim@example.com · MacBook Pro에서 확인 · 답장 초안만');
    assert.equal(connRowSub({ provider: 'gmail', state: 'on', scopes: ['send'], connection: conn }), 'kim@example.com · MacBook Pro에서 확인 · 보내기 허용(늘 승인)');
    assert.equal(connRowSub({ provider: 'calendar', state: 'off', scopes: [], connection: conn }), 'kim@example.com · MacBook Pro에서 확인 · 이 봇에서 껐어요');
    const html = renderToStaticMarkup(React.createElement(BotConnList, { list: [
      { provider: 'gmail', providerLabel: 'Gmail', status: 'ok', state: 'on', connection: conn, scopes: [] },
      { provider: 'calendar', providerLabel: 'Google Calendar', status: 'relogin', state: 'on', connection: conn, scopes: [] },
    ] }));
    assert.match(html, /Gmail[\s\S]*kim@example\.com · MacBook Pro에서 확인 · 답장 초안만[\s\S]*연결됨/);
    assert.match(html, /Google Calendar[\s\S]*Mac에서 고쳐 주세요[\s\S]*다시 로그인 필요/);
    assert.doesNotMatch(html, /dev-1f2e/, '기기 번호는 보이지 않아요');
  } finally { await server.close(); }
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(src, /c\.baseUrl && c\.provider !== 'google'/, 'Google 줄에 기기 번호(baseUrl)를 보이지 않음');
  assert.match(src, /open\.provider === 'google' \? extSubM\(open\) : open\.baseUrl/, '끊기 시트에도 기기 번호 대신 메일·Mac');
  assert.match(src, /mobile\.svc\.dropGoogle/);
  assert.match(ko('mobile.svc.dropGoogle', { device: 'x' }), /키체인에 있어서, 그 Mac 이 다음 확인 때/);
  assert.doesNotMatch(src, /svc-connect\/google'/, '폰은 Google 로그인을 알리지 않음(Mac 만)');
});
