// 전수 검사 P2 폰(2026-12-20): 바로 고친 항목이 다시 어긋나지 않게 지키는 검사예요(번호는 검사 기록 TRIAGE-P2-phone 의 PH-·C- 번호).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const vite = () => createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const h = React.createElement;
const noop = () => {};

test('PH-007 · PA2-09 찾기: Mac 이 찾기를 끝낸 뒤에만 결과 없음, 찾는 중과 못 찾음은 따로 한 줄', async () => {
  const server = await vite();
  try {
    const { searchLine } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const base = { query: '없는말', filtered: false, rows: 0, hits: 0, note: '', phase: 'done' };
    assert.equal(searchLine(base), 'none', 'Mac 이 답을 줬고 결과 0 → 결과 없음(묻기 줄은 그대로 위에)');
    assert.equal(searchLine({ ...base, phase: 'finding' }), 'finding', 'Mac 이 아직 찾는 중');
    assert.equal(searchLine({ ...base, hits: 2 }), '');
    assert.equal(searchLine({ ...base, rows: 1 }), '');
    assert.equal(searchLine({ ...base, query: '' }), '');
    assert.equal(searchLine({ ...base, phase: 'off' }), 'names', '메시지를 찾지 않았으면 찾아본 채널·다이렉트 메시지만 없다고 해요');
    assert.equal(searchLine({ ...base, phase: 'off', note: 'Mac 이 꺼져 있어요' }), '', '안내 줄이 있으면 그 줄만');
    // PA2-09: 거르기를 켠 채로도 찾는 중·못 찾음을 '맞는 결과 없음'으로 말하지 않아요
    const chips = { ...base, query: '', filtered: true };
    assert.equal(searchLine({ ...chips, phase: 'finding' }), 'finding');
    assert.equal(searchLine({ ...chips, phase: 'failed' }), 'failed');
    assert.equal(searchLine(chips), 'none');
    assert.equal(searchLine({ ...chips, phase: 'off' }), '');
    assert.equal(searchLine({ ...base, rows: 3, phase: 'failed' }), 'failed', '채널 줄이 있어도 메시지를 못 찾았다고 말해요');
  } finally {
    await server.close();
  }
});

test('PH-010 비밀번호 [바꾸기]: Mac 과 같은 조건(지금 비밀번호 · 최소 글자 수 · 두 칸 같음)일 때만 켜짐', async () => {
  const server = await vite();
  try {
    const { passwordReady } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const ok = { current: 'old-pw', next: 'abcdefgh', again: 'abcdefgh', min: 8 };
    assert.equal(passwordReady(ok), true);
    assert.equal(passwordReady({ ...ok, next: 'abc', again: 'abc' }), false, '최소 글자 수보다 짧으면 꺼짐(서버까지 가지 않게)');
    assert.equal(passwordReady({ ...ok, again: 'abcdefgX' }), false, '두 칸이 다르면 꺼짐');
    assert.equal(passwordReady({ ...ok, current: '' }), false);
    assert.equal(passwordReady({ ...ok, min: 0, next: 'abcde', again: 'abcde' }), false, '서버 값을 아직 모르면 6자');
    assert.equal(passwordReady({ ...ok, min: 0, next: 'abcdef', again: 'abcdef' }), true);
  } finally {
    await server.close();
  }
});

test('PH-020 오늘 끝난 작업: Mac 이 꺼졌거나 작업 목록을 받은 적 없으면 끝난 작업이 없다고 하지 않아요(받은 뒤에만)', async () => {
  const server = await vite();
  try {
    const { HomeDone } = await server.ssrLoadModule('/src/ui/Home.jsx');
    const { ApprovalContext } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const { keepTasks } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    const draw = (epoch, mac, known) => {
      const remote = { macs: [{ sid: 'ph020', online: !!mac }], mac, picked: null, on: noop, off: noop, solo: {} };
      const room = { epoch, on: noop, off: noop, api: async () => ({}), remote };
      if (known) keepTasks(room, 'ph020', []);
      return renderToStaticMarkup(h(ApprovalContext.Provider, { value: { list: [], open: noop } }, h(HomeDone, { c: { room, alertTasks: [], tasksFail: null, pullAll: async () => {}, back: noop, toast: noop }, onOpenTask: noop })));
    };
    const none = /끝난 작업이 없어요/;
    assert.match(draw(2020, { sid: 'ph020' }, true), none, '한 번 받은 뒤에는 없다고 말해요');
    assert.doesNotMatch(draw(2021, { sid: 'ph020' }, false), none, '아직 못 받음');
    assert.doesNotMatch(draw(2022, null, false), none, 'Mac 꺼짐');
  } finally {
    await server.close();
  }
});

test('방 목록을 받지 못했으면 채널·다이렉트 메시지가 없다고 하지 않아요(채널 쪽·DM 쪽)', async () => {
  const server = await vite();
  try {
    const { default: Chats } = await server.ssrLoadModule('/src/ui/Chats.jsx');
    const room = { on: noop, off: noop, api: async () => ({}), remote: null };
    const page = (kind, problem) => renderToStaticMarkup(h(Chats, { kind, active: false, rooms: [], loading: false, problem, conn: { status: 'connected' }, onOpen: noop, onRefresh: async () => {},
      c: { room, user: { id: 1 }, rooms: [], space: null, spaces: [], shared: { chatGroups: [] }, groupSel: {}, setGroupSel: noop, go: noop, toast: noop } }));
    for (const [kind, none] of [['channel', /아직 참여한 채널이 없어요/], ['dm', /아직 다이렉트 메시지가 없어요/]]) {
      const bad = page(kind, '서버 오류');
      assert.equal(bad.split('불러오지 못했어요').length, 2, `${kind}: 한 화면에 한 번만`);
      assert.doesNotMatch(bad, none, kind);
      assert.doesNotMatch(page(kind, ''), /불러오지 못했어요/, kind);
      assert.match(page(kind, ''), none, kind);
    }
  } finally {
    await server.close();
  }
});

test('C-004 질문 받는 사람: 바꿀 사람이 있을 때만 단추, 한 명뿐이면 글(눌러도 아무 일 없는 단추 없음)', async () => {
  const server = await vite();
  try {
    const { default: Composer } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    const draw = (members) => {
      const state = { text: '', replyTo: null, askTo: { userId: 2, name: '박지민' }, busy: false, error: '', files: [] };
      const draft = { subscribe: () => () => {}, snapshot: () => state, edit() {} };
      return renderToStaticMarkup(h(Composer, { room: {}, roomId: 1, draft, members, me: { id: 1 }, onSend: noop, onOpenFile: noop, toast: noop }));
    };
    const one = draw([{ userId: 1, name: '김하늘' }, { userId: 2, name: '박지민' }]);
    assert.match(one, /<span class="composer-reply-text composer-ask-who"><b>박지민<\/b>/);
    assert.doesNotMatch(one, /<button[^>]*composer-ask-who/);
    const two = draw([{ userId: 1, name: '김하늘' }, { userId: 2, name: '박지민' }, { userId: 3, name: '이도윤' }]);
    assert.match(two, /<button type="button" class="composer-reply-text composer-ask-who" aria-label="[^"]*박지민[^"]*">/);
  } finally {
    await server.close();
  }
});

test('C-006 묻기 채널에 공유: 참여한 채널 전부(최근 순), 8개로 자르지 않음', async () => {
  const server = await vite();
  try {
    const { shareRooms } = await server.ssrLoadModule('/src/ui/Ask.jsx');
    const rooms = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, title: `채널 ${i + 1}`, joined: true, last: { createdAt: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z` } }));
    rooms.push({ id: 90, title: '보관', joined: true, archived: true }, { id: 91, title: '디엠', joined: true, dm: { userId: 2 } }, { id: 92, title: '안 들어감', joined: false });
    const list = shareRooms(rooms, null);
    assert.equal(list.length, 12);
    assert.equal(list[0].id, 12, '최근 순');
    assert.ok(!list.some((r) => [90, 91, 92].includes(r.id)));
  } finally {
    await server.close();
  }
});

test('PH-013 전송 동의: Mac 정보는 remote 에 붙여 불러 연결한 플랫폼을 셈(떼어 부르면 this 가 없어 늘 0개)', async () => {
  const server = await vite();
  try {
    const { connectedPlatformIds } = await server.ssrLoadModule('/src/ui/AiConsentSettings.jsx');
    class Remote { constructor() { this.calls = 0; } async request() { this.calls += 1; return { ais: [{ id: 'claude', connected: true }, { id: 'codex', connected: true }, { id: 'gemini', connected: false }] }; } async info() { return this.request('info'); } }
    const remote = new Remote();
    assert.deepEqual(await connectedPlatformIds(remote), ['claude', 'codex']);
    assert.equal(remote.calls, 1);
    assert.equal(await connectedPlatformIds(null), undefined, 'Mac 이 없으면 모름(허용이 저장된 것만)');
    assert.equal(await connectedPlatformIds({ info: async () => { throw new Error('offline'); } }), undefined);
    // Mac 을 확인하지 못하면 허용해 둔 플랫폼만 보이고 조용히 다시 확인해요. 허용한 것도 없을 때만 한 줄(D-24)
    assert.match(read('../src/ui/AiConsentSettings.jsx'), /emptyNote=\{ids === undefined \? t\(macWhy\(session\.remote\)\) : ''\}/);
    const { default: WorkspaceConsent } = await server.ssrLoadModule('/@fs' + fileURLToPath(new URL('../../app/src/components/WorkspaceConsent.jsx', import.meta.url)));
    const { workspaceConsentUi } = await server.ssrLoadModule('/src/ui/AiConsentSettings.jsx');
    const props = { ui: workspaceConsentUi, rooms: [{ id: 1, title: '일반', spaceId: 7, joined: true }], spaces: [{ id: 7, name: '팀' }], grants: [], onChange: () => {}, ids: [] };
    const html = (extra) => renderToStaticMarkup(React.createElement(WorkspaceConsent, { ...props, ...extra }));
    assert.match(html({ emptyNote: 'NOTE-LINE' }), /NOTE-LINE/);
    assert.doesNotMatch(html({}), /NOTE-LINE/);
  } finally {
    await server.close();
  }
});

test('PH-014·015·016·017·022·024·026·029·C-003·PH-011: 소스·사전으로 지키는 것', () => {
  const me = read('../src/ui/Me.jsx');
  assert.match(me, /const ready = passwordReady\(\{ current, next, again, min \}\);/);
  // PH-016 차단한 사용자는 PersonRemove(비밀번호는 Lock), Mac 목록도 같은 아이콘
  assert.match(me, /<NavRow icon="Lock" tone="mono" title=\{t\('account\.login\.change'\)\}/);
  assert.match(me, /<NavRow icon="PersonRemove" tone="mono" title=\{t\('settings\.nav\.blocked'\)\}/);
  assert.match(read('../../app/src/dialogs/Settings.jsx'), /label: t\('settings\.nav\.blocked'\), icon: <Icon\.PersonRemove size=\{16\} \/>/);
  // PH-022 사용 기록 줄은 누르는 단추가 아님(static)
  const usage = me.slice(me.indexOf("t('settings.bot.cUsage')"), me.indexOf("t('settings.isolation.title')"));
  assert.equal((usage.match(/<NavRow /g) || []).length, 5);
  assert.equal((usage.match(/<NavRow [^>]*\bstatic\b/g) || []).length, 5);
  // PH-014 대표 권한 넘기기 시트 줄도 이름·메일 두 줄
  const org = read('../src/ui/OrgAdmin.jsx');
  assert.doesNotMatch(org, /\{u\.name\} · \{u\.email\}/);
  assert.match(org, /<PersonPick open=\{handing\}[^>]*title=\{t\('mobile\.me\.handoff/); // 사람 목록과 같은 줄(이름 위, 이메일 아래)
  // PH-017 처리 단계는 Mac 처럼 선으로 이어진 진행 표시
  const rpt = read('../src/ui/reportsBlocks.css');
  assert.match(rpt, /\.rpt-track li \+ li::before \{ content: ""; flex: 1;[^}]*height: 1px;/);
  assert.match(rpt, /\.rpt-track li\.now i \{ border-color: var\(--accent\); background: var\(--accent\); \}/); // 지금 단계는 채운 점
  // PH-029 띠의 [다시 시도](btn sm, 보이는 높이 32)의 누르는 자리 44
  assert.match(read('../src/mobile.css'), /\n\.app-notice \.app-notice-refresh::after \{ content: ''; position: absolute; inset: -6px 0; \}/);
  // C-003 알림만 띄우는 단추는 하는 일대로 '… 방법'
  const search = read('../src/ui/Search.jsx');
  assert.doesNotMatch(search, /c\.toast\(/, '알림만 띄우는 단추 대신 안내 줄이 어디서 하는지 말해요');
  assert.match(read('../src/ui/Ask.jsx'), /onClick=\{\(\) => \{ haptic\('tap'\); c\.go\('settings\.agents'\); \}\}>\{t\('ai\.ask\.checkAgents'\)\}/); // 알림 대신 폰의 설정 › 에이전트로(Mac 과 같은 글, WP12)
  // PH-011 새 그룹 [만들기]: 이름이 비어도 켜 두고 누르면 까닭(Mac ChatGroupDialog 와 같음)
  assert.doesNotMatch(read('../src/ui/ChatGroups.jsx'), /disabled=\{\(withName && !name\.trim\(\)\)/);
});

test('PH-015·024·026 사전: 시트 제목 = 줄 이름, 글자 크기, 승인 대기 칩·sign-up', async () => {
  const ko = (await import('../../app/core/i18n/ko/mobile.mjs')).default;
  const en = (await import('../../app/core/i18n/en/mobile.mjs')).default;
  assert.equal(ko.me.handoffTitle, ko.me.handoffAction);
  assert.equal(en.me.handoffTitle, en.me.handoffAction);
  assert.equal(ko.me.textSize, '글자 크기', 'Mac settings.font·용어집과 같은 낱말');
  assert.doesNotMatch(JSON.stringify(ko), /글씨/);
  const enAuth = (await import('../../app/core/i18n/en/auth.mjs')).default;
  assert.doesNotMatch(JSON.stringify(enAuth), /\bsignup\b/, "영어 글은 'sign-up'");
  assert.doesNotMatch(read('../src/ui/Auth.jsx'), /pendingChip/, '기다린다는 말은 제목 하나로만(DP-17)');
});
