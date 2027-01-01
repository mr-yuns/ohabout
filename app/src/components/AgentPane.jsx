// 보조 에이전트 칸(확정 시안 2 "보조 에이전트를 누르면", 설계 design/agent-progress 셋째 판): 대화를 가리지 않는 오른쪽 칸(홈의 작업 정보 칸 자리, 좁으면 겹침).
// 채널 작업 공간은 옆에 둘 자리가 없어 대화 칸 오른쪽에 겹쳐 열어요(overlay). 닫기 단추·Esc 로 닫아요.
// 차례: 머리 한 줄(제목 · 시간 · [멈추기] · [닫기]) → 받은 지시 카드(세 줄까지, [더 보기]) → 한 일(대화처럼: 글과 회색 한 줄 "파일 2개 읽음 ›")
//   → 도는 중이면 O 고리와 지금 하는 일, 끝났으면 결과와 바뀐 파일 → 바닥의 메시지 칸(그 플랫폼이 받을 때만). 폰 AgentDetail 이 같은 차례·같은 문구예요.
// 자료는 api.agentLog(ref)(electron/ai/agentLog.mjs), 없는 칸은 대화 조각·작업판 줄로 채워요(lib/agentDetail.js). 도는 동안 2초마다 다시 물어요(바뀐 것이 없으면 { same }).
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, FailRow, IconButton, Leave, LoadFail, WorkSpin, useEscape, usePaneReturn } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { span, spent, stateWord } from '../lib/aiTasks.js';
import { agentFlow, agentView, findAgentPart, firstLine, partLists, shortAgentType, stateLook } from '../lib/agentDetail.js';
import { nowDoing, stepsLine } from '../lib/turnProgress.js';
import { stopTasks } from '../lib/stopTasks.js';
import { openReviewPane } from '../lib/review.js';
import { goAgentTurn } from '../lib/agentPane.js';
import { useSharedOpener } from '../lib/filePane.js';
import { ChangedFiles, FileOpener, MemoMarkdown, PartList, PicsInFlow, ReviewOpen, ToolImages, picsLabel } from './AiParts.jsx';
import { useSecond } from '../lib/useSecond.js';
import { StepsLine } from './TurnProgress.jsx';
import { usePaneWidth } from './PaneHandle.jsx';
import './filePane.css';
import './agentPane.css';

export const AGENT_POLL_MS = 2000;

// 머리의 시간: 도는 중이면 시간만, 아니면 상태와 함께("끝남 · 1분 47초", "실패 · 12초"). 초가 바뀔 때 이 글자만 다시 그려요.
function HeadTime({ state, live, startedAt, endedAt }) {
  const now = useSecond(live);
  const elapsed = startedAt ? (live && !endedAt ? span(now - startedAt) : spent((endedAt || startedAt) - startedAt)) : '';
  const { tone } = stateLook(state);
  const text = [state && state !== 'running' ? stateWord(state) : '', elapsed].filter(Boolean).join(' · ');
  return text ? <span className={`pane-time${tone ? ` ${tone}` : ''}`}>{text}</span> : null;
}

/** 받은 지시 카드: 세 줄까지 보이고 넘치면 [더 보기]. 종류·모델은 머리 오른쪽에 흐리게, [작업에서 보기]는 바닥에 */
function AskCard({ prompt, meta, metaTip, onShow }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(String(prompt || '').length > 120);
  const text = useRef(null);
  useLayoutEffect(() => {
    const el = text.current;
    if (!el || open) return undefined;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 2);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [prompt, open]);
  if (!prompt && !meta && !onShow) return null;
  return (
    <section className={`agent-ask${prompt ? '' : ' bare'}`} aria-label={t('ai.agentLog.prompt')}>
      <header>{prompt && <b>{t('ai.agentLog.prompt')}</b>}{meta && <span title={metaTip}>{meta}</span>}</header>
      {prompt && <p ref={text} className={open ? '' : 'clip'}>{prompt}</p>}
      {(long || open || onShow) && <footer>
        {prompt && (long || open) && <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{t(open ? 'ai.agentLog.promptLess' : 'ai.agentLog.promptMore')}</button>}
        {onShow && <button type="button" onClick={onShow}>{t('ai.agentLog.showInChat')}</button>}
      </footer>}
    </section>
  );
}

/** 바닥의 메시지 칸: 이 보조 에이전트에게 바로 말해요(자료가 say 로 받을 수 있다고 알릴 때만) */
function AgentSay({ onSend, onToast }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    try { await onSend(said); setText(''); } catch (e) { onToast?.(e?.message || t('ai.agentLog.sayFailed'), null, 'error'); } finally { setBusy(false); }
  };
  return (
    <form className="agent-say" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <AutoTextarea min={22} max={132} rows={1} value={text} placeholder={t('ai.agentLog.say')} aria-label={t('ai.agentLog.say')} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
      <button type="submit" className={`send${text.trim() ? ' ready' : ''}`} aria-label={t('composer.send')} disabled={!text.trim() || busy}><Icon.Up size={16} /></button>
    </form>
  );
}

/** 한 줄로 접힌 글(뒤에 받은 말): 아이콘 + 이름 + 첫 줄, 누르면 전체 */
function QuoteFold({ icon: Glyph, label, text, open, onToggle }) {
  return (
    <div className={`agent-quote said${open ? ' open' : ''}`}>
      <button type="button" className="agent-quote-head" aria-expanded={open} onClick={onToggle}>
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
  const [opened, setOpened] = useState(() => new Set()); // 펼친 받은 말·요약 원문
  const rev = useRef('');
  const ref = useMemo(() => ({ taskId: request?.taskId || '', toolUseId: request?.toolUseId || '', thread: request?.thread || '' }), [request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const hit = useMemo(() => findAgentPart(partLists(entries, liveParts), request || {}), [entries, liveParts, request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (board && (board.get(request?.taskId) || [...board.values()].find((x) => x.toolUseId && x.toolUseId === request?.toolUseId))) || null;
  const view = agentView({ log, hit, row, ref: request || {}, board });
  useEscape(() => onClose?.(), !!onClose && escActive, 0);
  const box = useRef(null);
  usePaneReturn(box);
  const pane = usePaneWidth('detail', box, mode, t('ai.agentLog.title'));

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
  // 도는 동안, 그리고 처음 읽기가 안 됐으면 될 때까지
  const again = view.live || (failed && !log);
  useEffect(() => {
    if (!again || !visible) return undefined;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, AGENT_POLL_MS);
    return () => clearInterval(timer);
  }, [load, again, visible]);

  const kind = shortAgentType(view.agentType);
  // 멈출 수 있는 것: 작업판의 줄(Claude), 멈추는 길을 준 조각(ACP task.stop). Codex 자식은 하나만 멈추는 길을 확인하기 전까지 두지 않아요.
  const canStop = view.live && !!api?.stopTask && (!!row || log?.source === 'claude' || !!hit?.part?.task?.stop);
  const shared = useSharedOpener(scopeKey);
  const work = useRef(null);
  work.current = { id: `agent:${view.id || ''}`, type: 'ai', parts: view.items, text: view.result || '' };
  const opener = useMemo(() => shared?.of(() => [work.current]) || null, [shared]); // 이 칸의 그림은 이 보조 에이전트의 것끼리 넘겨요
  const sid = `agent:${scopeKey}:${view.id || request?.partId || ''}`;
  const reviewOpen = useCallback((files, scope = 'turn') => openReviewPane(scopeKey, { scope, files }), [scopeKey]);
  const loading = !log && !failed && !!api?.agentLog && !view.items.length;
  const flow = agentFlow(view.items, { live: view.live });
  const toggle = (id) => setOpened((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  // [대화에서 보기]: 대화에 그 보조 에이전트 줄이 있을 때만(대화의 goTurn 이 조각 번호·작업 번호로 찾아요)
  const goRef = { id: view.id, toolUseId: hit?.part?.id || request?.toolUseId || '', taskId: hit?.part?.task?.id || request?.taskId || '' };

  const last = view.items.findLast?.((p) => p?.kind === 'tool' && p.status === 'running');
  const doing = view.live && view.state === 'running' ? view.note || nowDoing(view.items, last ? [last.label, last.target].filter(Boolean).join(' ') : '') || stateWord('running') : '';

  const block = (b) => {
    if (b.kind === 'text') return <MemoMarkdown conversation chunked key={b.id} text={b.part.text} className="ai-text chat-prose" />;
    if (b.kind === 'compact') return <Rule key={b.id} label={t('ai.agentLog.compacted')} body={b.body} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    if (b.kind === 'message') return <QuoteFold key={b.id} icon={Icon.Mail} label={t('ai.agentLog.messageLabel')} text={b.text} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    if (b.kind === 'pics') return <ToolImages key={b.id} images={b.images} label={picsLabel({ group: 'imageGen' }, t)} />; // 만든 일 바로 아래 제자리에(대화 흐름과 같음)
    const parts = b.parts || [b.part];
    if (b.kind === 'part' && !['tool', 'diff', 'thinking'].includes(b.part.kind)) return <PartList key={b.id} parts={parts} sid={sid} onToast={onToast} />;
    const line = stepsLine(parts, { boardById: board, live: view.live });
    return line && <StepsLine key={b.id} line={line} k={`${sid}:${b.id}`} parts={parts} sid={sid} withTodo={!view.live} onToast={onToast} />;
  };

  return (
    <Leave boxRef={box} as="aside" kind="side" className={`sinfo agent-pane sinfo-${mode}`} style={pane.style} aria-label={t('ai.agentLog.title')}>
      {pane.handle}
      <div className="sinfo-head pane-head">
        <h2 title={view.title}>{view.title || t('ai.agentLog.title')}</h2>
        <HeadTime state={view.state} live={view.live} startedAt={view.startedAt} endedAt={view.endedAt} />
        {canStop && <IconButton className="pane-stop" label={t('ai.tasks.stop')} busyLabel={t('ai.tasks.stopping')} onClick={() => stopTasks([view.id], (id) => api.stopTask(id), (m, tone) => onToast?.(m, null, tone)).then((bad) => { if (!bad) load(); })}><i aria-hidden="true" /></IconButton>}
        <IconButton label={t('ai.agentLog.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
      </div>
      <FileOpener.Provider value={opener}>
      <div className="sinfo-scroll agent-pane-scroll selectable">
        <AskCard prompt={view.prompt} meta={[kind, view.model].filter(Boolean).join(' · ')} metaTip={view.agentType || undefined} onShow={hit ? () => (onGoTurn ? onGoTurn(goRef) : goAgentTurn(scopeKey, goRef)) : null} />
        <section className="agent-pane-flow">
          <h3 className="sr-only">{t('ai.agentLog.work')}</h3>
          {view.cut && <Rule label={view.cutCount ? t('ai.agentLog.cutCount', { n: view.cutCount }) : t('ai.agentLog.cut')} />}
          {failed && !view.items.length && (view.prompt || view.result || view.error ? <FailRow local later={!!log} onRetry={load} /> : <LoadFail local onRetry={load} />)}
          {flow.length ? <PicsInFlow.Provider value>{flow.map(block)}</PicsInFlow.Provider>
            : loading ? <p className="hint">{t('ai.agentLog.loading')}</p>
            : !failed && !view.live && !view.prompt && !view.result && !view.error ? <p className="hint">{t('ai.agentLog.empty')}</p> : null}
          {doing && <p className="agent-doing"><WorkSpin /><span title={doing}>{doing}</span></p>}
        </section>
        {(view.result || view.error) && (
          <section className="agent-pane-sec">
            <h3>{t('ai.agentLog.result')}</h3>
            {view.error && <p className="agent-pane-error">{view.error}</p>}
            {view.result && <MemoMarkdown conversation text={view.result} className="ai-text chat-prose" />}
          </section>
        )}
        {/* 도는 동안 고친 파일은 위의 한 줄("cart.js 고침 +6 −2 ›")로 보이고, 끝나면 대화와 같은 카드로 모아요 */}
        {!view.live && <ReviewOpen.Provider value={reviewOpen}><ChangedFiles parts={view.items} changed={[]} sid={sid} /></ReviewOpen.Provider>}
      </div>
      </FileOpener.Provider>
      {view.live && view.say && api?.agentSay && <AgentSay onSend={(text) => api.agentSay(view.id, text)} onToast={onToast} />}
    </Leave>
  );
}
