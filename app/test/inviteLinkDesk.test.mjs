// 초대 링크(D-24): "이 창에서만 복사할 수 있어요", "사용 중지됐는지 확인하지 못했어요" 같은 안내가 필요 없게 — 언제나 복사되고, 사용 중지됐는지는 앱이 확인해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canCopyInvite, clearInviteUrls, inviteOwner, inviteRows, inviteUrl, makeFailKey, makeFailText, makeInvite, revokeInvites } from '../src/lib/inviteLinks.js';
import { t } from '../core/i18n/index.mjs';
import { readOnWait, READ_ON_FAST, READ_ON_REST, READ_ON_STOP } from '../src/lib/useReadOn.js';

const NOW = Date.parse('2026-12-05T00:00:00Z');
const link = (id, over = {}) => ({ id, email: 'a@example.com', role: 'QA', status: 'active', expiresAt: '2026-12-12T00:00:00Z', ...over });
const PATH = '/api/rooms/5/invite-links';
// 서버 흉내: 링크를 만들고 사용 중지하는 것만. breakDelete 면 사용 중지는 되는데 답이 오지 않아요
function fakeServer(list = [], { breakDelete = false, deadDelete = false, deadList = false } = {}) {
  let next = 100;
  const calls = [];
  const api = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (method === 'POST') { const invite = link(next++, body); list.unshift(invite); return { invite, token: String(invite.id).padStart(43, 'A') }; }
    if (method === 'DELETE') {
      if (deadDelete) throw Object.assign(new Error('fetch failed'), { code: 'offline' });
      const it = list.find((i) => i.id === Number(path.split('/').at(-1)));
      if (!it) throw Object.assign(new Error('없음'), { status: 404, code: 'no_invite' });
      if (it.status === 'active') it.status = 'revoked';
      if (breakDelete) throw Object.assign(new Error('fetch failed'), { code: 'offline' });
      return { invite: it };
    }
    if (deadList) throw Object.assign(new Error('fetch failed'), { code: 'offline' });
    return { invites: list };
  };
  return { api, calls, list };
}

test('같은 사람의 쓸 수 있는 링크는 한 줄(가장 새 것), 끝난 링크는 그대로', () => {
  const rows = inviteRows([link(9), link(8, { email: 'A@example.com' }), link(7, { role: '' }), link(6, { status: 'revoked' }), link(5, { expiresAt: '2026-12-01T00:00:00Z' })], NOW);
  assert.deepEqual(rows.map((r) => [r.id, r.ids]), [[9, [9, 8]], [7, [7]], [6, [6]], [5, [5]]]);
});

test('만든 링크는 창을 닫았다 열어도 복사되고, 이 앱에 없는 링크는 같은 사람에게 새로 만들어 복사해요', async () => {
  const s = fakeServer([link(9)]);
  const made = await makeInvite(s.api, PATH, { email: 'b@example.com', role: 'QA' });
  const [row] = inviteRows([made.invite], NOW);
  assert.deepEqual(await inviteUrl(s.api, PATH, row), { url: made.url, invite: null }, '다시 만들지 않음');
  const old = await inviteUrl(s.api, PATH, inviteRows([link(9)], NOW)[0]);
  assert.match(old.url, /\/invite#/);
  assert.deepEqual([old.invite.email, old.invite.role], ['a@example.com', 'QA']);
  assert.equal(s.list.find((i) => i.id === 9).status, 'active', '먼저 보낸 링크도 그대로 씀');
});

test('기억한 주소는 그 서버·그 계정에서만 쓰고, 로그아웃하면 지워요', async () => {
  const work = fakeServer(), home = fakeServer(); // 서버가 달라 채널 번호와 초대 번호가 같음
  const [A, B] = [inviteOwner('https://a.example.com', 1), inviteOwner('https://b.example.com', 1)];
  const made = await makeInvite(work.api, PATH, { email: 'b@example.com' }, A);
  const row = { ...made.invite, ids: [made.invite.id] };
  assert.equal((await inviteUrl(home.api, PATH, row, B)).invite.email, 'b@example.com', '다른 서버에서는 새로 만들어 복사');
  assert.equal((await inviteUrl(work.api, PATH, row, A)).invite, null);
  clearInviteUrls();
  assert.notEqual((await inviteUrl(work.api, PATH, row, A)).invite, null, '로그아웃 뒤에는 남지 않음');

  let answer; // 만드는 사이 로그아웃하면 늦은 답의 주소도 남기지 않음
  const slow = makeInvite((method) => (method === 'POST' ? new Promise((r) => { answer = r; }) : null), PATH, { email: 'c@example.com' }, A);
  clearInviteUrls();
  answer({ invite: link(77), token: 'C'.repeat(43) });
  await slow;
  assert.notEqual((await inviteUrl(work.api, PATH, { ...link(77), ids: [77] }, A)).invite, null);
});

test('만든 주소는 그 계정이 연결된 서버의 초대 페이지예요(공식 서버는 그대로)', async () => {
  const url = async (server) => (await makeInvite(async () => ({ invite: link(3), token: 'A'.repeat(43) }), PATH, { email: 'b@example.com' }, inviteOwner(server, 7))).url;
  for (const server of ['https://www.ohabout.com', '']) assert.equal(await url(server), 'https://www.ohabout.com/invite#' + 'A'.repeat(43));
  assert.equal(await url('https://chat.example.com'), 'https://chat.example.com/invite#' + 'A'.repeat(43));
  assert.equal(await url('http://127.0.0.1:4610'), 'http://127.0.0.1:4610/invite#' + 'A'.repeat(43));
});

test('두 앱 모두 세션을 비울 때 초대 주소를 지우고, 누구의 것인지 함께 넘겨요', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const mac = read('../src/App.jsx');
  assert.match(mac.slice(mac.indexOf('const resetSession = useCallback'), mac.indexOf('setBookmarkRefs([]);')), /clearInviteUrls\(\);/);
  assert.match(mac, /owner=\{inviteOwner\(config\.serverUrl, user\.id\)\}/);
  assert.match(read('../../mobile/src/ui/MobileApp.jsx'), /clearPhotos\(\);\n\s*clearInviteUrls\(\);/);
  assert.match(read('../../mobile/src/ui/RoomInvite.jsx'), /const owner = inviteOwner\(room\.serverUrl, userId\);/);
});

test('사용 중지: 답을 못 받아도 목록을 다시 읽어 사용 중지됐으면 성공, 정말 남아 있을 때만 실패', async () => {
  const lost = fakeServer([link(9), link(8)], { breakDelete: true });
  const out = await revokeInvites(lost.api, PATH, { ids: [9, 8] }, { now: () => NOW });
  assert.equal(out.joined, false);
  assert.deepEqual(out.update([]).map((i) => i.status), ['revoked', 'revoked']);
  const gone = fakeServer([]);
  const none = await revokeInvites(gone.api, PATH, { ids: [3] }, { now: () => NOW });
  assert.deepEqual([none.update([link(3)]), none.joined], [[], false], '이미 없는 링크도 바라던 대로 된 것');
  const joined = fakeServer([link(9, { status: 'accepted' })]);
  assert.equal((await revokeInvites(joined.api, PATH, { ids: [9] }, { now: () => NOW })).joined, true);
  await assert.rejects(revokeInvites(fakeServer([link(9)], { deadDelete: true }).api, PATH, { ids: [9] }, { now: () => NOW }), /fetch failed/, '아직 쓸 수 있으면 실패');
  await assert.rejects(revokeInvites(fakeServer([link(9)], { deadDelete: true, deadList: true }).api, PATH, { ids: [9] }, { now: () => NOW }), /fetch failed/);
});

test('사용 중지됐다는 답을 받았으면 목록을 다시 읽지 못해도 성공이에요', async () => {
  const s = fakeServer([link(9), link(8), link(7)], { deadList: true });
  const shown = [link(9), link(8), link(7)];
  const out = await revokeInvites(s.api, PATH, { ids: [9, 8] }, { now: () => NOW });
  assert.deepEqual(out.update(shown).map((i) => i.status), ['revoked', 'revoked', 'active']);
  assert.ok(!s.calls.some((c) => c.startsWith('GET')), '답으로 알았으면 목록을 다시 읽지 않음');
});

test('[복사]는 복사할 수 있는 줄에만: 주소가 이 앱에 있거나 내가 새로 만들 수 있을 때', async () => {
  const s = fakeServer();
  const row = (invite) => ({ ...invite, ids: [invite.id] });
  assert.equal(canCopyInvite(PATH, row(link(9, { canReissue: false })), 'A'), false);
  assert.equal(canCopyInvite(PATH, row(link(9, { canReissue: true })), 'A'), true);
  assert.equal(canCopyInvite(PATH, row(link(9)), 'A'), true, '알려 주지 않는 예전 서버');
  const { invite } = await makeInvite(s.api, PATH, { email: 'd@example.com' }, 'A');
  assert.equal(canCopyInvite(PATH, row({ ...invite, canReissue: false }), 'A'), true, '관리자일 때 만든 주소가 남아 있음');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/dialogs/InviteLinkForm.jsx'), /status === 'active' && canCopy\(invite\) && \(\n\s*<BusyButton/);
  assert.match(read('../../mobile/src/ui/RoomInvite.jsx'), /status === 'active' && canCopyInvite\(path, invite, owner\) \? <IconButton icon=\{canShare \? 'Share' : 'Copy'\}/);
});

test('만들지 못한 까닭은 사용자가 고칠 수 있을 때만 따로 말해요', () => {
  assert.equal(makeFailKey({ status: 400, code: 'bad_email' }), 'chat.invite.badEmail');
  assert.equal(makeFailKey({ status: 429, code: 'too_many_invite_links' }), 'chat.invite.tooMany');
  assert.equal(makeFailText(t, { status: 429, code: 'too_many_invite_links', params: { activeInviteLinkLimit: 30 } }), '초대 링크는 채널마다 30개까지예요. 필요 없는 링크를 사용 중지해 주세요.');
  assert.equal(makeFailKey({ status: 403, code: 'not_space_admin' }), 'chat.invite.adminOnly');
  assert.equal(makeFailKey({ status: 403 }), 'chat.invite.cantMake');
  assert.equal(makeFailKey({ code: 'offline' }), 'chat.invite.makeFail');
});

test('이어 읽기: 찾은 것이 없으면 몇 쪽 뒤부터 쉬어 가며 읽어요', () => {
  assert.equal(readOnWait(0), 0);
  assert.equal(readOnWait(READ_ON_FAST - 1), 0);
  assert.equal(readOnWait(READ_ON_FAST), READ_ON_REST);
  assert.ok(READ_ON_STOP > READ_ON_FAST);
});
