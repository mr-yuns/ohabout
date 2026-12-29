// 아이폰 시뮬레이터로 본 뒤 고친 것(2026-12 QA S5P): 내 질문 아래의 상태 줄, 내 메시지 메뉴 이름, 의견 칸의 까닭, 짧은 값의 줄, 쓰는 동안 접히는 띠.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';
import { openRoom, post } from './support/roomWorld.mjs';

const css = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ask = (id, more) => ({ ...post(id), kind: 'question', authorId: 1, authorName: '나', targetUserId: 5, targetName: '김하나', createdAt: new Date().toISOString(), meta: {}, ...more });
const states = (p) => p.s.all('.ask-state').map((x) => x.textContent);

test('내가 보낸 질문 아래에 누가 어떻게 답할지 Mac 과 같은 글로 말하고, 바로 바뀌어요', async (t) => {
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 6 ? ask(6) : null) });
  assert.deepEqual(states(p), ['김하나 님이 앱을 켜면 에이전트가 답해요.']);
  await p.event('member.status', { userId: 5, aiStatus: 'offline', aiWhy: 'folder' });
  assert.deepEqual(states(p), ['김하나 님이 아직 참고 폴더를 선택하지 않았어요.']);
  await p.event('member.status', { userId: 5, aiStatus: 'busy' });
  await p.event('ai.progress', { userId: 5, name: '김하나', label: '', active: true, questionId: 6 });
  assert.deepEqual(states(p), ['김하나님의 에이전트가 조사하고 있어요.']);
  await p.event('ai.progress', { userId: 5, name: '김하나', label: '', active: true, review: true, questionId: 6 });
  assert.deepEqual(states(p), ['김하나 님이 에이전트가 작성한 답을 확인하고 있어요.']);
  await p.event('ai.progress', { userId: 5, name: '김하나', label: '', active: false });
  await p.event('member.status', { userId: 5, aiStatus: 'online' });
  assert.deepEqual(states(p), ['김하나님의 에이전트가 곧 조사해요.']);
  await p.come(7, { authorId: 5, authorName: '김하나', meta: { replyTo: 6 } });
  assert.deepEqual(states(p), [], '답이 오면 줄이 사라져요');
});

test('다른 사람의 질문에는 줄을 두지 않아요. 여러 사람에게 물었으면 사람마다 한 줄', async (t) => {
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 5 ? ask(5, { authorId: 6, authorName: '박세찬' }) : id === 6 ? ask(6, { meta: { targets: [{ userId: 5, name: '김하나' }, { userId: 6, name: '박세찬' }] } }) : null) });
  assert.deepEqual(states(p), ['김하나 님이 앱을 켜면 에이전트가 답해요.', '박세찬 님이 앱을 켜면 에이전트가 답해요.']);
});

test('구성원이 많은 채널에서 명단을 다 받기 전에는 나갔다고 말하지 않아요', async (t) => {
  const gone = (id) => (id === 6 ? ask(6, { targetUserId: 9, targetName: '이늦게' }) : null);
  await t.test('작은 채널', async (tt) => { assert.match(states(await openRoom(tt, { total: 6, extra: gone })).join(), /^담당자가 .*나갔어요\.$/); });
  await t.test('큰 채널', async (tt) => { assert.deepEqual(states(await openRoom(tt, { total: 6, extra: gone, snap: { membersLite: true, membersTotal: 900 } })), []); });
});

test('내 메시지의 메뉴 이름은 "내 메시지", 다른 사람의 것은 그 사람의 이름', async (t) => {
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 6 ? { authorId: 1, authorName: '나주인' } : null) });
  const menu = async (id) => { await p.s.on(p.s.all(`[id="m-${id}"]`)[0], 'onContextMenu'); await p.rest(20); return p.s.all('.sheet').map((x) => x.getAttribute('aria-label')).filter(Boolean).at(-1); };
  assert.equal(await menu(6), '내 메시지');
});

test('의견: 빈 칸이면 그 칸으로 가고 까닭은 그 칸 바로 아래에, 채우면 사라져요', async (t) => {
  const { FeedbackPage } = await load('ui/SettingsApp.jsx');
  const s = await phone(t); const sent = [];
  await s.open(FeedbackPage, { room: quietRoom({ api: async (...a) => { sent.push(a); return {}; } }), toast() {}, onBack() {} });
  const [title, body] = [s.all('input')[0], s.all('textarea')[0]];
  const told = () => s.all('.field-error').map((x) => x.textContent);
  await s.press(/보내기$/);
  assert.ok(s.doc.activeElement === title); // 문서의 칸을 그대로 견주면 틀렸을 때 풀어 적다 멈춰요
  assert.equal(title.getAttribute('aria-invalid'), 'true');
  assert.equal(told().length, 1);
  assert.match(told()[0], /제목/);
  assert.ok(title.closest('.field').nextElementSibling === s.all('[id="fb-missed"]')[0]);
  await s.type(title, '제목이에요');
  assert.deepEqual(told(), []);
  await s.press(/보내기$/);
  assert.ok(s.doc.activeElement === body);
  assert.match(told()[0], /내용/);
  assert.ok(body.closest('.field').nextElementSibling === s.all('[id="fb-missed"]')[0]);
  assert.deepEqual(sent.filter(([m]) => m === 'POST'), []);
});

test('짧은 값의 줄은 제목이 남은 자리를 다 써요. 긴 값은 지금처럼', async (t) => {
  const { NavRow } = await load('ui/parts.jsx');
  const s = await phone(t);
  const cls = async (value) => { await s.open(NavRow, { title: '제목', value, onClick() {} }); return s.all('.nav-row')[0].getAttribute('class').split(' ').includes('brief'); };
  assert.equal(await cls('켜짐'), true);
  assert.equal(await cls('5개'), true);
  assert.equal(await cls('Claude Opus 4.5'), false);
  assert.equal(await cls(undefined), false);
  // 보기만 하는 줄(설정 › 작업 공간의 "내 차례에 에이전트가 할 일 제안 · 켜짐")도 같은 기준
  const { KvRow } = await load('ui/parts.jsx');
  const kv = async (value) => { await s.open(KvRow, { title: '제목', value }); return s.all('.nav-row')[0].getAttribute('class'); };
  assert.equal(await kv('켜짐'), 'nav-row info-row kv brief');
  assert.equal(await kv('Claude Opus 4.5'), 'nav-row info-row kv');
  assert.doesNotMatch(readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8'), /className="nav-row info-row kv/); // 손으로 그리면 이 기준이 빠져요
  assert.doesNotMatch(css('ui/settingsFinal.css'), /\.kv \.nav-value \{[^}]*margin/); // 큰 글씨에서 값이 다른 줄처럼 이름 아래 왼쪽에 오게
  assert.match(css('mobile.css'), /\.nav-row\.brief:has\(> \.nav-value\) > \.nav-text \{[^}]*max-width: none/);
});

test('진행 단계 설정의 줄은 모두 몇 단계인지 말해요(지금 몇 번째 단계인지로 읽히지 않게)', async () => {
  const { t, setLocale } = await loadApp('core/i18n/index.mjs');
  const row = () => [t('room.set.stagesTitle'), t('room.set.stagesN', { n: 5 })];
  setLocale('ko'); assert.deepEqual(row(), ['진행 단계 설정', '5개']);
  setLocale('en'); assert.deepEqual([...row(), t('room.set.stagesN', { n: 1 })], ['Stage settings', '5 stages', '1 stage']);
  setLocale('ko');
  for (const f of ['ui/RoomSettings.jsx', '../../app/src/components/RoomSettingsPane.jsx']) assert.match(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /t\('room\.set\.stagesTitle'\)[^\n]*t\('room\.set\.stagesN', \{ n: roomStages\(room\)\.length \}\)/, f);
});

test('로그인 화면의 저장된 계정은 켜 둔 동안 받아 둔 사진을 그대로 보여 주고, 목록에 없는 계정의 것은 버려요', async (t) => {
  const { keepFace, faceOf } = await loadApp('src/lib/accountFaces.js');
  const { default: Auth } = await load('ui/Auth.jsx');
  const src = 'data:image/png;base64,AAAA', at = 'https://a.example';
  keepFace({ serverUrl: at, userId: 1 }, src); keepFace({ serverUrl: at, userId: 9 }, src);
  const s = await phone(t);
  const accounts = [{ key: 'a', userId: 1, name: '나주인', email: 'me@example.com' }, { key: 'b', userId: 2, name: '다온', email: 'd@example.com' }];
  await s.open(Auth, { room: quietRoom({ serverUrl: at, accounts: async () => accounts, health: async () => ({}) }), prefs: { get: () => null, set() {} } });
  await s.run(() => new Promise((ok) => { setTimeout(ok, 30); }));
  const [one, two] = s.all('.avatar');
  assert.equal(one.querySelectorAll('img')[0]?.getAttribute('src'), src);
  assert.equal(two.textContent, '다');
  assert.equal(faceOf({ serverUrl: at, userId: 9 }), '');
  keepFace({ serverUrl: at, userId: 1 }, '');
  assert.equal(faceOf({ serverUrl: at, userId: 1 }), '', '사진을 지웠으면 남기지 않아요');
});

test('모양: 카드의 글과 체크·여백이 맞아요', () => {
  const permit = css('ui/permit.css'), app = css('mobile.css');
  assert.match(permit, /\.ap-card-where > span \{[^}]*-webkit-line-clamp: 2/);
  assert.match(permit, /\.pm-card \.ap-btns > \.btn\.lg \{[^}]*min-height: var\(--tap\)/);
  for (const [text, name] of [[permit, '\\.pm-tick'], [css('ui/roomSettings.css'), '\\.rs-going']]) assert.match(text, new RegExp(`${name} \\{[^}]*margin-top: max\\(1px, calc\\(`));
  assert.match(app, /\.sheet \.sec-empty \{ padding-inline: 0; \}/);
  assert.match(css('ui/aiConsentSettings.css'), /\.permission-inline \.workspace-consent > \.consent-foot \{ padding-inline: 16px; \}/);
  for (const [text, name] of [[css('ui/settingsAccount.css'), '\\.profile-pic'], [css('ui/setupm.css'), '\\.m-avbtn']]) assert.match(text, new RegExp(`${name} \\{[^}]*display: flex`));
});
