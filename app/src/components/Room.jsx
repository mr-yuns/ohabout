import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tSlots } from '../lib/tSlots.jsx';
import { awayFromBottom, endInView } from '../lib/toBottom.js';
import { onCardPosted } from '../lib/postedCard.js';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { FOUND_MS } from '../lib/motion.js';
import { agentAiOf, askWsBlock, folderBanner } from '../lib/agentSettings.js';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useBusyHold } from '../lib/busyBar.js';
import FlowBar from './FlowBar.jsx';
import { DmBlocked } from './UserBlocks.jsx';
import { failWhy } from '../lib/failure.js';
import { Avatar, BusyButton, Confirm, Dot, EmptyState, FailRow, Icon, IconButton, Leave, LoadFail, LoadingText, Menu, MenuItem, MessageSkeleton, RetryButton, RoomTile, Tip, WorkSpin, useEscape } from '../ui.jsx';
import { LINE_DOT } from '../lib/flow.js';
import { revealDecision } from '../lib/decisionView.js';
import { num, dayLabel, progressText, shortWhen, dupNameSet, supportsAgentWork } from '../lib/format.js';
import { flowBasis, roomStages, stageLabelOf, stageNumber, stageOf } from '../lib/stages.js';
import Message, { SettingsRun, cancelAuthorClicks } from './Message.jsx';
import { settingRuns } from '../lib/settingRuns.js';
import { roomFiles } from '../lib/fileSource.js';
import { useShotWindow } from './ShotWindow.jsx';
import RoomMenu from './RoomMenu.jsx';
import { canArchiveRoom } from '../lib/roomExit.js';
import ComposerView from './Composer.jsx';
import { memoHandlers } from '../lib/memoHandlers.js';
// 입력칸·머리 줄은 방 화면이 다시 그려져도(다른 방에 글이 옴·접속 표시·App 의 다른 상태) 받는 값이 같으면 다시 그리지 않아요.
// on* 처리 함수는 늘 같은 대리 함수로 넘어가고 부를 때 마지막 함수를 불러요(lib/memoHandlers.js). 입력칸 안 동작은 그대로예요.
const Composer = memoHandlers(ComposerView);
import { RoomStatusLine } from './StatusLine.jsx';
import { liveBotCalls, stopBots, stoppableCalls } from '../lib/statusLine.js';
import { onWeb, useWebCalls } from '../lib/botDoing.js';
import { sharersOf } from '../lib/heldQuote.js';
import { aiMentionLabel, aiMentionStatus, replyMentionOf } from '../../electron/aiMentionText.mjs';
import { botCallStateText } from '../../core/botName.mjs';
import { lockedText } from '../lib/locked.js';
import { buildItems, emptyRoomText, firstFill, hiddenHistory, quotable, replyTargetId, startsLocked } from '../lib/roomItems.js';
import LockedRun from './LockedRun.jsx';
import { blockedRuns, inBlockedRun, shownMessageId } from '../lib/blockedRuns.js';
import { useItemFill } from '../lib/useItemFill.js';
import { viewportAnchor } from '../lib/threadAnchor.js';
import { slideUp } from '../lib/glide.js';
import { keyWaitText, keyWaitTitle, needsIdentity, unopenedIn } from '../lib/keyWait.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { sentenceLines } from '../lib/lines.js';
import { Markdown } from '../lib/markdown.jsx';
import { copyText } from '../lib/copy.js';
import { showsMentionAll } from '../lib/mentions.js';
import { noticeList, pickNotice, noticeLine, noticeWho, isNoticeFolded, loadFolded, saveFolded } from '../lib/notice.js';
import { renderL10n, previewFields } from '../../core/l10n.mjs';
import { HEAD_STEPS, headerFit, headerRefit } from '../lib/layout.js';
import { topBanner, loadDismissed, dismissBanner } from '../lib/banners.js';
import { roomNow, scrollPlan } from '../lib/roomCache.js';
import { perfShown } from '../lib/roomPerf.js';
import { upEditTarget } from '../lib/upEdit.js';
import { askTooLong, pickable, pickedFiles, pickedQuotes, prunePick, rangePick, startPick, togglePick } from '../lib/pick.js';
import { quotesText } from '../../electron/quotes.mjs';
import { quiet } from '../lib/quiet.js';
import { useTimers } from '../lib/timers.js';
import { directReplyBasis, questionStates } from '../lib/questionStates.js';
import { activityPlainText } from '../../core/activityRequest.mjs';
import { authorLabelOf } from '../../core/botName.mjs';
import { activeChains } from '../../core/botChain.mjs';
import { GameTurnBar } from './GameTurnBar.jsx';
import { useRoomSvcBots } from '../lib/useServiceBots.js';
import { useShownNames } from '../lib/useMentionHighlights.js';
import { useRoomBot } from '../lib/useRoomBot.js';
import { useRoomMembers } from '../lib/useRoomMembers.js';
import { useLeaveSave, worthTelling } from '../lib/leaveSave.js';
import { infoTitle, roomKind, roomPlace, thisRoom } from '../../core/roomTerms.mjs';
// 고른 글에 도착한 뒤 그 글을 가운데에 붙잡아 두는 시간: 강조가 보이는 동안(늦게 그려지는 그림·링크 카드에 밀리지 않게).
const PIN_MS = FOUND_MS;

const EMPTY = [];

// 머리글 아래의 공지 줄(방에 고정된 글). 공지가 있으면 기본으로 한 줄로 보여요.
// 가장 최근에 고정한 글의 첫 줄을 보이고, 줄을 누르면(오른쪽 ⌄) 펼쳐 전체 내용과 나머지 공지를 봅니다.
// 펼친 칸의 동작은 [메시지로 이동] · [나만 접기] · (글을 쓸 수 있으면) [모두에게서 내리기]예요(iPhone 공지 시트와 같은 말·같은 차례).
// 접으면 줄은 사라지고 머리글에 작은 공지 칩(확성기 + 수)만 남아요. 접지 않았으면 칩은 없어요(같은 것을 두 번 보이지 않게, P2).
export function NoticeBar({ list, members = null, dm = false, canPost, names, me, onJump, onUnpin, onFold }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(null);
  const cur = pickNotice(list, sel);
  const others = list.filter((p) => p !== cur);
  const locked = lockedText(cur);
  return (
    <div className={`notice-bar${open ? ' open' : ''}`} role="region" aria-label={t('chat.room.notice')}>
      <div className="notice-row">
        <span className="notice-ic" aria-hidden="true"><Icon.Megaphone size={13} /></span>
        <button type="button" className="notice-head" aria-expanded={open} aria-controls="notice-body" onClick={() => setOpen(!open)}>
          <b className="notice-label">{t('chat.room.notice')}</b>
          <span className="notice-line">{open ? noticeWho(cur, members) : [noticeLine(cur), noticeWho(cur, members)].filter(Boolean).join(' · ')}</span>
          <span className="notice-chev" aria-hidden="true"><Icon.Chevron open={open} size={14} /></span>
        </button>
      </div>
      <div className="notice-panel" id="notice-body" aria-hidden={!open} inert={!open}>
        <div className="notice-panel-in">
          <div className="notice-inner">
            <div className="notice-full">
              {locked ? <p className="notice-locked">{locked}</p> : <Markdown text={renderL10n({ text: cur.full || cur.body, l10n: cur.l10n }, t)} names={names} me={me} includeAll={showsMentionAll(cur, dm)} />}
            </div>
            {others.length > 0 && (
              <ul className="notice-others" aria-label={t('chat.room.otherNotices')}>
                {others.map((p) => (
                  <li key={p.messageId}><button type="button" className="notice-other" onClick={() => setSel(p.messageId)}><span className="notice-line">{noticeLine(p)}</span><span className="notice-who">{noticeWho(p, members)}</span></button></li>
                ))}
              </ul>
            )}
            <div className="notice-actions">
              <button type="button" className="btn text sm" onClick={() => { setOpen(false); onJump(cur.messageId); }}>{t('chat.room.toMessage')}</button>
              {/* 나만 접기: 줄을 접고 머리글에 작은 공지 칩(확성기 + 수)만 남겨요. 칩을 누르면 다시 펼쳐요. 새 공지가 고정되면 저절로 다시 보여요(lib/notice.js). */}
              <button type="button" className="btn text sm" onClick={() => { setOpen(false); onFold(); }}>{t('chat.room.noticeFold')}</button>
              {canPost && <button type="button" className="btn text sm" onClick={() => onUnpin(cur)}>{t('chat.room.noticeUnpin')}</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// 입력칸 위 한 줄 안내(두 줄 글 + 오른쪽 동작). 접을 수 있는 안내(dismissible)에만 오른쪽 끝에 ×(접기)가 붙습니다. dismissLabel: ×가 접기가 아니라 버리기일 때의 이름.
// retry: 동작이 '다시 하기'면 '↻ + 글자' 한 단추(RetryButton)로 그려요.
function Banner({ tone, text, action, onAction, dismissible, dismissLabel = '', onDismiss, retry = false }) {
  const { t } = useT();
  return (
    <div className={`notice slim${tone ? ` ${tone}` : ''}`}>
      <span>{sentenceLines(text)}</span>
      {action && (retry ? <RetryButton onClick={onAction}>{action}</RetryButton> : <button className="btn text sm" onClick={onAction}>{action}</button>)}
      {dismissible && <button type="button" className="icon-btn banner-x" aria-label={dismissLabel || t('chat.room.fold')} title={dismissLabel || t('chat.room.fold')} onClick={onDismiss}><Icon.Close size={14} /></button>}
    </div>
  );
}

// 고르기 모드에서 입력칸 자리에 뜨는 줄: 왼쪽에 고른 수, 오른쪽에 [취소]·[복사]·[사람에게 질문]·[작업 공간에 묻기](주 단추는 오른쪽 끝).
// 쓸 수 없는 단추는 막고, 왜 막혔는지는 그 단추의 말풍선으로 알려요(화면 읽기는 설명으로 읽음).
// aiFix: 내 AI 가 없거나 아직 일할 수 없지만 내 AI 선택 창에서 고칠 수 있음. 그때 [작업 공간에 묻기]는 누를 수 있고, 선택 창부터 엽니다(고른 메시지는 그대로).
export function PickBar({ count, notice, aiBlock, aiFix = false, askBlock, onReview, reviewBlock = '', onAskAi, onAskPerson, onCopy, onCancel }) {
  const { t } = useT();
  const none = count === 0;
  const act = (cls, block, fixable, run, inside) => {
    const off = none || (!!block && !fixable);
    const button = (id) => <button type="button" className={`btn sm${cls}`} aria-disabled={off || undefined} aria-describedby={id} onClick={() => !off && run()}>{inside}</button>;
    return block ? <Tip text={block}>{button}</Tip> : button();
  };
  return (
    <div className="pick-bar" role="region" aria-label={t('chat.room.pickBar')}>
      <div className="pick-bar-row">
        <span className="pick-count" aria-live="polite">{tSlots(t, 'chat.room.pickCount', { count: <b>{t('chat.room.pickN', { n: count })}</b> })}</span>
        <span className="grow" />
        <div className="pick-actions">
          <button type="button" className="btn sm text" onClick={onCancel}>{t('common.cancel')}</button>
          {act(' text', '', false, onCopy, <><Icon.Copy size={14} />{t('chat.room.copy')}</>)}
          {onReview && act('', reviewBlock, false, onReview, <><Icon.Refresh size={14} />{t('flow.review.pickAction')}</>)}
          {act('', askBlock, false, onAskPerson, <><Icon.AskPerson size={14} />{t('chat.room.askPerson')}</>)}
          {act(' primary', aiBlock, aiFix, onAskAi, <><Icon.Lock size={14} />{t('chat.room.askWs')}</>)}
        </div>
      </div>
      {notice && <div className="pick-note" role="status">{sentenceLines(notice)}</div>}
    </div>
  );
}

// 대화 머리 줄. 분할·나란히 놓인 칸의 미리보기(ChatPreview, preview)도 같은 부품을 써서, 칸을 눌러 실제 대화가 되어도 얼굴·제목·부제·도구 자리가 같아요.
// preview: 보조 패널 단추만 칸을 포커스로 바꾸지 않고(data-pane-keep) 그 칸의 옆 칸을 여닫아요. 다른 도구는 누르면 칸이 실제 대화가 돼요.
// 제목 줄(또는 그 안의 단계 칩·단계 이름)의 글이 넘치는지. 단계 이름은 다 보이거나 아예 빠져요("구.."처럼 잘린 채 남지 않게)
const overflows = (el) => !!el && el.scrollWidth > el.clientWidth + 1;
const headOver = (row) => { const chip = row?.querySelector(':scope > .stage-chip'); return !!row && (overflows(row) || overflows(chip) || overflows(chip?.querySelector('.stage-label'))); };

export function RoomHeader({ preview = false, spaceName, onSpaceOpen = null, snap, user, info, online, scrolled, aiOn, infoOn, aiDot, onPanel, onRoomAction, onStage, onFlowOpen, onGuideOpen, onSearch, flowLine = null, noticeCount = 0, onShowNotice = null, onToast, svcCount = null }) {
  const { t } = useT();
  const { room, me } = snap;
  const roster = useRoomMembers(snap, rosterGet, user?.id);
  const members = roster.members;
  const thisRoomOf = thisRoom(room, '의', t); // hangul-ok: josa arg of the core helper
  const infoTitleOf = infoTitle(snap.room, t);
  const [menu, setMenu] = useState(null);
  const [stageMenu, setStageMenu] = useState(null);
  const openMenu = useCallback((e) => setMenu(e.currentTarget), []); // ⋯ 단추(IconButton memo)에 늘 같은 처리 함수
  // 대화 이름 바꾸기: 이름 옆 ✎ 를 누르면 그 자리에서 고칩니다(Enter·바깥 누르기 저장, Esc 취소). 다이렉트 메시지와 보관한 대화는 바꾸지 않습니다(서버 규칙과 같음).
  const canRename = !room.dm && !room.archived && !!me;
  const [titleEdit, setTitleEdit] = useState(null);
  const [titleBusy, setTitleBusy] = useState(false);
  useEffect(() => { setTitleEdit(null); }, [room.id]);
  // Enter 로 저장하면 칸이 잠기며 포커스도 빠져나가요(onBlur). 저장하는 중에는 그 저장을 그대로 돌려줘 같은 이름을 두 번 보내지 않아요
  const titleRun = useRef(null);
  const saveTitle = () => (titleBusy ? titleRun.current : (titleRun.current ??= putTitle().finally(() => { titleRun.current = null; })));
  const putTitle = async () => {
    const next = String(titleEdit ?? '').trim();
    if (!next || next === room.title) { setTitleEdit(null); return true; }
    setTitleBusy(true);
    try {
      await window.room.api('PATCH', `/api/rooms/${room.id}`, { title: next });
      setTitleEdit(null);
      return true;
    } catch (e) {
      if (worthTelling(left, e)) onToast?.(e.message || t('chat.room.renameFailed'), null, 'error');
      return false;
    } finally {
      setTitleBusy(false);
    }
  };
  // 이름을 적던 채로 다른 대화로 가도(⌃Tab·알림) 칸을 떠난 것과 같이 저장해요
  const left = useLeaveSave(() => (titleEdit !== null ? saveTitle() : undefined));
  const stage = stageOf(room);
  // 머리글이 좁으면(내 AI·방 정보를 연 최소 창) 제목이 "…"만 남지 않게 덜 급한 것부터 줄입니다(lib/layout.js headerFit).
  const head = useRef(null);
  const [headW, setHeadW] = useState(null);
  const timers = useTimers();
  const shownFit = useRef({ shown: null, level: 0 }); // 지금 그린 모양: 정한 폭과 더 줄인 단계
  useLayoutEffect(() => {
    const el = head.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    // 첫 그림 전에 바로 재요: ResizeObserver 를 기다리면 몇 프레임 동안 '넓은 머리 줄'로 그려져, 나눈 칸을 오갈 때 워크스페이스 이름(지금은 제목 앞 경로)이 번쩍였어요(2026-12-16 소유자 영상).
    const cs = getComputedStyle(el);
    setHeadW(Math.round(el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)));
    // 이 뒤로는 배치가 끝난 뒤(ResizeObserver)에만 읽어요: 그때는 넘침을 읽어도 새 배치를 부르지 않아요. 다시 그릴 때는 headerRefit(lib/layout.js)이 정해요.
    const ro = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      timers.clear();
      const when = headerRefit({ ...shownFit.current, width, over: headOver(nrow.current) });
      if (when === 'now') setHeadW(width);
      else if (when === 'later') timers.later(() => setHeadW(width), 120);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 머리글 너비만으로 정한 줄임(headerFit)으로도 제목 줄이 넘치면(서비스 봇 칩·별·자물쇠가 함께 있는 좁은 칸) 칩 글이 중간에서 잘리지 않게
  // 그리기 전에 한 단계씩 더 줄여요: 단계 이름 → 할 일 수 → 이름 바꾸기 ✎(더 보기 메뉴로, 보이지 않아도 자리를 차지함) → 대화에서 찾기(더 보기 메뉴로) →
  // 칩의 ∨ → 상태 표시(별·자물쇠·🔕, "보관됨"은 그림만) → 칩의 점 → 숨긴 공지 칩(더 보기 메뉴로)(lib/layout.js HEAD_STEPS). 너비·제목·칩 내용이 바뀌면 처음부터 다시 재요.
  const nrow = useRef(null);
  // 제목 줄의 폭을 정하는 것은 모두 여기 넣어요: 이 값이 바뀔 때만 넘치는지 재요(그릴 때마다 재면 방금 바뀐 화면 전체의 배치를 그 자리에서 계산해요, PF-01).
  const fitKey = `${headW}|${spaceName || ''}|${room.title}|${stageLabelOf(stage, t)}|${room.kind}|${room.visibility}|${!!room.questionContext}|${!!canRename}|${flowLine?.tone ?? ''}|${flowLine?.countText ?? ''}|${svcCount ?? ''}|${noticeCount}|${!!info.favorite}|${!!info.muted}|${!!room.archived}`;
  const [tight, setTight] = useState({ key: '', level: 0 });
  const level = tight.key === fitKey ? tight.level : 0;
  shownFit.current = { shown: headW, level };
  // 제목의 최소 폭(shell.css 6em)은 제목이 그보다 짧으면 제목 길이까지만: 짧은 이름 뒤에 빈칸이 생기지 않게
  // 가려진 칸(화면을 나누거나 다른 탭을 보는 동안)에서 그려지면 폭이 0 이에요: 그대로 굳으면 제목이 "배." 한 글자로 줄어, 칸이 보일 때(아래 넘침 재기보다 먼저) 다시 재요.
  useLayoutEffect(() => {
    const row = nrow.current;
    const h1 = row?.querySelector(':scope > h1');
    if (!h1) return undefined;
    const measure = () => {
      h1.style.minWidth = 'max-content';
      const { width } = h1.getBoundingClientRect();
      h1.style.minWidth = width ? `min(${width}px, 6em, 45%)` : ''; // 소수까지: 모자라면 다 들어갈 이름이, 남으면 옆의 단계 이름이 "…"로 잘려요
      return width > 0;
    };
    if (measure() || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { if (measure()) ro.disconnect(); });
    ro.observe(row);
    return () => ro.disconnect();
  }, [room.title, titleEdit === null]); // 제목 글자의 길이라 머리글 폭과는 상관없어요
  // 넘치는지는 이 장면의 배치가 끝난 뒤, 그리기 전(ResizeObserver 의 첫 알림)에 읽어요. 그린 자리에서 바로 읽으면 방금 바뀐 화면 전체의 배치를 한 번 더 해요.
  const shrinking = useRef(false); // 그 알림 안에서 한 단계 줄이는 중: 다음 단계도 같은 장면에서 이어 재요
  useLayoutEffect(() => {
    const row = nrow.current;
    if (!row || level >= HEAD_STEPS) return undefined;
    const shrink = () => setTight({ key: fitKey, level: level + 1 });
    if (shrinking.current || typeof ResizeObserver === 'undefined') { if (headOver(row)) shrink(); return undefined; }
    const ro = new ResizeObserver(() => {
      ro.disconnect();
      if (!headOver(row)) return;
      shrinking.current = true;
      try { flushSync(shrink); } finally { shrinking.current = false; }
    });
    ro.observe(row);
    return () => ro.disconnect();
  }, [fitKey, level, titleEdit === null]);
  const base = headerFit(headW);
  const fit = { ...base, stageLabel: base.stageLabel && level < 1, count: base.count && level < 2, rename: base.rename && level < 3, search: base.search && level < 4, more: level < 5, marks: level < 6, bare: level >= 7, notice: level < 8 };
  // 진행 칩: 할 일 수는 넓으면 '할 일 3/5', 좁으면 '3/5'. 단계 번호는 도는 표시와 나란히 두지 않아요(이름도 수도 없을 때만 남김)
  const chipSpin = !!flowLine && !!(LINE_DOT[flowLine.tone] || LINE_DOT.idle).spin;
  const chipShort = flowLine?.counts?.total ? `${num(flowLine.counts.done)}/${num(flowLine.counts.total)}` : '';
  const chipWork = fit.count ? flowLine?.countText || '' : chipShort;
  const chipN = !(chipSpin && (fit.stageLabel || chipWork)) && (fit.count || !chipWork);
  return (
    <header ref={head} className={`room-header drag${scrolled ? ' scrolled' : ''}`}>
      <div className="room-heading no-drag">
        {titleEdit !== null ? (
          <input className="input room-title-input" value={titleEdit} maxLength={80} autoFocus disabled={titleBusy} aria-label={t('chat.room.channelName')}
            onChange={(e) => setTitleEdit(e.target.value)} onBlur={saveTitle} onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); saveTitle(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTitleEdit(null); } }} />
        ) : (
          <>
            {/* 대화의 얼굴(목록·탭과 같은 색 타일, 다이렉트 메시지는 상대 아바타)과 제목 아래 한 줄(구성원 수·봇 수, 다이렉트 메시지는 접속 상태) */}
            {room.dm ? <span className="avatar-wrap room-head-face" aria-hidden="true"><Avatar id={room.dm.userId} name={room.dm.name || room.title} />{!room.dmUnavailable && online?.has(room.dm.userId) && <i className="presence" />}</span>
              : <span className="room-head-face"><RoomTile id={room.id} title={room.title} size={30} /></span>}
            <span className="room-ttl">
              {/* 제목 줄: 이름 · 즐겨찾기(윤곽선 별) · 표시 · 이름 바꾸기(마우스를 올릴 때) · 진행 단계 칩이 제목 바로 뒤에 이어져요(시안 chat.room) */}
              <span className="room-nrow" ref={nrow}>
                {/* 전체 워크스페이스에서 볼 때만 제목 앞 경로(워크스페이스 › 채널). 이름이 길면 경로 쪽을 먼저 줄이고(최대 120px), 머리가 좁으면 숨겨요(fit.spaceTag).
                    워크스페이스 이름을 누르면 채널은 그대로 두고 그 워크스페이스로 바꿔요(미리보기 칸은 누르지 않는 글자만). */}
                {spaceName && fit.spaceTag && (onSpaceOpen && !preview
                  ? <button type="button" className="room-crumb" title={t('chat.room.openSpace', { name: spaceName })} onClick={onSpaceOpen}>{spaceName}</button>
                  : <span className="room-crumb" title={spaceName}>{spaceName}</span>)}
                {spaceName && fit.spaceTag && <span className="room-crumb-sep" aria-hidden="true">›</span>}
                <h1 title={room.description ? `${room.title}\n${room.description}` : room.title}>{room.title}</h1>
                {/* ☆·🔕 는 상태 표시만(누르는 단추가 아님, U-029): 채운 별·말풍선. 바꾸기는 ⋯ 방 동작 목록 하나에서 */}
                {fit.marks && info.favorite && !room.dm && <span className="head-meta fav" role="img" title={t('chat.room.favoriteMark')} aria-label={t('chat.room.favoriteMark')}><Icon.Star size={14} filled /></span>}
                {/* 공개 범위 표시: 공개 채널(워크스페이스 누구나 참여)·비공개 채널(초대받은 사람만). 바꾸기는 채널 설정에서 */}
                {fit.marks && !room.dm && (room.visibility === 'public'
                  ? <span className="head-meta" role="img" title={t('room.dlg.visPublicMark')} aria-label={t('room.dlg.visPublicMark')}><Icon.Globe size={14} /></span>
                  : <span className="head-meta" role="img" title={t('room.dlg.visPrivateMark')} aria-label={t('room.dlg.visPrivateMark')}><Icon.Lock size={14} /></span>)}
                {fit.marks && room.questionContext && <span className="head-meta" title={t('chat.room.questionContext')}><Icon.Bot size={14} /></span>}
                {fit.marks && info.muted && <span className="head-meta" role="img" title={t('chat.room.muted')} aria-label={t('chat.room.muted')}><Icon.BellOff size={14} /></span>}
                {/* 이름 바꾸기 연필은 마우스를 올릴 때만 보여요. 보이지 않는 동안에도 자리를 차지하므로 표시(별·자물쇠) 뒤에 두어, 짧은 이름 뒤에 빈칸이 생기고 표시가 떨어져 보이지 않게 해요. */}
                {canRename && fit.rename && <IconButton className="room-title-edit" label={t('chat.room.rename')} onClick={() => setTitleEdit(room.title)}><Icon.Edit size={14} /></IconButton>}
                {/* 진행 칩 하나(진행 단계 + 할 일 수, '④ 구현 · 할 일 3/5', 수의 말은 진행 줄과 같음: 수만 두면 "다섯 단계 중 셋째"로 읽혀요): 누르면 진행 단계 보기·지침 보기·단계 바꾸기 메뉴. 진행 줄이 접혀 있으면(바로 할 일이 없음) 그 상태 점과 할 일 수가 칩에 붙어요.
                    좁으면 단계 이름을 빼고, 더 좁으면 할 일 수를 '3/5'만 남겨요(lib/layout.js headerFit). 번호(④)는 도는 표시나 '3/5' 옆에 두지 않아요: 작은 그림 둘만으로는 무슨 단추인지 알 수 없었어요. 공지는 머리글 아래 공지 줄(숨겼을 때만 공지 칩). */}
                {room.kind === 'feature' && (
                  <button className={`stage-chip${fit.stageLabel ? '' : ' n-only'}`} onClick={(e) => setStageMenu(e.currentTarget)} title={t('chat.room.viewStages')} aria-haspopup="menu" aria-expanded={!!stageMenu}
                    aria-label={flowLine ? t('flow.bar.ariaClosed', { aria: flowLine.aria }) : undefined}>
                    {!fit.bare && flowLine && (chipSpin ? <WorkSpin /> : <Dot tone={(LINE_DOT[flowLine.tone] || LINE_DOT.idle).tone} />)}
                    {chipN && <span className="stage-n">{stage.n}</span>}{fit.stageLabel && <span className="stage-label">{stageLabelOf(stage, t)}</span>}
                    {chipWork && <span className="stage-count">{chipWork}</span>}
                    {fit.more && <Icon.Down size={11} />}
                  </button>
                )}
                {/* 공지를 숨겨 둔 동안만: 확성기 + 공지 수. 누르면 공지 줄을 다시 펼쳐요(숨기지 않았거나 공지가 없으면 칩 없음) */}
                {noticeCount > 0 && onShowNotice && fit.notice && (
                  <button type="button" className="notice-chip" aria-label={t('chat.room.showNotice')} title={t('chat.room.showNotice')} onClick={onShowNotice}>
                    <Icon.Megaphone size={13} /><span>{num(noticeCount)}</span>
                  </button>
                )}
                {room.archived && (fit.marks ? <span className="chip">{t('chat.room.archived')}</span>
                  : <span className="head-meta" role="img" title={t('chat.room.archived')} aria-label={t('chat.room.archived')}><Icon.Archive size={14} /></span>)}
              </span>
              <span className="room-sub">{headSub(room, members, online, roster)}</span>
            </span>
          </>
        )}
      </div>
      <div className="room-tools no-drag">
        {/* 구성원 얼굴 묶음은 두지 않아요: 구성원은 옆 칸(▯) › 채널 정보에 있고, 수는 제목 아래 부제에 있어요(P2) */}
        {/* 서비스 봇 칩(r3 결정 D6): 이 채널의 서비스 봇을 보고·두고·빼는 단 하나의 자리(머리 ⋯ 에는 없음). 봇을 둘 수 있는 곳(서비스 봇을 켠 계정·참여한 방·보관 안 함)이면
            둔 봇이 없어도 보여요. 아이콘은 막대의 서비스 봇 단추와 같아요. 스레드·방 정보를 열어 머리가 좁아져도 남아요. svcCount: 둘 수 없으면 null */}
        {svcCount != null && <button type="button" className="svc-head-chip" aria-label={svcCount > 0 ? t('chat.room.viewSvc', { n: svcCount }) : t('chat.roomMenu.svcBots')} title={t('chat.room.svcN', { n: svcCount, where: thisRoomOf, dm: !!room.dm })} onClick={() => onRoomAction(room.id, 'svcBots')}>
          <Icon.ServiceBot size={14} />{svcCount > 0 && <span>{num(svcCount)}</span>}
        </button>}
        {/* 도구 묶음: 테두리 있는 한 덩어리(얼굴 묶음은 밖에) */}
        <div className="room-tool-group">
        {onSearch && fit.search && <IconButton label={t('chat.room.find')} shortcut="⌘F" onClick={onSearch}><Icon.Search size={16} /></IconButton>}
        {/* 내 AI·대화 정보는 오른쪽 칸 하나의 두 탭이라 단추도 하나예요(2026-11 사용자 결정). 누르면 내 AI 탭으로 열고, 열려 있으면 칸을 닫아요.
            확인할 답이 있으면(예전 [내 AI] 단추의 점) 내 AI 탭이 보이지 않는 동안 이 단추에 점을 찍어요. */}
        <IconButton data-pane-keep={preview || undefined} className="side-pane-btn" label={t('chat.room.wsInfo', { info: infoTitleOf, kind: roomKind(snap.room) })} shortcut={me ? '⌘J' : ''} active={aiOn || infoOn} aria-pressed={aiOn || infoOn} onClick={() => onPanel('side')}>
          <Icon.PanelRight size={16} />{me && aiDot && !aiOn && <i className="head-dot" aria-hidden="true" />}
        </IconButton>
        <IconButton label={t('chat.room.more')} aria-haspopup="menu" aria-expanded={!!menu} onClick={openMenu}><Icon.More size={16} /></IconButton>
        </div>
      </div>
      {stageMenu && (
        <Menu anchor={stageMenu} onClose={() => setStageMenu(null)} width={210}>
          <MenuItem icon={<Icon.Layers size={16} />} onClick={() => { setStageMenu(null); onFlowOpen(); }}>{t('chat.room.viewStages')}</MenuItem>
          {(room.aiGuide || room.aiGuideLocked) && <MenuItem icon={<Icon.Doc size={16} />} onClick={() => { setStageMenu(null); onGuideOpen(); }}>{t('chat.room.viewGuide')}</MenuItem>}
          {me && !room.archived && (
            <>
              <div className="menu-label">{t('chat.room.changeStage')}</div>
              {roomStages(room).map((s, i) => (
                <MenuItem key={s.id} checked={stage.id === s.id} title={stageLabelOf(s, t)} onClick={() => { setStageMenu(null); quiet(onStage(s.id)); }}>
                  <span className="stage-n">{stageNumber(i)}</span> {stageLabelOf(s, t)}
                </MenuItem>
              ))}
            </>
          )}
        </Menu>
      )}
      {/* 머리 ⋯ = 방 안에서 달리 닿지 않는 방 동작만(lib/roomActions.js surface 'header'). 좁아 접힌 것(찾기·숨긴 공지·이름 바꾸기)은 맨 위 '이 화면' 묶음에.
          채널 정보·파일·내 역할은 정보 단추(⌘I) 안, 내 봇은 봇 칩, 새 창은 목록 줄의 '새 창에서 열기'(U-029) */}
      {menu && <RoomMenu anchor={menu} info={info} user={user} surface="header" align="right" onClose={() => setMenu(null)} onAction={onRoomAction}
        folded={[
          !fit.search && onSearch && { label: t('chat.room.find'), icon: <Icon.Search size={16} />, hint: '⌘F', run: onSearch },
          !fit.notice && noticeCount > 0 && onShowNotice && { label: t('chat.room.showNotice'), icon: <Icon.Megaphone size={16} />, run: onShowNotice },
          !fit.rename && canRename && { label: t('chat.room.rename'), icon: <Icon.Edit size={16} />, run: () => setTitleEdit(room.title) },
        ].filter(Boolean)} />}
    </header>
  );
}
const RoomHeaderMemo = memoHandlers(RoomHeader);

// 머리 줄 제목 아래 한 줄: 그룹 대화는 "구성원 N명 · 봇 M"(이 대화에서 쉬지 않는 봇만), 다이렉트 메시지는 상대의 접속 상태(상대가 계정을 삭제했거나 주고받을 수 없으면 없음: 접속했는지 서버가 알려 주지 않아요)
// 핵심 구성원만 받은 방(members=lite)은 명단을 받기 전·뒤 모두 서버가 센 구성원 수예요(폰 머리·채널 정보와 같은 값, 받으며 숫자가 바뀌지 않게).
// 봇 수는 화면 구성원에서 세요(봇을 쓰는 사람은 핵심 구성원에 들어요. 500명을 넘어 잘렸으면(membersCut) 명단을 받은 뒤 맞아요).
function headSub(room, members, online, roster = null) {
  if (room.dm) return !room.dm.userId || room.dmUnavailable ? '' : online?.has(room.dm.userId) ? tNow('chat.room.online') : tNow('chat.room.offline');
  const active = (members || []).filter((m) => !m.disabled);
  const bots = active.filter((m) => m.ai && m.ai !== 'none').length;
  return tNow('chat.room.headSub', { n: roster?.lite ? roster.total : active.length, bots, desc: room.description || '' });
}

// 처음 여는 방을 받는 동안의 자리표시: 빈 화면 대신 머리글(방 이름)과 글 자리, 입력칸 자리를 한 번 보입니다.
// fail: 열지 못한 까닭(lib/failure.js failure). 머리글만 두고 글 자리 가운데에 [다시 시도]를 보여요(뼈대·입력칸 자리는 감춰 기다림과 실패를 함께 말하지 않게).
//   끊겨 있으면 단추 없이 '연결되면 보여 드려요'(끊김은 앱 맨 위 안내 띠가 알려요).
// room: 방 목록 줄(이름표의 "채널"/"다이렉트 메시지", core/roomTerms.mjs). 모르면 종류 없는 말.
export function RoomSkeleton({ roomId, title, room = null, fail = null, onRetry }) {
  const { t } = useT();
  useLayoutEffect(() => { perfShown(roomId, 'skeleton'); }, [roomId]);
  // 처음 불러오는 동안 뼈대와 함께 통합 검색창 아래 막대가 흘러요(lib/busyBar.js). 열지 못해 안내가 뜬 동안은 올리지 않아요.
  useBusyHold(!fail);
  const skeletonPlace = roomPlace(room, title, '을/를', t); // hangul-ok: josa arg of the core helper
  return (
    <main className="main room-skel" aria-busy={!fail} aria-label={fail ? String(title || '').trim() || undefined : t('chat.room.opening', { place: skeletonPlace, title: String(title || '').trim(), kind: roomKind(room) })}>
      {/* 불러온 뒤의 머리 줄과 같은 틀(얼굴 타일 30 · 제목/부제 · 도구 묶음 자리): 불러와도 제목·얼굴이 움직이지 않게 */}
      <header className="room-header drag">
        <div className="room-heading no-drag">
          {(!fail || title) && <span className="room-head-face"><RoomTile id={roomId} title={title || ' '} size={30} /></span>}{/* 이름도 모른 채 열지 못했으면 "?" 얼굴을 두지 않아요(별도 창을 켤 때) */}
          <span className="room-ttl"><h1>{title}</h1>{!fail && <span className="room-sub" aria-hidden="true">&nbsp;</span>}</span>{/* 열지 못했으면 둘째 줄이 올 일이 없으니 이름을 그림의 가운데에 */}
        </div>
        {!fail && <div className="room-tools no-drag" aria-hidden="true"><div className="room-tool-group skel-tools"><i /><i /><i /></div></div>}
      </header>
      {fail ? <LoadFail error={fail} why={failWhy(t, fail)} onRetry={onRetry} /> : <>
      <div className="thread">
        <MessageSkeleton className="thread-inner" />
      </div>
      <div className="dock"><div className="status-line" aria-hidden="true" /><div className="skel-composer" aria-hidden="true" /></div>
      </>}
    </main>
  );
}

function followNewMessage(el, node) {
  const from = el.scrollTop;
  el.scrollTop = el.scrollHeight;
  if (node?.hasAttribute('data-reply-depth')) node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  slideUp(el, el.scrollTop - from); // 위 글이 한 프레임에 밀려 올라가지 않게(폰과 같게)
}

// 멘션 명단 받기(Mac): 핵심 구성원만 받은 방의 구성원 모두(lib/useRoomMembers.js)
const rosterGet = (path) => window.room.api('GET', path);
// 채널 봇 상태를 읽는 길(Mac): 방 서버 요청과 서버 알림(lib/useRoomBot.js)
const roomBotWays = { api: (...a) => window.room.api(...a), listen: (fn) => window.room.onEvent?.(fn) };

/** 글이 하나도 없는 대화의 안내. 초점이 없는 칸(ChatPreview)도 이것을 그려 칸을 오갈 때 글자가 움직이지 않아요. */
export function EmptyRoom({ snap, info = null, onInvite }) {
  const { t } = useT();
  const { room, me } = snap;
  if (me && hiddenHistory(snap, info)) return <EmptyState title={t('chat.room.olderGone')} />;
  // 빈 채널: [사람 초대](채널만) 하나. 첫 메시지는 바로 아래 입력칸에 쓰면 돼서 따로 단추를 두지 않아요(P2). 보관한 방·들어가지 않은 방은 안내만
  return (
    <EmptyState icon={<Icon.Chat size={22} />} title={emptyRoomText({ me }).title}
      action={me && !room.archived && !room.dm && (
        <div className="empty-actions">
          <button type="button" className="btn" onClick={onInvite}><Icon.PersonAdd size={14} />{t('chat.room.invite')}</button>
        </div>
      )}>{me && !room.archived ? t('chat.room.emptyHint') : null}</EmptyState>
  );
}

/** "안 읽은 메시지 N개 · [요약]" 띠. 분할 화면의 포커스 없는 칸(ChatPreview)도 같은 띠를 그려요. */
export function MissedStrip({ count, onSummarize, onDismiss }) {
  const { t } = useT();
  return (
    <div className="missed-strip" role="status">
      <Icon.Lock size={14} /><span className="grow">{t('chat.room.unreadN', { n: count })}</span>
      <BusyButton className="btn sm primary" onClick={() => quiet(onSummarize())}>{t('chat.room.summarize')}</BusyButton>
      <IconButton label={t('chat.room.summaryClose')} title={t('common.close')} onClick={onDismiss}><Icon.Close size={14} /></IconButton>
    </div>
  );
}

export default function Room({ onStaleRetry = null, onConfirmIdentity = null, onDm, topStrip = null, views, spaceName, onSpaceOpen = null, onGuideOpen, guideRetry, onGuideRetry, onGuideRetryDismiss, hasReview = false, flowLine, flowOpen, onFlowToggle, onFlowOpen, onFlowCta, missed, onSummarize, onDismissMissed, onTicket, onAskAi, snap, user, info, local, online = null, connected, draftKey, progress, typingStore, marker, focus, aiOn, infoOn, aiDot, pendingQuestions, failedQuestions = null, onReinvestigate, onCancelQuestion = null, loadingOlder, linkPreview, bookmarkRefs = [], rewriteEnabled = false, onBookmark, reminderRefs = [], onRemind, onSearch, onPanel, onOpen, onRoomAction, onStage, onPost, onEdit, onDelete, onDecide, onRedraft, onThread, onReact, onPin, onFocusMessage, onFocusDone, onOpenSource, onLoadOlder, onLoadNewer, onLatest, bottomRef, onReachBottom, onToast, prefScope, pending = EMPTY, onRetry, onDiscard, onNeedAi, consultOpinions = null, consults = null, onReloadRoom, renderBotChip = null, onOpenSvc = null, turnGames = null, turnGamesAt = 0 }) {
  const { t } = useT();
  const { room, messages, me } = snap;
  // 구성원이 많은 방(members=lite)은 핵심 구성원 + 멘션 명단(입력칸 초점·@ 에 받음)을 합친 값이에요
  const roster = useRoomMembers(snap, rosterGet, user.id);
  const members = roster.members;
  const pinned = useMemo(() => new Set((snap.pins || []).map((p) => p.messageId)), [snap.pins]);
  // 공지(고정된 글): 보일 글 목록과 접어 둔 기록(방마다 localStorage). 접은 뒤에 새로 고정된 글이 있을 때만 다시 보입니다(최근 공지를 내리기만 해서는 펼치지 않음, lib/notice.js).
  const notices = useMemo(() => noticeList(snap.pins), [snap.pins]);
  // 입력칸 위 안내 줄: 접은 권유 안내 기록(방마다). 저장하지 못해도 이번 화면에서는 접힙니다.
  const [hidden, setHidden] = useState([]);
  const dismissed = useMemo(() => [...loadDismissed(prefScope), ...hidden], [prefScope, hidden]);
  useEffect(() => { setHidden([]); }, [prefScope]);
  const hideBanner = (kind) => { dismissBanner(prefScope, kind); setHidden((h) => [...h, kind]); };
  // 열쇠를 기다리는 방: 누가 건네줄 수 있는지 메인 프로세스에 물어 안내에 씁니다(열쇠를 가진 다른 구성원의 이름만 옴).
  // review 면 그 구성원이 화면에서 확인해야 받습니다(초대받은 증거가 없는 처음 보는 사람).
  // 열쇠가 있는 방에서는 내가 만든 대화를 아직 못 여는 구성원이 있는지만 봅니다(본인 확인을 하지 않은 사람에게만 옴. 잠깐이면 알리지 않음).
  const [keyWait, setKeyWait] = useState(null); // { scope, making, review, names, later, unopenedAt, restore, byMail }
  const [keyTick, setKeyTick] = useState(0);
  useEffect(() => window.room.onKeysChanged?.(() => setKeyTick((n) => n + 1)), []);
  const keyLocked = snap.keyState === 'waiting';
  useEffect(() => { setKeyWait(null); }, [room.id, keyLocked]);
  useEffect(() => {
    let alive = true;
    window.room.keyWaiting?.(room.id).then((w) => {
      if (!alive) return;
      const left = keyLocked ? 0 : unopenedIn(w);
      if (left > 0) timers.later(() => { if (alive) setKeyWait(w); }, left);
      else setKeyWait(left < 0 ? null : w);
    }).catch(() => {});
    return () => { alive = false; };
  }, [room.id, keyLocked, members.length, keyTick]);
  // 보관 해제 단추: 방 목록 줄(공간이 바뀌면 다시 읽음)의 canArchive, 없으면 스냅숏 값, 예전 서버면 만든 사람·서버 관리자
  const owner = canArchiveRoom({ createdBy: room.createdBy, canArchive: info?.canArchive ?? snap.canArchive }, user);
  const thread = useRef(null);
  const stick = useRef(true);
  // 예전 범위(뒤에 글이 더 있음)의 맨 아래는 "맨 아래"가 아닙니다. 그곳에서 맨 아래 지키기를 켜면 뒤쪽 글을 이어 불러올 때마다
  // 새로 붙은 쪽의 끝으로 끌려가 다시 불러오기가 꼬리를 물고, 그 사이 글을 건너뜁니다. 예전 범위에서는 켜지 않습니다.
  const hasNewerRef = useRef(snap.hasNewer);
  const cutRef = useRef(false); // 아래쪽 글을 아직 다 붙이지 않음(나눠 그리는 중, 아래 useItemFill): 예전 범위와 같은 까닭으로 맨 아래로 치지 않아요
  const fillRef = useRef(null);
  hasNewerRef.current = snap.hasNewer;
  // '최신 메시지로'를 눌렀거나 예전 범위에서 글을 보냄: 최신 범위가 오면 맨 아래로 갑니다(lastId 효과).
  // 맨 아래 지키기와 따로 둡니다. 최신을 받지 못하면(끊김) 예전 범위에 남는데, 그때 맨 아래 지키기가 켜져 있으면 위의 연쇄가 일어납니다.
  const toLatest = useRef(false);
  // 맨 아래를 보고 있는지는 App 도 알아야 합니다(맨 아래까지 봤을 때만 읽음으로 처리).
  const setStick = (on) => {
    const v = on && !hasNewerRef.current && !cutRef.current;
    const reached = v && !stick.current;
    stick.current = v;
    if (bottomRef) bottomRef.current = v;
    if (reached) onReachBottom?.();
  };
  // 굴리지 않아도 끝이 다 보이게 됨(창이 커짐, 여러 줄 입력이 비워짐, 글이 줄거나 지워짐): 굴려서 끝에 닿은 것과 같아요(폰과 같음). 자리는 옮기지 않아요.
  const seeEnd = useRef(null);
  seeEnd.current = () => {
    if (stick.current || seekHold.current || prepend.current || !endInView(thread.current)) return;
    setStick(true);
    if (!stick.current) return; // 예전 범위이거나 아직 다 그리지 않음
    setNewBelow(false);
    setAway(false);
    rememberSoon();
  };
  const prepend = useRef(null);
  const lastTop = useRef(0); // 지난 스크롤 위치(위로 올렸는지 가리는 데 씀)
  // 찾기·알림에서 고른 글로 옮기는 중(그 글 앞뒤를 불러오는 동안 포함)이면 그 글 번호. 그동안은 맨 아래 지키기와 위·아래 이어 불러오기를 멈춥니다.
  // 앞뒤를 받아 오면 글이 줄어 스크롤이 맨 아래로 밀리는데, 그때 뒤쪽 글을 이어 불러오면 앞쪽이 잘려 고른 글이 사라집니다(1,000건 넘는 채널).
  const seekHold = useRef(null);
  const pin = useRef(null); // { id, until }: 고른 글에 도착한 뒤 잠시 그 글을 가운데에 붙잡아 둠
  const appended = useRef(false);
  const newerBusy = useRef(false);
  const [scrolled, setScrolled] = useState(false);
  const [flashId, setFlashId] = useState(null);
  const [openRuns, setOpenRuns] = useState([]); // 펼쳐 둔 설정 묶음(첫 줄 id)
  const [newBelow, setNewBelow] = useState(false);
  const [away, setAway] = useState(false); // 맨 아래에서 조금이라도 올라와 있음: 둥근 '맨 아래로' 단추(에이전트 화면과 같은 기준, lib/toBottom.js)
  const canPost = !!me && !room.archived && !room.dmUnavailable;
  // ↑ 로 고칠 내 마지막 글(번호표가 바뀔 때마다 그 글이 고치기로 열림)
  const [editReq, setEditReq] = useState(null);
  const upEditWait = useRef(0); // 예전 메시지를 보다가 ↑ 를 누름: 최신 메시지가 오면 이어서 엶
  const upEdit = () => {
    // 예전 메시지를 보는 중이면 불러온 범위의 옛 글이 아니라 최근 글을 고치려는 것이므로, 최신 메시지로 옮긴 뒤 이어서 엽니다.
    if (snap.hasNewer) { upEditWait.current = Date.now(); toBottom(); return true; }
    const t = upEditTarget(messages, user.id, roomNow()); // 보낸 지 5분 안의 글만(서버 시각 기준)
    if (!t) return false;
    setEditReq({ id: t.id, nonce: Date.now() });
    return true;
  };
  useEffect(() => { if (!snap.hasNewer && Date.now() - upEditWait.current < 10_000) { upEditWait.current = 0; upEdit(); } }, [snap.hasNewer]);

  // 글 고르기(고르기 모드): { ids, anchor, notice }. 방을 옮기면 이 화면이 새로 그려져 끝납니다. Esc 로도 끝납니다.
  const [pick, setPick] = useState(null);
  // ⌘R·안내 띠의 [다시 시도]가 이 대화를 제자리에서 다시 읽는 자리예요(굴려서 읽는 동작은 없음: 새 글은 저절로 와요). 예전 범위를 보는 중이면 맨 아래는 '다음 글 불러오기'라 끕니다.
  const pull = usePullRefresh(async () => { await onReloadRoom(); }, { scrollRef: thread, edge: 'bottom', staleMs: 0, disabled: !onReloadRoom || !!snap.hasNewer || !!pick });
  const [quoteReq, setQuoteReq] = useState(null); // 입력칸에 넘길 고른 글 { quotes, nonce } (사람에게 질문)
  const [replyTo, setReplyTo] = useState(null); // 본문 답장 대상. 방별 Composer 초안과 함께 보존합니다.
  const [botAsk, setBotAsk] = useState(null); // [봇에게 묻기]: 그 메시지를 인용 답장으로 걸고 입력칸 앞에 @내 봇 을 넣으라는 요청 { nonce, reply }
  // (옛 "작업 맡기기" 대화 상자의 "작업 공간이 참고할 메시지" 고르기는 3b단계에 없앴어요. 고른 글은 아래 고르기 줄로 묻거나 질문해요.)
  useEscape(() => endPick(), !!pick);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  // 고르기 모드를 시작하면 "선택" 단추가 사라지므로 방금 고른 메시지(role=checkbox)로 포커스를 옮깁니다.
  function focusPicked(id) {
    requestAnimationFrame(() => thread.current?.querySelector(`[data-mid="${id}"][role="checkbox"]`)?.focus({ preventScroll: true }));
  }
  // 고르기 모드를 끝내면 고르기 줄·메시지의 체크 상자가 사라집니다. 포커스가 갈 곳을 잃었으면(다른 창이 가져가지 않았으면)
  // 키보드로 쓰는 중이고 to 가 'message' 면 고르기를 시작한 메시지의 ⋯ 단추(선택은 ⋯ 목록 안, 화면 안에 있을 때)로, 아니면 입력칸으로 옮깁니다.
  function endPick(to = 'message') {
    const anchor = pickRef.current?.anchor;
    setPick(null);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      // 체크 상자였던 메시지(이제 포커스를 받을 수 없는 칸)에 남은 포커스도 잃은 것으로 봅니다.
      const a = document.activeElement;
      if (a && a !== document.body && a.isConnected && (a.tabIndex >= 0 || a.closest('[role="dialog"]'))) return;
      const el = thread.current;
      if (!el) return;
      let back = to === 'message' && anchor != null && document.documentElement.dataset.input === 'key' ? el.querySelector(`[data-mid="${anchor}"] .msg-actions [data-act="more"]`) : null;
      const box = el.getBoundingClientRect(), at = back?.closest('[data-mid]')?.getBoundingClientRect();
      if (at && (at.bottom < box.top || at.top > box.bottom)) back = null;
      (back || el.closest('.main')?.querySelector('.dock .composer-input'))?.focus({ preventScroll: true });
    }));
  }

  // 보내는 중인 내 글(lib/outbox.js)은 최신 쪽을 보고 있을 때 맨 끝에 이어 그립니다. 진짜 글이 되면 같은 key(cid)로 같은 자리에서 바뀝니다.
  const shownPending = snap.hasNewer ? EMPTY : pending;
  // 예전 범위를 보는 중이면 보내는 중·실패한 내 글을 예전 글 뒤에 이어 그리지 않고, 구분 줄 아래에 따로 둡니다.
  // 최신 범위를 받지 못하면(연결 끊김) 이 글이 어디에도 보이지 않아 보냈는지, 다시 보내야 하는지 알 수 없었습니다.
  const heldPending = snap.hasNewer ? pending : EMPTY;
  const items = useMemo(() => {
    const list = buildItems(shownPending.length ? [...messages, ...shownPending] : messages, marker, { nestReplies: false }); // 방 본문은 시간순, 답장은 말풍선 안 머리로 표시
    return heldPending.length ? [...list, { type: 'held', key: 'held' }, ...heldPending.map((m) => ({ type: 'msg', key: `held-${m.cid}`, m, grouped: false, stamp: true }))] : list;
  }, [messages, marker, shownPending, heldPending]);
  // 긴 방은 첫 그림에 화면을 채울 만큼(보던 글·새 메시지 줄 포함)만 그리고, 나머지는 장면마다 나눠 붙여요(lib/roomItems.js firstFill, lib/useItemFill.js).
  // 위로 불러온 옛 글과 아래로 이어 읽은 뒤쪽 글(120건)도 같은 방법으로 붙여요: 받은 그림에는 아무것도 붙이지 않고(n: 0, m: 0) 다음 장면부터.
  // 다 붙일 때까지 위·아래 이어 불러오기는 쉬어요.
  const { fill: older, setFill: setOlder, from, to, settle, held, toEnd } = useItemFill(items, thread, () => firstFill(items, { view: views?.view(room.id), focusId: focus?.messageId ?? null }));
  const [seenFirst, setSeenFirst] = useState(messages[0]?.id);
  if (messages[0]?.id !== seenFirst) {
    setSeenFirst(messages[0]?.id);
    // 채우는 사이 최신 쪽을 새로 받아 맨 앞이 바뀌어도, 기준 글이 남아 있으면 이어서 채워요(한 번에 모두 그리지 않게).
    setOlder(prepend.current && seenFirst != null && !older ? { top: seenFirst, n: 0 } : older && messages.some((m) => m.id === older.top) ? older : null);
  }
  const topLocked = useMemo(() => startsLocked(messages), [messages]); // 첫 줄이 열리지 않은 글이면 옛 글을 저절로 이어 불러오지 않아요(줄이 늘지 않아 끝없이 불러옴). [이전 메시지 보기]는 그대로예요
  const endId = messages[messages.length - 1]?.id;
  const [seenEnd, setSeenEnd] = useState(endId);
  if (endId !== seenEnd) {
    setSeenEnd(endId);
    if (appended.current && !toLatest.current && !older && messages.some((m) => m.id === seenEnd)) setOlder({ top: messages[0].id, n: Infinity, last: seenEnd, m: 0 });
  }
  const cut = to < items.length; // 아래쪽을 아직 다 붙이지 않음: 지금 끝은 '맨 아래'가 아니에요
  cutRef.current = cut;
  fillRef.current = older;
  // 아직 붙이지 않은 글로 가야 하면 남은 글을 바로 모두 그려요. 채우던 중이었으면 true
  const fillAll = () => { if (!fillRef.current) return false; fillRef.current = null; setOlder(null); return true; };
  const wasCut = useRef(false);
  useEffect(() => {
    const el = thread.current;
    if (wasCut.current && !cut && el) {
      setAway(awayFromBottom(el));
      if (!seekHold.current && el.scrollHeight - el.scrollTop - el.clientHeight < 80) setStick(true);
    }
    wasCut.current = cut;
  }, [cut]);
  const drawn = from > 0 || cut ? items.slice(from, to) : items;
  const runs = settingRuns(drawn.map((it) => (it.type === 'msg' ? it.m : null))); // 이어서 바꾼 채널 설정은 한 줄로(DM-131)
  const blocked = useMemo(() => blockedRuns(drawn, { of: (it) => it.m }), [items, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const partialIds = older?.first ? new Set(drawn.filter(it => it.type === 'msg').map(it => it.m.id)) : null;
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const seeking = !!focus?.messageId && !!focus.loaded && !focus.settled && !byId.has(focus.messageId); // 고른 글의 앞뒤를 불러오는 중(App 이 loaded 를, 찾으면 settled 를 표시)
  const pickedSet = useMemo(() => new Set(pick?.ids || []), [pick]);
  const quotes = useMemo(() => (pick ? pickedQuotes(pick.ids, byId) : []), [pick, byId]);
  // 고르는 사이 글이 지워지거나 풀 수 없게 되면 고른 목록에서 빼고 알립니다(상한도 남은 글로 셈).
  useEffect(() => {
    if (!pick) return;
    const next = prunePick(pick, byId);
    if (next !== pick) setPick(next);
  }, [byId]); // eslint-disable-line react-hooks/exhaustive-deps
  // 이 방에 같은 이름이 둘 이상이면 글쓴이 옆에 메일 앞부분을 함께 보여 줍니다.
  const dupNames = useMemo(() => dupNameSet(members), [members]);
  // 내 줄에는 이 Mac 의 값(바로 쓰기를 켠 기준 번호)도 봅니다: 켜기 전에 온 질문은 스스로 조사하지 않으므로 [내 AI로 조사]를 그대로 보입니다.
  const autoFrom = local?.roomId === snap.room.id && local.autoAnswerOn ? local.autoAnswerFrom || 0 : 0;
  const queued = local?.roomId === snap.room.id ? (local.queuedQuestions || []).join() : '';
  const queuedQuestions = useMemo(() => new Set(queued ? queued.split(',').map(Number) : []), [queued]);
  const qstates = useMemo(() => questionStates(messages, members, progress, !snap.hasNewer, { userId: user.id, autoFrom, pendingQuestions, failedQuestions, queuedQuestions }), [messages, members, progress, snap.hasNewer, user.id, autoFrom, pendingQuestions, failedQuestions, queuedQuestions]);
  const firstId = messages[0]?.id;
  const lastId = messages[messages.length - 1]?.id;

  // 방을 열면 새 메시지 줄(없으면 맨 아래)로 갑니다. 이미 본 방이면 보던 자리로 돌아갑니다(lib/roomCache.js scrollPlan):
  // 맨 아래에 있었으면 맨 아래(떠난 뒤 새 글이 왔으면 새 메시지 줄), 위로 올려 읽던 중이면 보던 글이 같은 높이에 오게.
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    setNewBelow(false);
    const view = views?.view(room.id) || null;
    const line = el.querySelector('.new-line');
    const anchor = view?.anchorId != null ? el.querySelector(`[data-mid="${view.anchorId}"]`) : null;
    const plan = scrollPlan(view, { marker, hasLine: !!line, hasAnchor: !!anchor });
    settle(plan === 'anchor' ? { anchorId: view.anchorId, anchorOff: view.anchorOff || 0 } : plan);
    setStick(plan === 'bottom' || el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    if (plan === 'anchor' && marker != null && marker > (view.lastId || 0)) setNewBelow(true);
    remember();
    perfShown(room.id, view ? 'cache' : 'load');
  }, [room.id]);

  // 보던 자리를 방마다 적어 둡니다(다른 방에 다녀오면 이 자리로). 보이는 첫 글과 그 글이 화면 위에서 떨어진 거리를 둡니다.
  const remembering = useRef(0);
  const lastRef = useRef(lastId);
  lastRef.current = lastId;
  function remember() {
    const el = thread.current;
    if (!el || !views || held()) return; // 여는 자리로 맞추는 중: 덜 그린 끝에서 잘린 자리를 적으면 열 때마다 위로 밀려요. 다 붙이면 적어요
    views.setView(room.id, {
      stick: stick.current,
      ...viewportAnchor(el),
      lastId: lastRef.current || 0,
    });
  }
  function rememberSoon() {
    if (remembering.current) return;
    remembering.current = requestAnimationFrame(() => { remembering.current = 0; remember(); });
  }
  useEffect(() => () => cancelAnimationFrame(remembering.current), []);
  useLayoutEffect(() => { if (!older) remember(); }, [!older]);

  // 불러온 쪽의 글이 모두 이 Mac 에 없는 글이면 화면이 늘지 않아 스크롤이 일어나지 않습니다.
  // 맨 위 가까이에 있고 더 불러올 것이 있으면 이어서 불러옵니다(보이는 글이 화면을 채우거나 처음 글에 닿을 때까지).
  useEffect(() => {
    const el = thread.current;
    if (el && connected !== false && snap.hasMore && !loadingOlder && !older && !prepend.current && !seekHold.current && el.scrollTop < 120 && messages.length > 0 && !topLocked) loadOlder();
  }, [firstId, loadingOlder, snap.hasMore, room.id, connected, !older]);

  // 이전 메시지를 불러오면 보던 자리를 지킵니다.
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && prepend.current) {
      const saved = prepend.current;
      const anchor = saved.anchorId != null && el.querySelector(`[data-mid="${saved.anchorId}"]`);
      if (anchor) el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.anchorOff;
      else el.scrollTop = el.scrollHeight - saved.height + saved.top;
      prepend.current = null;
    }
  }, [firstId]);

  // 새 메시지가 오면 맨 아래를 보고 있을 때만 따라 내려갑니다.
  const seen = useRef({ room: room.id, last: lastId });
  useLayoutEffect(() => {
    const el = thread.current;
    const prev = seen.current;
    seen.current = { room: room.id, last: lastId };
    if (!el || prev.room !== room.id || prev.last === lastId) return;
    // 최신 쪽으로 가는 중이었고 최신 범위가 왔으면, 그 사이 이어 불러오던 것이 있었어도 맨 아래로 갑니다.
    const arriving = toLatest.current && !snap.hasNewer;
    // 뒤쪽 쪽을 이어 읽은 것(아래로 내려가다 불러온 글)은 새 글 알림으로 치지 않습니다.
    if (appended.current) { appended.current = false; if (!arriving) return; }
    // 찾기·알림에서 고른 예전 글을 불러와 보는 범위가 뒤로 물러난 것(마지막 글 번호가 작아짐)도 새 글이 아닙니다.
    // 여기서 맨 아래로 내려가면 그 글로 옮기는 중인 화면을 끌어내립니다.
    if (typeof lastId === 'number' && typeof prev.last === 'number' && lastId < prev.last) return;
    if (stick.current || arriving) {
      if (cutRef.current) toEnd();
      else followNewMessage(el, el.querySelector(`[data-mid="${lastId}"]`));
      if (!snap.hasNewer) toLatest.current = false;
      setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    } else setNewBelow(true);
    rememberSoon();
  }, [lastId, room.id]);

  useLayoutEffect(() => {
    const el = thread.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [aiOn, infoOn]); // 입력 중·에이전트 진행은 목록 밖 상태 줄(StatusLine)이라 목록 높이를 바꾸지 않아 여기서 따라 내리지 않아요.

  // 내가 방금 보낸 글이 보내는 중으로 붙으면 맨 아래로 갑니다(위로 올려 읽던 중이어도, 보낸 글이 보이게).
  const pendingCount = shownPending.length;
  const pendingSeen = useRef(pendingCount);
  useLayoutEffect(() => {
    const el = thread.current;
    const grew = pendingCount > pendingSeen.current;
    pendingSeen.current = pendingCount;
    if (!el || !grew) return;
    const cid = shownPending.at(-1)?.cid;
    if (cutRef.current) toEnd(); // 아래쪽을 덜 그린 동안 보낸 글은 아직 화면에 없어요: 끝쪽부터 그려 바로 보여요
    else followNewMessage(el, cid ? el.querySelector(`[data-cid="${CSS.escape(cid)}"]`) : null);
    setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    setNewBelow(false);
  }, [pendingCount]);

  // 예전 범위에서 보낸 내 글(구분 줄 아래)이 생기면 그 글이 보이게 옮깁니다. 최신 범위가 오면 그때 맨 아래로 갑니다(toLatest).
  const heldCount = heldPending.length;
  const heldSeen = useRef(heldCount);
  useLayoutEffect(() => {
    const el = thread.current;
    const grew = heldCount > heldSeen.current;
    heldSeen.current = heldCount;
    if (!el || !grew) return;
    if (cutRef.current) return void toEnd();
    el.querySelector(`[data-cid="${CSS.escape(heldPending.at(-1).cid)}"]`)?.scrollIntoView({ block: 'end', behavior: 'instant' });
  }, [heldCount]);

  // 링크 카드·이미지가 늦게 그려져 높이가 늘어도, 입력칸이 커져 보이는 곳이 줄어도, 맨 아래를 보고 있었으면 맨 아래를 지킵니다.
  useEffect(() => {
    const el = thread.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      // 고른 글에 막 도착했으면, 그 위의 그림·링크 카드가 늦게 그려져 늘어나도 그 글을 가운데에 붙잡아 둡니다.
      const p = pin.current;
      if (p && performance.now() < p.until) { el.querySelector(`[data-mid="${p.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'instant' }); rememberSoon(); return; }
      if (stick.current && !prepend.current && !seekHold.current) el.scrollTop = el.scrollHeight;
      else seeEnd.current();
    });
    ro.observe(el.querySelector('.thread-inner'));
    ro.observe(el);
    // 사람이 직접 스크롤하면 붙잡기와 이어 불러오기 멈춤을 바로 풉니다.
    const letGo = () => { pin.current = null; seekHold.current = null; toLatest.current = false; };
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    for (const type of events) el.addEventListener(type, letGo, { passive: true });
    return () => { ro.disconnect(); for (const type of events) el.removeEventListener(type, letGo); };
  }, [room.id]);

  const timers = useTimers(); // 방 화면이 사라지면 함께 지워지는 타이머(다시 찾기·반짝임 끄기)
  // instant: 방금 불러온 글로 옮길 때. 바뀐 내용 위를 굴러가 봐야 의미가 없고, 굴러가는 사이 위쪽 그림이 그려지면 그만큼 빗나갑니다.
  function jump(id, again = true, { instant = false, moveFocus = false } = {}) {
    const row = shownMessageId(blockedRef.current, id); // 이어진 차단한 글이면 그것을 모은 줄로
    const el = thread.current?.querySelector(`[data-mid="${row}"]`);
    // 내 화면에서 숨긴 판정 카드면 숨김을 풀고(나눠 그리는 중이라 아직 없는 글이면 남은 글을 모두 그리고), 다시 그려진 뒤에 한 번 더 찾습니다.
    if (!el) { if (again && (revealDecision(room.id, id) || (latest.current.byId?.has(id) && fillAll()))) timers.later(() => jump(id, false, { instant, moveFocus }), 60); return false; }
    // 고른 글로 옮기는 것이므로 "맨 아래 지키기"를 풉니다. 풀지 않으면 그림·링크 카드가 늦게 그려질 때 다시 맨 아래로 끌려 내려갑니다.
    setStick(false);
    // 화면 두 장 넘게 떨어진 글은 굴러가지 않고 바로 옮깁니다(수천 px 을 굴러가면 느리고 어지러움). 가까운 글만 부드럽게.
    const box = thread.current.getBoundingClientRect();
    const at = el.getBoundingClientRect();
    const far = Math.abs(at.top - box.top) > box.height * 2;
    const inView = at.top >= box.top && at.bottom <= box.bottom;
    const smooth = !instant && !fillRef.current && !far && !inView && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'instant' });
    if (moveFocus) el.querySelector('.msg-actions [data-act="more"]')?.focus({ preventScroll: true });
    // 도착한 뒤 잠시(PIN_MS) 그 글을 가운데에 붙잡아 둡니다(위 ResizeObserver). 직접 스크롤하면 바로 풉니다.
    if (!inView) pin.current = { id: row, until: performance.now() + (smooth ? 700 : 0) + PIN_MS };
    // 강조는 스크롤이 멈춘 뒤에 시작합니다(굴러가는 동안 흐려지면 도착했을 때 알아보기 어려움). 같은 글을 다시 골라도 처음부터 다시.
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      remember(); // 도착한 자리를 바로 적어 둡니다(붙잡는 동안 다른 방에 다녀와도 이 글로 돌아오게).
      setFlashId(null);
      requestAnimationFrame(() => setFlashId(row));
      timers.later(() => setFlashId((cur) => (cur === row ? null : cur)), FOUND_MS + 50);
    };
    if (smooth) { thread.current.addEventListener('scrollend', start, { once: true }); timers.later(start, 700); } else start();
    // 붙잡기가 끝나면 이어 불러오기를 다시 켜고 지금 자리를 적어 둡니다.
    if (seekHold.current === id) timers.later(() => { if (seekHold.current === id) { seekHold.current = null; remember(); } }, (smooth ? 700 : 0) + PIN_MS);
    timers.later(() => seeEnd.current(), (smooth ? 700 : 0) + PIN_MS); // 옮겨 온 자리에서 끝이 보이면(마지막 글을 알림으로 엶) 굴리지 않아도 맨 아래예요
    return true;
  }

  // 고른 글로 옮기기 시작: 아직 불러오지 않은 글이면 앞뒤를 받아 올 때까지 지금 자리를 지킵니다(맨 아래로 끌려가거나 뒤쪽을 이어 불러오지 않게).
  const seekLoaded = useRef(false); // 고를 때 이미 불러와 있던 글인지(그때만 부드럽게 굴러감)
  useLayoutEffect(() => {
    seekHold.current = focus?.messageId ?? null;
    seekLoaded.current = !!focus?.messageId && byId.has(focus.messageId);
    pin.current = null;
    if (focus?.messageId) setStick(false);
  }, [focus?.nonce, focus?.messageId]);
  // 그 글이 화면에 들어오면 그리기 전에 바로 옮깁니다(그린 뒤에 옮기면 그사이 스크롤 신호로 이어 불러오기가 먼저 돕니다).
  // 아직 그려지지 않은 글(긴 방의 첫 그림 등)이면 다음 프레임에 한 번 더 찾습니다.
  // 한 번 옮긴 요청(nonce)은 다시 옮기지 않고 App 에 끝났다고 알립니다. 남겨 두면 그 글이 범위에서 빠졌다가
  // 위·아래로 읽던 중 다시 불러와질 때 그 글로 끌려가거나, App 이 그 글 앞뒤를 다시 불러옵니다.
  const jumpedFor = useRef(null);
  useLayoutEffect(() => {
    if (!focus?.messageId || !byId.has(focus.messageId) || jumpedFor.current === focus.nonce) return;
    const want = focus.messageId, nonce = focus.nonce, instant = !seekLoaded.current;
    const options = { instant, moveFocus: focus.moveFocus };
    const done = () => { jumpedFor.current = nonce; onFocusDone?.(nonce); };
    if (!thread.current?.querySelector(`[data-mid="${shownMessageId(blocked, want)}"]`)) fillAll(); // 그리기 전에 이어서 모두 그려져, 다음 프레임에 찾아요
    if (jump(want, true, options)) return void done();
    requestAnimationFrame(() => {
      if (jumpedFor.current === nonce) return;
      if (!jump(want, true, options) && seekHold.current === want) seekHold.current = null;
      done();
    });
  }, [focus?.nonce, room.id, !!focus?.messageId && byId.has(focus.messageId)]);

  function onScroll(e) {
    const el = e.currentTarget;
    // 맨 아래 지키기는 사람이 위로 올렸을 때만 풉니다. 맨 아래로 맞춘 직후 그림·링크 카드가 늦게 그려져 아래가 늘어나면
    // 그 스크롤 신호가 "아래에서 멀어짐"으로 보이는데, 그때 풀면 늘어난 만큼 따라 내려가지 못해 마지막 글에 닿지 않습니다.
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    const movedUp = el.scrollTop < lastTop.current - 2;
    lastTop.current = el.scrollTop;
    setScrolled(el.scrollTop > 6);
    setAway(cutRef.current || awayFromBottom(el));
    // 고른 글로 옮기는 중에는 밀려난 스크롤로 맨 아래 지키기를 켜거나 위·아래를 이어 불러오지 않습니다(seekHold).
    if (seekHold.current) return;
    setStick(near || (stick.current && !movedUp));
    rememberSoon();
    if (stick.current) setNewBelow(false);
    // 연결이 끊긴 동안에는 위·아래를 이어 불러오지 않습니다(실패 알림만 뜸). 다시 연결된 뒤 스크롤하면 이어 불러옵니다.
    if (connected === false) return;
    if (el.scrollTop < 120 && snap.hasMore && !loadingOlder && !older && !prepend.current && !topLocked) {
      loadOlder();
    }
    // 옛 글을 보다가 아래 끝에 닿으면 그 뒤쪽 글을 이어서 불러옵니다.
    if (snap.hasNewer && !cutRef.current && !loadingOlder && !newerBusy.current && el.scrollHeight - el.scrollTop - el.clientHeight < 200) {
      // 불러오는 동안에는 다시 부르지 않습니다. 불러온 것이 없을 때만 표시를 지워, 다음 새 글 알림을 막지 않습니다.
      newerBusy.current = true;
      appended.current = true;
      Promise.resolve(onLoadNewer()).then((ok) => { newerBusy.current = false; if (!ok) appended.current = false; });
    }
  }

  // 이전 글 불러오기: 보던 자리를 적어 두고, 불러온 것이 없으면 적어 둔 것을 지워 다음 스크롤에서 다시 불러올 수 있게 합니다.
  function loadOlder() {
    const el = thread.current;
    prepend.current = { height: el.scrollHeight, top: el.scrollTop, ...viewportAnchor(el) };
    Promise.resolve(onLoadOlder()).then((ok) => { if (!ok) prepend.current = null; });
  }

  // 예전 범위를 보다가 보내면 App 이 최신 범위를 불러옵니다(enqueue·질문은 goLatest). 그 범위가 오면 맨 아래의 내 글로 갑니다.
  // 보내는 중인 글은 예전 범위에 그리지 않으므로(shownPending) "내 글이 붙으면 맨 아래로"가 돌지 않아 따로 표시해 둡니다.
  function send(...args) {
    if (snap.hasNewer) { toLatest.current = true; setNewBelow(false); }
    return onPost(...args);
  }

  function toBottom() {
    if (snap.hasNewer) {
      toLatest.current = true; // 최신 쪽을 불러온 뒤 맨 아래로 갑니다(lastId 효과).
      setNewBelow(false);
      return void quiet(onLatest());
    }
    const el = thread.current;
    if (cutRef.current) { setNewBelow(false); return void toEnd(); } // 아래쪽을 덜 그린 동안: 지금 끝이 아니라 진짜 끝으로
    if (el.querySelector(`[data-mid="${lastId}"][data-reply-depth]`)) {
      jump(lastId);
      setNewBelow(false);
      return;
    }
    setStick(true); // 굴러가는 사이 그림이 늦게 그려져 아래가 늘어나도 끝까지 따라가게
    el.scrollTo({ top: el.scrollHeight, behavior: fillRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    setNewBelow(false);
  }

  // 투표·사다리·게임을 올리면 위쪽 글을 보던 중이어도 방금 올린 카드가 보이게 맨 아래로 갑니다(예전에는 "올렸어요" 알림뿐이었음).
  const showPosted = useRef(null);
  showPosted.current = toBottom;
  useEffect(() => onCardPosted(room.id, () => { if (thread.current) showPosted.current(); }), [room.id]);

  // 메시지 줄에 넘기는 값은 바뀔 때만 새로 만듭니다(새 글 하나에 모든 줄을 다시 그리지 않게).
  const latest = useRef({});
  latest.current = { onReinvestigate, onCancelQuestion, onOpenSvc, onAskAi, consultOpinions, consults, onReloadRoom, onDm, byId, jump, onFlowOpen, onOpenSource, onEdit, onDelete, onDecide, onRedraft, onToast, onThread, onReact, onPin: (m, on) => (on ? onPin(m, true) : askUnpin(m.id)), onTicket, onBookmark, onRemind, onRetry, onDiscard, items, connected, onPanel };
  // 봇 쪽(봇에게 묻기·놓친 내용 요약)은 봇 플랫폼(me.ai), 흐름·작업 공간 쪽(티켓 초안·반영 확인·다시 조사)은 작업 공간 에이전트 플랫폼(room:local 의 agentAi)으로 봐요.
  const botOn = !!me && me.ai !== 'none';
  const missedOn = !!missed && botOn && !room.archived;
  const agentAi = agentAiOf(local?.roomId === room.id ? local : null, me);
  const hasAi = !!me && !!agentAi;
  const canInvestigate = supportsAgentWork(agentAi);
  const files = useMemo(() => roomFiles(room.id), [room.id]);
  const resultTaskIds = useMemo(() => new Set((snap.tasks || []).filter(t => !t.locked && t.status !== 'dropped').map(t => t.id)), [snap.tasks]);
  const [openedAt] = useState(() => Date.now()); // 채널을 연 때: 처음 그리는 글은 움직이지 않습니다(Message.jsx 의 fresh)
  useEffect(() => cancelAuthorClicks, [room.id]); // 방을 떠나면 기다리던 이름 누르기(프로필·다이렉트 메시지)를 버립니다.
  // 내 봇의 이 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 내 봇 답 아래 "기억했어요 · [취소]"를 그리는 데 써요(다른 기기에서 바뀌어도 알림으로 맞춤).
  const [memory, setMemory] = useState([]);
  useEffect(() => {
    let live = true;
    setMemory([]);
    if (!me || !window.room.botMemory) return undefined;
    window.room.botMemory(room.id).then((r) => { if (live) setMemory(r.lines || []); }).catch(() => {});
    const off = window.room.onBotMemory?.((x) => { if (live && x?.roomId === room.id) setMemory(x.lines || []); });
    return () => { live = false; off?.(); };
  }, [room.id, !!me]); // eslint-disable-line react-hooks/exhaustive-deps
  // 이 방에 둔 서비스 봇(설계안 7.5·7.6): 진행 카드와 멘션 후보. 서버가 서비스 봇을 켠 계정만 읽어요.
  const svcOn = user?.features?.serviceBots === true && !!me;
  const svcRoom = useRoomSvcBots(room.id, svcOn);
  const [names, threadNames] = useShownNames(useMemo(() => members.map((m) => m.name), [members]), svcRoom.bots); // 이 방의 사람과 서비스 봇
  // 이 채널의 채널 봇(server/src/roomBot.js): 입력칸 / 목록의 매크로. 구성원인 채널만 읽고(다이렉트 메시지에는 없음), room.bot.changed 가 오면 다시 읽어요.
  const roomBot = useRoomBot(room.id, !!me && !room.dm, roomBotWays);
  const { onShot, shotWindow } = useShotWindow({
    place: `room:${room.id}`, source: files, members, onToast,
    chat: { messages, more: { prev: snap.hasMore, next: snap.hasNewer }, roomId: room.id, userId: user.id, dm: !!room.dm },
    onWorkspaceFile: me && !room.dm && !room.archived && onAskAi ? (ref) => onAskAi(null, null, ref) : null,
  });
  const ctx = useMemo(() => ({
    svc: svcRoom,
    // 서비스 봇 진행 카드의 [확인하러 가기](주인에게만): 그 봇의 홈 탭(r3 결정 D5)
    onOpenSvcBot: onOpenSvc ? (botId) => latest.current.onOpenSvc?.(botId) : null,
    statusLine: true, // 봇 답변 대기·준비 중은 글 아래 대신 입력칸 위 상태 줄(StatusLine)에 보여요(Message.jsx MentionProgress)
    user, members, names, threadNames, dupNames, canPost, roomId: room.id, roomTitle: room.title, dm: !!room.dm, linkPreview, hasAi, canInvestigate, bookmarkRefs, reminderRefs, resultTaskIds, openedAt, onMentionNeed: roster.want,
    onOpenTask: id => latest.current.onFlowOpen?.(id),
    onOpenDirection: () => latest.current.onFlowOpen?.(null, 'direction'),
    // 협의 요청 카드: 받는 사람 Mac 에만 있는 봇 참고 의견(이 Mac 밖으로 나가지 않음)과 다시 묻기 대기, 수정된 질문 다시 읽기
    consultOpinionOf: (id) => latest.current.consultOpinions?.[id] || null,
    consultReaskPending: (id) => !!(latest.current.consults || []).find((c) => c.messageId === id && c.reaskPending),
    onReloadRoom: () => latest.current.onReloadRoom?.(),
    // 판정 카드의 "티켓 초안"·"초안을 복사"(방 참여자에게만 보입니다)
    onWorkspaceFile: me && !room.dm && !room.archived && onAskAi ? ref => latest.current.onAskAi?.(null, null, ref) : null,
    onMyDraft: me && !room.archived ? () => latest.current.onPanel?.('ai') : null, // 질문 아래 "답 초안이 준비됐어요"의 [확인하기]
    onDecisionWork: me && !room.dm && !room.archived ? id => latest.current.onAskAi?.(null, id) : null,
    onTicket: me ? (...a) => latest.current.onTicket?.(...a) : null,
    files, // 첨부를 받아 오고 미리 보는 곳(방 서버)
    onShot, // 사진·동영상을 앞뒤로 넘겨 보는 창(ShotWindow.jsx)
    // 오류 톤(빨간색·더 오래 보임)과 바로 가기도 그대로 넘깁니다.
    onToast: (...a) => latest.current.onToast?.(...a),
    getMsg: (id) => latest.current.byId.get(id),
    msgs: () => [...latest.current.byId.values()], // 받아 둔 글 전부(수정 전 확인: 이 글에 달린 답 찾기, lib/msgEdit.js)
    // 판정 요청에 달린 판정 글(판정에 붙인 첨부를 판정 카드에 보이는 데 씀. 판정 글은 카드 바로 뒤면 따로 그리지 않음)
    decisionOf: (requestId) => { for (const x of latest.current.byId.values()) if (x.kind === 'decision' && x.parentId === requestId && !x.deleted) return x; return null; },
    onThread: (...a) => latest.current.onThread(...a),
    onReinvestigate: me && onReinvestigate && hasAi && canInvestigate && !room.archived ? (id) => latest.current.onReinvestigate(id) : null, // 조사하지 못한 질문의 [다시 조사]
    onCancelQuestion: me && onCancelQuestion ? (id) => latest.current.onCancelQuestion(id) : null, // 차례를 기다리는 조사의 [취소]
    // body: 답장 막대에 보이는 한 줄(투표·사다리 블록의 짧은 표시는 보는 사람 언어)
    onReply: (m) => setReplyTo({ mention: replyMentionOf(m, members, user.id), id: m.id, by: sharersOf(m), basis: directReplyBasis(m, user.id), authorName: authorLabelOf(m, members.find((x) => x.userId === m.authorId), tNow), body: activityPlainText(String(m.body || ''), t).replace(/\s+/g, ' ').slice(0, 120), kind: m.kind, ...previewFields(m), nonce: crypto.randomUUID() }),
    // [봇에게 묻기](docs/features.md "봇"): 그 메시지를 인용 답장으로 걸고 입력칸 앞에 "@내 봇"을 넣어요. 내 봇이 이 대화에 있을 때만.
    ...(botOn ? { onAskBot: (m) => setBotAsk({ nonce: crypto.randomUUID(), reply: { id: m.id, by: sharersOf(m), basis: directReplyBasis(m, user.id), authorName: authorLabelOf(m, members.find((x) => x.userId === m.authorId), tNow), body: activityPlainText(String(m.body || ''), t).replace(/\s+/g, ' ').slice(0, 120), kind: m.kind, ...previewFields(m), nonce: crypto.randomUUID() } }) } : {}),
    onReact: (...a) => latest.current.onReact(...a),
    onPin: (...a) => latest.current.onPin(...a),
    onJump: (id) => latest.current.jump(id),
    onDm: onDm ? (id) => latest.current.onDm?.(id) : null, // 이름·아바타를 두 번 누르면 그 사람과의 1:1 대화
    onOpenSource: (id, threadId) => latest.current.onOpenSource(id, threadId),
    onEdit: (...a) => latest.current.onEdit(...a),
    // 글 고치기 입력칸이 AI 를 부를 수 있는지(방 서버에 붙어 있을 때만, 새 글 입력칸과 같음). 연결이 바뀌어도 모든 줄을 다시 그리지 않게 함수로 넘깁니다.
    online: () => !!latest.current.connected,
    onDelete: (...a) => latest.current.onDelete(...a),
    onDecide: (...a) => latest.current.onDecide(...a),
    quickDecision: true, // 질문 카드에서 판정과 사유를 한 번에(Message.jsx QuickDecision). 미리보기(ChatPreview)에는 없어요.
    onRedraft: (...a) => latest.current.onRedraft(...a),
    // 내 AI에게 맡기기(질문·판정 카드의 단추, ⋯·오른쪽 클릭 메뉴): 대화 상자를 엽니다(App 의 aiTask).
    onRetry: (cid, detach) => latest.current.onRetry?.(cid, detach),
    onDiscard: (cid) => latest.current.onDiscard?.(cid),
    // 글 고르기: 마우스를 올리면 나오는 "선택"으로 시작하고, 고르기 모드에서는 글을 눌러 더하고 뺍니다(Shift 는 사이 글 한꺼번에).
    ...(me ? {
      onPickStart: (m) => { const next = startPick(m); if (next) { setPick(next); focusPicked(m.id); } },
      onPickToggle: (m, range) => {
        const cur = pickRef.current;
        if (!cur) return;
        const { items: displayed, byId: map } = latest.current;
        const list = displayed.filter(it => it.type === 'msg').map(it => it.m);
        const live = prunePick(cur, map);
        const next = range ? rangePick(live, m, list, map) : togglePick(live, m, list, map);
        setPick(live !== cur && !next.notice ? { ...next, notice: live.notice } : next);
      },
    } : {}),
    ...(onBookmark ? { onBookmark: (...a) => latest.current.onBookmark(...a) } : {}),
    ...(onRemind ? { onRemind: (...a) => latest.current.onRemind(...a) } : {}),
    // 내 봇 답이 더한 방 기억 줄(줄의 msg = 그 답의 글 번호)과 [취소](그 줄 지우기)
    ...(me && memory.some((l) => l.msg) ? {
      memoryOf: (msgId) => memory.filter((l) => l.msg === msgId),
      onForget: (id) => window.room.botMemoryEdit({ roomId: room.id, op: 'remove', id }).then((r) => setMemory(r.lines || [])).catch((e) => latest.current.onToast?.(e.message, null, 'error')),
    } : {}),
  }), [user, members, names, threadNames, dupNames, canPost, room.id, room.title, room.dm, room.archived, !!onAskAi, linkPreview, hasAi, botOn, canInvestigate, !!me, files, bookmarkRefs, !!onBookmark, reminderRefs, !!onRemind, resultTaskIds, !!onDm, !!onReinvestigate, !!onCancelQuestion, memory, svcRoom, roster.want]);
  // 봇끼리 주고받는 중인 줄기(사람 글에서 시작한 봇끼리 대화): 상태 줄에 "봇끼리 대화 중" 한 번, 대화 구성원 누구나 [멈추기]로 그 봇 호출들을 끝내요.
  const botChains = me ? activeChains(snap.messages) : [];
  const [stopping, setStopping] = useState(false);
  // 상태 줄의 [멈추기] 하나로 멈출 수 있는 것을 모두 멈춰요(lib/statusLine.js): 봇끼리 대화 줄기(누구나) · 내가 부른 봇과 내 봇의 답.
  const stopLive = async (what) => {
    setStopping(true);
    try { await stopBots(window.room.api, room.id, what); } catch (e) { onToast?.(e.message || t('chat.room.chainStopFailed'), null, 'error'); } finally { setStopping(false); }
  };

  // 진행 중인 AI: 진행 문구를 받은 것과, 문구는 못 받았지만 조사 중으로 표시된 사람을 함께 보여 줍니다.
  const working = Object.entries(progress || {}).map(([id, p]) => ({ id: Number(id), ...p }));
  for (const m of members) if (m.aiStatus === 'busy' && !working.some((w) => w.id === m.userId)) working.push({ id: m.userId, name: m.name, label: '' });
  // 입력칸 위 상태 줄(StatusLine.jsx): 지나가는 상태는 목록 안에 줄을 넣지 않고 모두 이 한 줄에 모아요(목록이 움직이지 않고 서로 겹치지 않게).
  // 입력 중 · 작업 공간 에이전트 진행(받은 질문 조사·흐름 작업, 사람이 에이전트 답을 확인하는 중) · 봇끼리 대화 · 봇 답변 대기/준비 중.
  // 봇 호출의 답(멘션)은 방에 진행 문구를 알리지 않아요(private, 웹을 찾는 중인지만 따로 알림: lib/botDoing.js). 그래서 에이전트 진행의 주어는 늘 "내 에이전트"·"○○님의 에이전트"예요.
  // 봇 연결 대기(봇 주인이 꺼져 있음)는 오래 남는 안내라 지금처럼 글 아래 봇 줄(BotWaitRow)로 둬요.
  const botMember = (id) => members.find((x) => x.userId === id);
  const botOffline = (m) => !m || m.disabled || aiMentionStatus(m) === 'offline';
  const liveCalls = liveBotCalls(snap.messages, botMember, botOffline);
  const webNow = useWebCalls(room.id);
  const stopCalls = stoppableCalls(snap.messages, botMember, botOffline, { meId: user.id, features: user.features });
  // say: 화면 읽기 프로그램에 알릴 글(StatusLine summary). 진행 문구·답변 대기/준비처럼 자주 바뀌는 부분은 빼고 어떤 일이 진행 중인지만 적어요.
  const statusItems = [
    ...working.map((p) => {
      const agent = p.id === user.id ? t('chat.room.myAgent') : t('chat.room.agentOf', { name: p.name });
      const reviewText = p.id === user.id ? t('chat.room.reviewMine') : t('chat.room.reviewOther', { name: p.name });
      return { key: `ai-${p.id}`, busy: !p.review, review: !!p.review,
        text: p.review ? reviewText : t('chat.room.agentWork', { agent, text: progressText(p.label || t('chat.room.researching')) }),
        say: p.review ? reviewText : t('chat.room.agentBusy', { agent }) };
    }),
    ...(botChains.length ? [{ key: 'chain', busy: true, text: t('bots.core.chainLive'), say: t('bots.core.chainLive') }] : []),
    ...liveCalls.map((c) => {
      const bot = c.member ? aiMentionLabel(c.member) : t('chat.msg.bot');
      return { key: `call-${c.id}`, busy: true,
        text: t('chat.room.botCallLive', { bot, state: c.state === 'pending' ? t('chat.msg.waitingReply') : botCallStateText(c.state, { owner: c.member, mine: c.id === user.id, web: onWeb(webNow, c.id, c.messageId) }, t) }),
        say: t('chat.room.botCallLive', { bot, state: t('chat.msg.waitingReply') }) };
    }),
  ];
  // 작업 폴더는 작업 공간 에이전트의 것이라(R1) 봇이 아니라 에이전트 플랫폼(agentAi)과 그 준비로 알려요(lib/agentSettings.js folderBanner).
  // 폴더를 아직 고르지 않은 방은 묻지 않고, 고른 폴더가 사라졌거나 에이전트 플랫폼을 실행할 수 없을 때만 알립니다. 고치는 곳은 작업 공간 패널이에요.
  const folderNote = folderBanner({ me, room, local: local?.roomId === room.id ? local : null, agentAi });
  const needsFolder = !!folderNote;
  // 공지 접기(이 Mac, 채널마다 기억): 접은 뒤 새로 고정된 공지가 있으면 다시 보여요(lib/notice.js isNoticeFolded).
  const [foldedId, setFoldedId] = useState(() => loadFolded(prefScope));
  useEffect(() => { setFoldedId(loadFolded(prefScope)); }, [prefScope]);
  const noticeFolded = isNoticeFolded(notices, foldedId);
  const foldNotice = () => { const id = notices[0]?.messageId ?? null; saveFolded(prefScope, id); setFoldedId(id); };
  const showNotice = () => { saveFolded(prefScope, null); setFoldedId(null); };
  const showBar = notices.length > 0 && !noticeFolded;
  // 공지 내리기는 모두에게서 사라지는 일이라 한 번 물어요(공지 줄·메시지 메뉴 모두, iPhone 과 같은 질문). 공지가 여럿이면 어느 것인지 한 줄을 붙여요.
  const [unpinAsk, setUnpinAsk] = useState(null);
  const askUnpin = (id) => setUnpinAsk({ id, line: notices.length > 1 ? noticeLine(notices.find((p) => p.messageId === id)) : '' });
  // 진행 줄도 할 일이 없으면(바로 가기 단추·확인할 것 없음) 머리의 진행 칩('④ 구현 · 3/5')으로 접혀요.
  const flowFolded = !!flowLine && !flowLine.cta && !flowLine.cta2 && !(flowLine.checks > 0);
  const banner = topBanner({
    'guide-retry': !!guideRetry && canPost, 'key-wait': keyLocked || keyWait?.unopenedAt > 0, archived: !!room.archived,
    folder: needsFolder, 'ai-draft': !!(me && aiDot && !aiOn),
  }, dismissed);
  // 고르기 줄의 단추를 막는 까닭(없으면 빈 글자)
  // 고르기 줄의 [작업 공간에 묻기]는 작업 공간 에이전트의 일이라 작업 공간 플랫폼(agentAi)과 그 준비로 막아요(봇이 쉬어도 됨).
  const aiBlock = askWsBlock({ me, room, local: local?.roomId === room.id ? local : null, agentAi });
  // [다시 검토]: 흐름이 켜진 채널에서 요약(안내 글·링크)이 있을 때만 켜져요. 결과 카드는 흐름 패널(방향 카드 아래)에 떠요.
  // hasReview: 이 단계 검토가 한 번 끝났는지(없으면 눌러도 검토할 것이 없어 거절돼요)
  const reviewBlock = !canPost || room.archived || !flowBasis(room) || !hasReview ? t('flow.review.pickBlocked') : '';
  async function reviewPicked() {
    const ids = quotes.map((q) => q.id);
    if (!ids.length) return;
    const picked = pick;
    endPick('composer');
    try {
      await window.room.flowReview(room.id, ids);
      onFlowOpen?.();
    } catch (e) {
      setPick((now) => now || picked); // 하지 못했으면 고른 메시지를 되돌려요(다시 고르지 않게)
      if (e?.code !== 'cancelled') onToast?.(e?.message || t('room.info.failedChange'), null, 'error');
    }
  }
  const askBlock = !canPost ? t('chat.room.cantPost', { where: thisRoom(room, '에는', t), dm: !!room.dm }) : !members.some((m) => m.userId !== user.id && !m.disabled) ? t('chat.room.noOneToAsk') : askTooLong(quotes); // hangul-ok: josa arg of the core helper
  const goneWhere = thisRoom(room, '은/는', t); // hangul-ok: josa arg of the core helper
  async function copyPicked() {
    if (!await copyText(quotesText(quotes, members))) return void onToast?.(t('chat.room.copyFailed'), null, 'error');
    onToast?.(t('chat.room.copied', { n: quotes.length }));
    endPick();
  }

  return (
    // has-notice: 머리 아래에 띠(공지·진행 줄·놓친 내용 요약)를 실제로 그릴 때만. 진행 줄을 머리 칩으로 접었을 때(flowFolded)도 붙어 있어 목록 위 여백이 사라지고
    // 첫 메시지가 머리 밑에 반쯤 가려졌어요(2026-12-16 소유자: 글이 잘려 보임).
    <main className={`main${showBar || missedOn || (flowLine && !flowFolded) ? ' has-notice' : ''}`} onKeyDown={(e) => {
      // 채널에서 찾기(⌘F): 포커스가 이 채널(글 목록·입력칸) 안에 있을 때만. 스레드·내 AI·터미널은 각자의 ⌘F 를 씁니다.
      if (onSearch && e.metaKey && !e.altKey && !e.shiftKey && !e.ctrlKey && e.code === 'KeyF' && !e.nativeEvent.isComposing) {
        e.preventDefault(); e.stopPropagation(); onSearch();
      }
    }}>
      <RoomHeaderMemo spaceName={spaceName} onSpaceOpen={onSpaceOpen} snap={snap} user={user} info={info} online={connected ? online : null} scrolled={scrolled} aiOn={aiOn} infoOn={infoOn} aiDot={aiDot} onPanel={onPanel} onRoomAction={onRoomAction} onStage={onStage} onFlowOpen={onFlowOpen} onGuideOpen={onGuideOpen} onSearch={onSearch} flowLine={flowFolded ? flowLine : null} noticeCount={noticeFolded ? notices.length : 0} onShowNotice={showNotice} onToast={onToast} svcCount={svcOn && !room.archived ? svcRoom.bots.length : null} />
      {/* 연결 끊김 띠: 머리 줄 바로 아래 한 줄(공지·진행 줄보다 위) */}
      {/* 공지 줄·놓친 내용 요약 줄과 함께 있으면 진행 줄을 낮게 그립니다(머리글 아래가 너무 두꺼워지지 않게). */}
      {topStrip}
      {flowLine && !flowFolded && <FlowBar line={flowLine} open={!!flowOpen} onToggle={onFlowToggle} onCta={onFlowCta} compact={!!showBar || missedOn} />}
      {showBar && <NoticeBar list={notices} members={members} dm={!!room.dm} canPost={canPost} names={names} me={user.name} onJump={onFocusMessage} onUnpin={(p) => askUnpin(p.messageId)} onFold={foldNotice} />}

      {/* 안 읽은 글이 많을 때: 내 AI에게 요약을 시킵니다. 요약은 "내 AI" 창에만 보이고 방에는 올라가지 않습니다. AI를 쓰지 않으면 보이지 않습니다. */}
      {missedOn && <MissedStrip count={missed.count} onSummarize={onSummarize} onDismiss={onDismissMissed} />}

      {/* 키보드로 쓸 때: 메시지 목록의 단추들을 하나씩 지나지 않고 입력칸으로 바로 갑니다. 포커스를 받을 때만 보입니다. */}
      {canPost && items.length > 0 && !pick && (
        <button className="skip-link" onClick={(e) => e.currentTarget.closest('.main')?.querySelector('.composer-input')?.focus()}>{t('chat.room.skipToInput')}</button>
      )}
      <div className={`thread${pick ? ' picking' : ''}`} ref={thread} onScroll={onScroll}>
        <div className="thread-inner">
          {snap.hasMore && !(older?.first && from > 0) && <div className="older">{loadingOlder || older ? <LoadingText text={t('chat.room.loadingOlder')} /> : <button className="btn text sm" onClick={loadOlder}>{t('chat.room.showOlder')}</button>}</div>}
          {/* 이 Mac에 없는 글은 그리지 않으므로, 보이는 글이 하나도 없고 더 불러올 것도 없을 때 빈 방으로 보여 줍니다. */}
          {/* 방에 글이 있었지만 볼 수 없는 경우(이전 대화를 보이지 않는 방에 들어오기 전의 글, 서버가 보관하기 전에 내용이 지워진 옛 글)에는 그렇게 알려 줍니다(없는 글을 줄줄이 보여 주지는 않고 여기 한 곳에서만). */}
          {items.length === 0 && !snap.hasMore && <EmptyRoom snap={snap} info={info} onInvite={() => onRoomAction(room.id, 'invite')} />}
          {drawn.map((it, idx) => {
            if (it.type === 'day') return <div key={it.key} className="day-line"><span>{dayLabel(it.at)}</span></div>;
            if (it.type === 'new') return <div key={it.key} className="new-line"><span>{t('chat.room.newFromHere')}</span></div>;
            if (it.type === 'locked') return <LockedRun key={it.key} run={it} closed={keyLocked} more={snap.hasMore && items[0] === it} />;
            if (it.type === 'held') return <div key={it.key} className="day-line held-line"><span>{t('chat.room.heldLine')}</span></div>;
            if (inBlockedRun(blocked, it.m.id)) return null; // 이어진 차단한 글은 맨 앞 한 줄로 모아요
            // 인용하는 글(답장·질문에 대한 답)은 인용 대상이 바뀌면(지움·고침) 함께 다시 그려지게 대상을 넘깁니다.
            // 인용 대상이 이 Mac 에 없는 글이면 인용 부분만 생략합니다.
            const replyId = replyTargetId(it.m);
            const quoted = quotable(it.m.kind === 'ai_draft' ? byId.get(it.m.parentId) : replyId ? byId.get(replyId) : undefined);
            const mark = !pick ? undefined : pickedSet.has(it.m.id) ? 'on' : pickable(it.m) ? 'off' : 'no';
            // 바로 위에 그린 것이 답장하는 원문이면(사이에 날짜·새 메시지 줄이 없을 때) 답장 머리를 한 줄로 줄입니다.
            const above = drawn[idx - 1];
            const followsTarget = !!replyId && above?.type === 'msg' && above.m.id === replyId;
            const runId = it.m.id != null ? runs.inside.get(it.m.id) : undefined;
            const runOpen = runId !== undefined && openRuns.includes(runId);
            if (runId !== undefined && !runOpen && it.m.id !== runId) return null;
            const line = <Message key={it.key} blockedN={blocked.get(it.m.id)} followsTarget={followsTarget} m={it.m} grouped={it.grouped} stamp={it.stamp} replyDepth={partialIds && !partialIds.has(replyTargetId(it.m)) ? 0 : it.replyDepth} flash={it.m.id != null && flashId === it.m.id} qstate={qstates.get(it.m.id) || null} quoted={quoted} pinned={pinned.has(it.m.id)} pinMark={!showBar} ctx={ctx} editNow={editReq && editReq.id === it.m.id ? editReq.nonce : 0} pick={mark} />;
            if (runId === undefined || it.m.id !== runId) return line;
            return <React.Fragment key={it.key}><SettingsRun run={runs.heads.get(runId)} open={runOpen} onToggle={() => setOpenRuns((cur) => (cur.includes(runId) ? cur.filter((x) => x !== runId) : [...cur, runId]))} />{runOpen && line}</React.Fragment>;
          })}
          {onStaleRetry && !snap.hasNewer && <FailRow later onRetry={onStaleRetry} />}
          <PullRefresh pull={pull} />
        </div>
      </div>

      <div className="dock">
        {/* 입력칸 위 상태 줄: 늘 같은 높이로 자리를 잡아 두고 글만 바꿔요(StatusLine.jsx). 봇끼리 대화와 내가 멈출 수 있는 봇의 답은 줄 끝에 [멈추기]. */}
        <RoomStatusLine items={statusItems} typingStore={typingStore} roomId={room.id} members={members} meId={user.id} actions={canPost && (botChains.length > 0 || stopCalls.length > 0) && (
          <BusyButton className="btn text sm status-act" busy={stopping} busyText={t('chat.room.stopping')} onClick={() => stopLive({ chains: botChains, calls: stopCalls })}>{t('bots.core.chainStop')}</BusyButton>
        )} />
        {/* 찾기·알림에서 고른 예전 글을 불러오는 동안: 눌렀는데 아무 일도 없는 것처럼 보이지 않게 */}
        {seeking ? <div className="new-pill seek-pill" role="status"><i className="spin sm" aria-hidden="true" />{t('chat.room.loadingMessages')}</div>
          : (newBelow || snap.hasNewer) ? <Leave as="button" type="button" kind="menu" className="new-pill" aria-label={t('chat.room.toLatestAria')} onClick={toBottom}>{t('chat.room.toLatest')}<Icon.Down size={12} /></Leave>
          : away && <Leave as="button" type="button" kind="menu" className="to-bottom" aria-label={t('ai.chat.toBottom')} title={t('ai.chat.toBottom')} onClick={toBottom}><Icon.Down size={18} /></Leave>}
        {banner?.kind === 'guide-retry' && <Banner tone="warn" text={t(`chat.room.guideSaveFailed.${guideRetry.text && guideRetry.link ? 'both' : guideRetry.link ? 'link' : 'guide'}`)} action={t('common.retry')} retry onAction={onGuideRetry} dismissible dismissLabel={t('chat.room.guideDrop')} onDismiss={onGuideRetryDismiss} />}
        {banner?.kind === 'key-wait' && (
          <div className="notice slim" role="status">
            {keyWait && !needsIdentity(keyWait) && !keyWait.making && !keyWait.later && keyWait.names.length === 0 ? (
              <div className="notice-text"><b>{t('chat.room.goneRoom', { where: goneWhere, dm: !!room.dm })}</b></div>
            ) : (
              <div className="notice-text"><b>{keyWaitTitle(keyWait, room.dm)}</b>{keyWaitText(keyWait) && <span>{keyWaitText(keyWait)}</span>}</div>
            )}
            {needsIdentity(keyWait) && keyWait.byMail && onConfirmIdentity && <><span className="grow" /><button type="button" className="btn sm" onClick={onConfirmIdentity}>{t('misc.auth.wait.confirmGo')}</button></>}
          </div>
        )}
        {banner?.kind === 'archived' && (
          <div className="notice">
            <div className="notice-text"><b>{t('chat.room.archivedNote')}</b></div>
            {me && owner && <button className="btn" onClick={() => onOpen('unarchive')}>{t('chat.room.unarchive')}</button>}
          </div>
        )}
        {banner?.kind === 'folder' && <Banner text={folderNote.text} action={folderNote.pick ? t('chat.room.pickFolder') : t('common.ok')} onAction={() => onOpen('workspace')} dismissible={banner.dismissible} onDismiss={() => hideBanner(banner.kind)} />}
        {banner?.kind === 'ai-draft' && <Banner tone="accent" text={t('chat.room.draftReady')} action={t('chat.msg.qs.openDraft')} onAction={() => onPanel('ai')} />}
        {pick && (
          <PickBar count={quotes.length} notice={pick.notice} aiBlock={aiBlock} aiFix={!!aiBlock && !!me && !room.archived && !!onNeedAi} askBlock={askBlock}
            onReview={room.flow && !room.dm ? reviewPicked : undefined} reviewBlock={reviewBlock}
            // 내 AI 가 없으면 고르기 줄을 그대로 둔 채 내 AI 선택 창부터 열고, 고른 뒤 고른 메시지로 이어 묻습니다.
            // 채널에서는 고른 글에 달린 파일도 작업 공간 입력칸에 같이 붙여요(글만 가고 파일이 빠지지 않게). 붙은 파일은 칩으로 보이고 뺄 수 있어요.
            onAskAi={() => { const files = room.dm || room.archived ? null : pickedFiles(pick.ids, byId); const ask = () => { onAskAi?.(quotes, null, null, files); endPick('composer'); }; if (aiBlock && onNeedAi) onNeedAi('task', ask); else ask(); }}
            onAskPerson={() => { setQuoteReq({ quotes, nonce: Date.now() }); setPick(null); /* 입력칸이 질문 모드로 바뀌며 포커스를 가져갑니다. */ }}
            onCopy={copyPicked} onCancel={() => endPick()} />
        )}
        {canPost && !pick && <GameTurnBar roomId={room.id} meId={user.id} listed={turnGames} listedAt={turnGamesAt} messages={messages} onGo={onFocusMessage} />}
        {/* 고르는 동안에는 입력칸을 숨기기만 합니다(쓰던 글·질문 설정이 그대로 남게). */}
        {canPost && <div style={{ display: pick ? 'none' : 'contents' }}><Composer onToast={onToast} roomId={room.id} draftKey={draftKey} user={user} members={members} connected={connected} dm={!!room.dm} rewriteEnabled={rewriteEnabled} keyWaiting={snap.keyState === 'waiting'} queueOffline onSend={send} onUpEdit={upEdit} quoteReq={quoteReq} replyTo={replyTo} botAsk={botAsk} svcBots={svcRoom.bots} roomBot={roomBot.state} onReplyCancel={() => setReplyTo(null)} onNeedAi={onNeedAi} onMentionNeed={roster.want} mentionWait={roster.wait} botChip={renderBotChip ? renderBotChip() : null} /></div>}
        {room.dmUnavailable && <DmBlocked dm={room.dm} title={room.title} api={window.room.api} fallback={t('chat.room.dmUnavailable')} />}
      </div>
      {shotWindow}
      {unpinAsk && (
        <Confirm title={t('chat.room.noticeUnpinAsk')} which={unpinAsk.line} onClose={() => setUnpinAsk(null)} onConfirm={async () => { await onPin({ id: unpinAsk.id }, false); setUnpinAsk(null); }}>
          {unpinAsk.line && <p className="confirm-sub">{unpinAsk.line}</p>}
        </Confirm>
      )}
    </main>
  );
}
