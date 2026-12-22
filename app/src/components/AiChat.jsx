// 내 AI 대화의 공통 부품: 기록 목록·지금 쓰는 중인 답·대기 줄·입력칸("/" 목록, 첨부, 이어 넣기·끝난 뒤 보내기)·모델과 승인 방식 줄.
// 채널의 작업 공간 패널(WorkspacePanel.jsx)과 홈의 세션(Home.jsx)이 함께 씁니다. 어느 범위의 대화인지는 통로 묶음(lib/aiBackend.js 의 roomAi·soloAi)으로만 받습니다.
// 채널 기능은 channel로 받고, 개인 답변 전달은 홈의 PersonalReplyShare에서 처리합니다.
import { decisionRequestDraft } from '../../core/decisionRequest.mjs';
import { parseActivityDraft } from '../lib/activityDraft.js';
import { awayFromBottom } from '../lib/toBottom.js';
import { ACTIVITY_ELSEWHERE_NOTE, ACTIVITY_UNREADABLE_NOTE, activityPlainText } from '../../core/activityRequest.mjs';
import './activity.css';
import { switchLine } from '../../core/workspaceSwitch.mjs';
import { shortAiName } from '../../electron/agentPlatforms.mjs';
import React, { memo, useCallback, createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ErrorBoundary } from '../ErrorBoundary.jsx';
import { AutoTextarea, BusyButton, ConfirmModal, Icon, IconButton, LiveNote, Menu, MenuItem, MessageSkeleton, RetryButton, Tip, escOpen } from '../ui.jsx';
import { useShownWhile } from '../lib/loadPhase.js';
import { useBusyHold } from '../lib/busyBar.js';
import AiOptionsPanel, { effortOf, keepPanelOpen, reopenPending, takePanelOpen } from './AiOptionsPanel.jsx';
import { aiLabelOf, activityLine, clock, josa, liveLine, whenText } from '../lib/format.js';
import { roomKind, roomWord, shareLabel } from '../../core/roomTerms.mjs';
import { gameName } from '../lib/gameNames.js';
import { sessionHistoryFiles, logFiles } from '../lib/fileSource.js';
import FilePreview from './FilePreview.jsx';
import { AgentFiles } from './AgentFiles.jsx';
import AgentIcon, { PlatformIcon } from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import McpList, { useMcpRows } from './McpList.jsx';
import { AttachButton, AttachChips, DropHint, MessageFiles, useAttach } from './Attach.jsx';
import { sentenceLines } from '../lib/lines.js';
import { copyLabel, useCopy } from '../lib/copy.js';
import { leadingSlash, slashAt, stripSlash } from '../lib/slash.js';
import { insertMention, mentionAt } from '../../electron/mentionText.mjs';
import { rewindFileSelection, rewindable } from '../../electron/rewind.mjs';
import { isAcpPlatform, platformName } from '../../electron/agentPlatforms.mjs';
import { GROUP_LABEL, appSlashItems, filterSlashItems, findAppCommand, findRunnable, mcpFillText, mergeSlashItems, parseSlashInput } from '../../electron/aiCommands.mjs';
import { mergeAiLog, restoreUnsent } from '../lib/unsent.js';
import { toWire } from '../lib/listInput.js';
import { AI_SHORTCUT, VIEW_MODES, aiShortcut, nextMode, nextView, toggleValue } from '../lib/aiKeys.js';
import { setAiView, useAiView } from '../lib/aiView.js';
import { REVIEW_KINDS, reviewRequest } from '../lib/reviewTarget.js';
import { caretAtEdge, historyDir, historyMove, myPrompts, searchPrompts } from '../lib/inputHistory.js';
import { useScrollFollow } from '../lib/scrollFollow.js';
import { usageNotice, usageWarned } from '../../electron/usage.mjs';
import { limitName, limitStateKey } from '../../core/aiLimits.mjs';
import { LimitGroup, LimitList, UsageHead, UsageMeter } from './AgentLimits.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { ACP_MODES, AI_KEYS, CLAUDE_MODES, CODEX_MODES, claudeMode, codexModeNow, codexModePatch, modeLabel, normalizeAiOptions, optionChoices, optionsParts, optionsSummary, shownAiOptions } from '../../electron/aiOptions.mjs';
import { contextRing, usageLabel, usageLine, usagePercent } from '../lib/aiUsage.js';
import { liveSegments, placeSteers } from '../lib/steerOrder.js';
import { busyPlaceholder, steerFallback, steerFits, aiSendKey, applyLive, dockIndex, dockParts, elapsedText, emptyLive, entryFlags, entryParts, entryTook, fromSnapshot, queueNote, todoStrip } from '../lib/aiParts.js';
import { AgentOpen, ApprovalDock, BgEditList, ChangedFiles, Docked, FileOpener, FindQuery, LiveScroll, MemoMarkdown, PartList, PartsView, ReviewOpen, TaskBoardCtx, TodoStrip, TurnParts, fileParts } from './AiParts.jsx';
import { AgentStatus } from './AgentStatus.jsx';
import { LimitWaitCard } from './LimitWaitCard.jsx';
import { onRevealSettled } from '../lib/pacedReveal.js';
import { anchorDelta } from '../lib/liveRows.js';
import { doingLabel, useDoing } from '../lib/aiDoing.js';
import { LIVE_STATES, ago, autoNote, bgSummary, cleanBoard, clock as limitClock, foldBgEdits, hasRunningCommand, quietFor, span } from '../lib/aiTasks.js';
import ReviewPane from './ReviewPane.jsx';
import { openReviewPane, useReviewPane } from '../lib/review.js';
import AgentPane, { Rule } from './AgentPane.jsx';
import { agentRefOfTask, openAgentPane, useAgentPane, useAgentTurn } from '../lib/agentPane.js';
import { autoNoteAgent } from '../lib/agentDetail.js';
import { fitChips, modeShortKey } from '../lib/chipFit.js';
import { findCount, findRanges, stepIndex } from '../lib/chatFind.js';
import { VIRTUAL_MIN, matchIds } from '../lib/virtualHistory.js';
import VirtualRows from './VirtualRows.jsx';
import Sources from './Sources.jsx';
import { QuoteFold } from './Quotes.jsx';
import { takePrefill } from '../lib/quoteFlow.js';
import { shellStatus } from '../../electron/ai/shellText.mjs';
import { TasksPanel, focusInfoSection } from './SessionInfo.jsx';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { t as coreT } from '../../core/i18n/index.mjs';
import { Shimmer } from '../ui/Shimmer.jsx';
import { createLiveStore } from '../lib/liveStore.js';
import ComposerToken from './ComposerToken.jsx';
import { composerToken } from '../lib/composerToken.js';

// 내 AI 와 나눈 기록을 읽고, 새로 생기는 줄을 이어 붙입니다. api: 그 범위의 통로(없으면 빈 기록).
// live: 그 범위에서 지금 쓰는 중인 진행(조각)과 줄 서 있는 내 요청. 메인 프로세스가 범위마다 들고 있어서, 열 때 받아 오고 묶음으로 이어 받습니다.
// paused: 이 대화가 숨은 칸(display: none)에 있음. 진행은 계속 받아 두되 다시 그리지 않고, 다시 보이면 받아 둔 진행을 한 번에 그려요
// (세션 여럿을 탭으로 열어 두면 숨은 탭도 50ms 묶음마다 다시 그렸어요, PERF-w7).
// store: 진행을 이 훅의 상태로 두지 않고 liveStore 로만 내줘요. 진행을 그리는 곳(AiChat 의 liveStore)만 구독해서, 이 훅을 쓰는 부품
// (홈의 세션: 머리 줄·메뉴)은 묶음마다 다시 그리지 않아요(PERF-w7 순위 5).
export function useAiLog(api, { paused = false, store = false } = {}) {
  const [entries, setEntries] = useState([]);
  const [logLoaded, setLogLoaded] = useState(false);
  const liveStore = useMemo(createLiveStore, []);
  const live = useLiveStore(store ? null : liveStore, null);
  const setLive = liveStore.set;
  useLayoutEffect(() => { liveStore.pause(paused); }, [liveStore, paused]);
  const key = api?.key ?? null;
  useEffect(() => {
    setEntries([]);
    setLogLoaded(false);
    liveStore.set(emptyLive(), true);
    if (!api) return undefined;
    let alive = true;
    let fetching = false;
    // 지금까지의 진행을 다시 받습니다(처음 열 때, 앞부분을 놓쳤을 때). 이미 더 새 묶음을 받았으면 그대로 둡니다.
    const refetch = () => {
      if (fetching) return;
      fetching = true;
      api.live().then((snap) => {
        if (!alive) return;
        const cur = liveStore.latest();
        if (snap?.live && cur.streamId === snap.live.streamId && cur.seq > snap.live.seq) return setLive({ ...cur, queue: snap.queue || cur.queue, extra: snap.extra || cur.extra || {} });
        setLive(fromSnapshot(snap, cur));
      }).catch(() => {}).finally(() => { fetching = false; });
    };
    // 읽는 사이 이벤트로 먼저 붙은 줄이 읽기 응답에 덮여 사라지지 않게 번호로 합칩니다.
    api.log().then((list) => alive && setEntries((live) => mergeAiLog(list, live))).catch(() => {}).finally(() => { if (alive) setLogLoaded(true); });
    refetch();
    const offs = [
      api.onLog((entry) => {
        setEntries((list) => (list.some((x) => x.id === entry.id) ? list.map((x) => (x.id === entry.id ? entry : x)) : [...list, entry]));
        // 진행이 기록으로 넘어옴: 같은 그리기에서 진행을 비워 말풍선이 두 번 보이거나 비지 않게 합니다.
        const cur = liveStore.latest();
        if (entry.streamId && entry.streamId === cur.streamId && ['ai', 'answer', 'error'].includes(entry.type)) setLive({ ...emptyLive(), queue: cur.queue, extra: cur.extra || {} });
      }),
      api.onStream((msg) => {
        const cur = liveStore.latest();
        const r = applyLive(cur, msg);
        // heardAt: 진행 소식(조각·범위 상태)을 마지막으로 받은 때(이 Mac 시계). "소식 없음" 판단에 씁니다(lib/aiTasks.js quietFor).
        if (r.state !== cur) setLive({ ...r.state, heardAt: Date.now() });
        if (r.refetch) refetch();
      }),
    ];
    return () => {
      alive = false;
      offs.forEach((off) => off());
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { entries, live: store ? null : live, liveStore, setEntries, logLoaded };
}

const EMPTY_LIVE = emptyLive();
// store 가 있으면 그 진행을 구독하고, 없으면 fallback 을 그대로 돌려줘요(진행을 props 로 받는 곳과 같이 쓰려고).
// useSyncExternalStore 를 쓰지 않아요: 그건 알림마다 바로(동기) 그려서, 세션 여럿의 묶음이 한 번에 그려지던 것이 따로따로 그려졌어요(실측 커밋 34 → 73/s).
// 보통 상태 갱신으로 알려서 React 가 가까이 온 갱신을 한 번에 그려요.
export function useLiveStore(store, fallback) {
  const [, bump] = useReducer((n) => n + 1, 0);
  const value = store ? store.get() : fallback;
  const seen = useRef(value);
  seen.current = value;
  useLayoutEffect(() => {
    if (!store) return undefined;
    const off = store.subscribe(bump);
    if (store.get() !== seen.current) bump(); // 그린 뒤 구독 전에 바뀐 것
    return off;
  }, [store]);
  return value;
}

// 내 AI 입력칸에 쓰던 글은 방마다 이 Mac 에 남기고(방 입력칸 초안처럼 draft: 로 두어 로그아웃하면 지워짐),
// 붙여 둔 파일 목록은 이 실행 동안만 기억합니다(파일은 앱 전용 폴더에 있고, 앱을 다시 켜면 붙인 파일이 정리됨).
const draftFiles = new Map(); // 초안 키 → [{ id, name, size, image }]
const draftQuotes = new Map(); // 초안 키 → 방에서 고른 글(풀린 내용이라 메모리에만 둠)
const scrollMemo = new Map(); // 범위(방 번호·홈 세션 이름) → { top, stick } 대화의 스크롤 자리
export function clearAiDrafts() {
  draftFiles.clear();
  draftQuotes.clear();
  seeded.clear();
  scrollMemo.clear();
}
/** 쓰던 글·첨부·선택한 메시지를 다른 범위로 옮깁니다(홈에서 아직 보내지 않은 새 세션의 AI 를 바꿀 때). */
export function moveAiDraft(from, to) {
  if (!from || !to || from === to) return;
  try { const t = localStorage.getItem(from); if (t) { localStorage.setItem(to, t); localStorage.removeItem(from); } } catch {}
  if (draftFiles.has(from)) { draftFiles.set(to, draftFiles.get(from)); draftFiles.delete(from); }
  if (draftQuotes.has(from)) { draftQuotes.set(to, draftQuotes.get(from)); draftQuotes.delete(from); }
}
/** 이 범위의 입력칸에 붙여 둔 파일 수(첨부는 그 대화 자리에 올려 둔 것이라 다른 대화로 옮길 수 없음). */
export const aiDraftFileCount = (key) => (draftFiles.get(key) || []).length;
const seeded = new Map(); // 초안 키 → 메모리로만 넘어온 처음 글(AI에게 묻기의 [작업으로 맡기기], 디스크에 쓰지 않음)
export const seedAiDraft = (key, text) => { if (key && text) seeded.set(key, text); };
const takeSeed = (key) => { const t = seeded.get(key) || ''; seeded.delete(key); return t; };
const readDraft = (key) => { try { return key ? localStorage.getItem(key) || '' : ''; } catch { return ''; } };
export const hasAiDraft = key => !!readDraft(key) || draftFiles.has(key) || draftQuotes.has(key);
const writeDraft = (key, text) => { try { if (key) { if (text) localStorage.setItem(key, text); else localStorage.removeItem(key); } } catch {} };

// 셸 모드 입력칸의 자리 글
const WAITING = /기다리는 중/; // hangul-ok: phase 3 (matches the main process's Korean progress text)
const shellPlaceholder = () => coreT('ai.chat.shellPlaceholder');
// Codex 목표의 상태(ThreadGoalStatus)
const GOAL_STATE = tTable('ai.chat.goalState', ['active', 'paused', 'blocked', 'usageLimited', 'budgetLimited', 'complete']);

// 기록 한 줄. 줄마다 계산할 값(last·unanswered·마지막 말·마지막 답)은 목록에서 한 번만 계산해 넘기고,
// 같은 줄은 다시 그리지 않습니다(memo). 답 글이 쓰이는 동안 지난 기록 400줄을 다시 그리지 않게 하려는 것입니다.
// api: 그 범위의 통로(lib/aiBackend.js). channel: 채널에서만 주는 것({ roomId, members, ShareBox, onShare, entry }). 홈 공유는 보낼 대화를 따로 선택합니다.
// room 항목 이름(채널·내 역할 / 다이렉트 메시지·내 역할)은 방 종류로 갈려 ChannelContext 가 지어요
const CONTEXT_FIELDS = tTable('ai.chat.contextField', ['artifacts', 'stage', 'members', 'links', 'decisions', 'tasks', 'guide', 'handover']);

// dm: 방 종류(channel.dm): "채널 정보"/"다이렉트 메시지 정보"(core/roomTerms.mjs)
function ChannelContext({ info, dm = null }) {
  const { t } = useT();
  const word = roomWord(dm, '', t);
  const kind = roomKind(dm);
  const fields = (info.fields || []).map(key => (key === 'room' ? t('ai.chat.contextRoom', { word, kind }) : CONTEXT_FIELDS[key])).filter(Boolean);
  return <details className="ai-context-details">
    <summary>{t('ai.chat.contextSent', { word, kind })}</summary>
    <p>{info.mode === 'reuse' ? t('ai.chat.contextReuse', { word, kind }) :
      `${info.mode === 'delta' ? t('ai.chat.contextDelta') : t('ai.chat.contextNow', { word, kind })} ${fields.join(' · ')}`}</p>
    {info.notices > 0 && <p>{t('ai.chat.contextNotices', { n: info.notices })}</p>}
  </details>;
}

// 대화 요약본(Claude 이어 쓰기 요약문, 내 말 줄의 compact): 말풍선 대신 보조 에이전트 화면과 같은 접힌 구분 줄. 누르면 요약 원문을 펼쳐요.
function CompactEntry({ e }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const text = String(e.text || '').trim();
  // 펼친 요약 원문은 고르고 복사할 수 있게(selectable). Rule 자체는 보조 에이전트 화면과 같은 그대로예요.
  return <div className="ai-compact-line"><Rule label={t('ai.agentLog.compacted')} body={text ? <span className="selectable">{text}</span> : ''} open={open} onToggle={() => setOpen((v) => !v)} /></div>;
}

// 에이전트 탭에서 이어 간 작업 공간이 보낸 요청의 표시(서비스 봇 v2 PR 7). 채널의 작업 공간 패널에서도 같은 기록에 보여요.
export const deskSent = () => coreT('ai.chat.deskSent');
export const PersonalReplyShare = createContext(null);
// 대화 안 "‘X’ 끝남" 줄이 입력칸 위 작업 목록 팝오버를 여는 길(작업판이 없으면 null, 설계 agent-activity P3)
const TasksOpen = createContext(null);
// 바뀐 파일 카드는 차례 전체의 조각으로 셉니다(끼워 넣은 말로 나눈 차례의 마지막 줄은 turnParts 에 전체를 가짐, lib/steerOrder.js).
const turnAll = (e, parts) => (Array.isArray(e.turnParts) ? entryParts({ ...e, parts: e.turnParts }) : parts);
// took: 그 차례에 걸린 시간(ms, 모르면 0, lib/aiParts.js 의 entryTook). 보기 방식이 간단히면 일을 접은 줄에 보입니다(TurnParts).
const AiEntry = memo(function AiEntry({ e: entry, api, channel, working, last, unanswered, lastMe, lastAi, source, took = 0, canRewind = false, onRewind, onToast, onFlowOpen, onEditMine, onRetry }) {
  const { t } = useT();
  // 알릴 내용 없이 끝난 Codex 자동화(quiet): 글은 기록을 만든 때의 언어라, 지금 화면 언어의 한 줄로 그려요.
  const e = entry.type === 'ai' && entry.quiet ? { ...entry, text: t('agents.codex.quietRun') } : entry;
  const folder = useContext(FileOpener)?.folder;
  const imported = useMemo(() => sessionHistoryFiles(api.home ? api.folder : null), [api.home, api.folder]);
  const historyFiles = e.files?.[0]?.imported || e.files?.[0]?.codex;
  const openShare = useContext(PersonalReplyShare);
  const reply = useRef(null);
  const [box, setBox] = useState(null);
  const [copied, runCopy] = useCopy(1200);
  const sid = e.streamId || e.id;

  if (e.type === 'me' && e.compact) return <CompactEntry e={e} />;
  if (e.type === 'me') {
    return (
      <>
        {historyFiles && <div className="ai-me-files imported"><MessageFiles files={e.files} source={imported} onToast={onToast} /></div>}
        {e.text && (
          <div className={`ai-me-wrap${e.rewound ? ' rewound' : ''}`}>
            <div className="ai-me selectable" title={e.at ? clock(e.at) : undefined}>{e.text}</div>
            {/* 일하는 중에 도는 작업에 이어 넣은 말 */}
            {e.steered && <div className="ai-me-note">{t('ai.chat.steered')}</div>}
            {/* Codex 앱의 예약 실행(heartbeat 자동화)이 보낸 요청: Codex 앱처럼 지시만 보이고 보낸 곳을 작게 알려요 */}
            {e.scheduled && <div className="ai-me-note">{t('ai.chat.scheduledRun')}</div>}
            {/* 에이전트 탭에서 이어 간 작업 공간이 보낸 요청(서비스 봇 v2 PR 7): 채널 패널·에이전트 탭이 같은 기록을 봐요 */}
            {e.via === 'desk' && <div className="ai-me-note">{deskSent()}</div>}
            {/* 봇 카드에서 넘겨받은 요청(3b): 요청한 사람·[다시 하기](채널 쪽 부품) */}
            {e.handoff && channel?.HandoffMe && <channel.HandoffMe e={e} working={working} onToast={onToast} />}
            <div className="ai-me-actions">
              {lastMe && onEditMine && !e.handoff && <button type="button" className="link-btn" onClick={() => onEditMine(e)}><Icon.Edit size={14} />{t('ai.chat.editSend')}</button>}
              {canRewind && onRewind && <button type="button" className="link-btn" title={t('ai.chat.rewindTip')} onClick={() => onRewind(e)}><Icon.Refresh size={14} />{t('ai.chat.rewindHere')}</button>}
              <button type="button" className="link-btn" onClick={() => runCopy(e.text)}>{copied === 'ok' ? <Icon.Check size={14} /> : <Icon.Copy size={14} />}{copyLabel(copied)}</button>
            </div>
          </div>
        )}
        {/* 방에서 고른 글: 요청과 함께 내 AI 에게 넘긴 것. 내용은 이 Mac 의 내 AI 기록에만 있습니다. */}
        {e.quotes?.length > 0 && <div className="ai-me-quotes"><QuoteFold quotes={e.quotes} /></div>}
        {/* 내가 붙인 파일: 이 Mac 에만 있고, 누르면 미리보기가 열립니다. */}
        {e.files?.length > 0 && !historyFiles && <div className="ai-me-files"><MessageFiles files={logFiles(e)} source={source} onToast={onToast} /></div>}
        {unanswered && <div className="ai-event"><Icon.Info size={14} /><span>{t('ai.chat.unanswered')}</span></div>}
      </>
    );
  }
  // 일하는 중에 내 말을 끼워 넣은 차례에서 그 말 앞까지 한 일(lib/steerOrder.js). 답·바뀐 파일·되돌리기는 차례의 마지막 줄에 그대로 둡니다.
  if (e.type === 'aiSteps') return <div className={`ai-reply${e.rewound ? ' rewound' : ''}`}><TurnParts parts={entryParts(e)} sid={sid} foldKey={e.id} took={Number(e.took) || 0} answer={false} onToast={onToast} /></div>;
  // 채널에만 있는 줄(할 일 제안·결과, 기준 문서, 질문 조사·답, 판정)은 채널 쪽(WorkspacePanel.jsx)이 그립니다.
  const own = channel?.entry?.(e, { working, last, onToast, onFlowOpen });
  if (own !== undefined) return own;
  // 흐름 작업의 답: 결과·질문은 바로 아래의 결과 기록이 보여 주므로, 여기에는 진행과 되돌리기만 둡니다(원문 표지를 다시 보이지 않음).
  if (e.type === 'ai' && e.flowWork && !e.text) {
    const parts = entryParts(e);
    if (!parts.length && !e.undo && !e.changed?.length) return null;
    return (
      <div className="ai-reply">
        <TurnParts parts={parts} sid={sid} took={took} answer={false} onToast={onToast} />
        <ChangedFiles parts={turnAll(e, parts)} changed={e.changed} sid={sid} />
        {e.undo && <div className="ai-event"><UndoButton e={e} api={api} working={working} onToast={onToast} /></div>}
      </div>
    );
  }
  // 답 없이 남은 차례 사이 편집(설계 agent-activity D2): 회색 한 줄 "파일 9개가 바뀌었어요 ›", 펼치면 묶음마다 누가·어떤 파일·되돌리기
  if (e.type === 'bgEdits') return <BgEditsLine e={e} api={api} working={working} onToast={onToast} />;
  // ! 셸 모드로 내가 실행한 명령과 출력(다음 요청에 함께 보내는지, Codex 세션에 남았는지)
  if (e.type === 'shell') return <ShellEntry e={e} api={api} onToast={onToast} working={working} />;
  // 세션 구분 줄: 새 세션으로 시작했거나(직접·폴더 바꿈·이어 가던 세션 없음) 그 위의 대화는 이어지지 않아요.
  // 작업 공간 플랫폼을 바꾼 구분 줄은 바뀐 플랫폼의 아이콘을 글 앞에 둬요(머리줄 플랫폼 칩과 같은 아이콘).
  if (e.type === 'session') return <div className="ai-session-line" role="separator"><span>{e.wsSwitch && <PlatformIcon id={e.wsSwitch.to} label={shortAiName(e.wsSwitch.to)} size={13} />}{e.wsSwitch ? switchLine({ name: shortAiName(e.wsSwitch.to), count: e.wsSwitch.count }, t) : e.resume ? t('ai.limitWait.resumed') : e.text}</span><time>{clock(e.at)}</time></div>;
  if (e.type === 'error') {
    // 멈추거나 실패해도 그때까지의 진행(생각·도구·고친 파일)은 같은 말풍선에 그대로 남습니다.
    const parts = entryParts(e);
    // 한도로 멈춘 줄(limit): 빨간 오류 대신 조용한 한 줄 "사용 한도에 닿았어요 · 오전 3:40에 이어서 해요"(이어 가기는 입력칸 위 카드가 맡음)
    const line = e.limit ? (
      <div className="ai-event limit"><Icon.Clock size={14} /><span>{Number(e.limit.resetAt) > 0 ? t('ai.limitWait.line', { time: limitClock(e.limit.resetAt) }) : t('ai.limitWait.lineUnknown')}</span>
        {e.undo && <UndoButton e={e} api={api} working={working} onToast={onToast} />}
      </div>
    ) : (
      <div className={`ai-event${e.stopped ? '' : ' error'}`}><Icon.Info size={14} /><span>{sentenceLines(e.text)}</span>
        {e.undo && <UndoButton e={e} api={api} working={working} onToast={onToast} />}
        {e.retry && e.questionId && last && !working && api.retry && <RetryButton onClick={() => api.retry(e.questionId).catch((err) => onToast(err.message, null, 'error'))}>{t('ai.chat.reresearch')}</RetryButton>}
        {!e.questionId && lastAi && onRetry && <RetryButton onClick={onRetry}>{t('ai.chat.retry')}</RetryButton>}
      </div>
    );
    // 실행부가 알려 준 까닭(stderr 끝, 비밀값은 가림)은 접어 두고 펼쳐 볼 수 있게 합니다.
    const more = e.detail ? <details className="ai-err-detail"><summary>{t('ai.chat.details')}</summary><pre>{e.detail}</pre></details> : null;
    return parts.length || e.changed?.length || more ? <div className="ai-reply"><TurnParts parts={parts} sid={sid} took={took} answer={false} failed onToast={onToast} /><ChangedFiles parts={turnAll(e, parts)} changed={e.changed} sid={sid} />{line}{more}</div> : line;
  }
  function shared(opts) {
    setBox(null);
    onToast(opts.confirmDecision ? t('chat.shareBox.decisionRecorded') : opts.questionTo ? t('ai.chat.questionSent') : t('ai.chat.shared', { label: shareLabel(channel?.dm, t) }));
  }
  const ShareBox = channel?.ShareBox;

  // 복사·공유·할 일로 추가에 쓰는 답 글: 투표·사다리 블록은 JSON 대신 "[투표 제안]" 같은 짧은 표시로(core/activityRequest.mjs).
  const plainAnswer = activityPlainText(e.text || ''); // 채널에 올리거나 복사해 나가는 글이라 한국어 그대로
  function sharePersonal() {
    const content = reply.current?.querySelector(':scope > .ai-text');
    const selection = window.getSelection();
    const excerpt = content && selection && !selection.isCollapsed && content.contains(selection.anchorNode) && content.contains(selection.focusNode)
      ? selection.toString().trim() : '';
    // 공유 창에 넣는 글에는 투표·사다리 블록(JSON)을 빼고 넣습니다(대화에 그대로 올라가지 않게).
    openShare({ scope: api.key, turnRef: e.rewind?.ref || e.turnRef, original: e.text, initial: excerpt ? activityPlainText(excerpt) : plainAnswer });
  }
  const activityDraft = !e.rewound && e.type === 'ai' ? parseActivityDraft(e.text) : null;
  // 모두 정해진(ready) 제안은 메인 프로세스가 채널에 바로 올리고 결과를 기록에 남깁니다(orchestrator.postReadyActivity).
  const activityPost = activityDraft?.kind && e.activityPost?.kind === activityDraft.kind ? e.activityPost : null;
  // 올린 것 이름 + 목적격 조사: 투표·사다리·게임(돌림판 등은 종류 이름). 예전에는 게임도 모두 '사다리 게임을'로 보였어요.
  const activityKind = activityDraft?.kind === 'poll' ? 'poll' : activityDraft?.kind === 'game' ? 'game' : 'ladder';
  const gameLabel = activityKind === 'game' ? gameName(activityDraft.draft?.type) || t('ai.chat.gameFallback') : '';
  const activityName = t(`ai.chat.activity.${activityKind}`, { game: gameLabel, ko: gameLabel + josa(gameLabel, '을', '를') }); // hangul-ok: josa args of the helper
  // 이 창에서 초안을 열어 올릴 수 없는 곳(홈의 혼자 쓰는 대화·다이렉트 메시지·보관한 채널)이거나 제안을 읽지 못했으면 짧게 알립니다.
  const canOpenDraft = !!activityDraft?.kind && !!channel?.onActivityDraft;
  const activityNote = activityDraft && !activityPost && !canOpenDraft
    ? (activityDraft.kind ? t('ai.chat.activityElsewhere', { note: ACTIVITY_ELSEWHERE_NOTE }) : t('ai.chat.activityUnreadable', { note: ACTIVITY_UNREADABLE_NOTE })) : '';
  return (
    <div ref={reply} className={`ai-reply${e.rewound ? ' rewound' : ''}`}>
      {/* 요청 없이 이어 온 답(#4): 백그라운드 작업이 끝났다는 알림에 Claude 가 스스로 답함 */}
      {e.partial && <div className="ai-auto-note"><Icon.Info size={13} />{t('ai.chat.partial')}</div>}
      {e.auto === true && <AutoNote e={e} />}
      <TurnParts parts={entryParts(e)} sid={sid} took={took} answer={!!String(e.text || '').trim()} onToast={onToast} />
      {(!activityDraft || activityDraft.text || canOpenDraft || activityPost) && <MemoMarkdown conversation text={activityDraft?.text || (activityDraft ? (activityPost?.posted ? t('ai.chat.postedLine', { name: activityName }) : t('ai.chat.draftReady')) : e.shownText ?? e.text)} className="ai-text chat-prose ai-answer-prose" />}
      {activityNote && <div className="ai-auto-note"><Icon.Info size={13} />{activityNote}</div>}
      {activityPost && <div className={`ai-auto-note${activityPost.error ? ' error' : ''}`} role={activityPost.error ? 'alert' : undefined}>
        {activityPost.posted ? <><Icon.Check size={13} />{t('ai.chat.postedNow', { name: activityName })}</> : <><Icon.Info size={13} />{t('ai.chat.postFailed', { error: activityPost.error || '' })}</>}
      </div>}
      <Sources label={t('ai.chat.sources')} refs={e.refs} source={api.folder} dm={channel?.dm} fileTip={channel ? undefined : t('ai.chat.sourceTip')} onToast={onToast} />
      {/* 이 답에서 바뀐 파일을 카드 하나로(고친 파일 조각 + 폴더를 견줘 찾은 변경, 새 파일 표시·열기 포함). 차례 사이 편집도 이 카드에 합쳐요(D2). */}
      <ChangedFiles parts={turnAll(e, entryParts(e))} changed={e.changed} sid={sid} bg={e.bgEdits} bgUndo={e.bgEdits ? (x) => <UndoButton e={x} api={api} working={working} onToast={onToast} /> : null} />
      {/* 대화 길이·비용은 답마다 두지 않고 입력칸의 컨텍스트 링 하나로 봅니다(Orca 처럼). */}
      {e.undo && (
        <div className="ai-event ai-undo-row">
          <UndoButton e={e} api={api} working={working} onToast={onToast} />
        </div>
      )}
      {channel && e.roomContext && <ChannelContext info={e.roomContext} dm={channel.dm} />}
      {/* 공유할 때 그 답을 만든 플랫폼(답 줄에 남은 rewind.ai)을 함께 넘겨요: 그 뒤 작업 공간 플랫폼을 바꿨어도 공유 글의 플랫폼 표시가 맞게(orchestrator.share) */}
      {box && ShareBox ? <ShareBox initial={box === 'decision' ? decisionRequestDraft(plainAnswer) : plainAnswer} mode={box} canDecideReply={channel.canDecideReply} replyQuestion={box === 'reply' ? e.decisionReview : undefined} members={channel.members} roomId={channel.roomId} room={channel.dm} intentKey={channel.draftKey && `${channel.draftKey}:share:${e.id}:${box}`} files={fileParts([...entryParts(e), ...(e.changed || [])], folder)} onSubmit={e.rewind?.ai ? (text, opts) => channel.onShare(text, { ...opts, platform: e.rewind.ai }) : channel.onShare} onComplete={shared} onCancel={() => setBox(null)} /> : (
        <div className={`ai-reply-actions${lastAi ? ' last' : ''}`}>
          {/* 보낼 곳을 고르기 전이라 종류 없는 '공유'(창에서 고른 곳에 따라 [채널에 공유]·[다이렉트 메시지에 공유], U-051) */}
          {openShare && api.home && e.type === 'ai' && e.text?.trim() && <button type="button" className="link-btn"
            title={t('chat.soloShare.openTip')}
            onMouseDown={event => { if (!window.getSelection()?.isCollapsed) event.preventDefault(); }} onClick={sharePersonal}><Icon.Share size={14} />{t('chat.soloShare.open')}</button>}
          {/* 넘겨받은 요청의 답(3b)은 [방에 올리기](비밀값 검사·넘기기 카드의 답글)로만 나가요. 다른 공유·질문 길은 숨겨요. */}
          {e.handoff && channel?.HandoffPost && <channel.HandoffPost e={e} onToast={onToast} />}
          {ShareBox && !e.handoff && <button className="link-btn" onClick={() => setBox('share')}><Icon.Share size={14} />{shareLabel(channel.dm, t)}</button>}
          {activityDraft?.kind && !activityPost?.posted && channel?.onActivityDraft && <button type="button" className="link-btn" onClick={() => channel.onActivityDraft(activityDraft)}>
            <Icon.Edit size={14} />{activityDraft.kind === 'poll' ? t('ai.chat.openPollDraft') : t('ai.chat.openLadderDraft')}
          </button>}
          {channel?.onAddTask && plainAnswer.trim() && <button type="button" className="link-btn" onClick={() => channel.onAddTask(plainAnswer)}><Icon.Plus size={14} />{t('ai.chat.addTodo')}</button>}
          {ShareBox && !e.handoff && e.decisionReview && <button type="button" className="link-btn" onClick={() => setBox('reply')}><Icon.Reply size={14} />{t('chat.shareBox.replyDecision')}</button>}
          {ShareBox && !e.handoff && channel.members.length > 0 && <button className="link-btn" onClick={() => setBox(channel.flow ? 'decision' : 'question')}><Icon.Question size={14} />{t(channel.flow ? 'chat.shareBox.askDecision' : 'ai.chat.sendQuestion')}</button>}
          <button className="link-btn" onClick={() => runCopy(activityPlainText(e.text || '', t))}>
            {copied === 'ok' ? <Icon.Check size={14} /> : <Icon.Copy size={14} />}{copyLabel(copied)}
          </button>
          {/* 주간 정리 초안은 이 Mac 에 Markdown 파일로 쌓아 둘 수 있습니다. */}
          {e.weekly && <BusyButton className="link-btn" onClick={() => window.room.saveText(e.weeklyFileName || t('ai.chat.weeklyFile', { date: new Date(e.at || Date.now()).toLocaleDateString('sv-SE') }), e.text).catch((err) => onToast(err.message))}><Icon.Download size={14} />{t('ai.chat.saveFile')}</BusyButton>}
          {lastAi && onRetry && !working && <RetryButton onClick={onRetry}>{t('ai.chat.retry')}</RetryButton>}
        </div>
      )}
    </div>
  );
});


// 스스로 이어 답한 차례 위의 조용한 한 줄 "‘폰 화면 점검’ 끝남 · 4분 12초 ›"(설계 agent-activity P3): 누르면 입력칸 위 작업 목록
function AutoNote({ e }) {
  const list = useContext(TasksOpen);
  const board = useContext(TaskBoardCtx);
  const openAgent = useContext(AgentOpen);
  const rows = board ? [...board.values()] : [];
  const text = autoNote(e, rows);
  // 끝난 보조 에이전트가 하나면 그 상세로 바로, 여럿이거나 모르면 목록(설계 agent-activity P4)
  const one = openAgent ? autoNoteAgent(e, rows) : null;
  const open = one ? () => openAgent(agentRefOfTask(one)) : list;
  return open
    ? <button type="button" className="ai-auto-note link" onClick={open}><Icon.Bot size={13} /><span>{text}</span><Icon.Right size={12} /></button>
    : <div className="ai-auto-note"><Icon.Bot size={13} /><span>{text}</span></div>;
}

// 답 없이 남은 차례 사이 편집 묶음: 접힌 회색 한 줄, 펼치면 묶음마다 글과 되돌리기(두 번 눌러 실행·충돌이면 사본 저장, 예전 줄과 같음)
function BgEditsLine({ e, api, working, onToast }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const sum = bgSummary(e.items);
  return (
    <div className={`ai-bg-edits${open ? ' open' : ''}`}>
      <button type="button" className="ai-bg-edits-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon.Edit size={13} /><span>{t('ai.tasks.filesChanged', { n: sum.n })}</span>{/* 이름이 길면 뒤 이름부터 통째로 빠져요(P8) */}{sum.tasks.length > 0 && <span className="ai-bg-edits-who">{sum.tasks.map((x, i) => <span key={i}>{i ? `, ${x}` : `· ${x}`}</span>)}</span>}<Icon.Chevron open={open} size={12} />
      </button>
      {open && <BgEditList items={e.items} undo={(x) => <UndoButton e={x} api={api} working={working} onToast={onToast} />} />}
    </div>
  );
}

// ! 셸 모드의 줄: 명령(내 말 자리), 출력, 종료 코드와 맥락 안내
const SHELL_ATTACH = tTable('ai.chat.shellAttach', ['next', 'sending', 'sent', 'thread', 'retry', 'omitted', 'unknown']);
let highlightOwner = null;
function ShellEntry({ e, api, working, onToast }) {
  const { t } = useT();
  const running = e.state === 'running' && working;
  const status = running ? t('ai.chat.shellRunning') : shellStatus(e.state === 'running' ? { stopped: true } : e) || t('ai.chat.shellDone');
  const bad = !running && (e.stopped || e.timedOut || (typeof e.exitCode === 'number' && e.exitCode !== 0));
  return (
    <div className="ai-shell">
      {/* 명령 없이 출력만 남은 기록(Claude Code 의 ! 명령 출력만 온 메시지)은 빈 "!" 말풍선 없이 출력만 */}
      {e.command ? <div className="ai-shell-cmd selectable"><span className="shell-mark" aria-hidden="true">!</span><span className="mono">{e.command}</span></div> : null}
      {e.output ? <pre className="code-block part-pre ai-shell-out selectable">{e.output}</pre> : null}
      <div className="ai-shell-foot">
        {running ? <i className="spin sm accent" aria-hidden="true" /> : bad ? <Icon.Info size={13} className="part-bad" /> : <Icon.Check size={13} className="part-ok" />}
        <span>{status}</span>
        {!running && SHELL_ATTACH[e.attach] && <span className="hint">· {SHELL_ATTACH[e.attach]}</span>}
        {api?.omitShell && (e.attach === 'next' || e.attach === 'retry') && <BusyButton className="link-btn" onClick={() => api.omitShell(e.id).catch(err => onToast?.(err.message, null, 'error'))}>{t('ai.chat.shellOmit')}</BusyButton>}
      </div>
    </div>
  );
}

// 이 답을 만들면서 내 AI 가 고친 파일을 고치기 전으로 되돌립니다. 한 번 더 눌러야 실행됩니다.
export function UndoButton({ e, api, working, onToast }) {
  const { t } = useT();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(null);
  const legacy = e.undo.version !== 2;
  const names = e.undo.files.join(', ');
  if (e.undo.done) return <span>{t('ai.chat.undoDone', { n: e.undo.files.length })}</span>;
  async function run() {
    setBusy(true);
    try {
      const r = await api.undo(e.id);
      onToast(t('ai.chat.undoToast', { n: r.count }));
    } catch (err) {
      if (err.code === 'undo_conflict') {
        setConflict(err.message || t('ai.chat.undoConflict'));
        setArmed(false);
        return;
      }
      onToast(err.message, null, 'error');
    } finally {
      setBusy(false);
      setArmed(false);
    }
  }
  return (
    <span className="ai-undo">
      <Icon.Undo size={13} />{e.undo.skipped?.length ? t('ai.chat.undoFilesSkipped', { n: e.undo.files.length, skipped: e.undo.skipped.length }) : t('ai.chat.undoFiles', { n: e.undo.files.length })}
      {' '}
      <BusyButton className="link-btn ai-undo-btn" disabled={busy || working} title={t('ai.chat.undoTip', { names })} onClick={armed ? run : () => setArmed(true)} onBlur={() => setArmed(false)}>
        {armed ? t('ai.chat.undoArmed') : t('ai.chat.undo')}
      </BusyButton>
      {conflict && <span className="hint" role="alert"> {conflict}</span>}
      {legacy && armed && <span className="hint" role="status"> {t('ai.chat.undoLegacy')}</span>}
      {(conflict || legacy) && <>
        <BusyButton className="link-btn" disabled={busy || working} onClick={async () => {
          setBusy(true);
          try {
            const saved = await api.undoCopy(e.id);
            if (saved?.files?.length) onToast(t('ai.chat.undoSaved', { n: saved.files.length }));
            else if (saved) onToast(t('ai.chat.undoNoCopy'));
          } catch (err) { onToast(err.message, null, 'error'); }
          finally { setBusy(false); }
        }}>{t('ai.chat.undoSave')}</BusyButton>
      </>}
    </span>
  );
}


// 내 AI 가 쓸 모델과 세부 설정(추론 강도·속도 등)을 고르고, 남은 사용 한도를 봅니다. 고르지 않은 모델은 목록 맨 위 모델이 골라져 보이고 그 모델로 실행해요(topAiOptions). 고르지 않은 추론 강도 등은 보내지 않고, 플랫폼이 실제 쓰는 값을 알면 보여 줘요(shownAiOptions).
// 입력칸 도구 줄의 컨텍스트 링(16px, 보내기 단추 바로 왼쪽): 마지막으로 알려진 대화 길이. 누르면 사용량 창(Claude·Codex 앱의 사용량 화면 모양).
// 창: 머리 "사용량" + 오른쪽 끝 ↻ 아이콘(다시 받는 동안 돌아요) · 기록 길이 칸(이름 · 퍼센트 / 막대 / 토큰 수) · 이 플랫폼 머리(아이콘 · 이름) 아래 5시간·주간 한도 칸.
// ctx: lib/aiUsage.js 의 contextRing 값. onRefresh(Promise)가 없으면 ↻ 를 두지 않습니다. ai·name: 지금 플랫폼(한도 묶음의 머리).
// empty: 읽어 봤는데 한도 값이 없을 때 보일 글의 사전 키(읽을 곳 없음 "이 플랫폼은 남은 한도를 볼 수 없어요."·못 읽음 "한도를 읽지 못했어요", app/core/aiLimits.mjs). 폰의 에이전트 탭과 같은 규칙.
export function ContextRing({ ctx, ai = '', name = '', limits = [], empty = '', warnAt, loading = false, onRefresh = null }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const R = 6;
  const C = 2 * Math.PI * R;
  return (
    <>
      <Tip text={ctx.tip} className="ctx-ring-tip">{(id) => (
        <button type="button" className={`ctx-ring${ctx.tone ? ` ${ctx.tone}` : ''}`} aria-label={t('ai.chat.ringLabel', { pct: ctx.pct })} aria-describedby={id}
          aria-haspopup="menu" aria-expanded={!!menu} aria-busy={loading || undefined} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <circle className="ctx-ring-track" cx="8" cy="8" r={R} />
            {ctx.pct > 0 && <circle className="ctx-ring-fill" cx="8" cy="8" r={R} strokeDasharray={`${(C * ctx.pct) / 100} ${C}`} transform="rotate(-90 8 8)" />}
          </svg>
          {/* 숫자를 함께 두어 링이 '불러오는 중' 도는 표시로 읽히지 않게 합니다. */}
          <span className="ctx-ring-pct" aria-hidden="true">{ctx.pct}%</span>
        </button>
      )}</Tip>
      {menu && (
        <Menu anchor={menu} up align="right" width={280} className="usage-pop" onClose={() => setMenu(null)} label={t('ai.chat.usage')}>
          <UsageHead title={t('ai.chat.usage')} busy={loading} onRefresh={onRefresh} />
          <UsageMeter label={t('session.info.section.context')} pct={ctx.pct} level={ctx.tone} sub={ctx.value} />
          {/* 한도 칸은 에이전트 목록의 사용 한도 창과 같은 부품(AgentLimits.jsx LimitGroup·LimitList, U-041) */}
          {(limits.length > 0 || empty) && <LimitGroup id={ai} name={name}><LimitList limits={limits} warnAt={warnAt} empty={empty} /></LimitGroup>}
        </Menu>
      )}
    </>
  );
}

// 입력칸 도구 줄(채널·작업 공간·에이전트 탭이 같은 모양, 2026-12-15 소유자 결정): 왼쪽 [첨부 · (그 화면의 도구) · 승인 방식] … middle … 오른쪽 [플랫폼 칩 하나 · (컨텍스트 링) · 보내기].
// 플랫폼 칩은 "아이콘 · 플랫폼 이름(굵게) · 모델 · 추론 강도 ▾"이고, 누르면 두 칸짜리 칸(AiOptionsPanel.jsx)이 열려요: 왼쪽 플랫폼 목록, 오른쪽 그 플랫폼의 모델·추론 강도·설정.
// 플랫폼이 이미 화면에 드러난 곳(시작한 작업의 머리글, 새 작업 화면의 마크·문구, 흐름 시작 창의 플랫폼 줄)의 칩은 이름 없이 "아이콘 · 모델 · 추론 강도"예요.
// 사용 한도와 다시 확인은 링의 메뉴로, 경고 구간 안내는 onNotice 로 넘겨 입력칸 위에 한 줄로 보입니다.
// modelOnly: 승인 방식 칩이 없어요(채널 봇: 봇은 늘 안전 실행이라 승인 방식을 고르지 않음).
// limitsLine: 입력칸 밖(흐름 시작 창)에서 칩 옆에 사용 한도 막대와 경고 안내를 함께 보여요.
// platform: 왼쪽 칸 { key, head, label, items(check) → 줄들, onPick, footer, off, offText, locked, hideName }. 없으면 지금 플랫폼 하나만(고정) 보여요.
//   locked: 시작한 작업(자물쇠·안내, 칩 글에서 이름도 빠짐). hideName: 잠그지 않고 칩 글에서 이름만 빼요(플랫폼이 칩 밖에 이미 보이는 곳). 화면 읽기·말풍선은 늘 이름을 담아요.
// reload: 이 값이 바뀌면(대화 칸 당기기·⌘R) 받아 둔 값을 건너뛰고 모델·사용량을 다시 읽어요(U-041).
// 칩이 마지막으로 받은 모델 정보(플랫폼·범위마다). 같은 칩을 다시 그릴 때(나눈 칸의 미리보기 ↔ 실제 대화, 탭 오가기) '모델 확인하는 중'으로 깜빡이지 않고
// 아는 값부터 보이고, 새로 읽은 값으로 바꿔요(2026-12-16 소유자 영상).
const METER_SEEN = new Map();
const meterKey = (ai, scope) => `${ai}|${JSON.stringify(scope || null)}`;

// 입력칸 도구 줄 칩 맞추기(설계 agent-activity G3, 폰 AiTaskMeter useChipFit 과 같은 규칙): 도구 줄에서 두 칩이 쓸 수 있는 폭과
// 칩 모양(글을 뺀 폭: 여백·테두리·아이콘·틈)을 실제 화면에서 재고, 글 폭은 칩 글꼴 그대로 캔버스로 재요. 재기 전에는 null(모두 보임).
let chipCanvas = null;
function textMeasure(font) {
  chipCanvas = chipCanvas || (typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null);
  if (!chipCanvas) return null;
  return (text) => { chipCanvas.font = font; return chipCanvas.measureText(String(text || '')).width; };
}
function useChipRoom(chipRef, { name = '', locked = false } = {}) {
  const [box, setBox] = useState(null);
  const measure = useCallback(() => {
    const chip = chipRef.current;
    const row = chip?.closest?.('.composer-row');
    if (!row || typeof getComputedStyle !== 'function') return;
    const rs = getComputedStyle(row);
    const kids = [...row.children].filter((c) => c.getClientRects().length);
    let used = (parseFloat(rs.paddingLeft) || 0) + (parseFloat(rs.paddingRight) || 0) + (parseFloat(rs.columnGap) || 0) * Math.max(0, kids.length - 1);
    for (const c of kids) {
      if (c.matches('.mode-tip, .ai-chip-tip, .grow')) continue;
      const cs = getComputedStyle(c);
      used += c.getBoundingClientRect().width + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
    }
    const cs = getComputedStyle(chip);
    const edge = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + (parseFloat(cs[k]) || 0), 0);
    const gap = parseFloat(cs.columnGap) || 6;
    const modeEl = row.querySelector('.mode-picker');
    const ms = modeEl ? getComputedStyle(modeEl) : null;
    const modeGap = ms ? parseFloat(ms.columnGap) || 8 : 8;
    const modeEdge = ms ? ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + (parseFloat(ms[k]) || 0), 0) : 18;
    const font = cs.font;
    const bold = textMeasure(`600 ${cs.fontSize} ${cs.fontFamily}`);
    const nameW = name && bold ? Math.ceil(bold(name)) + gap : 0;
    const next = {
      w: Math.floor(row.clientWidth - used),
      font,
      // 승인 방식 칩: 여백 + 방패 13 + 틈 + ▾ 12 (글이 붙으면 틈 하나 더) · 플랫폼 칩: 여백 + 아이콘 14 + 틈 + ▾ 12 (+ 자물쇠 11 + 틈) (+ 이름 + 틈)
      fixed: { mode: Math.ceil(modeEdge + 13 + modeGap + 12), platform: Math.ceil(edge + 14 + gap + 12 + (locked ? 11 + gap : 0) + nameW), gap, modeGap },
    };
    setBox((b) => (b && b.w === next.w && b.font === next.font && JSON.stringify(b.fixed) === JSON.stringify(next.fixed) ? b : next));
  }, [chipRef, name, locked]);
  useLayoutEffect(measure); // 도구 줄의 다른 단추(컨텍스트 링·중지 등)가 바뀌면 다시
  useEffect(() => {
    const row = chipRef.current?.closest?.('.composer-row');
    if (!row || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => measure());
    ro.observe(row);
    return () => ro.disconnect();
  }, [chipRef, measure]);
  return box;
}

export function AiMeter({ ai, busy, warnAt, openReq = null, scope = null, modelOnly = false, platform = null, context = null, middle = null, limitsLine = false, reload = 0, onNotice, onToast, onSaving }) {
  const { t } = useT();
  // ACP 에이전트(Kiro·Gemini 등): 모델·에이전트 설정(모드·생각 수준 등)은 에이전트가 세션을 열 때 알려 준 목록에서 고르고(info.state: live 열린 세션 · saved 마지막에 받은 목록 · none 아직 없음),
  // 승인 방식은 ohabout 정책(ACP_MODES)입니다. 모드 종류(category 'mode') 설정은 칩을 따로 두고, 그 밖의 설정은 모델 메뉴 아래에 둡니다.
  const acp = isAcpPlatform(ai);
  const [info, setInfo] = useState(() => (ai ? METER_SEEN.get(meterKey(ai, scope)) || null : null));
  const [menu, setMenu] = useState(null);
  const [modeMenu, setModeMenu] = useState(null); // 승인 방식 메뉴를 연 단추
  const [check, setCheck] = useState(null); // 왼쪽 칸 플랫폼 줄의 상태(window.room.checkAi)
  const [preparing, setPreparing] = useState(false); // ACP "목록 받기" 중
  const [acpLimits, setAcpLimits] = useState(null); // ACP 에이전트의 사용 한도 { ai, limits, source }: ai:info 와 따로 읽어요(느린 CLI 가 모델 고르기를 막지 않게)
  const [loading, setLoading] = useState(false);
  const modelBtn = useRef(null);
  const modeBtn = useRef(null);
  // "/model"·"/permissions" 로 부르면 그 메뉴를 열고, 단축키(⇧Tab·⌥T·⌥O)와 "/effort"·"/fast"·"/plan" 은 값을 바로 바꿉니다(openReq.n 이 바뀔 때마다).
  useEffect(() => {
    if (!openReq?.n) return;
    const { what, value } = openReq;
    if (what === 'model' && modelBtn.current) { setModeMenu(null); setMenu(modelBtn.current); return; }
    if (what === 'mode' && modeBtn.current) { setMenu(null); setModeMenu(modeBtn.current); return; }
    if (!info) { onToast(t('ai.chat.modelChecking')); return; }
    if (what === 'cycleMode') return void pickMode(nextMode(ai, modeNow, { userMode: info.userMode, codexPlan: !!info.planMode, acp }));
    if (what === 'setMode' && ai === 'codex' && value === 'plan' && !info.planMode) { onToast(t('ai.chat.noPlanMode')); return; }
    if (what === 'setMode') return void pickMode(value);
    if (what === 'effort') {
      if (value && (choices.effort || []).some((c) => c.value === value)) return void change('effort', value);
      if (modelBtn.current) { setModeMenu(null); setMenu(modelBtn.current); }
      return;
    }
    if (what === 'thinking' || what === 'fast') {
      const tog = toggleValue(ai, what, choices, opts);
      if (!tog) { onToast(t(what === 'fast' ? 'ai.chat.noFast' : 'ai.chat.noThinkingOff')); return; }
      const v = value === 'on' ? (what === 'fast' ? (choices.speed || []).find((c) => c.fast)?.value : '') : value === 'off' ? (what === 'fast' ? '' : 'off') : tog.value;
      change(tog.key, v ?? tog.value);
    }
  }, [openReq?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const seq = useRef(0); // 저장 요청 번호: 가장 마지막 요청의 응답만 화면에 반영합니다.
  const saveTimer = useRef(0);
  const saveInFlight = useRef(null);
  const dirty = useRef(false); // 저장하지 않은/저장 중인 바뀐 값이 있으면 다시 읽은 값으로 덮지 않습니다.
  const limitsReq = useRef(0); // ACP 한도 요청 번호: 가장 마지막 요청의 응답만 반영합니다(느린 옛 응답이 새 값을 덮지 않게).
  const load = (force) => {
    if (!ai) return Promise.resolve(); // 채널 봇을 쓰지 않음: 읽을 값이 없어요
    setLoading(true);
    let limitsDone = Promise.resolve();
    if (acp) {
      const n = ++limitsReq.current;
      limitsDone = Promise.resolve(window.room.aiLimits?.(ai, force))
        .then((r) => ({ ai, limits: Array.isArray(r?.limits) ? r.limits : [], source: r?.source === true }), () => ({ ai, limits: [], source: false }))
        .then((v) => { if (n === limitsReq.current) setAcpLimits(v); });
    }
    const seenKey = meterKey(ai, scope);
    const infoDone = window.room.aiInfo(ai, force, scope)
      .then((next) => { if (next) METER_SEEN.set(seenKey, next); return next; })
      .then((next) => setInfo((cur) => (dirty.current && cur ? { ...next, model: cur.model, options: cur.options } : next)))
      .catch(() => setInfo((cur) => cur || { models: [], limits: [], model: '', options: null }));
    return Promise.all([infoDone, limitsDone]).finally(() => setLoading(false));
  };
  useEffect(() => () => {
    clearTimeout(saveTimer.current);
    seq.current++;
    onSaving?.(false);
  }, [onSaving]);
  // 처음 열 때(방을 바꿔 다시 열 때 포함)는 1분 캐시를 쓰고, AI 를 바꿨거나 내 AI 가 일을 마쳤을 때만 새로 읽습니다.
  // 읽는 동안에도 입력·보내기는 막지 않습니다(모델 고르기 단추만 잠깐 "모델 확인 중").
  const seen = useRef({ ai, busy, first: true });
  useEffect(() => {
    const was = seen.current;
    seen.current = { ai, busy, first: false };
    if (!was.first && was.ai === ai && was.busy === busy) return;
    if (!was.first && busy) return; // 일을 시작할 때는 다시 읽지 않습니다.
    load(!was.first && (was.ai !== ai || was.busy));
  }, [ai, busy]);
  useEffect(() => { if (reload) load(true); }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const allModels = info?.models || [];
  // 모델에 맞지 않는 값을 지울 때 쓰는 목록: ACP 는 열린 세션의 목록일 때만(마지막에 받은 목록은 지난 것이라 고른 값을 지우지 않음)
  const fitModels = acp && info?.state !== 'live' ? [] : allModels;
  const opts = info?.options || Object.fromEntries(((Object.hasOwn(AI_KEYS, ai) && AI_KEYS[ai]) || []).map((k) => [k, k === 'model' ? info?.model || '' : k === 'config' ? {} : '']));
  // 보일 값: "기본 설정"은 없어요(2026-12-18 소유자 결정). 고르지 않은 모델은 맨 위 모델(그 모델로 실행), 고르지 않은 추론 강도·요약·답 길이는
  // 플랫폼이 실제 쓰는 값(ai:info 가 알려 줌, 보내지는 않음)이고 모르면 아무 단계에도 체크하지 않아요(shownAiOptions).
  const shown = ai && info ? shownAiOptions(ai, opts, allModels, info.settings || [], info.ownOptions || {}) : opts;
  const agentName = acp ? platformName(ai) : aiLabelOf(ai);
  const setConfig = (id, value) => {
    const next = { ...(optsRef.current.config || {}) };
    if (value) next[id] = value; else delete next[id];
    change('config', next);
  };
  // 목록 받기: 홈 대화는 그 대화의 세션을 미리 열어(다음 보내기가 이어 씀), 채널은 버릴 세션으로 받습니다(메인의 ai:acpProbe).
  const prepare = async () => {
    if (preparing) return;
    setPreparing(true);
    try { setInfo(scope?.key ? await window.room.aiAcpPrepare(ai, scope) : await window.room.aiAcpProbe(ai)); } catch (e) { onToast(e.message, null, 'error'); load(false); } finally { setPreparing(false); }
  };
  // 메인이 연결·앱을 켤 때 목록을 미리 받습니다. 받는 중·받음·못 받음 알림이 오면 다시 읽습니다.
  useEffect(() => (acp ? window.room.onAiAcpCatalog?.((m) => { if (m?.ai === ai) load(false); }) : undefined), [ai, acp]); // eslint-disable-line react-hooks/exhaustive-deps
  const choices = ai ? optionChoices(ai, allModels, opts.model) : {};
  const optsRef = useRef(opts);
  optsRef.current = opts;
  // 화면은 바로 바꾸고, 저장은 뒤에서 합니다(막대를 끄는 동안은 150ms 마다 한 번만). 나중에 바꾼 값이 먼저 보낸 저장의 응답에 덮이지 않게 마지막 요청의 응답만 씁니다.
  // key 자리에 { 칸: 값 } 묶음을 주면 여러 칸을 함께 바꿉니다(Codex 계획 모드 켜고 끄기: approval·collab).
  function change(key, value, delay = 0) {
    // 모델을 바꾸면 그 모델이 지원하지 않는 값은 고르지 않음('')으로 돌립니다(메인 프로세스도 같은 규칙으로 다시 맞춤). 그러면 맨 위 값이 보여요.
    const next = normalizeAiOptions(ai, { ...optsRef.current, ...(key && typeof key === 'object' ? key : { [key]: value }) }, fitModels);
    optsRef.current = next;
    dirty.current = true;
    setInfo((cur) => cur && { ...cur, model: next.model, options: next });
    clearTimeout(saveTimer.current);
    const mine = ++seq.current;
    onSaving?.(true);
    saveTimer.current = setTimeout(async () => {
      try {
        await saveInFlight.current?.catch(() => {});
        if (mine !== seq.current) return;
        const request = window.room.aiSetOptions(ai, next, scope);
        saveInFlight.current = request;
        const saved = await request;
        if (mine !== seq.current) return;
        dirty.current = false;
        setInfo((cur) => cur && { ...cur, model: saved.model, options: saved });
      } catch (e) {
        if (mine !== seq.current) return;
        dirty.current = false;
        if (e.code !== 'cancelled') onToast(e.message, null, 'error'); // 확인 창에서 거절했으면 알리지 않고 되돌리기만
        await load(false);
      } finally {
        if (mine === seq.current) {
          saveInFlight.current = null;
          onSaving?.(false);
        }
      }
    }, delay);
  }
  // 승인 방식: Claude 는 고른 것, 없으면 내 Claude 설정(defaultMode), 없으면 매번 묻기. Codex 는 고른 것, 없으면 내 Codex 설정이 실제로 여는 방식
  // (info.userMode = codexOwnMode 값. 프리셋과 같으면 그 줄에 체크, 아니면 단추에 그 이름만, 고르지 않은 채로는 그 설정대로 실행).
  const modeKey = ai === 'claude' ? 'permission' : 'approval';
  // Codex 계획 모드(#9)는 이 Codex 가 알려 줄 때만(info.planMode, 실험 API) ⇧Tab 에 넣고, 켜고 끄기는 플랫폼 칸의 스위치에서 해요(승인 방식 목록에는 없음).
  const modes = acp ? ACP_MODES : ai === 'claude' ? CLAUDE_MODES : CODEX_MODES.filter((m) => !m.collab || info?.planMode);
  const menuModes = modes.filter((m) => !m.collab);
  const modeNow = acp ? opts.approval || '' : ai === 'claude' ? claudeMode(opts, info?.userMode) : codexModeNow(opts, info?.userMode);
  const menuModeNow = ai === 'codex' ? opts.approval || info?.userMode || '' : modeNow;
  const modeName = modeLabel(ai, ai === 'codex' ? { ...opts, collab: '' } : opts, info?.userMode);
  // Codex 전체 접근은 저장할 때 메인 프로세스가 확인 창을 띄웁니다(ai:setOptions). 거절하면 저장하지 않고 원래 값으로 돌아갑니다.
  // ⇧Tab 으로 돌리는 차례(계획 모드 포함)는 예전 그대로고, 목록에서 고르면 Codex 는 승인 방식만 바꿔요(계획 모드 스위치는 그대로).
  const pickMode = (value) => {
    setModeMenu(null);
    if (ai === 'codex') change(codexModePatch(value));
    else change(modeKey, value);
  };
  const pickMenuMode = (value) => {
    if (ai !== 'codex') return pickMode(value);
    setModeMenu(null);
    change('approval', value);
  };
  // 사용 한도: Claude·Codex 는 ai:info 가 함께 주고, ACP 에이전트는 ai:limits 로 따로 받아요. null 이면 아직 읽는 중.
  // Claude·Codex 는 한도를 알려 주는 플랫폼이라 비어 있으면 "한도를 읽지 못했어요"(API 키 로그인·시간 초과), 읽을 곳이 없는 ACP 는 "볼 수 없어요".
  const limitsNow = acp ? (acpLimits?.ai === ai ? acpLimits : null) : info ? { limits: info.limits || [], source: true } : null;
  const limits = limitsNow?.limits || [];
  const emptyKey = limitsNow ? limitStateKey(limitsNow, true) : '';
  const emptyShort = limitsNow ? limitStateKey(limitsNow) : '';
  const when = (iso) => (iso ? t('ai.chat.refills', { when: whenText(iso) }) : '');
  const notice = usageNotice(limits, warnAt); // 경고 구간(설정 › AI › 사용량 경고, 기본 80%)에 들면 짧은 안내 한 줄
  useEffect(() => { onNotice?.(notice || ''); }, [notice]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { onNotice?.(''); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 플랫폼 칩: 아이콘 · 이름(굵게) · 모델 · 추론 강도(고른 때만) · (시작한 작업이면 자물쇠) ▾
  const off = !!platform?.off;
  const chipName = platform?.label || agentName;
  const effortNow = ai && info ? effortOf(ai, info, shown) : null;
  const effortName = effortNow?.value ? effortNow.steps.find((s) => s.value === effortNow.value)?.label || effortNow.value : '';
  const modelNow = info && !off ? optionsParts(ai, opts, allModels).model : '';
  const chipModelFull = off ? '' : info ? [modelNow, effortName].filter(Boolean).join(' · ') : t('ai.chat.modelCheckingShort');
  const chipTip = off ? chipName : info ? `${chipName} · ${optionsSummary(ai, opts, allModels)}` : chipName;
  // 칩 글(설계 agent-activity G3): 승인 방식은 짧은 이름(ai.modeShort), 플랫폼이 칩 밖에 보이는 곳(시작한 작업·새 작업 화면·흐름 시작 창)의 칩은 이름을 빼요(폰과 같게).
  // 좁으면 말줄임 대신 추론 강도 → 승인 방식 글(방패만) → 모델 글 차례로 통째로 빼요(lib/chipFit.js). 화면 읽기 프로그램은 늘 전체 이름을 읽어요.
  const modeValueNow = acp ? opts.approval || '' : ai === 'claude' ? claudeMode(opts, info?.userMode) : opts.approval || info?.userMode || '';
  const modeShortKeyNow = info ? modeShortKey(ai, modeValueNow) : '';
  const modeShortName = !info ? t('ai.chat.mode') : modeShortKeyNow ? t(`ai.modeShort.${modeShortKeyNow}`) : modeName;
  const hideName = !!(platform?.locked || platform?.hideName);
  const room = useChipRoom(modelBtn, { name: hideName ? '' : chipName, locked: !!platform?.locked });
  const fitted = !!(info && !off && room);
  const fit = fitted
    ? fitChips({ room: room.w, mode: modelOnly ? null : modeShortName, model: modelNow, effort: effortName, fixed: room.fixed, measure: textMeasure(room.font) })
    : { mode: true, model: true, effort: true };
  const chipModel = !info || off ? chipModelFull : [fit.model && modelNow, fit.effort && effortName].filter(Boolean).join(' · ');
  // 왼쪽 칸의 플랫폼 줄 상태는 칸을 열 때 읽어요(설치·로그인 바뀐 것을 보이게).
  const [checking, setChecking] = useState(false);
  const runCheck = (refresh) => {
    setChecking(true);
    return Promise.resolve(window.room.checkAi?.(refresh)).then(setCheck, () => setCheck({})).finally(() => setChecking(false));
  };
  const openPanel = (el) => { setModeMenu(null); setMenu(el); if (platform?.items) runCheck(false); };
  // 플랫폼을 바꿔 이 칩이 새로 그려졌으면(작업 공간·새 작업 탭) 칸을 이어서 열어요.
  useLayoutEffect(() => { if (platform?.key && takePanelOpen(platform.key) && modelBtn.current) openPanel(modelBtn.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 다른 곳이 칸을 펼치라고 보낸 번호표(openNow: [새 작업]이 '전체'에서 연 새 작업, 채널에서 봇부터 고르게 할 때). 한 번 쓰면 onOpened 로 알려요.
  useEffect(() => { if (platform?.openNow && modelBtn.current) { openPanel(modelBtn.current); platform.onOpened?.(); } }, [platform?.openNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // closeNow: 고른 뒤 원래 하려던 동작으로 넘어갈 때 다른 곳이 칸을 닫음(사람이 닫은 것이 아니라 onPanelClose 는 부르지 않아요).
  useEffect(() => { if (platform?.closeNow) { setMenu(null); platform.onClosed?.(); } }, [platform?.closeNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // 사람이 칸을 닫았거나(바깥 누르기·Esc) 칸이 열린 채 칩이 사라지면(대화를 옮김) 알려요. 플랫폼을 골라 칩이 새로 그려지는 동안은 아니에요.
  const panelShown = useRef(false);
  panelShown.current = !!menu;
  const platformRef = useRef(platform);
  platformRef.current = platform;
  useEffect(() => () => { const p = platformRef.current; if (panelShown.current && !reopenPending(p?.key)) p?.onPanelClose?.(); }, []);
  const closePanel = () => { setMenu(null); platform?.onPanelClose?.(); };
  const platformsPane = {
    head: platform?.head || t('ai.chat.platformHead'),
    items: platform?.items ? platform.items(check) : [{ id: ai, label: agentName, on: true }],
    // 고른 뒤 칩이 새로 그려지면 칸을 이어서 열어요(onPick 이 false 를 돌려주면 칸을 이어 열지 않음: 고르지 않았거나 다른 화면으로 감).
    onPick: (id) => { if (platform?.onPick?.(id) !== false && platform?.key) keepPanelOpen(platform.key); },
    footer: typeof platform?.footer === 'function' ? platform.footer({ close: () => setMenu(null), check, recheck: () => runCheck(true) }) : platform?.footer || (platform?.locked ? <p className="hint ai-opt-note">{t('ai.chat.platformLocked')}</p> : null),
    // ↻: 설치·로그인을 바꾼 뒤 플랫폼 줄 상태를 다시 읽어요(연결한 플랫폼 목록이 있는 칸만).
    recheck: platform?.items ? () => runCheck(true) : null,
    checking,
    off,
    offText: platform?.offText || '',
  };
  return (
    <>
      {!modelOnly && !off && <Tip text={info ? t('ai.chat.modeTip', { name: modeName }) : t('ai.chat.modeChecking')} kbd={AI_SHORTCUT.mode} className="picker-tip mode-tip">{(id) => (
        <button ref={modeBtn} data-fit={fitted ? '' : undefined} className={`picker mode-picker${(ai === 'codex' && opts.approval === 'full-access') || (ai === 'claude' && opts.permission === 'bypassPermissions') || (acp && opts.approval === 'bypassPermissions') ? ' danger' : ''}`} onClick={(e) => { setMenu(null); setModeMenu(e.currentTarget); }} disabled={!info} aria-haspopup="menu" aria-expanded={!!modeMenu} aria-describedby={id}
          aria-label={info ? t('ai.chat.modeTip', { name: modeName }) : t('ai.chat.mode')}>
          <Icon.Shield size={13} />{fit.mode && <span className="picker-text">{modeShortName}</span>}<Icon.Down size={12} />
        </button>
      )}</Tip>}
      {middle}
      {/* 말풍선 끝에 단축키(Claude Code 와 같은 키): 플랫폼 칩 ⌥P, 승인 방식 ⇧Tab */}
      <Tip text={chipTip} kbd={AI_SHORTCUT.model} className="picker-tip ai-chip-tip">{(id) => (
        <button type="button" className="picker ai-chip" data-fit={fitted ? '' : undefined} ref={modelBtn} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => openPanel(e.currentTarget)} aria-describedby={id}
          aria-label={[chipName, chipModelFull].filter(Boolean).join(' · ')}>
          <AgentIcon icon={agentIconOf(off ? 'none' : ai)} label={chipName} size={14} />
          {!hideName && <b className="ai-chip-name">{chipName}</b>}
          {chipModel && <span className="picker-text ai-chip-model">{chipModel}</span>}
          {platform?.locked && <Icon.Lock size={11} className="ai-chip-lock" />}
          <Icon.Down size={12} />
        </button>
      )}</Tip>
      {context && <ContextRing ctx={context} ai={ai} name={agentName} limits={limits} empty={emptyKey} warnAt={warnAt} loading={loading} onRefresh={() => load(true)} />}
      {limitsLine && (
        <div className="ai-limits">
          {emptyShort && <span className="limit none">{t(emptyShort)}</span>}
          {limits.map((l, i) => (
            <span key={`${l.label}:${i}`} className={`limit${usageWarned(l, warnAt) ? ' danger' : ''}`} title={t('ai.chat.limitUsed', { label: limitName(l), used: l.used, refill: when(l.resetsAt) })}>
              <i className="limit-bar"><b style={{ width: `${Math.min(100, l.used)}%` }} /></i>{limitName(l)} {l.used}%
            </span>
          ))}
        </div>
      )}
      {limitsLine && notice && <p className="limit-notice" role="status">{notice}</p>}
      {menu && <AiOptionsPanel anchor={menu} ai={ai} info={info} opts={shown} stored={opts} change={change} setConfig={setConfig} agentName={agentName} preparing={preparing} onPrepare={prepare} withModes={!modelOnly} platforms={platformsPane} onClose={closePanel} />}
      {modeMenu && (
        <Menu anchor={modeMenu} up onClose={() => setModeMenu(null)} width={300}>
          <div className="mode-head"><span className="menu-label">{t('ai.chat.mode')}</span></div>
          <div className="ai-mode-menu">
            {menuModes.map((m) => (
              <MenuItem key={m.value || 'ask'} checked={menuModeNow === m.value} danger={m.danger}
                hint={m.danger ? t('ai.chat.risky') : !acp && !opts[modeKey] && !!info?.userMode && info.userMode === m.value ? t('ai.chat.mySetting') : undefined}
                onClick={() => pickMenuMode(m.value)}>
                <span className="mode-name">{m.label}</span><span className="mode-desc">{m.desc}</span>
              </MenuItem>
            ))}
          </div>
          {/* ACP: ohabout 은 에이전트가 물을 때만 답할 수 있어요. 모드에 따라(예: 묻지 않는 기본 권한의 모드) 매번 묻기여도 묻지 않고 실행할 수 있어요. */}
          {acp && <p className="hint ai-acp-note">{t('ai.chat.acpModeNote', { name: agentName })}</p>}
        </Menu>
      )}
    </>
  );
}

// "/status"·"/memory"·"/mcp" 로 여는 칸: 입력칸 위에 잠깐 띄웁니다(Claude Code·Codex 의 같은 명령처럼 보기만, 닫기로 접음).
const PANEL_TITLE = tTable('ai.chat.panelTitle', ['status', 'memory', 'mcp', 'review']);
function AiInfoPanel({ kind, ai, api, entries, onClose, onReview, onMcpChanged, onToast }) {
  const { t, number } = useT();
  const [info, setInfo] = useState(null);
  const [acpLimits, setAcpLimits] = useState(null); // ACP 에이전트의 사용 한도 { limits, source }(ai:limits, 모르면 null)
  const [step, setStep] = useState(null); // /review: 고른 대상 종류(base·commit)
  const [refs, setRefs] = useState(undefined); // /review: 그 폴더의 브랜치·최근 커밋(undefined 읽는 중, null 저장소 아님)
  const [files, setFiles] = useState(null);
  const [viewing, setViewing] = useState(null);
  const mcp = useMcpRows(api, ai, { onToast, onChanged: onMcpChanged, enabled: kind === 'mcp' });
  useEffect(() => {
    if (kind === 'status') window.room.aiInfo(ai, false, api.scope || null).then(setInfo).catch(() => setInfo({ models: [], limits: [], options: null }));
    if (kind === 'status' && isAcpPlatform(ai)) Promise.resolve(window.room.aiLimits?.(ai, false)).then((r) => setAcpLimits({ limits: Array.isArray(r?.limits) ? r.limits : [], source: r?.source === true })).catch(() => setAcpLimits({ limits: [], source: false }));
    if (kind === 'memory') Promise.resolve(api.memory?.(ai)).then((l) => setFiles(Array.isArray(l) ? l : [])).catch(() => setFiles([]));
    if (kind === 'review') Promise.resolve(api.gitRefs?.()).then((r) => setRefs(r && typeof r === 'object' ? r : null)).catch(() => setRefs(null));
  }, [kind, ai]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = [...entries].reverse().find((e) => e.type === 'ai' && e.usage);
  const statusLimits = isAcpPlatform(ai) ? acpLimits : info ? { limits: info.limits || [], source: true } : null; // 한도 값이 없으면 상태 글(폰의 에이전트 탭과 같은 규칙)
  const u = last?.usage;
  return (
    <div className="ai-info-panel" role="region" aria-label={PANEL_TITLE[kind]}>
      <div className="ai-info-head"><b>{PANEL_TITLE[kind]}</b><span className="grow" /><IconButton label={t('common.close')} onClick={onClose}><Icon.Close size={16} /></IconButton></div>
      {kind === 'status' && (
        <dl className="ai-info-list">
          <dt>{t('ai.chat.platform')}</dt><dd className="ai-info-platform"><PlatformIcon id={ai} label={aiLabelOf(ai)} size={13} />{aiLabelOf(ai)}</dd>
          <dt>{t('ai.chat.model')}</dt><dd>{info ? optionsSummary(ai, info.options || {}, info.models || []) : t('ai.chat.checking')}</dd>
          <dt>{t('ai.chat.mode')}</dt><dd>{info ? modeLabel(ai, info.options || {}, info.userMode) : t('ai.chat.checking')}</dd>
          <dt>{t('session.info.section.context')}</dt><dd>{u?.window ? `${usagePercent(u)}% · ${t('session.info.tokens', { used: number(u.used), window: number(u.window) })}` : usageLabel(u) || t('ai.chat.unknown')}</dd>
          {u && <><dt>{t('ai.chat.lastReply')}</dt><dd>{usageLine(u) || t('ai.chat.noTokens')}</dd></>}
          {(statusLimits?.limits || []).map((l, i) => <React.Fragment key={`${l.label}:${i}`}><dt>{t('ai.chat.limitOf', { label: limitName(l) })}</dt><dd>{t('ai.chat.usedPct', { used: l.used })}</dd></React.Fragment>)}
          {statusLimits && !statusLimits.limits.length && <><dt>{t('ai.chat.limits')}</dt><dd>{t(limitStateKey(statusLimits))}</dd></>}
        </dl>
      )}
      {kind === 'memory' && (
        <ul className="ai-info-files">
          {files === null && <li className="hint">{t('ai.chat.searching')}</li>}
          {(files || []).map((f) => (
            <li key={f.id}>
              <Icon.Doc size={14} /><span className="grow"><span className="mono">{f.label}</span> <span className="hint">{f.scope === 'project' ? t('ai.chat.thisFolder') : t('ai.chat.mySettings')}{f.exists ? '' : ` · ${t('ai.chat.missing')}`}</span></span>
              {f.exists && f.rel && <button type="button" className="link-btn" onClick={() => setViewing({ id: f.rel, name: f.label.split('/').pop() })}>{t('ai.chat.preview')}</button>}
              {f.exists && <BusyButton type="button" className="link-btn" onClick={() => Promise.resolve(api.memoryOpen?.(ai, f.id)).catch((e) => onToast(e.message, null, 'error'))}>{t('ai.chat.openEditor')}</BusyButton>}
            </li>
          ))}
          {files && !files.some((f) => f.exists) && <li className="hint">{sentenceLines(t(ai === 'codex' ? 'ai.chat.noAgentsMd' : 'ai.chat.noClaudeMd'))}</li>}
        </ul>
      )}
      {kind === 'mcp' && <div className="ai-mcp"><McpList ai={ai} mcp={mcp} /></div>}
      {kind === 'review' && (
        <ul className="ai-info-files ai-review">
          {!step && REVIEW_KINDS.map((k) => (
            <li key={k.id}><button type="button" className="review-opt" disabled={k.id !== 'uncommitted' && !refs}
              onClick={() => (k.id === 'uncommitted' ? onReview(reviewRequest('uncommitted')) : setStep(k.id))}>
              <span className="grow"><span className="review-name">{k.label}</span><span className="hint">{k.desc}</span></span>{k.id !== 'uncommitted' && <Icon.Right size={13} />}
            </button></li>
          ))}
          {!step && refs === undefined && <li className="hint">{t('ai.chat.branchChecking')}</li>}
          {!step && refs === null && <li className="hint">{t('ai.chat.notGit')}</li>}
          {step && <li><button type="button" className="link-btn" onClick={() => setStep(null)}><Icon.Left size={13} />{t('ai.chat.pickAgain')}</button></li>}
          {step === 'base' && (refs?.branches || []).map((b) => <li key={b}><button type="button" className="review-opt" onClick={() => onReview(reviewRequest('base', { branch: b }))}><Icon.Layers size={14} /><span className="grow mono">{b}</span></button></li>)}
          {step === 'base' && !refs?.branches?.length && <li className="hint">{t('ai.chat.noBranches')}</li>}
          {step === 'commit' && (refs?.commits || []).map((c) => <li key={c.sha}><button type="button" className="review-opt" title={c.sha} onClick={() => onReview(reviewRequest('commit', c))}><span className="mono review-sha">{c.sha.slice(0, 7)}</span><span className="grow review-title">{c.title}</span></button></li>)}
          {step === 'commit' && !refs?.commits?.length && <li className="hint">{t('ai.chat.noCommits')}</li>}
        </ul>
      )}
      {viewing && <FilePreview file={viewing} source={api.folder} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}

// 곁 질문 칸(#10, Claude /btw·Codex /side): 지금 대화의 맥락을 보지만 대화 기록에 남지 않는 질문. 일하는 중에도 묻고, 닫으면 질문과 답이 사라집니다.
// 답은 대화에 이미 있는 것으로만(도구 없음). 입력칸 위에 접히는 칸으로 둡니다(/status 같은 칸과 같은 자리).
function SidePanel({ api, ai, first = '', onClose, onToast }) {
  const { t } = useT();
  const [items, setItems] = useState([]); // [{ id, q, a, state: busy·done·error }]
  const [text, setText] = useState('');
  const [open, setOpen] = useState(true);
  const seq = useRef(0);
  const box = useRef(null);
  async function ask(raw) {
    const q = String(raw || '').trim();
    if (!q || !api.side) return;
    const id = ++seq.current;
    setItems((list) => [...list, { id, q, a: '', state: 'busy' }]);
    setText('');
    setOpen(true);
    try {
      const r = await api.side(q);
      setItems((list) => list.map((x) => (x.id === id ? { ...x, a: r?.text || t('ai.chat.emptyAnswer'), state: 'done', context: r?.context } : x)));
    } catch (e) {
      if (e.code === 'cancelled') return;
      setItems((list) => list.map((x) => (x.id === id ? { ...x, a: e.message, state: 'error' } : x)));
    }
  }
  useEffect(() => { if (first.trim()) ask(first); else box.current?.focus(); return () => { api.sideStop?.().catch?.(() => {}); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest' }); }, [items.length]);
  return (
    <div className="ai-info-panel ai-side" role="region" aria-label={t('ai.chat.side')}>
      <div className="ai-info-head">
        <button type="button" className="part-head side-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <b>{t('ai.chat.side')}</b><span className="hint">{t('ai.chat.sideHint')}</span><span className="part-caret">{<Icon.Chevron open={open} size={12} />}</span>
        </button>
        <span className="grow" /><IconButton label={t('common.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
      </div>
      {open && (
        <div className="ai-side-body">
          {items.map((x) => (
            <div key={x.id} className="ai-side-item">
              <div className="ai-side-q selectable">{x.q}</div>
              {x.state === 'busy' ? <div className="part-head static"><Shimmer className="part-label" text={t('ai.chat.writing')} /></div>
                : x.state === 'error' ? <div className="ai-event error"><Icon.Info size={14} /><span>{sentenceLines(x.a)}</span></div>
                  : <MemoMarkdown conversation text={x.a} className="ai-text chat-prose" />}
            </div>
          ))}
          <input ref={box} className="ai-side-input" value={text} placeholder={aiLabelOf(ai) ? t('ai.chat.sideTo', { name: aiLabelOf(ai) }) : t('ai.chat.side')} aria-label={t('ai.chat.side')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') { e.preventDefault(); ask(text); }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
            }} />
        </div>
      )}
    </div>
  );
}

// 지난 기록 목록: 답 글이 쓰이는 동안(진행 묶음이 올 때마다)에는 이 목록을 통째로 건너뜁니다.
// view: 끝난 차례를 보이는 방식(lib/aiView.js). 기록 줄에만 줍니다(지금 쓰는 중인 답은 보기 방식과 상관없이 같은 모양).
const NO_KEEP = new Set();
const NO_TASKS = [];
const History = memo(function History({ entries, flags, view = 'compact', api, channel, folder, working, source, rewinds = null, onRewind, onToast, onFlowOpen, onEditMine, onRetry, scroll = null, keep = null, scopeKey = '' }) {
  const took = useMemo(() => entryTook(entries), [entries]);
  // "일하는 중"은 그 값을 쓰는 줄(조사 기록·오류·되돌리기·마지막 답)에만 넘깁니다(일을 시작·끝낼 때 400줄을 다시 그리지 않게).
  // 맡긴 일의 검토 카드(aitask)도 "일하는 중"을 봅니다: 받지 못하면 15초 뒤 하는 중인 일을 멈춤으로 보입니다(AiTaskCard 의 stale).
  const uses = (e, i) => e.type === 'task' || e.type === 'aitask' || e.type === 'error' || e.type === 'bgEdits' || !!e.undo || !!e.bgEdits || i === flags.lastAi;
  // AI 가 고치거나 만든 파일은 그 범위의 폴더(채널의 참고 폴더, 홈 세션의 폴더)에서 열어 봅니다: 여는 곳은 대화 칸 전체를 감싼 AgentFiles 가 줍니다
  // (지금 쓰는 중인 답에서도 열리게, 예전에는 지난 기록 안에서만 열렸음).
  // 말풍선 하나가 그려지지 않아도 그 말풍선만 바꾸고 나머지 기록은 그대로 보입니다.
  const row = (e, i) => <div key={e.id} className="ai-entry-box" data-kind={e.type} data-eid={e.id}><ErrorBoundary where="ai-entry" resetKey={e.id}><AiEntry e={e} api={api} channel={channel} working={uses(e, i) ? working : false} source={source} took={took[i]} last={flags.flags[i].last}
        unanswered={flags.flags[i].unanswered} lastMe={i === flags.lastMe} lastAi={i === flags.lastAi} onToast={onToast} onFlowOpen={onFlowOpen}
        onEditMine={onEditMine} onRetry={onRetry} canRewind={!working && !!rewinds?.has(e.id)} onRewind={onRewind} /></ErrorBoundary></div>;
  // 줄이 아주 많으면(VIRTUAL_MIN 초과) 보이는 줄만 그립니다(찾는 말이 든 줄·찾기로 가려는 줄은 늘 그림). 그 아래는 예전과 같이 전부.
  return (
    <PartsView.Provider value={view}>
      {scroll && entries.length > VIRTUAL_MIN ? <VirtualRows entries={entries} row={row} keep={keep || NO_KEEP} scroll={scroll} scopeKey={scopeKey} /> : entries.map(row)}
    </PartsView.Provider>
  );
});

/** ⌃O·메뉴로 바꾼 보기 방식을 알리는 짧은 글("보기 방식: 자세히") */
export const viewToast = (mode) => coreT('ai.view.toast', { mode: coreT(`ai.view.${mode}`) });
/** 보기 방식을 바꾸고 알림을 띄웁니다(⌃O·작업 메뉴·작업 공간 메뉴가 함께 씀). */
export function changeAiView(mode, onToast) {
  setAiView(mode);
  onToast?.(viewToast(mode));
}

/** 작업 ⋯ 메뉴·작업 공간 ⋯ 메뉴의 보기 방식 구획: 지금 방식에 체크, 고르면 메뉴를 닫고 바꿈(⌃O 와 같은 값). */
// 보기 방식 구획은 ⋯ 메뉴 맨 위에 둬요(긴 메뉴 아래에 묻혀 744px 높이에서 잘리지 않게, 최종 검토 S3). 아래 항목과는 구분선으로 나눠요.
export function ViewMenuItems({ close, onToast }) {
  const { t } = useT();
  const view = useAiView();
  return (
    <>
      <div className="menu-label view-menu-label">{t('ai.view.title')}<kbd>{AI_SHORTCUT.view}</kbd></div>
      {VIEW_MODES.map((m) => <MenuItem key={m} radio checked={view === m} onClick={() => { close(); changeAiView(m, onToast); }}>{t(`ai.view.${m}`)}</MenuItem>)}
      <div className="menu-sep" role="separator" />
    </>
  );
}

// 일하는 중 줄의 시계("명령 2개를 실행하는 중 · 1분 03초"): 1초마다 이 글만 다시 그립니다(기록은 다시 그리지 않음). 일이 끝나면 이 부품이 사라져 시계도 멈춥니다.
// 앞 글은 진행 조각에서 정한 지금 하는 일(lib/aiDoing.js), 모르면 "작업 중" · label: 그 대신 앞에 둘 글(첫 조각 전 "준비하는 중", 질문 조사·요약처럼 종류가 있는 일) · tip: 그 글의 풍선말
// tail(now, counted): 시계 뒤에 붙일 조각(보조 에이전트 수·소식 없음, 같은 1초 시계로 다시 그림) → { pieces, quiet }. counted 면 앞 글이 이미 보조 에이전트를 세어요.
// 조각은 따로 그려 상태 줄이 좁으면 뒤 조각부터 통째로 빠져요(설계 agent-activity P8).
function LiveClock({ since, label = '', tip = '', parts, agents = 0, progress = '', tail = null }) {
  const { t } = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const time = elapsedText(now - since);
  const doing = useDoing(parts, { agents, progress });
  const said = label || doingLabel(doing);
  const more = tail ? tail(now, !label && doing.kind === 'agent' && doing.n > 0) : null;
  return (
    <>
      <span className={`live-time${more?.quiet ? ' quiet' : ''}`} title={more?.quiet ? t('ai.live.quietTip') : tip || undefined}>{said ? t('ai.live.doing', { label: said, time }) : t('ai.live.working', { time })}</span>
      {(more?.pieces || []).map((p, i) => <span key={i} className={`ai-status-piece${more.quiet ? ' quiet' : ''}`}>{` · ${p}`}</span>)}
    </>
  );
}

// 줄 서 있는 내 요청 한 건: 내 말처럼 보이고, 앞의 작업이 끝나면 보낸다는 안내와 [취소](멈춘 뒤에는 [보내기]도)
function QueuedRequest({ q, why, onAction }) {
  const { t } = useT();
  return (
    <div className="ai-queued">
      <div className="ai-me queued selectable">{q.text || (q.files.length ? t('ai.chat.queuedFiles', { n: q.files.length }) : q.quotes ? t('ai.chat.queuedQuotes', { n: q.quotes }) : '')}{q.text && q.quotes ? ` · ${t('ai.chat.queuedQuotes', { n: q.quotes })}` : ''}</div>
      <div className="ai-queue-note"><Icon.Clock size={14} /><span>{queueNote(q, why)}{q.via === 'desk' ? ` · ${deskSent()}` : ''}</span>
        {q.held && <BusyButton className="btn sm" onClick={() => onAction(q, 'send')}>{t('ai.ask.send')}</BusyButton>}
        <BusyButton className="btn sm text" onClick={() => onAction(q, 'cancel')}>{t('common.cancel')}</BusyButton>
      </div>
    </div>
  );
}

/**
 * 대화 본문: 기록·지금 쓰는 중인 답·대기 줄과 입력칸. 머리글과 그 범위만의 메뉴는 부른 쪽이 그립니다.
 * api: 그 범위의 통로 · scopeKey: 범위 이름(스크롤 자리·초안을 범위마다 기억) · ai: 그 범위의 AI · ready: 보낼 수 있는지
 * channel: 채널에서만({ roomId, members, ShareBox, onShare, entry, commands, flow }) · older: 홈의 지난 대화 더 읽기({ more, loading, load })
 * loaded: 기록을 다 받았는지(아직이면 빈 화면 대신 300ms 뒤 글 모양 뼈대를 보여요. 빈 화면 안내가 잠깐 보였다 사라지지 않게)
 * holdBar: 처음 받는 동안 통합 검색창 아래 막대에 올릴지(보이는 탭만, 숨은 탭이 미리 읽는 것은 올리지 않음)
 * top: 모델 줄 위에 둘 안내 · empty: 빈 화면 · idleText: 입력칸의 안내 글 · offText: 보낼 수 없을 때의 안내 글
 * composer: 입력칸 대신 둘 것(이어 갈 수 없는 홈 세션의 짧은 안내와 단추). 주면 모델 줄·입력칸을 그리지 않습니다.
 */
export function AiChat({ api, scopeKey, ai, ready, working, activity, entries, live: liveProp = null, liveStore = null, approvals = [], approvalFocus = 0, draftKey = '', usageWarnAt, folder, channel = null, older = null, jump = null, focused = true, reviewKey = null,
  prefill = null, onPrefillUsed, loaded = true, holdBar = true, top = null, empty = null, start = null, startTop = null, platform = null, onBlank = null, idleText = null, offText = null, actions = null, composer = null, onRefresh = null, onToast }) {
  const { t, locale } = useT();
  // 진행: liveStore 가 오면 여기서 구독해요(넘겨준 부품은 묶음마다 다시 그리지 않음), 아니면 props 의 live.
  const live = useLiveStore(liveStore, liveProp) || EMPTY_LIVE;
  const view = useAiView(); // 끝난 차례를 보이는 방식(이 Mac 하나에 한 값, ⌃O)
  // 변경 사항 창: 바뀐 파일 카드의 [검토]가 그 차례의 파일로 엽니다. 채널 작업 공간은 이 대화 위를 넓게 덮는 시트로(옆에 둘 자리가 없음),
  // 홈의 작업은 부른 쪽(Home 의 SoloView)이 작업 정보 칸 자리에 엽니다. reviewKey: 에이전트 탭의 작업 공간 탭 키(⌘⌥B 가 그 탭 키로 엶).
  const reviewOpen = useCallback((files, scope = 'turn') => openReviewPane(scopeKey, { scope, files }), [scopeKey]);
  const [reviewReq, closeReview] = useReviewPane(channel ? scopeKey : null, channel ? reviewKey : null);
  // 보조 에이전트 상세 창(설계 agent-activity P4): 대화 안 보조 에이전트 줄·상태 줄 목록·"‘X’ 끝남" 줄이 엶. 채널 작업 공간은 여기서 대화 칸 오른쪽에 겹쳐,
  // 홈의 작업은 부른 쪽(Home 의 SoloView)이 작업 정보 칸 자리에 그려요.
  const openAgent = useCallback((ref) => openAgentPane(scopeKey, ref), [scopeKey]);
  const [agentReq, closeAgent] = useAgentPane(channel ? scopeKey : null);
  const [optionsSaving, setOptionsSavingState] = useState(false);
  const optionsSavingRef = useRef(false);
  const setOptionsSaving = useCallback((saving) => {
    optionsSavingRef.current = saving;
    setOptionsSavingState(saving);
  }, []);
  // ! 셸 모드(#3): 입력칸 맨 앞에 ! 를 치면(빈 칸에 ! 로 시작하는 글을 붙여도) 셸 모드가 되고, 보내면 그 대화의 폴더에서 명령을 바로 실행합니다.
  // 빈 칸에서 Esc·Backspace·⌃U 로 나갑니다(Claude Code 와 같음). 쓰던 글은 초안에 ! 를 앞에 붙여 남깁니다.
  const [shellMode, setShellModeState] = useState(() => readDraft(draftKey).startsWith('!'));
  const shellRef = useRef(shellMode);
  const [text, setTextState] = useState(() => { const d = readDraft(draftKey) || seeded.get(draftKey) || ''; return d.startsWith('!') ? d.slice(1) : d; });
  const [slash, setSlash] = useState(null); // 맨 앞에서 "/명령" 을 치는 중이면 { query }
  const [pick, setPick] = useState(0);
  const [aiItems, setAiItems] = useState(null); // 지금 AI의 명령·스킬·MCP(못 읽으면 빈 목록)
  const [askBox, setAskBox] = useState(null); // "/질문"·"/판정" 으로 연 질문 상자 { text, decision } (채널에서만)
  const [mention, setMention] = useState(null); // 커서 앞에서 "@글자" 를 치는 중이면 { start, query, caret }
  const [mentionItems, setMentionItems] = useState(null); // 그 글자로 찾은 파일·폴더(찾는 중이면 null)
  const mentionOff = useRef(''); // Esc 로 닫은 "@…" 자리(같은 자리에서는 다시 열지 않음)
  const mentionSeq = useRef(0);
  const [meterReq, setMeterReq] = useState(null); // "/model"·"/permissions" 로 모델 줄의 메뉴 열기 { what, n }
  // ACP 대화(Kiro·Cursor·Gemini 등, electron/agentPlatforms.mjs): 곁 질문, 되감기, 그 AI 의 '/' 명령 목록이 없어 두지 않습니다.
  // 모델·승인 방식·에이전트 모드 칩은 Claude·Codex 와 같은 자리(AiMeter)에 두고, 목록은 에이전트가 세션을 열 때 알려 준 것입니다.
  // 승인은 고른 승인 방식대로 저절로 답하거나 기존 승인 카드로 오고, 진행 조각·컨텍스트 링은 Claude·Codex 와 같은 모양이라 그대로 그립니다.
  const acp = isAcpPlatform(ai);
  const [limitNote, setLimitNote] = useState(''); // 사용 한도가 경고 구간에 들었을 때 입력칸 위에 보일 한 줄(AiMeter 가 알려 줌)
  const ring = useMemo(() => contextRing(entries), [entries, locale]); // 입력칸 도구 줄의 컨텍스트 링(모르면 null)
  // 그릴 기록: 차례 사이 편집 줄은 다음 답의 바뀐 파일 카드에 합치거나 회색 한 줄로 묶어요(설계 agent-activity D2, 저장은 그대로)
  // 일하는 중에 끼워 넣은 내 말은 보낸 자리(그때까지 한 일 다음)에 그려요(lib/steerOrder.js, 기록은 그대로). 도는 차례의 것은 진행 칸 사이에(steered).
  const liveSid = live.streamId || null;
  const { rows, live: steered } = useMemo(() => placeSteers(foldBgEdits(entries), { liveStreamId: liveSid }), [entries, liveSid]);
  const [panel, setPanel] = useState(null); // "/status"·"/memory"·"/mcp"·"/btw" 로 연 칸
  const [sideAsk, setSideAsk] = useState(null);
  // 대화 안 찾기(⌘F): { query, cur(지금 자리) } · found: 강조한 자리 수. 포커스가 이 대화(기록·입력칸) 안에 있을 때만 ⌘F 를 받습니다.
  const [find, setFind] = useState(null);
  const [findTotal, setFoundCount] = useState(0);
  const findBox = useRef(null);
  const highlightOwnerRef = useRef(Symbol(scopeKey));
  const highlightNames = useMemo(() => {
    if (focused) return { all: 'ai-find', current: 'ai-find-now' };
    const safe = String(scopeKey || 'ai').replace(/[^a-zA-Z0-9_-]/g, '_');
    return { all: `ai-find-${safe}`, current: `ai-find-now-${safe}` };
  }, [scopeKey, focused]);
  useEffect(() => {
    const owner = highlightOwnerRef.current;
    if (focused) highlightOwner = owner;
    return () => {
      if (highlightOwner !== owner) return;
      highlightOwner = null;
      try { CSS.highlights?.delete('ai-find'); CSS.highlights?.delete('ai-find-now'); } catch {}
    };
  }, [focused]);
  const findRangesRef = useRef([]); // 곁 질문 칸을 열며 넘긴 첫 질문 { first, n }
  const [rewindAsk, setRewindAsk] = useState(null); // 되감기 확인 { e, files }
  const [rewinding, setRewinding] = useState(false);
  const [newBelow, setNewBelow] = useState(false); // 위로 올려 읽는 사이 아래에 새 내용이 생김
  const [away, setAway] = useState(false); // 맨 아래에서 조금이라도 올라와 있음: 둥근 '맨 아래로' 단추(lib/toBottom.js)
  const [histSearch, setHistSearch] = useState(null); // ⌃R 로 연 지난 요청 검색 { query, pick }
  const histNav = useRef({ at: -1, draft: '' }); // ↑·↓ 로 부른 지난 요청의 자리와 부르기 전에 쓰던 글
  const slashOff = useRef(false); // Esc로 닫았으면 그 "/…" 는 글자로 둡니다.
  const itemsKey = useRef(''); // 목록을 읽은 범위·AI
  const forceNext = useRef(false); // AI를 바꾼 뒤 처음 읽을 때만 캐시를 건너뜁니다(창을 열거나 범위를 바꿀 때는 캐시를 씀).
  const list = useRef(null);
  const inner = useRef(null);
  const input = useRef(null);
  // 쓰던 글: 범위마다 이 Mac 에 남깁니다(채널·세션을 바꾸거나 창을 닫았다 열어도 그대로).
  const keyRef = useRef(draftKey);
  keyRef.current = draftKey;
  const setText = useCallback((next) => {
    setTextState((cur) => {
      const v = typeof next === 'function' ? next(cur) : next;
      writeDraft(keyRef.current, shellRef.current ? `!${v}` : v);
      return v;
    });
  }, []);
  const setShell = useCallback((on) => {
    shellRef.current = on;
    setShellModeState(on);
    setTextState((cur) => { writeDraft(keyRef.current, on ? `!${cur}` : cur); return cur; });
  }, []);
  useEffect(() => {
    const d = readDraft(draftKey) || takeSeed(draftKey);
    shellRef.current = d.startsWith('!');
    setShellModeState(shellRef.current);
    setTextState(shellRef.current ? d.slice(1) : d);
  }, [draftKey]);
  // 첨부(클립 버튼·붙여넣기·끌어다 놓기·칩)는 대화창 입력칸과 같은 부품을 씁니다. 여기서 붙인 파일은 이 Mac 에만 두고 방 서버로 보내지 않습니다.
  // 붙여 둔 파일은 범위마다 기억해 두었다가 돌아오면 다시 보입니다.
  // useAttach는 첨부 시작과 완료 시 같은 source인 경우에만 현재 입력칸에 파일을 넣는다.
  const source = api.files;
  // adopt: 붙이는 사이 다른 범위로 옮겼으면, 끝난 파일은 붙이기 시작한 범위의 목록에 넣어 둡니다(돌아오면 보임).
  const attach = useAttach(source, {
    initial: draftFiles.get(draftKey) || [],
    onChange: (files) => { if (files.length) draftFiles.set(keyRef.current, files); else draftFiles.delete(keyRef.current); },
    adopt: (f) => { const cur = draftFiles.get(draftKey) || []; if (!cur.some((x) => x.id === f.id)) draftFiles.set(draftKey, [...cur, f]); },
  });
  // 붙이는 중인 채널 파일 번호와 지금 붙어 있는 목록: 같은 파일을 잇달아 눌러도(내려받는 사이) 두 번 붙지 않게 봐요.
  const postedBusy = useRef(new Set());
  const attachedNow = useRef(attach.files);
  attachedNow.current = attach.files;
  // 딸려 온 파일(companion 이거나 ref.auto): 고른 글에 달려 있어 함께 붙이는 것. 이미 붙인 것은 건너뛰고 자리가 남는 만큼만 붙이며, 하나가 안 붙어도 나머지는 붙여요.
  // 직접 고른 파일은 예전처럼 하나라도 안 되면 모두 붙이지 않아요.
  async function attachPostedFiles(refs, { companion = false } = {}) {
    if (!channel?.roomId || !ready || keyRef.current !== draftKey) return false;
    const has = (ref) => postedBusy.current.has(ref.fileId) || attachedNow.current.some(f => f.posted?.fileId === ref.fileId);
    const auto = (ref) => companion || ref.auto === true;
    const chosen = refs.filter(ref => !auto(ref));
    if (chosen.some(has)) {
      onToast?.(t('chat.attachUi.alreadyPosted'));
      return false;
    }
    const free = Math.max(0, source.maxFiles - attachedNow.current.length - postedBusy.current.size);
    if (chosen.length > free) {
      onToast?.(t('main.app.filesAtOnce', { max: source.maxFiles }), null, 'error');
      return false;
    }
    const seen = new Set(chosen.map(ref => ref.fileId));
    const extra = refs.filter(ref => auto(ref) && !has(ref) && !seen.has(ref.fileId) && seen.add(ref.fileId));
    const left = Math.max(0, extra.length - (free - chosen.length));
    const list = [...chosen, ...extra.slice(0, free - chosen.length)];
    for (const ref of list) postedBusy.current.add(ref.fileId);
    const staged = [];
    const skipped = [];
    let why = '';
    try {
      if (list.length) await attach.upload(async () => {
        for (const ref of list) {
          try {
            staged.push(await window.room.aiFilePosted(channel.roomId, ref.messageId, ref.fileId));
          } catch (err) {
            if (!auto(ref)) throw err;
            why ||= err.message || t('chat.attachUi.postUnavailable');
            if (ref.name) skipped.push(ref.name);
          }
        }
        return staged;
      });
    } catch (err) {
      for (const f of staged.splice(0)) source.discard(f);
      onToast?.(err.message || t('chat.attachUi.postUnavailable'), null, 'error');
      return false;
    } finally {
      for (const ref of list) postedBusy.current.delete(ref.fileId);
    }
    if (why) onToast?.(skipped.length ? `${t('chat.attachUi.postSkipped', { names: skipped.join(', ') })} ${why}` : why, null, 'error');
    else if (left) onToast?.(t('main.app.filesAtOnce', { max: source.maxFiles }), null, 'error');
    return true;
  }
  const firstKey = useRef(draftKey);
  useEffect(() => { if (firstKey.current !== draftKey) { firstKey.current = draftKey; attach.restore(draftFiles.get(draftKey) || []); } }, [draftKey]);
  // 채널에서 고른 글: 입력칸 위의 "선택한 메시지 N개" 칩. 보내면 요청과 함께 내 AI 에게 데이터로 넘어갑니다. 채널마다 이 실행 동안만 기억합니다.
  const [quotes, setQuotesState] = useState(() => draftQuotes.get(draftKey) || []);
  const setQuotes = useCallback((next) => {
    const v = next || [];
    if (v.length) draftQuotes.set(keyRef.current, v); else draftQuotes.delete(keyRef.current);
    setQuotesState(v);
  }, []);
  useEffect(() => { setQuotesState(draftQuotes.get(draftKey) || []); }, [draftKey]);
  // 다른 화면(판정 카드의 "티켓 초안", 채널의 "내 AI에게 묻기")이 입력칸에 글이나 고른 글을 채워 줄 수 있습니다. 채우기만 하고 보내지 않습니다.
  // 쓰던 글이 있으면 그 아래에 붙이고, 고른 글은 새로 고른 것으로 바꿉니다.
  // 한 번 채운 요청은 다시 채우지 않습니다(창을 닫았다 열거나 채널을 오가도 보낸 글·칩이 되살아나지 않게). App 에도 다 썼다고 알립니다.
  useEffect(() => {
    const p = takePrefill(prefill, { roomId: channel?.roomId, ready });
    if (!p) return;
    onPrefillUsed?.(p.nonce);
    if (p.postedFile) {
      void attachPostedFiles([p.postedFile]);
      return;
    }
    if (p.decisionMessageId) {
      window.room.reviewWorkspaceDecision(p.roomId, p.decisionMessageId).catch(err => onToast?.(err.message, null, 'error'));
      return;
    }
    if (!p.text && !p.quotes?.length) return;
    if (p.quotes?.length) setQuotes(p.quotes);
    if (p.postedFiles?.length) void attachPostedFiles(p.postedFiles, { companion: true });
    if (p.text) setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${p.text}` : p.text));
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el || !focused) return;
      el.focus();
      if (p.text) { el.setSelectionRange(0, 0); el.scrollTop = 0; } else el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [prefill?.nonce, ready, channel?.roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  const streaming = !!live.streamId;
  // 답을 쓰는 동안 흘러 들어오는 글은 읽지 않고(실시간 영역이 아님), 단계가 바뀔 때만 숨은 알림 한 곳에서 짧게 알립니다.
  // 다른 대화로 바꾼 것은 단계가 바뀐 것이 아니라 알리지 않습니다.
  const [streamNote, setStreamNote] = useState('');
  const streamWas = useRef({ scopeKey, streaming });
  useEffect(() => {
    const was = streamWas.current;
    streamWas.current = { scopeKey, streaming };
    if (was.scopeKey !== scopeKey) setStreamNote('');
    else if (streaming && !was.streaming) setStreamNote(t('ai.chat.streamStart'));
    else if (!streaming && was.streaming) setStreamNote(t('ai.chat.streamEnd'));
  }, [scopeKey, streaming, t]);
  // 입력칸의 /명령·@파일 자동완성 목록(combobox): 목록과 후보의 id
  const slashListId = useId();
  const mentionListId = useId();
  // 줄 서 있는 내 요청: 앞의 일이 도는 동안이나 멈춘 뒤 [보내기]를 기다리는 동안만 보입니다(곧바로 시작하는 요청은 깜빡이지 않게).
  const enqueuePending = useRef(null);
  const promotePending = useRef(null);
  const queued = live.queue.filter((q) => ['chat', 'summary', 'shell'].includes(q.kind) && (q.held || working));
  const nextRequest = queued.find(q => !q.held);
  // 보일 말이 하나도 없음: 기록을 다 받았으면 빈 화면 안내(empty), 아직이면 300ms 뒤부터 글 모양 뼈대(빨리 오면 아무것도 안 보여요).
  const blank = entries.length === 0 && !streaming && !queued.length;
  useEffect(() => { onBlank?.(blank); }, [blank]); // eslint-disable-line react-hooks/exhaustive-deps
  // 새 작업 시작 화면: 작업 폴더 칩(startTop)만 입력칸 위 밖에 두고, 플랫폼·모델·승인 방식은 입력칸 안의 칩으로 골라요(2026-12-15 소유자 결정).
  const skelShown = useShownWhile(blank && !loaded, { min: 0 });
  // 기록을 처음 받는 동안: 뼈대와 함께 통합 검색창 아래 막대(lib/busyBar.js). 보이지 않는 탭(holdBar 거짓)이 미리 읽는 것은 막대에 올리지 않아요.
  useBusyHold(holdBar && blank && !loaded);
  useEffect(() => {
    if (!working || nextRequest || enqueuePending.current?.scopeKey !== scopeKey) enqueuePending.current = null;
  }, [working, nextRequest, scopeKey]);
  const approvalMap = useMemo(() => new Map(approvals.map((a) => [a.id, a])), [approvals]);
  // 기다리는 승인·질문·계획은 입력칸 위 승인 칸에 모읍니다(말풍선 안에는 그 자리의 한 줄만). 진행 말풍선에 칸이 없는 요청(orphan)도 같은 칸에서 답해요.
  const dock = useMemo(() => dockParts(approvals, live.parts), [approvals, live.parts]);
  const orphanApprovals = useMemo(() => dock.filter((d) => d.orphan).map((d) => d.part), [dock]);
  const [dockId, setDockId] = useState(null);
  // 지금 끼워 넣을 수 있는지(범위 상태 extra.steer, 메인이 실행부의 통로를 보고 정함): 'now' 지금 하는 일에 넣음 · 'plan' Codex 계획 카드에 고칠 점으로 · '' 끝난 뒤 보내요.
  // 안내 글·보내기 단추는 이 값을 보고 사실대로 말해요(일하는 중이면 늘 "지금 보내기"라고 하지 않게).
  const steerMode = working ? String(live.extra?.steer || '') : '';
  // 승인·질문 카드에 답을 기다리는 동안 끼워 넣은 말이 있으면 그때 떠 있던 요청 번호들: 그 카드 밑에 "답한 뒤 AI가 봐요" 한 줄(소유자 결정 2026-12-20, 덧붙이기)
  const [steerNote, setSteerNote] = useState(null);
  useEffect(() => { setSteerNote(null); }, [scopeKey]);
  const [dockFocusN, setDockFocusN] = useState(0);
  const dockAt = dockIndex(dock, dockId);
  const dockRef = useRef(null);
  const dockKey = dock.map((d) => d.id).join(',');
  const dockCtx = useMemo(() => ({ ids: new Set(dock.map((d) => d.id)), focus: (id) => { setDockId(id); setDockFocusN((n) => n + 1); } }), [dockKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dockFocusN) return;
    const card = dockRef.current?.querySelector('[data-request-id]');
    card?.focus({ preventScroll: true });
  }, [dockFocusN]);
  // 일하는 중 할 일 목록은 입력칸 위 한 줄로 올리고 진행 안에서는 숨깁니다(끝나면 줄이 사라지고 접힌 일 안에 들어가요).
  const todo = useMemo(() => (streaming ? todoStrip(live.parts) : null), [streaming, live.parts]);
  // 끼워 넣은 말마다 나눈 진행 조각(마지막 묶음이 지금 쓰는 중). 할 일 조각은 나눈 뒤에 걸러요(그 조각에 끼워 넣은 자리도 끝난 모양과 같은 곳에)
  const liveSegs = useMemo(() => liveSegments(live.parts, steered).map((s) => (todo ? { ...s, parts: s.parts.filter((p) => p.kind !== 'todo') } : s)), [todo, live.parts, steered]);

  // 스크롤: 맨 아래를 보고 있을 때만 새 내용을 따라 내려갑니다. 위로 올려 읽는 중이면 멈추고 "새 내용 ↓"를 보입니다.
  // 범위마다 자리를 기억해 두었다가 돌아오면 그 자리로(맨 아래에 있었으면 맨 아래로) 갑니다.
  // 위로 올렸는지는 사용자 입력(휠·터치·키·스크롤바 끌기) 직후의 스크롤로만 봅니다(lib/scrollFollow.js).
  // 내용이 늘거나 접히며 브라우저가 자리를 몇 px 옮긴 것은 위로 올린 것이 아니고, 늘어난 내용은 아래의 ResizeObserver 가 맨 아래를 지킵니다.
  const stick = useRef(true);
  const restoring = useRef(null);
  const follow = useScrollFollow(list, [scopeKey]);
  // 대화 칸 당기기·⌘R(onRefresh 를 준 곳만, 지금은 에이전트 작업): 부른 쪽이 상태·기록을 다시 읽고, 여기서는 모델·사용량을 다시 읽어요(AiMeter reload).
  // 실패하면 앱 맨 위 안내 띠(↻)로 알리고, 보이는 기록은 그대로예요.
  const [meterReload, setMeterReload] = useState(0);
  const pull = usePullRefresh(async () => { await onRefresh?.(); setMeterReload((n) => n + 1); }, { scrollRef: list, edge: 'bottom', disabled: !onRefresh });
  useLayoutEffect(() => {
    const mem = scrollMemo.get(scopeKey);
    stick.current = !mem || mem.stick;
    restoring.current = mem && !mem.stick ? mem.top : null;
    setNewBelow(false);
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
    follow.sync(el);
  }, [scopeKey]);
  // 지난 대화를 위에 더 읽어 붙일 때(홈): 보던 글이 밀려 내려가지 않게, 늘어난 높이만큼 자리를 옮깁니다. 그때는 "새 내용"을 띄우지 않습니다.
  const prepend = useRef(null); // 더 읽기를 시작할 때의 { height, top }
  const firstId = entries[0]?.id;
  useLayoutEffect(() => {
    const el = list.current;
    const was = prepend.current;
    if (!el || !was) return;
    if (el.scrollHeight === was.height) return; // 아직 붙지 않음
    el.scrollTop = was.top + (el.scrollHeight - was.height);
    follow.sync(el);
    prepend.current = { skip: true };
  }, [firstId]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadOlder = () => {
    const el = list.current;
    if (!older?.more || older.loading || !el) return;
    prepend.current = { height: el.scrollHeight, top: el.scrollTop };
    older.load();
  };
  useEffect(() => {
    const el = list.current;
    const body = inner.current;
    if (!el || !body || typeof ResizeObserver === 'undefined') return undefined;
    // "아래에 새 내용"은 내용이 실제로 늘었을 때만(S17): 입력칸·승인 칸이 커져 기록 칸만 줄어든 것은 새 내용이 아니에요.
    let lastHeight = el.scrollHeight;
    const ro = new ResizeObserver(() => {
      const grew = el.scrollHeight > lastHeight + 1;
      lastHeight = el.scrollHeight;
      if (prepend.current?.skip) { prepend.current = null; return; }
      if (restoring.current !== null) {
        if (el.scrollHeight - el.clientHeight >= restoring.current) { el.scrollTop = restoring.current; follow.sync(el); restoring.current = null; }
        return;
      }
      if (stick.current) { el.scrollTop = el.scrollHeight; follow.sync(el); }
      else if (!prepend.current && grew) setNewBelow(true);
    });
    ro.observe(body);
    ro.observe(el); // 목록 칸이 줄어도(입력칸·대기 줄이 커짐) 맨 아래를 지킵니다.
    return () => ro.disconnect();
  }, [scopeKey]);
  function onScroll() {
    const el = list.current;
    if (!el) return;
    const next = follow.judge(el, stick.current);
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (restoring.current === null) stick.current = next;
    if (bottom) setNewBelow(false);
    const isAway = awayFromBottom(el);
    if (isAway !== away) setAway(isAway); // 값이 바뀔 때만 다시 그려요(스크롤마다 그리지 않게)
    scrollMemo.set(scopeKey, { top: el.scrollTop, stick: stick.current });
    if (el.scrollTop < 120 && !stick.current) loadOlder(); // 맨 위 가까이 올리면 지난 대화를 더 읽습니다(홈)
  }
  // 승인을 기다리는 범위로 돌아오거나 위쪽 알림 줄의 [보기]를 누르면 승인 칸이 보이게 스크롤합니다(보던 자리가 위쪽이어도).
  const lastApprovalFocus = useRef(null);
  const pendingApproval = approvals.length > 0 || live.parts.some((p) => p.kind === 'approval' && p.state === 'pending');
  // 작업판(범위 상태 extra.tasks): 차례가 끝나도 도는 보조 에이전트·명령(설계 agent-visibility 3.3). 기록 속 보조 AI 줄도 이 상태를 봅니다(TaskBoardCtx).
  const board = useMemo(() => cleanBoard(live.extra?.tasks), [live.extra?.tasks]);
  // 입력칸 위 상태 줄의 목록 팝오버(대화 안 "‘X’ 끝남" 줄도 열어요) · 끝남 글은 내 마지막 말 뒤에 끝난 작업만(다음 요청을 보내면 사라져요)
  const [tasksOpen, setTasksOpen] = useState(false);
  const openTasks = useMemo(() => (board.length ? () => setTasksOpen(true) : null), [board.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastMeAt = useMemo(() => { for (let i = entries.length - 1; i >= 0; i--) if (entries[i].type === 'me' && !entries[i].compact) return Date.parse(entries[i].at || '') || 0; return 0; }, [entries]); // 대화 요약본은 내 요청이 아님
  const limitWait = live.extra?.wait && typeof live.extra.wait === 'object' ? live.extra.wait : null; // 한도 뒤 이어 가기 기다림(limitWait.mjs)
  // 차례가 돌지 않는데 작업판이 없으면(빈 판은 지워져 와요·앱을 다시 켬) 도는 작업이 없는 것: 기록 속 '돌고 있음' 줄이 영원히 남지 않게 빈 판으로 봐요.
  const idle = !live.streamId;
  const boardById = useMemo(() => (Array.isArray(live.extra?.tasks) ? new Map(board.map((x) => [x.id, x])) : idle ? new Map() : null), [board, live.extra?.tasks, idle]);
  // 도는 보조 에이전트 수: 작업판(Claude)이 있으면 그것, 없으면(Codex 협업 에이전트 등) 진행 조각의 도는 보조 AI 줄
  const runningAgents = board.some((x) => x.kind === 'agent') ? board.filter((x) => x.kind === 'agent' && LIVE_STATES.has(x.state)).length : live.parts.filter((p) => p.kind === 'tool' && p.group === 'agent' && p.status === 'running').length;
  const boardLastAt = Math.max(0, ...board.filter((x) => LIVE_STATES.has(x.state)).map((x) => Number(x.lastAt) || 0));
  // 상태 줄 꼬리: "보조 에이전트 2개", 3분 넘게 아무 소식이 없으면 "4분째 소식이 없어요 · 마지막 활동 4분 전"(승인 기다림·도는 명령은 빼고)
  const clockTail = (now, counted = false) => {
    const lastAt = Math.max(Number(live.heardAt) || 0, Number(live.startedAt) || 0, boardLastAt);
    const quiet = quietFor({ working: true, lastAt, now, waiting: pendingApproval || dock.length > 0, runningCommand: hasRunningCommand(live.parts) });
    const pieces = [runningAgents > 0 && !counted && t('ai.live.agents', { n: runningAgents }), quiet > 0 && t('ai.live.quiet', { t: span(quiet), ago: ago(lastAt, now) })].filter(Boolean);
    return pieces.length ? { pieces, quiet: quiet > 0 } : null;
  };
  // Codex 백그라운드 터미널(실험 API): 이 대화가 열려 있는 동안 한 번 읽으면 Mac 이 작업판으로 이어 받아 도는 동안 5초마다 다시 읽어요(orchestrator.terminalBoard).
  useEffect(() => { if (ai === 'codex' && api?.terminals) Promise.resolve(api.terminals()).catch(() => {}); }, [ai, api, working]); // eslint-disable-line react-hooks/exhaustive-deps
  const goTurn = (task) => {
    const hit = [...entries].reverse().find((e) => entryParts(e).some((p) => (task.toolUseId && p.id === task.toolUseId) || (p.task?.id && (p.task.id === task.id || p.task.id === task.taskId))));
    const row = hit && list.current?.querySelector(`[data-eid="${CSS.escape(hit.id)}"]`);
    if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1600); }
    else if (streaming) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  };
  // 보조 에이전트 상세 창의 [차례로 가기](홈은 창이 대화 밖에 있어 범위 이름으로 알려 와요)
  useAgentTurn(scopeKey, goTurn);
  useEffect(() => {
    if (!focused || !pendingApproval) return undefined;
    const raf = requestAnimationFrame(() => {
      const requested = approvalFocus?.scope === scopeKey && approvalFocus !== lastApprovalFocus.current;
      // 승인 칸에 올라간 요청이면 그 카드를 승인 칸에서 보여 주고 포커스를 줍니다(말풍선 안에는 한 줄만 있음).
      const hit = requested && dock.find((d) => !approvalFocus.id || String(d.id) === String(approvalFocus.id));
      if (hit) {
        lastApprovalFocus.current = approvalFocus;
        dockCtx.focus(hit.id);
        return;
      }
      const target = requested && approvalFocus.id && list.current?.querySelector(`[data-request-id="${approvalFocus.id}"]`);
      const card = target || list.current?.querySelector('.ai-approval.pending');
      if (!card) return;
      if (requested && (target || !approvalFocus.id)) {
        lastApprovalFocus.current = approvalFocus;
        card.focus({ preventScroll: true });
      }
      card.scrollIntoView({ block: 'nearest' });
      const el = list.current;
      // 승인 칸이 끝 가까이 있으면(쓰는 중인 말풍선의 마지막) 맨 아래로 붙여 계속 따라가게 합니다("새 내용" 단추가 승인 칸을 가리지 않게).
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) { el.scrollTop = el.scrollHeight; stick.current = true; setNewBelow(false); } else stick.current = false;
      follow.sync(el);
    });
    return () => cancelAnimationFrame(raf);
  }, [scopeKey, approvalFocus, pendingApproval, focused]); // eslint-disable-line react-hooks/exhaustive-deps
  function toBottom() {
    const el = list.current;
    stick.current = true;
    restoring.current = null;
    setNewBelow(false);
    if (el) { el.scrollTop = el.scrollHeight; follow.sync(el); }
    scrollMemo.set(scopeKey, { top: el?.scrollTop || 0, stick: true });
  }

  // 대화 안 찾기: 찾기 줄 열기·닫기, 자리 옮기기. 강조는 CSS Custom Highlight(ai-find·ai-find-now)로 글자 노드에 겁니다(그리기는 바꾸지 않음).
  function openFind() {
    if (!focused) return;
    setFind((cur) => cur || { query: '', cur: -1 });
    requestAnimationFrame(() => { findBox.current?.focus(); findBox.current?.select(); });
  }
  function closeFind() {
    setFind(null);
    setFoundCount(0);
    findRangesRef.current = [];
    if (highlightOwner === highlightOwnerRef.current) {
      try { CSS.highlights?.delete(highlightNames.all); CSS.highlights?.delete(highlightNames.current); } catch {}
    }
    if (focused) input.current?.focus();
  }
  function showFound(i) {
    const r = findRangesRef.current[i];
    try { CSS.highlights?.set(highlightNames.current, new Highlight(...(r ? [r] : []))); } catch {}
    const el = r?.startContainer?.parentElement;
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: 'center' });
    follow.sync(list.current);
  }
  function moveFind(dir) {
    setFind((cur) => { if (!cur) return cur; const next = stepIndex(cur.cur, findRangesRef.current.length, dir); requestAnimationFrame(() => showFound(next)); return { ...cur, cur: next }; });
  }
  useEffect(() => { if (find) closeFind(); }, [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 홈 목록에서 내용으로 찾은 세션을 열면: 찾는 말을 채우고 그 기록 줄(target)의 맞는 자리로 옮깁니다. 아직 읽지 않은 앞부분이면 지난 대화를 더 읽습니다.
  const jumpTries = useRef(0);
  useEffect(() => {
    if (!jump?.query) return;
    jumpTries.current = 0;
    setFind({ query: jump.query, cur: -1, fresh: true, target: jump.entryId || '' });
  }, [jump?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // 찾는 말·기록·진행이 바뀌면 다시 찾습니다(찾는 말이 든 접힌 칸은 FindQuery 로 펼쳐진 뒤의 글자에서).
  const findQuery = find?.query || '';
  // 긴 기록은 보이는 줄만 그립니다(components/VirtualRows.jsx): 찾는 말이 든 줄과 찾기로 가려는 줄은 화면 밖이어도 그려서, 찾기가 접힌 칸·먼 줄까지 그대로 맞습니다.
  // 쓰는 중인 답이 기록으로 넘어갈 때 읽던 자리(components/LiveRows.jsx 가 떨어질 때 넣음): 기록에서 같은 글을 찾아 그 글이 같은 높이에 오게 스크롤을 맞춰요.
  const handoff = useRef(null);
  const handoffScope = useRef(scopeKey);
  const virtualScroll = useMemo(() => ({ list, stick, sync: follow.sync, handoff }), [follow.sync]);
  useLayoutEffect(() => {
    if (handoffScope.current !== scopeKey) { handoffScope.current = scopeKey; handoff.current = null; return; } // 다른 대화로 옮김: 넘길 자리 없음
    const h = handoff.current;
    const el = list.current;
    if (!h || streaming || !el || !inner.current) return;
    if (stick.current || performance.now() - h.at > 2000) { handoff.current = null; return; }
    const lt = el.getBoundingClientRect().top;
    const tops = [];
    for (const reply of [...inner.current.querySelectorAll('.ai-reply:not(.live)')].slice(-2)) {
      const w = document.createTreeWalker(reply, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        if (!t.data.includes(h.text)) continue;
        const range = document.createRange();
        range.selectNodeContents(t);
        tops.push(range.getBoundingClientRect().top - lt);
      }
    }
    const d = anchorDelta(tops, h.top);
    if (d === null) return; // 기록이 아직 안 그려졌으면 다음 그릴 때(2초까지)
    handoff.current = null;
    if (Math.abs(d) >= 1) { el.scrollTop += d; follow.sync(el); }
  }, [streaming, entries, scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const findTarget = find?.target || '';
  const keepRows = useMemo(() => {
    if (rows.length <= VIRTUAL_MIN) return null;
    const ids = matchIds(rows, findQuery);
    if (findTarget) ids.add(findTarget);
    return ids;
  }, [rows, findQuery, findTarget]);
  // 쓰는 중인 답의 드러내기는 진행이 멈춘 뒤에도 잠깐(최대 약 300ms) 글을 더 드러내요. 찾기가 열려 있으면 드러내기가 끝날 때 다시 훑어 마지막 단어까지 찾아요.
  const [revealDone, bumpRevealDone] = useReducer((n) => n + 1, 0);
  useEffect(() => (focused && find ? onRevealSettled(bumpRevealDone) : undefined), [focused, !!find]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focused || !find) return undefined;
    const raf = requestAnimationFrame(() => {
      const ranges = findRanges(inner.current, findQuery);
      findRangesRef.current = ranges;
      setFoundCount(ranges.length);
      try { CSS.highlights?.set(highlightNames.all, new Highlight(...ranges)); } catch {}
      setFind((cur) => {
        if (!cur) return cur;
        if (cur.target) {
          const box = inner.current?.querySelector(`[data-eid="${CSS.escape(cur.target)}"]`);
          const hit = box ? ranges.findIndex((r) => box.contains(r.startContainer)) : -1;
          if (hit < 0 && !box && older?.more && jumpTries.current < 30) { jumpTries.current += 1; requestAnimationFrame(loadOlder); return cur; }
          if (hit >= 0) { requestAnimationFrame(() => showFound(hit)); return { query: cur.query, cur: hit }; }
          if (box) { requestAnimationFrame(() => { box.firstElementChild?.scrollIntoView({ block: 'center' }); stick.current = false; }); }
          return { query: cur.query, cur: -1, fresh: !box };
        }
        const at = !ranges.length ? -1 : cur.cur < 0 || cur.cur >= ranges.length ? (ranges.length ? ranges.length - 1 : -1) : cur.cur;
        if (at !== cur.cur || cur.fresh) requestAnimationFrame(() => showFound(at));
        else try { CSS.highlights?.set(highlightNames.current, new Highlight(...(ranges[at] ? [ranges[at]] : []))); } catch {}
        return at === cur.cur && !cur.fresh ? cur : { ...cur, cur: at, fresh: false };
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [findQuery, entries, live.parts, !!find, focused, highlightNames, revealDone]); // eslint-disable-line react-hooks/exhaustive-deps

  // "/" 목록: (채널이면 맨 위 ohabout 단축어) 이어서 지금 AI 의 명령·스킬·MCP. 목록은 "/" 를 처음 칠 때 읽고, 못 읽으면 ohabout 것만 보여 줍니다.
  const firstAi = useRef(ai);
  useEffect(() => { if (firstAi.current !== ai) { firstAi.current = ai; forceNext.current = true; } }, [ai]);
  useEffect(() => { setAiItems(null); itemsKey.current = ''; setSlash(null); setAskBox(null); setMention(null); setPanel(null); setHistSearch(null); histNav.current = { at: -1, draft: '' }; }, [scopeKey, ai]);
  function loadItems() {
    const k = `${scopeKey}:${ai}`;
    // ACP 는 에이전트가 알린 명령(available_commands_update)을 메인이 돌려줘요(메모리에서 바로). 세션이 열리면 늘어나므로 "/" 를 칠 때마다 다시 읽어요.
    if (!ai || (!acp && itemsKey.current === k)) return;
    itemsKey.current = k;
    const force = forceNext.current;
    forceNext.current = false;
    api.commands(ai, force).then((items) => itemsKey.current === k && setAiItems(Array.isArray(items) ? items : [])).catch(() => itemsKey.current === k && setAiItems([]));
  }
  const ohabout = channel?.commands;
  // 앱이 직접 처리하는 명령(/clear·/model·/status 등, 그 플랫폼에 있는 것만). 부른 쪽이 할 수 없는 것(세션 고르기·갈래)은 빼고 보입니다.
  // ACP 대화는 화면이 처리하는 것(새 대화·다른 대화 이어 가기·내보내기)만 둡니다(이름은 Claude Code 와 같게 /clear·/resume·/export).
  const appItems = useMemo(() => (acp ? appSlashItems('claude', { home: !!api.home }).filter((i) => ['new', 'resume', 'export', 'model', 'mode'].includes(i.act)) : appSlashItems(ai, { home: !!api.home }))
    .filter((i) => (i.act === 'new' ? !!actions?.newSession : i.act === 'resume' ? !!actions?.resume : i.act === 'fork' ? !!actions?.fork : true)), [ai, acp, api.home, actions]);
  const allItems = useMemo(() => mergeSlashItems(ohabout || [], [...appItems, ...(aiItems || [])]), [aiItems, ohabout, appItems]);
  const shown = slash && ready ? filterSlashItems(allItems, slash.query) : [];
  const composerTok = shellMode ? null : composerToken(text, allItems);
  const slashOpen = !!slash && ready && (shown.length > 0 || aiItems === null);
  const mentionShown = mention && ready && !slashOpen ? mentionItems || [] : [];
  const mentionOpen = !!mention && ready && !slashOpen;

  function refreshSlash(el) {
    if (shellRef.current) { setSlash(null); setMention(null); return; } // 셸 모드에서는 "/"·"@" 목록을 열지 않음
    if (!el.value.startsWith('/')) slashOff.current = false;
    const next = slashOff.current ? null : slashAt(el.value, el.selectionStart);
    if (next) loadItems();
    setSlash(next);
    setPick(0);
    refreshMention(el, !!next);
  }
  // @파일·@폴더 멘션: 커서 바로 앞이 "@글자" 이면 그 대화의 폴더에서 찾습니다(메인 프로세스의 색인, 서버로 보내지 않음).
  function refreshMention(el, slashing = false) {
    const at = !slashing && api.mentions ? mentionAt(el.value, el.selectionStart) : null;
    if (!at || mentionOff.current === `${at.start}`) { if (!at) mentionOff.current = ''; setMention(null); return; }
    setMention({ ...at, caret: el.selectionStart });
    setPick(0);
    const mine = ++mentionSeq.current;
    api.mentions(at.query).then((r) => mine === mentionSeq.current && setMentionItems(Array.isArray(r?.items) ? r.items : [])).catch(() => mine === mentionSeq.current && setMentionItems([]));
  }
  function chooseMention(item) {
    if (!mention) return;
    const r = insertMention(text, mention, mention.caret, item.path);
    setMention(null);
    setText(r.value);
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(r.caret, r.caret); } });
  }
  function focusEnd(value) {
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(value.length, value.length); } });
  }
  // 고르기: ohabout 단축어는 질문 상자를 열고, 명령·스킬은 "/이름 " 을 채워 인자를 이어 치게 하고, MCP 서버는 "그 서버의 도구를 써서 " 를 채웁니다.
  function choose(item, rest = stripSlash(text)) {
    setSlash(null);
    if (item.kind === 'ohabout') {
      setText('');
      setAskBox({ text: rest, decision: item.id === 'decide' });
      return;
    }
    // 앱 명령: Codex 로 보내며 인자를 받는 것은 이어 치게 채우고(/review 는 대상 고르기 칸), 그 밖은 바로 합니다.
    if (item.kind === 'app' && !(item.hint && item.op && !item.menu && !rest.trim())) {
      setText('');
      runApp(item, rest);
      return;
    }
    const value = item.kind === 'server' ? mcpFillText(item.name) + rest : `/${item.name} ${rest}`;
    setText(value);
    focusEnd(value);
  }
  // 앱 명령 실행. op(Codex 의 압축·검토·AGENTS.md 만들기)는 요청으로 보내고, 나머지는 화면에서 바로 합니다.
  async function runApp(item, rest = '') {
    if (item.menu === 'review' && !rest.trim()) return setPanel('review');
    // /goal(Codex): 글이 없으면 지금 목표를 알리고, clear 면 지우고, 그 밖은 목표를 정하는 요청으로 보냄(Codex 가 바로 일을 시작)
    if (item.op === 'goal') {
      const arg = rest.trim();
      if (!arg) { onToast(live.extra?.goal?.objective ? t('ai.chat.goalNow', { goal: live.extra.goal.objective }) : t('ai.chat.goalNone')); return; }
      if (/^(clear|지우기)$/i.test(arg)) return void clearGoal(); // hangul-ok: Korean alias of the /goal clear argument
    }
    if (item.op) {
      try {
        stick.current = true;
        await chatWithSavedOptions(`/${item.name}${rest.trim() ? ` ${rest.trim()}` : ''}`, [], { op: item.op });
      } catch (e) {
        if (e.code !== 'cancelled') onToast(e.message, null, 'error');
      }
      return;
    }
    if (item.act === 'model' || item.act === 'mode') return meter(item.act);
    // /effort 값(없으면 모델 메뉴) · /fast [on|off] · /plan: 모델 줄과 승인 방식을 바꿉니다(Claude Code 의 같은 명령처럼).
    if (item.act === 'effort') return meter('effort', rest.trim().toLowerCase());
    if (item.act === 'fast') return meter('fast', /^(on|off)$/i.test(rest.trim()) ? rest.trim().toLowerCase() : undefined);
    if (item.act === 'plan') return meter('setMode', 'plan');
    if (item.act === 'export') {
      try {
        if (await api.exportChat?.(ai)) onToast(t('ai.chat.exported'));
      } catch (e) {
        onToast(e.message, null, 'error');
      }
      return;
    }
    if (item.act === 'side') { setSideAsk({ first: rest, n: Date.now() }); setPanel('side'); return; }
    // /tasks(Claude)·/ps(Codex): 세션 정보 칸을 열고 백그라운드 작업 구획으로(#4). /stop(Codex): 백그라운드 터미널을 모두 멈춤.
    // 채널의 내 AI 에는 세션 정보 칸이 없어 입력칸 위의 작은 칸으로 보입니다.
    if (item.act === 'tasks') return void (channel ? setPanel('tasks') : focusInfoSection('tasks', scopeKey));
    if (item.act === 'stopTasks') {
      try {
        const r = await api.stopTerminals?.();
        onToast(t(r?.ok ? 'ai.chat.termsStopped' : 'ai.chat.noTerms'));
      } catch (e) {
        onToast(e.message, null, 'error');
      }
      return;
    }
    if (item.act === 'new') return actions?.newSession?.();
    if (item.act === 'resume') return actions?.resume?.();
    if (item.act === 'fork') return actions?.fork?.();
    setPanel(item.act);
  }

  // /review 대상을 골랐으면 그 대상으로 검토를 보냅니다(Codex review/start 의 target).
  async function reviewNow(req) {
    if (!req) return;
    setPanel(null);
    try {
      stick.current = true;
      await chatWithSavedOptions(req.body, [], { op: 'review', target: req.target });
    } catch (e) {
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    }
  }
  // 모델 줄에 값 바꾸기·메뉴 열기를 부탁합니다(단축키·"/effort"·"/fast"·"/plan").
  const meter = (what, value) => setMeterReq((cur) => ({ what, value, n: (cur?.n || 0) + 1 }));
  // 입력 기록(↑·↓·⌃R): 이 대화의 지난 내 요청(채널은 이 Mac 의 내 AI 기록, 홈은 그 세션의 지난 대화와 이번 실행의 줄)
  const prompts = useMemo(() => myPrompts(entries), [entries]);
  const found = useMemo(() => (histSearch ? searchPrompts(prompts, histSearch.query) : []), [histSearch, prompts]);
  function recall(value) {
    setText(value);
    focusEnd(value);
  }
  function pickFound(hit) {
    setHistSearch(null);
    histNav.current = { at: -1, draft: '' };
    recall(hit);
  }
  /**
   * 대화 창·입력칸의 단축키(Claude Code 와 같은 키, lib/aiKeys.js). Esc 는 열린 메뉴·팝업이 있으면 그것이 먼저 닫히고(Esc 층),
   * 없으면 "/status" 같은 칸을 닫고, 그것도 없으면 지금 하는 일을 멈춥니다. 다른 단축키는 입력칸에서만(inInput) 받습니다.
   */
  function chatKeys(e, inInput) {
    if (!focused) return false;
    if (e.nativeEvent?.isComposing) return false;
    if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.code === 'KeyF') { e.preventDefault(); e.stopPropagation(); openFind(); return true; }
    if (e.key === 'Escape' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !escOpen()) {
      if (panel) { e.stopPropagation(); setPanel(null); input.current?.focus(); return true; }
      if (working) { e.preventDefault(); e.stopPropagation(); api.stop().catch(() => {}); return true; }
      return false;
    }
    const k = aiShortcut({ key: e.key, code: e.code, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey });
    // ⌃O: 보기 방식 돌리기. 기록에서도 입력칸에서도, 보낼 수 없는 대화에서도 받습니다(macOS 입력칸에 줄이 들어가지 않게 막음).
    if (k === 'view') { e.preventDefault(); e.stopPropagation(); changeAiView(nextView(view), onToast); return true; }
    if (!inInput || !ready || composer) return false;
    if (!k) return false;
    // ⌃B: 지금 앞에서 도는 명령·보조 AI 를 뒤로 보내고 대화를 이어 갑니다(Claude Code 의 Ctrl+B). 일하지 않을 때는 입력칸의 원래 키(커서 한 칸 뒤로)로 둡니다.
    if (k === 'background') {
      if (!working || ai !== 'claude' || !api.background) return false;
      e.preventDefault();
      api.background().then((r) => onToast(r?.ok ? t(channel ? 'ai.chat.backgroundedChannel' : 'ai.chat.backgrounded') : t('ai.chat.noBackground'))).catch((err) => onToast(err.message, null, 'error'));
      return true;
    }
    e.preventDefault();
    if (k === 'search') setHistSearch((cur) => (cur ? { ...cur, pick: cur.pick + 1 } : { query: '', pick: 0 }));
    else meter(k === 'mode' ? 'cycleMode' : k);
    return true;
  }
  // ↑: 입력칸이 비었거나 커서가 첫 줄이면 지난 요청을 차례로 불러옵니다. ↓: 부른 동안 커서가 마지막 줄이면 새 쪽으로(끝까지 가면 쓰던 글로).
  // ↑·↓ 입력 기록: 커서가 맨 위(↑)·맨 아래(↓) 화면 줄에 있을 때만 부릅니다. 여러 줄(접힌 줄 포함)이면 그 안에서는 커서만 옮깁니다(lib/inputHistory.js).
  function historyKeys(e) {
    const dir = historyDir({ key: e.key, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, isComposing: e.nativeEvent.isComposing, keyCode: e.nativeEvent.keyCode },
      { menuOpen: slashOpen || mentionOpen || !!histSearch });
    if (!dir || (dir === 'newer' && histNav.current.at < 0) || !caretAtEdge(e.currentTarget, dir)) return false;
    const r = historyMove(histNav.current, dir, prompts, text);
    if (!r) return false;
    e.preventDefault();
    histNav.current = r.nav;
    recall(r.text);
    return true;
  }

  // 보내기: 답을 받는 중에도 보낼 수 있고, 그때는 줄을 서서 앞의 답이 끝나면 보냅니다(대기 줄로 보임).
  // 맨 앞의 "/이름" 이 지금 AI 의 명령·스킬이면 명령으로 보냅니다. 이름은 메인 프로세스가 그 AI 의 목록에서 다시 확인합니다.
  // ACP 에이전트의 명령은 "/이름 인자" 글 그대로 보내요(ACP 표준: 명령은 프롬프트 글로 보내고 에이전트가 실행).
  const isCommand = (body) => { if (acp) return false; const typed = parseSlashInput(body); return !!(typed && findRunnable(allItems, typed.name)); };
  async function chatWithSavedOptions(...args) {
    if (optionsSavingRef.current) throw new Error(t('ai.chat.optionsSavingRetry'));
    return api.chat(...args);
  }

  async function submit(body, fileIds = [], picked = []) {
    const command = isCommand(body) ? { command: true, ai } : undefined;
    stick.current = true;
    // 고른 글은 따로 넘깁니다(메인 프로세스가 모양·상한을 확인하고 데이터 블록으로 감쌈).
    await chatWithSavedOptions(body, fileIds, picked.length ? { ...(command || {}), quotes: picked } : command);
  }
  const canSend = (!!text.trim() || (!shellMode && (attach.files.length > 0 || quotes.length > 0))) && ready && !attach.uploading && !optionsSaving;
  // 일하는 중 빈 입력칸: 보내기 자리에 중지(글·첨부·인용이 하나라도 있으면 보내기)
  const stopNow = working && !text.trim() && !attach.files.length && !attach.uploading && !quotes.length;
  const [stopping, setStopping] = useState(false);
  const stopWork = () => { setStopping(true); api.stop().catch(() => {}).finally(() => setStopping(false)); };
  // 다음 요청 제안(#18): 일하지 않고 입력칸이 비어 있을 때만 보입니다(새 요청을 보내면 메인이 지움).
  const suggestion = ready && !working && !text && !shellMode && !composer ? String(live.extra?.suggestion || '') : '';
  // Codex 목표(#11): 대화를 열 때와 일이 끝났을 때 읽어 목표 줄을 맞춥니다(실험 API, 못 읽으면 줄이 없음).
  useEffect(() => {
    if (ai !== 'codex' || !api?.goal || working) return;
    Promise.resolve(api.goal('get')).catch(() => {});
  }, [api?.key, ai, working]); // eslint-disable-line react-hooks/exhaustive-deps
  // 셸 모드에서 보내기: 명령만 보냅니다(붙인 파일·선택한 메시지는 다음 요청에 그대로 둠). 일하는 중이면 끝난 뒤 실행해요(대기 줄).
  async function runShellNow() {
    const command = text.trim();
    if (!command || !api.shell) return;
    histNav.current = { at: -1, draft: '' };
    setShell(false);
    setText('');
    try {
      stick.current = true;
      await api.shell(command);
    } catch (e) {
      setShell(true);
      setText((cur) => restoreUnsent(command, cur));
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    }
  }
  // 전송 버튼은 현재 대화에 이어 보내고, 작업 중에 누른 Enter는 다음 요청으로 줄을 세웁니다.
  // 이어 넣을 수 없으면(남의 질문 조사·기획·요약이 도는 중, 실행부가 받지 못함, 파일·고른 글·명령을 붙임) 줄을 세우고 짧게 알립니다.
  async function send(how = 'now') {
    const body = toWire(text).trim(); // 입력칸의 글머리표 "• " 는 AI 에 마크다운 "- " 로 보냅니다(lib/listInput.js).
    if (!canSend) return;
    if (shellRef.current) return void runShellNow();
    // "/이름" 을 다 쳐서 보낸 앱 명령은 보내지 않고 바로 합니다(첨부·선택한 메시지가 없을 때).
    const typed = !attach.files.length && !quotes.length ? parseSlashInput(body) : null;
    const app = typed ? findAppCommand(appItems, typed.name) : null;
    if (app) { setText(''); setSlash(null); runApp(app, typed.args); return; }
    const files = attach.files;
    const picked = quotes;
    histNav.current = { at: -1, draft: '' };
    const sentKey = keyRef.current; // 보낸 채널의 초안 자리(실패하면 이 자리로 되돌림)
    setText('');
    setSlash(null);
    attach.reset();
    setQuotes([]);
    let request;
    try {
      // 지금 하는 일이 받지 못하면(steerMode 없음: ACP·검토·압축 등) 단추가 이미 "끝나면 보내기"라 묻지 않고 알림 없이 대기열로 보내요.
      if (how === 'now' && working && steerMode) {
        const r = !files.length && !picked.length && body && !isCommand(body) ? await api.steer(body) : { ok: false, reason: 'busy' };
        if (r?.ok) { stick.current = true; noteSteered(); return; }
        if (r?.reason !== 'idle') onToast(steerFallback());
      }
      request = submit(body, files.map((f) => f.id), picked);
      if (working && how === 'later') enqueuePending.current = {scopeKey, request};
      await request;
    } catch (e) {
      if (enqueuePending.current?.request === request) enqueuePending.current = null;
      if (keyRef.current === sentKey) {
        setText((cur) => restoreUnsent(body, cur)); // 그 사이 새로 친 글이 있으면 덮지 않고 아래에 둡니다.
        if (files.length) attach.add(files);
        if (picked.length) setQuotes(mergeAiLog(picked, draftQuotes.get(sentKey)));
      } else {
        // 그 사이 다른 채널로 옮겼으면 지금 입력칸이 아니라 보낸 채널의 초안으로 되돌립니다(다른 채널로 새지 않게).
        writeDraft(sentKey, restoreUnsent(body, readDraft(sentKey)));
        if (files.length) draftFiles.set(sentKey, mergeAiLog(files, draftFiles.get(sentKey)));
        if (picked.length) draftQuotes.set(sentKey, mergeAiLog(picked, draftQuotes.get(sentKey)));
      }
      if (e.code !== 'cancelled') onToast(e.message, null, 'error'); // 확인 창에서 거절했으면 글만 되살립니다
    }
  }
  // 마지막 내 말을 입력칸으로 가져와 고쳐 보내기, 마지막 답을 같은 말로 다시 받기
  const flags = useMemo(() => entryFlags(rows, { working: working || streaming }), [rows, working, streaming]);
  const lastMeEntry = flags.lastMe >= 0 ? rows[flags.lastMe] : null;
  // 첨부한 파일은 다시 붙이지 않습니다(이 Mac 의 원본이 바뀌었을 수 있음). 빠진다는 것을 알려, 파일 없이 보낸 줄 모르고 넘어가지 않게 합니다.
  const filesNote = (e) => (e?.files?.length ? t('ai.chat.filesNote', { n: e.files.length }) : '');
  const editMine = useCallback((e) => {
    setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${e.text}` : e.text));
    if (e.quotes?.length) setQuotes(e.quotes); // 고른 글도 칩으로 되살립니다.
    const note = filesNote(e);
    if (note) onToast(note);
    focusEnd(e.text);
  }, [setText, setQuotes, onToast]);
  // 대화 되감기: 답 줄에 그 말의 자리가 적혀 있는 내 말만(지금 세션의 것인지는 메인 프로세스가 다시 확인)
  const rewinds = useMemo(() => rewindable(entries), [entries]);
  const askRewind = useCallback((e) => setRewindAsk({ e, ...rewindFileSelection(entries, e.id) }), [entries]);
  async function doRewind(files) {
    const { e } = rewindAsk;
    setRewinding(true);
    try {
      const r = await api.rewind(e.id, files === true);
      setRewindAsk(null);
      // 입력칸에 쓰던 글이 있으면 [수정해서 보내기]처럼 그 뒤에 이어 붙입니다(쓰던 글을 지우지도, 되감은 말을 버리지도 않게).
      const back = r.text || '';
      setText((cur) => (cur.trim() && back ? `${cur.trimEnd()}\n\n${back}` : cur.trim() ? cur : back));
      if (r.quotes?.length) setQuotes(r.quotes);
      focusEnd(text.trim() ? `${text}\n\n${back}` : back); // 이어 붙인 끝에 커서(길이가 넘치면 끝에 놓임)
      onToast(r.failed ? t('ai.chat.rewoundSome', { n: r.files, failed: r.failed }) : r.files ? t('ai.chat.undoDone', { n: r.files }) : t('ai.chat.editResend'), null, r.failed ? 'error' : undefined);
    } catch (err) {
      if (files && ['undo_conflict', 'undo_missing'].includes(err.code)) {
        setRewindAsk({ e, files: 0, conflict: err.message });
      } else {
        setRewindAsk(null);
        onToast(err.message, null, 'error');
      }
    } finally {
      setRewinding(false);
    }
  }
  const retryRef = useRef(null);
  retryRef.current = lastMeEntry?.text || lastMeEntry?.quotes?.length ? () => {
    const note = filesNote(lastMeEntry);
    if (note) onToast(note);
    return submit(lastMeEntry.text || '', [], lastMeEntry.quotes || []).catch((err) => { if (err.code !== 'cancelled') onToast(err.message, null, 'error'); });
  } : null;
  const retry = useCallback(() => retryRef.current?.(), []);
  const flowOpenRef = useRef(channel?.onFlowOpen);
  flowOpenRef.current = channel?.onFlowOpen;
  const flowOpen = useCallback((section) => flowOpenRef.current?.(section), []);
  // 끼워 넣은 뒤: 승인·질문 카드가 떠 있었으면(계획 카드에 고칠 점으로 보낸 것은 카드가 닫혀 빼요) 그 카드 밑에 한 줄을 둡니다.
  function noteSteered() {
    if (steerMode !== 'now' || !dock.length) return;
    setSteerNote(new Set(dock.map((d) => d.id)));
  }
  async function steerNextRequest() {
    if (promotePending.current === scopeKey) return;
    promotePending.current = scopeKey;
    try {
      let item = nextRequest;
      if (!item && enqueuePending.current?.scopeKey === scopeKey) {
        // Enter 직후 큐 변경 이벤트가 그려지기 전이라도 같은 대화의 등록이 끝난 뒤 번호를 확인합니다.
        const editor = input.current;
        try { await enqueuePending.current.request; } catch { return; }
        if (!editor || input.current !== editor || document.activeElement !== editor) return;
        item = (await api.live())?.queue?.find(q => !q.held && ['chat', 'summary', 'shell'].includes(q.kind));
      }
      if (!item) return;
      if (!steerFits(item, live.extra) || !steerMode) { // 끼워 넣을 수 없는 요청(첨부 등)이거나 지금 하는 일이 받지 못하면(ACP·검토·압축 등) 끝난 뒤 보내요
        onToast(t('ai.chat.sendAfter'));
        return;
      }
      const result = await api.queue(item.id, 'steer');
      if (result?.ok) { stick.current = true; noteSteered(); }
      else if (result?.reason === 'busy') onToast(t('ai.chat.queuedBusy'));
    } catch (err) {
      onToast(err.message, null, 'error');
    } finally {
      if (promotePending.current === scopeKey) promotePending.current = null;
    }
  }
  async function queueAction(q, action) {
    try {
      const r = await api.queue(q.id, action);
      // 취소한 글은 입력칸이 비어 있으면 다시 넣어 둡니다(고쳐서 다시 보낼 수 있게).
      if (action === 'cancel' && r?.text && q.kind === 'shell' && !text.trim()) { setShell(true); setText(r.text.replace(/^!/, '')); }
      else if (action === 'cancel' && r?.text) setText((cur) => (cur.trim() ? cur : r.text));
      if (action === 'cancel' && r?.quotes?.length && !quotes.length) setQuotes(r.quotes); // 고른 글도 칩으로 되살림
      if (action === 'cancel' && (r?.files?.length || q.files?.length)) onToast(t('ai.chat.cancelFiles', { n: (r?.files || q.files).length }));
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  }
  const steerQueuedHint = steerFits(nextRequest, live.extra) && !shellMode && !attach.files.length && !attach.uploading && !attach.failures.length && !quotes.length;
  const queueHint = !steerMode ? t('ai.chat.busyAfter')
    : steerQueuedHint ? t(steerMode === 'plan' ? 'ai.chat.sendFirstQueuedPlan' : 'ai.chat.sendFirstQueued')
      : steerMode === 'plan' ? t('ai.chat.planFeedbackHint') : busyPlaceholder();
  const shownNote = steerNote && dock[dockAt] && steerNote.has(dock[dockAt].id) ? t('ai.chat.steerAfterAnswer') : '';
  const AskBox = channel?.ShareBox;

  // 목표 줄(#11, Codex /goal): 대화 위에 한 줄. [바꾸기]는 "/goal 목표"를 입력칸에 채우고, [지우기]는 thread/goal/clear.
  const goal = ai === 'codex' ? live.extra?.goal || null : null;
  async function clearGoal() {
    try { await api.goal?.('clear'); onToast(t('ai.chat.goalCleared')); } catch (e) { onToast(e.message, null, 'error'); }
  }

  // 지금 차례의 글(입력칸 위 상태 줄 하나의 앞부분, 설계 agent-activity P2). 앞의 O 고리는 상태 줄이 그려요(반짝 글씨는 쓰지 않음).
  // 진행 칸이 아직 비었으면(답의 첫 조각 전) "준비하는 중 · 8초", 생기면 "명령 2개를 실행하는 중 · 1분 03초"(1초마다 이 글만 다시 그림)와 꼬리(보조 에이전트 수·소식 없음). 시작 시각을 모르면 시간 없이 글만 둬요. 승인을 기다리는 동안은 시계 없는 정지 글이고,
  // 승인 칸에 카드가 있으면 그 카드와 기록 한 줄이 곧 표시라 글을 두지 않아요(같은 기다림을 세 번 보이지 않게, 최종 검토 M1).
  // 예전에는 이 줄이 기록 맨 끝(live-line)에 있었고, 작업판은 입력칸 위에 따로 있었어요. 중지는 입력칸의 보내기 자리 하나(입력칸이 없는 대화만 이 줄에).
  const liveNow = activity ? liveLine(activity, streaming && !live.parts.length && !orphanApprovals.length) : null;
  const liveWaiting = !!liveNow && !liveNow.first && (WAITING.test(liveNow.text) || pendingApproval);
  const liveText = liveNow ? (() => {
    if (liveWaiting) return dock.length ? null : <span className="live-wait-text"><Icon.Clock size={13} className="live-wait" />{WAITING.test(liveNow.text) ? liveNow.text : t('ai.parts.awaiting')}</span>;
    const since = streaming && live.startedAt ? live.startedAt : 0;
    const tip = (liveNow.first && activity.progress) || '';
    if (!since) return <span title={tip || undefined}>{liveNow.text}</span>;
    // 내 요청의 차례는 지금 하는 일, 질문 조사·요약처럼 종류가 있는 일은 그 일의 글을 앞에 둡니다(activity.why).
    return <LiveClock key={live.streamId} since={since} label={liveNow.first || activity.why ? liveNow.text : ''} tip={tip} parts={live.parts} agents={runningAgents} progress={activity.progress} tail={clockTail} />;
  })() : null;
  const statusStop = composer && activity ? <Tip text={t('ai.chat.stopTip')} kbd={AI_SHORTCUT.stop}>{(id) => <BusyButton className="btn sm" aria-describedby={id} onClick={() => api.stop().catch(() => {})}><Icon.Stop size={11} />{t('ai.chat.stop')}</BusyButton>}</Tip> : null;
  return (
    <>
      {goal?.objective && (
        <div className="ai-goal" role="status">
          <Icon.Pin size={13} /><span className="ai-goal-label">{t('ai.chat.goal')}</span>
          <span className="ai-goal-text" title={goal.objective}>{goal.objective}</span>
          {GOAL_STATE[goal.status] && <span className="ai-goal-state">{GOAL_STATE[goal.status]}</span>}
          <button type="button" className="link-btn" disabled={!ready} onClick={() => { const v = `/goal ${goal.objective}`; setText(v); focusEnd(v); }}>{t('flow.startDialog.change')}</button>
          <BusyButton className="link-btn" disabled={!ready || working} onClick={clearGoal}>{t('ai.chat.clear')}</BusyButton>
        </div>
      )}
      <div className="ai-log-wrap">
        {find && (
          <div className="ai-find-bar" role="search">
            <Icon.Search size={14} />
            <input ref={findBox} className="ai-find-input" value={find.query} placeholder={t('ai.chat.find')} aria-label={t('ai.chat.find')}
              onChange={(e) => setFind({ query: e.target.value, cur: -1, fresh: true })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveFind(e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1); return; }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
                if (e.metaKey && e.code === 'KeyF') { e.preventDefault(); e.currentTarget.select(); }
              }} />
            <span className="ai-find-count" aria-live="polite">{find.query.trim() ? findCount(find.cur, findTotal) : ''}</span>
            <IconButton label={t('ai.chat.findPrev')} disabled={!findTotal} onClick={() => moveFind(-1)}><Icon.ChevronUp size={14} /></IconButton>
            <IconButton label={t('ai.chat.findNext')} disabled={!findTotal} onClick={() => moveFind(1)}><Icon.Down size={14} /></IconButton>
            <IconButton label={t('ai.chat.findClose')} onClick={closeFind}><Icon.Close size={14} /></IconButton>
          </div>
        )}
        <LiveNote text={streamNote} />
        <div className="ai-log" ref={list} onScroll={onScroll} tabIndex={-1} onKeyDown={(e) => chatKeys(e, false)}>
          <FindQuery.Provider value={findQuery.trim() ? findQuery : ''}>
          <Docked.Provider value={dockCtx}>
          <TaskBoardCtx.Provider value={boardById}>
          <TasksOpen.Provider value={openTasks}>
          <AgentOpen.Provider value={api?.agentLog ? openAgent : null}>
          <ReviewOpen.Provider value={api?.reviewList ? reviewOpen : null}>
          <AgentFiles files={api.folder} folder={folder} entries={entries} live={live} onToast={onToast}>
          <div className="ai-log-inner" ref={inner}>
            {/* 홈: 지난 대화가 더 있으면 맨 위에서 더 읽습니다(위로 올리면 저절로, 단추로도). */}
            {older?.more && <div className="ai-older"><BusyButton className="btn sm text" busy={older.loading} busyText={t('report.history.loading')} onClick={loadOlder}>{t('ai.chat.older')}</BusyButton></div>}
            {blank && (loaded ? empty : skelShown && <MessageSkeleton className="ai-skel" widths={[64, 40, 82]} />)}
            <History entries={rows} flags={flags} view={view} api={api} channel={channel} folder={folder} working={working} source={source} onToast={onToast} scroll={virtualScroll} keep={keepRows} scopeKey={scopeKey} onFlowOpen={channel?.flow ? flowOpen : undefined}
              onEditMine={ready ? editMine : undefined} onRetry={ready && lastMeEntry?.text && !lastMeEntry.handoff ? retry : undefined} rewinds={ready && api.rewind && !acp && !streaming ? rewinds : null} onRewind={askRewind} />
            {/* 이 차례에 끼워 넣은 내 말: 그때까지 한 일 다음에, 그 뒤의 일은 그 아래에(Claude·Codex 앱과 같게) */}
            {streaming && liveSegs.slice(0, -1).map((seg) => (
              <React.Fragment key={seg.me.id}>
                {seg.parts.length > 0 && <div className="ai-reply live"><LiveScroll.Provider value={virtualScroll}><PartList parts={seg.parts} sid={live.streamId} approvals={approvalMap} onToast={onToast} streaming /></LiveScroll.Provider></div>}
                <div className="ai-entry-box" data-kind="me" data-eid={seg.me.id}><AiEntry e={seg.me} api={api} channel={channel} working={working} source={source} onToast={onToast} /></div>
              </React.Fragment>
            ))}
            {/* 지금 쓰는 중인 답: 끝나면 같은 자리에서 기록 줄로 바뀌고, 모양은 그대로입니다. */}
            {streaming && (
              <div className="ai-reply live">
                <LiveScroll.Provider value={virtualScroll}><PartList parts={liveSegs.at(-1).parts} sid={live.streamId} approvals={approvalMap} onToast={onToast} streaming /></LiveScroll.Provider>
                {/* 아직 칸이 없고 조종 줄도 없을 때만: '지금 하는 일' 한 줄을 반짝 글씨로. 조종 줄이 있으면 그 줄이 이 글을 대신 보입니다(한 영역에 표시 하나). */}
                {!live.parts.length && !activity && <div className="part part-line"><div className="part-head static"><Shimmer className="part-label" text={t('ai.chat.preparing')} /></div></div>}
              </div>
            )}
            {/* 진행 말풍선에 칸이 없는 승인 요청(진행 없이 묻는 일)도 여기서 승인할 수 있게 따로 보입니다(가운데 창을 띄우지 않으므로). */}
            {orphanApprovals.length > 0 && (
              <div className="ai-reply"><PartList parts={orphanApprovals} sid="approvals" approvals={approvalMap} onToast={onToast} /></div>
            )}
            {queued.map((q) => <QueuedRequest key={q.id} q={q} why={activity?.why} onAction={queueAction} />)}
            {/* 대화 칸 새로고침(U-041): 맨 위는 '이전 기록 더 읽기'라 최신 끝(아래)에서 더 내려 당겨요(⌘R 도 같음). 표시는 목록 맨 끝. */}
            {onRefresh && <PullRefresh pull={pull} />}
          </div>
          </AgentFiles>
          </ReviewOpen.Provider>
          </AgentOpen.Provider>
          </TasksOpen.Provider>
          </TaskBoardCtx.Provider>
          </Docked.Provider>
          </FindQuery.Provider>
        </div>
        {newBelow ? <button type="button" className="new-below" onClick={toBottom}><Icon.Down size={14} />{t('ai.chat.newBelow')}</button>
          : away && <button type="button" className="to-bottom" onClick={toBottom} aria-label={t('ai.chat.toBottom')} title={t('ai.chat.toBottom')}><Icon.Down size={18} /></button>}
        {rewindAsk && (
          <ConfirmModal qkey={rewindAsk.e.id + (rewindAsk.conflict ? '-chat' : '')} busy={rewinding} title={rewindAsk.conflict ? t('ai.chat.rewindKeep', { conflict: rewindAsk.conflict }) : t('ai.chat.rewindAsk')}
            checkbox={rewindAsk.files ? t(rewindAsk.legacy ? 'ai.chat.rewindFilesLegacy' : 'ai.chat.rewindFiles', { n: rewindAsk.files }) : undefined}
            rejectLabel={t('common.cancel')} approveLabel={rewindAsk.conflict ? t('ai.chat.rewindOnly') : t('ai.chat.rewindHereConfirm')} onApprove={(checked) => doRewind(checked)} onReject={() => setRewindAsk(null)} />
        )}
      </div>
      {blank && startTop && <div className="ai-start-top">{startTop}</div>}
      <div className="ai-composer-wrap" onKeyDown={(e) => { if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.code === 'KeyF') { e.preventDefault(); e.stopPropagation(); openFind(); } }}>
        {dock.length > 0 && <ApprovalDock list={dock} index={dockAt} onPick={(id) => setDockId(id)} onToast={onToast} dockRef={dockRef} note={shownNote} />}
        {todo && <TodoStrip strip={todo} />}
        {/* 한도 기다림이 있으면 작업판 자리에 기다림 카드(설계 4.6). 그때도 도는 작업이 있으면 작업판을 함께 둡니다. */}
        {limitWait && <LimitWaitCard wait={limitWait} onAction={(a) => api.limitAction?.(a)} onToast={onToast} />}
        {/* 상태 줄 하나(설계 agent-activity P2): 지금 차례 + 백그라운드 작업판. 한도 기다림 카드가 있으면 도는 작업이 있을 때만 작업판을 함께 셉니다. */}
        <AgentStatus live={liveText} waiting={liveWaiting} tasks={!limitWait || limitWait.state === 'running' || board.some((x) => LIVE_STATES.has(x.state) && !x.fg) ? board : NO_TASKS} scope={scopeKey} since={lastMeAt}
          open={tasksOpen} onOpen={setTasksOpen} canStop={!!api.stopTask} onStop={(x) => Promise.resolve(api.stopTask?.(x.id)).catch((e) => onToast(e.message, null, 'error'))} onGoTurn={(x) => { setTasksOpen(false); goTurn(x); }} onDetail={api?.agentLog ? (x) => { setTasksOpen(false); openAgent(agentRefOfTask(x)); } : null} resetAt={limitWait?.resetAt || 0} stop={statusStop} />
        {top}
        {composer}
        {!composer && <>
        {/* 모델·승인 방식 칩은 입력칸 도구 줄 안(아래 AiMeter inline)에 둡니다. 사용 한도가 경고 구간에 들면 안내 한 줄만 입력칸 위에. */}
        {limitNote && <p className="limit-notice" role="status">{limitNote}</p>}
        {panel === 'side' && <SidePanel key={sideAsk?.n || 'side'} api={api} ai={ai} first={sideAsk?.first || ''} onClose={() => { setPanel(null); input.current?.focus(); }} onToast={onToast} />}
        {panel === 'tasks' && <TasksPanel api={api} ai={ai} entries={entries} live={live} working={working} onClose={() => { setPanel(null); input.current?.focus(); }} onToast={onToast} />}
        {panel && panel !== 'side' && panel !== 'tasks' && <AiInfoPanel key={panel} kind={panel} ai={ai} api={api} entries={entries} onMcpChanged={() => { itemsKey.current = ''; setAiItems(null); }} onClose={() => { setPanel(null); input.current?.focus(); }} onReview={reviewNow} onToast={onToast} />}
        {askBox && AskBox && (
          <AskBox key={`${askBox.decision}:${askBox.text}`} initial={askBox.text} mode="question" roomId={channel.roomId} room={channel.dm} intentKey={channel.draftKey && `${channel.draftKey}:share:composer`} initialDecision={askBox.decision} members={channel.members}
            onCancel={() => { setAskBox(null); input.current?.focus(); }}
            onSubmit={channel.onShare} onComplete={() => { setAskBox(null); onToast(t('ai.chat.questionSent')); }} />
        )}
        {suggestion && <button type="button" className="ai-sugg" onClick={() => { setText(suggestion); focusEnd(suggestion); }} title={t('ai.chat.suggTip')}><span className="ai-sugg-l"><Icon.Sparkle size={12} />{t('ai.chat.sugg')}</span><span className="grow">{suggestion}</span><kbd>Tab</kbd></button>}
        <div className="composer-wrap" {...(ready ? attach.dragProps : {})}>
          <div className={`composer${ready ? '' : ' disabled'}${attach.dragging ? ' dragging' : ''}${shellMode ? ' shell' : ''}`}>
            <DropHint attach={attach} />
            {slashOpen && (
              <div className="mention-list slash-list ai-slash" id={slashListId} role="listbox" aria-label={t('ai.chat.commands')}>
                {shown.map((c, i) => (
                  <React.Fragment key={`${c.group}:${c.kind}:${c.name}`}>
                    {(i === 0 || shown[i - 1].group !== c.group) && <div className="menu-label">{GROUP_LABEL[c.group]}</div>}
                    <button role="option" id={`${slashListId}-${i}`} tabIndex={-1} aria-selected={i === pick} className={`mention-item slash-item${i === pick ? ' on' : ''}`} title={[c.hint && `/${c.name} ${c.hint}`, c.desc].filter(Boolean).join('\n')}
                      ref={i === pick ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                      onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); choose(c); }}>
                      <span className="slash-name">{c.kind === 'server' ? c.name : `/${c.name}`}</span>
                      <span className="slash-desc">{c.desc}</span>
                    </button>
                  </React.Fragment>
                ))}
                {aiItems === null && <div className="menu-label">{t('ai.chat.commandsChecking', { name: aiLabelOf(ai) })}</div>}
              </div>
            )}
            {histSearch && (
              <div className="mention-list slash-list ai-history" role="dialog" aria-label={t('ai.chat.histSearch')}>
                <div className="hist-search">
                  <Icon.Search size={14} />
                  <input autoFocus value={histSearch.query} placeholder={t('ai.chat.histSearch')} aria-label={t('ai.chat.histSearch')} title={t('ai.chat.histNextTip')}
                    onChange={(e) => setHistSearch({ query: e.target.value, pick: 0 })}
                    onBlur={() => setTimeout(() => setHistSearch(null), 120)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      const n = found.length;
                      const at = n ? histSearch.pick % n : 0;
                      if (e.key === 'ArrowDown' || (e.ctrlKey && e.code === 'KeyR')) { e.preventDefault(); if (n) setHistSearch({ ...histSearch, pick: (at + 1) % n }); return; }
                      if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setHistSearch({ ...histSearch, pick: (at - 1 + n) % n }); return; }
                      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); if (n) pickFound(found[at]); return; }
                      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setHistSearch(null); input.current?.focus(); }
                    }} />
                </div>
                <div role="listbox" aria-label={t('ai.chat.hist')}>
                  {found.map((hit, i) => (
                    <button key={hit} role="option" aria-selected={i === histSearch.pick % found.length} className={`mention-item slash-item${i === histSearch.pick % found.length ? ' on' : ''}`} title={hit}
                      ref={i === histSearch.pick % found.length ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                      onMouseEnter={() => setHistSearch({ ...histSearch, pick: i })} onMouseDown={(e) => { e.preventDefault(); pickFound(hit); }}>
                      <Icon.Clock size={14} /><span className="slash-name hist-text">{hit}</span>
                    </button>
                  ))}
                </div>
                {!found.length && <div className="menu-label">{t(histSearch.query ? 'ai.chat.histNoMatch' : 'ai.chat.histNone')}</div>}
              </div>
            )}
            {mentionOpen && (
              <div className="mention-list slash-list ai-mention" id={mentionListId} role="listbox" aria-label={t('ai.chat.files')}>
                {mentionShown.map((m, i) => (
                  <button key={m.path} role="option" id={`${mentionListId}-${i}`} tabIndex={-1} aria-selected={i === pick} className={`mention-item slash-item${i === pick ? ' on' : ''}`} title={m.path}
                    ref={i === pick ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                    onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); chooseMention(m); }}>
                    {m.dir ? <Icon.Folder size={14} /> : <Icon.Doc size={14} />}
                    <span className="slash-name mention-path">{m.show}</span>
                    {m.root && m.path !== m.show && <span className="slash-desc">{m.root}</span>}
                  </button>
                ))}
                {mentionItems === null && <div className="menu-label">{t('ai.chat.filesSearching')}</div>}
                {mentionItems !== null && !mentionShown.length && <div className="menu-label">{t(mention.query ? 'ai.chat.filesNoMatch' : 'ai.chat.filesNone')}</div>}
              </div>
            )}
            {quotes.length > 0 && (
              <div className="composer-quotes">
                <QuoteFold quotes={quotes} label={t('ai.chat.quotesWith', { n: quotes.length })} onRemove={(id) => setQuotes(quotes.filter((q) => q.id !== id))} onClear={() => setQuotes([])} />
              </div>
            )}
            <AttachChips attach={attach} onToast={onToast} />
            {/* 다음 요청 제안(#18, Claude prompt_suggestion): 빈 입력칸의 안내 글로 보이고, Tab 이나 → 를 누르면 그 글이 입력칸에 채워져요(보내지는 않음, Claude 처럼) */}
            {/* 맨 앞의 스킬·명령·MCP 는 칩처럼 보여요(ComposerToken, 2026-12-18). 글은 그대로예요 */}
            <div className={`composer-field${composerTok ? ' has-token' : ''}`}>
            <ComposerToken token={composerTok} text={text} input={input} />
            <AutoTextarea ref={input} list={!shellMode} className="composer-input" aria-label={shellMode ? t('ai.chat.shellInput') : t('ai.chat.requestInput')}
              role="combobox" aria-autocomplete="list" aria-expanded={slashOpen || mentionOpen}
              aria-controls={slashOpen ? slashListId : mentionOpen ? mentionListId : undefined}
              aria-activedescendant={slashOpen && shown.length ? `${slashListId}-${Math.min(pick, shown.length - 1)}` : mentionOpen && mentionShown.length ? `${mentionListId}-${Math.min(pick, mentionShown.length - 1)}` : undefined}
              value={text} disabled={!ready} min={24} max={200}
              placeholder={ready ? (shellMode ? shellPlaceholder() : working ? queueHint : (idleText ?? t('ai.chat.idle'))) : (offText ?? t('ai.chat.off'))}
              aria-description={suggestion ? t('ai.chat.suggDesc', { text: suggestion }) : undefined}
              onPaste={attach.onPaste}
              onChange={(e) => {
                // "/질문 " 처럼 ohabout 단축어를 다 치고 띄어 쓰면 바로 질문 상자를 엽니다(Esc 로 닫은 뒤에는 글자로 둠). 채널에서만 있는 단축어입니다.
                const typed = ohabout && slash && !slashOff.current ? leadingSlash(e.target.value) : null;
                if (typed) { choose(shown.find((c) => c.kind === 'ohabout' && c.id === typed.command.id) || { kind: 'ohabout', id: typed.command.id }, typed.rest); return; }
                histNav.current = { at: -1, draft: '' }; // 직접 고쳐 쓰면 기록 부르기를 처음부터
                // 빈 칸에서 맨 앞에 ! 를 치거나 ! 로 시작하는 글을 붙이면 셸 모드로(! 는 표시로 바뀜)
                const entered = !shellRef.current && !text && !!api.shell && e.target.value.startsWith('!');
                if (entered) { setShell(true); setText(e.target.value.slice(1)); setSlash(null); setMention(null); return; }
                setText(e.target.value);
                refreshSlash(e.target);
              }}
              onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && refreshSlash(e.target)}
              onClick={(e) => refreshSlash(e.target)}
              onBlur={() => setTimeout(() => { setSlash(null); setMention(null); }, 120)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                // 셸 모드: 빈 칸에서 Esc·Backspace·⌃U 는 셸 모드를 나갑니다.
                if (shellRef.current && !text && (e.key === 'Escape' || e.key === 'Backspace' || (e.ctrlKey && e.code === 'KeyU'))) { e.preventDefault(); e.stopPropagation(); setShell(false); return; }
                if (slashOpen && shown.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % shown.length); return; }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + shown.length) % shown.length); return; }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(shown[Math.min(pick, shown.length - 1)]); return; }
                }
                if (slashOpen && e.key === 'Escape') { e.stopPropagation(); slashOff.current = true; setSlash(null); return; }
                if (mentionOpen && mentionShown.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % mentionShown.length); return; }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + mentionShown.length) % mentionShown.length); return; }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); chooseMention(mentionShown[Math.min(pick, mentionShown.length - 1)]); return; }
                }
                if (mentionOpen && e.key === 'Escape') { e.stopPropagation(); mentionOff.current = `${mention.start}`; setMention(null); return; }
                // 빈 입력칸의 Tab·→: 안내 글로 보이던 다음 요청 제안을 채움(Claude 처럼)
                if (suggestion && (e.key === 'Tab' || e.key === 'ArrowRight') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !text && !e.nativeEvent.isComposing) { e.preventDefault(); setText(suggestion); focusEnd(suggestion); return; }
                if (chatKeys(e, true) || historyKeys(e)) return;
                const how = aiSendKey(e, {
                  working, hasQueued: !!nextRequest || enqueuePending.current?.scopeKey === scopeKey,
                  emptyDraft: !e.currentTarget.value && !shellRef.current && !attach.files.length && !attach.uploading && !attach.failures.length && !quotes.length,
                });
                if (!how) return;
                e.preventDefault();
                if (e.repeat) return;
                if (how === 'steerQueued') void steerNextRequest();
                else void send(how);
              }} />
            </div>
            <div className="composer-row">
              {shellMode ? <span className="composer-note shell-note">{t('ai.chat.shellMode')}</span> : <AttachButton attach={attach} disabled={!ready} onDone={() => input.current?.focus()} />}
              {/* ACP 대화도 같은 줄: 첨부 · 승인 방식 … 플랫폼 칩 · 컨텍스트 링 · 보내기 */}
              <AiMeter key={`${scopeKey}:${ai}`} ai={ai} busy={working} warnAt={usageWarnAt} openReq={meterReq} reload={meterReload} scope={api.scope || null} platform={platform} context={ring} onNotice={setLimitNote} onSaving={setOptionsSaving}
                middle={attach.error ? <span className="composer-note warn grow">{attach.error}</span> : optionsSaving ? <span className="composer-note grow" role="status">{t('ai.chat.optionsSaving')}</span> : <span className="grow" />}
                onToast={onToast} />
              {/* 일하는 중이고 입력칸이 비어 있으면 보내기 단추가 ■ 중지로 바뀌어요(Codex·Claude 앱, 폰 입력칸과 같은 단추·글). Esc 도 그대로 멈춰요. 글이 있으면 지금처럼 ↑ */}
              {stopNow ? (
                <Tip text={t('ai.chat.stopTip')} kbd={AI_SHORTCUT.stop} className="send-tip">{(id) => <button type="button" className="send stop" aria-label={t('ai.chat.stop')} aria-describedby={id} disabled={stopping} onClick={stopWork}><span className="stop-square" aria-hidden="true" /></button>}</Tip>
              ) : (
                <button className={`send${canSend ? ' ready' : ''}`} aria-label={shellMode ? t('ai.chat.runCommand') : working ? t(steerMode === 'now' ? 'ai.chat.sendNow' : steerMode === 'plan' ? 'ai.chat.sendPlan' : 'ai.chat.sendLater') : t('ai.ask.send')} title={shellMode ? (working ? t('ai.chat.runAfter') : undefined) : working ? t(steerMode === 'now' ? 'ai.chat.sendNowTip' : steerMode === 'plan' ? 'ai.chat.sendPlanTip' : 'ai.chat.sendLaterTip') : t('composer.sendTip')} disabled={!canSend} onClick={() => send('now')}><Icon.Up size={16} /></button>
              )}
            </div>
          </div>
        </div>
        </>}
        {blank && start && <div className="ai-start-slot">{start}</div>}
      </div>
      {channel && agentReq && !reviewReq && <AgentPane api={api} scopeKey={scopeKey} request={agentReq} key={agentReq.n} entries={entries} liveParts={live.parts} board={boardById} mode="overlay" escActive={focused} onClose={closeAgent} onGoTurn={(x) => { closeAgent(); goTurn(x); }} onToast={onToast} />}
      {channel && reviewReq && api?.reviewList && <ReviewPane api={api} scopeKey={scopeKey} request={reviewReq} entries={entries} live={live} working={working} ready={ready} offText={offText ?? t('ai.chat.off')} mode="sheet" escActive={focused} onClose={closeReview} onToast={onToast} />}
    </>
  );
}
