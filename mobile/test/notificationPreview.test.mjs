import test from 'node:test';
import assert from 'node:assert/strict';
import { NativeNotificationPreview } from '../src/bridge/notificationPreview.js';
import { getLocale, setLocale } from '@core/i18n/index.mjs';

const vault = () => ({
  unlocked: true, rooms: new Map([[7, { joined: true }], [8, { joined: false }]]),
  roomKeys: new Map([[7, new Map([[1, new Uint8Array(32).fill(9)]])], [8, new Map([[1, new Uint8Array(32).fill(8)]])]]),
  privateKey: 'never-copy', signKey: 'never-copy',
});
const session = () => ({ serverUrl: 'https://www.ohabout.com', token: 'test-session', userId: 1, notificationSession: '1'.repeat(24), vault: vault() });

test('현재 로그인과 참여 중인 방 열쇠만 네이티브 보호 저장소로 넘깁니다', async () => {
  let saved;
  const preview = new NativeNotificationPreview({ setSession: async (value) => { saved = value.session; return { version: 1 }; } });
  assert.equal(await preview.update(session()), true);
  assert.equal(preview.version, 1);
  assert.deepEqual(Object.keys(saved).sort(), ['keys', 'locale', 'notificationSession', 'serverUrl', 'token', 'userId']);
  assert.equal(saved.locale, getLocale()); // 앱에서 고른 언어를 알림 확장·FCM 서비스가 쓰도록 함께 저장
  assert.deepEqual(Object.keys(saved.keys), ['7:1']);
  assert.equal(saved.userId, 1);
  assert.equal(saved.notificationSession, '1'.repeat(24));
  assert.equal(await preview.update({ ...session(), notificationSession: undefined }), false);
});

test('로그아웃은 진행 중인 쓰기 뒤에 정리하고, 대기 중인 이전 세션 쓰기는 버립니다', async () => {
  const calls = [];
  let release;
  const preview = new NativeNotificationPreview({
    setSession: async () => { calls.push('write'); await new Promise((resolve) => { release = resolve; }); return { version: 1 }; },
    clearSession: async () => calls.push('clear'),
  });
  const first = preview.update(session());
  await new Promise((resolve) => setImmediate(resolve));
  const late = preview.update(session());
  const clear = preview.clear();
  release();
  await Promise.all([first, late, clear]);
  assert.deepEqual(calls, ['write', 'clear']);
  assert.equal(preview.version, 0);
});

test('네이티브 미지원·저장 실패는 일반 푸시로 남습니다', async () => {
  assert.equal(await new NativeNotificationPreview().update(session()), false);
  const preview = new NativeNotificationPreview({ setSession: async () => { throw Error('keychain'); } });
  assert.equal(await preview.update(session()), false);
  assert.equal(preview.version, 0);
});

test('한 번 준비된 뒤의 잠깐의 저장 실패는 미리 보기 판을 내리지 않고, 로그아웃(clear)·네이티브가 0 이라고 답할 때만 내립니다', async () => {
  let fail = false;
  let answer = 1;
  const preview = new NativeNotificationPreview({ setSession: async () => { if (fail) throw Error('keychain busy'); return { version: answer }; }, clearSession: async () => {} });
  assert.equal(await preview.update(session()), true);
  fail = true;
  assert.equal(await preview.update(session()), false);
  assert.equal(preview.version, 1, '잠깐의 실패로는 그대로');
  fail = false; answer = 0;
  await preview.update(session());
  assert.equal(preview.version, 0, '네이티브가 열쇠를 지웠다고 답함');
  answer = 1;
  await preview.update(session());
  await preview.clear();
  assert.equal(preview.version, 0, '로그아웃');
});

test('앱 언어가 바뀌면 같은 정보를 새 언어로 다시 저장하고, 로그아웃 뒤에는 다시 저장하지 않습니다', async () => {
  const saved = [];
  const preview = new NativeNotificationPreview({ setSession: async (value) => { saved.push(value.session.locale); return { version: 1 }; }, clearSession: async () => {} });
  try {
    setLocale('ko');
    await preview.update(session());
    setLocale('en');
    await preview.pending;
    setLocale('ko');
    await preview.pending;
    assert.deepEqual(saved, ['ko', 'en', 'ko']);
    await preview.clear();
    setLocale('en');
    await preview.pending;
    assert.deepEqual(saved, ['ko', 'en', 'ko']);
  } finally { setLocale('ko'); }
});

test('지우기 실패: 이 설치에서 쓴 적이 없으면(처음 설치) 알리지 않고, 쓴 적이 있으면 그대로 실패', async () => {
  const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const fails = { setSession: async () => ({ version: 1 }), clearSession: async () => { throw Error('keychain unavailable'); } };
  // 처음 설치: 지울 것이 없음
  const fresh = new NativeNotificationPreview(fails, memory());
  assert.equal(fresh.stored, false);
  await fresh.clear();
  // 한 번 썼으면 지우기 실패를 알림(진짜 오류는 숨기지 않음)
  const storage = memory();
  const used = new NativeNotificationPreview(fails, storage);
  await used.update(session());
  assert.equal(used.stored, true);
  await assert.rejects(used.clear(), /keychain unavailable/);
  // 지우기에 성공하면 표시를 빼서 다음 실패는 알리지 않음
  let ok = true;
  const later = new NativeNotificationPreview({ setSession: async () => ({ version: 1 }), clearSession: async () => { if (!ok) throw Error('x'); } }, storage);
  await later.clear();
  assert.equal(later.stored, false);
  ok = false;
  await later.clear();
  // 저장소를 모르면(없음) 남아 있다고 봄
  await assert.rejects(new NativeNotificationPreview(fails, null).clear(), /keychain unavailable/);
});
