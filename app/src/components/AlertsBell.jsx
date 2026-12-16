import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, IconButton, Tip, useEscape, useFocusTrap } from '../ui.jsx';
import { freshCount, readableCount } from '../lib/readAlerts.js';
import AlertsList from './AlertsList.jsx';
import { useT } from '../lib/i18n.jsx';

// 위 막대 맨 오른쪽 종 단추와 알림 판. 어느 화면에서든 눌러 알림을 보고, 누르면 종 아래로 판이 펼쳐져요(오른쪽 끝 맞춤, 너비 400, 창 높이 70% 이내, 안쪽 스크롤).
// 알림을 보는 곳은 이 판 하나예요(따로 여는 알림 목록 화면 없음, r2). 판 안은 알림 목록(AlertsList) 전체를 안쪽 스크롤로 보이고, 줄을 누르면 판이 닫히고 그 자리로 가요.
// count: 처리할 알림 수(알림 목록에 보이는 줄 수, lib/navLists.js alertsCount). 종 위 빨간 배지와 말풍선·읽어 주는 이름에 써요.
export const ALERTS_W = 400;
const ALERTS_GAP = 8;

function Panel({ anchor, alerts, count, onClose }) {
  const { t } = useT();
  const ref = useRef(null);
  const [fresh] = useState(() => anchor.getBoundingClientRect());
  const [unreadOnly, setUnreadOnly] = useState(false);
  const readable = readableCount(alerts); // 읽음으로 표시할 수 있는 줄(스레드·에이전트 새 답변)
  const busy = !!alerts.readingAll;
  const close = (after) => (...args) => { onClose(); return after?.(...args); };
  // 판 안의 줄·바로 가기를 누르면 판을 닫고 그 동작을 해요. 스레드 숨기기는 판을 연 채로 둡니다. 결정 단추는 판에 없어요(U-015, 줄을 누르면 그 자리로).
  // 숫자는 머리 하나(목록 묶음 제목·머리 아래 내역 줄에는 수를 다시 적지 않아요).
  const list = { ...alerts, unreadOnly, onTurn: close(alerts.onTurn), onThread: close(alerts.onThread), onAgent: close(alerts.onAgent), onSvcAsk: close(alerts.onSvcAsk), onSvcExt: alerts.onSvcExt ? close(alerts.onSvcExt) : undefined };
  const shown = unreadOnly ? freshCount(alerts) : count; // 안 읽은 것만 볼 때 머리 숫자는 거른 수
  useEscape(() => { onClose(); anchor.focus?.({ preventScroll: true }); }, true, 1);
  useFocusTrap(ref, false); // 열면 첫 단추로 포커스(마우스로 열어도), Tab 은 판 안에서만 돌고, 닫으면 연 단추로 돌려줘요
  useEffect(() => {
    const outside = (e) => { if (!ref.current.contains(e.target) && !anchor.contains(e.target)) onClose(); };
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('mousedown', outside, true); window.removeEventListener('resize', onClose); };
  }, [anchor, onClose]);
  // 모두 읽음은 머리 ✓✓ 하나, 거르기는 메뉴 없이 아이콘 하나로 '안 읽은 것만' 켜고 끄기(U-016, 2026-12 점검 Mac 알림 003).
  return createPortal(
    <div className="alerts-pop" ref={ref} role="dialog" aria-label={t('alerts.bell.title')} style={{ top: Math.round(fresh.bottom + ALERTS_GAP), right: Math.round(window.innerWidth - fresh.right), width: ALERTS_W }}>
      <div className="alerts-head"><b>{t('alerts.bell.title')}</b>{shown > 0 && <span className="side-label-n">{shown > 99 ? '99+' : shown}</span>}<span className="grow" />
        {/* 끊긴 동안은 흐림 + 말풍선 '연결되면 할 수 있어요.'(U-017) */}
        <IconButton label={t('nav.sort.readAll')} title={alerts.offline && readable ? t('misc.conn.needed') : undefined} disabled={!readable || busy} aria-disabled={(alerts.offline && readable) || undefined} busy={busy} busyLabel={t('alerts.bell.readAllBusy')} onClick={() => { if (!alerts.offline) alerts.onReadAll?.(); }}><Icon.CheckAll size={15} /></IconButton>
        <IconButton label={t('alerts.bell.unreadOnly')} aria-pressed={unreadOnly} active={unreadOnly} onClick={() => setUnreadOnly((v) => !v)}><Icon.Filter size={15} /></IconButton>
      </div>
      <div className="alerts-scroll"><AlertsList {...list} /></div>
    </div>,
    document.body,
  );
}

export default function AlertsBell({ count = 0, alerts = null, onOpen }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const close = useCallback(() => setAnchor(null), []);
  // 배지: 그린 뒤에 생기면 톡 나타나고(.pop), 수가 바뀌면 숫자가 아래에서 올라와요(왼쪽 막대 배지와 같은 움직임).
  const firstBadge = useRef(count);
  const moved = useRef(false);
  if (count !== firstBadge.current) moved.current = true;
  const shown = count > 99 ? '99+' : count;
  // 새 알림이 온 순간(수가 늘 때) 종이 한 번 흔들려요(.bell-swing, 움직임 줄이기면 멈춤). key 를 바꿔 다시 붙여요.
  const last = useRef(count);
  const [swing, setSwing] = useState(0);
  useEffect(() => { if (count > last.current) setSwing((n) => n + 1); last.current = count; }, [count]);
  const named = count > 0 ? t('alerts.bell.titleCount', { n: shown }) : t('alerts.bell.title');
  if (!alerts) return null;
  return (
    <>
      <Tip text={named} className="tb-bell-tip">
        {(id) => (
          <button type="button" className={`tb-bell glass chrome${anchor ? ' open' : ''}`} aria-label={named} aria-describedby={id} aria-haspopup="dialog" aria-expanded={!!anchor}
            onClick={(event) => { const next = anchor ? null : event.currentTarget; setAnchor(next); if (next) onOpen?.(); }}>
            <span key={swing} className={`tb-bell-ic${swing ? ' bell-swing' : ''}`} aria-hidden="true"><Icon.Bell size={18} /></span>
            {count > 0 && <span className={`rail-badge${firstBadge.current ? '' : ' pop'}`} aria-hidden="true"><span key={moved.current ? shown : 'n'} className={`num${moved.current ? ' tick' : ''}`}>{shown}</span></span>}
          </button>
        )}
      </Tip>
      {anchor && <Panel anchor={anchor} alerts={alerts} count={count} onClose={close} />}
    </>
  );
}
