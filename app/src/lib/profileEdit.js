// 내 프로필 칸(이름·직무·상태 메시지·아바타 색) 고치기: Mac 설정 › 계정 · 처음 설정과 폰이 함께 써요.
import { useLayoutEffect, useRef, useState } from 'react';
import { seenName } from '../../core/nameRule.mjs';

const clean = (v) => (typeof v === 'string' ? v.trim() : v);

/** 내가 적은 이름·직함. name·title 은 다른 사람에게 보이는 값(비공개면 임시 이름과 빈 직함)이라, 내 정보를 고치는 칸과 내 계정 목록은 이것을 써요. 옛 서버는 realName 을 주지 않아요. */
export const ownName = (user) => user?.realName || user?.name || '';
export const ownTitle = (user) => user?.realTitle ?? user?.title ?? '';
/** 봇 기본 이름("○○님의 봇")을 미리 보일 때의 내 이름. 회사 사람은 회사 채널에서 진짜 이름으로 보이고, 그 밖의 사람은 남에게 보이는 이름이에요 */
export const botOwnerName = (user) => (user?.companyPlace === true ? ownName(user) : user?.name || '');

/** 서버가 준 내 정보에서 칸에 보일 값 */
export const profileFields = (user) => ({ name: ownName(user), title: ownTitle(user), statusText: user?.statusText || '', tone: Number.isInteger(user?.tone) ? user.tone : null });

/** 이름을 적어야 하는지(서버와 같은 규칙, core/nameRule.mjs). 규칙이 생기기 전에 지은 이름을 고치지 않았으면 다른 칸은 저장할 수 있어요 */
export const nameMissing = (name, user) => !seenName(name) && (!name.trim() || name !== ownName(user));

/** 저장된 값과 다른 칸만(보낼 값). 손대지 않은 칸까지 보내면 그 사이 다른 기기에서 바꾼 값을 옛 값으로 되돌려요. */
export function profileChanges(now, user) {
  const saved = profileFields(user);
  return Object.fromEntries(Object.keys(saved).filter((k) => k in now && clean(now[k]) !== clean(saved[k])).map((k) => [k, clean(now[k])]));
}

/** PATCH /api/me 로 보낼 것. shows 를 함께 보내면(빈 값은 지금 그대로) 서버가 적은 이름·직함으로 알아들어요. 없으면 옛 앱이 임시 이름을 그대로 돌려보낸 것일 수 있다고 봐요. */
export const profileBody = (user, changes, photo) => ({ ...changes, ...(photo !== undefined ? { photo } : {}), ...(user?.features?.profilePrivacy === true ? { shows: {} } : {}) });

/**
 * 공개 스위치에 쓸 글의 사전 키. 회사 사람이거나 회사 워크스페이스에 들어 있으면(서버가 본인 정보에 companyPlace 로 알려 줘요)
 * 그 안에서는 늘 진짜 이름이 보이므로 "회사 밖에도 공개"예요. 그 밖의 사람과 이 값을 모르는 서버에서는 "공개"예요.
 */
export const openText = (user) => (user?.companyPlace === true
  ? { open: 'account.profile.outside.open', seenAs: 'account.profile.outside.seenAs', openTo: { name: 'account.profile.outside.openTo.name', title: 'account.profile.outside.openTo.title', email: 'account.profile.outside.openTo.email' } }
  : { open: 'account.profile.open', seenAs: 'account.profile.seenAs', openTo: { name: 'account.profile.openTo.name', title: 'account.profile.openTo.title', email: 'account.profile.openTo.email' } });

/**
 * 이름·직함·이메일 공개 스위치와 임시 이름 다시 뽑기(누르면 바로 저장).
 * → null(옛 서버) 또는 { shows: { name, title, email }, alias, text(openText), busy, show(칸, 켬), redraw() }
 * patch(보낼 값) → { user }. 실패하면 스위치를 되돌리고 onError 로 알려요.
 * edit: { changes(저장하지 않은 칸), take(useFollowProfile) }. 고치던 칸을 공개하면 화면에 보이는 그 값을 함께 저장해요: 저장된 옛 값이 공개되지 않게.
 */
export function useProfilePrivacy(user, { patch, onUser, onError, edit = {} }) {
  const given = user?.features?.profilePrivacy === true && user.shows ? user.shows : null;
  const [shows, setShows] = useState(given);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { setShows(given); }, [given?.name, given?.title, given?.email]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!given) return null;
  const send = async (body) => {
    setBusy(true);
    try {
      const { shows: _shows, newAlias: _newAlias, ...sent } = body;
      const next = (await patch(body)).user;
      if (Object.keys(sent).length) edit.take?.(next, sent);
      onUser(next);
    } catch (e) { setShows(given); onError(e); } finally { setBusy(false); }
  };
  return {
    shows: shows || given, alias: user.alias || '', text: openText(user), busy,
    show: (key, on) => { setShows({ ...given, [key]: on }); return send({ ...(on && edit.changes && key in edit.changes ? { [key]: edit.changes[key] } : {}), shows: { [key]: on } }); },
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
