// 입력칸 바로 위 상태 줄 하나(설계 agent-activity P2): 지금 차례의 진행("명령 2개를 실행하는 중 · 55초 · 보조 에이전트 3개")과 백그라운드 작업판
// ("보조 에이전트 3개 도는 중 · 마지막 활동 8초 전", 다 끝나면 흐리게 "보조 에이전트 3개 끝남")을 한 줄로. 누르면 입력칸 위 팝오버에 목록이 떠요
// (기록 칸을 밀어 올리지 않음). 목록에서 모두 멈추기·줄별 멈추기·닫기·최근 단계·시작한 차례로 가기를 그대로 해요.
// 한 줄에 다 못 쓰면 뒤 조각부터 통째로 빠져요(P8, .ai-status-text 가 한 줄 높이로 넘친 조각을 숨김).
// 일하는 동안(차례·백그라운드 작업)은 맨 앞에 O 고리(WorkSpin), 끝남·실패·기다림은 멈춘 점이에요.
// 자료는 범위 상태 extra.tasks(electron/ai/taskBoard.mjs), 모양 계산은 lib/aiTasks.js(폰과 같음).
import React, { memo, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { BusyButton, IconButton, Leave, WorkSpin } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { isCommandTask, shownTarget } from '../lib/aiParts.js';
import { CommandOf, ToolBody } from './AiParts.jsx';
import { stateWord, statusPieces, statusView, taskNote, taskTail, LIVE_STATES } from '../lib/aiTasks.js';

const KIND_ICON = { agent: Icon.Bot, shell: Icon.Terminal, terminal: Icon.Terminal, monitor: Icon.Search, workflow: Icon.Layers, repeat: Icon.Clock, other: Icon.Layers };
const TICK_MS = 5000; // 경과·"8초 전" 을 다시 그리는 간격(1초마다 세는 것은 지금 차례의 시계 하나만)

// 범위마다 닫은(×) 줄: 화면을 다시 열어도 다시 뜨지 않게 메모리에 둡니다.
const dismissedBy = new Map();
export const dismissedOf = (scope) => { if (!dismissedBy.has(scope)) dismissedBy.set(scope, new Set()); return dismissedBy.get(scope); };

function useNow(active, ms = TICK_MS) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [active, ms]);
  return now;
}

/**
 * live: 지금 차례의 글(LiveClock 등, 없으면 null) · waiting: 그 글이 사람을 기다리는 정지 글인지(고리 없음) · tasks: 작업판(extra.tasks) · scope: 범위 키(닫은 줄 기억)
 * since: 내 마지막 말의 시각(이 뒤에 끝난 작업만 "끝남"으로 셈) · open·onOpen(bool): 목록 팝오버(대화 안 끝남 줄도 열어요)
 * quiet: 간단히 보기. 도는 일의 목록은 대화 안 할 일 카드가 보이므로 줄은 누르는 줄이 아니고, 잘 끝난 뒤에는 줄을 두지 않아요(실패는 그대로 알리고 눌러 목록)
 * now: 지금 하는 일을 펼치는 손잡이 { open, toggle, list, slot }(list 면 줄 바로 아래 slot 자리에 AiChat 이 목록을 그려요, 없으면 누르는 줄이 아님)
 * canStop·onStop(task)·onGoTurn(task)·resetAt: 목록 줄의 동작 · hasTurn(task): 대화에 그것을 시작한 줄이 있는지(없으면 [시작한 차례로 가기]를 두지 않음) · onDetail(task): 보조 에이전트 줄을 누르면 상세 창(설계 agent-activity P4) · stop: 입력칸 없는 대화의 [중지]
 */
export const AgentStatus = memo(function AgentStatus({ live = null, waiting = false, tasks, scope, since = 0, open = false, onOpen, canStop = false, onStop, hasTurn, onGoTurn, onDetail = null, resetAt = 0, stop = null, quiet = false, now: steps = null }) {
  const { t } = useT();
  const [, bump] = useState(0);
  const dismissed = dismissedOf(scope);
  const hasLive = (tasks || []).some((x) => LIVE_STATES.has(x.state) && !x.fg && x.kind !== 'repeat');
  const now = useNow(hasLive || open);
  const view = useMemo(() => statusView(tasks, { now, since, dismissed }), [tasks, now, since, dismissed.size]); // eslint-disable-line react-hooks/exhaustive-deps
  const { tone, pieces } = statusPieces(view, now);
  const rows = view.live.length + view.trouble.length + view.recent.length + view.ended.length;
  const box = useRef(null);
  const nowId = useId(); // 분할 화면에서 두 대화가 함께 펼쳐도 겹치지 않는 자리 id
  // 상태가 바뀐 줄만 화면 읽기 프로그램에 알립니다(1초 시계는 읽지 않음).
  const said = useRef(new Map());
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    const lines = [];
    for (const x of tasks || []) {
      const before = said.current.get(x.id);
      if (before && before !== x.state) lines.push(t('ai.tasks.changed', { name: x.title || t(`ai.tasks.kind.${x.kind}`), state: stateWord(x.state) }));
      said.current.set(x.id, x.state);
    }
    if (lines.length) setAnnounce(lines.join('. '));
  }, [tasks, t]);
  // 팝오버: Esc·바깥 누르기로 닫아요.
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!box.current?.contains(e.target)) onOpen?.(false); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onOpen?.(false); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); };
  }, [open, onOpen]);
  const sr = <span className="sr-only" aria-live="polite">{announce}</span>;
  // 지금 차례가 돌면 그 글이 앞에 서고(보조 에이전트 수는 그 시계 꼬리에 있음), 아니면 작업판 조각
  const shown = live || pieces.length > 0;
  if (!shown && !stop) return sr;
  const doneOnly = !live && !view.live.length && pieces.length > 0;
  if (quiet && doneOnly && !view.bad && !open && !stop) return sr;
  const canOpen = rows > 0 && !!onOpen && (!quiet || open || (doneOnly && view.bad > 0));
  // 도는 차례의 글은 1초마다 바뀌어 role=status 로 두지 않아요(화면 읽기 프로그램이 매번 읽음). 시작·끝은 AiChat 의 LiveNote 가 알려요.
  const text = (
    <span className="ai-status-text">
      {live}
      {!live && pieces.map((p, i) => <span key={i} className="ai-status-piece">{i ? ` · ${p}` : p}</span>)}
    </span>
  );
  const nowList = !!steps?.open && !!steps.list && !canOpen;
  const mark = live ? (waiting ? null : <WorkSpin />) : !pieces.length ? null : tone === 'run' ? <WorkSpin /> : <i className={`ai-status-dot ${tone}`} aria-hidden="true" />;
  return (
    <div ref={box} className={['ai-status', !live && tone, open && 'open', quiet && 'quiet', nowList && 'with-now'].filter(Boolean).join(' ')}>
      {sr}
      {canOpen ? (
        <button type="button" className="ai-status-line" aria-expanded={open} aria-haspopup="dialog" title={t('ai.tasks.openList')} onClick={() => onOpen(!open)}>
          {mark}{text}<span className="ai-status-chev"><Icon.Right size={12} /></span>
        </button>
      ) : steps ? (
        <button type="button" className="ai-status-line now" aria-expanded={steps.open} aria-controls={nowList ? nowId : undefined} aria-description={t('ai.tasks.nowTitle')} onClick={steps.toggle}>
          {mark}{text}<span className="ai-status-chev"><Icon.Chevron open={steps.open} size={12} /></span>
        </button>
      ) : <div className="ai-status-line static" role={live && !waiting ? undefined : 'status'}>{mark}{text}</div>}
      {doneOnly && <IconButton className="sm" label={t('ai.tasks.dismiss')} onClick={() => { for (const x of view.done) dismissed.add(x.id); onOpen?.(false); bump((n) => n + 1); }}><Icon.Close size={12} /></IconButton>}
      {stop}
      {/* 지금 하는 일 목록: 줄 바로 아래. 길면 이 안에서 넘기고 새 일이 늘 아래 끝에 보여요(column-reverse) */}
      {nowList && <div className="ai-status-now" id={nowId} ref={steps.slot} />}
      {open && canOpen && (
        <Leave kind="menu" className="ai-status-pop" role="dialog" aria-label={t('ai.tasks.title')}>
          <TaskList view={view} now={now} canStop={canStop} onStop={onStop} hasTurn={hasTurn} onGoTurn={onGoTurn} onDetail={onDetail} resetAt={resetAt} onDismiss={(id) => { dismissed.add(id); bump((n) => n + 1); }} />
        </Leave>
      )}
    </div>
  );
});

/** 팝오버 안 목록: 머리("백그라운드 작업" · [모두 멈추기]) · 도는 줄 → 문제 줄 → 방금 끝난 줄 · 끝난 작업 N개(접음) */
function TaskList({ view, now, canStop, onStop, hasTurn, onGoTurn, onDetail, resetAt, onDismiss }) {
  const { t } = useT();
  const [rowOpen, setRowOpen] = useState(() => new Set());
  const [endedOpen, setEndedOpen] = useState(false);
  const toggleRow = (id) => setRowOpen((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const rows = [...view.live, ...view.trouble, ...view.recent];
  // [모두 멈추기]는 보조 에이전트만(개발 서버 같은 명령은 줄마다 하나씩). 다른 작업이 섞여 있으면 무엇을 몇 개 멈추는지 말해요
  const stoppable = view.live.filter((x) => x.kind === 'agent');
  const mixed = stoppable.length < view.live.length;
  return (
    <div className="ai-tray-body">
      <div className="ai-tray-head">
        <b className="ai-tray-title">{t('ai.tasks.title')}</b>
        {canStop && stoppable.length > 1 && <BusyButton className="link-btn" onClick={() => onStop?.(stoppable.map((x) => x.id))}>{mixed ? t('ai.tasks.stopAgentsN', { n: stoppable.length }) : t('ai.tasks.stopAll')}</BusyButton>}
      </div>
      <ul className="ai-tray-list" role="list">
        {rows.map((x) => <TrayRow key={x.id} x={x} now={now} open={rowOpen.has(x.id)} onToggle={() => toggleRow(x.id)} canStop={canStop} onStop={onStop} hasTurn={hasTurn} onGoTurn={onGoTurn} onDetail={onDetail} onDismiss={onDismiss} resetAt={resetAt} />)}
      </ul>
      {view.ended.length > 0 && (
        <>
          <button type="button" className="link-btn ai-tray-more" aria-expanded={endedOpen} onClick={() => setEndedOpen((v) => !v)}>{t('ai.tasks.ended', { n: view.ended.length })}<Icon.Chevron open={endedOpen} size={12} /></button>
          {endedOpen && <ul className="ai-tray-list" role="list">{view.ended.map((x) => <TrayRow key={x.id} x={x} now={now} open={rowOpen.has(x.id)} onToggle={() => toggleRow(x.id)} hasTurn={hasTurn} onGoTurn={onGoTurn} onDetail={onDetail} />)}</ul>}
        </>
      )}
    </div>
  );
}

/** 그 줄을 펼치면 보일 것이 있는지: 명령은 보일 명령·결과가 있을 때만(단계가 없음) */
export const useTaskOpens = (x) => { const commandOf = useContext(CommandOf); return !isCommandTask(x) || !!x.steps?.length || !!commandOf?.(x); };
/** 그 작업의 최근 단계, 명령이면 명령과 결과(목록 줄과 할 일 카드의 백그라운드 명령 줄이 함께 써요) */
export function TaskSteps({ x }) {
  const { t } = useT();
  const commandOf = useContext(CommandOf);
  if (x.kind === 'repeat') return null;
  if (isCommandTask(x) && !x.steps?.length) { const run = commandOf?.(x); return run ? <ToolBody p={{ ...run, group: 'command' }} /> : null; }
  if (!x.steps?.length) return <p className="hint ai-tray-empty">{t('ai.tasks.noSteps')}</p>;
  return (
    <ul className="ai-tray-step-list" aria-label={t('ai.tasks.steps')}>
      {x.steps.map((s) => (
        <li key={s.id} className={`ai-tray-step ${s.status}`}>
          <span className="ai-tray-step-label">{s.label}</span>
          {s.target && <span className="part-target" title={s.target}>{shownTarget(s.target)}</span>}
          {s.status !== 'done' && s.status !== 'running' && <span className={`part-state ${s.status}`}>{t(`ai.status.${s.status === 'error' ? 'error' : 'stopped'}`)}</span>}
        </li>
      ))}
    </ul>
  );
}

function TrayRow({ x, now, open, onToggle, canStop = false, onStop, hasTurn, onGoTurn, onDetail = null, onDismiss, resetAt = 0 }) {
  const { t } = useT();
  const Kind = KIND_ICON[x.kind] || Icon.Layers;
  const live = LIVE_STATES.has(x.state);
  const note = taskNote(x);
  const name = x.title || t(`ai.tasks.kind.${x.kind}`);
  const tone = x.state === 'limit' ? ' limit' : x.state === 'failed' ? ' bad' : x.state === 'waiting' ? ' wait' : '';
  const detail = !!onDetail && x.kind === 'agent';
  const canGo = !!onGoTurn && x.kind !== 'repeat' && !!hasTurn?.(x);
  const opens = useTaskOpens(x) || canGo;
  const Line = opens ? 'button' : 'div'; // 보일 것이 없는 명령은 누르는 줄이 아니에요
  return (
    <li className={`ai-tray-row${x.depth ? ' kid' : ''}${note ? ' two' : ''}${open ? ' open' : ''}`}>
      <div className="ai-tray-line">
        {/* 보조 에이전트 줄은 누르면 상세 창(받은 지시·한 일·결과), 다른 작업은 펼쳐 최근 단계 */}
        <Line className={`ai-tray-row-btn${opens ? '' : ' static'}`} {...(!opens ? {} : { type: 'button', ...(detail ? { title: t('ai.agentLog.openLabel', { name }) } : { 'aria-expanded': open }), onClick: detail ? () => onDetail(x) : onToggle })}>
          <span className="ai-tray-icon">{x.depth ? <span className="ai-tray-kid" aria-hidden="true">↳</span> : null}<Kind size={14} className="part-dim" />{live && <i className={`ai-tray-dot sm${tone || ' run'}`} aria-hidden="true" />}</span>
          <span className="ai-tray-main">
            <span className="ai-tray-name" title={name}>{name}{x.agent && x.kind === 'agent' && <span className="ai-tray-agent"> · {x.agent}</span>}</span>
            {note && <span className="ai-tray-note" title={note}>{note}</span>}
          </span>
          <span className={`ai-tray-state${tone}`}>{taskTail(x, { now, resetAt, brief: true })}</span>
          {detail && <Icon.Right size={12} className="part-dim" />}
        </Line>
        {live && canStop && onStop && <IconButton className="sm" label={t('ai.tasks.stop')} busyLabel={t('ai.tasks.stopping')} onClick={() => onStop([x.id])}><Icon.Close size={12} /></IconButton>}
        {!live && onDismiss && x.state !== 'done' && <IconButton className="sm" label={t('ai.tasks.dismiss')} onClick={() => onDismiss(x.id)}><Icon.Close size={12} /></IconButton>}
      </div>
      {open && opens && !detail && (
        <div className="ai-tray-steps">
          <p className="ai-tray-full">{taskTail(x, { now, resetAt })}</p>
          <TaskSteps x={x} />
          {canGo && <button type="button" className="link-btn" onClick={() => onGoTurn(x)}>{t('ai.tasks.goTurn')}</button>}
        </div>
      )}
    </li>
  );
}
