// 간단히 보기의 진행 화면(설계 design/agent-progress 셋째 판, 2026-12-22 소유자 확정). 계산은 lib/turnProgress.js(폰과 공용), 모양은 turnProgress.css.
//  · TurnFlow: 답. AI 가 쓴 글은 모두 그대로 보이고, 글 사이에 한 일만 회색 한 줄("파일 8개 읽음, 명령 5개 실행 ›")로 접어요(2026-12-30 소유자). 도는 중과 끝난 뒤가 같아요.
//  · StepsLine·StepList: 그 한 줄과 펼친 목록(보조 에이전트 칸도 같은 것, AgentPane.jsx)
//  · ProgressCard: 할 일과 그 일을 맡은 보조 에이전트. 줄을 누르면 오른쪽 칸, 둘 이상이면 [모두 멈추기].
// 하는 일과 전체 시간은 입력칸 위 상태 줄 하나가 말해요(O 고리는 그 줄에만). 카드의 시간은 시계 하나(useSecond)를 함께 써서 그 글자만 다시 그려요.
import React, { memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, IconButton } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { STATUS_LABEL } from '../lib/aiParts.js';
import { LIVE_STATES, span, stateWord } from '../lib/aiTasks.js';
import { cardItems, cardRows, flowTurn, keepBlocks, keepRows, stepRows, stopIds } from '../lib/turnProgress.js';
import { agentRefOf } from '../lib/agentPane.js';
import { useSecond } from '../lib/useSecond.js';
import { AgentOpen, AskShown, DiffCount, FileOpener, LiveScroll, LoneWork, PartList, PicsInFlow, TaskBoardCtx, ToolImages, dropOpen, isLoneWork, keepOpen, openableFile, picsLabel, useFoundAny, useOpen, wasOpen } from './AiParts.jsx';
import { TaskSteps, useTaskOpens } from './AgentStatus.jsx';
import { num } from '../lib/format.js';

const Elapsed = memo(function Elapsed({ since }) {
  const now = useSecond(since > 0);
  return since > 0 ? <span className="turn-time">{span(Math.max(0, now - since))}</span> : null;
});

/** 한 일 하나를 여는 길. 보조 에이전트와 파일은 오른쪽 칸으로(go), 나머지는 그 자리에서 자세히(찾는 말이 든 줄은 늘 펼침). 파일을 어떻게 승인했는지는 그 칸의 이름 아래에 보여요(asked) */
// shows: 펼치면 하나뿐인 일의 내용까지 바로 보이는 줄(StepBody). 그 일을 펼친 것으로 기억해, 다음 일이 붙어 묶음이 되어도 읽던 내용이 접히지 않아요
function useStep(r, sid, shows = false) {
  const openAgent = useContext(AgentOpen);
  const opener = useContext(FileOpener);
  const [own, toggle] = useOpen(`${sid}:step:${r.id}`);
  const found = useFoundAny(r.parts);
  const file = r.kind === 'file' ? openableFile(r.part, opener) : null;
  const go = r.kind === 'agent' && openAgent ? () => openAgent(agentRefOf(r.part)) : file ? () => opener.open(file, r.part.line || 0, r.part.line || 0, { ...r.part, asked: r.parts.flatMap((p) => p.asked || []) }) : null;
  const open = found || (!go && own);
  const work = r.parts.filter((p) => ['tool', 'diff'].includes(p.kind) && !p.parent);
  const lone = work.length === 1;
  const key = `${sid}:${work[0]?.id}`;
  const reading = shows && lone && own && !go && !r.running && r.kind !== 'agent';
  useEffect(() => { if (reading) keepOpen(key); }, [reading, key]);
  const press = () => { if (open) for (const p of work) dropOpen(`${sid}:${p.id}`); toggle(); };
  return { open, lone, press: { onClick: go || press, ...(go ? {} : { 'aria-expanded': open }) } };
}

// 줄을 펼친 안. 줄 이름이 곧 그 일의 이름이라 단계 줄을 되풀이하지 않고 내용만 보여요.
function StepBody({ r, lone, sid, onToast }) {
  if (r.kind === 'todo') return <TodoList items={r.parts[0].items} />;
  if (r.parts.length === 1 && isLoneWork(r.parts[0])) return <LoneWork p={r.parts[0]} name={r.name} failed={r.failed} />;
  return <AskShown.Provider value={lone && !r.running && r.kind !== 'agent' ? 'open' : lone}><PartList flat parts={r.parts} sid={sid} onToast={onToast} /></AskShown.Provider>;
}

// 펼친 목록의 한 줄
const StepRow = memo(function StepRow({ r, sid, onToast }) {
  const { t } = useT();
  const { open, lone, press } = useStep(r, sid, true);
  const note = r.kind === 'agent' ? t('ai.did.agentName') : r.sub;
  return (
    <li className={`turn-step${open ? ' open' : ''}`}>
      <button type="button" className="turn-step-line" {...press}>
        <span className="turn-step-name" title={r.name}>{r.name}</span>
        {note && <span className="turn-step-sub" title={note}>{note}</span>}
        {r.failed && <span className="turn-step-bad">{STATUS_LABEL.error}</span>}
        <span className="turn-step-end">{r.end}</span>
        <Icon.Chevron open={open} size={12} />
      </button>
      {r.why && !open && <p className="turn-step-why selectable">{r.why}</p>}
      {open && <div className="turn-step-body"><StepBody r={r} lone={lone} sid={sid} onToast={onToast} /></div>}
    </li>
  );
});

export function StepList({ parts, sid, withTodo = false, onToast }) {
  const boardById = useContext(TaskBoardCtx);
  const keep = useRef(null);
  if (!keep.current) keep.current = new Map();
  const rows = useMemo(() => keepRows(stepRows(parts, { boardById, withTodo }), keep.current), [parts, boardById, withTodo]);
  return <ul className="turn-steps" role="list">{rows.map((r) => <StepRow key={r.id} r={r} sid={sid} onToast={onToast} />)}</ul>;
}

/** 접은 줄의 펼침 열쇠: 도는 동안의 하는 중 목록(AiChat)과 끝난 뒤의 줄이 같은 열쇠를 써요. n: 일 묶음의 순번(flowTurn) */
export const workFold = (foldKey, n) => `${foldKey}:work:${n}`;
/**
 * 이어서 한 일의 접은 한 줄(line: lib/turnProgress.js stepsLine). 일이 하나면 목록을 거치지 않고 바로 그 일로, 여럿이면 목록을 펼쳐요.
 * k: 펼침을 기억하는 열쇠(도는 중에 펼친 것이 끝난 뒤에도 이어지게 같은 열쇠를 써요)
 */
export function StepsLine({ line, k, parts, sid, withTodo = false, onToast }) {
  return line.only ? <StepLink line={line} k={k} sid={sid} onToast={onToast} /> : <StepFold line={line} k={k} parts={parts} sid={sid} withTodo={withTodo} onToast={onToast} />;
}

// 접은 줄 하나: 왼쪽은 누르는 줄, 오른쪽 끝은 그 일이 낸 그림(있을 때만). 그림을 누르면 줄을 펼치지 않고 크게 봐요
const FoldRow = ({ line, open, press }) => {
  const { t } = useT();
  const head = <button type="button" className="turn-fold-line" {...press}><LineHead line={line} open={open} /></button>;
  return line.images?.length ? <div className="turn-fold-row">{head}<ToolImages line images={line.images} label={picsLabel(null, t)} /></div> : head;
};

const LineHead = ({ line, open }) => (
  <>
    <span className="turn-fold-label" title={line.label}>{line.label}</span>
    {line.note && <span className="turn-fold-note">{line.note}</span>}
    {line.failed && <span className="turn-step-bad">{STATUS_LABEL.error}</span>}
    <DiffCount added={line.added} removed={line.removed} />
    <Icon.Chevron open={open} size={12} />
  </>
);

function StepLink({ line, k, sid, onToast }) {
  const r = line.only;
  const { open, lone, press } = useStep(r, sid, true);
  return (
    <div className="turn-fold" data-fold={k}>
      <FoldRow line={line} open={open} press={press} />
      {open && <div className="turn-fold-body"><StepBody r={r} lone={lone} sid={sid} onToast={onToast} /></div>}
    </div>
  );
}

function StepFold({ line, k, parts, sid, withTodo, onToast }) {
  // 일이 하나일 때 펼쳐 두었으면(StepLink) 일이 더 붙은 뒤에도 펼친 채로 시작해요
  const [own, toggle] = useOpen(k, parts.some((p) => wasOpen(`${sid}:step:w:${p.id}`)));
  const open = useFoundAny(parts) || own;
  return (
    <div className="turn-fold" data-fold={k}>
      <FoldRow line={line} open={open} press={{ 'aria-expanded': open, onClick: toggle }} />
      {open && <StepList parts={parts} sid={sid} withTodo={withTodo} onToast={onToast} />}
    </div>
  );
}

/**
 * 간단히 보기의 답(도는 중 live 와 끝난 뒤가 같음): AI 가 쓴 글은 모두 그대로, 글 사이에 한 일만 한 줄(lib/turnProgress.js flowTurn).
 * foldKey: 접은 줄의 펼침 열쇠(끼워 넣은 말로 나눈 묶음마다 따로) · now: 마지막 말 뒤의 일은 하는 중 줄을 눌러 봐요(AiChat) · tick: 바뀌면 펼침을 다시 읽어요
 */
export const TurnFlow = memo(function TurnFlow({ parts, sid, foldKey = sid, live = false, now = false, approvals, onToast, tick = 0 }) {
  const boardById = useContext(TaskBoardCtx);
  const keep = useRef(null);
  if (!keep.current) keep.current = new Map();
  const blocks = useMemo(() => keepBlocks(flowTurn(parts, { boardById, live, now }), keep.current), [parts, boardById, live, now]);
  const { t } = useT();
  // 접힌 줄이 많은 답도 보이는 것이 적어, 보이는 줄만 그리는 칸(LiveRows)은 쓰지 않아요. 찍은 화면은 낸 일의 줄 오른쪽 끝에(FoldRow), 만든 그림은 그 줄 바로 아래에(펼친 줄 안에서는 다시 그리지 않음)
  return (
    <LiveScroll.Provider value={null}><PicsInFlow.Provider value>
      {blocks.map((b, i) => (b.kind === 'show'
        ? <PartList key={b.id} parts={b.parts} sid={sid} approvals={approvals} onToast={onToast} streaming={live} tail={i === blocks.length - 1} />
        : b.kind === 'pics' ? <ToolImages key={b.id} images={b.images} label={picsLabel(b.parts[0], t)} />
          : <StepsLine key={b.id} line={b} k={workFold(foldKey, b.n)} parts={b.parts} sid={sid} withTodo={!live} onToast={onToast} />))}
    </PicsInFlow.Provider></LiveScroll.Provider>
  );
});

// 할 일 카드의 보조 에이전트(백그라운드 명령) 한 줄: 이름 · 하는 일 · 시간 ›. 보조 에이전트는 오른쪽 칸, 다른 작업은 그 자리에서 최근 단계와 [멈추기].
const AgentRow = memo(function AgentRow({ r, bad = false, onStop, onDismiss }) {
  const { t } = useT();
  const openAgent = useContext(AgentOpen);
  const [open, setOpen] = useState(false);
  const go = r.ref && openAgent ? () => openAgent(r.ref) : null;
  const live = LIVE_STATES.has(r.state);
  const steps = useTaskOpens(r.task || r);
  const canStop = !!r.stop && !!onStop;
  const opens = !!go || !r.task || steps || canStop; // 보일 것도 멈출 것도 없는 명령은 누르는 줄이 아니에요
  const Line = opens ? 'button' : 'div';
  const word = bad || (live && r.state !== 'running') ? stateWord(r.state) : '';
  return (
    <li className={`turn-agent${r.depth ? ' kid' : ''}${bad ? ' bad' : ''}`}>
      <Line className={`turn-agent-line${opens ? '' : ' static'}`} {...(!opens ? {} : { type: 'button', ...(go ? { title: t('ai.agentLog.openLabel', { name: r.title }) } : { 'aria-expanded': open }), onClick: go || (() => setOpen((v) => !v)) })}>
        <span className="turn-agent-name">{r.title}</span>
        <span className="turn-agent-note" title={r.note || undefined}>{r.note}</span>
        {word ? <span className={`turn-agent-state is-${r.state}`}>{word}</span> : <Elapsed since={live ? r.startedAt : 0} />}
        {opens && <Icon.Chevron open={open} size={12} />}
      </Line>
      {onDismiss && <IconButton className="sm" label={t('ai.tasks.dismiss')} onClick={() => onDismiss(r.id)}><Icon.Close size={12} /></IconButton>}
      {open && !go && r.task && <div className="turn-agent-body">
        <TaskSteps x={r.task} />
        {canStop && <BusyButton className="link-btn" onClick={() => onStop([r.stop])}>{t('ai.tasks.stop')}</BusyButton>}
      </div>}
    </li>
  );
});

function AgentRows({ rows, onStop }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const c = cardRows(rows, all);
  return (
    <ul className="turn-agents" role="list">
      {c.rows.map((r) => <AgentRow key={r.id} r={r} onStop={onStop} />)}
      {c.more > 0 && <li><button type="button" className="turn-more" onClick={() => setAll(true)}>{t('ai.did.more', { n: c.more })}</button></li>}
    </ul>
  );
}

// 멈출 수 있는 보조 에이전트가 둘 이상일 때만(하나는 그 줄을 눌러 상세에서 멈춰요)
function StopAll({ rows, onStop, folded = false }) {
  const { t } = useT();
  const ids = stopIds(rows);
  // 접혀서 다 보이지 않으면 몇 개를 멈추는지 말해요
  const label = folded && cardRows(rows).more > 0 ? t('ai.tasks.stopAllN', { n: ids.length }) : t('ai.tasks.stopAll');
  return onStop && ids.length > 1 ? <BusyButton className="turn-stop-all" onClick={() => onStop(ids)}>{label}</BusyButton> : null;
}

const ITEM_WORD = { done: 'ai.did.itemDone', running: 'ai.did.itemRun' };

/** 할 일 하나(보기만): 동그라미와 글. children: 그 일을 맡은 보조 에이전트 줄 */
function TodoItem({ x, children = null }) {
  const { t } = useT();
  return (
    <li className={x.status === 'done' || x.status === 'running' ? x.status : 'todo'}>
      <span className="turn-dot" role="img" aria-label={t(ITEM_WORD[x.status] || 'ai.did.itemTodo')}>{x.status === 'done' ? <Icon.Check size={11} /> : null}</span>
      <span className="turn-todo-text selectable">{x.text}</span>
      {children}
    </li>
  );
}

/** 끝난 차례의 할 일 목록: 도는 동안의 카드와 같은 모양으로 */
const TodoList = ({ items }) => <ul className="turn-todos" role="list">{(items || []).map((x, i) => <TodoItem key={i} x={x} />)}</ul>;

/**
 * 할 일 카드. card: lib/turnProgress.js 의 progressCard 값 · onStop(ids): 멈추기(없으면 단추 없음) · onDismiss(id): 실패한 줄 닫기
 */
export const ProgressCard = memo(function ProgressCard({ card, onStop = null, onDismiss = null }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  if (!card) return null;
  const list = cardItems(card.items, all);
  return (
    <section className="turn-card" aria-label={card.total ? t('ai.did.todo') : card.title}>
      <header className="turn-card-head">
        <b>{card.total ? t('ai.did.todo') : card.title}</b>
        {card.total > 0 ? <>
          <span className="turn-bar" aria-hidden="true">{card.items.length <= 12 ? card.items.map((x, i) => <i key={i} className={x.status} />) : <i className="whole" style={{ '--done': card.done / card.total }} />}</span>
          <span className="turn-count" role="img" aria-label={t('ai.did.progress', { done: card.done, total: card.total })}>{num(card.done)}/{num(card.total)}</span>
        </> : card.rows.length > 0 ? <StopAll rows={card.rows} onStop={onStop} folded /> : null}
      </header>
      {card.total > 0 && (
        <ul className="turn-todos" role="list">
          {list.items.map((x, i) => (
            <TodoItem key={i} x={x}>{x.rows.length > 0 && <><StopAll rows={x.rows} onStop={onStop} folded /><AgentRows rows={x.rows} onStop={onStop} /></>}</TodoItem>
          ))}
          {list.more > 0 && <li className="turn-todos-rest"><button type="button" className="turn-more" onClick={() => setAll(true)}>{t('ai.did.more', { n: list.more })}</button></li>}
        </ul>
      )}
      {card.rows.length > 0 && <>
        {card.total > 0 && <div className="turn-card-sub"><b>{t('ai.did.agentTitle')}</b><StopAll rows={card.rows} onStop={onStop} folded /></div>}
        <AgentRows rows={card.rows} onStop={onStop} />
      </>}
      {/* 개발 서버 같은 백그라운드 작업은 할 일과 따로, 하나씩 멈춰요 */}
      {card.bg.length > 0 && <>
        {(card.total > 0 || card.rows.length > 0) && <div className="turn-card-sub"><b>{t('ai.did.bgTitle')}</b></div>}
        <AgentRows rows={card.bg} onStop={onStop} />
      </>}
      {card.trouble.length > 0 && <ul className="turn-agents trouble" role="list">{card.trouble.map((r) => <AgentRow key={r.id} r={r} bad onDismiss={onDismiss} />)}</ul>}
    </section>
  );
});
