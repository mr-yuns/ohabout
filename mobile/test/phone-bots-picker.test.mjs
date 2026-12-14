// 폰 봇 플랫폼 고르기·에이전트 연결 목록(재확인 F-1, F-2, F-7, F-8):
//   · 보기만 하는 줄은 단추가 아니에요(눌림·진동 없음)
//   · Mac 이 꺼졌거나 받는 중이면 안내를 보이고 고른 것은 그대로 보여요, Mac 이 켜지면 목록을 다시 받아요
//   · 연결이 끊긴 플랫폼은 '연결이 끊겼어요'로 보여요
//   · 에이전트 연결 목록은 실패하면 [다시 시도]가 있고 앱이 앞으로 돌아오면 다시 받아요
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { platformDisconnected, connectedInInfo, sheetPlatformIds } from '../../app/core/platformPick.mjs';
import { ASK_TOOL_NAMES } from '../../app/electron/askTools.mjs';
import { en, ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('연결이 끊긴 현재 플랫폼만 끊김으로 보고, 모르는 동안·사용 안 함·미선택은 아님', () => {
  const on = connectedInInfo([{ id: 'claude', connected: true }, { id: 'codex', connected: false }]);
  assert.equal(platformDisconnected('codex', on), true);
  assert.equal(platformDisconnected('claude', on), false);
  assert.equal(platformDisconnected('none', on), false);
  assert.equal(platformDisconnected('', on), false);
  assert.equal(platformDisconnected('codex', null), false, '연결 여부를 아직 모름');
});

test('연결이 끊긴 고른 플랫폼도 목록에 남고(끊김 표시), 받는 중·Mac 꺼짐일 때는 고른 것만 보임', () => {
  const all = ['claude', 'codex', 'gemini'];
  const ais = [{ id: 'claude', connected: true }, { id: 'codex', connected: false }, { id: 'gemini', connected: true }];
  assert.deepEqual(sheetPlatformIds(all, ais, 'codex'), ['claude', 'codex', 'gemini'], '끊긴 codex 도 남음');
  assert.equal(platformDisconnected('codex', connectedInInfo(ais)), true);
  assert.deepEqual(sheetPlatformIds(all, ais, 'claude'), ['claude', 'gemini'], '고르지 않은 끊긴 플랫폼은 빠짐');
  assert.deepEqual(sheetPlatformIds(all, null, 'codex'), ['codex'], '받는 중');
  assert.deepEqual(sheetPlatformIds(all, 'off', 'codex'), ['codex'], 'Mac 꺼짐');
  assert.deepEqual(sheetPlatformIds(all, 'off', ''), [], '고른 것이 없으면 비어 있음(안내 글이 대신 보임)');
});

test('보기만 하는 줄(static)은 div 이고 단추·꺾쇠가 없어요', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { NavRow } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const stat = renderToStaticMarkup(React.createElement(NavRow, { title: 'Claude', value: 'ok', static: true }));
    assert.match(stat, /^<div class="nav-row static"/);
    assert.doesNotMatch(stat, /<button|nav-chev/);
    const live = renderToStaticMarkup(React.createElement(NavRow, { title: 'Claude', onClick() {} }));
    assert.match(live, /^<button type="button" class="nav-row"/);
  } finally { await server.close(); }
});

test('Me.jsx: 안전 실행 줄은 static, Mac 정보는 처음·시트 열 때·macs·foreground 에 다시 받고 꺼짐/받는 중 안내가 있어요', () => {
  const me = read('../src/ui/Me.jsx');
  assert.match(me, /<NavRow chevron=\{false\} static /);
  assert.match(me, /remote\.on\?\.\('macs', again\)/);
  assert.match(me, /room\.on\?\.\('foreground', again\)/);
  assert.match(me, /if \(platformOpen\) loadAis\(\)/);
  assert.match(me, /macAis === 'off'[\s\S]{0,200}mobile\.me\.platformNoMac/);
  assert.match(me, /mobile\.me\.platformLoading/);
  assert.match(me, /if \(manual === true\) setMacAis\(null\)/, '다시 시도는 받는 중으로 바뀜');
  assert.match(me, /catch\(\(\) => \{ if \(live\) setMacAis\('off'\)/, '실패하면 늘 꺼짐 안내');
  assert.match(me, /settings\.bot\.platformDisconnected/);
});

test('ServiceBots.jsx: 에이전트 연결 목록에 [다시 시도]와 foreground 새로고침', () => {
  const sb = read('../src/ui/ServiceBots.jsx');
  const i = sb.indexOf('export function AgentConnections');
  const body = sb.slice(i, sb.indexOf('/** svcOn', i));
  assert.match(body, /room\.on\?\.\('foreground', front\)/);
  assert.match(body, /<ErrorLine[^>]*text=\{t\('mobile\.svc\.agentsFailed'\)\} onRetry=/, '실패 줄은 공용 ErrorLine([다시 시도])');
});

test('문구: 영어·한국어 모두 있고 영어에 암호 용어가 없어요', () => {
  for (const d of [en, ko]) {
    for (const k of ['mobile.me.platformNoMac', 'mobile.me.platformLoading', 'mobile.me.platformNoMacRetry', 'settings.bot.platformDisconnected', 'settings.bot.platformDisconnectedDesc']) {
      assert.ok(d(k, { name: 'Codex' }), k);
    }
  }
  assert.equal(en('mobile.me.platformNoMac'), 'Turn on your Mac to see the platforms you can choose.');
  assert.match(en('settings.bot.platformDisconnected', { name: 'Codex' }), /^Codex · not connected on your Mac$/);
});

test('묻기 진행 줄: 폰은 도구 코드를 받아 자기 언어 사전 글로 보임(Mac 의 언어 글을 쓰지 않음)', async () => {
  const ask = read('../src/ui/Ask.jsx');
  assert.match(ask, /apply\(hit\[0\], \{ tool: ev\.tool \|\| '' \}\)/);
  assert.match(ask, /t\(askProgressKey\(tn\.tool\)\)/);
  const { askProgressKey } = await import('../src/ui/ask.js');
  assert.equal(askProgressKey('propose'), 'ai.ask.progress.propose');
  assert.equal(askProgressKey('future_tool'), 'ai.ask.reading', '모르는 코드는 기본 글');
  assert.equal(askProgressKey(undefined), 'ai.ask.reading');
  for (const tool of ASK_TOOL_NAMES) for (const d of [en, ko]) assert.ok(d(`ai.ask.progress.${tool}`), tool);
  assert.match(read('../src/ui/Me.jsx'), /sheetPlatformIds\(CHAT_PLATFORM_IDS, macAis, platform\)/);
});
