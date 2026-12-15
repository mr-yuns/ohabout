// Mac AI의 승인 요청을 앱 어디서든 받는 아래 시트(docs/remote-ai.md 5절 승인 모양).
//   · 무엇을 실행·수정하는지 명령·바뀌는 내용 전문(길면 접어 두고 "전체 보기"), 한 번 허용·거절, 계획 승인(승인한 뒤 방식), 되묻는 질문 답하기
//   · canRespond 가 false 면 "Mac에서 승인이 필요해요"와 까닭만(답 단추 없음)
//   · 한쪽에서 먼저 답하거나 시간이 지나면 approval_closed 로 닫힘. 시트를 닫아 두면 위쪽 알림 줄(배지)과 활동 탭 숫자로 남음
//   · "계속 허용"·"다시 묻지 않기"는 권한을 넓히는 설정이라 폰에서는 고르지 않습니다(Mac에서만).
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { aiLabelOf } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';

import { remainLabel, remainSoon, foreignChoices } from '@app/lib/aiParts.js';
import { flowStartText, foreignNotes, foreignRoomLabel } from '@core/flowStart.mjs';
import { handoffText } from '@core/botHandoff.mjs';
import { Busy, Header, Icon, Sheet, haptic, usePull } from './parts.jsx';
import { aiName, approvalQuestion, approvalLines, approvalStripText, approvalSummary, approvalCardSummary, approvalPlace, approvalPlaceLabel, approvalTitle, approvalWhere, approvalPreview, directAllow, botCardText, choiceAnswer, folderShown, isBotCard, isLong, macOnlyText, toolName } from './aiState.js';
import { ApprovalQueue } from './aiFeed.js';
import { askSheetTitle } from './serviceBots.js';

/** 승인 시트의 '플랫폼' 칸: 아이콘 + 이름(플랫폼은 어디서나 아이콘과 함께, Mac 승인 창과 같음) */
const PlatValue = ({ id, label }) => (id ? <span className="plat-inline"><PlatformIcon id={id} label={label} size={14} />{label}</span> : label);


export const ApprovalContext = createContext({ list: [], open: () => {} });

const PLAN_MODES = [{ value: 'plan-default', label: 'ai.parts.planAsk', description: 'ai.parts.planAskDesc' }, { value: 'plan-acceptEdits', label: 'ai.parts.planAuto', description: 'ai.parts.planAutoDesc' }]; // 사전 키(그릴 때 풀어요)
/**
 * 승인 대기 목록(aiFeed.js 의 ApprovalQueue). 새 요청이 오면 시트를 엽니다. Mac이 다시 켜지거나 앱이 앞에 오면 Mac의 대기 목록을 다시 받습니다.
 * @returns {{ list: object[], current: object|null, open(id), close(), respond(a, answer) }}
 */
export function useApprovals({ room, toast, enabled }) {
  const queue = useMemo(() => new ApprovalQueue({ remote: room.remote, room, toast, onNew: () => haptic('press') }), [room, toast]);
  const [state, setState] = useState(queue.state);
  useEffect(() => {
    if (!enabled) return undefined;
    const off = queue.subscribe(setState);
    queue.start();
    return () => { off(); queue.stop(); setState(queue.state); };
  }, [enabled, queue]);
  const current = state.list.find((x) => x.id === state.openId) || null;
  return { list: state.list, current, refresh: queue.refresh, reload: () => queue.refresh(true), open: queue.open, close: queue.close, respond: queue.respond };
}

// 남은 시간 글자(1분 아래면 .soon). 에이전트 탭의 승인 대기 띠도 같이 씁니다.
export function Remain({ expiresAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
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
    const t = setInterval(() => setNow(Date.now()), 1000);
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

/** 명령 전문·바뀌는 내용. 길면 앞부분만 보이고 "전체 보기"로 펼칩니다. 바뀌는 내용은 지우는 줄(- )·넣는 줄(+ )에 색을 입힙니다. */
export function Detail({ text, diff = false, label = '', lines = 0 }) {
  const { t } = useT();
  const long = isLong(text);
  const [open, setOpen] = useState(!long);
  const n = lines || String(text).split('\n').length;
  return (
    <div className="ap-detail">
      {label ? <p className="ap-label">{t('mobile.approvals.detailLabel', { label, n, diff })}</p> : null}
      <pre className={`ap-pre selectable${open ? '' : ' folded'}`}>
        {diff ? String(text).split('\n').map((l, i) => <span key={i} className={l.startsWith('+ ') ? 'diff-add' : l.startsWith('- ') ? 'diff-del' : undefined}>{l}{'\n'}</span>) : text}
      </pre>
      {/* 한 줄짜리 긴 글(긴 봇 질문 등)은 "1줄" 대신 글자 수로 보여요(실제 화면 확인에서 찾음) */}
      {long ? <button type="button" className="link-btn ap-more" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>{open ? t('chat.msg.collapse') : n > 1 ? t('chat.markdown.showAll', { n }) : t('mobile.approvals.viewAllChars', { n: String(text).length })}</button> : null}
    </div>
  );
}

function Facts({ a }) {
  const { t } = useT();
  return (
    <dl className="ap-facts">
      <div><dt>{t('chat.approval.platform')}</dt><dd><PlatValue id={a.ai} label={aiName(a.ai)} /></dd></div>
      {a.tool && a.kind !== 'plan' && a.kind !== 'choice' ? <div><dt>{t('chat.approval.action')}</dt><dd>{a.svcBot?.pcWork ? t('notes.svc.wait', { wait: '@pcWork' }) : a.kind === 'form' && a.server ? t('desktop.notify.formTool', { server: a.server }) : toolName(a.tool)}</dd></div> : null}
      {a.server ? <div><dt>{t('chat.approval.mcp')}</dt><dd className="mono-text">{a.server}</dd></div> : null}
      {a.cwd ? <div><dt>{t('mobile.approvals.folder')}</dt><FolderPath cwd={a.cwd} /></div> : null}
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

function Choices({ a, onAnswer, setError }) {
  const { t } = useT();
  const [picked, setPicked] = useState({});
  const [typed, setTyped] = useState({});
  const answer = choiceAnswer(a.questions, picked, typed);
  const toggle = (q, label) => setPicked((cur) => {
    const had = cur[q.id] || [];
    return { ...cur, [q.id]: q.multi ? (had.includes(label) ? had.filter((x) => x !== label) : [...had, label]) : [label] };
  });
  return (
    <>
      {(a.questions || []).map((q) => (
        <div key={q.id} className="ap-q">
          {q.header ? <p className="ap-label">{q.header}</p> : null}
          <p className="ap-q-text selectable">{q.question}</p>
          <div className="ap-options" role={q.multi ? 'group' : 'radiogroup'} aria-label={q.question}>
            {(q.options || []).map((o) => {
              const on = !String(typed[q.id] || '').trim() && (picked[q.id] || []).includes(o.label);
              return (
                <button key={o.label} type="button" className={`ap-option${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { haptic('select'); setTyped((cur) => ({ ...cur, [q.id]: '' })); toggle(q, o.label); }}>
                  <b>{o.label}</b>{o.description ? <span>{o.description}</span> : null}
                  {o.preview ? <pre className="ap-pre ai-q-preview">{o.preview}</pre> : null}
                </button>
              );
            })}
          </div>
          <input className="ap-input" maxLength={2000} value={typed[q.id] || ''} placeholder={q.options?.length ? t('mobile.approvals.typeOther') : t('mobile.approvals.typeAnswer')} aria-label={t('chat.choice.typeAria', { q: q.question })} onChange={(e) => setTyped((cur) => ({ ...cur, [q.id]: e.target.value }))} />
        </div>
      ))}
      <div className="ap-btns">
        <Busy className="btn lg" onClick={() => onAnswer({})} onError={(e) => setError(e.message)}>{t('chat.choice.skip')}</Busy>
        <Busy className="btn primary lg" disabled={!answer} onClick={() => onAnswer(answer)} onError={(e) => setError(e.message)}>{t('chat.choice.send')}</Busy>
      </div>
    </>
  );
}

// 계획 본문을 처음에 접어 두는 줄 수: 시트는 짧게(FOLD_LINES·글자 수), 입력칸 위 카드는 Mac 계획 카드와 같은 40줄(app/src/components/AiParts.jsx PLAN_FOLD_LINES)
const PLAN_FOLD_LINES = 40;
function Plan({ a, onAnswer, setError, foldAt = 0 }) {
  const { t } = useT();
  // Mac이 이름을 준 선택지(Codex 계획 모드는 이름이 다름)가 먼저, 없는 글은 Claude의 이름으로 채웁니다.
  const modes = PLAN_MODES.map((m) => ({ value: m.value, label: t(m.label), description: t(m.description) }));
  // Mac 원격은 { value, label, description } 로 보내요. Mac 안 모양([값, 이름, 설명])이 와도 같은 선택지로 읽어요(촬영 견본 등).
  const choices = a.planChoices?.length ? a.planChoices.map((x) => (Array.isArray(x) ? { value: x[0], label: x[1], description: x[2] } : x)).map((c) => ({ ...modes.find((m) => m.value === c.value), ...Object.fromEntries(Object.entries(c).filter(([, v]) => v)) })) : modes;
  const [next, setNext] = useState(choices[0]?.value || 'plan-default');
  const long = foldAt ? String(a.detail || '').split('\n').length > foldAt : isLong(a.detail);
  const [all, setAll] = useState(!long);
  return (
    <>
      <div className={`ap-plan selectable${all ? '' : ' folded'}`}><Markdown text={a.detail || ''} names={[]} /></div>
      {long ? <button type="button" className="link-btn ap-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('chat.msg.collapse') : t('ai.parts.viewAll')}</button> : null}
      <p className="ap-label">{t('ai.parts.after')}</p>
      <div className="ap-options" role="radiogroup" aria-label={t('ai.parts.afterLabel')}>
        {choices.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={next === c.value} className={`ap-option${next === c.value ? ' on' : ''}`} onClick={() => { haptic('select'); setNext(c.value); }}>
            <b>{c.label}</b>{c.description ? <span>{c.description}</span> : null}
          </button>
        ))}
      </div>
      <div className="ap-btns">
        <Busy className="btn lg" onClick={() => onAnswer('deny')} onError={(e) => setError(e.message)}>{t('ai.parts.keepPlanning')}</Busy>
        <Busy className="btn primary lg" onClick={() => onAnswer(next)} onError={(e) => setError(e.message)}>{t('ai.parts.approveGo')}</Busy>
      </div>
    </>
  );
}

// 봇 승인 카드(남이 부른 봇의 파일 읽기·확인하지 않은 플랫폼의 실행 전 확인): Mac 승인 창과 같은 글(@app/lib/aiParts.js botCardText).
// 누가·어느 대화·어떤 파일(요청)·왜, [거절]·[이 파일만 허용]/[실행]. 계속 허용은 없어요.
function BotCard({ a, rooms, onAnswer, setError }) {
  const { t } = useT();
  const card = botCardText(a);
  return (
    <>
      <dl className="ap-facts">
        <div><dt>{t('chat.approval.caller')}</dt><dd>{a.bot?.caller || t('mobile.approvals.unknownCaller')}</dd></div>
        <div><dt>{approvalPlaceLabel(a, rooms)}</dt><dd>{approvalWhere(a, rooms)}</dd></div>
        <div><dt>{t('chat.approval.platform')}</dt><dd><PlatValue id={a.bot?.platform || a.ai} label={aiName(a.bot?.platform || a.ai)} /></dd></div>
        {a.bot?.why ? <div><dt>{t('chat.approval.why')}</dt><dd>{a.bot.why}</dd></div> : null}
      </dl>
      {a.detail ? <Detail text={a.detail} label={card.label} lines={approvalLines(a)} /> : null}
      <p className="ap-note"><Icon.Info size={14} /> {card.note}</p>
      <div className="ap-btns">
        <Busy className="btn lg" onClick={() => onAnswer('deny')} onError={(e) => setError(e.message)}>{card.deny}</Busy>
        <Busy className="btn primary lg" onClick={() => onAnswer('once')} onError={(e) => setError(e.message)}>{card.allow}</Busy>
      </div>
    </>
  );
}

// 남의 글이 섞인 흐름 작업 차례의 확인 카드(3a-2): Mac 승인 창과 같은 글·단추 차례(@core/flowStart.mjs). [취소]·[실행](위험)·[매번 묻기로 실행](기본).
function FlowCard({ a, rooms, onAnswer, setError }) {
  const { t } = useT();
  return (
    <>
      <dl className="ap-facts">
        <div><dt>{a.flow?.handoff ? handoffText(t).gateLabel : flowStartText(t).foreignTask}</dt><dd>{a.flow?.title || a.detail || ''}</dd></div>
        <div><dt>{foreignRoomLabel(({ channel: false, dm: true })[approvalPlace(a, rooms)] ?? null, t)}</dt><dd>{approvalWhere(a, rooms)}</dd></div>
        <div><dt>{flowStartText(t).foreignPlatform}</dt><dd><PlatValue id={a.flow?.platform || a.ai} label={aiLabelOf(a.flow?.platform || a.ai) || aiName(a.flow?.platform || a.ai)} /></dd></div>
      </dl>
      {foreignNotes(a.flow?.askMode, a.flow?.foreign, t).map((line) => <p key={line} className="ap-note"><Icon.Info size={14} /> {line}</p>)}
      <div className="ap-btns ap-btns-3">
        {foreignChoices(t).map((c) => <Busy key={c.answer} className={`btn lg${c.primary ? ' primary' : ''}${c.danger ? ' danger' : ''}`} onClick={() => onAnswer(c.answer === 'run' ? 'once' : c.answer)} onError={(e) => setError(e.message)}>{c.label}</Busy>)}
      </div>
    </>
  );
}

// 서비스 봇 PC 작업 확인의 "봇이 하려는 일": 봇이 쓴 마크다운을 글로 그리고, 길면 접어 두고 [전체 보기](계획 승인과 같은 모양)
function SvcWork({ text }) {
  const { t } = useT();
  const long = isLong(text);
  const [all, setAll] = useState(!long);
  return (
    <>
      <p className="ap-label">{t('chat.approval.botWants')}</p>
      <div className={`ap-plan selectable${all ? '' : ' folded'}`}><Markdown text={text} names={[]} /></div>
      {long ? <button type="button" className="link-btn ap-more" aria-expanded={all} onClick={() => { haptic('select'); setAll(!all); }}>{all ? t('chat.msg.collapse') : t('ai.parts.viewAll')}</button> : null}
    </>
  );
}

/** 승인 요청 하나의 시트 */
export function ApprovalSheet({ a: current, rooms = [], more = 0, onClose, onRespond }) {
  const { t } = useT();
  const [error, setError] = useState('');
  // 닫히는 동안(답했거나 닫힘) 요청이 비어도 마지막으로 보인 요청으로 그립니다. 내려가는 시트의 제목이 기본 문구로 바뀌어
  // 다른 요청이 온 것처럼 보였어요(최종 검토 G2). 열려 있는지는 지금 요청(current)으로만 정해요.
  const last = useRef(current);
  if (current) last.current = current;
  const a = current || last.current;
  useEffect(() => setError(''), [a?.id]);
  // 시트가 뜨면 입력칸의 화면 키보드를 내려 내용과 단추가 가려지지 않게 합니다.
  useEffect(() => { if (a?.id !== undefined) document.activeElement?.blur?.(); }, [a?.id]);
  const { label } = approvalTitle(a || {});
  // 서비스 봇 실행의 확인(설계안 7.8, 목업 34): 제목은 "CI 지킴이가 명령을 실행하려고 해요", 부제는 "서비스 봇 · ‘채널’". 기한 없이 기다려요.
  const svc = !!a?.svcBot;
  const question = svc ? askSheetTitle(a) : approvalQuestion(a || {});
  const answer = (v) => onRespond(a, v);
  return (
    <Sheet
      open={!!current} onClose={onClose} title={question}
      head={a ? (
        <div className="ap-head">
          <span className={`ap-icon${a.canRespond ? '' : ' mac'}`} aria-hidden="true">{a.canRespond ? <Icon.Shield size={22} /> : <Icon.Lock size={22} />}</span>
          <span className="ap-titles">
            <span className="ap-title">{question}</span>
            {/* 부제는 한 줄: "Claude Code · ‘대화 제목’"(길면 끝을 줄임). 경로 조각까지 세 줄로 접히던 것을 고쳤어요(G16). */}
            <span className="ap-sub">{!svc && a.ai ? <PlatformIcon id={a.ai} label={aiName(a.ai)} size={12} /> : null}{[svc ? t('bots.serviceBot') : aiName(a.ai), approvalWhere(a, rooms)].filter(Boolean).join(' · ')}</span>
            {more > 0 ? <span className="ap-more-n">{t('mobile.approvals.moreN', { n: more })}</span> : null}
          </span>
        </div>
      ) : null}
    >
      {a ? (
        <div className="ap-body">
          <RemainBar expiresAt={a.expiresAt} long={isBotCard(a) || a.kind === 'flowForeign'} />
          {!a.canRespond ? (
            <div className="ap-maconly" role="note">
              <Icon.Panel size={20} />
              <span><b>{t('mobile.approvals.macNeeded')}</b><span>{macOnlyText(a.macOnly)}</span></span>
            </div>
          ) : null}
          {/* 순서: 하려는 일 → 실행할 명령(코드 덩이) → 사실 목록 → 단추 */}
          {approvalSummary(a) && a.kind !== 'plan' && a.kind !== 'flowForeign' && !isBotCard(a) ? <p className="ap-summary">{approvalSummary(a)}</p> : null}
          {/* PC 작업 확인은 봇이 쓴 할 일·답(마크다운)이라 코드 덩이가 아니라 글로 그려요(Mac 승인 창과 같게) */}
          {a.canRespond && a.kind === 'tool' && a.detail && a.svcBot?.pcWork ? <SvcWork key={a.id} text={a.detail} /> : null}
          {a.canRespond && a.kind === 'tool' && a.detail && !a.svcBot?.pcWork ? <Detail text={a.detail} diff={!!a.diff} label={label} lines={approvalLines(a)} /> : null}
          {a.kind !== 'choice' && a.kind !== 'flowForeign' && !isBotCard(a) ? <Facts a={a} /> : null}
          {a.canRespond && a.kind !== 'flowForeign' && !isBotCard(a) ? <Warnings a={a} /> : null}
          {error ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {error}</p> : null}
          {a.canRespond && isBotCard(a) ? <BotCard a={a} rooms={rooms} onAnswer={answer} setError={setError} /> : null}
          {a.canRespond && a.kind === 'flowForeign' ? <FlowCard a={a} rooms={rooms} onAnswer={answer} setError={setError} /> : null}
          {a.canRespond && a.kind === 'tool' ? (
            <>
              <div className="ap-btns">
                {/* 거절은 되돌릴 수 있는 안전한 선택이라 빨간 위험 단추가 아니라 보조 단추(Mac 과 같은 흰 단추) */}
                <Busy className="btn lg" onClick={() => answer('deny')} onError={(e) => setError(e.message)}>{t('chat.approval.decline')}</Busy>
                <Busy className="btn primary lg" onClick={() => answer('once')} onError={(e) => setError(e.message)}>{t('chat.approval.allowOnce')}</Busy>
              </div>
              <p className="ap-note"><Icon.Info size={14} /> {svc ? t('mobile.approvals.noteSvc') : t('mobile.approvals.noteMac')}</p>
            </>
          ) : null}
          {a.canRespond && a.kind === 'plan' ? <Plan a={a} onAnswer={answer} setError={setError} /> : null}
          {a.canRespond && a.kind === 'choice' ? <Choices a={a} onAnswer={answer} setError={setError} /> : null}
        </div>
      ) : null}
    </Sheet>
  );
}

/**
 * 에이전트 대화 안 승인 카드: 마지막 답 아래에서 시트를 열지 않고 바로 거절·한 번 승인. 명령은 첫 몇 줄만, 자세한 내용은 [자세히]로 시트.
 * 되묻기·계획·입력 요청이나 Mac에서만 답할 수 있는 요청은 단추 대신 [열기] 하나.
 */
// pager: 승인 칸이 여러 건일 때 머리 줄 오른쪽에 들어가는 "‹ 1/3 ›"
export function ApprovalCard({ a, onRespond, onOpen, pager = null }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const quick = a.canRespond && a.kind === 'tool';
  // 계획 승인: Mac 계획 카드처럼 카드 안에서 계획 본문(길면 40줄 넘게 접고 안에서 스크롤)·승인한 뒤 방식·[계속 계획] [승인하고 진행]을 바로(최종 검토 S13)
  const plan = a.canRespond && a.kind === 'plan';
  const direct = directAllow(a);
  const preview = String(a.detail || '').split('\n').slice(0, 4).join('\n');
  const summary = approvalCardSummary(a);
  const { full, short } = folderShown(a.cwd || '');
  return (
    <div className="ap-card" role="group" aria-label={approvalQuestion(a)}>
      <div className="ap-card-head">
        <span className="ap-card-icon" aria-hidden="true">{!a.canRespond ? <Icon.Lock size={16} /> : a.kind === 'plan' ? <Icon.CheckAll size={16} /> : <Icon.Shield size={16} />}</span>
        <b>{approvalQuestion(a)}</b>
        <Remain expiresAt={a.expiresAt} />
        {pager}
      </div>
      {quick && preview ? <pre className="ap-pre ap-card-pre selectable">{a.tool === 'Bash' || a.act === 'command' ? '$ ' : null}{preview}</pre> : null}
      {summary && !plan && !(a.kind === 'flowForeign' || isBotCard(a)) ? <p className="ap-card-sum">{summary}</p> : null}
      {a.cwd ? <p className="ap-where"><Icon.Folder size={14} /><span>{short || full}</span></p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {plan ? <Plan a={a} foldAt={PLAN_FOLD_LINES} onAnswer={(v) => onRespond(a, v)} setError={setError} /> : quick ? (
        <div className="ap-btns">
          <Busy className="btn" onClick={() => onRespond(a, 'deny')} onError={(e) => setError(e.message)}>{t('chat.approval.decline')}</Busy>
          {direct
            ? <Busy className="btn primary" onClick={() => onRespond(a, 'once')} onError={(e) => setError(e.message)}>{t('chat.approval.allowOnce')}</Busy>
            : <button type="button" className="btn primary" onClick={() => { haptic('tap'); onOpen(a.id); }}>{t('chat.approval.allowOnce')}</button>}
        </div>
      ) : (
        <button type="button" className="btn primary wide ap-card-open" onClick={() => { haptic('tap'); onOpen(a.id); }}>{a.canRespond ? t('mobile.approvals.openAnswer') : t('mobile.approvals.details')}</button>
      )}
      {quick || plan ? (
        <p className="ap-card-foot"><button type="button" className="link-btn" onClick={() => { haptic('tap'); onOpen(a.id); }}>{t('mobile.approvals.details')}</button></p>
      ) : null}
    </div>
  );
}

/**
 * 승인 표시 한 부품(소유자 결정 PR-02): 방패 + Mac 띠와 같은 글("…가 승인을 기다려요 · ‘제목’", 둘 이상이면 건수) + 꺾쇠, 주황(--warn) 계열.
 * 쌓인 화면(방·스레드·작업 공간·세션)에서는 머리줄 아래 띠, 에이전트 탭에서는 목록 위 카드(inline)로 같은 모양을 써요. 누르면 열어요.
 * right: 꺾쇠 앞에 붙일 것(에이전트 탭의 남은 시간 등). Mac 에도 같은 부품을 둘 수 있게 모양은 .ap-strip 하나예요.
 */
export function ApprovalStrip({ list, onOpen, inline = false, right = null, here = null }) {
  const { t } = useT();
  if (!list?.length) return null;
  const text = approvalStripText(list, here);
  return (
    <button type="button" className={`ap-strip${inline ? ' inline' : ''}`} onClick={() => { haptic('tap'); onOpen(); }} aria-label={t('mobile.approvals.pillAria', { text })}>
      <span className="ap-strip-icon" aria-hidden="true"><Icon.Shield size={16} /></span>
      <span className="ap-strip-text">{text}</span>
      {right}
      <Icon.Right size={14} />
    </button>
  );
}

/**
 * 승인 요청 목록 화면: 기다리는 요청을 카드로 쌓고, 한 번에 답할 수 있는 도구 요청은 카드에서 [거절] [한 번 승인],
 * 그 밖(계획·질문·폰에서 답할 수 없는 것)은 [열어서 답하기]. 에이전트 탭 위쪽 띠가 요청이 여럿일 때 이 화면을 열어요.
 */
export function ApprovalsScreen({ rooms = [], onBack }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const list = (approvals.list || []).filter((a) => !a.svcBot);
  // 아래로 당겨 새로고침(U-119): Mac 의 대기 목록을 다시 받아요. 받지 못하면 보이던 카드는 그대로 두고 앱 맨 위 안내 띠 + ↻.
  const pull = usePull(() => (approvals.reload ? approvals.reload() : approvals.refresh?.()));
  return (
    <div className="screen approvals-screen">
      <Header title={t('mobile.approvals.title')} sub={list.length ? t('mobile.approvals.waiting', { n: list.length }) : t('mobile.approvals.none')} onBack={onBack} />
      <div className="scroll" {...pull.bind}>
        {pull.indicator}
        {list.length ? <p className="ap-list-note">{t('mobile.approvals.listNote')}</p> : <p className="ap-list-note">{t('mobile.approvals.listNone')}</p>}
        <ul className="ap-list">
          {list.map((a) => <li key={a.id}><ApprovalListCard a={a} rooms={rooms} onRespond={approvals.respond} onOpen={approvals.open} /></li>)}
        </ul>
      </div>
    </div>
  );
}

function ApprovalListCard({ a, rooms, onRespond, onOpen }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const quick = a.canRespond && (a.kind === 'tool' || a.kind === 'plan');
  const plan = a.kind === 'plan';
  const direct = directAllow(a);
  const preview = approvalPreview(a);
  const open = () => { haptic('tap'); onOpen(a.id); };
  return (
    <div className="ap-lcard" role="group" aria-label={approvalQuestion(a)}>
      <div className="ap-lcard-head">
        <span className="ap-card-icon" aria-hidden="true">{a.canRespond ? <Icon.Shield size={16} /> : <Icon.Lock size={16} />}</span>
        <button type="button" className="ap-lcard-text" onClick={open}>
          <b>{approvalQuestion(a)}</b>
          <small>{a.ai ? <PlatformIcon id={a.ai} label={aiName(a.ai)} size={12} /> : null}{[aiName(a.ai), a.roomTitle ? approvalWhere(a, rooms) : ''].filter(Boolean).join(' · ')}</small>
        </button>
        <Remain expiresAt={a.expiresAt} />
      </div>
      {preview ? <p className={`ap-lcard-pre${a.tool === 'Bash' || a.act === 'command' ? ' mono' : ''}`}>{preview}</p> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {quick ? (
        <div className="ap-btns">
          <Busy className="btn" onClick={() => onRespond(a, 'deny')} onError={(e) => setError(e.message)}>{t('chat.approval.decline')}</Busy>
          {direct
            ? <Busy className="btn primary" onClick={() => onRespond(a, 'once')} onError={(e) => setError(e.message)}>{t('chat.approval.allowOnce')}</Busy>
            : <button type="button" className="btn primary" onClick={open}>{plan ? t('ai.parts.approveGo') : t('chat.approval.allowOnce')}</button>}
        </div>
      ) : (
        <button type="button" className="btn primary wide" onClick={open}>{a.canRespond ? t('mobile.approvals.openAnswer') : t('mobile.approvals.details')}</button>
      )}
    </div>
  );
}
