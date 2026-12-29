// 내 프로필 칸(이름·직무·상태 메시지·아바타 색) 고치기: Mac 설정 › 계정 · 처음 설정과 폰이 함께 써요.
import { useLayoutEffect, useRef } from 'react';
import { seenName } from '../../core/nameRule.mjs';

const clean = (v) => (typeof v === 'string' ? v.trim() : v);

/** 서버가 준 내 정보에서 칸에 보일 값 */
export const profileFields = (user) => ({ name: user?.name || '', title: user?.title || '', statusText: user?.statusText || '', tone: Number.isInteger(user?.tone) ? user.tone : null });

/** 이름을 적어야 하는지(서버와 같은 규칙, core/nameRule.mjs). 규칙이 생기기 전에 지은 이름을 고치지 않았으면 다른 칸은 저장할 수 있어요 */
export const nameMissing = (name, user) => !seenName(name) && (!name.trim() || name !== user?.name);

/** 저장된 값과 다른 칸만(보낼 값). 손대지 않은 칸까지 보내면 그 사이 다른 기기에서 바꾼 값을 옛 값으로 되돌려요. */
export function profileChanges(now, user) {
  const saved = profileFields(user);
  return Object.fromEntries(Object.keys(saved).filter((k) => k in now && clean(now[k]) !== clean(saved[k])).map((k) => [k, clean(now[k])]));
}

/**
 * 내 정보가 새로 오면(다른 기기에서 고침 · 다시 이어짐) 손대지 않은 칸만 새 값으로 바꿔요. 쓰던 글은 그대로 두고, 앞뒤 빈칸만 다른 칸은 손대지 않은 것으로 봐요.
 * 화면에 그려지기 전에 맞춰, [저장] 줄이 잠깐 생겼다 사라지지 않아요.
 * set: 칸마다의 useState 바꾸기 함수(없는 칸은 빼도 돼요). 돌려주는 take(user, sent)는 저장한 뒤에 불러요:
 * 보낸 값 그대로인 칸은 서버가 정리한 값(보이지 않는 글자·겹친 빈칸을 뺀 것)으로 맞추고, 저장하는 사이 다시 고친 칸은 그대로 둬요.
 */
export function useFollowProfile(user, set) {
  const last = useRef(user);
  const take = (next, sent = {}) => {
    const was = profileFields(last.current);
    const now = profileFields(next);
    last.current = next;
    for (const k of Object.keys(now)) set[k]?.((v) => ((k in sent ? clean(v) === sent[k] : now[k] !== was[k] && clean(v) === clean(was[k])) ? now[k] : v));
  };
  useLayoutEffect(() => { if (last.current !== user) take(user); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  return take;
}
