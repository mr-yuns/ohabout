// 서버가 요청의 언어(Content-Language)로 관리자에게 보이는 글(감사 기록·서버 상태)과 진행 단계·연결 오류를 만드는지 봅니다.
// 헤더가 없으면 예전 한국어 글 그대로예요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { createI18n } from '../src/i18n/index.mjs';
import { createSafeFetch } from '../src/connectors/safeFetch.js';
import { normalizeStages, StagesError } from '../src/stages.js';
import { publicInfoPage } from '../src/publicInfo.mjs';
import { installPage } from '../src/installPage.mjs';
import { invitePageFor } from '../src/invitePage.mjs';
import { appClient, PROTO_HEADER } from './support/client.js';

let srv, base, lang, token;
const raw = async (method, path, body, tok) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, ...(lang === undefined ? {} : { 'Content-Language': lang }), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body == null ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const call = appClient(raw);
const withLang = async (header, fn) => { lang = header; try { return await fn(); } finally { lang = undefined; } };

before(async () => {
  srv = createRoomServer({ rateLimit: false, dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-restloc-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'rest@example.com', name: '관리', password: 'password-test-1' });
  token = (await call('POST', '/api/login', { email: 'rest@example.com', password: 'password-test-1' })).token;
});
after(async () => { await srv.close(); srv.db.close(); });

test('감사 기록 줄: 헤더 없으면 예전 한국어, en 이면 영어(이름·상세는 그대로)', async () => {
  srv.db.prepare('INSERT INTO audit (at, actor_id, actor_name, action, target_id, target_name, space_id, space_name, detail, actor_email, target_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(Date.now(), null, 'Kim', 'space.member_add', null, 'Lee', null, 'Team A', '', '', '');
  srv.db.prepare('INSERT INTO audit (at, actor_id, actor_name, action, target_id, target_name, space_id, space_name, detail, actor_email, target_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(Date.now(), null, '', 'something.new', null, '', null, '', '', '', '');
  const textOf = async (header, action) => (await withLang(header, () => call('GET', '/api/admin/audit', null, token))).entries.find((e) => e.action === action).text;
  assert.equal(await textOf(undefined, 'space.member_add'), 'Kim 님이 Lee 님을 ‘Team A’ 워크스페이스에 추가했어요.');
  assert.equal(await textOf('en', 'space.member_add'), 'Kim added Lee to the workspace "Team A".');
  assert.equal(await textOf('en', 'something.new'), 'something.new', '모르는 action 은 이름 그대로');
});

test('서버 상태 경고 글: 헤더 없으면 예전 한국어, en 이면 영어, 이유 코드는 같음', async () => {
  const warn = async (header) => (await withLang(header, () => call('GET', '/api/admin/health', null, token))).warnings.find((w) => w.code === 'no_tls');
  const ko = await warn(undefined);
  assert.equal(ko.message, '지금 서버에 접속하는 주소가 https://가 아닌 http://로 시작해요. 로그인 정보가 노출될 수 있어요.');
  const en = await warn('en');
  assert.equal(en.code, 'no_tls');
  assert.equal(en.message, 'The address used to reach the server starts with http://, not https://. Sign-in details could be exposed.');
  assert.ok(!/[가-힣]/.test(en.message));
  // 공개 응답은 코드만
  const pub = await call('GET', '/api/health');
  assert.ok(pub.problems.includes('no_tls'));
  assert.equal(pub.warnings, undefined);
});

test('진행 단계 오류: StagesError 는 키를 달고, 한국어 글은 그대로, en 이면 영어', async () => {
  assert.throws(() => normalizeStages([{ label: '' }, { label: 'b' }]), (e) => e instanceof StagesError && e.key === 'errors.bad_stages_3' && e.message === '진행 단계 이름을 입력해 주세요.');
  const roomBody = { title: 'stages', kind: 'feature', stages: [{ label: 'only one' }] };
  const koMsg = (await withLang(undefined, () => call('POST', '/api/rooms', roomBody, token))).error;
  assert.equal(koMsg.code, 'bad_stages');
  assert.equal(koMsg.message, '진행 단계는 2개부터 12개까지 정할 수 있어요.');
  const enMsg = (await withLang('en', () => call('POST', '/api/rooms', roomBody, token))).error;
  assert.equal(enMsg.code, 'bad_stages');
  assert.equal(enMsg.message, 'You can set from 2 to 12 progress stages.');
});

test('담당 역할 오류: 공유 사본의 한국어 문구가 키로 되돌아가 요청의 언어로 나옴(ko 는 예전 글 그대로)', async () => {
  const cases = [
    [[1], 'errors.bad_stage_roles', '담당 역할이 올바르지 않아요.', "The roles in charge aren't valid."],
    [[' '], 'errors.bad_stage_roles_2', '담당 역할 이름을 입력해 주세요.', 'Enter a role name.'],
    [['가'.repeat(21)], 'errors.bad_stage_roles_3', '담당 역할 이름은 20자까지 입력할 수 있어요.', 'A role name can be up to 20 characters.'],
    [['a', 'b', 'c', 'd', 'e', 'f'], 'errors.bad_stage_roles_4', '담당 역할은 단계마다 5개까지 정할 수 있어요.', 'A stage can have up to 5 roles in charge.'],
  ];
  for (const [roles, key, ko, en] of cases) {
    assert.throws(() => normalizeStages([{ label: 'a', roles }, { label: 'b' }]), (e) => e instanceof StagesError && e.key === key && e.message === ko, key);
    const body = { title: 'stage roles', kind: 'feature', stages: [{ label: 'a', roles }, { label: 'b' }] };
    assert.equal((await withLang(undefined, () => call('POST', '/api/rooms', body, token))).error.message, ko);
    assert.equal((await withLang('en', () => call('POST', '/api/rooms', body, token))).error.message, en);
  }
});

test('연결 주소 거절(safeFetch): 한국어 message 와 사전 키·영어 문구가 함께', async () => {
  const safe = createSafeFetch({});
  await assert.rejects(safe.check('http://example.com'), (e) => e.status === 400 && e.code === 'svc_url_blocked' && e.key === 'errors.svc_url_blocked_2' && e.message === 'https 주소만 쓸 수 있어요.');
  assert.equal(createI18n('en').t('errors.svc_url_blocked_2'), 'Only https addresses can be used.');
});

test('서버 공개 주소를 못 쓰는 까닭: 한국어는 예전 글 그대로, 영어는 영어 까닭이 붙음', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  assert.equal(ko.t('errors.public_url_unusable', { problemCode: 'status', status: 502 }), '서버 공개 주소를 먼저 고쳐 주세요. 그 주소가 502로 답했어요.');
  assert.equal(ko.t('errors.public_url_unusable', { problemCode: 'empty' }), '서버 공개 주소를 먼저 고쳐 주세요. PUBLIC_URL 이 비어 있어요.');
  assert.equal(en.t('errors.public_url_unusable', { problemCode: 'status', status: 502 }), "Please fix the server's public address first. That address answered with 502.");
  assert.ok(!/[가-힣]/.test(en.t('errors.public_url_unusable', { problemCode: 'timeout' })));
});

const AUDIT_SQL = 'INSERT INTO audit (at, actor_id, actor_name, action, target_id, target_name, space_id, space_name, detail, actor_email, target_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

test('감사 기록 줄: 지운 계정·전체 워크스페이스의 저장 이름은 보는 사람의 언어로, 이름이 빈 옛 줄은 "알 수 없음"', async () => {
  const def = srv.db.prepare('SELECT id, name FROM spaces WHERE is_default = 1').get();
  srv.db.prepare(AUDIT_SQL).run(Date.now(), null, '삭제된 계정', 'space.member_add', null, 'Lee', def.id, def.name, '', '', '');
  srv.db.prepare(AUDIT_SQL).run(Date.now(), null, '', 'space.leave_self', null, '', null, '', '', '', '');
  const lines = async (header, action) => (await withLang(header, () => call('GET', '/api/admin/audit', null, token))).entries.filter((e) => e.action === action).map((e) => e.text);
  assert.ok((await lines(undefined, 'space.member_add')).includes('삭제된 계정 님이 Lee 님을 ‘전체 워크스페이스’ 워크스페이스에 추가했어요.'), 'ko 는 저장된 글과 같음');
  const en = await lines('en', 'space.member_add');
  assert.ok(en.includes('Deleted account added Lee to the workspace "All workspaces".'), en.join('|'));
  assert.ok(en.every((t) => !/[가-힣]/.test(t.replace('Kim added Lee to the workspace "Team A".', ''))));
  const blank = await lines('en', 'space.leave_self');
  assert.ok(blank.includes('Unknown left the workspace "Unknown".'), blank.join('|'));
  assert.ok(!blank.join('').includes('{'), '자리표시자가 그대로 남지 않음');
  assert.ok((await lines(undefined, 'space.leave_self')).every((t) => !t.includes('{')));
});

test('개선 요청 이슈 실패 까닭: 키로 저장해 요청의 언어로, 옛 한국어 줄은 그대로', async () => {
  const admin = srv.db.prepare("SELECT id FROM users WHERE email = 'rest@example.com'").get().id;
  const add = (err) => Number(srv.db.prepare("INSERT INTO feedback (user_id, kind, title, body, app_version, os, status, created_at) VALUES (?, 'bug', ?, 'b', '1', 'mac', 'open', '2026-01-01')").run(admin, `t-${err.length}`).lastInsertRowid)
    && srv.db.prepare("UPDATE feedback SET issue_state = 'failed', issue_error = ? WHERE title = ?").run(err, `t-${err.length}`);
  add(JSON.stringify({ key: 'errors.issue_status', params: { name: 'GitLab', status: 500 } }));
  add('GitLab이 제때 답하지 않았어요.');
  const list = async (header) => (await withLang(header, () => call('GET', '/api/feedback', null, token))).items.map((i) => i.issueError);
  const ko = await list(undefined);
  assert.ok(ko.includes('GitLab이 오류(500)로 답했어요.'));
  assert.ok(ko.includes('GitLab이 제때 답하지 않았어요.'), '옛 줄 그대로');
  const en = await list('en');
  assert.ok(en.includes('GitLab answered with an error (500).'), en.join('|'));
});

test('DM 이름 글(내 차례·열쇠 요청 제목)과 이슈 오류 글은 두 언어에 있음', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  assert.equal(ko.t('server.dm.with', { name: '이동료' }), '이동료 님과의 다이렉트 메시지');
  assert.equal(en.t('server.dm.with', { name: 'Dana' }), 'Direct message with Dana');
  assert.equal(ko.t('server.dm.title'), '다이렉트 메시지');
  assert.equal(en.t('server.dm.title'), 'Direct message');
  assert.equal(ko.t('errors.issue_timeout', { name: 'GitHub' }), 'GitHub이 제때 답하지 않았어요.');
  assert.equal(en.t('errors.issue_timeout', { name: 'GitHub' }), "GitHub didn't answer in time.");
});

test('공개 안내 페이지(지원·정책·설치·초대)의 영어 쪽에는 한글이 없음(언어 바꾸기 링크 이름만 빼고)', () => {
  const hangul = /[가-힣]/;
  const strip = (html) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<a [^>]*lang="ko"[^>]*>한국어<\/a>/g, '').replace(/ aria-label="Language: 한국어" title="한국어"/g, '');
  const options = { supportEmail: 'a@example.org', backupDays: 3, accountDeletionEnabled: true, accountRecoveryEnabled: true, feedbackKeepDays: 5, reportKeepDays: 7 };
  for (const slug of ['support', 'privacy', 'terms']) {
    assert.doesNotMatch(strip(publicInfoPage('/' + slug, options)), hangul, slug);
    assert.match(publicInfoPage('/ko/' + slug, options), hangul, slug);
  }
  assert.doesNotMatch(strip(installPage({ origin: 'https://x.example', info: { version: '1.0.0', file: 'ohabout-1.0.0-arm64.zip', arch: 'arm64' }, approval: true, lang: 'en' })), hangul);
  assert.doesNotMatch(strip(installPage({ origin: 'https://x.example', info: null, approval: false, lang: 'en' })), hangul);
  assert.doesNotMatch(strip(String(invitePageFor('en'))), hangul);
  assert.match(String(invitePageFor('ko')), hangul);
});
