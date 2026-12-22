// 보조 에이전트 상세 창(설계 agent-activity P4·D1): 대화를 가리지 않는 오른쪽 옆 칸(홈의 작업 정보 칸 자리, 좁으면 겹침).
// 채널 작업 공간은 옆에 둘 자리가 없어 대화 칸 오른쪽에 겹쳐 열어요(overlay). 닫기 단추·Esc 로 닫아요.
// 차례(2026-12-21 정리, design/agent-activity/PANE-TIDY): 머리 1줄(봇·제목 한 줄·[대화에서 보기]·[멈추기]·[닫기]) · 머리 2줄(상태 알약·종류·모델)
//   → 지금 하는 일(O 고리) → 받은 지시(한 줄로 접힘) → 한 일(칸 제목 없이 대화처럼: 글 사이의 생각·도구는 묶음 한 줄, 요약·앞부분 생략은 구분 줄)
//   → 결과 → 바뀐 파일([검토]는 변경 사항 창). 폰 AgentDetail 이 같은 차례·같은 문구예요.
// 자료는 api.agentLog(ref)(electron/ai/agentLog.mjs), 없는 칸은 대화 조각·작업판 줄로 채워요(lib/agentDetail.js). 도는 동안 2초마다 다시 물어요(바뀐 것이 없으면 { same }).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, WorkSpin, useEscape } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { span, stateWord } from '../lib/aiTasks.js';
import { shownTarget } from '../lib/aiParts.js';
import { agentFlow, agentView, findAgentPart, firstLine, partLists, shortAgentType, stateLook } from '../lib/agentDetail.js';
import { openReviewPane } from '../lib/review.js';
import { goAgentTurn } from '../lib/agentPane.js';
import { ChangedFiles, Fold, MemoMarkdown, PartList, ReviewOpen } from './AiParts.jsx';
import './agentPane.css';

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

const MARKS = { check: Icon.Check, close: Icon.Close, stop: Icon.Stop, clock: Icon.Clock };

/** 머리 2줄의 상태 알약: 일하는 중이면 O 고리, 끝남·실패·멈춤·기다림은 그 아이콘 + 상태 · 경과 */
function StatePill({ state, elapsed }) {
  const look = stateLook(state);
  const Mark = MARKS[look.mark];
  return (
    <span className={`agent-pill${look.tone ? ` ${look.tone}` : ''}`}>
      {look.mark === 'work' ? <WorkSpin /> : Mark ? <Mark size={12} /> : null}
      <span>{[stateWord(state), elapsed].filter(Boolean).join(' · ')}</span>
    </span>
  );
}

/** 한 줄로 접힌 글 칸(받은 지시·뒤에 받은 말): 아이콘 + 이름 + 첫 줄, 누르면 전체 */
function QuoteFold({ icon: Glyph, label, text, open, onToggle, tip = '', className = '' }) {
  return (
    <div className={`agent-quote${className ? ` ${className}` : ''}${open ? ' open' : ''}`}>
      <button type="button" className="agent-quote-head" aria-expanded={open} title={tip || undefined} onClick={onToggle}>
        <Glyph size={14} className="part-dim" />
        <span className="agent-quote-label">{label}</span>
        {!open && <span className="agent-quote-first">{firstLine(text)}</span>}
        <span className="part-caret"><Icon.Chevron open={open} size={12} /></span>
      </button>
      {open && <div className="agent-quote-body">{text}</div>}
    </div>
  );
}

/** 구분 줄(대화 요약 뒤 이어 감·앞부분 생략): 원문이 있으면 누르면 보여요 */
// 지난 대화 화면(AiChat.jsx)의 대화 요약 줄도 이 부품을 같이 써요(같은 모양·문구·펼치기).
export function Rule({ label, body = '', open = false, onToggle }) {
  if (!body) return <div className="agent-rule"><span>{label}</span></div>;
  return (
    <div className="agent-rule-wrap">
      <button type="button" className="agent-rule" aria-expanded={open} onClick={onToggle}>
        <span>{label}</span>
        <Icon.Chevron open={open} size={12} />
      </button>
      {open && <div className="agent-quote-body">{body}</div>}
    </div>
  );
}

/**
 * api: 그 범위의 통로(agentLog·stopTask) · scopeKey: 범위 키([검토]가 그 범위의 변경 사항 창을 엶) · request: 연 값(lib/agentPane.js)
 * entries·liveParts: 대화 조각(기록이 없을 때 대신 보임) · board: 작업판 줄(Map, 없으면 null) · mode: 'dock' | 'overlay'
 * visible: 이 창이 보이는지(숨은 탭이면 다시 읽지 않음) · onGoTurn: [대화에서 보기](대화에서 그 줄로, overlay 면 창을 닫고) — 없으면 대화로 알려요(goAgentTurn)
 * 연 값이 바뀌면 부르는 쪽이 key={request.n} 으로 새로 그려요. 안에서도 요청 번호로 늦게 온 앞 요청의 답을 버려요.
 */
export default function AgentPane({ api, scopeKey, request, entries, liveParts = null, board = null, mode = 'dock', visible = true, escActive = true, onClose, onGoTurn = null, onToast }) {
  const { t } = useT();
  const [log, setLog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState(() => new Set()); // 펼친 지시·받은 말·요약 원문
  const rev = useRef('');
  const ref = useMemo(() => ({ taskId: request?.taskId || '', toolUseId: request?.toolUseId || '', thread: request?.thread || '' }), [request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const hit = useMemo(() => findAgentPart(partLists(entries, liveParts), request || {}), [entries, liveParts, request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (board && (board.get(request?.taskId) || [...board.values()].find((x) => x.toolUseId && x.toolUseId === request?.toolUseId))) || null;
  const view = agentView({ log, hit, row, ref: request || {}, board });
  useEscape(() => onClose?.(), !!onClose && escActive, 0);

  // 새로 열면 처음부터 다시 읽어요. gen: 연 값마다 바뀌는 번호, sent·shown: 보낸·그린 요청 번호(늦게 온 앞 요청의 답은 버림).
  const gen = useRef(0), sent = useRef(0), shown = useRef(0);
  useEffect(() => { gen.current += 1; rev.current = ''; setLog(null); setFailed(false); setOpened(new Set()); }, [request?.n]);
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
  const kind = shortAgentType(view.agentType);
  const canStop = view.live && !!api?.stopTask && (!!row || log?.source === 'claude');
  const sid = `agent:${scopeKey}:${view.id || request?.partId || ''}`;
  const reviewOpen = useCallback((files, scope = 'turn') => openReviewPane(scopeKey, { scope, files }), [scopeKey]);
  const loading = !log && !failed && !!api?.agentLog && !view.items.length;
  const flow = agentFlow(view.items, { live: view.live });
  const toggle = (id) => setOpened((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  // [대화에서 보기]: 대화에 그 보조 에이전트 줄이 있을 때만(대화의 goTurn 이 조각 번호·작업 번호로 찾아요)
  const goRef = { id: view.id, toolUseId: hit?.part?.id || request?.toolUseId || '', taskId: hit?.part?.task?.id || request?.taskId || '' };

  const block = (b) => {
    if (b.kind === 'text') return <MemoMarkdown conversation chunked key={b.id} text={b.part.text} className="ai-text chat-prose" />;
    if (b.kind === 'part') return <PartList key={b.id} parts={[b.part]} sid={sid} runs={false} onToast={onToast} />;
    if (b.kind === 'compact') return <Rule key={b.id} label={t('ai.agentLog.compacted')} body={b.body} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    if (b.kind === 'message') return <QuoteFold key={b.id} className="said" icon={Icon.Mail} label={t('ai.agentLog.messageLabel')} text={b.text} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    return (
      <Fold key={b.id} k={`${sid}:${b.id}`} initial={b.open} className="part-run agent-steps" head={<>
        {b.running ? <WorkSpin label={t('ai.parts.working')} /> : <Icon.Layers size={14} className="part-dim part-kind" />}
        <span className="part-label" title={b.text}>{b.label}</span>
        {b.target && <span className="part-target" title={b.target}>{shownTarget(b.target)}</span>}
        {b.tail.map((x) => <span key={x.status} className={`part-state ${x.status}`}>{x.text}</span>)}
      </>}>
        <PartList parts={b.parts} sid={sid} runs={false} onToast={onToast} />
      </Fold>
    );
  };

  return (
    <aside className={`sinfo agent-pane sinfo-${mode}`} aria-label={t('ai.agentLog.title')}>
      <div className="sinfo-head agent-pane-head">
        <div className="agent-pane-top">
          <Icon.Bot size={15} className="part-dim" />
          <h2 title={view.title}>{view.title || t('ai.agentLog.title')}</h2>
          {hit && <IconButton className="sm" label={t('ai.agentLog.showInChat')} onClick={() => (onGoTurn ? onGoTurn(goRef) : goAgentTurn(scopeKey, goRef))}><Icon.Chat size={14} /></IconButton>}
          {canStop && <IconButton className="sm" label={t('ai.tasks.stop')} busyLabel={t('ai.tasks.stopping')} onClick={() => Promise.resolve(api.stopTask(view.id)).then(load).catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Stop size={13} /></IconButton>}
          <IconButton label={t('ai.agentLog.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
        </div>
        {(view.state || kind || view.model) && (
          <div className="agent-pane-tags">
            {view.state && <StatePill state={view.state} elapsed={elapsed} />}
            {kind && <span className="agent-tag" title={view.agentType}>{kind}</span>}
            {view.model && <span className="agent-tag" title={view.model}>{view.model}</span>}
          </div>
        )}
      </div>
      <div className="sinfo-scroll agent-pane-scroll selectable">
        {view.note && <p className="agent-pane-note">{view.live && <WorkSpin />}<span>{view.note}</span></p>}
        {view.prompt && (
          <QuoteFold icon={Icon.Compose} label={t('ai.agentLog.prompt')} text={view.prompt} open={opened.has('prompt')} onToggle={() => toggle('prompt')}
            tip={opened.has('prompt') ? t('ai.agentLog.promptLess') : t('ai.agentLog.promptMore')} />
        )}
        <section className="agent-pane-flow">
          <h3 className="sr-only">{t('ai.agentLog.work')}</h3>
          {view.cut && <Rule label={view.cutCount ? t('ai.agentLog.cutCount', { n: view.cutCount }) : t('ai.agentLog.cut')} />}
          {view.missing && <p className="hint">{t('ai.agentLog.missing')}</p>}
          {failed && !view.items.length && <p className="hint">{t('ai.agentLog.failed')}</p>}
          {flow.length ? flow.map(block)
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
