// 에이전트 탭: 승인이 필요한 요청과 Mac에서 진행 중인 대화, 새 답, 지난 대화를 보여 줍니다(낱말은 Mac 에이전트 화면과 같게).
// 실행은 내 Mac이 하고 폰은 보고·보내고·승인합니다(docs/remote-ai.md). 폴더는 Mac이 알려 준 것(info.folders·defaultFolder)만 고릅니다.
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { num, shortWhen } from '@app/lib/format.js';
import AgentIcon, { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { toWire } from '@app/lib/listInput.js';
import { useListInput } from '@app/lib/useListInput.js';
import { useArrivals } from '@app/lib/arrivals.js';
import { listTail, platformCounts, rowFailed, sessionStatus, waitingSessions } from '@app/lib/soloList.js';
import { loadIndicator, useShownWhile } from '@app/lib/loadPhase.js';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { AutoTextarea, Busy, Choice, Empty, ErrorState, FailRow, Icon, IconButton, LayerShown, NavRow, NewDot, Section, Sheet, SheetFooter, Skeleton, Spinner, errorText, glueParticles, haptic, useLongPress, usePull } from './parts.jsx';
import { SwipeRow } from './SwipeRow.jsx';
import { SheetItems, useTaskActions } from './RowActions.jsx';
import { taskScreenItems, taskSheetItems } from './rowActions.js';
import { StartModeChip, TaskModeChip, TaskPlatformChip, agentModesOf, modeLabel, useChipFit, useTaskOptions } from './AiTaskMeter.jsx';
import { ModelPane, PaneHead, PickRow, modelText, platformUnlinked } from './AiChip.jsx';
import { shortPath } from '@app/lib/sessionInfo.js';
import { usagePercent } from '@app/lib/aiUsage.js';
import { routineEnd, routineLine } from '@app/lib/routineText.js';
import { aiDraft, onUnsent, plainStart, takeHandoff, taskListed, unsentTasks, writingIn } from './aiDraft.js';
import { startTask } from './startTask.js';
import { useSlash } from './SlashPicks.jsx';
import { AiAttachButton, AiChat, AiFileTiles, AiImageChip, MacLine, useAiFiles, useAiImage, useMacs, useSeeing } from './AiParts.jsx';
import { LimitNote, UsageRing, useLimitsRefresh } from './AiLimits.jsx';
import { useImagePaste } from './useImagePaste.js';
import { writeArea } from './focusZoom.js';
import { ApprovalContext, ApprovalSheet, ApprovalStrip, Remain, useApprovals } from './Approvals.jsx';
import { agentKinds, aiName, attachLimits, fileRoom, folderName, folderOptions, isAgentId, newBatch, rememberAgents, soloScope, taskAsks, waitingTotal } from './aiState.js';
import { SvcList, useSvcList } from './SvcBots.jsx';
import { ListFilter, SlimLine, TaskState, useSlim } from './slimRow.jsx';
import { macWhy, neverMac } from './macWhy.js';
import { StillRows } from './StillRows.jsx';
import './tasks.css';
import { useT } from '@app/lib/i18n.jsx';

// 찾기 화면의 [작업 맡기기]: 에이전트 탭으로 옮긴 뒤 새 작업 시트를 바로 엽니다(Mac 정보가 오면 한 번만, 15초 안에 오지 않으면 열지 않음).
export const newTaskAsk = { pending: false, at: 0 };
/** 작업 화면의 "/new": 하던 작업의 에이전트·폴더로 새 작업 시트를 열어요(그 폴더가 고를 수 있는 목록에 없으면 기본 폴더) */
export const askNewTask = (from) => Object.assign(newTaskAsk, { pending: true, at: Date.now(), from });

// Orca처럼 기록은 하나로 모으고, 필요하면 에이전트별로 좁혀 봅니다.
const PLATFORM_PREF = 'taskPlatform';
const PULL_QUIET_MS = 2000; // 당긴 뒤 이 시간 안의 자동 다시 받기는 머리 아래 막대를 켜지 않아요
const GROUP_PREF = 'taskGroupByAgent';

// 저장된 보기가 없앤 에이전트(예전의 'llm'·'llm:<공급자>')면 최근 대화(all)로 돌아갑니다. 연결한 에이전트 목록은 Mac 정보가 와야 알 수 있어, 아이디 모양만 봅니다.
export function savedTaskPlatform(prefs) {
  const value = prefs?.get(PLATFORM_PREF);
  return value === 'all' || isAgentId(value) ? value : 'all';
}

export const tasksOnPlatform = (items, platform) => items.filter((item) => item.ai === platform);

// 에이전트 칩: 지금 쓸 수 있는 에이전트(연결했고 설치·로그인이 된 것)만 보여요(Mac 의 [전체 에이전트] 고르기와 같음).
// 2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만 고를 수 있어요. 연결이 끊긴 에이전트는 대화가 남아 있어도 칩에 두지 않아요(그 대화는 '전체'에 그대로).
export const chipKinds = (kinds, ais) => {
  const live = (id) => (ais || []).some((entry) => entry.id === id && (entry.connected ?? entry.ok) && entry.ok);
  return kinds.filter((row) => live(row.id)).map((row) => ({ ...row, off: false }));
};

// 탭에 다시 들어오면 보던 목록을 바로 보이고(빈 뼈대로 돌아가지 않음), 받기가 300ms 를 넘으면 머리 줄 아래 막대만 흐릅니다. Mac 마다 따로 둡니다.
// 받은 목록은 오는 즉시 그립니다(표시를 보이려고 목록을 붙잡아 두지 않음. 최소 표시 시간은 막대에만 걸어요).
const lastSeen = new Map(); // `${로그인 차례}:${sid}` → { rows, info, at }. 로그인마다 키가 달라 다른 계정의 목록이 보이지 않음

/** 기억해 둔 작업 목록(첫 화면·알림·오늘 끝난 작업이 함께 씀). 로그인 차례·Mac 마다 따로 */
// 이 로그인에서 마지막으로 받은 작업 목록 { rows, info, at }(어느 Mac 이든 가장 최근 것). Mac 이 꺼졌을 때 흐리게 보여 줘요
export const lastTasks = (room) => [...lastSeen.entries()].filter(([k, v]) => k.startsWith(`${room.epoch ?? 0}:`) && v?.rows?.length).sort((a, b) => (b[1].at || 0) - (a[1].at || 0))[0]?.[1] || null;
export const seenTasks = (room, sid) => (sid ? lastSeen.get(`${room.epoch ?? 0}:${sid}`)?.rows || null : null);
/** 다른 화면이 받은 작업 목록을 기억에 넣습니다(에이전트 탭이 받은 Mac 정보는 그대로 둠). */
export function keepTasks(room, sid, rows) {
  const key = `${room.epoch ?? 0}:${sid}`;
  lastSeen.set(key, { ...lastSeen.get(key), rows, at: Date.now() });
}

export const recentSoloRows = (rows) => [...rows].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));

// 목록 줄의 에이전트 표시: Mac 과 같은 플랫폼 로고(Claude·OpenAI·Gemini 는 SVG, 나머지는 PNG, 모르면 첫 글자). 폰에서도 어느 에이전트의 대화인지 한눈에 보이게.
const AgentMark = ({ ai }) => <AgentIcon icon={agentIconOf(ai)} label={aiName(ai)} size={19} />;

// kinds: Mac 정보에서 만든 에이전트 목록. 목록에 없는 에이전트의 대화(연결을 끊은 뒤 남은 것)도 묶음에 넣습니다.
// enter: (key) => 막 도착한 줄의 표시(@app/lib/arrivals.js). 불러오기를 기다린 뒤 온 줄·새로 생긴 줄만 차례로 떠오릅니다.
// actions: 줄 동작(RowActions.jsx useTaskActions). 있으면 줄을 밀고 길게 눌러 Mac 작업 메뉴와 같은 일을 해요(없으면 탭으로 열기만, 홈 탭·흐린 지난 목록).
/** Mac 이 꺼졌을 때 흐린 줄의 시트 항목: 같은 작업 시트(rowActions.js taskSheetItems)를 모두 흐리게 */
export const dimSheetItems = (row) => (row ? taskSheetItems(row).items.map((x) => (x.sep ? x : { ...x, disabled: true })) : []);

/** Mac 에 닿지 못할 때 흐린 지난 작업의 시트(에이전트 탭·홈): 제목 아래 그 까닭 한 줄과 흐린 항목. 닫히는 동안은 그대로 보이고, Mac 이 다시 켜지면 닫아요. */
export function DimTaskSheet({ row, remote, onClose }) {
  const { t } = useT();
  const { mac, off } = useMacs(remote);
  const on = !!mac && !off;
  const kept = useRef({ row: null, why: '' });
  if (row && !on) kept.current = { row, why: t(macWhy(remote)) };
  useEffect(() => { if (on && row) onClose(); }, [on, row]); // eslint-disable-line react-hooks/exhaustive-deps
  const { row: shown, why } = kept.current;
  return (
    <Sheet open={!!row && !on} onClose={onClose} title={shown ? shown.name || t('solo.unnamedTask') : ''}>
      <p className="sheet-note">{why}</p>
      <SheetItems items={dimSheetItems(shown)} onPick={() => {}} />
    </Sheet>
  );
}

/** 아직 이름이 없는 작업은 보내지 못한 첫 요청(unsent(key))을 이름으로 */
export const namedRows = (rows, unsent) => rows.map((r) => (r.name ? r : { ...r, name: String(unsent(r.key) || '').replace(/\s+/g, ' ').trim().slice(0, 40) }));

/** Mac 이 꺼진 동안의 줄: 지금 도는지 알 수 없는 표시(도는 고리·지난 시간·백그라운드 작업·이어 할 때)를 빼요 */
export const stillRows = (rows) => rows.map((r) => (r.busy || r.bgTasks || r.limitWait ? { ...r, busy: false, bgTasks: 0, limitWait: null } : r));

// waiting: 내 차례인 작업(Map 세션 키 → 기다리는 종류, lib/soloList.js waitingSessions). 줄 끝에 '승인 기다림'·'답 기다림'.
// title: 있으면 '최근 작업' 대신 이 제목으로 묶어요
export function TaskList({ rows, title = '', onOpen, groupByAgent = false, kinds = [], enter = null, now = Date.now(), actions = null, waiting = null }) {
  const { t } = useT();
  const recent = recentSoloRows(rows);
  const pinned = recent.filter((r) => r.pinned);
  const sorted = recent.filter((r) => !r.pinned);
  const line = (r, held = false) => <TaskRow key={r.key} row={r} held={held} onOpen={onOpen} enter={enter?.(r.key)} actions={actions} wait={waiting?.get(r.key) || ''} now={now} />;
  // 고정한 작업은 두 보기 모두 맨 위에 한 묶음으로(Mac 목록 agentHistoryItems 와 같음)
  const withPinned = (groups) => (
    <StillRows sig={pinned.map((r) => r.key).join(' ')} line=".task-line, .side-row">
      {pinned.length ? <section key="pinned" className="task-group task-pinned"><h2>{t('solo.ui.pinned')} <span>{num(pinned.length)}</span></h2><ul>{pinned.map((r) => line(r, true))}</ul></section> : null}
      {groups}
    </StillRows>
  );
  if (title) return withPinned(<section className="task-group"><h2>{title}</h2><ul>{sorted.map((r) => line(r))}</ul></section>);
  if (groupByAgent) {
    const all = [...kinds, ...agentKinds([...new Set(sorted.map((r) => r.ai))].filter((id) => !kinds.some((k) => k.id === id)).map((id) => ({ id, name: aiName(id) })))];
    return withPinned(all.map(({ id, label }) => ({ id, label, items: sorted.filter((row) => row.ai === id) }))
      .filter((group) => group.items.length)
      .map(({ id, label, items }) => (
        <section key={id} className="task-group"><h2>{label} <span>{num(items.length)}</span></h2><ul>
          {items.map((r) => line(r))}
        </ul></section>
      )));
  }
  return withPinned(sorted.length ? <section className="task-group"><h2>{t('mobile.side.recent')}</h2><ul>{sorted.map((r) => line(r))}</ul></section> : null);
}

// held: '고정한 작업' 묶음 안의 줄(묶음 제목이 이미 말해 핀 그림을 되풀이하지 않아요, Mac 과 같음. 화면 읽기 이름에는 그대로)
// wait: 이 작업이 나를 기다리는 종류(waitKind). 있으면 시각 아래에 '승인 기다림'·'답 기다림'(주의 색), 일하는 중이면 스피너 옆에 지난 시간(Mac 목록과 같은 말, listTail).
const slimFlags = (r, held) => <>{r.pinned && !held ? <Icon.Pin size={13} className="room-flag" /> : null}{r.locked ? <Icon.Lock size={13} className="room-flag" /> : null}{r.routine ? <Icon.Clock size={13} className="room-flag" /> : null}</>;
export function TaskRow({ row: r, held = false, onOpen, enter = null, actions = null, wait = '', now = Date.now() }) {
  const { t } = useT();
  if (r.unsent) actions = null; // Mac 에는 아직 없는 작업(aiDraft.js unsentTasks): 열기만
  const place = r.channel ? r.channel.title : folderName(r.cwd); // 채널 작업 공간으로 옮긴 작업은 폴더 대신 채널 이름(Mac 목록과 같음)
  const name = r.name || t('solo.unnamedTask');
  const when = shortWhen(r.at);
  // 줄에는 플랫폼의 짧은 이름(Claude Code · Codex · Kiro …). 고른 모델(opus·fable 같은)은 여기 쓰지 않아요: 목록이 플랫폼마다 같은 말로 보이게(2026-12-16 소유자, Mac 목록과 같음)
  // 'Code' 는 제품 이름의 일부라 남기고(Claude Code 는 모든 화면에서 같은 이름, 2026-12-20 PH-012) 붙는 말 'CLI'·'GitHub' 만 덜어요.
  const platformLabel = String(aiName(r.ai)).replace(/^GitHub /, '').replace(/ CLI$/, '');
  // 목록 꼬리(Mac 과 같은 말): 한도 기다림("오전 3:40 이어서")·차례 없이 도는 백그라운드 작업("백그라운드 2")
  const queued = !!(r.busy && r.slotWait); // 다른 작업이 끝나기를 기다려 아직 시작하지 않음: 시간을 세지 않고 돌지도 않는 '차례 기다림'(Mac 목록과 같음)
  const tail = sessionStatus({ busy: !!r.busy, unread: !!r.unread, limit: r.limitWait || null, bg: r.busy || !rowFailed(r) ? r.bgTasks || 0 : 0, queued });
  const tailText = tail.state === 'limit' || tail.state === 'bg' ? tail.text : '';
  const waitTail = r.checking ? null : r.unsent ? { kind: 'failed', text: t('mobile.aiHome.unsent'), label: t('mobile.aiHome.unsent') } : tailText ? null : listTail({ wait, busy: !!r.busy, since: r.busyAt, failed: rowFailed(r), queued, now });
  const swipe = actions ? actions.swipeFor(r) : null;
  const label = [name, platformLabel, place, when, tailText, waitTail?.label, r.busy && !tailText && !waitTail && t('mobile.aiHome.busy'), r.unread && t('solo.status.unread'), r.routine && t('session.routine.title'), r.pinned && t('mobile.aiHome.pinned'), r.locked && t('mobile.aiHome.locked'), swipe && t('mobile.rows.hint')].filter(Boolean).join(', ');
  const slim = useSlim();
  const open = () => { haptic('tap'); onOpen(r); };
  const press = useLongPress(() => actions?.openMenu(r), { onTap: open });
  const Row = swipe ? SwipeRow : 'li';
  const rowProps = swipe ? { id: `task:${r.key}`, lead: swipe.lead, trail: swipe.trail, onAct: swipe.onAct, onMenu: swipe.onMenu, menuLabel: swipe.menuLabel } : {};
  if (slim) return <Row className={enter?.className} style={enter?.style} {...rowProps}>
    <SlimLine strong={!!r.unread} name={name} aria-label={label} {...(actions ? press : { onClick: open })} lead={<AgentIcon icon={agentIconOf(r.ai)} label={aiName(r.ai)} size={15} />}
      flags={slimFlags(r, held)} note={tailText ? { kind: tail.state, text: tailText } : waitTail?.text ? waitTail : null} sub={place || platformLabel}
      state={<TaskState kind={(r.busy && !queued) || tail.state === 'bg' ? (waitTail?.kind === 'wait' ? 'wait' : 'run') : waitTail?.kind === 'wait' ? 'wait' : waitTail?.kind === 'failed' ? 'failed' : r.unread ? 'new' : 'idle'} />} />
  </Row>;
  return <Row className={enter?.className} style={enter?.style} {...rowProps}>
    <button type="button" className={`task-line${r.unread ? ' unread' : ''}${r.busy ? ' busy' : ''}`} aria-label={label} {...(actions ? press : { onClick: open })}>
      <span className={`task-symbol ${r.ai}`} aria-hidden="true"><AgentMark ai={r.ai} /></span>
      {/* 채널·DM 줄과 같은 두 줄(DP-07): 첫 줄 이름 · 시각, 둘째 줄 플랫폼·폴더 · 상태. 상태는 늘 둘째 줄 오른쪽 끝 한 자리 */}
      <span className="task-text" aria-hidden="true"><span className="task-row-line"><strong>{glueParticles(name)}</strong><span className="task-when">{r.routine ? <Icon.Clock size={12} /> : null}{when}</span></span><span className="task-row-line sub"><small><span className="task-lead">{r.pinned && !held ? <Icon.Pin size={12} /> : null}{r.locked ? <Icon.Lock size={12} /> : null}<span className="task-ai">{platformLabel}</span></span>{place ? <span className="task-where"><span className="task-dot">·</span>{r.channel ? <Icon.Chat size={13} /> : <Icon.Folder size={13} />}<span className="task-folder">{place}</span></span> : null}</small>
      {/* 일하는 중은 시각 아래 강조색 스피너 하나, 새 답변은 같은 자리의 강조색 점(제목은 굵게). 화면 읽기는 줄 이름의 '진행 중'·'새 답변'으로 들어요. */}
      <span className="task-trailing">{tailText ? <span className={`task-tail ${tail.state}`}>{tail.state === 'limit' ? <Icon.Clock size={12} /> : <i className="ai-task-dot run" />}{tailText}</span>
        : waitTail && waitTail.kind !== 'busy' ? <span className={`task-tail ${waitTail.kind}`}>{waitTail.text}</span>
          : waitTail ? <span className="task-tail busy"><Spinner small accent />{waitTail.text}</span>
            : r.busy ? <Spinner small accent /> : r.unread ? <i className="task-unread" /> : null}</span></span></span>
    </button>
  </Row>;
}

/** 목록 위 기다림 띠: 답을 기다리는 작업이 몇 개인지만 말하고(aiState.js waitingTotal), 누르면 승인 목록이 바로 열려요(2026-12-22 정하신 것 28). 승인 띠와 같은 모양(.ap-strip.inline). 기다리는 작업만 모아 보기는 거르기 시트에 있어요. */
export function WaitBand({ n, onOpen }) {
  const { t } = useT();
  const text = t('mobile.approvals.waitTasks', { n });
  return (
    <button type="button" className="ap-strip inline wait-band" onClick={() => { haptic('tap'); onOpen(); }} aria-label={t('mobile.approvals.pillAria', { text })}>
      <span className="ap-strip-icon" aria-hidden="true"><Icon.Shield size={16} /></span>
      <span className="ap-strip-text"><b>{text}</b></span>
      <span className="ap-strip-go">{t('ai.permit.view')}</span>
    </button>
  );
}

/** 목록 아래의 한 줄 입력창: 누르면 새 작업 화면이 키보드와 함께 열려요. 쓰다 만 글이 있으면 그 글을 보여요 */
function AskBar({ room, label, onOpen }) {
  const { t } = useT();
  const draft = aiDraft(room, room.user?.id, 'new');
  const { text } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const said = text.replace(/\s+/g, ' ').trim();
  return (
    <div className="ask-bar composer-card">
      <button type="button" className="composer-plus" aria-label={t('mobile.aiParts.attach')} onClick={() => { haptic('tap'); onOpen('attach'); }}><Icon.Plus size={20} /></button>
      <button type="button" className={`ask-text${said ? ' said' : ''}`} aria-label={t('solo.newTask')} onClick={() => { haptic('tap'); onOpen('write'); }}>
        <span>{said || t('mobile.aiHome.askShort', { label: label || t('home.board.agentFallback') })}</span><i className="composer-send" aria-hidden="true"><Icon.Up size={17} sw={2.4} /></i>
      </button>
    </div>
  );
}

/** 에이전트 탭의 한 쪽(ListRoot.jsx 가 아래 탭으로 나눔). part: 'task' 에이전트 작업 · 'svc' 서비스 봇. newAsk: 새 작업을 바깥에서 부른 횟수 */
export default function HomeAi({ room, active, onOpen, toast = null, onApprovals = null, onSvcBot = null, onMacGuide = null, part = 'task', newAsk = 0, lost = false }) {
  const { t } = useT();
  // 찾기의 [작업 맡기기]로 왔으면 15초 안에 못 열면 대기 표시를 지워 나중에 뜬금없이 열리지 않게 해요.
  useEffect(() => {
    if (!newTaskAsk.pending) return undefined;
    const t = setTimeout(() => { newTaskAsk.pending = false; }, Math.max(0, 15e3 - (Date.now() - newTaskAsk.at)));
    return () => clearTimeout(t);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const [platformPicked, setPlatform] = useState(() => savedTaskPlatform(room.prefs));
  const [groupByAgent, setGroupByAgent] = useState(() => room.prefs?.get(GROUP_PREF) === '1');
  const choosePlatform = (id) => {
    setPlatform(id);
    room.prefs?.set(PLATFORM_PREF, id);
  };
  const chooseGrouping = (value) => {
    const next = value === 'agent';
    setGroupByAgent(next);
    room.prefs?.set(GROUP_PREF, next ? '1' : '0');
  };
  const svc = part === 'svc';
  const remote = room.remote;
  const looking = useRef(active);
  looking.current = active;
  const { macs, mac, off, gen } = useMacs(remote);
  // 탭에 다시 들어오면 기억해 둔 목록을 첫 그림부터 그립니다(빈 뼈대가 한 번 비치거나 모든 줄이 다시 떠오르지 않게).
  const [rows, setRows] = useState(() => lastSeen.get(`${room.epoch ?? 0}:${mac?.sid || ''}`)?.rows || null);
  const [info, setInfo] = useState(() => lastSeen.get(`${room.epoch ?? 0}:${mac?.sid || ''}`)?.info || null);
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [reading, setReading] = useState(false);
  // 이번에 Mac 에서 받은 정보인지(기억해 둔 목록·정보가 아님). 연결 안내 빈 화면·대화 없음 빈 화면은 받은 응답이 정말 비었을 때만 보여요.
  // 기억해 둔 정보로 "아직 연결한 에이전트가 없어요"가 잘못 보이던 문제(최종 검토 B3).
  const [fresh, setFresh] = useState(false);
  const approvals = React.useContext(ApprovalContext);
  const request = useRef(0);
  const seenKey = (s) => `${room.epoch ?? 0}:${s}`;
  // 보이는 작업 줄이 있는지(당기기가 실패해도 목록을 지우지 않고 짧은 알림 줄로 알려요, U-001)
  const shown = useRef(false);
  // 마지막으로 당긴 때: 당긴 직후 Mac 이 보낸 바뀜 알림으로 다시 받을 때는 머리 아래 막대를 켜지 않아요(당기기 표시와 막대가 함께 움직이던 것, U-119)
  const pulledAt = useRef(0);
  // pull: 당겨서 새로 고침(실패하면 던짐), manual: [다시 시도]. 둘 다 그 자리의 표시가 따로 있어 머리 아래 막대(refreshing)를 켜지 않아요(한 영역에 표시 하나, G1).
  const load = useCallback(async (opts) => {
    const currentSid = remote.mac?.sid;
    if (!currentSid) {
      // 보낼 Mac 에 아직 다시 붙지 않았어요(Mac 앱이 다시 시작되는 중 등). 아무 표시 없이 끝내지 않고, 사람이 한 것이면 까닭을 알려요.
      // Mac 이 다시 켜지면 세대(gen)가 올라 저절로 다시 받아요.
      const why = t('mobile.aiHome.reconnecting');
      if ((opts?.pull && !shown.current) || opts?.manual) setProblem(why);
      if (opts?.pull) throw new Error(why);
      return;
    }
    const id = ++request.current;
    const started = Date.now();
    const key = seenKey(currentSid);
    if (opts?.pull) pulledAt.current = started;
    setRefreshing(!opts?.pull && !opts?.manual && started - pulledAt.current > PULL_QUIET_MS);
    setReading(true);
    try {
      const again = !!(opts?.pull || opts?.manual); // 저절로 읽는 중에 다시 시도하면 앞 물음에 합치지 않아요(Mac 이 새로 읽게)
      const [list, v] = await Promise.all([readMacOnce(remote, `solo.list:${again}`, () => remote.solo.list(again)), readMacOnce(remote, 'info', () => remote.info())]);
      if (id !== request.current || remote.mac?.sid !== currentSid) return;
      // 받는 동안 주기 갱신(15초)이 더 새 목록을 넣었으면 그 목록을 지킵니다.
      const newer = (lastSeen.get(key)?.at || 0) > started;
      if (!newer) setRows(list);
      rememberAgents(v?.ais);
      setInfo(v);
      setFresh(true);
      setProblem('');
      lastSeen.set(key, newer ? { ...lastSeen.get(key), info: v } : { rows: list, info: v, at: Date.now() });
    } catch (e) {
      if (id === request.current && remote.mac?.sid === currentSid) {
        // 당기기가 실패했는데 목록이 보이면 목록은 그대로 두고 짧은 알림 줄만(빈 화면일 때만 '불러오지 못했어요')
        if (!(opts?.pull && shown.current)) setProblem(e);
      }
      if (opts?.pull) throw e;
    }
    finally { if (id === request.current) { setRefreshing(false); setReading(false); } }
  }, [remote, room]); // eslint-disable-line react-hooks/exhaustive-deps
  // 아래로 당겨 새로고침(U-119): 작업 목록과 연결한 플랫폼 모두의 사용 한도.
  // 실패는 칸 안에 붉은 줄을 그리지 않고 짧은 알림 줄 하나로. 작업 목록을 하나도 못 받았으면 '불러오지 못했어요'와 [다시 시도]만 둬요.
  const { bind, indicator, busy: pullBusy } = usePull(() => Promise.all([svc ? svcList.load(true) : load({ pull: true }), refreshLimits(), approvals.refresh?.()]));
  const sid = mac?.sid || '';
  const offline = !mac || off;
  const svcList = useSvcList({ room, mac, offline, gen, active: active && svc });
  // 이 로그인에서 마지막으로 받은 작업 목록(Mac 이 꺼졌을 때 흐리게 보여 줄 것)
  const lastAny = offline ? lastTasks(room) : null;
  const lastRows = lastAny?.rows || null;
  const lastInfo = lastAny?.info || null;
  const { data: limits, refresh: refreshLimits } = useLimitsRefresh(room, sid, active && !offline); // 연결한 플랫폼 모두의 사용 한도(Mac 이 받아 둔 값, Mac 이 꺼져 있거나 옛 Mac 이면 줄을 숨김)
  // 보낼 Mac이 바뀌거나 (다시) 켜질 때, 앱이 앞에 올 때, 이 탭으로 돌아올 때(실행 중 표시가 바뀜) 다시 받습니다.
  // gen: 같은 Mac 이 다시 시작돼 꺼졌다 켜진 것도 셉니다. 짧게 꺼졌다 켜지면 sid·offline 이 그대로라 예전에는 다시 받지 않았어요.
  useEffect(() => {
    const seen = lastSeen.get(seenKey(sid));
    setRows(seen?.rows || null);
    setInfo(seen?.info || null);
    setFresh(false);
    setProblem('');
    if (active && !offline) load();
    return () => { ++request.current; setRefreshing(false); setReading(false); };
  }, [active, sid, offline, load, gen]);
  useEffect(() => {
    if (!active || offline) return undefined;
    room.on('foreground', load);
    // Mac 의 작업 목록이 바뀌면(새 답변·다른 기기에서 읽음) 다시 받아 점을 맞춰요.
    const onSolo = () => load();
    room.remote?.on?.('solo', onSolo);
    return () => { room.off('foreground', load); room.remote?.off?.('solo', onSolo); };
  }, [room, active, offline, load]);

  // 실행 중인 작업이 끝나면 같은 탭에 머물러 있어도 목록을 옮깁니다.
  useEffect(() => {
    if (!active || offline || !rows?.some((r) => r.busy)) return undefined;
    let cancelled = false;
    let timer;
    const refresh = async () => {
      const version = request.current;
      try {
        if (!document.hidden) {
          const list = await remote.solo.list();
          if (!cancelled && version === request.current && remote.mac?.sid === sid) {
            setRows(list);
            // 다른 화면을 다녀와도 끝난 일이 '일하는 중'으로 되돌아 보이지 않게 기억도 고칩니다.
            lastSeen.set(seenKey(sid), { ...lastSeen.get(seenKey(sid)), rows: list, at: Date.now() });
          }
        }
      } catch { /* 일시적인 오류에서는 보던 작업 목록을 유지합니다. */ }
      if (!cancelled) timer = setTimeout(refresh, 15000);
    };
    timer = setTimeout(refresh, 15000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [rows, remote, sid, active, offline]);
  // 줄 동작(P2): Mac 작업 메뉴와 같은 고정·읽음·이름 바꾸기·분기·보관·삭제를 Mac 에 맡겨요(remoteAi solo.*). 하고 나면 목록을 다시 받아요.
  const taskActions = useTaskActions({ remote, toast, onOpen, reload: () => load() });
  const kinds = agentKinds(info?.ais);
  const connectedKinds = chipKinds(kinds, info?.ais);
  // 고른 에이전트가 연결이 끊겼으면 '전체'로 봐요(Mac 정보를 받기 전에는 고른 값 그대로).
  const platform = platformPicked === 'all' || !info?.ais || connectedKinds.some((k) => k.id === platformPicked) ? platformPicked : 'all';
  // 첫 요청이 Mac 에 닿지 않은 작업은 Mac 의 목록에 없어 폰이 그려요: 어느 Mac 을 보든, 꺼져 있든 쓴 글을 다시 볼 수 있게
  const unsentAll = useSyncExternalStore(useCallback((fn) => onUnsent(room, fn), [room]), () => unsentTasks(room, room.user?.id), () => unsentTasks(room, room.user?.id));
  const unsent = unsentAll.filter((r) => !(offline ? lastRows : rows)?.some((x) => x.key === r.key));
  useEffect(() => { if (rows) taskListed(room, room.user?.id, rows.map((r) => r.key)); }, [room, rows]);
  // 그 작업의 Mac 으로 바꿔 열어요(보는 동안만, 알림으로 열 때와 같음 MobileApp.jsx)
  const openTask = (r) => {
    if (r.unsent && remote.mac?.sid !== r.mac && macs.some((m) => m.sid === r.mac)) remote.pickMac(r.mac, { keep: false });
    onOpen(r);
  };
  const listed = rows && namedRows(rows, (key) => aiDraft(room, room.user?.id, `solo:${key}`).failed[0]?.text);
  const named = listed || (problem && unsent.length) ? [...(listed || []), ...unsent] : null;
  const visibleRows = named && (platform === 'all' ? named : tasksOnPlatform(named, platform));
  const counts = platformCounts(named || []); // 거르기 시트의 고른 플랫폼 줄에만 보이는 작업 수(Mac 에이전트 목록의 칩과 같은 규칙, D19)
  shown.current = !offline && !!visibleRows?.length;
  const enter = useArrivals(rows?.map((r) => r.key), !!rows);
  const taskApprovals = taskAsks(approvals.list); // 서비스 봇의 승인은 서비스 봇 쪽 줄과 그 봇 화면에
  const visibleApprovals = platform === 'all' ? taskApprovals : tasksOnPlatform(taskApprovals, platform);
  // 내 차례인 작업(세션 키 → 기다리는 종류): 줄 끝 꼬리표와 위 띠의 개수(단계 C G2)
  const waiting = waitingSessions(taskApprovals.map((a) => ({ ...a, roomId: a.scope?.kind === 'solo' ? a.scope.key : null })));
  const waitingRows = (visibleRows || []).filter((r) => waiting.has(r.key));
  const openApprovals = () => { if (onApprovals) onApprovals(); else approvals.open(approvals.list[0].id); };
  const [gathered, setGathered] = useState(false); // 기다리는 작업만 모아 보기(거르기 시트에서 켜요)
  const gather = gathered && waitingRows.length > 0;
  const platformName = platform === 'all' ? t('home.board.agentFallback') : kinds.find(k => k.id === platform)?.label || aiName(platform);
  // Mac은 켜져 있는데 연결한 에이전트가 하나도 없음(지난 대화·승인 요청도 없음): 고르기 칸 대신 연결 안내 빈 화면을 둡니다.
  const noAgents = !offline && fresh && !!info && !problem && !connectedKinds.length && !named?.length && !taskApprovals.length;
  useConnectWatch(remote, active && noAgents, load);
  // Mac 이 아직 읽지 못한 플랫폼(고른 것만): 줄이 없어도 "작업이 없어요"라고 하지 않고, 읽지 못했으면 실패로 · 읽는 중이면 뼈대로
  const unread = (ids) => (offline || problem ? [] : (ids || []).filter((id) => platform === 'all' || id === platform));
  const failedOf = unread(rows?.failed);
  // 이번에 받기 전에는 기억해 둔 빈 목록으로 빈 화면을 단정하지 않고 뼈대를 둬요.
  const waitingFirst = !offline && !problem && (!rows || (!fresh && !named.length) || (!visibleRows.length && !failedOf.length && unread(rows.waiting).length > 0));
  const showFilters = !offline && !noAgents;
  // Mac 이 꺼졌을 때 흐린 지난 목록의 줄: 밀기 없이 누르기·길게 누르기 모두 흐린 작업 시트(U-123)
  const [dimRow, setDimRow] = useState(null);
  const dimActions = { swipeFor: () => null, openMenu: setDimRow };
  const [startAsk, setStartAsk] = useState({ n: 0 }); // 새 작업을 부른 횟수와 여는 자리: StartBox 가 시트를 열어요
  const started = useRef(null); // 새 작업 시트가 보는 Mac: 쓰는 동안 Mac 이 꺼져도 시트가 갑자기 사라지지 않게 마지막 것을 그대로 둬요
  const [writing, setWriting] = useState(false); // 시트가 열려 있음: 그 Mac 만 꺼져 다른 Mac 으로 넘어가도 쓰던 시트를 바꾸지 않아요
  if (!offline && !(writing && started.current && started.current.sid !== sid)) started.current = { sid, info };
  const startOff = offline || started.current?.sid !== sid;
  // 쓰는 중에 다른 Mac 이 깨어나 '자동'이 그쪽으로 넘어가면, 시트를 닫을 때까지 쓰던 Mac 을 잡아 둬요
  const lent = useRef(false);
  useLayoutEffect(() => {
    const own = started.current?.sid;
    if (writing && own && own !== sid && !remote.picked && macs.some((m) => m.sid === own && m.online)) { lent.current = true; remote.pickMac(own, { keep: false }); }
    if (!writing && lent.current) { lent.current = false; remote.returnMac?.(); }
  }, [writing, sid, macs, remote]);
  // 켜진 Mac 을 아직 못 봤으면 시트가 없어요: Mac 이 없으면 연결 안내로, 꺼져 있으면 그 말만
  // at: 'write' 바로 쓰게 키보드까지, 'attach' 붙일 것 고르기부터
  const newTask = (at = 'write') => {
    if (started.current) setStartAsk((x) => ({ n: x.n + 1, at }));
    else if (neverMac(remote) && onMacGuide) onMacGuide();
    else toast?.(t(lost ? 'mobile.mac.unknown' : macWhy(remote)), 'note');
  };
  useEffect(() => { if (newAsk) newTask(); }, [newAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const [viewOpen, setViewOpen] = useState(false); // 거르기 단추의 시트(에이전트 · 정렬, B7)
  // 머리 줄 아래 막대: 이미 보이는 목록을 다시 받을 때만, 300ms 를 넘을 때부터(최소 500ms). 당기는 중·처음 받기(뼈대)·Mac 꺼짐에는 숨어요.
  const bar = useShownWhile(loadIndicator({ hasData: svc ? !!svcList.bots : !!rows && !waitingFirst, pullBusy, refreshing: svc ? svcList.loading : refreshing, offline }) === 'bar');
  const viewSections = <>
          {/* 연결한 에이전트가 하나여도 다른 것을 골라 둔 상태면 '전체'로 돌아갈 수 있게 보여요 */}
          {connectedKinds.length > 1 || platform !== 'all' ? (
            <Section title={t('mobile.aiHome.agentsTitle')}>
              {/* 플랫폼 줄은 아이콘 + 이름, 고른 줄만 작업 수도(D19, Mac 에이전트 목록의 칩과 같은 수 platformCounts) */}
              {[{ id: 'all', label: t('bots.homeKind.all') }, ...connectedKinds].map((k) => {
                const on = platform === k.id;
                const n = k.id === 'all' ? counts.all : counts.by.get(k.id) || 0;
                return (
                  <Choice key={k.id} name="task-platform" checked={on} onSame={() => setViewOpen(false)} onChange={() => { choosePlatform(k.id); setViewOpen(false); }}
                    label={on ? <>{k.label}<span className="task-pick-n">{num(n)}</span></> : k.label}
                    hint={k.off ? t('chat.fmt.notConnected') : ''} lead={k.id === 'all' ? null : <AgentIcon icon={agentIconOf(k.id)} label={k.label} tile size={16} />} />
                );
              })}
            </Section>
          ) : null}
          <Section title={t('mobile.aiHome.sortTitle')}>
            <Choice name="task-sort" checked={!gather && !groupByAgent} onSame={() => setViewOpen(false)} onChange={() => { setGathered(false); chooseGrouping('recent'); setViewOpen(false); }} label={t('solo.ui.byRecent')} />
            <Choice name="task-sort" checked={!gather && groupByAgent} onSame={() => setViewOpen(false)} onChange={() => { setGathered(false); chooseGrouping('agent'); setViewOpen(false); }} label={t('solo.ui.byAgent')} />
            {waitingRows.length ? <Choice name="task-sort" checked={gather} onSame={() => setViewOpen(false)} onChange={() => { setGathered(true); setViewOpen(false); }} label={<>{t('mobile.aiHome.waitGroup')}<span className="task-pick-n">{num(waitingRows.length)}</span></>} /> : null}
          </Section>
  </>;
  const filterBtn = <ListFilter label={t('mobile.side.filter')} on={platform !== 'all' || gather || groupByAgent} open={viewOpen} setOpen={setViewOpen}>
    {viewSections}
  </ListFilter>;
  return (
    <div className="screen tab-screen task-screen">
      {started.current && !svc ? <StartBox lost={lost} key={started.current.sid} ask={startAsk} sid={started.current.sid} room={room} remote={remote} info={started.current.info} offline={startOff} onWriting={setWriting} limits={startOff ? null : limits} refreshLimits={refreshLimits} platform={platform} toast={toast} onStarted={(r) => { if (looking.current) onOpen(r); }} /> : null}
      <div className={`load-bar${bar ? ' on' : ''}`} {...(bar ? { role: 'progressbar', 'aria-label': t('mobile.aiHome.reloadAria') } : { 'aria-hidden': 'true' })} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        {mac && !off && macs.length < 1 ? null : <section className="task-group side-mac"><h2>{t('mobile.side.devices')}</h2><MacLine remote={remote} macs={macs} mac={mac} off={off} lost={lost} onGuide={onMacGuide} /></section>}
        {svc ? <SvcList list={svcList} offline={offline} asks={approvals.list} onOpen={onSvcBot} /> : <>
        {/* 기다림 띠: 거르기로 가려진 작업도 세요(서비스 봇의 확인은 서비스 봇 칸의 점과 줄에). 누르면 그 수만큼의 승인 목록이 바로 열려요 */}
        {waitingRows.length ? null : taskApprovals.length && !offline && !visibleApprovals.length ? (
          <section className="task-approvals" aria-label={t('home.board.cardWait')}>
            <WaitBand n={waitingTotal(taskApprovals)} onOpen={openApprovals} />
          </section>
        ) : visibleApprovals.length ? (
          <section className="task-approvals" aria-label={t('home.board.cardWait')}>
            {/* 목록에 없는 작업의 요청(목록을 아직 받지 않았거나 Mac 이 꺼짐)도 같은 목록으로 */}
            <ApprovalStrip inline list={taskApprovals} right={<Remain expiresAt={taskApprovals[0].expiresAt} />}
              onOpen={openApprovals} />
          </section>
        ) : null}
        {!offline && (problem || (failedOf.length && !visibleRows?.length)) ? <ErrorState error={problem || null} onRetry={() => load({ manual: true })} /> : null}
        {failedOf.length && visibleRows?.length ? <FailRow above text={(failedOf.length > 1 ? t('solo.ui.listReadFailed', { error: '' }) : t('solo.ui.listReadFailedOf', { name: aiName(failedOf[0]), error: '' })).trim()} onRetry={() => load({ manual: true })} /> : null}
        {waitingFirst ? <Skeleton rows={4} kind="agents" /> : null}
        {active && reading && !offline && !problem ? <MacWaitNotice mac={mac} /> : null}
        {showFilters && !waitingFirst ? filterBtn : null}
        {noAgents ? (
          <Empty icon="Bot" title={t('mobile.aiHome.noAgentsTitle')}>
            {t('mobile.aiHome.noAgentsBody')}
          </Empty>
        ) : null}
        {!offline && !noAgents && !waitingFirst && visibleRows?.length === 0 && !problem && !failedOf.length ? (
          <Empty icon="Layers" title={platform === 'all' ? t('mobile.aiHome.noTasksAll') : t('mobile.aiHome.noTasksOf', { name: platformName || t('mobile.aiHome.thisAgent') })}
            />
        ) : null}
        {!offline && gather ? (
          <div className="list-swap" key="waiting">
            <section className="task-group task-wait-group">
              <h2>{t('mobile.aiHome.waitGroup')} <span>{num(waitingRows.length)}</span><button type="button" className="task-wait-all" onClick={() => { haptic('tap'); setGathered(false); }}>{t('mobile.aiHome.showAll')}</button></h2>
              <ul>{recentSoloRows(waitingRows).map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} actions={taskActions} wait={waiting.get(r.key)} />)}</ul>
            </section>
          </div>
        ) : null}
        {!offline && !gather && visibleRows?.length > 0 ? <div className="list-swap" key={`${platform}:${groupByAgent ? 'agent' : 'recent'}`}><TaskList rows={visibleRows} groupByAgent={groupByAgent} kinds={kinds} onOpen={openTask} enter={enter} actions={taskActions} waiting={waiting} /></div> : null}
        {!offline ? taskActions.elements : null}
        {/* Mac 을 쓴 적이 없는 사람: 텅 비워 두지 않고, 다음에 할 일(Mac 연결)로 가는 길을 둬요 */}
        {offline && neverMac(remote) && !unsent.length && !lastRows?.length ? <Empty icon="Layers" title={t('mobile.aiHome.noTasksAll')} primary={onMacGuide ? { label: t('mobile.mac.guide'), onClick: onMacGuide } : null} /> : null}
        {/* Mac 이 꺼져 있으면 마지막으로 받은 목록을 그대로 읽을 수 있게 둬요(가운데 상자 없이, B7). 목록이 통째로 사라지지 않게(점검 PX-052).
            줄을 누르거나 길게 누르면 같은 작업 시트를 흐린 항목으로 열어요(U-123). 까닭은 머리와 시트 제목 아래의 'Mac 꺼짐' 한마디로만(소유자 결정 D-39). */}
        {/* 폰에만 있는 작업은 Mac 이 꺼져 있어도 열어 쓴 글을 볼 수 있어, 흐린 지난 목록 위에 제목을 따로 두고(날짜 제목이 두 번 나오지 않게) */}
        {offline && unsent.length ? <TaskList title={t('mobile.aiHome.onPhone')} rows={unsent} onOpen={openTask} enter={() => false} /> : null}
        {offline && lastRows?.length ? (
          <div className="task-offline">
            <TaskList rows={stillRows(lastRows)} groupByAgent={groupByAgent} kinds={agentKinds(lastInfo?.ais)} onOpen={setDimRow} enter={() => false} actions={dimActions} />
          </div>
        ) : null}
        </>}
        <DimTaskSheet row={dimRow} remote={remote} onClose={() => setDimRow(null)} />
      </div>
      {svc || (!started.current && neverMac(remote)) ? null : <AskBar room={room} label={(platform === 'all' ? connectedKinds.find((k) => !k.off) || connectedKinds[0] : kinds.find((k) => k.id === platform))?.label || ''} onOpen={newTask} />}
    </div>
  );
}

/**
 * 새 작업 시트의 플랫폼 칩을 누르면 열리는 칸(제목 "플랫폼 · 모델 · 추론 강도"): 플랫폼 줄(아이콘과 이름, D12) → 그 플랫폼의 모델 목록 → 추론 강도 막대.
 * 모델·추론 강도는 작업 화면 입력칸의 칩(AiTaskMeter TaskPlatformChip)과 같은 ModelPane 이라 고르는 움직임·맨 위 값 규칙(고르지 않으면 맨 위 모델)이 같아요.
 * withEffort 가 false 면(옛 Mac: 새 작업에 추론 강도를 받지 않음) 막대를 숨겨요.
 */
export function StartPlatformPane({ available, ais, connection, sel, withEffort, busy = false, onAgent, onPick, only = '' }) {
  const { t } = useT();
  const choices = (Array.isArray(ais) ? ais.find((x) => x.id === connection)?.choices : null) || [];
  return (
    <>
      {only === 'model' ? null : <div role="radiogroup" aria-label={t('ai.chat.platformHead')}>
        {only ? null : <PaneHead label={t('ai.chat.platformHead')} />}
        {available.map((row) => (
          <PickRow key={row.id} role="radio" icon={<AgentIcon icon={agentIconOf(row.id)} label={row.label} size={18} />} label={row.label} checked={row.id === connection}
            hint={!only && row.id === connection ? t('ai.setup.now') : ''} disabled={busy} onClick={() => { if (only || row.id !== connection) onAgent(row.id); }} />
        ))}
      </div>}
      {only !== 'agent' && connection && (only || choices.length > 0) ? (
        <>
          {only ? null : <hr className="bs-sep" />}
          {/* 작업 화면 칩과 같은 모델 목록·추론 강도 막대. 고른 값은 시작할 때 함께 보내요 */}
          <ModelPane ai={connection} ais={ais} opts={sel} save={onPick} withEffort={withEffort} name="start-model" head={!only} />
        </>
      ) : null}
    </>
  );
}

/**
 * 새 작업 시트가 처음 고른 값(순수): 새 작업에 추론 강도를 받는 Mac(info.startEffort)이면 그 플랫폼에서 마지막으로 고른 모델·추론 강도(ais[].last, D20. lastEffort: 고른 모델에 단계가 없어도 기억한 강도),
 * 시트에서 고른 것이 있으면 그것. 옛 Mac 이면 모델만(처음 '', 맨 위 모델로 보임). → { withEffort, sel: { model, effort } }
 */
export function startPick(info, kind, picks = {}) {
  const withEffort = !!info?.startEffort;
  const last = withEffort ? info?.ais?.find((x) => x.id === kind)?.last : null;
  const base = { model: typeof last?.model === 'string' ? last.model : '', effort: [last?.lastEffort, last?.effort].find((v) => typeof v === 'string' && v) || '' };
  return { withEffort, base, sel: picks[kind] || base };
}

/**
 * 새 작업 시트의 승인 방식(순수, PH-018): 새 작업에 승인 방식을 받는 Mac(info.startMode)이고 그 플랫폼이 시작할 값(ais[].last.mode)을 알려 줬을 때만 칩을 그려요.
 * shown: 칩에 보일 값(시트에서 고른 것, 없으면 Mac 이 알려 준 값), send: 시작할 때 보낼 값(Mac 이 알려 준 값과 다르게 고른 때만, 아니면 undefined).
 * 보호를 크게 낮추는 방식은 확인을 다시 보는 Mac(info.startConfirm, "폰에서도 승인 받기"를 끄면 없음)에만 물어보고 골라요(StartModeChip wide).
 * folder: 고른 폴더('' 는 기본 작업 폴더). Codex 는 폴더 신뢰에 따라 실제 값이 달라요(last.modes, 옛 Mac 은 없음).
 */
export function startMode(info, kind, modes = {}, folder = '') {
  const start = info?.startMode ? info?.ais?.find((x) => x.id === kind)?.last : undefined;
  const last = start?.modes?.[folder || info?.defaultFolder] || start?.mode;
  if (typeof last !== 'string') return { on: false, shown: '', send: undefined };
  const shown = typeof modes[kind] === 'string' ? modes[kind] : last;
  return { on: true, shown, send: shown !== last ? shown : undefined };
}

/**
 * 새 대화 시트: 플랫폼·모델·추론 강도·폴더를 고르고 첫 부탁을 보낸 뒤 그 대화로 넘어갑니다.
 * 플랫폼 칩의 시트는 작업 화면 입력칸의 칩(AiTaskMeter TaskPlatformChip)과 같은 부품·같은 움직임: 플랫폼 줄(아이콘과 이름, D12) → 모델 목록 → 추론 강도 막대(ModelPane).
 * 처음 고른 값은 그 플랫폼에서 마지막으로 고른 모델·추론 강도(Mac 이 info 의 ais[].last 로 알려 줌, D20)이고, 시작할 때 고른 값을 함께 보내요(solo.start 의 model·effort).
 * Mac 은 그 작업에 적고 플랫폼마다 마지막 값으로 기억해요(Mac 새 작업 화면의 칩과 같은 길). 옛 Mac(startEffort 없음)은 모델만 받아 추론 강도 막대를 숨겨요.
 * 승인 방식 칩·그림 붙이기(PH-018, Mac 새 작업 화면과 같은 줄): 승인 방식은 바꿨을 때만 solo.start 의 mode 로 보내고(옛 Mac 은 칩을 그리지 않음),
 * 그림은 첫 요청(solo.send)에 붙여요(작업 입력칸과 같은 128KB 한도).
 * 여러 파일(PH-018 후속): 새 Mac(info.attach)이면 [파일 첨부]로 Mac 새 작업 화면과 같은 종류·한도(파일 하나 attach.size, 한 번에 attach.count 개)를 첨부하고,
 * 시작할 때 Mac 에 조각으로 올린 뒤 첫 요청에 함께 넣어요(진행은 아래 줄, 실패하면 어느 파일인지 알림). 옛 Mac 은 그림 한 장 그대로.
 */
/**
 * 새 작업 시트를 열 때 고른 것(순수): 쓰던 글·파일이 있거나(writing) 고른 것을 바꿔 둔 채 닫았으면 에이전트·폴더·모델·승인 방식이 그대로예요.
 * 승인 방식과 그 확인은 쓰던 것이 있을 때만 이어 써요(덜 묻는 방식이 다음 새 작업에 말없이 남지 않게, plainStart).
 * 그 밖에는 보던 에이전트(platform, 없으면 맨 앞)부터 새로. 고른 것은 같은 Mac(sid)에서만 이어 써요(폴더와 연결이 Mac 마다 달라요).
 * 쓰던 글이 있으면 다른 Mac 에서 고른 것도 others 에 남겨, 그 Mac 으로 돌아오면 그대로예요(남은 글이 다른 폴더에서 시작되지 않게).
 */
export function startOn(start, sid) {
  if (!start || start.sid === sid) return start || null;
  const { others = {}, ...was } = start;
  const { [sid]: back, ...rest } = others;
  return { ...(back || { sid }), others: { ...rest, [was.sid]: was } };
}
export function openStart(start, { sid, agents, platform, writing }) {
  if (!writing) start = plainStart(start);
  const here = writing ? startOn(start, sid) : start?.sid === sid ? start : null;
  const keep = writing && here?.others ? { others: here.others } : {};
  const mine = here && (here === start || here.ai) ? here : null; // 이 Mac 에서 아직 고른 것이 없으면 새로
  if (mine && !agents.length) return mine; // Mac 정보를 아직 받지 못함: 받은 뒤에 봐요
  if (mine && agents.includes(mine.ai) && (writing || (mine.changed && mine.from === platform))) return mine;
  return { sid, ai: agents.includes(platform) ? platform : agents[0] || '', from: platform, ...(mine && writing ? { folder: mine.folder, changed: true } : {}), ...keep };
}

/** 새 작업 시트를 열 때: 고른 것을 정한 뒤에 AI에게 묻기에서 맡기지 못하고 남은 글을 옮겨요(넘어온 글이 쓰던 글로 보여, 버려 둔 승인 방식이 붙지 않게) */
export function beginTask(room, draft, { sid, agents, platform }) {
  const left = draft.snapshot();
  draft.set('start', openStart(left.start, { sid, agents, platform, writing: writingIn(left) }));
  takeHandoff(room, room.user?.id);
}

/** 시작할 폴더: 고른 것, 고르지 않았으면 맨 앞(기본 작업 폴더). 고른 것이 목록에 없으면 undefined */
export const startFolder = (folder, opts) => (folder === undefined ? opts[0]?.value : opts.find((o) => o.value === folder)?.value);

export { attachLimits }; // 한도 읽기는 작업·채널 입력칸과 같이 써서 aiState.js 에 있어요

/**
 * 연결 안내("아직 연결한 에이전트가 없어요")가 보이는 동안만 Mac 에 조용히 물어, Mac 에서 연결하고 오면 저절로 바뀌게 해요(당기거나 다시 열지 않아도 됨).
 * 연결 상태만 읽어요. 못 받으면 다음 차례에 다시 물어요.
 */
export function useConnectWatch(remote, on, onConnected, ms = 10_000) {
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const v = await remote.info().catch(() => null);
      if (alive && v && chipKinds(agentKinds(v.ais), v.ais).length) onConnected();
    }, ms);
    return () => { alive = false; clearInterval(timer); };
  }, [remote, on, onConnected, ms]);
}

const START_OPS = ['review', 'init']; // 첫 요청으로도 되는 앱 명령(압축할 대화는 아직 없어요)

function StartBox({ ask = { n: 0 }, lost = false, room, remote, sid, info, offline = false, onWriting, limits, refreshLimits, platform, toast = null, onStarted }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  // 맡길 일과 붙인 파일: 시트를 닫거나 다른 탭·다른 Mac 을 보고 와도 남고, 앱을 껐다 켜도 남고, 보내거나 로그아웃하면 지워요(aiDraft.js)
  const draft = aiDraft(room, room.user?.id, 'new');
  // sending·filing(파일을 보내는 진행 { n, total, pct })도 여기에: Mac 이 다시 켜지며 이 칸이 새로 그려져도 보내는 중이라 두 번 누를 수 없어요
  const { text, start, sending: busy, filing } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const setText = (v) => draft.set('text', v);
  // 고른 에이전트·폴더, 플랫폼마다 고른 { model, effort }(picks)와 승인 방식(modes, PH-018)도 글과 함께 남아요(PA5-02: 남은 글이 다른 폴더에서 시작되지 않게).
  // 고르지 않은 플랫폼은 Mac 이 알려 준 마지막 값이에요.
  // sure: 플랫폼마다 보호를 크게 낮추는 방식인지 물어 [바꾸기]를 받은 값
  const { ai: connection = '', folder, picks = {}, modes = {}, sure = {} } = start?.sid === sid ? start : {};
  const choose = (patch) => draft.set('start', (cur) => { const now = { from: platform, ...startOn(cur, sid), sid }; return { ...now, ...(typeof patch === 'function' ? patch(now) : patch), changed: true }; });
  const [pickOpen, setPickOpen] = useState(false); // 모델 칩의 시트
  const [agentOpen, setAgentOpen] = useState(false); // 에이전트 칩의 시트(고르면 바로 닫혀요)
  const [error, setError] = useState('');
  const kind = connection;
  const ai = info?.ais?.find(x => x.id === kind);
  const available = agentKinds(info?.ais).filter(row => info.ais.some(entry => entry.id === row.id && entry.ok));
  const label = available.find(entry => entry.id === connection)?.label || t('home.board.agentFallback');
  const opts = folderOptions(info);
  // 고른 폴더가 Mac 의 목록에서 빠졌으면 다른 폴더로 바꾸지 않고 다시 고르게 해요(고르기 전에는 시작하지 않음)
  const value = startFolder(folder, opts);
  const { withEffort, base, sel } = startPick(info, kind, picks); // withEffort: 새 작업에 추론 강도를 받는 Mac
  const selectedModel = sel.model;
  const modelShown = modelText(info?.ais, connection, withEffort ? sel : { model: selectedModel }); // Mac 이 모델 목록을 주지 못했으면 ''
  const pick = async (patch) => { choose((cur) => ({ picks: { ...cur.picks, [kind]: { ...(cur.picks?.[kind] || base), ...patch } } })); return true; };
  const changeAgent = id => { choose({ ai: id }); setError(''); };
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const listRef = useListInput(); // 맡길 일 칸의 목록 자동 서식(@app/lib/useListInput.js)
  const mode = startMode(info, kind, modes, value);
  const pickMode = (v, more) => choose((cur) => ({ modes: { ...cur.modes, [kind]: v }, sure: { ...cur.sure, [kind]: more?.confirm ? v : undefined } }));
  const [askMode, setAskMode] = useState(0); // "/" 목록에서 승인 방식을 고르면 칩의 시트를 열어요
  // 첫 요청에 붙일 그림 하나(작업 입력칸과 같은 부품·같은 128KB 한도, Mac 새 작업 화면의 첨부, PH-018). 보낼 수 없는 파일은 아래 오류 줄에 까닭
  const { image, setImage, pick: pickImage } = useAiImage((why) => { haptic('bad'); setError(why); }, draft);
  const fileLimits = attachLimits(info);
  const attach = useAiFiles(fileRoom(fileLimits, !!image) || { size: 0, count: 0 }, (why) => { haptic('bad'); setError(why); }, draft);
  const field = useRef(null); // 맡길 일 칸
  const setField = useCallback((el) => { field.current = el; listRef(el); }, [listRef]);
  const paste = useImagePaste(field, { owner: draft, onImages: (list) => { if (busy) return; setError(''); if (fileLimits) attach.add(list); else pickImage(list[0]); }, onProblem: (why) => { haptic('bad'); setError(why); } });
  const openModel = () => setPickOpen(true);
  const slash = useSlash({
    remote, ai: kind, place: open && !busy && ai?.ok && value !== undefined ? { ai: kind, folder: value } : null, text, setText, input: field, ops: START_OPS,
    acts: { model: openModel, effort: openModel, ...(mode.on ? { mode: () => setAskMode((n) => n + 1), ...(kind === 'claude' ? { plan: () => pickMode('plan') } : {}) } : {}) },
  });
  // 글 없이 사진·파일만 맡길 수도 있어요(작업 입력칸과 같음). 1.0.97 까지의 Mac 은 글이 있어야 받아서, 누르면 까닭을 알려요
  const bare = !text.trim() && (attach.files.length > 0 || !!image);
  const canStart = !offline && !busy && (bare || !!text.trim()) && value !== undefined && ai?.ok && remote.mac?.sid === sid;
  const oldMac = (attach.files.length && !fileLimits) || (bare && !fileLimits?.noText) ? 'mobile.mac.needsUpdate' : ''; // 이 Mac 이 받지 못하는 것(누르면 까닭)
  const ready = canStart && !oldMac;
  // 다시 시도(감사 P2-4): 그 작업에 Mac 이 이미 받아 준 첨부 번호를 파일마다 기억해 다시 올리지 않아요. batch 는 이 보내기 묶음의 번호
  // (다시 시도해도 같음, 시트를 새로 열거나 작업이 바뀌면 새 번호 → Mac 이 보내지 않은 옛 묶음을 지움)
  const uploaded = useRef(null); // { key, batch, ids: Map(첨부 타일 key → 첨부 번호) }
  const attached = (key) => {
    if (!fileLimits) return image ? { image: { name: image.name, bytes: image.bytes, placeOk: image.placeOk } } : undefined;
    const list = image ? [...attach.files, image] : attach.files; // 옛 Mac 을 보다가 붙인 그림도 함께
    if (!list.length) return undefined;
    if (uploaded.current?.key !== key) uploaded.current = { key, batch: newBatch(), ids: new Map() };
    const memo = uploaded.current;
    const onProgress = ({ file, files, sent, total }) => draft.set('filing', { n: file + 1, total: files, pct: total ? Math.floor((sent * 100) / total) : 100 });
    const onUploaded = (i, id) => { if (list[i]) memo.ids.set(list[i].key, id); };
    return { files: list.map((x) => ({ name: x.name, blob: x.blob, image: x.image, placeOk: x.placeOk, ...(memo.ids.has(x.key) ? { id: memo.ids.get(x.key) } : {}) })), onProgress, onUploaded, batch: memo.batch };
  };
  const send = async () => {
    if (canStart && !ready) { haptic('bad'); setError(t(oldMac)); return; }
    if (!ready || draft.snapshot().sending) return; // 다시 그리기 전에 두 번 눌러도 한 번만
    draft.set('sending', true);
    const body = toWire(text).trim(); // 글머리표 "• " 는 마크다운 "- " 로
    setError('');
    const items = image ? [...attach.files, image] : attach.files;
    const why = (e) => (e?.file ? t('mobile.aiParts.fileSendFailed', { name: e.file, reason: errorText(e) }) : errorText(e));
    const forgot = (e) => { if (e?.code === 'bad_request' && !e?.file) uploaded.current = null; }; // Mac 이 받아 둔 번호를 찾지 못함(30분 지남·Mac 다시 켬): 다음엔 다시 올려요
    try {
      if ((await draft.ready(items)).length < items.length) return false; // 위치가 남아 붙이지 않겠다고 한 파일이 빠졌어요: 남은 것을 보고 다시 누르게
      if (selectedModel && !info?.agentSessionModels) throw new Error(t('mobile.mac.needsUpdate'));
      const cwd = value === '' ? info.defaultFolder : value || '';
      // 보내지 못하면 작업은 이미 있으니 글을 그 작업의 실패 줄로 옮기고 그 작업을 열어요(↻ 로 다시 보냄, 받은 첨부 번호도 이어 써요)
      const { key, own, sent, here } = await startTask({
        room, remote, sid, from: draft, ai: kind, cwd, files: attached, c: { body, typed: text, list: attach.files, img: image },
        settings: JSON.stringify([kind, value, selectedModel, withEffort ? sel.effort : null, mode.send ?? null]),
        create: () => remote.solo.start(kind, value, withEffort || info?.agentSessionModels ? selectedModel : undefined, withEffort ? sel.effort : undefined, mode.send, mode.send !== undefined && sure[kind] === mode.send),
        why: (e) => { forgot(e); return why(e); },
      });
      if (!sent) { haptic('bad'); own.attach.memo = uploaded.current?.key === key ? { sid, batch: uploaded.current.batch, ids: uploaded.current.ids } : null; }
      uploaded.current = null;
      // 옮겼으면 바로 비워요(그사이 다른 Mac 을 골랐어도 보낸 글이 남지 않게). 그동안 새로 고친 글은 두어요
      if (draft.snapshot().text === text) { setText(''); setImage(null); attach.clear(); if (sent) draft.forget(items); draft.set('start', null); }
      // 그사이 다른 Mac 을 보게 됐으면 열지 않아요(다른 화면으로 갔을 때도, onStarted): 작업은 목록에 있어요
      if (here) onStarted({ key, ai: kind, ...(selectedModel ? { model: selectedModel } : {}), name: body.slice(0, 40), cwd, mac: sid });
      return true;
    } catch (e) {
      if (e?.code === 'consent_declined' || e?.code === 'cancelled') return false; // 보내지 않기로 했어요: 글은 입력칸에 그대로
      haptic('bad');
      forgot(e);
      if (alive.current) setError(why(e)); else toast?.(why(e), 'bad');
      return false;
    } finally { draft.set('sending', false); draft.set('filing', null); }
  };
  // 이 칸이 새로 그려지기 전에 보내던 것이 끝나 비었으면 시트를 닫아요
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy && !text && !image && !attach.files.length) setOpen(false);
    wasBusy.current = busy;
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const begin = () => {
    // 처음부터 에이전트를 고른 채로 엽니다(보던 에이전트 → 맨 앞). 비워 두면 연결 문제가 없는데도 "연결을 확인해 주세요"가 보였습니다.
    const { from } = newTaskAsk;
    newTaskAsk.from = null;
    const kept = writingIn(draft.snapshot()); // 쓰던 글이 있으면 그 글에 고른 것 그대로
    beginTask(room, draft, { sid, agents: available.map((x) => x.id), platform });
    uploaded.current = null;
    if (from && !kept && available.some((x) => x.id === from.ai)) choose({ ai: from.ai, folder: opts.find((o) => (o.value || info?.defaultFolder) === from.folder)?.value });
    setError('');
    setOpen(true);
  };
  // 시트를 연 뒤에 Mac 정보가 온 경우(Mac 을 막 다시 켰을 때 등)에도 그때 미리 고릅니다. 실기기에서 '에이전트 선택'으로 비어 있었음.
  const firstAvailable = available.find(entry => entry.id === platform)?.id || available[0]?.id || '';
  useEffect(() => { if (open && !connection && firstAvailable) draft.set('start', (cur) => ({ from: platform, ...startOn(cur, sid), sid, ai: firstAvailable })); }, [open, connection, firstAvailable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!newTaskAsk.pending || !info || offline) return; newTaskAsk.pending = false; if (Date.now() - newTaskAsk.at < 15e3) begin(); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) { onWriting?.(true); return undefined; }
    const timer = setTimeout(() => onWriting?.(false), 400); // 시트가 다 내려간 뒤에(그 전에 칸을 새로 그리면 뚝 사라져요)
    return () => clearTimeout(timer);
  }, [open, onWriting]);
  const asked = useRef(ask.n);
  const [picking, setPicking] = useState(0); // 목록의 + 로 왔으면 붙일 것 고르기를 바로 열어요
  useEffect(() => { if (!open) setPicking(0); }, [open]); // 다음에 글로 열 때 또 뜨지 않게
  useEffect(() => {
    if (asked.current === ask.n) return undefined;
    asked.current = ask.n;
    begin();
    const timer = setTimeout(() => { if (ask.at === 'attach') setPicking((n) => n + 1); else field.current?.focus(); }, 320); // 시트가 다 올라온 뒤
    return () => clearTimeout(timer);
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {/* 새 작업은 화면을 채우는 입력 화면(B7, Claude·Codex 앱의 새 대화처럼) */}
      <Sheet full open={open} onClose={() => { if (!busy) setOpen(false); }} title={t('solo.newTask')} titleEnd={<UsageRing room={room} data={limits} ai={connection} onRefresh={refreshLimits} />}>
        {/* 빈 화면 가운데에 누구에게(에이전트)·어디서(폴더)를 크게. 글과 첨부·승인 방식·모델은 아래 입력창에(작업 대화의 입력창과 같은 카드) */}
        <div className="task-picks">
          {connection && available.length ? <span className="task-mark" aria-hidden="true"><PlatformIcon id={connection} label={label} size={34} /></span> : null}
          {connection ? (
            <button type="button" className="task-agent" aria-haspopup="dialog" aria-expanded={agentOpen} disabled={busy || available.length < 2} aria-label={t('mobile.aiHome.agentPickAria', { name: label })} onClick={() => { haptic('tap'); setAgentOpen(true); }}>
              <span>{label}</span>{available.length > 1 ? <Icon.Down size={16} /> : null}
            </button>
          ) : null}
          {opts.length ? (
            <label className="chat-chip task-pick">
              <Icon.Folder size={16} />
              <select disabled={busy} value={value ?? '-'} onChange={(e) => choose({ folder: e.target.value })} aria-label={t('solo.ui.workFolder')}>{value === undefined ? <option value="-" disabled>{t('settings.folder.pick')}</option> : null}{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              <Icon.Down size={14} />
            </label>
          ) : null}
        </div>
        <Sheet open={agentOpen} onClose={() => setAgentOpen(false)} title={t('mobile.aiHome.agentPick')}>
          <StartPlatformPane only="agent" available={available} ais={info?.ais || []} connection={connection} sel={sel} withEffort={withEffort} busy={busy} onAgent={(id) => { if (id !== connection) changeAgent(id); setAgentOpen(false); }} onPick={pick} />
        </Sheet>
        <Sheet open={pickOpen} onClose={() => setPickOpen(false)} title={t('ai.chat.model')}>
          <StartPlatformPane only="model" available={available} ais={info?.ais || []} connection={connection} sel={sel} withEffort={withEffort} busy={busy} onAgent={changeAgent} onPick={pick} />
        </Sheet>
        {offline ? <p className="sheet-note" role="status">{t(lost ? 'mobile.mac.unknown' : macWhy(remote, sid))}</p> : !info ? <div className="task-wait-info"><Spinner /><MacWaitNotice mac={open ? remote.mac : null} /></div> : info && !available.length ? <p className="sheet-note">{t('mobile.aiHome.connectFirst')}</p> : info && connection && !ai?.ok ? <p className="sheet-note">{t('mobile.aiHome.checkConn', { name: aiName(kind) })}</p> : info && !opts.length ? <p className="sheet-note">{t('mobile.aiHome.openFolder')}</p> : null}
        <SheetFooter>
          {connection ? <LimitNote warnOnly ringed key={connection} data={limits} ai={connection} className="task-limit" onRefresh={refreshLimits} /> : null}
          {filing ? <p className="sheet-note" role="status">{t('mobile.aiParts.fileSending', filing)}</p> : null}
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
          {slash.list ? <div className="slash-seat">{slash.list}</div> : null}
          <div className="composer-card" {...writeArea}>
          <AiFileTiles files={attach.files} busy={busy} onRemove={attach.remove} />
          <AiImageChip image={image} onRemove={() => setImage(null)} />
          {/* data-scratch: 닫아도 글·파일과 고른 것이 남으므로(aiDraft.js) "버릴까요?"를 묻지 않아요 */}
          <div className={`composer-text ${slash.className}`}>{slash.layer}
          <AutoTextarea ref={setField} data-scratch {...paste} {...slash.field} className="composer-input task-compose" rows={1} readOnly={busy} onChange={(e) => slash.change(e.target)} placeholder={t('mobile.aiHome.requestPh', { label })} aria-label={t('mobile.aiHome.request')} />
          </div>
          {available.length ? (
            <div className="task-start-tools composer-tools" role="group" aria-label={t('mobile.aiHome.runAgentAria')}>
              <AiAttachButton ask={picking} disabled={busy} {...(fileLimits ? { onFiles: (list) => { setError(''); attach.add(list); }, limits: fileLimits, added: attach.files, onRemove: attach.remove, toast } : { onFile: (f) => { setError(''); pickImage(f); } })} />
              {mode.on ? <StartModeChip ai={kind} mode={mode.shown} agentModes={agentModesOf(info?.ais?.find((x) => x.id === kind)?.last)} disabled={busy} wide={info?.startConfirm === true} mac={remote.mac?.device} ask={askMode} onPick={pickMode} /> : null}
              <span className="grow" />
              <button type="button" className="ai-chip" aria-haspopup="dialog" aria-expanded={pickOpen} disabled={busy} aria-label={modelShown ? t('mobile.aiHome.modelPickAria', { name: modelShown }) : t('ai.chat.model')} onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); setPickOpen(true); }}>
                <span className="ai-chip-model">{modelShown || t('ai.chat.model')}</span><Icon.Down size={10} />
              </button>
              <button type="button" className={`composer-send${ready ? ' ready' : ''}`} disabled={!canStart} aria-label={t('solo.ui.start')} aria-busy={busy} onMouseDown={(e) => e.preventDefault()} onClick={async () => { haptic('tap'); if (await send()) setOpen(false); }}>
                {busy ? <Spinner small /> : <Icon.Up size={17} sw={2.4} />}
              </button>
            </div>
          ) : null}
          </div>
        </SheetFooter>
      </Sheet>
    </>
  );
}

/** 홈 대화 하나 */
/**
 * 작업을 보고 있는 동안(화면 맨 위, 앱이 앞에 있음) 새 답변을 읽음으로 해요: 열 때, 새 답이 들어올 때, 앱이 앞에 올 때.
 * Mac 의 기록(soloStore)을 고치므로 Mac 목록·탭과 다른 기기의 알림 목록에서도 빠져요. 옛 Mac(solo.read 모름)이면 조용히 넘어가요.
 */
function useReadWhileShown(room, remote, key, active) {
  useEffect(() => {
    if (!active || !key || typeof remote?.solo?.read !== 'function') return undefined;
    let timer = null;
    const read = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!room.backgrounded) remote.solo.read(key).catch(() => {}); }, 400);
    };
    read();
    const onStream = (e) => { if (e?.scope?.kind === 'solo' && e.scope.key === key) read(); };
    const kinds = ['stream', 'entry', 'activity']; // 답이 들어오는 중·끝난 답·일이 끝남
    // Mac 의 작업 목록이 바뀜(solo 사건에는 scope 가 없음): 폰이 읽음을 보낸 뒤에야 Mac 이 새 답변을 적은 경우에도 다시 읽음
    const onSolo = () => read();
    for (const k of kinds) remote.on?.(k, onStream);
    remote.on?.('solo', onSolo);
    room.on?.('foreground', read);
    return () => { clearTimeout(timer); for (const k of kinds) remote.off?.(k, onStream); remote.off?.('solo', onSolo); room.off?.('foreground', read); };
  }, [room, remote, key, active]);
}

/** 작업 정보의 기록 길이(토큰 수까지)와 되풀이(때와 다음 실행 · 시킨 일 · 못 했으면 언제 왜). Mac 작업 정보 칸과 같은 글이고 바꾸기는 Mac 에서 해요 */
export function TaskFacts({ routine = null, usage = null }) {
  const { t } = useT();
  const end = routineEnd(routine);
  return (
    <>
      {usage ? <NavRow icon="Chat" tone="mono" title={t('session.info.length', { pct: usagePercent(usage) })} sub={t('session.info.tokens', { used: num(usage.used), window: num(usage.window) })} static /> : null}
      {routine ? <NavRow icon="Clock" tone="mono" title={routineLine(routine)} sub={<>{routine.text}{end ? <span className={`task-fact-end${end.bad ? ' bad' : ''}`}>{end.text}</span> : null}</>} static /> : null}
    </>
  );
}

/** 작업 정보 시트의 동작. 삭제·보관은 다시 받는 줄(fresh)을 1.5초까지 기다려요: 그동안 시트에 누른 줄이 도는 표시로 남고, 시트를 닫으면 그만둬요 */
function TaskInfoActions({ row, open, fresh, onRun }) {
  const [busy, setBusy] = useState('');
  const now = useRef(null); // 지금 기다리는 누름
  useEffect(() => { if (!open) { now.current = null; setBusy(''); } return () => { now.current = null; }; }, [open]);
  const pick = async (id) => {
    if (!['archive', 'delete'].includes(id)) { onRun(row, id); return; }
    const mine = now.current = {};
    setBusy(id);
    const next = await Promise.race([fresh.current, new Promise((r) => { setTimeout(r, 1500, null); })]);
    if (now.current !== mine) return;
    now.current = null;
    setBusy('');
    onRun(next || row, id);
  };
  return <SheetItems items={taskScreenItems(row)} notes={taskSheetItems(row).notes} busy={busy} onPick={(id) => void pick(id)} />;
}

// mac: 그 작업을 만든 Mac(연 자리가 알면). 이 화면의 모든 요청은 remote(bridge/remote.js TaskRemote) 하나로 그 Mac 에 가요
// tasks: 고른 Mac 의 작업 목록(MobileApp 이 Mac 의 바뀜마다 다시 받음). 화면을 연 채로도 새로 붙은 이름이 머리 제목에 보이게 이 작업의 줄을 따라가요(S2A-87)
// fromPush: 폰 알림을 눌러 열었음(이 작업 줄을 아직 받지 않았을 수 있어 목록에서 이름·폴더를 한 번 받아 와요)
export function SoloChat({ room, active = true, sKey, ai, name, cwd, mac = '', fromPush = false, tasks = null, me, toast, onBack, onOpen = null, onTasks = null }) {
  const { t } = useT();
  const remote = useMemo(() => room.remote?.forTask?.({ mac }) || room.remote, [room, mac, sKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = useContext(LayerShown);
  useLayoutEffect(() => { remote?.rest?.(!here); }, [remote, here]);
  useMacs(remote); // Mac 이 켜지고 꺼질 때 다시 그려요
  useReadWhileShown(room, remote, sKey, active);
  // 목록에서 받아 둔 이 작업 줄(고정·이름). 이름을 바꾸면 다시 받아 머리 제목도 바꿔요.
  const sid = remote?.mac?.sid || '';
  useSeeing(room, active && !remote?.phoneUseOff ? sid : '', { solo: sKey });
  const [row, setRow] = useState(() => seenTasks(room, sid)?.find((r) => r.key === sKey) || { key: sKey, ai, name, cwd });
  const folder = folderName(row.cwd || cwd);
  // 입력칸 아래 줄: 왼쪽 승인 방식, 오른쪽 플랫폼 칩(모델·추론 강도, Mac 작업 화면의 플랫폼 칩)
  const task = useTaskOptions(room, sKey, toast, remote);
  // 두 칩을 남는 폭에 맞춤(좁으면 승인 방식 글 → 추론 강도 → 모델 글 차례로 통째로 뺌, 단계 C G3)
  const chipFit = useChipFit(room, ai, task, remote);
  const readRow = async () => { try { const list = await remote.solo.list(); const next = list.find((r) => r.key === sKey); if (next) setRow(next); } catch { /* 그대로 둠 */ } };
  // 작업 정보 시트의 작업 동작(이름 바꾸기·갈래·삭제): 삭제하면 목록으로 돌아가요.
  const actions = useTaskActions({ remote, toast, onOpen, reload: async (id) => {
    if (id === 'archive' || id === 'delete') { onBack?.(); return; }
    await readRow();
  } });
  // 연 뒤에 일을 시작했거나 끝냈을 수 있어, 작업 정보를 열 때 이 줄을 다시 받아요(삭제·보관 확인이 지금 멈추는 것을 말하게)
  const fresh = useRef(null);
  const freshen = () => { fresh.current = Promise.resolve().then(() => remote.solo.list()).then((list) => { const next = list.find((r) => r.key === sKey); if (next) setRow(next); return next; }).catch(() => null); };
  const missing = fromPush && !row.name && !row.at;
  useEffect(() => {
    if (!missing || !sid) return undefined;
    let live = true;
    remote.solo.list().then((list) => { const next = list.find((r) => r.key === sKey); if (live && next) setRow(next); }, () => {});
    return () => { live = false; };
  }, [missing, sid, sKey, remote]);
  const far = !!sid && sid !== room.remote.mac?.sid; // 이 작업의 Mac 이 지금 고른 Mac 이 아님
  const listed = far ? null : tasks?.find((r) => r.key === sKey) || null;
  useEffect(() => { if (listed) setRow(listed); }, [listed]);
  useEffect(() => { // 고른 Mac 의 목록에는 없으니 그 Mac 이 바뀜을 알릴 때마다 직접 받아요
    if (!far || !active) return undefined;
    let live = true;
    const read = () => remote.solo.list().then((list) => { const next = list.find((r) => r.key === sKey); if (live && next) setRow(next); }, () => {});
    remote.on?.('solo', read);
    return () => { live = false; remote.off?.('solo', read); };
  }, [far, active, remote, sKey]);
  const mode = modeLabel(row.ai || ai, task.opts?.mode, task.opts?.agentModes);
  // 연결을 끊은 플랫폼의 지난 작업: Mac 이 알려 준 목록에 없거나 로그인이 풀렸으면 보내기 전에 한 줄로 알려요
  const unlinked = platformUnlinked(chipFit.ais, ai) ? t('mobile.aiHome.checkConn', { name: aiName(ai) }) : '';
  const [askModel, setAskModel] = useState(0); // 작업 정보에서 에이전트 줄을 누르면 입력칸의 모델 시트를 열어요
  const [askMode, setAskMode] = useState(0); // 승인 방식 줄을 누르면 입력칸의 승인 방식 시트를 열어요
  const openModel = () => setAskModel((n) => n + 1);
  const slashActs = {
    model: openModel, effort: openModel,
    ...(typeof task.opts?.mode === 'string' ? { mode: () => setAskMode((n) => n + 1) } : {}),
    ...(ai === 'claude' && task.opts?.canMode ? { plan: () => { void task.save({ mode: 'plan' }); } } : {}),
    ...(onTasks ? { new: () => { askNewTask({ ai, folder: row.cwd || cwd }); onTasks(); }, resume: onTasks } : {}),
    ...(taskScreenItems(row).some((i) => i.id === 'fork') ? { fork: () => actions.run(row, 'fork') } : {}),
  };
  const device = remote?.mac?.device || '';
  // 이 작업의 Mac 이 지금 고른 Mac 이 아니면 그 Mac 의 승인 요청을 따로 받아 이 작업의 것만 보여요(앱 전체의 목록은 고른 Mac 의 것, MobileApp.jsx)
  const shared = React.useContext(ApprovalContext);
  const own = useApprovals({ room, remote, toast, enabled: far });
  const asks = taskAsks(own.list).filter((a) => a.scope?.key === sKey);
  return (
    <ApprovalContext.Provider value={far ? own : shared}>
      <AiChat
        room={room} remote={remote} active={active} scope={soloScope(sKey)} ai={ai} me={me} toast={toast} onBack={onBack}
        title={row.name || name || (missing ? aiName(ai) : t('home.board.newTask'))}
        placeholder={t('mobile.aiHome.askPh', { name: aiName(ai) })}
        // 정보 네 줄(Mac 의 작업 정보와 같은 차례): 에이전트·모델·강도(누르면 모델 시트) / 폴더 / 이 일을 하는 Mac / 승인 방식(누르면 승인 방식 시트, 폰에서 바꿀 수 없으면 까닭)
        info={(close) => (
          <Section className="task-facts">
            <NavRow lead={<PlatformIcon id={ai} label={aiName(ai)} size={18} />} title={[aiName(ai), chipFit.model, chipFit.effort].filter(Boolean).join(' · ')} onClick={() => { haptic('tap'); close(); setAskModel((n) => n + 1); }} />
            <NavRow icon="Folder" tone="mono" title={folder || t('mobile.aiHome.defaultFolder')} sub={shortPath(row.cwd || cwd)} static />
            {device && remote.macs.length < 2 ? <NavRow icon="Laptop" tone="mono" title={device} static /> : null}
            <NavRow icon="Shield" tone="mono" title={mode || t('mobile.aiHome.askEachShort')} {...(task.opts?.canMode ? { onClick: () => { haptic('tap'); close(); setAskMode((n) => n + 1); } } : { sub: t('mobile.aiHome.modeMacOnly'), static: true })} />
            <TaskFacts {...task.facts} />
          </Section>
        )}
        onInfo={() => { freshen(); task.refresh(); }}
        note={unlinked}
        infoActions={(close, open) => <TaskInfoActions row={row} open={open} fresh={fresh} onRun={(next, id) => { close(); actions.run(next, id); }} />}
        onModeLater={task.setLater}
        slashActs={slashActs}
        composerFoot={<TaskModeChip ai={ai} task={task} fit={chipFit} ask={askMode} />}
        composerChip={<TaskPlatformChip room={room} remote={remote} ai={ai} task={task} fit={chipFit} ask={askModel} unlinked={unlinked} />}
        intro={(
          <Empty icon={<AgentIcon icon={agentIconOf(ai)} label={aiName(ai)} size={32} />} title={t('mobile.aiHome.newWithName', { name: aiName(ai) })} />
        )}
      />
      {actions.elements}
      {far ? <ApprovalSheet a={asks.find((a) => a === own.current) || null} list={asks} onOpen={own.open} onClose={own.close} onRespond={own.respond} onRefine={own.refine} /> : null}
    </ApprovalContext.Provider>
  );
}
