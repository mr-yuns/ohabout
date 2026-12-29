import { useEffect, useMemo, useState } from 'react';

/**
 * 방 목록을 아직 받지 못한 방(ids)의 이름: 끊긴 채 화면을 다시 불러와도 열어 둔 탭이 이름을 잃지 않게, 이 Mac 이 이미 아는 것을 메인에 물어요(room:names).
 * 화면은 이름을 따로 저장하지 않아요. 목록이 오면 그 줄을 쓰므로, 부르는 쪽은 목록과 방 내용을 먼저 보고 모를 때만 이것을 봐요.
 * account: 서버 주소와 계정 번호. 번호만으로는 서버가 다른 두 계정이 같을 수 있어, 앞 계정의 이름이 남아요.
 * @returns {(id: number) => { id, title, dm? } | null} dm: 다이렉트 메시지면 { userId }, 채널이면 null, 종류를 모르면 없음
 */
export function useKnownRooms(account, ids, rooms, ask) {
  const [got, setGot] = useState(null); // { account, rows }
  const listed = useMemo(() => new Set(rooms.map((r) => r.id)), [rooms]);
  const missing = account ? [...new Set(ids)].filter((id) => id && !listed.has(id)).join(',') : '';
  useEffect(() => {
    if (!missing) return undefined;
    let live = true;
    Promise.resolve(ask?.(missing.split(',').map(Number))).then((rows) => {
      if (live && rows?.length) setGot((was) => ({ account, rows: new Map([...(was?.account === account ? was.rows : []), ...rows.map((r) => [r.id, r])]) }));
    }, () => {}); // 모르면 전처럼 이름 없이 둬요
    return () => { live = false; };
  }, [account, missing]); // eslint-disable-line react-hooks/exhaustive-deps
  return (id) => (got?.account === account && got.rows.get(id)) || null;
}
