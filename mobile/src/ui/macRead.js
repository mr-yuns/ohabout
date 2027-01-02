import { useEffect, useState } from 'react';

// Concurrent refreshes may share reads only while they target the same Mac and connection.
const reads = new WeakMap();
export const MAC_WAIT_DELAY = 4000;
export function readMacOnce(remote, key, read) {
  let pending = reads.get(remote);
  if (!pending) { pending = new Map(); reads.set(remote, pending); }
  const id = JSON.stringify([remote.mac?.sid, remote.macGen, key]);
  if (pending.has(id)) return pending.get(id);
  const promise = (async () => read())().finally(() => pending.delete(id));
  pending.set(id, promise);
  return promise;
}

/** 그 채널을 나가거나 삭제하면 내 Mac 에서 끊기는 백그라운드 작업·되풀이의 수. Mac 에 닿지 않거나 없으면 null(확인 시트가 말하지 않음) */
export async function roomStops(room, roomId) {
  try { return await room.remote.ws.stops(roomId); } catch { return null; }
}
/** 보내는 자료를 모두 철회하면 내 Mac 에서 멈추는 것의 수. 닿지 않거나 없으면 null */
export async function consentStops(remote) {
  try { return await remote.consentStops(); } catch { return null; }
}

/**
 * 확인 시트가 말할, 멈추는 것의 수. key 가 있는 동안(시트가 열림) 물어요: 물을 때마다 새로 세고, 시트가 바뀌면(key) 다시 세요.
 * → { stops, wait } wait: 아직 모름(동작 단추를 처리 중으로 둠, Mac 의 ExitConfirm 과 같음). 받지 못했거나 Mac 이 오래(4초) 답하지 않으면 수 없이 누를 수 있어요. 늦게라도 오면 붙여요
 */
export function useStops(key, read) {
  const [got, setGot] = useState({ key: null });
  useEffect(() => {
    setGot({ key });
    if (key === null) return undefined;
    let live = true;
    const done = (stops) => { if (live) setGot({ key, done: true, stops }); };
    const timer = setTimeout(() => done(null), MAC_WAIT_DELAY);
    void read().then((stops) => { clearTimeout(timer); done(stops); });
    return () => { live = false; clearTimeout(timer); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = got.key === key && !!got.done;
  return { stops: (mine && got.stops) || null, wait: key !== null && !mine };
}

/** 지금 Mac 이 info 에 알린 기능인지(예: redraft·svcRetry). 읽기 전·옛 Mac·끊김이면 false 라, 옛 Mac 에서는 단추를 보이지 않아요 */
export function useMacFlag(remote, flag) {
  const sid = remote?.mac?.sid || '';
  const gen = remote?.macGen;
  const [got, setGot] = useState(null); // { sid, on }
  useEffect(() => {
    if (!sid || typeof remote?.info !== 'function') return undefined;
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) setGot({ sid, on: v?.[flag] === true }); }, () => {});
    return () => { live = false; };
  }, [remote, sid, gen, flag]);
  return got?.sid === sid && got.on === true;
}
