import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inviteTokenFromUrl, makeInviteLink, pendingInvite } from '../core/inviteLinks.mjs';

const token = 'a'.repeat(43);

test('공식 웹 링크와 기기의 초대 링크만 같은 토큰으로 읽는다', () => {
  assert.equal(makeInviteLink(token), 'https://www.ohabout.com/invite#' + token);
  assert.equal(makeInviteLink(token, 'https://www.ohabout.com/'), 'https://www.ohabout.com/invite#' + token);
  assert.equal(inviteTokenFromUrl(makeInviteLink(token)), token);
  assert.equal(inviteTokenFromUrl(makeInviteLink(token, 'https://www.ohabout.com')), token);
  assert.equal(inviteTokenFromUrl('ohabout://invite/' + token), token);
  for (const href of [
    'https://www.ohabout.com.example/invite#' + token,
    'https://someone@www.ohabout.com/invite#' + token,
    'ohabout://invite/' + token + '?from=elsewhere',
    'previous://invite/' + token,
    'https://old.example.com/invite#' + token,
    'oldapp://invite/' + token,
    'http://www.ohabout.com/invite#' + token,
    'https://www.ohabout.com.evil.invalid/invite#' + token,
    'https://www.ohabout.com/other#' + token,
    'https://www.ohabout.com/invite?token=ignored#' + token,
    'ohabout://someone@invite/' + token,
    'ohabout://invite/' + token.slice(1),
    'ohabout://invite/' + '%61' + token.slice(1),
  ]) assert.equal(inviteTokenFromUrl(href), null, href);
  assert.throws(() => makeInviteLink('unexpected'));
});

test('초대 링크는 지금 연결된 서버의 주소로 만들고, 공식 서버의 링크는 한 글자도 달라지지 않아요', () => {
  const official = 'https://www.ohabout.com/invite#' + token;
  for (const server of [undefined, null, '', 'https://www.ohabout.com', 'https://www.ohabout.com/', 'localhost:4610', 'file:///etc', 'javascript:0']) assert.equal(makeInviteLink(token, server), official, String(server));
  for (const [server, link] of [
    ['https://chat.example.com', 'https://chat.example.com/invite#'],
    ['https://chat.example.com/', 'https://chat.example.com/invite#'],
    ['HTTPS://Chat.Example.com:443', 'https://chat.example.com/invite#'],
    ['https://example.com:8443/room/', 'https://example.com:8443/room/invite#'],
    ['https://채팅.example.com', 'https://xn--ou6bo7j.example.com/invite#'],
    ['http://127.0.0.1:4610', 'http://127.0.0.1:4610/invite#'],
    ['http://localhost:4610', 'http://localhost:4610/invite#'],
    ['http://[::1]:4610', 'http://[::1]:4610/invite#'],
  ]) {
    assert.equal(makeInviteLink(token, server), link + token, server);
    assert.equal(inviteTokenFromUrl(link + token, server), token, server);
    assert.equal(inviteTokenFromUrl(link + token), null, `${server}: 연결하지 않은 서버`);
    assert.equal(inviteTokenFromUrl(official, server), token, '이미 보낸 공식 링크도 그대로 읽음');
    assert.equal(inviteTokenFromUrl('ohabout://invite/' + token, server), token);
  }
});

test('연결된 서버의 링크는 앱이 만드는 글자 그대로일 때만 읽어요', () => {
  const server = 'https://chat.example.com';
  for (const href of [
    'http://chat.example.com/invite#',
    'https://chat.example.com:443/invite#',
    'https://chat.example.com:8443/invite#',
    'https://CHAT.example.com/invite#',
    'HTTPS://chat.example.com/invite#',
    'https://chat.example.com./invite#',
    'https://ｃhat.example.com/invite#',
    'https://ch\u0430t.example.com/invite#',
    'https://chat.example.com/invite/#',
    'https://chat.example.com//invite#',
    'https://chat.example.com/Invite#',
    'https://chat.example.com/room/invite#',
    'https://chat.example.com/room/../invite#',
    'https://chat.example.com/invite?from=a#',
    'https://chat.example.com/invite##',
    'https://chat.example.com@evil.example/invite#',
    'https://someone@chat.example.com/invite#',
    'https://chat.example.com.evil.example/invite#',
    'https://evil.example/https://chat.example.com/invite#',
    'https:\\\\chat.example.com/invite#',
    ' https://chat.example.com/invite#',
    'https://chat.example.com /invite#',
  ]) assert.equal(inviteTokenFromUrl(href + token, server), null, href);
  for (const tail of [token + ' ', token + '\n', token + 'a', token.slice(1), '%61' + token.slice(1), '']) assert.equal(inviteTokenFromUrl(`${server}/invite#${tail}`, server), null, tail);
  // 개발용 서버: 이름이 달라도 같은 기기지만, 연결한 주소와 다르면 받지 않아요
  for (const href of ['http://localhost:4610', 'http://127.0.0.1:4611', 'https://127.0.0.1:4610', 'http://127.1:4610', 'http://2130706433:4610']) assert.equal(inviteTokenFromUrl(`${href}/invite#${token}`, 'http://127.0.0.1:4610'), null, href);
});

test('대기 초대는 만료되거나 현재 시각 이후면 기록에서 사라진다', () => {
  const now = 1000000000;
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.equal(pendingInvite({ token, at: now - 1 }, now), token);
  assert.equal(pendingInvite({ token, at: now - week }, now), null);
  assert.equal(pendingInvite({ token, at: now + 1 }, now), null);
  assert.equal(pendingInvite({ token: 'bad', at: now - 1 }, now), null);
  // 기한이 지난 비밀값은 두 앱 모두 기다리는 링크를 물을 때 저장소에서 지워요
  const src = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(src('../electron/main.mjs'), /handle\('invite:pending', \(\) => \{\n.*\n\s*if \(saved && !pendingInvite\(saved\)\) store\.set\('pendingInvite', null\);/);
  assert.match(src('../../mobile/src/ui/inviteFlow.js'), /if \(!pendingInvite\(saved\)\) save\(null\);/);
});

test('받아 둔 초대는 그때 연결된 서버에서만 쓰고, 서버를 적지 않은 예전 것은 그대로', async () => {
  const at = Date.now() - 1;
  const saved = { token, at, server: 'https://chat.example.com' };
  assert.equal(pendingInvite(saved, Date.now(), 'https://chat.example.com/'), token);
  assert.equal(pendingInvite(saved, Date.now(), 'https://www.ohabout.com'), null);
  assert.equal(pendingInvite(saved, Date.now()), token, '서버를 묻지 않으면 기한만 봄');
  assert.equal(pendingInvite({ token, at }, Date.now(), 'https://www.ohabout.com'), token);
  assert.equal(pendingInvite({ token, at, server: 'https://ohabout.com' }, Date.now(), 'https://www.ohabout.com'), token, '공식 서버의 다른 적는 법');

  // Mac: main.mjs 의 세 자리를 그대로 돌려 봐요
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const cut = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)));
  const values = new Map([['serverUrl', 'https://chat.example.com']]), handlers = {}, calls = [];
  const orchestrator = { me: { id: 1 }, epoch: 1 };
  const asked = [], vault = { inviteTitle: async (value) => { asked.push(value); return '출시 준비'; } };
  new Function('handle', 'store', 'app', 'showPrimaryWindow', 'inviteTokenFromUrl', 'pendingInvite', 'needUser', 'orchestrator', 'content', 'localError', 't', 'vault',
    `${cut('function inviteForApp(', '\n}\n')}\n}\n${cut("handle('invite:pending'", "handle('invite:share'")}\n${cut("handle('invite:accept'", "handle('config:get'")}\nhandle('open', inviteForApp);`)(
    (name, fn) => { handlers[name] = fn; }, { get: (k) => values.get(k), set: (k, v) => values.set(k, v) }, { isReady: () => false }, null, inviteTokenFromUrl, pendingInvite, () => {}, orchestrator,
    { request: async (...call) => { calls.push(call); return { roomId: 3, spaceId: 2 }; } }, (text) => new Error(text), (key) => key, vault);
  handlers.open(`ohabout://invite/${token}`);
  values.set('serverUrl', 'https://www.ohabout.com');
  assert.equal(handlers['invite:pending'](), false);
  await assert.rejects(handlers['invite:accept'](1), /pleaseOpenInviteLink/);
  assert.equal(await handlers['invite:title'](), '');
  assert.deepEqual([calls, asked], [[], []], '다른 서버에는 비밀값을 보내지 않음');
  values.set('serverUrl', 'https://chat.example.com');
  assert.equal(handlers['invite:pending'](), true, '그 서버로 돌아오면 다시 물음');
  // 들어가기 전 창의 채널 이름: 로그인한 사람에게만, 묻는 사이 계정이나 링크가 바뀌면 버림
  assert.deepEqual([await handlers['invite:title'](), asked], ['출시 준비', [token]]);
  orchestrator.me = null; assert.equal(await handlers['invite:title'](), ''); orchestrator.me = { id: 1 };
  const switched = handlers['invite:title'](); orchestrator.epoch = 2; assert.equal(await switched, '');
  const other = handlers['invite:title'](); handlers.open(`ohabout://invite/${'B'.repeat(42)}A`); assert.equal(await other, '', '새로 받은 링크의 이름이 아님');
  handlers.open(`ohabout://invite/${token}`);
  assert.deepEqual(await handlers['invite:accept'](1), { roomId: 3, spaceId: 2 });
  assert.equal(values.get('pendingInvite'), null);
});

test('공식 서버를 www 없이 적었거나 http 로 적었어도 링크는 공식 주소 그대로', () => {
  for (const server of ['https://ohabout.com', 'http://www.ohabout.com', 'http://ohabout.com', 'https://www.ohabout.com', 'https://OHABOUT.com/']) {
    assert.equal(makeInviteLink(token, server), 'https://www.ohabout.com/invite#' + token, server);
    assert.equal(inviteTokenFromUrl('https://www.ohabout.com/invite#' + token, server), token, server);
    assert.equal(inviteTokenFromUrl(`http://ohabout.com/invite#${token}`, server), null, server);
  }
  for (const server of ['https://ohabout.com:8443', 'https://chat.ohabout.com', 'https://ohabout.com.example']) assert.equal(makeInviteLink(token, server), `${server}/invite#${token}`);
});

test('앱이 만든 링크는 서버 주소가 길어도 스스로 읽음', () => {
  for (const server of [`https://${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.example.com:8443`, `https://chat.example.com/${'room/'.repeat(100)}`]) assert.equal(inviteTokenFromUrl(makeInviteLink(token, server), server), token);
  assert.equal(inviteTokenFromUrl(`https://www.ohabout.com/${'./'.repeat(200)}invite#${token}`), null, '앱이 만들지 않은 긴 주소는 읽지 않음');
});

test('받은 링크를 읽는 두 앱 모두 지금 연결된 서버의 주소를 함께 넘겨요', () => {
  const src = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(src('../electron/main.mjs'), /const token = inviteTokenFromUrl\(raw, store\.get\('serverUrl'\)\);/);
  assert.match(src('../../mobile/src/ui/inviteFlow.js'), /inviteTokenFromUrl\(url, room\.serverUrl\)/);
});
