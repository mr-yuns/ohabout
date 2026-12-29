// Mac AI의 승인 요청을 앱 어디서든 받는 아래 시트(docs/remote-ai.md 5절 승인 모양).
//   · 무엇을 실행·수정하는지 명령·바뀌는 내용 전문(길면 접어 두고 "전체 보기"), 한 번 허용·거절, 계획 승인(승인한 뒤 방식), 되묻는 질문 답하기
//   · canRespond 가 false 면 "Mac에서 답해 주세요"와 까닭만(답 단추 없음)
//   · 한쪽에서 먼저 답하거나 시간이 지나면 approval_closed 로 닫힘. 시트를 닫아 두면 위쪽 알림 줄(배지)과 활동 탭 숫자로 남음
//   · "계속 허용"·"다시 묻지 않기"는 권한을 넓히는 설정이라 폰에서는 고르지 않습니다(Mac에서만).
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { aiLabelOf } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import AskBody, { AgentSaid, AgentWhy, AskView, SaidText } from '@app/components/AskBody.jsx';
import { saidLabel } from '@app/lib/serviceBots.js';
import AskQuestion from '@app/components/AskQuestion.jsx';
import { approvalView, isDangerous, nothingToShow } from '@app/lib/approvalView.js';
import { PressGuard, usePressGate, usePressGuard } from '@app/lib/pressGuard.js';
import { showInCard, useKeyboardHold } from './keyboard.js';
import { layoutOf, reflowed, toldOf } from '@app/lib/readToEnd.js';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';

import { remainLabel, remainSoon, foreignChoices, planChoicesShown } from '@app/lib/aiParts.js';
import { oneBlock, showUnseen } from '@core/askParts.mjs';
import { flowStartText, foreignRoomLabel } from '@core/flowStart.mjs';
import { handoffText } from '@core/botHandoff.mjs';
import { agoText } from '@app/lib/format.js';
import { askFrom, askMark, seeAsks } from './kbRoom.js';
import { isTextField } from './focusZoom.js';
import { AutoTextarea, Busy, Empty, Header, Icon, Sheet, SheetFooter, SlideGroup, composerMax, haptic, usePull } from './parts.jsx';
import { aiName, approveLabel, approvalQuestion, approvalSummary, approvalCardSummary, approvalPlace, approvalRoomName, approvalWhere, approvalPreview, directAllow, choiceAnswer, folderShown, isLong, macOnlyText, toolName, waitingTotal } from './aiState.js';
import { ApprovalQueue } from './aiFeed.js';
import { useAskDraft } from './askDraft.js';
import { Fence } from './Fence.jsx';

/** 승인 시트의 '플랫폼' 칸: 아이콘 + 이름(플랫폼은 어디서나 아이콘과 함께, Mac 승인 창과 같음) */
const PlatValue = ({ id, label }) => (id ? <span className="plat-inline"><PlatformIcon id={id} label={label} size={14} />{label}</span> : label);

const REFINE_WAIT_MS = 15e3; // 그 대화를 읽어 올 동안. 이보다 늦으면 카드만 보여요
export const ApprovalContext = createContext({ list: [], open: () => {} });

/**
 * 승인 대기 목록(aiFeed.js 의 ApprovalQueue). 새 요청이 와도 시트를 저절로 열지 않아요(글을 쓰던 손가락이 승인을 누르지 않게): 보던 작업이면 입력칸 위 카드, 다른 화면이면 머리 아래 띠로 알려요. Mac이 다시 켜지거나 앱이 앞에 오면 Mac의 대기 목록을 다시 받습니다.
 * remote: 다른 Mac 에 있는 작업을 보는 화면이면 그 작업의 것(HomeAi.jsx SoloChat). 승인 띠는 고른 Mac 의 것만 보여서, 이 목록은 띠가 본 승인(kbRoom.js askFrom)을 건드리지 않아요
 * @returns {{ list: object[], current: object|null, open(id), close(), respond(a, answer) }}
 */
export function useApprovals({ room, remote = room.remote, toast, enabled }) {
  const queue = useMemo(() => new ApprovalQueue({ remote, room, toast, onNew: () => haptic('press'), onMac: remote === room.remote ? askFrom : undefined }), [room, remote, toast]);
  const [state, setState] = useState(queue.state);
  useEffect(() => {
    if (!enabled) return undefined;
    const off = queue.subscribe(setState);
    queue.start();
    return () => { off(); queue.stop(); setState(queue.state); };
  }, [enabled, queue]);
  const current = state.list.find((x) => x.id === state.openId) || null;
  // 열려 있는 대화들의 [더 다듬기] 자리: 그 요청의 대화가 화면에 있으면 입력칸으로 가고 true
  const refiners = useRef(new Set());
  const onRefine = useCallback((fn) => { refiners.current.add(fn); return () => refiners.current.delete(fn); }, []);
  // 그 대화가 화면에 없으면 열어 두고(goTo, MobileApp.jsx: 열었으면 true), 그 입력칸이 준비되면 스스로 가져가 이어요(refineNext, AiParts.jsx)
  const goTo = useRef(null);
  const refineNext = useRef(null);
  const refine = useCallback((id) => {
    if ([...refiners.current].some((fn) => fn(id))) return true;
    if (!goTo.current?.(id)) return false;
    refineNext.current = { id, until: Date.now() + REFINE_WAIT_MS };
    return true;
  }, []);
  return { onRefine, refine, goTo, refineNext, list: state.list, current, refresh: queue.refresh, reload: () => queue.refresh(true), open: queue.open, close: queue.close, respond: queue.respond };
}

// 남은 시간 글자(1분 아래면 .soon). 에이전트 탭의 승인 대기 띠도 같이 씁니다.
export function Remain({ expiresAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return undefined;
    const t = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000); // 앱이 뒤에 있으면 건너뜀
    return () => clearInterval(t);
  }, [expiresAt]);
  const left = remainLabel(expiresAt, now);
  return left ? <span className={`ap-left${remainSoon(expiresAt, now) ? ' soon' : ''}`}>{left}</span> : null;
}

// 남은 시간 막대: 옛 Mac(요청이 10분, 봇 승인 카드는 30분 뒤 끝나던 판)이 expiresAt 을 보낼 때만 보여요. 1분 아래면 경고 색.
// 지금 Mac 은 기한이 없어 expiresAt 을 싣지 않으므로(app/electron/main.mjs askApproval) 막대·남은 시간이 보이지 않아요.
const APPROVAL_MS = 10 * 60e3;
const BOT_APPROVAL_MS = 30 * 60e3;
export function RemainBar({ expiresAt, long = false }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return undefined;
    const t = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000); // 앱이 뒤에 있으면 건너뜀
    return () => clearInterval(t);
  }, [expiresAt]);
  const left = remainLabel(expiresAt, now);
  if (!left) return null;
  const ratio = Math.max(0, Math.min(1, (expiresAt - now) / (long ? BOT_APPROVAL_MS : APPROVAL_MS)));
  return (
    <div className={`ap-remain${remainSoon(expiresAt, now) ? ' soon' : ''}`}>
      <span className="ap-remain-track" aria-hidden="true"><span style={{ width: `${(ratio * 100).toFixed(1)}%` }} /></span>
      <span className="ap-remain-text">{left}</span>
    </div>
  );
}

function Facts({ a, more = [] }) {
  const { t } = useT();
  return (
    <dl className="ap-facts">
      <div><dt>{t('chat.approval.platform')}</dt><dd><PlatValue id={a.ai} label={aiName(a.ai)} /></dd></div>
      {a.tool && a.kind !== 'plan' && a.kind !== 'choice' ? <div><dt>{t('chat.approval.action')}</dt><dd>{a.kind === 'form' && a.server ? t('desktop.notify.formTool', { server: a.server }) : toolName(a.tool)}</dd></div> : null}
      {a.server ? <div><dt>{t('chat.approval.mcp')}</dt><dd className="mono-text">{a.server}</dd></div> : null}
      {a.cwd ? <div><dt>{t('mobile.approvals.folder')}</dt><FolderPath cwd={a.cwd} /></div> : null}
      {more.map(([k, x], i) => <div key={`${k}:${i}`}><dt>{k}</dt><dd className="selectable">{x}</dd></div>)}
    </dl>
  );
}

// 폴더 경로: 길면 끝의 두 폴더만 보이다가 누르면 전체를 펼칩니다(folderShown).
function FolderPath({ cwd }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { full, short } = folderShown(cwd);
  if (!short) return <dd className="mono-text">{full}</dd>;
  return (
    <dd className="mono-text">
      <button type="button" className="ap-path" aria-expanded={open} aria-label={t(open ? 'mobile.approvals.pathAria' : 'mobile.approvals.pathAriaFull', { path: full })} onClick={() => { haptic('select'); setOpen(!open); }}>{open ? full : short}</button>
    </dd>
  );
}

// 내용 끝까지 봤는지(시트): 굴러가는 칸의 바닥이 내용 끝에 닿으면 seen. 한 화면에 다 보이면 바로 seen. below: 아래에 남은 줄 수
const LINE_PX = 20;
/** 지금 굴러가는 칸. 큰 글씨의 낮은 화면(permit.css 의 text-tight)에서는 제목까지 시트째 굴러가고 단추 줄이 아래에 붙어요 */
const scrollerOf = (items) => { const sheet = items?.closest('.sheet'); return sheet && /auto|scroll/.test(getComputedStyle(sheet).overflowY || '') ? sheet : items; };
function useReadToEnd(id, on) {
  // 시트 안쪽은 한 박자 늦게 그려질 수 있어, 끝 표시가 실제로 생긴 뒤에 재요. 그 전에는 못 본 것으로 둬요
  const [mark, end] = useState(null);
  // 어느 요청을 잰 값인지 함께 둬요: 앞 요청에서 끝까지 본 것이 다음 요청의 첫 그림에 남아 승인이 잠깐 켜지지 않게
  const [state, setState] = useState({ id: null, seen: false, below: 0 });
  useEffect(() => {
    const box = on ? mark?.closest('.sheet-items') : null;
    if (!box) { setState((cur) => (cur.id === null ? cur : { id: null, seen: false, below: 0 })); return undefined; }
    // 단추 줄은 시트보다 늦게 그려져 처음 잰 높이가 더 넉넉할 수 있어요. 그래서 '다 봤다'를 굳히는 것은 직접 끝까지 내렸을 때뿐이고, 그 전에는 잴 때마다 다시 정해요
    let reached = false;
    let layout = null;
    let inside = null;
    const sheet = box.closest('.sheet');
    // 시트가 뜬 채 다른 요청으로 바뀌면 앞 요청을 내려 둔 자리가 남아, 새 요청의 위쪽을 못 본 채 끝에 닿은 것이 돼요: 처음부터
    for (const x of [box, sheet]) if (x) x.scrollTop = 0;
    const measure = (e) => {
      // 폭·글자 크기·굴러가는 칸이 바뀌면(폰 돌리기·큰 글씨) 내려 둔 자리가 다른 줄이 돼요: 끝까지 내리지 않았으면 맨 위부터
      const now = layoutOf(box, mark.parentNode, mark);
      const scroller = scrollerOf(box);
      if (!reached && (reflowed(layout, now) || (inside && inside !== scroller))) for (const x of [box, sheet]) if (x) x.scrollTop = 0;
      layout = now;
      inside = scroller;
      const whole = scroller !== box && sheet.querySelector('.sheet-footer');
      const left = mark.getBoundingClientRect().top - (whole ? whole.getBoundingClientRect().top : box.getBoundingClientRect().bottom);
      const below = left > 4 ? Math.max(1, Math.ceil(left / LINE_PX)) : 0;
      if (e?.type === 'scroll' && below === 0) reached = true;
      setState((cur) => { const seen = reached || (below === 0 && box.clientHeight > 0); return id === cur.id && seen === cur.seen && below === cur.below ? cur : { id, seen, below }; });
    };
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => measure()));
    for (const x of [box, sheet]) x?.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(box);
    if (sheet) ro?.observe(sheet);
    if (mark.parentElement) ro?.observe(mark.parentElement);
    return () => { cancelAnimationFrame(frame); for (const x of [box, sheet]) x?.removeEventListener('scroll', measure); ro?.disconnect(); };
  }, [id, on, mark]);
  const mine = state.id === id;
  const page = () => { const box = scrollerOf(mark?.closest('.sheet-items')); box?.scrollBy({ top: Math.max(120, box.clientHeight - 48), behavior: scrollBehavior() }); };
  return { end, seen: !on || (mine && state.seen), below: on && mine ? state.below : 0, page };
}
const FULL = { full: true };
const CARD_VIEW_LINES = 4;
/** 카드의 내용 칸이 낮은 화면에서 줄어 아래가 가려졌는지(접힌 칸이 없어도 다 보인 것이 아니에요) */
function useClipped(ref, dep) {
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 4);
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    for (const c of el.children) ro?.observe(c);
    return () => ro?.disconnect();
  }, [ref, dep]);
  return clipped;
}

/** 서비스 봇의 확인: 앱이 붙인 까닭, 부른 사람이 쓴 글, 에이전트가 적은 까닭을 나눠 보여요(Mac 승인 창과 같은 차례). 나눠 오지 않은 옛 Mac 의 것은 이어 붙인 글 그대로 */
function SvcWhy({ a, view }) {
  const split = a.why !== undefined || a.agentReason !== undefined;
  const app = split ? a.why : a.reason;
  return (
    <>
      {oneBlock(app) ? <p className="pm-why">{showUnseen(app)}</p> : null}
      {a.said?.text ? <div className="pm-by"><b className="pm-said">{saidLabel(a.said)}</b><AskView.Provider value={view}><SaidText text={a.said.text} /></AskView.Provider></div> : null}
      {split ? <AgentWhy text={oneBlock(a.agentReason)} /> : null}
    </>
  );
}

/** 승인 요청의 내용: Mac 승인 카드와 같은 차례(위험 안내 → 에이전트가 적은 까닭 → 명령·비교·값). facts: 폴더·도구 이름은 "자세히" 안에 */
function AskContent({ a, facts = false, view = FULL, end = null }) {
  const { t } = useT();
  const [more, setMore] = useState(false);
  const v = useMemo(() => approvalView(a), [a]);
  const danger = isDangerous(a, v);
  const asked = a.context?.kind === 'question';
  return (
    <>
      {danger ? <p className="pm-warn">{t(v.risky ? 'ai.permit.danger' : 'ai.permit.dangerRemove')}</p> : null}
      {v.why ? <p className="pm-why">{v.why}</p> : null}
      <AgentSaid text={v.said} />
      {a.svcBot ? <AskView.Provider value={view}><SvcWhy a={a} view={view} /></AskView.Provider> : null}
      {asked ? <p className="pm-warn">{a.context.asker ? t('mobile.approvals.askedBy', { asker: a.context.asker }) : t('flow.context.questionWarn')}</p> : null}
      {a.outside ? <p className="pm-warn">{t(a.scope?.kind === 'solo' ? 'mobile.approvals.outsideTask' : 'mobile.approvals.outsideRef')}</p> : null}
      <AskView.Provider value={view}><AskBody v={v} /></AskView.Provider>
      {v.blank ? <p className="pm-warn">{t('ai.permit.onlyDenyBlank', { ai: aiName(a.ai) })}</p> : null}
      {end ? <i ref={end} className="ap-end" aria-hidden="true" /> : null}
      {facts ? <button type="button" className="pm-more" aria-expanded={more} onClick={() => { haptic('select'); setMore(!more); }}>{t('ai.permit.more')}<Icon.Chevron open={more} size={12} /></button> : null}
      {facts && more ? <div className="pm-detail"><Facts a={a} more={v.about} /><p className="ap-note">{t('mobile.approvals.noteMac')}</p>{v.raw ? <pre className="pm-raw selectable">{v.raw}</pre> : null}</div> : null}
    </>
  );
}
const askDanger = (a) => a?.kind === 'tool' && a.canRespond && isDangerous(a);

function Warnings({ a }) {
  const { t } = useT();
  const asked = a.context?.kind === 'question';
  return (
    <>
      {a.reason ? <p className="ap-reason">{a.reason}</p> : null}
      {asked ? <p className="ap-reason warn">{a.context.asker ? t('mobile.approvals.askedBy', { asker: a.context.asker }) : t('flow.context.questionWarn')}</p> : null}
      {a.outside ? <p className="ap-reason warn">{t(a.scope?.kind === 'solo' ? 'mobile.approvals.outsideTask' : 'mobile.approvals.outsideRef')}</p> : null}
    </>
  );
}

// 질문은 한 번에 하나(1/3): 하나만 고르는 질문은 고르면 다음으로, 마지막은 [답 보내기]를 눌러야 보내요(Mac ChoiceDialog.jsx 와 같음).
const STEP_MS = 220;
const oneLine = (text) => text.replace(/\s*[\r\n]\s*/g, ' ');
/** 질문의 직접 입력: 채팅 입력칸처럼 글에 따라 늘어나요. 키보드의 "완료"는 키보드를 내려요(답은 [답 보내기]로 보내요). 답은 한 줄이라 붙여 넣은 글의 줄바꿈은 빈칸으로(Mac 의 한 줄 칸처럼. 여러 답을 줄로 나눠 적는 곳에서 다음 답으로 읽히지 않게) */
function OwnAnswer(props) {
  const field = useRef(null);
  const tall = useRef(0);
  const composing = useRef(false); // 한글을 조합하는 중에는 값을 건드리지 않아요: 끝난 뒤에 한 줄로
  useEffect(() => { // 줄이 늘면 쓰는 줄이 카드 아래 단추 줄 뒤로 들어가지 않게 다시 보여요
    const el = field.current, now = el.offsetHeight;
    if (now > tall.current && tall.current && el === document.activeElement) showInCard(el, el.selectionEnd === el.value.length);
    tall.current = now;
  }, [props.value]);
  const done = (e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); e.currentTarget.blur(); } };
  const change = (e) => {
    const el = e.target;
    if (!composing.current && el.value.includes('\n')) {
      const at = oneLine(el.value.slice(0, el.selectionStart)).length;
      el.value = oneLine(el.value);
      el.setSelectionRange(at, at);
    }
    props.onChange(e);
  };
  // 여러 줄을 붙여 넣은 뒤 값을 고치면 되돌리기 기록과 어긋나 글이 겹쳐요: 한 줄로 만들어 손으로 친 것처럼 넣어요(고른 글은 바뀌어요)
  const paste = (e) => {
    const el = e.target, text = e.clipboardData?.getData('text/plain') || '', { selectionStart: from, selectionEnd: to } = el;
    if (composing.current || !/[\r\n]/.test(text)) return;
    el.setSelectionRange(0, 0); el.setSelectionRange(from, to); // 커서를 다시 잡아야 앞에 친 글과 따로 되돌려져요
    if (document.execCommand('insertText', false, oneLine(text))) e.preventDefault();
  };
  const composed = (e) => { composing.current = false; if (e.target.value.includes('\n')) change(e); };
  return <AutoTextarea {...props} ref={field} rows={1} max={composerMax} enterKeyHint="done" onChange={change} onPaste={paste} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={composed} onKeyDown={done} />;
}
function Choices({ a, onAnswer, setError, bare = false }) {
  const { t } = useT();
  const [{ picked, typed, step }, put] = useAskDraft(a);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const qs = a.questions || [];
  const at = Math.min(step, Math.max(0, qs.length - 1));
  const q = qs[at];
  if (!q) return null;
  const last = at === qs.length - 1;
  const has = (x) => !!(String(typed[x.id] || '').trim() || (picked[x.id] || []).length);
  const answer = choiceAnswer(qs, picked, typed);
  const go = (n) => { clearTimeout(timer.current); put(() => ({ step: n })); };
  const pick = (label) => {
    haptic('select');
    put((cur) => { const had = cur.picked[q.id] || []; return { typed: { ...cur.typed, [q.id]: '' }, picked: { ...cur.picked, [q.id]: q.multi ? (had.includes(label) ? had.filter((x) => x !== label) : [...had, label]) : [label] } }; });
    clearTimeout(timer.current);
    if (!q.multi && !last) timer.current = setTimeout(() => put(() => ({ step: at + 1 })), STEP_MS);
  };
  return (
    <div className="ap-ask" key={q.id}>
      {bare ? null : <p className="ap-q-text selectable">{q.question}{qs.length > 1 ? <span className="pm-step">{t('ai.dock.of', { n: at + 1, total: qs.length })}</span> : null}</p>}
      {q.multi ? <p className="pm-why">{t('chat.choice.many')}</p> : null}
      <AskQuestion q={{ ...q, options: q.options || [] }} picked={picked[q.id]} typed={typed[q.id]} onPick={pick} onType={(v) => put((cur) => ({ typed: { ...cur.typed, [q.id]: v } }))} Field={OwnAnswer} />
      <SheetFooter><div className="ap-btns">
        {at > 0
          ? <button type="button" className="btn lg" data-pick="prev" onClick={() => { haptic('tap'); go(at - 1); }}>{t('chat.choice.prev')}</button>
          : <Busy className="btn lg" onClick={() => onAnswer({})} onError={(e) => setError(e.message)}>{t(qs.length > 1 ? 'chat.choice.skipAll' : 'chat.choice.skip')}</Busy>}
        {last
          ? <Busy className="btn primary lg" disabled={!answer} onClick={() => onAnswer(answer)} onError={(e) => setError(e.message)}>{t('chat.choice.send')}</Busy>
          : <button type="button" className="btn primary lg" data-pick="next" disabled={!has(q)} onClick={() => { haptic('tap'); go(at + 1); }}>{t('chat.choice.next')}</button>}
      </div></SheetFooter>
    </div>
  );
}

// 계획 본문을 처음에 접어 두는 줄 수: 시트는 짧게(FOLD_LINES·글자 수), 입력칸 위 카드는 Mac 과 같은 20줄(app/src/components/AiParts.jsx PLAN_FOLD_LINES)
const PLAN_FOLD_LINES = 20;
/** 대화 안의 계획 글(답은 입력칸 위 단추 줄에서, Mac PlanBody 와 같음) */
export function PlanText({ text, id }) {
  const { t } = useT();
  const n = String(text || '').split('\n').length;
  const long = n > PLAN_FOLD_LINES;
  const [all, setAll] = useState(false);
  return (
    <div className="ap-plan-doc" data-plan={id}>
      <p className="ap-label">{t('ai.parts.planLabel')}</p>
      <div className={`ap-plan selectable${all || !long ? '' : ' folded'}`}><Markdown text={text || ''} names={[]} /></div>
      {long ? <button type="button" className="pm-more" aria-expanded={all} onClick={() => { haptic('select'); setAll(!all); }}>{all ? t('chat.msg.collapse') : t('ai.parts.expandAll', { n })}<Icon.Chevron open={all} size={12} /></button> : null}
    </div>
  );
}
function PlanDetail({ a, foldAt = 0 }) {
  const { t } = useT();
  const n = String(a.detail || '').split('\n').length;
  const long = foldAt ? n > foldAt : isLong(a.detail);
  const [all, setAll] = useState(!long);
  return (
    <>
      <div className={`ap-plan selectable${all ? '' : ' folded'}`}><Markdown text={a.detail || ''} names={[]} /></div>
      {long ? <button type="button" className="pm-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('chat.msg.collapse') : t('ai.parts.expandAll', { n })}<Icon.Chevron open={all} size={12} /></button> : null}
    </>
  );
}
/** 시작할 방식이 저절로 바뀐 순간의 누름은 앞의 것에 하던 것이라 잠깐 받지 않아요(Mac 의 PlanBar 와 같음). mine: 여기서 고른 것, note: "바뀌었어요"를 알릴지 */
function useHoldOnChange(value, mine = false, note = true) {
  const gate = usePressGate();
  const was = useRef(value);
  useLayoutEffect(() => { if (was.current !== value) { was.current = value; if (!mine) gate?.hold(note); } }, [value]);
}
function Plan({ a, onAnswer, onRefine = null, setError, foldAt = 0 }) {
  const { t } = useT();
  const choices = planChoicesShown(a);
  const [picked, setPicked] = useState('');
  const next = choices.some((c) => c.value === picked) ? picked : choices[0].value; // 고르지 않았으면 Mac 에서 바꾼 방식을 따라가요
  useHoldOnChange(next, next === picked);
  return (
    <>
      <PlanDetail a={a} foldAt={foldAt} />
      <p className="ap-label">{t('ai.parts.after')}</p>
      <SlideGroup className="pm-opts" role="radiogroup" aria-label={t('ai.parts.afterLabel')}>
        {choices.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={next === c.value} data-pick={c.value} className={`pm-opt${next === c.value ? ' on' : ''}`} onClick={() => { haptic('select'); setPicked(c.value); }}>
            <span className="pm-tick" aria-hidden="true">{next === c.value ? <i /> : null}</span>
            <span className="pm-opt-text"><b>{c.label}</b>{c.description ? <span>{c.description}</span> : null}</span>
          </button>
        ))}
      </SlideGroup>
      <SheetFooter><div className="ap-btns">
        <Busy className="btn lg" onClick={() => (onRefine?.() ? undefined : onAnswer('deny'))} onError={(e) => setError(e.message)}>{t('ai.parts.keepPlanning')}</Busy>
        <Busy className="btn primary lg" onClick={() => onAnswer(next)} onError={(e) => setError(e.message)}>{t('ai.parts.approveGo')}</Busy>
      </div></SheetFooter>
    </>
  );
}

// 남의 글이 섞인 흐름 작업 차례의 확인 카드(3a-2): Mac 승인 창과 같은 글(@core/flowStart.mjs). 단추 [취소]·[묻고 실행](기본), 그 아래 글자 단추 [묻지 않고 실행](위험).
function FlowCard({ a, rooms, onAnswer, setError }) {
  const { t } = useT();
  return (
    <>
      <dl className="ap-facts">
        <div><dt>{a.flow?.handoff ? handoffText(t).gateLabel : flowStartText(t).foreignTask}</dt><dd>{a.flow?.title || a.detail || ''}</dd></div>
        <div><dt>{foreignRoomLabel(({ channel: false, dm: true })[approvalPlace(a, rooms)] ?? null, t)}</dt><dd>{approvalWhere(a, rooms)}</dd></div>
        <div><dt>{flowStartText(t).foreignPlatform}</dt><dd><PlatValue id={a.flow?.platform || a.ai} label={aiLabelOf(a.flow?.platform || a.ai) || aiName(a.flow?.platform || a.ai)} /></dd></div>
      </dl>
      <p className="ap-note"><Icon.Info size={14} /> {flowStartText(t).foreignNote}</p>
      <SheetFooter><div className="ap-btns ap-flow">
        {foreignChoices(t).map((c) => <Busy key={c.answer} className={`btn ${c.danger ? 'text danger-text' : 'lg'}${c.primary ? ' primary' : ''}`} onClick={() => onAnswer(c.answer === 'run' ? 'once' : c.answer)} onError={(e) => setError(e.message)}>{c.label}</Busy>)}
      </div></SheetFooter>
    </>
  );
}

/** 승인 요청 하나의 시트 */
export function ApprovalSheet(props) {
  const [did, setDid] = useState('');
  // 다른 요청으로 바뀌거나 [한 번 승인] 자리에 [다음 요청 보기]가 오면, 이어 누른 손가락이 그 단추를 누르지 않게 잠깐 받지 않아요
  return <PressGuard ids={did ? `did:${did}` : props.a?.id}><SheetOf {...props} did={did} setDid={setDid} /></PressGuard>;
}
function SheetOf({ a: current, rooms = [], list = [], onClose, onOpen = () => {}, onRespond, onRefine = null, did, setDid }) {
  const { t } = useT();
  useKeyboardHold(usePressGate());
  const [error, setError] = useState('');
  // 닫히는 동안(답했거나 닫힘) 요청이 비어도 마지막으로 보인 요청으로 그립니다. 내려가는 시트의 제목이 기본 문구로 바뀌어
  // 다른 요청이 온 것처럼 보였어요(최종 검토 G2). 열려 있는지는 지금 요청(current)으로만 정해요.
  // 답한 뒤 기다리는 요청이 더 있으면 저절로 넘기지 않고(이어 누르다 다음 것을 승인하지 않게) "다음 요청 보기"를 눌러 넘겨요.
  const [hold, setHold] = useState(false);
  const last = useRef(current);
  if (current) last.current = current;
  const a = current || last.current;
  useEffect(() => { setError(''); if (current) { setHold(false); setDid(''); } }, [a?.id, current]);
  const rest = list.filter((x) => x.id !== a?.id);
  const more = rest.length;
  const told = useMemo(() => toldOf(a), [a]);
  useHoldOnChange(told, false, false);
  const read = useReadToEnd(`${a?.id}:${told}`, !!current && a?.canRespond && a.kind === 'tool'); // 같은 번호라도 글이 바뀌면 처음부터
  // 시트가 뜨면 입력칸의 화면 키보드를 내려 내용과 단추가 가려지지 않게 합니다.
  // 뜬 채로 요청이 바뀌거나 답해서 [다음 요청 보기]로 바뀌면 앞 요청의 단추나 답 칸에 있던 초점을 시트로 옮겨요: 치던 글쇠가 새 요청의 답이 되지 않고, 외장 키보드의 Esc 는 그대로 들어요.
  const headBox = useRef(null);
  useEffect(() => {
    if (a?.id === undefined) return;
    const at = document.activeElement;
    const sheet = headBox.current?.closest('.sheet');
    if (sheet && (!at || at === document.body || sheet.contains(at))) sheet.focus({ preventScroll: true });
    else if (isTextField(at)) at.blur();
  }, [a?.id, did]);
  const question = approvalQuestion(a || {});
  const answer = async (v) => {
    if (more) setHold(true);
    try { if (await onRespond(a, v) !== false && more) setDid(v === 'deny' ? 'deny' : a.kind === 'tool' ? 'once' : 'sent'); else setHold(false); } catch (e) { setHold(false); throw e; }
  };
  const close = () => { setHold(false); onClose(); };
  useEffect(() => { if (did && hold && !more) close(); }, [did, hold, more]); // 남은 요청을 다른 기기가 모두 답함
  if (did && (hold || !current)) return (
    <Sheet open={hold} onClose={close} title={t(`ai.permit.did.${did}`)}>
      <p ref={headBox} className="ap-did">{question}{approvalPreview(a) ? <span className={a.tool === 'Bash' || a.act === 'command' ? 'mono-text' : ''}>{approvalPreview(a).replace(/^\$ /, '')}</span> : null}</p>
      <SheetFooter><div className="ap-btns">
        <button type="button" className="btn lg" onClick={() => { haptic('tap'); close(); }}>{t('common.close')}</button>
        {more ? <button type="button" className="btn primary lg" onClick={() => { haptic('tap'); setHold(false); setDid(''); onOpen(rest[0].id); }}>{t('ai.permit.next', { n: more })}</button> : null}
      </div></SheetFooter>
    </Sheet>
  );
  return (
    <Sheet
      open={!!current || hold} onClose={close} title={question}
      head={a ? (
        <div ref={headBox} className={`ap-head${a.canRespond && a.kind === 'choice' ? ' ask' : ''}`}>
          <span className={`ap-icon${a.canRespond ? askDanger(a) ? '' : ' calm' : ' mac'}`} aria-hidden="true">{!a.canRespond ? <Icon.Lock size={22} /> : a.kind === 'plan' ? <Icon.CheckAll size={22} /> : <Icon.Shield size={22} />}</span>
          <span className="ap-titles">
            <span className="ap-title">{question}</span>
            {/* 부제는 한 줄: "Claude Code · ‘대화 제목’"(길면 끝을 줄임). 경로 조각까지 세 줄로 접히던 것을 고쳤어요(G16). */}
            <span className="ap-sub">{a.ai ? <PlatformIcon id={a.ai} label={aiName(a.ai)} size={12} /> : null}{[aiName(a.ai), approvalWhere(a, rooms)].filter(Boolean).join(' · ')}</span>
            {more > 0 ? <span className="ap-more-n">{t('mobile.approvals.moreN', { n: more })}</span> : null}
          </span>
        </div>
      ) : null}
    >
      {a ? <Fence where="approval" id={a.id}>{/* 그리지 못하면 답 단추도 함께 없어져요(못 본 것을 승인하지 않게) */}
        <div className="ap-body">
          <RemainBar expiresAt={a.expiresAt} long={a.kind === 'flowForeign'} />
          {!a.canRespond ? (
            <div className="ap-maconly" role="note">
              <Icon.Panel size={20} />
              <span><b>{t('mobile.approvals.macNeeded')}</b>{macOnlyText(a.macOnly) ? <span>{macOnlyText(a.macOnly)}</span> : null}</span>
            </div>
          ) : null}
          {/* 순서: 하려는 일 → 실행할 명령(코드 덩이) → 사실 목록 → 단추 */}
          {a.canRespond && a.kind === 'tool' ? <AskContent key={a.id} a={a} facts end={read.end} /> : <>
            {!a.canRespond && a.kind !== 'plan' && a.kind !== 'flowForeign' && approvalSummary(a) ? <p className="ap-summary">{approvalSummary(a)}</p> : null}
            {!a.canRespond && a.kind !== 'choice' && a.kind !== 'flowForeign' ? <Facts a={a} /> : null}
            {a.canRespond && a.kind !== 'flowForeign' ? <Warnings a={a} /> : null}
          </>}
          {error ? <SheetFooter><p className="inline-error" role="alert"><Icon.Info size={16} /> {error}</p></SheetFooter> : null}
          {a.canRespond && a.kind === 'flowForeign' ? <FlowCard a={a} rooms={rooms} onAnswer={answer} setError={setError} /> : null}
          {a.canRespond && a.kind === 'tool' ? (
            <SheetFooter>
              {read.seen || !read.below ? null : <button type="button" className="ap-below" onClick={() => { haptic('select'); read.page(); }}><span><b>{t('ai.permit.below', { n: read.below })}</b>{t('ai.permit.toEnd')}</span><Icon.Down size={16} /></button>}
              <div className="ap-btns">
                {/* 거절은 되돌릴 수 있는 안전한 선택이라 빨간 위험 단추가 아니라 보조 단추(Mac 과 같은 흰 단추) */}
                <Busy className="btn lg" onClick={() => answer('deny')} onError={(e) => setError(e.message)}>{t('chat.approval.decline')}</Busy>
                {nothingToShow(a) ? null : <Busy className="btn primary lg" disabled={!read.seen} onClick={() => answer('once')} onError={(e) => setError(e.message)}>{approveLabel(a)}</Busy>}
              </div>
            </SheetFooter>
          ) : null}
          {a.canRespond && a.kind === 'plan' ? <Plan key={a.id} a={a} onAnswer={answer} onRefine={onRefine && (() => { const went = onRefine(a.id); if (went) close(); return went; })} setError={setError} /> : null}
          {a.canRespond && a.kind === 'choice' ? <Choices key={a.id} a={a} onAnswer={answer} setError={setError} /> : null}
        </div>
      </Fence> : null}
    </Sheet>
  );
}

/**
 * 에이전트 대화 안 승인 카드: 마지막 답 아래에서 시트를 열지 않고 바로 거절·한 번 승인. 명령은 첫 몇 줄만, 자세한 내용은 [자세히]로 시트.
 * 되묻기·계획·입력 요청이나 Mac에서만 답할 수 있는 요청은 단추 대신 [열기] 하나. Mac에서만 답할 수 있으면 그 말과 회색 [자세히 보기].
 */
// pager: 승인 칸이 여러 건일 때 머리 줄 오른쪽에 들어가는 "‹ 1/3 ›"
// compact: 입력칸 위 승인 칸(설계 agent-activity P6)에서는 머리 줄 + 명령·파일 한 줄 + 단추(44)만, 미리보기·요약·폴더·[자세히 보기]는 그 줄을 눌러 펼쳐요.
// onSee: 계획 글이 아직 화면에 보인 적이 없으면 [진행하기] 대신 [계획 보기]. wait: 보이는지 아직 재지 못한 동안에는 [진행하기]를 꺼요
export const ApprovalCard = (props) => <Fence where="approval" id={props.a.id}><CardOf {...props} /></Fence>;
function CardOf({ a, onRespond, onOpen, pager = null, compact = false, bar = false, onSee = null, wait = false, refining = false, onRefine = null, where = '', now = 0 }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const quick = a.canRespond && a.kind === 'tool';
  // 계획 승인: Mac 계획 카드처럼 카드 안에서 계획 본문(길면 40줄 넘게 접고 안에서 스크롤)·승인한 뒤 방식·[계속 계획] [승인하고 진행]을 바로(최종 검토 S13)
  const plan = a.canRespond && a.kind === 'plan';
  // 카드에 다 보이지 않는 내용이 있으면 단추가 [끝까지 보기]로 바뀌어 시트를 열어요(승인은 끝까지 본 뒤에 시트에서만)
  const [hides, setHides] = useState(0);
  const onHide = useCallback((d) => setHides((n) => n + d), []);
  const view = useMemo(() => ({ lines: CARD_VIEW_LINES, onHide, onMore: () => { haptic('tap'); onOpen(a.id); } }), [a.id, onHide, onOpen]);
  const body = useRef(null);
  const cut = useClipped(body, a);
  useHoldOnChange(useMemo(() => toldOf(a), [a]), false, false); // 같은 번호의 글이 바뀐 순간의 누름은 앞의 글에 하던 것이에요
  const direct = directAllow(a) && !hides && !cut;
  const qs = a.canRespond && a.kind === 'choice' ? a.questions || [] : [];
  const inline = qs.length === 1 && (qs[0].options || []).length <= 4; // 질문 하나에 보기 넷까지는 카드에서 바로 답해요
  const danger = askDanger(a);
  const summary = a.kind === 'flowForeign' ? a.flow?.title : approvalCardSummary(a); // 흐름 확인 카드는 무슨 작업인지
  const when = now ? agoText(a.createdAt, now) : ''; // 언제 물었는지(목록에서만). 옛 Mac 은 시각을 보내지 않아요
  // 입력칸 위의 계획: 글이 대화 안에 보이면 낮은 단추 줄만, 대화에 없으면(보조 에이전트 안 등) 글까지. 글만 굴러가고 방식과 단추는 늘 보여요(PA5-30).
  // 진행한 뒤 묻는 방식은 [방식 바꾸기]로 시트에서 골라요.
  const start = planChoicesShown(a)[0];
  useHoldOnChange(plan ? start.value : '');
  if (plan && (bar || compact)) return (
    <div className={`ap-card pm-card ap-planbar${bar ? '' : ' full'}`} role="group" aria-label={approvalQuestion(a)}>
      <div className="ap-card-head">{pager}<b>{t(refining ? 'ai.parts.planRefine' : 'ai.parts.planGo')}</b></div>
      {bar ? null : <div className="pm-card-body"><PlanDetail a={a} foldAt={PLAN_FOLD_LINES} /></div>}
      <p className="ap-planbar-mode"><span>{refining ? t('ai.parts.planRefineHint') : onSee ? t('ai.parts.planAway') : t('ai.parts.planGoHint', { mode: start.label })}</span>{onSee || refining ? null : <button type="button" className="link-btn" onClick={() => { haptic('tap'); onOpen(a.id); }}>{t('ai.parts.planChange')}</button>}</p>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <div className="ap-btns">
        {onRefine && !refining ? <button type="button" className="btn" onClick={() => { haptic('tap'); onRefine(); }}>{t('ai.parts.keepPlanning')}</button>
          : <Busy className="btn" onClick={() => onRespond(a, 'deny')} onError={(e) => setError(e.message)}>{t(refining ? 'ai.parts.planJustKeep' : 'ai.parts.keepPlanning')}</Busy>}
        {onSee ? <button type="button" className="btn primary" onClick={() => { haptic('tap'); onSee(); }}>{t('ai.parts.planSee')}</button>
          : <Busy className="btn primary" disabled={bar && wait} onClick={() => onRespond(a, start.value)} onError={(e) => setError(e.message)}>{t('ai.parts.approveGo')}</Busy>}
      </div>
    </div>
  );
  return (
    <div className={`ap-card pm-card${danger ? ' danger' : ''}${qs.length ? ' ask' : ''}`} role="group" aria-label={approvalQuestion(a)}>
      <div className="ap-card-head">
        <span className="ap-card-icon" aria-hidden="true">{!a.canRespond ? <Icon.Lock size={16} /> : a.kind === 'plan' ? <Icon.CheckAll size={16} /> : qs.length ? <Icon.Question size={16} /> : <Icon.Shield size={16} />}</span>
        {pager}
        <b>{qs.length ? qs[0].question : approvalQuestion(a)}</b>
        <Remain expiresAt={a.expiresAt} />
      </div>
      {quick ? <div ref={body} className="pm-card-body"><AskContent a={a} view={view} /></div> : null}
      {!quick && !qs.length && summary && !plan ? <p className="ap-card-sum">{summary}</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {plan ? <Plan key={a.id} a={a} foldAt={PLAN_FOLD_LINES} onAnswer={(v) => onRespond(a, v)} onRefine={onRefine} setError={setError} /> : quick ? (
        <div className="ap-btns">
          <Busy className="btn" onClick={() => onRespond(a, 'deny')} onError={(e) => setError(e.message)}>{t('chat.approval.decline')}</Busy>
          {direct
            ? <Busy className="btn primary" onClick={() => onRespond(a, 'once')} onError={(e) => setError(e.message)}>{approveLabel(a)}</Busy>
            : nothingToShow(a) ? null : <button type="button" className="btn primary" onClick={() => { haptic('tap'); onOpen(a.id); }}>{t('ai.permit.review')}</button>}
        </div>
      ) : inline ? <Choices key={a.id} a={a} bare onAnswer={(v) => onRespond(a, v)} setError={setError} /> : (
        <>
          {a.canRespond ? null : <p className="ap-card-mac">{t('mobile.approvals.macNeeded')}</p>}
          <div className="ap-btns one"><button type="button" className={`btn ap-card-open${a.canRespond ? ' primary' : ''}`} onClick={() => { haptic('tap'); onOpen(a.id); }}>{a.canRespond ? qs.length ? t('ai.permit.answer') : t('mobile.approvals.openAnswer') : t('mobile.approvals.details')}</button></div>
        </>
      )}
      {where ? <p className="ap-card-where">{a.ai ? <PlatformIcon id={a.ai} label={aiName(a.ai)} size={12} /> : null}<span>{where}</span>{when ? <time dateTime={a.createdAt}>{when}</time> : null}</p> : null}
      {(quick && !compact && !where) || (plan && !where) ? (
        <p className="ap-card-foot"><button type="button" className="link-btn" onClick={() => { haptic('tap'); onOpen(a.id); }}>{t('mobile.approvals.details')}</button></p>
      ) : null}
    </div>
  );
}

/**
 * 승인 표시 한 부품(소유자 결정 PR-02): 방패 + 할 일 한 줄 + [보기], 주황(--warn) 계열.
 * 한 건이면 무엇을 묻는지("이 명령을 실행할까요? · npm test"), 여럿이면 배지·홈 카드와 같은 수로 "답을 기다리는 작업 6개"(요청 건수가 아니라 작업 수, aiState.js waitingTotal). 글을 쓰는 중에도 이 띠로만 알려요.
 * elsewhere: 작업·서비스 봇 화면에 뜬 다른 곳의 것(지금 보는 곳의 것은 입력칸 위 카드에 있음). 지금 작업의 요청과 헷갈리지 않게 한 건이면 온 곳의 이름을 붙여요.
 *   이 작업을 뺀 수라는 것이 보이게 "다른 작업 5개가 답을 기다려요", 다른 에이전트 작업의 승인 한 건도 같은 말에 작업 이름. 한 건이 채널·서비스 봇의 것이나 질문이면 묻는 글 그대로("이 명령을 실행할까요? · ‘배포 준비’ 채널").
 * 쌓인 화면(방·스레드·작업 공간·세션)에서는 머리줄 아래 띠, 에이전트 탭에서는 목록 위 카드(inline)로 같은 모양을 써요. 누르면 열어요.
 */
export function ApprovalStrip({ list, onOpen, inline = false, elsewhere = false, rooms = [], right = null, text: given = '' }) {
  const { t } = useT();
  const marks = (list || []).map(askMark).join('\n');
  useLayoutEffect(() => { if (marks) seeAsks(marks.split('\n')); }, [marks]); // 키보드가 떠 있는 동안 새로 온 승인이면 띠를 펴 두게(kbRoom.js)
  if (!list?.length) return null;
  const a = list[0];
  const solo = (x) => x.scope?.kind === 'solo' && !x.svcBot;
  const what = elsewhere ? (solo(a) ? approvalRoomName(a) : approvalWhere(a, rooms)) : a.kind === 'choice' ? a.questions?.[0]?.question : a.kind === 'plan' ? '' : a.kind === 'flowForeign' ? a.flow?.title : approvalPreview(a).replace(/^\$ /, '');
  const one = list.length === 1;
  const ask = a.kind === 'flowForeign' ? t('ai.dock.brief') : approvalQuestion(a); // 흐름 확인의 제목은 묻는 글이 아니라서 답을 기다린다고 말해요
  const asking = one && !(elsewhere && solo(a) && a.kind !== 'choice'); // 다른 작업의 승인은 한 건이어도 묻는 글을 두지 않아요(지금 작업의 것처럼 읽혀요)
  const text = given || (asking ? ask : t(elsewhere ? 'mobile.approvals.otherTasks' : 'mobile.approvals.waitTasks', { n: waitingTotal(list) }));
  return (
    <button type="button" className={`ap-strip${inline ? ' inline' : ''}`} onClick={() => { haptic('tap'); onOpen(); }} aria-label={t('mobile.approvals.pillAria', { text: one && elsewhere && what ? `${text}, ${what}` : text })}>
      <span className="ap-strip-icon" aria-hidden="true"><Icon.Shield size={16} /></span>
      <span className="ap-strip-text"><b>{text}</b>{one && !given && what ? <span className={!elsewhere && (a.tool === 'Bash' || a.act === 'command') ? 'mono' : ''}>{what}</span> : null}</span>
      {right}
      <span className="ap-strip-go">{t('ai.permit.view')}</span>
    </button>
  );
}

/** 목록 머리의 수: 배지·띠와 같은 "작업 6개". 한 작업이 여러 건을 물어 카드가 더 많으면 "작업 6개 · 요청 7건" */
const askCounts = (list, t) => t('mobile.approvals.waitingSub', { tasks: waitingTotal(list), n: list.length });

/**
 * 승인 요청 목록 화면: 기다리는 요청을 카드로 쌓고, 한 번에 답할 수 있는 도구 요청은 카드에서 [거절] [한 번 승인],
 * 그 밖(계획·질문·폰에서 답할 수 없는 것)은 [열어서 답하기]. 에이전트 탭 위쪽 띠가 요청이 여럿일 때 이 화면을 열어요.
 */
export function ApprovalsScreen({ rooms = [], onBack }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const list = approvals.list || [];
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const look = () => { if (!document.hidden) setNow(Date.now()); };
    const tick = setInterval(look, 30e3);
    document.addEventListener('visibilitychange', look); // 앱으로 돌아온 순간 바로
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', look); };
  }, []);
  const { bind, gate } = usePressGuard(list.map((a) => a.id)); // 답한 카드가 빠지면 아래 카드가 그 자리로 올라와요
  useKeyboardHold(gate);
  // 아래로 당겨 새로고침(U-119): Mac 의 대기 목록을 다시 받아요. 받지 못하면 보이던 카드는 그대로 두고 짧은 알림 줄.
  const pull = usePull(() => (approvals.reload ? approvals.reload() : approvals.refresh?.()));
  return (
    <div className="screen approvals-screen">
      <Header title={t('home.board.cardWait')} sub={list.length ? askCounts(list, t) : ''} onBack={onBack} />
      <div className="scroll" {...pull.bind}>
        {pull.indicator}
        {list.length ? null : <Empty icon="Shield" title={t('mobile.approvals.none')} />}
        <ul className="ap-list" {...bind}>
          {list.map((a) => <li key={a.id}><ApprovalCard a={a} now={now} where={[aiName(a.ai), a.roomTitle || a.svcBot ? approvalWhere(a, rooms) : ''].filter(Boolean).join(' · ')} onRespond={approvals.respond} onOpen={approvals.open} onRefine={() => approvals.refine?.(a.id)} /></li>)}
        </ul>
      </div>
    </div>
  );
}
