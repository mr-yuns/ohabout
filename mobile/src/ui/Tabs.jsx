// 로그인 뒤 첫 화면: 아래 탭 5개(홈 · 채널 · DM · 에이전트 · 설정, 2026-12 사용자 결정). 탭 이름만 "DM"이고 화면 안의 글은 "다이렉트 메시지"예요.
// 알림은 탭이 아니라 설정을 뺀 탭들 머리줄 맨 오른쪽의 종 단추(tabParts.jsx NoticeBell)로 열어요(routes.jsx notifications).
// 설정 탭은 설정(나) 첫 화면이고, 줄을 누르면 계정·비밀번호 같은 화면이 한 장씩 쌓입니다.
// 탭 화면 위로 대화·프로필 같은 화면이 한 장씩 쌓이고, 탭 막대는 첫 화면에서만 보입니다(쌓인 화면은 뒤로 가기로 돌아옴).
// 모든 줄은 화면 폭에 맞추고 가로로 밀리지 않습니다.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Icon, haptic, useTick } from './parts.jsx';
import Chats from './Chats.jsx';
import Home from './Home.jsx';
import HomeAi from './HomeAi.jsx';
import Settings from './Me.jsx';
import { NoticeBell } from './tabParts.jsx';
import { svcEnabled } from './serviceBots.js';

// label·name 은 사전 키예요(그릴 때 t 로 읽음, 언어를 바꾸면 따라 바뀜).
export const TABS = [
  { id: 'home', label: 'nav.lists.home', name: 'nav.lists.home', icon: 'Home', count: 'home' },
  { id: 'channels', label: 'nav.lists.channel', name: 'nav.lists.channel', icon: 'Channels', count: 'channels' },
  { id: 'dms', label: 'mobile.tabs.dm', name: 'nav.lists.dm', icon: 'Dm', count: 'dms' }, // 탭 칸이 좁아 글자만 DM, 읽어 주는 이름은 다이렉트 메시지
  { id: 'ai', label: 'nav.lists.agent', name: 'nav.lists.agent', icon: 'Bot', count: 'approvals', tone: 'turn' }, // 승인 대기는 '내 차례' 색(원칙 2장)
  { id: 'settings', label: 'settings.title', name: 'settings.title', icon: 'Gear' },
];

export function TabBar({ tab, counts, onTab }) {
  const { t } = useT();
  return (
    <nav className="tabbar" aria-label={t('mobile.tabs.bar')} style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))` }}>
      {TABS.map((tb) => {
        const n = tb.count ? counts[tb.count] || 0 : 0;
        const on = tab === tb.id;
        const Glyph = (on && Icon[`${tb.icon}Fill`]) || Icon[tb.icon]; // 고른 탭은 채운 아이콘
        return (
          <button key={tb.id} type="button" className={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} aria-label={n ? t('mobile.tabs.newCount', { name: t(tb.name), n }) : t(tb.name)} onClick={() => { haptic('select'); onTab(tb.id); }}>
            <span className="tab-icon" aria-hidden="true">
              <Glyph size={25} sw={1.7} />
              {n ? <TabBadge n={n} tone={tb.tone} /> : null}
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
  const list = (id, node) => <div key={id} className={`tab-pane${tab === id ? '' : ' tab-pane-hidden'}`} aria-hidden={tab !== id}>{node}</div>;
  const listProps = { c, rooms: c.rooms, loading: c.listState.loading, problem: c.listState.problem, conn: c.conn, problemCode: c.listState.code, onOpen: (id) => c.openRoom(id), onRefresh: c.refreshAll };
  const openTask = (r) => c.go('homeAi.chat', { key: r.key, ai: r.ai, name: r.name, cwd: r.cwd });
  return (
    <div className="screen tabs">
      <div className="tab-body">
        {list('home', <Home c={c} active={active && tab === 'home'} onOpenTask={openTask} onTab={setTab} />)}
        {list('channels', <Chats kind="channel" active={active && tab === 'channels'} {...listProps} />)}
        {list('dms', <Chats kind="dm" active={active && tab === 'dms'} {...listProps} />)}
        {tab === 'ai' ? <div className="tab-pane"><HomeAi room={c.room} rooms={c.rooms} toast={c.toast} active={active} bell={<NoticeBell c={c} />} onOpen={openTask} segReq={c.tabReq}
          svcOn={svcEnabled(c.user)} onSvcBots={() => c.go('svcBots')} onApprovals={() => c.go('approvals')} onSvcBot={(botId) => c.go('svcBot', { botId })} /></div> : null}
        {tab === 'settings' ? <div className="tab-pane"><Settings tab room={c.room} push={c.push} user={c.user} org={c.org} onGo={c.go} toast={c.toast} theme={c.shared?.theme} language={c.shared?.language} onReplaySetup={c.replaySetup} /></div> : null}
      </div>
      <TabBar tab={tab} counts={c.counts} onTab={setTab} />
    </div>
  );
}

// 탭 숫자: 그린 뒤 바뀔 때만 톡 나타납니다(parts.jsx 의 useTick, ui/motion.css 의 .tick).
function TabBadge({ n, tone }) {
  const tick = useTick(n);
  return <span key={tick ? n : 'n'} className={`tab-badge${tone ? ` ${tone}` : ''}${tick ? ' tick' : ''}`}>{n > 99 ? '99+' : n}</span>;
}
