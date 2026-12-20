// 서비스 봇 v2 PR 11(Slack 연결)의 Mac 쪽:
//   · 강제 승인: 원본 답 밖의 Slack 쓰기·지우기(curl 로 chat.postMessage·chat.delete 등, slack CLI, Slack MCP 도구)는 권한 방식과 상관없이 주인에게. 읽기는 그대로
//   · Codex 강제 승인 규칙에 slack chat send·delete
//   · 대화 설정 카드: [연결](Slack 앱 만들기·설치)·[규칙 켜기](채널 새 글), 지침에 봇이 들어간 채널 번호
//   · 트리거 이름·카드 글·PC 작업 확인 앞말(Slack 이벤트(채널 새 글))
//   · 화면 틀: 설정 › 연결 Slack 줄(토큰 보관/잊음·봇 앱 수·[Slack 계정 잇기]), 구성 토큰 창(목업 42), 봇 카드(설치 전·관리자 승인 대기·설치 뒤 채널·DM), 연결 흐름 단계, 규칙 칸
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { forcedApproval } from '../electron/serviceBots/extGuard.mjs';
import { guardRules } from '../electron/serviceBots/codexGuard.mjs';
import { cleanSetup, ruleEvents, setupDone, setupRules } from '../core/serviceBotSetup.mjs';
import { sourceWhere } from '../electron/serviceBots/policy.mjs';
import { setupCard, triggerTitle } from '../src/lib/serviceBots.js';

test('강제 승인: 원본 답 밖의 Slack 글 쓰기·지우기는 주인에게, 읽기는 그대로', () => {
  const bash = (command) => forcedApproval('Bash', { command })?.what || '';
  assert.equal(bash('curl -X POST https://slack.com/api/chat.postMessage -d channel=C1 -d text=hi'), 'Slack API 글 쓰기');
  assert.equal(bash('curl -s "https://slack.com/api/chat.delete?channel=C1&ts=1.2" -H "Authorization: Bearer $T"'), 'Slack API 메시지 삭제');
  assert.equal(bash('curl https://slack.com/api/chat.scheduleMessage -d x=1'), 'Slack API 글 쓰기');
  assert.equal(bash('curl https://slack.com/api/files.upload -F file=@a.txt'), 'Slack API 글 쓰기');
  assert.equal(bash('curl -s https://slack.com/api/conversations.history?channel=C1'), '', '읽기는 그대로');
  assert.equal(bash('slack chat send --channel C1 hi'), 'slack chat send(Slack 글 쓰기)');
  assert.equal(forcedApproval('mcp__claude_ai_Slack__slack_send_message', {})?.what, 'Slack 메시지 보내기·삭제');
  assert.equal(forcedApproval('mcp__slack__slack_delete_message', {})?.what, 'Slack 메시지 보내기·삭제');
  assert.equal(forcedApproval('mcp__ohabout__slack_post', {})?.what, '다른 Slack 채널·다이렉트 메시지에 글 쓰기');
  assert.equal(forcedApproval('mcp__claude_ai_Slack__slack_read_channel', {}), null);
  assert.match(guardRules(), /prefix_rule\(pattern=\["slack", "chat", "send"\], decision="prompt"/);
  assert.match(guardRules(), /prefix_rule\(pattern=\["slack", "chat", "delete"\], decision="prompt"/);
});

test('대화 설정 카드: Slack [연결]·[규칙 켜기], 채널 번호만 받고, 이벤트 모양·이미 바뀌었는지', () => {
  const known = { rooms: [3] };
  assert.deepEqual(cleanSetup({ type: 'connect', provider: 'slack', repos: ['x'] }, known), { type: 'connect', provider: 'slack', repos: [] });
  const rule = cleanSetup({ type: 'rule', provider: 'slack', channels: ['C0ENG', 'D0DM', 'bad'], words: ['배포'], room: 3, instructions: '원인 살펴 줘' }, known);
  assert.deepEqual([rule.repos, rule.words, rule.room], [['C0ENG'], ['배포'], 3], 'DM·모양이 틀린 번호는 버림');
  assert.equal(cleanSetup({ type: 'rule', provider: 'slack', channels: [] }, known), null);
  assert.deepEqual(ruleEvents(rule), { channels: ['C0ENG'], words: ['배포'] });
  assert.equal(setupDone({ type: 'connect', provider: 'slack', repos: [] }, { connectors: [{ provider: 'slack', state: 'on', status: 'relogin' }] }), false, '설치 전이면 아직');
  assert.equal(setupDone({ type: 'connect', provider: 'slack', repos: [] }, { connectors: [{ provider: 'slack', state: 'on', status: 'ok' }] }), true);
  assert.equal(setupDone(rule, { triggers: [{ kind: 'slack', events: { channels: ['C0ENG'], words: ['배포'] }, targetRoom: 3 }] }), true);
  const rules = setupRules({ slack: { connections: 1, connected: true, installed: true, channels: [{ id: 'C0ENG', name: 'eng' }] } });
  assert.match(rules, /"provider":"slack"/);
  assert.match(rules, /C0ENG: #eng/);
  assert.doesNotMatch(rules, /Slack 같은 다른 외부 연결은 아직/);
  assert.match(setupRules({ slack: { connections: 1, connected: true, installed: true, channels: [] } }), /\/invite @<핸들>/);
  assert.match(setupRules({}), /GitHub·Slack·Google 같은 외부 연결은 아직/);
  const card = setupCard({ type: 'connect', provider: 'slack', repos: [] }, { botName: 'CI 지킴이', handle: 'ci-guard' });
  assert.equal(card.title, 'Slack에 ‘CI 지킴이’ 앱을 만들게요');
  assert.match(card.rows[0][1], /@ci-guard 할 말 · 봇에게 다이렉트 메시지/);
  const rc = setupCard(rule, { roomTitle: () => '배포 준비', channelName: () => 'eng' });
  assert.equal(rc.title, 'Slack #eng에 ‘배포’ 낱말이 든 새 메시지가 오면 → 에이전트가 살펴 배포 준비에 올려요.');
  assert.deepEqual(rc.rows[0], ['출처', 'Slack · #eng']);
});

test('트리거 이름·PC 작업 확인 앞말: Slack 채널 새 글', () => {
  assert.equal(triggerTitle({ kind: 'slack', events: { channels: ['C0ENG'], words: ['배포'] }, replySource: true }, '봇', () => 'eng'), '#eng 새 메시지 · ‘배포’ · 스레드에도 답');
  assert.deepEqual(sourceWhere({ kind: 'ext', source: 'slack', ext: { label: '#eng' } }, { kind: 'event', event: 'message' }), { where: 'Slack 이벤트(채널 새 메시지) · #eng', who: 'Slack 이벤트(채널 새 메시지)로 시작한' });
  assert.equal(sourceWhere({ kind: 'ext', source: 'slack', ext: { label: '#eng 스레드' } }, { kind: 'call' }, { asker: '이동료' }).who, '이동료 님이 부른');
});

// ---------- 화면 틀(처음 그리기, IPC 없이)
const tmp = mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-svcslack-'));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
writeFileSync(path.join(tmp, 'entry.jsx'), `export * from '${src('components/ServiceBotSlack.jsx')}';`);
await build({ entryPoints: [path.join(tmp, 'entry.jsx')], outfile: path.join(tmp, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, logLevel: 'silent' });
const UI = await import(pathToFileURL(path.join(tmp, 'out.mjs')).href);
rmSync(tmp, { recursive: true, force: true });
globalThis.window = { room: new Proxy({}, { get: () => () => Promise.resolve(null) }) };
const h = React.createElement;
const bot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard' };
const html = (el) => renderToStaticMarkup(el);

test('설정 › 연결 Slack 줄: 토큰 보관 중·봇 앱 수·[토큰 잊기], 잊었으면 [토큰 붙여 넣기], 다른 워크스페이스 더하기, [Slack 계정 잇기]', () => {
  const sl = { load() {}, data: { usable: true, appsUrl: 'https://api.slack.com/apps', linked: [], linkTeams: [{ teamId: 'T2', teamName: 'Partner' }],
    connections: [{ id: 1, teamId: 'T1', teamName: 'Acme', status: 'ok', hasToken: true, apps: 2, lastError: '' }, { id: 2, teamId: 'T3', teamName: 'Side', status: 'ok', hasToken: false, apps: 1, lastError: '' }] } };
  const out = html(h(UI.SlackMineRows, { sl, onToast() {}, onDrop() {} }));
  assert.match(out, /Slack 워크스페이스 Acme.*구성 토큰 보관 중 · 봇 앱 2개.*토큰 잊기/s);
  assert.match(out, /Slack 워크스페이스 Side.*구성 토큰 없음\(잊음\) · 봇 앱 1개.*토큰 붙여 넣기/s);
  assert.match(out, /다른 워크스페이스 더하기/);
  assert.match(out, /Slack 계정 연결 · Partner/);
  const empty = html(h(UI.SlackMineRows, { sl: { load() {}, data: { ...sl.data, connections: [], linkTeams: [] } }, onToast() {}, onDrop() {} }));
  assert.match(empty, /Slack 워크스페이스 연결/);
});

test('구성 토큰 창(목업 42): 세 걸음·잠금 안내·[연결]은 붙여 넣어야 켜짐', () => {
  const out = html(h(UI.SlackTokenDialog, { onClose() {}, onToast() {} }));
  assert.match(out, /Slack 워크스페이스 연결/);
  assert.match(out, /처음 한 번만 · 다음 봇부터는 묻지 않아요/);
  assert.match(out, /api\.slack\.com\/apps 열기/);
  assert.match(out, /Your App Configuration Tokens › Generate Token › 워크스페이스 선택 › <b>Refresh Token<\/b>\(xoxe-로 시작\)/);
  assert.match(out, /\[토큰 잊기\]를 해도 이미 만든 봇 앱은 그대로 돌아요/);
  assert.match(out, /<button[^>]*disabled=""[^>]*>연결/);
});

test('봇 카드: 설치 전 [Slack에서 설치]·[관리자 승인을 요청했어요], 승인 대기 띠, 설치 뒤 채널·/invite·DM·앱 열기, 앱이 없으면 [앱 다시 만들기]', () => {
  const app = { appId: 'A1', installed: false, pendingAdmin: false, revoked: false, dm: true, appUrl: 'https://api.slack.com/apps/A1', handle: 'ci-guard' };
  const body = (d) => html(h(UI.SlackBotBody, { bot, slBot: { data: d, load() {} }, onToast() {}, onReload() {} }));
  let out = body({ app, channels: [], linked: true });
  assert.match(out, /Slack에서 설치를 마쳐 주세요/);
  assert.match(out, /관리자 승인을 요청했어요/);
  out = body({ app: { ...app, pendingAdmin: true }, channels: [], linked: true });
  assert.match(out, /Slack 관리자 승인을 기다려요/);
  assert.match(out, /관리자에게 보낼 안내 복사/);
  out = body({ app: { ...app, revoked: true }, channels: [], linked: true });
  assert.match(out, /Slack 토큰이 취소됐거나 앱이 삭제됐어요.*다시 설치/s);
  out = body({ app: { ...app, installed: true }, channels: [{ id: 'C1', name: 'eng', private: false }, { id: 'G1', name: 'ops', private: true }], linked: false });
  assert.match(out, /#eng/);
  assert.match(out, /#ops.*비공개/s);
  assert.match(out, /<code>\/invite @ci-guard<\/code>/);
  assert.match(out, /다이렉트 메시지로 부르기/);
  assert.match(out, /Slack에서 앱 열기/);
  assert.match(out, /Slack 계정이 연결되지 않아/);
  assert.match(body({ app: null, channels: [], linked: true }), /앱 다시 만들기/);
  assert.equal(UI.slackSub({ connectionId: 1 }, { connections: [{ id: 1, teamName: 'Acme' }], app: { handle: 'ci-guard', installed: true }, channels: [{ name: 'backend' }, { name: 'deploy' }] }), 'Acme Slack 워크스페이스 · 앱 @ci-guard · #backend, #deploy');
  assert.equal(UI.slackSub({ connectionId: 1 }, { connections: [{ id: 1, teamName: 'Acme' }], app: { handle: 'ci-guard', installed: false }, channels: [] }), 'Acme Slack 워크스페이스 · 앱 @ci-guard 만듦');
});

test('연결 흐름: 단계 점(워크스페이스 → 봇 앱 → 설치 → 채널), 워크스페이스가 없으면 먼저 잇기', () => {
  const flow = (connections, app) => html(h(UI.SlackConnect, { bot, sl: { data: { usable: true, appsUrl: '', connections }, load() {} }, slBot: { data: { app }, load() {} }, onToast() {} }));
  let out = flow([], null);
  assert.match(out, /<li class="now"><i aria-hidden="true">1<\/i>내 Slack 워크스페이스/);
  assert.match(out, /먼저 Slack 워크스페이스 구성 토큰을 붙여 넣어요/);
  out = flow([{ id: 1, teamName: 'Acme', hasToken: true }], null);
  assert.match(out, /<li class="now"><i aria-hidden="true">2<\/i>봇 앱 만들기/);
  assert.match(out, /앱 만들고 설치하기/);
  assert.match(out, /<code>@ci-guard 할 말<\/code>/);
  out = flow([{ id: 1, teamName: 'Acme', hasToken: true }], { installed: false, handle: 'ci-guard' });
  assert.match(out, /<li class="now"><i aria-hidden="true">3<\/i>Slack에서 설치/);
});

test('규칙 칸: 봇이 들어간 채널 고르기·낱말·스레드 답·내 글 빼기, 채널이 없으면 /invite 안내', () => {
  const rule = UI.slackRuleOf({ channels: ['C1'], words: ['배포'] });
  let out = html(h(UI.SlackRuleFields, { rule, setRule() {}, channels: [{ id: 'C1', name: 'eng' }, { id: 'C2', name: 'deploy' }], handle: 'ci-guard' }));
  assert.match(out, /<label class="gh-repo sm on"><input type="checkbox" checked=""\/><code>#eng<\/code>/);
  assert.match(out, /value="배포"/);
  assert.match(out, /스레드 답도/);
  assert.match(out, /내 메시지는 봇을 깨우지 않아요/);
  out = html(h(UI.SlackRuleFields, { rule: UI.slackRuleOf(null), setRule() {}, channels: [], handle: 'ci-guard' }));
  assert.match(out, /\/invite @ci-guard/);
  assert.deepEqual(UI.slackRuleOut(rule), { channels: ['C1'], words: ['배포'], people: [], threads: false, skipOwn: true });
});
