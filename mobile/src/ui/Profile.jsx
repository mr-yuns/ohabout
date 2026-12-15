// 사람 프로필: 사진·이름·직함·이메일·접속 상태, [메시지 보내기]와 ☆ 즐겨찾기(Mac 과 함께 쓰는 설정 favoritePeople).
// 메시지의 글쓴이, 사람 고르기 화면의 아바타에서 열리고, 뒤로 가면 보던 자리로 돌아갑니다.
import React, { useCallback, useEffect, useState } from 'react';
import { Avatar, Busy, Header, Icon, NavRow, Sheet, errorText, haptic } from './parts.jsx';
import { toggleFavorite } from '@app/lib/people.js';
import { useT } from '@app/lib/i18n.jsx';
import ReportForm from '@app/components/ReportForm.jsx';
import { ProfileBlockAction } from '@app/components/UserBlocks.jsx';
import './entry.css';

export default function Profile({ c, person, fromPicker = false }) {
  const { t } = useT();
  const { room, me, toast } = c;
  const api = useCallback((...args) => room.api(...args), [room]);
  const [u, setU] = useState(person);
  const [report, setReport] = useState(null);
  useEffect(() => {
    let alive = true;
    const onEvent = (m) => { if (m?.type === 'presence' && m.userId === person.id) { alive = false; setU((x) => ({ ...x, online: !!m.online })); } };
    room.on('event', onEvent);
    // 넘겨받은 값은 접속 표시가 아닐 수 있어요(채널 구성원의 online 은 AI 를 맡는 Mac 만 셈). 열 때 지금 접속 중인지 다시 읽어요.
    // 그 사람 한 명만 물어요(지금 고른 워크스페이스와 상관없이, 접속 알림을 받는 사이면 답이 옴).
    room.api('GET', `/api/online?userId=${Number(person.id)}&presence=1`).then((r) => { if (alive) setU((x) => ({ ...x, online: (r?.users || []).some((v) => v.id === person.id) })); }).catch(() => {});
    return () => { alive = false; room.off('event', onEvent); };
  }, [room, person.id]);
  const fav = c.shared.favoritePeople.includes(u.id);
  const startDm = async () => {
    try {
      const s = await room.api('POST', '/api/dm', { userId: u.id });
      await c.refreshAll();
      // 사람 고르기에서 왔으면 고르던 화면들을 걷고 그 대화로, 대화 안에서 왔으면 이 화면 자리에 그 대화를 끼웁니다.
      if (fromPicker) c.openRoom(s.room.id, { fresh: true });
      else c.go('room', { roomId: s.room.id }, { replace: true });
    } catch (e) { toast(errorText(e), 'bad'); throw e; }
  };
  return (
    <div className="screen">
      {/* 즐겨찾는 사람: 글 단추 대신 머리줄 오른쪽 ☆/★ 아이콘 하나(Mac 프로필 창과 같음) */}
      <Header title="" onBack={c.back} right={u.id !== me.id ? (
        <button type="button" className={`icon-btn pf-fav${fav ? ' on' : ''}`} aria-pressed={fav} aria-label={fav ? t('account.profileCard.unfavorite') : t('account.profileCard.favorite')}
          onClick={() => { haptic('select'); c.setShared('favoritePeople', toggleFavorite(c.shared.favoritePeople, u.id)); }}><Icon.Star size={22} filled={fav} /></button>
      ) : null} />
      <div className="scroll pf">
        <div className="pf-card">
          <span className="person-avatar big">
            <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="xxl" />
            {u.online ? <span className="presence" aria-hidden="true" /> : null}
          </span>
          <h2 className="pf-name">{u.name}</h2>
          {u.title ? <p className="pf-line">{u.title}</p> : null}
          {u.email ? <p className="pf-line selectable">{u.email}</p> : null}
          <span className={`pf-state${u.online ? ' on' : ''}`}><span className="dot" aria-hidden="true" />{u.online ? t('room.presence.online') : t('mobile.profile.offline')}</span>
          {u.statusText ? <p className="pf-status">{u.statusText}</p> : null}
        </div>
        {u.id !== me.id ? (
          <>
            <Busy className="btn primary lg wide pf-go" onClick={startDm}><Icon.Chat size={19} /> {t('account.profileCard.dm')}</Busy>
            {me.moderationReports === true && !u.disabled && <button type="button" className="btn text danger-text lg wide pf-report"
              onClick={() => setReport({ kind: 'user', targetUserId: u.id, name: u.name })}><Icon.Flag size={19} /> {t('account.profileCard.report')}</button>}
            {c.user?.userBlocks === true && !u.disabled && (
              <div className="pf-block"><ProfileBlockAction key={u.id} person={{ userId: u.id, name: u.name }} api={api} /></div>
            )}
          </>
        ) : (
          // 내 카드(U-113): 할 일이 없는 빈 카드 대신 내 정보를 바꾸는 곳으로
          <div className="pf-self"><NavRow icon="Person" tone="accent" title={t('mobile.profile.accountSettings')} onClick={() => c.go('settings.account')} /></div>
        )}
      </div>
      <Sheet open={!!report} title={t('account.profileCard.report')} onClose={() => setReport(null)}>
        {report && <ReportForm target={report} api={api} onSent={(saved) => {
          setReport((current) => current === report ? null : current);
          toast(t('mobile.profile.reported', { id: saved.id }));
        }} />}
      </Sheet>
    </div>
  );
}
