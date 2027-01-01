import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isAccountDeletionSend, isServiceBotControlApi, withoutEditL10n } from '../electron/ipcGuard.mjs';
import { clearProfiles, faceHidden, fetchProfilePhoto, photoNow, profileNow, putPhoto, rememberProfiles } from '../src/lib/profiles.js';

test('같은 사용자 번호와 사진 판 번호를 쓰는 두 서버의 사진 요청이 섞이지 않는다', async (t) => {
  const pending = [];
  globalThis.window = { room: { api: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) } };
  t.after(() => { clearProfiles(); delete globalThis.window; });

  const first = fetchProfilePhoto(1, 1);
  const duplicate = fetchProfilePhoto(1, 1);
  assert.equal(pending.length, 1);
  clearProfiles();
  const second = fetchProfilePhoto(1, 1);
  pending[1].resolve({ photo: '두 번째 계정 사진' });
  assert.equal(await second, '두 번째 계정 사진');
  pending[0].resolve({ photo: '첫 번째 계정 사진' });
  assert.deepEqual(await Promise.all([first, duplicate]), ['', '']);
  assert.equal(await fetchProfilePhoto(1, 1), '두 번째 계정 사진');

  const failed = fetchProfilePhoto(2, 3);
  clearProfiles();
  putPhoto(2, 3, '새로 저장한 사진');
  pending[2].reject(new Error('이전 연결이 종료됐어요'));
  assert.equal(await failed, '');
  assert.equal(await fetchProfilePhoto(2, 3), '새로 저장한 사진');
});

test('임시 이름이 적힌 자리에서는 사진을 그리지 않고, 가려진 줄이 회사 자리에서 받은 사진을 지우지 않아요', (t) => {
  t.after(clearProfiles);
  const inside = { userId: 7, name: '이동료', tone: 1, photoV: 4, faceV: 10, outName: '배고픈 여우' }, outside = { userId: 7, name: '배고픈 여우', tone: 1, photoV: 0, faceV: 10, masked: true };
  putPhoto(7, 4, '사진');
  for (const list of [[inside, outside], [outside, inside]]) {
    clearProfiles(); putPhoto(7, 4, '사진');
    for (const row of list) rememberProfiles([row]);
    assert.deepEqual([profileNow(7).photoV, photoNow(7, '이동료'), photoNow(7, '배고픈 여우')], [4, '사진', '']);
    assert.deepEqual([faceHidden(profileNow(7), '배고픈 여우'), faceHidden(profileNow(7), '이동료'), faceHidden(null, '')], [true, false, false]);
  }
  rememberProfiles([{ ...outside, faceV: 11 }]); // 비공개로 바꿨어요: 이제 어디서나 가려져요
  assert.equal(profileNow(7).photoV, 0);
  rememberProfiles([inside]);
  assert.equal(profileNow(7).photoV, 0, '늦게 온 옛 줄');
  rememberProfiles([{ userId: 7, name: '이동료', tone: 1, photoV: 4, faceV: 12 }]); // 회사 계정이 아닌 사람이 공개
  assert.deepEqual([profileNow(7).alias, photoNow(7, '배고픈 여우')], ['', '사진']);
});

test('프로필 저장 응답은 현재 Mac 계정을 갱신하고 이전 세션의 응답은 적용하지 않는다', async () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const handler = main.match(/^function holdSession\(\) .*?^\}\);/ms)?.[0];
  assert.ok(handler, 'Electron API 요청 처리기');

  const before = { id: 1, name: '이전 이름' };
  const after = { id: 1, name: '저장한 이름', title: '새 직함' };
  const current = { id: 2, name: '다른 계정' };
  const vault = { generation: 1, me: {} };
  const profile = { user: after };
  const orchestrator = { me: before, setUser(user) { this.me = user; } };
  let api;
  let contentRequest = async () => profile;
  let passwordRequest = async () => profile;
  runInNewContext(handler, {
    handle: (_name, fn) => { api = fn; },
    checkApi: (method, path) => ({ method, path }),
    isServiceBotControlApi,
    withoutEditL10n,
    isAccountDeletionSend,
    account: { passwordRequestKind: (_method, _path, body) => !!body?.newPassword, sendPasswordRequest: (...args) => passwordRequest(...args) },
    authApi: () => {},
    passwordMin: () => {},
    turnsOnQuestionContext: () => false,
    requestWithKept: (...args) => contentRequest(...args),
    vault,
    conn: { serverUrl: 'https://room.test' },
    orchestrator,
    t: (key) => key,
    localError: (message) => new Error(message),
  });

  assert.equal(await api('PATCH', '/api/me', { name: after.name }), profile);
  assert.equal(orchestrator.me, after);
  orchestrator.me = before;
  assert.equal(await api('PATCH', '/api/me', { newPassword: '시험 비밀번호', title: after.title }), profile);
  assert.equal(orchestrator.me, after);

  const switchingRequest = async () => {
    vault.generation++;
    orchestrator.me = current;
    return profile;
  };
  contentRequest = switchingRequest;
  passwordRequest = switchingRequest;
  await assert.rejects(api('PATCH', '/api/me', { name: after.name }), { code: 'session_changed' });
  await assert.rejects(api('PATCH', '/api/me', { newPassword: '시험 비밀번호' }), { code: 'session_changed' });

  // 화면이 저절로 보내는 줄(보낼 줄)에는 그 글의 계정이 붙어 있어요: 계정을 바꾸는 동안 새 연결을 보고 보내도 새 계정으로 가지 않습니다
  let sent = 0;
  contentRequest = async () => { sent += 1; return {}; };
  const post = (by) => api('POST', '/api/rooms/5/messages', { body: '앞 계정의 글' }, by);
  await assert.rejects(post({ serverUrl: 'https://room.test/', userId: 1 }), { code: 'session_changed' });
  await assert.rejects(post({ serverUrl: 'https://other.test', userId: 2 }), { code: 'session_changed' });
  assert.equal(sent, 0);
  await post({ serverUrl: 'https://room.test/', userId: 2 }); await post();
  assert.equal(sent, 2);
  assert.equal(orchestrator.me, current);
});
