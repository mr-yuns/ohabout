// 상대가 계정을 삭제한 다이렉트 메시지(S2P-16·17): 열어 둔 화면도 바로 이름이 바뀌고 입력칸이 닫혀요. Mac 은 app/test/deletedPeer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};

for (const [locale, name, said] of [['ko', '삭제된 계정', /이 사용자와 다이렉트 메시지를 주고받을 수 없어요/], ['en', 'Deleted account', /You can't exchange direct messages with this user/]]) {
  test(`열어 둔 다이렉트 메시지의 상대가 계정을 삭제하면 채널 본문도 스레드도 바로 바뀌어요(${locale})`, async (t) => {
    const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
    await load('ui/Game.jsx'); // 채널을 열면 뒤에서 받는 부품. 받는 도중에 시험이 끝나면 vite 가 닫히지 못해 이 파일이 끝나지 않아요
    for (const threadId of [null, 3]) await t.test(threadId ? '스레드' : '본문', async (t) => {
      const s = await phone(t, locale), me = { id: 1, name: '나' }, heard = new Set();
      const before = { id: 7, title: '박세찬', kind: 'dm', spaceId: 1, memberCount: 2, dm: { userId: 5, name: '박세찬' } };
      const root = { id: 3, roomId: 7, kind: 'chat', authorId: 1, authorName: '나', body: '안녕', createdAt: '2026-12-20T00:00:00Z' };
      const out = { room: before, me: { userId: 1, lastReadId: 3 }, members: [{ userId: 1, name: '나' }, { userId: 5, name: '박세찬' }], messages: [root], pins: [], tasks: [], hasMore: false, hasNewer: false };
      const quiet = { on: () => noop, off: noop };
      const room = quietRoom({
        epoch: 1, user: me, on: (kind, fn) => { if (kind === 'event') heard.add(fn); return noop; }, off: (kind, fn) => heard.delete(fn),
        api: async (method, path) => (/thread/.test(path) ? { root, replies: [], hasMore: false, hasNewer: false } : /^\/api\/rooms\/7\?/.test(path) ? out : {}),
        content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet },
      });
      await s.open(RoomScreen, { room, roomId: 7, threadId, dmHint: true, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '박세찬', app: { user: me, rooms: [before] }, onBack: noop, onThread: noop, onTurnChanged: noop, onProfile: noop, toast: noop });
      for (let i = 0; i < 5; i += 1) await s.settle();
      assert.equal(s.all('textarea').length, 1);
      assert.match(s.text(), /박세찬/);
      const gone = { ...before, title: '삭제된 계정', dm: { userId: null, name: '삭제된 계정' }, dmUnavailable: true };
      await s.run(() => { for (const fn of [...heard]) fn({ type: 'event', event: 'room.changed', roomId: 7, data: gone }); });
      await s.settle();
      assert.equal(s.all('textarea').length, 0, '쓸 수 없음');
      assert.match(s.text(), said);
      assert.match(s.text(), new RegExp(name));
      assert.doesNotMatch(s.text(), /박세찬/);
    });
  });
}
