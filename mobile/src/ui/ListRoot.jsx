// 로그인 뒤 첫 화면: 아래 탭 셋(채팅·에이전트·설정), 채팅은 채널|DM·에이전트는 에이전트|서비스 봇으로 위에서 나눠요. 고르면 대화가 위에 쌓여요.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import Chats from './Chats.jsx';
import HomeAi from './HomeAi.jsx';
import { SpaceSwitcher, StartCard, useStartDone } from './Home.jsx';
import { START_COUNT } from '@app/lib/startList.js';
import { OnlineLine } from './OnlinePeople.jsx';
import { HeadMenu, TabUsage } from './TabUsage.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { svcOn } from './SvcBots.jsx';
import { svcAsks, taskAsks, taskPlace, waitingTotal } from './aiState.js';
import { mayCreateSpace, showSwitcher } from './workspace.js';
import { Icon, IconButton, SlideGroup, haptic } from './parts.jsx';
import { SlimContext } from './slimRow.jsx';
import { TabBar } from './Tabs.jsx';
import './settingsCss.js';
import './home.css';
import './sidePanel.css';

// 설정(Me.jsx)은 눌러야 열려서 따로 받아요. 받는 동안에도 제목은 머리에 그대로 있어요
const Settings = lazyScreen(() => import('./Me.jsx'), { where: 'settings', fallback: <div className="screen tab-screen settings-tab" aria-busy="true" /> });

const TAB_OF = { channel: 'chat', dm: 'chat', ai: 'ai', svc: 'ai', settings: 'settings' };
const PART_OF = { home: '', chat: '', channels: 'channel', dms: 'dm', ai: 'ai', settings: 'settings' }; // showTab 의 이름 → 보일 쪽('' = 채팅에서 보던 쪽)

function PartPick({ tab, part, onPart, counts, bots, waits }) {
  const { t } = useT();
  const parts = tab === 'chat' ? [
    { id: 'channel', name: t('nav.lists.channel'), n: counts?.mentions || 0, dot: !!counts?.channels, count: 'mobile.tabs.mentionCount' },
    { id: 'dm', text: t('mobile.tabs.dm'), name: t('nav.lists.dm'), n: 0, dot: !!counts?.dms },
  ] : tab === 'ai' && bots ? [
    { id: 'ai', name: t('nav.lists.agent'), n: waits.ai, count: 'mobile.tabs.taskCount' },
    { id: 'svc', name: t('nav.lists.svcbot'), n: waits.svc, count: 'mobile.tabs.taskCount' },
  ] : [];
  if (!parts.length) return null;
  return (
    <SlideGroup key={tab} className="side-parts" role="radiogroup" aria-label={t('mobile.side.title')}>
      {parts.map(({ id, text, name, n, dot, count }) => {
        const on = part === id; // 보는 쪽의 표시는 줄에 있어요
        return (
          <button key={id} type="button" role="radio" aria-checked={on} className={`side-part${on ? ' on' : ''}`} aria-label={on ? name : n ? t(count, { name, n }) : dot ? t('mobile.tabs.newDot', { name }) : name}
            onClick={() => { if (!on) { haptic('select'); onPart(id); } }}>
            <span>{text || name}</span>{on ? null : n ? <i className="side-dot need" /> : dot ? <i className="side-dot" /> : null}
          </button>
        );
      })}
    </SlideGroup>
  );
}

export default function ListRoot({ c, active = true }) {
  const { t } = useT();
  const [picked, setPart] = useState('channel');
  const [newAsk, setNewAsk] = useState(0);
  const body = useRef(null);
  const bots = svcOn(c.room);
  const part = picked === 'svc' && !bots ? 'ai' : picked; // 보는 중에 서비스 봇이 꺼지면 에이전트로
  const tab = TAB_OF[part];
  const kept = useRef({ chat: 'channel', ai: 'ai', settings: 'settings' }); // 탭마다 보던 쪽
  kept.current[tab] = part;
  useEffect(() => {
    const p = PART_OF[c.tabReq?.tab];
    if (p != null) setPart(p || kept.current.chat);
  }, [c.tabReq]);
  // 지금 탭을 다시 누르면 맨 위로, 이미 맨 위면 첫 모습으로(거르기 풀기·설정 찾기 닫기)
  const [again, setAgain] = useState({ part: '', n: 0 });
  const reselect = (id) => (again.part === id ? again.n : 0);
  const peoplePull = useRef(null);
  const pickTab = (id) => {
    if (id !== tab) { setPart(kept.current[id]); return; }
    const box = body.current?.querySelector('.tab-pane:not(.tab-pane-hidden) .scroll');
    if (box?.scrollTop > 0) box.scrollTo({ top: 0, behavior: scrollBehavior() });
    else setAgain((a) => ({ part, n: a.n + 1 }));
  };
  const opened = useRef(new Set());
  opened.current.add(part);
  const list = { c, rooms: c.rooms, loading: c.listState.loading, problem: c.listState.problem, conn: c.conn, problemCode: c.listState.code, onOpen: (id, at) => c.openRoom(id, at), onRefresh: c.pullAll };
  const make = { channel: [t('nav.newChannel'), () => c.go('groupPick')], dm: [t('mobile.side.newDm'), () => c.go('dmPick')], ai: [t('solo.newTask'), () => setNewAsk((n) => n + 1)] }[part]; // 서비스 봇은 Mac 에서 만들어요
  const pane = (id, node) => (opened.current.has(id) ? <div key={id} className={`tab-pane${part === id ? '' : ' tab-pane-hidden'}`} aria-hidden={part !== id}>{node}</div> : null);
  const threads = (c.alertThreads || []).filter((x) => x.unread > 0).length;
  const spaced = (showSwitcher(c.spaces) || mayCreateSpace(c)) && !!(c.space || c.spaceNote);
  const asked = (c.turn?.list?.decisions?.length || 0) + (c.turn?.list?.questions?.length || 0);
  // 처음 쓰는 사람: 대화가 거의 없고 시작 목록에 남은 일이 있을 때만 채널 목록 위에
  const startDone = useStartDone(c, (c.alertTasks || []).some((r) => !r.fresh));
  const starting = !c.listState.loading && !c.listState.problem && c.rooms.filter((r) => r.joined && !r.archived).length < 3 && startDone.length < START_COUNT;
  const asks = useContext(ApprovalContext)?.list || [];
  const waits = { ai: waitingTotal(taskAsks(asks)), svc: svcAsks(asks).length };
  // 가끔 여는 것은 머리의 ⋯ 에
  const menu = [
    { id: 'asked', icon: 'Question', label: 'home.board.cardAsk', n: asked || undefined, run: () => c.go('questions') },
    { id: 'threads', icon: 'Reply', label: 'chat.threads.title', n: threads || undefined, run: () => c.go('threads') },
    { id: 'bookmarks', icon: 'Bookmark', label: 'chat.bookmarks.title', run: () => c.go('bookmarks') },
    c.user?.features?.memos === true ? { id: 'memos', icon: 'Edit', label: 'home.memo.title', run: () => c.go('memos') } : null,
    { id: 'done', icon: 'Check', label: 'home.board.cardDone', run: () => c.go('homeDone') },
    { id: 'browse', icon: 'Globe', label: 'nav.browseChannels', run: () => c.go('browseChannels') },
  ];
  return (
    <SlimContext.Provider value>
      <div className="screen list-root">
        <header className="side-head">
          <div className="side-space">{tab === 'chat' && spaced ? <SpaceSwitcher c={c} /> : <h1>{t(tab === 'chat' ? 'mobile.tabs.chat' : tab === 'ai' ? 'nav.lists.agent' : 'settings.title')}</h1>}</div>
          {tab === 'settings' ? null : (
            <div className="glass-key side-keys">
              <TabUsage room={c.room} active={active} />
              <IconButton icon="Bell" size={22} label={t('nav.lists.alerts')} badge={c.counts?.activity || 0} onClick={() => c.go('notifications')} />
              <HeadMenu title={t('mobile.side.more')} dot={asked + threads > 0} items={menu} />
            </div>
          )}
        </header>
        <PartPick tab={tab} part={part} counts={c.counts} onPart={setPart} bots={bots} waits={waits} />
        <div ref={body} className="tab-body">
          {pane('channel', <Chats kind="channel" active={active && part === 'channel'} reselect={reselect('channel')} lead={starting ? <div className="home-screen side-start"><StartCard c={c} done={startDone} onNewTask={() => { setPart('ai'); setNewAsk((n) => n + 1); }} /></div> : null} {...list} />)}
          {pane('dm', <Chats kind="dm" active={active && part === 'dm'} reselect={reselect('dm')} lead={<OnlineLine c={c} active={active && part === 'dm'} pullRef={peoplePull} />} {...list} onRefresh={async () => { peoplePull.current?.(); await list.onRefresh(); }} />)}
          {['ai', 'svc'].map((id) => pane(id, <HomeAi part={id === 'ai' ? 'task' : 'svc'} lost={!!c.conn?.notice} room={c.room} toast={c.toast} active={active && part === id} newAsk={id === 'ai' ? newAsk : 0} onOpen={(r) => c.go(...taskPlace(r))} onApprovals={() => c.go('approvals', { tab: 'ai' })} onSvcBot={(b) => c.go('svcBot.chat', { botId: b.id, name: b.name })} onMacGuide={() => c.go('settings.mac')} />))}
          {pane('settings', <Settings tab active={active && tab === 'settings'} reselect={reselect('settings')} room={c.room} push={c.push} user={c.user} org={c.org} onGo={c.go} toast={c.toast} theme={c.shared?.theme} language={c.shared?.language} onReplaySetup={c.replaySetup} connLost={!!c.conn?.notice} />)}
        </div>
        {make ? <button type="button" className="side-new" onClick={() => { haptic('tap'); make[1](); }}><Icon.Plus size={20} />{make[0]}</button> : null}
        <div className="side-dock">
          <button type="button" className="side-find" aria-label={t('nav.topBar.search')} onClick={() => { haptic('tap'); c.go('search'); }}><Icon.Search size={23} /></button>
          <TabBar tab={tab} counts={c.counts} onTab={pickTab} />
        </div>
      </div>
    </SlimContext.Provider>
  );
}
