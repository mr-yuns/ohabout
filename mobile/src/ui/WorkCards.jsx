// 작업 공간 채널 기록의 작업 카드(Mac WorkspacePanel.jsx channelEntry·AiTaskCard.jsx 와 같은 자리·같은 글·같은 상태):
//   aitask 옛 맡긴 일 · plan 할 일 제안 · result 작업 결과 · brief 기준 문서 · task 조사 한 줄 · decision 판정 한 줄 · answer 질문에 대한 답.
// Mac 이 기록 줄을 줄여 보내요(app/electron/remoteWork.mjs). 상태를 바꾸는 단추는 원격 요청으로 내 Mac 이 처리해요:
//   답 카드 [공유]·[버리기]·[다시 조사] → room.answerReview, 기준 문서 [맞아요]·[고쳐 주세요] → ws.flowBrief.
//   제안·결과의 [진행 현황 보기]·[할 일 보기]·[조건에 답하기]는 Mac 의 진행 현황 자리인 채널의 진행 단계 화면(StageFlow)으로 가요.
//   답 카드에서 고치는 글은 잠깐 멈출 때마다 Mac 의 고친 글 보관소에 담아요(room.answerEdit, Mac 화면과 같은 자리).
//   옛 맡긴 일 [그만두기] → ws.taskCancel, [작업 공간에서 이어 하기] → ws.taskCarry(폴더 없음·옛 대화 고르기는 넘기기 카드와 같은 시트), 내 파일은 ai.sentFile 로 열어요.
// 답·맡긴 일의 [한 일]은 Mac 처럼 접어 두고 펼치면 단계마다(나머지는 turn.part), 답에 넘긴 방의 글도 접어 두고 길면 펼칠 때 받아요(turn.entry). 에이전트 답 글은 접지 않아요.
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Markdown } from '@app/lib/markdown.jsx';
import { clock, fileSize, num, outcomeLabel, OUTCOME_TONE } from '@app/lib/format.js';
import { sentenceLines } from '@app/lib/lines.js';
import { copyText } from '@app/lib/copy.js';
import { heldLineText, planReceiptLabel } from '@app/lib/flow.js';
import { briefBody, quoteEvidence, sourceLine, sourceName, sourceOf, summaryGroups } from '@app/lib/flowBrief.js';
import { contextCounts } from '@app/lib/sources.js';
import { linkView } from '@app/lib/roomLink.js';
import { deciderText, stageLabelOf } from '@app/lib/stages.js';
import { activityName, originLabel, readLine, refWhen, splitTaskBody, taskActivitySource, taskTitle } from '@app/lib/aiTask.js';
import { handoffErrorText, handoffText } from '@core/botHandoff.mjs';
import { openButtons, wsText } from '@core/workspaceText.mjs';
import { authorLabelIn } from '@core/botName.mjs';
import { shareLabel, sharedChip } from '@core/roomTerms.mjs';
import { Sources } from './MessageLinks.jsx';
import { TurnParts, WholeLink } from './AiSteps.jsx';
import { StepSrc, useEntrySrc } from './stepData.js';
import { pickNoneText, useFolderPick } from './FolderSheet.jsx';
import ActivityPreview from './ActivityPreview.jsx';
import { useFileView } from './macFiles.jsx';
import { AutoTextarea, Busy, ConfirmSheet, Icon, RetryButton, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import './workCards.css';

export const WORK_TYPES = new Set(['aitask', 'plan', 'result', 'brief', 'task', 'decision', 'answer']);

/**
 * 카드가 있는 작업 공간(WorkspaceScreen 이 줌): { roomId, remote, dm: 방 종류('dm'·'channel'·''), flow: 작업 공간 정보의 흐름(ws.flow), me: 나 { id, name },
 * onView(id, threadId): 그 글로 가기, onFlowOpen(): 진행 단계 화면, onWs(ws): 받은 작업 공간 정보 }
 */
export const WorkPlace = createContext(null);

const Tag = ({ tone, children }) => <span className={`chip${tone ? ` ${tone}` : ''}`}>{children}</span>;
const When = ({ at }) => (at ? <time className="wc-time">{clock(at)}</time> : null);

/** 메모(Mac 의 접힌 [메모]와 같음): 답 글이 아니라 에이전트가 남긴 곁말이라 접어 둬요 */
function Memo({ text, label }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <>
      <button type="button" className="link-btn wc-memo" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(!open); }}><Icon.Down size={12} />{label}</button>
      {open ? <Markdown html text={text} names={[]} /> : null}
    </>
  );
}

/** 한 일 접기(Mac PartsFold): 조사하며 한 일을 접어 두고, 펼치면 단계마다 한 줄씩(폰 단계 그리기, 줄인 단계는 펼칠 때 Mac 에서 받아요) */
function PartsFold({ e }) {
  const { t } = useT();
  const src = useEntrySrc(e);
  const [open, setOpen] = useState(false);
  if (!e.parts?.length) return null;
  return (
    <details className="wc-fold" onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary><Icon.Layers size={14} />{t('ai.parts.research')}</summary>
      {open ? <StepSrc.Provider value={src}><TurnParts foldKey={`${e.turn || e.id}:fold`} parts={e.parts} mode="verbose" dropped={e.partsDropped || 0} /></StepSrc.Provider> : null}
    </details>
  );
}

/** 이 조사에 함께 넘긴 방의 글(Mac 과 같은 접기): 길어서 쪽에 싣지 않았으면(contextMore) 펼칠 때 그 줄 전체를 받아요 */
function ContextFold({ e }) {
  const { t } = useT();
  const src = useEntrySrc(e);
  const [state, setState] = useState(''); // '' · 'wait' · 'fail'
  if (!e.context && !e.contextMore) return null;
  const load = () => { if (!src?.whole) return; setState('wait'); src.whole().then(() => setState(''), () => setState('fail')); };
  const note = contextCounts(e.contextNote) ? t('misc.sources.context', contextCounts(e.contextNote)) : e.contextNote;
  return (
    <details className="wc-fold" onToggle={(ev) => { if (ev.currentTarget.open && !e.context && state === '') load(); }}>
      <summary>{t('workspace.ans.contextView', { note: note || t('workspace.ans.contextNote') })}</summary>
      {e.context ? <pre className="wc-pre selectable">{e.context.replace(/<\/?room_message_[0-9a-zA-Z]+>\n?/g, '')}</pre>
        : state === 'fail' ? <RetryButton className="btn text sm" onClick={load} /> : state === 'wait' ? <Spinner small /> : null}
    </details>
  );
}

/** 작업 카드 줄 하나. working: 이 작업 공간에서 지금 도는 일이 있는지(Mac 의 working 과 같음, 하는 중인 줄이 멈춘 줄인지 가려요) */
export function WorkEntry({ e, working = false, toast = null }) {
  const place = useContext(WorkPlace) || {};
  const say = (err) => { haptic('bad'); toast?.(errorText(err), 'bad'); };
  if (e.type === 'aitask') return <TaskCard e={e} place={place} working={working} toast={toast} />;
  if (e.type === 'plan' || e.type === 'result') return <FlowCard e={e} place={place} />;
  if (e.type === 'brief') return <BriefCard e={e} place={place} say={say} />;
  if (e.type === 'answer') return <AnswerCard e={e} place={place} say={say} />;
  return <EventLine e={e} working={working} />;
}

// 조사·판정 한 줄(Mac 의 ai-event): 할 일 제안을 위한 조사(flow 'plan'), 질문 조사, 판정 결과
function EventLine({ e, working }) {
  const { t } = useT();
  let text = e.text || '';
  let Mark = Icon.Check;
  if (e.type === 'task') {
    const sum = e.flow === 'plan';
    const k = sum ? 'sum' : 'res';
    Mark = sum ? Icon.Layers : Icon.Question;
    const state = e.status === 'running' ? t(`workspace.flow.${k}.${working ? 'running' : 'stalled'}`) : e.status === 'failed' ? t(`workspace.flow.${k}.failed`) : e.status === 'stopped' ? t(`workspace.flow.${k}.stopped`)
      : sum && e.status === 'waiting' ? t('workspace.flow.sum.waiting') : t(`workspace.flow.${k}.done`);
    if (e.status) text = `${text} · ${state}`;
  }
  return <div className="msg-system wc-event"><span className="selectable"><Mark size={14} />{text}<When at={e.at} /></span></div>;
}

const Card = ({ className = '', children, ...rest }) => <div className="ai-row ai"><div className={`ai-card wc ${className}`} {...rest}>{children}</div></div>;

// ---------- 할 일 제안·결과(Mac FlowEntry): 확인은 진행 현황(폰은 진행 단계 화면)에서
const FLOW_STATUS = {
  plan: { pending: 'accent', deferred: '', approved: 'ok', declined: '', expired: '', empty: '', passed: '' },
  result: { pending: 'accent', shared: 'ok', unavailable: '', discarded: '', answered: 'ok' },
};
function planNote(e, t) {
  if (!e.stageLabel) return e.text || '';
  const stage = stageLabelOf({ label: e.stageLabel }, t);
  if (e.status === 'passed') return t('notes.local.flowRun.passed', { stage, why: e.why || '' });
  return t('notes.local.flowRun.planSummary', { stage, items: 0, questions: 0, held: 0 });
}
function FlowCard({ e, place }) {
  const { t } = useT();
  const plan = e.type === 'plan';
  const known = Object.hasOwn(FLOW_STATUS[e.type], e.status);
  const pending = e.status === 'pending';
  const items = plan ? e.items || [] : [];
  const questions = e.questions || [];
  const held = e.held || [];
  const open = place.onFlowOpen;
  const kind = plan ? t('workspace.flow.kind.plan') : e.outcome === 'blocked' ? t('workspace.flow.kind.blocked') : e.outcome === 'ask' ? t('workspace.flow.kind.ask') : t('workspace.flow.kind.result');
  return (
    <Card className={pending ? 'pending' : ''}>
      <div className="wc-head">
        <Icon.Layers size={14} />
        <span className="wc-kind">{kind}</span>
        <span className="wc-title">{plan ? t('workspace.flow.stage', { label: stageLabelOf({ label: e.stageLabel }, t) }) : t('flow.start.title', { title: e.title })}</span>
        {known ? <Tag tone={FLOW_STATUS[e.type][e.status]}>{e.outcome === 'blocked' && e.status === 'shared' ? t('workspace.flow.queued') : t(`workspace.flow.${e.type}.${e.status}`)}</Tag> : null}
        <When at={e.at} />
      </div>
      {plan && e.receipt ? <p className="hint">{planReceiptLabel(e.receipt)}</p> : null}
      {plan && e.status === 'expired' ? <p className="wc-text">{e.reason || t('workspace.flow.expired')}</p> : plan && (items.length || questions.length || held.length) ? (
        <ul className="wc-list">
          {items.map((it, i) => <li key={`i${i}`} className="selectable">{it.title}{it.ownerName ? <span className="wc-sub"> · {it.ownerName}</span> : null}</li>)}
          {questions.map((q, i) => <li key={`q${i}`} className="selectable">{t('workspace.flow.askTo', { name: q.toName || t('workspace.flow.member'), text: q.text })}</li>)}
          {held.map((text, i) => <li key={`h${i}`} className="selectable">{t('workspace.flow.held', { text: heldLineText(text) })}</li>)}
        </ul>
      ) : plan ? <p className="wc-text selectable">{sentenceLines(planNote(e, t))}</p> : (
        <>
          {e.status === 'unavailable' ? <p className="hint">{e.reason}</p> : e.share ? <Markdown html conversation text={e.status === 'shared' && e.reason && e.postedBody ? e.postedBody : e.share} names={[]} /> : null}
          {questions.length ? <ul className="wc-list">{questions.map((q, i) => <li key={i} className="selectable">{e.outcome === 'ask' ? t('workspace.flow.askMe', { text: q.text }) : t('workspace.flow.askTo', { name: q.toName || t('workspace.flow.member'), text: q.text })}</li>)}</ul> : null}
          {e.outcome === 'ask' && e.answer ? <p className="wc-text selectable">{t('workspace.flow.myAnswer', { text: e.answer })}</p> : null}
        </>
      )}
      <Memo text={e.memo} label={t('workspace.ans.memo')} />
      {open && (
        (plan && held.length && e.id === place.flow?.deferredId) || pending || (plan && e.status === 'approved' && items.length)
      ) ? (
          <div className="wc-acts">
            {plan && held.length && e.id === place.flow?.deferredId ? <button type="button" className="btn sm primary" onClick={() => open()}>{t('workspace.flow.answerCond')}</button> : null}
            {pending ? <button type="button" className="btn sm" onClick={() => open()}>{t('workspace.flow.openInfo')}</button> : null}
            {plan && e.status === 'approved' && items.length ? <button type="button" className="btn sm" onClick={() => open()}>{t('workspace.flow.seeTasks')}</button> : null}
          </div>
        ) : null}
    </Card>
  );
}

// ---------- 기준 문서(Mac BriefEntry + BriefCheck): 자료 읽기 한 줄, 채널 이해 요약, 확인을 기다리면 [맞아요]·[고쳐 주세요], 긴 본문은 접어 둠
function BriefCard({ e, place, say }) {
  const { t } = useT();
  const sources = e.sources || [];
  const now = place.flow?.brief?.id === e.id ? place.flow.brief : null;
  return (
    <Card>
      <div className="wc-head">
        <Icon.Layers size={14} />
        <span className="wc-kind">{t('workspace.flow.baseDoc')}</span>
        {e.stageLabel ? <span className="wc-title">{t('workspace.flow.stage', { label: stageLabelOf({ label: e.stageLabel }, t) })}</span> : null}
        <When at={e.at} />
      </div>
      {sources.length ? <p className="wc-text">{sourceLine(sources).text}</p> : e.unread ? <p className="wc-text">{t('workspace.flow.unread', { text: e.unread })}</p> : null}
      {e.summary ? <BriefCheck e={e} now={now} place={place} say={say} /> : null}
      <details className="wc-fold">
        <summary>{t('workspace.flow.summaryOpen')}</summary>
        <Markdown html conversation text={sources.length ? briefBody(e.text) : e.text} names={[]} />
      </details>
    </Card>
  );
}

export function BriefCheck({ e, now, place, say }) {
  const { t } = useT();
  const [fixing, setFixing] = useState(false);
  const [text, setText] = useState('');
  const sources = e.sources || [];
  const waiting = now?.confirm === 'wait' && !!place.remote?.ws?.flowBrief;
  const draftRows = now?.solo && now.draft?.length ? now.draft : null; // 혼자인 채널: 방향 초안 줄을 요약 위에 함께(단추 하나로 저장)
  const diff = now?.diff || [];
  const members = place.me?.id ? [{ userId: place.me.id, name: place.me.name || '' }] : []; // 혼자인 채널의 한 사람(나): 빈 정할 사람 자리는 내 이름
  const answer = async (action) => {
    try {
      const ws = await place.remote.ws.flowBrief(place.roomId, e.id, action, action === 'correct' ? text.trim() : '');
      if (action === 'correct') { setFixing(false); setText(''); }
      haptic('ok');
      if (ws) place.onWs?.(ws);
    } catch (err) { say(err); }
  };
  const group = ([label, rows]) => (
    <div key={label} className="wc-group">
      <div className="wc-label">{label}</div>
      <ul className="wc-list">
        {rows.map((row, i) => (
          <li key={i}>
            <span className="selectable">{row.text}</span>
            {(row.src || []).filter((id) => sourceOf(sources, id)).map((id) => <span key={id} className="wc-src">{sourceName(sourceOf(sources, id))}</span>)}
          </li>
        ))}
      </ul>
    </div>
  );
  const groups = summaryGroups(e.summary);
  const long = groups.reduce((n, [, rows]) => n + rows.length, 0) > 4;
  const first = ([label]) => !long || label === t('flow.brief.open');
  const folded = groups.filter((g) => !first(g));
  return (
    <div className="wc-brief" role="group" aria-label={t('flow.briefUi.checkLabel')}>
      <div className="wc-head"><span className="wc-kind">{t('flow.briefUi.summary')}</span>{e.stageLabel ? <span className="wc-sub">{t('flow.briefUi.stage', { label: stageLabelOf({ label: e.stageLabel }, t) })}</span> : null}</div>
      {diff.length ? (
        <div className="wc-group">
          <div className="wc-label">{t('flow.direction.diffTitle')}</div>
          <ul className="wc-list">{diff.map((d, i) => <li key={i} className="selectable"><b>{d.label ? stageLabelOf({ label: d.label }, t) : t('room.stageGone.stage')}</b> · {t(`flow.direction.${d.field}`)}: {d.says}</li>)}</ul>
        </div>
      ) : null}
      {draftRows ? (
        <ul className="wc-list wc-rows">
          {draftRows.map((row) => (
            <li key={row.stageId}>
              <b>{row.label ? stageLabelOf({ label: row.label }, t) : t('room.stageGone.stage')}</b>
              <p className="selectable"><span className="wc-sub">{t('flow.direction.produce')}</span> {row.produce}</p>
              <p className="selectable"><span className="wc-sub">{t('flow.direction.decider')}</span> {deciderText(row.decider, members, t, true)}</p>
              {row.done ? <p className="selectable"><span className="wc-sub">{t('flow.direction.done')}</span> {row.done}</p> : null}
              <Evidence quotes={row.quotes} sources={sources} />
              {row.certainty === 'guess' ? <p className="hint">{t('flow.direction.guess')}</p> : row.certainty === 'habit' ? <p className="hint">{t('flow.direction.habitOther')}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {e.summary.goal ? <p className="wc-text selectable"><b>{t('flow.briefUi.goal')}</b> {e.summary.goal}</p> : null}
      {groups.filter(first).map(group)}
      {folded.length ? <details className="wc-fold"><summary>{t('flow.briefUi.details')}</summary>{folded.map(group)}</details> : null}
      {e.corrections?.length ? <p className="hint">{t('flow.briefUi.corrections', { list: e.corrections.join(' · ') })}</p> : null}
      {waiting && fixing ? (
        <AutoTextarea value={text} rows={2} maxLength={1000} autoFocus aria-label={t('flow.briefUi.fixLabel')} placeholder={t('flow.briefUi.fixPlaceholder')} onChange={(ev) => setText(ev.target.value)} />
      ) : null}
      {waiting ? (
        <div className="wc-acts">
          {fixing ? <>
            <button type="button" className="btn text sm" onClick={() => setFixing(false)}>{t('common.cancel')}</button>
            <Busy className="btn primary sm" disabled={!text.trim()} onClick={() => answer('correct')}>{t('flow.briefUi.sendFix')}</Busy>
          </> : <button type="button" className="btn sm" onClick={() => setFixing(true)}>{t('flow.briefUi.fix')}</button>}
          {!fixing ? <Busy className="btn primary sm" onClick={() => answer('confirm')}>{draftRows ? t('flow.direction.soloConfirm') : t('flow.briefUi.confirm')}</Busy> : null}
        </div>
      ) : null}
    </div>
  );
}

// 근거 칩(Mac EvidenceChips): 출처 이름(없으면 따온 말 앞부분), 누르면 따온 말과 그 출처 주소(Mac RoomReferenceLink 와 같음: 웹 주소면 눌러 열고, 아니면 글자로)
// quotes: 요약 줄의 따온 말({ src, text }), items: 제안 카드의 근거({ sourceId, quote, checked })
const clip = (text, n) => (text.length > n ? `${text.slice(0, n).trimEnd()}…` : text);
export function SourceLink({ url }) {
  const s = String(url || '');
  if (!/^https?:\/\//i.test(s)) { const text = s.replace(/^tool:/, ''); return text ? <span className="wc-link plain selectable">{text}</span> : null; }
  const view = linkView(s);
  return (
    <button type="button" className="wc-link" onClick={() => { haptic('tap'); window.room.openExternal?.(s); }}>
      {view.label ? <b>{view.label}</b> : null}<span>{view.title}</span><Icon.Out size={12} />
    </button>
  );
}
export function Evidence({ quotes, items = null, sources }) {
  const { t } = useT();
  const [shown, setShown] = useState(-1);
  if (!quotes?.length && !items?.length) return null;
  const ev = items ? { items, sources: sources || [] } : quoteEvidence(quotes, sources || []);
  const known = ev.items.filter((x) => x.quote || sourceOf(ev.sources, x.sourceId));
  if (!known.length) return null;
  const pick = known[shown];
  const pickSource = pick ? sourceOf(ev.sources, pick.sourceId) : null;
  return (
    <div className="wc-evidence">
      <div className="wc-chips">
        {known.map((x, i) => {
          const src = sourceOf(ev.sources, x.sourceId);
          const label = `${src ? sourceName(src) : `“${clip(x.quote, 14)}”`}${x.checked === false ? t('flow.briefUi.unchecked') : ''}`;
          return x.quote
            ? <button key={i} type="button" className="wc-cite" aria-expanded={shown === i} onClick={() => { haptic('tap'); setShown(shown === i ? -1 : i); }}>{label}</button>
            : <span key={i} className="wc-cite">{label}</span>;
        })}
      </div>
      {pick ? <blockquote className="wc-quote selectable">{pick.quote}</blockquote> : null}
      {pickSource?.url ? <SourceLink url={pickSource.url} /> : null}
    </div>
  );
}

// ---------- 질문에 대한 답(Mac AnswerEntry): 확인 대기면 고쳐서 공유하거나 버리고, 질문이 바뀌었으면 다시 조사
const EDIT_WAIT_MS = 600; // 고치다 잠깐 멈추면 Mac 에 담아요(글자마다 보내지 않게)
function AnswerCard({ e, place, say }) {
  const { t } = useT();
  const src = useEntrySrc(e);
  const [draft, setDraft] = useState(null); // 폰에서 고친 글 { share, sources }(보내기 전까지)
  const [asking, setAsking] = useState(false);
  const saving = useRef({}); // 칸마다 { timer, value }: 아직 Mac 에 담지 않은 고친 글
  const queue = useRef(Promise.resolve()); // Mac 에 담는 차례: 앞 요청이 준 새 표(base)로 다음 요청을 보내요
  const base = useRef(e.base || ''); // 고치기 시작한 글의 표(Mac 이 그사이 고쳤으면 changed)
  if (draft === null && !Object.keys(saving.current).length) base.current = e.base || ''; // 고치지 않는 동안은 지금 줄의 표
  const text = draft?.share ?? e.draft?.share ?? e.share ?? ''; // Mac 에서 고치던 글(draft)이 있으면 그것부터
  const sources = draft?.sources ?? e.draft?.sources ?? e.sources ?? '';
  // 줄인 줄이면(옛 Mac 등) 온전한 줄을 받기 전에는 고치거나 올리지 않아요(잘린 글을 올리지 않게)
  const cut = e.status === 'pending' && !!e.cut;
  useEffect(() => { if (cut && src?.whole) src.whole().catch(() => {}); }, [cut, src]);
  // 그사이 Mac·다른 폰이 고쳤음: 이 폰에서 고친 글은 버리고 Mac 이 보낸 새 줄로
  const changed = (err) => { if (err?.code !== 'changed') return false; drop(); setDraft(null); say(err); return true; };
  const send = (field, value) => {
    if (!place.remote?.room?.answerEdit) return queue.current;
    queue.current = queue.current.then(async () => { const r = await place.remote.room.answerEdit(place.roomId, e.id, field, value, base.current); if (r?.base) base.current = r.base; })
      .catch((err) => { changed(err); }); // 옛 Mac·빠진 연결이면 이 폰의 글만 남아요
    return queue.current;
  };
  const flush = () => { for (const [field, w] of Object.entries(saving.current)) { clearTimeout(w.timer); send(field, w.value); } saving.current = {}; };
  const drop = () => { for (const w of Object.values(saving.current)) clearTimeout(w.timer); saving.current = {}; };
  const edit = (field, value) => {
    setDraft({ share: text, sources, [field]: value });
    if (!place.remote?.room?.answerEdit) return;
    clearTimeout(saving.current[field]?.timer);
    saving.current[field] = { value, timer: setTimeout(() => { delete saving.current[field]; send(field, value); }, EDIT_WAIT_MS) };
  };
  const leave = useRef(flush);
  leave.current = flush;
  useEffect(() => () => leave.current(), []); // 화면을 떠나도 고치던 글은 Mac 에 담아요
  const edited = text !== (e.share ?? '') || sources !== (e.sources ?? '');
  const pending = e.status === 'pending';
  const stale = e.status === 'stale';
  const can = !!place.remote?.room?.answerReview;
  const review = async (action) => {
    const mine = draft !== null;
    drop();
    await queue.current; // 담는 중인 글이 있으면 끝난 뒤의 표로
    try {
      await place.remote.room.answerReview(place.roomId, e.id, action, { ...(action === 'share' ? { share: text.trim(), sources: sources.trim(), edited: mine } : {}), ...(action !== 'retry' && base.current ? { base: base.current } : {}) });
      haptic('ok');
      setDraft(null);
    } catch (err) { if (!changed(err)) say(err); }
  };
  const chip = pending ? <Tag tone="accent">{t('workspace.ans.pending')}</Tag> : stale ? <Tag tone="warn">{t('workspace.ans.stale')}</Tag>
    : e.status === 'question_deleted' ? <Tag>{t('workspace.ans.deleted')}</Tag> : e.status === 'shared' ? <Tag tone="ok">{sharedChip(place.dm, t)}</Tag>
      : e.status === 'discarded' ? <Tag>{t('workspace.ans.discarded')}</Tag> : e.status === 'superseded' ? <Tag>{t('workspace.ans.superseded')}</Tag> : null;
  return (
    <Card className={e.status || ''}>
      <div className="wc-head"><span className="wc-kind">{t('workspace.ans.kind')}</span>{chip}<When at={e.at} /></div>
      <div className="wc-title selectable">{e.title}</div>
      {stale ? (
        <>
          <p className="wc-text warn">{sentenceLines(e.reason || t('workspace.ans.staleReason'))}</p>
          {e.questionText || e.currentQuestionText ? (
            <details className="wc-fold">
              <summary>{t('workspace.ans.compare')}</summary>
              {e.questionText ? <p className="selectable"><b>{t('workspace.ans.then')}</b><br />{e.questionText}</p> : null}
              {e.currentQuestionText ? <p className="selectable"><b>{t('workspace.ans.now')}</b><br />{e.currentQuestionText}</p> : null}
            </details>
          ) : null}
          {can ? <div className="wc-acts"><RetryButton className="btn primary sm" onClick={() => review('retry')}>{t('workspace.ans.retry')}</RetryButton></div> : null}
        </>
      ) : pending && can ? (
        <>
          {e.reason ? <p className="wc-text warn">{sentenceLines(e.reason)}</p> : null}
          {cut ? <p className="ai-cut">{src?.whole ? <WholeLink load={src.whole} /> : t('mobile.aiParts.longCut')}</p> : null}
          <AutoTextarea value={text} rows={3} maxLength={20000} disabled={cut} aria-label={t('workspace.ans.shareAria', { share: shareLabel(place.dm, t) })} onChange={(ev) => edit('share', ev.target.value)} />
          {e.relayBy === 'bot' && e.original?.trim() ? (
            <details className="wc-fold"><summary>{t('chat.msg.relayOriginal')}</summary><p className="selectable">{e.original}</p></details>
          ) : null}
          <label className="wc-label wc-sources">
            <span>{t('workspace.ans.sourcesLabel')}</span>
            <input value={sources} maxLength={2000} disabled={cut} onChange={(ev) => edit('sources', ev.target.value)} />
          </label>
          <div className="wc-acts">
            <Busy className="btn text sm" disabled={cut} onClick={() => (edited ? setAsking(true) : review('discard'))}>{t('workspace.ans.discard')}</Busy>
            <Busy className="btn primary sm" disabled={cut || !text.trim()} onClick={() => review('share')}>{shareLabel(place.dm, t)}</Busy>
          </div>
          <ConfirmSheet open={asking} onClose={() => setAsking(false)} title={t('workspace.ans.discardAsk')} danger confirm={t('workspace.ans.discard')} onConfirm={async () => { setAsking(false); await review('discard'); }} />
        </>
      ) : <Markdown html conversation text={e.share} names={[]} />}
      {!pending && !stale && e.reason ? <p className="hint">{sentenceLines(e.reason)}</p> : null}
      {!pending && !stale && e.sources ? <Sources text={e.sources} /> : null}
      <PartsFold e={e} />
      <ContextFold e={e} />
      <Memo text={e.memo} label={t('workspace.ans.memo')} />
    </Card>
  );
}

// ---------- 옛 "내 AI에게 맡기기" 기록 카드(Mac AiTaskCard): 맡긴 메시지·내 지시·결과·참고한 대화, [그만두기]·[작업 공간에서 이어 하기]
const TASK_TONE = { running: 'accent', pending: 'accent', done: 'ok', sent: 'ok', failed: 'warn', stopped: 'warn' };
const TASK_KEYS = ['queued', 'running', 'pending', 'done', 'sent', 'discarded', 'failed', 'stopped'];
function TaskCard({ e, place, working, toast }) {
  const { t } = useT();
  const r = e.result || {};
  const o = e.origin || {};
  const live = ['queued', 'running'].includes(e.status);
  // 기록에는 하는 중인데 도는 일이 없으면(앱을 껐다 켬 등) 멈춘 것으로(막 맡긴 때는 잠시 기다려요, Mac 과 같음)
  const fresh = live && Date.now() - Date.parse(e.since || e.at || 0) < 15e3;
  const stale = live && !working && !fresh;
  const status = stale ? 'stopped' : e.status;
  const split = splitTaskBody(e);
  const read = readLine(e);
  const files = e.files || [];
  const notes = e.notes || [];
  const act = e.dest !== 'decision' && split.activity?.kind && split.activity.key ? split.activity : null;
  const [choose, setChoose] = useState(false); // 옮기지 않은 옛 기록이 있어 이어 갈지 정할 때
  const picked = useRef(undefined); // 고른 폴더: 옛 대화 고르기로 멈춰도 같은 폴더로 이어 보내요(넘기기 카드와 같음)
  const pick = useFolderPick(place.remote, place.dm);
  const view = useFileView(toast);
  const ws = place.remote?.ws;
  const fail = (err) => { haptic('bad'); toast?.(handoffErrorText(err, t) || errorText(err), 'bad'); };
  const cancel = () => ws.taskCancel(place.roomId, e.id);
  // [작업 공간에서 이어 하기]: 폴더가 없으면 고르고(Mac 에서 쓴 폴더), 옛 대화가 있으면 이어 갈지 고른 뒤 같은 요청을 다시 보내요
  const carry = async (c = null, folder = picked.current) => {
    let r;
    try { r = await ws.taskCarry(place.roomId, e.id, { carry: c, folder }); } catch (err) {
      if (err?.code === 'ws_choose') { setChoose(true); return; }
      if (err?.code !== 'no_folder' || folder !== undefined) throw err;
      const p = await pick.ask();
      if (!p) return;
      if (p.none) { toast?.(pickNoneText(p, handoffText(t).phoneFolder, t), 'bad'); return; }
      picked.current = p.folder;
      return carry(c, p.folder);
    }
    setChoose(false);
    if (r?.workspace) place.onWs?.(r.workspace);
    if (!r?.started) toast?.(handoffText(t).cancelled, 'note'); // 내 Mac 의 확인 카드에서 취소함
  };
  const openFile = (f, i) => view.open((progress, signal) => place.remote.ai.sentFile({ roomId: place.roomId, entryId: e.id, i }, progress, signal), f.name, f.size ?? null);
  const go = (id, threadId = null) => (id && place.onView ? () => place.onView(id, threadId) : undefined);
  const src = useEntrySrc(e);
  // 줄인 결과(cut)는 온전한 줄을 받아 복사해요(Mac 의 [복사]와 같은 글)
  const copy = async () => {
    let body = split.body;
    if (e.cut && place.remote?.turn?.entry) {
      try { body = splitTaskBody(await place.remote.turn.entry({ kind: 'room', roomId: place.roomId }, e.id) || e).body || body; } catch (err) { toast?.(errorText(err), 'bad'); return; }
    }
    const ok = await copyText(body);
    toast?.(ok ? t('ai.task.copied') : t('ai.task.copyFailed'), ok ? '' : 'bad');
  };
  return (
    <Card className={`wc-task ${status}`}>
      <div className="wc-head">
        <b className="wc-title">{e.title || taskTitle(e, place.dm)}</b>
        {TASK_KEYS.includes(status) ? <Tag tone={TASK_TONE[status]}>{t(`ai.task.status.${status}`)}</Tag> : null}
        {e.carried ? <Tag tone="ok">{handoffText(t).carriedChip}</Tag> : null}
        <When at={e.at} />
      </div>
      <button type="button" className="wc-origin" disabled={!go(o.threadId || o.id)} onClick={o.composer ? go(o.threadId || o.id, o.threadId) : go(o.id, o.threadId)}>
        <b>{originLabel(o, place.dm)}</b><span className="wc-origin-text">{o.composer ? t('ai.task.fromComposer') : o.text}</span><Icon.Right size={12} />
      </button>
      {notes.length || files.length ? (
        <p className="wc-sub selectable">
          {notes.length ? <>{t('ai.task.note')} {notes[0]}{notes.slice(1).map((n, i) => <span key={i}> · {t('ai.task.again')} {n}</span>)}</> : null}
          {files.length ? <span>{notes.length ? ' · ' : ''}{t('ai.task.attach')} {num(files.length)}</span> : null}
        </p>
      ) : <p className="wc-sub">{t('ai.task.noteNone')}</p>}
      {e.reason ? <p className={`wc-text${['failed', 'stopped'].includes(status) ? ' warn' : ''}`}>{sentenceLines(e.reason)}</p> : null}
      {live && !stale ? (
        <div className="wc-wait" role="status">
          <Spinner small /><span>{e.status === 'queued' ? t('ai.task.queued') : t('ai.task.running')}</span>
          {ws?.taskCancel ? <Busy className="btn text sm" onError={fail} onClick={cancel}>{t('ai.ask.giveUp')}</Busy> : null}
        </div>
      ) : null}
      {e.result && !live ? (
        <>
          {e.dest === 'decision' ? (
            <div className="wc-group">
              {r.outcome ? <div><span className="wc-label">{t('ai.task.suggestion')}</span> <Tag tone={OUTCOME_TONE[r.outcome]}>{outcomeLabel(o.decisionKind || 'tech', e.edited?.outcome || r.outcome)}</Tag></div> : null}
              {(e.edited?.decisionNote ?? r.decisionNote) ? <p className="selectable">{e.edited?.decisionNote ?? r.decisionNote}</p> : null}
              {r.basis ? <p className="hint">{t('ai.task.basis')} {r.basis}</p> : null}
            </div>
          ) : split.body ? <Markdown html conversation text={split.body} names={[]} /> : null}
          {e.cut ? <p className="ai-cut">{e.more && src?.whole ? <WholeLink load={src.whole} /> : t('mobile.aiParts.longCut')}</p> : null}
          {act ? <ActivityPreview key={act.key} proposal={act} sourceId={taskActivitySource(act)} revision={0} post={null} meId={place.me?.id ?? null} roomId={place.roomId} /> : null}
          {files.length ? (
            <div className="wc-group">
              <div className="wc-label">{t('ai.task.myFiles')}</div>
              {files.map((f, i) => (place.remote?.ai?.sentFile
                ? <button key={f.ref} type="button" className="wc-file" onClick={() => openFile(f, i)}><Icon.Doc size={14} /><span className="wc-file-name">{f.name}</span>{f.size != null ? <span className="wc-sub">{fileSize(f.size)}</span> : null}</button>
                : <p key={f.ref} className="wc-file"><Icon.Doc size={14} /><span className="wc-file-name">{f.name}</span>{f.size != null ? <span className="wc-sub">{fileSize(f.size)}</span> : null}</p>))}
            </div>
          ) : null}
          {(r.refs?.length || read) ? (
            <div className="wc-group">
              <div className="wc-label">{t('ai.task.refs')}{read ? <span> · {read}</span> : null}</div>
              {(r.refs || []).map((ref, i, all) => (
                <button key={ref.id} type="button" className="wc-ref" disabled={!place.onView} onClick={go(ref.id, ref.threadId)}>
                  <span className="wc-ref-text">{ref.snippet}</span>
                  <span className="wc-sub">{all[i - 1]?.authorName === ref.authorName && all[i - 1]?.authorIsAi === ref.authorIsAi ? '' : `${authorLabelIn(ref, null, t)} · `}{refWhen(ref.createdAt)}</span>
                  <Icon.Right size={12} />
                </button>
              ))}
            </div>
          ) : null}
          {r.examined?.length ? <p className="hint selectable">{t('ai.task.examined')} {r.examined.join(' · ')}</p> : null}
          <Memo text={r.memo} label={t('ai.task.memo')} />
        </>
      ) : null}
      <PartsFold e={e} />
      {(!live || stale) && (split.body || (e.dest === 'decision' && e.status === 'pending' && place.onView) || (!e.carried && ws?.taskCarry)) ? (
        <div className="wc-acts">
          {split.body ? <button type="button" className="btn text sm" onClick={copy}>{t('ai.task.copy')}</button> : null}
          {e.dest === 'decision' && e.status === 'pending' && place.onView ? <button type="button" className="btn sm" onClick={go(o.id, o.threadId)}>{t('ai.task.judge')}</button> : null}
          {/* 이미 넘긴 항목은 위 칩만 보이고 다시 넘기지 않아요(Mac 도 carried 면 거절) */}
          {!e.carried && ws?.taskCarry ? <Busy className="btn sm primary" onError={fail} onClick={() => carry()}>{handoffText(t).carryButton}</Busy> : null}
        </div>
      ) : null}
      {pick.sheet}
      {view.shown}
      <Sheet open={choose && !e.carried} onClose={() => setChoose(false)} title={t('bots.handoff.chooseTitle')}>
        <p className="sheet-note">{wsText(t).carryHelp}</p>
        <div className="sheet-actions stack">
          {openButtons({ carry: true }, t).map((b) => <Busy key={b.label} className={`btn lg${b.primary ? ' primary' : ''}`} onError={fail} onClick={() => carry(b.carry)}>{b.label}</Busy>)}
        </div>
      </Sheet>
      {e.status === 'sent' && e.sent?.messageId && place.onView ? (
        <div className="wc-acts">
          {e.sent.messageId !== e.sent.activityId ? <button type="button" className="link-btn" onClick={go(e.sent.messageId, e.sent.threadId)}>{e.dest === 'decision' ? t('ai.task.viewJudge') : t('ai.task.viewSent')}<Icon.Right size={12} /></button> : null}
          {e.sent.activityId ? <button type="button" className="link-btn" onClick={go(e.sent.activityId)}>{t('ai.task.viewPosted', { name: activityName(e.sent.activityKind) })}<Icon.Right size={12} /></button> : null}
        </div>
      ) : null}
    </Card>
  );
}
