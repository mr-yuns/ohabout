// AI에게 묻기 시험이 함께 쓰는 세계: 찾기 색인(askWorld)과 묻기 세션의 읽기 전용 deps 가짜(fakeDeps).
// askRun.test.mjs·askTools.test.mjs 와 뒤의 묻기 시험들이 같은 것을 가져다 써요.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SearchIndex } from '../../electron/searchIndex.mjs';

export const fakeSafeStorage = () => ({ isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t, 'utf8'), decryptString: (b) => Buffer.from(b).toString('utf8') });
export const msg = (id, body, more = {}) => ({ id, roomId: 1, kind: 'chat', threadId: null, authorId: 5, authorName: '가온', authorIsAi: false, createdAt: `2026-12-05T00:${String(id % 60).padStart(2, '0')}:00.000Z`, body, meta: {}, ...more });

// 방 1·2: 지금 워크스페이스(10)에서 내가 참여한 방, 방 3: 다른 워크스페이스(20)의 방. 방 4 는 내가 나간 방(방 목록에 없음).
// extra: 더 넣을 글 [{ id, body, ...msg 칸 }](기본은 방 1 의 가온 글). dm: 워크스페이스 10 의 다이렉트 메시지 방 5 와 그 글(글 9)도 넣어요.
export async function askWorld(t, { extra = [], dm = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-ask-'));
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  const dmRoom = dm ? [{ id: 5, spaceId: 10, title: '', dm: true }] : [];
  index.setRooms([{ id: 1, spaceId: 10, title: '배포 준비', dm: false }, { id: 2, spaceId: 10, title: '점심방', dm: false }, { id: 3, spaceId: 20, title: '다른 회사 배포', dm: false }, { id: 4, spaceId: 10, title: '나갈 방', dm: false }, ...dmRoom]);
  index.put([
    msg(1, '배포 일정은 금요일 오후 4시예요'),
    msg(2, '롤백 담당은 박서준 님이에요', { authorName: '박서준' }),
    msg(3, '점심 메뉴는 국밥, 배포 얘기는 아니에요', { roomId: 2 }),
    msg(4, '다른 워크스페이스의 배포 일정 비밀', { roomId: 3 }),
    msg(5, '나갈 방의 배포 일정', { roomId: 4 }),
    msg(6, '차단한 사람이 쓴 배포 일정', { authorId: 99, authorName: '차단됨' }),
    msg(7, '지운 글의 배포 일정', { deleted: true }),
    msg(8, '아직 풀지 못한 배포 일정', { locked: 'waiting' }),
    ...(dm ? [msg(9, '배포 비밀 DM 이야기', { roomId: 5 })] : []),
    ...extra.map(({ id, body, ...more }) => msg(id, body, more)),
  ]);
  index.setRooms([{ id: 1, spaceId: 10, title: '배포 준비', dm: false }, { id: 2, spaceId: 10, title: '점심방', dm: false }, { id: 3, spaceId: 20, title: '다른 회사 배포', dm: false }, ...dmRoom]); // 방 4 는 나감
  index.setBlockedAuthors([99]);
  return index;
}

/**
 * 묻기 세션(createAskSession)의 deps 가짜. 읽기 함수만 있어요(쓰기 모양 이름이 없어야 "상태를 바꾸지 않음" 시험이 뜻이 있어요).
 * 방 1(워크스페이스 10, '배포 준비'), 아무도 차단하지 않음, 방해 금지 꺼짐, 나는 7번. 나머지는 빈 목록. over 로 바꿔 끼워요.
 */
export function fakeDeps(over = {}) {
  return {
    index: null,
    screen: (text) => text,
    rooms: () => [{ id: 1, title: '배포 준비', spaceId: 10, dm: false, archived: false, mute: 'on' }],
    roomInfo: async () => ({ memberCount: null }),
    people: async () => [],
    blocked: () => false,
    prefs: () => ({ dnd: false, notifyKeywords: [] }),
    bots: async () => [],
    bot: async () => null,
    triggers: async () => [],
    user: () => ({ id: 7 }),
    ...over,
  };
}
