// 글 한 줄(폰판, Mac 대화 칸과 같은 배치): 남의 글은 Slack 형(왼쪽 아바타 + 이름 줄(이름·플랫폼 표시·시각) + 본문 전체 폭),
// 내가 쓴 글은 Mac 처럼 오른쪽 말풍선(아바타·이름 없이, 보낸 시각은 말풍선 왼쪽 아래). 답장 원문은 말풍선 안 맨 위에 둡니다.
// 같은 사람이 5분 안에 이어 쓴 글은 머리(아바타·이름·시각) 없이 붙여 씁니다(시각은 길게 눌러 여는 메뉴 머리에 보임).
// 내 글은 같은 분에 이어 보낸 글 가운데 마지막 글에만 시각을 둡니다(Mac 의 stamp 와 같음).
// 본문은 데스크톱의 Markdown 부품을 그대로 씁니다(HTML 을 넣지 않고 React 요소로만 그림). 첨부, 반응, 답글 수,
// 고른 메시지(인용), 답장 원문(본문 위 왼쪽 선 머리), 판정 요청 카드와 판정 결과, 나에게 온 질문의 직접 답하기·답하지 않기.
// 내 말풍선은 에이전트 대화의 내 말(AiParts.jsx 의 ai-bubble)과 같은 모양입니다(강조 옅은 바탕, 오른쪽 아래 모서리만 작게).
// 길게 누르면 메뉴(반응·답글·복사)가 열립니다. VoiceOver 에서는 글마다 있는 '메뉴' 단추로 엽니다.
// 글을 왼쪽으로 밀면 답장합니다(카카오톡처럼, 데스크톱과 같은 규칙 @app/lib/swipeReply.js).
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import SendState, { SendNote } from './SendState.jsx';
import { stageLabelOf } from '@app/lib/stages.js';
import { Markdown } from '@app/lib/markdown.jsx';
import { useDue } from '@app/lib/useDue.js';
import { num, aiLabelOf, DECISION_KIND, outcomeTone, clock, extOf, fileSize, outcomeLabel, shortWhen } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { LOCKED_LONG, isGone, lockedText } from '@app/lib/locked.js';
import { tSlots } from '@app/lib/tSlots.jsx';
import { flowDoneNote } from '@app/lib/flow.js';
import { setDecisionView, useDecisionView } from '@app/lib/decisionView.js';
import { canCheckReflect, cardReflectLinks, reflectLine } from '@app/lib/reflectCheck.js';
import { BUSY_MIN_MS } from '@app/lib/busy.js';
import { useBackRead } from '@app/lib/appNotice.js';
import { settled } from '@app/lib/failure.js';
import { Avatar, Busy, ConfirmSheet, Icon, RefreshButton, RetryButton, Sheet, SheetAction, errorText, haptic, useLongPress } from './parts.jsx';
import { QuestionText } from './QuestionText.jsx';
import { imageAttachment, pictureBox, sniffImageBytes } from './imagePreview.js';
import { holdPicture, keepPicture, pictureOf } from './pictureCache.js';
import { mentionPerson, authorOf, fetchReplySource, legacyBotAuthor, peekReplySource, replyable, replyHead } from './replyHead.js';
import { botCallStateText, botHeldText, botAuthorName, botFailureText, callAgainOver, canCallBotAgain, canStopBotCall, botNameOf, requestByLabel, svcNameOf, botSkippedText } from '@core/botName.mjs';
import { isLiveCall, stopBots } from '@app/lib/statusLine.js';
import { onWeb, useWebCalls } from '@app/lib/botDoing.js';
import { canAskConsent, filesToAsk } from '@app/lib/botConsent.js';
import { stopRun, svcCallRows } from '@app/lib/serviceBots.js';
import { sourceEdited } from '@app/lib/msgEdit.js';
import { SWIPE_TOUCH, useSwipeReply } from '@app/lib/swipeReply.js';
import { RowShift } from '@app/lib/rowShift.js';
import { useUnsentReplies } from '@app/lib/unsentMarks.js';
import '@app/ui/unsentMark.css';
import { threadCopyLabel } from '@app/lib/outbox.js';
import { showsMentionAll } from '@app/lib/mentions.js';
import { emptied, onlyFiles, useThreadFiles } from '@app/lib/threadFiles.js';
import { hideBlockedAuthor } from '@core/content.mjs';
import { shownName, shownTargets } from '@core/displayNames.mjs';
import { roomBotPost, systemLine } from '@core/systemText.mjs';
import { roomWord } from '@core/roomTerms.mjs';
import { consultNotes, questionStateText } from '@app/lib/questionStates.js';
import { messageText } from '@core/l10n.mjs';
import { parseActivityDraft } from '@app/lib/activityDraft.js';
import { plainPreview } from '@core/notificationPreview.mjs';
import { askedLine, consultAnswerErrorKey, consultOf, sameAnswer } from '@app/lib/consultView.js';
import { forgetQuickAttempt, quickAttemptOf, quickAttemptSettled, quickDecisionFor, quickReasonLocked } from '@app/lib/quickDecision.js';
import { activityPlainText } from '@core/activityRequest.mjs'; // 고른 글의 투표·사다리 블록은 "[투표 제안]"으로
import { postActivity } from './aiConsent.js';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
// 게임 카드는 따로 받아요(게임 화면 덩어리, 한가할 때 미리 받음).
const GameCard = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameCard, where: 'gameCard' });
import { LadderCard } from './Ladder.jsx';
import { PollCard } from './Poll.jsx';

import ActivityPreview from './ActivityPreview.jsx';
import HandoffCard from './HandoffCard.jsx';
import FileName from '@app/ui/FileName.jsx';
import FileList, { VideoCard } from './FileList.jsx';
import { videoAttachment } from './videoLook.js';
import { Fold } from './leave.jsx';
import { SvcFace, SvcHead, SvcRunCard } from './SvcMessage.jsx';
import { Fence } from './Fence.jsx';
import { ServiceCards, Sources } from './MessageLinks.jsx';

// label 은 사전 키예요(그릴 때 t 로 읽음).
const KIND = {
  question: { label: 'mobile.message.kindQuestion', icon: 'Question', tone: 'accent' },
  ai_draft: { label: 'mobile.message.kindBotReply', icon: 'Bot', tone: 'violet' },
  ai_note: { label: 'mobile.message.kindBotNote', icon: 'Bot', tone: 'violet' },
  redraft: { label: 'chat.msg.reResearch', icon: 'Refresh', tone: 'accent' },
  decision_request: { label: 'chat.msg.dkRequest', icon: 'Flag', tone: 'warn' }, // 시안 m.room 판정 카드: 깃발 + 판정 요청 · 오른쪽 기한
  decision: { label: 'chat.msg.decision', icon: 'CheckAll', tone: 'ok' },
};
// 판정 단추(서버 값 approve·conditional·reject): 단추 글 = 결과 글(U-103). 기술 검토면 [가능][조건부 가능][불가], 의견 검토면 [동의][조건부 동의][반대]
export const OUTCOMES = ['approve', 'conditional', 'reject'];

export function Quotes({ quotes, people = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!quotes?.length) return null;
  return (
    <div className="quotes">
      <button type="button" className="quotes-toggle" onClick={() => { haptic('select'); setOpen(!open); }} aria-expanded={open}>
        <Icon.Chevron open={open} size={13} />
        {open ? t('mobile.message.quotesCollapse') : t('misc.quote.selected', { n: quotes.length })}
      </button>
      <Fold open={open}>
        <ul className="quote-list">
          {quotes.map((q, i) => (
            <li key={i} className="quote">
              <span className="quote-who">{svcNameOf(q) || (q.ai ? botAuthorName(q.author, people?.get(q.authorId), t) : q.author)}</span>
              <span className="quote-text">{activityPlainText(q.text, t)}</span>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}

// 판정이 끝난 카드의 [접기]·[숨기기](Mac 판정 카드와 같이 이 기기에만 기억, @app/lib/decisionView.js). 숨긴 카드는 채널 정보의 "판정 기록"에서 다시 보여요
function DecisionTools({ roomId, id, folded }) {
  const { t } = useT();
  const [askHide, setAskHide] = useState(false);
  return (
    <span className="decision-corner">
      <button type="button" className="link-btn" aria-expanded={!folded} onClick={() => { haptic('tap'); setDecisionView(roomId, id, folded ? '' : 'folded'); }}>{folded ? <Icon.Right size={12} /> : <Icon.Down size={12} />}{folded ? t('chat.msg.expand') : t('chat.msg.collapse')}</button>
      <button type="button" className="link-btn" onClick={() => { haptic('tap'); setAskHide(true); }}><Icon.Close size={12} />{t('chat.msg.hide')}</button>
      <ConfirmSheet open={askHide} onClose={() => setAskHide(false)} title={t('chat.msg.hideCardAsk')} onConfirm={() => { setAskHide(false); setDecisionView(roomId, id, 'hidden'); }} />
    </span>
  );
}

// [다시 조사 요청](Mac 판정 카드·다시 조사 창과 같은 글): 메모를 적어 내 봇(작업 공간 에이전트)이 답을 다시 쓰게 해요. 질문이 바뀐 카드는 그 말을 먼저 채워 둬요
function RedraftButton({ m, onRedraft, primary = false }) {
  const { t } = useT();
  const updated = !!m.meta?.outdatedQuestion;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const start = () => { haptic('tap'); setNote(updated ? t('room.dlg.redraftNote') : ''); setError(''); setOpen(true); };
  return (
    <>
      <RetryButton className={primary ? 'btn' : 'btn text decide-redraft'} onClick={start}>{primary ? t('chat.msg.reResearchEdited') : t('ai.chat.reresearch')}</RetryButton>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('room.dlg.redraftTitle')}>
        <p className="sheet-note">{t('room.dlg.redraftDesc')}</p>
        <textarea className="decide-note" rows={3} maxLength={5000} autoFocus aria-label={t('room.dlg.redraftTitle')} placeholder={t('room.dlg.redraftEx')} value={note} onChange={(e) => setNote(e.target.value)} />
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" onClick={() => { haptic('tap'); setOpen(false); }}>{t('common.cancel')}</button>
          <Busy className="btn lg primary" disabled={!note.trim()} busyLabel={t('room.dlg.requesting')} onClick={async () => { await onRedraft(m, note.trim()); setOpen(false); }} onError={(e) => setError(errorText(e))}>{t('room.dlg.request')}</Busy>
        </div>
      </Sheet>
    </>
  );
}

// 판정 카드(B5): 세 단추만 바로 보여요(누르면 바로 판정, 지금과 같음). 메모는 [메모 남기기]를 누른 뒤에 칸이 열려요.
// 조건부는 조건을 꼭 적어요(Mac 과 같음): 메모 없이 누르면 보내지 않고 조건을 적는 칸을 열어요.
export function DecisionForm({ m, onDecide, onRedraft = null }) {
  const { t } = useT();
  const [note, setNote] = useState('');
  const [noting, setNoting] = useState(false);
  const [needCond, setNeedCond] = useState(false);
  const [error, setError] = useState('');
  const kind = m.meta?.decisionKind || 'tech';
  const decide = (outcome) => {
    if (outcome === 'conditional' && !note.trim()) { haptic('tap'); setNoting(true); setNeedCond(true); return Promise.resolve(); }
    return onDecide(m, outcome, note.trim()).then(() => { setError(''); haptic('ok'); });
  };
  return (
    <div className="decide">
      <div className="decide-btns">
        {OUTCOMES.map((outcome) => { const label = outcomeLabel(kind, outcome); return (
          <Busy key={outcome} className={`btn decide-btn ${outcome}`} onClick={() => decide(outcome)} onError={(e) => setError(e.message)}>
            <span>{label}</span>
          </Busy>
        ); })}
      </div>
      {noting ? <textarea className="decide-note" rows={2} maxLength={500} autoFocus placeholder={needCond ? t('chat.msg.noteCond') : t('mobile.message.notePh')} aria-label={t('mobile.message.noteAria')} value={note} onChange={(e) => setNote(e.target.value)} /> : null}
      {!noting || onRedraft ? (
        <div className="decide-more">
          {!noting ? <button type="button" className="link-btn decide-add-note" onClick={() => { haptic('tap'); setNoting(true); }}><Icon.Edit size={14} />{t('mobile.message.addNote')}</button> : null}
          {/* [다시 조사 요청]: 내 봇이 답을 다시 쓰게 해요(채널에 요청 줄이 남음, Mac 과 같음) */}
          {onRedraft ? <RedraftButton m={m} onRedraft={onRedraft} /> : null}
        </div>
      ) : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </div>
  );
}

// 질문 카드에서 바로 판정(Mac 질문 카드와 같은 동작, @app/lib/quickDecision.js): 사유 한 줄을 적고 판정 단추를 누르면 바로 보내요(판정 카드처럼 누르면 바로 판정).
// 사유는 그 질문의 스레드 답글로 남고 그 답으로 판정해요(답하기 → 판정 카드의 긴 길과 같은 기록). 답글만 올라가고 판정이 실패했으면 판정만 다시 보내요.
// waiting: 아직 답하지 않은 질문(내 차례). request: 시도에 든 판정 요청 글(받아 둔 것). 그 요청이 판정되면(판정 카드·다른 기기) 이 칸을 거두고 시도를 버려요.
// [취소]: 진행 중인 시도를 버려요(Mac 질문 카드의 [취소]와 같음). 답글이 이미 올라갔으면 판정 카드에서 판정하면 돼요.
/** 받은 질문 카드 오른쪽 위 ⋯: 드물게 쓰는 답하기(글로 · 작업 공간에서 검토 · 답하지 않기) */
function AskMore({ m, decide, onAnswer, onReview, onClose, toast }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const pick = (run) => () => { setOpen(false); run(); };
  return <>
    <button type="button" className="icon-btn ask-more" aria-label={t('chat.msg.answerMore')} aria-haspopup="dialog" onClick={() => { haptic('tap'); setOpen(true); }}><Icon.More size={20} /></button>
    <Sheet open={open} onClose={() => setOpen(false)} title={t('chat.msg.answerMore')}>
      {decide ? <SheetAction icon="Reply" onClick={pick(() => onAnswer(m))}>{t('chat.msg.replyInWords')}</SheetAction> : null}
      {onReview ? <SheetAction icon="Layers" sub={t('mobile.message.askMine')} onClick={pick(() => onReview(m.id))}>{t('mobile.wsScreen.reviewRequest')}</SheetAction> : null}
      {onClose ? <SheetAction icon="Close" onClick={pick(() => Promise.resolve(onClose(m)).catch((e) => toast?.(errorText(e), 'bad')))}>{t('mobile.message.dontAnswer')}</SheetAction> : null}
    </Sheet>
  </>;
}

export function QuickDecideForm({ m, roomId, names = [], me = '', waiting = true, request = null, onQuickDecide }) {
  const { t } = useT();
  const saved = quickAttemptOf(roomId, m.id);
  const [reason, setReason] = useState(() => saved?.reason || '');
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState(''); // 고른 판정(사유 시트가 열림)
  const [error, setError] = useState(() => (saved?.request ? t('chat.msg.quickPartial') : ''));
  const settled = !sending && quickAttemptSettled(saved, { request });
  useEffect(() => { if (settled) forgetQuickAttempt(roomId, m.id); }, [settled, roomId, m.id]);
  const kind = m.meta?.decisionKind || 'tech';
  const replied = !!saved?.request; // 답글은 이미 올라감(사유는 고칠 수 없고 판정만 보냄)
  // 답글을 보냈지만 응답을 받지 못함: 같은 사유로 다시 보내기만(고친 사유를 보내도 먼저 올라간 옛 답글로 판정되므로)
  const unconfirmed = !replied && !!saved?.unconfirmed;
  const cancel = () => { haptic('tap'); forgetQuickAttempt(roomId, m.id); setReason(''); setError(''); };
  const send = async (outcome) => {
    setSending(true);
    try {
      await onQuickDecide(m, outcome, reason);
      setError('');
      haptic('ok');
    } finally {
      setSending(false);
    }
  };
  if (settled || (!saved && !waiting && !sending)) return null;
  const close = () => { haptic('tap'); setPicked(''); };
  return (
    <div className="decide">
      <div className="decide-btns">
        {OUTCOMES.map((outcome) => (
          <button key={outcome} type="button" className="btn decide-btn" disabled={sending} onClick={() => { haptic('tap'); setPicked(outcome); }}><span>{outcomeLabel(kind, outcome)}</span></button>
        ))}
      </div>
      {error && !picked ? <p className="inline-error" role="alert">{error}</p> : null}
      {/* 응답을 받지 못한 시도: [취소]만 있으면 무엇을 취소하는지 몰라서, 카드에서도 까닭을 한 줄로 */}
      {unconfirmed && !error && !picked ? <p className="hint" role="status">{t('chat.msg.quickReasonLocked')}</p> : null}
      {saved && !picked ? <button type="button" className="link-btn decide-add-note" disabled={sending} onClick={cancel}>{t('common.cancel')}</button> : null}
      {/* 누른 판정의 사유는 시트에서(DP-25): 카드에는 단추 한 줄만 있고, 사유가 꼭 필요하다는 것을 시트가 바로 알려요 */}
      <Sheet open={!!picked} onClose={close} title={picked ? t('chat.msg.decideAs', { label: outcomeLabel(kind, picked) }) : ''}>
        <div className="decide-question"><QuestionText m={m} names={names} me={me} /></div>
        <label className="field-label" htmlFor={`why-${m.id}`}>{t('chat.msg.quickReason')}</label>
        <textarea id={`why-${m.id}`} className="decide-note" rows={3} maxLength={500} aria-label={t('chat.msg.quickReasonAria')}
          value={reason} disabled={quickReasonLocked(saved) || sending} onChange={(e) => setReason(e.target.value)} />
        <p className="hint">{t(unconfirmed ? 'chat.msg.quickReasonLocked' : 'chat.msg.quickHint')}</p>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" disabled={sending} onClick={close}>{t('common.cancel')}</button>
          <Busy className="btn lg primary" disabled={sending || !reason.trim()} onClick={() => send(picked).then(() => setPicked(''))}
            onError={(e) => setError(quickAttemptOf(roomId, m.id)?.request ? t('chat.msg.quickPartial') : errorText(e))}>{t('composer.send')}</Busy>
        </div>
      </Sheet>
    </div>
  );
}

// 협의 질문(선택지로 물은 것)의 답: 글로만 답하면 답으로 세지 않아 묻는 사람이 계속 기다렸어요. 판정 질문과 같은 단추 줄과 시트로 골라 보내요(Mac 은 ConsultCard.jsx).
// 서버가 받는 사람인지, 이미 답했는지, 묻는 글이 그사이 바뀌었는지(expectedRev)를 다시 봐요.
function ConsultForm({ m, consult, onSend }) {
  const { t } = useT();
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const option = consult.options.find((o) => o.label === picked);
  const close = () => { haptic('tap'); setPicked(''); };
  const pick = (label) => { haptic('tap'); setError(''); setPicked(label); };
  return (
    <div className="decide">
      <div className="decide-btns">
        {consult.options.map((o) => <button key={o.label} type="button" className="btn decide-btn" aria-label={`${t('flow.consult.option', { label: o.label })} ${o.text}`} onClick={() => pick(o.label)}><span>{t('flow.consult.option', { label: o.label })}</span></button>)}
        <button type="button" className="btn decide-btn" onClick={() => pick('other')}><span>{t('flow.consult.other')}</span></button>
      </div>
      <Sheet open={!!picked} onClose={close} title={picked === 'other' ? t('flow.consult.other') : picked ? t('flow.consult.option', { label: picked }) : ''}>
        {option ? <><p className="decide-q">{option.text}</p>{option.impact ? <p className="hint">{t('flow.consult.impact')}: {option.impact}</p> : null}</> : (
          <textarea className="decide-note" rows={3} maxLength={500} placeholder={t('flow.consult.otherReason')} aria-label={t('flow.consult.otherReason')} value={note} onChange={(e) => setNote(e.target.value)} />
        )}
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" onClick={close}>{t('common.cancel')}</button>
          <Busy className="btn lg primary" disabled={!option && !note.trim()} onClick={() => onSend(picked, option ? '' : note.trim()).then(() => { haptic('ok'); setPicked(''); })}
            onError={(e) => setError(t(consultAnswerErrorKey(e)))}>{t('flow.consult.sendAnswer')}</Busy>
        </div>
      </Sheet>
    </div>
  );
}

// 내가 보낸 협의 요청(Mac ConsultAnswer 의 묻는 사람 쪽): 기다리는 중·기한이 지남·닫았지만 새 요청을 못 보냄, 기한이 지났으면 [다시 묻기](다른 구성원을 골라 한 번 묻고 Mac 의 같은 길 ws.consultReask)
function ConsultWait({ m, asks, people, meId, canPost, reasking, onReask, toast }) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);
  const [to, setTo] = useState(null);
  const rows = asks || [];
  const closed = !!(m.meta?.closed || m.meta?.closedByServer || rows.some((x) => x.state === 'decisionClosed'));
  if (rows.some((x) => x.state === 'decided') || (closed && !reasking)) return null;
  const target = m.targetUserId ?? m.meta?.targets?.[0]?.userId;
  const name = people?.get(target)?.name || m.targetName || '';
  const due = m.meta?.dueAt ? Date.parse(m.meta.dueAt) : NaN;
  const overdue = Number.isFinite(due) && due < Date.now() && !reasking;
  const others = [...(people?.values() || [])].filter((x) => !x.disabled && x.userId !== meId && x.userId !== target);
  const can = canPost && !!onReask && (overdue || reasking) && others.length > 0;
  const reask = async () => {
    const r = await onReask(m.id, to.userId);
    if (!r?.answered && !r?.closed) toast?.(t('flow.consult.reaskDone', { name: to.name }));
    setTo(null);
  };
  return (
    <div className={`msg-pending-note ask-state${overdue || reasking ? ' warn' : ''}`} role="status">
      <Icon.Clock size={14} /><span>{t(reasking ? 'flow.consult.reaskLeft' : overdue ? 'flow.consult.overdue' : 'flow.consult.waiting', { name })}</span>
      {can ? <RetryButton aria-haspopup="dialog" onClick={() => { haptic('tap'); setPicking(true); }}>{t('flow.consult.reask')}</RetryButton> : null}
      <Sheet open={picking} onClose={() => setPicking(false)} title={t('flow.consult.reaskTo')}>
        {others.map((x) => <SheetAction key={x.userId} sub={x.role || ''} onClick={() => { setPicking(false); setTo(x); }}>{x.name}</SheetAction>)}
      </Sheet>
      <ConfirmSheet open={!!to} onClose={() => setTo(null)} title={to ? t('flow.consult.reaskConfirm', { name: to.name }) : ''} danger={false} confirm={t('flow.consult.reaskGo')} onConfirm={reask} onError={(e) => toast?.(errorText(e), 'bad')} />
    </div>
  );
}

// 사진 자리는 받기 전·받는 중·받은 뒤(그리고 보내는 중)가 모두 같은 크기예요: 그림이 와도 대화가 밀리지 않아요(크기 규칙은 mobile.css .image-preview).
// 글에 실린 가로세로로 그림 모양대로 칸을 잡고(imagePreview.js pictureBox), 옛 글처럼 값이 없으면 보통 칸 그대로예요.
function ImagePreview({ room, roomId, file, active, pending, tile = false, shot, onOpen }) {
  const { t } = useT();
  const element = useRef(null);
  const ready = () => pictureOf(file.id, !!room.content?.deletedFiles?.has(String(file.id)));
  const [image, setImage] = useState(ready);
  const [failed, setFailed] = useState(''); // '' | 'again'(다시 받아 볼 수 있음, 그림 자리에 ↻) | 'never'(이 폰이 그릴 수 없거나 지워진·볼 수 없는 그림, 누르면 보기 화면)
  const [again, setAgain] = useState(false); // ↻ 를 눌러 다시 받는 중
  const loadRef = useRef(null);
  const hold = useRef({}); // 지금 붙들고 있는 사진과 놓는 함수
  // 보일 사진을 바꿔요. 그려질 때까지 기다리지 않고 바로 붙들어야, 사진이 많은 방에서 새 사진이 그려지기 전에 버려지지 않아요.
  const show = (next) => {
    if (next && next === hold.current.image) return;
    const { off } = hold.current;
    hold.current = next ? { image: next, off: holdPicture(next) } : {};
    off?.();
    setImage(next);
  };
  useEffect(() => () => { hold.current.off?.(); hold.current = {}; }, []);
  useEffect(() => {
    let alive = true;
    let observer;
    const had = ready();
    show(had);
    setFailed('');
    if (had || !active || pending) return;
    const load = async () => {
      try {
        const { bytes } = await room.downloadFile(roomId, file.id);
        if (!alive) return;
        const mime = sniffImageBytes(bytes);
        if (!mime) { setFailed('never'); return; }
        show(keepPicture(file.id, new Blob([bytes], { type: mime })));
        setFailed('');
      } catch (e) {
        if (alive) setFailed(settled(e) ? 'never' : 'again');
      }
    };
    loadRef.current = load;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver((entries) => {
        if (alive && entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); load(); }
      }, { rootMargin: '160px' });
      observer.observe(element.current);
    } else load();
    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, [room, roomId, file.id, active, pending]); // eslint-disable-line react-hooks/exhaustive-deps

  const box = tile ? null : pictureBox(file); // 묶음의 한 칸(FileList.jsx)은 칸을 채워요. 이름은 적지 않아요(D-27): 화면 읽기와 크게 보기의 제목에 있어요
  const retry = failed === 'again';
  const reload = async () => {
    if (again) return;
    setAgain(true);
    const since = Date.now();
    await loadRef.current?.();
    const left = BUSY_MIN_MS - (Date.now() - since);
    if (left > 0) await new Promise((done) => setTimeout(done, left));
    setAgain(false);
  };
  const down = useBackRead(element, retry, reload); // 끊긴 동안 ↻ 를 감추고, 다시 붙으면 보이는 사진만 한 번 다시 받아요
  return (
    <button ref={element} type="button" className={`image-preview${tile ? ' tile' : ''}${box ? ' sized' : ''}${box?.cut ? ` ${box.cut}` : ''}`} style={box?.style} disabled={pending} aria-busy={again || undefined} aria-disabled={(retry && down) || undefined} onClick={() => { if (retry && down) return; haptic('tap'); if (retry) void reload(); else onOpen(image?.blob); }} aria-label={retry ? t('chat.attachUi.reloadOf', { name: file.name }) : t('mobile.message.imageAria', { name: file.name })} data-shot={shot}>
      {/* 받는 동안은 그림 자리만큼의 뼈대(공용 .sk), 받지 못하면 같은 자리 가운데 ↻(카카오톡·iMessage 처럼, 누르면 다시 받음) */}
      {image && !failed ? <img src={image.url} alt="" onError={() => setFailed('never')} /> : retry ? (
        <span className="image-preview-state retry" aria-hidden="true">{down ? null : <span className="picture-retry-disc">{again ? <i className="spin icon-spin"><Icon.Refresh size={20} /></i> : <Icon.Refresh size={20} />}</span>}</span>
      ) : failed ? (
        <span className="image-preview-state failed">{t('mobile.message.previewFailed')}</span>
      ) : <span className={`image-preview-state${pending ? '' : ' sk'}`} aria-label={pending ? undefined : t('mobile.message.previewLoading')} role={pending ? undefined : 'img'} />}
    </button>
  );
}

// shot: 넘겨 보기가 닫힐 때 돌아올 칸을 찾는 이름표(글 번호:파일 번호, @app/lib/shots.js)
// pending: 보내는 중인 글의 첨부. 진짜 글과 같은 부품·같은 크기로 그려, 보내기가 끝나도 줄이 바뀌지 않아요(누르지는 않음).
function FileCard({ f, room, roomId, active, pending = false, tile = false, shot, onOpen }) {
  const { t } = useT();
  if (imageAttachment(f)) return <ImagePreview room={room} roomId={roomId} file={f} active={active} pending={pending} tile={tile} shot={shot} onOpen={onOpen} />;
  if (videoAttachment(f)) return <VideoCard f={f} saved={room.content?.lookOf?.(f.id)} pending={pending} tile={tile} shot={shot} onOpen={onOpen} />;
  if (pending) return <span className="file-card pending"><span className="file-icon" aria-hidden="true"><Icon.Clip size={20} /></span><span className="file-text"><FileName className="file-name" name={f.name} />{f.size != null ? <span className="file-meta">{fileSize(f.size)}</span> : null}</span></span>;
  const Glyph = f.image ? Icon.Doc : f.mime === 'application/pdf' ? Icon.Doc : Icon.Clip;
  const kind = f.image ? t('mobile.message.photo') : f.mime === 'application/pdf' ? 'PDF' : extOf(f.name); // 확장자가 없으면 크기만(Mac 첨부 칸과 같은 규칙)
  return (
    <button type="button" className="file-card" onClick={() => { haptic('tap'); onOpen(); }} aria-label={t('mobile.message.fileAria', { name: f.name, size: fileSize(f.size) })}>
      <span className={`file-icon${f.image ? ' image' : f.mime === 'application/pdf' ? ' pdf' : ''}`} aria-hidden="true">
        {f.image ? <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="M20.5 16l-5-5-8.5 8" /></svg> : <Glyph size={20} />}
      </span>
      <span className="file-text" aria-hidden="true">
        <FileName className="file-name" name={f.name} />
        <span className="file-meta">{[kind, fileSize(f.size)].filter(Boolean).join(' · ')}</span>
      </span>
      <Icon.Right size={16} className="file-go" />
    </button>
  );
}

// 답장 머리. 원문이 지금 받아 둔 범위 밖(아주 지난 글)이면 그 글 하나만 받아 와 이름·원문을 보이고,
// 받는 중이거나 받지 못했으면 "답장한 원문 보기" 로 둡니다. 누르면 방 화면이 원문 근처를 불러와 그 글로 갑니다.
// by: 이 답장 글. 답장을 쓴 뒤에 원문이 고쳐졌으면 이름 옆에 작은 "원문이 수정됨"을 붙입니다.
// answer: 봇 답(ai_draft)이 답한 질문(Mac 과 같은 "○○ 질문에 대한 답"). 원문을 받지 못했거나 볼 수 없는 글이면 줄을 두지 않아요(Mac 과 같음).
function ReplyHead({ room, roomId, id, known, by, onJump, people = null, answer = false }) {
  const { t } = useT();
  const authors = room.blockedUserIds;
  const [fetched, setFetched] = useState(() => (known ? null : peekReplySource(room, roomId, id) ?? null));
  useEffect(() => {
    if (known) return undefined;
    let alive = true;
    fetchReplySource(room, roomId, id).then((x) => { if (alive) setFetched(x); }).catch(() => {});
    return () => { alive = false; };
  }, [room, roomId, id, known, authors]);
  const source = authors ? hideBlockedAuthor(known || fetched, authors) : (known || fetched);
  if (answer && (!source || isGone(source))) return null;
  const head = replyHead(source, source ? lockedText(source) : '', by, source ? people?.get(source.authorId) : null, t);
  // 글 줄의 답장 머리는 시안(m-quote)처럼 이름만(굵게) 두고, 화면 읽기에는 "○○에게 답장"을 그대로 읽어요.
  const named = source && !source.concealed && !(source.locked === 'gone' && !source.deleted); // replyHead 가 "○○에게 답장" 으로 쓰는 경우: 이름만 보여요
  const answerTo = answer && named ? t('chat.msg.answerTo', { name: authorOf(source, people?.get(source.authorId), t) }) : '';
  const inner = <><span className="reply-head-who">{answerTo || (named ? authorOf(source, people?.get(source.authorId), t) : head.who)}{head.edited ? <span className="reply-head-edited">{sourceEdited()}</span> : null}</span><span className="reply-head-text">{head.text}</span></>;
  if (!head.open) return <div className="reply-head">{inner}</div>;
  return (
    <button type="button" className="reply-head" onClick={() => { haptic('tap'); onJump(id, source); }} aria-label={t('mobile.message.replyAria', { who: answerTo || head.who, text: head.text })}>{inner}</button>
  );
}

// 내가 보낸 질문 아래: 받은 사람마다 지금 누가 어떻게 답할지 한 줄(Mac Message.jsx QuestionState 와 같은 글)
// 받은 사람이 직접 답하는 줄이 따로 있는 동안 되풀이하지 않는 내 상태(Mac QUIET_MINE), 내 에이전트로 다시 조사할 수 있는 상태(Mac RESEARCHABLE)
const QUIET_MINE = new Set(['awaitingReply', 'human', 'manual']);
const RESEARCHABLE = new Set(['failed', 'limited']);
/**
 * 질문 아래 받은 사람마다 한 줄(Mac QuestionState 와 같은 글·같은 단추). 나에게 온 줄(toMe)에는 이 Mac 에서 할 수 있는 일:
 * 조사하지 못했으면 [다시 조사], 차례를 기다리면 [취소], 답 초안이 준비됐으면 [확인하기](작업 공간), 내 판정이 남았으면 [판정하러 가기].
 * acts: { retry(id), cancel(id), draft() } — 내 Mac 이 그 일을 할 수 있을 때만(info.qMarks)
 */
function AskStates({ m, rows, dm, meId = 0, quiet = false, acts = null, toast = null, onJump }) {
  const { t } = useT();
  const say = (e) => toast?.(errorText(e), 'bad');
  return rows.map(({ userId, name, state, why, outcome, choice, requestId }) => {
    const toMe = !!meId && userId === meId;
    if (toMe && quiet && QUIET_MINE.has(state)) return null;
    const named = shownName(name || m.targetName, t);
    const who = named || t('chat.msg.owner');
    const done = state === 'answered' || state === 'decided';
    const text = state === 'answered' ? (toMe ? t('chat.msg.qs.answeredMe') : t('chat.msg.qs.answered', { who }))
      : state === 'decided' ? `${toMe ? t('chat.msg.qs.decidedMe') : t('chat.msg.qs.decided', { who })} · ${outcomeLabel(m.meta?.decisionKind || 'tech', outcome, choice)}`
        : state === 'outdatedDecision' ? (toMe ? t('chat.msg.qs.outdatedMe') : t('chat.msg.qs.outdated', { who }))
          : state === 'decision' && toMe && requestId ? t('chat.msg.qs.decisionMe')
            : state === 'review' && toMe ? t('chat.msg.qs.reviewMe')
              : questionStateText({ state, why }, { toMe, who, whoMid: named || t('chat.msg.ownerMid'), leftWhere: roomWord(dm, '을/를', t), dm }); // hangul-ok: josa arg of the core helper
    if (!text) return null;
    return (
      <div key={userId} className="msg-pending-note ask-state">
        {done ? <Icon.Check size={14} /> : <Icon.Clock size={14} />}<span>{text}</span>
        {state === 'outdatedDecision' && requestId && onJump ? <button type="button" className="link-btn" onClick={() => onJump(requestId)}>{t('chat.msg.qs.viewCard')}</button> : null}
        {state === 'decision' && toMe && requestId && onJump ? <button type="button" className="link-btn" onClick={() => onJump(requestId)}>{t('chat.msg.qs.goDecide')}</button> : null}
        {state === 'review' && toMe && acts?.draft ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); acts.draft(); }}>{t('chat.msg.qs.openDraft')}</button> : null}
        {toMe && RESEARCHABLE.has(state) && acts?.retry ? <RetryButton onClick={() => acts.retry(m.id)} onError={say}>{t('ai.chat.reresearch')}</RetryButton> : null}
        {toMe && state === 'queued' && acts?.cancel ? <Busy className="btn sm" onClick={() => acts.cancel(m.id)} onError={say}>{t('common.cancel')}</Busy> : null}
      </div>
    );
  });
}

/**
 * @param {object} p
 * @param {object} p.m 푼 글
 * @param {object} p.me 나 { id, name }
 * @param {string[]} p.names 멘션으로 칠할 이름: 구성원 이름과 그 사람의 봇 표기(replyHead.js 의 mentionNames)
 * @param {Map<number, object>} p.byId 받아 둔 글(답장 원문을 찾음)
 * @param {Map<number, object>} p.people 구성원 번호 → 프로필(아바타 색·사진)
 * @param {boolean} p.cont 바로 앞 글과 같은 사람이 이어 쓴 글(이름·아바타·시각 생략)
 * @param {boolean} p.afterDraft 판정 요청 카드의 바로 앞 글이 이 요청의 봇 답(meta.draftId)일 때만 머리를 빼요
 * @param {boolean} p.replyAbove 바로 위 글에 답한 글(답장 머리를 그리지 않음, 원칙 6장 "바로 위 글을 다시 인용하지 않음")
 * @param {{ question?: boolean, decision?: boolean }} p.mine 이 글이 나를 기다리는지(my-turn 기준)
 * @param {object[]|null} p.asks 내가 보냈거나 나에게 온 질문이면 받은 사람마다의 상태(@app/lib/questionStates.js)
 * @param {object|null} p.askActs 나에게 온 질문 줄의 내 Mac 일 { retry, cancel, draft }(AskStates)
 */
// 보내는 중인 글이 이 시간(ms)을 넘으면 "보내는 중"이라고 글로도 알려요(그 전에는 흐림 + 시계만).
// 봇이 에이전트 결과를 받는 사람에게 맞춰 다시 쓴 글(에이전트 → 봇 → 채널): 원문을 접어 붙여요(Mac 과 같은 글, 펼치면 보기만).
// meta.relay 는 core/content.mjs 가 푼 { original } 또는 못 풀었으면 { locked }.
function RelayOriginal({ m, names, me, includeAll }) {
  const { t } = useT();
  if (!m.authorIsAi || !m.meta?.relay) return null;
  return (
    <details className="relay-original">
      <summary>{t('chat.msg.relayOriginal')}</summary>
      {typeof m.meta.relay.original === 'string' ? <Markdown text={m.meta.relay.original} names={names} me={me.name} includeAll={includeAll} /> : <p className="msg-locked">{t('chat.msg.relayLocked')}</p>}
    </details>
  );
}

/**
 * @param {object} p.m 푼 글. 보내는 중인 내 글은 번호(id)가 없고 cid·pending('sending'|'failed')·pendingError 가 있어요(@app/lib/outbox.js 의 pendingMessage).
 * @param {(cid: string) => void} p.onRetry 보내지 못한 글 다시 보내기 · p.onDiscard 지우기
 */
// 답하지 못한 봇을 같은 글로 다시 부르는 ↻(실패 줄 끝, Mac Message.jsx CallAgain 과 같음)
export function CallAgain({ room, roomId, messageId, userId, files, members, meId, onError }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const meta = canAskConsent(members, userId) && await room.authorizeBotCalls({ userId: meId, roomId, meta: { aiMentions: [userId] }, files, members }); // 그사이 허용을 거뒀으면 먼저 물어요
      await room.api('POST', `/api/rooms/${roomId}/messages/${messageId}/bot-again`, { userId, ...(meta?.aiFiles === false ? { files: false } : {}) });
    } catch (e) { if (e?.code === 'consent_declined') return; if (callAgainOver(e?.code)) setOver(true); else onError(e); } finally { setBusy(false); }
  };
  if (over) return null;
  return <RefreshButton className="call-again" size={16} label={t('bots.core.callAgain')} busy={busy} onClick={run} />;
}

// 봇 호출의 진행 줄(Mac Message.jsx MentionProgress·RememberedLines 와 같은 문구·규칙, docs/features.md "봇"):
// 답하지 못한 까닭과 해결 방법, 걸어 둔 호출의 [이어 하기], 내 봇 답 아래 "기억했어요 · [취소]"
// liveInStatus: 대화방 본문에서는 답변 대기·준비 중을 입력칸 위 상태 줄(RoomScreen .status-line, @app/lib/statusLine.js)에 맡겨요(스레드는 글 아래 그대로).
function BotLines({ m, room, roomId, people, meId, features, canPost, remembered, onForget, toast, liveInStatus = false }) {
  const { t } = useT();
  const fail = (e) => toast?.(errorText(e, t('mobile.message.tryLater')), 'bad');
  const states = m.meta?.aiMentionStates;
  const webNow = useWebCalls(roomId, m.id);
  const rows = !states || m.pending ? [] : (m.meta.aiMentions || []).map((id) => {
    const state = states[id];
    if (!state || state === 'answered' || state === 'held') return null;
    const member = people?.get(id);
    const offline = !member || member.disabled || !['online', 'busy'].includes(member.aiMentionStatus);
    const why = state === 'failed' ? botFailureText(m.meta?.aiMentionFailures?.[id], { owner: member, platform: aiLabelOf(m.meta?.aiMentionFailedOn?.[id] || member?.ai) || member?.ai || '', mine: id === meId, asked: !m.authorIsAi && m.authorId === meId }, t) : '';
    if (liveInStatus && !why && !offline && isLiveCall(state)) return null; // 지나가는 상태라 글 아래 줄이 생겼다 없어지며 목록이 움직이지 않게
    const label = why || ((state === 'pending' || state === 'working') && offline ? t('chat.msg.botWaiting') : state === 'pending' ? t('chat.msg.waitingReply') : botCallStateText(state, { owner: member, mine: id === meId, chain: !!m.authorIsAi || m.meta?.botContinued > 0, web: onWeb(webNow, id, m.id) }, t));
    if (!label) return null;
    const line = `${member ? botNameOf(member, t) : t('chat.msg.bot')} · ${label}`;
    if (canPost && !(offline && isLiveCall(state)) && canStopBotCall(m, id, { meId, features })) return <div key={id} className="bot-line" role="status"><span>{line}</span><Busy className="btn sm text" onError={fail} onClick={() => stopBots(room.api.bind(room), roomId, { calls: [{ messageId: m.id, userId: id }] })}>{t('bots.core.chainStop')}</Busy></div>;
    if (!canPost || !canCallBotAgain(m, id, { meId, features })) return <p key={id} className={`bot-line${why ? ' warn' : ''}`} role="status">{line}</p>;
    return <div key={id} className={`bot-line${why ? ' warn' : ''}`} role="status"><span>{line}</span><CallAgain room={room} roomId={roomId} messageId={m.id} userId={id} files={filesToAsk(m)} members={[...(people?.values() || [])]} meId={meId} onError={fail} /></div>;
  }).filter(Boolean);
  // 봇 글이 불렀지만 서버가 뺀 봇과 그 까닭(Mac 과 같은 문구)
  const skipped = m.pending || !Array.isArray(m.meta?.botCallsSkipped) ? [] : m.meta.botCallsSkipped.map(({ userId, why }) => {
    const text = botSkippedText(why, t);
    const member = people?.get(userId);
    return text ? <p key={`skip-${userId}`} className="bot-line warn" role="status">{member ? botNameOf(member, t) : t('chat.msg.bot')} · {text}</p> : null;
  }).filter(Boolean);
  rows.push(...skipped);
  // 부른 서비스 봇의 일이 카드 없이 기다리거나 끝난 까닭
  rows.push(...svcCallRows(m, { meId, features }).map((c) => {
    const cls = `bot-line${c.bad ? ' warn' : ''}`;
    if (!c.stop || !canPost) return <p key={`svc-${c.run}`} className={cls} role="status">{c.text}</p>;
    return <div key={`svc-${c.run}`} className={cls} role="status"><span>{c.text}</span><Busy className="btn sm text" busyLabel={t('chat.room.stopping')} onError={fail} onClick={() => stopRun(room.api.bind(room), c.run)}>{t('bots.core.chainStop')}</Busy></div>;
  }));
  const held = m.meta?.botHeld === true;
  const mineLines = m.authorIsAi && m.authorId === meId ? remembered || [] : [];
  if (!rows.length && !held && !mineLines.length) return null;
  return (
    <div className="bot-lines">
      {rows}
      {held ? (
        <div className="bot-line held" role="status"><span>{botHeldText(m.meta, t)}</span>
          {canPost ? <Busy className="btn sm" onError={fail} onClick={() => room.api('POST', `/api/rooms/${roomId}/messages/${m.id}/bot-continue`, {})}>{t('bots.core.continue')}</Busy> : null}
        </div>
      ) : null}
      {mineLines.map((l) => (
        <div key={l.id} className="bot-line remembered"><Icon.Bookmark size={14} /><span>{t('bots.core.remembered')}: {l.text}</span>
          {onForget ? <Busy className="btn sm text" onError={fail} onClick={() => onForget(l.id)}>{t('common.cancel')}</Busy> : null}
        </div>
      ))}
    </div>
  );
}

/** 방을 연 뒤(0.8초가 지나 자리가 잡힌 뒤)에 오간 글인지. 열자마자 받아 온 글은 움직이지 않아요. */
export const justCame = (openedAt) => !!openedAt && Date.now() - openedAt > 800;

/** 반응 줄. 처음 그릴 때(방을 열거나 지난 글을 읽음) 있던 반응은 그대로 두고, 그린 뒤에 새로 붙은 것만 톡 나타나요(.enter, Mac 의 Reactions 와 같음). */
export function Reactions({ m, ...rest }) {
  const first = useRef(null);
  first.current ??= new Set((m.reactions || []).map((r) => r.emoji));
  if (!m.reactions?.length) return null;
  return (
    <div className="reactions">
      {m.reactions.map((r) => <ReactionChip key={r.emoji} m={m} r={r} fresh={!first.current.has(r.emoji)} {...rest} />)}
    </div>
  );
}

/** 반응 칩 하나. 길게 누르기는 글 줄의 길게 누르기(메시지 시트)로 올라가지 않게 여기서 멈춰요. */
function ReactionChip({ m, r, me, fresh = false, onReact, onReactors }) {
  const { t } = useT();
  const on = r.users.some((u) => u.id === me.id);
  const tap = () => { haptic('select'); onReact(m, r.emoji); };
  const press = useLongPress(() => onReactors?.(m, r), { onTap: tap });
  const own = (fn) => (e) => { e.stopPropagation(); fn(e); };
  const handlers = onReactors ? Object.fromEntries(Object.entries(press).map(([k, fn]) => [k, own(fn)])) : { onClick: tap };
  return (
    <button type="button" className={`reaction${on ? ' on' : ''}${fresh ? ' enter' : ''}`} {...handlers} aria-pressed={on} aria-label={t('mobile.message.reactionAria', { emoji: r.emoji, n: r.users.length, names: r.users.map((u) => u.name).join(', ') })}>
      <span className="reaction-emoji">{r.emoji}</span><span className="reaction-n">{num(r.users.length)}</span>
    </button>
  );
}

/** 판정 요청 머리의 기한: 받은 질문 목록과 같은 짧은 글(긴 글은 '판정 요청'까지 두 줄로 꺾음), 열어 둔 채 지나면 말과 색이 바뀌어요. 화면 낭독은 온 글 */
function KindDue({ dueAt }) {
  const due = useDue(dueAt);
  return due ? <time className={`kind-due${due.tone ? ` ${due.tone}` : ''}`} role="text" aria-label={due.label}>{due.brief}</time> : null;
}

// 채널 안내 한 줄(들어옴·나감·설정 바뀜·차단한 사람의 글·지운 글): 사람의 글이 아니라서 왼쪽(남의 글)·오른쪽(내 글) 어디에도 두지 않고
// 대화 칸 가운데 흐린 한 줄(Mac Message.jsx EventLine 과 같은 모양). 답글이 달려 있으면 그 아래 스레드 줄도 가운데.
function CenterLine({ id, children, after = null }) {
  return (
    <div className="msg-center" id={id != null ? `m-${id}` : undefined}>
      <p className="msg-center-line">{children}</p>
      {after}
    </div>
  );
}

// 같은 사람이 이어서 바꾼 채널 설정(@app/lib/settingRuns.js): 한 줄로 묶어 두고, 누르면 바로 아래에 하나씩 펼쳐요(Mac SettingsRun 과 같음)
export function SettingsRun({ run, open, onToggle }) {
  const { t } = useT();
  const last = run.list[run.list.length - 1];
  return (
    <div className="msg-center" id={open ? undefined : `m-${last.id}`}>
      <button type="button" className="msg-run-row" aria-expanded={open} onClick={() => { haptic('tap'); onToggle(); }}>
        <span>{t('system.settingsRun', { name: last.authorName, n: run.count })}</span><Icon.Chevron size={14} open={open} />
      </button>
    </div>
  );
}

// 판정한 뒤 판정 요청 카드 아래쪽(Mac DecisionCard 의 decision-result 와 같은 내용·차례): 메모, 판정한 사람 · 시각, 판정에 붙인 첨부,
// 티켓 초안([티켓 초안]·[초안을 복사]), 반영 확인과 스레드에 반영 결과 올리기. 닫힌 요청(superseded·closed)에는 없어요.
// post: 이 요청의 판정 글(첨부가 거기 붙어 있어요). hasAi: 이 채널의 작업 공간을 쓸 수 있는지(Mac 의 hasAi, 티켓 초안·반영 확인은 작업 공간 입력칸을 채워요).
function DecisionResult({ m, room, roomId, me, names, byId, post, active, canPost, hasAi, onTicket, onFile }) {
  const { t } = useT();
  const d = m.decision;
  const [reflectAsked, setReflectAsked] = useState(false);
  const [reflectText, setReflectText] = useState(null);
  const posting = useRef(false);
  const links = hasAi && onTicket ? cardReflectLinks(m, (id) => byId?.get(id)) : [];
  const canReflect = !!onTicket && canCheckReflect(m, me.id, hasAi, links);
  const files = post?.meta?.files || [];
  // 제목과 같은 메모는 두 번 보이지 않게(Mac 의 noteShown)
  const asked = m.meta?.questionId ? askedLine(byId?.get(m.meta.questionId), t) : '';
  const title = String(d.title || m.meta?.title || '').trim();
  const note = d.note && (asked || d.note.trim() !== title) ? d.note : '';
  const postReflect = async () => {
    const body = reflectText?.trim();
    if (!body || posting.current) return;
    posting.current = true;
    try { await onTicket(m, 'reflectPost', body); setReflectText(null); } catch { /* 알림 줄로 알렸어요. 적은 글은 그대로 둬요 */ } finally { posting.current = false; }
  };
  return (
    <div className="decision-result">
      {note ? <Markdown text={d.replyTruncated ? `${note}…` : note} names={names} me={me.name} /> : null}
      <p className="decision-by">{shownName(d.decidedByName, t)} · {clock(d.createdAt)}</p>
      {files.length ? <FileList files={files} card={(f, tile) => <FileCard f={f} tile={tile} shot={`${post.id}:${f.id}`} room={room} roomId={roomId} active={active} onOpen={(blob) => onFile(post, f, blob)} />} /> : null}
      {onTicket ? (
        <div className="decision-tools">
          {hasAi ? <Busy className="btn sm" onClick={() => onTicket(m, 'ai')}><Icon.Doc size={14} />{t('chat.msg.ticketDraft')}</Busy> : null}
          <Busy className="btn sm text" onClick={() => onTicket(m, 'copy')}><Icon.Copy size={14} />{t('chat.msg.copyDraft')}</Busy>
          {canReflect ? <Busy className="btn sm" onClick={() => onTicket(m, 'reflect').then((ok) => { if (ok === true) setReflectAsked(true); })}><Icon.Check size={14} />{t('chat.msg.confirmApplied')}</Busy> : null}
          {canReflect && reflectAsked && canPost && m.meta?.questionId && reflectText === null ? <button type="button" className="btn sm text" onClick={() => { haptic('tap'); setReflectText(reflectLine(links)); }}>{t('chat.msg.postResult')}</button> : null}
        </div>
      ) : null}
      {reflectText !== null ? (
        <div className="decision-reflect">
          <p className="hint">{t('chat.msg.enterStatus')}</p>
          <textarea className="decide-note" rows={2} maxLength={500} autoFocus aria-label={t('chat.msg.resultAria')} value={reflectText} onChange={(e) => setReflectText(e.target.value)} />
          <div className="sheet-actions">
            <button type="button" className="btn text" onClick={() => setReflectText(null)}>{t('common.cancel')}</button>
            <Busy className="btn primary" disabled={!reflectText.trim()} onClick={postReflect}>{t('chat.msg.postToThread')}</Busy>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// 판정 글(Mac 과 같은 가운데 한 줄 "○○ 님이 '질문'을 가능으로 판정했어요 · 메모"): 바로 앞이 그 요청 카드면 방 화면이 줄을 빼요(@app/lib/roomItems.js repeatsRequest).
// 판정에 붙인 첨부는 줄 아래에, 질문한 사람에게는 [작업 공간에서 이어가기].
// 제목은 무엇을 물었는지(질문이 화면에 있으면), 사유가 제목과 같으면 한 번만 보여요(판정 카드와 같은 규칙, MA4b-13·DM-99).
function DecisionLine({ m, room, roomId, me, byId, active, onFile, onProfile, onReviewDecision }) {
  const { t } = useT();
  const label = outcomeLabel(m.meta?.decisionKind || 'tech', m.meta?.outcome, m.meta?.choice);
  const asked = m.meta?.questionId ? askedLine(byId?.get(m.meta.questionId), t) : '';
  const title = asked || plainPreview(m.meta?.title);
  const note = !asked && sameAnswer(m.meta?.title, m.meta?.note) ? '' : plainPreview(m.meta?.note);
  const name = <b>{m.authorName}</b>;
  const who = m.authorId && onProfile ? <button type="button" className="center-who" onClick={() => { haptic('tap'); onProfile({ id: m.authorId, name: m.authorName }); }}>{name}</button> : name;
  const files = m.meta?.files || [];
  const resume = onReviewDecision && m.targetUserId === me.id && m.meta?.requestId && !['closed', 'superseded'].includes(m.meta.outcome)
    ? <button type="button" className="link-btn" onClick={() => { haptic('tap'); onReviewDecision(m.meta.requestId); }}>{t('mobile.wsScreen.resumeDecision')}</button> : null;
  const after = resume || files.length ? (
    <div className="center-after">
      {resume}
      {files.length ? <FileList files={files} card={(f, tile) => <FileCard f={f} tile={tile} shot={`${m.id}:${f.id}`} room={room} roomId={roomId} active={active} onOpen={(blob) => onFile(m, f, blob)} />} /> : null}
    </div>
  ) : null;
  return (
    <CenterLine id={m.id} after={after}>
      {tSlots(t, m.meta?.choice === 'reply' ? 'chat.msg.decidedReply' : 'chat.msg.decided', { who, label: <b>{label}</b> }, { title, labelText: label, note })}
    </CenterLine>
  );
}

function Message({ m, room, roomId, place = null, channel = '', canPublishActivity = false, canPost = true, toast = null, active = true, me, names, byId, people, letters = null, cont = false, replyAbove = false, afterDraft = false, stamp = true, root = false, mine = {}, asks = null, inThread = false, openedAt = 0, remembered = null, onForget = null, onMenu, onReply, onThread, onReact, onFile, onDecide, onQuickDecide = null, onConsult = null, onAnswer, onReviewDecision, onClose, onJump, onProfile, onRetry, onDiscard, onReactors = null, onSvcBot = null, blockedN = 1, svcPhoto = 0, decisionPost = null, taskIds = null, onOpenTask = null, onTicket = null, hasAi = false, onRedraft = null, askActs = null, consultOpinion = null, consultReasking = false }) {
  const { t } = useT();
  // 판정 카드 접기(Mac 과 같이 이 기기에만 기억, @app/lib/decisionView.js): 판정이 끝난 카드만 접어요
  const decisionView = useDecisionView(roomId);
  // 보내자마자 보이는 내 글(낙관적 보내기, Mac 과 같음): 말풍선 왼쪽에 도는 표시, 보내지 못하면 같은 자리에 ↻ | ✕(SendState.jsx).
  // 메뉴·반응·답장 밀기는 받은 뒤에 생겨요.
  const pending = m.pending || null;
  const failedReplies = useUnsentReplies(roomId, m.id);
  // 방금 오간 글만 살짝 떠오르며 나타납니다(ui/motion.css 의 .msg.fresh, Mac 과 같은 규칙).
  // 방을 연 직후 처음 그리는 글·위로 불러온 예전 글은 움직이지 않습니다: 방을 연 뒤 0.8초가 지났고, 만든 지 6초 안의 글만.
  const [fresh] = useState(() => justCame(openedAt) && Date.now() - Date.parse(m.createdAt || 0) < 6000);
  // 투표·사다리 블록이 본문에 그대로 든 글은 사람 글이어도 블록 대신 미리보기로 보입니다(올리기는 AI 글이거나 내 글일 때만).
  // 제안을 읽지 못한 블록(깨짐·여러 개)은 본문을 그대로 그리고, 마크다운이 블록 자리에 "투표 제안" 같은 짧은 표시를 보입니다.
  const parsedActivity = !m.deleted && !m.locked ? parseActivityDraft(m.body) : null;
  const activityPreview = parsedActivity?.kind ? parsedActivity : null;
  const activityPost = canPublishActivity && (m.authorIsAi || m.authorId === me.id) ? (payload) => postActivity(room, roomId, payload, [...(people?.values() || [])], toast) : null;
  // 왼쪽으로 밀어 답장: 길게 눌러 여는 메뉴의 "답장(인용)"과 같은 글에서만. 답장 지점을 넘을 때 가볍게 한 번 진동합니다.
  const swipe = useRef(null);
  const swipeOk = !!onReply && !inThread && !pending && replyable(m);
  swipe.current = swipeOk ? { onReply: () => onReply(m), onArm: () => haptic('tap') } : null;
  const [swipeRef, cancelSwipe] = useSwipeReply(swipe, SWIPE_TOUCH); // 손가락은 더 너그럽게(조금 비스듬해도, 덜 밀어도, 짧게 튕겨도 답장)
  const row = useRef(null);
  const setRow = useCallback((el) => { row.current = el; swipeRef(el); }, [swipeRef]);
  // 길게 눌러 메뉴가 열리면 밀기를 멈춥니다(밀기가 시작되면 손이 8px 넘게 움직여 길게 누르기는 이미 취소됨).
  const press = useLongPress(() => { cancelSwipe(); onMenu(m); });
  const attached = useThreadFiles(room, m); // 이 글의 파일. 스레드 답글을 채널에도 올린 사본이면 답글의 것(Mac 과 같음)
  // 본문의 @이름을 누르면 그 사람의 프로필(Mac 과 같음)
  const mentionedBy = (name) => mentionPerson(name, [...(people?.values() || [])]);
  const openMention = onProfile ? Object.assign((name) => { const p = mentionedBy(name); if (p) { haptic('tap'); onProfile({ id: p.userId, name: p.name }); } }, { can: (name) => !!mentionedBy(name) }) : undefined;
  if (m.kind === 'system' && m.meta?.event === 'room_bot') {
    // 채널 봇 글(server/src/roomBot.js): 봇 얼굴 · 봇 이름 · 문구(Mac Message.jsx RoomBotPost 와 같은 글, core/systemText.mjs roomBotPost).
    // 매크로 답은 "○○님의 /이름" 을 누르면 부른 메시지로 가요.
    const post = roomBotPost(m, t, { channel });
    const by = post.event === 'macro' && post.macro ? t('system.roomBot.macroBy', { name: post.caller, macro: post.macro }) : '';
    return (
      <article className={`msg room-bot-post${fresh ? ' fresh' : ''}`} id={`m-${m.id}`}>
        <div className="msg-gutter"><Avatar ai name={post.botName} /></div>
        <div className="msg-main">
          <div className="msg-head">
            <span className="msg-author">{post.botName}</span>
            {post.named ? <span className="msg-role">{t('system.roomBot.name')}</span> : null}
            <time className="msg-time">{clock(m.createdAt)}</time>
          </div>
          {/* 폰은 이름 줄이 좁아 "○○님의 /이름" 을 이름 줄 아래 한 줄로 둬요(누르면 부른 메시지로) */}
          {by ? (post.replyTo && onJump
            ? <button type="button" className="room-bot-call" onClick={() => { haptic('tap'); onJump(post.replyTo); }}><Icon.Reply size={12} />{by}</button>
            : <span className="room-bot-call"><Icon.Reply size={12} />{by}</span>) : null}
          <Markdown text={post.text} names={names} me={me.name} includeAll={showsMentionAll(m.meta)} onMention={openMention} />
        </div>
      </article>
    );
  }
  if (m.kind === 'system') {
    // 서버가 남기는 안내 줄: Mac 과 같은 글(core/systemText.mjs). 옛 방에 저장된 옛 문구도 지금 문구로, 들어옴·나감 등에는 Mac 처럼 이름을 붙여요.
    return <CenterLine id={m.id}>{systemLine(m, t, { name: m.authorName, stageLabel: (label) => stageLabelOf({ label }, t) })}</CenterLine>;
  }
  if (m.concealed) return (
    <CenterLine id={m.id} after={!inThread && m.thread?.count > 0 ? (
      <button type="button" className="thread-link" onClick={() => onThread(m)}>{t('chat.msg.repliesN', { n: m.thread.count })}</button>
    ) : null}>{blockedN > 1 ? t('chat.msg.blockedN', { n: blockedN }) : t('chat.msg.blocked')}</CenterLine>
  );
  if (m.kind === 'decision' && !m.locked && !m.deleted) return <DecisionLine m={m} room={room} roomId={roomId} me={me} byId={byId} active={active} onFile={onFile} onProfile={onProfile} onReviewDecision={onReviewDecision} />;
  // 직접 쓴 답을 또 달아 새 요청으로 바뀐 옛 요청은 보이지 않아요(새 답을 가리키는 요청 하나만, Mac 과 같음)
  if (m.kind === 'decision_request' && m.meta?.direct && !m.meta.outdatedQuestion && m.decision?.outcome === 'superseded') return null;
  const kind = KIND[m.kind];
  const { files } = attached;
  // 할 일을 끝냈다고 알리는 글(봇 메모, 봇이 다시 쓰지 못해 담당자가 자기 이름으로 올린 글): 첫 줄을 "✓ ○○님의 작업 공간에서 '할 일' 할 일을 끝냈어요." 로, 본문은 요약만(Mac 과 같음)
  const completedTaskId = m.meta?.completedTaskId;
  const doneNoteKind = (m.kind === 'ai_note' && !!m.authorIsAi) || (m.kind === 'chat' && !m.authorIsAi && Number.isSafeInteger(completedTaskId));
  const flowDone = doneNoteKind && !m.deleted ? flowDoneNote(m.body, m.l10n) : null;
  const fileOnly = onlyFiles(m, files) || (!!flowDone && !flowDone.summary);
  const shown = flowDone ? flowDone.summary : messageText(m, t); // 본문은 보는 사람 언어로(번역 칸, core/l10n.mjs). 저장된 body 는 한국어 그대로
  const doneTitle = flowDone ? <p className="flow-done-title"><Icon.Check size={14} /><span>{tSlots(t, 'chat.msg.flowDone', { title: <b>‘{flowDone.title}’</b> }, { name: m.authorName })}</span></p> : null;
  const sharedLine = m.kind === 'ai_note' && m.meta?.shared && !flowDone ? <p className="msg-context"><Icon.Share size={14} /><span>{t('chat.msg.reviewedShared', { name: m.authorName })}</span></p> : null;
  // [할 일 상세 보기]: 진행 단계의 그 할 일(지금 있는 할 일일 때만, Mac 의 resultTaskIds)
  const todoDetail = doneNoteKind && !m.locked && onOpenTask && taskIds?.has(completedTaskId) ? <button type="button" className="link-btn todo-detail" onClick={() => { haptic('tap'); onOpenTask(completedTaskId); }}>{t('chat.msg.todoDetail')}<Icon.Right size={14} /></button> : null;
  // 질문이 바뀌기 전의 답(봇 답, 판정할 질문에 직접 쓴 답): 답장 머리 대신 그 사실과 지금 질문으로 가는 길(Mac 과 같음)
  const historicalAnswer = !!m.meta?.outdatedQuestion && (m.kind === 'ai_draft' || (m.kind === 'chat' && !!m.meta.direct));
  const questionId = m.meta?.questionId || m.parentId;
  const oldAnswer = historicalAnswer ? (
    <div className="msg-pending-note"><Icon.Clock size={14} /><span>{t('chat.msg.oldAnswer')}</span>
      {Number.isSafeInteger(questionId) && onJump ? <button type="button" className="link-btn" onClick={() => { haptic('tap'); onJump(questionId); }}>{t('chat.msg.currentQuestion')}</button> : null}
    </div>
  ) : null;
  // 글 속 Jira·Confluence·GitLab 주소 카드(Mac 과 같이 보내는 중인 글에는 없어요)
  const serviceCards = !pending && !m.locked ? <ServiceCards text={activityPreview?.text ?? m.body} /> : null;
  // 내가 답할 질문(단추를 보임)과, 그 가운데 카드에서 바로 판정할 수 있는 것(아직 답하지 않았거나, 답글만 올라가고 판정이 끝나지 않은 시도가 있을 때)
  const myAsk = m.kind === 'question' && mine.question && !m.locked && !m.deleted;
  const consult = myAsk && canPost && onConsult && !m.meta?.closed && !m.meta?.closedByServer ? consultOf(m) : null; // 선택지로 물은 질문: 골라서 답해요
  const quick = !!(onQuickDecide && canPost && quickDecisionFor(m, me.id) && (mine.question || quickAttemptOf(roomId, m.id)));
  const target = m.kind === 'question' && (m.targetName || shownTargets(m, t).map((x) => x.name).join(', '));
  // 판정을 묻는 질문의 상태·종류와 기한(Mac 질문 머리의 칩과 같은 계산): 받은 사람이 여럿인데 상태를 모르면 종류만, 끝났으면 기한은 빼요
  const askJudge = m.kind === 'question' && !!m.meta?.needsDecision && !m.meta?.consult;
  const judgeRows = askJudge && asks?.length ? asks : [];
  const judgeEnded = judgeRows.length > 0 && judgeRows.every((s) => s.state === 'decided' || s.state === 'decisionClosed');
  const judgeUnknown = askJudge && !judgeRows.length && shownTargets(m, t).length > 1 && !Array.isArray(m.questionDecisions);
  const judgeChip = askJudge ? `${judgeUnknown ? '' : `${t(judgeEnded ? (judgeRows.some((s) => s.state === 'decisionClosed') ? 'chat.msg.dsClosed' : 'chat.msg.dsDone') : 'chat.msg.dsNeeded')} · `}${DECISION_KIND[m.meta?.decisionKind || 'tech'] || DECISION_KIND.tech}` : '';
  const judgeDue = askJudge && m.meta?.dueAt && judgeRows.length > 0 && !judgeEnded && !(shownTargets(m, t).length === 1 && judgeRows.every((s) => s.state === 'answered'));
  const person = people?.get(m.authorId);
  const card = !!kind;
  // 이름·아바타를 누르면 그 사람의 프로필(AI 가 쓴 글도 그 사람의 프로필)
  const profilePerson = { id: m.authorId, name: m.authorName, email: person?.email || '', title: person?.title || '', statusText: person?.statusText || '', tone: person?.tone, photoV: person?.photoV, online: !!person?.online };
  // 서비스 봇 글(설계안 2.3 가·7.6, Mac Message.jsx 와 같은 규칙): 주인 계정으로 올린 글에 서버가 확인한 표지(meta.svcBot). 봇 얼굴·이름 + "서비스 봇" + 주인,
  // 진행 카드(meta.svcBot.run)는 실행 Mac 이 고쳐 가는 글의 상태로 그려요. 그래서 "수정됨"은 보이지 않아요.
  const svcMeta = m.authorIsAi && m.meta?.svcBot && Number.isSafeInteger(m.meta.svcBot.id) ? m.meta.svcBot : null;
  const svcCard = !!svcMeta && Number.isSafeInteger(svcMeta.run) && !m.deleted && !m.locked;
  const avatar = svcMeta ? <SvcFace bot={{ id: svcMeta.id, name: svcMeta.name, photoV: svcPhoto }} size={36} /> : <Avatar id={m.authorId} name={m.authorName} tone={person?.tone} photoV={person?.photoV} ai={!!m.authorIsAi} size="md" letter={letters?.get(String(m.authorName || '').trim())} />;
  const avatarNode = m.authorId && onProfile && !svcMeta ? <button type="button" className="avatar-btn" aria-label={t('nav.people.viewProfileOf', { name: m.authorName })} onClick={() => onProfile(profilePerson)}>{avatar}</button> : avatar;
  const decided = m.kind === 'decision' ? outcomeTone(m.meta?.outcome, m.meta?.choice) : '';
  const asked = (m.kind === 'decision_request' || m.kind === 'decision') && m.meta?.questionId ? askedLine(byId.get(m.meta.questionId), t) : ''; // 무엇을 물었는지
  // 판정 요청 카드는 바로 위 봇 답에 이어 머리(아바타·이름·시각) 없이 그 글 안의 카드처럼 그려요(시안 m.room). 판정 요청은 봇 답을 쓴 사람이 아니라 판정할 사람 이름으로 올라와 글쓴이가 달라도 같아요. 그 밖의 카드는 늘 머리가 있어요.
  // 바로 앞 글이 이 요청이 달린 봇 답(meta.draftId, 서버가 정함)일 때만 머리를 빼요. 다른 글 뒤·날짜 선·새 메시지 선 뒤·이전 글 경계·봇 답이 지워진 때는 머리를 보여요.
  const solo = root || (m.kind === 'decision_request' ? !afterDraft : !cont || card);
  // 내가 직접 쓴 일반 글(카드가 아닌 글)은 오른쪽 말풍선. 스레드 화면은 Mac 처럼 모두 왼쪽 그대로 둡니다.
  // 대화방 게임 카드(본문 대신 카드, Mac 과 같은 틀). 내 글이어도 말풍선이 아닌 카드라 왼쪽 줄로 그려요.
  const game = m.kind === 'chat' && !m.deleted && !m.locked && m.meta?.game?.type ? m.meta.game : null;
  // 사다리 게임: 본문 대신 사다리 카드(이름을 눌러 타요). 고칠 수 없고, 내 글이어도 말풍선이 아닌 카드라 왼쪽 줄로 그려요.
  const ladder = m.kind === 'chat' && !m.deleted && !m.locked && Array.isArray(m.meta?.ladder?.players) ? m.meta.ladder : null;
  // 투표(Mac Message.jsx 와 같은 조건): 본문 대신 투표 카드. 내 글이어도 말풍선이 아닌 카드라 왼쪽 줄로 그려요.
  const poll = m.kind === 'chat' && !m.deleted && !m.locked && m.meta?.poll?.question ? m.meta.poll : null;
  const right = !card && !game && !ladder && !poll && !inThread && !m.authorIsAi && m.authorId === me.id;
  const shownFiles = !m.deleted && !m.locked && files.length > 0;

  // 답장 원문: 본문 위에 왼쪽 가는 선과 함께 "○○에게 답장"·원문 한 줄. 누르면 원문으로 갑니다.
  // 바로 위 글에 답한 글은 원문이 이미 바로 위에 보이므로 원문은 다시 인용하지 않고, Mac 처럼 "↩ ○○에게 답장" 한 줄만 둡니다.
  const replyBox = !m.meta?.replyTo || m.kind === 'ai_draft' || historicalAnswer ? null : replyAbove
    ? <p className="reply-head compact"><Icon.Reply size={13} /><span className="reply-head-who">{replyHead(byId.get(m.meta.replyTo) || null, '', null, people?.get(byId.get(m.meta.replyTo)?.authorId)).who}</span></p>
    : <ReplyHead room={room} roomId={roomId} id={m.meta.replyTo} known={byId.get(m.meta.replyTo)} by={m} onJump={onJump} people={people} />;
  // 봇 답이 답한 질문(서버가 parentId 로 알려 줌): "○○ 질문에 대한 답" + 질문 한 줄, 누르면 그 질문으로(Mac 과 같음)
  const answerBox = m.kind === 'ai_draft' && !m.meta?.outdatedQuestion && Number.isSafeInteger(m.parentId)
    ? <ReplyHead room={room} roomId={roomId} id={m.parentId} known={byId.get(m.parentId)} by={m} onJump={onJump} people={people} answer /> : null;

  const edited = m.editedAt && !svcMeta && !m.deleted ? <span className="msg-edited">{t('chat.msg.edited')}</span> : null;
  // 채널에 올린 스레드 답글의 표시(누르면 스레드로): 머리 줄이 없는 이어진 글과 내 글에서는 글 위에 둬요
  const fromThread = m.meta?.fromThread != null && !m.threadId ? <button type="button" className="from-thread" aria-description={t('chat.msg.openThread')} onClick={() => { haptic('tap'); onThread({ id: m.meta.fromThread }); }}><Icon.Reply size={11} />{threadCopyLabel(m, t)}</button> : null;
  const head = svcMeta ? <SvcHead m={m} people={people} /> : (
    <div className="msg-head">
      {m.authorId && onProfile ? (
        <button type="button" className="msg-author who-btn" aria-label={t('nav.people.viewProfileOf', { name: m.authorName })} onClick={() => onProfile(profilePerson)}>{authorOf(m, person, t)}</button>
      ) : <span className="msg-author">{authorOf(m, person, t)}</span>}
      {/* 남이 부른 봇의 답: "○○님의 요청"(서버가 원문 글쓴이로 확인한 meta.botRequestBy, Mac 과 같은 자리: 이름 바로 뒤) */}
      {m.authorIsAi && Number.isSafeInteger(m.meta?.botRequestBy) && m.meta.botRequestBy !== m.authorId ? <span className="msg-role msg-request">{requestByLabel(people?.get(m.meta.botRequestBy)?.name || '', t)}</span> : null}
      {/* 봇 글: Mac 처럼 봇 이름 뒤에 그 글을 쓴 플랫폼 아이콘 + 이름을 회색으로(서버가 남긴 meta.botPlatform, 플랫폼을 바꿔도 지난 글은 그대로). */}
      {m.authorIsAi && m.meta?.botPlatform && m.meta.botPlatform !== 'none' ? <span className="msg-role msg-platform"><PlatformIcon id={m.meta.botPlatform} label={aiLabelOf(m.meta.botPlatform) || m.meta.botPlatform} size={12} /><span>{aiLabelOf(m.meta.botPlatform) || m.meta.botPlatform}</span></span> : null}
      {/* 없앤 옛 서비스 봇(예전 토큰 봇)이 쓴 옛 글: 이름 뒤에 회색으로 "옛 서비스 봇"(서비스 봇 v2 설계안 8.1) */}
      {legacyBotAuthor(m) ? <span className="msg-role">{t('bots.core.legacyServiceBot')}</span> : null}
      {pending ? null : <time className="msg-time">{clock(m.createdAt)}</time>}
      {fromThread}
      {edited}
    </div>
  );

  const filesList = shownFiles ? (
    <FileList files={files} card={(f, tile) => <FileCard f={f} tile={tile} shot={`${m.id}:${f.id}`} room={room} roomId={roomId} active={active} onOpen={(blob) => onFile(m, f, blob)} />} />
  ) : null;

  // 반응 칩: 누르면 같은 반응을 달거나 빼고, 길게 누르면 반응한 사람 목록(U-104). 새 반응은 길게 눌러 여는 메시지 시트 맨 위 이모지 줄에서.
  const reactions = <RowShift on={!!m.reactions?.length} row={row} find=".reactions"><Reactions m={m} me={me} onReact={onReact} onReactors={onReactors} /></RowShift>;

  // 스레드 줄: 답글을 단 사람 얼굴 두세 개(겹침) + "답글 N개" + 마지막 답글 시각(Slack 과 같은 한 줄).
  const faces = (m.thread?.participants || []).slice(0, 3);
  // 이 스레드에 보내지 못한 내 답글: 같은 줄 끝에. 답글이 아직 없어도 찾아갈 수 있게 줄을 보여요.
  const failedNote = failedReplies > 0 ? <span className="thread-failed"><i className="unsent-mark" aria-hidden="true">!</i>{t('chat.msg.unsentReplies', { n: failedReplies })}</span> : null;
  const threadLink = !inThread && !m.thread?.count && failedNote ? (
    <button type="button" className="thread-link" onClick={() => { haptic('tap'); onThread(m); }}>{failedNote}</button>
  ) : !inThread && m.thread?.count > 0 ? (
    <button type="button" className={`thread-link${m.thread.unread ? ' unread' : ''}`} onClick={() => { haptic('tap'); onThread(m); }}>
      {faces.length ? (
        <span className="thread-faces" aria-hidden="true">
          {faces.map((id) => { const p = people?.get(id); return <Avatar key={id} id={id} name={p?.name || ''} tone={p?.tone} photoV={p?.photoV} size="xs" letter={letters?.get(String(p?.name || '').trim())} />; })}
        </span>
      ) : <Icon.Chat size={15} />}
      <span>{t('chat.msg.repliesN', { n: m.thread.count })}</span>
      {m.thread.unread ? <span className="thread-new">{t('chat.msg.newReplies', { n: m.thread.unread })}</span> : null}
      {m.thread.lastAt ? <time className="thread-when">{shortWhen(m.thread.lastAt)}</time> : null}
      {failedNote}
    </button>
  ) : null;
  const threadRow = <RowShift on={!!threadLink} row={row} find=".thread-link">{threadLink}</RowShift>;

  const menuButton = pending || m.locked ? null : <button type="button" className="sr-only" onClick={() => onMenu(m)}>{t('mobile.message.menuFor', { name: authorOf(m, person, t) })}</button>;

  // 지운 글: 누가 지웠든 대화 칸 가운데 한 줄(날짜 줄처럼, Mac 과 같은 글). 답글이 달려 있으면 스레드 줄은 그대로 둬요. 길게 눌러도 메뉴가 없어요(지금처럼).
  if (m.deleted || emptied(m, attached)) {
    return <CenterLine id={m.id} after={threadLink}>{t('time.deleted')}{stamp && m.createdAt ? ` · ${clock(m.createdAt)}` : ''}</CenterLine>;
  }

  if (!card) {
    // 일반 글: 이름 줄 아래에 답장 머리, 본문(또는 지운·잠긴 글 안내), 고른 메시지, 첨부를 본문 폭 그대로 차례로 둡니다.
    // 원문으로 가면(.focus) 줄 전체가 잠깐 칠해집니다(mobile.css 의 found).
    const bodyShown = !m.deleted && !m.locked && !fileOnly;
    // 보내는 중인 글의 첨부: 진짜 글과 같은 부품이라 자리가 그대로예요(누르지 않음)
    const pendingFiles = pending && files.length ? (
      <FileList files={files} card={(f, tile) => <FileCard f={f} tile={tile} room={room} roomId={roomId} active={active} pending />} />
    ) : null;
    const textShown = bodyShown && (!activityPreview || !!activityPreview.text);
    const fits = pending === 'sending' ? files.map((f) => String(f.id)).filter((id) => id.startsWith('new-')).map((id) => id.slice(4)) : undefined; // 아직 올리지 않은 첨부(photoPost.js shownId)
    const sendState = pending ? <SendState failed={pending === 'failed'} queued={pending === 'queued'} fits={fits} onRetry={() => onRetry?.(m.cid)} onDiscard={() => onDiscard?.(m.cid)} /> : null;
    const sendNote = pending === 'failed' ? <SendNote code={m.pendingCode} error={m.pendingError} /> : null;
    // 스레드의 내 글은 왼쪽 줄이라 글(파일만 보냈으면 파일) 오른쪽 끝에 같은 모양으로 둬요. 이번에 보낸 글(cid)은 보낸 뒤에도 그 자리를 비워 둬 글이 다시 흐르지 않아요.
    const beside = (node) => (m.cid && node ? <div className="own-line">{node}{sendState || <span className="send-state" aria-hidden="true" />}</div> : node);
    if (right) {
      // 내 글(Mac 과 같은 오른쪽 말풍선): 답장 원문 → 본문 → 고른 메시지를 말풍선 하나에, 첨부·반응·답글 줄은 그 아래 오른쪽 맞춤.
      // 보낸 시각(보내는 중이거나 보내지 못했으면 그 표시)은 말풍선 바로 왼쪽 아래. 말풍선이 없으면(파일만) 첨부 왼쪽 아래.
      const when = sendState || (stamp ? <time className="msg-time">{clock(m.createdAt)}</time> : null);
      const quotes = !m.deleted && !m.locked && m.meta?.quotes?.length ? <Quotes quotes={m.meta.quotes} people={people} /> : null;
      const basis = !m.deleted && !m.locked && m.meta?.questionBasis ? <details className="basis"><summary>{t('chat.msg.thenQuestion')}</summary><p>{m.meta.questionBasis}</p></details> : null;
      const text = bodyShown && (!activityPreview || activityPreview.text) ? <Markdown text={activityPreview?.text ?? shown} includeAll={showsMentionAll(m.meta, place === 'dm')} names={names} me={me.name} onMention={openMention} /> : null;
      const gone = m.locked ? <p className="msg-locked"><Icon.Lock size={14} /> {LOCKED_LONG[m.locked] || LOCKED_LONG.failed}</p> : null;
      const inner = gone || replyBox || text || quotes || basis;
      const bubble = inner ? <div className={`mine-bubble${gone ? ' plain' : ''}`}>{gone ? null : replyBox}{gone || text}{gone ? null : basis}{gone ? null : quotes}</div> : null;
      const shownList = pending ? pendingFiles : filesList;
      // 묶음 첫 글: 다른 사람 글처럼 이름 줄(오른쪽 맞춤)과 내 아바타(글 오른쪽 칸)를 둬요(Mac .msg.mine 과 같은 거울 모양). 시각은 지금처럼 말풍선 옆.
      // 이어진 글은 아바타 자리만 비워 말풍선 오른쪽 끝을 맞춰요.
      const mineHead = solo ? (
        <div className="msg-head mine-head">
          {m.authorId && onProfile ? (
            <button type="button" className="msg-author who-btn" aria-label={t('nav.people.viewProfileOf', { name: m.authorName })} onClick={() => onProfile(profilePerson)}>{authorOf(m, person, t)}</button>
          ) : <span className="msg-author">{authorOf(m, person, t)}</span>}
        </div>
      ) : null;
      return (
        <article className={`msg mine${solo ? '' : ' cont'}${swipeOk ? ' swipeable' : ''}${fresh ? ' fresh' : ''}${pending ? ` pending ${pending}` : ''}`}
          id={m.id != null ? `m-${m.id}` : undefined} data-cid={m.cid} ref={setRow} {...(pending ? {} : press)}
          aria-label={pending === 'sending' ? t('mobile.message.sendingAria', { body: m.body || '' }) : undefined}>
          <div className="msg-main">
            {mineHead}
            {menuButton}
            {fromThread}
            {doneTitle}
            {bubble ? <div className="mine-line">{when}{bubble}</div> : null}
            {activityPreview?.kind && !gone ? <ActivityPreview key={m.bodyRev} room={room} roomId={roomId} proposal={activityPreview} sourceId={m.id} revision={m.bodyRev} post={activityPost} people={people} meId={me?.id} referee={m.authorIsAi ? m.authorId : me?.id} /> : null}
            {shownList ? (bubble ? shownList : <div className="mine-line">{when}{shownList}</div>) : null}
            {!bubble && !shownList ? sendState : null}
            {sendNote}
            {oldAnswer}
            {todoDetail}
            {serviceCards}
            <BotLines m={m} room={room} roomId={roomId} people={people} meId={me?.id} features={me?.features} canPost={canPost} remembered={remembered} onForget={onForget} toast={toast} liveInStatus={!inThread} />
            {m.authorIsAi && m.meta?.botHandoff?.title && !m.deleted ? <HandoffCard m={m} room={room} roomId={roomId} place={place} source={byId?.get(m.meta.aiMentionReplyTo) || null} people={people} meId={me?.id} canPost={canPost} toast={toast} onJump={onJump} /> : null}
            {edited ? <p className="msg-edited-line">{edited}</p> : null}
            {reactions}
            {threadRow}
          </div>
          <div className="msg-face" aria-hidden={onProfile ? undefined : 'true'}>{solo ? avatarNode : null}</div>
          {swipeOk ? <span className="swipe-reply" aria-hidden="true"><Icon.Reply size={18} /></span> : null}
        </article>
      );
    }
    return (
      <article className={`msg${solo ? '' : ' cont'}${root ? ' root' : ''}${swipeOk ? ' swipeable' : ''}${fresh ? ' fresh' : ''}${pending ? ` pending ${pending}` : ''}`}
        id={m.id != null ? `m-${m.id}` : undefined} data-cid={m.cid} ref={setRow} {...(pending ? {} : press)}
        aria-label={pending === 'sending' ? t('mobile.message.sendingAria', { body: m.body || '' }) : undefined}>
        <div className="msg-gutter" aria-hidden={onProfile ? undefined : 'true'}>
          {solo ? avatarNode : null}
        </div>
        <div className="msg-main">
          {solo ? head : fromThread}
          {menuButton}
          {replyBox}
          {m.locked ? <p className="msg-locked"><Icon.Lock size={14} /> {LOCKED_LONG[m.locked] || LOCKED_LONG.failed}</p>
              : (
                <>
                  {doneTitle}
                  {poll ? <PollCard m={m} poll={poll} room={room} roomId={roomId} me={me} canPost={canPost} toast={toast} />
                    : ladder ? <LadderCard ladder={ladder} />
                    : game ? <GameCard m={m} meta={game} room={room} dm={place ? place === 'dm' : null} me={me} people={people} letters={letters} toast={toast} canPost={canPost} onThread={!inThread && onThread ? () => onThread(m) : null} />
                    : svcCard ? <SvcRunCard m={m} room={room} toast={toast} names={names} me={me} includeAll={showsMentionAll(m.meta, place === 'dm')} onSvcBot={onSvcBot} />
                    : textShown ? beside(<Markdown text={activityPreview?.text ?? shown} includeAll={showsMentionAll(m.meta, place === 'dm')} names={names} me={me.name} onMention={openMention} />) : null}
                  {activityPreview?.kind && <ActivityPreview key={m.bodyRev} room={room} roomId={roomId} proposal={activityPreview} sourceId={m.id} revision={m.bodyRev} post={activityPost} people={people} meId={me?.id} referee={m.authorIsAi ? m.authorId : me?.id} />}
                  {m.meta?.questionBasis ? <div className="basis-box"><b>{t('chat.msg.thenQuestion')}</b> {m.meta.questionBasis}</div> : null}
                  <Quotes quotes={m.meta?.quotes} people={people} />
                  <RelayOriginal m={m} names={names} me={me} includeAll={showsMentionAll(m.meta, place === 'dm')} />
                </>
              )}
          {textShown ? (pending ? pendingFiles : filesList) : beside(pending ? pendingFiles : filesList)}
          {!textShown && !files.length ? sendState : null}
          {sendNote}
          {oldAnswer}
          {todoDetail}
          {serviceCards}
          <BotLines m={m} room={room} roomId={roomId} people={people} meId={me?.id} features={me?.features} canPost={canPost} remembered={remembered} onForget={onForget} toast={toast} liveInStatus={!inThread} />
          {/* 넘기기 카드(3b): 단추는 봇 주인에게만, 다른 구성원은 상태만(Mac 과 같은 글·차례) */}
          {m.authorIsAi && m.meta?.botHandoff?.title && !m.deleted && !m.locked ? <HandoffCard m={m} room={room} roomId={roomId} place={place} source={byId?.get(m.meta.aiMentionReplyTo) || null} people={people} meId={me?.id} canPost={canPost} toast={toast} onJump={onJump} /> : null}
          {/* 머리 없는 이어 쓴 글은 '수정됨'을 본문 아래에 작게 둡니다(머리가 있으면 시각 옆). */}
          {!solo && edited ? <p className="msg-edited-line">{edited}</p> : null}
          {reactions}
          {threadRow}
        </div>
        {swipeOk ? <span className="swipe-reply" aria-hidden="true"><Icon.Reply size={18} /></span> : null}
      </article>
    );
  }

  // 판정 요청 카드(Mac DecisionCard 와 같은 내용): 머리 글은 질문이 바뀜 · 닫힘 · 판정 완료 · 판정 요청, 판정이 끝난 카드는 접을 수 있어요(제목과 결과만 남음)
  const request = m.kind === 'decision_request' ? m.decision || null : undefined;
  const outdated = m.kind === 'decision_request' && !!m.meta?.outdatedQuestion;
  const requestClosed = ['superseded', 'closed'].includes(request?.outcome);
  const decider = m.kind === 'decision_request' && m.targetUserId === me.id;
  const folded = !!request && decisionView[m.id] === 'folded';
  const kindLabel = m.kind !== 'decision_request' ? kind.label : outdated ? 'chat.msg.dkOutdated' : requestClosed ? 'chat.msg.dkClosed' : request ? 'chat.msg.dkDone' : kind.label;
  // 닫힌 까닭(Mac DecisionCard closedWhy 와 같음): 협의는 물은 사람이 닫거나 물은 사람이 나가도 닫혀요. 그 밖은 담당자가 나간 때예요.
  const askerId = m.meta?.askerId;
  const leftWhere = roomWord(place === 'dm', '을/를', t); // hangul-ok: josa arg of the core helper
  const closedWhy = request?.outcome === 'superseded' ? t('chat.msg.superseded')
    : request?.outcome !== 'closed' ? ''
      : m.meta?.consult && askerId && request.decidedBy === askerId ? t(askerId === me.id ? 'chat.msg.askerClosedMe' : 'chat.msg.askerClosed', { name: people?.get(askerId)?.name || t('chat.msg.asker') })
        : m.meta?.consult && people?.has(m.targetUserId) && !people.has(askerId) ? t('chat.msg.askerLeftClosed', { where: leftWhere, dm: place === 'dm' })
          : t('chat.msg.ownerLeftClosed', { where: leftWhere, dm: place === 'dm' });
  if (request && decisionView[m.id] === 'hidden') return null; // 숨긴 판정 카드(채널 정보의 "판정 기록"에서 다시 보여요, Mac 과 같음)
  return (
    <article className={`msg${solo ? '' : ' cont'}${root ? ' root' : ''}${swipeOk ? ' swipeable' : ''}${fresh ? ' fresh' : ''}`} id={`m-${m.id}`} ref={setRow} {...press}>
      <div className="msg-gutter" aria-hidden={onProfile ? undefined : 'true'}>
        {solo ? avatarNode : null}
      </div>
      <div className="msg-main">
        {solo ? head : null}
        {menuButton}
        <div className={`msg-card ${decided || kind.tone}${folded ? ' folded' : ''}`}>
          {myAsk ? <AskMore m={m} decide={quick || !!consult} onAnswer={onAnswer} onReview={onReviewDecision && m.meta?.needsDecision && !m.meta.consult && !m.meta.closed && !m.meta.closedByServer ? onReviewDecision : null} onClose={m.meta?.consult ? null : onClose} toast={toast} /> : null}{/* 협의 질문은 받은 사람이 닫을 수 없어요(서버가 거절, 답하거나 묻는 사람이 닫음) */}
          <p className={`kind-chip ${decided || kind.tone}`}>
            {React.createElement(Icon[kind.icon], { size: 14, sw: 1.9 })}
            <span>{myAsk ? t('chat.turn.kind.question') : <>{t(kindLabel)}{target ? ` → ${target}` : ''}</>}{judgeChip ? ` · ${judgeChip}` : ''}{m.kind === 'question' && m.meta?.hop > 1 ? ` · ${t('chat.msg.botHop', { n: m.meta.hop })}` : ''}</span>{/* 판정 상태·종류, 봇끼리 이어 물은 질문(Mac 과 같음) */}
            {(m.kind === 'decision_request' && m.meta?.dueAt && !m.decision) || judgeDue ? <KindDue dueAt={m.meta.dueAt} /> : null}
          </p>
          {request ? <DecisionTools roomId={roomId} id={m.id} folded={folded} /> : null}
          {replyBox}
          {answerBox}
          {sharedLine}
          {m.locked ? <p className="msg-locked"><Icon.Lock size={14} /> {LOCKED_LONG[m.locked] || LOCKED_LONG.failed}</p>
              : (
                <>
                  {/* 제목은 무엇을 물었는지(질문의 첫 줄), 답은 그 아래 한 줄로(Mac 판정 카드와 같게, MA4b-13) */}
                  {m.kind === 'decision_request' ? <><p className="msg-title">{asked || plainPreview(m.body)}</p>{!folded && asked && plainPreview(m.body) !== asked && !(request && sameAnswer(plainPreview(m.body), request.note)) ? <p>{t('chat.msg.answerLine', { text: plainPreview(m.body) })}</p> : null}</> : null}
                  {doneTitle}
                  {m.kind === 'decision' ? (
                    <p className={`outcome ${decided || ''}`}>{outcomeLabel(m.meta?.decisionKind, m.meta?.outcome, m.meta?.choice)}{asked || (m.meta?.title && !sameAnswer(m.meta.title, m.meta?.note)) ? ` · ${asked || plainPreview(m.meta.title)}` : ''}</p>
                  ) : null}
                  {m.kind === 'ai_draft' && m.meta?.title ? <p className="msg-title">{m.meta.title}</p> : null}
                  {!fileOnly && m.kind !== 'decision_request' && (m.kind !== 'decision' || m.meta?.note) ? (
                    (!activityPreview || activityPreview.text) && <Markdown text={m.kind === 'decision' ? m.meta.note : activityPreview?.text ?? shown} includeAll={showsMentionAll(m.meta, place === 'dm')} names={names} me={me.name} onMention={openMention} />
                  ) : null}
                  {activityPreview?.kind && <ActivityPreview key={m.bodyRev} room={room} roomId={roomId} proposal={activityPreview} sourceId={m.id} revision={m.bodyRev} post={activityPost} people={people} meId={me?.id} referee={m.authorIsAi ? m.authorId : me?.id} />}
                  {m.meta?.questionBasis && !folded ? <div className="basis-box"><b>{t('chat.msg.thenQuestion')}</b> {m.meta.questionBasis}</div> : null}
                  <Quotes quotes={m.meta?.quotes} people={people} />
                  <RelayOriginal m={m} names={names} me={me} includeAll={showsMentionAll(m.meta, place === 'dm')} />
                  {folded ? null : filesList}
                  {todoDetail}
                  {oldAnswer}
                  {m.kind === 'ai_draft' ? <Sources text={m.meta?.sources} /> : null}
                  {serviceCards}
                </>
              )}
          {outdated && !folded ? <div className="msg-pending-note"><Icon.Clock size={14} /><span>{t(request ? 'chat.msg.outdatedDone' : m.meta?.direct ? 'chat.msg.outdatedDirect' : 'chat.msg.outdatedResearch')}</span></div> : null}
          {/* 수정된 질문에 다시 답하기(Mac 과 같음): 직접 쓴 답에서 생긴 요청은 질문 스레드로, 봇이 쓴 답이면 봇에게 다시 조사를 맡겨요 */}
          {outdated && !request && decider && canPost && m.meta?.direct && m.meta?.questionId ? <RetryButton className="btn" onClick={() => onThread({ id: m.meta.questionId })}>{t('chat.msg.reAnswer')}</RetryButton> : null}
          {outdated && !request && decider && canPost && !m.meta?.direct && m.meta?.questionId && onRedraft && !m.locked ? <RedraftButton m={m} onRedraft={onRedraft} primary /> : null}
          {m.kind === 'decision_request' && !request && !outdated && !decider && !m.locked ? <div className="msg-pending-note"><Icon.Clock size={14} /><span>{t('chat.msg.waitingDecision', { name: people?.get(m.targetUserId)?.name || m.targetName || t('chat.msg.ownerMid') })}</span></div> : null}
          {m.kind === 'decision_request' && !request && !outdated && decider && !canPost && !m.locked ? <div className="msg-pending-note"><Icon.Clock size={14} /><span>{t('chat.msg.archivedNoDecide')}</span></div> : null}
          {m.kind === 'decision_request' && mine.decision && canPost && !outdated && !request && !m.locked ? <DecisionForm m={m} onDecide={onDecide} onRedraft={onRedraft && m.meta?.questionId ? onRedraft : null} /> : null}
          {m.kind === 'decision_request' && requestClosed && !folded ? <div className="msg-pending-note"><Icon.Clock size={14} /><span>{closedWhy}</span></div> : null}
          {m.kind === 'decision_request' && m.decision && !requestClosed ? (
            <p className={`outcome ${outcomeTone(m.decision.outcome, m.decision.choice) || ''}`}>
              {t('mobile.message.decisionOutcome', { label: outcomeLabel(m.meta?.decisionKind, m.decision.outcome, m.decision.choice) })}
            </p>
          ) : null}
          {request && !requestClosed && !folded && !m.locked ? <DecisionResult m={m} room={room} roomId={roomId} me={me} names={names} byId={byId} post={decisionPost} active={active} canPost={canPost} hasAi={hasAi} onTicket={onTicket} onFile={onFile} /> : null}
          {/* Mac 과 같게: 판정 뒤 답글이 고쳐졌으면 카드 글은 그대로 두고 그 사실과 지금 답글로 가는 길만(서버 answerEdited) */}
          {m.kind === 'decision_request' && !folded && m.decision?.answerEdited && !['superseded', 'closed'].includes(m.decision.outcome) ? (
            <div className="msg-pending-note"><span>{t('chat.msg.answerEditedAfter')}</span>
              {m.meta?.draftId && onJump ? <Busy className="link-btn" onError={(e) => toast?.(errorText(e, t('mobile.message.tryLater')), 'bad')} onClick={async () => {
                const { message } = await room.api('GET', `/api/rooms/${roomId}/messages/${m.meta.draftId}`);
                if (!message || message.deleted) { toast?.(t('chat.msg.replyGone'), 'bad'); return; }
                onJump(message.id, message);
              }}>{t('chat.msg.viewCurrentReply')}</Busy> : null}
            </div>
          ) : null}
          {onReviewDecision && m.kind === 'decision_request' && !folded && !m.locked && !m.deleted && !m.meta?.outdatedQuestion && !m.meta?.consult && m.meta?.askerId === me.id && m.decision && !['superseded', 'closed'].includes(m.decision.outcome) ? (
            <button type="button" className="btn" onClick={() => onReviewDecision(m.id)}>{t('mobile.wsScreen.resumeDecision')}</button>
          ) : null}
          {asks?.length && !m.locked ? <AskStates m={m} rows={m.meta?.consult ? consultNotes(asks) : asks} dm={place === 'dm'} meId={me.id} quiet={canPost} acts={askActs} toast={toast} onJump={onJump} /> : null}
          {/* 받은 질문의 단추는 한 줄만(DP-25): 판정 질문이면 [가능][조건부 가능][불가], 보통 질문이면 [답하기]. 나머지([글로 답하기]·[작업 공간에서 검토]·[답하지 않기])는 오른쪽 위 ⋯ */}
          {/* 나에게 온 협의에 내 에이전트가 낸 참고 의견(Mac ConsultAnswer 와 같은 자리, 내 Mac 에만 있어 info.qMarks 로 받아요) */}
          {consult && consultOpinion && (consultOpinion.share || consultOpinion.memo) ? (
            <div className="consult-opinion"><b>{t('flow.consult.aiOpinion')}</b>{consultOpinion.share ? <p className="selectable">{consultOpinion.share}</p> : null}{consultOpinion.memo ? <p className="selectable">{consultOpinion.memo}</p> : null}</div>
          ) : null}
          {consult ? <ConsultForm key={`${m.id}:${m.bodyRev}`} m={m} consult={consult} onSend={(choice, note) => onConsult(m, choice, note)} /> : null}
          {m.kind === 'question' && m.meta?.consult && m.authorId === me.id && !m.locked && !m.deleted && askActs ? <ConsultWait m={m} asks={asks} people={people} meId={me.id} canPost={canPost} reasking={consultReasking} onReask={askActs.reask} toast={toast} /> : null}
          {myAsk && !quick && !consult ? <button type="button" className="btn ask-answer" onClick={() => { haptic('tap'); onAnswer(m); }}><Icon.Reply size={16} />{t('chat.msg.qs.reply')}</button> : null}
          {quick ? (
            <QuickDecideForm key={`${roomId}:${m.id}`} m={m} roomId={roomId} names={names} me={me.name} waiting={!!mine.question} request={byId.get(quickAttemptOf(roomId, m.id)?.request?.id) || null} onQuickDecide={onQuickDecide} />
          ) : null}
        </div>
        {reactions}
        {threadRow}
      </div>
      {swipeOk ? <span className="swipe-reply" aria-hidden="true"><Icon.Reply size={18} /></span> : null}
    </article>
  );
}

// 글 하나를 그리지 못해도 그 줄만 "이 부분을 보여 줄 수 없어요"로(Mac 의 SafeMessage 와 같음). 이 울타리가 없으면 그 채널을 열 때 앱 전체가 오류 화면이 돼요
const SafeMessage = (props) => <Fence where="message" id={props.m?.id ?? props.m?.cid}><Message {...props} /></Fence>;
export default memo(SafeMessage);
