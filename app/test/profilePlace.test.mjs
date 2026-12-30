// 회사 워크스페이스와 그 밖에서 이름이 다른 사람: 앱이 두 이름을 섞지 않는지(방에 쓰는 내 이름·여러 방을 모은 이름·접속 목록·다시 읽은 방).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { myNameIn } from '../core/botName.mjs';
import { meIn, namesAcross } from '../src/lib/members.js';
import { createOnlineFeed, presenceName, selfIn } from '../src/lib/onlineCount.js';
import { mergeFresh } from '../src/lib/roomCache.js';
import { outItem } from '../src/lib/outbox.js';
import { Orchestrator } from '../electron/orchestrator.mjs';

const me = { id: 1, name: '졸린 수달', title: '', realName: '나주인', realTitle: '백엔드' };
const company = [{ userId: 1, name: '나주인' }, { userId: 2, name: '이동료' }];
const outside = [{ userId: 1, name: '졸린 수달' }, { userId: 2, name: '배고픈 여우' }];
const tick = () => new Promise((r) => setImmediate(r));

test('방에서 보이는 내 이름은 그 방의 구성원 줄에서, 모르면 회사 밖에서 보이는 이름', () => {
  assert.equal(myNameIn(company, me), '나주인');
  assert.equal(myNameIn(outside, me), '졸린 수달');
  assert.equal(myNameIn(company, { userId: 1, name: '졸린 수달' }), '나주인', '{ userId } 도');
  for (const none of [null, undefined, [], [{ userId: 2, name: '이동료' }]]) assert.equal(myNameIn(none, me), '졸린 수달');
  assert.equal(myNameIn(company, null), '');
});

test('방 화면의 나: 이름이 같으면 받은 것 그대로, 다르면 그 방의 이름으로 바꾼 같은 객체', () => {
  assert.equal(meIn(me, outside), me);
  assert.equal(meIn(me, null), me);
  assert.equal(meIn(null, company), null);
  const here = meIn(me, company);
  assert.deepEqual([here.name, here.id, me.name], ['나주인', 1, '졸린 수달']);
  assert.equal(meIn(me, [...company]), here, '다시 그려도 같은 객체');
  assert.equal(outItem({ roomId: 5, body: {}, text: '안녕', me: here }).authorName, '나주인', '보내는 중인 글도 그 방의 이름');
});

test('여러 채널의 사람을 모으면, 회사 밖 채널에도 있는 사람은 회사 밖에서 보이는 이름', () => {
  const both = [{ company: true, members: [...company, { userId: 3, name: '박팀장' }] }, { company: false, members: outside }];
  const want = [[1, '졸린 수달'], [2, '배고픈 여우'], [3, '박팀장']];
  assert.deepEqual([...namesAcross(both)].sort(), want);
  assert.deepEqual([...namesAcross([...both].reverse())].sort(), want, '차례와 상관없이');
  assert.deepEqual([...namesAcross([{ members: null }, ...both.slice(0, 1)])].length, 3);
  assert.equal(namesAcross(null).size, 0);
});

test('접속 목록: 접속 알림에 실린 두 이름 가운데 서버가 그 목록에 주는 이름으로 줄을 넣어요', async () => {
  const ev = { userId: 9, name: '이동료', outName: '배고픈 여우', online: true, listed: true };
  assert.equal(presenceName({ id: 3, companyPlace: true }, ev), '이동료');
  assert.equal(presenceName({ id: 1, isDefault: true }, ev), '이동료', '내 워크스페이스 모두: 관계로 정한 이름');
  assert.equal(presenceName({ id: 4 }, ev), '배고픈 여우', '회사 것이 아닌 팀');
  assert.equal(presenceName({ id: 4 }, { name: '가람' }), '가람', '두 이름이 같거나 옛 서버');
  assert.equal(presenceName(null, null), '');
  const staff = { ...me, companyPlace: true };
  assert.deepEqual([[{ companyPlace: true }, staff], [{ isDefault: true }, staff], [{ isDefault: true }, me], [{}, staff], [{ companyPlace: true }, { name: '가람', title: '' }]].map(([space, who]) => selfIn(space, who).name),
    ['나주인', '나주인', '졸린 수달', '졸린 수달', '가람']);
  // 받은 줄이 접속을 끊었다 다시 붙어도 회사 것이 아닌 팀의 목록에는 임시 이름
  const seen = [];
  const row = (id, name, online) => ({ id, name, online });
  const api = async () => ({ members: true, users: [row(1, '졸린 수달', true), row(9, '배고픈 여우', true)], next: null, online: 2, total: 2, onlineIds: [1, 9], generatedAt: new Date().toISOString() });
  const team = { id: 4, memberIds: [1, 9] };
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 1 });
  feed.set({ space: team, spaces: [team], ready: true });
  await tick(); await tick();
  assert.ok(seen.at(-1).people?.length, '목록을 받음');
  feed.presence(9, false, { ...ev, online: false, spaceIds: [4] });
  feed.presence(9, true, { ...ev, spaceIds: [4] });
  await tick();
  feed.stop();
  assert.ok(!JSON.stringify(seen).includes('이동료'), JSON.stringify(seen.at(-1)));
});

test('1:1 대화가 회사 워크스페이스와 그 밖 사이를 옮기면, 옛 이름이 실린 글을 다시 읽은 것에 섞지 않아요', () => {
  const m = (id, authorName) => ({ id, authorId: 2, authorName, body: 'x' });
  const cur = { room: { id: 7, companyPlace: true }, messages: [m(1, '이동료'), m(2, '이동료')], hasMore: false, hasNewer: false };
  const fresh = { room: { id: 7, companyPlace: false }, messages: [m(2, '배고픈 여우')], hasMore: true, hasNewer: false };
  assert.equal(mergeFresh(cur, fresh), fresh);
  assert.equal(mergeFresh({ ...cur, room: { id: 7, companyPlace: false } }, fresh).messages.length, 2, '그대로면 위로 불러 둔 글을 지켜요');
});

test('내 이름이 들어가는 안내 글: 그 방에서 보이는 이름을 물어 올리고, 묻지 못하면 회사 밖 이름, 계정이 바뀌면 올리지 않아요', async () => {
  const run = async (answer, { swap = false } = {}) => {
    const orch = Object.create(Orchestrator.prototype);
    const calls = [];
    orch.me = me;
    orch.conn = { api: async (method, path, body) => {
      calls.push([method, path, body]);
      if (method === 'GET') { if (swap) orch.me = { id: 8, name: '다른 계정' }; if (!answer) throw new Error('404'); return { members: answer }; }
      return {};
    } };
    await orch.postAsMe(5, (name) => ({ body: `${name}님의 봇` }));
    assert.deepEqual(calls[0].slice(0, 2), ['GET', '/api/rooms/5/members?ids=1']);
    return calls.slice(1).map(([, path, body]) => [path, body.body]);
  };
  assert.deepEqual(await run(company), [['/api/rooms/5/messages', '나주인님의 봇']]);
  assert.deepEqual(await run(outside), [['/api/rooms/5/messages', '졸린 수달님의 봇']]);
  assert.deepEqual(await run(null), [['/api/rooms/5/messages', '졸린 수달님의 봇']]);
  assert.deepEqual(await run(company, { swap: true }), []);
});
