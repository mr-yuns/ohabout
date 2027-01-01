// 보조 에이전트 한 판(확정 시안 4 "보조 에이전트를 누르면", 설계 design/agent-progress 넷째 판). 대화 위의 판(WorkSheet.jsx) 안에 그려요.
// 차례(Mac AgentPane 과 같은 차례·같은 문구): 머리(제목 · [멈추기]) → 받은 지시 카드(세 줄까지, [더 보기]) → 한 일(대화처럼: 글과 회색 한 줄 "파일 2개 읽음 ›")
//   → 도는 중이면 O 고리와 지금 하는 일 · 시간, 끝났으면 결과와 바뀐 파일 → 바닥의 메시지 칸(그 플랫폼이 받을 때만).
// 자료는 Mac 의 task.log(docs/remote-ai.md). 같은 판이면 Mac 이 { same } 만 보내요. 이 판이 맨 위에 있고 도는 중일 때만 4초마다 다시 물어요.
// Mac 이 기록을 못 읽으면(ACP·옛 Mac) 뒤에 있는 대화의 조각(그 줄 아래의 일)과 작업판 줄로 채워요(snap · @app/lib/agentDetail.js).
import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { spent, stateWord } from '@app/lib/aiTasks.js';
import { agentFiles, agentFlow, agentView, findAgentPart, firstLine, partLists, shortAgentType, stateLook } from '@app/lib/agentDetail.js';
import { stopTasks } from '@app/lib/stopTasks.js';
import { nowDoing, stepsLine } from '@app/lib/turnProgress.js';
import { FailRow, Icon, LoadFail, SheetFooter, WorkSpin, errorText, haptic, useAutoGrow } from './parts.jsx';
import { AgentSteps, Board } from './AiSteps.jsx';
import { Elapsed, StepsLine } from './TurnProgress.jsx';
import { FileList } from './Review.jsx';
import { PicStrip, scopeName } from './agentOpen.js';
import { macGone } from './macWhy.js';
import { Fence } from './Fence.jsx';

export const AGENT_POLL_MS = 4000;

/** 받은 지시 카드: 세 줄까지 보이고 넘치면 [더 보기]. meta: 머리 오른쪽의 흐린 글(끝난 상태·종류·모델) */
function AskCard({ prompt, meta, metaTip, tone }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(String(prompt || '').length > 90);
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
  if (!prompt && !meta) return null;
  return (
    <section className={`step-card${prompt ? '' : ' bare'}`} aria-label={t('ai.agentLog.prompt')}>
      <header>{prompt ? <b>{t('ai.agentLog.prompt')}</b> : null}{meta ? <span className={`step-card-meta${tone ? ` ${tone}` : ''}`} aria-label={metaTip}>{meta}</span> : null}</header>
      {prompt ? <p ref={text} className={`work-ask selectable${open ? '' : ' clip'}`}>{prompt}</p> : null}
      {prompt && (long || open) ? <button type="button" className="turn-all" aria-expanded={open} onClick={() => { haptic('select'); setOpen((v) => !v); }}>{t(open ? 'ai.agentLog.promptLess' : 'ai.agentLog.promptMore')}</button> : null}
    </section>
  );
}

/** 한 줄로 접힌 글(뒤에 받은 말): 아이콘 + 이름 + 첫 줄, 누르면 전체 */
function QuoteFold({ icon, label, text, open, onToggle }) {
  const Glyph = Icon[icon];
  return (
    <div className={`agent-detail-quote said${open ? ' open' : ''}`}>
      <button type="button" className="agent-detail-quote-head" aria-expanded={open} onClick={() => { haptic('select'); onToggle(); }}>
        <Glyph size={14} className="ai-kind" />
        <span className="agent-detail-quote-label">{label}</span>
        {!open ? <span className="agent-detail-quote-first">{firstLine(text)}</span> : null}
        <Icon.Chevron open={open} size={12} />
      </button>
      {open ? <div className="agent-detail-quote-body selectable">{text}</div> : null}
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

const sayMax = () => 132; // 메시지 칸은 여섯 줄까지

/** 바닥의 메시지 칸: 이 보조 에이전트에게 바로 말해요(자료가 say 로 받을 수 있다고 알릴 때만) */
function AgentSay({ onSend, toast }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  useAutoGrow(box, text, sayMax);
  const send = async () => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    try { await onSend(said); haptic('light'); setText(''); } catch (e) { toast?.(errorText(e) || t('ai.agentLog.sayFailed'), 'bad'); } finally { setBusy(false); }
  };
  return (
    <SheetFooter>
      <label className="work-say">
        <textarea ref={box} rows={1} value={text} placeholder={t('ai.agentLog.say')} aria-label={t('ai.agentLog.say')} onChange={(e) => setText(e.target.value)} />
        <button type="button" className={`composer-send${text.trim() ? ' ready' : ''}`} disabled={!text.trim() || busy} aria-label={t('composer.send')} onClick={() => { void send(); }}><Icon.Up size={17} sw={2.4} /></button>
      </label>
    </SheetFooter>
  );
}

/**
 * id: 이 판의 번호(펼침 기억) · remote·scope: Mac 에 묻는 길 · agentRef: 여는 값(@app/lib/agentPane.js) · active: 맨 위에 보이는지
 * snap: 뒤에 있는 대화의 지금 모습 { entries, parts, board, skew, stopTask } · onHead({ title, stop }): 판 머리(제목과 [멈추기], 없으면 stop null)
 * onFile(이름): 바뀐 파일을 누르면 · onFiles(): [변경 보기]
 */
export default function AgentPage({ id, remote, scope, agentRef = {}, active = true, snap, me = null, toast, onHead, onFile, onFiles }) {
  const { t } = useT();
  const [log, setLog] = useState(null);
  const [failed, setFailed] = useState(null);
  const [opened, setOpened] = useState(() => new Set()); // 펼친 받은 말·요약 원문
  const [, bump] = useState(0);
  const rev = useRef('');
  const { offAt } = useContext(Board);
  const off = !!offAt; // 끊긴 동안(짧은 끊김은 아님, AiParts.jsx offAt): 지금 모습을 알 수 없어 고리·시계를 두지 않아요
  const here = !!remote?.mac && !off;
  const gone = off ? macGone(remote) : ''; // 판은 화면의 띠를 가려서 "Mac 꺼짐"만 한 번 말해요(D-39)
  const hit = findAgentPart(partLists(snap?.entries, snap?.parts), agentRef);
  const row = (snap?.board || []).find((x) => (agentRef.taskId && x.id === agentRef.taskId) || (agentRef.toolUseId && x.toolUseId === agentRef.toolUseId)) || null;
  const view = agentView({ log, hit, row, ref: agentRef, board: snap?.board || null });

  const sent = useRef(0), shown = useRef(0); // 보낸·그린 요청 번호(늦게 온 앞 요청의 답은 버림)
  const place = useRef(scope);
  place.current = scope; // 뒤 화면이 그려질 때마다 새 객체로 와서, 바뀌었는지는 이름(scopeName)으로 봐요
  const load = useCallback(async (fresh = false) => {
    if (!remote?.tasks?.log || !remote.mac) return;
    if (fresh) rev.current = '';
    const no = ++sent.current;
    try {
      const r = await remote.tasks.log(place.current, { taskId: agentRef.taskId, toolUseId: agentRef.toolUseId, thread: agentRef.thread, rev: rev.current });
      const next = r?.log;
      if (!next || no < shown.current) return;
      shown.current = no;
      if (next.same) { bump((n) => n + 1); return; } // 판은 그대로(대화 조각·작업판은 다시 봄)
      rev.current = next.rev || '';
      setLog(next);
      setFailed(null);
    } catch (e) { if (no >= shown.current) setFailed(e); }
  }, [remote, scopeName(scope), agentRef.taskId, agentRef.toolUseId, agentRef.thread]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (here) load(true); }, [load, here]); // 열 때와 다시 이어졌을 때
  // 끝난 순간 한 번 더 새로: 작업판이 없는 플랫폼은 결과가 끝난 뒤에야 생기고, 옛 Mac 은 그것을 같은 판 번호로 알려요
  const wasLive = useRef(false);
  useEffect(() => {
    if (wasLive.current && !view.live && here) load(true);
    wasLive.current = view.live;
  }, [view.live]); // eslint-disable-line react-hooks/exhaustive-deps
  // 도는 동안, 그리고 처음 읽기가 안 됐으면 될 때까지(보조 에이전트를 모르는 옛 Mac 은 아님)
  const again = view.live || (!!failed && !log && failed.code !== 'bad_op');
  useEffect(() => {
    if (!active || !again || off) return undefined;
    const timer = setInterval(() => { if (!document.hidden) load(); }, AGENT_POLL_MS);
    return () => clearInterval(timer);
  }, [active, again, off, load]);

  // 멈출 수 있는 것(Mac 과 같음): 작업판의 줄(Claude), 멈추는 길을 준 조각(ACP task.stop). Codex 자식은 하나만 멈추는 길을 확인하기 전까지 두지 않아요.
  const canStop = view.live && !!snap?.stopTask && (!!row || log?.source === 'claude' || !!hit?.part?.task?.stop);
  const stop = useRef(null);
  stop.current = async () => {
    if (!(await stopTasks([view.id], snap.stopTask, (m) => toast?.(m, 'bad'), errorText))) { haptic('light'); load(); }
  };
  useEffect(() => { onHead?.({ title: view.title || t('ai.agentLog.title'), stop: canStop ? () => stop.current() : null }); }, [view.title, canStop, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const files = view.live ? [] : agentFiles(log, view.items);
  const loading = !log && !failed && !view.items.length && !gone;
  const flow = agentFlow(view.items, { live: view.live });
  const toggle = (key) => setOpened((s) => { const next = new Set(s); if (!next.delete(key)) next.add(key); return next; });
  const took = view.startedAt && view.endedAt ? spent(view.endedAt - view.startedAt) : '';
  const last = view.items.findLast?.((p) => p?.kind === 'tool' && p.status === 'running');
  const doing = view.live && view.state === 'running' ? view.note || nowDoing(view.items, last ? [last.label, last.target].filter(Boolean).join(' ') : '') || stateWord('running') : '';
  const meta = [view.state && view.state !== 'running' ? stateWord(view.state) : '', took, shortAgentType(view.agentType), view.model].filter(Boolean).join(' · ');

  const Pics = useContext(PicStrip);
  const block = (b) => {
    if (b.kind === 'text') return <div key={b.id} className="work-text selectable"><Markdown html text={b.part.text} names={[]} me={me?.name} /></div>;
    if (b.kind === 'compact') return <Rule key={b.id} label={t('ai.agentLog.compacted')} body={b.body} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    if (b.kind === 'message') return <QuoteFold key={b.id} icon="Mail" label={t('ai.agentLog.messageLabel')} text={b.text} open={opened.has(b.id)} onToggle={() => toggle(b.id)} />;
    if (b.kind === 'pics') return Pics ? <Pics key={b.id} refs={b.images} /> : null; // 낸 일 바로 아래 제자리에(대화 흐름과 같음)
    const parts = b.parts || [b.part];
    if (b.kind === 'part' && !['tool', 'diff', 'thinking'].includes(b.part.kind)) return <AgentSteps key={b.id} parts={parts} me={me} />;
    const line = stepsLine(parts, { live: view.live });
    return line ? <PicStrip.Provider key={b.id} value={null}><StepsLine line={line} k={`${id}:${b.id}`} parts={parts} withTodo={!view.live} /></PicStrip.Provider> : null; // 그림은 흐름의 그림 줄에만
  };

  return (
    <div className="agent-detail">
      <AskCard prompt={view.prompt} meta={meta} metaTip={view.agentType || undefined} tone={stateLook(view.state).tone} />
      <section className="agent-detail-flow">
        <h3 className="sr-only">{t('ai.agentLog.work')}</h3>
        {view.cut ? <Rule label={view.cutCount ? t('ai.agentLog.cutCount', { n: view.cutCount }) : t('ai.agentLog.cut')} /> : null}
        {!failed || view.items.length || off ? null
          : failed.code === 'bad_op' ? <p className="agent-detail-hint">{errorText(failed)}</p>
          : view.prompt || view.result || view.error ? <FailRow later={!!log} onRetry={() => load()} /> : <LoadFail onRetry={() => load()} />}
        {flow.length ? flow.map((b) => <Fence key={b.id} where="agent-log" id={b.id}>{() => block(b)}</Fence>)
          : loading ? <p className="agent-detail-hint">{t('ai.agentLog.loading')}</p>
          : !failed && !view.live && !off && !view.prompt && !view.result && !view.error ? <p className="agent-detail-hint">{t('ai.agentLog.empty')}</p> : null}
        {gone && (view.live || (!log && !flow.length)) ? <p className="agent-detail-hint" role="status">{t(gone)}</p> : null}
        {doing && !off ? <p className="agent-doing"><WorkSpin size="md" /><span>{doing}</span><Elapsed since={view.startedAt} before="· " /></p> : null}
      </section>
      {view.result || view.error ? (
        <section className="agent-detail-sec">
          <h3>{t('ai.agentLog.result')}</h3>
          {view.error ? <p className="agent-detail-error">{view.error}</p> : null}
          {view.result ? <div className="work-text selectable"><Fence where="agent-log" id={view.result}><Markdown html text={view.result} names={[]} me={me?.name} /></Fence></div> : null}
        </section>
      ) : null}
      {/* 도는 동안 고친 파일은 위의 한 줄("cart.js 고침 +6 −2 ›")로 보이고, 끝나면 대화와 같은 카드로 모아요 */}
      {files.length ? <FileList files={files} total={files.length} onFile={onFile} onAll={onFiles} /> : null}
      {active && view.live && view.say && remote?.tasks?.say ? <AgentSay onSend={(text) => remote.tasks.say(scope, { taskId: view.id, text })} toast={toast} /> : null}
    </div>
  );
}
