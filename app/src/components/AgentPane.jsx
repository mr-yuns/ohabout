// 보조 에이전트 상세 창(설계 agent-activity P4·D1): 대화를 가리지 않는 오른쪽 옆 칸(홈의 작업 정보 칸 자리, 좁으면 겹침).
// 채널 작업 공간은 옆에 둘 자리가 없어 대화 칸 오른쪽에 겹쳐 열어요(overlay). 닫기 단추·Esc 로 닫아요.
// 차례: 머리(이름·종류·모델·상태·경과·[멈추기]) → 받은 지시(길면 접음) → 한 일(메인 대화와 같은 조각) → 결과 → 바뀐 파일([검토]는 변경 사항 창).
// 자료는 api.agentLog(ref)(electron/ai/agentLog.mjs), 없는 칸은 대화 조각·작업판 줄로 채워요(lib/agentDetail.js). 도는 동안 2초마다 다시 물어요(바뀐 것이 없으면 { same }).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, useEscape } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { span, stateWord } from '../lib/aiTasks.js';
import { agentView, findAgentPart, longPrompt, partLists } from '../lib/agentDetail.js';
import { openReviewPane } from '../lib/review.js';
import { goAgentTurn } from '../lib/agentPane.js';
import { ChangedFiles, MemoMarkdown, PartList, ReviewOpen } from './AiParts.jsx';

export const AGENT_POLL_MS = 2000;

function useNow(active, ms = 1000) {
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
 * api: 그 범위의 통로(agentLog·stopTask) · scopeKey: 범위 키([검토]가 그 범위의 변경 사항 창을 엶) · request: 연 값(lib/agentPane.js)
 * entries·liveParts: 대화 조각(기록이 없을 때 대신 보임) · board: 작업판 줄(Map, 없으면 null) · mode: 'dock' | 'overlay'
 * visible: 이 창이 보이는지(숨은 탭이면 다시 읽지 않음) · onGoTurn: [차례로 가기](대화에서 그 줄로, overlay 면 창을 닫고) — 없으면 대화로 알려요(goAgentTurn)
 * 연 값이 바뀌면 부르는 쪽이 key={request.n} 으로 새로 그려요. 안에서도 요청 번호로 늦게 온 앞 요청의 답을 버려요.
 */
export default function AgentPane({ api, scopeKey, request, entries, liveParts = null, board = null, mode = 'dock', visible = true, escActive = true, onClose, onGoTurn = null, onToast }) {
  const { t } = useT();
  const [log, setLog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const rev = useRef('');
  const ref = useMemo(() => ({ taskId: request?.taskId || '', toolUseId: request?.toolUseId || '', thread: request?.thread || '' }), [request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const hit = useMemo(() => findAgentPart(partLists(entries, liveParts), request || {}), [entries, liveParts, request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (board && (board.get(request?.taskId) || [...board.values()].find((x) => x.toolUseId && x.toolUseId === request?.toolUseId))) || null;
  const view = agentView({ log, hit, row, ref: request || {}, board });
  useEscape(() => onClose?.(), !!onClose && escActive, 0);

  // 새로 열면 처음부터 다시 읽어요. gen: 연 값마다 바뀌는 번호, sent·shown: 보낸·그린 요청 번호(늦게 온 앞 요청의 답은 버림).
  const gen = useRef(0), sent = useRef(0), shown = useRef(0);
  useEffect(() => { gen.current += 1; rev.current = ''; setLog(null); setFailed(false); setPromptOpen(false); }, [request?.n]);
  const load = useCallback(async () => {
    if (!api?.agentLog || (!ref.taskId && !ref.toolUseId && !ref.thread)) return;
    const g = gen.current, no = ++sent.current;
    try {
      const r = await api.agentLog({ ...ref, rev: rev.current });
      if (g !== gen.current || no < shown.current || !r || r.same) return;
      shown.current = no;
      rev.current = r.rev || '';
      setLog(r);
      setFailed(false);
    } catch { if (g === gen.current && no >= shown.current) setFailed(true); }
  }, [api, ref]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!view.live || !visible) return undefined;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, AGENT_POLL_MS);
    return () => clearInterval(timer);
  }, [load, view.live, visible]);

  const now = useNow(view.live);
  const elapsed = view.startedAt ? span((view.endedAt || (view.live ? now : 0) || view.startedAt) - view.startedAt) : '';
  const stateText = view.state ? stateWord(view.state) : '';
  const meta = [view.agentType, view.model, stateText, elapsed].filter(Boolean);
  const canStop = view.live && !!api?.stopTask && (!!row || log?.source === 'claude');
  const sid = `agent:${scopeKey}:${view.id || request?.partId || ''}`;
  const reviewOpen = useCallback((files, scope = 'turn') => openReviewPane(scopeKey, { scope, files }), [scopeKey]);
  const loading = !log && !failed && !!api?.agentLog && !view.items.length;
  const fold = longPrompt(view.prompt) && !promptOpen;
  // [차례로 가기]: 대화에 그 보조 에이전트 줄이 있을 때만(대화의 goTurn 이 조각 번호·작업 번호로 찾아요)
  const goRef = { id: view.id, toolUseId: hit?.part?.id || request?.toolUseId || '', taskId: hit?.part?.task?.id || request?.taskId || '' };

  return (
    <aside className={`sinfo agent-pane sinfo-${mode}`} aria-label={t('ai.agentLog.title')}>
      <div className="sinfo-head agent-pane-head">
        <Icon.Bot size={15} className="part-dim" />
        <div className="agent-pane-title">
          <h2 title={view.title}>{view.title || t('ai.agentLog.title')}</h2>
          {meta.length > 0 && <p className="agent-pane-meta">{meta.map((x, i) => <span key={i} className={x === stateText && view.state === 'failed' ? 'bad' : undefined}>{x}</span>)}</p>}
        </div>
        {hit && <button type="button" className="link-btn agent-pane-go" onClick={() => (onGoTurn ? onGoTurn(goRef) : goAgentTurn(scopeKey, goRef))}>{t('ai.tasks.goTurn')}</button>}
        {canStop && <IconButton className="sm" label={t('ai.tasks.stop')} busyLabel={t('ai.tasks.stopping')} onClick={() => Promise.resolve(api.stopTask(view.id)).then(load).catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Stop size={13} /></IconButton>}
        <IconButton label={t('ai.agentLog.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
      </div>
      <div className="sinfo-scroll agent-pane-scroll selectable">
        {view.note && <p className="agent-pane-note">{view.note}</p>}
        {view.prompt && (
          <section className="agent-pane-sec">
            <h3>{t('ai.agentLog.prompt')}</h3>
            <div className={`agent-pane-prompt${fold ? ' folded' : ''}`}>{view.prompt}</div>
            {longPrompt(view.prompt) && <button type="button" className="link-btn" onClick={() => setPromptOpen((v) => !v)}>{promptOpen ? t('ai.agentLog.promptLess') : t('ai.agentLog.promptMore')}</button>}
          </section>
        )}
        <section className="agent-pane-sec">
          <h3>{t('ai.agentLog.work')}</h3>
          {view.cut && <p className="hint">{t('ai.agentLog.cut')}</p>}
          {view.missing && <p className="hint">{t('ai.agentLog.missing')}</p>}
          {failed && !view.items.length && <p className="hint">{t('ai.agentLog.failed')}</p>}
          {view.items.length ? <PartList parts={view.items} sid={sid} runs={false} onToast={onToast} />
            : loading ? <p className="hint">{t('ai.agentLog.loading')}</p>
            : !failed ? <p className="hint">{t('ai.agentLog.empty')}</p> : null}
        </section>
        {(view.result || view.error) && (
          <section className="agent-pane-sec">
            <h3>{t('ai.agentLog.result')}</h3>
            {view.error && <p className="agent-pane-error">{view.error}</p>}
            {view.result && <MemoMarkdown conversation text={view.result} className="ai-text chat-prose" />}
          </section>
        )}
        <ReviewOpen.Provider value={reviewOpen}>
          <div className="agent-pane-files"><ChangedFiles parts={view.items} changed={[]} sid={sid} /></div>
        </ReviewOpen.Provider>
      </div>
    </aside>
  );
}
