import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, IconButton, Menu, MenuItem, Tip, useEscape, useFocusTrap } from '../ui.jsx';
import { freshCount, readableCount } from '../lib/readAlerts.js';
import { waitBreakdown, waitTotalLabel } from '../lib/waitCounts.js';
import AlertsList from './AlertsList.jsx';
import { useT } from '../lib/i18n.jsx';

// 위 막대 맨 오른쪽 종 단추와 알림 판. 어느 화면에서든 눌러 알림을 보고, 누르면 종 아래로 판이 펼쳐져요(오른쪽 끝 맞춤, 너비 400, 창 높이 70% 이내, 안쪽 스크롤).
// 판 안은 둘째 칸의 알림 목록(AlertsList)을 그대로 쓰고, 줄을 누르면 판이 닫히고 그 자리로 가요. 맨 아래 '모두 보기'는 알림 목록 화면(둘째 칸)을 엽니다.
// count: 처리할 알림 수(알림 목록에 보이는 줄 수, lib/navLists.js alertsCount). 종 위 빨간 배지와 말풍선·읽어 주는 이름에 써요.
export const ALERTS_W = 400;
const ALERTS_GAP = 8;

function Panel({ anchor, alerts, count, onClose, onAll }) {
  const { t } = useT();
  const ref = useRef(null);
  const [fresh] = useState(() => anchor.getBoundingClientRect());
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [filterBtn, setFilterBtn] = useState(null); // 거르기 메뉴를 연 단추(Menu 는 body 에 그려요: 판의 바깥 누르기가 메뉴 안 누르기를 바깥으로 보지 않게 아래에서 거름)
  const readable = readableCount(alerts); // 읽음으로 표시할 수 있는 줄(스레드·에이전트 새 답변)
  const busy = !!alerts.readingAll;
  const close = (after) => (...args) => { onClose(); return after?.(...args); };
  // 판 안의 줄·바로 가기를 누르면 판을 닫고 그 동작을 해요. 스레드 숨기기는 판을 연 채로 둡니다. 결정 단추는 판에 없어요(U-015, 줄을 누르면 그 자리로).
  // 머리 아래 '내 차례 N' 줄(waitCounts)이 있으면 목록의 '내 차례' 묶음 제목에는 수를 다시 적지 않아요(같은 이름에 다른 수가 둘 보이지 않게).
  const list = { ...alerts, unreadOnly, turnCount: !(alerts.waits?.total > 0), onTurn: close(alerts.onTurn), onThread: close(alerts.onThread), onAgent: close(alerts.onAgent), onSvcAsk: close(alerts.onSvcAsk), onSvcExt: alerts.onSvcExt ? close(alerts.onSvcExt) : undefined };
  const shown = unreadOnly ? freshCount(alerts) : count; // 안 읽은 것만 볼 때 머리 숫자는 거른 수
  useEscape(() => { onClose(); anchor.focus?.({ preventScroll: true }); }, true, 1);
  useFocusTrap(ref, false); // 열면 첫 단추로 포커스(마우스로 열어도), Tab 은 판 안에서만 돌고, 닫으면 연 단추로 돌려줘요
  useEffect(() => {
    const outside = (e) => { if (!ref.current.contains(e.target) && !anchor.contains(e.target) && !e.target.closest?.('.menu')) onClose(); };
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('mousedown', outside, true); window.removeEventListener('resize', onClose); };
  }, [anchor, onClose]);
  // 모두 읽음은 머리 ✓✓ 하나, 거르기 메뉴(Filter)는 '모두 / 안 읽은 것만' 만(U-016).
  const pick = (only) => () => { setUnreadOnly(only); setFilterBtn(null); };
  return createPortal(
    <div className="alerts-pop" ref={ref} role="dialog" aria-label={t('alerts.bell.title')} style={{ top: Math.round(fresh.bottom + ALERTS_GAP), right: Math.round(window.innerWidth - fresh.right), width: ALERTS_W }}>
      <div className="alerts-head"><b>{t('alerts.bell.title')}</b>{shown > 0 && <span className="side-label-n">{shown > 99 ? '99+' : shown}</span>}<span className="grow" />
        {/* 끊긴 동안은 흐림 + 말풍선 '연결되면 할 수 있어요.'(U-017) */}
        <IconButton label={t('nav.sort.readAll')} title={alerts.offline && readable ? t('misc.conn.needed') : undefined} disabled={!readable || busy} aria-disabled={(alerts.offline && readable) || undefined} busy={busy} busyLabel={t('alerts.bell.readAllBusy')} onClick={() => { if (!alerts.offline) alerts.onReadAll?.(); }}><Icon.CheckAll size={15} /></IconButton>
        <IconButton label={t('alerts.bell.filter')} aria-haspopup="menu" aria-expanded={!!filterBtn} active={!!filterBtn} onClick={(e) => setFilterBtn(filterBtn ? null : e.currentTarget)}><Icon.Filter size={15} /></IconButton>
      </div>
      {/* 내 차례 수와 한 줄 내역(lib/waitCounts.js, U-008): '내 차례 5 · 에이전트 승인 2 · 서비스 봇 확인 1 · 판정 2'. 결정은 줄을 눌러 그 자리에서 해요. */}
      {alerts.waits?.total > 0 && <div className="alerts-turn" role="note"><b>{waitTotalLabel(alerts.waits)}</b><span>{waitBreakdown(alerts.waits)}</span></div>}
      {filterBtn && (
        <Menu anchor={filterBtn} align="right" focusOnOpen onClose={() => setFilterBtn(null)} width={232} label={t('alerts.bell.filter')}>
          <div className="menu-label">{t('alerts.bell.view')}</div>
          <MenuItem icon={<Icon.Bell size={16} />} checked={!unreadOnly} onClick={pick(false)}>{t('alerts.bell.all')}</MenuItem>
          <MenuItem icon={<Icon.Eye size={16} />} checked={unreadOnly} onClick={pick(true)}>{t('alerts.bell.unreadOnly')}</MenuItem>
        </Menu>
      )}
      <div className="alerts-scroll"><AlertsList {...list} /></div>
      <div className="alerts-foot"><button type="button" className="link-btn alerts-all" onClick={() => { onClose(); onAll(); }}>{t('home.board.viewAll')}<Icon.Right size={13} /></button></div>
    </div>,
    document.body,
  );
}

export default function AlertsBell({ count = 0, alerts = null, onOpen, onAll }) {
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
      {anchor && <Panel anchor={anchor} alerts={alerts} count={count} onClose={close} onAll={onAll} />}
    </>
  );
}
