// 서로 다른 기기의 방 설정 변경이 같은 계정에서 반영되는지 로컬 서버로 확인합니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const require = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = require('ws');
const root = fileURLToPath(new URL('../..', import.meta.url));
const CREDENTIALS = { email: 'room-settings@example.invalid', password: 'test-local-room-settings' };

function nextEvent(room, predicate) {
  return new Promise((resolve, reject) => {
    const finished = (error, data) => {
      clearTimeout(timer);
      room.off('event', listener);
      if (error) reject(error);
      else resolve(data);
    };
    const listener = (event) => {
      if (predicate(event)) finished(null, event);
    };
    const timer = setTimeout(() => finished(new Error('대화 설정 WebSocket 이벤트를 받지 못했어요.')), 4000);
    room.on('event', listener);
  });
}

test('서버 설정이 Mac과 iPhone 사이에서 동기화되고 iPhone 변경이 다른 항목을 유지한다', async (t) => {
  const srv = createRoomServer({ allowedDomain: 'example.invalid', rateLimit: false });
  let phone;
  let vite;
  t.after(async () => {
    try { await phone?.logout(); } finally { await Promise.all([srv.close(), vite?.close()]); }
  });
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  });
  const signup = await call('POST', '/api/signup', { ...CREDENTIALS, name: '대화 설정 시험' });
  assert.equal(signup.status, 200);
  const mac = await call('POST', '/api/login', { ...CREDENTIALS, device: '시험 Mac' });
  const created = await call('POST', '/api/rooms', { kind: 'discussion', title: '배포 점검' }, mac.token);
  assert.equal(created.status, 200);
  const { id: roomId } = created.room;
  const path = `/api/rooms/${roomId}/prefs`;

  const backends = memoryBackends();
  phone = new MobileRoom({
    kdf: { minN: TEST_KDF_N }, secure: memorySecure(), prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop,
    deviceName: () => '시험 iPhone',
    WebSocket: class extends WebSocket {
      constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); }
    },
    fetch: (url, init) => {
      const request = new URL(url);
      assert.equal(request.origin, DEFAULT_SERVER);
      return fetch(origin + request.pathname + request.search, init);
    },
  });
  const ready = nextEvent(phone, (event) => event.type === 'hello');
  await Promise.all([ready, phone.login(CREDENTIALS.email, CREDENTIALS.password)]);
  const snapshot = await phone.api('GET', `/api/rooms/${roomId}?limit=1`);
  assert.equal(snapshot.members[0].name, '대화 설정 시험');
  assert.deepEqual(snapshot.prefs, { favorite: false, muted: false, mute: 'on' });

  const changed = nextEvent(phone, (event) => event.type === 'room.prefs' && event.roomId === roomId && event.favorite);
  const [update, received] = await Promise.all([call('PATCH', path, { favorite: true }, mac.token), changed]);
  assert.deepEqual(update.prefs, { favorite: true, muted: false, mute: 'on' });
  assert.deepEqual(received, { type: 'room.prefs', roomId, favorite: true, muted: false, mute: 'on' });

  const { saveRoomPreference } = await vite.ssrLoadModule('/src/ui/RoomDetails.jsx');
  assert.deepEqual(await saveRoomPreference(phone, roomId, 'muted', true), { favorite: true, muted: true });
  const seenOnMac = await call('GET', `/api/rooms/${roomId}`, undefined, mac.token);
  assert.deepEqual(seenOnMac.prefs, { favorite: true, muted: true, mute: 'mention' });
});
