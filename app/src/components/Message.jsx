import { useBotConsent } from './BotConsent.jsx';
import { canAskConsent, filesToAsk } from '../lib/botConsent.js';
import { isChannelReply, replyTargetId } from '../lib/roomItems.js';
import { useT } from '../lib/i18n.jsx';
import SendState, { SendNote } from './SendState.jsx';
import { shownName, shownTargets } from '../../core/displayNames.mjs';
import { stageLabelOf } from '../lib/stages.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tSlots } from '../lib/tSlots.jsx';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ErrorBoundary } from '../ErrorBoundary.jsx';
import { AutoTextarea, Avatar, BusyButton, Chip, Confirm, Icon, IconButton, Menu, MenuItem, PickBox, RefreshButton, RetryButton, Tip, WorkSpin } from '../ui.jsx';
import { PollCard } from './Poll.jsx';
import { LadderCard } from './Ladder.jsx';
import { lazyScreen } from '../lib/lazyScreen.jsx';
// 게임 화면(Game.jsx 와 판 부품)은 크고 게임 글에서만 써서 따로 받아요(한가할 때 미리 받고, 실패하면 다시 시도 안내).
const GameCard = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameCard, where: 'gameCard' });
import { Markdown } from '../lib/markdown.jsx';
import { SvcAvatar } from './ServiceBotParts.jsx';
import { PlatformIcon } from './AgentIcon.jsx';
import { num, aiLabelOf, DECISION_KIND, deletedLine, outcomeTone, clock, dateText, linksOf, outcomeLabel, shortWhen, nameHint, whenText } from '../lib/format.js';
import { MessageFiles } from './Attach.jsx';
import { useDue } from '../lib/useDue.js';
import { linkKind } from '../lib/linkKind.js';
import { canCheckReflect, cardReflectLinks, reflectLine } from '../lib/reflectCheck.js';
import { LOCKED_LONG, isGone, lockedText } from '../lib/locked.js';
import { sentenceLines } from '../lib/lines.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { copyLabel, copyText, useCopy } from '../lib/copy.js';
import { quiet } from '../lib/quiet.js';
import { consultNotes, directReplyBasis, questionStateText, readQuestionDecisions } from '../lib/questionStates.js';
import { QUICK_OUTCOMES, forgetQuickAttempt, quickAttemptOf, quickAttemptSettled, quickDecisionOpen, quickReasonLocked, sendQuickDecision } from '../lib/quickDecision.js';
import { ConsultAnswer } from './ConsultCard.jsx';
import { answerLead, askedLine, consultChoice, consultLead, cutTitle, sameAnswer } from '../lib/consultView.js';
import { openProfile } from '../lib/profileCard.js';
import { createClickGate } from '../lib/people.js';
import { aiMentionLabel, aiMentionStatus } from '../../electron/aiMentionText.mjs';
import { waitingBotIds } from '../lib/botWait.js';
import { isLiveCall, stopBots } from '../lib/statusLine.js';
import { onWeb, useWebCalls } from '../lib/botDoing.js';
import { mentionTarget } from '../lib/members.js';
import { botCallStateText, botHeldText, authorLabelOf, botFailureText, callAgainOver, canCallBotAgain, canStopBotCall, botMentionNames, requestByLabel, legacyBotAuthor, botSkippedText } from '../../core/botName.mjs';
import { useMentionHighlights } from '../lib/useMentionHighlights.js';
import { roomWord } from '../../core/roomTerms.mjs';
import { useMentionPicker } from '../lib/useMentionPicker.js';
import { aiCallable, editMentionPicks, editMentions, fromThread, mentionNamesOf, shownNames } from '../lib/mentionPick.js';
import { useBlurClose } from '../lib/timers.js';
import MentionList from './MentionList.jsx';
import { mentionsMe, showsMentionAll } from '../lib/mentions.js';
import { lastRoomSvcBots } from '../lib/useServiceBots.js';
import { toWire } from '../lib/listInput.js';
import { roomBotPost, systemRef } from '../../core/systemText.mjs';
import { messageText } from '../../core/l10n.mjs';
import { flowDoneNote } from '../lib/flow.js';
import { cachedLoad } from '../lib/previewCache.js';
import Sources from './Sources.jsx';
import { setDecisionView, useDecisionView } from '../lib/decisionView.js';
import { pickable } from '../lib/pick.js';
import { QuoteFold } from './Quotes.jsx';
import { canStopRun, cardFailLine, cardOf, cardRun, chipOf, postedCard, stopRun, svcCallRows } from '../lib/serviceBots.js';
import { span } from '../lib/aiTasks.js';
import { useSecond } from '../lib/useSecond.js';
import { messageActions, selectedTextIn } from '../lib/msgActions.js';
import { mayReportMessage, messageReport } from '../lib/reports.js';
import ReportDialog from '../dialogs/ReportDialog.jsx';
import { useSwipeReply } from '../lib/swipeReply.js';
import { RowShift } from '../lib/rowShift.js';
import { useUnsentReplies } from '../lib/unsentMarks.js';
import FileName from '../ui/FileName.jsx';
import '../ui/unsentMark.css';
import { newFiles, threadCopyLabel } from '../lib/outbox.js';
import { emptied, onlyFiles, useThreadFiles } from '../lib/threadFiles.js';
import { reminderOf, remindChoices } from '../lib/reminders.js';
import { useTaskDraft, useServerFeatures, taskFiles } from '../lib/aiTask.js';
import { roomFiles } from '../lib/fileSource.js';
import { AttachChips, useAttach } from './Attach.jsx';

import EmojiPicker from './EmojiPicker.jsx';
import { parseActivityDraft } from '../lib/activityDraft.js';
import { ACTIVITY_UNREADABLE_NOTE, activityPlainText } from '../../core/activityRequest.mjs';

import ActivityPreview from './ActivityPreview.jsx';
import HandoffCard from './HandoffCard.jsx';
import { activeEditId, claimEdit, releaseEdit } from '../lib/editSession.js';
import { dropEdit, keepEdit, keptEdit, takeEdit } from '../lib/editDrafts.js';
import { sourceEdited, canEditMessage, editAnswers, editConfirmText, sourceEditedAfter } from '../lib/msgEdit.js';
import { roomNow } from '../lib/roomCache.js';
import { scrollBehavior } from '../lib/scrollBehavior.js';
import { useLeaveSave } from '../lib/leaveSave.js';

// [봇에게 묻기]를 걸 수 있는 글: 풀린, 지우지 않은, 보낸 글(종류는 대화·질문·봇 답·봇 메모·판정 요청·판정).
// 옛 "작업 맡기기"(내 AI에게 요청)는 3b단계에 없앴어요(봇의 넘기기 카드가 대신함, docs/ACP.md "봇 → 작업 공간 넘기기").
const TASK_KINDS = ['chat', 'question', 'ai_draft', 'ai_note', 'decision_request', 'decision'];
export const taskable = (m) => !!m && !m.deleted && !m.locked && !m.pending && Number.isSafeInteger(m.id) && TASK_KINDS.includes(m.kind);

// 글 동작의 아이콘(아이콘 줄과 메뉴가 같은 것을 씀)
const ACT_ICON = {
  react: (p) => <Icon.Smile {...p} />, reply: (p) => <Icon.Reply {...p} />, thread: (p) => <Icon.Chat {...p} />, pick: (p) => <Icon.Select {...p} />, copy: (p) => <Icon.Copy {...p} />,
  copySel: (p) => <Icon.Copy {...p} />, askBot: (p) => <Icon.Bot {...p} />, pin: (p) => <Icon.Pin {...p} />, bookmark: (p) => <Icon.Bookmark {...p} />, remind: (p) => <Icon.Clock {...p} />, edit: (p) => <Icon.Edit {...p} />, report: (p) => <Icon.Flag {...p} />, delete: (p) => <Icon.Trash {...p} />,
};

// ⋯ 더보기·오른쪽 클릭 메뉴: 아이콘 + 글자. 목록(lib/msgActions.js)의 순서·묶음(sep)을 그대로 그려요(U-004·U-032).
// 고른 글자 복사(copySel)는 목록 앞에 붙고 그 뒤에 구분선이 와요.
// 다시 알림(걸린 것이 없을 때)은 옆으로 펼치는 작은 메뉴(시각 고르기)를 열어요: 20분 뒤·1시간 뒤…는 바로 걸고, [직접 선택]만 창을 열어요(P6).
// 키보드: 다시 알림에서 → 또는 Enter 로 펼치고, 작은 메뉴에서 ← 나 Esc 로 접어요.
function ActionMenu({ anchor, items, onPick, onClose, align = 'right', focusOnOpen }) {
  const { t } = useT();
  const [sub, setSub] = useState(null); // { anchor, key } 다시 알림 시각 메뉴
  const glyph = (a, p) => (a.icon && Icon[a.icon] ? React.createElement(Icon[a.icon], p) : ACT_ICON[a.id]?.(p));
  const flyout = (a) => a.id === 'remind' && a.choices;
  const openSub = (e, key) => { const el = e.currentTarget; setSub((cur) => (cur && !key ? null : { anchor: el, key })); };
  return (
    <Menu anchor={anchor} align={align} width={220} label={t('chat.msg.actionsLabel')} onClose={onClose} focusOnOpen={focusOnOpen}>
      {items.map((a, i) => (
        <React.Fragment key={a.id}>
          {i > 0 && (a.sep || items[i - 1].id === 'copySel') && <div className="menu-sep" role="separator" />}
          <MenuItem danger={a.danger} title={a.tip} icon={glyph(a, { size: 16, ...(a.id === 'bookmark' && a.on ? { filled: true } : {}) })}
            {...(flyout(a) ? { 'aria-haspopup': 'menu', 'aria-expanded': !!sub, hint: <Icon.Chevron size={14} />, onKeyDown: (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); openSub(e, true); } } } : {})}
            onClick={(e) => (flyout(a) ? openSub(e, e.detail === 0) : onPick(a.id))}>{a.label}</MenuItem>
        </React.Fragment>
      ))}
      {sub && (
        <Menu anchor={sub.anchor} side="right" sub width={190} label={t('chat.remind.title')} focusOnOpen={sub.key} onClose={() => setSub(null)}>
          <div onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); setSub(null); sub.anchor.focus?.(); } }}>
            {items.find(flyout).choices.map((c) => <MenuItem key={c.value} onClick={() => onPick('remind', c.value)}>{c.label}</MenuItem>)}
            <div className="menu-sep" role="separator" />
            <MenuItem onClick={() => onPick('remind', 'custom')}>{t('chat.schedule.custom')}</MenuItem>
          </div>
        </Menu>
      )}
    </Menu>
  );
}

// 판정 기한 표시: 하루 안이면 눈에 띄게, 지났으면 더 눈에 띄게 보여 줍니다. done 이면(판정이 끝남) 조용히 날짜만 보여 줍니다.
// brief: 목록 줄(내 차례)의 짧은 글. 화면 낭독은 "기한 …" 온 글을 읽어요
export function DueChip({ dueAt, done = false, brief = false }) {
  const { t } = useT();
  const info = useDue(dueAt);
  if (!info) return null;
  const tone = done ? '' : info.tone;
  return <span className={`due-chip${tone ? ` ${tone}` : ''}`} title={dateText(dueAt, { time: true, full: true })}><Icon.Clock size={12} />{done ? t('chat.msg.dueDone', { label: info.label }) : brief ? <span role="text" aria-label={info.label}>{info.brief}</span> : info.label}</span>;
}

// 부른 봇의 주인 앱이 꺼져 있어 답을 기다리는 동안: 그 봇이 쓴 글처럼 부른 글 아래에 한 줄로 보여요(봇 이름 · 플랫폼 · 요청자 · 시각 / ◷ 봇 연결 대기 중 · 까닭).
function BotWaitRow({ id, message, members }) {
  const { t } = useT();
  const member = members.find((x) => x.userId === id);
  const platform = member?.ai && member.ai !== 'none' ? aiLabelOf(member.ai) || member.ai : '';
  const ownerName = member?.name ? String(member.name).trim() : '';
  return (
    <div className="msg theirs bot-wait" role="status">
      <div className="msg-gutter"><Avatar ai id={id} name={member ? aiMentionLabel(member) : t('chat.msg.bot')} /></div>
      <div className="msg-main">
        <div className="msg-head">
          <span className="msg-name">{member ? aiMentionLabel(member) : t('chat.msg.bot')}</span>
          {platform && <span className="msg-role msg-platform"><PlatformIcon id={member.ai} label={platform} size={12} />{platform}</span>}
          <span className="msg-request">{requestByLabel(message.authorName, t)}</span>
          <span className="msg-time">{clock(message.createdAt)}</span>
        </div>
        <div className="msg-context bot-wait-line"><Icon.Clock size={14} /><span className="dots-wrap"><b>{t('chat.msg.botWaiting')}</b><span>{ownerName ? t('chat.msg.botWaitWhyNamed', { name: ownerName }) : t('chat.msg.botWaitWhy')}</span></span></div>
      </div>
    </div>
  );
}

// 봇 호출의 진행 줄(사람 글과 봇 글 모두: 봇끼리 부르기). 문구는 core/botName.mjs 에 모았어요.
// 답하지 못한 까닭을 서버가 알려 주면(meta.aiMentionFailures) "답변을 받지 못했어요" 대신 까닭과 해결 방법을 보여요.
// 이어 부르기 상한을 넘어 걸어 둔 호출(meta.botHeld)은 "이어서 진행할까요? [이어 하기]"(대화 구성원 누구나)를 보여요.
// liveInStatus: 채널·DM 본문(Room 의 ctx.statusLine)에서는 답변 대기·준비 중을 입력칸 위 상태 줄에 맡겨요(스레드 창·내 차례 창 등은 상태 줄이 없어 글 아래 그대로).
function MentionProgress({ message, members, meId, canAct, roomId, liveInStatus = false, features, onToast }) {
  const { t } = useT();
  const states = message.meta?.aiMentionStates || {};
  const webNow = useWebCalls(roomId || message.roomId, message.id);
  const [busy, setBusy] = useState(false);
  const skipped = Array.isArray(message.meta?.botCallsSkipped) ? message.meta.botCallsSkipped : [];
  if ((!message.meta?.aiMentionStates && !skipped.length) || message.pending) return null;
  const rows = (message.meta?.aiMentions || []).map(id => {
    const state = states[id];
    if (!state || state === 'answered' || state === 'held') return null;
    const member = members.find(m => m.userId === id);
    const offline = !member || member.disabled || aiMentionStatus(member) === 'offline';
    const why = state === 'failed' ? botFailureText(message.meta?.aiMentionFailures?.[id], { owner: member, platform: aiLabelOf(message.meta?.aiMentionFailedOn?.[id] || member?.ai) || member?.ai || '', mine: id === meId, asked: !message.authorIsAi && message.authorId === meId }, t) : '';
    if (!why && (state === 'pending' || state === 'working') && offline) return null; // 봇 연결 대기 중: 봇 글 한 줄로 따로(BotWaitRow)
    // 답변 대기·준비 중은 지나가는 상태라 글 아래 줄 대신 입력칸 위 상태 줄(Room StatusLine, lib/statusLine.js)에 보여요(줄이 생겼다 없어지며 목록이 움직이지 않게).
    if (liveInStatus && !why && isLiveCall(state)) return null;
    const label = why || (state === 'pending' ? t('chat.msg.waitingReply') : botCallStateText(state, { owner: member, mine: id === meId, chain: !!message.authorIsAi || message.meta?.botContinued > 0, web: onWeb(webNow, id, message.id) }, t));
    if (!label) return null;
    const again = canAct && canCallBotAgain(message, id, { meId, features });
    return <div key={id} className={`msg-context ai-mention-state${why ? ' warn' : ''}`} role="status"><span>{member ? aiMentionLabel(member) : t('chat.msg.bot')}{'\u00a0'}· {label}</span>
      {again && <CallAgain roomId={roomId || message.roomId} messageId={message.id} userId={id} files={filesToAsk(message)} members={members} meId={meId} onToast={onToast} />}
      {canAct && canStopBotCall(message, id, { meId, features }) && <StopCall roomId={roomId || message.roomId} messageId={message.id} userId={id} onToast={onToast} />}</div>;
  });
  const cont = async () => {
    setBusy(true);
    try { await window.room.api('POST', `/api/rooms/${roomId || message.roomId}/messages/${message.id}/bot-continue`, {}); } catch { /* 다른 사람이 먼저 이었거나 멈춤: 서버 알림으로 줄이 바뀜 */ } finally { setBusy(false); }
  };
  // 봇 글이 불렀지만 서버가 뺀 봇과 그 까닭(봇끼리 부르기를 모르는 앱·폭 제한 등)
  const skippedRows = skipped.map(({ userId, why }) => {
    const text = botSkippedText(why, t);
    if (!text) return null;
    const member = members.find(m => m.userId === userId);
    return <div key={`skip-${userId}`} className="msg-context ai-mention-state warn" role="status"><span>{member ? aiMentionLabel(member) : t('chat.msg.bot')}{'\u00a0'}· {text}</span></div>;
  });
  return <>
    {rows}
    {skippedRows}
    {message.meta?.botHeld && <div className="msg-context ai-mention-state bot-held" role="status"><span className="grow">{botHeldText(message.meta, t)}</span>
      {canAct && <BusyButton className="btn sm" busy={busy} busyText={t('chat.msg.continuing')} onClick={cont}>{t('bots.core.continue')}</BusyButton>}</div>}
  </>;
}

// 봇 멈추기: 진행 줄 끝에. 답하는 중인 것은 상태 줄이 없는 스레드에서만(대화 본문은 입력칸 위 상태 줄의 [멈추기]), 검토·주인 확인을 기다리는 것은 어디서나
function StopCall({ roomId, messageId, userId, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await stopBots(window.room.api, roomId, { calls: [{ messageId, userId }] }); } catch (e) { onToast?.(e.message || t('chat.room.chainStopFailed'), null, 'error'); } finally { setBusy(false); }
  };
  return <BusyButton className="btn text sm" busy={busy} busyText={t('chat.room.stopping')} onClick={run}>{t('bots.core.chainStop')}</BusyButton>;
}

// 답하지 못한 봇을 같은 글로 다시 부르는 ↻(실패 줄 끝). 성공하면 줄이 "답변을 기다리는 중"으로 바뀌어요. 이 글로는 더 부를 수 없게 됐으면 사라져요.
// 그사이 보내기 허용을 거뒀으면 처음 부를 때처럼 먼저 물어요(보내지 않기로 하면 그대로).
export function CallAgain({ roomId, messageId, userId, files, members, meId, onToast }) {
  const { t } = useT();
  const botConsent = useBotConsent(JSON.stringify([meId, roomId, messageId, userId]));
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const meta = !canAskConsent(members, userId) || await botConsent.channel({ roomId, meta: { aiMentions: [userId] }, files, members, userId: meId });
      if (meta) await window.room.api('POST', `/api/rooms/${roomId}/messages/${messageId}/bot-again`, { userId, ...(meta.aiFiles === false ? { files: false } : {}) });
    } catch (e) { if (callAgainOver(e?.code)) setOver(true); else onToast?.(e?.message || t('bots.core.state.failed'), null, 'error'); } finally { setBusy(false); }
  };
  if (over) return null;
  return <><RefreshButton className="call-again" label={t('bots.core.callAgain')} busy={busy} size={13} onClick={run} />{botConsent.dialog}</>;
}

// 내 봇이 이 답에서 방 기억에 더한 줄(주인에게만, docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): "기억했어요: … [취소]"(취소하면 그 줄을 지움)
function RememberedLines({ lines, onForget }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  if (!lines?.length) return null;
  return lines.map((l) => (
    <div key={l.id} className="msg-context bot-remembered"><Icon.Bookmark size={14} /><span className="grow">{t('bots.core.remembered')}: {l.text}</span>
      <BusyButton className="btn sm text" busy={busy === l.id} busyText={t('chat.msg.canceling')} onClick={async () => { setBusy(l.id); try { await onForget(l.id); } finally { setBusy(''); } }}>{t('common.cancel')}</BusyButton>
    </div>
  ));
}

// 글쓴이 이름: 사람의 봇 글이면 봇 이름(별칭, 없으면 "○○님의 봇"). members 가 있으면 그 사람의 별칭을 봐요(core/botName.mjs).
const authorLabel = (m, members = null) => authorLabelOf(m, members?.find((x) => x.userId === m.authorId) || null, tNow);
// 글쓴이의 프로필 창을 엽니다(AI 가 쓴 글·안내 줄은 그 사람의 프로필). 방 구성원이면 그 방에서의 역할·AI 도 함께 보입니다.
// 한 번 누르면 220ms 뒤에 프로필, 두 번 누르면 그 사람과의 1:1 대화(lib/people.js createClickGate). AI 가 쓴 글·내 글·1:1 대화를 열 수 없는 곳은 바로 프로필.
const authorClicks = new Map(); // 사람 번호 → 마지막으로 누른 글(한 번 누르기가 끝날 때 그 글의 방 맥락으로 프로필을 엽니다)
const profileOf = (m, ctx) => openProfile({ userId: m.authorId, roomId: ctx?.roomId || m.roomId, person: { name: m.authorName } });
const authorGate = createClickGate({
  onSingle: (id) => { const a = authorClicks.get(id); authorClicks.delete(id); if (a) profileOf(a.m, a.ctx); },
  onDouble: (id) => { const a = authorClicks.get(id); authorClicks.delete(id); if (a) a.ctx.onDm(id); },
});
// 기다리던 한 번 누르기를 버립니다(방을 떠나거나 로그아웃·계정 전환 때: 늦게 프로필이 엉뚱한 곳에 뜨지 않게).
export function cancelAuthorClicks() { authorGate.cancel(); authorClicks.clear(); }
const showProfile = (m, ctx) => {
  if (!ctx?.onDm || m.authorIsAi || m.authorId === ctx.user?.id) return profileOf(m, ctx);
  authorClicks.set(m.authorId, { m, ctx });
  return authorGate.click(m.authorId);
};
// 안내 줄(판정·들어옴·나감·설정 바뀜)의 이름: 누르면 그 사람의 프로필. 고르기 모드에서는 글 고르기가 먼저 받아 열리지 않습니다.
function Who({ m, ctx }) {
  if (!m.authorId) return <b>{m.authorName}</b>;
  return <button type="button" className="who-btn name" onClick={() => showProfile(m, ctx)}><b>{m.authorName}</b></button>;
}
// ⋯ 메뉴로 지운 글은 안내 줄로 바뀌어, 확인 창이 닫힐 때 포커스를 돌려줄 ⋯ 단추가 없습니다.
// 키보드로 쓰는 중이면 이웃 메시지(다음, 없으면 앞)의 동작 단추로, 아니면 그 화면의 입력칸으로 옮깁니다.
function focusAfterDelete(home, id) {
  const line = home.querySelector(`.event-line[data-mid="${id}"]`);
  let next = null;
  if (line && document.documentElement.dataset.input === 'key') {
    for (let el = line.nextElementSibling; el && !next; el = el.nextElementSibling) if (el.matches('.msg')) next = el;
    for (let el = line.previousElementSibling; el && !next; el = el.previousElementSibling) if (el.matches('.msg')) next = el;
  }
  (next?.querySelector('.msg-actions button') || home.querySelector('.composer-input'))?.focus({ preventScroll: true });
}
// 인용 한 줄: 투표·사다리 블록은 JSON 대신 "[투표 제안]"으로 보입니다(core/activityRequest.mjs).
const snippet = (text, t, n = 80) => plainPreview(activityPlainText(String(text || ''), t)).replace(/\s+/g, ' ').trim().slice(0, n) || (/!\[/.test(String(text)) ? t('chat.markdown.image') : '');

// 채널 안내 한 줄(들어옴·나감·설정 바뀜·판정·지운 글 등): 사람의 글이 아니라서 왼쪽(남의 글)·오른쪽(내 글) 어디에도 두지 않고
// 대화 칸 가운데 흐린 한 줄로 보여요(날짜 줄처럼). 지운 글과 같은 모양(아이콘 없음).
export function EventLine({ children, id, flash, onContextMenu }) {
  return (
    <div className={`event-line${flash ? ' flash' : ''}`} data-mid={id} onContextMenu={onContextMenu}>
      <span>{children}</span>
    </div>
  );
}

// 같은 사람이 이어서 바꾼 채널 설정(lib/settingRuns.js): 한 줄로 묶어 두고, 누르면 바로 아래에 하나씩 펼쳐요
export function SettingsRun({ run, open, onToggle }) {
  const { t } = useT();
  const last = run.list[run.list.length - 1];
  return (
    <div className="event-line event-run" data-mid={open ? undefined : last.id}>
      <button type="button" className="event-run-row" aria-expanded={open} onClick={onToggle}>
        <span>{t('system.settingsRun', { name: last.authorName, n: run.count })}</span><Icon.Chevron open={open} size={12} />
      </button>
    </div>
  );
}

// 다른 메시지를 가리키는 한 줄(답장, 질문에 대한 답)
// reply: 답장 머리로 보일 때 "○○에게 답장" 으로 씁니다(말풍선 안 원문, 카카오톡처럼).
// by: 이 인용을 단 답 글. 답을 쓴 뒤에 원문이 고쳐졌으면 이름 옆에 작은 "원문이 수정됨"을 붙입니다(lib/msgEdit.js sourceEditedAfter).
// compact: 원문이 바로 위에 있는 답장이라 원문 줄을 되풀이하지 않고 "↩ ○○에게 답장" 한 줄만(점검: 답 카드의 3분의 1이 바로 위 글의 반복이었음).
function Quote({ target, label, onJump, reply, by, compact = false, members = null }) {
  const { t } = useT();
  if (!target || isGone(target)) return null; // 인용 대상이 이 Mac에 없는 글이면 인용 부분을 생략합니다.
  if (target.concealed) return <button type="button" className="quote" onClick={() => onJump(target.id)}>{t('chat.msg.blocked')}</button>;
  if (compact) return <button type="button" className="quote compact" onClick={() => onJump(target.id)}><Icon.Reply size={12} /><span className="quote-who">{label || t('chat.msg.replyTo', { name: authorLabel(target, members) })}<SourceEdited source={target} reply={by} /></span></button>;
  return (
    <button className="quote" onClick={() => onJump(target.id)}>
      <span className="quote-who">{label || (reply ? t('chat.msg.replyTo', { name: authorLabel(target, members) }) : authorLabel(target, members))}<SourceEdited source={target} reply={by} /></span>
      <span className="quote-text">{target.deleted ? t('chat.msg.deleted') : lockedText(target) || snippet(messageText(target, t), t)}</span>
    </button>
  );
}

// 답을 쓴 뒤에 원문이 고쳐졌으면 인용 머리 이름 옆에 붙는 작은 표시
function SourceEdited({ source, reply }) {
  return sourceEditedAfter(source, reply) ? <span className="quote-edited">{sourceEdited()}</span> : null;
}

// 불러온 범위 밖의 원문: 답장 머리를 그릴 때 그 글 하나만 서버에서 가져와 "○○에게 답장 · 원문" 을 보입니다(가져오는 동안·못 가져오면 "답장한 원문 보기").
// 누르면 원문 주변을 불러와 그 글로 옮기고 강조합니다. 같은 글을 여러 답장이 가리켜도 한 번만 가져옵니다.
const sourceCaches = new WeakMap();
function fetchSource(user, roomId, id, reset = false) {
  let sourceCache = sourceCaches.get(user);
  if (!sourceCache) sourceCaches.set(user, (sourceCache = new Map()));
  const key = `${roomId}:${id}`;
  if (reset) sourceCache.delete(key);
  if (!sourceCache.has(key)) {
    const p = window.room.api('GET', `/api/rooms/${roomId}/messages/${id}`).then((r) => r?.message || null, () => { sourceCache.delete(key); return null; });
    sourceCache.set(key, p);
  }
  return sourceCache.get(key);
}
function ReplySource({ id, roomId, ctx, reply = false, by }) {
  const { t } = useT();
  const current = useRef(true);
  const [source, setSource] = useState(null);
  const account = ctx.user;
  useEffect(() => {
    current.current = true;
    let request = 0;
    let active = true;
    const load = (reset = false) => {
      const turn = ++request;
      if (reply) fetchSource(account, roomId, id, reset).then((message) => { if (active && turn === request) setSource(message); });
    };
    setSource(null);
    load();
    const off = window.room.onEvent((event) => {
      if (event.type === 'blocks.changed' && event.userId === account.id) {
        setSource(null);
        load(true);
      }
    });
    return () => { current.current = false; active = false; off(); };
  }, [account, id, roomId, reply]);
  const open = async () => {
    try {
      const message = source || (await window.room.api('GET', `/api/rooms/${roomId}/messages/${id}`)).message;
      if (!current.current) return;
      if (!message || message.deleted) return ctx.onToast?.(t('chat.msg.originalGone'), null, 'note');
      ctx.onOpenSource(id, message.threadId);
    } catch (error) { if (current.current) ctx.onToast?.(error.message, null, 'error'); }
  };
  if (reply && source && !source.deleted && !isGone(source)) {
    if (source.concealed) return <BusyButton className="quote" onClick={open}>{t('chat.msg.blocked')}</BusyButton>;
    return (
      <BusyButton className="quote" onClick={open}>
        <span className="quote-who">{t('chat.msg.replyTo', { name: authorLabel(source, ctx.members) })}<SourceEdited source={source} reply={by} /></span>
        <span className="quote-text">{lockedText(source) || snippet(messageText(source, t), t)}</span>
      </BusyButton>
    );
  }
  return <BusyButton className="quote" onClick={open}><Icon.Reply size={13} />{t('chat.msg.viewOriginal')}</BusyButton>;
}

// 판정 초안(작업 맡기기 → 판정 초안): 작업 공간이 제안한 판정을 골라 둔 채 메모·근거·첨부와 함께 보이고, 사람이 고르거나 고친 뒤 판정합니다.
// 판정은 지금처럼 ctx.onDecide 로 하고(같은 확인·같은 서버 길), 끝나면 검토 카드를 "판정함"으로 닫습니다.
export function AiDecisionDraft({ m, ctx, draft, kind, busy, setBusy, onSent }) {
  const { t } = useT();
  const r = draft.result || {};
  const features = useServerFeatures();
  const [outcome, setOutcome] = useState(() => draft.edited?.outcome || r.outcome || '');
  const [note, setNote] = useState(() => draft.edited?.decisionNote ?? r.decisionNote ?? '');
  const [mine, setMine] = useState(() => draft.edited?.attach || {});
  const files = taskFiles(draft);
  const source = React.useMemo(() => roomFiles(m.roomId), [m.roomId]);
  const attach = useAttach(source);
  const needNote = outcome === 'conditional' && !note.trim();
  const save = (patch) => window.room.aiTaskEdit(m.roomId, draft.id, patch).then(() => true, (e) => { ctx.onToast?.(e.message, null, 'error'); return false; });
  const kept = useRef(note); // 저장된 메모
  const keepNote = () => {
    const was = kept.current;
    if (note === was) return undefined;
    kept.current = note;
    return save({ decisionNote: note }).then((ok) => { if (!ok && kept.current === note) kept.current = was; return ok; });
  };
  useLeaveSave(keepNote); // 적던 채로 다른 대화로 가도 저장해요
  const picked = files.filter((f) => mine[f.ref]);
  const total = picked.length + attach.files.length;
  async function decide() {
    if (!outcome || needNote || busy) return;
    if (total > 5) return ctx.onToast?.(t('chat.msg.decisionFilesMax'), null, 'error');
    setBusy(true);
    try {
      let reviewed;
      let uploaded = [];
      try {
        if (m.meta?.direct) {
          // 직접 쓴 답에서 생긴 요청: 지금 답변 판을 확인해 함께 보냅니다(판정 카드의 원래 흐름과 같음).
          const { message } = await window.room.api('GET', `/api/rooms/${m.roomId}/messages/${m.meta.draftId}`);
          if (!message?.body || message.deleted || message.locked || !Number.isSafeInteger(message.bodyRev)) throw new Error(t('chat.msg.cantJudge'));
          reviewed = message.bodyRev;
        }
        // 판정에 붙이기로 고른 내 파일은 판정 직전에 방에 올립니다(골랐다는 것이 확인이라 비밀값 경고는 묻지 않음).
        if (picked.length) uploaded = await window.room.aiTaskUpload(m.roomId, draft.id, picked.map((f) => f.ref), true);
      } catch (error) {
        if (error.code !== 'cancelled') ctx.onToast?.(error.message, null, 'error');
        return;
      }
      let out;
      try {
        out = await ctx.onDecide(m, outcome, note.trim(), reviewed, [...uploaded, ...attach.files.map((f) => f.id)]);
      } catch {
        return; // 판정 실패는 판정하는 곳(App 의 decide)이 알렸습니다.
      }
      attach.reset(attach.files);
      window.room.aiTaskClose(m.roomId, draft.id, 'sent', out?.message?.id || null).catch(() => {});
      onSent();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="decision-ai" {...(features.decisionFiles ? attach.dragProps : {})}>
      <div className="decision-ai-head"><span className="spark-icon" aria-hidden="true">✦</span><b>{t('chat.msg.draftTitle')}</b><Chip tone="accent">{t('chat.msg.awaitingReview')}</Chip>
        <span className="grow" />
        <BusyButton className="link-btn" onClick={() => window.room.aiTaskClose(m.roomId, draft.id, 'discarded').catch((e) => ctx.onToast?.(e.message, null, 'error'))}>{t('chat.msg.discardDraft')}</BusyButton>
      </div>
      {draft.reason && <p className="decision-hint warn">{sentenceLines(draft.reason)}</p>}
      <div className="decision-actions answer-picks" role="group" aria-label={t('chat.msg.decision')}>
        {['approve', 'conditional', 'reject'].map((o) => (
          <button key={o} type="button" aria-pressed={outcome === o} disabled={busy} className={`btn sm${outcome === o ? ' picked' : ''}`} onClick={() => { setOutcome(o); save({ outcome: o }); }}>
            {outcome === o ? <Icon.Check size={14} /> : null}{outcomeLabel(kind, o)}
          </button>
        ))}
        {r.outcome && <span className="hint">{t('chat.msg.wsSuggests', { label: outcomeLabel(kind, r.outcome) })}</span>}
      </div>
      <AutoTextarea className="input decision-ai-note" value={note} maxLength={500} min={56} max={200} disabled={busy} aria-label={t('chat.msg.decisionNote')}
        placeholder={outcome === 'conditional' ? t('chat.msg.noteCond') : outcome === 'reject' ? t('chat.msg.noteReject') : t('chat.msg.noteOpt')}
        onChange={(e) => setNote(e.target.value)} onBlur={keepNote} />
      {r.basis && <p className="decision-ai-basis">{(draft.rounds || []).some((x) => x.note) ? t('chat.msg.basisNote', { basis: r.basis, note: draft.rounds.find((x) => x.note).note.slice(0, 60) }) : t('chat.msg.basis', { basis: r.basis })}</p>}
      {features.decisionFiles && (files.length > 0 || attach.files.length > 0 || attach.uploading > 0) && (
        <div className="decision-ai-files">
          {files.map((f) => (
            <label key={f.ref} className="decision-ai-file"><input type="checkbox" checked={!!mine[f.ref]} disabled={busy} onChange={() => { const next = { ...mine, [f.ref]: !mine[f.ref] }; setMine(next); save({ attach: next }); }} />
              <Icon.Doc size={13} /><FileName className="file-name" name={f.name} /><span className="mi-sub">{t('chat.msg.attachToDecision')}</span></label>
          ))}
          <AttachChips attach={attach} onToast={ctx.onToast} />
        </div>
      )}
      {attach.error && <p className="error-text" role="alert">{sentenceLines(attach.error)}</p>}
      <div className="decision-actions">
        {features.decisionFiles && <button type="button" className="btn text sm" disabled={busy || attach.uploading > 0} onClick={() => attach.pick()}><Icon.Clip size={14} />{t('chat.msg.attach')}</button>}
        <span className="grow" />
        <button className="btn primary" disabled={busy || !outcome || needNote || attach.uploading > 0} onClick={decide}>{outcome ? t('chat.msg.decideAs', { label: outcomeLabel(kind, outcome) }) : t('chat.msg.pickDecision')}</button>
      </div>
    </div>
  );
}

function DecisionCard({ m, ctx, flash }) {
  const { t } = useT();
  const leftWhere = roomWord(ctx.dm, '을/를', t); // hangul-ok: josa arg of the core helper
  const { user, members } = ctx;
  const kind = m.meta?.decisionKind || 'tech';
  const d = m.decision;
  const outdated = !!m.meta?.outdatedQuestion;
  const directAnswer = m.meta?.direct && m.meta?.draftId ? ctx.getMsg?.(m.meta.draftId) : null;
  const [reviewedAnswer, setReviewedAnswer] = useState(null);
  const mine = m.targetUserId === user.id;
  const target = members.find((x) => x.userId === m.targetUserId);
  // 내 AI에게 맡긴 판정 초안(이 Mac 의 내 AI 기록, lib/aiTask.js). 내가 판정할 카드에서만 씁니다.
  const draft = useTaskDraft(m.roomId, m.id);
  const taskDraft = mine && !d ? draft : null;
  const decisionPost = d && ctx.decisionOf?.(m.id);
  const decisionFiles = decisionPost?.meta?.files || [];
  const [picked, setPicked] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // 판정을 올리는 데 성공했지만 판정 결과 알림이 아직 오지 않은 동안(연결이 끊겼을 때 등): 단추를 다시 누르지 않게 올렸다고만 보입니다.
  const [sent, setSent] = useState(false);
  const closed = d?.outcome === 'superseded' || d?.outcome === 'closed';
  // 닫힌 까닭: 협의는 물은 사람이 닫거나(다른 사람에게 다시 묻기) 물은 사람이 나가도 닫혀요. 그 밖은 담당자가 나간 때예요.
  const askerId = m.meta?.askerId;
  const closedWhy = m.meta?.consult && askerId && d?.decidedBy === askerId ? t(askerId === user.id ? 'chat.msg.askerClosedMe' : 'chat.msg.askerClosed', { name: members.find((x) => x.userId === askerId)?.name || t('chat.msg.asker') })
    : m.meta?.consult && target && !members.some((x) => x.userId === askerId) ? t('chat.msg.askerLeftClosed', { where: leftWhere, dm: !!ctx.dm })
      : t('chat.msg.ownerLeftClosed', { where: leftWhere, dm: !!ctx.dm });
  // 판정이 끝났거나 닫힌 카드는 내 화면에서 접거나 숨길 수 있습니다(아직 판정할 것은 놓치지 않게 그대로 둡니다).
  const view = useDecisionView(m.roomId)[m.id];
  const [askHide, setAskHide] = useState(false);
  const folded = !!d && view === 'folded';
  // 조건부로 판정할 때는 조건을 꼭 적습니다.
  const needNote = picked === 'conditional' && !note.trim();
  // 반영 확인(lib/reflectCheck.js): 판정한 사람·질문한 사람이 판정의 MR·Jira 상태를 내 AI 에게 읽기만 하게 맡깁니다.
  // reflectAsked: 이 카드에서 요청 글을 채웠는지(그 뒤에 "스레드에 반영 결과 올리기"를 보임). reflectText: 올릴 한 줄(null 이면 닫힘).
  const reflectable = !!d && ctx.hasAi && !!ctx.onTicket;
  const reflectLinks = reflectable ? cardReflectLinks(m, ctx.getMsg) : [];
  const canReflect = reflectable && canCheckReflect(m, user.id, ctx.hasAi, reflectLinks);
  const [reflectAsked, setReflectAsked] = useState(false);
  const [reflectText, setReflectText] = useState(null);
  const reflectPosting = useRef(false);
  async function postReflect() {
    const body = reflectText?.trim();
    if (!body || reflectPosting.current) return;
    reflectPosting.current = true;
    try {
      await ctx.onTicket(m, 'reflectPost', body);
      setReflectText(null);
    } catch {
      // 실패는 알림 줄로 알렸습니다. 적은 글은 그대로 두어 다시 올릴 수 있게 합니다.
    } finally {
      reflectPosting.current = false;
    }
  }

  const preview = picked ? reviewedAnswer : directAnswer;
  const displayTitle = cutTitle((d ? d.title : answerLead(preview, t)) || m.meta?.title, m.body) || m.body;

  // 제목은 무엇을 물었는지(질문의 첫 줄)이고, 답의 첫 줄은 사유와 다를 때만 아래에 보여요(MA4b-13, DM-99: 같은 글이 두 번 보이지 않게).
  const asked = askedLine(ctx.getMsg?.(m.meta?.questionId), t);
  const answered = asked && displayTitle && !sameAnswer(displayTitle, d?.note) && displayTitle !== asked ? displayTitle : '';
  const noteShown = d?.note && (asked || !(d.note.trim() === String(displayTitle || '').trim())) ? d.note : '';

  async function pickOutcome(outcome) {
    if (m.meta?.direct) {
      setBusy(true);
      try {
        const { message } = await window.room.api('GET', `/api/rooms/${m.roomId}/messages/${m.meta.draftId}`);
        if (!message?.body || message.deleted || message.locked || !Number.isSafeInteger(message.bodyRev)) {
          throw new Error(t('chat.msg.cantJudge'));
        }
        setReviewedAnswer(message);
      } catch (error) {
        ctx.onToast?.(error.message, null, 'error');
        return;
      } finally {
        setBusy(false);
      }
    }
    setPicked(outcome);
  }

  async function decide() {
    if (needNote || busy) return;
    setBusy(true);
    try {
      await ctx.onDecide(m, picked, note.trim(), reviewedAnswer?.bodyRev);
      setSent(true);
    } catch (error) {
      if (error.code === 'answer_changed') setPicked(null);
    } finally {
      setBusy(false);
    }
  }

  if (d && view === 'hidden') return null;
  return (
    <div className={`decision${d ? ' done' : ''}${outdated ? ' outdated' : ''}${folded ? ' folded' : ''}${flash ? ' flash' : ''}`} data-mid={m.id}>
      <div className="decision-top">
        <div className="decision-kind">{outdated ? t('chat.msg.dkOutdated') : closed ? t('chat.msg.dkClosed') : d ? t('chat.msg.dkDone') : t('chat.msg.dkRequest')} · {DECISION_KIND[kind]}{m.meta?.dueAt && !closed && <DueChip dueAt={m.meta.dueAt} done={!!d} />}</div>
        {d && (
          <span className="decision-tools">
            <button type="button" className="link-btn" aria-expanded={!folded} onClick={() => setDecisionView(m.roomId, m.id, folded ? '' : 'folded')}>{folded ? <Icon.Right size={12} /> : <Icon.Down size={12} />}{folded ? t('chat.msg.expand') : t('chat.msg.collapse')}</button>
            <button type="button" className="link-btn" onClick={() => setAskHide(true)}><Icon.Close size={12} />{t('chat.msg.hide')}</button>
          </span>
        )}
      </div>
      <div className="decision-title selectable">{d && !closed && <Chip tone={outcomeTone(d.outcome, d.choice)}>{outcomeLabel(kind, d.outcome, d.choice)}</Chip>}<span>{asked || plainPreview(displayTitle)}</span></div>
      {!folded && answered && <p className="decision-answer selectable">{t('chat.msg.answerLine', { text: plainPreview(answered) })}</p>}
      {askHide && (
        <Confirm title={t('chat.msg.hideCardAsk')}
          onClose={() => setAskHide(false)} onConfirm={() => { setAskHide(false); setDecisionView(m.roomId, m.id, 'hidden'); }} />
      )}
      {!folded && (<>
      {outdated && (
        <div className="decision-wait outdated-question">
          <Icon.Clock size={14} />
          <span>{d ? t('chat.msg.outdatedDone') : m.meta?.direct ? t('chat.msg.outdatedDirect') : t('chat.msg.outdatedResearch')}</span>
          {m.meta?.questionBasis && <details className="fold-line"><summary>{t('chat.msg.thenQuestion')}</summary><p className="selectable">{m.meta.questionBasis}</p></details>}
        </div>
      )}
      {d?.outcome === 'superseded' && (
        <div className="decision-wait"><Icon.Clock size={14} />{sentenceLines(t('chat.msg.superseded'))}</div>
      )}
      {d?.outcome === 'closed' && (
        <div className="decision-wait"><Icon.Clock size={14} />{closedWhy}</div>
      )}
      {d && !closed && (
        <div className="decision-result">
          {noteShown && <Markdown text={d.replyTruncated ? `${noteShown}…` : noteShown} names={ctx.names} me={ctx.user?.name} className="decision-note msg-body selectable" />}
          <span className="decision-by">{shownName(d.decidedByName, t)} · {clock(d.createdAt)}</span>
          {ctx.onDecisionWork && m.meta?.askerId === user.id && !outdated && !closed && <button type="button" className="link-btn" onClick={() => ctx.onDecisionWork(m.id)}><Icon.Lock size={14} />{t('chat.shareBox.resumeInWork')}</button>}
          {/* 판정에 붙인 첨부(첨부를 받는 서버에서만): 방에 남은 판정 글에 붙어 있습니다. */}
          {decisionFiles.length > 0 && <MessageFiles onWorkspaceFile={ctx.onWorkspaceFile} messageId={decisionPost.id} post={decisionPost} onShot={ctx.onShot} files={decisionFiles} source={ctx.files} onToast={ctx.onToast} />}
          {/* 판정 내용으로 Jira 티켓 초안을 만듭니다. "티켓 초안"은 내 AI 입력칸에 요청 글을 채우기만 하고 보내지 않습니다. */}
          {ctx.onTicket && (
            <div className="decision-actions ticket">
              {ctx.hasAi && <BusyButton className="btn sm" onClick={() => quiet(ctx.onTicket(m, 'ai'))}><Icon.Doc size={14} />{t('chat.msg.ticketDraft')}</BusyButton>}
              <button className="btn text sm" onClick={() => quiet(ctx.onTicket(m, 'copy'))}><Icon.Copy size={14} />{t('chat.msg.copyDraft')}</button>
              {canReflect && <BusyButton className="btn sm" onClick={() => quiet(ctx.onTicket(m, 'reflect').then((ok) => { if (ok === true) setReflectAsked(true); }))}><Icon.Check size={14} />{t('chat.msg.confirmApplied')}</BusyButton>}
              {canReflect && reflectAsked && ctx.canPost && m.meta?.questionId && reflectText === null && (
                <button className="btn text sm" onClick={() => setReflectText(reflectLine(reflectLinks))}>{t('chat.msg.postResult')}</button>
              )}
            </div>
          )}
        </div>
      )}
      {/* 판정은 그때의 답글에 대한 기록이라 카드 글은 그대로 두고, 그 뒤 답글이 고쳐졌다는 것과 지금 답글로 가는 길만 보여요(서버 answerEdited). */}
      {d?.answerEdited && !closed && (
        <div className="decision-wait"><Icon.Edit size={14} /><span>{t('chat.msg.answerEditedAfter')}</span>
          {m.meta?.draftId && <BusyButton className="link-btn" onClick={async () => {
            try {
              const { message } = await window.room.api('GET', `/api/rooms/${m.roomId}/messages/${m.meta.draftId}`);
              if (!message || message.deleted) return ctx.onToast?.(t('chat.msg.replyGone'), null, 'note');
              ctx.onOpenSource(message.id, message.threadId);
            } catch (error) { ctx.onToast?.(error.message, null, 'error'); }
          }}>{t('chat.msg.viewCurrentReply')}</BusyButton>}
        </div>
      )}
      {/* 반영 결과 한 줄: 내 AI 창에서 확인한 상태를 사람이 적어 판정 질문의 스레드에 일반 답글로 올립니다(자동으로 올리지 않음). */}
      {d && !closed && reflectText !== null && (
        <div className="decision-confirm">
          <p className="decision-hint">{t('chat.msg.enterStatus')}</p>
          <input className="input" autoFocus value={reflectText} maxLength={500} aria-label={t('chat.msg.resultAria')}
            onChange={(e) => setReflectText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 한글 조합 중의 Enter·Esc 는 조합을 끝내는 키
              if (e.key === 'Enter') quiet(postReflect());
              if (e.key === 'Escape') { e.stopPropagation(); setReflectText(null); }
            }} />
          <div className="decision-actions end">
            <button className="btn text" onClick={() => setReflectText(null)}>{t('common.cancel')}</button>
            <BusyButton className="btn primary" disabled={!reflectText.trim()} onClick={postReflect}>{t('chat.msg.postToThread')}</BusyButton>
          </div>
        </div>
      )}
      {!d && !outdated && !mine && (
        <div className="decision-wait"><Icon.Clock size={14} />{t('chat.msg.waitingDecision', { name: target?.name || m.targetName || t('chat.msg.ownerMid') })}</div>
      )}
      {!d && !outdated && mine && !ctx.canPost && (
        <div className="decision-wait"><Icon.Clock size={14} />{t('chat.msg.archivedNoDecide')}</div>
      )}
      {!d && mine && ctx.canPost && sent && (
        <div className="decision-wait"><Icon.Check size={14} />{t('chat.msg.decisionSent')}</div>
      )}
      {!d && !outdated && mine && ctx.canPost && !sent && !picked && taskDraft && taskDraft.status !== 'pending' && (
        <div className="decision-wait"><WorkSpin />{taskDraft.status === 'queued' ? t('chat.msg.draftQueued') : t('chat.msg.draftWriting')}
          <BusyButton className="link-btn" onClick={() => window.room.aiTaskCancel(m.roomId, taskDraft.id).catch((e) => ctx.onToast?.(e.message, null, 'error'))}>{t('chat.msg.stop')}</BusyButton>
        </div>
      )}
      {!d && !outdated && mine && ctx.canPost && !sent && !picked && taskDraft?.status === 'pending' && taskDraft.result && (
        <AiDecisionDraft key={`${taskDraft.id}:${taskDraft.streamId || ''}`} m={m} ctx={ctx} draft={taskDraft} kind={kind} busy={busy} setBusy={setBusy} onSent={() => setSent(true)} />
      )}
      {!d && !outdated && mine && ctx.canPost && !sent && !picked && !(taskDraft?.status === 'pending' && taskDraft.result) && (
        <>
          {/* direct: 내가 AI 없이 직접 쓴 답에서 생긴 요청 */}
          <p className="decision-hint">{m.meta?.direct ? t('chat.msg.decideMine') : t('chat.msg.decideBot')}</p>
          <div className="decision-actions">
            {/* 셋 다 같은 모양: 하나만 채우면 이미 고른 것처럼 보여요(MA4b-11, 질문 카드의 빠른 판정과 같게) */}
            {['approve', 'conditional', 'reject'].map((o) => <button key={o} type="button" className="btn sm" disabled={busy} onClick={() => pickOutcome(o)}>{outcomeLabel(kind, o)}</button>)}
            <span className="grow" />
            {/* [다시 조사 요청]: 내 봇이 답을 다시 쓰게 합니다(방에 요청 줄이 남음). */}
            {(!m.meta?.direct || ctx.canInvestigate) && <RetryButton className="btn text" onClick={() => quiet(ctx.onRedraft(m))}>{t('ai.chat.reresearch')}</RetryButton>}
          </div>
        </>
      )}
      {!d && outdated && mine && ctx.canPost && !sent && (
        <div className="decision-actions end">
          <RetryButton className="btn primary" onClick={() => quiet(m.meta?.direct ? ctx.onThread?.({id:m.meta.questionId}, true) : ctx.onRedraft?.(m))}>
            {m.meta?.direct ? t('chat.msg.reAnswer') : t('chat.msg.reResearchEdited')}
          </RetryButton>
        </div>
      )}
      {!d && !outdated && mine && ctx.canPost && !sent && picked && (
        <div className="decision-confirm">
          {reviewedAnswer && <details className="fold-line"><summary>{t('chat.msg.viewReply')}</summary><p className="selectable">{reviewedAnswer.body}</p></details>}
          <input className="input" autoFocus value={note} maxLength={500} placeholder={picked === 'approve' ? t('chat.msg.noteOpt') : picked === 'conditional' ? t('chat.msg.noteCond') : t('chat.msg.noteReject')}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 한글 조합 중의 Enter·Esc 는 조합을 끝내는 키
              if (e.key === 'Enter') decide();
              if (e.key === 'Escape') { e.stopPropagation(); setPicked(null); }
            }} />
          <div className="decision-actions end">
            <button className="btn text" onClick={() => { setPicked(null); setNote(''); }}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || needNote} onClick={decide}>{t('chat.msg.decideAs', { label: outcomeLabel(kind, picked) })}</button>
          </div>
        </div>
      )}
      </>)}
    </div>
  );
}

const NO_NAMES = new Set();
// 글 고치기 입력칸. @ 를 치면 새 글 입력칸과 같은 사람·AI·@ALL 목록이 뜨고(lib/useMentionPicker.js),
// 저장할 때 부른 사람·AI 를 새 글과 같은 규칙으로 정해 함께 보냅니다(lib/mentionPick.js editMentions → App 의 edit).
// members·user·dm: 지금 방의 구성원·나·1:1 대화인지, online: 방 서버에 붙어 있는지 묻는 함수(끊기면 AI 를 부르지 않음), dupNames: 같은 이름들
const sameIds = (a = [], b = []) => { const x = new Set(a || []); const y = new Set(b || []); return x.size === y.size && [...x].every((id) => y.has(id)); };

// answersOf(m): 이 글에 달린 답과 이 글로 AI 가 만든 진행 중인 투표(lib/msgEdit.js editAnswers). 답이 있으면 저장 전에 확인 창을 띄웁니다.
function EditBox({ m, members, svcBots = lastRoomSvcBots(m.roomId), user, dm, online, dupNames, answersOf, onSave, onCancel, onDirty, onMentionNeed = null, reopened = false }) {
  const { t } = useT();
  useEffect(() => { onMentionNeed?.(); }, [onMentionNeed]); // 구성원이 많은 방: 고치기를 열면 멘션 명단을 받아요(lib/useRoomMembers.js)
  const [kept] = useState(() => keptEdit(m.id)); // 고치다가 다른 채널에 다녀왔으면 그 글부터(lib/editDrafts.js)
  const [text, setText] = useState(kept?.text ?? m.body);
  const [error, setError] = useState('');
  useEffect(() => {
    const dirty = toWire(text).trim() !== m.body;
    onDirty?.(dirty);
    if (dirty) keepEdit(m.id, { roomId: m.roomId, message: m, text, picks: { picked: picker.picked.current, pickedAi: picker.pickedAi.current } });
    else dropEdit(m.id);
  }, [text, m.body]); // eslint-disable-line react-hooks/exhaustive-deps
  const input = useRef(null);
  const botConsent = useBotConsent(JSON.stringify([user.id, m.roomId, m.id, m.bodyRev]));
  const [first] = useState(() => kept?.picks || editMentionPicks(m, members)); // 이 글에서 이미 부른 사람·AI(동명이인 가운데 그 사람 그대로)
  const connected = online?.() !== false;
  const picker = useMentionPicker({ input, text, setText: (next) => { setError(''); setText(next); }, members, userId: user.id, dm, ai: aiCallable(m) && connected, ...first });
  const pickList = useBlurClose(picker.close);
  const names = React.useMemo(() => shownNames(mentionNamesOf(members, svcBots), svcBots, fromThread(m)), [members, svcBots, m]); // 말풍선과 같은 이름을 칠해요
  useMentionHighlights(input, text, names, picker.everyoneOpen);
  const beforeEdit = useRef(null);
  const [busy, setBusy] = useState(false);
  const placed = useRef(false);
  const saving = useRef(false); // 같은 순간에 Enter 가 두 번 와도(화면이 다시 그려지기 전) 한 번만 보냅니다.
  const [ask, setAsk] = useState(null); // 답이 달린 글의 저장 전 확인: { title, body, picks }
  async function save() {
    if (saving.current) return; // Enter 를 거듭 눌러도 한 번만 고칩니다(받은 사람의 확인 기록이 두 번 무효가 되지 않게).
    const body = toWire(text).trim(); // 글머리표 "• " 는 마크다운 "- " 로(lib/listInput.js)
    if (!body) return onCancel();
    // 부른 사람·AI·@ALL 은 새 글 보내기와 같은 규칙입니다. 부를 수 없는 AI 가 있으면 저장하지 않고 까닭을 보입니다.
    const picks = editMentions({ text, message: m, members, userId: user.id, dm, online: connected, picked: picker.picked.current, pickedAi: picker.pickedAi.current, svcBots: lastRoomSvcBots(m.roomId) });
    if (picks.error) { setError(picks.error); return; }
    // 글자가 같아도 부른 AI 가 달라졌으면(표기는 있었지만 호출이 빠진 글에 AI 를 다시 고름) 저장해 다시 부릅니다. 둘 다 같으면 바꿀 것이 없습니다.
    if (body === m.body && sameIds(picks.aiMentions, m.meta?.aiMentions)) return onCancel();
    // 답이 달린 글이면 먼저 묻습니다(답들에 "원문이 수정됨"이 보이고, 다시 부른 AI 가 만든 진행 중인 투표는 마감한 뒤 새로 만듦).
    const title = answersOf ? editConfirmText(answersOf(m), picks.aiMentions || []) : null;
    if (title) { setAsk({ title, body, picks }); return; }
    await send(body, picks);
  }
  async function send(body, picks) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    let putBack = null;
    try {
      if (picks.aiMentions?.length) {
        let meta = null;
        try { meta = await botConsent.channel({ roomId: m.roomId, meta: { aiMentions: picks.aiMentions }, files: filesToAsk(m), members, userId: user.id }, 'save'); }
        catch (e) { setError(e.message); }
        if (!meta || !input.current || toWire(input.current.value).trim() !== body) {
          saving.current = false;
          setBusy(false);
          return;
        }
        picks = { ...picks, aiMentions: meta.aiMentions || [], aiFiles: meta.aiFiles }; // 보내기를 허용하지 않은 봇은 부르지 않고 글만 고쳐요(정함 154)
      }
      putBack = takeEdit(m.id);
      await onSave(body, picks);
      onCancel();
    } catch (e) {
      putBack?.();
      saving.current = false;
      setBusy(false);
      // 5분이 지났거나(edit_window_passed) AI 글이라(ai_not_editable) 서버가 거절했으면 고친 글자를 그대로 둔 채 까닭을 보입니다(복사해 새로 보낼 수 있게).
      if (['edit_window_passed', 'ai_not_editable'].includes(e?.code)) setError(e.message);
    }
  }
  return (
    <div className="edit-box">
      {botConsent.dialog}
      {picker.open && <MentionList picker={picker} dupNames={dupNames || NO_NAMES} flip dm={dm} />}
      <AutoTextarea ref={input} list autoFocus={!reopened} value={text} min={44} aria-label={t('chat.msg.editMessage')} {...picker.comboProps}
        onBeforeInput={(e) => { beforeEdit.current = { start: e.target.selectionStart, end: e.target.selectionEnd }; }}
        onChange={(e) => { picker.change(e.target.value, beforeEdit.current); beforeEdit.current = null; picker.refresh(e.target); }}
        onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && picker.refresh(e.target)}
        onClick={(e) => picker.refresh(e.target)}
        onBlur={pickList.blur}
        onFocus={(e) => { pickList.focus(); if (picker.open) picker.refresh(e.target); if (placed.current) return; placed.current = true; e.target.setSelectionRange(e.target.value.length, e.target.value.length); if (!reopened) e.target.scrollTop = e.target.scrollHeight; } /* 처음 열 때만 끝으로(다른 앱에 갔다 와도 커서가 튀지 않게). 긴 글이면 커서가 있는 끝줄이 보이게 */}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 한글 조합 중의 Esc 로 고친 내용이 사라지지 않게
          if (picker.onKeyDown(e)) return; // @ 목록이 열려 있으면 ↑↓·Enter·Tab 은 고르기, Esc 는 목록만 닫기
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
          if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
        }} />
      {error && <div className="composer-warn" role="alert">{sentenceLines(error)}</div>}
      {ask && <Confirm title={ask.title} onClose={() => { setAsk(null); input.current?.focus(); }} onConfirm={async () => { const { body, picks } = ask; setAsk(null); await send(body, picks); }} />}
      <div className="edit-actions">
        {/* 키 안내(Enter 저장·Esc 취소)는 보이는 글 대신 [저장] 말풍선에 둬요. */}
        <button className="btn text sm" onClick={onCancel}>{t('common.cancel')}</button>
        <Tip text={t('chat.msg.editKeys')}>{(id) => <BusyButton className="btn primary sm" aria-describedby={id} busy={busy} busyText={t('chat.msg.saving')} disabled={!text.trim()} onClick={save}>{t('common.save')}</BusyButton>}</Tip>
      </div>
    </div>
  );
}

// 받아 온 링크 미리보기는 다시 받지 않게 기억해 둡니다(주소 → 제목·설명). 못 받은 주소(null)는 기억하지 않습니다.
const previewCache = new Map();
function loadPreview(url) {
  return cachedLoad(previewCache, url, () => window.room.linkPreview(url));
}

// 링크 미리보기 카드: 제목·설명을 가져오지 못하면 아무것도 그리지 않습니다.
function LinkCard({ url }) {
  const [p, setP] = useState(null);
  useEffect(() => {
    let alive = true;
    loadPreview(url).then((r) => alive && setP(r));
    return () => { alive = false; };
  }, [url]);
  if (!p) return null;
  return (
    <button className="link-card" title={p.url} onClick={() => window.room.openExternal(p.url)}>
      <span className="link-card-site">{p.site}</span>
      <span className="link-card-title">{p.title}</span>
      {p.description && <span className="link-card-desc">{p.description}</span>}
    </button>
  );
}

// Jira·Confluence·GitLab 링크 카드: 주소에서 알 수 있는 것(종류, 티켓 키, 프로젝트·MR 번호 등)만 보여 줍니다.
// 이 앱은 그 서비스에 로그인해 있지 않아서 제목·상태는 가져오지 않습니다.
const SERVICE_ICON = {
  ticket: <path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8zM14 6v12" />,
  page: <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5zM14 3v5h5M9 13h6M9 17h4" />,
  mr: <path d="M6 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 8v8M18 16v-5a3 3 0 0 0-3-3h-3M14 5l-3 3 3 3" />,
  issue: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16.5v.5" />,
  commit: <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 12h6M15 12h6" />,
};
function ServiceCard({ url, kind }) {
  return (
    <button className={`link-card service ${kind.service}`} title={url} onClick={() => window.room.openExternal(url)}>
      <span className="service-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{SERVICE_ICON[kind.type]}</svg>
      </span>
      <span className="service-text">
        <span className="link-card-site">{kind.label} · {kind.host}</span>
        <span className="link-card-title">{kind.title}</span>
        {kind.detail && <span className="link-card-desc">{kind.detail}</span>}
      </span>
    </button>
  );
}

// 반응 줄: 누르면 내 반응을 달거나 빼고, 마우스를 올리면 누가 눌렀는지 보입니다.
// who: 동작 단추 이름 앞에 붙일 글쓴이·시각(메시지마다 같은 이름이라 구분되지 않던 것을 막음). open: 반응 고르기 메뉴가 열려 있는지
// 움직임(interact.css, 디자인 시안의 반응): 처음 그릴 때(대화를 열거나 굴려 다시 그림)는 그대로 두고, 그린 뒤에 새로 붙은 반응은 톡 붙고(.enter),
// 내가 누른 반응은 이모지가 튀고(.bump), 수가 바뀌면 아래에서 올라와요(.num.tick). 처음 본 모습은 useRef 에 적어 두고 그와 다를 때만 움직여요.
function Reactions({ m, ctx, onPick, who = '', open = false }) {
  const { t } = useT();
  const first = useRef(null);
  if (!first.current) first.current = new Map((m.reactions || []).map((r) => [r.emoji, { n: r.users.length, mine: r.users.some((u) => u.id === ctx.user.id) }]));
  if (!m.reactions?.length) return null;
  return (
    <div className="reactions">
      {m.reactions.map((r) => {
        const mine = r.users.some((u) => u.id === ctx.user.id);
        const names = r.users.map((u) => (u.id === ctx.user.id ? t('chat.msg.me') : u.name)).join(', ');
        const n = r.users.length;
        // 그린 뒤에 처음 나타난 반응은 그 순간의 모습을 적어 두고(.enter 는 계속 붙여 두어 다시 그려도 움직임이 끊기지 않음), 그 뒤 바뀜만 움직여요.
        if (!first.current.has(r.emoji)) first.current.set(r.emoji, { n, mine, fresh: true });
        const was = first.current.get(r.emoji);
        // 한 번이라도 바뀐 뒤에는 처음 값으로 돌아와도 움직여요(수 2→1→2, 눌렀다 떼고 다시 누름).
        if (n !== was.n) was.moved = true;
        if (mine !== was.mine) was.toggled = true;
        const tick = !!was.moved;
        const bump = mine && !!was.toggled;
        return (
          <button key={r.emoji} className={`reaction${mine ? ' mine' : ''}${was.fresh ? ' enter' : ''}`} data-tip={names} aria-label={t('chat.msg.reactionAria', { emoji: r.emoji, n: r.users.length, names })} aria-pressed={mine} aria-disabled={!ctx.canPost || undefined} title={ctx.canPost ? undefined : t('chat.msg.archivedNoReact')}
            onClick={() => ctx.canPost && quiet(ctx.onReact(m, r.emoji))}>
            <span key={bump ? 'mine' : 'other'} className={`reaction-emoji${bump ? ' bump' : ''}`}>{r.emoji}</span><span key={tick ? n : 'n'} className={`reaction-n num${tick ? ' tick' : ''}`}>{num(n)}</span>
          </button>
        );
      })}
      {ctx.canPost && <button className="reaction add" aria-label={who ? t('chat.msg.addReactionTo', { who }) : t('chat.msg.addReaction')} aria-haspopup="menu" aria-expanded={open} title={t('chat.msg.addReaction')} onClick={(e) => onPick(e.currentTarget)}><Icon.Smile size={14} /></button>}
    </div>
  );
}

// 방 본문의 원글 아래: "댓글 N개 · 마지막 시각". 누르면 스레드가 열립니다.
// failed: 이 스레드에 보내지 못한 내 답글 수. 답글이 아직 없어도 찾아갈 수 있게 줄을 보여요.
function ThreadLink({ m, ctx, failed }) {
  const { t } = useT();
  if (ctx.inThread || !(m.thread?.count || failed)) return null;
  const note = failed > 0 && <span className="thread-failed"><i className="unsent-mark" aria-hidden="true">!</i>{t('chat.msg.unsentReplies', { n: failed })}</span>;
  if (!m.thread?.count) return <button className="thread-link" onClick={() => quiet(ctx.onThread(m))}>{note}</button>;
  return (
    <button className={`thread-link${m.thread.unread ? ' unread' : ''}`} onClick={() => quiet(ctx.onThread(m))}>
      {/* 답글을 쓴 사람 얼굴(최대 3명, 겹쳐 놓음). 모르면 말풍선 아이콘 */}
      {m.thread.participants?.length ? <span className="thread-faces" aria-hidden="true">{m.thread.participants.slice(0, 3).map((id) => <Avatar key={id} id={id} name={ctx.members?.find((x) => x.userId === id)?.name || ''} size="xs" />)}</span> : <Icon.Chat size={14} />}<b>{t('chat.msg.repliesN', { n: m.thread.count })}</b><span className="thread-when">{t('chat.msg.lastWhen', { when: shortWhen(m.thread.lastAt) })}</span>
      {m.thread.unread > 0 && <span className="thread-new">{t('chat.msg.newReplies', { n: m.thread.unread })}</span>}
      {note}
    </button>
  );
}

// 아주 긴 글은 접어 두고 "더 보기"로 펼칩니다.
// onMention: @이름 을 누르면 그 구성원의 프로필을 엽니다.
// top: 말풍선 안 맨 위에 둘 것(오른쪽 내 답장의 원문). aside: 오른쪽에 두는 내 글이면 보낸 시각을 말풍선 바로 왼쪽에 붙입니다(답장 줄·링크 카드가 말풍선보다 넓어도 시각이 떨어지지 않게).
/**
 * 서비스 봇 진행 카드(설계안 7.6): 본문은 실행 Mac 이 쓴 글(serviceBots/post.mjs cardText)이고, 상태는 실행(svc.run)이 더 새로우면 그것을 따라요.
 * 확인 기다림에는 상태만 보이고 승인 단추는 없어요(r3 결정 D5: 승인은 알림 패널과 봇 홈 탭 두 곳). 봇 주인에게만 [확인하러 가기] → 그 봇의 홈 탭.
 */
function PostedCard({ c, names, me, includeAll }) {
  const name = <>{c.title}{c.ref && <span className="svc-posted-ref"> {c.ref}</span>}</>;
  return (
    <div className="svc-posted selectable">
      {c.url ? <a href={c.url} title={c.url} target="_blank" rel="noreferrer">{name}<Icon.Out size={12} /></a> : <b>{name}</b>}
      {c.sub && <p>{c.sub}</p>}
      {c.text && <Markdown text={c.text} names={names} me={me} includeAll={includeAll} className="msg-body" />}
    </div>
  );
}

/** 도는 실행이 지난 시간("20초째"): 1초 시계 하나를 함께 써서 이 글자만 다시 그려요 */
function RunFor({ at }) {
  const { t } = useT();
  const ms = useSecond(true) - Date.parse(at);
  return ms >= 1000 ? <span className="svc-runcard-aside">{t('bots.homeTab.took', { took: span(ms) })}</span> : null;
}

// 부른 서비스 봇의 일이 카드 없이 기다리거나 끝난 줄(meta.svcCalls, 폰 Message.jsx BotLines 와 같음). 봇 진행 줄과 같은 자리·같은 모양이에요
export const SvcCalls = ({ m, ctx }) => svcCallRows(m, { meId: ctx.user?.id, features: ctx.user?.features }).map((c) => (
  <div key={c.run} className={`msg-context ai-mention-state${c.bad ? ' warn' : ''}`} role="status"><span>{c.text}</span>{c.stop && !!ctx.canPost && <StopRun id={c.run} onToast={ctx.onToast} />}</div>
));

// 도는 서비스 봇 멈추기(진행 카드 머리 줄 끝, 봇의 답 [멈추기]와 같은 모양). 이 Mac 이 도는 일이면 봇 홈의 [멈추기]와 같은 길로, 아니면 서버를 거쳐 도는 Mac 이 멈춰요
function StopRun({ id, run, mine, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false); // 카드가 "멈췄어요"로 바뀔 때까지 그대로
  const stop = async () => {
    setBusy(true);
    try { if (!mine || !await window.room.svcBotCancel(id)) await stopRun(window.room.api, id); } catch (e) { setBusy(false); onToast?.(e.message || t('chat.room.chainStopFailed'), null, 'error'); }
  };
  return <BusyButton className="btn text sm svc-runcard-stop" busy={busy || run?.error === 'stopping'} busyText={t('chat.room.stopping')} onClick={stop}>{t('bots.core.chainStop')}</BusyButton>;
}

export function SvcRunCard({ m, run: live, ctx, names, me, includeAll }) {
  const { t } = useT();
  const run = cardRun(m, live);
  const card = cardOf(m.body, run, m.l10n);
  const owner = m.authorId === ctx.user?.id && !!ctx.onOpenSvcBot;
  const state = card.state === 'plain' ? 'done' : card.state;
  const posted = state === 'done' ? postedCard(m.l10n) : null;
  const stop = canStopRun(m, state, { meId: ctx.user?.id, features: ctx.user?.features }) && <StopRun id={m.meta.svcBot.run} run={run} mine={m.authorId === ctx.user.id} onToast={ctx.onToast} />;
  return (
    <div className={`svc-runcard ${state}`}>
      {state === 'running' && (
        <>
          <div className="svc-runcard-h acc"><WorkSpin size="md" /><b>{card.step || t('chat.msg.working')}</b>{run?.startedAt && <RunFor at={run.startedAt} />}{stop}</div>
          {card.steps.length > 0 && <ul className="svc-steps">{card.steps.map((st, i) => <li key={i}><Icon.Check size={12} />{st}</li>)}</ul>}
        </>
      )}
      {state === 'needs_owner' && (
        <>
          <div className="svc-runcard-h warn"><Icon.Shield size={14} /><b>{t('chat.msg.waitingOwnerOk')}</b>{stop}</div>
          {card.step && <p className="svc-runcard-p">{card.step}</p>}
          {owner && (
            <div className="svc-runcard-f">
              <button type="button" className="btn sm" onClick={() => ctx.onOpenSvcBot(m.meta.svcBot.id)}>{t('chat.msg.goCheck')}<Icon.Right size={11} /></button>
            </div>
          )}
        </>
      )}
      {(state === 'waiting' || state === 'requeued') && <div className="svc-runcard-h"><Icon.Clock size={14} /><span>{run?.expiresAt ? t('chat.msg.macOffUntil', { until: whenText(run.expiresAt) }) : t('chat.msg.macOff')}</span>{stop}</div>}
      {state === 'cancelled' && <div className="svc-runcard-h"><Icon.Pause size={14} /><span>{t('chat.msg.runStopped')}</span></div>}
      {state === 'failed' && <div className="svc-runcard-h bad"><Icon.Close size={14} /><span>{cardFailLine(card)}</span></div>}
      {state === 'done' && (
        <>
          {posted ? <PostedCard c={posted} names={names} me={me} includeAll={includeAll} /> : card.text && <Markdown text={card.text} names={names} me={me} includeAll={includeAll} className="msg-body selectable" />}
          {card.chips.length > 0 && (
            <div className="svc-chips">
              {card.chips.map((c, i) => {
                const x = chipOf(c);
                return x.url ? <a key={i} className="svc-chip acc" href={x.url} target="_blank" rel="noreferrer"><Icon.Branch size={11} />{x.label}</a> : <span key={i} className="svc-chip">{x.label}</span>;
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const WIDE_TEXT = /^[ \t]*(\x60{3}|~{3}|\|.*\|)/m; // 코드·표가 든 내 글은 말풍선을 넓게(.msg.mine.wide)
// tagged: [스레드 답글] 표시가 이름 줄에 이미 있음(본문 위에 또 두지 않음)
/** 채널에 함께 보낸 스레드 답글의 표시. 누르면 그 스레드로 */
function FromThread({ m, onThread }) {
  const { t } = useT();
  if (m.meta?.fromThread == null || m.threadId) return null;
  return <button type="button" className="from-thread" title={t('chat.msg.openThread')} onClick={() => quiet(onThread?.({ id: m.meta.fromThread }))}><Icon.Reply size={11} />{threadCopyLabel(m, t)}</button>;
}

function Body({ m, names, me, onMention, onThread, tagged = false, includeAll, aside, tail, top }) {
  const { t } = useT();
  const box = useRef(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  // AI 글 끝에 붙은 '투표·사다리 제안을 읽지 못해 뺐어요' 안내는 본문에서 떼어 작은 상태 줄로 그립니다(AI가 한 말처럼 읽히지 않게).
  const unreadable = m.authorIsAi && typeof m.body === 'string' && m.body.trimEnd().endsWith(ACTIVITY_UNREADABLE_NOTE);
  // 본문은 보는 사람 언어로(번역 칸, core/l10n.mjs). 저장된 body 는 한국어 그대로예요.
  const text = unreadable ? m.body.trimEnd().slice(0, -ACTIVITY_UNREADABLE_NOTE.length).trimEnd() : messageText(m, t);
  useLayoutEffect(() => {
    const content = box.current?.querySelector(':scope > .msg-body');
    if (!content) return undefined;
    const measure = () => setLong(content.scrollHeight > 460);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [text]);
  const clip = (
    <div ref={box} className={`msg-clip${long && !open ? ' clipped' : ''}`}>
      {top}
      <Markdown text={text} names={names} me={me} onMention={onMention} includeAll={includeAll} className={`msg-body${m.meta?.error ? ' error' : ''}`} />
      {unreadable && <p className="msg-status warn"><Icon.Info size={13} /><span>{t('core.activity.unreadableNote')}</span></p>}
    </div>
  );
  return (
    <>
      {!tagged && <FromThread m={m} onThread={onThread} />}
      {aside ? <div className="mine-line">{aside}{clip}</div> : tail ? <div className="own-line">{clip}{tail}</div> : clip}
      {long && <button className="link-btn more-btn" onClick={() => setOpen(!open)}>{open ? t('chat.msg.showLess') : t('chat.msg.showMore')}</button>}
    </>
  );
}

function QuestionDecisionHistory({ question, ctx }) {
  const { t } = useT();
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const read = async () => {
    setError('');
    try { setRecords(await readQuestionDecisions(question, window.room.api)); }
    catch (e) { setError(e.message); }
  };
  return (
    <div className="q-state">
      <div>
        {records === null && <span>{t('chat.msg.recordsUnchecked')}</span>}
        {records?.length === 0 && <span>{t('chat.msg.recordsNone')}</span>}
        {records?.map(m => (
          <button key={m.id} className="btn text sm" onClick={() => {
            const requestId = m.meta.requestId || m.parentId;
            if (requestId) setDecisionView(question.roomId, requestId, '');
            ctx.onOpenSource(requestId || m.id);
          }}>
            {m.authorName} · {outcomeLabel(question.meta.decisionKind || 'tech', m.meta.outcome, m.meta.choice)} <Icon.Right size={12} />
          </button>
        ))}
        {/* 한 번 읽은 뒤엔 같은 단추(포커스 그대로)의 글이 '다시 확인'으로 바뀌어요 */}
        <RetryButton busyText={t('chat.msg.recordsChecking')} onClick={read}>{t(records === null ? 'chat.msg.recordsCheck' : 'chat.msg.recordsRecheck')}</RetryButton>
        {error && <span className="error-text" role="alert">{error}</span>}
      </div>
    </div>
  );
}

// 여러 사람에게 한 질문은 받은 사람마다 한 줄씩 보입니다.
// answerRow: 받은 사람에게 답하는 줄(AnswerRow)을 따로 보일 때. 그 줄이 곧 '내 차례'라는 뜻이라, 단추를 되풀이하는 말뿐인 상태는 그리지 않아요.
const QUIET_MINE = new Set(['awaitingReply', 'human', 'manual']);
function QuestionStates({ m, states, ctx, answerRow = false }) {
  if (!states?.length) return null;
  return states.filter((s) => !(answerRow && s.userId === ctx.user.id && QUIET_MINE.has(s.state))).map((s) => <QuestionState key={s.userId} m={m} state={s.state} why={s.why} who={s.name} outcome={s.outcome} choice={s.choice} requestId={s.requestId} toMe={s.userId === ctx.user.id} ctx={ctx} noButton={answerRow} />);
}

// 협의에서 고른 답('A'·'B'·'C'·'other'). 판정 요청이나 판정 글이 화면에 없으면 빈 값
const consultPick = (qstate, ctx) => consultChoice(qstate?.find((s) => s.state === 'decided')?.requestId, ctx);

// 받은 사람이 아직 직접 답할 수 있는 상태(질문 카드 아래 상태 이름)
const REPLYABLE = new Set(['human', 'early', 'queued', 'offline', 'failed', 'limited', 'closed', 'manual', 'before', 'awaitingReply', 'questionChanged']);
// 내 에이전트로 다시 조사할 수 있는 상태
const RESEARCHABLE = new Set(['failed', 'limited']);

/**
 * 단추 줄(.decision-actions)이 한 줄에 다 들어가지 않는지. 접어 넣은 단추(.tucked)의 폭도 계속 더해서 재므로 접었다 폈다를 되풀이하지 않아요.
 * on: 접을 단추가 있을 때만 재요. again: 줄이 새로 그려지는 까닭(답 상태)이 바뀌면 다시 재요.
 */
function useRowTight(on, again) {
  const box = useRef(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const line = on ? box.current?.querySelector('.decision-actions') : null;
    if (!line) { setTight(false); return undefined; }
    const measure = () => {
      const kids = [...line.children];
      const gap = parseFloat(getComputedStyle(line).columnGap) || 0;
      setTight(kids.reduce((n, el) => n + el.offsetWidth, gap * (kids.length - 1)) > line.clientWidth);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(line);
    for (const el of line.children) watch.observe(el); // 고른 판정에 체크가 붙어 넓어질 때
    return () => watch.disconnect();
  }, [on, again]);
  return [box, on && tight];
}

/**
 * 받은 질문의 답하는 줄(DM-97): 질문 바로 아래 한 줄에 모두 모아요. 판정 질문이면 [가능][조건부 가능][불가] + [글로 답하기], 보통 질문이면 [답하기],
 * 드물게 쓰는 [내 작업 공간에서 검토]는 ⋯ 안(칸이 좁아 한 줄에 들어가지 않으면 [글로 답하기]도). 판정을 고르면 그 아래에 사유 칸이 열려요(QuickDecision).
 */
function AnswerRow({ m, row, ctx, review = null }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const decide = !!m.meta?.needsDecision && !m.meta.consult;
  const canReply = REPLYABLE.has(row.state);
  const [box, tight] = useRowTight(decide && canReply, row.state);
  const reply = canReply ? <button type="button" className={`btn sm${decide ? ' text' : ' primary'}${tight ? ' tucked' : ''}`} onClick={() => quiet(ctx.onThread(m))}>{t(decide ? 'chat.msg.replyInWords' : 'chat.msg.qs.reply')}</button> : null;
  const more = review || tight ? <IconButton label={t('chat.msg.answerMore')} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton> : null;
  if (!decide && !reply && !more) return null;
  return (
    <div className="answer-row" ref={box}>
      {decide ? <QuickDecision m={m} row={row} ctx={ctx} tail={<>{reply}{more}</>} /> : <div className="decision-actions">{reply}{more}</div>}
      {menu && <Menu anchor={menu} width={240} label={t('chat.msg.answerMore')} onClose={() => setMenu(null)}>
        {tight && <MenuItem icon={<Icon.Reply size={16} />} onClick={() => { setMenu(null); quiet(ctx.onThread(m)); }}>{t('chat.msg.replyInWords')}</MenuItem>}
        {review && <MenuItem icon={<Icon.Lock size={16} />} onClick={() => { setMenu(null); review(); }}>{t('chat.shareBox.reviewInWork')}</MenuItem>}
      </Menu>}
    </div>
  );
}

function QuestionState({ m, state, why, who: name, outcome, choice, requestId, toMe, ctx, noButton = false }) {
  const { t } = useT();
  if (!state) return null;
  const named = shownName(name || m.targetName, t);
  const who = named || t('chat.msg.owner');
  const whoMid = named || t('chat.msg.ownerMid');
  const leftWhere = roomWord(ctx.dm, '을/를', t); // hangul-ok: josa arg of the core helper
  if (state === 'answered') return <div className="q-state answered"><Icon.Check size={14} /><span>{toMe ? t('chat.msg.qs.answeredMe') : t('chat.msg.qs.answered', { who })}</span></div>;
  if (state === 'decided') {
    const label = outcomeLabel(m.meta?.decisionKind || 'tech', outcome, choice);
    return <div className="q-state"><Icon.Check size={14} /><span>{toMe ? t('chat.msg.qs.decidedMe') : t('chat.msg.qs.decided', { who })}</span><Chip tone={outcomeTone(outcome, choice)}>{label}</Chip></div>;
  }
  // 내 판정이 남은 질문: 긴 채널에서 판정 카드를 찾지 않고 바로 갈 수 있게 합니다.
  if (state === 'decision' && toMe && requestId) {
    return <div className="q-state"><Icon.Clock size={14} /><span>{t('chat.msg.qs.decisionMe')}</span>
      <button type="button" className="link-btn" onClick={() => ctx.onOpenSource(requestId)}>{t('chat.msg.qs.goDecide')}</button>
    </div>;
  }
  if (state === 'outdatedDecision') {
    return <div className="q-state"><Icon.Clock size={14} /><span>{toMe ? t('chat.msg.qs.outdatedMe') : t('chat.msg.qs.outdated', { who })}</span>
      {requestId && <button type="button" className="link-btn" onClick={() => ctx.onOpenSource(requestId)}>{t('chat.msg.qs.viewCard')}</button>}
      
    </div>;
  }
  if (state === 'review' && toMe) {
    return <div className="q-state my-draft"><Icon.Sparkle size={16} /><span>{t('chat.msg.qs.reviewMe')}</span>
      {ctx.onMyDraft && <button type="button" className="btn sm" onClick={() => ctx.onMyDraft()}>{t('chat.msg.qs.openDraft')}</button>}
    </div>;
  }
  const text = questionStateText({ state, why }, { toMe, who, whoMid, leftWhere, dm: !!ctx.dm });
  return (
    <div className={`q-state${state === 'review' ? '' : ` ${state}`}`}>{/* review 는 변경 보기 칸(.review)의 모양이 새어 들어와 이름을 붙이지 않아요 */}
      <Icon.Clock size={14} /><span>{sentenceLines(text)}</span>
      {/* 조사하지 못한 내 질문: 여기서 바로 다시 조사해요(내 에이전트 창의 같은 단추와 같은 길). */}
      {toMe && RESEARCHABLE.has(state) && ctx.onReinvestigate && <RetryButton onClick={() => ctx.onReinvestigate(m.id)} onError={(e) => ctx.onToast(e.message, null, 'error')}>{t('ai.chat.reresearch')}</RetryButton>}
      {toMe && state === 'queued' && ctx.onCancelQuestion && <button type="button" className="btn sm" onClick={() => quiet(ctx.onCancelQuestion(m.id))}>{t('common.cancel')}</button>}
      {toMe && ctx.canPost && !noButton && REPLYABLE.has(state) && <button className="btn sm" onClick={() => quiet(ctx.onThread(m))}>{t('chat.msg.qs.reply')}</button>}
    </div>
  );
}

// 질문 카드에서 바로 판정(lib/quickDecision.js): 판정을 고르고 사유 한 줄을 적어 보내면, 사유는 그 질문의 스레드 답글로 남고 그 답으로 판정합니다.
// 긴 길(답하기 → 스레드 답글 → 판정 카드)과 같은 요청을 차례로 보내 같은 기록이 남아요. 긴 길은 위의 [답하기]로 그대로 쓸 수 있어요.
// row: 이 질문에서 내 상태(질문 카드 아래 줄과 같은 값). 아직 답하지 않았을 때만 열리고, 답글만 올라가고 판정이 실패했으면 판정만 다시 보내게 남아요.
// tail: 판정 단추와 같은 줄 끝에 둘 것([글로 답하기]·⋯). 이 칸이 열리지 않는 상태에도 그것만은 보여요.
function QuickDecision({ m, row, ctx, tail = null }) {
  const { t } = useT();
  const roomId = ctx.roomId || m.roomId;
  const saved = quickAttemptOf(roomId, m.id);
  const [picked, setPicked] = useState(() => saved?.outcome || null);
  const [reason, setReason] = useState(() => saved?.reason || '');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(() => (saved?.request ? t('chat.msg.quickPartial') : ''));
  const open = quickDecisionOpen(m, ctx.user.id, row);
  // 시도에 든 판정 요청을 판정 카드(또는 다른 기기)에서 이미 판정했으면 이 칸을 거두고 시도를 버려요(다시 보내면 '이미 판정함'으로 실패할 뿐).
  const settled = !busy && quickAttemptSettled(saved, { request: saved?.request ? ctx.getMsg?.(saved.request.id) : null, decided: !!(saved?.request && ctx.decisionOf?.(saved.request.id)), row });
  useEffect(() => { if (settled) forgetQuickAttempt(roomId, m.id); }, [settled, roomId, m.id]);
  const replied = !settled && !!saved?.request; // 답글은 이미 올라감(사유는 고칠 수 없고 판정만 보냄)
  // 답글을 보냈지만 응답을 받지 못함: 같은 사유로 다시 보내기만(고친 사유를 보내도 먼저 올라간 옛 답글로 판정되므로)
  const unconfirmed = !settled && !replied && !!saved?.unconfirmed;
  const locked = !settled && quickReasonLocked(saved);
  if (sent) return open ? <div className="decision-wait"><Icon.Check size={14} />{t('chat.msg.decisionSent')}</div> : null;
  if (settled || (!open && !busy && !replied)) return tail ? <div className="decision-actions">{tail}</div> : null;
  const kind = m.meta?.decisionKind || 'tech';
  const cancel = () => { setPicked(null); setReason(''); setError(''); forgetQuickAttempt(roomId, m.id); };
  async function send() {
    if (!picked || !reason.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await sendQuickDecision({ api: (method, path, body) => window.room.api(method, path, body), decide: ctx.onDecide, roomId, question: m,
        basis: directReplyBasis(m, ctx.user.id), outcome: picked, reason });
      setSent(true);
    } catch (e) {
      // 판정 단계의 실패는 판정하는 곳(App 의 decide)이 알림 줄로 알렸어요. 답글을 보내는 단계의 실패만 여기서 알려요.
      if (!e.partial) ctx.onToast?.(e.message, null, 'error');
      if (quickAttemptOf(roomId, m.id)?.request) setError(t('chat.msg.quickPartial'));
      else if (e.code === 'no_request') { cancel(); ctx.onToast?.(t('chat.msg.quickNoRequest')); }
      else if (e.partial) cancel(); // 이 요청으로는 더 판정할 수 없음(이미 판정됨·질문이 바뀜): 판정 카드가 지금 상태를 보여 줘요
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="decision-confirm">
      <div className="decision-actions">
        {QUICK_OUTCOMES.map((o) => (
          <button key={o} type="button" className={`btn sm${picked === o ? ' picked' : ''}`} aria-pressed={picked === o} disabled={busy} onClick={() => setPicked(o)}>{picked === o ? <Icon.Check size={14} /> : null}{outcomeLabel(kind, o)}</button>
        ))}
        {tail}
      </div>
      {picked && (
        <div className="answer-why">
          <input className="input" autoFocus value={reason} maxLength={500} disabled={busy || locked} aria-label={t('chat.msg.quickReasonAria')}
            placeholder={picked === 'conditional' ? t('chat.msg.noteCond') : t('chat.msg.quickReason')}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 한글 조합 중의 Enter·Esc 는 조합을 끝내는 키
              if (e.key === 'Enter') quiet(send());
              if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
            }} />
          <button type="button" className="btn text" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
          <button type="button" className="btn primary" disabled={busy || !reason.trim()} onClick={() => quiet(send())}>{t('composer.send')}</button>
          <p className="decision-hint">{t(unconfirmed ? 'chat.msg.quickReasonLocked' : 'chat.msg.quickHint')}</p>
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

// editNow: ↑ 로 이 글을 고치기로 열라는 요청(번호표). 고치기를 마치면 입력칸으로 포커스를 돌려줍니다.
// pick: 고르기 모드일 때만 값이 있습니다. 'on'(고름) · 'off'(고를 수 있음) · 'no'(고를 수 없는 글). 고르기 모드에서는 글을 누르면 고르거나 빼고,
// Shift+누르기는 기준 글부터 이 글까지 한꺼번에 고릅니다. 키보드로는 글에 포커스를 두고 Space(Shift+Space)를 누릅니다.
// followsTarget: 바로 위에 그린 글이 이 글이 답장하는 원문(Room.jsx 가 알려 줌). 그러면 답장 머리를 한 줄로 줄입니다.
function Message({ m, grouped, stamp, replyDepth = 0, flash, qstate, quoted, pinned, pinMark = true, ctx, editNow = 0, pick, followsTarget = false, judged = null, blockedN = 1 }) {
  const { t } = useT();
  const { user, members } = ctx;
  const names = (fromThread(m) && ctx.threadNames) || ctx.names;
  // 고치다가 다른 채널에 다녀온 글이면 고치던 그대로 엽니다(lib/editDrafts.js). 같은 글을 채널과 스레드가 함께 그리면 한 곳만.
  const [editing, setEditing] = useState(() => (ctx.viewOnly || !ctx.canPost || m.deleted || m.locked ? null : keptEdit(m.id)?.message || null));
  const editDirty = useRef(!!editing); // 고치는 글이 원래와 달라졌는지(EditBox 가 알림)
  const claimed = useRef(false); // 지금 열린 고치기가 이 줄의 것인지
  const reopened = useRef(!!editing); // 다녀와서 저절로 열린 고치기: 포커스를 가져가지 않아요(보던 자리와 새 글 입력칸 그대로)
  // 고치기는 대화 전체에서 한 번에 하나만(lib/editSession.js). 앞에 바꾼 고치기가 있으면 열지 않고 그쪽으로 데려갑니다.
  const claim = (msg) => {
    claimed.current = claimEdit({
      id: msg.id,
      cancel: () => { claimed.current = false; editDirty.current = false; setEditing(null); },
      dirty: () => editDirty.current,
      focus: () => {
        const box = root.current?.querySelector('.edit-box');
        box?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
        box?.querySelector('textarea')?.focus({ preventScroll: true });
        box?.classList.remove('nudge'); void box?.offsetWidth; box?.classList.add('nudge');
      },
    });
    return claimed.current;
  };
  const startEdit = (msg) => {
    if (!claim(msg)) { ctx.onToast?.(t('chat.msg.editBusy'), null, 'note'); return false; }
    editDirty.current = false;
    reopened.current = false;
    setEditing(keptEdit(msg.id)?.message || msg); // 고치던 글이 남아 있으면 고치기를 연 때의 판으로: 그사이 다른 기기에서 고쳤으면 서버가 막아요
    return true;
  };
  useLayoutEffect(() => { // 헌 줄이 빠진 뒤에 봐요: 같은 장면에서 줄이 바뀌어 끼워질 수 있어요
    if (editing && (activeEditId() !== null || !claim(editing))) setEditing(null);
    return () => { if (claimed.current) releaseEdit(m.id); claimed.current = false; };
  }, [m.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // 다른 기기에서 지운 글: 고치던 것을 잊고, 다른 글을 고칠 수 있게 자리도 비워요
    if (!m.deleted) return;
    dropEdit(m.id);
    if (claimed.current) { claimed.current = false; releaseEdit(m.id); setEditing(null); }
  }, [m.id, m.deleted]);
  const attached = useThreadFiles(globalThis.window?.room, m); // 이 글의 파일. 스레드 답글을 채널에도 올린 사본이면 답글의 것
  const { files, owner: fileOwner } = attached;
  const [report, setReport] = useState(null);
  // 방금 보내거나 받은 글만 살짝 떠오르며 나타납니다(motion.css 의 .msg.fresh). 채널·스레드를 연 직후 처음 그리는 글은
  // 이 Mac 의 시계가 서버와 달라도 움직이지 않게, 연 때(ctx.openedAt)에서 조금 지난 뒤에 그려진 글만 봅니다.
  const [fresh] = useState(() => !!m.pending || (Date.now() - (ctx.openedAt || 0) > 800 && Date.now() - Date.parse(m.createdAt || 0) < 6000));
  const fromKey = useRef(false);
  useEffect(() => {
    if (!editNow) return;
    if (!startEdit(m)) return;
    fromKey.current = true;
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'nearest' }));
  }, [editNow]);
  const endEdit = () => {
    const hadFocus = !!root.current?.contains(document.activeElement);
    dropEdit(m.id);
    claimed.current = false;
    releaseEdit(m.id);
    editDirty.current = false;
    setEditing(null);
    // 메뉴로 연 고치기를 끝내면 포커스가 사라지지 않게 그 글의 ⋯ 단추로 돌려줍니다(↑ 로 연 고치기는 입력칸으로).
    if (!fromKey.current) { if (hadFocus) requestAnimationFrame(() => moreBtn()?.focus()); return; }
    fromKey.current = false;
    const home = root.current?.closest('.main, .thread-panel');
    requestAnimationFrame(() => home?.querySelector('.composer-input')?.focus());
  };
  const [copied, runCopy] = useCopy(1200);
  const [picker, setPicker] = useState(null); // 반응 고르기 메뉴를 붙일 곳
  // 동작 메뉴: { anchor(⋯ 단추·글), full(오른쪽 클릭: 모든 동작), at(오른쪽 클릭한 자리 {x, y}), sel(그 글 안에서 고른 글자) }
  const [actMenu, setActMenu] = useState(null);
  const [atEl, setAtEl] = useState(null); // 오른쪽 클릭한 자리에 둔 보이지 않는 기준
  const root = useRef(null);
  const failedReplies = useUnsentReplies(ctx.roomId || m.roomId, m.id);
  const threadShown = !ctx.inThread && !!(m.thread?.count || failedReplies);
  // 글을 왼쪽으로 밀어 답장(마우스 끌기·트랙패드 가로 쓸기, lib/swipeReply.js). 답장할 수 있는 글인지는 아래에서 메뉴와 같은 조건으로 정합니다.
  const swipe = useRef(null);
  swipe.current = null;
  const [swipeRef] = useSwipeReply(swipe);
  const setRoot = useCallback((el) => { root.current = el; swipeRef(el); }, [swipeRef]);
  const anyMenu = !!picker || !!actMenu;
  // 메뉴가 닫히면 메뉴가 되돌려 준 포커스를 풉니다(마우스로 조작했을 때만. 키보드로는 그대로 두어 이어서 조작할 수 있게).
  const hadPicker = useRef(false);
  useEffect(() => {
    if (anyMenu) { hadPicker.current = true; return; }
    if (!hadPicker.current) return;
    hadPicker.current = false;
    if (document.documentElement.dataset.input === 'key') return;
    requestAnimationFrame(() => { const a = document.activeElement; if (a && root.current?.contains(a)) a.blur(); });
  }, [anyMenu]);
  const kind = m.meta?.decisionKind || 'tech';
  // 메뉴로 삭제를 고른 때의 화면(방 본문·스레드). 글이 지워지면 확인 창이 닫힌 뒤 포커스를 옮깁니다(위 focusAfterDelete).
  const deleteFrom = useRef(null);
  useEffect(() => {
    const from = deleteFrom.current;
    if (!m.deleted || !from) return undefined;
    deleteFrom.current = null;
    if (Date.now() - from.at > 60000) return undefined; // 오래전에 취소한 삭제는 보지 않습니다.
    let raf = 0, tries = 0;
    const move = () => {
      const a = document.activeElement;
      if (a && a !== document.body && a.isConnected) {
        // 확인 창이 아직 떠 있으면 닫힐 때까지 기다립니다. 다른 곳이 포커스를 가져갔으면 그대로 둡니다.
        if (a.closest('[role="dialog"], [role="alertdialog"]') && tries++ < 120) raf = requestAnimationFrame(move);
        return;
      }
      focusAfterDelete(from.home, m.id);
    };
    raf = requestAnimationFrame(move);
    return () => cancelAnimationFrame(raf);
  }, [m.deleted]); // eslint-disable-line react-hooks/exhaustive-deps

  // 풀지 못한 글: 열쇠를 아직 못 받았거나(열쇠가 오면 저절로 풀려 다시 그려짐), 내용이 바뀌어 열 수 없는 글입니다.
  // 이 Mac 에 없는 글은 그리지 않습니다(방·스레드의 줄을 만들 때 이미 빠집니다. lib/roomItems.js).
  if (isGone(m)) return null;
  if (m.concealed) return (
    <>
      <EventLine id={m.id} flash={flash}>{blockedN > 1 ? t('chat.msg.blockedN', { n: blockedN }) : t('chat.msg.blocked')}</EventLine>
      {threadShown && <div className="event-thread"><ThreadLink m={m} ctx={ctx} failed={failedReplies} /></div>}
    </>
  );
  if (m.locked && !m.deleted) {
    return (
      <>
        <EventLine id={m.id} flash={flash}>{t('chat.msg.lockedLine', { name: authorLabel(m, members), ai: !!m.authorIsAi, reason: LOCKED_LONG[m.locked] || LOCKED_LONG.failed })}</EventLine>
        {threadShown && <div className="event-thread"><ThreadLink m={m} ctx={ctx} failed={failedReplies} /></div>}
      </>
    );
  }

  if (m.kind === 'decision') {
    const label = outcomeLabel(kind, m.meta?.outcome, m.meta?.choice);
    // 제목은 무엇을 물었는지(질문의 첫 줄), 사유가 답의 첫 줄(제목)과 같으면 한 번만(폰 DecisionLine 과 같은 규칙, DM-99)
    const asked = m.meta?.questionId ? askedLine(ctx.getMsg?.(m.meta.questionId), t) : '';
    const note = !asked && sameAnswer(m.meta?.title, m.meta?.note) ? '' : plainPreview(m.meta?.note);
    return (
      <>
        <EventLine id={m.id} flash={flash}>
          {tSlots(t, m.meta?.choice === 'reply' ? 'chat.msg.decidedReply' : 'chat.msg.decided', { who: <Who m={m} ctx={ctx} />, label: <b>{label}</b> }, { title: asked || plainPreview(m.meta?.title), labelText: label, note })}
        </EventLine>
        {ctx.onDecisionWork && m.targetUserId === user.id && m.meta?.requestId && !['closed', 'superseded'].includes(m.meta.outcome) &&
          <div className="event-thread"><button type="button" className="link-btn" onClick={() => ctx.onDecisionWork(m.meta.requestId)}>{t('chat.shareBox.resumeInWork')}</button></div>}
        {/* 판정에 붙인 첨부(첨부를 받는 서버에서만 생김) */}
        {m.meta?.files?.length > 0 && <div className="event-files"><MessageFiles onWorkspaceFile={ctx.onWorkspaceFile} messageId={m.id} post={m} onShot={ctx.onShot} files={m.meta.files} source={ctx.files} onToast={ctx.onToast} /></div>}
      </>
    );
  }
  if (m.kind === 'redraft') {
    return (
      <EventLine id={m.id} flash={flash}>
        {tSlots(t, 'chat.msg.reAsked', { who: <Who m={m} ctx={ctx} /> })}
      </EventLine>
    );
  }
  if (m.kind === 'system' && m.meta?.event === 'room_bot') return <RoomBotPost m={m} ctx={ctx} flash={flash} />;
  if (m.kind === 'system') {
    // 서버가 남기는 안내 줄(들어옴·나감, 봇 지침·링크·단계·설정 바뀜). 글은 core/systemText.mjs 가 meta.event 로 다시 만들고,
    // 옛 방에 저장된 옛 문구(방·채널·대화 시절)도 지금 문구로 바꿔 보여요(폰과 같은 규칙).
    const line = systemRef(m, { hasName: true, stageLabel: (label) => stageLabelOf({ label }, t) }); // 단계 이동 줄도 폰과 같은 규칙으로(사전 system.*, 기본 단계 이름은 보는 사람의 언어로)
    return (
      <EventLine id={m.id} flash={flash}>
        {line.key ? tSlots(t, line.key, line.needsName ? { name: <Who m={m} ctx={ctx} /> } : {}, line.params) : line.text}
        {/* 방향을 제안·수정한 줄: 동의할 자리(채널 정보의 방향 카드)로 바로 가요 */}
        {m.meta?.event === 'direction' && m.meta.state !== 'agreed' && ctx.onOpenDirection && <button type="button" className="event-link" onClick={ctx.onOpenDirection}>{t('system.direction.see')}</button>}
      </EventLine>
    );
  }
  // 직접 쓴 답을 또 달아 새 요청으로 바뀐 옛 요청은 보여 주지 않습니다(새 답을 가리키는 요청 하나만 보임).
  if (m.kind === 'decision_request' && m.meta?.direct && !m.meta.outdatedQuestion && m.decision?.outcome === 'superseded') return null;
  if (m.kind === 'decision_request') return <DecisionCard m={m} ctx={ctx} flash={flash} />;
  if (m.deleted || emptied(m, attached)) {
    // 지운 글이라도 댓글이 달려 있으면 스레드는 계속 볼 수 있습니다.
    return (
      <>
        {/* 누가 지웠든 가운데 한 줄(안내 줄과 같은 EventLine), 흐린 글자. 지운 글에는 동작 단추가 없어요 */}
        <EventLine id={m.id} flash={flash}>{deletedLine(clock(m.createdAt))}</EventLine>
        {threadShown && <div className="event-thread"><ThreadLink m={m} ctx={ctx} failed={failedReplies} /></div>}
      </>
    );
  }

  const historicalAnswer = m.meta?.outdatedQuestion && (m.kind === 'ai_draft' || (m.kind === 'chat' && m.meta.direct));
  const member = members.find((x) => x.userId === m.authorId);
  const mine = m.authorId === user.id;
  // 서비스 봇 글(설계안 2.3 가·7.6): 주인 계정으로 올린 글에 서버가 확인한 표지(meta.svcBot)가 붙어요. 봇 이름 + "서비스 봇" 꼬리표 + 주인 이름으로 왼쪽에 그리고,
  // 진행 카드(meta.svcBot.run)는 실행 상태(svc.run)로 색·스피너·단추를 그려요. 실행 Mac 이 카드를 고쳐 가므로 "수정됨"은 보이지 않아요.
  const svcMeta = m.authorIsAi && m.meta?.svcBot && Number.isSafeInteger(m.meta.svcBot.id) ? m.meta.svcBot : null;
  const svcCard = !!svcMeta?.run && !m.deleted && !m.locked;
  const svcTook = svcCard ? cardOf(m.body, null, m.l10n).took : '';
  const svcBot = svcMeta ? { id: svcMeta.id, name: svcMeta.name || t('chat.msg.svcBot'), photoV: ctx.svc?.bots?.find((b) => b.id === svcMeta.id)?.photoV || 0 } : null;
  // 투표 글(질문·선택지를 풀어 낸 글): 본문 대신 투표 카드를 보이고, 고칠 수 없습니다(지우고 새로 만듦).
  const poll = m.kind === 'chat' && !m.deleted && m.meta?.poll?.question ? m.meta.poll : null;
  const ladder = m.kind === 'chat' && !m.deleted && m.meta?.ladder?.players ? m.meta.ladder : null; // 사다리 게임(#12): 본문 대신 사다리 카드, 고칠 수 없음
  const game = m.kind === 'chat' && !m.deleted && m.meta?.game?.type ? m.meta.game : null; // 대화방 게임: 본문 대신 게임 카드, 고칠 수 없음(지우면 게임도 취소)
  // 투표·사다리 블록(```ohabout-activity)이 본문에 그대로 든 글은 AI 글이든 사람 글(내 AI 결과를 그대로 보낸 예전 글 등)이든 블록 대신 미리보기로 보입니다.
  // 제안을 읽지 못한 블록(깨짐·여러 개)은 본문을 그대로 그리고, 마크다운(lib/markdown.jsx)이 블록 자리에 "투표 제안" 같은 짧은 표시를 보입니다.
  const activityPreview = !m.deleted && !m.locked ? parseActivityDraft(m.body) : null;
  const activityShown = activityPreview?.kind ? activityPreview : null;
  // 지우기: 내 글(내 AI 가 쓴 글 포함)이면 지금처럼. 고치기: 사람이 쓴 일반 글·질문이고 보낸 지 5분 안(서버 시각 기준, lib/msgEdit.js).
  // 메뉴를 열 때마다 다시 그려져 그때의 시각으로 봅니다. 5분이 지난 뒤 저장하면 서버가 거절하고 수정 상자에 그 안내가 보입니다.
  const canDelete = mine && ctx.canPost && ['chat', 'question', 'ai_note'].includes(m.kind) && !poll && !ladder;
  const canEdit = canDelete && !game && canEditMessage(m, user.id, roomNow());
  // 여러 사람에게 한 질문이면 받은 사람 목록에 내가 있는지 봅니다.
  const qTargets = m.kind === 'question' ? shownTargets(m, t) : [];
  const missingDecisionStatus = m.meta?.needsDecision && qTargets.length > 1 && !qstate?.length && !Array.isArray(m.questionDecisions);
  // 스레드 머리의 질문은 상태 줄을 그리지 않아 qstate 가 없어요. 판정이 끝났는지만 judged 로 받아 본문의 머리표와 같게 해요(MA4b-12).
  const dstate = qstate || judged;
  const decisionsEnded = !!dstate?.length && dstate.every(s => s.state === 'decided' || s.state === 'decisionClosed');
  const decisionStatus = decisionsEnded ? (dstate.some(s => s.state === 'decisionClosed') ? t('chat.msg.dsClosed') : t('chat.msg.dsDone')) : t('chat.msg.dsNeeded');
  const dueDone = !dstate?.length || decisionsEnded || (qTargets.length === 1 && dstate.every(s => s.state === 'answered'));
  const toMe = qTargets.some((t) => t.userId === user.id);
  // 받은 사람의 답하는 줄(AnswerRow): 아직 답하지 않았고 이 방에 글을 쓸 수 있을 때만. review 는 ⋯ 안의 [내 작업 공간에서 검토]
  const myState = toMe ? qstate?.find((s) => s.userId === user.id) || null : null;
  const review = ctx.onDecisionWork && toMe && m.kind === 'question' && m.meta?.needsDecision && !m.meta.consult && !m.locked && !m.deleted && !m.meta.closedByServer && !decisionsEnded ? () => ctx.onDecisionWork(m.id) : null;
  const answerRow = !!(ctx.quickDecision && ctx.canPost && myState && m.kind === 'question' && !m.meta?.consult && !m.locked && !m.deleted && !missingDecisionStatus && (REPLYABLE.has(myState.state) || review || quickAttemptOf(ctx.roomId || m.roomId, m.id)));
  const consultCard = m.kind === 'question' && !!m.meta?.consult && !m.deleted;
  const others = qTargets.filter((t) => t.userId !== user.id);
  const mentioned = mentionsMe(m.meta, user.id, m.authorId);
  const links = linksOf(activityPreview?.text ?? m.body);
  const bookmarkRoomId = ctx.roomId || m.roomId;
  // 북마크 식별자는 방·메시지 번호입니다. 스레드 원글은 threadId가 없고, 댓글만 실제 threadId를 가집니다.
  const bookmarked = !!ctx.bookmarkRefs?.some((ref) => ref.roomId === bookmarkRoomId && ref.messageId === m.id); // 다른 기기에서 넣은 것은 스레드 번호를 몰라요
  const reminder = reminderOf(ctx.reminderRefs, bookmarkRoomId, m);

  const copy = () => runCopy(activityPreview ? activityPlainText(m.body, t) : messageText(m, t)); // 보이는 글 그대로(번역 칸·게임 줄은 보는 사람 언어)
  // 동작 단추의 읽히는 이름: "이도윤 오후 3:10 메시지 더 보기"처럼 글쓴이·시각을 붙입니다(보이는 말풍선은 짧은 이름 그대로).
  const who = t('chat.msg.msgOf', { author: svcBot ? t('chat.msg.svcBotName', { name: svcBot.name }) : authorLabel(m, members), time: clock(m.createdAt) });
  const aiTargets = m.meta?.aiMentions?.length ? members.filter(member => m.meta.aiMentions.includes(member.userId)) : [];
  // 글에 적힌 봇의 호출 표기(별칭·"○○님의 봇"·옛 "○○님의 AI")도 색칠하고, 누르면 그 봇 주인의 프로필을 열어요. 봇을 빼고 보낸 글(정함 154)의 표기도 넣어야 그 사람을 부른 것처럼 보이지 않아요
  const at = String(m.body || '');
  const botsNamed = at.includes('@') ? members.filter((x) => aiTargets.includes(x) || botMentionNames(x).some((n) => at.includes(`@${n}`))) : aiTargets;
  const displayedNames = botsNamed.length ? [...names, ...botsNamed.flatMap(botMentionNames)] : names;
  const mentionedBy = name => {
    const aiOwners = botsNamed.filter(member => botMentionNames(member).includes(name));
    return aiOwners.length === 1 ? aiOwners[0] : mentionTarget(name, members);
  };
  const mentionProfile = Object.assign(name => {
    const target = mentionedBy(name);
    if (target) openProfile({ userId: target.userId, roomId: ctx.roomId || m.roomId });
  }, { can: name => !!mentionedBy(name) });
  const acts = messageActions({ dm: typeof ctx.dm === 'boolean' ? ctx.dm : null, canPost: ctx.canPost, inThread: !!ctx.inThread, pinned: !!pinned, bookmarks: !!ctx.onBookmark, bookmarked, reminders: !!ctx.onRemind, reminded: !!reminder, pickable: !!ctx.onPickStart && pickable(m), canEdit, canDelete, askBot: !!ctx.onAskBot && !!ctx.canPost && taskable(m), canReport: mayReportMessage(m, user) });
  const moreBtn = () => root.current?.querySelector('.msg-actions [data-act="more"]') || root.current;
  // 동작 하나를 합니다(아이콘 줄·⋯ 메뉴·오른쪽 클릭 메뉴가 같이 씀). from: 아이콘 단추(반응 고르기를 그 단추에 붙임)
  function act(id, from, choice) {
    setActMenu(null);
    if (id === 'react') return setPicker(from || moreBtn());
    if (id === 'reply') return ctx.onReply?.(m);
    if (id === 'thread') return quiet(ctx.onThread(m));
    if (id === 'pick') return ctx.onPickStart?.(m);
    if (id === 'copy') { copy().then((ok) => { if (!from) ctx.onToast?.(ok ? t('chat.msg.copied') : t('chat.msg.copyFailed'), null, ok ? undefined : 'error'); }); return undefined; }
    if (id === 'copySel') { copyText(actMenu?.sel || '').then((ok) => ctx.onToast?.(ok ? t('chat.msg.copiedSel') : t('chat.msg.copyFailed'), null, ok ? undefined : 'error')); return undefined; }
    if (id === 'askBot') return ctx.onAskBot?.(m);
    if (id === 'pin') return quiet(ctx.onPin(m, !pinned));
    if (id === 'bookmark') return quiet(ctx.onBookmark?.(m, !bookmarked));
    if (id === 'remind') return quiet(ctx.onRemind?.(m, reminder, choice)); // 걸려 있으면 지우고, 없으면 고른 시각(choice)으로 걸거나 'custom' 이면 직접 고르는 창
    if (id === 'edit') return void startEdit(m);
    if (id === 'report') return setReport(messageReport(m, bookmarkRoomId, t));
    if (id === 'delete') {
      const home = root.current?.closest('.main, .thread-panel');
      deleteFrom.current = home ? { home, at: Date.now() } : null;
      return quiet(ctx.onDelete(m));
    }
    return undefined;
  }
  // 오른쪽 클릭: 그 자리에 모든 동작을 담은 메뉴. 입력칸 안·고르기 모드·고치는 중·보내는 중에는 열지 않습니다.
  // 이 앱에는 기본 오른쪽 클릭 메뉴가 없으므로, 글 안의 글자를 고른 채였으면 맨 위에 "고른 글자 복사"를 둡니다.
  const menuOk = !editing && !m.pending && !pick;
  const onContextMenu = menuOk ? (e) => {
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
    setPicker(null);
    setActMenu({ full: true, at: { x: e.clientX, y: e.clientY }, sel: selectedTextIn(window.getSelection?.(), root.current) });
  } : undefined;
  // 키보드: 글 안(동작 단추 등)에 포커스가 있을 때 메뉴 키·Shift+F10 으로 같은 메뉴를 엽니다.
  const onMenuKey = menuOk ? (e) => {
    if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) || e.target.closest?.('input, textarea')) return;
    e.preventDefault();
    setPicker(null);
    setActMenu({ full: true, anchor: moreBtn(), sel: '', focusOnOpen: true });
  } : undefined;
  // 메뉴에 "대화에 답장"이 있는 글만 밉니다(고치는 중·보내는 중·고르기 모드는 메뉴처럼 제외).
  if (menuOk && acts.bar.some((a) => a.id === 'reply')) swipe.current = { onReply: () => act('reply'), wheel: true };
  const menuItems = actMenu ? [...(actMenu.sel ? [{ id: 'copySel', label: t('chat.msg.copySel') }] : []), ...(actMenu.full ? acts.list : acts.more)].map((a) => (a.id === 'bookmark' ? { ...a, on: bookmarked } : a.id === 'remind' ? (reminder ? (reminder.fired ? a : { ...a, label: `${a.label} (${whenText(reminder.at)})` }) : { ...a, choices: remindChoices() }) : a)) : [];
  // 고치는 중인 글은 고르지 않습니다(고치기 칸을 그대로 쓸 수 있게).
  const pickMark = pick && editing ? 'no' : pick;
  const picking = pickMark === 'on' || pickMark === 'off';
  const pickProps = picking ? {
    role: 'checkbox', 'aria-checked': pickMark === 'on', tabIndex: 0, 'aria-label': t('chat.msg.pickAria', { name: authorLabel(m, members), on: pickMark === 'on' }),
    // 고르기 모드에서는 글 안의 단추·링크를 누르지 않고 고르기로 받습니다.
    // 끌어서 글자를 고른 것은 고르기로 치지 않고, 링크·단추 위에서 놓았어도 그 링크·단추가 눌리지 않게 합니다.
    onClickCapture: (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (window.getSelection?.()?.toString()) return;
      ctx.onPickToggle?.(m, e.shiftKey);
    },
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget || (e.key !== ' ' && e.key !== 'Enter')) return;
      e.preventDefault();
      ctx.onPickToggle?.(m, e.shiftKey);
    },
    // 여러 글을 빠르게 연달아 누르면 두 번·세 번 누르기로 잡혀 단어·줄이 골라집니다. 고르기 모드에서는 그것을 막고,
    // ⌘·Shift 를 누른 채 누를 때도 글자 고르기를 시작하지 않습니다. 그냥 끌어서 글자를 고르는 것은 그대로 됩니다.
    onMouseDown: (e) => {
      if (e.button !== 0 || e.target.closest?.('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
      if (e.detail > 1 || e.metaKey || e.shiftKey) e.preventDefault();
    },
  } : {};
  // ⌘ 를 누른 채 글을 클릭하면 "선택" 단추를 누르지 않아도 바로 그 글을 고른 채 고르기 모드를 시작합니다(Finder 처럼).
  // 고르기 모드에 들어간 뒤에는 위의 pickProps 가 클릭(더하기·빼기)과 Shift+클릭(사이 글 한꺼번에)을 받습니다.
  const cmdPickProps = !picking && menuOk && ctx.onPickStart && acts.list.some((a) => a.id === 'pick') ? {
    onClickCapture: (e) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.button !== 0) return;
      if (e.target.closest?.('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
      e.preventDefault(); // ⌘+클릭이 링크·단추를 누르지 않게
      e.stopPropagation();
      window.getSelection?.()?.removeAllRanges();
      ctx.onPickStart(m);
    },
    // ⌘ 를 누른 채 누르는 순간 글자 고르기가 시작되지 않게 합니다(누른 자리 글자가 긁히지 않게).
    onMouseDown: (e) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.button !== 0) return;
      if (e.target.closest?.('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
      e.preventDefault();
    },
  } : {};
  // 보내자마자 보이는 내 글(lib/outbox.js): 서버가 받기 전에는 흐리게 + 시계, 실패하면 그 자리에서 [다시 보내기]·[지우기]. 반응·댓글 같은 동작은 받은 뒤에 생겨요.
  const pending = m.pending || null;
  // 내 AI가 끝낸 할 일을 알리는 글(「제목」 할 일을 끝냈어요. + 요약): 첫 줄을 도드라지게 그립니다.
  const completedTaskId = m.meta?.completedTaskId;
  // 봇이 다시 쓰지 못해 담당자가 확인하고 자기 이름으로 올린 완료 글(에이전트 → 봇 → 채널)도 같은 모양이에요.
  const doneNoteKind = (m.kind === 'ai_note' && m.authorIsAi) || (m.kind === 'chat' && !m.authorIsAi && Number.isSafeInteger(completedTaskId));
  const showResult = doneNoteKind && !m.deleted && !m.locked && ctx.resultTaskIds?.has(completedTaskId);
  const flowDone = doneNoteKind && !m.deleted ? flowDoneNote(m.body, m.l10n) : null;

  const reply = !ctx.inThread && isChannelReply(m);
  // 채널·DM 본문에서 내가 쓴 글은 묶음째 오른쪽에 둡니다. 글자 정렬은 그대로 왼쪽이에요. 내 봇이 쓴 글(asAi, 넘기기 카드 포함)은 내 글이 아니라 봇 글이라 왼쪽에 두고(시안 chat.room), 스레드 창과 AI 답변 초안도 왼쪽이에요.
  const right = mine && !m.authorIsAi && !svcMeta && !ctx.inThread;
  // 왼쪽 글끼리의 답장만 원문 아래로 들여 쓰고 꺾인 선을 긋습니다. 원문이 오른쪽(내 글)에 있거나 내 답장이면
  // 선이 반대편을 가리키게 되므로 들여 쓰지 않고, 말풍선 위에 원문 카드(누가 · 원문 두 줄)를 둡니다.
  // 들여 쓰는 깊이는 위로 이어지는 왼쪽 원문 수만큼입니다(중간에 오른쪽 글이 있으면 거기서 끊김).
  const onRight = (x) => !!x && x.authorId === user.id && !x.authorIsAi && !ctx.inThread;
  let nestLevel = 0;
  if (reply && !right && replyDepth) {
    for (let cur = m; nestLevel < replyDepth && isChannelReply(cur); nestLevel += 1) {
      const parent = ctx.getMsg?.(replyTargetId(cur)) || (cur === m ? quoted : null);
      if (!parent || onRight(parent)) break;
      cur = parent;
    }
  }
  const nest = nestLevel > 0;
  const replyCard = reply && !nest;
  // 글 없이 파일만 보낸 경우에는 자동으로 붙은 파일 이름 글을 숨깁니다.
  // 파일만 보낸 메시지(본문이 파일 이름이거나 "파일 N개")는 본문을 따로 보이지 않아요. 옛 메시지는 한국어 본문으로 알아봐요.
  const bodyShown = !onlyFiles(m, files) && (!flowDone || flowDone.summary);
  // 오른쪽 내 글의 보낸 시각(보내는 중이면 시계). 본문이 있으면 말풍선 옆에, 없으면 글 왼쪽 아래(gutter)에 둡니다.
  // 들여 쓰지 않는 답장의 원문. 오른쪽 글은 말풍선 안 맨 위에(메신저처럼 한 덩어리로), 왼쪽 글은 본문 위에 한 줄로 둡니다.
  const replyQuote = !nest && m.kind !== 'ai_draft' && !historicalAnswer && m.meta?.replyTo
    ? (quoted ? <Quote target={quoted} onJump={ctx.onJump} reply by={m} compact={followsTarget} members={members} /> : <ReplySource key={`${m.roomId}:${m.meta.replyTo}`} id={m.meta.replyTo} roomId={m.roomId} ctx={ctx} reply by={m} />)
    : null;
  // 채널·DM 본문의 다른 사람 글(일반 글·AI 메모)도 카카오톡처럼 왼쪽 말풍선에 담습니다(스레드 창은 지금처럼).
  const theirs = !right && !ctx.inThread && ['chat', 'ai_note'].includes(m.kind) && !m.deleted;
  const quoteInBubble = (right || theirs) && bodyShown && !editing;
  // 내 글의 시각은 묶음 첫 글의 말풍선 위 오른쪽에(시안 chat.room), 보내는 중이면 시계가 말풍선 왼쪽에 붙어요.
  const gutterTime = clock(m.createdAt).replace(/^오[전후] /, ''); // hangul-ok: strips the Korean AM/PM prefix (en keeps its own)
  const sendState = pending ? <SendState state={pending} fits={pending === 'sending' ? newFiles(files) : undefined} onRetry={() => ctx.onRetry?.(m.cid)} onDiscard={() => ctx.onDiscard?.(m.cid)} /> : null;
  const sideTime = right ? sendState : null;
  // 스레드의 내 글은 왼쪽 줄이라 글 오른쪽 끝에 같은 모양으로 둬요. 이번에 보낸 글(cid)은 보낸 뒤에도 그 자리를 비워 둬 글이 다시 흐르지 않아요.
  const tail = right || !m.cid ? null : sendState || <span className="send-state" aria-hidden="true" />;
  // 글 없이 파일만 보낸 글은 파일 옆에 붙여요.
  const textShown = bodyShown && (!activityShown || !!activityShown.text);
  const besideFiles = (list) => (textShown ? list : right ? <div className="mine-line">{sendState}{list}</div> : <div className="own-line">{list}{tail}</div>);
  const parentLabel = quoted && t('chat.msg.viewOriginalOf', { name: authorLabel(quoted, members), ai: !!quoted.authorIsAi });
  // 호버 줄(지름길): 남의 글은 줄 오른쪽 위, 내 글(오른쪽 말풍선)은 말풍선 바깥 왼쪽에 둬 글을 가리지 않아요(자리가 없으면 말풍선 위, chatFidelity.css).
  // 오른쪽 클릭 메뉴가 떠 있는 동안은 숨겨요(같은 동작이 두 벌 보이지 않게, .msg.ctx-open).
  const actionBar = !editing && !pending && !pick ? (
    <div className="msg-actions" onClick={releaseMouseFocus}>
      {/* 목록의 지름길(반응·스레드에 답글·인용 답장·봇에게 묻기)만 아이콘으로, ⋯ 는 그 넷을 뺀 나머지(acts.more). 오른쪽 클릭·Shift+F10 은 목록 전체 */}
      {acts.bar.map((a) => (
        <IconButton key={a.id} data-act={a.id} label={a.id === 'copy' ? copyLabel(copied) : a.label} aria-label={t('chat.msg.actionOf', { who, action: a.id === 'copy' ? copyLabel(copied) : a.label })} title={a.tip}
          {...(a.id === 'react' ? { 'aria-haspopup': 'menu', 'aria-expanded': !!picker } : {})} onClick={(e) => act(a.id, e.currentTarget)}>
          {a.id === 'copy' && copied === 'ok' ? <Icon.Check size={16} /> : ACT_ICON[a.id]({ size: 16 })}
        </IconButton>
      ))}
      {acts.more.length > 0 && (
        <IconButton data-act="more" label={t('chat.msg.more')} aria-haspopup="menu" aria-label={t('chat.msg.moreOf', { who })} aria-expanded={!!actMenu?.anchor} active={!!actMenu?.anchor}
          onClick={(e) => { setPicker(null); setActMenu(actMenu && !actMenu.full ? null : { anchor: e.currentTarget, full: false, sel: '' }); }}>
          <Icon.More size={16} />
        </IconButton>
      )}
    </div>
  ) : null;
  return (<>
    {nest && !replyDepth && <div className="reply-context">
      {quoted ? <Quote target={quoted} onJump={ctx.onJump} by={m} members={members} />
        : <ReplySource id={m.meta.replyTo} roomId={m.roomId} ctx={ctx} />}
    </div>}
    <div className={`msg${right ? ' mine' : ''}${right && textShown && WIDE_TEXT.test(m.body) ? ' wide' : ''}${theirs ? ' theirs' : ''}${replyCard ? ' reply-card' : ''}${fresh ? ' fresh' : ''}${nest ? ' reply-child' : ''}${grouped ? ' grouped' : ''}${(stamp ?? !grouped) ? ' stamp' : ''}${flash ? ' flash' : ''}${toMe || mentioned ? ' to-me' : ''}${anyMenu ? ' menu-open' : ''}${actMenu?.at ? ' ctx-open' : ''}${pending ? ` pending ${pending}` : ''}${pickMark ? ` picking pick-${pickMark}` : ''}`} style={nest ? { '--reply-level': Math.min(nestLevel, 3) } : undefined} data-mid={m.id ?? undefined} data-cid={m.cid} data-reply-depth={replyDepth || undefined} ref={setRoot} onContextMenu={onContextMenu} onKeyDown={onMenuKey} {...pickProps} {...cmdPickProps}>
      {nest && (replyDepth && !picking
        ? <button type="button" className="reply-elbow" aria-label={parentLabel} title={parentLabel} onClick={() => ctx.onJump(m.meta.replyTo)} />
        : <span className="reply-elbow" aria-hidden="true" />)}
      {swipe.current && <span className="swipe-reply" aria-hidden="true"><Icon.Reply size={16} /></span>}
      {picking && <PickBox state={pickMark} />}
      {/* 오른쪽에 두는 내 글: 왼쪽 칸에는 본문 없는 글의 보내는 중 시계만 두고, 내 아바타는 글 오른쪽 칸(.msg-face)에 둡니다. */}
      <div className="msg-gutter">
        {right ? null : svcBot && !grouped ? <SvcAvatar bot={svcBot} size={32} /> : grouped ? (pending ? null : <span className="msg-gutter-time">{gutterTime}</span>) : m.authorId
          // 아바타·이름을 누르면 그 사람의 프로필(키보드로는 이름 단추 하나로 엽니다)
          ? <button type="button" className="who-btn avatar-btn" tabIndex={-1} aria-label={t('chat.msg.profileOf', { name: m.authorName })} onClick={() => showProfile(m, ctx)}><Avatar id={m.authorId} name={m.authorName} ai={m.authorIsAi} /></button>
          : <Avatar id={m.authorId} name={m.authorName} ai={m.authorIsAi} />}
      </div>
      <div className="msg-main">
        {/* 내 글 묶음의 첫 글: 다른 사람 글과 같은 묶음 규칙으로 이름 줄을 두되 오른쪽 맞춤(시각 · 이름, 이름이 아바타 쪽). 보내는 중이면 시각 대신 말풍선 옆 시계. */}
        {right && !grouped && (
          <div className="msg-head mine-head">
            {!pending && <span className="msg-time">{clock(m.createdAt)}</span>}
            <button type="button" className="msg-name who-btn name" title={t('chat.msg.profileOf', { name: m.authorName })} onClick={() => showProfile(m, ctx)}>{authorLabel(m, members)}</button>
          </div>
        )}
        {!grouped && svcBot && (
          <div className="msg-head">
            <span className="msg-name">{svcBot.name}</span>
            <span className="me-tag svc">{t('bots.serviceBot')}</span>
            <span className="msg-role">{t('chat.msg.ownerSuffix', { name: m.authorName })}</span>
            {Number.isSafeInteger(m.meta?.svcAskedBy) && m.meta.svcAskedBy !== m.authorId && <span className="msg-request">{requestByLabel(members.find((x) => x.userId === m.meta.svcAskedBy)?.name || '', t)}</span>}
            <span className="msg-time">{clock(m.createdAt)}{svcTook && ` · ${svcTook}`}</span>
          </div>
        )}
        {!grouped && !svcBot && !right && (
          <div className="msg-head">
            {m.authorId
              ? <button type="button" className="msg-name who-btn name" title={t('chat.msg.profileOf', { name: m.authorName })} onClick={() => showProfile(m, ctx)}>{authorLabel(m, members)}</button>
              : <span className="msg-name">{authorLabel(m, members)}</span>}
            {/* 이 방에 같은 이름이 또 있으면 메일 앞부분(비공개면 직함)으로 누구인지 알려 줍니다. */}
            {member && nameHint(member, ctx.dupNames) && <span className="msg-mail" title={member.email || undefined}>{nameHint(member, ctx.dupNames)}</span>}
            {/* 없앤 옛 서비스 봇(예전 토큰 봇)이 쓴 옛 글: 서버가 authorBot 으로 알려 줘요(서비스 봇 v2 설계안 8.1) */}
            {legacyBotAuthor(m) && <span className="me-tag">{t('bots.core.legacyServiceBot')}</span>}
            {/* 봇 글은 그 글을 쓴 플랫폼(서버가 남긴 meta.botPlatform)을 플랫폼 아이콘 + 이름 칩으로 보여요(시안 chat.room: 이름 · 플랫폼 · 요청자 · 시각). 플랫폼을 바꿔도 지난 글은 그대로예요. 옛 글(기록 없음)은 비워 둬요. */}
            {m.authorIsAi
              ? m.meta?.botPlatform && m.meta.botPlatform !== 'none' && <span className="msg-role msg-platform"><PlatformIcon id={m.meta.botPlatform} label={aiLabelOf(m.meta.botPlatform) || m.meta.botPlatform} size={12} />{aiLabelOf(m.meta.botPlatform) || m.meta.botPlatform}</span>
              : m.authorRole && !ctx.inThread && <span className="msg-role">{m.authorRole}</span>}
            {/* 남이 부른 봇의 답: "○○님의 요청"(서버가 원문 글쓴이로 확인한 meta.botRequestBy) */}
            {m.authorIsAi && Number.isSafeInteger(m.meta?.botRequestBy) && m.meta.botRequestBy !== m.authorId && <span className="msg-request">{requestByLabel(members.find((x) => x.userId === m.meta.botRequestBy)?.name || '', t)}</span>}
            {!pending && <span className="msg-time">{clock(m.createdAt)}</span>}
            <FromThread m={m} onThread={ctx.onThread} />
          </div>
        )}

        {pinned && pinMark && <div className="msg-context pinned"><Icon.Pin size={14} /><span>{t('chat.room.notice')}</span></div>}
        {m.kind === 'question' && (
          <div className={`msg-context${toMe ? ' accent' : ''}`}>
            <Icon.Question size={14} />
            <span>
              {toMe && !others.length ? t('chat.msg.askedMe')
                : toMe ? tSlots(t, 'chat.msg.askedMeAnd', { names: <b>{others.map((q) => q.name).join(', ')}</b> })
                  : tSlots(t, 'chat.msg.askedOthers', { names: <b>{qTargets.map((q) => q.name).join(', ')}</b> })}
            </span>
            {m.meta?.needsDecision && <Chip tone={missingDecisionStatus || decisionsEnded ? undefined : 'accent'}>{!missingDecisionStatus && `${decisionStatus} · `}{DECISION_KIND[kind]}</Chip>}
            {m.meta?.needsDecision && m.meta?.dueAt && <DueChip dueAt={m.meta.dueAt} done={dueDone} />}
            {m.meta?.hop > 1 && <span className="msg-context-note">{t('chat.msg.botHop', { n: m.meta.hop })}</span>}
          </div>
        )}
        {m.kind === 'ai_draft' && !m.meta?.outdatedQuestion && <Quote target={quoted} label={quoted ? t('chat.msg.answerTo', { name: authorLabel(quoted, members) }) : null} onJump={ctx.onJump} />}
        {m.kind === 'ai_note' && m.meta?.shared && !flowDone && <div className="msg-context"><Icon.Share size={14} /><span>{t('chat.msg.reviewedShared', { name: m.authorName })}</span></div>}
        {!quoteInBubble && replyQuote}

        {editing
          ? <EditBox m={editing} members={members} svcBots={ctx.svc?.bots} user={user} dm={!!ctx.dm} online={ctx.online} dupNames={ctx.dupNames} answersOf={(msg) => editAnswers(msg, ctx.msgs?.() || [], { qstate, now: roomNow() })} onSave={(body, picks) => ctx.onEdit(editing, body, picks)} onCancel={endEdit} onDirty={(v) => { editDirty.current = v; }} onMentionNeed={ctx.onMentionNeed} reopened={reopened.current} />
          : (
            <>
              {m.kind === 'ai_draft' && m.meta?.title && <div className="draft-title selectable">{m.meta.title}</div>}
              {/* 글 없이 파일만 보낸 경우에는 자동으로 붙은 파일 이름 글을 숨깁니다. */}
              {flowDone && <div className="flow-done-title selectable"><Icon.Check size={14} />{tSlots(t, 'chat.msg.flowDone', { title: <b>‘{flowDone.title}’</b> }, { name: m.authorName })}</div>}
              {poll && <PollCard m={m} poll={poll} ctx={ctx} aside={right ? sideTime : null} />}
              {ladder && <LadderCard m={m} ladder={ladder} aside={right ? sideTime : null} />}
              {game && <GameCard m={m} meta={game} ctx={ctx} aside={right ? sideTime : null} />}
              {svcCard && <SvcRunCard m={m} run={ctx.svc?.runs?.get(svcMeta.run) || null} ctx={ctx} names={displayedNames} me={user.name} includeAll={showsMentionAll(m.meta, ctx.dm)} />}
              {bodyShown && !poll && !ladder && !game && !svcCard && (!activityShown || activityShown.text) && <Body m={activityShown ? { ...m, body: activityShown.text, l10n: null } : flowDone ? { ...m, body: flowDone.summary, l10n: null } : consultCard ? { ...m, body: consultLead(m) } : m} names={displayedNames} me={user.name} onMention={mentionProfile} onThread={ctx.onThread} tagged={!grouped && !svcBot && !right} includeAll={showsMentionAll(m.meta, ctx.dm)} aside={right && !editing ? sideTime : null} tail={tail} top={quoteInBubble ? replyQuote : null} />}
              {activityPreview?.kind && <ActivityPreview key={m.bodyRev} proposal={activityPreview} sourceId={m.id} revision={m.bodyRev} roomId={ctx.roomId || m.roomId} inThread={!!m.threadId} members={ctx.members} meId={ctx.user?.id} referee={m.authorIsAi ? m.authorId : ctx.user?.id} post={ctx.canPost && !ctx.dm && (m.authorIsAi || mine) ? (payload) => window.room.api('POST', `/api/rooms/${ctx.roomId || m.roomId}/messages`, payload) : null} />}
              {(m.meta?.aiMentions?.length > 0 || m.meta?.botHeld || m.meta?.botCallsSkipped?.length > 0) && <MentionProgress message={m} members={members} meId={ctx.user?.id} canAct={!!ctx.canPost} roomId={ctx.roomId || m.roomId} liveInStatus={!!ctx.statusLine && !ctx.inThread} features={ctx.user?.features} onToast={ctx.onToast} />}
              <SvcCalls m={m} ctx={ctx} />
              {/* 넘기기 카드(3b): 단추는 봇 주인에게만(글을 쓸 수 있는 방에서), 다른 구성원은 상태만 */}
              {m.authorIsAi && m.meta?.botHandoff?.title && <HandoffCard m={m} members={members} meId={ctx.canPost ? ctx.user?.id : null} roomId={ctx.roomId || m.roomId} dm={typeof ctx.dm === 'boolean' ? ctx.dm : null} source={quoted || null} onToast={ctx.onToast} onJump={ctx.onJump} />}
              {m.authorIsAi && m.authorId === ctx.user?.id && ctx.memoryOf && <RememberedLines lines={ctx.memoryOf(m.id)} onForget={ctx.onForget} />}
              {showResult && <button type="button" className="link-btn" onClick={() => ctx.onOpenTask(completedTaskId)}>{t('chat.msg.todoDetail')}<Icon.Right size={14}/></button>}
              {/* 봇이 에이전트 결과를 받는 사람에게 맞춰 다시 쓴 글: 에이전트 원문을 접어 붙여요(펼치면 보기만) */}
              {m.authorIsAi && !m.deleted && m.meta?.relay && <RelayOriginal relay={m.meta.relay} names={displayedNames} me={user.name} includeAll={showsMentionAll(m.meta, ctx.dm)} />}
              {/* 보내는 중에도 진짜 글과 같은 첨부 부품: 올릴 때 만든 작은 그림이 바로 보이고, 보내기가 끝나도 자리가 그대로예요 */}
              {/* 글 없이 파일만 있는 사본: 이름 줄에 표시가 없는 자리(내 글·이어 쓴 글)에서는 파일 위에 둬요 */}
              {files.length > 0 && !textShown && (grouped || right || svcBot) && <FromThread m={m} onThread={ctx.onThread} />}
              {files.length > 0 && (pending
                ? besideFiles(<MessageFiles pending={pending} onWorkspaceFile={ctx.onWorkspaceFile} messageId={fileOwner} post={m} onShot={ctx.onShot} files={files} source={ctx.files} onToast={ctx.onToast} />)
                : <MessageFiles onWorkspaceFile={ctx.onWorkspaceFile} messageId={fileOwner} post={m} onShot={ctx.onShot} files={files} source={ctx.files} onToast={ctx.onToast} />)}
              {!textShown && !files.length && sendState}
              {historicalAnswer && <div className="msg-context"><Icon.Clock size={14} /><span>{t('chat.msg.oldAnswer')}</span>
                {quoted && <button type="button" className="link-btn" onClick={() => ctx.onOpenSource(m.meta.questionId || m.parentId)}>{t('chat.msg.currentQuestion')}</button>}
              </div>}
              {m.kind === 'ai_draft' && <Sources label={t('chat.msg.sources')} text={m.meta?.sources} roomId={ctx.roomId || m.roomId} dm={ctx.dm} onToast={ctx.onToast} />}
              {/* 서비스 링크(Jira·Confluence·GitLab)는 주소만으로 카드를 만들고, 그 밖의 링크는 미리보기를 켰을 때만 제목·설명을 가져옵니다. */}
              {!pending && links.map((url) => {
                const kind = linkKind(url);
                // AI 답의 일반 링크는 미리보기를 자동으로 가져오지 않습니다(방의 글에 숨은 지시가 AI 에게 바깥 주소를 쓰게 해, 보는 사람의 Mac 이 그 주소로 내용을 보내는 길을 막으려고).
                return kind ? <ServiceCard key={url} url={url} kind={kind} /> : ctx.linkPreview && m.kind !== 'ai_draft' ? <LinkCard key={url} url={url} /> : null;
              })}
              {m.editedAt && !m.deleted && !svcMeta && <span className="msg-edited">{t('chat.msg.edited')}</span>}
              {/* 질문에 붙은 고른 글: 접혀 있고, 펼치면 글쓴이·시각·본문과 원래 글로 가는 단추 */}
              {m.kind === 'question' && m.meta?.quotes?.length > 0 && <QuoteFold roomId={m.roomId} quotes={m.meta.quotes} members={members} getMsg={ctx.getMsg} onJump={picking ? undefined : ctx.onOpenSource} />}
              {/* 협의 요청(선택지로 묻는 질문): 받는 사람은 안을 고르고, 다른 사람은 기다림만, 보낸 사람은 기한이 지나면 다시 묻기 */}
              {consultCard && (
                <ConsultAnswer roomId={ctx.roomId || m.roomId} m={m} user={user} members={members} canPost={ctx.canPost !== false} onToast={ctx.onToast} picked={consultPick(qstate, ctx)}
                  state={m.meta.closedByServer || qstate?.some((s) => s.state === 'decisionClosed') ? 'closed' : qstate?.some((s) => s.state === 'decided') ? 'answered' : 'open'}
                  opinion={ctx.consultOpinionOf?.(m.id) || null} reaskPending={!!ctx.consultReaskPending?.(m.id)} onReload={ctx.onReloadRoom} />
              )}
              {review && !answerRow &&
                <button type="button" className="link-btn" onClick={() => ctx.onDecisionWork(m.id)}><Icon.Lock size={14} />{t('chat.shareBox.reviewInWork')}</button>}
              {missingDecisionStatus ? <QuestionDecisionHistory key={`${m.roomId}:${m.id}`} question={m} ctx={ctx} />
                 : m.kind === 'question' && <QuestionStates m={m} states={consultCard ? consultNotes(qstate) : qstate} ctx={ctx} answerRow={answerRow} />}
              {/* 받은 사람에게만: 답하는 단추를 한 줄에(채널 본문의 질문 카드에서만, 미리보기·스레드 원글에는 없음) */}
              {answerRow && <AnswerRow key={`${m.roomId}:${m.id}`} m={m} row={myState} ctx={ctx} review={review} />}
              {pending === 'failed' && <SendNote code={m.pendingCode} error={m.pendingError} />}
              {!pending && !(ctx.inThread && !m.threadId) && <RowShift on={!!m.reactions?.length} row={root} find=".reactions"><Reactions m={m} ctx={ctx} onPick={setPicker} who={who} open={!!picker} /></RowShift>}
              {!pending && <RowShift on={threadShown} row={root} find=".thread-link"><ThreadLink m={m} ctx={ctx} failed={failedReplies} /></RowShift>}
            </>
          )}
        {right && actionBar}
      </div>
      {/* 내 아바타(다른 사람 글의 왼쪽 아바타와 같은 부품·사진): 묶음 첫 글에만, 이어진 글은 같은 폭을 비워 말풍선 오른쪽 끝을 맞춥니다. */}
      {right && (
        <div className="msg-face">
          {!grouped && <button type="button" className="who-btn avatar-btn" tabIndex={-1} aria-label={t('chat.msg.profileOf', { name: m.authorName })} onClick={() => showProfile(m, ctx)}><Avatar id={m.authorId} name={m.authorName} /></button>}
        </div>
      )}
      {!right && actionBar}
      {actMenu?.at && createPortal(<span ref={setAtEl} className="ctx-anchor" aria-hidden="true" style={{ position: 'fixed', left: actMenu.at.x, top: actMenu.at.y, width: 0, height: 0 }} />, document.body)}
      {actMenu && menuItems.length > 0 && (actMenu.anchor || (actMenu.at && atEl)) && (
        <ActionMenu anchor={actMenu.anchor || atEl} align={actMenu.at ? 'left' : 'right'} items={menuItems} focusOnOpen={actMenu.focusOnOpen}
          onPick={(id, choice) => act(id, undefined, choice)} onClose={() => setActMenu(null)} />
      )}
      {picker && (
        <Menu anchor={picker} align="right" label={t('chat.msg.reactionsLabel')} onClose={() => setPicker(null)}>
          <EmojiPicker menu selected={new Set((m.reactions || []).filter((r) => r.users.some((u) => u.id === user.id)).map((r) => r.emoji))} onPick={(emoji) => { setPicker(null); quiet(ctx.onReact(m, emoji)); }} />
        </Menu>
      )}
    </div>
    {waitingBotIds(m, members).map((id) => <BotWaitRow key={`wait-${id}`} id={id} message={m} members={members} />)}
    {report && createPortal(<ReportDialog target={report} onClose={() => setReport(null)} onToast={ctx.onToast} />, document.body)}
  </>);
}

/**
 * 채널 봇 글(server/src/roomBot.js, kind 'system' · meta.event 'room_bot'): 봇 얼굴 · 봇 이름 · 문구. 폰 Message.jsx 와 같은 글(core/systemText.mjs roomBotPost).
 * 문구의 {name}·{channel} 은 들어온·나간·부른 사람과 채널 이름으로 채우고, 열 수 없으면 기본 문구예요. 매크로 답은 부른 글로 가는 작은 표시를 붙여요.
 */
function RoomBotPost({ m, ctx, flash }) {
  const { t } = useT();
  const post = roomBotPost(m, t, { channel: ctx.roomTitle });
  return (
    <div className={`msg theirs stamp room-bot-post${flash ? ' flash' : ''}`} data-mid={m.id ?? undefined}>
      <div className="msg-gutter"><Avatar ai name={post.botName} /></div>
      <div className="msg-main">
        <div className="msg-head">
          <span className="msg-name">{post.botName}</span>
          {post.named && <span className="msg-role">{t('system.roomBot.name')}</span>}
          {post.event === 'macro' && post.macro && (post.replyTo && ctx.onJump
            ? <button type="button" className="msg-request room-bot-call" onClick={() => ctx.onJump(post.replyTo)}>{t('system.roomBot.macroBy', { name: post.caller, macro: post.macro })}</button>
            : <span className="msg-request">{t('system.roomBot.macroBy', { name: post.caller, macro: post.macro })}</span>)}
          <span className="msg-time">{clock(m.createdAt)}</span>
        </div>
        <div className="msg-clip">
          <Markdown text={post.text} names={ctx.names} me={ctx.user?.name} includeAll={showsMentionAll(m.meta)} className="msg-body selectable" />
        </div>
      </div>
    </div>
  );
}

// 마우스로 누른 동작 단추는 실행 뒤 포커스를 풀어 단추 창이 마우스를 따라 사라지게 합니다(키보드 조작이면 그대로).
function releaseMouseFocus(e) {
  if (document.documentElement.dataset.input === 'key') return;
  e.target.closest?.('button')?.blur();
}

// 새 글이 하나 올 때마다 모든 메시지를 다시 그리지 않게 합니다.
// 메시지 한 줄이 그리지 못하는 내용이어도(다른 판의 앱이 보낸 모양 등) 그 줄만 "이 부분을 보여 줄 수 없어요"로 바꿉니다.
function SafeMessage(props) {
  return <ErrorBoundary where="message" resetKey={props.m?.id ?? props.m?.cid}><Message {...props} /></ErrorBoundary>;
}
export default React.memo(SafeMessage);

// 봇이 다시 쓴 글에 접어 붙인 에이전트 원문(core/content.mjs 가 푼 meta.relay { original } · 못 풀면 { locked }). 펼치면 보기만 해요.
function RelayOriginal({ relay, names, me, includeAll }) {
  const { t } = useT();
  return (
    <details className="relay-original">
      <summary title={t('chat.msg.relayOriginalHint')}>{t('chat.msg.relayOriginal')}</summary>
      {typeof relay.original === 'string'
        ? <Markdown text={relay.original} names={names} me={me} includeAll={includeAll} className="msg-body selectable relay-original-text" />
        : <div className="msg-context">{t('chat.msg.relayLocked')}</div>}
    </details>
  );
}
