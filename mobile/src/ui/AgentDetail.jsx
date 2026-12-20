// 보조 에이전트 상세 화면(설계 agent-activity P4·D1): 대화 위로 밀어 들어가는 새 화면(뒤로·왼쪽 끝에서 끌어 뒤로).
// 차례: 머리(이름 · 종류·모델·상태·경과) → [멈추기](도는 동안) → 받은 지시(길면 접음) → 한 일(대화와 같은 단계 줄) → 결과 → 바뀐 파일([검토]).
// 자료는 Mac 의 task.log(docs/remote-ai.md). 같은 판이면 Mac 이 { same } 만 보내요. 이 화면이 앞에 있고 도는 중일 때만 4초마다 다시 물어요.
// Mac 이 기록을 못 읽으면(ACP·옛 Mac) 아래에 남은 대화의 조각(그 줄 아래의 일)과 작업판 줄로 채워요(agentOpen.js · @app/lib/agentDetail.js).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { span, stateWord } from '@app/lib/aiTasks.js';
import { agentFiles, agentView, findAgentPart, longPrompt, partLists } from '@app/lib/agentDetail.js';
import { Header, Icon, errorText, haptic } from './parts.jsx';
import { AgentSteps } from './AiSteps.jsx';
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

/** room: room.remote 를 씀 · scope: { kind:'solo', key } | { kind:'room', roomId } · agentRef: 여는 값(@app/lib/agentPane.js) · active: 맨 위 화면인지 */
export default function AgentDetail({ room, scope, agentRef = {}, active = true, me = null, toast, onBack }) {
  const { t } = useT();
  const remote = room.remote;
  const [log, setLog] = useState(null);
  const [failed, setFailed] = useState(null);
  const [promptOpen, setPromptOpen] = useState(false);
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
  const meta = [view.agentType, view.model, view.state && stateWord(view.state), elapsed];
  const canStop = view.live && !!snap?.stopTask && (!!row || log?.source === 'claude');
  const files = agentFiles(log, view.items);
  const loading = !log && !failed && !view.items.length && !!remote?.mac;
  const fold = longPrompt(view.prompt) && !promptOpen;
  const stop = async () => {
    try { await snap.stopTask(view.id); haptic('light'); load(); } catch (e) { toast?.(errorText(e), 'bad'); }
  };

  return (
    <div className="screen agent-detail">
      <Header title={view.title || t('ai.agentLog.title')} onBack={onBack} />
      <div className="scroll agent-detail-scroll selectable">
        {meta.some(Boolean) ? <p className="agent-detail-meta">{meta.map((x, i) => (x ? <span key={i} className={i === 2 && view.state === 'failed' ? 'bad' : undefined}>{x}</span> : null))}</p> : null}
        {canStop || view.note ? (
          <div className="agent-detail-live">
            {view.note ? <p className="agent-detail-note">{view.note}</p> : null}
            {canStop ? <button type="button" className="btn sm danger" onClick={stop}><Icon.Stop size={12} />{t('ai.tasks.stop')}</button> : null}
          </div>
        ) : null}
        {view.prompt ? (
          <section className="agent-detail-sec">
            <h3>{t('ai.agentLog.prompt')}</h3>
            <div className={`agent-detail-prompt${fold ? ' folded' : ''}`}>{view.prompt}</div>
            {longPrompt(view.prompt) ? <button type="button" className="link-btn" onClick={() => setPromptOpen((v) => !v)}>{promptOpen ? t('ai.agentLog.promptLess') : t('ai.agentLog.promptMore')}</button> : null}
          </section>
        ) : null}
        <section className="agent-detail-sec">
          <h3>{t('ai.agentLog.work')}</h3>
          {view.cut ? <p className="agent-detail-hint">{t('ai.agentLog.cut')}</p> : null}
          {view.missing ? <p className="agent-detail-hint">{t('ai.agentLog.missing')}</p> : null}
          {failed && !view.items.length ? <p className="agent-detail-hint">{failed?.code === 'bad_op' ? t('mobile.review.macOld') : t('ai.agentLog.failed')}</p> : null}
          {view.items.length ? <AgentSteps parts={view.items} me={me} />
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
