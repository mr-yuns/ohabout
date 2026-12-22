// 폰의 백그라운드 작업판과 한도 기다림 카드(설계 agent-visibility 3.5·4.6): Mac 의 AgentStatus·LimitWaitCard 와 같은 정보·같은 말.
//   StatusStrip 입력칸 위 상태 줄 하나(높이 44, 설계 agent-activity P2): 지금 차례("명령 2개를 실행하는 중 · 55초 · 보조 에이전트 3개")와 작업판
//               ("보조 에이전트 3개 도는 중 · 마지막 활동 12초 전 ›", 다 끝나면 흐리게 "보조 에이전트 3개 끝남" + 닫기), 누르면 TaskSheet. 일하는 동안은 맨 앞에 O 고리
//   TaskSheet  줄 목록(이름 · 상태 · 경과, 둘째 줄 요약) → 줄을 누르면 그 작업의 상세(도구 수·마지막 활동·단계, 출력은 Mac 에서)
//   LimitCard  떠 있는 카드(둥글기 20·안쪽 16, 단추 44): 언제 이어 가는지, [지금 취소]·[지금 다시 시도] 등
// 글·계산은 @app/lib/aiTasks.js(Mac 과 같음). 시각은 Mac 시계라 skew(폰 − Mac)를 뺀 "Mac 의 지금"으로 셉니다.
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { LIVE_STATES, limitWaitText, stateWord, statusPieces, statusView, taskNote, taskTail } from '@app/lib/aiTasks.js';
import { Icon, RetryButton, Sheet, WorkSpin, errorText, haptic } from './parts.jsx';
import { AgentOpen } from './agentOpen.js';
import { agentRefOfTask } from '@app/lib/agentPane.js';

const KIND_ICON = { agent: 'Bot', shell: 'Terminal', terminal: 'Terminal', monitor: 'Search', workflow: 'Layers', other: 'Layers' };

/** 5초마다 다시 그리는 "Mac 의 지금"(도는 것이 있을 때만 돎) */
function useMacNow(active, skew = 0, ms = 5000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, ms); // 앱이 뒤에 있으면 건너뜀
    return () => clearInterval(timer);
  }, [active, ms]);
  return now - (Number(skew) || 0);
}

// 대화 안 "‘X’ 끝남" 줄이 작업 시트를 여는 길(작업판이 없으면 null)
export const TasksOpen = createContext(null);
const dismissed = new Map(); // 범위 → 닫은(×) 끝난 줄 번호(화면을 다시 열어도 다시 뜨지 않게)

/**
 * 입력칸 위 상태 줄 하나와 작업 시트. live: 지금 차례의 글(LiveText, 없으면 null) · waiting: 그 글이 사람을 기다리는 정지 글인지(고리 없음) · tasks: Mac 이 보낸 작업판 · skew
 * since: 내 마지막 말의 시각(Mac 시계, 이 뒤에 끝난 작업만 "끝남"으로) · scope: 닫은 줄 기억 · open·onOpen: 시트
 * onStop(task): 없으면(옛 Mac) [멈추기]를 숨김. 한 줄에 다 못 쓰면 뒤 조각부터 통째로 빠져요(P8).
 */
export function StatusStrip({ live = null, waiting = false, tasks, skew = 0, since = 0, scope = '', open = false, onOpen, onStop = null, toast = null }) {
  const { t } = useT();
  const [, bump] = useState(0);
  if (!dismissed.has(scope)) dismissed.set(scope, new Set());
  const gone = dismissed.get(scope);
  const running = (tasks || []).some((x) => LIVE_STATES.has(x.state) && !x.fg);
  const now = useMacNow(running || open, skew);
  const view = useMemo(() => statusView(tasks, { now, since, dismissed: gone }), [tasks, now, since, gone.size]); // eslint-disable-line react-hooks/exhaustive-deps
  const { tone, pieces } = statusPieces(view, now);
  const rows = view.live.length + view.trouble.length + view.recent.length + view.ended.length;
  const sheet = <TaskSheet open={open && rows > 0} onClose={() => onOpen?.(false)} view={view} now={now} onStop={onStop} toast={toast} />;
  if (!live && !pieces.length) return sheet;
  const doneOnly = !live && !view.live.length;
  // 도는 차례의 글은 1초마다 바뀌어 role=status 로 두지 않아요(화면 읽기 프로그램이 매번 읽음, Mac 과 같음). 시작·끝은 AiChat 의 숨은 aria-live 자리(useLiveNote)가 알려요.
  const text = (
    <span className="ai-task-strip-text">
      {live}
      {!live && pieces.map((p, i) => <span key={i} className="ai-task-piece">{i ? ` · ${p}` : p}</span>)}
    </span>
  );
  const mark = live ? (waiting ? null : <WorkSpin size="md" />) : tone === 'run' ? <WorkSpin size="md" /> : <i className={`ai-task-dot ${tone}`} aria-hidden="true" />;
  const cls = ['ai-task-strip', !live && tone].filter(Boolean).join(' ');
  return (
    <>
      <div className={cls}>
        {rows > 0 && onOpen ? (
          <button type="button" className="ai-task-strip-btn" aria-haspopup="dialog" aria-label={t('ai.tasks.openList')} onClick={() => { haptic('select'); onOpen(true); }}>
            {mark}{text}<Icon.Right size={14} className="ai-task-chev" />
          </button>
        ) : <div className="ai-task-strip-btn" role={live && !waiting ? undefined : 'status'}>{mark}{text}</div>}
        {doneOnly ? (
          <button type="button" className="ai-task-close" aria-label={t('ai.tasks.dismiss')} onClick={() => { haptic('light'); for (const x of view.done) gone.add(x.id); bump((n) => n + 1); }}><Icon.Close size={14} /></button>
        ) : null}
      </div>
      {sheet}
    </>
  );
}

export function TaskSheet({ open, onClose, view, now, onStop = null, toast = null }) {
  const { t } = useT();
  const [picked, setPicked] = useState(null);
  const [endedOpen, setEndedOpen] = useState(false);
  useEffect(() => { if (!open) setPicked(null); }, [open]);
  // 보조 에이전트 줄은 상세 화면으로(받은 지시·한 일·결과, 설계 agent-activity P4), 다른 작업은 이 시트 안의 최근 단계로
  const openAgent = useContext(AgentOpen);
  const pick = (x) => (openAgent && x.kind === 'agent' ? openAgent(agentRefOfTask(x)) : setPicked(x.id));
  const rows = [...view.live, ...view.trouble, ...view.recent];
  const task = picked ? [...rows, ...view.ended].find((x) => x.id === picked) : null;
  const stop = async (x) => {
    try { await onStop?.(x); haptic('light'); } catch (e) { toast?.(errorText(e), 'bad'); }
  };
  return (
    <Sheet open={open} onClose={onClose} title={task ? (task.title || t(`ai.tasks.kind.${task.kind}`)) : t('ai.tasks.title')}>
      {task ? (
        <div className="ai-task-detail">
          <p className="ai-task-detail-state">{taskTail(task, { now, compact: true })}</p>
          {taskNote(task) ? <p className="ai-task-detail-note">{taskNote(task)}</p> : null}
          <h3 className="ai-task-steps-title">{t('ai.tasks.steps')}</h3>
          {task.steps?.length ? (
            <ul className="ai-task-steps">
              {task.steps.map((s) => (
                <li key={s.id} className={`ai-task-step ${s.status}`}>
                  {s.status === 'running' ? <i className="ai-task-dot run" aria-hidden="true" /> : s.status === 'error' ? <Icon.Close size={13} className="ai-tool-bad" /> : <Icon.Check size={13} className="ai-kind" />}
                  <span className="ai-task-step-label">{s.label}</span>
                  {s.target ? <span className="ai-task-step-target">{s.target}</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="ai-task-empty">{t('ai.tasks.noSteps')}</p>}
          <div className="ai-task-detail-actions">
            <button type="button" className="btn" onClick={() => setPicked(null)}>{t('mobile.parts.back')}</button>
            {onStop && LIVE_STATES.has(task.state) ? <button type="button" className="btn danger" onClick={() => stop(task)}>{t('ai.tasks.stop')}</button> : null}
          </div>
        </div>
      ) : (
        <>
          <ul className="ai-task-list" role="list">
            {rows.map((x) => <TaskRow key={x.id} x={x} now={now} onPick={() => pick(x)} />)}
          </ul>
          {view.ended.length ? (
            <>
              <button type="button" className="link-btn ai-task-more" aria-expanded={endedOpen} onClick={() => setEndedOpen((v) => !v)}>{t('ai.tasks.ended', { n: view.ended.length })}</button>
              {endedOpen ? <ul className="ai-task-list" role="list">{view.ended.map((x) => <TaskRow key={x.id} x={x} now={now} onPick={() => pick(x)} />)}</ul> : null}
            </>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

function TaskRow({ x, now, onPick }) {
  const { t } = useT();
  const I = Icon[KIND_ICON[x.kind]] || Icon.Layers;
  const note = taskNote(x);
  const tone = x.state === 'limit' || x.state === 'waiting' ? ' warn' : x.state === 'failed' ? ' bad' : '';
  return (
    <li className={`ai-task-row${x.depth ? ' kid' : ''}`}>
      <button type="button" className="ai-task-row-btn" onClick={onPick}>
        <span className="ai-task-icon"><I size={16} className="ai-kind" />{LIVE_STATES.has(x.state) ? <i className="ai-task-dot sm run" aria-hidden="true" /> : null}</span>
        <span className="ai-task-main">
          <span className="ai-task-name">{x.title || t(`ai.tasks.kind.${x.kind}`)}</span>
          <span className={`ai-task-state${tone}`}>{taskTail(x, { now, brief: true })}</span>
          {note ? <span className="ai-task-note">{note}</span> : null}
        </span>
        <Icon.Right size={14} className="ai-task-chev" />
      </button>
    </li>
  );
}

/** 한도 기다림 카드. onAction(action) 이 없으면(옛 Mac) 단추를 숨기고 글만 보입니다. */
export function LimitCard({ wait, skew = 0, onAction = null, toast = null }) {
  const { t } = useT();
  const now = useMacNow(wait?.state === 'scheduled', skew, 30e3);
  const [busy, setBusy] = useState('');
  if (!wait || wait.state === 'running') return null;
  const text = limitWaitText(wait, now);
  const act = async (a) => {
    if (busy) return;
    setBusy(a);
    try { await onAction?.(a); haptic('light'); } catch (e) { toast?.(errorText(e), 'bad'); } finally { setBusy(''); }
  };
  if (wait.state === 'cancelled') return <p className="ai-limit-line" role="status"><Icon.Clock size={14} />{text.title}</p>;
  const btn = (a, label, cls = '') => <button type="button" className={`btn sm${cls}`} disabled={!!busy} aria-busy={busy === a || undefined} onClick={() => act(a)}>{label}</button>;
  return (
    <div className={`ai-limit-card ${wait.state}`} role="status" aria-live="polite">
      <div className="ai-limit-top">
        <Icon.Clock size={18} className="ai-limit-icon" />
        <div className="ai-limit-body">
          <b>{text.title}</b>
          {text.line ? <span className="ai-limit-line2">{text.line}</span> : null}
          {text.subs ? <span className="ai-limit-note">{text.subs}</span> : null}
        </div>
      </div>
      {onAction ? (
        <div className="ai-limit-actions">
          {wait.state === 'scheduled' ? <>{btn('cancel', t('ai.limitWait.cancel'))}<RetryButton busy={busy === 'now'} disabled={!!busy && busy !== 'now'} onClick={() => act('now')}>{t('ai.limitWait.now')}</RetryButton></> : null}
          {wait.state === 'confirm' ? <>{btn('drop', t('ai.limitWait.confirmDrop'))}{btn('now', t('ai.limitWait.confirmGo'), ' primary')}</> : null}
          {wait.state === 'offer' ? <><RetryButton busy={busy === 'now'} disabled={!!busy && busy !== 'now'} onClick={() => act('now')}>{t('ai.limitWait.now')}</RetryButton>{wait.resetAt ? btn('accept', t('ai.limitWait.offerBtn')) : null}</> : null}
          {wait.state === 'unknown' || wait.state === 'repeat' ? <RetryButton busy={busy === 'now'} disabled={!!busy && busy !== 'now'} onClick={() => act('now')}>{t('ai.limitWait.retry')}</RetryButton> : null}
        </div>
      ) : null}
    </div>
  );
}

export { stateWord };
