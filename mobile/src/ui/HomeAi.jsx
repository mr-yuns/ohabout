// 에이전트 탭: 승인이 필요한 요청과 Mac에서 진행 중인 대화, 새 답, 지난 대화를 보여 줍니다(낱말은 Mac 에이전트 화면과 같게).
// 실행은 내 Mac이 하고 폰은 보고·보내고·승인합니다(docs/remote-ai.md). 폴더는 Mac이 알려 준 것(info.folders·defaultFolder)만 고릅니다.
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { num, shortWhen } from '@app/lib/format.js';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf, localAgentOf } from '@app/lib/agentCatalog.js';
import { toWire } from '@app/lib/listInput.js';
import { useListInput } from '@app/lib/useListInput.js';
import { useArrivals } from '@app/lib/arrivals.js';
import { dayBucket, platformCounts, sessionStatus } from '@app/lib/soloList.js';
import { loadIndicator, useShownWhile } from '@app/lib/loadPhase.js';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { AutoTextarea, Busy, Choice, Empty, ErrorState, Icon, IconButton, Section, Sheet, SheetFooter, Skeleton, Spinner, errorText, haptic, useLongPress, usePull } from './parts.jsx';
import { SwipeRow } from './SwipeRow.jsx';
import { SheetItems, useTaskActions } from './RowActions.jsx';
import { taskSheetItems } from './rowActions.js';
import { TaskMeter, modeLabel, useTaskOptions } from './AiTaskMeter.jsx';
import { AiChat, MacChip, MacConnection, useMacs } from './AiParts.jsx';
import { LimitNote, LimitStrip, useLimitsRefresh } from './AiLimits.jsx';
import { ApprovalContext, ApprovalStrip, Remain } from './Approvals.jsx';
import { agentKinds, aiName, approvalWhere, folderName, folderOptions, isAgentId, rememberAgents, soloScope } from './aiState.js';
import { BigHead, BigTitle } from './tabParts.jsx';
import { AgentSeg, SvcPane } from './ServiceBots.jsx';
import { needCount, pullSvc, svcStore } from './serviceBots.js';
import './tasks.css';
import { followLabel } from '../../../app/electron/agentPlatforms.mjs';
import { useT } from '@app/lib/i18n.jsx';

// 찾기 화면의 [작업 맡기기]: 에이전트 탭으로 옮긴 뒤 새 작업 시트를 바로 엽니다(Mac 정보가 오면 한 번만, 15초 안에 오지 않으면 열지 않음).
export const newTaskAsk = { pending: false, at: 0 };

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

// 에이전트 칩: 지금 쓸 수 있는 에이전트(연결했고 설치·로그인이 된 것)이거나 그 에이전트의 대화가 목록에 있을 때만 보여요.
// Mac [모두 연결] 뒤 '설치 필요'인 에이전트까지 23개가 나오던 것을 고쳤어요(최종 검토 G6).
// 순서와 모양은 Mac 의 [전체 에이전트] 고르기와 같아요(사용자 결정 '연결됨 + 대화 있음'): 쓸 수 있는 에이전트 먼저, 그다음 연결이 끊겼어도
// 대화가 남은 에이전트(off: 흐리게 + "연결 안 됨").
export const chipKinds = (kinds, ais, rows) => {
  const live = (id) => (ais || []).some((entry) => entry.id === id && (entry.connected ?? entry.ok) && entry.ok);
  const used = (id) => (rows || []).some((r) => r.ai === id);
  return [...kinds.filter((row) => live(row.id)).map((row) => ({ ...row, off: false })), ...kinds.filter((row) => !live(row.id) && used(row.id)).map((row) => ({ ...row, off: true }))];
};

// 탭에 다시 들어오면 보던 목록을 바로 보이고(빈 뼈대로 돌아가지 않음), 받기가 300ms 를 넘으면 머리 줄 아래 막대만 흐릅니다. Mac 마다 따로 둡니다.
// 받은 목록은 오는 즉시 그립니다(표시를 보이려고 목록을 붙잡아 두지 않음. 최소 표시 시간은 막대에만 걸어요).
const lastSeen = new Map(); // `${로그인 차례}:${sid}` → { rows, info, at }. 로그인마다 키가 달라 다른 계정의 목록이 보이지 않음

/** 기억해 둔 작업 목록(홈 탭의 '에이전트가 기다려요'가 함께 씀). 로그인 차례·Mac 마다 따로 */
export const seenTasks = (room, sid) => (sid ? lastSeen.get(`${room.epoch ?? 0}:${sid}`)?.rows || null : null);
/** 홈 탭이 받은 작업 목록을 기억에 넣습니다(에이전트 탭이 받은 Mac 정보는 그대로 둠). */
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

export function TaskList({ rows, onOpen, groupByAgent = false, kinds = [], enter = null, now = Date.now(), actions = null }) {
  const sorted = recentSoloRows(rows);
  if (groupByAgent) {
    const all = [...kinds, ...agentKinds([...new Set(sorted.map((r) => r.ai))].filter((id) => !kinds.some((k) => k.id === id)).map((id) => ({ id, name: aiName(id) })))];
    return all.map(({ id, label }) => ({ id, label, items: sorted.filter((row) => row.ai === id) }))
      .filter((group) => group.items.length)
      .map(({ id, label, items }) => (
        <section key={id} className="task-group task-agent-group"><h2>{label} <span>{items.length}</span></h2><ul>
          {items.map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} enter={enter?.(r.key)} actions={actions} />)}
        </ul></section>
      ));
  }
  // Mac 에이전트 목록과 같은 날짜 묶음(오늘·어제·이번 주·그 전). 새 답변·일하는 중은 따로 묶지 않고 줄 끝의 점·스피너와 제목 굵기로 보여요.
  const groups = [];
  for (const r of sorted) {
    const title = dayBucket(new Date(r.at || 0).getTime(), now);
    const last = groups[groups.length - 1];
    if (last?.title === title) last.items.push(r);
    else groups.push({ title, items: [r] });
  }
  return groups.map(({ title, items }) => (
    <section key={title} className="task-group">
      <h2>{title}</h2>
      <ul>{items.map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} enter={enter?.(r.key)} actions={actions} />)}</ul>
    </section>
  ));
}

// need·note: 홈 묶음에서 손이 가야 할 까닭(Mac 홈 AgentLine 과 같은 말: 답을 기다려요·새 답이 왔어요·끝나지 못했어요). 있으면 에이전트·폴더 줄 대신 보여요.
export function TaskRow({ row: r, onOpen, enter = null, actions = null, need = '', note = '' }) {
  const { t } = useT();
  const folder = folderName(r.cwd);
  const name = r.name || t('solo.unnamedTask');
  const when = shortWhen(r.at);
  const platformLabel = String(r.model || aiName(r.ai)).replace(/^GitHub /, '').replace(/ (Code|CLI)$/, ''); // 줄에는 짧은 이름(Claude · Codex · Kiro …)
  // 목록 꼬리(Mac 과 같은 말): 한도 기다림("오전 3:40 이어서")·차례 없이 도는 백그라운드 작업("백그라운드 2")
  const tail = sessionStatus({ busy: !!r.busy, limit: r.limitWait || null, bg: r.bgTasks || 0 });
  const tailText = tail.state === 'limit' || tail.state === 'bg' ? tail.text : '';
  const swipe = actions ? actions.swipeFor(r) : null;
  const label = [name, note, platformLabel, folder, when, tailText, r.busy && !tailText && t('mobile.aiHome.busy'), r.unread && t('solo.status.unread'), r.pinned && t('mobile.aiHome.pinned'), r.locked && t('mobile.aiHome.locked'), swipe && t('mobile.rows.hint')].filter(Boolean).join(', ');
  const open = () => { haptic('tap'); onOpen(r); };
  const press = useLongPress(() => actions?.openMenu(r), { onTap: open });
  const Row = swipe ? SwipeRow : 'li';
  const rowProps = swipe ? { id: `task:${r.key}`, lead: swipe.lead, trail: swipe.trail, onAct: swipe.onAct, onMenu: swipe.onMenu, menuLabel: swipe.menuLabel } : {};
  return <Row className={enter?.className} style={enter?.style} {...rowProps}>
    <button type="button" className={`task-line${r.unread ? ' unread' : ''}${r.busy ? ' busy' : ''}`} aria-label={label} {...(actions ? press : { onClick: open })}>
      <span className={`task-symbol ${r.ai}`} aria-hidden="true"><AgentMark ai={r.ai} /></span>
      <span className="task-text" aria-hidden="true"><strong>{name}</strong>{note ? <small className={`task-need ${need}`}>{note}</small> : <small>{r.pinned ? <Icon.Pin size={12} /> : null}{r.locked ? <Icon.Lock size={12} /> : null}{platformLabel}{folder ? <><span className="task-dot">·</span><Icon.Folder size={13} />{folder}</> : null}</small>}</span>
      {/* 일하는 중은 시각 아래 강조색 스피너 하나, 새 답변은 같은 자리의 강조색 점(제목은 굵게). 화면 읽기는 줄 이름의 '진행 중'·'새 답변'으로 들어요. */}
      <span className="task-trailing" aria-hidden="true"><span>{when}</span>{tailText ? <span className={`task-tail ${tail.state}`}>{tail.state === 'limit' ? <Icon.Clock size={12} /> : <i className="ai-task-dot run" />}{tailText}</span> : r.busy ? <Spinner small accent /> : r.unread ? <i className="task-unread" /> : null}</span>
    </button>
  </Row>;
}

/** 에이전트 탭 */
// svcOn: 서버가 서비스 봇을 켠 계정이면 머리에 나눔 칩 [작업 · 서비스 봇](설계안 7.8, 결정 8). 고른 칸은 기억해 둬요.
const SEG_PREF = 'agentSeg';
// segReq: 알림을 눌러 온 칸 바꾸기({ seg, n }, MobileApp tabReq)
const noSub = () => () => {};
const noSnap = () => null;
export default function HomeAi({ room, rooms = [], active, onOpen, bell = null, svcOn = false, toast = null, onSvcBots = null, onSvcBot = null, onApprovals = null, segReq = null, onMacGuide = null }) {
  const { t } = useT();
  const [seg, setSegState] = useState(() => (segReq?.seg === 'svc' || room.prefs?.get(SEG_PREF) === 'svc' ? 'svc' : 'tasks'));
  const setSeg = (v) => { setSegState(v); room.prefs?.set(SEG_PREF, v); };
  useEffect(() => { if (segReq?.seg) { setSegState(segReq.seg); room.prefs?.set(SEG_PREF, segReq.seg); } }, [segReq, room]);
  // 찾기의 [작업 맡기기]로 왔으면 '작업' 칸으로 바꾸고(서비스 봇 칸이면 새 작업 단추가 없음), 15초 안에 못 열면 대기 표시를 지워 나중에 뜬금없이 열리지 않게 해요.
  useEffect(() => {
    if (!newTaskAsk.pending) return undefined;
    setSegState('tasks');
    const t = setTimeout(() => { newTaskAsk.pending = false; }, Math.max(0, 15e3 - (Date.now() - newTaskAsk.at)));
    return () => clearTimeout(t);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const [platform, setPlatform] = useState(() => savedTaskPlatform(room.prefs));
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
  const remote = room.remote;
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
  // 보이는 작업 줄이 있는지(당기기가 실패해도 목록을 지우지 않고 앱 맨 위 안내 띠로 알려요, U-001)
  const shown = useRef(false);
  // 마지막으로 당긴 때: 당긴 직후 Mac 이 보낸 바뀜 알림으로 다시 받을 때는 머리 아래 막대를 켜지 않아요(당기기 표시와 막대가 함께 움직이던 것, U-119)
  const pulledAt = useRef(0);
  // pull: 당겨서 새로 고침(실패하면 던짐), manual: 안내 띠의 ↻. 둘 다 그 자리의 표시가 따로 있어 머리 아래 막대(refreshing)를 켜지 않아요(한 영역에 표시 하나, G1).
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
    setProblem('');
    setRefreshing(!opts?.pull && !opts?.manual && started - pulledAt.current > PULL_QUIET_MS);
    setReading(true);
    try {
      const [list, v] = await Promise.all([readMacOnce(remote, 'solo.list', () => remote.solo.list()), readMacOnce(remote, 'info', () => remote.info())]);
      if (id !== request.current || remote.mac?.sid !== currentSid) return;
      // 받는 동안 주기 갱신(15초)이 더 새 목록을 넣었으면 그 목록을 지킵니다.
      const newer = (lastSeen.get(key)?.at || 0) > started;
      if (!newer) setRows(list);
      rememberAgents(v?.ais);
      setInfo(v);
      setFresh(true);
      lastSeen.set(key, newer ? { ...lastSeen.get(key), info: v } : { rows: list, info: v, at: Date.now() });
    } catch (e) {
      if (id === request.current && remote.mac?.sid === currentSid) {
        // 당기기가 실패했는데 목록이 보이면 목록은 그대로 두고 안내 띠만(빈 화면일 때만 중립 빈 화면)
        if (!(opts?.pull && shown.current)) setProblem(errorText(e));
      }
      if (opts?.pull) throw e;
    }
    finally { if (id === request.current) { setRefreshing(false); setReading(false); } }
  }, [remote, room]); // eslint-disable-line react-hooks/exhaustive-deps
  // 아래로 당겨 새로고침: 보고 있는 칸을 다시 읽어요(U-119). 작업 칸은 작업 목록과 연결한 플랫폼 모두의 사용 한도, 서비스 봇 칸은 서비스 봇 자료.
  // 실패는 칸 안에 붉은 줄을 그리지 않고 앱 맨 위 안내 띠 하나로(↻ = 같은 새로고침). 작업 목록을 하나도 못 받았으면 중립 빈 화면만 둬요.
  const svcView = svcOn && seg === 'svc';
  const { bind, indicator, busy: pullBusy } = usePull(() => (svcView ? Promise.all([pullSvc(room), approvals.refresh?.()]) : Promise.all([load({ pull: true }), refreshLimits(), approvals.refresh?.()])));
  const sid = mac?.sid || '';
  const offline = !mac || off;
  // 이 로그인에서 마지막으로 받은 작업 목록(Mac 이 꺼졌을 때 흐리게 보여 줄 것)
  const lastAny = offline ? [...lastSeen.entries()].filter(([k, v]) => k.startsWith(`${room.epoch ?? 0}:`) && v?.rows?.length).sort((a, b) => (b[1].at || 0) - (a[1].at || 0))[0]?.[1] : null;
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
  const connectedKinds = chipKinds(kinds, info?.ais, rows);
  const visibleRows = rows && (platform === 'all' ? rows : tasksOnPlatform(rows, platform));
  const counts = platformCounts(rows || []); // 고른 칩에만 보이는 작업 수(Mac 에이전트 목록의 칩과 같은 규칙)
  shown.current = !offline && !!visibleRows?.length;
  const enter = useArrivals(rows?.map((r) => r.key), !!rows);
  // 서비스 봇 실행의 승인은 서비스 봇 칸의 "내 확인 필요"에 한 번만 보여요(Mac 알림 목록과 같은 규칙, 같은 일은 한 번만)
  const taskApprovals = svcOn ? approvals.list.filter((a) => !a.svcBot) : approvals.list;
  const visibleApprovals = platform === 'all' ? taskApprovals : tasksOnPlatform(taskApprovals, platform);
  // 외부 요청(목록 밖·고리 한도, PR 8)·실행하지 못한 요청도 서비스 봇 칸의 확인 필요 수에 더해요
  const svcSnap = useSyncExternalStore(svcOn ? svcStore(room).subscribe : noSub, svcOn ? svcStore(room).snapshot : noSnap, svcOn ? svcStore(room).snapshot : noSnap);
  const svcCount = svcOn ? needCount(approvals.list, svcSnap) : 0; // 서비스 봇 칸 머리와 같은 규칙(실행하지 못한 요청 포함)
  const platformName = platform === 'all' ? t('home.board.agentFallback') : kinds.find(k => k.id === platform)?.label || aiName(platform);
  // Mac은 켜져 있는데 연결한 에이전트가 하나도 없음(지난 대화·승인 요청도 없음): 고르기 칸 대신 연결 안내 빈 화면을 둡니다.
  const noAgents = !offline && fresh && !!info && !problem && !connectedKinds.length && !rows?.length && !taskApprovals.length;
  // 이번에 받기 전에는 기억해 둔 빈 목록으로 빈 화면을 단정하지 않고 뼈대를 둬요.
  const waitingFirst = !offline && !problem && (!rows || (!fresh && !rows.length));
  const showFilters = !offline && !noAgents;
  const starter = useRef(null); // 머리줄의 새 대화 단추·빈 화면의 [새 대화]가 같은 시트를 엽니다
  // Mac 이 꺼졌을 때 흐린 지난 목록의 줄: 밀기 없이 누르기·길게 누르기 모두 흐린 작업 시트(U-123)
  const [dimRow, setDimRow] = useState(null);
  const dimActions = { swipeFor: () => null, openMenu: setDimRow };
  const [sortOpen, setSortOpen] = useState(false);
  // 머리 줄 아래 막대: 이미 보이는 목록을 다시 받을 때만, 300ms 를 넘을 때부터(최소 500ms). 당기는 중·처음 받기(뼈대)·Mac 꺼짐에는 숨어요.
  const bar = useShownWhile(loadIndicator({ hasData: !!rows && !waitingFirst, pullBusy, refreshing, offline }) === 'bar');
  return (
    <div className="screen tab-screen task-screen">
      <BigHead title={t('nav.lists.agent')} lead={null}
        right={<>{offline
          // Mac 이 꺼져도 새 작업 단추는 자리를 지키고, 누르면 까닭을 알려요(사라지면 어디서 시작하는지 몰랐어요, 점검 PX-052)
          ? <IconButton icon="Compose" label={t('home.board.newTask')} className="dim" onClick={() => toast?.(t('mobile.aiHome.needMacOn'), 'info')} />
          : <StartBox key={sid} sid={sid} remote={remote} info={info} limits={limits} refreshLimits={refreshLimits} platform={platform} onStarted={onOpen} starter={starter} />}{bell}</>} />
      <div className={`load-bar${bar ? ' on' : ''}`} {...(bar ? { role: 'progressbar', 'aria-label': t('mobile.aiHome.reloadAria') } : { 'aria-hidden': 'true' })} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        <BigTitle title={t('nav.lists.agent')} />
        <div className="task-mac"><MacChip remote={remote} macs={macs} mac={mac} off={off} /></div>
        {svcOn ? <AgentSeg value={seg} onChange={setSeg} count={svcCount} /> : null}
        {svcView ? <SvcPane room={room} rooms={rooms} toast={toast} onBots={onSvcBots} onBot={onSvcBot} /> : <>
        <MacConnection remote={remote} macs={macs} mac={mac} off={off} onGuide={onMacGuide} />
        {!offline ? <LimitStrip data={limits} onRefresh={refreshLimits} /> : null}
        {visibleApprovals.length ? (
          <section className="task-approvals" aria-label={t('mobile.aiHome.approvalsAria', { n: visibleApprovals.length })}>
            {/* 시안(m.agents): 대기 요청이 여럿이어도 띠는 하나. 첫 요청을 열고, 몇 건인지는 아래 줄에 */}
            <ApprovalStrip inline list={visibleApprovals} right={<Remain expiresAt={visibleApprovals[0].expiresAt} />}
              onOpen={() => { if (visibleApprovals.length > 1 && onApprovals) onApprovals(); else approvals.open(visibleApprovals[0].id); }} />
          </section>
        ) : null}
        {showFilters ? (
          <div className="task-filters">
            {/* 고르기 칸 두 개 대신 칩 한 줄(연결한 에이전트가 둘 이상일 때) + 오른쪽 끝 정렬 글자 단추 */}
            <div className="chat-chips task-chips" role="group" aria-label={t('mobile.svc.segLabel')}>
              {/* Mac 칩과 같은 모양(2026-12-15 소유자 결정): 고른 칩만 수를 보여요(전체 170 · [아이콘] 42). 고르지 않은 플랫폼 칩은 아이콘만, 이름·수·연결 안 됨은 읽기 이름으로 */}
              {connectedKinds.length > 1 ? [{ id: 'all', label: t('bots.homeKind.all') }, ...connectedKinds].map((k) => {
                const on = platform === k.id;
                const n = k.id === 'all' ? counts.all : counts.by.get(k.id) || 0;
                const name = k.id === 'all' ? t('solo.ui.allAgentsTitle', { n }) : `${t('solo.ui.groupAria', { name: k.label, n })}${k.off ? t('solo.ui.notConnected') : ''}`;
                return (
                  <button key={k.id} type="button" className={`chat-chip${on ? ' on' : ''}${k.off ? ' off' : ''}${k.id === 'all' ? '' : ' icon-chip'}`} aria-pressed={on} aria-label={name} onClick={() => { haptic('select'); choosePlatform(k.id); }}>
                    {k.id === 'all' ? <span className="chat-chip-name">{k.label}</span> : <AgentIcon icon={agentIconOf(k.id)} label={k.label} size={16} />}
                    {on ? <span className="chat-chip-count" aria-hidden="true">{num(n)}</span> : null}
                  </button>
                );
              }) : null}
            </div>
            <button type="button" className="task-sort" aria-label={t('mobile.aiHome.sortAria', { mode: t(groupByAgent ? 'solo.ui.byAgent' : 'solo.ui.byRecent') })} onClick={() => { haptic('tap'); setSortOpen(true); }}>
              {t(groupByAgent ? 'solo.ui.byAgent' : 'solo.ui.byRecent')}<Icon.Down size={14} />
            </button>
            <Sheet open={sortOpen} onClose={() => setSortOpen(false)} title={t('mobile.aiHome.sortTitle')}>
              <Section>
                <Choice name="task-sort" checked={!groupByAgent} onChange={() => { chooseGrouping('recent'); setSortOpen(false); }} label={t('solo.ui.byRecent')} hint={t('mobile.aiHome.recentHint')} />
                <Choice name="task-sort" checked={groupByAgent} onChange={() => { chooseGrouping('agent'); setSortOpen(false); }} label={t('solo.ui.byAgent')} hint={t('mobile.aiHome.agentHint')} />
              </Section>
            </Sheet>
          </div>
        ) : null}
        {!offline && problem ? <ErrorState text={problem} onRetry={() => load({ manual: true })} /> : null}
        {waitingFirst ? <Skeleton rows={4} kind="agents" /> : null}
        {active && reading && !offline && !problem ? <MacWaitNotice mac={mac} /> : null}
        {noAgents ? (
          // 다시 확인은 당기기로(단추와 겹치지 않게, U-119): 설명 아래 한 줄로 알려요
          <Empty icon="Bot" title={t('mobile.aiHome.noAgentsTitle')} action={<p className="empty-text empty-pull-hint">{t('mobile.aiHome.pullToCheck')}</p>}>
            {t('mobile.aiHome.noAgentsBody')}
          </Empty>
        ) : null}
        {!offline && !noAgents && !waitingFirst && visibleRows?.length === 0 && !problem ? (
          <Empty icon="Layers" title={platform === 'all' ? t('mobile.aiHome.noTasksAll') : t('mobile.aiHome.noTasksOf', { name: platformName || t('mobile.aiHome.thisAgent') })}
            action={<button type="button" className="btn" onClick={() => { haptic('tap'); starter.current?.(); }}><Icon.Plus size={16} /> {t('home.board.newTask')}</button>}>
            {t('mobile.aiHome.noTasksBody')}
          </Empty>
        ) : null}
        {!offline && visibleRows?.length > 0 ? <div className="list-swap" key={`${platform}:${groupByAgent ? 'agent' : 'recent'}`}><TaskList rows={visibleRows} groupByAgent={groupByAgent} kinds={kinds} onOpen={onOpen} enter={enter} actions={taskActions} /></div> : null}
        {!offline ? taskActions.elements : null}
        {/* Mac 이 꺼져 있으면 마지막으로 받은 목록을 흐리게 보여 줘요. 목록이 통째로 사라지지 않게(점검 PX-052).
            줄을 누르거나 길게 누르면 같은 작업 시트를 흐린 항목으로 열고 까닭 한 줄을 보여요(반응 없이 막히던 것, U-123). */}
        {offline && !svcView && lastRows?.length ? (
          <div className="task-offline">
            <p className="sec-empty">{t('mobile.aiHome.lastList')}</p>
            <div className="task-offline-list"><TaskList rows={lastRows} groupByAgent={groupByAgent} kinds={agentKinds(lastInfo?.ais)} onOpen={setDimRow} enter={() => false} actions={dimActions} /></div>
          </div>
        ) : null}
        <Sheet open={!!dimRow} onClose={() => setDimRow(null)} title={dimRow ? dimRow.name || t('solo.unnamedTask') : ''}>
          <SheetItems items={dimSheetItems(dimRow)} onPick={() => {}} />
          <p className="sheet-note">{t('mobile.aiHome.whenMacOn')}</p>
        </Sheet>
        </>}
      </div>
    </div>
  );
}

/** 새 대화 시트: AI·모델·폴더를 고르고 첫 부탁을 보낸 뒤 그 대화로 넘어갑니다. */
function StartBox({ remote, sid, info, limits, refreshLimits, platform, onStarted, starter }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [connection, setConnection] = useState('');
  const [text, setText] = useState('');
  const [folder, setFolder] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState(null);
  const [error, setError] = useState('');
  const task = useRef(null);
  const kind = connection;
  const ai = info?.ais?.find(x => x.id === kind);
  const available = agentKinds(info?.ais).filter(row => info.ais.some(entry => entry.id === row.id && entry.ok));
  const choices = ai?.choices || [];
  const label = available.find(entry => entry.id === connection)?.label || t('home.board.agentFallback');
  const opts = folderOptions(info);
  const value = folder !== undefined && opts.some((o) => o.value === folder) ? folder : opts[0]?.value;
  const selectedModel = model ?? '';
  const changeAgent = id => { setConnection(id); setModel(null); setFolder(undefined); setError(''); };
  const ready = !busy && !!text.trim() && value !== undefined && ai?.ok && remote.mac?.sid === sid;
  const assertTarget = () => {
    if (remote.mac?.sid !== sid) throw new Error(t('mobile.aiHome.macChanged'));
  };
  const listRef = useListInput(); // 맡길 일 칸의 목록 자동 서식(@app/lib/useListInput.js)
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    const body = toWire(text).trim(); // 글머리표 "• " 는 마크다운 "- " 로
    setError('');
    try {
      const f = value;
      assertTarget();
      const settings = JSON.stringify([kind, f, selectedModel]);
      if (task.current?.settings !== settings) {
        if (selectedModel && !info?.agentSessionModels) {
          throw new Error(t('mobile.aiHome.macOld'));
        }
        const key = await remote.solo.start(kind, f, info?.agentSessionModels ? selectedModel : undefined);
        task.current = { key, settings };
      }
      assertTarget();
      const { key } = task.current;
      await remote.solo.send(key, body);
      assertTarget();
      task.current = null;
      setText('');
      onStarted({ key, ai: kind, ...(selectedModel ? { model: selectedModel } : {}), name: body.slice(0, 40), cwd: f === '' ? info.defaultFolder : f || '' });
      return true;
    } catch (e) {
      haptic('bad');
      setError(errorText(e));
      return false;
    } finally { setBusy(false); }
  };
  const begin = () => {
    // 처음부터 에이전트를 고른 채로 엽니다(보던 에이전트 → 맨 앞). 비워 두면 연결 문제가 없는데도 "연결을 확인해 주세요"가 보였습니다.
    const initial = available.find(entry => entry.id === platform)?.id || available[0]?.id || '';
    changeAgent(initial);
    setOpen(true);
  };
  // 시트를 연 뒤에 Mac 정보가 온 경우(Mac 을 막 다시 켰을 때 등)에도 그때 미리 고릅니다. 실기기에서 '에이전트 선택'으로 비어 있었음.
  const firstAvailable = available.find(entry => entry.id === platform)?.id || available[0]?.id || '';
  useEffect(() => { if (open && !connection && firstAvailable) changeAgent(firstAvailable); }, [open, connection, firstAvailable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (starter) starter.current = begin;
  useEffect(() => { if (!newTaskAsk.pending || !info) return; newTaskAsk.pending = false; if (Date.now() - newTaskAsk.at < 15e3) begin(); }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <IconButton icon="Compose" label={t('home.board.newTask')} onClick={begin} />
      <Sheet open={open} onClose={() => { if (!busy) setOpen(false); }} title={t('solo.newTask')}>
        {/* Mac 새 작업 시작 화면과 같은 항목: 에이전트(대화형으로 쓰기 목록) → 모델 → 작업 폴더, 맨 위에 맡길 일(폰은 첫 요청을 함께 보내요) */}
        <label className="task-field task-request"><span>{t('mobile.aiHome.request')}</span><AutoTextarea ref={listRef} rows={3} readOnly={busy} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('mobile.aiHome.requestPh', { label })} aria-label={t('mobile.aiHome.request')} /></label>
        <div className="task-options">
          {available.length ? (
            <fieldset className="task-agents" disabled={busy} aria-label={t('mobile.aiHome.runAgentAria')}>
              <legend>{t('solo.ui.chatMode')}</legend>
              {available.map((row) => {
                const maker = localAgentOf(row.id)?.maker || '';
                return <Choice key={row.id} name="task-agent" checked={connection === row.id} onChange={() => changeAgent(row.id)} label={row.label}
                  hint={maker && !row.label.toLowerCase().includes(maker.toLowerCase()) ? maker : ''} lead={<AgentIcon icon={agentIconOf(row.id)} label={row.label} tile size={16} />} />;
              })}
            </fieldset>
          ) : null}
          {connection && choices.length > 0 && <label className="task-field"><span>{t('solo.ui.model')}</span><select disabled={busy} value={selectedModel} onChange={e => setModel(e.target.value)} aria-label={t('solo.ui.model')}>
            <option value="">{followLabel(available.find((row) => row.id === connection)?.label || t('home.board.agentFallback'))}</option>
            {choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>}
          {opts.length ? <label className="task-field"><span>{t('solo.ui.workFolder')}</span><select disabled={busy} value={value} onChange={(e) => setFolder(e.target.value)} aria-label={t('solo.ui.workFolder')}>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label> : null}
        </div>
        {connection ? <LimitNote data={limits} ai={connection} className="task-limit" onRefresh={refreshLimits} /> : null}
        {info && !available.length ? <p className="sheet-note">{t('mobile.aiHome.connectFirst')}</p> : info && connection && !ai?.ok ? <p className="sheet-note">{t('mobile.aiHome.checkConn', { name: aiName(kind) })}</p> : info && !opts.length ? <p className="sheet-note">{t('mobile.aiHome.openFolder')}</p> : null}
        <SheetFooter>
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
          <Busy className="btn primary wide lg" disabled={!ready} onClick={async () => { if (await send()) setOpen(false); }}>
            {!busy && <Icon.Up size={18} />} {t('solo.ui.start')}
          </Busy>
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
function useReadWhileShown(room, key, active) {
  useEffect(() => {
    const remote = room.remote;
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
  }, [room, key, active]);
}

export function SoloChat({ room, active = true, sKey, ai, name, cwd, me, toast, onBack, onOpen = null }) {
  const { t } = useT();
  useReadWhileShown(room, sKey, active);
  // 목록에서 받아 둔 이 작업 줄(고정·이름). 이름을 바꾸면 다시 받아 머리 제목도 바꿔요.
  const sid = room.remote?.mac?.sid || '';
  const [row, setRow] = useState(() => seenTasks(room, sid)?.find((r) => r.key === sKey) || { key: sKey, ai, name, cwd });
  const folder = folderName(row.cwd || cwd);
  // 모델·추론 강도(입력칸 아래 칩, Mac 작업 화면의 모델 메뉴)와 지금 승인 방식(보기만)
  const task = useTaskOptions(room, sKey, toast);
  // 작업 정보 시트의 작업 동작(Mac 작업 머리 메뉴와 같은 고정·읽음·이름 바꾸기·갈래·보관·삭제): 보관·삭제하면 목록으로 돌아가요.
  const actions = useTaskActions({ remote: room.remote, toast, onOpen, reload: async (id) => {
    if (id === 'archive' || id === 'delete') { onBack?.(); return; }
    try { const list = await room.remote.solo.list(); const next = list.find((r) => r.key === sKey); if (next) setRow(next); } catch { /* 그대로 둠 */ }
  } });
  const mode = modeLabel(row.ai || ai, task.opts?.mode);
  return (
    <>
      <AiChat
        room={room} scope={soloScope(sKey)} ai={ai} me={me} toast={toast} onBack={onBack}
        title={row.name || name || t('home.board.newTask')} sub={<span className="plat-inline"><AgentIcon icon={agentIconOf(ai)} label={aiName(ai)} size={12} />{[aiName(ai), folder].filter(Boolean).join(' · ')}</span>}
        placeholder={t('mobile.aiHome.askPh', { name: aiName(ai) })}
        info={[[t('nav.lists.agent'), <span key="ai" className="plat-inline"><AgentIcon icon={agentIconOf(ai)} label={aiName(ai)} size={14} />{aiName(ai)}</span>], [t('solo.ui.workFolder'), row.cwd || cwd || t('mobile.aiHome.defaultFolder')], [t('ai.chat.mode'), mode ? t('mobile.aiHome.modeOnMac', { mode }) : t('mobile.aiHome.askEach')]]}
        infoActions={(close) => <SheetItems items={taskSheetItems(row).items} onPick={(id) => { close(); actions.run(row, id); }} />}
        composerFoot={<TaskMeter room={room} ai={ai} task={task} />}
        intro={(
          <Empty icon="Home" title={t('mobile.aiHome.newWithName', { name: aiName(ai) })}>
            {t('mobile.aiHome.soloIntro', { folder })}
          </Empty>
        )}
      />
      {actions.elements}
    </>
  );
}
