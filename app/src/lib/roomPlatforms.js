// 설정 › 에이전트에 보내는 자료 › "다른 사람이 부를 때"에서 켜고 끌 플랫폼(Mac·폰 같이, 시험 test/contextConsent.test.mjs).
// 내 글을 읽는 것은 그 대화 구성원의 봇이라, 이 기기에 연결한 것이 아니라 구성원의 봇이 쓰는 플랫폼을 보여요. 이미 허용한 것은 쓰는 사람이 없어져도 끌 수 있게 남겨요.
// (연결한 것만 보이는 2026-12-18 소유자 결정은 내가 부르는 용도의 스위치에만 해당해요)
import { useEffect, useRef, useState } from 'react';
import { CHAT_PLATFORM_IDS } from '../../electron/agentPlatforms.mjs';
import { useQuietRetry } from './appNotice.js';
import { keepPeople } from './profiles.js';

export const memberPlatforms = (members) => CHAT_PLATFORM_IDS.filter((p) => (members || []).some((m) => m.ai === p && !m.disabled));

/** → { ids: 보일 플랫폼, loading, failed(구성원을 읽지 못함: 허용한 것만 보이고 조용히 다시 읽어요) } */
export function useRoomPlatforms(api, roomId, granted) {
  const [got, setGot] = useState(null); // { roomId, ids(못 읽었으면 undefined) }
  const at = useRef(roomId);
  at.current = roomId;
  const read = async () => {
    const ids = await api('GET', `/api/rooms/${roomId}?limit=1&members=lite`).then((r) => memberPlatforms(keepPeople(r)?.members), () => undefined);
    if (at.current === roomId) setGot({ roomId, ids });
  };
  useEffect(() => { if (roomId) void read(); }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { at.current = null; }, []);
  const mine = got?.roomId === roomId ? got : null;
  const failed = !!mine && !mine.ids;
  useQuietRetry(failed, read);
  const seen = useRef({ roomId, ids: [] }); // 끈 줄이 사라지지 않게(같은 자리를 다시 눌러 켤 수 있어야 해요)
  if (seen.current.roomId !== roomId) seen.current = { roomId, ids: [] };
  seen.current.ids = CHAT_PLATFORM_IDS.filter((p) => seen.current.ids.includes(p) || granted.includes(p) || mine?.ids?.includes(p));
  return { ids: seen.current.ids, loading: !!roomId && !mine, failed };
}
