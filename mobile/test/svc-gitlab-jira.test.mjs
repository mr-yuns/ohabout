// 서비스 봇 v2 PR 10(GitLab·Jira 연결) 폰 쪽(설계안 7.8: 보기와 [끊기]만, 연결 만들기는 Mac)
//   · 설정 › 연결의 GitLab·Jira 줄 아래 글(토큰 종류·웹훅·만료 / 답 계정·종류·부르는 말·웹훅), 끊기 시트의 토큰 지우기 안내
//   · 봇 자세히 연결 상태 줄은 GitLab·Jira 주소(호스트)와 프로젝트
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));

test('설정 › 연결: GitLab·Jira 줄 아래 글(보기만)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { extSubM, BotConnList } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const ext = {
      gitlab: { connections: [{ id: 3, tokenKind: 'project', user: { name: 'ohabout · CI 지킴이' }, account: 'project_7_bot', hooks: [{ state: 'ok' }, { state: 'manual' }], expiresAt: '2027-11-30T23:59:59.000Z' }] },
      jira: { connections: [{ id: 4, account: '나주인', flavor: 'cloud', prefix: '/ohabout', hook: { state: 'manual' } }] },
    };
    assert.equal(extSubM({ id: 3, provider: 'gitlab' }, ext), '봇 사용자 ohabout · CI 지킴이 · 웹훅 2개(손볼 것 있음) · 토큰 2027-11-30까지');
    assert.equal(extSubM({ id: 4, provider: 'jira' }, ext), '답 계정 나주인 · Cloud · 부르는 말 /ohabout · 웹훅 손으로 만들기');
    assert.equal(extSubM({ id: 9, provider: 'gitlab' }, ext), '');
    assert.equal(extSubM({ id: 3, provider: 'github' }, ext), '');
    const html = renderToStaticMarkup(React.createElement(BotConnList, { list: [
      { provider: 'gitlab', providerLabel: 'GitLab', status: 'ok', connection: { label: 'gitlab.example.com', extAccount: 'project_7_bot_abc' }, scopes: ['acme/api'] },
      { provider: 'jira', providerLabel: 'Jira', status: 'expiring', connection: { label: 'acme.atlassian.net', extAccount: '나주인' }, scopes: ['SHOP', 'PPP'] },
    ] }));
    assert.match(html, /GitLab[\s\S]*gitlab\.example\.com · acme\/api[\s\S]*연결됨/);
    assert.doesNotMatch(html, /project_7_bot/, '봇 사용자 이름 대신 주소');
    assert.match(html, /Jira[\s\S]*acme\.atlassian\.net · SHOP, PPP[\s\S]*곧 끝남/);
    assert.doesNotMatch(html, /<button/, '읽기 전용');
  } finally { await server.close(); }
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(src, /mobile\.svc\.dropGitlab/);
  assert.match(ko('mobile.svc.dropGitlab'), /토큰은 GitLab 설정에서 삭제해 주세요/);
  assert.match(src, /mobile\.svc\.dropJira/);
  assert.match(ko('mobile.svc.dropJira'), /API 토큰은 Atlassian 계정 설정에서 삭제해 주세요/);
  assert.doesNotMatch(src, /'POST', '\/api\/svc-connect\/(?:gitlab|jira)'/, '폰은 연결 만들기를 하지 않음');
});
