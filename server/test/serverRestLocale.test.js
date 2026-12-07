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
  assert.equal(ko.message, '보안 연결이 아니에요(HTTP). 로그인 정보가 노출될 수 있어요.');
  const en = await warn('en');
  assert.equal(en.code, 'no_tls');
  assert.equal(en.message, "This connection isn't secure (HTTP). Sign-in details could be exposed.");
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
