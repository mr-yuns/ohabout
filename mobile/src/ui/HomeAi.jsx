// 에이전트 탭: 승인이 필요한 요청과 Mac에서 진행 중인 대화, 새 답, 지난 대화를 보여 줍니다(낱말은 Mac 에이전트 화면과 같게).
// 실행은 내 Mac이 하고 폰은 보고·보내고·승인합니다(docs/remote-ai.md). 폴더는 Mac이 알려 준 것(info.folders·defaultFolder)만 고릅니다.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { num, shortWhen } from '@app/lib/format.js';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { toWire } from '@app/lib/listInput.js';
import { useListInput } from '@app/lib/useListInput.js';
import { useArrivals } from '@app/lib/arrivals.js';
import { dayBucket, listTail, platformCounts, sessionStatus, waitingSessions } from '@app/lib/soloList.js';
import { loadIndicator, useShownWhile } from '@app/lib/loadPhase.js';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { AutoTextarea, Busy, Choice, Empty, ErrorState, Icon, IconButton, Section, Sheet, SheetFooter, Skeleton, Spinner, errorText, glueParticles, haptic, useLongPress, usePull } from './parts.jsx';
import { SwipeRow } from './SwipeRow.jsx';
import { SheetItems, useTaskActions } from './RowActions.jsx';
import { taskScreenItems, taskSheetItems } from './rowActions.js';
import { StartModeChip, TaskModeChip, TaskPlatformChip, modeLabel, useChipFit, useTaskOptions } from './AiTaskMeter.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelText } from './AiChip.jsx';
import { AiAttachButton, AiChat, AiFileTiles, AiImageChip, MacLine, useAiFiles, useAiImage, useMacs } from './AiParts.jsx';
import { LimitNote, useLimitsRefresh } from './AiLimits.jsx';
import { ApprovalContext, ApprovalStrip, Remain } from './Approvals.jsx';
import { agentKinds, aiName, folderName, folderOptions, isAgentId, rememberAgents, soloScope } from './aiState.js';
import { BigHead, BigTitle } from './tabParts.jsx';
import './tasks.css';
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

// 에이전트 칩: 지금 쓸 수 있는 에이전트(연결했고 설치·로그인이 된 것)만 보여요(Mac 의 [전체 에이전트] 고르기와 같음).
// 2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만 고를 수 있어요. 연결이 끊긴 에이전트는 대화가 남아 있어도 칩에 두지 않아요(그 대화는 '전체'에 그대로).
export const chipKinds = (kinds, ais) => {
  const live = (id) => (ais || []).some((entry) => entry.id === id && (entry.connected ?? entry.ok) && entry.ok);
  return kinds.filter((row) => live(row.id)).map((row) => ({ ...row, off: false }));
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

// waiting: 내 차례인 작업(Map 세션 키 → 기다리는 종류, lib/soloList.js waitingSessions). 줄 끝에 '승인 기다림'·'답 기다림'.
export function TaskList({ rows, onOpen, groupByAgent = false, kinds = [], enter = null, now = Date.now(), actions = null, waiting = null }) {
  const sorted = recentSoloRows(rows);
  if (groupByAgent) {
    const all = [...kinds, ...agentKinds([...new Set(sorted.map((r) => r.ai))].filter((id) => !kinds.some((k) => k.id === id)).map((id) => ({ id, name: aiName(id) })))];
    return all.map(({ id, label }) => ({ id, label, items: sorted.filter((row) => row.ai === id) }))
      .filter((group) => group.items.length)
      .map(({ id, label, items }) => (
        <section key={id} className="task-group task-agent-group"><h2>{label} <span>{items.length}</span></h2><ul>
          {items.map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} enter={enter?.(r.key)} actions={actions} wait={waiting?.get(r.key) || ''} now={now} />)}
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
      <ul>{items.map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} enter={enter?.(r.key)} actions={actions} wait={waiting?.get(r.key) || ''} now={now} />)}</ul>
    </section>
  ));
}

// need·note: 홈 묶음에서 손이 가야 할 까닭(Mac 홈 AgentLine 과 같은 말: 답을 기다려요·새 답이 왔어요·끝나지 못했어요). 있으면 에이전트·폴더 줄 대신 보여요.
// wait: 이 작업이 나를 기다리는 종류(waitKind). 있으면 시각 아래에 '승인 기다림'·'답 기다림'(주의 색), 일하는 중이면 스피너 옆에 지난 시간(Mac 목록과 같은 말, listTail).
export function TaskRow({ row: r, onOpen, enter = null, actions = null, need = '', note = '', wait = '', now = Date.now() }) {
  const { t } = useT();
  const folder = folderName(r.cwd);
  const name = r.name || t('solo.unnamedTask');
  const when = shortWhen(r.at);
  // 줄에는 플랫폼의 짧은 이름(Claude Code · Codex · Kiro …). 고른 모델(opus·fable 같은)은 여기 쓰지 않아요: 목록이 플랫폼마다 같은 말로 보이게(2026-12-16 소유자, Mac 목록과 같음)
  // 'Code' 는 제품 이름의 일부라 남기고(Claude Code 는 모든 화면에서 같은 이름, 2026-12-20 PH-012) 붙는 말 'CLI'·'GitHub' 만 덜어요.
  const platformLabel = String(aiName(r.ai)).replace(/^GitHub /, '').replace(/ CLI$/, '');
  // 목록 꼬리(Mac 과 같은 말): 한도 기다림("오전 3:40 이어서")·차례 없이 도는 백그라운드 작업("백그라운드 2")
  const tail = sessionStatus({ busy: !!r.busy, limit: r.limitWait || null, bg: r.bgTasks || 0 });
  const tailText = tail.state === 'limit' || tail.state === 'bg' ? tail.text : '';
  const waitTail = tailText ? null : listTail({ wait, busy: !!r.busy, since: r.busyAt, now });
  const swipe = actions ? actions.swipeFor(r) : null;
  const label = [name, note, platformLabel, folder, when, tailText, waitTail?.label, r.busy && !tailText && !waitTail && t('mobile.aiHome.busy'), r.unread && t('solo.status.unread'), r.pinned && t('mobile.aiHome.pinned'), r.locked && t('mobile.aiHome.locked'), swipe && t('mobile.rows.hint')].filter(Boolean).join(', ');
  const open = () => { haptic('tap'); onOpen(r); };
  const press = useLongPress(() => actions?.openMenu(r), { onTap: open });
  const Row = swipe ? SwipeRow : 'li';
  const rowProps = swipe ? { id: `task:${r.key}`, lead: swipe.lead, trail: swipe.trail, onAct: swipe.onAct, onMenu: swipe.onMenu, menuLabel: swipe.menuLabel } : {};
  return <Row className={enter?.className} style={enter?.style} {...rowProps}>
    <button type="button" className={`task-line${r.unread ? ' unread' : ''}${r.busy ? ' busy' : ''}`} aria-label={label} {...(actions ? press : { onClick: open })}>
      <span className={`task-symbol ${r.ai}`} aria-hidden="true"><AgentMark ai={r.ai} /></span>
      <span className="task-text" aria-hidden="true"><strong>{glueParticles(name)}</strong>{note ? <small className={`task-need ${need}`}>{note}</small> : <small>{r.pinned ? <Icon.Pin size={12} /> : null}{r.locked ? <Icon.Lock size={12} /> : null}{platformLabel}{folder ? <><span className="task-dot">·</span><Icon.Folder size={13} />{folder}</> : null}</small>}</span>
      {/* 일하는 중은 시각 아래 강조색 스피너 하나, 새 답변은 같은 자리의 강조색 점(제목은 굵게). 화면 읽기는 줄 이름의 '진행 중'·'새 답변'으로 들어요. */}
      <span className="task-trailing" aria-hidden="true"><span>{when}</span>{tailText ? <span className={`task-tail ${tail.state}`}>{tail.state === 'limit' ? <Icon.Clock size={12} /> : <i className="ai-task-dot run" />}{tailText}</span>
        : waitTail?.kind === 'wait' ? <span className="task-tail wait">{waitTail.text}</span>
          : waitTail?.kind === 'busy' ? <span className="task-tail busy"><Spinner small accent />{waitTail.text}</span>
            : r.busy ? <Spinner small accent /> : r.unread ? <i className="task-unread" /> : null}</span>
    </button>
  </Row>;
}

/** 목록 위 기다림 띠(단계 C G2): 몇 개가 기다리는지만. 누르면 기다리는 작업만 모아 보고(open), 다시 누르면 돌아와요. 승인 띠와 같은 모양(.ap-strip.inline). */
export function WaitBand({ n, open, onToggle }) {
  const { t } = useT();
  const text = t('mobile.aiHome.waitBand', { n });
  return (
    <button type="button" className={`ap-strip inline wait-band${open ? ' open' : ''}`} aria-expanded={open} onClick={() => { haptic('tap'); onToggle(); }}>
      <span className="ap-strip-icon" aria-hidden="true"><Icon.Shield size={16} /></span>
      <span className="ap-strip-text">{text}</span>
      <span className="wait-band-chev" aria-hidden="true"><Icon.Down size={14} /></span>
    </button>
  );
}

/** 에이전트 탭(폰에는 서비스 봇이 없어요, r3 D2: 작업만). 알림 종은 홈에만(B2) */
export default function HomeAi({ room, active, onOpen, toast = null, onApprovals = null, onMacGuide = null }) {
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
  // 아래로 당겨 새로고침(U-119): 작업 목록과 연결한 플랫폼 모두의 사용 한도.
  // 실패는 칸 안에 붉은 줄을 그리지 않고 앱 맨 위 안내 띠 하나로(↻ = 같은 새로고침). 작업 목록을 하나도 못 받았으면 중립 빈 화면만 둬요.
  const { bind, indicator, busy: pullBusy } = usePull(() => Promise.all([load({ pull: true }), refreshLimits(), approvals.refresh?.()]));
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
  const connectedKinds = chipKinds(kinds, info?.ais);
  // 고른 에이전트가 연결이 끊겼으면 '전체'로 봐요(Mac 정보를 받기 전에는 고른 값 그대로).
  const platform = platformPicked === 'all' || !info?.ais || connectedKinds.some((k) => k.id === platformPicked) ? platformPicked : 'all';
  const visibleRows = rows && (platform === 'all' ? rows : tasksOnPlatform(rows, platform));
  const counts = platformCounts(rows || []); // 거르기 시트의 고른 플랫폼 줄에만 보이는 작업 수(Mac 에이전트 목록의 칩과 같은 규칙, D19)
  shown.current = !offline && !!visibleRows?.length;
  const enter = useArrivals(rows?.map((r) => r.key), !!rows);
  // 서비스 봇 실행의 승인은 Mac 에서만 해요(r3 D2): 폰은 작업 승인만
  const taskApprovals = approvals.list;
  const visibleApprovals = platform === 'all' ? taskApprovals : tasksOnPlatform(taskApprovals, platform);
  // 내 차례인 작업(세션 키 → 기다리는 종류): 줄 끝 꼬리표와 위 띠의 개수(단계 C G2)
  const waiting = waitingSessions(taskApprovals.map((a) => ({ ...a, roomId: a.scope?.kind === 'solo' ? a.scope.key : null })));
  const waitingRows = (visibleRows || []).filter((r) => waiting.has(r.key));
  const [gathered, setGathered] = useState(false);
  const gather = gathered && waitingRows.length > 0;
  const platformName = platform === 'all' ? t('home.board.agentFallback') : kinds.find(k => k.id === platform)?.label || aiName(platform);
  // Mac은 켜져 있는데 연결한 에이전트가 하나도 없음(지난 대화·승인 요청도 없음): 고르기 칸 대신 연결 안내 빈 화면을 둡니다.
  const noAgents = !offline && fresh && !!info && !problem && !connectedKinds.length && !rows?.length && !taskApprovals.length;
  // 이번에 받기 전에는 기억해 둔 빈 목록으로 빈 화면을 단정하지 않고 뼈대를 둬요.
  const waitingFirst = !offline && !problem && (!rows || (!fresh && !rows.length));
  const showFilters = !offline && !noAgents;
  // Mac 이 꺼졌을 때 흐린 지난 목록의 줄: 밀기 없이 누르기·길게 누르기 모두 흐린 작업 시트(U-123)
  const [dimRow, setDimRow] = useState(null);
  const dimActions = { swipeFor: () => null, openMenu: setDimRow };
  const [viewOpen, setViewOpen] = useState(false); // 머리 거르기 아이콘의 시트(에이전트 · 정렬, B7)
  // 머리 줄 아래 막대: 이미 보이는 목록을 다시 받을 때만, 300ms 를 넘을 때부터(최소 500ms). 당기는 중·처음 받기(뼈대)·Mac 꺼짐에는 숨어요.
  const bar = useShownWhile(loadIndicator({ hasData: !!rows && !waitingFirst, pullBusy, refreshing, offline }) === 'bar');
  return (
    <div className="screen tab-screen task-screen">
      <BigHead title={t('nav.lists.agent')} lead={null}
        right={<>
          {showFilters ? <IconButton icon="Filter" label={t('mobile.aiHome.viewTitle')} dot={platform !== 'all'} onClick={() => setViewOpen(true)} /> : null}
          {offline
            // Mac 이 꺼져도 새 작업 단추는 자리를 지키되 흐리게 막아 둬요(까닭은 제목 아래 Mac 줄이 알려요, B7)
            ? <IconButton icon="Compose" label={t('home.board.newTask')} disabled />
            : <StartBox key={sid} sid={sid} remote={remote} info={info} limits={limits} refreshLimits={refreshLimits} platform={platform} onStarted={onOpen} />}
        </>} />
      <div className={`load-bar${bar ? ' on' : ''}`} {...(bar ? { role: 'progressbar', 'aria-label': t('mobile.aiHome.reloadAria') } : { 'aria-hidden': 'true' })} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        <BigTitle title={t('nav.lists.agent')} sub={<MacLine remote={remote} macs={macs} mac={mac} off={off} limits={limits} onRefresh={refreshLimits} onGuide={onMacGuide} />} />
        {visibleApprovals.length && !offline && waitingRows.length ? (
          <section className="task-approvals" aria-label={t('mobile.aiHome.approvalsAria', { n: visibleApprovals.length })}>
            {/* 기다림 띠(단계 C G2): '작업 3개가 기다려요' 개수만. 누르면 기다리는 작업만 위로 모으고, 다시 누르면 돌아와요. 답은 그 작업 화면의 승인 칸에서 */}
            <WaitBand n={waitingRows.length} open={gather} onToggle={() => setGathered((v) => !v)} />
          </section>
        ) : visibleApprovals.length ? (
          <section className="task-approvals" aria-label={t('mobile.aiHome.approvalsAria', { n: visibleApprovals.length })}>
            {/* 목록에 없는 작업의 요청(목록을 아직 받지 않았거나 Mac 이 꺼짐): 예전처럼 첫 요청 또는 승인 목록을 열어요 */}
            <ApprovalStrip inline list={visibleApprovals} right={<Remain expiresAt={visibleApprovals[0].expiresAt} />}
              onOpen={() => { if (visibleApprovals.length > 1 && onApprovals) onApprovals(); else approvals.open(visibleApprovals[0].id); }} />
          </section>
        ) : null}
        <Sheet open={viewOpen} onClose={() => setViewOpen(false)} title={t('mobile.aiHome.viewTitle')}>
          {/* 연결한 에이전트가 하나여도 다른 것을 골라 둔 상태면 '전체'로 돌아갈 수 있게 보여요(Codex 리뷰 PR #74) */}
          {connectedKinds.length > 1 || platform !== 'all' ? (
            <Section title={t('mobile.aiHome.agentsTitle')}>
              {/* 플랫폼 줄은 아이콘 + 이름, 고른 줄만 작업 수도(D19, Mac 에이전트 목록의 칩과 같은 수 platformCounts) */}
              {[{ id: 'all', label: t('bots.homeKind.all') }, ...connectedKinds].map((k) => {
                const on = platform === k.id;
                const n = k.id === 'all' ? counts.all : counts.by.get(k.id) || 0;
                return (
                  <Choice key={k.id} name="task-platform" checked={on} onChange={() => { choosePlatform(k.id); setViewOpen(false); }}
                    label={on ? <>{k.label}<span className="task-pick-n">{num(n)}</span></> : k.label}
                    hint={k.off ? t('chat.fmt.notConnected') : ''} lead={k.id === 'all' ? null : <AgentIcon icon={agentIconOf(k.id)} label={k.label} tile size={16} />} />
                );
              })}
            </Section>
          ) : null}
          <Section title={t('mobile.aiHome.sortTitle')}>
            <Choice name="task-sort" checked={!groupByAgent} onChange={() => { chooseGrouping('recent'); setViewOpen(false); }} label={t('solo.ui.byRecent')} />
            <Choice name="task-sort" checked={groupByAgent} onChange={() => { chooseGrouping('agent'); setViewOpen(false); }} label={t('solo.ui.byAgent')} />
          </Section>
        </Sheet>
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
          // 새 작업은 머리의 연필 하나로(빈 화면의 같은 단추는 뺐어요, B7)
          <Empty icon="Layers" title={platform === 'all' ? t('mobile.aiHome.noTasksAll') : t('mobile.aiHome.noTasksOf', { name: platformName || t('mobile.aiHome.thisAgent') })}>
            {t('mobile.aiHome.noTasksBody')}
          </Empty>
        ) : null}
        {!offline && gather ? (
          <div className="list-swap" key="waiting">
            <section className="task-group task-wait-group">
              <h2>{t('mobile.aiHome.waitGroup')} <span>{waitingRows.length}</span><button type="button" className="task-wait-all" onClick={() => { haptic('tap'); setGathered(false); }}>{t('mobile.aiHome.showAll')}</button></h2>
              <ul>{recentSoloRows(waitingRows).map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} actions={taskActions} wait={waiting.get(r.key)} />)}</ul>
            </section>
          </div>
        ) : null}
        {!offline && !gather && visibleRows?.length > 0 ? <div className="list-swap" key={`${platform}:${groupByAgent ? 'agent' : 'recent'}`}><TaskList rows={visibleRows} groupByAgent={groupByAgent} kinds={kinds} onOpen={onOpen} enter={enter} actions={taskActions} waiting={waiting} /></div> : null}
        {!offline ? taskActions.elements : null}
        {/* Mac 이 꺼져 있으면 마지막으로 받은 목록을 그대로 읽을 수 있게 둬요(가운데 상자 없이, B7). 목록이 통째로 사라지지 않게(점검 PX-052).
            줄을 누르거나 길게 누르면 같은 작업 시트를 흐린 항목으로 열고 까닭 한 줄을 보여요(반응 없이 막히던 것, U-123). */}
        {offline && lastRows?.length ? (
          <div className="task-offline">
            <p className="sec-empty">{t('mobile.aiHome.lastList')}</p>
            <TaskList rows={lastRows} groupByAgent={groupByAgent} kinds={agentKinds(lastInfo?.ais)} onOpen={setDimRow} enter={() => false} actions={dimActions} />
          </div>
        ) : offline ? <p className="sec-empty">{t('mobile.aiHome.whenMacOn')}</p> : null}
        <Sheet open={!!dimRow} onClose={() => setDimRow(null)} title={dimRow ? dimRow.name || t('solo.unnamedTask') : ''}>
          <SheetItems items={dimSheetItems(dimRow)} onPick={() => {}} />
          <p className="sheet-note">{t('mobile.aiHome.whenMacOn')}</p>
        </Sheet>
      </div>
    </div>
  );
}

/**
 * 새 작업 시트의 플랫폼 칩을 누르면 열리는 칸(제목 "플랫폼 · 모델 · 추론 강도"): 플랫폼 줄(아이콘과 이름, D12) → 그 플랫폼의 모델 목록 → 추론 강도 막대.
 * 모델·추론 강도는 작업 화면 입력칸의 칩(AiTaskMeter TaskPlatformChip)과 같은 ModelPane 이라 고르는 움직임·맨 위 값 규칙(고르지 않으면 맨 위 모델)이 같아요.
 * withEffort 가 false 면(옛 Mac: 새 작업에 추론 강도를 받지 않음) 막대를 숨겨요.
 */
export function StartPlatformPane({ available, ais, connection, sel, withEffort, busy = false, onAgent, onPick }) {
  const { t } = useT();
  const choices = (Array.isArray(ais) ? ais.find((x) => x.id === connection)?.choices : null) || [];
  return (
    <>
      <PaneHead label={t('ai.chat.platformHead')} />
      <div role="radiogroup" aria-label={t('ai.chat.platformHead')}>
        {available.map((row) => (
          <PickRow key={row.id} role="radio" icon={<AgentIcon icon={agentIconOf(row.id)} label={row.label} size={18} />} label={row.label} checked={row.id === connection}
            hint={row.id === connection ? t('ai.setup.now') : ''} disabled={busy} onClick={() => { if (row.id !== connection) onAgent(row.id); }} />
        ))}
      </div>
      {connection && choices.length > 0 ? (
        <>
          <hr className="bs-sep" />
          {/* 작업 화면 칩과 같은 모델 목록·추론 강도 막대. 고른 값은 시작할 때 함께 보내요 */}
          <ModelPane ai={connection} ais={ais} opts={sel} save={onPick} withEffort={withEffort} name="start-model" />
        </>
      ) : null}
    </>
  );
}

/**
 * 새 작업 시트가 처음 고른 값(순수): 새 작업에 추론 강도를 받는 Mac(info.startEffort)이면 그 플랫폼에서 마지막으로 고른 모델·추론 강도(ais[].last, D20),
 * 시트에서 고른 것이 있으면 그것. 옛 Mac 이면 모델만(처음 '', 맨 위 모델로 보임). → { withEffort, sel: { model, effort } }
 */
export function startPick(info, kind, picks = {}) {
  const withEffort = !!info?.startEffort;
  const last = withEffort ? info?.ais?.find((x) => x.id === kind)?.last : null;
  const base = { model: typeof last?.model === 'string' ? last.model : '', effort: typeof last?.effort === 'string' ? last.effort : '' };
  return { withEffort, base, sel: picks[kind] || base };
}

/**
 * 새 작업 시트의 승인 방식(순수, PH-018): 새 작업에 승인 방식을 받는 Mac(info.startMode)이고 그 플랫폼이 시작할 값(ais[].last.mode)을 알려 줬을 때만 칩을 그려요.
 * shown: 칩에 보일 값(시트에서 고른 것, 없으면 Mac 이 알려 준 값), send: 시작할 때 보낼 값(Mac 이 알려 준 값과 다르게 고른 때만, 아니면 undefined).
 */
export function startMode(info, kind, modes = {}) {
  const last = info?.startMode ? info?.ais?.find((x) => x.id === kind)?.last?.mode : undefined;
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
export function attachLimits(info) {
  const a = info?.attach;
  if (!(a && Number.isSafeInteger(a.size) && a.size > 0 && Number.isSafeInteger(a.count) && a.count > 0)) return null;
  // total: 한 번에 보낼 파일 전체 크기(Mac 의 받아 두는 상한, 감사 P2-5). 알려 주지 않은 Mac 은 확인하지 않아요
  return { size: a.size, count: a.count, ...(Number.isSafeInteger(a.total) && a.total > 0 ? { total: a.total } : {}) };
}

// 보내기 한 묶음의 번호(무작위 16바이트 base64url, Mac 의 solo.file batch)
const newBatch = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function StartBox({ remote, sid, info, limits, refreshLimits, platform, onStarted }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [connection, setConnection] = useState('');
  const [text, setText] = useState('');
  const [folder, setFolder] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState({}); // 시트를 연 동안 플랫폼마다 고른 { model, effort }(고르지 않은 플랫폼은 Mac 이 알려 준 마지막 값)
  const [modes, setModes] = useState({}); // 시트를 연 동안 플랫폼마다 고른 승인 방식(고르지 않은 플랫폼은 Mac 이 알려 준 값, PH-018)
  const [pickOpen, setPickOpen] = useState(false); // 플랫폼 칩의 시트
  const [error, setError] = useState('');
  const task = useRef(null);
  const kind = connection;
  const ai = info?.ais?.find(x => x.id === kind);
  const available = agentKinds(info?.ais).filter(row => info.ais.some(entry => entry.id === row.id && entry.ok));
  const label = available.find(entry => entry.id === connection)?.label || t('home.board.agentFallback');
  const opts = folderOptions(info);
  const value = folder !== undefined && opts.some((o) => o.value === folder) ? folder : opts[0]?.value;
  const { withEffort, base, sel } = startPick(info, kind, picks); // withEffort: 새 작업에 추론 강도를 받는 Mac
  const selectedModel = sel.model;
  const pick = async (patch) => { setPicks((cur) => ({ ...cur, [kind]: { ...(cur[kind] || base), ...patch } })); return true; };
  const changeAgent = id => { setConnection(id); setFolder(undefined); setError(''); };
  const ready = !busy && !!text.trim() && value !== undefined && ai?.ok && remote.mac?.sid === sid;
  const assertTarget = () => {
    if (remote.mac?.sid !== sid) throw new Error(t('mobile.aiHome.macChanged'));
  };
  const listRef = useListInput(); // 맡길 일 칸의 목록 자동 서식(@app/lib/useListInput.js)
  const mode = startMode(info, kind, modes);
  // 첫 요청에 붙일 그림 하나(작업 입력칸과 같은 부품·같은 128KB 한도, Mac 새 작업 화면의 첨부, PH-018). 보낼 수 없는 파일은 아래 오류 줄에 까닭
  const { image, setImage, pick: pickImage } = useAiImage((why) => { haptic('bad'); setError(why); });
  const fileLimits = attachLimits(info);
  const attach = useAiFiles(fileLimits || { size: 0, count: 0 }, (why) => { haptic('bad'); setError(why); });
  const [sending, setSending] = useState(null); // 파일을 Mac 에 보내는 중: { n, total, pct }
  // 다시 시도(감사 P2-4): 그 작업에 Mac 이 이미 받아 준 첨부 번호를 파일마다 기억해 다시 올리지 않아요. batch 는 이 보내기 묶음의 번호
  // (다시 시도해도 같음, 시트를 새로 열거나 작업이 바뀌면 새 번호 → Mac 이 보내지 않은 옛 묶음을 지움)
  const uploaded = useRef(null); // { key, batch, ids: Map(첨부 타일 key → 첨부 번호) }
  const attached = (key) => {
    if (!fileLimits) return image ? { image: { name: image.name, bytes: image.bytes } } : undefined;
    if (!attach.files.length) return undefined;
    if (uploaded.current?.key !== key) uploaded.current = { key, batch: newBatch(), ids: new Map() };
    const memo = uploaded.current;
    const list = attach.files;
    const onProgress = ({ file, files, sent, total }) => setSending({ n: file + 1, total: files, pct: total ? Math.floor((sent * 100) / total) : 100 });
    const onUploaded = (i, id) => { if (list[i]) memo.ids.set(list[i].key, id); };
    return { files: list.map((x) => ({ name: x.name, blob: x.blob, image: x.image, ...(memo.ids.has(x.key) ? { id: memo.ids.get(x.key) } : {}) })), onProgress, onUploaded, batch: memo.batch };
  };
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    const body = toWire(text).trim(); // 글머리표 "• " 는 마크다운 "- " 로
    setError('');
    try {
      const f = value;
      assertTarget();
      const settings = JSON.stringify([kind, f, selectedModel, withEffort ? sel.effort : null, mode.send ?? null]);
      if (task.current?.settings !== settings) {
        if (selectedModel && !info?.agentSessionModels) {
          throw new Error(t('mobile.aiHome.macOld'));
        }
        const key = withEffort ? await remote.solo.start(kind, f, selectedModel, sel.effort, mode.send) : await remote.solo.start(kind, f, info?.agentSessionModels ? selectedModel : undefined, undefined, mode.send);
        task.current = { key, settings };
      }
      assertTarget();
      const { key } = task.current;
      await remote.solo.send(key, body, attached(key));
      assertTarget();
      task.current = null;
      uploaded.current = null;
      setText('');
      setImage(null);
      attach.clear();
      onStarted({ key, ai: kind, ...(selectedModel ? { model: selectedModel } : {}), name: body.slice(0, 40), cwd: f === '' ? info.defaultFolder : f || '' });
      return true;
    } catch (e) {
      haptic('bad');
      if (e?.code === 'bad_request' && !e?.file) uploaded.current = null; // Mac 이 받아 둔 번호를 찾지 못함(30분 지남·Mac 다시 켬): 다음엔 다시 올려요
      setError(e?.file ? t('mobile.aiParts.fileSendFailed', { name: e.file, reason: errorText(e) }) : errorText(e));
      return false;
    } finally { setBusy(false); setSending(null); }
  };
  const begin = () => {
    // 처음부터 에이전트를 고른 채로 엽니다(보던 에이전트 → 맨 앞). 비워 두면 연결 문제가 없는데도 "연결을 확인해 주세요"가 보였습니다.
    const initial = available.find(entry => entry.id === platform)?.id || available[0]?.id || '';
    setPicks({});
    setModes({});
    setImage(null);
    attach.clear();
    uploaded.current = null;
    changeAgent(initial);
    setOpen(true);
  };
  // 시트를 연 뒤에 Mac 정보가 온 경우(Mac 을 막 다시 켰을 때 등)에도 그때 미리 고릅니다. 실기기에서 '에이전트 선택'으로 비어 있었음.
  const firstAvailable = available.find(entry => entry.id === platform)?.id || available[0]?.id || '';
  useEffect(() => { if (open && !connection && firstAvailable) changeAgent(firstAvailable); }, [open, connection, firstAvailable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!newTaskAsk.pending || !info) return; newTaskAsk.pending = false; if (Date.now() - newTaskAsk.at < 15e3) begin(); }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <IconButton icon="Compose" label={t('home.board.newTask')} onClick={begin} />
      {/* 새 작업은 화면을 채우는 입력 화면(B7, Claude·Codex 앱의 새 대화처럼). Mac 새 작업 화면과 같은 자리(2026-12-15 소유자 결정):
          맡길 일 칸 위에는 작업 폴더 칩(첨부한 그림·파일이 있으면 그 아래 타일), 칸 아래 줄 왼쪽에 [첨부]·승인 방식 칩(PH-018), 오른쪽에 플랫폼 칩
          (누르면 플랫폼·모델 시트), 그 아래 "마지막으로 선택한 설정으로 시작" 안내 */}
      <Sheet full open={open} onClose={() => { if (!busy) setOpen(false); }} title={t('solo.newTask')}>
        {opts.length ? (
          <div className="task-picks" role="group" aria-label={t('solo.ui.workFolder')}>
            <label className="chat-chip task-pick">
              <Icon.Folder size={15} />
              <select disabled={busy} value={value} onChange={(e) => setFolder(e.target.value)} aria-label={t('solo.ui.workFolder')}>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              <Icon.Down size={14} />
            </label>
          </div>
        ) : null}
        {fileLimits ? <AiFileTiles files={attach.files} busy={busy} onRemove={attach.remove} /> : <AiImageChip image={image} onRemove={() => setImage(null)} />}
        <AutoTextarea ref={listRef} className="task-compose" rows={6} readOnly={busy} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('mobile.aiHome.requestPh', { label })} aria-label={t('mobile.aiHome.request')} />
        {available.length ? (
          <div className="task-start-tools" role="group" aria-label={t('mobile.aiHome.runAgentAria')}>
            {/* Mac 새 작업 화면·작업 입력칸과 같은 차례: [그림 붙이기] · [승인 방식 ⌄] ……… [플랫폼 칩] */}
            <AiAttachButton disabled={busy} {...(fileLimits ? { onFiles: (list) => { setError(''); attach.add(list); } } : { onFile: (f) => { setError(''); pickImage(f); } })} />
            {mode.on ? <StartModeChip ai={kind} mode={mode.shown} disabled={busy} onPick={(v) => setModes((cur) => ({ ...cur, [kind]: v }))} /> : null}
            <span className="grow" />
            <AiChip icon={connection || 'none'} name={label} detail={modelText(info?.ais, connection, withEffort ? sel : { model: selectedModel })} open={pickOpen} disabled={busy} onOpen={() => setPickOpen(true)} />
          </div>
        ) : null}
        <p className="task-remember">{t('solo.ui.rememberNote')}</p>
        <Sheet open={pickOpen} onClose={() => setPickOpen(false)} title={t('ai.chat.platformPanel')}>
          <StartPlatformPane available={available} ais={info?.ais || []} connection={connection} sel={sel} withEffort={withEffort} busy={busy} onAgent={changeAgent} onPick={pick} />
        </Sheet>
        {connection ? <LimitNote data={limits} ai={connection} className="task-limit" onRefresh={refreshLimits} /> : null}
        {info && !available.length ? <p className="sheet-note">{t('mobile.aiHome.connectFirst')}</p> : info && connection && !ai?.ok ? <p className="sheet-note">{t('mobile.aiHome.checkConn', { name: aiName(kind) })}</p> : info && !opts.length ? <p className="sheet-note">{t('mobile.aiHome.openFolder')}</p> : null}
        <SheetFooter>
          {sending ? <p className="sheet-note" role="status">{t('mobile.aiParts.fileSending', sending)}</p> : null}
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

// fromPush: 폰 알림을 눌러 열었음(이 작업 줄을 아직 받지 않았을 수 있어 목록에서 이름·폴더를 한 번 받아 와요)
export function SoloChat({ room, active = true, sKey, ai, name, cwd, fromPush = false, me, toast, onBack, onOpen = null, onAgent = null }) {
  const { t } = useT();
  useReadWhileShown(room, sKey, active);
  // 목록에서 받아 둔 이 작업 줄(고정·이름). 이름을 바꾸면 다시 받아 머리 제목도 바꿔요.
  const sid = room.remote?.mac?.sid || '';
  const [row, setRow] = useState(() => seenTasks(room, sid)?.find((r) => r.key === sKey) || { key: sKey, ai, name, cwd });
  const folder = folderName(row.cwd || cwd);
  // 입력칸 아래 줄: 왼쪽 승인 방식(보기만), 오른쪽 플랫폼 칩(모델·추론 강도, Mac 작업 화면의 플랫폼 칩)
  const task = useTaskOptions(room, sKey, toast);
  // 두 칩을 남는 폭에 맞춤(좁으면 추론 강도 → 승인 방식 글 → 모델 글 차례로 통째로 뺌, 단계 C G3)
  const chipFit = useChipFit(room, ai, task);
  // 작업 정보 시트의 작업 동작(이름 바꾸기·갈래·삭제): 삭제하면 목록으로 돌아가요.
  const actions = useTaskActions({ remote: room.remote, toast, onOpen, reload: async (id) => {
    if (id === 'archive' || id === 'delete') { onBack?.(); return; }
    try { const list = await room.remote.solo.list(); const next = list.find((r) => r.key === sKey); if (next) setRow(next); } catch { /* 그대로 둠 */ }
  } });
  const missing = fromPush && !row.name && !row.at;
  useEffect(() => {
    if (!missing || !sid) return undefined;
    let live = true;
    room.remote.solo.list().then((list) => { const next = list.find((r) => r.key === sKey); if (live && next) setRow(next); }, () => {});
    return () => { live = false; };
  }, [missing, sid, sKey, room]);
  const mode = modeLabel(row.ai || ai, task.opts?.mode);
  return (
    <>
      <AiChat
        room={room} scope={soloScope(sKey)} ai={ai} me={me} toast={toast} onBack={onBack} onAgent={onAgent}
        title={row.name || name || (missing ? aiName(ai) : t('home.board.newTask'))} sub={<span className="plat-inline"><AgentIcon icon={agentIconOf(ai)} label={aiName(ai)} size={12} />{[aiName(ai), folder].filter(Boolean).join(' · ')}</span>}
        placeholder={t('mobile.aiHome.askPh', { name: aiName(ai) })}
        // 정보는 두세 줄(에이전트는 머리 부제에 있어요), 동작은 이름 바꾸기·분기·삭제만(B7)
        info={[[t('solo.ui.workFolder'), row.cwd || cwd || t('mobile.aiHome.defaultFolder')], [t('ai.chat.mode'), mode ? t('mobile.aiHome.modeOnMac', { mode }) : t('mobile.aiHome.askEach')]]}
        infoActions={(close) => <SheetItems items={taskScreenItems(row)} onPick={(id) => { close(); actions.run(row, id); }} />}
        composerFoot={<TaskModeChip ai={ai} task={task} fit={chipFit} />}
        composerChip={<TaskPlatformChip room={room} ai={ai} task={task} fit={chipFit} />}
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
