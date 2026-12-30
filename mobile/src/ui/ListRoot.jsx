// 로그인 뒤 첫 화면: 채널 · DM · 에이전트 · 서비스 봇 목록 넷. 아래 탭(Tabs.jsx)이 어느 것을 볼지 정하고(c.tab), 고르면 대화가 위에 쌓여요.
// 머리에는 왼쪽 목록을 여는 단추와 잔여량, 채널·DM 에는 접속자 수(알림 종은 없음, 소유자 결정 2026-12-30), 그 아래 큰 제목(목록을 올리면 함께 올라가고 머리 가운데에 작게 남아요).
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import Chats from './Chats.jsx';
import HomeAi from './HomeAi.jsx';
import { StartCard, useStartDone } from './Home.jsx';
import { START_COUNT } from '@app/lib/startList.js';
import { OnlineKey, OnlineLine, OnlineProvider } from './OnlinePeople.jsx';
import { TabUsage } from './TabUsage.jsx';
import { svcOn } from './SvcBots.jsx';
import { taskPlace } from './aiState.js';
import { IconButton, LayerShown } from './parts.jsx';
import { SlimContext } from './slimRow.jsx';
import './settingsCss.js';
import './home.css';
import './sidePanel.css';

const TITLE = { channel: 'nav.lists.channel', dm: 'nav.lists.dm', ai: 'nav.lists.agent', svc: 'nav.lists.svcbot' };

export default function ListRoot({ c, active = true }) {
  const { t } = useT();
  const asked = useRef(c.taskAsk || 0); // 이 화면이 생기기 전에 부른 것은 세지 않아요
  const body = useRef(null);
  const title = useRef(null);
  const mini = useRef(null);
  const head = useRef(null);
  const part = c.tab === 'svc' && !svcOn(c.room) ? 'ai' : c.tab; // 보는 중에 서비스 봇이 꺼지면 에이전트로
  // 큰 제목은 목록과 함께 움직여요(당겨서 새로 고칠 때도). 목록이 저마다 굴러가서, 보이는 목록의 자리를 따라가요
  const follow = () => {
    const top = body.current?.querySelector('.tab-pane:not(.tab-pane-hidden) .scroll')?.scrollTop || 0;
    const h = title.current.offsetHeight || 52; // 이만큼 올라가면 머리의 작은 제목이 다 보여요
    const up = Math.min(1, Math.max(0, (top - 20) / (h - 20)));
    title.current.style.transform = top ? `translateY(${-Math.min(top, h + 40)}px)` : '';
    title.current.style.opacity = up ? String(1 - up) : '';
    mini.current.style.opacity = String(up);
    head.current.style.setProperty('--under', String(Math.min(1, Math.max(0, top / 24))));
  };
  useLayoutEffect(follow, [part, active]);
  // 보는 탭을 다시 누르면 맨 위로, 이미 맨 위면 첫 모습으로(거르기 풀기)
  const [again, setAgain] = useState({ part: '', n: 0 });
  const reselect = (id) => (again.part === id ? again.n : 0);
  const pressed = useRef(c.reselect);
  useEffect(() => {
    if (pressed.current === c.reselect) return;
    pressed.current = c.reselect;
    const box = body.current?.querySelector('.tab-pane:not(.tab-pane-hidden) .scroll');
    if (box?.scrollTop > 0) box.scrollTo({ top: 0, behavior: scrollBehavior() });
    else setAgain((a) => ({ part, n: a.n + 1 }));
  }, [c.reselect]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = part === 'channel' || part === 'dm';
  const peoplePull = useRef(null);
  const opened = useRef(new Set());
  opened.current.add(part);
  const list = { c, rooms: c.rooms, loading: c.listState.loading, problem: c.listState.problem, conn: c.conn, problemCode: c.listState.code, onOpen: (id, at) => c.openRoom(id, at), onRefresh: async () => { peoplePull.current?.(); await c.pullAll(); } };
  const make = { channel: ['nav.newChannel', 'groupPick'], dm: ['mobile.side.newDm', 'dmPick'] }[part]; // 작업은 아래 입력창에서, 서비스 봇은 Mac 에서 만들어요
  const here = useContext(LayerShown); // 목록에서 연 시트는 그 목록이 보일 때만
  const pane = (id, node) => (opened.current.has(id) ? <div key={id} className={`tab-pane${part === id ? '' : ' tab-pane-hidden'}`} aria-hidden={part !== id}><LayerShown.Provider value={here && part === id}>{node}</LayerShown.Provider></div> : null);
  // 처음 쓰는 사람: 대화가 거의 없고 시작 목록에 남은 일이 있을 때만 채널 목록 위에
  const startDone = useStartDone(c, (c.alertTasks || []).some((r) => !r.fresh));
  const starting = !c.listState.loading && !c.listState.problem && c.rooms.filter((r) => r.joined && !r.archived).length < 3 && startDone.length < START_COUNT;
  return (
    <SlimContext.Provider value>
      <OnlineProvider c={c} active={active && people} pullRef={peoplePull}>
        <div className={`screen list-root of-${part}`}>
          <header ref={head} className="side-head">
            <div className="glass-key side-open"><IconButton icon="Lines" size={24} label={t('mobile.side.open')} dot={(c.counts?.devices || 0) > 0} onClick={c.openSide} /></div>
            <span ref={mini} className="side-mini" aria-hidden="true" style={{ opacity: 0 }}>{t(TITLE[part])}</span>
            <div className="glass-key side-keys">
              {people ? <OnlineKey /> : null}
              <TabUsage room={c.room} active={active} />
            </div>
          </header>
          <div ref={title} className="side-title"><h1>{t(TITLE[part])}</h1>{make ? <IconButton icon="Plus" size={24} label={t(make[0])} onClick={() => c.go(make[1])} /> : null}</div>
          <div ref={body} className="tab-body" onScrollCapture={follow}>
            {pane('channel', <Chats kind="channel" active={active && part === 'channel'} reselect={reselect('channel')} lead={starting ? <div className="home-screen side-start"><StartCard c={c} done={startDone} onNewTask={c.newTask} /></div> : null} {...list} />)}
            {pane('dm', <Chats kind="dm" active={active && part === 'dm'} reselect={reselect('dm')} lead={<OnlineLine c={c} />} {...list} />)}
            {['ai', 'svc'].map((id) => pane(id, <HomeAi part={id === 'ai' ? 'task' : 'svc'} lost={!!c.conn?.notice} room={c.room} toast={c.toast} active={active && part === id} newAsk={id === 'ai' ? (c.taskAsk || 0) - asked.current : 0} onOpen={(r) => c.go(...taskPlace(r))} onApprovals={() => c.go('approvals', { tab: 'ai' })} onSvcBot={(b) => c.go('svcBot.chat', { botId: b.id, name: b.name })} onMacGuide={() => c.go('settings.mac')} />))}
          </div>
        </div>
      </OnlineProvider>
    </SlimContext.Provider>
  );
}
