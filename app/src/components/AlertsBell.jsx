import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, IconButton, Tip, useEscape } from '../ui.jsx';
import { listenForMenuDismissal } from '../lib/menuNav.js';
import AlertsList from './AlertsList.jsx';

// 위 막대 맨 오른쪽 종 단추와 알림 판. 어느 화면에서든 눌러 알림을 보고, 누르면 종 아래로 판이 펼쳐져요(오른쪽 끝 맞춤, 너비 400, 창 높이 70% 이내, 안쪽 스크롤).
// 판 안은 둘째 칸의 알림 목록(AlertsList)을 그대로 쓰고, 줄을 누르면 판이 닫히고 그 자리로 가요. 맨 아래 '모두 보기'는 알림 목록 화면(둘째 칸)을 엽니다.
// count: 처리할 알림 수(알림 목록에 보이는 줄 수, lib/navLists.js alertsCount). 종 위 빨간 배지와 말풍선·읽어 주는 이름에 써요.
export const ALERTS_W = 400;
const ALERTS_GAP = 8;

function Panel({ anchor, alerts, count, onClose, onAll }) {
  const ref = useRef(null);
  const [fresh] = useState(() => anchor.getBoundingClientRect());
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [filter, setFilter] = useState(false); // 거르기 메뉴(판 안에 펼침: 판 밖에 그리면 누를 때 판이 바깥 누르기로 닫혀요)
  const readable = (alerts.threads?.items?.length || 0) + (alerts.agents?.length || 0); // 읽음으로 표시할 수 있는 줄(스레드·에이전트 새 답변)
  const close = (after) => (...args) => { onClose(); return after?.(...args); };
  // 판 안의 줄·바로 가기를 누르면 판을 닫고 그 동작을 해요. 서비스 봇 확인 줄의 [무시]·[이번만 실행]·[늘 허용]과 스레드 숨기기는 판을 연 채로 둡니다.
  const list = { ...alerts, unreadOnly, onTurn: close(alerts.onTurn), onThread: close(alerts.onThread), onAgent: close(alerts.onAgent), onSvcAsk: close(alerts.onSvcAsk), onBookmarks: alerts.onBookmarks ? close(alerts.onBookmarks) : undefined };
  useEscape(() => { onClose(); anchor.focus?.({ preventScroll: true }); }, true, 1);
  useLayoutEffect(() => {
    const el = ref.current;
    const stop = listenForMenuDismissal(el, anchor, onClose);
    window.addEventListener('resize', onClose);
    // 키보드로 열었으면 첫 줄로 포커스를 옮겨요(판은 body 끝에 그려져 Tab 으로는 종 다음에 닿지 않음).
    if (document.documentElement.dataset.input === 'key') el.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => { stop(); window.removeEventListener('resize', onClose); };
  }, [anchor, onClose]);
  return createPortal(
    <div className="menu alerts-pop" ref={ref} role="dialog" aria-label="알림" style={{ top: Math.round(fresh.bottom + ALERTS_GAP), right: Math.round(window.innerWidth - fresh.right), width: ALERTS_W }}>
      <div className="alerts-head"><b>알림</b>{count > 0 && <span className="side-label-n">{count > 99 ? '99+' : count}</span>}<span className="grow" />
        <IconButton label="모두 읽음으로 표시" disabled={!readable} onClick={() => alerts.onReadAll?.()}><Icon.CheckAll size={15} /></IconButton>
        <IconButton label="거르기" aria-haspopup="menu" aria-expanded={filter} active={filter} onClick={() => setFilter(!filter)}><Icon.Sort size={15} /></IconButton>
      </div>
      {filter && (
        <div className="alerts-filter" role="menu" aria-label="거르기">
          <div className="menu-label">보기</div>
          <button type="button" role="menuitemcheckbox" aria-checked={!unreadOnly} className="menu-item" onClick={() => { setUnreadOnly(false); setFilter(false); }}><span className="mi-icon"><Icon.Bell size={16} /></span><span className="mi-label">모두</span>{!unreadOnly && <Icon.Check size={14} className="mi-check" />}</button>
          <button type="button" role="menuitemcheckbox" aria-checked={unreadOnly} className="menu-item" onClick={() => { setUnreadOnly(true); setFilter(false); }}><span className="mi-icon"><Icon.CheckAll size={16} /></span><span className="mi-label">안 읽은 것만</span>{unreadOnly && <Icon.Check size={14} className="mi-check" />}</button>
          <hr />
          <button type="button" role="menuitem" className="menu-item" disabled={!readable} onClick={() => { setFilter(false); alerts.onReadAll?.(); }}><span className="mi-icon"><Icon.CheckAll size={16} /></span><span className="mi-label">모두 읽음으로 표시</span></button>
        </div>
      )}
      <div className="alerts-scroll"><AlertsList {...list} /></div>
      <div className="alerts-foot"><button type="button" className="link-btn alerts-all" onClick={() => { onClose(); onAll(); }}>모두 보기<Icon.Right size={13} /></button></div>
    </div>,
    document.body,
  );
}

export default function AlertsBell({ count = 0, alerts = null, onOpen, onAll }) {
  const [anchor, setAnchor] = useState(null);
  const close = useCallback(() => setAnchor(null), []);
  // 배지: 그린 뒤에 생기면 톡 나타나고(.pop), 수가 바뀌면 숫자가 아래에서 올라와요(왼쪽 막대 배지와 같은 움직임).
  const firstBadge = useRef(count);
  const moved = useRef(false);
  if (count !== firstBadge.current) moved.current = true;
  const shown = count > 99 ? '99+' : count;
  const named = count > 0 ? `알림 · 처리할 알림 ${shown}` : '알림';
  if (!alerts) return null;
  return (
    <>
      <Tip text={named} className="tb-bell-tip">
        {(id) => (
          <button type="button" className={`tb-bell glass chrome${anchor ? ' open' : ''}`} aria-label={named} aria-describedby={id} aria-haspopup="dialog" aria-expanded={!!anchor}
            onClick={(event) => { const next = anchor ? null : event.currentTarget; setAnchor(next); if (next) onOpen?.(); }}>
            <Icon.Bell size={18} />
            {count > 0 && <span className={`rail-badge${firstBadge.current ? '' : ' pop'}`} aria-hidden="true"><span key={moved.current ? shown : 'n'} className={`num${moved.current ? ' tick' : ''}`}>{shown}</span></span>}
          </button>
        )}
      </Tip>
      {anchor && <Panel anchor={anchor} alerts={alerts} count={count} onClose={close} onAll={onAll} />}
    </>
  );
}
