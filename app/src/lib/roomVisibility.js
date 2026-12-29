// 채널의 공개 범위 바꾸기(Mac·폰 공용). 비공개로 바꿀 때는 보내기 전에 열쇠를 맞추느라 몇 초 걸릴 수 있어요(core/keys.mjs beforeApi).
// 그동안 바뀐 것처럼 보이지 않고 고른 줄에서 도는 표시를 보여 주며, 끝날 때까지 다시 받지 않아요(BusyButton 과 같은 최소 표시 시간).
// 바꾸는 중인 것은 화면이 아니라 여기에 둬요: 설정을 닫았다 다시 열어도 도는 표시가 이어지고 두 번 보내지 않게.
import { useSyncExternalStore } from 'react';
import { busyLeft } from './busy.js';

const going = new Map(); // "나:채널" → 바꾸는 중인 값('private' | 'public')
const views = new Set();
const tell = () => { for (const fn of views) fn(); };
const subscribe = (fn) => { views.add(fn); return () => { views.delete(fn); }; };
const keyOf = (me, roomId) => `${me || 0}:${roomId}`;

/** 바꾸는 중인 값. 없으면 빈 글자 */
export const visibilityGoing = (me, roomId) => going.get(keyOf(me, roomId)) || '';
export const useVisibilityGoing = (me, roomId) => useSyncExternalStore(subscribe, () => visibilityGoing(me, roomId), () => '');

/** send(value) 로 바꿔요. 이미 바꾸는 중이면 보내지 않고 false, 바뀌었으면 true. 그사이 계정을 바꿔 그만둔 것도 false(다음 계정에 알리지 않게). 실패는 그대로 던져요. 표시가 꺼진 뒤에 끝나요. */
export async function changeVisibility(me, roomId, value, send) {
  const key = keyOf(me, roomId);
  if (going.has(key)) return false;
  const since = Date.now();
  going.set(key, value);
  tell();
  try {
    await send(value);
    return true;
  } catch (e) {
    if (e?.code === 'session_changed') return false;
    throw e;
  } finally {
    const left = busyLeft(since, Date.now());
    if (left) await new Promise((done) => { setTimeout(done, left); });
    going.delete(key);
    tell();
  }
}
