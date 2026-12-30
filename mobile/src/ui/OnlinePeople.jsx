// 접속자. 채널·다이렉트 메시지 목록 머리의 접속자 수(OnlineKey, 소유자 결정 2026-12-30)와 다이렉트 메시지 목록 위의 얼굴(OnlineLine)이 OnlineProvider 의 목록 하나를 함께 써요.
// 얼굴을 누르면 바로 대화, 접속자 수를 누르면 아래 시트로 지금 워크스페이스의 구성원 모두(Mac 막대 접속자 목록과 같은 줄·같은 규칙).
// - 목록·숫자는 Mac 과 같은 공용 훅 하나(@app/lib/onlineCount.js useSpaceOnline): 나 → 접속 중 → 접속 안 함(묶음 안은 이름순), 접속 중인 사람만 초록 점.
//   숨긴 계정은 서버가 빼서 목록·접속 수·전체 수 어디에도 없어요. 숫자는 늘 지금 고른 워크스페이스 기준이에요(전체 워크스페이스는 내 모든 워크스페이스).
// - 접속 사건(presence)은 목록 안 사람의 점만 고치고, 다시 연결(hello)·워크스페이스 바뀜(spaces.changed)이면 다시 받아요. 받는 동안은 지난 목록·숫자를 둬요.
// - 4.5초 넘게 끊기면(연결 띠가 보일 때) 숫자·목록 대신 Mac 과 같은 끊김 안내예요.
// - 줄을 누르면 프로필, 내가 아닌 줄의 [메시지]는 그 사람과의 다이렉트 메시지(사람 고르기와 같은 startDm).
// - 접속 안 한 사람은 폰 프로필과 같은 '접속 안 함'(mobile.profile.offline). Mac 막대 창은 기존 '오프라인'.
// - 목록을 당겨 새로 고치면 이 목록도 다시 받아요(pullRef 로 다시 받기를 넘김).
// - 쪽으로 받는 서버면 30명씩 와요(Mac 과 같은 규칙): 시트를 끝에서 한 화면 앞까지 스크롤하면 다음 쪽 하나, 받는 중이면 끝에 불러오는 중,
//   실패하면 끝에 한 줄(누르면 그 쪽만 다시). 스크롤할 때만 받아요(끝 줄이 보인 채로 멈춰 있으면 더 받지 않음). 숫자는 서버가 센 수예요.
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useSpaceOnline } from '@app/lib/onlineCount.js';
import { Avatar, Busy, Icon, MoreRow, Sheet, Skeleton, errorText, haptic } from './parts.jsx';
import { startDm } from './PeoplePick.jsx';
import { spaceLabel } from './workspace.js';

const OnlineContext = createContext(null);

/** 접속 목록과 구성원 시트. active: 채널·다이렉트 메시지 목록이 앞에 있음 */
export function OnlineProvider({ c, active, pullRef = null, children }) {
  const [open, setOpen] = useState(false);
  const offline = !!c.conn?.notice;
  const connected = c.conn?.status === 'connected';
  const meId = c.user?.id ?? null;
  const feed = useSpaceOnline({
    api: (...args) => c.room.api(...args), space: c.space, spaces: c.spaces,
    // 목록이 앞에 있거나 시트가 열려 있을 때만 받아요(뒤에 있는 동안 온 일은 기억해 뒀다가 돌아오면 받음).
    ready: connected && (active || open), me: offline ? null : c.user, account: meId,
  });
  const { presence, refresh, spacesChanged, spaceMembers } = feed;
  useEffect(() => {
    const room = c.room;
    const onEvent = (m) => {
      if (m?.type === 'presence' && m.userId) presence(m.userId, m.online, m);
      else if (m?.type === 'hello') refresh();
      else if (m?.type === 'spaces.changed') spacesChanged(m.spaceId); // 지금 보는 범위의 공간일 때만(spaceId 가 없으면 늘)
      else if (m?.type === 'space.members') spaceMembers(m); // 그 범위면 첫 쪽부터 다시(설계 8.4 P5 할 일)
    };
    room.on('event', onEvent);
    return () => room.off('event', onEvent);
  }, [c.room, presence, refresh, spacesChanged, spaceMembers]);
  useEffect(() => {
    if (!pullRef) return undefined;
    pullRef.current = refresh;
    return () => { if (pullRef.current === refresh) pullRef.current = null; };
  }, [pullRef, refresh]);
  // 다른 화면이 덮이면(탭을 옮기거나 화면이 쌓임) 시트를 닫아요.
  useEffect(() => { if (!active) setOpen(false); }, [active]);
  // 워크스페이스를 막 바꿨으면 받을 때까지 불러오는 중(지난 워크스페이스의 줄을 보이지 않음)
  const rows = offline || !feed.fresh ? null : feed.rows;
  const n = offline ? null : feed.online;
  const value = useMemo(() => ({ open, setOpen, meId, rows, n }), [open, meId, rows, n]);
  return (
    <OnlineContext.Provider value={value}>
      {children}
      <OnlineSheet c={c} open={open} onClose={() => setOpen(false)} offline={offline} meId={meId} feed={feed} rows={rows} />
    </OnlineContext.Provider>
  );
}

/** DM 목록 위의 묶음: 접속 중인 사람 얼굴을 옆으로 늘어놓고, 누르면 바로 대화 */
export function OnlineLine({ c }) {
  const { t } = useT();
  const { meId, rows } = useContext(OnlineContext);
  // 접속한 사람이 나뿐이면 같은 자리에 다른 구성원(점 없음)
  const others = (rows || []).filter((u) => u.id !== meId);
  const live = others.filter((u) => u.online);
  const here = live.length ? live : others;
  if (!here.length) return null;
  return (
    <section className="task-group side-online">
      <h2>{t(live.length ? 'room.presence.online' : 'mobile.details.members')}</h2>
      <ul>{here.map((u) => (
        <li key={u.id}><Busy className="side-face" aria-label={t('nav.rail.messageTo', { name: u.name })} onClick={() => startDm(c, u)} onError={(e) => c.toast(errorText(e), 'bad')}>
          <span className="person-avatar"><Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="lg" />{u.online ? <span className="presence" aria-hidden="true" /> : null}</span><small>{u.name}</small>
        </Busy></li>
      ))}</ul>
    </section>
  );
}

/** 채널·다이렉트 메시지 목록 머리의 단추: 지금 접속 중인 사람 수(천 명부터 999+, 끊기면 그림만), 누르면 정확한 수와 구성원 시트 */
export function OnlineKey() {
  const { t } = useT();
  const { open, setOpen, n } = useContext(OnlineContext);
  return (
    <button type="button" className="icon-btn online-key" aria-haspopup="dialog" aria-expanded={open} aria-label={n == null ? t('nav.rail.onlineMenu') : t('nav.rail.online', { n })} onClick={() => { haptic('tap'); setOpen(true); }}>
      <span className="online-key-icon"><Icon.People size={22} />{n == null ? null : <i className="presence" />}</span>{n == null ? null : <b>{n > 999 ? '999+' : n}</b>}
    </button>
  );
}

function OnlineSheet({ c, open, onClose, offline, meId, feed, rows }) {
  const { t } = useT();
  // 시트의 스크롤 칸(.sheet-items)에서 끝 가까이 내리면 다음 쪽(스크롤은 거품처럼 올라오지 않아 칸에 직접 붙여요).
  // 시트는 열린 뒤에 내용을 그리므로 목록이 실제로 붙을 때(ref 콜백) 칸을 찾아요.
  const [listEl, setListEl] = useState(null);
  const page = useRef(null);
  page.current = { hasMore: feed.hasMore, loading: feed.loadingMore, failed: feed.moreFailed, more: feed.more };
  useEffect(() => {
    const box = listEl?.closest('.sheet-items');
    if (!box) return undefined;
    const onScroll = () => {
      const p = page.current;
      if (p.hasMore && !p.loading && !p.failed && box.scrollHeight - box.scrollTop - box.clientHeight <= box.clientHeight) p.more();
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => box.removeEventListener('scroll', onScroll);
  }, [listEl]);
  // 옛 서버(members=1 모름)는 접속 중인 사람만 줘서 전체 수를 몰라요: 예전 머리 '접속 중 N명'
  const title = offline || !rows ? t('nav.rail.onlineMenu') : feed.legacy ? t('nav.rail.onlineHead', { n: feed.online }) : t('nav.rail.onlineHeadAll', { n: feed.online, total: feed.total });
  const where = c.space ? spaceLabel(c.space) : '';
  const profile = (u) => { haptic('tap'); onClose(); c.go('profile', { userId: u.id, person: u }); };
  const message = async (u) => { await startDm(c, u); onClose(); };
  const subOf = (u) => (u.id === meId ? [u.title, t('nav.rail.me')].filter(Boolean).join(' · ') : u.title || t(u.online ? 'room.presence.online' : 'mobile.profile.offline'));
  return (
    <Sheet open={open} onClose={onClose} title={title}
      head={<div className="online-head"><h2 tabIndex={-1} className="sheet-title">{title}</h2>{where ? <small>{where}</small> : null}</div>}>
      {offline ? <p className="sheet-note online-note" role="status">{t('common.loadWhenBack')}</p>
        : !rows ? <Skeleton rows={4} />
          : !rows.length ? <p className="sheet-note online-note">{t('nav.rail.onlineNone')}</p>
            : (
              <ul ref={setListEl} className="rows sheet-people online-people">
                {rows.map((u) => (
                  <li key={u.id}>
                    <button type="button" className="sheet-person" aria-label={[u.name, u.online ? t('room.presence.online') : t('mobile.profile.offline'), u.id === meId ? t('nav.rail.me') : u.title].filter(Boolean).join(', ')} onClick={() => profile(u)}>
                      <span className="person-avatar">
                        <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="md" />
                        {u.online ? <span className="presence" aria-hidden="true" /> : null}
                      </span>
                      <span className="sheet-person-text"><span className="sheet-person-name">{u.name}</span><small>{subOf(u)}</small></span>
                    </button>
                    {u.id !== meId ? <Busy className="btn sm online-msg" aria-label={t('nav.rail.messageTo', { name: u.name })} onClick={() => message(u)} onError={(e) => c.toast(errorText(e), 'bad')}>{t('nav.rail.message')}</Busy> : null}
                  </li>
                ))}
                <MoreRow as="li" loading={feed.loadingMore} failed={feed.moreFailed} text={t('nav.rail.onlineMoreFailed')} onMore={feed.more} />
              </ul>
            )}
    </Sheet>
  );
}
