// 서비스 봇 v2 PR 9(GitHub 앱 연결) 폰 쪽(설계안 7.8: 보기와 [끊기]·[잊기]만, 연결 만들기는 Mac)
//   · 설정 › 연결의 내 GitHub 설치·조직 승인 대기 줄, 서버 GitHub 앱 줄의 설치 수
//   · 봇 자세히의 연결 상태 줄(읽기 전용, 끊김·승인 대기면 "Mac에서 고쳐 주세요")
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};

test('설정 › 연결: 내 GitHub 설치(조직·저장소 수·내 계정)와 조직 승인 대기, 잊기는 시트에서', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { GithubRowsM } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const gh = { installs: [{ installationId: 7, account: 'owner', accountType: 'Organization', repos: [{ name: 'owner/api' }, { name: 'owner/web' }], suspended: false }], pending: 1, linked: [{ extId: '101', label: '@kim' }] };
    const html = renderToStaticMarkup(React.createElement(GithubRowsM, { gh, onOpen: noop }));
    assert.match(html, /GitHub · owner/);
    assert.match(html, /조직 · 저장소 2개 · @kim/);
    assert.match(html, /연결됨/);
    assert.match(html, /GitHub · 조직 승인 대기[\s\S]*관리자 승인 대기/);
    assert.equal(renderToStaticMarkup(React.createElement(GithubRowsM, { gh: null, onOpen: noop })), '');
  } finally { await server.close(); }
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(src, /room\.api\('DELETE', `\/api\/svc-connect\/github\/installs\/\$\{i\.installationId\}`\)/);
  assert.match(src, /sub=\{c\.provider === 'github' && gh\?\.app \? t\('mobile\.svc\.ghApp', \{ account: c\.extAccount, n: gh\.app\.installs \?\? 0 \}\) : ''\}/);
  assert.equal(ko('mobile.svc.ghApp', { account: 'x', n: 2 }), 'x 앱 · 설치 2곳');
  assert.doesNotMatch(src, /svc-connect\/github\/(?:install|link|manifest)'/, '폰은 연결 만들기를 하지 않음');
});

test('봇 자세히: 연결 상태 줄은 읽기 전용, 끊김·승인 대기면 Mac에서 고쳐 주세요', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { BotConnList } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const list = [
      { provider: 'github', providerLabel: 'GitHub', status: 'ok', connection: { extAccount: 'ohabout-acme' }, scopes: ['owner/api', 'owner/web'] },
      { provider: 'gitlab', providerLabel: 'GitLab', status: 'admin', connection: { extAccount: 'acme' }, scopes: [] },
    ];
    const html = renderToStaticMarkup(React.createElement(BotConnList, { list }));
    assert.match(html, /연결 <span>2<\/span><em>바꾸기는 Mac에서<\/em>/);
    assert.match(html, /ohabout-acme 앱 · owner\/api, owner\/web[\s\S]*연결됨/);
    assert.match(html, /GitLab[\s\S]*Mac에서 고쳐 주세요[\s\S]*관리자 승인 대기/);
    assert.doesNotMatch(html, /<button/, '읽기 전용');
    assert.equal(renderToStaticMarkup(React.createElement(BotConnList, { list: [] })), '');
  } finally { await server.close(); }
});
