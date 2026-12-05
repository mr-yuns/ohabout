// 이름·상태 메시지 정리: 보이지 않는 글자는 빼되, 이모지를 잇는 ZWJ 와 이모지 이형 선택자(FE0E·FE0F)는 남깁니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, token;
const call = appClient(async (method, path, body, auth) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
});

before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 가입할 때의 이름도 같은 규칙(cleanName)으로 정리합니다.
  await call('POST', '/api/signup', { email: 'dev@example.com', name: '👩‍💻 김개발', password: 'password-test-1' });
  token = (await call('POST', '/api/login', { email: 'dev@example.com', password: 'password-test-1' })).token;
});
after(() => srv.close());

test('가입 이름의 👩‍💻(ZWJ 로 이은 이모지)는 쪼개지지 않음', async () => {
  assert.equal((await call('GET', '/api/me', null, token)).user.name, '👩‍💻 김개발');
});

test('이름: ZWJ·이형 선택자로 이은 이모지는 그대로, 글자 사이에 숨긴 ZWJ·방향 문자는 빼고 빈칸은 하나로', async () => {
  const cases = [
    ['👩‍💻 개발', '👩‍💻 개발'],
    ['❤️‍🔥  집중', '❤️‍🔥 집중'], // FE0F 뒤의 ZWJ
    ['🏳️‍🌈', '🏳️‍🌈'],
    ['👍🏽‍💻', '👍🏽‍💻'], // 피부색 뒤의 ZWJ
    ['☺︎ 글자 모양', '☺︎ 글자 모양'], // FE0E
    ['김‍개발', '김개발'], // 글자 사이에 숨긴 ZWJ(이름 흉내 막기)
    ['‍👩 앞에 붙은 ZWJ', '👩 앞에 붙은 ZWJ'],
    ['김개발‮', '김개발'],
  ];
  for (const [input, want] of cases) {
    const r = await call('PATCH', '/api/me', { name: input }, token);
    assert.equal(r.status, 200, input);
    assert.equal(r.user.name, want, JSON.stringify(input));
  }
});

test('상태 메시지: 이모지는 그대로, 보이지 않는 글자는 빈칸으로 바꾸고 줄임', async () => {
  const cases = [
    ['👩‍💻 코딩 중', '👩‍💻 코딩 중'],
    ['❤️‍🔥 집중‮', '❤️‍🔥 집중'],
    ['회의‍중', '회의 중'],
    ['  🧑🏻‍🤝‍🧑🏽  함께  ', '🧑🏻‍🤝‍🧑🏽 함께'],
  ];
  for (const [input, want] of cases) {
    const r = await call('PATCH', '/api/me', { statusText: input }, token);
    assert.equal(r.status, 200, input);
    assert.equal(r.user.statusText, want, JSON.stringify(input));
  }
});

test('길이에 맞춰 자른 끝에 ZWJ·반쪽 글자가 남지 않고, 직함도 보이지 않는 글자를 뺌', async () => {
  const patch = (body) => call('PATCH', '/api/me', body, token);
  const name = (await patch({ name: 'x'.repeat(27) + '👩‍💻' })).user.name;
  assert.ok(!/‍$/.test(name) && !/[\uD800-\uDBFF]$/.test(name), JSON.stringify(name));
  const status = (await patch({ statusText: 'y'.repeat(57) + '👩‍💻 끝' })).user.statusText;
  assert.ok(!/‍$/.test(status) && !/[\uD800-\uDBFF]$/.test(status), JSON.stringify(status));
  assert.equal((await patch({ title: '백엔드​  개발자' })).user.title, '백엔드 개발자');
});

test('국기 이모지는 자를 때 반쪽만 남지 않음', async () => {
  const name = (await call('PATCH', '/api/me', { name: 'x'.repeat(28) + '🇰🇷' }, token)).user.name;
  assert.ok(!/[\u{1F1E6}-\u{1F1FF}]$/u.test(name) || /[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(name), JSON.stringify(name));
  assert.equal(name, 'x'.repeat(28));
});
