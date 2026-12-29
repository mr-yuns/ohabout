// 구성원 줄이 없는 목록(찾기 결과·스레드 목록·묻기의 발췌)에서 사람의 봇을 대화와 같은 별칭으로 부르는 일(정함 187)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALIAS_WAIT_MS, readBotAliases, withBotAliases } from '../core/botAliases.mjs';

const bot = (id, roomId, authorId, more) => ({ id, roomId, authorId, authorName: '가온', authorIsAi: true, ...more });

test('사람의 봇 글에만 방마다 한 번 물어 붙여요. 서비스 봇·사람 글·주인을 모르는 옛 줄은 그대로', async () => {
  const rows = [bot(1, 7, 5), bot(2, 7, 5), bot(3, 7, 6), bot(4, 8, 5), bot(5, 7, 9, { svcName: '배포 알리미' }), bot(6, 7, 9, { meta: { svcBot: { id: 1, name: '배포 알리미' } } }), bot(7, 7, 9, { authorIsAi: false }), bot(8, 7, undefined)];
  const asked = [];
  const out = await withBotAliases(rows, async (roomId, owners) => { asked.push([roomId, owners]); return new Map(roomId === 7 ? [[5, '도우미'], [6, ''], [9, '남의 봇']] : [[5, '다른 방의 이름']]); });
  assert.deepEqual(asked, [[7, [5, 6]], [8, [5]]]);
  assert.deepEqual(out.map((x) => x.authorBotAlias), ['도우미', '도우미', undefined, '다른 방의 이름', undefined, undefined, undefined, undefined]);
  assert.equal(await withBotAliases([rows[4], rows[6]], () => assert.fail('물을 것이 없음')).then((x) => x.length), 2);
});

test('못 읽은 방의 글만 "○○님의 봇"으로 두고, 답이 없으면 정한 시간만 기다려요(3초)', async () => {
  assert.equal(ALIAS_WAIT_MS, 3000);
  const at = Date.now();
  const read = (roomId) => (roomId === 1 ? Promise.resolve(new Map([[5, '도우미']])) : roomId === 2 ? Promise.reject(new Error('x')) : new Promise(() => {}));
  const out = await withBotAliases([bot(1, 1, 5), bot(2, 2, 5), bot(3, 3, 5)], read, 30);
  assert.deepEqual(out.map((x) => x.authorBotAlias), ['도우미', undefined, undefined]);
  assert.ok(Date.now() - at < 2000);
});

test('구성원 줄에서 별칭만 읽어요(한 번에 100명까지)', async () => {
  const paths = [];
  const api = async (method, path) => { paths.push([method, path]); return { members: [{ userId: 5, name: '가온', botAlias: ' 도우미 ' }, { userId: 6, name: '나래' }] }; };
  assert.deepEqual([...await readBotAliases(api, 7, [5, 6])], [[5, '도우미'], [6, '']]);
  assert.deepEqual(paths, [['GET', '/api/rooms/7/members?ids=5,6']]);
  await readBotAliases(api, 7, Array.from({ length: 130 }, (_, i) => i + 1));
  assert.equal(paths[1][1].split(',').length, 100);
  assert.equal((await readBotAliases(async () => null, 7, [5])).size, 0);
});
