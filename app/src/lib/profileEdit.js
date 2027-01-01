// 내 프로필 칸(이름·직무·상태 메시지·아바타 색) 고치기: Mac 설정 › 계정 · 처음 설정과 폰이 함께 써요.
import { useLayoutEffect, useRef, useState } from 'react';
import { seenName } from '../../core/nameRule.mjs';
import { cardMail, cardName, cardTitle, isPrivate, ownName, ownTitle } from '../../core/myName.mjs';

export { cardMail, cardName, cardTitle, isPrivate, ownName, ownTitle };

const clean = (v) => (typeof v === 'string' ? v.trim() : v);

/** 봇 기본 이름("○○님의 봇")을 미리 보일 때의 내 이름. 회사 사람은 회사 채널에서 보이는 이름이고, 그 밖의 사람은 남에게 보이는 이름이에요 */
export const botOwnerName = (user) => (user?.companyPlace === true ? cardName(user) : user?.name || '');

/** 서버가 준 내 정보에서 칸에 보일 값 */
export const profileFields = (user) => ({ name: ownName(user), title: ownTitle(user), statusText: user?.statusText || '', tone: Number.isInteger(user?.tone) ? user.tone : null });

/** 이름을 적어야 하는지(서버와 같은 규칙, core/nameRule.mjs). 규칙이 생기기 전에 지은 이름을 고치지 않았으면 다른 칸은 저장할 수 있어요 */
export const nameMissing = (name, user) => !isPrivate(user) && !seenName(name) && (!name.trim() || name !== ownName(user));

/** 저장된 값과 다른 칸만(보낼 값). 손대지 않은 칸까지 보내면 그 사이 다른 기기에서 바꾼 값을 옛 값으로 되돌려요. 비공개인 동안에는 이름과 직함을 고칠 수 없어요. */
export function profileChanges(now, user) {
  const saved = profileFields(user), shut = isPrivate(user);
  return Object.fromEntries(Object.keys(saved).filter((k) => k in now && !(shut && (k === 'name' || k === 'title')) && clean(now[k]) !== clean(saved[k])).map((k) => [k, clean(now[k])]));
}

/** PATCH /api/me 로 보낼 것. shows 를 함께 보내면(빈 값은 지금 그대로) 서버가 적은 이름·직함으로 알아들어요. 없으면 옛 앱이 임시 이름을 그대로 돌려보낸 것일 수 있다고 봐요. */
export const profileBody = (user, changes, photo) => ({ ...changes, ...(photo !== undefined ? { photo } : {}), ...(user?.features?.profilePrivacy === true ? { shows: {} } : {}) });

/**
 * [비공개 프로필] 스위치와 임시 이름 다시 뽑기(누르면 바로 저장). 이름·직함·이메일·사진이 함께 바뀌어요.
 * → null(옛 서버) 또는 { on(비공개인지), alias, outside(공개인데 회사 밖에서는 임시 이름인 회사 계정), busy, turn(비공개로), redraw() }
 * patch(보낼 값) → { user }. 실패하면 스위치를 되돌리고 onError 로 알려요.
 * edit: { changes(저장하지 않은 칸), take(useFollowProfile) }. 고치던 이름·직함은 비공개로 바꿀 때 함께 저장해요: 칸이 임시 이름으로 바뀌면서 쓰던 글을 잃지 않게.
 */
export function useProfilePrivacy(user, { patch, onUser, onError, edit = {} }) {
  const has = user?.features?.profileSwitch === true && typeof user.open === 'boolean', saved = isPrivate(user);
  const [on, setOn] = useState(saved);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { setOn(saved); }, [saved]);
  if (!has) return null;
  const send = async (body, sent = {}) => {
    setBusy(true);
    try {
      const next = (await patch({ ...sent, ...body })).user;
      if (Object.keys(sent).length) edit.take?.(next, sent);
      onUser(next);
    } catch (e) { setOn(saved); onError(e); } finally { setBusy(false); }
  };
  const typed = () => Object.fromEntries(Object.entries(edit.changes || {}).filter(([k, v]) => k === 'title' || (k === 'name' && seenName(v)))); // 지운 이름은 보내지 않아요(적어 둔 이름이 남아요)
  return {
    on, alias: user.alias || '', outside: !saved && user.companyAccount === true, busy,
    turn: (hide) => { setOn(hide); return send({ open: !hide, shows: {} }, hide ? typed() : {}); },
    redraw: () => send({ newAlias: true }),
  };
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
