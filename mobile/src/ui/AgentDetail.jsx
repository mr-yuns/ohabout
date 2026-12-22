// 보조 에이전트 상세 화면(설계 agent-activity P4·D1): 대화 위로 밀어 들어가는 새 화면(뒤로·왼쪽 끝에서 끌어 뒤로).
// 차례(2026-12-21 정리, Mac AgentPane 과 같은 차례·같은 문구): 머리(이름 한 줄 · [멈추기]) → 상태 알약·종류·모델 → 지금 하는 일(O 고리)
//   → 받은 지시(한 줄로 접힘) → 한 일(칸 제목 없이 대화처럼: 글 사이의 생각·도구는 묶음 한 줄, 요약·앞부분 생략은 구분 줄) → 결과 → 바뀐 파일([검토]).
// 자료는 Mac 의 task.log(docs/remote-ai.md). 같은 판이면 Mac 이 { same } 만 보내요. 이 화면이 앞에 있고 도는 중일 때만 4초마다 다시 물어요.
// Mac 이 기록을 못 읽으면(ACP·옛 Mac) 아래에 남은 대화의 조각(그 줄 아래의 일)과 작업판 줄로 채워요(agentOpen.js · @app/lib/agentDetail.js).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { span, stateWord } from '@app/lib/aiTasks.js';
import { agentFiles, agentFlow, agentView, findAgentPart, firstLine, partLists, shortAgentType, stateLook } from '@app/lib/agentDetail.js';
import { Header, Icon, IconButton, WorkSpin, errorText, haptic } from './parts.jsx';
import { AgentSteps, AgentStepsFold } from './AiSteps.jsx';
import { ReviewSheet } from './Review.jsx';
import { scopeSnap } from './agentOpen.js';

export const AGENT_POLL_MS = 4000;

function useNow(active, ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, ms);
    return () => clearInterval(timer);
  }, [active, ms]);
  return now;
}

const MARKS = { check: 'Check', close: 'Close', stop: 'Stop', clock: 'Clock' };

/** 상태 알약: 일하는 중이면 O 고리, 끝남·실패·멈춤·기다림은 그 아이콘 + 상태 · 경과(Mac 과 같은 규칙, stateLook) */
function StatePill({ state, elapsed }) {
  const look = stateLook(state);
  const Mark = MARKS[look.mark] ? Icon[MARKS[look.mark]] : null;
  return (
    <span className={`agent-detail-pill${look.tone ? ` ${look.tone}` : ''}`}>
      {look.mark === 'work' ? <WorkSpin /> : Mark ? <Mark size={12} /> : null}
      <span>{[stateWord(state), elapsed].filter(Boolean).join(' · ')}</span>
    </span>
  );
}

/** 한 줄로 접힌 글 칸(받은 지시·뒤에 받은 말): 아이콘 + 이름 + 첫 줄, 누르면 전체 */
function QuoteFold({ icon, label, text, open, onToggle, className = '' }) {
  const Glyph = Icon[icon];
  return (
    <div className={`agent-detail-quote${className ? ` ${className}` : ''}${open ? ' open' : ''}`}>
      <button type="button" className="agent-detail-quote-head" aria-expanded={open} onClick={() => { haptic('select'); onToggle(); }}>
        <Glyph size={14} className="ai-kind" />
        <span className="agent-detail-quote-label">{label}</span>
        {!open ? <span className="agent-detail-quote-first">{firstLine(text)}</span> : null}
        <Icon.Chevron open={open} size={12} />
      </button>
      {open ? <div className="agent-detail-quote-body">{text}</div> : null}
    </div>
  );
}

/** 구분 줄(대화 요약 뒤 이어 감·앞부분 생략): 원문이 있으면 누르면 보여요 */
// 지난 대화 화면(AiParts.jsx)의 대화 요약 줄도 이 부품을 같이 써요(같은 모양·문구·펼치기, Mac 과 같음).
export function Rule({ label, body = '', open = false, onToggle }) {
  if (!body) return <div className="agent-detail-rule"><span>{label}</span></div>;
  return (
    <div className="agent-detail-rule-wrap">
      <button type="button" className="agent-detail-rule" aria-expanded={open} onClick={() => { haptic('select'); onToggle(); }}>
        <span>{label}</span>
        <Icon.Chevron open={open} size={12} />
      </button>
      {open ? <div className="agent-detail-quote-body">{body}</div> : null}
    </div>
  );
}

/** room: room.remote 를 씀 · scope: { kind:'solo', key } | { kind:'room', roomId } · agentRef: 여는 값(@app/lib/agentPane.js) · active: 맨 위 화면인지 */
export default function AgentDetail({ room, scope, agentRef = {}, active = true, me = null, toast, onBack }) {
  const { t } = useT();
  const remote = room.remote;
  const [log, setLog] = useState(null);
  const [failed, setFailed] = useState(null);
  const [opened, setOpened] = useState(() => new Set()); // 펼친 지시·받은 말·요약 원문
  const [review, setReview] = useState(null);
  const [, bump] = useState(0);
  const rev = useRef('');
  const snap = scopeSnap(scope);
  const hit = findAgentPart(partLists(snap?.entries, snap?.parts), agentRef);
  const row = (snap?.tasks || []).find((x) => (agentRef.taskId && x.id === agentRef.taskId) || (agentRef.toolUseId && x.toolUseId === agentRef.toolUseId)) || null;
  const view = agentView({ log, hit, row, ref: agentRef, board: Array.isArray(snap?.tasks) ? snap.tasks : null });
  const skew = Number(snap?.skew) || 0;

  const load = useCallback(async () => {
    if (!remote?.tasks?.log || !remote.mac) return;
    try {
      const r = await remote.tasks.log(scope, { taskId: agentRef.taskId, toolUseId: agentRef.toolUseId, thread: agentRef.thread, rev: rev.current });
      const next = r?.log;
      if (!next) return;
      if (next.same) { bump((n) => n + 1); return; } // 판은 그대로(대화 조각·작업판은 다시 봄)
      rev.current = next.rev || '';
      setLog(next);
      setFailed(null);
    } catch (e) { setFailed(e); }
  }, [remote, scope, agentRef.taskId, agentRef.toolUseId, agentRef.thread]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!active || !view.live) return undefined;
    const timer = setInterval(() => { if (!document.hidden) load(); }, AGENT_POLL_MS);
    return () => clearInterval(timer);
  }, [active, view.live, load]);

  const now = useNow(active && view.live) - skew;
  const elapsed = view.startedAt ? span((view.endedAt || (view.live ? now : 0) || view.startedAt) - view.startedAt) : '';
  const kind = shortAgentType(view.agentType);
  const canStop = view.live && !!snap?.stopTask && (!!row || log?.source === 'claude');
  const files = agentFiles(log, view.items);
  const loading = !log && !failed && !view.items.length && !!remote?.mac;
  const flow = agentFlow(view.items, { live: view.live });
  const toggle = (id) => setOpened((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  // [멈추기]: 응답이 올 때까지(성공·실패 모두) 다시 누를 수 없게 막고 O 고리를 보여요(Mac 단추와 같게)
  const [stopping, setStopping] = useState(false);
  const stopLock = useRef(false);
  const stop = async () => {
    if (stopLock.current) return;
    stopLock.current = true;
    setStopping(true);
    try { await snap.stopTask(view.id); haptic('light'); load(); } catch (e) { toast?.(errorText(e), 'bad'); } finally { stopLock.current = false; setStopping(false); }
  };

  const block = (b) => {
    if (b.kind === 'text' || b.kind === 'part') return <AgentSteps key={b.id} parts={[b.part]} me={me} />;
    if (b.kind === 'compact') return <Rule key={b.id} label={t('ai.agentLog.compacted')} body={b.body} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    if (b.kind === 'message') return <QuoteFold key={b.id} className="said" icon="Mail" label={t('ai.agentLog.messageLabel')} text={b.text} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    // 펼친 채 시작하는 묶음(맨 끝·도는 중)이 아니게 되면 다시 접힌 채로 그려요(Mac 의 Fold 와 같게)
    return <AgentStepsFold key={`${b.id}${b.open ? ':open' : ''}`} b={b} me={me} />;
  };

  return (
    <div className="screen agent-detail">
      <Header title={view.title || t('ai.agentLog.title')} onBack={onBack} right={canStop ? <IconButton icon="Stop" label={stopping ? t('ai.tasks.stopping') : t('ai.tasks.stop')} onClick={stop} size={20} busy={stopping} /> : null} />
      <div className="scroll agent-detail-scroll selectable">
        {view.state || kind || view.model ? (
          <div className="agent-detail-tags">
            {view.state ? <StatePill state={view.state} elapsed={elapsed} /> : null}
            {kind ? <span className="agent-detail-tag" title={view.agentType} aria-label={view.agentType || undefined}>{kind}</span> : null}
            {view.model ? <span className="agent-detail-tag">{view.model}</span> : null}
          </div>
        ) : null}
        {view.note ? <p className="agent-detail-note">{view.live ? <WorkSpin size="md" /> : null}<span>{view.note}</span></p> : null}
        {view.prompt ? <QuoteFold icon="Compose" label={t('ai.agentLog.prompt')} text={view.prompt} open={opened.has('prompt')} onToggle={() => toggle('prompt')} /> : null}
        <section className="agent-detail-flow">
          <h3 className="sr-only">{t('ai.agentLog.work')}</h3>
          {view.cut ? <Rule label={view.cutCount ? t('ai.agentLog.cutCount', { n: view.cutCount }) : t('ai.agentLog.cut')} /> : null}
          {view.missing ? <p className="agent-detail-hint">{t('ai.agentLog.missing')}</p> : null}
          {failed && !view.items.length ? <p className="agent-detail-hint">{failed?.code === 'bad_op' ? t('mobile.review.macOld') : t('ai.agentLog.failed')}</p> : null}
          {flow.length ? flow.map(block)
            : loading ? <p className="agent-detail-hint">{t('ai.agentLog.loading')}</p>
            : !failed ? <p className="agent-detail-hint">{t('ai.agentLog.empty')}</p> : null}
        </section>
        {view.result || view.error ? (
          <section className="agent-detail-sec">
            <h3>{t('ai.agentLog.result')}</h3>
            {view.error ? <p className="agent-detail-error">{view.error}</p> : null}
            {view.result ? <div className="agent-detail-result"><Markdown html text={view.result} names={[]} me={me?.name} /></div> : null}
          </section>
        ) : null}
        {files.length ? (
          <section className="agent-detail-sec">
            <div className="agent-detail-files-head">
              <h3>{t('mobile.aiParts.changedFiles', { n: files.length })}</h3>
              {snap?.send ? <button type="button" className="link-btn" onClick={() => { haptic('select'); setReview({ scope: 'uncommitted', n: Date.now() }); }}>{t('review.review')}</button> : null}
            </div>
            <ul className="agent-detail-files" role="list">
              {files.map((f) => (
                <li key={f.path || f.file}>
                  <Icon.Doc size={14} className="ai-kind" />
                  <span className="agent-detail-file">{f.file}</span>
                  {f.created ? <span className="agent-detail-new">{t('session.info.newFile')}</span> : null}
                  <span className="agent-detail-diff"><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <ReviewSheet req={review} onClose={() => setReview(null)} remote={remote} scope={scope} send={snap?.send} ready={!!snap?.ready} toast={toast} />
    </div>
  );
}
