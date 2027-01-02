// 홈 대화(내 AI)·채널 AI 화면이 함께 쓰는 부품. 실행은 내 Mac이 하고(room.remote, docs/remote-ai.md 6절), 폰은 보내고·실시간으로 보고·멈춥니다.
//   useMacs        내 Mac 목록과 지금 보낼 Mac(켜짐·꺼짐이 바뀌면 다시 그림)
//   useAiScope     한 범위(홈 대화·채널의 내 AI)의 기록·진행·도구 활동(aiFeed.js 의 ScopeFeed: 'stale' 이면 다시 watch,
//                  앱이 앞에 오거나 Mac이 다시 켜지면 다시 구독, 오래 열어 두면 Mac이 잊기 전에 다시 지켜봄)
//   MacBanner      "내 Mac이 꺼져 있어요" 띠 · MacSheet: Mac이 여러 대면 고르기
//   AiChat         대화 화면(내 말 말풍선·AI 답 카드·접은 일 한 줄·실시간 단계 줄·입력칸 위 승인·할 일 칸·멈추기·지난 대화 위로 불러오기·작은 그림 첨부)
//   (단계 줄·접은 일·승인 칸은 AiSteps.jsx)
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { ImageOpener, Markdown, safeDataImage, splitLineRef } from '@app/lib/markdown.jsx';
import { activityLine, clock as clockOf, dayStarts, shortWhen } from '@app/lib/format.js';
import { toWire } from '@app/lib/listInput.js';
import { lineCells, picRef, picsOf, steerFits, turnEndKey } from '@app/lib/aiParts.js';
import { waitsForMe } from '@app/lib/aiDoing.js';
import { useAiView } from '@app/lib/aiView.js';
import { copyText } from '@app/lib/copy.js';
import { awayFromBottom } from '@app/lib/toBottom.js';
import { holdTop, stillPut } from './followGrowth.js';
import { keepPlace, markHeight } from './roomWindow.js';
import { glideEnd, glidesDown, stopped, toEnd, wantsOlder } from './setTop.js';
import { opensInPlace } from '@app/lib/scrollFollow.js';
import { useListInput } from '@app/lib/useListInput.js';
import AgentIcon from '@app/components/AgentIcon.jsx';
import FileName from '@app/ui/FileName.jsx';
import SendState, { SendNote, dropped, noteInView } from './SendState.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { Choice, FailRow, Header, Icon, IconButton, LoadFail, LoadingLine, NavRow, RefreshButton, RetryButton, Section, Sheet, SheetAction, Skeleton, Spinner, composerMax, errorText, haptic, pasteWillCut, useAutoGrow, useLongPress, useRoom, usePull } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { Rule } from './AgentDetail.jsx';
import ImageViewer from './ImageViewer.jsx';
import { fades } from './leave.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { createI18n, packsVersion, t as tNow } from '@core/i18n/index.mjs';
import { notificationLine } from '@core/notificationPreview.mjs';
import { switchLine } from '@core/workspaceSwitch.mjs';
import { writeArea } from './focusZoom.js';
import { againText, editableMine, unansweredMine, replacesLink, resendStatus, retryAction, seatQuestions, aiName, attachArg, attachFor, attachInfoFor, fileProblems, fileRoom, filingOf, IMAGE_MAX, imageProblem, tilePart, uploadMemo } from './aiState.js';
import { fullImage, imageKey, sentLook, sentVideo, smallImage, smallImageNow } from './aiImages.js';
import { imageWithin } from './imagePreview.js';
import { readMacOnce, useMacFlag } from './macRead.js';
import { ContextNote, FindBar, GoalLine, RewindConfirm, SentQuotes, ShareSheet, ShellAttach, SuggestChip, useAskUndoState, useChatFind } from './AiChatMore.jsx';
import { shellStatus } from '../../../app/electron/ai/shellText.mjs';
import { fileSize } from '@app/lib/format.js';
import { ChangedCard, ReviewContext, ReviewSheet, UndoContext, turnFilesOf } from './Review.jsx';
import { usePlanReturn } from '@app/lib/planSight.js';
import { chatPics, dataPicId, dataPics, findPic, picCell } from '@app/lib/agentPics.js';
import { NO_ENDS, useShotTurn } from '@app/lib/useShotTurn.js';
import { shownCell } from './ChatShots.jsx';
import { ReadingSpot } from '@app/lib/turnHold.js';
import { AiDock, AskUndo, DockProvider, FindText, LiveParts, LiveText, QueuedText, TaskBoard, TodoStrip, TurnParts, QuestionCard, WholeLink, useDock } from './AiSteps.jsx';
import { StepSrc, TurnData, useEntrySrc } from './stepData.js';
import { sourceItems } from '@app/lib/sources.js';
import { externalLinkProps } from '@app/lib/externalLink.js';
import { LimitCard, StatusStrip, TasksOpen, dismissedOf, hasLimitCard } from './AiTasks.jsx';
import { WORK_TYPES, WorkEntry } from './WorkCards.jsx';
import { ProgressCard } from './TurnProgress.jsx';
import { WorkSheet, listTitle } from './WorkSheet.jsx';
import { stopTasks as stopEach } from '@app/lib/stopTasks.js';
import { carriedParts, joinAuto, keepCard, liveCarry, nowList, nowSteps, progressCard, waitingParts } from '@app/lib/turnProgress.js';
import { autoNote, bgEntryText, bgSummary, foldBgEdits, isEndedNote, limitLine, spent, withoutRetried } from '@app/lib/aiTasks.js';
import { foldOf, liveCards, liveSegments, placeSteers, segFold, withCards } from '@app/lib/steerOrder.js';
import { ScopeFeed, feedBoard, shortSig, wholeKeys } from './aiFeed.js';
import { useReviewComments } from '@app/lib/review.js';
import { AiDraft, aiDraft, watchUnsure, withFailed } from './aiDraft.js';
import { keepReviewNotes } from './reviewNotes.js';
import { leftLogin } from '../bridge/sameLogin.js';
import { askTogether } from '@core/placeAsk.mjs';
import { lookAt } from './keptFile.js';
import { canFit, fitFile, heldVideo, keepOriginal, letGo, needsFit, stopFit, useFit } from '../bridge/videoFit.js';
import PartRing from '@app/components/PartRing.jsx';
import QueueLine from './QueueLine.jsx';
import PhotoSheet from './PhotoSheet.jsx';
import { VideoFace } from './FileList.jsx';
import { lookNow, readLook, useLook, videoAttachment, videoTime } from './videoLook.js';
import FileViewer from './FileViewer.jsx';
import { MacFiles, useFileView, useMacFileOpen } from './macFiles.jsx';
import '@app/ui/shots.css';
import { AgentOpen, PicStrip, StepOpen, scopeName as scopeKeyOf } from './agentOpen.js';
import { agentRefOfTask } from '@app/lib/agentPane.js';
import { autoNoteAgent, findAgentPart } from '@app/lib/agentDetail.js';
import { GRACE_MS } from './connNotice.js';
import { LimitNote, UsageRing, useLimitsRefresh } from './AiLimits.jsx';
import { useImagePaste } from './useImagePaste.js';
import { useSlash } from './SlashPicks.jsx';
import { askSummary } from './catchUp.js';
import { SaidText } from '@app/components/ComposerToken.jsx';
import './composer.css';
import { TileThumb } from './TileThumb.jsx';
import { useRest } from './composerRest.js';
import { macWhy, macsComing } from './macWhy.js';
import { Fence } from './Fence.jsx';
import './conversations.css'; // 첨부 타일의 미리보기(.up-preview), 새 작업 시트가 채널 화면보다 먼저 열려도
import { Shimmer } from '@app/ui/Shimmer.jsx';

const TEXT_MAX = 20000;
const SHELL_MAX = 4000; // "!" 명령의 글자 수(Mac 입력칸·turn.shell 과 같음)
const QUEUE_NEWS_MS = 5000;
const NO_TASKS = [];
// 끝난 진행 요약(note): 폰이 만든 것은 noteBad 로 알리고, Mac 이 보낸 것(Mac 언어)은 꼬리 낱말로 알아봐요(ko·en 둘 다, 옛 패턴 포함).
let badWords = null; // 모듈이 뜰 때가 아니라 처음 쓸 때 만들어요(언어와 상관없이 ko·en 둘). 언어 팩을 나중에 받으면 다시 만들어요.
let badWordsAt = -1;
const NOTE_BAD_WORDS = () => (badWordsAt === packsVersion() && badWords) || (badWordsAt = packsVersion(), badWords = ['ko', 'en'].flatMap((l) => ['error', 'denied', 'blocked', 'stopped'].map((k) => createI18n(l).t(`ai.tail.${k}`, { n: '\u0001' }).replace('\u0001', '').trim())));
const NOTE_BAD_OLD = /실패|거절|멈춤/; // hangul-ok: Mac 이 보낸 한국어 요약의 꼬리를 알아보는 옛 패턴
const noteBad = (e) => e.noteBad === true || NOTE_BAD_WORDS().some((w) => e.note.includes(w)) || NOTE_BAD_OLD.test(e.note);

// ---------- 내 Mac

/** 내 Mac 목록(remote.macs)과 지금 보낼 Mac(remote.mac). Mac 설정에서 폰의 내 AI를 끄면 off. */
export function useMacs(remote) {
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const onMacs = () => redraw();
    remote.on('macs', onMacs);
    return () => remote.off('macs', onMacs);
  }, [remote]);
  const off = !!remote.phoneUseOff;
  // 다시 붙는 동안(앱 전환·짧은 끊김) Mac 목록이 잠깐 비었다 돌아옵니다. 그사이 "내 Mac 꺼짐" 띠가 깜빡이지 않게
  // 마지막으로 켜져 있던 Mac을 GRACE_MS 동안 그대로 보여 줍니다(그 뒤에도 없으면 꺼짐으로 바꿈). 끊긴 바로 그 그리기부터 이어 써요: 한 번이라도 비면 열려 있던 시트가 닫혀요.
  const live = remote.mac;
  const last = useRef(live);
  useEffect(() => {
    if (live) { last.current = live; return undefined; }
    if (!last.current) return undefined;
    const t = setTimeout(() => { last.current = null; redraw(); }, GRACE_MS);
    return () => clearTimeout(t);
  }, [live?.sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // asking: 앱을 막 켜 내 Mac 목록을 아직 받지 못함(Mac 이 없거나 꺼진 것이 아니에요). 연결이 막혀 오지 않을 것이면 거짓(뼈대를 거둠)
  // gen: 보낼 Mac 이 (다시) 켜질 때마다 오름(remote.macGen). 같은 Mac 이 다시 시작돼도 오르므로 목록을 다시 받는 데 씁니다.
  return { macs: remote.macs, mac: live || last.current, live: !!live, asking: macsComing(remote), gen: remote.macGen || 0, picked: remote.picked, off };
}

/**
 * 이 봇(botId)·작업(solo)의 화면을 맨 앞에서 보고 있다고 서버에 알려요: 화면에 이미 뜬 확인이 배너와 소리로 또 오지 않게(session.js see).
 * mac: 이 화면이 이어진 Mac 의 기기 번호. 비면(화면이 뒤에 있음·Mac 과 끊김·아직 받지 못함) 알리지 않아 알림이 그대로 와요.
 */
export function useSeeing(room, mac, { botId, solo }) {
  useEffect(() => (mac ? room.see?.({ mac, ...(solo ? { solo } : { botId }) }) : undefined), [room, mac, botId, solo]);
}

/** Mac이 없거나 꺼져 있을 때 화면 위의 띠. 고른 Mac만 꺼져 있고 다른 Mac이 켜져 있으면 [다른 Mac]도 둬요. 어느 Mac 인지는 위의 "실행할 Mac" 줄이 말하고, 여기서는 'Mac 꺼짐' 한마디만(D-39). */
export function MacBanner({ remote, macs, mac, off = false }) {
  const { t } = useT();
  const [pick, setPick] = useState(false);
  if ((mac && !off) || remote.listed === false) return null;
  const pickedOff = !mac && remote.picked && !macs.some((m) => m.sid === remote.picked && m.online) && macs.some((m) => m.online);
  return (
    <div className="mac-banner" role="status">
      <span className="mac-banner-icon" aria-hidden="true"><Icon.Laptop size={18} /></span>
      <span className="mac-banner-text">
        <b>{off ? t('mobile.aiParts.macOffPhone') : t(macWhy(remote))}</b>
        {off || (!pickedOff && !macs.length) ? <span>{t(off ? 'mobile.aiParts.macSetting' : 'mobile.aiParts.noMacSub')}</span> : null}
      </span>
      {pickedOff ? <button type="button" className="btn sm" onClick={() => setPick(true)}>{t('bots.st.otherMac')}</button> : null}
      <MacSheet open={pick} remote={remote} macs={macs} onClose={() => setPick(false)} />
    </div>
  );
}

// 꺼진 Mac 은 마지막으로 쓴 때도: 이름이 같은 Mac 이 여럿이어도 가려져요
const macHint = (t, m) => (m.online ? t('chat.fmt.aiOnline') : m.lastSeen ? t('mobile.aiParts.macLastUsed', { when: shortWhen(m.lastSeen) }) : t('chat.fmt.aiOffline'));

export function MacSheet({ open, remote, macs, onClose }) {
  const { t } = useT();
  const choose = (sid) => { remote.pickMac(sid); onClose(); };
  return (
    <Sheet open={open} onClose={onClose} title={t('mobile.aiParts.sendMac')}>
      <Section>
        {remote.own ? null : <Choice name="mac" onSame={onClose} checked={!remote.picked} onChange={() => choose(null)} label={t('account.profile.auto')} hint={t('mobile.aiParts.autoHint')} />}
        {macs.map((m) => (
          <Choice key={m.sid} name="mac" onSame={onClose} checked={remote.picked === m.sid} onChange={() => choose(m.sid)} label={m.device || 'Mac'} hint={macHint(t, m)} />
        ))}
      </Section>
    </Sheet>
  );
}

/** 이 대화의 일을 할 Mac 의 이름(⋯ 안의 줄에). 꺼져 있어도 어느 Mac 인지(꺼졌다는 말은 머리 아래 띠에) */
export const macPicked = (t, { remote, macs, mac }) => {
  const name = mac?.device || remote.aim || macs.find((m) => m.sid === remote.picked)?.device || t(macs.some((m) => m.online) ? macWhy(remote) : 'mobile.aiParts.noMacOn');
  return !remote.picked && mac ? `${name} · ${t('account.profile.auto')}` : name;
};

/**
 * 에이전트 목록의 첫 줄(B7): 기기 그림에 연결 점과 이름, 오른쪽 끝에 고르기 표시. Mac 알약·가운데 빈 상자 대신 이 줄 하나예요.
 * 누르면 Mac 시트: 꺼져 있으면 까닭 한 줄과 Mac 연결 안내, Mac 이 여럿이면 보낼 Mac 고르기. 하나뿐인 Mac 이 켜져 있으면 고를 것이 없어 누르지 않아요. 사용 한도는 머리의 고리에서만(소유자 결정 2026-12-24).
 */
/** lost: 폰이 서버와 끊긴 동안. Mac 이 꺼졌는지 알 수 없어 꺼졌다고 하지 않고 보던 이름을 그대로 둬요(초록 점만 꺼짐) */
export function MacLine({ remote, macs, mac, off = false, lost = false, onGuide = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const seen = useRef('');
  if (mac && !off && !lost) seen.current = mac.device || t('mobile.aiParts.myMac');
  const on = !!mac && !off && !lost;
  const pickedOff = !off && !mac && remote.picked && macs.some((m) => m.online);
  const pickedName = macs.find((m) => m.sid === remote.picked)?.device || 'Mac';
  const name = off ? t(macWhy(remote)) : mac ? (mac.device || t('mobile.aiParts.myMac'))
    : pickedOff ? `${pickedName} · ${t('chat.fmt.aiOffline')}` : t(macWhy(remote));
  const status = t(on ? 'bots.connStatus.ok' : 'chat.fmt.notConnected');
  const why = on || pickedOff ? '' : off ? t('mobile.aiParts.macSetting') : !macs.length ? t('mobile.aiParts.noMacSub') : ''; // 꺼진 것뿐이면 'Mac 꺼짐' 한마디로 충분해요(D-39)
  const close = () => setOpen(false);
  const choose = (sid) => { remote.pickMac(sid); close(); };
  const many = macs.length > 1 || pickedOff;
  const face = <><span className="side-mark plain" aria-hidden="true"><Icon.Laptop size={21} />{on ? <i className="side-on" /> : null}</span><span className="side-name">{name}</span>{many || !on ? <Icon.UpDown size={18} className="side-updown" /> : null}</>;
  if (lost) return <span className="side-row side-device"><span className="side-mark plain" aria-hidden="true"><Icon.Laptop size={21} /></span><span className="side-name">{seen.current || t('mobile.mac.unknown')}</span></span>;
  if (on && !many) return <span className="side-row side-device">{face}</span>;
  return (
    <>
      <button type="button" className="side-row side-device" aria-haspopup="dialog" aria-expanded={open} aria-label={t('mobile.aiParts.chipAria', { name, status })} onClick={() => { haptic('tap'); setOpen(true); }}>
        {face}
      </button>
      <Sheet open={open} onClose={close} title={t(many ? 'mobile.aiParts.sendMac' : 'mobile.aiParts.myMac')}>
        {why ? <p className="sheet-note">{why}</p> : null}
        {many ? (
          <Section>
            <Choice name="mac" onSame={close} checked={!remote.picked} onChange={() => choose(null)} label={t('account.profile.auto')} hint={t('mobile.aiParts.autoHint')} />
            {macs.map((m) => <Choice key={m.sid} name="mac" onSame={close} checked={remote.picked === m.sid} onChange={() => choose(m.sid)} label={m.device || 'Mac'} hint={macHint(t, m)} />)}
          </Section>
        ) : null}
        {!on && !pickedOff && onGuide ? <Section><NavRow icon="Laptop" title={t('mobile.mac.guide')} onClick={() => { close(); onGuide(); }} /></Section> : null}
      </Sheet>
    </>
  );
}

// ---------- 한 범위의 기록과 진행

/**
 * 한 범위의 기록·진행(aiFeed.js 의 ScopeFeed). 화면이 열려 있는 동안 듣고, 닫히면 Mac에 그만 본다고 알립니다.
 * 쓰던 글·첨부와 보내지 못한 줄은 aiDraft.js 에 작업마다 두어, 나갔다 와도 남아요.
 * onAway(mac): 보낸 내 말이 지금 보지 않는 Mac 으로 가서 화면에서 빠졌어요
 * @param {{ room: object, remote: object, scope: {kind:'solo',key:string}|{kind:'room',roomId:number}, userId?: number, onAway?: Function }} o
 */
export function useAiScope({ room, remote, scope, userId = 0, onAway = null }) {
  const scopeKey = scope.kind === 'solo' ? `solo:${scope.key}` : `room:${scope.roomId}`;
  const draft = aiDraft(room, userId, scopeKey);
  keepReviewNotes(room, userId, scopeKey);
  const feed = useMemo(() => { const f = new ScopeFeed({ remote, room, scope }); draft.follow(f); return f; }, [remote, room, scopeKey, draft]);
  useEffect(() => { feed.onAway = (sid) => onAway?.(sid); });
  const failed = useSyncExternalStore(draft.subscribe, draft.failedSnapshot, draft.failedSnapshot);
  const checking = useSyncExternalStore(draft.subscribe, draft.checking, draft.checking);
  const unsure = useSyncExternalStore(draft.subscribe, draft.unsure, draft.unsure);
  useEffect(() => (unsure ? watchUnsure({ draft, feed }) : undefined), [unsure, draft, feed]);
  const notes = useReviewComments(scopeKey);
  useEffect(() => { draft.pruneNotes(notes); }, [draft, notes]);
  const [state, setState] = useState(feed.state);
  useEffect(() => {
    setState(feed.state);
    const off = feed.subscribe(setState);
    feed.start();
    return () => { off(); feed.stop(); };
  }, [feed]);
  // reload: 당겨서 새로고침(U-119). 읽지 못하면 던져요(보이던 기록은 그대로, 까닭은 problem 줄).
  const reload = useCallback(async () => {
    if (!remote.mac) throw Object.assign(new Error('offline'), { code: 'offline' });
    await feed.load();
    if (feed.state.problem) throw new Error(feed.state.problem);
  }, [feed, remote]);
  const drop = useCallback((id) => { const undo = draft.saved(id); feed.drop(id); draft.drop(id); return undo; }, [feed, draft]); // 돌려주는 함수로 되살림(되돌리기)
  const dropTag = useCallback((tag) => { feed.dropTag(tag); draft.dropTag(tag); }, [feed, draft]);
  const entries = useMemo(() => withFailed(withWholes(state.entries, state.wholes), failed, !!state.asked, state.skew), [state.entries, state.wholes, failed, state.asked, state.skew]);
  const macSid = feed.from || ''; // 받아 둔 조각은 그 Mac 의 것(다른 Mac 의 같은 번호와 섞지 않게)
  const turnData = useMemo(() => ({ key: `${scopeKey}|${macSid}`, part: feed.partData, entry: feed.loadEntry }), [feed, scopeKey, macSid]);
  return { ...state, entries, turnData, draft, checking, busy: state.live.on || !!state.activity, load: feed.load, reload, loadOlder: feed.loadOlder, send: feed.send, stop: feed.stopRun, drop, dropTag, cancelQueued: feed.cancelQueued, attachStore: feed.attach, stopTask: feed.stopTask, limitAction: feed.limitAction, steerQueued: feed.steerQueued, sendQueued: feed.sendQueued };
}

/** [전체 보기]로 받은 줄(wholes: 줄 번호 → { of, e })을 그 자리에 */
// 줄인 칸(글·조각·잘림 표시)만 받은 줄의 것으로, 되돌리기·넘겨받은 요청처럼 뒤에 바뀌는 칸은 늘 지금 줄의 것으로 그려요.
// 받은 뒤 그 줄이 바뀌었으면(shortSig 다름) 받은 줄은 쓰지 않아요(폰이 다시 [전체 보기]를 보임)
export const withWholes = (entries, wholes) => (wholes?.size ? entries.map((e) => {
  const got = wholes.get(String(e.id));
  if (!got?.e || !e.more || got.of !== shortSig(e)) return e;
  const out = { ...e, more: false };
  for (const k of wholeKeys(e)) { if (got.e[k] === undefined) delete out[k]; else out[k] = got.e[k]; }
  return out;
}) : entries);

// ---------- 기록 줄과 진행 칸

// 답에는 이름·시각 줄을 두지 않아요(설계 agent-activity P5, Mac 과 같음): 누구의 대화인지는 머리글의 플랫폼 이름이, 시각은 내 말 아래가 알려요.

// 스스로 이어 답한 차례 위의 조용한 한 줄 "‘폰 화면 점검’ 끝남 · 4분 12초 ›"(설계 agent-activity P3): 누르면 작업 시트
function AutoNote({ e }) {
  const list = useContext(TasksOpen);
  const board = useContext(BoardList);
  const openAgent = useContext(AgentOpen);
  const text = autoNote(e, board);
  // 끝난 보조 에이전트가 하나면 그 상세 화면으로 바로, 여럿이거나 모르면 작업 시트(설계 agent-activity P4)
  const one = openAgent ? autoNoteAgent(e, board) : null;
  const open = one ? () => openAgent(agentRefOfTask(one)) : list;
  return open
    ? <button type="button" className="ai-auto-note link" onClick={() => { haptic('select'); open(); }}><Icon.Bot size={13} /><span>{text}</span><Icon.Right size={12} /></button>
    : <p className="ai-auto-note"><Icon.Bot size={13} /><span>{text}</span></p>;
}
const BoardList = React.createContext([]); // 작업판 줄(끝남 줄의 걸린 시간에 씀)

// 차례 사이 편집 묶음의 줄들(답 카드 안·답 없이 남은 회색 줄 안): "‘폰 화면 점검’이 파일 2개를 고쳤어요 · a.mjs, b.mjs". 되돌리기는 Mac 에서만(폰은 보기만).
function BgEditList({ items }) {
  return <ul className="ai-bg-edit-list">{items.map((x) => <li key={x.id}>{bgEntryText(x)}</li>)}</ul>;
}

// 답 없이 남은 차례 사이 편집(결정 D2): 회색 한 줄 "파일 9개가 바뀌었어요 ›", 누르면 묶음별 글
function BgEditsLine({ e }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const sum = bgSummary(e.items);
  return (
    <div className={`ai-bg-edits${open ? ' open' : ''}`}>
      <button type="button" className="ai-bg-edits-head" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>
        <Icon.Edit size={13} className="ai-kind" /><span className="ai-bg-edits-text"><span>{t('ai.tasks.filesChanged', { n: sum.n })}</span>{sum.tasks.map((x, i) => <span key={i}>{i ? `, ${x}` : ` · ${x}`}</span>)}</span><Icon.Chevron open={open} size={12} />
      </button>
      {open ? <BgEditList items={e.items} /> : null}
    </div>
  );
}

const FileChip = ({ name }) => <span className="ai-file"><Icon.Clip size={12} /><FileName name={name} /></span>;
/** 내가 보낸 그 밖의 파일(PDF·코드·문서): 이 폰에 있으면(blob) 그것을, 없으면 Mac 이 주는 것(doc, ai.sentFile)을 눌러 열어요. 둘 다 아니면(옛 Mac·지난 기록) 이름만 */
function SentFile({ f, r, toast }) {
  const remote = useAiRemote();
  const view = useFileView(toast);
  const mac = !!f.doc && !!remote?.ai?.sentFile;
  if (!f.blob && !mac) return <FileChip name={f.name} />;
  const open = () => view.open(f.blob ? async () => ({ blob: f.blob, name: f.name }) : (progress, signal) => remote.ai.sentFile(JSON.parse(r), progress, signal), f.name, f.size ?? f.blob?.size);
  return <><button type="button" className="ai-file open" onClick={open}><Icon.Clip size={12} /><FileName name={f.name} /></button>{view.shown}</>;
}
/** 말풍선 안의 보낸 파일(사진·동영상은 말풍선 밖 SentPics). i: 그 말의 몇 번째 파일인지(Mac 에 청할 자리) */
function Files({ e, where, toast }) {
  const list = (e.files || []).map((f, i) => ({ f, i })).filter(({ f }) => !isSentShot(f));
  if (!list.length) return null;
  return <span className="ai-files">{list.map(({ f, i }) => <SentFile key={i} f={f} r={sentPic(where, e.id, i, f).r} toast={toast} />)}</span>;
}
/** 내가 보낸 사진(where: 'solo:<작업>'·'room:<번호>'): 이 폰에 있는 것(blob)이나 Mac 이 줄여 주는 것(pic)을 작은 사진으로(Mac 처럼 말풍선 밖). 옛 Mac 은 이름만 알려 줘 말풍선 안에 이름으로 둬요 */
const isSentPic = (f) => !!f.image && !!(f.blob || f.pic);
/** 내가 보낸 동영상: 이 폰에 있는 것(blob)이나 Mac 이 첫 장면과 내용을 주는 것(film). 사진처럼 말풍선 밖에 첫 장면·재생 표시·길이로(카카오톡처럼) */
const isSentFilm = (f) => !f.image && (!!f.film || (!!f.blob && videoAttachment(f)));
const isSentShot = (f) => isSentPic(f) || isSentFilm(f);
const picItem = (row, x) => ({ ...x, row, key: `${row}|${x.f.id}` });
/** 넘겨 볼 그림 하나 { f: { id, name }, r?: Mac 에 청할 참조, blob?: 이 폰에 있는 것 } */
const sentPic = (where, entryId, i, { name, blob }) => {
  const r = JSON.stringify({ ...(where.startsWith('room:') ? { roomId: Number(where.slice(5)) } : { key: where.slice(5) }), entryId, i });
  return { f: { id: r, name }, r, blob };
};
const toolPic = (r) => ({ f: { id: r, name: '' }, r });
function SentPics({ e, where, toast = null }) {
  const cells = (e.files || []).flatMap((f, i) => (isSentPic(f) ? [{ pic: picItem(e.id, sentPic(where, e.id, i, f)) }] : isSentFilm(f) ? [{ film: { f, r: sentPic(where, e.id, i, f).r, key: `${e.id}|film|${i}` } }] : []));
  if (!cells.length) return null;
  const list = cells.flatMap((c) => (c.pic ? [c.pic] : []));
  return <PicRow className={`ai-sent${cells.length === 1 ? ' one' : ''}`} list={list} cells={cells} draw={(x, onOpen, tile) => <SentPic key={x.key} f={{ name: x.f.name, blob: x.blob }} r={x.r} tile={tile} onOpen={onOpen} />}
    film={(x, tile) => <SentFilm key={x.key} f={x.f} r={x.r} tile={tile} toast={toast} />} />;
}
/** 보낸 동영상 한 칸: 첫 장면(이 폰에 있으면 여기서, 아니면 Mac 이 읽어 줌) · 재생 표시 · 길이. 누르면 틀어요(이 폰에 없으면 Mac 에서 받는 동안 기다림) */
function SentFilm({ f, r, tile = false, toast }) {
  const { t } = useT();
  const remote = useAiRemote();
  const id = `sent-${imageKey(remote, r)}`;
  const [, setGot] = useState(0);
  useEffect(() => {
    if (f.blob) { void readLook(id, f.blob); return undefined; }
    if (!f.film || !remote?.ai?.sentLook || lookNow(id)) return undefined;
    let alive = true;
    sentLook(remote, r).then((saved) => { if (alive && saved) { lookNow(id, saved); setGot((n) => n + 1); } }, () => {});
    return () => { alive = false; };
  }, [id, f.blob, f.film, remote, r]);
  const look = useLook(id);
  const [view, setView] = useState(null); // 보기 화면에 넘길 파일 { name, blob? , loading?, part?: 받은 만큼 0~1 }
  const alive = useRef(true);
  const leave = useRef(null); // 받는 중인 것을 그만 봄(닫기·화면에서 빠짐)
  useEffect(() => () => { alive.current = false; leave.current?.(); }, []);
  const close = () => { leave.current?.(); leave.current = null; setView(null); };
  const open = async () => {
    haptic('tap');
    if (f.blob) { setView({ name: f.name, blob: f.blob, size: f.blob.size }); return; }
    setView({ name: f.name, loading: true, size: f.size, part: 0 });
    try {
      if (!remote?.ai?.sentVideo) throw new Error(t('mobile.aiParts.imgOnMac'));
      const got = sentVideo(remote, r, (part) => { if (alive.current) setView((v) => (v?.loading ? { ...v, part } : v)); });
      leave.current = got.leave;
      const blob = await got.wait;
      leave.current = null;
      if (alive.current) setView((v) => (v ? { name: f.name, blob, size: blob.size } : v));
    } catch (e) {
      leave.current = null;
      if (!alive.current || e?.code === 'aborted') return;
      setView(null);
      toast?.(errorText(e), 'bad');
    }
  };
  const size = f.size != null ? fileSize(f.size) : f.blob ? fileSize(f.blob.size) : '';
  return (
    <>
      <button type="button" className={`video-card${tile ? ' tile' : ''}`} aria-label={t('mobile.message.videoAria', { name: f.name, size })} onClick={open}>
        {look ? <img src={look.url} alt="" draggable={false} /> : null}
        <span className="video-play" aria-hidden="true"><Icon.Play size={18} /></span>
        {look?.seconds || size ? <em aria-hidden="true">{look?.seconds ? videoTime(look.seconds) : size}</em> : null}
      </button>
      {view ? <FileViewer file={view} onClose={close} /> : null}
    </>
  );
}
function SentPic({ f, r, tile = false, onOpen }) {
  const { t } = useT();
  const { src, failed } = useSmallImage(r, f.blob);
  const [bad, setBad] = useState(false); // 이 폰이 풀지 못하는 그림
  if ((failed || bad) && tile) return <span className="ai-image missing" role="img" aria-label={f.name}><Icon.Image size={20} /></span>; // 묶음의 한 칸: 칸을 채운 그림 표시(Mac 과 같음)
  if (failed || bad) return <FileChip name={f.name} />;
  if (!src) return <span className="ai-image wait" role="img" aria-label={t('mobile.aiParts.imgLoading')} />;
  return <button type="button" className="ai-image" data-pic={r} aria-label={f.name} onClick={() => { haptic('select'); onOpen(); }}><img src={src} alt="" onError={() => setBad(true)} /></button>;
}

// 끝난 차례의 일: Mac 이 줄인 조각(e.parts)을 보내 줬으면 Mac 처럼 글은 모두, 한 일은 한 줄(자세히는 단계 줄)로, 옛 Mac·옛 기록(조각 없음)은 지금까지처럼 한 일 요약(note) 한 줄로 그립니다.
// 일하는 중에 끼워 넣은 말로 나눈 차례(@app/lib/steerOrder.js)의 마지막 줄은 앞 묶음에서 일을 이미 그렸으면 요약 한 줄을 다시 두지 않아요.
// 펼친 단계의 나머지는 그 줄의 자리(StepSrc)로 Mac 에서 받아요(stepData.js)
function Work({ e, ai, me, mode }) {
  const src = useEntrySrc(e);
  if (e.parts?.length) return <StepSrc.Provider value={src}><TurnParts foldKey={foldOf(e)} parts={e.parts} mode={mode} dropped={e.partsDropped || 0} ai={ai} me={me} /></StepSrc.Provider>;
  if (!e.note || e.turnParts?.length) return null;
  return e.type === 'error' ? <p className="ai-note"><Icon.Tool size={13} /> {e.note}</p>
    : <p className="ai-note">{noteBad(e) ? <Icon.Info size={13} className="ai-tool-bad" /> : <Icon.Check size={13} className="ai-tool-ok" />} {e.note}</p>;
}

// 대화 요약본(Claude 이어 쓰기 요약문, 내 말 줄의 compact): 말풍선 대신 보조 에이전트 화면과 같은 접힌 구분 줄(Mac 과 같음). 누르면 요약 원문을 펼쳐요.
function CompactEntry({ e }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const text = String(e.text || '').trim();
  // 펼친 요약 원문은 고르고 복사할 수 있게(selectable). Mac 이 글을 상한에서 잘라 보냈으면(cut) 내 말 말풍선처럼 끝에 '…앞부분만 보여요'.
  const body = text ? <><span className="selectable">{text}</span>{e.cut ? <span className="ai-cut">{t('mobile.aiParts.cut')}</span> : null}</> : '';
  return <div className="ai-compact-line"><Rule label={t('ai.agentLog.compacted')} body={body} open={open} onToggle={() => setOpen((v) => !v)} /></div>;
}

/** 답 글을 복사하고 알림 줄로 알려요 */
/** 길게 눌러도 답의 메뉴가 뜨지 않는 자리: 단추·링크·펼치는 줄·코드 상자(제 할 일이 있거나 글을 바로 골라요) */
export const holdsOwn = (el) => !!el?.closest?.('button, a, summary, pre, input, textarea, [role="button"]');

async function copyAnswer(text, toast, t) { const ok = await copyText(text); toast?.(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); }

/**
 * 길게 누른 줄의 메뉴. 지난 답: [복사] · [글 골라 복사](같은 시트에서 그 답을 골라지는 글로 보여요).
 * 내 말(held.mine, Mac 의 말풍선 아래 줄과 같은 일): [복사] · [글 골라 복사] · [수정해서 보내기](canEdit(e)) · [여기서부터 다시](checkRewind(e) 가 된다고 한 때만, onRewind)
 */
function HeldAnswer({ held, onClose, me, toast, canEdit = null, onEdit = null, checkRewind = null, onRewind = null }) {
  const { t } = useT();
  const [pick, setPick] = useState(false);
  const [check, setCheck] = useState(null); // { id, can, files, legacy, stops }
  const last = useRef(held);
  if (held) last.current = held; // 닫히는 동안은 마지막 내용 그대로
  useEffect(() => { if (held) setPick(false); }, [held]);
  const mine = held?.mine || null;
  useEffect(() => {
    setCheck(null);
    if (!mine || !checkRewind) return undefined;
    let live = true;
    checkRewind(mine).then((c) => { if (live && c) setCheck({ ...c, id: mine.id }); }, () => {}); // 되는지 모르면 두지 않아요
    return () => { live = false; };
  }, [mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = held || last.current;
  const sm = shown?.mine || null;
  return (
    <Sheet open={!!held} onClose={onClose} title={pick ? t('mobile.aiParts.pickCopy') : shown?.when || t('mobile.parts.menu')}>
      {pick ? <div className="held-pick selectable"><Fence where="ai-pick" id={shown.text}>{sm ? <p className="held-pick-text">{shown.text}</p> : <Markdown html conversation text={shown.text} names={[]} me={me?.name} />}</Fence></div> : <>
        {shown?.text ? <SheetAction icon="Copy" onClick={() => { onClose(); void copyAnswer(shown.text, toast, t); }}>{t('ai.task.copy')}</SheetAction> : null}
        {shown?.text ? <SheetAction icon="TextPick" onClick={() => setPick(true)}>{t('mobile.aiParts.pickCopy')}</SheetAction> : null}
        {sm && onEdit && canEdit?.(sm) ? <SheetAction icon="Edit" onClick={() => { onClose(); onEdit(sm); }}>{t('ai.chat.editSend')}</SheetAction> : null}
        {sm && onRewind && check?.id === sm.id && check.can ? <SheetAction icon="Refresh" sub={t('ai.chat.rewindTip')} onClick={() => { onClose(); onRewind(sm, check); }}>{t('ai.chat.rewindHere')}</SheetAction> : null}
      </>}
    </Sheet>
  );
}

// 답 아래의 참고 자료(Mac 의 Sources 와 같은 칩): 웹 주소는 눌러 열고, 파일은 그 대화의 폴더에서 폰으로 받아 열어요(파일을 여는 Mac 만, macFiles.jsx). 찾아본 말과 옛 Mac 의 파일은 글로만
const REF_MARK = { url: Icon.Out, file: Icon.Doc, search: Icon.Search };
const openRef = (u) => { haptic('tap'); window.room.openExternal?.(u); };
function EntryRefs({ refs }) {
  const { t } = useT();
  const mac = useMacFileOpen();
  const items = useMemo(() => (Array.isArray(refs) && refs.length ? sourceItems(refs) : []), [refs]);
  if (!items.length) return null;
  return (
    <div className="ai-refs">
      <span className="ai-refs-label">{t('ai.chat.sources')}</span>
      {items.map((it) => {
        const Mark = REF_MARK[it.kind];
        const label = it.context ? t('misc.sources.context', it.context) : it.label;
        const inner = <>{Mark ? <Mark size={12} /> : null}<span>{label}</span></>;
        if (it.kind === 'url') return <a key={it.text} className="ai-ref" {...externalLinkProps(it.text, openRef)}>{inner}</a>;
        if (it.kind === 'file' && mac) {
          const { path, line, end } = splitLineRef(it.text); // a.js:12·a.js:3-9·#L12 는 그 줄로(Mac 과 같게)
          return <button key={it.text} type="button" className="ai-ref" onClick={() => mac.open({ path }, path.split('/').pop() || path, line, end)}>{inner}</button>;
        }
        return <span key={it.text} className="ai-ref selectable" aria-label={it.kind === 'search' ? t('misc.sources.search', { text: it.text }) : undefined}>{inner}</span>;
      })}
    </div>
  );
}

/** 기록 한 줄: 내 말은 오른쪽 말풍선, AI 답은 카드, 오류는 빨간 카드, 세션·셸 알림은 가운데 작은 줄, 대화 요약본은 접힌 구분 줄 */
// 작업 공간 채널의 작업 카드 줄(제안·결과·기준 문서·답·조사·판정·옛 맡긴 일)은 WorkCards.jsx 가 Mac 과 같은 모양으로 그려요
export const AiEntry = React.memo((props) => <Fence where="ai-entry" id={props.e.id}>{WORK_TYPES.has(props.e.type) ? <WorkEntry e={props.e} working={props.working} toast={props.toast} /> : <EntryBody {...props} />}</Fence>);
// unanswered: "답을 받지 못했어요"(Mac entryFlags 와 같은 규칙, aiState.js unansweredMine) · onShare(text): 홈 대화 답의 [공유] · onOmitShell(id): 명령 결과를 다음 요청에서 빼기 · dm: 작업 공간이 다이렉트 메시지의 것인지(채널 정보 줄의 말)
function EntryBody({ e: entry, ai, me, where = '', onRetry, onDrop, onAgain = null, onResearch = null, note = null, toast = null, last = true, onHold = null, offline = false, limitCard = false, unanswered = false, onShare = null, onOmitShell = null, dm = null, extra: given = null }) {
  const { t } = useT();
  // 알릴 내용 없이 끝난 Codex 자동화(quiet): Mac 이 보낸 글은 Mac 언어라, 이 폰 언어의 한 줄로 그려요(표시를 모르는 옛 폰은 그 글을 그대로 보임).
  const e = entry.type === 'ai' && entry.quiet ? { ...entry, text: t('agents.codex.quietRun') } : entry;
  const when = e.at ? clockOf(e.at) : '';
  const took = e.took >= 1000 ? spent(e.took) : ''; // 걸린 시간(답 아래 시각 옆)
  // 답 글 복사: 마지막 답에만 아래에 복사 아이콘과 시각(DP-55). 지난 답은 채널의 글처럼 길게 누르면 메뉴(onHold, AiChat 의 시트)로 복사해요.
  // 그 글은 기본 글 고르기를 꺼 둬요(.hold): 글 고르기와 시트가 함께 뜨지 않게, 고르기는 시트의 [글 골라 복사]에서. 화면 읽기로는 숨은 [복사] 단추로 찾아요.
  // onAgain(마지막 답에만): 복사 옆 ↻ 로 마지막 요청을 다시 보내요(Claude 앱·Mac 의 답 아래 줄과 같음).
  // more: 이 답으로 할 일(작업 공간의 결정 부탁하기·질문에 답하기·채널에 공유). 지난 답에도 있어요(확정 시안 23).
  const copyRow = (text, more = null) => ((last && (text || onAgain)) || more ? <div className="ai-actions">
    {last && text ? <IconButton icon="Copy" size={18} label={t('ai.task.copy')} onClick={() => { void copyAnswer(text, toast, t); }} /> : null}
    {last && onAgain ? <RefreshButton size={18} label={t('ai.chat.retry')} onClick={onAgain} /> : null}
    {last && (when || took) ? <span className="ai-actions-time">{[when, took].filter(Boolean).join(' · ')}</span> : null}
    {more}
  </div> : null);
  // 내 말도 길게 누르면 메뉴(Mac 말풍선 아래의 [수정해서 보내기]·[여기서부터 다시]와 복사). 보내는 중·보내지 못한 줄은 제 표시(↻ | ✕)가 있어 두지 않아요
  const mine = e.type === 'me';
  const answer = mine || e.type === 'ai' ? e.text : e.said;
  const holding = () => onHold(mine ? { text: answer || '', when, mine: e } : { text: answer, when });
  const hold = useLongPress(holding, { skip: holdsOwn });
  const canHold = !last && !!onHold && !!answer;
  const held = canHold ? hold : {};
  const card = `ai-card${canHold ? ' hold' : ''}`;
  const heldCopy = canHold ? <button type="button" className="sr-only" onClick={holding}>{t('mobile.aiParts.answerMenu')}</button> : null;
  const mineHold = mine && canHold && !e.local && !e.failed; // 내 말: 보내는 중·보내지 못한 줄은 제 표시(↻ | ✕)가 있어 두지 않아요
  // 홈 대화 답의 [공유](Mac 답 아래 줄과 같음): 이 답으로 할 일(extra) 앞에 둬요
  const shareBtn = onShare && e.type === 'ai' && e.text?.trim() ? <IconButton icon="Share" size={18} label={t('chat.soloShare.open')} onClick={() => onShare(e.text)} /> : null;
  const extra = shareBtn ? (x) => <>{shareBtn}{given ? given(x) : null}</> : given;
  // 바뀐 파일 카드: 멈추거나 실패한 답에도(Mac 과 같음)
  const changedCard = e.changed || e.bgEdits ? <ChangedCard e={e} between={e.bgEdits ? bgSummary(e.bgEdits, Array.isArray(e.changedNames) ? e.changedNames : []).n : 0} more={e.bgEdits ? <BgEditList items={e.bgEdits} /> : null} /> : null;
  const mode = useAiView(); // 끝난 차례를 보이는 방식(간단히·자세히), 이 폰 하나에 한 값
  const turnData = useContext(TurnData);
  const whole = turnData && !e.local ? (x) => turnData.entry(String(x.id ?? '').replace(/~\d+$/, '')) : null; // [전체 보기]: Mac 이 더 가진 줄(more)을 온 줄로
  if (e.type === 'me' && e.compact) return <CompactEntry e={e} />;
  if (e.type === 'me' && e.inCard && !unanswered) return null; // 질문 카드에 답으로 보여요(Mac 과 같음, 답을 받지 못했으면 그 표시와 함께 남겨요)
  if (e.type === 'me') {
    const asking = !!e.back && !offline; // 답만 끊겨 갔는지 확인하는 중: 아직 실패가 아니라 보내는 중으로 보여요
    const failed = !!e.failed && !asking;
    const pictures = !!e.files?.length && e.files.every(isSentShot); // 사진·동영상만 보낸 말은 빈 말풍선을 두지 않아요
    const bubble = e.text || e.quotes > 0 || !pictures;
    return (
      <div className={`ai-row me${failed ? ' failed' : ''}${mineHold ? ' hold' : ''}`}>
        <div className="ai-mine" {...(mineHold ? hold : {})}>
          {/* 파일을 붙인 말은 보내는 동안 입력칸 타일의 고리가 진행을 보여요: 말풍선 옆에는 같은 폭의 빈자리만(도는 표시가 둘 셋 겹치지 않게) */}
          {e.local && !e.sent && !e.failed && !e.back && e.tiles ? <span className="send-state" aria-hidden="true" /> : e.failed || (e.local && !e.sent) ? <SendState failed={failed} blocked={!onRetry || !!e.back} onRetry={() => onRetry?.(e)} onDiscard={onDrop ? () => dropped(toast, t, onDrop(e.id)) : null} /> : when ? <time className="ai-when">{when}</time> : null}
          {bubble ? <div className="ai-bubble selectable">
            <Files e={e} where={where} toast={toast} />
            {e.quotes > 0 ? <SentQuotes e={e} more={e.more && whole ? <WholeLink load={() => whole(e)} /> : null} /> : null}
            {e.text ? <span className="ai-bubble-text"><SaidText text={e.text} ai={ai} /></span> : null}
            {e.cut ? <span className="ai-cut">{t('mobile.aiParts.cut')}</span> : null}
          </div> : <SentPics e={e} where={where} toast={toast} />}
        </div>
        {bubble ? <SentPics e={e} where={where} toast={toast} /> : null}
        {e.steered || e.scheduled ? <span className="ai-meta">{[e.steered && t('ai.chat.steered'), e.scheduled && t('ai.chat.scheduledRun')].filter(Boolean).join(' · ')}</span> : null}
        {e.desk ? <span className="ai-me-note">{t('ai.chat.deskSent')}</span> : null}
        {unanswered ? <span className="ai-me-note"><Icon.Info size={13} />{t('ai.chat.unanswered')}</span> : null}
        {failed ? <SendNote code={e.failedCode} error={e.failed} /> : null}
        {extra ? extra(e) : null}
        {mineHold ? heldCopy : null}
      </div>
    );
  }
  // 일하는 중에 내 말을 끼워 넣은 차례에서 그 말 앞까지 한 일(Mac 과 같은 자리). 답·바뀐 파일은 차례의 마지막 줄에 그대로.
  // 첫 끼워 넣은 말의 자리가 앞에서 뺀 단계 안이면 일 없이 "앞의 N단계 생략" 한 줄만(말풍선 위에)
  if (e.type === 'aiSteps') {
    return <div className="ai-row ai"><div className="ai-card">{e.parts?.length ? <Work e={e} ai={ai} me={me} mode={mode} /> : e.partsDropped > 0 ? <p className="ai-step-dropped">{t('mobile.aiParts.dropped', { n: e.partsDropped })}{e.more && whole ? <WholeLink load={() => whole(e)} /> : null}</p> : null}</div></div>;
  }
  if (e.type === 'ai') {
    return (
      <div className="ai-row ai">
        <div className={card} {...held}>
          {/* 요청 없이 이어 온 답(Mac 과 같은 줄): 백그라운드 작업이 끝나 스스로 답함 → "‘X’ 끝남 · 4분 12초 ›" */}
          {e.auto === true ? <AutoNote e={e} /> : null}
          <Work e={e} ai={ai} me={me} mode={mode} />
          {/* 물은 자리를 모르는 질문(옛 Mac·앞에서 뺀 단계)은 일과 답 사이에. 자리를 아는 것은 일 안에 그려요(seatQuestions) */}
          {(e.questions || []).map((q) => <QuestionCard key={q.id} p={q} />)}
          {/* shownText: 끼워 넣은 말로 나눈 차례에서 앞 묶음에 이미 보인 답을 뺀 글(@app/lib/steerOrder.js). 복사는 원래 글 */}
          <Markdown html conversation text={e.shownText ?? e.text} names={[]} me={me?.name} />
          {e.cut ? <p className="ai-cut">{e.more && whole ? <WholeLink load={() => whole(e)} /> : t('mobile.aiParts.longCut')}</p> : null}
          <EntryRefs refs={e.refs} />
          {e.roomContext ? <ContextNote info={e.roomContext} dm={dm} /> : null}
          {e.stopped ? <p className="ai-tag-line">{t('ai.status.stopped')}</p> : e.partial ? <p className="ai-tag-line">{t('mobile.aiParts.partial')}</p> : null}
          {changedCard}
          {/* 도구 결과 그림은 낸 일 바로 아래 제자리에(TurnFlow·단계 줄). 여기는 흐름에 없는 것만: 옛 Mac(그림 수만 줌)과 앞에서 뺀 단계의 그림 */}
          <ToolImages refs={unplaced(e)} row={e.id} />
          {e.parts?.length || e.turnParts?.length ? null : (e.notices || []).map((n, i) => <p key={i} className={`ai-notice ${n.tone}`}>{n.text}</p>)}
          {note ? note(e) : null}
          {copyRow(e.text, extra ? extra(e) : null)}
          {heldCopy}
        </div>
      </div>
    );
  }
  if (e.type === 'bgEdits') return <div className="ai-row ai"><BgEditsLine e={e} /></div>;
  // ! 셸 줄(Mac 의 ShellEntry 와 같은 모양): 명령은 "!" 표시를 단 내 말 자리(명령 없이 출력만 온 기록은 빼고), 출력은 코드 상자, 아래 왼쪽에 끝난 모양 한 줄
  if (e.type === 'shell') {
    const running = e.state === 'running';
    const status = running ? t('ai.chat.shellRunning') : shellStatus(e) || t('ai.chat.shellDone');
    const bad = !running && (e.stopped || e.timedOut || (typeof e.exitCode === 'number' && e.exitCode !== 0));
    return (
      <div className="ai-row me ai-shell">
        {e.command ? <div className="ai-shell-cmd selectable"><span className="shell-mark" aria-hidden="true">!</span><span className="mono">{e.command}</span></div> : null}
        {e.output ? <pre className="ai-step-pre ai-shell-out selectable">{e.output}</pre> : null}
        {e.cut ? <p className="ai-cut">{e.more && whole ? <WholeLink load={() => whole(e)} /> : t('mobile.aiParts.longCut')}</p> : null}
        <span className="ai-meta">
          {running ? <Spinner small /> : bad ? <Icon.Info size={13} /> : <Icon.Check size={13} />}
          {[status, when].filter(Boolean).join(' · ')}
        </span>
        {!running ? <ShellAttach e={e} onOmit={onOmitShell} /> : null}
      </div>
    );
  }
  if (e.type === 'error' && e.stopped) {
    // 내가 멈춘 것은 오류가 아니라 Mac 처럼 회색 안내로, 멈추기 전까지 쓴 답(said)과 한 일 요약(note)은 그대로 둡니다. 글이 조각에 있으면(새 Mac) 쓴 자리에 그대로 보이고, said 는 복사할 글로만 써요.
    // 오래된 줄은 조각의 글이 첫머리만 올 수 있어요(cut). 온 글(said)이 더 길면 그것을 그려요(끼워 넣은 말로 나눈 줄은 그대로)
    const wrote = (e.parts || []).filter((p) => p.kind === 'text' && !p.sub);
    const saidAll = !!e.said && !e.turnParts && wrote.some((p) => p.cut) && e.said.length > wrote.reduce((n, p) => n + p.text.length + 2, 0);
    return (
      <div className="ai-row ai">
        <div className={card} {...held}>
          <Work e={saidAll ? { ...e, parts: e.parts.filter((p) => p.kind !== 'text' || p.sub) } : e} ai={ai} me={me} mode={mode} />
          {(e.questions || []).map((q) => <QuestionCard key={q.id} p={q} />)}
          {e.said && (saidAll || !(e.turnParts || e.parts || []).some((p) => p.kind === 'text')) ? <Markdown html conversation text={e.said} names={[]} me={me?.name} /> : null}
          {changedCard}
          <p className="ai-stop-line"><Icon.Info size={13} /> {e.text || t('mobile.aiParts.stopDefault')}</p>
          {copyRow(e.said)}
          {heldCopy}
        </div>
      </div>
    );
  }
  // 한도로 멈춘 줄: 빨간 오류 대신 조용한 한 줄(이어 가기는 입력칸 위 카드가 맡음, Mac 과 같음)
  // limitCard: 그 카드가 같은 말을 하며 떠 있는 동안에는 줄을 두지 않아요. 카드가 없어진 뒤에는 왜 멈췄는지 이 줄로 알아요(Mac 과 같음)
  // 실패하거나 한도로 멈춘 차례에서 묻고 답한 질문은 그 줄 위에 남아요(Mac 과 같음). 거기에 쓴 답은 말풍선으로 또 보이지 않아요(withCards)
  // 그때까지 쓴 글과 한 일도 그 줄 위에 남아요(Mac 과 같음)
  const asked = e.type === 'error' && (e.questions?.length || e.parts?.length || changedCard) ? <div className="ai-row ai"><div className="ai-card">{e.parts?.length ? <Work e={e} ai={ai} me={me} mode={mode} /> : null}{(e.questions || []).map((q) => <QuestionCard key={q.id} p={q} />)}{changedCard}</div></div> : null;
  if (e.type === 'error' && e.limit && limitCard) return asked;
  if (e.type === 'error' && e.limit) {
    return <>{asked}<div className="msg-system ai-limit-row"><span><Icon.Clock size={13} />{limitLine(e.limit.resetAt)}</span></div></>;
  }
  if (e.type === 'error') {
    return (
      <>{asked}<div className="ai-row ai">
        <div className="ai-card danger" role="alert"><p className="ai-err"><Icon.Info size={15} />{e.login ? t('mobile.aiParts.loginOnMac', { name: aiName(e.login) }) : e.text || t('mobile.aiState.runFailed')}</p>
          {/* 실패의 자세한 글(Mac 이 보낸 detail): Mac 의 오류 카드와 같이 접어 둔 [자세히] */}
          {typeof e.detail === 'string' && e.detail.trim() ? <details className="ai-err-detail"><summary>{t('ai.chat.details')}</summary><pre className="ai-step-pre selectable">{e.detail}</pre></details> : null}
          {/* 조사하지 못한 질문(마지막 줄): Mac 처럼 그 질문만 다시 조사해요(room.retryQuestion). 다른 요청을 다시 보내는 [다시 시도]는 두지 않아요 */}
          {e.reresearch && onResearch ? <div className="ai-err-acts"><RetryButton onClick={() => onResearch(e.questionId)} onError={(err) => toast?.(errorText(err), 'bad')}>{t('ai.chat.reresearch')}</RetryButton></div>
            : onAgain ? <div className="ai-err-acts"><RetryButton onClick={onAgain}>{t('ai.chat.retry')}</RetryButton></div> : null}</div>
      </div></>
    );
  }
  // 플랫폼을 바꾼 구분 줄은 바뀐 플랫폼의 아이콘을 글 앞에 둬요(Mac 과 같음, 머리줄 플랫폼 칩과 같은 아이콘).
  if (isEndedNote(e)) return <div className="ai-row ai"><AutoNote e={e} /></div>;
  if (e.type === 'session' && e.wsSwitch) return <div className="msg-system ws-switch-line"><span><AgentIcon icon={agentIconOf(e.wsSwitch.to)} label={e.wsSwitch.name || aiName(e.wsSwitch.to)} size={13} />{switchLine({ name: e.wsSwitch.name || aiName(e.wsSwitch.to), count: e.wsSwitch.count }, t)}</span></div>;
  return <div className={`msg-system${e.join ? ' with-act' : ''}`}><span>{e.type === 'session' && e.resume ? t('ai.limitWait.resumed') : e.text}</span>{e.join && extra ? extra(e) : null}</div>;
}

/**
 * 도구 결과 이미지(Mac 이 보관한 참조): Mac 에서 작은 그림을 받아 보이고, 누르면 이미지 보기(ImageViewer)로 크게.
 * 크게 볼 때는 작은 그림을 먼저 보이면서 Mac 에서 선명한 그림(remote.ai.full)을 받아 바꿔 끼워요. 받지 못하면 "Mac에서 볼 수 있어요".
 */
export function ToolImages({ refs, row = '', flow = false, line = false }) {
  const list = [...new Set(refs || [])].slice(0, line ? Infinity : 8).map((r) => picItem(row, toolPic(r)));
  if (!list.length) return null;
  if (line) return <PicRow className="ai-images on-line" max={LINE_CELLS} list={list} draw={(x, onOpen) => <ToolImage key={x.key} r={x.r} onOpen={onOpen} small />} />;
  return <PicRow className={flow ? 'ai-images in-flow' : 'ai-images'} list={list} draw={(x, onOpen) => <ToolImage key={x.key} r={x.r} onOpen={onOpen} />} />;
}
/** 흐름에 없는 도구 결과 그림(기록 줄의 images 중 조각에 없는 것): 옛 Mac 은 조각에 그림 수만 줘요 */
const unplaced = (e) => {
  const placed = new Set((e.turnParts || e.parts || []).flatMap(picsOf).map(picRef)); // 끼워 넣은 말로 나뉜 차례는 앞 묶음에서 그린 그림까지
  return (e.images || []).filter((r) => !placed.has(r));
};
/** 흐름·단계 줄·보조 에이전트 판의 그림 줄(PicStrip): 이 대화의 그림과 함께 넘겨 봐요. line: 접은 줄의 오른쪽 끝에 작게 몇 장만(넘치면 "+N") */
const LINE_CELLS = 4; // Mac 과 같은 칸 수
export const FlowPics = ({ refs, line = false }) => <ToolImages refs={refs} flow line={line} />; // 서비스 봇 화면의 한 일도 씀(SvcBots.jsx RunSteps)
// 대화의 그림을 크게 여는 함수(AiChat 이 줌): (줄, 그림 번호, 대화의 차례에 없을 때 넘겨 볼 것 { start, list, box })
const ChatPics = React.createContext(null);
/** 작은 그림들. 누르면 이 대화의 그림을 차례대로 넘겨 봐요(대화 밖이면 여기 것끼리) */
function PicRow({ className, list, draw, cells = null, film = null, max = Infinity }) {
  const { t } = useT();
  const { shown, rest } = lineCells(list, max);
  const box = useRef(null);
  const openIn = useContext(ChatPics);
  const [start, setStart] = useState(null);
  const area = () => box.current?.closest('.scroll') || document.body;
  const open = (x) => (openIn ? openIn(x.row, x.f.id, { start: x, list, box: area() }) : setStart(x));
  return (
    <div className={className} ref={box}>
      {cells?.length > 1 ? (
        // 사진·동영상이 둘 이상이면 채널·Mac 과 같은 묶음으로(@app/lib/shots.js, @app/ui/shots.css)
        <div className={`shots n${Math.min(cells.length, 6)}`}>{cells.map((c, i) => <div key={i}>{c.pic ? draw(c.pic, () => open(c.pic), true) : film(c.film, true)}</div>)}</div>
      ) : (cells || shown.map((pic) => ({ pic }))).map((c) => (c.pic ? draw(c.pic, () => open(c.pic)) : film(c.film, false)))}
      {rest > 0 ? <button type="button" className="ai-image more" data-pic={list[shown.length].f.id} aria-label={t('ai.parts.moreImages', { n: rest })} onClick={() => { haptic('select'); open(list[shown.length]); }}>+{rest}</button> : null}
      {start ? <BigImage start={start} list={list} box={area()} onClose={() => setStart(null)} /> : null}
    </div>
  );
}
// 이 대화의 그림을 가진 Mac(AiChat 의 remote). 대화 밖이면 고른 Mac
const AiRemote = React.createContext(null);
const useAiRemote = () => { const room = useRoom(); return useContext(AiRemote) || room?.remote; };
/** 작은 그림 → { src, failed }. blob: 이 폰에 있는 그림이면 Mac 에 청하지 않고 그대로. r 이 없으면 아무것도 하지 않아요 */
function useSmallImage(r, blob = null) {
  const remote = useAiRemote();
  const at = imageKey(remote, r); // Mac 을 바꾸면 앞 Mac 의 그림을 놓고 다시 청해요
  const [got, setGot] = useState({ at: '', src: '', failed: false });
  const own = blob || null;
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!own) return undefined;
    const u = URL.createObjectURL(own);
    setUrl(u);
    return () => { setUrl(''); URL.revokeObjectURL(u); };
  }, [own]);
  useEffect(() => {
    let alive = true;
    if (own || !r) return undefined;
    if (!remote?.ai?.image) { setGot({ at, src: '', failed: true }); return undefined; }
    smallImage(remote, r).then((src) => alive && setGot({ at, src, failed: false }), () => alive && setGot({ at, src: '', failed: true }));
    return () => { alive = false; };
  }, [at, r, remote, own]);
  if (own) return { src: url, failed: false };
  return got.at === at ? got : { src: smallImageNow(remote, r), failed: false }; // 이미 받은 것은 기다리지 않고 바로
}
function ToolImage({ r, onOpen, small = false }) {
  const { t } = useT();
  const { src, failed } = useSmallImage(r);
  if (failed && small) return <span className="ai-image" role="img" aria-label={t('mobile.aiParts.imgOnMac')}><Icon.Image size={14} /></span>;
  if (failed) return <span className="ai-image missing">{t('mobile.aiParts.imgOnMac')}</span>;
  if (!src) return <span className="ai-image wait" aria-label={t('mobile.aiParts.imgLoading')} />;
  return <button type="button" className="ai-image" data-pic={r} onClick={() => { haptic('select'); onOpen(); }}><img src={src} alt={t('mobile.aiParts.imgAlt')} /></button>;
}
/**
 * 크게 보기: 눌린 자리에서 커지고, 여러 장이면 옆으로 넘겨요(차례는 Mac 과 같은 @app/lib/useShotTurn.js). start: 누른 것 · list: 넘겨 볼 차례 [{ key, f: { id, name, src? }, r?, blob?, note? }]
 * r: Mac 에 청할 참조 · blob: 이 폰에 있는 것 · f.src: 글에 든 그림 · whole: 목록이 전부인지(아니면 '3 / 12' 를 두지 않음) · box: 작은 칸(data-pic)을 찾을 곳. 옆 장은 이미 받은 작은 그림만 보이고, 넘어온 뒤에 받아요
 */
export function BigImage({ start, list, whole = true, box = null, onClose }) {
  const { t } = useT();
  const { now, prev, next, nth, go } = useShotTurn({ start, list, ends: NO_ENDS, whole });
  const { r = '', blob = null, f: { name, src: inText = '' } } = now;
  const remote = useAiRemote();
  const urls = useRef(new Map()); // 이 폰에 있는 그림(blob)의 주소: 보이는 세 장만 둬요
  useEffect(() => {
    const near = new Set([prev, now, next].map((x) => x?.blob));
    for (const [b, u] of urls.current) if (!near.has(b)) { URL.revokeObjectURL(u); urls.current.delete(b); }
  });
  useEffect(() => { const made = urls.current; return () => { made.forEach((u) => URL.revokeObjectURL(u)); made.clear(); }; }, []);
  const own = (b) => { if (!urls.current.has(b)) urls.current.set(b, URL.createObjectURL(b)); return urls.current.get(b); };
  const beside = (x) => (x ? { id: x.key, src: x.f.src || (x.blob ? own(x.blob) : smallImageNow(remote, x.r)), alt: x.f.name || t('mobile.aiParts.imgAlt') } : null); // 넘기는 동안 보일 옆 그림(이미 받은 작은 그림)
  const small = useSmallImage(blob ? null : r); // 이 폰에 있는 그림은 위의 own 이 주소를 하나만 만들어요
  const src = inText || (blob ? own(blob) : small.src);
  const failed = !!r && small.failed;
  const loadFull = useCallback(() => fullImage(remote, r), [remote, r]);
  return <ImageViewer src={src} alt={name || t('mobile.aiParts.imgAlt')} title={name || t('ai.parts.resultImage')} subtitle={[nth, now.note].filter(Boolean).join(' · ')} waitText={failed ? t('mobile.aiParts.imgOnMac') : ''} loadFull={r && !blob && remote?.ai?.full ? loadFull : null} file={blob ? { name, blob } : null} from={(closing) => shownCell(box, picCell(box, now), closing)} id={now.key} prev={beside(prev)} next={beside(next)} onStep={go} onClose={onClose} />;
}

/**
 * 화면 읽기 프로그램에 답의 시작과 끝만 한 번씩 알리는 글(Mac 의 streamNote 와 같은 문구). 끝나면 다 쓴 답의 첫머리도 이어 읽고, 멈췄거나 실패했으면 그렇게 말해요(answer: 마지막 답·오류 줄).
 * 흘러나오는 글은 읽지 않아요(진행 칸은 aria-live 가 아님). 처음 읽는 동안(loading)에 맞춰진 상태와 다른 대화로 바꾼 것은 알리지 않아요. → 숨은 aria-live 자리에 둘 글
 */
export function useLiveNote(scopeKey, on, loading, answer = null) {
  const { t } = useT();
  const [note, setNote] = useState('');
  const was = useRef(null);
  const ended = useRef(false); // 끝을 알렸고 답은 아직 읽어 주지 않음(답 줄이 끝보다 늦게 올 수 있어요)
  const before = useRef(null); // 이 차례가 시작할 때의 마지막 답(답 없이 끝나면 그것을 다시 읽지 않게)
  if (on && was.current?.on !== true) before.current = answer?.id ?? null;
  useEffect(() => {
    const prev = was.current;
    was.current = loading ? null : { scopeKey, on };
    if (!prev || loading || prev.scopeKey !== scopeKey) { ended.current = false; setNote(''); }
    else if (on !== prev.on) { ended.current = !on; setNote(t(on ? 'ai.chat.streamStart' : 'ai.chat.streamEnd')); }
  }, [scopeKey, on, loading, t]);
  useEffect(() => {
    if (!ended.current || on || !answer || answer.id === before.current || (answer.type !== 'error' && !answer.text)) return;
    ended.current = false;
    const end = t(turnEndKey(answer, before.current));
    setNote(answer.type === 'error' ? end : `${end} ${notificationLine(answer.text)}`);
  }, [on, answer?.id, answer?.text, t]); // eslint-disable-line react-hooks/exhaustive-deps
  return note;
}

// 진행 칸에 조각이 있는 차례(끝났어도 답이 기록에 올 때까지는 보임), 없으면 ''
const liveTurn = (live) => (live.parts.length ? live.streamId || 'live' : '');

/**
 * 지금 진행 칸: 간단히 보기면 글은 모두 그대로, 한 일은 한 줄(TurnProgress.jsx TurnFlow), 자세히는 단계 줄을 온 차례대로(글·생각·도구·고친 파일·알림·승인 대기 한 줄).
 * 이 칸 안에서 움직이는 표시는 한 번에 하나만 둬요(Mac 과 같은 규칙, docs/design/principles.md 8절). 도는 O 고리는 입력칸 위 상태 줄에만 있고 도구 줄은 멈춘 종류 아이콘이에요:
 * ① 생각 중이면 반짝 글씨 "생각하는 중"만 ② 도는 도구도 생각도 없으면 맨 아래 진행 줄을 반짝 글씨로.
 * strip: 상태 줄이 지금 하는 일을 보이면 이 진행 줄은 두지 않아요(Mac 과 같음). waiting: 사람의 답(승인·질문)을 기다리는 중인지(상태 줄과 같은 값).
 * now: 마지막 말 뒤의 일은 입력칸 위 하는 중 줄을 눌러 봐요(그 줄이 있을 때).
 * 기다리는 승인 카드는 입력칸 위 승인 칸(AiDock)에 있고, 여기에는 그 자리의 한 줄만 남아요. 할 일은 입력칸 위 줄(TodoStrip)이 맡아요.
 */
export function LiveCard({ ai, scope = null, live, activity, me, steered = null, strip = false, waiting = waitsForMe(live.parts), toast = null, carried = null, now = false }) {
  const { t } = useT();
  const parts = live.parts;
  // 이 차례에 끼워 넣은 내 말(steered): 그때까지 한 일 다음에 말풍선, 그 뒤의 일은 그 아래 카드에(Mac 과 같은 자리)
  const quiet = useAiView() === 'compact';
  const split = liveSegments(parts, steered, { dropped: live.droppedIds }); // 자리가 받지 않은(앞에서 뺀) 조각이면 맨 앞
  // 스스로 이어 답하는 차례면 앞 답의 말과 일도 이 답의 지난 일로(Mac 과 같음, @app/lib/turnProgress.js liveCarry)
  const segs = useMemo(() => (carried ? [{ ...split[0], parts: [...carriedParts(carried, split[0].parts), ...split[0].parts] }, ...split.slice(1)] : split), [carried, parts, steered, live.droppedIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const tail = segs.at(-1).parts;
  const hasText = parts.some((p) => p.kind === 'text' && !p.sub && p.text);
  const runningTool = parts.some((p) => (p.kind === 'tool' || p.kind === 'diff') && p.status === 'running');
  const thinking = !quiet && !runningTool && !hasText && !waiting && parts.some((p) => p.kind === 'thinking' && !p.done); // 생각 줄 자체가 반짝이므로 진행 줄은 두지 않음
  if (!live.on && !parts.length && !activity) return null;
  const dropped = live.dropped > 0 ? <p className="ai-step-dropped">{t('mobile.aiParts.dropped', { n: live.dropped })}</p> : null;
  return (
    <>
    {segs.slice(0, -1).map((seg, k) => (
      <React.Fragment key={seg.me.id}>
        {seg.parts.length || (k === 0 && dropped) ? <div className="ai-row ai live"><div className="ai-card">{k === 0 ? dropped : null}<LiveParts parts={seg.parts} on={false} ai={ai} scope={scope} me={me} awaiting={waiting} quiet={quiet} foldKey={segFold(live.streamId || 'live', seg.me)} stream={live.streamId || ''} /></div></div> : null}
        <AiEntry e={seg.me} ai={ai} me={me} where={scope ? scopeKeyOf(scope) : ''} toast={toast} />
      </React.Fragment>
    ))}
    <div className="ai-row ai live">
      <div className="ai-card">
        {segs.length === 1 ? dropped : null}
        {(carried?.questions || []).map((q) => <QuestionCard key={q.id} p={q} />)}
        <LiveParts parts={tail} on={live.on} ai={ai} scope={scope} me={me} awaiting={waiting} quiet={quiet} foldKey={carried && segs.length === 1 ? foldOf(carried) : live.streamId || 'live'} now={now} stream={live.streamId || ''} />
        {/* 진행 줄은 한 단계만 "~하는 중"(엔진이 알린 단계가 있으면 그것만, 없으면 요청 이름). 두 문장을 이어 붙이지 않아요(G4).
            승인을 기다리는 동안은 승인 칸이 곧 표시라 반짝 글씨를 두지 않아요(한 자리에 표시 하나). */}
        {activity && !strip && !runningTool && !thinking && !waiting ? <p className="ai-activity">{activity.slotWait ? <QueuedText /> : <Shimmer text={activityLine(activity)} />}</p> : null}
      </div>
    </div>
    </>
  );
}

/** 대화의 그림을 크게. 열 때 대화의 차례에 없던 그림(보조 에이전트 화면의 글 등)은 끝까지 그 자리의 것끼리 넘겨요 */
function PicView({ start, list, own, box, ...rest }) {
  const [mine] = useState(() => (start ? null : own));
  return mine ? <BigImage {...rest} {...mine} whole /> : <BigImage {...rest} start={start} list={list} box={box} />;
}

// ---------- 입력칸

/** 붙인 것을 차례로 기기에 남겨요(앱을 껐다 켜도 입력칸에 그대로). 읽을 수 없는 파일은 그것만 빼고, 남길 자리가 없으면 아직 남기지 못한 것을 모두 빼고 까닭을 바로 알려요. 찍은 위치가 남은 것은 한 번에 묻고, 붙이지 않겠다고 한 것만 조용히 빼요. */
async function keepAll(draft, list, remove, onProblem) {
  let end = ''; // 'full': 남길 자리가 없음, 'gone': 그사이 로그아웃함
  const no = await askTogether(list, async (f) => {
    if (end === 'full') remove(f);
    if (end) return;
    try { await draft.keep(f); } catch (e) {
      if (e.place) throw e;
      if (e.code === 'cancelled') { end = 'gone'; return; }
      if (e.code !== 'unreadable') end = 'full';
      remove(f);
      onProblem(errorText(e));
    }
  }, (ids) => (end ? [] : draft.askPlaces(ids).catch(() => { end = 'gone'; return []; })));
  if (end !== 'gone') no.forEach(remove);
}

// 첨부를 둘 곳: 작업 화면·새 작업 시트가 준 보관소(aiDraft.js, 나갔다 와도 남음), 없으면 이 부품이 떠 있는 동안만
function useDraft(given) {
  const own = useRef(null);
  useEffect(() => () => own.current?.dispose(), []);
  return given || (own.current ||= new AiDraft());
}

/**
 * 내 AI 에 보낼 그림 하나(128KB 이하, Mac 이 받는 크기로 줄임): 작업 입력칸(AiComposer)과 새 작업 시트(HomeAi StartBox, PH-018)가 같이 써요.
 * onProblem: 보낼 수 없는 파일의 까닭(그림이 아님·풀 수 없음). → { image: { key, name, blob, url, … } | null, setImage, pick(file) }
 */
export function useAiImage(onProblem, draft = null) {
  const { t } = useT();
  const d = useDraft(draft);
  const { image } = useSyncExternalStore(d.subscribe, d.snapshot, d.snapshot);
  const setImage = useCallback((v) => d.set('image', v), [d]);
  const pick = async (file) => {
    const small = await imageWithin(file, IMAGE_MAX);
    const why = small ? imageProblem(small) : t('mobile.bridge.badPicture');
    if (why) { onProblem(why); return; }
    let url = '';
    try { url = URL.createObjectURL(small); } catch { /* 미리보기 없이 */ }
    const one = { key: crypto.randomUUID(), blob: small, url, ...(await lookAt(small)), name: small.name || t('mobile.aiParts.imgDefault'), one: true };
    setImage(one);
    await keepAll(d, [one], () => setImage((now) => (now === one ? null : now)), onProblem);
  };
  return { image, setImage, pick };
}

/**
 * [＋] 단추. onFiles 를 주면 채널과 같은 사진 판(PhotoSheet.jsx, D-13): 최근 사진을 고르고 [추가]로 입력칸에 담아요. limits: 이 Mac 의 한도, added: 이미 담은 것(판에서 다시 누르면 onRemove 로 빠짐)
 * 없으면(옛 Mac) 그림 한 장만 고르는 숨은 고르개
 */
// ask: 바뀌면 고르기 시트를 열어요(에이전트 목록의 입력창에서 + 를 누르고 왔을 때)
export function AiAttachButton({ ask = 0, disabled = false, onFile, onFiles = null, limits = NO_FILES, added = [], onRemove, toast }) {
  const { t } = useT();
  const picker = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (ask) setOpen(true); }, [ask]);
  return (
    <>
      <button type="button" className="icon-btn composer-attach-tool" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); if (onFiles) setOpen(true); else picker.current?.click(); }} aria-label={t(onFiles ? 'mobile.aiParts.attachFiles' : 'mobile.aiParts.attach')} aria-haspopup={onFiles ? 'dialog' : undefined}><Icon.Plus size={22} /></button>
      {onFiles
        ? <PhotoSheet open={open} onClose={() => setOpen(false)} limit={Math.max(0, limits.count - added.length)} limitText={t('main.app.filesAtOnce', { max: limits.count })} max={limits.size} fit added={added} onRemove={onRemove} onPhotos={onFiles} onFiles={onFiles} toast={toast} />
        : <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />}
    </>
  );
}

/**
 * 새 작업에 첨부할 여러 파일(PH-018 후속): Mac 이 알려 준 한도(limits = info.attach)로 고르고, 그림인지는 내용 앞머리로 봐요.
 * 붙이면 기기에도 남겨요(keptFile.js). onProblem: 첨부하지 못한 까닭.
 * 20MB(Mac 의 파일 하나 한도) 이하는 원본 그대로, 넘는 동영상·사진·파일은 채널 입력칸과 같게 폰에서 줄여 붙여요(bridge/videoFit.js).
 * 줄이는 동안의 타일은 fitting 이고 진행 고리를 보여요. 기기에는 다 줄인 뒤에 남기고, 그동안은 보낼 수 없어요(AiComposer canSend).
 * → { files: [{ key, name, blob, size, image, url, fitting?, … }], add(list), remove(key), clear() }
 */
export function useAiFiles(limits, onProblem, draft = null) {
  const d = useDraft(draft);
  const { files } = useSyncExternalStore(d.subscribe, d.snapshot, d.snapshot);
  const setFiles = (v) => d.set('files', v); // 뺀 파일의 미리보기 주소는 d 가 풀어요
  useEffect(() => { void d.load(onProblem); }, [d]); // 앱을 껐다 켠 뒤: 남아 있던 파일의 미리보기
  const tile = async (blob, more = {}) => {
    const look = await lookAt(blob).catch(() => ({ name: blob.name, mime: blob.type || 'application/octet-stream', size: blob.size, image: false })); // 읽지 못하면 파일로
    let url = '';
    const image = look.image && !/^image\/hei/.test(look.preview.type); // HEIC 는 Mac 이 그림이 아니라 파일로 다뤄요
    if (image) { try { url = URL.createObjectURL(blob); } catch { /* 미리보기 없이 */ } }
    return { key: crypto.randomUUID(), ...more, blob, url, ...look, image, name: blob.name || 'file' };
  };
  const here = (key) => d.snapshot().files.some((f) => f.key === key);
  const shrink = async (f) => {
    try {
      const small = await fitFile(f.blob, f.key);
      if (!here(f.key)) return; // 줄이는 사이에 뺐어요
      const next = await tile(small, { key: f.key });
      if (!here(f.key)) { if (next.url) URL.revokeObjectURL(next.url); return; }
      setFiles((cur) => cur.map((x) => (x.key === f.key ? next : x)));
      await keepAll(d, [next], (x) => remove(x.key), onProblem);
    } catch (e) {
      if (!here(f.key) || e?.code === 'cancelled') return;
      setFiles((cur) => cur.filter((x) => x.key !== f.key));
      onProblem(errorText(e));
    }
  };
  const add = async (list) => {
    keepOriginal(list); // 한도 안이면 원본 그대로(에이전트는 원본을 봐요). 넘는 것만 줄여요
    const big = list.filter(needsFit);
    const able = big.length ? await Promise.all(big.map((b) => canFit(b).catch(() => false))) : [];
    const fits = new Set(big.filter((_, i) => able[i]));
    const cannot = big.filter((_, i) => !able[i]); // 너무 긴 동영상처럼 줄여도 한도를 넘는 것
    for (const b of cannot) letGo(b);
    const now = d.snapshot().files;
    const { add: ok, problem } = fileProblems(list.filter((b) => !cannot.includes(b)), now.length, limits, now.reduce((n, f) => n + (f.fitting ? limits.size : f.size), 0), (b) => fits.has(b));
    const why = cannot.length ? tNow('mobile.aiParts.fileTooBig', { mb: Math.floor(limits.size / 1024 / 1024), name: cannot.map((f) => f.name || '').join(', ') }) : problem;
    if (why) onProblem(why);
    for (const b of list) if (fits.has(b) && !ok.includes(b)) letGo(b);
    const next = [];
    for (const blob of ok) {
      next.push(fits.has(blob)
        ? { key: crypto.randomUUID(), blob, url: '', name: blob.name || 'file', mime: blob.type || 'application/octet-stream', size: heldVideo(blob)?.size || blob.size, image: false, fitting: true }
        : await tile(blob));
    }
    if (next.length) setFiles((cur) => [...cur, ...next].slice(0, limits.count));
    const added = next.filter((f) => d.snapshot().files.includes(f));
    for (const f of next) if (f.fitting && !added.includes(f)) letGo(f.blob);
    for (const f of added) if (f.fitting) void shrink(f);
    await keepAll(d, added.filter((f) => !f.fitting), (f) => remove(f.key), onProblem);
  };
  // 줄이던 것을 빼면 줄이기를 그만두고 보관함에서 받아 둔 원본도 놓아요
  const drop = (list) => { const fitting = list.filter((f) => f.fitting); if (fitting.length) stopFit(fitting.map((f) => f.key)); for (const f of fitting) letGo(f.blob); };
  const remove = (key) => { drop(d.snapshot().files.filter((f) => f.key === key)); setFiles((cur) => (cur.some((f) => f.key === key) ? cur.filter((f) => f.key !== key) : cur)); };
  const clear = () => { drop(d.snapshot().files); setFiles((cur) => (cur.length ? [] : cur)); };
  // 줄에서 취소한 지시의 파일(aiFeed.js cancelQueued)을 다시 붙여요
  const back = async ({ tag, files: list }) => {
    const { added, left } = d.giveBack(tag, list, limits.count);
    if (left) onProblem(tNow('main.app.filesAtOnce', { max: limits.count }));
    await keepAll(d, added, (f) => remove(f.key), onProblem);
  };
  return { files, add, remove, clear, back };
}

/** 첨부한 파일 타일(채널 입력칸과 같은 정사각형 타일·같은 CSS): 그림은 미리보기, 그 밖은 아이콘·이름·크기, 오른쪽 위 [×]. 보내는 중에는 어디까지 보냈는지 고리를 겹치고(filing, aiState.js filingOf) 뺄 수 없어요 */
export function AiFileTiles({ files, busy = false, filing = null, onRemove }) {
  const { t } = useT();
  const pics = files.filter((f) => f.url && f.blob).map((f) => draftPic(f.key, f));
  const [start, setStart] = useState(null);
  if (!files.length) return null;
  return (
    <>
    <ul className="composer-files">
      {files.map((f) => { const part = busy ? tilePart(filing, f.key) : null; return (
        <li key={f.key} ref={fades} className={`up-tile${f.url ? ' is-image' : ' is-file'}${busy || f.fitting ? ' pending' : ''}`}>
          <TileFace name={`${f.name} · ${fileSize(f.size)}`} pic={pics.find((x) => x.f.id === f.key)} onOpen={setStart}>
            {(() => {
              const plain = (
                <>
                  <Icon.Doc size={18} />
                  <FileName className="up-name" lines={2} name={f.name} />
                  <span className="up-meta">{fileSize(f.size)}</span>
                </>
              );
              return f.url ? <TileThumb blob={f.preview || f.blob} /> : f.blob && videoAttachment(f.blob) ? <VideoFace id={f.key} blob={f.blob}>{plain}</VideoFace> : plain;
            })()}
          </TileFace>
          {f.fitting && !busy ? <FitRing id={f.key} /> : null}
          {busy ? (part == null ? null : <SendRing part={part} now={!!filing && filing.keys?.[filing.n - 1] === f.key} label={f.name} />) : (
            <button type="button" className="up-x" onClick={() => onRemove(f.key)} aria-label={t('mobile.aiParts.removeImage', { name: f.name })}><Icon.Close size={12} sw={2} /></button>
          )}
        </li>
      ); })}
    </ul>
    {start ? <BigImage start={start} list={pics} box={document.body} onClose={() => setStart(null)} /> : null}
    </>
  );
}
/** 보내는 중인 타일의 진행 고리(줄이는 고리와 같은 모양). 지금 보내는 파일의 고리만 화면 읽기에 그 파일 이름과 진행을 알려요 */
function SendRing({ part, now, label }) {
  const { t } = useT();
  return <span className="up-busy" {...(now ? { role: 'progressbar', 'aria-label': `${t('chat.msg.pending.sending')} · ${label}`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(part * 100) } : { 'aria-hidden': true })}><PartRing part={part} /></span>;
}
/** 줄이는 중인 타일의 진행 고리(채널 입력칸과 같은 모양) */
const FitRing = ({ id }) => <span className="up-busy" aria-hidden="true"><PartRing part={useFit([id]) || 0} /></span>;
/** 붙여 둔 사진 하나(크게 볼 때 같이 붙인 사진끼리 넘겨요) */
export const draftPic = (id, { name, blob }) => ({ key: id, f: { id, name }, blob, note: fileSize(blob.size) });
function TileFace({ name, pic, onOpen, children }) {
  const { t } = useT();
  return pic ? <button type="button" className="up-open" data-pic={pic.f.id} aria-label={t('mobile.composer.previewAria', { label: name })} onClick={() => { haptic('select'); onOpen(pic); }}>{children}</button>
    : <span className="up-open" role="img" aria-label={name}>{children}</span>;
}

/** 붙인 그림 칩: 작은 미리보기 · 이름 · [×] */
export function AiImageChip({ image, onRemove }) {
  const { t } = useT();
  if (!image) return null;
  return (
    <div className="ai-pick">
      {image.url ? <img src={image.url} alt="" /> : <Icon.Clip size={16} />}
      <span className="up-name">{image.name}</span>
      <button type="button" className="up-x" onClick={onRemove} aria-label={t('mobile.aiParts.removeImage', { name: image.name })}><Icon.Close size={12} sw={2} /></button>
    </div>
  );
}

const NO_FILES = { size: 0, count: 0 };
const SLASH_OPS = ['compact', 'review', 'init']; // 말로 보내면 Mac 이 알아듣는 앱 명령(aiCommands.mjs typedCommand)

/**
 * 이 Mac 에서 이 범위의 입력칸에 붙일 수 있는 것(Mac 정보 info.attach → aiState attachFor): { limits: 여러 파일의 한도 또는 null(옛 Mac: 그림 한 장), sid: 그 Mac }.
 * 작업(solo)은 info.attach 가 있는 Mac, 채널의 내 AI(room)는 info.attach.room 도 있는 Mac 만. Mac 이 바뀌거나 다시 켜지면 다시 읽고,
 * Mac 이 잠깐 끊기면(파일 고르기 창·앱 전환) 마지막으로 받은 값을 그대로 써요(attachInfoFor).
 */
function useAttachLimits(remote, mac, kind) {
  const [got, setGot] = useState(null); // { sid, info }
  const sid = mac?.sid || '';
  const gen = remote?.macGen;
  useEffect(() => {
    if (!sid || typeof remote?.info !== 'function') return undefined;
    let live = true;
    // 같은 Mac 이 다시 켜지면(gen) 다시 읽되, 그동안은 받아 둔 값을 그대로 써서 첨부해 둔 파일이 사라지지 않게
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) setGot({ sid, info: v }); }, () => { /* 읽지 못하면 받아 둔 값 그대로 */ });
    return () => { live = false; };
  }, [remote, sid, gen]);
  const shown = attachInfoFor(got, sid);
  const limits = useMemo(() => attachFor(shown.info, kind), [shown.info, kind]);
  // known: 이 Mac 의 정보를 받았는지(받기 전에는 파일을 받는지 아직 몰라요) · steer: 일하는 중 지금 보내기를 받는 Mac(info.steer). 옛 Mac 이면 일하는 중 보낸 말은 늘 대기열로
  // files: 작업 폴더의 파일을 폰에서 여는 Mac(info.files, file.read). 옛 Mac 이면 답 속 경로는 글자로만
  return { limits, sid: shown.sid, known: !!shown.info, steer: shown.info?.steer === true, files: shown.info?.files === true };
}

/**
 * 내 AI 입력칸: 글과 첨부. 일하는 중에 글이 비어 있으면 보내기 자리가 멈추기 단추가 됩니다.
 * limits(이 Mac 이 이 범위에 여러 파일을 받으면, useAttachLimits): 새 작업 시트와 같은 [파일 첨부]·파일 타일·진행 줄·실패한 파일 이름·다시 시도 때 받은 번호 다시 쓰기.
 * 없으면(옛 Mac) 예전처럼 128KB 이하 그림 하나. macSid: 지금 보낼 Mac(다른 Mac 을 골라도 파일은 이 폰에 있어 그대로 두고 새로 올려요).
 * 실패하면 글·그림·파일은 말풍선 줄에만 이어 두고(store.links) 칸은 비워요. 줄이 없을 때만 칸에 되돌려요(draft.bounced). 줄의 [다시 보내기](retryRef)는 그 내용을 받은 번호·같은 묶음으로 다시 보내고,
 * 같은 글을 칸에 다시 쳐서 보내면 그 실패 줄을 지워요(replacesLink → onDropTag).
 * macKnown: 이 Mac 의 정보(파일을 받는지)를 받았는지. draft: 쓰던 글·첨부를 작업마다 두는 곳(aiDraft.js, 없으면 이 칸이 떠 있는 동안만).
 * slash: "/" 목록 { remote, place, ai, acts, ops }(SlashPicks.jsx useSlash). 없으면 목록 없이.
 * store: 이어 둔 내용·받은 번호의 보관(대화 화면이 실패 줄과 같은 수명의 ScopeFeed.attach 를 넘겨, 입력칸만 다시 그려져도 남게). 없으면 입력칸 안에.
 * shell(command): "!" 명령을 받는 Mac(info.shell)이면 주는 실행. 빈 칸 맨 앞에 ! 를 치면 셸 모드(Mac 입력칸과 같음: 빈 칸에서 지우기를 누르면 나감, 붙인 파일은 다음 요청에 그대로)
 * suggest: 빈 입력칸 위에 보일 다음 요청 제안(Claude, 누르면 칸에 채움)
 */
export function AiComposer({ disabled, busy, queued = 0, placeholder, onSend, onStop, toast, foot = null, chip = null, limits = null, macSid = '', retryRef = null, onDropTag = null, store: given = null, macKnown = true, draft: keep = null, queueAction = null, queueItems = [], queueHeld = 0, onQueueSend = null, onQueueCancel = null, slash: slashIn = null, onFailText = (why) => toast(why, 'bad'), shell = null, suggest = '' }) {
  const { t } = useT();
  // 쓰던 글·첨부는 작업마다 보관해요(aiDraft.js): 뒤로 갔다 오거나 다른 작업을 보고 와도, 화면을 나간 뒤 보내기가 실패해도 남아요.
  const draft = useDraft(keep);
  const { text, sending, filing } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot); // filing: 파일을 Mac 에 보내는 중 { n, total, pct }
  const setText = useCallback((v) => draft.set('text', v), [draft]);
  const setSending = (v) => draft.set('sending', v);
  const setFiling = (v) => draft.set('filing', v);
  const { image, setImage, pick } = useAiImage((why) => toast(why, 'bad'), draft);
  const attach = useAiFiles(fileRoom(limits, !!image) || NO_FILES, (why) => { haptic('bad'); toast(why, 'bad'); }, draft);
  // 다시 시도: Mac 이 이미 받아 준 첨부 번호를 파일마다 기억해 다시 올리지 않아요(uploadMemo: 그 Mac 의 것만, 보내면 새로)
  // memo: { sid, batch, ids: Map(첨부 타일 key → 첨부 번호) } · links: 실패 줄의 표(tag) → 이어 둔 내용 { tag, body, typed, list, img }
  const store = given || draft.attach;
  const [stopping, setStopping] = useState(false);
  const input = useRef(null);
  const listRef = useListInput(); // 목록 자동 서식(@app/lib/useListInput.js)
  const setInput = useCallback((el) => { input.current = el; listRef(el); }, [listRef]);
  useAutoGrow(input, text, composerMax); // 대화방 입력칸과 같은 높이 한도
  const paste = useImagePaste(input, { owner: draft, onImages: (list) => { if (limits) attach.add(list); else pick(list[0]); }, onProblem: (why) => { haptic('bad'); toast(why, 'bad'); } });
  const [shellMode, setShellMode] = useState(false);
  const [shellBusy, setShellBusy] = useState(false);
  const inShell = shellMode && !!shell; // 명령을 받지 않게 바뀐 Mac 이면 셸 모드를 두지 않아요
  const over = text.length > (inShell ? SHELL_MAX : TEXT_MAX);
  const bare = !inShell && !text.trim() && (attach.files.length > 0 || !!image); // 글 없이 사진·파일만(Mac 입력칸처럼 그대로 보내요)
  const oldMac = inShell || disabled || sending || !macKnown ? '' : (attach.files.length && !limits) || (bare && !limits?.noText) ? 'mobile.mac.needsUpdate' : ''; // 1.0.92 까지의 Mac 은 파일을, 1.0.97 까지는 글 없이 받지 못해요: 누르면 까닭을 알려요
  const canSend = inShell ? !disabled && !shellBusy && !!text.trim() && !over : !disabled && !sending && !oldMac && (bare || !!text.trim()) && !over && (macKnown || !attach.files.length) && !attach.files.some((f) => f.fitting); // 줄이는 중인 파일은 다 줄인 뒤에 함께 // 남겨 둔 파일은 이 Mac 이 받는지 안 뒤에 함께 보내요(파일만 빠진 채 가지 않게)
  // 보내기 하나(칸으로 보내기·실패 줄 다시 보내기가 같이 씀). c: { body, typed, list, img }
  // tag: 이 보내기의 표(asking). 실패 줄과 이어 둔 내용을 이어요
  const note = (c) => draft.asking({ ...c, mac: macSid });
  const run = async (c, tag) => {
    haptic('tap');
    setSending(true);
    let items = [...c.list, ...(c.img ? [c.img] : [])];
    try {
      const left = await draft.ready(items);
      if (left.length < items.length) { // 위치가 남아 붙이지 않겠다고 한 것만 빼고 보내요
        items = left;
        c = { ...c, list: c.list.filter((f) => left.includes(f)), img: left.includes(c.img) ? c.img : null };
        if (!c.body && !left.length) { draft.answered(tag); return; }
        note({ ...c, tag });
      }
      const memo = c.list.length ? (store.memo = uploadMemo(store.memo, draft.macOf(tag) || macSid)) : null;
      const onProgress = (p) => setFiling(filingOf(p, c.list));
      if (c.list.length) setFiling(filingOf({ file: 0, files: c.list.length, sent: 0, total: 1 }, c.list)); // 어느 타일의 것인지 처음부터(다시 보내기면 입력칸 타일에는 고리가 없음)
      // 입력칸 타일로 보내면 타일의 고리가 진행을 보이고, 실패 줄의 ↻ 로 다시 보내면(타일 없음) 말풍선 옆이 돌아요
      const tiles = c.list.length > 0 && c.list.every((f) => attach.files.some((x) => x.key === f.key));
      await onSend(c.body, attachArg({ list: c.list, img: c.img, memo, onProgress, tiles }), tag);
      draft.received(tag);
      store.memo = null; // 이 범위로 보낸 것이 성공하면 Mac 이 받아 둔 파일을 지우므로(첨부 없는 보내기도) 번호를 잊어요
      for (const f of c.list) attach.remove(f.key); // 보내는 동안 진행을 보이던 타일. 그사이 새로 쓴 글은 둬요
      draft.hold(tag, c.list);
      draft.forget(items);
    } catch (e) {
      if (e?.code === 'bad_request' && !e?.file) store.memo = null; // Mac 이 받아 둔 번호를 찾지 못함(30분 지남·Mac 다시 켬): 다음엔 다시 올려요
      const why = e?.file ? t('mobile.aiParts.fileSendFailed', { name: e.file, reason: errorText(e) }) : errorText(e);
      const at = draft.bounced(tag, { failed: why, failedCode: e?.code || '', file: e?.file });
      if (at !== 'sent' && at !== 'wait' && !leftLogin(e)) { haptic('bad'); onFailText(why); } // 'sent': Mac 은 이미 받았고 답만 받지 못했어요 · 'wait': 갔는지 확인하는 중. 보내지 못했다고 알리지 않아요
      // 줄이 없어 칸에 되돌린 때(파일 타일은 칸에 남아 있음): 그림 미리보기 주소는 칸을 비울 때 풀렸으므로 같은 바이트로 다시 만듭니다.
      if (at === 'composer') {
        if (c.img) setImage((now) => {
          if (now) return now;
          let url = '';
          try { url = URL.createObjectURL(c.img.preview || c.img.blob); } catch { /* 미리보기 없이 */ }
          return { ...c.img, url };
        });
        return;
      }
      for (const f of c.list) attach.remove(f.key);
      if (at === 'row' || at === 'wait') store.links.set(tag, { ...c, tag }); // ↻ 가 글·그림·파일을 함께 다시 보내요
    } finally {
      setSending(false);
      setFiling(null);
    }
  };
  const submit = async () => {
    if (inShell) { await runShell(); return; }
    if (oldMac) { haptic('bad'); toast(t(oldMac), 'note'); return; }
    if (!canSend) return;
    const c = { body: toWire(text).trim(), typed: text, list: attach.files, img: image }; // 글머리표 "• " 는 마크다운 "- " 로
    // 보내지 못한 글을 칸에 다시 쳐서 보내면 그 실패 줄은 지워요(같은 말이 줄의 [다시 보내기]로 또 가지 않게). 다른 말이면 줄은 둬요
    // 글도 파일도 똑같으면 그 지시의 번호로 보내요(답만 끊겨 이미 간 것이면 Mac 이 두 번 일하지 않게)
    const load = (x) => [...x.list, x.img].map((f) => f?.key).join();
    for (const l of [...store.links.values()]) if (replacesLink(l, c)) { if (load(l) === load(c)) c.tag = l.tag; store.links.delete(l.tag); onDropTag?.(l.tag); }
    // 여러 파일은 다 보낼 때까지 타일에 진행을 겹쳐 두고(뺄 수 없음), 보내면 빼요. 실패하면 줄로 옮겨요
    const tag = note(c); // 칸을 비우기 전에 적어 둬요
    setText('');
    setImage(null);
    await run(c, tag);
  };
  // 셸 모드의 보내기: 명령만 보내요(붙인 파일은 다음 요청에 그대로). 보내지 못하면 명령을 칸에 되돌려요
  const runShell = async () => {
    const command = text.trim();
    if (!command || disabled || shellBusy || over) return;
    haptic('tap');
    setShellBusy(true);
    setShellMode(false);
    setText('');
    try { await shell(command); } catch (e) {
      haptic('bad');
      if (e?.code !== 'cancelled') toast(errorText(e), 'bad'); // Mac 처럼 알림으로, 명령은 칸에 되돌려요(returnAiAsks)
      setShellMode(true);
      setText((now) => now || command);
    } finally { setShellBusy(false); }
  };
  // 실패 줄의 [다시 보내기]: 그 줄과 이어 둔 내용(글·그림·파일)을 그대로 다시 보내요. 'send' 보냄 · 'busy' 보내는 중(줄은 그대로) · 'none' 이어 둔 내용 없음(resendStatus)
  const resend = (tag) => {
    const c = store.links.get(tag);
    const status = resendStatus(c, sending);
    if (status !== 'send') return status;
    store.links.delete(tag);
    onDropTag?.(tag);
    run(c, note(c));
    return status;
  };
  // 마지막 요청을 그대로 다시(답 아래 ↻): 이것도 번호를 붙여 보내, 답만 끊겼을 때 두 번 가지 않게
  resend.again = (body) => { if (!disabled && !sending) { const c = { body, typed: body, list: [], img: null }; void run(c, note(c)); } };
  resend.focus = () => input.current?.focus();
  // "/" 목록에서 고른 앱 명령(/compact 등)은 말만 바로 보내고, 쓰던 글과 붙인 파일은 칸에 그대로 둬요
  const slash = useSlash({ ...slashIn, place: disabled ? null : slashIn?.place, text, setText, input, onSend: sending ? null : resend.again });
  useEffect(() => {
    if (!retryRef) return undefined;
    retryRef.current = resend;
    return () => { if (retryRef.current === resend) retryRef.current = null; };
  });
  const stop = async () => {
    haptic('tap');
    setStopping(true);
    try { await onStop(); } catch (e) { toast(errorText(e), 'bad'); } finally { setStopping(false); }
  };
  // 보낸 파일은 그 지시가 줄에 서 있을 때만 들고 있어요(취소하면 돌려놓게). 보낸 뒤 줄 소식이 올 만큼 기다려도 줄이 비어 있으면 놓아요
  useEffect(() => {
    if (queued || sending) return undefined;
    const timer = setTimeout(() => draft.letGo(), QUEUE_NEWS_MS);
    return () => clearTimeout(timer);
  }, [draft, queued, sending]);
  // 대기 요청 취소: 돌려받은 글과 파일은 입력칸으로(쓰던 글과 붙여 둔 파일이 있으면 그 앞에, Mac 과 같음)
  const cancelQueued = async (id) => {
    let r;
    try { r = await onQueueCancel(id); } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); return; } // Mac 이 답하지 않음
    if (!r.cancelled) { toast(t('mobile.aiParts.cancelLate'), 'note'); return; } // 그사이 시작함
    if (r.text) setText((now) => (now.trim() ? `${r.text}\n\n${now}` : r.text));
    if (limits) await attach.back(r);
  };
  const { card, rest } = useRest(!!text || attach.files.length > 0 || !!image);
  const typed = !!text.trim() || (bare && !sending); // 보낼 것이 있음(글 없이 붙인 것만도). 보내는 동안 남은 타일은 치지 않아요
  // 글이 바뀜: 빈 칸 맨 앞에 ! 를 치거나 ! 로 시작하는 글을 붙이면 셸 모드로(! 는 표시로 바뀜). 셸 모드에서는 "/" 목록을 띄우지 않아요
  const change = (el) => {
    if (shell && !inShell && !text && el.value.startsWith('!')) { setShellMode(true); setText(el.value.slice(1)); return; }
    slash.change(el);
  };
  const keyDown = (e) => {
    if (inShell && !text && (e.key === 'Backspace' || e.key === 'Escape') && !e.nativeEvent?.isComposing) { e.preventDefault(); setShellMode(false); return; }
    if (!inShell) slash.field.onKeyDown?.(e);
  };
  const shownSuggest = !disabled && !busy && !text && !inShell && !attach.files.length && !image ? suggest : '';
  return (
    <div className={`composer ai-composer${disabled ? ' off' : ''}`}>
      {/* queueAction(새 Mac 이 지금 끼워 넣을 수 있을 때): 첫 대기 요청을 지금 보내는 글자 단추 { label, run } (Mac 입력칸의 ⌘Enter) */}
      <QueueLine lineRef={fades} queued={queued} held={queueHeld} items={queueItems} action={queueAction} onSend={onQueueSend} onCancel={onQueueCancel ? cancelQueued : null} disabled={disabled} />
      {/* 그림 칩은 옛 Mac 의 그림 한 장(새 Mac 이면 [파일 첨부]로 붙여 타일로 보여요. Mac 정보를 받기 전에 붙인 그림은 그대로 함께 보내요) */}
      <AiImageChip image={image} onRemove={() => setImage(null)} />
      {inShell ? null : slash.list}
      <SuggestChip text={shownSuggest} onPick={(v) => { setText(v); requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(v.length, v.length); } }); }} />
      {/* Mac 작업 화면 입력칸과 같은 카드: 위에 (첨부한 파일 타일, 채널 입력칸과 같은 자리) 글 칸, 아래 도구 줄 [첨부] · (승인 방식 칩, foot) ……… (플랫폼 칩, chip) · 보내기/멈추기(ui/composer.css) */}
      <div ref={card} className={`composer-card${rest ? ' rest' : ''}`} {...writeArea}>
        <AiFileTiles files={attach.files} busy={sending} filing={filing} onRemove={attach.remove} />
        <div className={`composer-text ${slash.className}`}>{slash.layer}
        <textarea
          ref={setInput} className={inShell ? 'composer-input shell' : 'composer-input'} rows={1} disabled={disabled} placeholder={inShell ? t('ai.chat.shellPlaceholder') : placeholder}
          aria-label={inShell ? t('ai.chat.shellInput') : placeholder} enterKeyHint="enter" maxLength={(inShell ? SHELL_MAX : TEXT_MAX) + 1} onChange={(e) => change(e.target)} {...slash.field} onKeyDown={keyDown}
          onPaste={(e) => { const pasted = e.clipboardData?.getData('text/plain') || ''; if (pasted && pasteWillCut(e.currentTarget, pasted, TEXT_MAX)) { haptic('bad'); toast(t('mobile.composer.pasteCut', { max: TEXT_MAX }), 'bad'); } paste.onPaste(e); }} onFocus={paste.onFocus} onBlur={paste.onBlur}
        />
        </div>
        <div className="composer-tools">
          {inShell ? <span className="shell-note">{t('ai.chat.shellMode')}</span> : null}
          <AiAttachButton disabled={disabled || (!!limits && sending)} {...(limits ? { onFiles: attach.add, limits, added: attach.files, onRemove: attach.remove, toast } : { onFile: pick })} />
          {foot}
          <span className="grow" />
          {/* 플랫폼 칩과 보내기(멈추기)는 한 묶음: 한 줄에 다 안 들어가면 둘이 함께 다음 줄 오른쪽으로 내려가요(tasks.css .ai-composer-end) */}
          <span className="ai-composer-end">
            {chip}
            {/* 일하는 중에 글을 쓰면 [보내기] 왼쪽에 [멈추기]가 함께 있어요 */}
            {busy ? (
              <button type="button" className={`composer-send stop${typed ? ' side' : ''}`} disabled={disabled || stopping} onClick={stop} aria-label={t('ai.chat.stop')}>
                {stopping ? <Spinner small /> : <span className="stop-square" aria-hidden="true" />}
              </button>
            ) : null}
            {busy && !typed ? null : (
              <button type="button" className={`composer-send${canSend ? ' ready' : ''}`} disabled={!canSend && !oldMac} onMouseDown={(e) => e.preventDefault()} onClick={submit} aria-label={inShell ? t('ai.chat.runCommand') : t('composer.send')}>
                <Icon.Up size={17} sw={2.4} />
              </button>
            )}
          </span>
        </div>
      </div>
      {over ? <p className="inline-error">{t('mobile.aiParts.tooLong', { n: inShell ? SHELL_MAX : TEXT_MAX })}</p> : null}
    </div>
  );
}

// ---------- 대화 화면

/**
 * 홈 대화·채널의 내 AI 대화 화면.
 * @param {object} p
 * @param {object} p.scope { kind:'solo', key } · { kind:'room', roomId }
 * @param {string} p.ai claude · codex(모르면 '')
 * @param {React.ReactNode} p.title @param {React.ReactNode} p.sub @param {React.ReactNode} p.intro 기록이 없을 때 첫 안내
 */
// head: 머리 아래 줄(작업 공간 안내, 함수면 기록 유무 { hasLog } 를 받아요) · info(close)·infoTitle: ⋯ 시트의 앞 내용과 이름 · canReview: 바뀐 파일을 볼 폴더가 있는지(작업 공간을 열기 전에는 없음) · composer: 입력칸 대신 둘 것(작업 공간이 없을 때 [작업 공간 열기])
// entryExtra(e): 기록 줄 아래에 덧붙일 것(작업 공간의 넘겨받은 요청 줄·[방에 올리기], 3b). 홈 대화는 주지 않아요.
// remote: 이 대화의 Mac 과 이야기하는 다리. 작업이면 그 작업의 Mac(bridge/remote.js TaskRemote)
// entryNote(e): 답 글 바로 아래 한 줄(말로 바꾼 내 할 일, TaskChangeNote.jsx)
// slashActs: "/" 목록에서 고르면 폰에서 바로 하는 앱 명령 { act: 할 일 }(aiCommands.mjs APP_COMMANDS 의 act). 작업 정보·지금 하는 일은 이 화면이 더해요
// onRefresh: 당길 때 기록과 함께 다시 읽을 것(작업 공간 정보 등, 실패하면 던짐)
export function AiChat({ room, remote = room.remote, active = true, scope, ai = '', title, sub, intro, placeholder, me, toast, onBack, head = null, composer = null, composeReady = true, entryExtra = null, entryNote = null, entryExtraReady = true, info = null, infoTitle = '', onInfo = null, canReview = true, composerFoot = null, onModeLater = null, composerChip = null, infoActions = null, onRefresh = null, onAgent = null, problem: sideProblem = '', onReload = null, note = '', slashActs = null, share = null, dm = null }) {
  const { t } = useT();
  const [infoOpen, setInfoOpen] = useState(false);
  const [review, setReview] = useState(null); // 변경 사항 시트 열림 { scope, paths, n }(Review.jsx)
  const openReview = useCallback((r) => { setInfoOpen(false); setReview({ scope: 'uncommitted', ...r, n: Date.now() }); }, []);
  const { macs, mac, asking, off } = useMacs(remote);
  const manyMacs = macs.length > 1;
  const [macOpen, setMacOpen] = useState(false);
  const picked = useMacs(room.remote); // 사용 한도는 고른 Mac 의 것(작업의 Mac 과 다를 수 있어요)
  const attach = useAttachLimits(remote, mac, scope.kind); // 이 Mac 이 이 입력칸에 여러 파일을 받는지(옛 Mac 은 그림 한 장)
  const composerRetry = useRef(null); // 입력칸이 이어 둔 실패 줄을 다시 보내는 함수(AiComposer resend)
  const { data: limits, refresh: refreshLimits } = useLimitsRefresh(room, picked.mac?.sid || '', active && !!picked.mac && !picked.off); // 머리의 고리와 경고 줄에 쓰는 사용 한도(보고 있는 동안만 받아요)
  const s = useAiScope({ room, remote, scope, userId: me?.id, onAway: (sid) => toast(t('mobile.aiParts.sentTo', { mac: remote.macs.find((m) => m.sid === sid)?.device || 'Mac' })) });
  // 이 Mac 이 아는 일(옛 Mac 은 단추를 두지 않아요): 여기서부터 다시 · "!" 명령(폰에서도 승인 받기를 켠 Mac) · Codex 목표 · 승인 되돌리기
  const rewindOn = useMacFlag(remote, 'rewind');
  const shellOn = useMacFlag(remote, 'shell');
  const goalOn = useMacFlag(remote, 'goal');
  const askUndoOn = useMacFlag(remote, 'askUndo');
  const editFilesOn = useMacFlag(remote, 'editFiles') && !!attach.limits && !!remote?.turn?.editFiles; // 고쳐 보내기·되감기가 그 말의 파일도 다시 붙임(옛 Mac 은 글만 있는 말에만)
  // 그릴 기록: 차례 사이 편집 줄은 다음 답의 바뀐 파일 줄에 합치거나 회색 한 줄로 묶어요(설계 agent-activity D2, 저장은 그대로)
  // 일하는 중에 끼워 넣은 내 말은 보낸 자리(그때까지 한 일 다음)에(@app/lib/steerOrder.js, Mac 과 같음). 도는 차례의 것은 진행 칸 사이에(steered).
  const liveSid = s.live.on ? s.live.streamId || null : null;
  const asks = liveCards(s.live.parts); // 답이 질문 카드에 보이는 내 말은 말풍선을 두지 않아요(withCards)
  const { rows: placed, live: steered } = useMemo(() => placeSteers(foldBgEdits(seatQuestions(withCards(withoutRetried(s.entries), s.live.parts))), { liveStreamId: liveSid }), [s.entries, liveSid, asks]); // eslint-disable-line react-hooks/exhaustive-deps
  // 간단히 보기: 스스로 이어 답한 차례는 앞의 짧은 안내와 한 답으로(joinAuto), 도는 답이 그런 차례면 그 앞 답을 넘겨받아요(liveCarry). Mac 과 같은 계산(@app/lib/turnProgress.js)
  const quiet = useAiView() === 'compact';
  const joined = useMemo(() => (quiet ? joinAuto(placed) : placed), [quiet, placed]);
  const carry = quiet && liveSid ? liveCarry(joined, s.live.auto) : null;
  const rows = useMemo(() => (carry ? joined.slice(0, -1) : joined), [joined, carry]);
  const lastAnswer = useMemo(() => (s.live.on ? null : rows.findLast((e) => e.type === 'ai' || e.type === 'error')?.id), [rows, s.live.on]); // 복사 줄을 보일 마지막 답
  const unanswered = useMemo(() => unansweredMine(rows, s.busy || s.live.on), [rows, s.busy, s.live.on]); // "답을 받지 못했어요"(Mac 과 같은 규칙)
  const editId = useMemo(() => editableMine(s.entries, { files: editFilesOn }), [s.entries, editFilesOn]); // [수정해서 보내기]를 둘 내 말
  // 진행 판(WorkSheet.jsx): 상태 줄·할 일 카드·지난 일·바뀐 파일의 줄이 열어요. 대화 안 "‘X’ 끝남" 줄은 "지금 하는 일"로
  const work = useRef(null);
  const openStep = useCallback((view) => work.current?.open(view), []);
  const openAgent = useCallback((ref) => { haptic('select'); work.current?.open({ agent: ref }); }, []);
  const openNow = useCallback(() => work.current?.open({ list: true }), []);
  const openTasks = s.extra.tasks.length ? openNow : null;
  const modeLater = s.extra.modeLater === true;
  useEffect(() => { onModeLater?.(modeLater); }, [modeLater, onModeLater]); // 입력칸 아래 승인 방식 칩이 보여요(AiTaskMeter.jsx)
  const lastMeAt = useMemo(() => { for (let i = s.entries.length - 1; i >= 0; i--) if (s.entries[i].type === 'me' && !s.entries[i].compact) return Date.parse(s.entries[i].at || '') || 0; return 0; }, [s.entries]); // 대화 요약본은 내 요청이 아님
  const reviewTurn = useMemo(() => (review ? turnFilesOf(s.entries, s.live, review.turn) : null), [review, s.entries, s.live]); // git 이 아닌 폴더에서 시트가 보일 이번 차례 파일
  const approvals = useContext(ApprovalContext);
  // 계획 카드의 [더 다듬기]: 카드에 바로 답하지 않고 입력칸으로 가서 고칠 점을 기다려요(보내면 그 말이 카드의 답, Mac 과 같음)
  const [refining, setRefining] = useState(null); // 고칠 점을 기다리는 카드 번호
  const dock = useDock(approvals, scope, s.live.parts); // 기다리는 승인·질문·계획은 입력칸 위 칸에 모음
  const scroller = useRef(null);
  const nearBottom = useRef(true);
  const turns = useRef(0);
  const keepFrom = useRef(null);
  const [older, setOlder] = useState(false);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (turns.current !== (s.turns || 0)) { turns.current = s.turns || 0; nearBottom.current = true; } // 다른 Mac 을 고름: 앞 대화를 올려 보던 중이었어도 맨 아래부터
    if (keepFrom.current !== null) { keepPlace(el, keepFrom.current); keepFrom.current = null; return; }
    if (nearBottom.current) toEnd(el);
  }, [s.entries, s.live, s.activity, s.notice, s.problem, sideProblem, entryExtraReady]); // entryExtraReady: 답 아래 줄([질문에 답장] 등)이 늦게 붙어도 가리지 않게
  useEffect(() => {
    const keep = () => { const el = scroller.current; if (!el) return; holdTop(el); if (nearBottom.current) toEnd(el); }; // 올려 읽던 중에 머리 아래 띠가 생기거나 사라져도 그 자리
    window.addEventListener('resize', keep);
    // 입력칸 위 칸(상태 줄·승인 칸·할 일 줄)이 생기거나 접혀 기록 칸 크기만 바뀌어도 맨 아래를 지켜요(설계 agent-activity P7)
    const ro = typeof ResizeObserver === 'function' && scroller.current ? new ResizeObserver(keep) : null;
    ro?.observe(scroller.current);
    return () => { window.removeEventListener('resize', keep); ro?.disconnect(); };
  }, []);

  const loadOlder = async () => {
    if (older || !s.cursor) return;
    setOlder(true);
    try {
      // 자리는 옛 줄을 붙이기 바로 앞에 재요: 기다리는 사이 새 줄이 오거나 더 올려 보아도 보던 줄이 그대로예요
      await s.loadOlder(() => { const el = scroller.current; keepFrom.current = el && markHeight(el); }, () => stopped(scroller.current));
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setOlder(false);
    }
  };
  // 맨 아래에서 조금만 올라와도 둥근 '맨 아래로' 단추(Mac 에이전트 화면과 같은 기준, lib/toBottom.js)
  const [away, setAway] = useState(false);
  const place = (el, again = false) => { // again: 굴리지 않았어도 다시 잼
    if (again || !stillPut(el)) nearBottom.current = glidesDown(el) || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAway(awayFromBottom(el)); // 값이 같으면 다시 그리지 않아요
  };
  const isReading = () => !nearBottom.current;
  // 접은 줄을 펼쳐 바닥에서 멀어졌으면 새 말이 와도 따라가지 않아요: 펼친 줄이 밀려 올라가지 않게(Mac 과 같은 lib/scrollFollow.js)
  const onOpenInPlace = (e) => {
    if (!opensInPlace(e.target)) return;
    nearBottom.current = false;
    requestAnimationFrame(() => { if (scroller.current) place(scroller.current, true); });
  };
  const onScroll = (e) => {
    const el = e.currentTarget;
    place(el);
    if (wantsOlder(el)) loadOlder();
  };
  const toBottom = () => {
    const el = scroller.current;
    if (!el) return;
    haptic('tap');
    nearBottom.current = true;
    glideEnd(el);
  };
  // 답할 계획의 글로 데려간 동안은 맨 아래를 따라가지 않고, 답하면 다시 따라가요(Mac 과 같은 lib/planSight.js)
  const tookPlan = usePlanReturn(scroller, dock.list.map((d) => d.id), () => { const el = scroller.current; nearBottom.current = true; if (el) toEnd(el); });
  const onPlanShown = (id) => { if (nearBottom.current) tookPlan(id); nearBottom.current = false; };
  // att: 옛 그림 한 장 또는 여러 파일(AiComposer), aiFeed.send 가 둘 다 받아요
  const send = async (text, att, tag) => {
    nearBottom.current = true;
    return s.send(text, att, tag);
  };
  // 변경 의견 보내기: 실패하면 의견이 시트에 그대로 남으므로 대화에는 같은 글의 실패 줄을 남기지 않아요(다시 보내면 말풍선이 둘이 되던 것)
  // 답만 끊겼으면 갔는지 확인하고, 간 의견은 aiDraft.js 가 지워요(notes: 보내는 의견의 번호들). null: 확인하는 사이 의견을 모두 지움
  const sendReview = async (text, notes) => {
    const went = await s.draft.sendNotes({ body: text, notes, mac: remote.mac?.sid }, (tag) => send(text, undefined, tag));
    if (went === false) throw new Error(t('mobile.draft.sendFailed'));
    return went;
  };
  // 보내지 못한 까닭: 그 글 아래 회색 줄(SendNote)이 화면에 보이면 그 줄이 말해요(위쪽 알림까지 뜨면 같은 말이 두 번). 줄이 없거나 화면 밖이면 알림으로.
  const failText = (why) => { requestAnimationFrame(() => requestAnimationFrame(() => { if (!noteInView(scroller.current)) toast(why, 'bad'); })); }; // 실패 줄이 그려진 뒤에 봐요
  // 지금 끼워 넣을 수 있는지(Mac 의 info.steer 이고 일하는 중일 때 범위 상태 extra.steer): 'now' 지금 하는 일에 · 'plan' Codex 계획 카드에 고칠 점으로 · '' 끝난 뒤 보내요(옛 Mac·ACP·검토 등)
  const steerMode = attach.steer && s.busy ? s.extra.steer || '' : '';
  // 승인·질문 카드에 답을 기다리는 동안 끼워 넣었으면 그때 떠 있던 카드 번호들: 그 카드 밑에 "답한 뒤 에이전트가 봐요" 한 줄(Mac 과 같음)
  const [steerNote, setSteerNote] = useState(null);
  const noteSteered = () => { if (steerMode === 'now' && dock.list.length) setSteerNote(new Set(dock.list.map((d) => d.id))); };
  const steeredSeen = useRef(null);
  useEffect(() => {
    const e = s.entries.findLast?.((x) => x?.type === 'me');
    const id = e?.steered && (e.files?.length || e.quotes > 0) ? e.id : '';
    if (steeredSeen.current === null) { steeredSeen.current = id; return; } // 처음 연 기록의 옛 줄에는 띄우지 않아요
    if (!id || steeredSeen.current === id) return;
    steeredSeen.current = id;
    noteSteered();
  }, [s.entries]); // eslint-disable-line react-hooks/exhaustive-deps
  // 입력칸의 보내기: 일하는 중이고 끼워 넣을 수 있으면 지금 하는 일에 넣어요(Mac 입력칸의 보내기 단추·⌘Enter 와 같음). 사진·파일을 붙인 말도 함께 넣어요(Mac 이 줄에 세운 뒤 곧바로).
  // 못 넣으면 대기열로 가고, 대기 줄에 바로 보여서 따로 알리지 않아요. 계획 카드의 고칠 점은 글만이라 붙인 말은 줄에서 가요.
  const composerSend = async (text, att, tag) => {
    const now = !!steerMode && (!att || steerMode === 'now');
    const r = await send(text, now ? { ...(att?.bytes ? { image: att } : att || {}), now: true } : att, tag); // 옛 그림 한 장(bytes)도 같은 모양으로
    if (!now) return;
    if (r?.steered) noteSteered(); // 붙인 말은 Mac 이 줄에 세운 뒤 넣어서, 넣었다는 기록 줄이 오면 알려요(아래 steeredSeen)
  };
  // [지금 보내기]는 보내는 동안 막아요(빨리 두 번 눌러 대기 요청 두 개가 끼워 넣어지지 않게, Mac 도 본 번호로 한 번 더 확인)
  const [promoting, setPromoting] = useState(false);
  const promotingRef = useRef(false);
  // 첫 대기 요청을 지금 넣을 수 있는지는 Mac 대기 줄과 같은 판단(steerFits): 대기 중에 플랫폼을 바꾼 요청이면 처음부터 [지금 보내기] 없이 "차례를 기다려요"만
  const queueFits = s.queueSteer && steerFits({ canSteer: true, steerAi: s.queueAi }, s.extra);
  const queueAction = steerMode && queueFits ? {
    label: t(steerMode === 'plan' ? 'mobile.aiParts.sendQueuedPlan' : 'mobile.aiParts.sendQueuedNow'),
    pending: promoting,
    run: async () => {
      if (promotingRef.current) return;
      promotingRef.current = true;
      setPromoting(true);
      haptic('tap');
      nearBottom.current = true;
      try {
        const r = await s.steerQueued();
        if (r.steered) noteSteered(); // 못 넣었으면 대기 줄에 그대로 남아 차례가 오면 가요
      } catch (e) { toast(errorText(e), 'bad'); } finally { promotingRef.current = false; setPromoting(false); }
    },
  } : null;
  // 멈춘 뒤 보류된 요청의 [보내기](Mac 대기 줄과 같음). 그사이 보냈거나 취소했으면 알리지 않아요(새 대기 줄이 곧 와요)
  const sendHeld = async (id) => {
    haptic('tap');
    nearBottom.current = true;
    try { await s.sendQueued(id); } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); }
  };
  const shownPlaceholder = !s.busy ? placeholder : steerMode === 'plan' ? t('mobile.aiParts.planFeedback') : steerMode ? placeholder : t('ai.chat.busyAfter');
  // 실패 줄의 [다시 보내기]: 입력칸이 보낸 줄(tag)이면 그 글·첨부를 함께(받은 번호·같은 묶음), 표 없는 옛 줄만 예전처럼 글만(retryAction)
  // 줄에 넘기는 함수는 늘 같은 것(retry): 그릴 때마다 새 함수면 글이 흘러나오는 동안 지난 답이 모두 다시 그려져요
  const retryNow = useRef(null);
  const retry = useCallback((e) => retryNow.current(e), []);
  retryNow.current = (e) => {
    const action = retryAction(e.tag, e.tag ? composerRetry.current?.(e.tag) : undefined);
    if (action === 'done' || action === 'busy') return; // 보내는 중이면 겹쳐 보내지 않아요(줄은 그대로)
    if (action === 'later') return; // 입력칸이 막 그려지는 중(입력칸이 없는 동안은 canRetry 로 ↻ 를 흐리게 둬요)
    if (action === 'missing') { s.draft.takeBack(e); s.drop(e.id); return; } // 이어 둔 내용이 없음: 글을 입력칸에(열린 기록에 있던 줄도 함께 지움)
    s.drop(e.id);
    send(e.text).catch((err) => (err?.code === 'cancelled' ? s.draft.set('text', (now) => (now.trim() ? `${e.text}\n\n${now}` : e.text)) : failText(errorText(err)))); // 물음에서 취소함: 쓰던 글을 덮지 않고 입력칸에 되돌려요
  };

  const offline = !mac || off;
  const otherComposer = typeof composer === 'function' ? composer({ hasLog: s.entries.length > 0 }) : composer; // 작업 공간을 열기 전의 [열기] 등: 보낼 입력칸이 아직 없어요
  const canRefine = steerMode === 'plan' && !offline && composeReady && !otherComposer;
  // 옛 Mac 은 카드가 기다리는 동안 보낸 말을 줄 세워 끝나지 않으니, 고칠 점으로 받는다고 알려 준 때만(아니면 예전처럼 바로 답함)
  const refine = (id) => { setRefining(id); dock.setId(id); composerRetry.current?.focus?.(); };
  // 카드에서 연 시트의 [더 다듬기]도 이 대화의 입력칸으로 와요
  const refineHere = useRef(null);
  refineHere.current = (id) => { if (!active || !canRefine || !dock.list.some((d) => d.id === id)) return false; refine(id); return true; };
  useEffect(() => approvals?.onRefine?.((id) => refineHere.current(id)), [approvals?.onRefine]);
  // 다른 화면의 [더 다듬기]로 열렸으면 그 요청과 입력칸이 준비되는 대로 이어요. 화면이 다 들어온 뒤 키보드가 올라오게 초점은 조금 늦게(Composer.jsx 와 같음)
  useEffect(() => {
    const next = approvals?.refineNext?.current;
    if (!next || !composerRetry.current || Date.now() > next.until || !refineHere.current(next.id)) return;
    approvals.refineNext.current = null;
    setTimeout(() => composerRetry.current?.focus?.(), 320);
  });
  // 마지막 답·오류의 다시 하기: 마지막 내 요청 글을 그대로 다시 보내요(Mac 의 답 아래 ↻ 와 같음). 언제 두는지는 aiState.js againText
  const lastRow = rows.findLast((e) => !isEndedNote(e));
  const limitCard = hasLimitCard(s.extra.wait); // 한도 카드가 떠 있음
  const redo = againText(s.entries, lastRow, scope.kind === 'room');
  // 끝내지 못한 놓친 내용 요약: 같은 곳부터 다시 요약해요(Mac 의 실패 줄 [다시 시도]와 같음)
  const summaryAfter = scope.kind === 'room' && lastRow?.type === 'error' && Number.isSafeInteger(lastRow.summaryAfter) ? lastRow.summaryAfter : null;
  const againOn = !offline && !s.busy && !s.live.on && (summaryAfter !== null || (composeReady && !!redo));
  // 조사하지 못한 질문의 [다시 조사](Mac AiChat 오류 줄과 같음): 채널 작업 공간의 마지막 줄이고 일하는 중이 아닐 때
  const researchOn = !offline && !s.busy && !s.live.on && scope.kind === 'room' && !!remote?.room?.retryQuestion;
  const research = useCallback((qid) => remote.room.retryQuestion(scope.roomId, qid), [remote, scope.roomId]);
  const again = useRef(null);
  again.current = () => (summaryAfter !== null ? askSummary(room, { roomId: scope.roomId, afterId: summaryAfter, remote }).catch((err) => toast(errorText(err), 'bad')) : composerRetry.current ? composerRetry.current.again(redo) : send(redo).catch((err) => { if (err?.code !== 'cancelled') toast(errorText(err), 'bad'); })); // 입력칸이 아직 없으면(작업 공간 열기 전) 글만
  const runAgain = useCallback(() => again.current(), []);
  // Mac 이 끊기면(짧은 끊김은 useMacs 가 넘겨요) 그때에 시계를 멈추고, 다시 이어져 지금 모습을 새로 받을 때까지 그대로 둬요
  const offAt = useRef(0);
  if (offline) offAt.current ||= Date.now();
  else if (!s.stale) offAt.current = 0;
  const cut = offAt.current;
  // 작업판(모르면 null): 카드·판·보조 에이전트 상세·기록 줄이 모두 이것 하나로 도는지 봐요(aiFeed.js feedBoard, Mac 과 같은 규칙)
  const board = useMemo(() => { const m = feedBoard(s); return m && [...m.values()]; }, [s.extra, !!s.live.on]); // eslint-disable-line react-hooks/exhaustive-deps
  // 도는 일(할 일 카드·"지금 하는 일" 판): 작업판과 도는 조각에서. 닫은 줄은 범위마다 기억해요
  const gone = dismissedOf(scopeKeyOf(scope));
  const [closed, setClosed] = useState(0);
  const dismiss = useCallback((id) => { dismissedOf(scopeKeyOf(scope)).add(id); setClosed((n) => n + 1); }, [scopeKeyOf(scope)]); // eslint-disable-line react-hooks/exhaustive-deps
  const waitingFor = waitingParts(joined, { on: s.live.on, auto: s.live.auto }); // 기다리며 쉬는 동안·이어 답하는 첫머리에도 남은 할 일이 카드에 남게(Mac 과 같음)
  const keptCard = useRef(null);
  const card = useMemo(() => {
    const c = quiet ? progressCard(s.live.on ? s.live.parts : [], { board, boardKnown: !!board, since: lastMeAt, dismissed: gone, last: waitingFor }) : null;
    return (keptCard.current = keepCard(c && (s.live.on || c.live) ? c : null, keptCard.current)); // 같은 줄은 지난번 객체 그대로
  }, [quiet, s.live, board, lastMeAt, gone, closed, waitingFor]);
  // 카드가 길어져도(보조 에이전트가 늘어남) 맨 아래를 보던 화면은 맨 아래 그대로
  useLayoutEffect(() => { const el = scroller.current; if (el && nearBottom.current && keepFrom.current === null) toEnd(el); }, [card]);
  const canStopTask = !s.noTaskStop;
  const stopTasks = useCallback((ids) => stopEach(ids, s.stopTask, (m) => toast(m, 'bad'), errorText), [s.stopTask, toast]); // 안 된 것은 몇 개든 알림 한 번
  const undo = useMemo(() => ({ busy: s.busy, run: remote?.turn?.undo && !offline ? (id) => remote.turn.undo(scope, id) : null, toast }), [s.busy, remote, scopeKeyOf(scope), offline, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  const [heldAnswer, setHeldAnswer] = useState(null); // 길게 누른 지난 답 { text, when }
  const closeHeld = useCallback(() => setHeldAnswer(null), []);
  // 안내 띠의 [다시 시도]로 다시 읽기(방·스레드와 같은 edge 'bottom', 끌어서 읽는 동작은 없음): 기록·진행을 다시 받고, 화면이 준 것(onRefresh)도 함께.
  const pull = usePull(() => Promise.all([s.reload(), onRefresh ? onRefresh() : null]), { edge: 'bottom' });
  // 읽지 못함(기록, 또는 화면이 준 것 sideProblem: 작업 공간 정보)은 한 곳에서만: 기록이 있으면 그 아래 한 줄, 없으면 가운데. Mac 이 꺼져 있으면 위 Mac 띠가 이미 알려요
  const problem = offline || s.loading ? '' : s.problem || sideProblem;
  const readAgain = () => Promise.all([s.problem ? s.load() : null, sideProblem ? onReload?.() : null]);
  // 넣을 것이 없으면(아직 열지 않은 작업 공간) ⋯ 를 두지 않아요. 머리 오른쪽은 어디서나 고리 + ⋯(D-38)
  const onlyReview = !info && !infoActions;
  // 새 대화의 안내는 읽었더니 비었을 때만: 읽는 중이면 뼈대, Mac 이 꺼져 읽지 못했으면 본문을 비워 둬요(위 'Mac 꺼짐' 띠가 알려요, D-39)
  const empty = s.read && !s.loading && !s.problem && !problem && !s.entries.length && !s.live.on && !s.live.parts.length;
  // 상태 줄의 지금 차례 글: 일하는 중이면 시계, 승인·질문의 답을 기다리면 그 글(승인 칸에 카드가 있으면 카드가 곧 표시라 두지 않음, LiveText 와 같은 규칙)
  const liveWaiting = dock.list.length > 0 || waitsForMe(s.live.parts);
  const liveShown = s.live.on && !(liveWaiting && dock.list.length > 0);
  const nowRows = useMemo(() => nowList(s.live.parts, { board, boardKnown: !!board, dismissed: gone }), [s.live.parts, board, gone, closed]);
  const hasSteps = useMemo(() => quiet && s.live.on && nowSteps(s.live.parts).length > 0, [quiet, s.live.on, s.live.parts]); // 하는 중 줄을 누르면 보일 이 차례의 일
  const hasNow = hasSteps || nowRows.live.length + nowRows.bg.length + nowRows.done.length > 0;
  // 답이 이어지는 동안에도 지난 대화 줄은 그대로 둬요. 날짜와 언어가 바뀌면 날짜 줄도 갱신해요.
  const today = new Date().toDateString();
  const where = scopeKeyOf(scope);
  const { drop } = s;
  const canRetry = composeReady && !offline && !otherComposer; // otherComposer 는 그릴 때마다 새 JSX 일 수 있어 참·거짓만 메모에 넣어요
  // 입력칸에 글을 넣어요: 쓰던 글이 있으면 그 뒤에 이어 붙여요(쓰던 글을 지우지도, 가져온 말을 버리지도 않게, Mac 과 같음)
  const putDraft = useRef(null);
  putDraft.current = (text) => { s.draft.set('text', (now) => (now.trim() ? `${now}\n\n${text}` : text)); requestAnimationFrame(() => composerRetry.current?.focus?.()); };
  // [수정해서 보내기]: 마지막 내 말의 글을 입력칸으로(Mac 의 말풍선 아래 줄과 같음)
  const canEdit = useCallback((e) => canRetry && e.id === editId, [canRetry, editId]);
  // 그 말의 파일은 Mac 이 보낸 사본을 다시 붙여 준 번호로 입력칸에(Mac filesBack 과 같음, 다시 올리지 않음). 찾지 못한 파일은 Mac 과 같은 알림
  const filesBack = async (got) => {
    const list = Array.isArray(got?.files) ? got.files : [];
    if (list.length && attach.limits) {
      const { added, left } = s.draft.giveBack('', list, attach.limits.count);
      if (left) toast(t('main.app.filesAtOnce', { max: attach.limits.count }), 'bad');
      await keepAll(s.draft, added, (f) => s.draft.set('files', (cur) => cur.filter((x) => x !== f)), (why) => toast(why, 'bad'));
    }
    if (got?.missing) toast(t('main.aiFiles.couldntFindFileRecord'), 'bad');
  };
  const filesRef = useRef(filesBack);
  filesRef.current = filesBack;
  const editMine = useCallback((e) => {
    if (e.text) putDraft.current(e.text);
    if (e.files?.length && editFilesOn) remote.turn.editFiles(scope, e.id).then((got) => filesRef.current(got), (err) => toast(errorText(err), 'bad'));
  }, [editFilesOn, remote, where, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  // [여기서부터 다시](Mac 과 같은 확인·같은 길): 되는지는 Mac 이 그 줄을 보고 알려 줘요(지금 세션의 말·일하지 않음·ACP 아님). 일하는 중에는 두지 않아요
  const canRewind = rewindOn && !offline && !s.busy && !s.live.on && !!remote?.turn?.rewind;
  const checkRewind = canRewind ? (e) => (e.aside || e.handoff ? Promise.resolve(null) : remote.turn.rewind(scope, e.id, { check: true })) : null;
  const [rewindAsk, setRewindAsk] = useState(null); // { e, files, legacy, stops, conflict }
  const askRewind = (e, c) => setRewindAsk({ e, files: c.files || 0, legacy: !!c.legacy, stops: c.stops || null });
  const doRewind = async (files) => {
    const { e } = rewindAsk;
    try {
      const r = await remote.turn.rewind(scope, e.id, { files, attach: editFilesOn && !!e.files?.length });
      setRewindAsk(null);
      if (r?.text) putDraft.current(r.text);
      if (r?.attach) void filesBack({ files: r.attach, missing: r.missing });
      if (r?.failed) toast(t('ai.chat.rewoundSome', { n: r.files, failed: r.failed }), 'bad');
      else if (r?.files) toast(t('ai.chat.undoDone', { n: r.files })); // 기록만 되감았으면 입력칸에 글이 돌아온 것으로 알 수 있어요
    } catch (err) {
      if (files && ['undo_conflict', 'undo_missing'].includes(err?.code)) setRewindAsk({ e, files: 0, conflict: errorText(err) }); // 파일은 두고 기록만 되감을지 다시 물어요
      else { setRewindAsk(null); toast(errorText(err), 'bad'); }
    }
  };
  // 명령 결과를 다음 요청에서 빼기(그 줄의 붙임 표시를 보내는 새 Mac 만 단추가 보여요)
  const omitShell = useCallback((id) => remote.turn.omitShell(scope, id).catch((err) => toast(errorText(err), 'bad')), [remote, where, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  const onOmitShell = offline || !remote?.turn?.omitShell ? null : omitShell;
  // 홈 대화 답의 [공유](Mac SoloShareDialog): 보낼 채널 목록을 받은 화면만
  const [shareText, setShareText] = useState(null);
  const onShare = share && scope.kind === 'solo' ? setShareText : null;
  const historyRows = useMemo(() => {
    const days = dayStarts(rows);
    return rows.map((e, i) => (
      <div key={e.id} className="ai-eid" data-eid={e.id}>
        {days.has(i) ? <div className="day" role="separator"><span>{days.get(i)}</span></div> : null}
        <AiEntry e={e} ai={ai} me={me} where={where} onRetry={canRetry ? retry : null}
          onDrop={drop} onAgain={againOn && e === lastRow ? runAgain : null} onResearch={researchOn && e === lastRow ? research : null} extra={entryExtra} note={entryNote} toast={toast}
          last={e.id === lastAnswer} onHold={setHeldAnswer} offline={offline} limitCard={limitCard && e === lastRow} working={WORK_TYPES.has(e.type) && s.busy}
          unanswered={unanswered.has(e.id)} onShare={onShare} onOmitShell={onOmitShell} dm={dm} />
      </div>
    ));
  }, [rows, today, t, ai, me, where, canRetry, offline, retry, drop, againOn, researchOn, research, lastRow, runAgain, entryExtra, entryNote, toast, lastAnswer, limitCard, s.busy, unanswered, onShare, onOmitShell, dm]);
  // 보조 에이전트 판의 [대화에서 보기]: 판을 닫고 그 줄로(Mac goTurn 과 같음). 도는 차례의 것이면 맨 아래로
  const goTurn = useCallback((ref) => {
    const el = scroller.current;
    if (!el) return;
    const row = rows.findLast((e) => Array.isArray(e.parts) && findAgentPart([e.parts], ref));
    const box = row && el.querySelector(`[data-eid="${CSS.escape(row.id)}"]`);
    nearBottom.current = !box;
    if (!box) { glideEnd(el); return; }
    box.querySelector('.ai-row, .msg-system')?.scrollIntoView({ block: 'center' });
    box.classList.add('flash');
    setTimeout(() => box.classList.remove('flash'), 2400);
  }, [rows]);
  // Codex 목표 줄: 열 때와 일이 끝날 때 Mac 에 지금 목표를 물어요(답은 범위 상태 extra.goal 로 와요, Mac 과 같음)
  const goal = ai === 'codex' && goalOn ? s.extra.goal || null : null;
  useEffect(() => {
    if (ai !== 'codex' || !goalOn || offline || s.busy || !remote?.turn?.goal) return;
    remote.turn.goal(scope, 'get').catch(() => {});
  }, [ai, goalOn, offline, s.busy, where]); // eslint-disable-line react-hooks/exhaustive-deps
  const goalReady = !offline && composeReady && !otherComposer;
  const sendGoal = (objective) => (composerRetry.current ? composerRetry.current.again(`/goal ${objective}`) : send(`/goal ${objective}`).catch((err) => { if (err?.code !== 'cancelled') toast(errorText(err), 'bad'); }));
  const clearGoal = () => remote.turn.goal(scope, 'clear').catch((err) => toast(errorText(err), 'bad'));
  // 대화 안 찾기(⋯ 의 [작업에서 검색]): 찾은 자리로 옮기면 맨 아래 따라가기를 멈춰요
  const finder = useChatFind(scroller, [rows, s.live.parts], () => { nearBottom.current = false; });
  useEffect(() => { finder.close(); }, [where]); // eslint-disable-line react-hooks/exhaustive-deps
  const askUndo = useAskUndoState(remote, askUndoOn && !offline, toast, scope);
  // "!" 명령(info.shell): Mac 입력칸의 셸 모드와 같은 실행. 일하는 중이면 끝난 뒤 실행해요(Mac 이 줄을 세움)
  const runShell = useCallback((command) => { nearBottom.current = true; return remote.turn.shell(scope, command); }, [remote, where]); // eslint-disable-line react-hooks/exhaustive-deps
  const openInfo = () => { onInfo?.(); setInfoOpen(true); };
  // /goal(Codex, info.goal): 입력칸에 "/goal "을 채워 목표 글을 이어 쓰게(보내면 Mac 이 목표로 받아요, aiCommands.mjs typedOp)
  const goalAct = ai === 'codex' && goalOn ? { goal: () => { s.draft.set('text', (now) => `/goal ${now.trimStart()}`); requestAnimationFrame(() => composerRetry.current?.focus?.()); } } : {};
  const slash = { remote, ai, place: scope.kind === 'room' ? { roomId: scope.roomId } : { key: scope.key }, ops: SLASH_OPS, acts: { ...slashActs, ...goalAct, ...(onlyReview && !canReview ? {} : { status: openInfo }), ...(hasNow ? { tasks: openNow } : {}) } };
  // 크게 보는 그림: 이 대화의 그림(보낸 사진·답 속 그림·도구 결과)을 보이는 차례대로 넘겨요. 줄이 바뀌어도 보던 그림은 그대로예요(@app/lib/agentPics.js)
  const [pic, setPic] = useState(null); // { row, id, own }
  const openPic = useCallback((row, id, own) => setPic({ row, id, own }), []);
  const openTextPic = useCallback((src, name, row, text) => setPic({ row, id: dataPicId(src), own: { ...dataPics(text, src, name || t('chat.markdown.image')), box: document.body } }), [t]);
  const liveRows = () => {
    const segs = liveSegments(s.live.parts, steered, { dropped: s.live.droppedIds });
    // 그림이 든 조각(글 속 그림·도구 결과)만 보이는 차례대로. 도구 그림은 낸 일 바로 아래에 있어요
    const words = segs.map((x, i) => [...(carry && !i ? carriedParts(carry, x.parts) : []), ...x.parts].filter((p) => p.kind === 'text' || p.kind === 'thinking' || picsOf(p).length > 0));
    return segs.flatMap((x, i) => [{ id: `${s.live.streamId}~${i}`, type: 'aiSteps', parts: words[i] }, ...(x.me ? [x.me] : [])]);
  };
  const pics = useMemo(() => (pic ? chatPics([...rows, ...liveRows()], (p, e) => (p.kind === 'tool' ? toolPic(p.ref)
    : p.kind === 'data' ? safeDataImage(p.src) && { f: { id: dataPicId(p.src), name: p.name || t('chat.markdown.image'), src: p.src } }
      : p.kind === 'sent' && !p.staged && isSentPic(p.f) ? sentPic(where, e.id, p.i, p.f) : null)) : []), [!pic, rows, s.live.parts, steered, where, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const picStart = pic && findPic(pics, pic.row, pic.id);
  const liveNote = useLiveNote(scopeKeyOf(scope), s.live.on, s.loading, rows.findLast?.((e) => e.type === 'ai' || e.type === 'error') || null);
  return (
    <AiRemote.Provider value={remote}><TurnData.Provider value={s.turnData}><MacFiles remote={remote} scope={scope} toast={toast} on={attach.files}>
    <ChatPics.Provider value={openPic}><PicStrip.Provider value={FlowPics}>
    <ImageOpener.Provider value={openTextPic}>
    <DockProvider value={dock.ctx}>
    <ReviewContext.Provider value={openReview}>
    <UndoContext.Provider value={undo}>
    <AskUndo.Provider value={askUndo}>
    <FindText.Provider value={finder.find?.query?.trim() ? finder.find.query : ''}>
    <TaskBoard tasks={board} skew={s.skew} heardAt={s.heardAt} offAt={cut}>
    <TasksOpen.Provider value={openTasks}>
    <AgentOpen.Provider value={openAgent}>
    <StepOpen.Provider value={openStep}>
    <BoardList.Provider value={s.extra.tasks}>
    <div className="screen ai-screen">
      <Header title={title} sub={sub} onBack={onBack} right={<>
        <UsageRing room={room} data={limits} ai={ai} onRefresh={refreshLimits} />
        {onlyReview && !canReview && !manyMacs && !s.entries.length ? null : <IconButton icon="More" label={infoTitle || t('session.info.title')} onClick={openInfo} />}
      </>} />
      <Sheet open={infoOpen} onClose={() => setInfoOpen(false)} title={infoTitle || t('session.info.title')}>
        {/* 위: 이 작업이 무엇인지(카드로 묶은 사실), 아래: 할 수 있는 일. 사실 줄이 동작 줄 밑에 구분 없이 붙어 있던 것(2026-12-14 소유자 지적) */}
        {info ? info(() => setInfoOpen(false)) : null}
        {/* Mac 이 여럿이면 이 일을 할 Mac(머리 아래 줄로 늘 떠 있던 것, 2026-12-30) */}
        {manyMacs ? <Section className="task-facts"><NavRow icon="Laptop" tone="mono" title={t('mobile.aiParts.runMac')} value={macPicked(t, { remote, macs, mac })} onClick={() => { haptic('tap'); setInfoOpen(false); setMacOpen(true); }} /></Section> : null}
        {/* 변경 사항 검토는 문서 아이콘(이름 바꾸기의 연필과 겹치지 않게) */}
        <SheetAction icon="Doc" onClick={() => openReview({ scope: 'uncommitted' })}>{t('review.open')}</SheetAction>
        {s.entries.length ? <SheetAction icon="Search" onClick={() => { setInfoOpen(false); finder.open(); }}>{t('ai.chat.find')}</SheetAction> : null}
        {infoActions ? <><hr className="sheet-sep" />{infoActions(() => setInfoOpen(false), infoOpen, s)}</> : null}
      </Sheet>
      <ReviewSheet req={review} onClose={() => setReview(null)} remote={remote} scope={scope} send={sendReview} checking={s.checking} ready={!offline} toast={toast} turnFiles={reviewTurn} />
      <WorkSheet ctl={work} remote={remote} scope={scope} me={me} toast={toast}
        snap={{ entries: s.entries, parts: s.live.parts, steps: quiet, board, skew: s.skew, dismissed: gone, stopTask: canStopTask ? s.stopTask : null, send: sendReview, checking: s.checking, ready: !offline, goTurn }} />
      <HeldAnswer held={heldAnswer} onClose={closeHeld} me={me} toast={toast} canEdit={canEdit} onEdit={editMine} checkRewind={checkRewind} onRewind={askRewind} />
      <RewindConfirm ask={rewindAsk} onRun={doRewind} onClose={() => setRewindAsk(null)} />
      {share ? <ShareSheet text={shareText} rooms={share.rooms} spaces={share.spaces} api={room.api} userId={me?.id} onClose={() => setShareText(null)} toast={toast} /> : null}
      <MacSheet open={macOpen} remote={remote} macs={macs} onClose={() => setMacOpen(false)} />
      <MacBanner remote={remote} macs={macs} mac={mac} off={off} />
      {/* 경고 구간은 머리의 고리 색으로 알리고, 줄은 다 썼을 때만(2026-12-30) */}
      <LimitNote warnOnly data={limits} ai={ai} ringed className="ai-limit" onRefresh={refreshLimits} />
      {typeof head === 'function' ? head({ hasLog: s.entries.length > 0 }) : head}
      <GoalLine goal={goal} ready={goalReady} working={s.busy} onResume={() => sendGoal(goal.objective)} onEdit={() => { s.draft.set('text', `/goal ${goal.objective}`); requestAnimationFrame(() => composerRetry.current?.focus?.()); }} onClear={clearGoal} />
      <FindBar f={finder} />
      <div className="msg-area">
        <p className="sr-only" aria-live="polite">{liveNote}</p>
        <div className="scroll messages ai-thread" ref={scroller} onScroll={onScroll} onClickCapture={onOpenInPlace} {...pull.bind}>
          {s.loading && (!offline || asking) ? <Skeleton rows={4} kind="thread" /> : null}
          {s.cursor ? <div className="older" aria-live="polite"><LoadingLine active={older} text={t('mobile.aiParts.older')} idle={<button type="button" className="link-btn" onClick={loadOlder}>{t('mobile.aiParts.olderIdle')}</button>} /></div> : null}
          {problem && !s.entries.length ? <LoadFail className="whole" text={problem} onRetry={readAgain} /> : null}
          {empty ? <div className="ai-intro">{intro}</div> : null}
          {historyRows}
          <Fence where="ai-live" id={s.live.streamId}><LiveCard ai={ai} scope={scope} live={s.live} activity={cut ? null : s.activity} me={me} steered={steered} strip={liveShown} waiting={liveWaiting} toast={toast} carried={carry} now={hasSteps && liveShown && !liveWaiting && !cut} /></Fence>
          <ReadingSpot list={scroller} turn={quiet ? liveTurn(s.live) : ''} reading={isReading} live=".ai-row.ai.live" past=".ai-row.ai:not(.live)"
            done={(turn) => s.entries.some((e) => (e.type === 'ai' || e.type === 'error') && e.turn === turn)} />
          <ProgressCard card={card} onStop={canStopTask ? stopTasks : null} onDismiss={dismiss} />
          {s.notice ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {s.notice}</p> : null}
          {problem && s.entries.length ? <FailRow beside text={problem} onRetry={readAgain} /> : null}
          {pull.indicator}
        </div>
        {away ? <button ref={fades} type="button" className="to-bottom" onClick={toBottom} aria-label={t('mobile.room.toBottom')}><Icon.Down size={18} /></button> : null}
      </div>
      <AiDock dock={dock} approvals={approvals} onPlanShown={onPlanShown} refining={refining} onRefine={canRefine ? refine : null} note={steerNote && dock.current && steerNote.has(dock.current.id) ? t('ai.chat.steerAfterAnswer') : ''} />
      {s.live.on && !quiet ? <TodoStrip parts={s.live.parts} /> : null}
      {/* 백그라운드 작업판과 한도 기다림(설계 agent-visibility 3.5·4.6): 한도 기다림이 있으면 그 카드가 작업판 자리(도는 작업이 있으면 함께) */}
      {s.extra.wait ? <LimitCard wait={s.extra.wait} skew={s.skew} onAction={s.noLimitAction ? null : (a) => s.limitAction(a)} toast={toast} /> : null}
      {/* 상태 줄 하나(설계 agent-activity P2): 지금 차례 + 백그라운드 작업판. 한도 기다림 카드가 있으면 도는 작업이 있을 때만 작업판을 함께 셉니다. */}
      <StatusStrip live={liveShown ? <LiveText key={s.live.streamId} since={s.live.since ? s.live.since - (Number(carry?.took) || 0) : 0} waiting={liveWaiting} parts={s.live.parts} dockIds={dock.ctx.ids} activity={s.activity} quiet={quiet} /> : null} waiting={liveWaiting || !!s.activity?.slotWait} quiet={quiet}
        tasks={!s.extra.wait || s.extra.wait.state === 'running' || s.extra.tasks.some((x) => ['running', 'waiting', 'paused'].includes(x.state) && !x.fg) ? s.extra.tasks : NO_TASKS}
        skew={s.skew} since={lastMeAt} scope={scopeKeyOf(scope)} onOpen={hasNow ? openNow : null} off={!!cut} offName={listTitle(nowRows, t)} />
      {/* note: 보내기 전에 알아야 할 한 줄(플랫폼 연결이 끊김) */}
      {note && !offline ? <p className="ai-conn-note" role="status">{note}</p> : null}
      {otherComposer || <AiComposer disabled={offline || !composeReady} busy={s.busy} queued={s.queued} queueAction={queueAction} queueItems={s.queueItems} queueHeld={s.queueHeld} onQueueSend={sendHeld} onQueueCancel={s.queueId ? s.cancelQueued : null} placeholder={shownPlaceholder} onSend={composerSend} onFailText={failText} onStop={s.stop} toast={toast} foot={composerFoot} chip={composerChip} slash={slash}
        shell={shellOn && !offline && remote?.turn?.shell ? runShell : null} suggest={typeof s.extra.suggestion === 'string' ? s.extra.suggestion : ''}
        limits={attach.limits} macSid={attach.sid} macKnown={attach.known} retryRef={composerRetry} onDropTag={s.dropTag} store={s.attachStore} draft={s.draft} />}
    </div>
    </BoardList.Provider>
    </StepOpen.Provider>
    </AgentOpen.Provider>
    </TasksOpen.Provider>
    </TaskBoard>
    </FindText.Provider>
    </AskUndo.Provider>
    </UndoContext.Provider>
    </ReviewContext.Provider>
    </DockProvider>
    {pic ? <PicView key={`${pic.row}|${pic.id}`} start={picStart} list={pics} own={pic.own} whole={!s.cursor} box={scroller.current} onClose={() => setPic(null)} /> : null}
    </ImageOpener.Provider>
    </PicStrip.Provider></ChatPics.Provider>
    </MacFiles></TurnData.Provider></AiRemote.Provider>
  );
}
