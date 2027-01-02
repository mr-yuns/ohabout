// 대화 위의 진행 판(설계 design/agent-progress 넷째 판, 2026-12-22 소유자 확정): 누른 것 하나를 아래에서 올라오는 판으로 보여요(앱의 Sheet 그대로, 대화가 뒤에 보임).
//   { list }  지금 하는 일(맨 아래 상태 줄을 누르면): 일하는 중 · [모두 멈추기] · 끝남(실패는 까닭과 함께 맨 위)
//   { agent } 보조 에이전트(AgentDetail.jsx) · { task } 다른 백그라운드 작업의 최근 단계 · { step } 한 일 하나(명령과 결과) · { file } 바뀐 파일 하나(Review.jsx)
// 판 안에서 더 들어가면 옆에서 밀려 들어오고, ‹ 나 오른쪽으로 밀기(60px)로 뒤로 가요. 앞 판은 그대로 살아 있어 뒤로 가면 보던 자리예요.
// 목록 판은 내용 높이, 그 밖은 화면 높이에서 64px 을 뺀 높이(한 번 커진 판은 닫을 때까지 그대로).
import React, { memo, useCallback, useContext, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { LIVE_STATES, spent, stateWord, taskNote, taskTail } from '@app/lib/aiTasks.js';
import { STATUS_LABEL, askedOnce, failNote, isCommandTask, taskCommand, toolMeta } from '@app/lib/aiParts.js';
import { stopTasks } from '@app/lib/stopTasks.js';
import { freshParts, heldRows, heldSteps, nowList, nowSteps, sawParts, saysState } from '@app/lib/turnProgress.js';
import { useSecond } from '@app/lib/useSecond.js';
import { Busy, Icon, Sheet, errorText, haptic } from './parts.jsx';
import { AgentOpen, StepOpen } from './agentOpen.js';
import { AgentSteps, AllOutput, AskLines, Board, DiffBody, StepsOpen, ToolBody, diffLabel, hasAsks, hasDiffBody, imageCount, isCommand, outputOf, toolInput, toolOutput } from './AiSteps.jsx';
import { StepSrc, canFetch, useStepData } from './stepData.js';
import { stepLabel } from '../../../app/electron/ai/toolSteps.mjs';
import { shownStatus } from '../../../app/electron/ai/denyText.mjs';
import { Elapsed, StepList, StopAll, TodoList } from './TurnProgress.jsx';
import AgentPage from './AgentDetail.jsx';
import { ReviewBody } from './Review.jsx';
import { macGone } from './macWhy.js';
import { prefersReducedMotion } from './motion.js';
import { swipeBack } from './swipeBack.js';
import './workSheet.css';
import { num } from '@app/lib/format.js';

let seq = 0;

const taskSpent = (x) => (x.startedAt && x.endedAt - x.startedAt >= 1000 ? spent(x.endedAt - x.startedAt) : '');
/** 멈춘 까닭이 있음: 까닭이 이미 "…멈췄어요"라 상태 낱말(멈춤)을 앞에 또 붙이지 않아요 */
const saysStop = (x) => x?.state === 'stopped' && !!x.error;

/** 목록의 한 줄: 이름, 아래에 "하는 일 · 시간"(끝났으면 "끝남 · 시간", 실패면 까닭. 멈춘 것은 묶음 이름이 "멈춤"이라 되풀이하지 않음), 오른쪽에 [멈추기] 나 › */
const NowRow = memo(function NowRow({ r, onOpen, onStop }) {
  const { t } = useT();
  const { offAt } = useContext(Board);
  const live = LIVE_STATES.has(r.state);
  const bad = !live && r.state !== 'done';
  const why = bad ? r.task?.error || r.note : r.note;
  const lead = live ? (r.state === 'running' ? r.note : stateWord(r.state)) : [bad && r.state !== 'stopped' ? stateWord(r.state) : '', why].filter(Boolean).join(' · ');
  return (
    <li className={`now-row${r.depth ? ' kid' : ''}${bad ? ' bad' : ''}${r.state === 'stopped' ? ' stopped' : ''}`}>
      <button type="button" className="now-open" onClick={() => onOpen(r)}>
        <span className="now-name">{r.title}</span>
        <span className="now-note"><span className="now-say">{lead || (live && r.kind !== 'repeat' ? stateWord(r.state) : '')}</span>{live ? <Elapsed since={r.startedAt} before={' · '} /> : r.took >= 1000 ? <span className="turn-time">{lead ? ' · ' : ''}{spent(r.took)}</span> : null}</span>
        {live && r.stop && onStop ? null : <Icon.Right size={14} />}
      </button>
      {live && r.stop && onStop ? <Busy className="icon-btn now-stop" disabled={!!offAt} aria-label={`${r.title} ${t('ai.tasks.stop')}`} busyLabel={`${r.title} ${t('ai.tasks.stopping')}`} onClick={() => onStop([r.stop])}><i aria-hidden="true" /></Busy> : null}
    </li>
  );
});

/** steps: 이 차례에 지금 하고 있는 일(명령·읽은 파일…, @app/lib/turnProgress.js nowSteps). 보조 에이전트는 아래 묶음이 보여요 · remote: 끊긴 동안(offAt) 왜인지 묻는 곳(macWhy.js). 판은 화면의 띠를 가려서 "Mac 꺼짐"만 한 번 말해요(D-39) */
export function NowPage({ rows, steps = null, remote = null, onOpen, onStop }) {
  const { t } = useT();
  const group = (title, list, tail = null) => (list.length ? (
    <section className="now-group">
      <header><h3>{title} <span>{num(list.length)}</span></h3>{tail}</header>
      <ul role="list">{list.map((r) => <NowRow key={r.id} r={r} onOpen={onOpen} onStop={onStop} />)}</ul>
    </section>
  ) : null);
  const { offAt } = useContext(Board);
  const gone = offAt && rows.live.length + rows.bg.length ? macGone(remote) : '';
  const cut = rows.done.filter((r) => r.state === 'stopped'), done = rows.done.filter((r) => r.state !== 'stopped'); // 멈춘 것을 "끝남"이라고 하지 않아요
  const other = rows.live.length + rows.bg.length + rows.done.length > 0;
  return <>{gone ? <p className="agent-detail-hint now-gone" role="status">{t(gone)}</p> : null}
    {steps?.length ? <section className="now-group">{other ? <header><h3>{t('ai.fold.steps')}</h3></header> : null}<StepList parts={steps} /></section> : null}
    {group(t('ai.tasks.nowLive'), rows.live, <StopAll rows={rows.live} onStop={onStop} />)}{group(t('ai.did.bgTitle'), rows.bg)}{group(t('ai.tasks.state.stopped'), cut)}{group(t('ai.tasks.state.done'), done)}</>;
}

/** 보조 에이전트가 아닌 백그라운드 작업: 상태와 최근 단계, 명령이면 명령과 지금까지 받은 결과(run: taskCommand) */
export function TaskPage({ x, remote = null, skew = 0, run = null }) {
  const { t } = useT();
  const live = !!x && LIVE_STATES.has(x.state);
  const { offAt } = useContext(Board);
  const tick = useSecond(live && !offAt);
  const now = (offAt || tick) - (Number(skew) || 0);
  if (!x) return <p className="ai-task-empty">{t('ai.tasks.noSteps')}</p>;
  const gone = live && offAt ? macGone(remote) : '';
  if (x.kind === 'repeat') return <div className="ai-task-detail"><p className="ai-task-detail-state">{taskTail(x)}</p></div>;
  return (
    <div className="ai-task-detail">
      {gone ? <p className="agent-detail-hint now-gone" role="status">{t(gone)}</p> : null}
      <p className="ai-task-detail-state">{saysStop(x) ? [x.error, taskSpent(x)].filter(Boolean).join(' · ') : taskTail(x, { now, compact: true })}</p>
      {!saysStop(x) && taskNote(x) ? <p className="ai-task-detail-note selectable">{taskNote(x)}</p> : null}
      {isCommandTask(x) && !x.steps?.length ? <CommandCards input={run?.input} output={run?.output} /> : <><h3 className="ai-task-steps-title">{t('ai.tasks.steps')}</h3>
      {x.steps?.length ? (
        <ul className="ai-task-steps">
          {x.steps.map((s) => (
            <li key={s.id} className={`ai-task-step ${s.status}`}>
              {s.status === 'running' ? <i className="ai-task-dot run" aria-hidden="true" /> : s.status === 'error' ? <Icon.Close size={13} className="ai-tool-bad" /> : <Icon.Check size={13} className="ai-kind" />}
              <span className="ai-task-step-label">{s.label}</span>
              {s.target ? <span className="ai-task-step-target">{s.target}</span> : null}
            </li>
          ))}
        </ul>
      ) : <p className="ai-task-empty">{t('ai.tasks.noSteps')}</p>}</>}
    </div>
  );
}

const Card = ({ title, tail = '', children }) => <section className="step-card"><header><b>{title}</b>{tail ? <span className="step-card-meta">{tail}</span> : null}</header>{children}</section>;

/** 명령과 결과 카드(tail: "종료 1 · 3.2초") */
function CommandCards({ input = '', output = '', tail = '', all = null }) {
  const { t } = useT();
  return (
    <>
      {input ? <Card title={t('ai.tasks.kind.shell')}><pre className="selectable">{input}</pre></Card> : null}
      {output || tail ? <Card title={t('ai.parts.result')} tail={tail}>{output ? <pre className="selectable">{output}</pre> : null}{all}</Card> : null}
    </>
  );
}

// 끝난 모습의 말(실패·거절함·막힘·멈춤). 이름과 견주지 않아요(이름에 "멈춤"이 들었을 수 있음): 제목이 이미 "거절함 · …"으로 시작할 때만 빼요
const stateWordOf = (p, name) => (p.status === 'running' || saysState(name, p) ? '' : STATUS_LABEL[shownStatus(p)] || '');
/** 명령이 아닌 한 일: 판의 제목(name)이 그 일의 이름이라 단계 줄을 되풀이하지 않고, 제목에 없는 것만 보여요(정함 166).
 * 그 아래에 그 일의 입력·결과(도구)나 고친 내용(파일)을 Mac 과 같이 보여요. 바로 오지 않은 것은 Mac 에서 받아요(stepData.js) */
function OneStep({ p, name }) {
  const { t } = useT();
  const file = p.kind === 'diff';
  const src = useContext(StepSrc);
  const detail = file ? hasDiffBody(p, src) : p.kind === 'tool' && p.group !== 'agent' && !!(toolInput(p) || toolOutput(p) || p.url || canFetch(src, p));
  const n = imageCount(p);
  const bits = [file ? diffLabel(p, t) : stepLabel(p), file ? `+${num(p.added || 0)} −${num(p.removed || 0)}` : '', n > 0 ? t('ai.parts.imageCount', { n }) : '', toolMeta(p)].filter((x) => x && !name.includes(x)).concat(stateWordOf(p, name) || []);
  const why = failNote(p) || p.note || '';
  const line = bits.join(' · ') || (hasAsks(p) || why || detail ? '' : t('ai.tasks.state.done')); // 더 보일 것이 없어도 판이 비지 않게
  return (
    <>
      <AskLines p={p} />
      {why ? <p className="agent-detail-hint selectable">{why}</p> : null}
      {line ? <p className="agent-detail-hint">{line}</p> : null}
      {detail ? <div className="step-one-body">{file ? <DiffBody p={p} /> : <ToolBody p={p} />}</div> : null}
    </>
  );
}

/** 한 일 하나: 명령이면 명령과 결과 카드(받은 만큼 모두), 여럿이면 단계 줄. 판의 제목이 말의 첫 줄이면(step.id 가 s:) 그 일의 이름은 줄로 남겨요 */
function StepPage({ step, parts, me }) {
  const { t } = useT();
  const tools = parts.filter((p) => p.kind === 'tool');
  const src = useContext(StepSrc);
  // 명령 하나: 명령과 결과 카드. 받은 출력이 잘렸으면(more) 나머지를 Mac 에서 받아 그 카드에 채워요
  const one = tools.length === 1 && isCommand(tools[0]) && parts.every((p) => p === tools[0] || p.kind === 'text') && (toolInput(tools[0]) || typeof tools[0].output === 'string' || canFetch(src, tools[0])) ? tools[0] : null;
  const got = useStepData(one, !!one);
  if (parts.length === 1 && parts[0].kind === 'todo') return <TodoList items={parts[0].items} />;
  const work = parts.filter((p) => (p.kind === 'tool' || p.kind === 'diff') && !p.parent);
  const named = String(step?.id || '').startsWith('w:');
  if (!one && named && parts.length === 1 && work.length === 1) return <OneStep p={work[0]} name={String(step.name || '')} />;
  // 말에 딸린 하나뿐인 일이면 어떻게 승인했는지와 그 일의 입력·결과나 고친 내용까지 바로 보이게 펼친 채로.
  // 아직 도는 일·보조 에이전트는 접은 채(Mac TurnProgress StepBody 의 AskShown 'open' 과 같은 규칙)
  if (!one) return <StepsOpen.Provider value={work.length === 1 && !step?.running && step?.kind !== 'agent'}><AgentSteps parts={parts} me={me} /></StepsOpen.Provider>;
  const input = typeof got.data?.input === 'string' ? got.data.input.trim() : toolInput(one);
  const output = outputOf(got.data, one);
  const said = parts.filter((p) => p !== one);
  // "종료 1 · 3.2초". 멈춘 명령은 멈췄다고도(Mac 과 같게), 종료 코드가 말해 주는 실패는 되풀이하지 않아요
  const tail = [Number.isInteger(one.exit) && one.status === 'error' ? '' : stateWordOf(one, named ? step.name : ''), toolMeta(one)].filter(Boolean).join(' · ');
  return (
    <>
      {said.length ? <AgentSteps parts={said} me={me} /> : null}
      <AskLines p={one} />
      <CommandCards input={input} output={output} tail={tail} all={got.data?.hasFull ? <AllOutput p={one} /> : null} />
      {got.busy ? <p className="agent-detail-hint">{t('mobile.notices.loading')}</p> : null}
      {typeof one.output === 'string' || typeof got.data?.output === 'string' || got.busy || ['running', 'denied'].includes(one.status) ? null : <p className="agent-detail-hint">{t('mobile.aiParts.outputOnMac')}</p>}
    </>
  );
}

/** 보조 에이전트와 그 안의 일은 빼고 */
const withoutAgents = (parts) => { const out = new Set(parts.filter((p) => p.kind === 'tool' && p.group === 'agent').map((p) => p.id)); return parts.filter((p) => !out.has(p.id) && !out.has(p.parent)); };
const pageKind = (v) => (v?.list ? 'list' : v?.agent ? 'agent' : v?.task ? 'task' : v?.file ? 'file' : 'step');
/** 목록 판의 제목: 도는 것이 없으면(끝나거나 멈춘 것뿐) "지금 하는 일"이라 하지 않아요 */
export const listTitle = (rows, t, steps = null) => {
  const busy = rows?.live.length || rows?.bg.length || (steps?.shown?.length && !steps.over);
  return t(busy ? 'ai.tasks.nowTitle' : steps?.over ? 'ai.fold.steps' : rows?.done.length ? 'ai.tasks.title' : 'ai.tasks.nowTitle');
};
const pageTitle = (v, t, rows, steps) => (v?.list ? listTitle(rows, t, steps) : v?.agent ? v.agent.title || t('ai.agentLog.title') : v?.file ? String(v.file).split('/').pop() : v?.title || (v?.step?.parts?.[0]?.kind === 'text' ? t('ai.fold.steps') : v?.step?.name) || ''); // 말의 온 글이 안에 있으면 그 첫 줄을 제목으로 되풀이하지 않아요
/** 처음부터 큰 판: 내용이 뒤에 오거나 자라는 보조 에이전트와 파일. 한 일 하나와 목록은 앱의 다른 판처럼 내용만큼만 올라와요 */
const isTall = (v) => !!(v.agent || v.file || v.files);

/**
 * ctl: { current: { open(view), close() } } 여는 손잡이(대화가 다시 그려지지 않게 열림은 이 부품이 가져요)
 * snap: 뒤에 있는 대화의 지금 모습 { entries, parts, board(작업판의 줄들, 모르면 null), skew, dismissed, stopTask, send, ready }(그릴 때마다 새 값)
 */
export function WorkSheet({ ctl, remote, scope, snap, me = null, toast }) {
  const { t } = useT();
  const [stack, setStack] = useState([]);
  const [open, setOpen] = useState(false);
  const [dir, setDir] = useState(''); // 'next' 들어감 · 'prev' 뒤로
  const [heads, setHeads] = useState({}); // 판 번호 → { title, stop }(보조 에이전트 판이 알려 줌)
  const [tall, setTall] = useState(false);
  const body = useRef(null);
  const scrolls = useRef(new Map());
  const top = stack.at(-1) || null;
  const { offAt } = useContext(Board);

  const topKey = useRef('');
  topKey.current = top?.key || '';
  const show = useCallback((view, first) => {
    const v = { ...view, key: `w${(seq += 1)}` };
    setDir(first ? '' : 'next');
    setTall((was) => isTall(v) || (!first && was));
    setStack((cur) => (first ? [v] : [...cur, v]));
    setOpen(true);
  }, []);
  const push = useCallback((view) => {
    const el = body.current?.parentElement;
    if (el) scrolls.current.set(topKey.current, el.scrollTop); // 뒤로 오면 보던 자리로
    show(view, false);
  }, [show]);
  const pop = () => { haptic('tap'); setDir('prev'); setStack((cur) => (cur.length > 1 ? cur.slice(0, -1) : cur)); };
  const close = useCallback(() => setOpen(false), []);
  useImperativeHandle(ctl, () => ({ open: (view) => { scrolls.current.clear(); last.current = {}; show(view, true); }, close }), [show, close]);

  // 판이 바뀌면: 스크롤을 그 판의 자리로, 화면 읽기 초점은 제목으로. 높이가 커지면 커진 만큼 아래에서 올라와요(앱의 길이·곡선).
  const title = useRef(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    const items = body.current?.parentElement;
    if (!open || !items || !top) { height.current = 0; return; }
    items.scrollTop = scrolls.current.get(top.key) || 0;
    if (stack.length > 1 || dir) title.current?.focus?.({ preventScroll: true });
    const panel = items.closest('.sheet');
    const grown = panel ? panel.offsetHeight - height.current : 0;
    if (dir === 'next' && height.current && grown > 8 && !prefersReducedMotion() && panel.animate) {
      const css = getComputedStyle(document.documentElement);
      panel.animate([{ transform: `translateY(${grown}px)` }, { transform: 'none' }], { duration: parseFloat(css.getPropertyValue('--dur')) || 220, easing: css.getPropertyValue('--ease-out').trim() || 'ease-out' });
    }
  }, [top?.key, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { height.current = open ? body.current?.closest('.sheet')?.offsetHeight || 0 : 0; });

  // 오른쪽으로 밀어 뒤로(swipeBack.js)
  const back = useRef(null);
  back.current = pop;
  const [touch] = useState(() => swipeBack({ page: () => body.current?.querySelector(':scope > .work-page:not([hidden])'), back: () => back.current() }));
  const swipe = stack.length > 1 ? touch : {};

  const openAgent = useCallback((ref) => push({ agent: ref }), [push]);
  const stopIds = snap.stopTask ? (ids) => stopTasks(ids, snap.stopTask, (m) => toast?.(m, 'bad'), errorText) : null;
  const openRow = (r) => { haptic('select'); push(r.ref ? { agent: r.ref } : { task: r.id, title: r.title }); };
  // 도는 일의 목록은 판이 열려 있을 때만 세요
  const listed = open && stack.some((v) => v.list);
  const rows = useMemo(() => (listed ? nowList(snap.parts, { board: snap.board, boardKnown: !!snap.board, dismissed: snap.dismissed }) : null), [listed, snap.parts, snap.board, snap.dismissed]);
  const last = useRef({}); // 닫히는 동안에도 보던 것이 그대로 남게
  if (rows) last.current = { ...last.current, ...heldRows(last.current, rows, snap.entries) };
  // 이 차례에 지금 하고 있는 일. 차례가 끝나도 보던 것은 남아요
  const steps = useMemo(() => (listed && snap.steps ? withoutAgents(nowSteps(snap.parts)) : []), [listed, snap.steps, snap.parts]);
  if (listed) last.current.steps = heldSteps(last.current.steps || {}, steps, snap.entries);
  if (open && snap.parts) last.current.saw = sawParts(last.current.saw, snap.parts, snap.entries);
  // 한 일 판은 누른 때의 조각을 보이되, 아직 도는 차례면 지금 조각으로 바꿔 결과가 바로 이어지게
  const fresh = (parts) => freshParts(last.current.saw, parts, snap.entries);
  const taskOf = (id) => (snap.board || []).find((x) => x.id === id) || null;

  const render = (v, active) => {
    if (v.list) return <NowPage rows={last.current.shown || { live: [], bg: [], done: [] }} steps={last.current.steps?.over ? fresh(last.current.steps.shown) : last.current.steps?.shown} remote={remote} onOpen={openRow} onStop={stopIds} />;
    if (v.agent) return <AgentPage id={`${v.agent.taskId || v.agent.toolUseId || v.key}`} remote={remote} scope={scope} agentRef={v.agent} active={active && open} snap={snap} me={me} toast={toast}
      onHead={(h) => setHeads((cur) => ({ ...cur, [v.key]: h }))} onFile={(f) => push(f)} onFiles={() => push({ files: true, title: t('review.title') })} onShow={snap.goTurn ? (ref) => { close(); snap.goTurn(ref); } : null} />;
    if (v.task) return <TaskPage x={taskOf(v.task)} remote={remote} skew={snap.skew} run={taskCommand(taskOf(v.task), { entries: snap.entries, live: snap.parts })} />;
    if (v.file || v.files) return <><AskLines p={{ asked: askedOnce((v.step?.parts || []).filter((p) => p.kind === 'diff').flatMap((p) => p.asked || [])) }} /><ReviewBody req={{ scope: v.turn ? 'turn' : 'uncommitted', turn: v.turn, only: v.file ? { file: v.file, path: v.path || '', root: v.root || 0 } : null }} remote={remote} scope={scope} send={snap.send} checking={snap.checking} ready={snap.ready} toast={toast} onClose={close} /></>;
    return <StepSrc.Provider value={v.src || null}><StepPage step={v.step} parts={fresh(v.step.parts)} me={me} /></StepSrc.Provider>;
  };
  const headOf = heads[top?.key];
  const task = top?.task ? taskOf(top.task) : null;
  const stop = headOf?.stop || (task && LIVE_STATES.has(task.state) && stopIds ? () => stopIds([task.id]) : null);
  const name = headOf?.title || pageTitle(top, t, last.current.shown, last.current.steps);
  return (
    <Sheet open={open} onClose={close} title={name} head={(
      <div className="work-head">
        {/* data-close: Android 뒤로도 이 단추를 눌러 한 판만 뒤로 가요(backTargets.js closeModal) */}
        {stack.length > 1 ? <button type="button" className="icon-btn work-back" data-close aria-label={t('mobile.parts.back')} onClick={pop}><Icon.Left size={20} /></button> : null}
        <h2 ref={title} tabIndex={-1} className="sheet-title">{name}</h2>
        {stop ? <Busy className="icon-btn now-stop" disabled={!!offAt} aria-label={t('ai.tasks.stop')} busyLabel={t('ai.tasks.stopping')} onClick={stop}><i aria-hidden="true" /></Busy> : null}
      </div>
    )}>
      <AgentOpen.Provider value={openAgent}>
      <StepOpen.Provider value={push}>
        <div ref={body} className={`work-sheet${tall ? ' tall' : ''}`} {...swipe}>
          {stack.map((v, i) => { const on = i === stack.length - 1; return <div key={v.key} className={`work-page ${pageKind(v)}${on && dir ? ` ${dir}` : ''}`} hidden={!on}>{render(v, on)}</div>; })}
        </div>
      </StepOpen.Provider>
      </AgentOpen.Provider>
    </Sheet>
  );
}
