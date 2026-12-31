// 왼쪽 목록: 첫 화면의 ☰ 를 누르거나 왼쪽 가장자리에서 끌면, 보던 화면이 오른쪽으로 밀리며 나와요(2026-12-30 확정).
// 워크스페이스 바꾸기 · 달력·메모·채널 둘러보기·도구 · 채널·다이렉트 메시지·에이전트·서비스 봇마다 최근 몇 줄 · 설정·검색·새로 만들기(소유자 결정 2026-12-30).
import React, { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { useMacs } from './AiParts.jsx';
import { SpaceSwitcher } from './Home.jsx';
import { swipeCover, releaseSpeed } from './Nav.jsx';
import { SheetItems } from './RowActions.jsx';
import { svcOn, useSvcList } from './SvcBots.jsx';
import { sideRecents } from './sideRecents.js';
import { svcAsks, taskPlace } from './aiState.js';
import { mayCreateSpace, roomsInSpace, showSwitcher } from './workspace.js';
import { CountBadge, Icon, IconButton, NewDot, Sheet, dropPress, haptic } from './parts.jsx';
import { softFocus } from './softFocus.js';
import './sidePanel.css';

const EDGE = 24; // 끌기를 시작할 수 있는 왼쪽 가장자리 폭(px), 뒤로 끌기(Nav.jsx)와 같음
const KIND_NAME = { channel: 'nav.lists.channel', dm: 'nav.lists.dm', ai: 'nav.lists.agent', svc: 'nav.lists.svcbot' };

function SideMenu({ c, open, close }) {
  const { t } = useT();
  const [writing, setWriting] = useState(false);
  const id = useId();
  useEffect(() => { if (!open) setWriting(false); }, [open]); // 알림을 눌러 다른 화면이 열리면 시트도 함께 닫아요
  const { room } = c;
  const { mac, off, gen } = useMacs(room.remote);
  const bots = svcOn(room);
  const svc = useSvcList({ room, mac, offline: !mac || off, gen, active: open && bots });
  const asks = useContext(ApprovalContext)?.list || [];
  const devices = c.counts?.devices || 0; // 새 기기 로그인 요청: 설정 톱니의 숫자와 ☰ 의 점
  const groups = useMemo(
    () => sideRecents({ rooms: roomsInSpace(c.rooms, c.space), tasks: c.alertTasks, bots: bots ? svc.bots : [] }),
    [c.rooms, c.space, c.alertTasks, svc.bots, bots],
  );
  // 누르면 그 화면을 뒤에서 바로 바꿔 두고 목록을 닫아요
  const leave = (fn) => () => { haptic('tap'); fn(); close(); };
  const memos = c.user?.features?.memos === true;
  const menu = [
    memos ? { id: 'calendar', icon: 'Calendar', label: 'home.cal.title' } : null,
    memos ? { id: 'memos', icon: 'Edit', label: 'mobile.side.memos' } : null,
    { id: 'browseChannels', icon: 'Globe', label: 'nav.browseChannels' },
    { id: 'tools', icon: 'Puzzle', label: 'nav.lists.tools' },
  ].filter(Boolean);
  const openRecent = (x) => {
    if (x.kind === 'ai') c.openAt('ai', ...taskPlace(x.row));
    else if (x.kind === 'svc') c.openAt('svc', 'svcBot.chat', { botId: x.row.id, name: x.row.name });
    else c.openRoom(x.row.id, { fresh: true, swap: true });
  };
  const write = {
    task: c.newTask,
    channel: () => c.go('groupPick'),
    dm: () => c.go('dmPick'),
  };
  const spaced = (showSwitcher(c.spaces) || mayCreateSpace(c)) && !!(c.space || c.spaceNote);
  return (
    <>
      <div className="menu-top">{spaced ? <SpaceSwitcher c={c} /> : <h1>Oh! About</h1>}</div>
      <div className="menu-scroll">
        <ul className="menu-list">
          {menu.map((x) => {
            const Glyph = Icon[x.icon];
            return <li key={x.id}><button type="button" className="menu-row" onClick={leave(() => c.go(x.id))}><Glyph size={21} /><span>{t(x.label)}</span></button></li>;
          })}
        </ul>
        {groups.map((g) => (
          <section key={g.kind} aria-labelledby={`${id}${g.kind}`}>
            <h2 id={`${id}${g.kind}`}>{t(KIND_NAME[g.kind])}</h2>
            <ul className="menu-list">
              {g.rows.map((x) => {
                const name = x.name || t(x.kind === 'svc' ? 'mobile.svc.botFallback' : 'solo.unnamedTask');
                const n = x.n || (x.kind === 'svc' ? svcAsks(asks, x.row.id).length : 0);
                return (
                  <li key={x.key}><button type="button" className={`menu-row recent${x.fresh ? ' unread' : ''}`} aria-label={[name, n ? t('mobile.parts.count', { n }) : x.fresh ? t('alerts.list.newDot') : ''].filter(Boolean).join(', ')} onClick={leave(() => openRecent(x))}>
                    <span>{name}</span>{n ? <CountBadge n={n} max={99} className={x.muted ? 'quiet' : 'at'} /> : x.fresh ? <NewDot className={x.muted ? 'quiet' : ''} /> : null}
                  </button></li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <div className="menu-foot">
        <IconButton icon="Gear" size={22} label={t('settings.title')} badge={devices} onClick={() => { c.go('settings'); close(); }} />
        <button type="button" className="menu-find" onClick={leave(() => c.go('search'))}><Icon.Search size={19} /><span>{t('nav.topBar.search')}</span></button>
        <IconButton icon="Compose" size={21} label={t('mobile.side.write')} className="menu-write" onClick={() => setWriting(true)} />
      </div>
      <Sheet open={writing} onClose={() => setWriting(false)} title={t('mobile.side.write')}>
        <SheetItems items={[
          { id: 'task', icon: 'Bot', label: 'solo.newTask' },
          { id: 'channel', icon: 'Channels', label: 'nav.newChannel' },
          { id: 'dm', icon: 'Dm', label: 'mobile.side.newDm' },
        ]} onPick={(id) => { setWriting(false); write[id](); close(); }} />
      </Sheet>
    </>
  );
}

/**
 * 앱의 화면 전체(children: 화면 쌓기와 아래 탭)를 담아, 왼쪽 목록이 열리면 옆으로 비켜요.
 * root: 지금 목록 화면인지(대화에서는 왼쪽 끌기가 뒤로 가기). covered: 처음 설정 같은 화면이 앱을 덮음
 */
export default function SideShell({ c, open, setOpen, root, covered = false, children }) {
  const { t } = useT();
  const shell = useRef(null);
  const box = useRef(null);
  const drag = useRef(null);
  const [seen, setSeen] = useState(false); // 처음 열 때부터 그려요
  useEffect(() => { if (open) setSeen(true); }, [open]);
  const menuShown = open || seen;
  const close = () => setOpen(false);

  // 손가락이 옮기던 인라인 자리는 새 상태가 그려진 뒤에 지워요(그 자리에서 이어 움직임)
  useLayoutEffect(() => { shell.current.style.transform = ''; shell.current.style.transition = ''; drag.current = null; }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('body > .sheet-back')) { e.preventDefault(); e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, setOpen]);
  const was = useRef(open);
  useEffect(() => { // 화면 읽기의 초점: 열면 목록으로, 닫으면 ☰ 로
    if (was.current === open) return;
    was.current = open;
    const to = open ? box.current.querySelector('.side-menu button') : root && shell.current.querySelector('.layer.top .side-open button');
    softFocus(to);
  }, [open, root]);

  const onTouchStart = (e) => {
    drag.current = null;
    if (e.touches.length !== 1 || covered) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!box.current.contains(e.target)) return; // 시트는 body 에 그려도 이벤트가 여기로 올라와요
    if (!open && (!root || x > EDGE || swipeCover(e.target, shell.current) !== null)) return;
    drag.current = { x, y, on: false, samples: [], w: box.current.querySelector(':scope > .side-menu').clientWidth };
  };
  const onTouchMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.touches[0].clientX - d.x, dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) { drag.current = null; return; }
      if (open ? dx > -8 : dx < 8) return;
      d.on = true;
      dropPress(); // 끌기를 막아 줄의 길게 누르기가 손을 뗀 줄 모르게 되니 여기서 거둬요
      setSeen(true);
      document.activeElement?.blur?.();
      shell.current.style.transition = 'none';
    }
    e.stopPropagation(); // 줄 밀기로 이어지지 않게
    d.at = Math.min(d.w, Math.max(0, (open ? d.w : 0) + dx));
    d.samples.push({ t: e.timeStamp || performance.now(), x: dx });
    if (d.samples.length > 8) d.samples.shift();
    shell.current.style.transform = `translateX(${d.at}px)`;
  };
  const onTouchEnd = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.on) return;
    e.stopPropagation();
    const speed = releaseSpeed(d.samples);
    const go = e.type === 'touchcancel' ? open : speed > 0.4 ? true : speed < -0.4 ? false : d.at > d.w / 2;
    shell.current.style.transition = '';
    if (go === open) { shell.current.style.transform = ''; return; }
    haptic('select');
    setOpen(go);
  };
  return (
    <div ref={box} className={`side-root${open ? ' open' : ''}`} inert={covered || undefined} onTouchStartCapture={onTouchStart} onTouchMoveCapture={onTouchMove} onTouchEndCapture={onTouchEnd} onTouchCancelCapture={onTouchEnd}>
      <aside className="side-menu" inert={!open || undefined} aria-label={t('mobile.side.title')}>{menuShown ? <SideMenu c={c} open={open} close={close} /> : null}</aside>
      <div ref={shell} className="side-shell" inert={open || undefined}>{children}</div>
      {open ? <button type="button" className="side-cover" aria-label={t('mobile.side.close')} onClick={() => { haptic('tap'); close(); }} /> : null}
    </div>
  );
}
