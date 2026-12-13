// 백그라운드 작업판(설계 agent-visibility 3.3): 입력칸 위 칸(할 일 줄 아래)의 한 줄. 차례가 끝나도 도는 보조 에이전트·명령·감시를
// 이름·상태·경과·마지막 활동과 함께 보이고, 펼치면 줄마다 최근 단계(도구 호출)를 보입니다. 움직이는 표시는 두지 않습니다(시계 글만 바뀜).
// 자료는 범위 상태 extra.tasks(electron/ai/taskBoard.mjs), 모양 계산은 lib/aiTasks.js(폰과 같음).
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { shownTarget } from '../lib/aiParts.js';
import { stateWord, taskNote, taskTail, trayHead, trayView, LIVE_STATES } from '../lib/aiTasks.js';

const KIND_ICON = { agent: Icon.Bot, shell: Icon.Terminal, terminal: Icon.Terminal, monitor: Icon.Search, workflow: Icon.Layers, other: Icon.Layers };
const TICK_MS = 5000; // 경과·"8초 전" 을 다시 그리는 간격(1초마다 세는 것은 상태 줄 하나만)

// 범위마다 닫은(×) 실패·멈춤 줄: 화면을 다시 열어도 다시 뜨지 않게 메모리에 둡니다.
const dismissedBy = new Map();
const openBy = new Map(); // 범위 → 판을 펼쳐 두었는지
const dismissedOf = (scope) => { if (!dismissedBy.has(scope)) dismissedBy.set(scope, new Set()); return dismissedBy.get(scope); };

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
 * tasks: 작업판(extra.tasks) · scope: 범위 키(닫은 줄 기억) · canStop: 멈추기를 쓸 수 있는지 · onStop(task) · onGoTurn(task): 그 작업을 시작한 차례로
 * resetAt: 한도로 멈춘 줄의 풀리는 시각(한도 대기 상태에서 알면)
 */
export const BackgroundTray = memo(function BackgroundTray({ tasks, scope, canStop = false, onStop, onGoTurn, resetAt = 0, narrow = false }) {
  const { t } = useT();
  // 펼침은 범위마다 기억(차례가 끝나 입력칸 위 칸이 다시 그려져도 펼친 채로)
  const [open, setOpenState] = useState(() => openBy.get(scope) === true);
  const setOpen = (fn) => setOpenState((cur) => { const next = typeof fn === 'function' ? fn(cur) : fn; openBy.set(scope, next); return next; });
  const [rowOpen, setRowOpen] = useState(() => new Set());
  const [endedOpen, setEndedOpen] = useState(false);
  const [, bump] = useState(0);
  const dismissed = dismissedOf(scope);
  const hasLive = (tasks || []).some((x) => LIVE_STATES.has(x.state) && !x.fg);
  const hasRecent = (tasks || []).some((x) => x.state === 'done' && Date.now() - (x.endedAt || 0) < 31e3);
  const now = useNow(hasLive || hasRecent);
  const view = useMemo(() => trayView(tasks, { now, dismissed }), [tasks, now, dismissed.size]); // eslint-disable-line react-hooks/exhaustive-deps
  const head = trayHead(view, now);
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
  if (!head) return <span className="sr-only" aria-live="polite">{announce}</span>;
  const tone = view.live.length ? (view.live.some((x) => x.state === 'waiting') ? 'wait' : 'run') : view.trouble.some((x) => x.state === 'limit') ? 'limit' : view.trouble.length ? 'bad' : 'done';
  const toggleRow = (id) => setRowOpen((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const dismiss = (id) => { dismissed.add(id); bump((n) => n + 1); };
  const rows = [...view.live, ...view.trouble, ...view.recent];
  const stoppable = view.live.filter((x) => x.kind !== 'terminal' || canStop);
  return (
    <div className={`ai-tray${open ? ' open' : ''}${narrow ? ' narrow' : ''}`}>
      <span className="sr-only" aria-live="polite">{announce}</span>
      <div className="ai-tray-head">
        <button type="button" className="ai-tray-toggle" aria-expanded={open} title={t('ai.tasks.expand')} onClick={() => setOpen((v) => !v)}>
          <i className={`ai-tray-dot ${tone}`} aria-hidden="true" />
          <span className="ai-tray-text">{open ? t('ai.tasks.title') : head}</span>
          <span className="part-caret"><Icon.Chevron open={open} size={12} /></span>
        </button>
        {open && canStop && stoppable.length > 1 && <button type="button" className="link-btn" onClick={() => stoppable.forEach((x) => onStop?.(x))}>{t('ai.tasks.stopAll')}</button>}
      </div>
      {open && (
        <div className="ai-tray-body">
          <ul className="ai-tray-list" role="list">
            {rows.map((x) => <TrayRow key={x.id} x={x} now={now} open={rowOpen.has(x.id)} onToggle={() => toggleRow(x.id)} canStop={canStop} onStop={onStop} onGoTurn={onGoTurn} onDismiss={dismiss} resetAt={resetAt} />)}
          </ul>
          {view.ended.length > 0 && (
            <>
              <button type="button" className="link-btn ai-tray-more" aria-expanded={endedOpen} onClick={() => setEndedOpen((v) => !v)}>{t('ai.tasks.ended', { n: view.ended.length })}<Icon.Chevron open={endedOpen} size={12} /></button>
              {endedOpen && <ul className="ai-tray-list" role="list">{view.ended.map((x) => <TrayRow key={x.id} x={x} now={now} open={rowOpen.has(x.id)} onToggle={() => toggleRow(x.id)} onGoTurn={onGoTurn} />)}</ul>}
            </>
          )}
        </div>
      )}
    </div>
  );
});

function TrayRow({ x, now, open, onToggle, canStop = false, onStop, onGoTurn, onDismiss, resetAt = 0 }) {
  const { t } = useT();
  const Kind = KIND_ICON[x.kind] || Icon.Layers;
  const live = LIVE_STATES.has(x.state);
  const note = taskNote(x);
  const name = x.title || t(`ai.tasks.kind.${x.kind}`);
  const tone = x.state === 'limit' ? ' limit' : x.state === 'failed' ? ' bad' : x.state === 'waiting' ? ' wait' : '';
  return (
    <li className={`ai-tray-row${x.depth ? ' kid' : ''}${note ? ' two' : ''}${open ? ' open' : ''}`}>
      <div className="ai-tray-line">
        <button type="button" className="ai-tray-row-btn" aria-expanded={open} onClick={onToggle}>
          <span className="ai-tray-icon">{x.depth ? <span className="ai-tray-kid" aria-hidden="true">↳</span> : null}<Kind size={14} className="part-dim" />{live && <i className={`ai-tray-dot sm${tone || ' run'}`} aria-hidden="true" />}</span>
          <span className="ai-tray-main">
            <span className="ai-tray-name" title={name}>{name}{x.agent && x.kind === 'agent' && <span className="ai-tray-agent"> · {x.agent}</span>}</span>
            {note && <span className="ai-tray-note" title={note}>{note}</span>}
          </span>
          <span className={`ai-tray-state${tone}`}>{taskTail(x, { now, resetAt })}</span>
        </button>
        {live && canStop && onStop && <IconButton className="sm" label={t('ai.tasks.stop')} busyLabel={t('ai.tasks.stopping')} onClick={() => onStop(x)}><Icon.Close size={12} /></IconButton>}
        {!live && onDismiss && x.state !== 'done' && <IconButton className="sm" label={t('ai.tasks.dismiss')} onClick={() => onDismiss(x.id)}><Icon.Close size={12} /></IconButton>}
      </div>
      {open && (
        <div className="ai-tray-steps">
          {x.steps?.length ? (
            <ul className="ai-tray-step-list" aria-label={t('ai.tasks.steps')}>
              {x.steps.map((s) => (
                <li key={s.id} className={`ai-tray-step ${s.status}`}>
                  <span className="ai-tray-step-label">{s.label}</span>
                  {s.target && <span className="part-target" title={s.target}>{shownTarget(s.target)}</span>}
                  {s.status !== 'done' && s.status !== 'running' && <span className={`part-state ${s.status}`}>{t(`ai.status.${s.status === 'error' ? 'error' : 'stopped'}`)}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="hint ai-tray-empty">{t('ai.tasks.noSteps')}</p>}
          {onGoTurn && (x.toolUseId || x.id) && <button type="button" className="link-btn" onClick={() => onGoTurn(x)}>{t('ai.tasks.goTurn')}</button>}
        </div>
      )}
    </li>
  );
}
