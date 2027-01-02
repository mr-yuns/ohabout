// 폰의 간단히 보기 진행 화면(설계 design/agent-progress 넷째 판, 2026-12-22 소유자 확정). 계산은 @app/lib/turnProgress.js(Mac 과 공용), 모양은 turnProgress.css.
//  · TurnFlow: 답. AI 가 쓴 글은 모두 그대로 보이고, 글 사이에 한 일만 회색 한 줄("파일 8개 읽음, 명령 5개 실행 ›")로 접어요(2026-12-30 소유자). 도는 중과 끝난 뒤가 같아요.
//  · StepsLine·StepList: 그 한 줄과 펼친 목록(보조 에이전트 판·지금 하는 일 판도 같은 것). 목록의 줄은 아래에서 올라오는 판으로(WorkSheet.jsx).
//  · ProgressCard: 할 일과 그 일을 맡은 보조 에이전트. 줄을 누르면 판, 둘 이상이면 [모두 멈추기].
// O 고리는 입력칸 위 상태 줄 하나에만 둬요. 시각은 Mac 시계라 skew(폰 − Mac)를 빼고, 1초 시계 하나를 모든 줄이 함께 써서 그 글자만 다시 그려요.
import React, { memo, useContext, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { STATUS_LABEL } from '@app/lib/aiParts.js';
import { fileAt } from '@app/lib/review.js';
import { LIVE_STATES, span, stateWord } from '@app/lib/aiTasks.js';
import { cardItems, cardRows, flowTurn, keepBlocks, keepRows, stepRows, stopIds } from '@app/lib/turnProgress.js';
import { agentRefOf } from '@app/lib/agentPane.js';
import { useSecond } from '@app/lib/useSecond.js';
import { Busy, Icon, haptic } from './parts.jsx';
import { AgentOpen, PicStrip, StepOpen } from './agentOpen.js';
import { StepSrc, canFetch } from './stepData.js';
import { Board, FindText, PartList, foundIn, useOpen } from './AiSteps.jsx';
import { DiffN } from './Review.jsx';
import './turnProgress.css';
import { num } from '@app/lib/format.js';

/** 도는 일의 시간(그 글자만 1초마다). before: 앞에 붙일 글(" · ") */
export const Elapsed = memo(function Elapsed({ since, before = '' }) {
  const { skew, offAt } = useContext(Board);
  const tick = useSecond(since > 0 && !offAt);
  const now = (offAt || tick) - (Number(skew) || 0);
  return since > 0 ? <span className="turn-time">{before}{span(Math.max(0, now - since))}</span> : null;
});

/** 한 일 한 줄을 판에서 여는 함수(보조 에이전트면 그 판, 파일이면 바뀐 곳). src: 그 줄의 나머지를 받을 자리(판에서도 Mac 에서 받게, stepData.js) */
function useStepOpen() {
  const openAgent = useContext(AgentOpen);
  const openStep = useContext(StepOpen);
  const src = useContext(StepSrc);
  return (r) => {
    haptic('select');
    // 고친 파일은 Mac 이 준 고친 내용(diff)이 있으면 그것을 그 일의 판에, 없을 때만 지금 폴더의 바뀐 곳(git)을 봐요
    const own = r.kind === 'file' && r.part?.kind === 'diff' && (r.part.diff || canFetch(src, r.part));
    if (r.kind === 'agent' && openAgent) openAgent(agentRefOf(r.part));
    else openStep?.(r.kind === 'file' && !own ? { ...fileAt(r.part), step: r } : { step: r, ...(src ? { src } : {}) });
  };
}

const StepRow = memo(function StepRow({ r }) {
  const { t } = useT();
  const go = useStepOpen();
  const note = r.kind === 'agent' ? t('ai.did.agentName') : r.sub;
  return (
    <li>
      <button type="button" className="turn-step-line" aria-haspopup="dialog" onClick={() => go(r)}>
        <span className="turn-step-name">{r.name}</span>
        {note ? <span className="turn-step-sub">{note}</span> : null}
        {r.failed ? <span className="turn-step-bad">{STATUS_LABEL.error}</span> : null}
        <span className="turn-step-end">{r.end}</span>
        <Icon.Right size={12} />
      </button>
      {r.why ? <p className="turn-step-why">{r.why}</p> : null}
    </li>
  );
});

export function StepList({ parts, withTodo = false }) {
  const { byId } = useContext(Board);
  const keep = useRef(null);
  if (!keep.current) keep.current = new Map();
  const rows = useMemo(() => keepRows(stepRows(parts, { boardById: byId, withTodo }), keep.current), [parts, byId, withTodo]);
  return <ul className="turn-steps" role="list">{rows.map((r) => <StepRow key={r.id} r={r} />)}</ul>;
}

/** 이어서 한 일의 접은 한 줄(line: @app/lib/turnProgress.js stepsLine). 일이 하나면 펼치지 않고 바로 그 일의 판으로, 여럿이면 목록을 펼쳐요. k: 펼침 열쇠 */
export function StepsLine({ line, k, parts, withTodo = false }) {
  const go = useStepOpen();
  const Pics = useContext(PicStrip);
  const [own, toggle] = useOpen(k);
  // 대화 안 찾기: 찾는 말이 든 일이면 줄을 펼치고, 누르면 판이 뜨는 목록 대신 일을 한 줄씩(찾는 말이 든 줄은 안까지 펼쳐) 보여 글자를 찾아 강조해요
  const found = foundIn(useContext(FindText), parts);
  const open = own || found;
  const head = (
    <>
      <span className="turn-fold-label">{line.label}</span>
      {line.note ? <span className="turn-fold-note">{line.note}</span> : null}
      {line.failed ? <span className="turn-step-bad">{STATUS_LABEL.error}</span> : null}
      <DiffN added={line.added} removed={line.removed} />
    </>
  );
  // 그림을 낸 일이면 줄의 오른쪽 끝에 작은 그림(Mac 과 같음). 그림을 누르면 줄을 펼치지 않고 크게 봐요
  const row = (button) => (Pics && line.images?.length ? <div className="turn-fold-row">{button}<Pics refs={line.images} line /></div> : button);
  if (line.only) return <div className="turn-fold">{row(<button type="button" className="turn-fold-line" aria-haspopup="dialog" onClick={() => go(line.only)}>{head}<Icon.Right size={12} /></button>)}{found ? <PartList parts={parts} grouped={false} /> : null}</div>;
  return (
    <div className="turn-fold">
      {row(<button type="button" className="turn-fold-line" aria-expanded={open} onClick={() => { haptic('select'); toggle(); }}>{head}<Icon.Chevron open={open} size={12} /></button>)}
      {found ? <PartList parts={parts} grouped={false} /> : open ? <StepList parts={parts} withTodo={withTodo} /> : null}
    </div>
  );
}

/**
 * 간단히 보기의 답(도는 중 live 와 끝난 뒤가 같음, Mac 의 TurnFlow): AI 가 쓴 글은 모두 그대로, 글 사이에 한 일만 한 줄.
 * foldKey: 접은 줄의 펼침 열쇠(끼워 넣은 말로 나눈 묶음마다 따로) · now: 마지막 말 뒤의 일은 하는 중 줄을 눌러 봐요
 */
export const TurnFlow = memo(function TurnFlow({ parts, foldKey, live = false, now = false }) {
  const { byId } = useContext(Board);
  const keep = useRef(null);
  if (!keep.current) keep.current = new Map();
  const Pics = useContext(PicStrip);
  const blocks = useMemo(() => keepBlocks(flowTurn(parts, { boardById: byId, live, now }), keep.current), [parts, byId, live, now]);
  // 찍은 화면은 낸 일의 줄 오른쪽 끝에(StepsLine), 만든 그림은 그 줄 바로 아래에(Mac 과 같음)
  return blocks.map((b) => (b.kind === 'show' ? <PartList key={b.id} parts={b.parts} /> : b.kind === 'pics' ? (Pics ? <Pics key={b.id} refs={b.images} /> : null)
    : <StepsLine key={b.id} line={b} k={`${foldKey}:work:${b.n}`} parts={b.parts} withTodo={!live} />));
});

// 할 일 카드의 보조 에이전트(백그라운드 명령) 한 줄: 이름 · 시간 › 과 아래 하는 일. 누르면 판(보조 에이전트의 대화, 다른 작업은 최근 단계와 [멈추기])
const AgentRow = memo(function AgentRow({ r, bad = false, onDismiss = null }) {
  const { t } = useT();
  const openAgent = useContext(AgentOpen);
  const openStep = useContext(StepOpen);
  const live = LIVE_STATES.has(r.state);
  const word = bad || (live && r.state !== 'running') ? stateWord(r.state) : '';
  const go = () => { haptic('select'); if (r.ref && openAgent) openAgent(r.ref); else openStep?.({ task: r.id, title: r.title }); };
  return (
    <li className={`turn-agent${r.depth ? ' kid' : ''}${bad ? ' bad' : ''}`}>
      <button type="button" className="turn-agent-line" aria-haspopup="dialog" onClick={go}>
        <span className="turn-agent-text"><span className="turn-agent-name">{r.title}</span>{r.note ? <span className="turn-agent-note">{r.note}</span> : null}</span>
        {word ? <span className={`turn-agent-state is-${r.state}`}>{word}</span> : <Elapsed since={live ? r.startedAt : 0} />}
        <Icon.Right size={12} />
      </button>
      {onDismiss ? <button type="button" className="turn-dismiss" aria-label={t('ai.tasks.dismiss')} onClick={() => { haptic('light'); onDismiss(r.id); }}><Icon.Close size={13} /></button> : null}
    </li>
  );
});

function AgentRows({ rows }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const c = cardRows(rows, all);
  return (
    <ul className="turn-agents" role="list">
      {c.rows.map((r) => <AgentRow key={r.id} r={r} />)}
      {c.more > 0 ? <li><button type="button" className="turn-all" onClick={() => { haptic('select'); setAll(true); }}>{t('ai.did.more', { n: c.more })}</button></li> : null}
    </ul>
  );
}

/** 멈출 수 있는 보조 에이전트가 둘 이상일 때만(하나는 그 줄을 눌러 판에서 멈춰요). onStop(ids). Mac 이 끊겨 있으면 눌리지 않게 꺼 둬요 */
export function StopAll({ rows, onStop, folded = false }) {
  const { t } = useT();
  const { offAt } = useContext(Board);
  const ids = stopIds(rows);
  // 접혀서 다 보이지 않으면 몇 개를 멈추는지 말해요
  const label = folded && cardRows(rows).more > 0 ? t('ai.tasks.stopAllN', { n: ids.length }) : t('ai.tasks.stopAll');
  return onStop && ids.length > 1 ? <Busy className="turn-stop-all" disabled={!!offAt} onClick={() => onStop(ids)}>{label}</Busy> : null;
}

const ITEM_WORD = { done: 'ai.did.itemDone', running: 'ai.did.itemRun' };

/** 할 일 하나(보기만): 동그라미와 글. children: 그 일을 맡은 보조 에이전트 줄 */
function TodoItem({ x, children = null }) {
  const { t } = useT();
  return (
    <li className={x.status === 'done' || x.status === 'running' ? x.status : 'todo'}>
      <span className="turn-dot" role="img" aria-label={t(ITEM_WORD[x.status] || 'ai.did.itemTodo')}>{x.status === 'done' ? <Icon.Check size={11} /> : null}</span>
      <span className="turn-todo-text">{x.text}</span>
      {children}
    </li>
  );
}

/** 끝난 차례의 할 일 목록: 도는 동안의 카드와 같은 모양으로 */
export const TodoList = ({ items }) => <ul className="turn-todos" role="list">{(items || []).map((x, i) => <TodoItem key={i} x={x} />)}</ul>;

/** 할 일 카드. card: @app/lib/turnProgress.js 의 progressCard 값 · onStop(ids): 멈추기(없으면 단추 없음) · onDismiss(id): 실패한 줄 닫기 */
export const ProgressCard = memo(function ProgressCard({ card, onStop = null, onDismiss = null }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  if (!card) return null;
  const list = cardItems(card.items, all);
  return (
    <section className="turn-board" aria-label={card.total ? t('ai.did.todo') : card.title}>
      <header className="turn-board-head">
        <b>{card.total ? t('ai.did.todo') : card.title}</b>
        {card.total > 0 ? <>
          <span className="turn-bar" aria-hidden="true">{card.items.length <= 8 ? card.items.map((x, i) => <i key={i} className={x.status} />) : <i className="whole" style={{ '--done': card.done / card.total }} />}</span>
          <span className="turn-count" role="img" aria-label={t('ai.did.progress', { done: card.done, total: card.total })}>{num(card.done)}/{num(card.total)}</span>
        </> : card.rows.length > 0 ? <StopAll rows={card.rows} onStop={onStop} folded /> : null}
      </header>
      {card.total > 0 ? (
        <ul className="turn-todos" role="list">
          {list.items.map((x, i) => (
            <TodoItem key={i} x={x}>{x.rows.length > 0 ? <><StopAll rows={x.rows} onStop={onStop} folded /><AgentRows rows={x.rows} /></> : null}</TodoItem>
          ))}
          {list.more > 0 ? <li className="turn-todos-rest"><button type="button" className="turn-all" onClick={() => { haptic('select'); setAll(true); }}>{t('ai.did.more', { n: list.more })}</button></li> : null}
        </ul>
      ) : null}
      {card.rows.length > 0 ? <>
        {card.total > 0 ? <div className="turn-board-sub"><b>{t('ai.did.agentTitle')}</b><StopAll rows={card.rows} onStop={onStop} folded /></div> : null}
        <AgentRows rows={card.rows} />
      </> : null}
      {/* 개발 서버 같은 백그라운드 작업은 할 일과 따로, 하나씩 멈춰요 */}
      {card.bg.length > 0 ? <>
        {card.total > 0 || card.rows.length > 0 ? <div className="turn-board-sub"><b>{t('ai.did.bgTitle')}</b></div> : null}
        <AgentRows rows={card.bg} />
      </> : null}
      {card.trouble.length > 0 ? <ul className="turn-agents trouble" role="list">{card.trouble.map((r) => <AgentRow key={r.id} r={r} bad onDismiss={onDismiss} />)}</ul> : null}
    </section>
  );
});
