// 로그인 뒤 첫 화면: 아래 탭 5개(홈 · 채널 · DM · 에이전트 · 설정, 2026-12 사용자 결정). 탭 이름만 "DM"이고 화면 안의 글은 "다이렉트 메시지"예요.
// 알림은 탭이 아니라 설정을 뺀 탭들 머리줄 맨 오른쪽의 종 단추(tabParts.jsx NoticeBell)로 열어요(routes.jsx notifications).
// 설정 탭은 설정(나) 첫 화면이고, 줄을 누르면 계정·비밀번호 같은 화면이 한 장씩 쌓입니다.
// 탭 화면 위로 대화·프로필 같은 화면이 한 장씩 쌓이고, 탭 막대는 첫 화면에서만 보입니다(쌓인 화면은 뒤로 가기로 돌아옴).
// 모든 줄은 화면 폭에 맞추고 가로로 밀리지 않습니다.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Aurora, Icon, haptic, useTick } from './parts.jsx';
import Chats from './Chats.jsx';
import Home from './Home.jsx';
import HomeAi from './HomeAi.jsx';
import Settings from './Me.jsx';
import { NoticeBell } from './tabParts.jsx';
import { svcEnabled } from './serviceBots.js';
import { prefersReducedMotion } from './motion.js';

// label·name 은 사전 키예요(그릴 때 t 로 읽음, 언어를 바꾸면 따라 바뀜).
export const TABS = [
  { id: 'home', label: 'nav.lists.home', name: 'nav.lists.home', icon: 'Home', count: 'home' },
  { id: 'channels', label: 'nav.lists.channel', name: 'nav.lists.channel', icon: 'Channels', count: 'channels' },
  { id: 'dms', label: 'mobile.tabs.dm', name: 'nav.lists.dm', icon: 'Dm', count: 'dms' }, // 탭 칸이 좁아 글자만 DM, 읽어 주는 이름은 다이렉트 메시지
  { id: 'ai', label: 'nav.lists.agent', name: 'nav.lists.agent', icon: 'Bot', count: 'approvals' }, // 승인 대기는 빨간 숫자(나를 기다림)
  { id: 'settings', label: 'settings.title', name: 'settings.title', icon: 'Gear' },
];

// 배지(2026-12 글라스 시안, 배지 두 가지): 빨간 숫자 = 나를 부름·내 답 대기(채널의 멘션, 에이전트의 승인 요청), 회색 점 = 새 글만(채널·DM 의 안 읽은 글).
// 홈은 숫자 없이 '내 차례'(승인·판정·질문·보기 요청)가 있을 때만 빨간 점이에요(안 읽은 수는 채널·DM 탭과 홈 카드에 이미 있어 겹치지 않게).
export function tabMark(id, counts = {}) {
  if (id === 'home') return counts.turn ? { kind: 'red-dot' } : null;
  if (id === 'channels') return counts.mentions ? { kind: 'count', n: counts.mentions } : counts.channels ? { kind: 'dot' } : null;
  if (id === 'dms') return counts.dms ? { kind: 'dot' } : null;
  if (id === 'ai') return counts.approvals ? { kind: 'count', n: counts.approvals } : null;
  return null;
}

export function TabBar({ tab, counts, onTab }) {
  const { t } = useT();
  const at = Math.max(0, TABS.findIndex((tb) => tb.id === tab));
  return (
    <nav className="tabbar" aria-label={t('mobile.tabs.bar')} style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))`, '--tab-n': TABS.length, '--tab-i': at }}>
      {/* 고른 탭 뒤 유리 알약 하나가 스프링으로 미끄러지고, 위에서 옅은 빛이 비춰요(움직임 줄이기면 바로 옮김) */}
      <span className="tab-pill" aria-hidden="true"><i /></span>
      {TABS.map((tb) => {
        const n = tb.count ? counts[tb.count] || 0 : 0;
        const on = tab === tb.id;
        const mark = tabMark(tb.id, counts);
        const Glyph = (on && Icon[`${tb.icon}Fill`]) || Icon[tb.icon]; // 고른 탭은 채운 아이콘
        return (
          <button key={tb.id} type="button" className={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} aria-label={n ? t('mobile.tabs.newCount', { name: t(tb.name), n }) : t(tb.name)} onClick={() => { haptic('select'); onTab(tb.id); }}>
            <span className="tab-icon" aria-hidden="true">
              <Glyph size={25} sw={1.7} />
              {mark?.kind === 'count' ? <TabBadge n={mark.n} /> : mark ? <span className={`tab-dot${mark.kind === 'red-dot' ? ' red' : ''}`} /> : null}
            </span>
            <span className="tab-label" aria-hidden="true">{t(tb.label)}</span>
          </button>
        );
      })}
    </nav>
  );
}

export default function Tabs({ c, active }) {
  // 홈을 첫 화면으로 열고, 탭을 바꿔도 홈·채널·DM 목록을 유지해 검색·스크롤 위치를 보존합니다.
  const [tab, setTab] = useState('home');
  // 알림을 눌러 온 탭 바꾸기(MobileApp tabReq, 서비스 봇 알림 → 에이전트 탭)
  useEffect(() => { if (c.tabReq?.tab) setTab(c.tabReq.tab); }, [c.tabReq]);
  // 지금 탭을 다시 누르면(U-114) 맨 위로, 이미 맨 위면 그 탭의 첫 화면으로(찾기 닫기·거르기 풀기, reselect 를 받은 탭이 정함)
  const panes = useRef({});
  const [reselect, setReselect] = useState({ id: '', n: 0 });
  const pickTab = (id) => {
    if (id !== tab) { setTab(id); return; }
    const scroll = panes.current[id]?.querySelector('.scroll');
    if (scroll && scroll.scrollTop > 0) { scroll.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); return; }
    setReselect((r) => ({ id, n: r.n + 1 }));
  };
  const again = (id) => (reselect.id === id ? reselect.n : 0);
  const paneRef = (id) => (el) => { panes.current[id] = el; };
  const list = (id, node) => <div key={id} ref={paneRef(id)} className={`tab-pane${tab === id ? '' : ' tab-pane-hidden'}`} aria-hidden={tab !== id}>{node}</div>;
  const listProps = { c, rooms: c.rooms, loading: c.listState.loading, problem: c.listState.problem, conn: c.conn, problemCode: c.listState.code, onOpen: (id) => c.openRoom(id), onRefresh: c.pullAll };
  const openTask = (r) => c.go('homeAi.chat', { key: r.key, ai: r.ai, name: r.name, cwd: r.cwd });
  return (
    <div className="screen tabs">
      {active && <Aurora />}
      <div className="tab-body">
        {list('home', <Home c={c} active={active && tab === 'home'} reselect={again('home')} onOpenTask={openTask} onTab={setTab} />)}
        {list('channels', <Chats kind="channel" active={active && tab === 'channels'} reselect={again('channels')} {...listProps} />)}
        {list('dms', <Chats kind="dm" active={active && tab === 'dms'} reselect={again('dms')} {...listProps} />)}
        {tab === 'ai' ? <div className="tab-pane" ref={paneRef('ai')}><HomeAi room={c.room} rooms={c.rooms} toast={c.toast} active={active} bell={<NoticeBell c={c} />} onOpen={openTask} segReq={c.tabReq}
          svcOn={svcEnabled(c.user)} onSvcBots={() => c.go('svcBots')} onApprovals={() => c.go('approvals')} onSvcBot={(botId) => c.go('svcBot', { botId })} onMacGuide={() => c.go('settings.mac')} /></div> : null}
        {tab === 'settings' ? <div className="tab-pane" ref={paneRef('settings')}><Settings tab room={c.room} push={c.push} user={c.user} org={c.org} onGo={c.go} toast={c.toast} theme={c.shared?.theme} language={c.shared?.language} onReplaySetup={c.replaySetup} connLost={!!c.conn?.notice} /></div> : null}
      </div>
      <TabBar tab={tab} counts={c.counts} onTab={pickTab} />
    </div>
  );
}

// 탭 숫자: 그린 뒤 바뀔 때만 톡 나타납니다(parts.jsx 의 useTick, ui/motion.css 의 .tick).
function TabBadge({ n }) {
  const tick = useTick(n);
  return <span key={tick ? n : 'n'} className={`tab-badge${tick ? ' tick' : ''}`}>{n > 99 ? '99+' : n}</span>;
}
