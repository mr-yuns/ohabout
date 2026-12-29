import React, { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Empty, Icon, IconButton, Menu, MenuItem, Tip, WorkSpin } from '../ui.jsx';
import { ErrorBoundary } from '../ErrorBoundary.jsx';
import { focusDeskInput, TerminalContext } from './TerminalWorkspace.jsx';
import { deskTabName, isShell, reopenLabel, shownLabel } from '../lib/sessionSwitcher.js';
import { splitRatio } from '../lib/sessionDesk.js';
import { pickRows, recentTasks } from '../lib/emptyPane.js';
import { ARROW, canvasStyle, deskBox, deskCompact, deskGeometry, DESK_PANE_LOW, neighborPane, TAB_ROW } from '../lib/sessionGeometry.js';
import { SOLO_MIN } from '../lib/sessionInfo.js';
import { AGENT_DESK_FRAME } from '../lib/workspace.js';
import AgentIcon from './AgentIcon.jsx';
import HiddenDesk, { WorkMenuItems } from './HiddenDesk.jsx';
import { agentIconOf, localAgentOf } from '../lib/agentCatalog.js';
import { folderName, sessionName, sessionStatus } from '../lib/soloList.js';
import { parseSolo } from '../../electron/soloScope.mjs';
import { pickStatus, resumeTerminalStatus, terminalTabStatus } from '../lib/terminalStatus.js';
import { useArrivals } from '../lib/arrivals.js';
import { useFlip } from '../lib/listMotion.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { revealTab, watchEdgeFade, watchTabGrow, watchTabRoom } from '../lib/edgeFade.js';
import { useT } from '../lib/i18n.jsx';

const TerminalView = lazy(() => import('./TerminalView.jsx'));

// 세션 상태 표시(목록 줄·작업 공간 탭이 함께 씀): 내 차례(주황 점) > 일하는 중(강조색 스피너) > 실패(빨강 점) > 끝남(새 답변: 강조색 점) 중 하나.
// 점은 말풍선(title)과 화면 밖 글로 무엇을 기다리는지·왜 멈췄는지 알립니다. status: lib/soloList.js 의 sessionStatus 값.
// 새 답변은 폰과 같게 '제목 굵게 + 줄 끝 강조색 점 하나'예요(굵기는 home.css 가 이 점이 있는 줄의 제목에 줘요). 글 "새 답변"은 화면 읽기에만 남겨요.
export function SessionStatus({ status }) {
  const { t } = useT();
  if (status.state === 'done') return <span className="solo-unread" title={t('session.desk.newReply')}><span className="sr-only">{t('session.desk.newReply')}</span></span>;
  if (status.state === 'busy') return <><WorkSpin /><span className="sr-only">{t('session.desk.working')}</span></>;
  // 한도 기다림("3:40 이어서")·차례 없이 도는 백그라운드 작업("백그라운드 2"): 짧은 글 꼬리(설계 agent-visibility 3.1)
  if (status.state === 'limit' || status.state === 'bg') return <span className={`solo-status-text ${status.state}`} title={status.tip}>{status.state === 'limit' ? <Icon.Clock size={11} /> : <i className="solo-bg-dot" aria-hidden="true" />}{status.text}</span>;
  if (status.state === 'queued') return <span className="solo-status-text queued" title={status.tip}><Icon.Clock size={12} /><span className="sr-only">{status.tip}</span></span>;
  if (status.state === 'turn' || status.state === 'failed') return <span className={`solo-status ${status.state}`} title={status.tip}><span className="sr-only">{status.tip}</span></span>;
  return null;
}

// waiting: 내 차례인 세션(Map 세션 키 → 기다리는 종류, lib/soloList.js 의 waitingSessions), failed: 마지막 차례가 오류로 끝난 세션({ 키: 까닭 })
// agents: 연결한 대화 에이전트 id(빈 칸 안내의 아이콘, 정해 둔 순서). 없으면 Claude·Codex 아이콘을 보입니다.
// work: App 의 작업 공간 조작(한 작업 공간, 숨은 채팅 표시·분할 메뉴의 옆에 놓기·자리 바꾸기·숨기기). 별도 창은 없음.
// noAgents: 연결한 에이전트가 없음(확인 뒤). 빈 칸이 [에이전트 연결](onConnect = 설정 › 에이전트 연결) 하나로 안내해요(U-043).
export default function SessionDesk({ strips = null, paneMin = null, work = null, rows, activity, waiting = new Map(), failed = {}, agents = [], noAgents = false, onConnect = null, onNewChat = null, onNewTerminal = null, picked = null, home = '', listOpen, onShowList, renderChat }) {
  const { t } = useT();
  const desk = useContext(TerminalContext);
  const { tabs, panes, activePane } = desk;
  const selected = panes[activePane];
  const selectedIndex = tabs.findIndex(tab => tab.id === selected);
  const selectedTab = tabs[selectedIndex];
  const split = panes.length > 1;
  const unread = useMemo(() => new Map(rows.filter(row => row.unreadReply && !row.channel).map(row => [row.key, row])), [rows]);
  // 탭의 상태 표시(목록 줄과 같은 네 가지 중 하나): 대화 탭과, 상태를 보내는 CLI 의 터미널 탭(OSC 7501, lib/terminalStatus.js).
  // 대화 탭은 그 세션을 이어 연 터미널(⌘⇧J)의 상태도 함께 봅니다(위의 것이 이김).
  const termStatus = desk.termStatus || {};
  const resumed = useMemo(() => resumeTerminalStatus(tabs, termStatus), [tabs, termStatus]);
  const statusOf = tab => tab.kind === 'chat'
    ? pickStatus(sessionStatus({ wait: waiting.get(tab.id), busy: !!activity[tab.id], queued: !!activity[tab.id]?.slotWait, failed: failed[tab.id], unread: unread.has(tab.id) }), terminalTabStatus(resumed.get(tab.id)))
    : tab.kind === 'terminal' ? terminalTabStatus(termStatus[tab.id]) : { state: '', tip: '' };
  // 대화로 보기 ↔ 터미널로 보기(⌘⇧J). 세션을 이어 연 터미널 탭이면 그 세션의 대화 탭으로 돌아갑니다
  // (닫혀 있으면 다시 엶). 대화 탭에서는 그 칸 머리 줄의 [터미널로 보기]를 누른 것과 같습니다(일하는 중이면 까닭만 알림).
  const chatOf = tab => {
    if (!tab || (tab.kind !== 'terminal' && tab.kind !== 'ended') || tab.mode !== 'resume') return '';
    const keys = [tab.resumeKey, tab.scope].filter(k => typeof k === 'string' && k.startsWith('solo:'));
    return tabs.find(t => t.kind === 'chat' && keys.includes(t.id))?.id || keys[0] || '';
  };
  const backToChat = chatOf(selectedTab);
  const showChat = (key = backToChat) => { if (!key) return; desk.openChat(key); focusDeskInput(); };
  // 터미널 탭의 머리 줄: 대화형 머리 줄(Home.jsx SoloView 의 solo-head)과 같은 틀 — [얼굴 타일 30 · 이름 / 폴더], 오른쪽 도구 묶음.
  // 대화형 ↔ 터미널(⌘⇧J)을 오가도 얼굴·이름·폴더·도구 묶음이 제자리에 있고, [터미널로 보기] 자리에 [대화형으로 보기]가 와요.
  // 터미널(TerminalView) 바깥·위의 형제라 터미널 요소의 부모·key 는 그대로예요(머리 줄 높이만큼 줄어든 영역에 fit 이 다시 맞춤).
  const termHead = tab => {
    const chatKey = chatOf(tab);
    const ai = chatKey ? parseSolo(chatKey)?.ai || '' : '';
    const row = chatKey ? rows.find(r => r.key === chatKey) : null;
    const title = row ? deskTabName({ kind: 'chat', id: chatKey }, tabs, row) : name(tab);
    const folder = folderName(tab.cwd, home);
    return <header className="solo-head drag">
      <div className="room-heading solo-heading">
        <span className="room-head-face" aria-hidden="true">{ai
          ? <AgentIcon icon={agentIconOf(ai)} label={localAgentOf(ai)?.label || ai} size={16} tile />
          : <span className="agent-icon-tile" style={{ '--tile': '30px' }}><Icon.Terminal size={16} /></span>}</span>
        <span className="room-ttl solo-ttl">
          <h2 className="solo-title"><span className="solo-title-btn" title={title}><span className="solo-title-text">{title}</span></span></h2>
          <span className="room-sub solo-sub"><span className="solo-sub-ai">{t('session.tab.terminal')}</span>{folder.name && <span className="solo-folder" title={tab.cwd}><span className="solo-folder-in"><Icon.Folder size={12} /><span>{isShell(tab) ? folder.path : folder.name}</span></span></span>}</span>
        </span>
      </div>
      <div className="room-tools no-drag">
        <Tip text={t('session.desk.private')} className="solo-private">{(id) => <span className="private-note" tabIndex={0} aria-label={t('session.desk.private')} aria-describedby={id}><Icon.Lock size={12} /></span>}</Tip>
        <div className="room-tool-group">
          {chatKey && <IconButton label={t('session.desk.chatView')} shortcut="⌘⇧J" data-view-toggle="chat" onClick={() => showChat(chatKey)}><Icon.Chat size={16} /></IconButton>}
          <IconButton label={t('session.desk.termFind')} shortcut="⌘F" onClick={() => setFindRequest({ id: tab.id })}><Icon.Search size={16} /></IconButton>
        </div>
      </div>
    </header>;
  };
  const toggleView = e => {
    if (!e.metaKey || !e.shiftKey || e.ctrlKey || e.altKey || e.code !== 'KeyJ' || e.nativeEvent.isComposing || e.keyCode === 229) return false;
    if (document.querySelector('[aria-modal="true"], [role="menu"]')) return false;
    if (backToChat) showChat();
    else if (selectedTab?.kind === 'chat') {
      const button = document.getElementById(`desk-view-${selectedTab.id}`)?.querySelector('[data-view-toggle="terminal"]');
      if (!button) return false;
      button.click();
    } else return false;
    e.preventDefault(); e.stopPropagation();
    return true;
  };
  const [menu, setMenu] = useState(null);
  const [moreMenu, setMoreMenu] = useState(null);
  const [findRequest, setFindRequest] = useState(null);
  const findTerminal = () => setFindRequest({ id: selected });
  const [dragResize, setDragResize] = useState(null);
  const content = useRef(null);
  const [contentSize, setContentSize] = useState({ width: 1, height: 1 });
  // 탭 움직임(motion.css 의 탭 줄): 그린 뒤에 새로 연 탭은 살짝 떠오르고(lib/arrivals.js 로 새 탭만 가림), 닫거나 옮기면 옆 탭이 새 자리로 미끄러집니다(useFlip).
  const tabBar = useRef(null);
  // 탭이 넘칠 때만 양끝 흐림(lib/edgeFade.js). React 19 ref 콜백이 돌려준 정리 함수로 떼어요.
  const reveal = useRef(null); // 고른 탭 보이게(아래에서 채움)
  const tabBarRef = useCallback((el) => {
    tabBar.current = el;
    const stop = watchEdgeFade(el), leave = watchTabRoom(el, () => reveal.current?.());
    return () => { stop(); leave(); tabBar.current = null; };
  }, []);
  const tabArrival = useArrivals(tabs.map((tab) => tab.id), true);
  useFlip(tabBar, '.desk-tab-group[data-flip]', 'data-flip', undefined, desk.visible);
  useSlideThumb(tabBar, { item: '.desk-tab-group.current', variant: 'pill' }); // 고른 탭의 알약 바탕이 미끄러져 옮겨 감(채팅 탭 줄과 같은 모양, shell.css)
  // 고른 탭을 탭 줄 안으로 끌어옵니다. 새 탭(터미널 등)은 고른 뒤에 탭 목록에 붙기도 해서 탭 수가 바뀔 때도, 그린 다음 틀에서 한 번 더 맞춥니다
  // (화면 확인: 새 터미널 탭이 탭 줄 오른쪽 밖에 숨어 있었음).
  // 채팅 탭 줄(ChatDesk)과 같은 넘침 처리: 탭 줄만 가로로 굴려요. 폭이 바뀔 때는 배치가 끝난 뒤(watchTabRoom)에 불러요.
  const currentTab = () => document.getElementById(`desk-tab-${selected}`)?.closest('.desk-tab-group');
  reveal.current = desk.visible && selected ? () => revealTab(tabBar.current, currentTab()) : null;
  useLayoutEffect(() => {
    if (!desk.visible || !selected) return undefined;
    reveal.current();
    const frame = requestAnimationFrame(() => reveal.current?.());
    return () => cancelAnimationFrame(frame);
  }, [desk.visible, selected, selectedIndex, tabs.length]);
  useLayoutEffect(() => (desk.visible && selected ? watchTabGrow(tabBar.current, currentTab()) : undefined), [desk.visible, selected, tabs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const compact = deskCompact(contentSize.width);
  useLayoutEffect(() => {
    const el = content.current;
    if (!desk.visible) return undefined;
    const measure = (entries) => { // 소수 px 칸에서 캔버스가 넘쳐 스크롤 막대가 깜빡이지 않게(lib/sessionGeometry.js deskBox)
      const { width, height } = deskBox(el, entries?.[entries.length - 1]);
      if (width && height) setContentSize(current => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [desk.visible, listOpen]);
  // 작은 화면에서도 두 입력칸을 쓸 수 있도록 폭이 좁으면 위아래로 표시합니다.
  // 칸마다 최소 너비: 대화 칸은 대화 본문 최소 + 열어 둔 작업 정보 칸(Home paneMin), 터미널·빈 칸은 예전 최소(0 이면 deskGeometry 기본값).
  // 창이 모자라면 포커스 칸만, 그래도 안 되면 본문만(작업 정보 칸 없이) 지켜요. 이때만 작업 정보 칸이 겹쳐 떠요(lib/sessionInfo.js infoPaneMode).
  // 끌어 놓기·단축키도 이 함수로 같은 칸을 계산해요(놓은 뒤의 배치도 물어봄, geometryOpts).
  const minsOf = state => {
    const at = id => state.tabs.find(tab => tab.id === id);
    return { minWidths: state.panes.map(id => (paneMin && at(id) ? paneMin(at(id)) : 0)), baseWidths: state.panes.map(id => (at(id)?.kind === 'chat' ? SOLO_MIN : 0)), prefer: state.activePane };
  };
  const now = minsOf(desk);
  const minKey = `${now.minWidths.join(',')}|${now.baseWidths.join(',')}|${activePane}`;
  const mins = useMemo(() => now, [minKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (desk.geometryOpts) desk.geometryOpts.current = minsOf;
  const geometry = useMemo(() => deskGeometry(desk, contentSize.width, contentSize.height, { compact, resize: dragResize, ...mins }), [desk, contentSize, compact, dragResize, mins]);
  // 이 책상의 최소 너비(칸들의 최소 + 책상 카드 여백·테두리)를 작업 공간에 알려요: 두 책상 사이 경계가 이보다 좁히지 않아요(lib/workspace.js pairMins).
  const fullMin = geometry.fullWidth + AGENT_DESK_FRAME, keptMin = geometry.keptWidth + AGENT_DESK_FRAME, baseMin = geometry.baseWidth + AGENT_DESK_FRAME;
  const reportMin = work?.reportMin;
  const roomy = geometry.roomy + AGENT_DESK_FRAME, snug = geometry.snug + AGENT_DESK_FRAME, bare = geometry.bare + AGENT_DESK_FRAME, tall = geometry.tall + AGENT_DESK_FRAME + TAB_ROW; // 카드 아래 여백·테두리는 좌우와 같은 값(8 + 1 × 2)
  useLayoutEffect(() => { reportMin?.('agent', { full: fullMin, kept: keptMin, base: baseMin, roomy, snug, bare, tall }); }, [fullMin, keptMin, baseMin, roomy, snug, bare, tall, reportMin]);
  // 창을 넓히거나 목록을 접으면 이 책상이 가질 수 있는 가장 큰 크기(나누기·끌어 놓기의 판단, TerminalWorkspace deskActionFits·lib/useSessionDrag.js)
  const mostOf = work?.mostOf;
  if (desk.mostOf) desk.mostOf.current = mostOf ? (width, height) => { const m = mostOf('agent', width + AGENT_DESK_FRAME, height); return { width: m.width - AGENT_DESK_FRAME, height: m.height }; } : null;
  const canCols = !compact || !deskCompact(desk.mostOf?.current?.(contentSize.width, contentSize.height).width || 0);
  const canvasSize = canvasStyle(desk.zoomedId ? contentSize : geometry, contentSize);
  const parentPath = geometry.panes[activePane]?.path.slice(0, -1);
  const parent = geometry.dividers.find(d => d.path === parentPath);
  useLayoutEffect(() => {
    if (!desk.visible) return;
    const viewport = content.current;
    const pane = viewport.querySelector(`[data-desk-pane="${activePane}"]`);
    if (pane) pane.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activePane, selected, desk.visible, desk.zoomedId, panes.length]);
  // 쓰는 중에 끝난 터미널(탭은 열린 채): 이름에 '종료됨'을 붙이고 닫기 단추도 '탭 닫기'로(다시 켠 뒤의 종료된 터미널과 같게)
  const [exited, setExited] = useState(() => new Set());
  const markExited = useCallback(id => setExited(cur => (cur.has(id) ? cur : new Set(cur).add(id))), []);
  // 대화 탭의 아이콘은 그 대화의 에이전트 플랫폼(채팅 탭과 섞여 보여도 무엇과의 대화인지 알게). 모르면 대화 아이콘.
  const tabAgent = tab => rows.find(row => row.key === tab.id)?.ai || parseSolo(tab.id)?.ai || '';
  // 마지막으로 알던 이름을 탭에 적어 두어요: 목록을 읽지 못한 동안에도 어느 작업인지 알 수 있게('새 작업'으로 바뀌지 않음).
  const keepName = useRef(null);
  keepName.current = desk.nameChat;
  useEffect(() => {
    for (const tab of tabs) {
      const known = tab.kind === 'chat' ? String(rows.find(row => row.key === tab.id)?.name || '').trim().slice(0, 200) : '';
      if (known && known !== tab.name) keepName.current?.(tab.id, known);
    }
  }, [rows, tabs]);
  // 앱을 다시 켜면 탭에 이름이 없어요(배치만 저장, lib/sessionDeskStorage.js). 목록을 읽기 전에도 메인이 아는 이름으로 보여요
  const nameless = tabs.filter(tab => tab.kind === 'chat' && !tab.name && !rows.some(row => row.key === tab.id)).map(tab => tab.id).join('\n');
  useEffect(() => {
    if (!nameless) return undefined;
    let live = true;
    window.room.soloNames?.(nameless.split('\n')).then(names => { if (live) for (const [id, name] of Object.entries(names)) if (name) keepName.current?.(id, name); }, () => {});
    return () => { live = false; };
  }, [nameless]);
  // 아직 이름도 보낸 말도 없는 새 작업 탭은 시작 화면과 같이 [+ 에이전트 이름]으로 보입니다(시안 ag.new).
  const startTab = tab => tab.kind === 'chat' && !String(tab.name || '').trim() && !!parseSolo(tab.id)?.fresh && !rows.find(row => row.key === tab.id)?.name && !rows.find(row => row.key === tab.id)?.id;
  // 작업을 이어 연 터미널 탭(⌘⇧J)은 플랫폼 이름('Claude Code') 대신 그 작업 이름을 써요. 터미널 아이콘과 머리 줄 부제 '터미널'로 구분해요(U-047).
  const resumeRow = tab => { const key = chatOf(tab); return key ? rows.find(row => row.key === key) || null : null; };
  const termName = tab => { const row = resumeRow(tab); return row ? sessionName(row) : deskTabName(tab, tabs, null); };
  const name = tab => (startTab(tab) && localAgentOf(tabAgent(tab)) ? localAgentOf(tabAgent(tab)).label
    : (tab.kind === 'terminal' && exited.has(tab.id)) || (tab.kind === 'ended' && resumeRow(tab)) ? t('session.tab.ended', { label: termName(tab) })
      : tab.kind === 'terminal' ? termName(tab) : deskTabName(tab, tabs, tab.kind === 'chat' ? rows.find(row => row.key === tab.id) : null));

  // 탭에서 ←→·Home·End 는 탭 사이를 옮기고, Delete(Mac 의 delete 키는 Backspace)는 그 탭을 닫습니다.
  // ⌘W 는 메인 프로세스가 먼저 받아 현재 탭을 닫습니다(electron/main.mjs before-input-event → closeSessionTab). 포커스가 있는 탭이 현재 탭이라 같은 탭이 닫힙니다.
  const closeTab = id => Promise.resolve(desk.close(id)).then(focusDeskInput);
  const focusTab = (e, i) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
      // 도는 터미널은 delete 한 번으로 끝나면 되돌릴 수 없어(빌드·AI 세션이 멈춤) 키로는 닫지 않습니다. ⌘W 나 탭의 × 로 닫습니다.
      if (tabs[i].kind === 'terminal' && !exited.has(tabs[i].id)) return;
      e.preventDefault();
      void closeTab(tabs[i].id);
      return;
    }
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    desk.select(tab.id);
    document.getElementById(`desk-tab-${tab.id}`)?.focus();
  };
  const pointerRatio = (e, divider) => {
    const canvas = e.currentTarget.parentElement.getBoundingClientRect();
    const horizontal = divider.direction === 'columns';
    const distance = horizontal ? e.clientX - canvas.left - divider.bounds.x : e.clientY - canvas.top - divider.bounds.y;
    const gap = horizontal ? divider.width : divider.height;
    const span = horizontal ? divider.bounds.width : divider.bounds.height;
    return splitRatio((distance - gap / 2) / Math.max(1, span - gap));
  };
  // 빈 칸(나누지 않은 한 칸): 설명 대신 바로 새 작업 입력칸 모양(누르면 새 작업 시작 화면이 이 칸에 열리고 입력칸에 포커스, ⌘⇧N 과 같음).
  // 에이전트 아이콘은 연결한 것 모두(2026-12-18 소유자: 몇 개만 말고 다, 넘치면 다음 줄).
  // 연결한 에이전트가 없으면 '아직 연결한 에이전트가 없어요' + [에이전트 연결] 하나만(목록 바닥 카드·띠·[새 작업]은 숨김).
  const marks = agents;
  // 나눈 화면의 빈 칸: 최근 작업 다섯 줄까지(다른 칸에 보이는 것은 빼고, 칸이 낮으면 들어가는 만큼) + 새 작업·터미널·작업 찾기
  function paneChooser(height) {
    const recent = recentTasks(rows).filter((row) => !panes.includes(row.key)).slice(0, pickRows(height));
    const near = marks.find((id) => id === tabAgent(tabs.find((tab) => panes.includes(tab.id)) || {})) || marks[0];
    const line = (key, icon, label, side, onClick, more) => <button key={key} type="button" className="desk-pick-row" onClick={onClick} {...more}>{icon}<span className="desk-pick-name" title={label}>{label}</span>{side && <small title={side}>{side}</small>}</button>;
    return <div className="desk-pick" role="group" aria-label={t('session.desk.paneChoose')} onKeyDown={(e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      const all = step ? [...e.currentTarget.querySelectorAll('.desk-pick-row')] : [];
      const next = all[all.indexOf(document.activeElement) + step];
      if (step) e.preventDefault();
      next?.focus();
    }}>
      <h2>{t('session.desk.paneChoose')}</h2>
      {recent.map((row) => line(row.key, <AgentIcon icon={agentIconOf(row.ai)} label={localAgentOf(row.ai)?.label || row.ai} size={16} />, sessionName(row), folderName(row.cwd).name, () => { desk.openChat(row.key); focusDeskInput(); }))}
      {recent.length > 0 && <hr />}
      {onNewChat && line('new', <Icon.Edit size={16} />, t('solo.newTask'), '⌘⇧N', (e) => onNewChat(e.currentTarget), { 'aria-keyshortcuts': 'Meta+Shift+N' })}
      {onNewTerminal && near && line('term', <Icon.Terminal size={16} />, t('solo.ui.termMode'), localAgentOf(near)?.label || near, () => onNewTerminal(near))}
      {line('find', <Icon.Search size={16} />, t('session.desk.openOld'), '⌘P', () => desk.showSwitcher(), { 'aria-keyshortcuts': 'Meta+P' })}
    </div>;
  }
  function chooser(heading, height = 0) {
    // 가운데 빈 화면은 채널·다이렉트 메시지와 같은 Empty 하나(아이콘 · 제목 · 한 줄 · 단추), Mac 보고 #18.
    if (noAgents) return <Empty icon={<Icon.Plug size={22} />} title={t('session.desk.noAgents')} desc={t('session.desk.noAgentsSub')}
      primary={onConnect && { label: <><Icon.Plug size={14} />{t('agent.foot.connect')}</>, onClick: onConnect }} />;
    // 목록이 선택 모드면(줄을 눌러도 작업이 열리지 않음) 빈 칸이 고른 수와 끝내는 법을 알려요(U-045).
    if (picked !== null) return <Empty icon={<Icon.Select size={22} />} titleLive title={t('solo.ui.pickedPane', { n: picked })} desc={t('solo.ui.pickedPaneSub')} />;
    if (split) return paneChooser(height);
    return <>
      <span className="desk-empty-marks" aria-hidden="true">{marks.map((id) => <AgentIcon key={id} icon={agentIconOf(id)} label={localAgentOf(id)?.label || id} tile size={18} />)}</span>
      {onNewChat
        ? <button type="button" className="desk-start" aria-keyshortcuts="Meta+Shift+N" onClick={(e) => onNewChat(e.currentTarget)}><Icon.Edit size={15} /><span>{t('session.desk.startPh')}</span></button>
        : <h2>{heading}</h2>}
      {!listOpen && <div className="desk-choices"><button type="button" className="btn" onClick={onShowList}>{t('session.desk.openOld')}</button></div>}
    </>;
  }
  // 분할 메뉴의 [옆 칸과 자리 바꾸기]: 지금 칸의 탭과 맞닿은 칸(오른쪽 → 왼쪽 → 아래 → 위)의 탭을 서로 바꿔요(채팅 책상과 같음).
  const swapWith = menu && split && panes[activePane] ? neighborPane(geometry.panes, activePane) : null;
  // 에이전트 책상을 누르거나 그 안에 포커스가 오면 포커스 축을 이쪽으로(채팅 책상과 나란히 놓였을 때).
  const activate = () => { if (desk.active === false) desk.activate?.(); };
  return <section className={`session-desk${desk.active !== false && work?.both ? ' focused' : ''}`} aria-label={t('session.desk.tabsLabel')} onPointerDownCapture={activate} onFocusCapture={activate} onKeyDownCapture={e => {
    if (toggleView(e)) return;
    if (selectedTab?.kind !== 'terminal' || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.code !== 'KeyF' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
    e.preventDefault(); e.stopPropagation(); findTerminal();
  }}>
    <div className="session-desk-toolbar">
      <div ref={tabBarRef} className="desk-tabs" role="tablist" aria-label={t('session.desk.openTabs')} data-tab-drop-zone>
        {tabs.map((tab, i) => <div key={tab.id} role="presentation" className={`desk-tab-group${selected === tab.id ? ' current' : panes.includes(tab.id) ? ' displayed' : ''}${desk.preview === tab.id ? ' preview' : ''}${tabArrival(tab.id) ? ' tab-enter' : ''}`} data-flip={tab.id}>
          <button type="button" role="tab" data-drag-source="tab" data-drag-kind="agent" data-drag-id={tab.id} data-drag-label={name(tab)} aria-selected={selected === tab.id} id={`desk-tab-${tab.id}`} aria-controls={`desk-view-${tab.id}`}
            title={[name(tab), statusOf(tab).state === 'turn' && tab.kind === 'chat' ? `${statusOf(tab).tip} (⌘⌥Y)` : (statusOf(tab).state === 'failed' || tab.kind === 'terminal') && statusOf(tab).tip, tab.cwd, i < 9 ? `⌘${i + 1}` : ''].filter(Boolean).join(' · ')} tabIndex={selected === tab.id || (!selected && i === 0) ? 0 : -1}
            onClick={() => { desk.select(tab.id); focusDeskInput(); }} onDoubleClick={desk.preview === tab.id ? () => desk.pin?.(tab.id) : undefined} onKeyDown={e => focusTab(e, i)}>
            {/* 플랫폼을 아는 탭은 늘 그 플랫폼 아이콘(D12): 아직 시작하지 않은 새 작업 탭(이름이 'Kiro' 같은 플랫폼 이름)도 + 대신 아이콘 */}
            {(tab.kind === 'terminal' || tab.kind === 'ended') ? <Icon.Terminal size={16} /> : tab.kind === 'new' || (startTab(tab) && !tabAgent(tab)) ? <Icon.Plus size={16} /> : tabAgent(tab)
              ? <AgentIcon icon={agentIconOf(tabAgent(tab))} label={localAgentOf(tabAgent(tab))?.label || tabAgent(tab)} size={16} /> : <Icon.Chat size={16} />}
            <span className="desk-tab-name">{name(tab)}</span><SessionStatus status={statusOf(tab)} />
          </button>
          {/* 닫은 뒤 포커스를 지금 보이는 칸의 입력으로 옮깁니다(⌘W 와 같게, 키보드로 닫아도 포커스가 사라지지 않게).
              탭 목록 안의 Tab 순서에는 넣지 않습니다(탭에서 Delete·⌘W 로 닫음). 마우스로는 그대로 누릅니다. */}
          <IconButton label={t(tab.kind === 'terminal' && !exited.has(tab.id) ? 'session.desk.endTerminal' : 'session.desk.closeTab', { name: name(tab) })} tabIndex={-1} onClick={() => closeTab(tab.id)}><Icon.Close size={12} /></IconButton>
        </div>)}
      </div>
      <HiddenDesk work={work} own="agent" />
      {/* 탭 줄 단추는 둘: 칸 나누기와 ⋯(닫은 탭 다시 열기·작업으로 이동·작업 단축키). 새 작업은 목록 위 주 단추·⌘⇧N 이 맡아요.
          '새 답변 N' 단추는 없앴습니다(다음 새 답변은 ⌘⌥U, sessionKeys.js). [대화형으로 보기]·[터미널에서 찾기]는 터미널 탭의 머리 줄(termHead)에 있어요. */}
      <IconButton label={split ? t('session.desk.changeSplit') : t('session.desk.splitScreen')} aria-haspopup="menu" aria-expanded={!!menu} onClick={e => setMenu(e.currentTarget)}><Icon.Split size={16} /></IconButton>
      <IconButton label={t('session.desk.tabMore')} aria-haspopup="menu" aria-expanded={!!moreMenu} active={!!moreMenu} onClick={e => setMoreMenu(moreMenu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
    </div>
    {moreMenu && desk.visible && <Menu anchor={moreMenu} align="right" width={220} keyNav onClose={() => setMoreMenu(null)} label={t('session.desk.tabMore')}>
      <MenuItem icon={<Icon.Undo size={16} />} hint="⌘⇧T" disabled={!desk.canReopen} onClick={() => { setMoreMenu(null); desk.reopenClosed(); }}>{t('session.desk.reopenTab')}</MenuItem>
      <MenuItem icon={<Icon.Compass size={16} />} hint="⌘P" onClick={() => { setMoreMenu(null); desk.showSwitcher(); }}>{t('session.goTo')}</MenuItem>
      <MenuItem icon={<Icon.Keyboard size={16} />} onClick={() => { setMoreMenu(null); desk.showKeys(); }}>{t('session.shortcutsTitle')}</MenuItem>
    </Menu>}
    {menu && desk.visible && <Menu anchor={menu} align="right" width={190} onClose={() => setMenu(null)}>
      <>
        <MenuItem hint="⌘D" disabled={!canCols} onClick={() => { setMenu(null); desk.split('columns'); }}>{t('session.desk.splitCols')}</MenuItem>
        <MenuItem hint="⌘⇧D" onClick={() => { setMenu(null); desk.split('rows'); }}>{t('session.desk.splitRows')}</MenuItem>
        {parent && !compact && <MenuItem onClick={() => { setMenu(null); desk.orient(parent.direction === 'rows' ? 'columns' : 'rows'); }}>
          {parent.direction === 'rows' ? t('session.desk.toCols') : t('session.desk.toRows')}
        </MenuItem>}
        {swapWith && <MenuItem hint={`⌘⌥⇧${ARROW[swapWith.direction]}`} onClick={() => { setMenu(null); desk.drop(panes[activePane], 'tab', { pane: swapWith.pane, zone: 'swap' }); }}>{t('session.desk.swap')}</MenuItem>}
        {swapWith && <MenuItem onClick={() => { setMenu(null); desk.drop(panes[activePane], 'tab', { pane: swapWith.pane, zone: 'join' }); }}>{t('session.desk.joinNext')}</MenuItem>}
        {split && selected && <MenuItem hint="⌘⇧↵" onClick={() => { setMenu(null); desk.toggleZoom(); }}>{desk.zoomedId ? t('session.desk.unzoom') : t('session.desk.zoom')}</MenuItem>}
        {split && <MenuItem hint="⌘⌥↵" onClick={() => { setMenu(null); desk.unsplit(); }}>{t('session.desk.unsplit')}</MenuItem>}
        <WorkMenuItems work={work} kind="agent" close={() => setMenu(null)} />
      </>
    </Menu>}
    {strips}
    <div className="desk-content" ref={content} data-session-drop-zone>
      <div className="desk-canvas" data-desk-canvas style={canvasSize}>
      {tabs.map(tab => {
        const paneIndex = panes.indexOf(tab.id);
        const zoomed = desk.zoomedId === tab.id;
        const paneInfo = zoomed ? { x: 0, y: 0, ...contentSize } : geometry.panes[paneIndex];
        const shown = paneIndex >= 0 && desk.visible && (!desk.zoomedId || zoomed);
        // 포커스: 에이전트 책상에 포커스가 있을 때만(desk.active). 채팅 책상과 나란히 놓여 채팅 쪽에 포커스가 있으면 에이전트 칸은 진행만 보이고 입력칸을 잡지 않아요.
        const focused = shown && desk.active !== false && paneIndex === activePane;
        return <div key={tab.id} data-desk-pane={shown ? paneIndex : undefined} hidden={!shown} className={`desk-view${tab.kind === 'terminal' ? ' term-pane' : ''}${focused && (split || work?.both) ? ' focused' : ''}`} id={`desk-view-${tab.id}`}
          role="tabpanel" tabIndex={-1} data-current={focused} data-low={(paneInfo && paneInfo.height < DESK_PANE_LOW) || undefined} aria-labelledby={`desk-tab-${tab.id}`} style={paneInfo ? { left: paneInfo.x, top: paneInfo.y, width: paneInfo.width, height: paneInfo.height } : undefined}
          onPointerDownCapture={() => desk.focusPane(paneIndex)} onFocusCapture={() => desk.focusPane(paneIndex)}>
          <ErrorBoundary where="session-view" resetKey={tab.id}>
            {tab.kind === 'ended' ? <div className="desk-empty desk-picker">
              <h2>{t('session.desk.endedTerm')}</h2>
              <p className="hint">{tab.note || t('session.desk.processEnded', { label: shownLabel(tab) })}</p>
              <BusyButton className="btn primary" data-terminal-reopen onClick={() => desk.reopen(tab)}>
                {reopenLabel(tab)}
              </BusyButton>
            </div> : tab.kind === 'new' ? <div className="desk-empty desk-picker">{chooser(t('session.tab.newTab'), paneInfo?.height)}</div> : tab.kind === 'terminal' ? <>{termHead(tab)}<Suspense fallback={<p className="section-empty">{t('session.desk.openingTerm')}</p>}>
              <TerminalView tab={tab} shown={shown} focused={focused} findRequest={findRequest?.id === tab.id ? findRequest : null} onExited={markExited} onReopen={() => desk.reopen(tab)} onToast={desk.onToast} />
            </Suspense></> : renderChat(tab, focused, paneInfo?.width || 0, shown)}
          </ErrorBoundary>
        </div>;
      })}
      {geometry.panes.map((paneInfo, paneIndex) => panes[paneIndex] || desk.zoomedId ? null : <div key={`blank-${paneInfo.path}`} data-desk-pane={paneIndex} data-current={desk.visible && desk.active !== false && paneIndex === activePane} tabIndex={-1}
        className={`desk-empty${paneIndex === activePane && desk.active !== false && (split || work?.both) ? ' focused' : ''}`} style={{ left: paneInfo.x, top: paneInfo.y, width: paneInfo.width, height: paneInfo.height }}
        onFocusCapture={() => desk.focusPane(paneIndex)} onPointerDownCapture={() => desk.focusPane(paneIndex)}>
        {chooser(t('session.desk.soloAgent'), paneInfo.height)}
      </div>)}
      {!desk.zoomedId && geometry.dividers.map(divider => <div key={`divider-${divider.path}`} data-desk-branch={divider.path}
        className={`desk-divider ${divider.direction === 'columns' ? 'cols' : 'rows'}`} role="separator" tabIndex={0}
        style={{ left: divider.x, top: divider.y, width: divider.width, height: divider.height }}
        aria-label={t('session.desk.resize')} aria-orientation={divider.direction === 'columns' ? 'vertical' : 'horizontal'}
        aria-valuemin={Math.round(divider.minRatio * 100)} aria-valuemax={Math.round(divider.maxRatio * 100)} aria-valuenow={Math.round(divider.ratio * 100)}
        onDoubleClick={() => desk.resize(0.5, divider.path)} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragResize({ path: divider.path, ratio: pointerRatio(e, divider) }); }}
        onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { desk.resize(pointerRatio(e, divider), divider.path); e.currentTarget.releasePointerCapture(e.pointerId); } setDragResize(null); }}
        onPointerCancel={() => setDragResize(null)} onLostPointerCapture={() => setDragResize(null)}
        onKeyDown={e => { const delta = { ArrowLeft: -0.04, ArrowRight: 0.04, ArrowUp: -0.04, ArrowDown: 0.04 }[e.key]; if (!delta || (divider.direction === 'columns' ? !['ArrowLeft','ArrowRight'].includes(e.key) : !['ArrowUp','ArrowDown'].includes(e.key))) return; e.preventDefault(); desk.resize(divider.ratio + delta, divider.path); }} />)}
      </div>
    </div>
  </section>;
}
