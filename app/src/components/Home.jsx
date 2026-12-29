// 홈: 왼쪽에서 개인 대화를 검색하거나 에이전트별로 둘러보고 오른쪽에서 이어 갑니다.
// 대화는 채널의 내 AI 창과 같은 공통 부품(AiChat.jsx)이 그리고, 통로만 홈 세션의 것(lib/aiBackend.js 의 soloAi)을 씁니다.
// 세션 목록과 지난 대화는 그 플랫폼의 세션 저장소에서 읽은 것이고, 서버로는 아무것도 보내지 않습니다.
// 세션 보관·보관 해제·삭제(하나, 선택한 것, 폴더, 보이는 범위 전체)는 메인 프로세스가 하나씩 처리하고 진행을 알립니다(soloRunner.manage).
// 전체 선택·폴더 묶음 전체는 키 목록 대신 범위를 보내고 메인이 다시 계산합니다(개수 제한 없음, soloRunner.manageScope).
// 세션마다 메뉴(줄의 ⋯·오른쪽 클릭·대화 머리 줄)가 같은 항목(lib/soloList.js 의 sessionMenuItems)과 같은 처리 함수를 씁니다.
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { BusyButton, Confirm, EmptyState, FailRow, Icon, IconButton, LoadFail, Menu, MenuItem, PickBox, RetryButton, Select, SlideGroup, Tip, useEscape } from '../ui.jsx';
import { menuDismissedBy } from '../lib/menuNav.js';
import { providerDisplayName, aiLabelOf, aiCheckLabel, shortWhen, whenText, josa, num } from '../lib/format.js';
import { sentenceLines } from '../lib/lines.js';
import { soloAi } from '../lib/aiBackend.js';
import WorkspaceTab from './WorkspaceTab.jsx';
import { hasSideNotes, moveSideNotes } from '../lib/sideNotes.js';
import { AiChat, ReviewPane, ViewMenuItems, carryAiDraft, hasAiDraft, seedAiDraft, takeBackAsks, useAiLog, useLiveStore } from './AiChat.jsx';
import { takeAskHandoff } from '../lib/askHandoff.js';
import SessionInfo, { InfoToggle, hideInfoPane, useInfoPane } from './SessionInfo.jsx';
import { useReviewPane } from '../lib/review.js';
import AgentPane from './AgentPane.jsx';
import { goAgentTurn, useAgentPane } from '../lib/agentPane.js';
import FilePane from './FilePane.jsx';
import { useFilePane } from '../lib/filePane.js';
import { boardOf } from '../lib/aiTasks.js';
import RoutineDialog, { RoutineRow } from '../dialogs/RoutineDialog.jsx';
import { gitBranchOf, infoPaneMode, soloPaneMin } from '../lib/sessionInfo.js';
import { SIDEBAR_W } from '../lib/layout.js';
import { STRIP_HIDDEN_KEY, createSoloSession, forgetListWidth, homeStartFolder, newSessionChoices, newTaskTarget, quickStartFolder, quickStartPlan, readStripHidden, stripOrder } from '../lib/homeAi.js';
import { Heights, estimateRow, layout, scrollFor, sliceRows, visibleRange } from '../lib/virtualList.js';
import { recentTasks } from '../lib/emptyPane.js';
import { agentChoices, agentHistoryItems, blankTask, folderName, listLoading, historyAgent, groupTags, isPicked, rowTags, platformCounts, manageAsk, manageBlock, manageResult, stopsOf, stopsWork, worksNow, undoResult, navTarget, parentPath, pickAll, pickAllState, pickBlock, pickRange, pickRequest, pickStart, pickToggle, pickedRows, sessionItems, sessionMenuItems, sessionName, sessionNote, sessionStatus, listTail, rowFailed, waitingSessions, unsupportedText } from '../lib/soloList.js';
import { taskTitle } from '../lib/sessionSwitcher.js';
import { parseSolo } from '../../electron/soloScope.mjs';
import { CHAT_PLATFORM_IDS, isAcpPlatform, isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { agentIconOf, agentNameOf } from '../lib/agentCatalog.js';
import { actionRows, plainFolder } from '../../electron/soloRange.mjs';
import ManageStrip from './ManageStrip.jsx';
import { mergeManage } from '../lib/manageJob.js';
import SessionDesk, { SessionStatus } from './SessionDesk.jsx';
import ReadReply from './ReadReply.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { listReadWanted, loadIndicator, loadShow, useShownWhile } from '../lib/loadPhase.js';
import { useBarHosted, useBusyHold } from '../lib/busyBar.js';
import { focusDeskInput, TerminalContext } from './TerminalWorkspace.jsx';
import { useSessionDrag } from '../lib/useSessionDrag.js';
import { onListAnimEnd, useFlip, useListMotion } from '../lib/listMotion.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { useArrivals } from '../lib/arrivals.js';
import AiLoginButton from './AiLogin.jsx';
import AgentIcon from './AgentIcon.jsx';
import AgentImport from './AgentImport.jsx';
import { startStillCurrent } from '../lib/workspace.js';
import '../workspace-layout.css';
import { refreshAgentLimits } from './AgentLimits.jsx';
import ListHead from './ListHead.jsx';
import { useListSwap } from '../lib/listSwap.js';
import { pickStatus, resumeTerminalStatus, terminalTabStatus } from '../lib/terminalStatus.js';
import { thatRoom } from '../../core/roomTerms.mjs';
import { gather } from '../../core/gather.mjs';
import { scrollBehavior } from '../lib/scrollBehavior.js';
import { useReread } from '../lib/useReread.js';
import { useLeaveSave } from '../lib/leaveSave.js';

const NARROW = 640; // 홈 본문이 이보다 좁으면 세션 목록을 대화 위에 겹쳐 엽니다
const LIST_EVERY_MS = 60e3; // 창이 앞에 있는 동안 목록을 다시 읽는 간격
const HISTORY_KEEP = 6; // 읽어 둔 지난 대화를 기억하는 세션 수

// 채널에 다녀와도 그대로 보이게, 화면을 다시 그릴 때까지의 상태를 여기에 둡니다(메모리만. 로그아웃하면 비움). 고른 탭은 이 Mac 에 기억합니다(homeAi.js).
const fresh = () => ({ list: null, check: null, historyFilter: '', historyView: 'recent', closed: new Set(), more: new Set(), arch: new Set(), top: 0, history: new Map(), heights: new Heights(estimateRow) });
let memo = fresh();
export function clearHomeMemo() {
  memo = fresh();
}

// 홈 세션 입력칸의 초안 키(로그아웃하면 다른 초안과 함께 지워짐)
export const soloDraftKey = (serverUrl, userId, key) => `draft:${serverUrl}:${userId}:solo:${key}:ai`;

const blankName = (name) => name === tNow('solo.newTask') || name === tNow('solo.unnamedTask');
const MANAGE_KEYS_MAX = 2000; // 키 목록으로 보내는 보관·삭제의 상한(메인 SOLO_MANAGE_MAX 와 같음). 전체 선택·폴더 전체는 범위로 보내 상한이 없습니다.

// ---------- 세션 메뉴(목록 줄의 ⋯·오른쪽 클릭, 대화 머리 줄이 함께 씀)

const MENU_ICON = { routine: Icon.Clock, pin: Icon.Pin, read: Icon.CheckAll, rename: Icon.Edit, fork: Icon.Branch, export: Icon.Download, desktop: Icon.Out, open: Icon.Out, copy: Icon.Copy, pick: Icon.Select, archive: Icon.Archive, unarchive: Icon.Unarchive, delete: Icon.Trash };

// target: { key, ai, name, has, channel?, archived?, elsewhere?, busy? } · anchor(⋯ 단추) 또는 at(오른쪽 클릭한 자리 {x, y})
// 항목과 막힌 까닭은 lib/soloList.js 의 sessionMenuItems 가 정하고, 고른 항목은 onAct(id) 로 넘깁니다.
// view: 열어 둔 작업의 머리 줄 메뉴에만 보기 방식(간단히·보통·자세히, ⌃O) 구획을 둡니다(목록 줄 메뉴에는 없음).
function SessionMenu({ target, anchor, at, align = 'right', working = false, wait = '', job = false, picking = false, beside = false, view = false, onClose, onAct, onToast }) {
  const { t } = useT();
  const [resume, setResume] = useState(null);
  const [atEl, setAtEl] = useState(null);
  useEffect(() => {
    let alive = true;
    setResume(null);
    // ACP 대화는 다른 곳에서 열 수 없어(이어 가는 CLI 명령이 없음) 묻지 않습니다. 메뉴에도 그 항목이 없어요(lib/soloList.js).
    if (!target.has || target.channel || isAcpPlatform(target.ai)) setResume({ ok: false, reason: '' });
    else window.room.soloResume(target.key, 'info').then((r) => alive && setResume(r)).catch((e) => alive && setResume({ ok: false, reason: e.message }));
    return () => { alive = false; };
  }, [target.key, target.has, target.channel, target.ai]);
  const { items, notes } = sessionMenuItems(target, { resume, working, wait, job, picking, beside });
  const where = anchor || atEl;
  return (
    <>
      {at && createPortal(<span ref={setAtEl} className="ctx-anchor" aria-hidden="true" style={{ position: 'fixed', left: at.x, top: at.y, width: 0, height: 0 }} />, document.body)}
      {where && (
        <Menu anchor={where} align={at ? 'left' : align} onClose={onClose} width={250} reflow={resume} label={t('solo.ui.menuOf', { name: target.name })}>
          {view && <ViewMenuItems close={onClose} onToast={onToast} />}
          {/* 흐린 항목의 까닭은 메뉴 맨 위에(MX-006): 긴 메뉴가 스크롤돼도 보이게 */}
          {notes.length > 0 && <div className="menu-label solo-menu-note">{notes.map((t) => <span key={t}>{t}</span>)}</div>}
          {items.map((x, i) => {
            if (x.sep) return <div key={`s${i}`} className="menu-sep" role="separator" />;
            const I = MENU_ICON[x.id];
            return <MenuItem key={x.id} icon={I ? <I size={16} /> : null} danger={x.danger} disabled={x.disabled} title={x.why || undefined} onClick={() => { onClose(); onAct(x.id); }}>{x.label}</MenuItem>;
          })}
        </Menu>
      )}
    </>
  );
}

// 세션 이름을 그 자리에서 고치는 칸: Enter 저장, Esc 취소, 칸을 떠나면 저장
export function RenameInput({ initial, onSave, onCancel, className = '' }) {
  const { t } = useT();
  const [v, setV] = useState(initial);
  const done = useRef(false);
  // blur: 칸을 떠나서 끝남(다른 곳을 누름). 그때는 목록 줄로 포커스를 되돌리지 않습니다(누른 곳의 포커스를 빼앗지 않게).
  const finish = (save, blur = false) => { if (done.current) return; done.current = true; if (save) onSave(v, { blur }); else onCancel(); };
  // 이름을 적던 채로 칸이 사라져도(다른 탭·알림·⌃Tab) 떠난 것과 같이 저장해요. 같은 자리의 작업이 바뀌며 사라질 때 그 이름이 새 작업에 붙지 않게, 칸을 연 때의 저장을 써요
  const opened = useRef(onSave);
  useLeaveSave(() => { if (done.current || v === initial) return undefined; done.current = true; return opened.current(v, { blur: true }); });
  return (
    <input className={`input ai-session-input ${className}`.trim()} value={v} maxLength={60} autoFocus aria-label={t('solo.ui.taskName')} onChange={(e) => setV(e.target.value)} onBlur={() => finish(true, true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); finish(true); }
        // 한글을 조합하는 중의 Esc 는 조합만 끝냅니다(이름 고치기를 취소하지 않음).
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); finish(false); }
        e.stopPropagation(); // 목록의 키보드 이동·선택 모드 키가 입력을 가로채지 않게
      }} />
  );
}

// ---------- 세션 목록

// 꼬리표 하나(세션 줄의 꼬리표 줄·폴더 묶음 머리가 함께 씀): 모두 같은 모양의 작은 칩. 폴더·홈 폴더는 폴더 아이콘, 채널은 채널 아이콘과 채널 이름만.
// tip 이 있으면 말풍선(전체 경로·설명), label 이 있으면 화면 읽기 프로그램에 읽힐 이름.
const TAG_ICON = { folder: Icon.Folder, home: Icon.Folder, channel: Icon.Chat };
function SoloTag({ tag }) {
  const I = TAG_ICON[tag.kind];
  const chip = (id) => <span className={`solo-tag ${tag.kind}${tag.warn ? ' warn' : ''}`} aria-describedby={id} aria-label={tag.label}>{I && <I size={11} />}<span>{tag.text}</span></span>;
  return tag.tip ? <Tip text={tag.tip} className="solo-tag-tip">{chip}</Tip> : chip(undefined);
}

// 세션 줄 하나. 마우스를 올리거나 포커스가 오면 오른쪽에 ⋯(세션 메뉴), 오른쪽 클릭·메뉴 키·Shift+F10 으로도 같은 메뉴. 이름 바꾸기는 줄이 입력칸으로 바뀝니다.
// 처리 함수는 목록이 ev(ref)로 넘겨 줄마다 새로 그리지 않습니다(수천 줄).
// term: 이 세션을 이어 연 터미널(⌘⇧J)의 상태 항목(lib/terminalStatus.js). 대화 실행 상태와 같은 자리에 위의 것을 보입니다.
const SessionRow = React.memo(function SessionRow({ row: raw, providerLabel, compact = false, home = '', active, busy, queued = false, wait = '', failed = '', term = null, pick, editing, menuOpen, ev }) {
  const { t } = useT();
  // 일하는 중은 목록을 다시 읽기 전에도 바로 보이게 화면이 아는 진행 상태를 함께 봅니다.
  const row = busy && !raw.busy ? { ...raw, busy: true, elsewhere: undefined } : raw;
  const note = row.elsewhere ? '' : sessionNote(row) || (row.locked ? t('solo.ui.lockedHere', { reason: row.locked }) : '');
  const name = sessionName(row);
  const tags = rowTags(row, { compact, folder: compact ? folderName(row.cwd, home) : undefined });
  // 선택 모드: pick 은 'on'(선택함)·'off'(선택하지 않음)·'no'(선택할 수 없음, 까닭은 말풍선)
  const block = pick === 'no' ? pickBlock(row) : '';
  // 진행 중 경과 시간 꼬리(단계 C G2): 일하는 줄만 30초마다 다시 그려요(수천 줄이어도 도는 줄만)
  const since = row.busy && !wait && !queued ? Number(row.busyAt) || 0 : 0;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!since) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 30e3);
    return () => clearInterval(id);
  }, [since]);
  const st = pickStatus(sessionStatus({ wait, busy: !!row.busy, failed, unread: !!row.unreadReply, limit: row.limitWait || null, bg: row.busy || !rowFailed(row) ? row.bgTasks || 0 : 0, working: busy, queued }), terminalTabStatus(term));
  // 둘째 줄 끝(시각 자리): 내 차례면 '승인 기다림'·'답 기다림'(주의 색), 일하는 중이면 시작부터 지난 시간('3분')(폰 목록과 같은 말, listTail)
  const tail = ['turn', 'busy', 'queued'].includes(st.state) ? listTail({ wait: st.state === 'turn' ? wait || 'approval' : '', busy: st.state === 'busy', queued: st.state === 'queued', since }) : null;
  // 끝나지 못한 작업(마지막 차례나 지난번 되풀이가 실패): 시각 자리에 '실패'. 다시 시키면 사라져요(폰 목록과 같음)
  const bad = !tail && listTail({ busy: !!row.busy, failed: rowFailed(row) });
  // 한도 기다림·백그라운드는 글 꼬리라 둘째 줄에, 점·스피너는 첫 줄 오른쪽 끝에 둬요(설계 agent-visibility 3.1)
  const atEnd = !!st.state && st.state !== 'limit' && st.state !== 'bg';
  const menuKey = (e) => {
    if (pick || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
    e.preventDefault();
    e.stopPropagation();
    ev.current.menu(row, { anchor: e.currentTarget.closest('.solo-row-wrap')?.querySelector('.solo-row-more') || e.currentTarget });
  };
  return (
    <div className={`solo-row-wrap${menuOpen ? ' menu-open' : ''}`} data-key={row.key}
      onContextMenu={pick || editing ? undefined : (e) => { e.preventDefault(); ev.current.menu(row, { at: { x: e.clientX, y: e.clientY } }); }}>
      {editing ? (
        <div className="solo-row editing">
          <RenameInput initial={blankName(name) ? '' : name} onSave={(v, how) => ev.current.rename(row, v, how)} onCancel={() => ev.current.rename(row, null)} />
        </div>
      ) : (
        // 두 줄, 높이 46(DM-114): 첫 줄은 이름 한 줄(남는 폭 모두) + 상태 표시, 둘째 줄은 폴더·꼬리표 · 시각(기다리면 시각 자리에 '승인 기다림').
        // 이름 전체는 말풍선으로. 모든 세션 줄이 같은 격자(체크 상자·플랫폼·이름·상태 칸)를 써서 칸의 x 위치가 같습니다.
        <button type="button" data-nav="row" data-key={row.key} data-drag-source={pick || (row.channel && !row.channel.workspace) ? undefined : 'list'} data-drag-kind="agent"
          data-drag-id={row.key} data-drag-label={name} data-compact={compact || undefined} className={`solo-row${compact ? ' compact' : ''}${active && !pick ? ' on' : ''}${row.channel && !row.channel.workspace ? ' linked' : ''}${pick ? ` picking pick-${pick}` : ''}`}
          aria-current={active && !pick ? 'true' : undefined} {...(pick ? { role: 'checkbox', 'aria-checked': pick === 'on', 'aria-disabled': pick === 'no' || undefined } : {})}
          title={block || note || undefined} onClick={(e) => ev.current.pick(row, e)} onKeyDown={menuKey}
          onDoubleClick={pick ? undefined : () => ev.current.pin(row)} onAuxClick={pick ? undefined : (e) => { if (e.button === 1) { e.preventDefault(); ev.current.pick(row, e, true); } }}>
          {pick && <PickBox state={pick} />}
          {/* 플랫폼은 글자 배지 대신 아이콘 하나(설정 › 에이전트 연결과 같은 것). 이름은 말풍선으로. 칸 폭이 같아 제목이 같은 선에서 시작합니다. */}
          <span className={`solo-ai solo-ai-icon ${row.ai}`} title={providerLabel} aria-label={providerLabel}><AgentIcon icon={agentIconOf(row.ai)} label={providerLabel} size={15} /></span>
          <span className="solo-row-name" title={name}>{name}</span>
          {atEnd ? <span className="solo-row-end"><SessionStatus status={st} /></span> : null}
          <span className="solo-row-tags">
            {tags.map((t) => <SoloTag key={t.kind} tag={t} />)}
            {!atEnd && st.state ? <SessionStatus status={st} />
              : tail ? <span className={`solo-status-text ${tail.kind}`} title={st.tip || tail.label}>{tail.text}</span>
                : row.at ? <span className={`solo-row-when${bad ? ' bad' : ''}`} title={bad ? shortWhen(new Date(row.at).toISOString()) : undefined}>{row.routine && <Icon.Clock size={12} aria-label={t('session.routine.title')} />}{bad ? bad.text : shortWhen(new Date(row.at).toISOString())}</span> : null}
          </span>
        </button>
      )}
      {!pick && !editing && (
        <span className="solo-row-more">
          <IconButton label={t('solo.ui.menuOf', { name })} aria-haspopup="menu" aria-expanded={menuOpen} active={menuOpen} onClick={(e) => ev.current.menu(row, { anchor: e.currentTarget })}><Icon.More size={14} /></IconButton>
        </span>
      )}
    </div>
  );
});

// 폴더 묶음 머리: 접기·펴기 단추와, 그 폴더의 세션을 모두 보관·삭제하는 ⋯ 메뉴(범위로 보내 개수 제한 없음)
function GroupHead({ it, home, archived, disabled, onToggle, onAll }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const f = folderName(it.cwd, home);
  const unnamed = t('solo.ui.unknownFolderTasks');
  // 폴더마다 같은 ⋯ 단추가 있어, 이름에 폴더를 넣어 화면 읽기 프로그램의 단추 목록에서 구분합니다.
  const tidy = f.path ? t('solo.ui.tidyFolder', { name: f.name }) : t('solo.ui.tidyGroup', { name: unnamed });
  return (
    <div className="solo-group-wrap">
      <button type="button" data-nav="group" data-fold={it.fold} className="solo-group" aria-expanded={it.open} aria-label={t('solo.ui.groupAria', { name: f.path || unnamed, n: it.count })} onClick={onToggle}>
        {<Icon.Chevron open={it.open} size={12} />}
        <Icon.Folder size={13} />
        {/* 묶음 머리에는 폴더 이름만 두고, 전체 경로는 말풍선으로 봅니다. */}
        {f.path ? <Tip text={f.path} className="solo-group-tip">{(id) => <span className="solo-group-name" aria-describedby={id}>{f.name}</span>}</Tip> : <span className="solo-group-name">{unnamed}</span>}
        {/* 폴더 수준의 사실(홈 폴더)은 묶음 머리에 한 번만 */}
        {groupTags(it).map((t) => <SoloTag key={t.kind} tag={t} />)}
        <span className="solo-group-n">{num(it.count)}</span>
      </button>
      <IconButton label={tidy} aria-haspopup="menu" aria-expanded={!!menu} disabled={disabled} onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={14} /></IconButton>
      {menu && (
        <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={240} label={tidy}>
          {archived
            ? <MenuItem icon={<Icon.Unarchive size={16} />} onClick={() => { setMenu(null); onAll('unarchive', it); }}>{t('solo.ui.allUnarchive')}</MenuItem>
            : <MenuItem icon={<Icon.Archive size={16} />} onClick={() => { setMenu(null); onAll('archive', it); }}>{t('solo.ui.allArchive')}</MenuItem>}
          <MenuItem icon={<Icon.Trash size={16} />} danger onClick={() => { setMenu(null); onAll('delete', it); }}>{t('solo.ui.allDelete')}</MenuItem>
        </Menu>
      )}
    </div>
  );
}

// 선택 모드에서 목록 위에 고정되는 한 줄: 체크(전체 선택 / N개 선택됨) · [보관]·[보관 해제]·[삭제]·[취소]. 고른 것이 없으면 보관·삭제는 흐려요
export function PickBar({ rows, allState, onAll, onAction, onCancel }) {
  const { t } = useT();
  const none = rows.length === 0;
  const live = rows.filter((r) => !r.archived).length;
  const kept = rows.length - live;
  const act = (action) => { if (!none) onAction(action); };
  return (
    <div className="pick-bar solo-pick-bar" role="region" aria-label={t('solo.ui.pickBar')}>
      <button type="button" role="checkbox" aria-checked={allState} aria-label={none ? undefined : `${t('solo.ui.picked', { n: rows.length })} · ${t('solo.ui.selectAll')}`} title={none ? undefined : t('solo.ui.selectAll')} className="solo-pick-all" onClick={() => onAll(allState !== true)}>
        <PickBox state={allState} />
        <span>{none ? t('solo.ui.selectAll') : t('solo.ui.picked', { n: rows.length })}</span>
      </button>
      <span className="sr-only" aria-live="polite">{t('solo.ui.picked', { n: rows.length })}</span>
      <div className="pick-actions">
        {(live > 0 || none) && <IconButton label={t('solo.verb.archiveLabel')} aria-disabled={none || undefined} onClick={() => act('archive')}><Icon.Archive size={16} /></IconButton>}
        {kept > 0 && <IconButton label={t('solo.verb.unarchiveLabel')} onClick={() => act('unarchive')}><Icon.Unarchive size={16} /></IconButton>}
        <IconButton label={t('common.delete')} aria-disabled={none || undefined} onClick={() => act('delete')}><Icon.Trash size={16} /></IconButton>
        <IconButton label={t('common.cancel')} shortcut="Esc" onClick={onCancel}><Icon.Close size={16} /></IconButton>
      </div>
    </div>
  );
}

// 목록·필터에 보이는 플랫폼 이름: 설정 › 에이전트 연결과 같은 이름(Claude Code·Codex·Cursor 등, ⌘K 의 에이전트 작업 줄과 같은 함수)
const agentName = agentNameOf;

/** 칩 오른쪽 클릭 메뉴: 띠에서 빼기(다시 고정) · 에이전트 연결 열기.
 * 새 작업은 목록 위 주 단추(▾ = 다른 에이전트)와 ⌘⇧N, 거르기는 칩 누르기·격자가 맡아 이 메뉴에 두지 않아요(U-043·U-044). */
function ChipMenu({ chip, at, pinned, onClose, onPin, onSettings }) {
  const { t } = useT();
  const [atEl, setAtEl] = useState(null);
  if (!chip) return null;
  const run = (fn) => () => { onClose(); fn?.(); };
  return (
    <>
      {createPortal(<span ref={setAtEl} className="ctx-anchor" aria-hidden="true" style={{ position: 'fixed', left: at.x, top: at.y, width: 0, height: 0 }} />, document.body)}
      {atEl && (
        <Menu anchor={atEl} align="left" onClose={onClose} width={230} label={t('solo.ui.chipMenu', { name: agentName(chip.id) })}>
          <div className="menu-label menu-label-plat"><AgentIcon icon={agentIconOf(chip.id)} label={agentName(chip.id)} size={13} />{agentName(chip.id)}</div>
          <MenuItem icon={pinned ? <Icon.Close size={15} /> : <Icon.Pin size={15} />} onClick={run(onPin)}>{pinned ? t('solo.ui.unstrip') : t('solo.ui.strip')}</MenuItem>
          <MenuItem icon={<Icon.Plug size={15} />} onClick={run(onSettings)}>{t('solo.ui.openConnect')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

export function SessionList({ noAgents = false, onScreen = true, onPickCount = null, shown = true, beside = false, motion = null, onMotionEnd = () => {}, resize = null, data, reading = false, wanted = true, check, defaultFolder, sel, activity = {}, waiting = new Map(), failed = {}, termByKey = new Map(), job, pickReq, onPickUsed, onPick, onPinRow = null, onJump, onNew, onNewMore, onRefresh, onManage, onStop, onSessionAct, onSettings, onToast }) {
  const { t } = useT();
  const [agentPicked, setAgent] = useState(memo.historyFilter);
  // 고른 에이전트가 연결이 끊겼으면 '전체'로 봐요(칩은 연결한 것만, 2026-12-18). 연결 상태를 받기 전에는 고른 값을 그대로 둬요.
  const agent = !agentPicked || !check || agentChoices(check).some((c) => c.id === agentPicked) ? agentPicked : '';
  const [historyView, setHistoryView] = useState(memo.historyView);
  // 막대로 채팅 목록에서 바꿔 왔으면 머리 글자만 겹쳐 흐리고 아래 내용이 올라와요(lib/listSwap.js). 목록 위 찾기 칸은 없어요(찾기는 ⌘K).
  const swapFrom = useListSwap('agent', t('nav.lists.agent'), '', shown);
  const tab = isChatPlatform(agent) ? agent : '';
  const pickAgent = (value) => { memo.historyFilter = value; setAgent(value); setPicking(null); scrollTo(0); };
  const [fold, setFold] = useState(0); // 접기·더 보기가 바뀔 때 다시 그리기
  const [picking, setPicking] = useState(null); // 선택 모드: lib/soloList.js 의 pickStart 모양
  const [menu, setMenu] = useState(null); // 세션 메뉴: { row, anchor | at }
  const [renaming, setRenaming] = useState(''); // 그 자리에서 이름을 고치는 세션
  const box = useRef(null);
  // 목록 새로고침: 목록 맨 위에서 위로 당겨서(단추 없음), ⌘R·F5 도 같아요. 작업 목록·에이전트 연결 상태·사용 한도를 함께 다시 읽어요(U-041).
  // 숨었던 목록이 다시 보일 때는 기본(60초)보다 오래된 목록이면 조용히 다시 읽어요. 고른 것을 다루는 중(job)에는 당기지 않습니다.
  const pull = usePullRefresh(onRefresh, { scrollRef: box, disabled: !onRefresh || !!job });
  // 읽는 중 표시(2026-12-21 소유자): 칸 안에는 당기는 동안의 ↻(PullRefresh)·처음 불러오기 뼈대만 두고, 읽는 동안은 통합 검색창 아래 막대 하나로 보여요
  // (lib/loadPhase.js 의 loadShow · lib/busyBar.js). 실제로 읽는 동안만 올려요: 다시 읽기(reading)와, 읽기를 시작하는 화면(wanted)에서 아직 목록이 없을 때(처음 불러오기).
  // 숨은 채 마운트된 목록(다른 화면을 보는 중, Home 의 목록 읽기 효과가 돌지 않음)은 data 가 없어도 표를 올리지 않아요(막대가 멈추지 않고 흐르지 않게).
  // 놓아서 새로 읽는 것은 당기기 훅이 따로 올려요(usePullRefresh). 막대는 300ms 안에 끝나는 읽기에는 나타나지 않고, 한 번 보이면 500ms 는 남아요.
  // 에이전트 목록은 이 Mac 의 기록을 읽어서(window.room.soloList) 서버와 끊겨도 다시 읽기가 의미 있어요. 그래서 offline 은 넘기지 않아요.
  // 위 막대가 없는 창(따로 띄운 창, 예외 곳)은 예전처럼 목록 머리 아래 막대로 보여요(당기는 동안·놓은 뒤에는 칸 안 ↻ 가 대신해 숨김).
  const hosted = useBarHosted();
  useBusyHold(hosted && loadShow({ hasData: !!data, busy: reading || (!data && wanted) }).bar);
  const indicator = loadIndicator({ hasData: !!data, pullBusy: pull.state !== 'idle', refreshing: reading });
  const headBar = useShownWhile(!hosted && indicator === 'bar') && indicator !== 'pull';
  const rows = data?.rows || [];
  // 필터 칩: 연결한 에이전트만. 새 작업 단추의 도착은 고른 에이전트, 없으면 마지막에 쓴 것(없으면 첫 칩).
  const chips = useMemo(() => agentChoices(check), [check]);
  // 칩 띠: 띠에서 뺀 에이전트(이 Mac 에만 기억, 고른 칩은 늘 보임), 좌우 넘기기 ‹ ›(양 끝 흐림), 칩 오른쪽 클릭 메뉴
  // '전체'에서 [새 작업]은 이 띠의 첫 플랫폼으로 열어요(Home 의 newChat 이 같은 값을 lib/homeAi.js readStripHidden·stripOrder 로 읽음).
  const [hidden, setHidden] = useState(() => readStripHidden());
  const setHiddenSaved = (next) => { setHidden(next); try { localStorage.setItem(STRIP_HIDDEN_KEY, JSON.stringify([...next])); } catch { /* 저장하지 못해도 이번 화면에서는 그대로 */ } };
  const stripChips = chips.filter((c) => !hidden.has(c.id) || c.id === agent);
  const stripShown = rows.length > 0 && chips.length > 0;
  const stripRef = useRef(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  const [chipMenu, setChipMenu] = useState(null); // { id, at }
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return undefined;
    const measure = () => setEdge({ l: el.scrollLeft > 2, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    const wheel = (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollBy({ left: e.deltaY }); } };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    el.addEventListener('wheel', wheel, { passive: false });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', measure); el.removeEventListener('wheel', wheel); ro?.disconnect(); };
  }, [stripChips.length, agent, stripShown]);
  const slide = (dir) => stripRef.current?.scrollBy({ left: dir * 120, behavior: scrollBehavior() });
  // 격자 메뉴·키로 고른 칩이 띠 밖(가려진 쪽)에 있으면 보이게 옆으로 밀어요(양 끝 넘기기 단추·흐림 밖으로, scroll-padding).
  // 고른 칩이 줄 밖·흐린 가장자리에 걸리면 줄만 옆으로 밀어 보여요. 요소째 보이게 하는 브라우저 스크롤은 쓰지 않아요(가상 목록까지 밀림, virtualList 시험).
  useEffect(() => {
    const el = stripRef.current;
    const chip = el?.querySelector('.solo-chip.on');
    if (!chip) return;
    const pad = parseFloat(getComputedStyle(el).scrollPaddingLeft) || 0; // 흐린 가장자리 + 화살표 자리(home.css scroll-padding-inline)
    const from = chip.offsetLeft - pad;
    const to = chip.offsetLeft + chip.offsetWidth + pad - el.clientWidth;
    if (el.scrollLeft > from) el.scrollLeft = Math.max(0, from);
    else if (el.scrollLeft < to) el.scrollLeft = to;
  }, [agent, stripShown]);
  const newTarget = newTaskTarget(check, agent, stripOrder(chips, hidden));
  // 고른 플랫폼으로 거른 것이 목록. 칩의 수는 거르기 전 것을 플랫폼마다 셉니다(platformCounts). 이름·대화 내용 찾기는 ⌘K 의 '에이전트 작업' 묶음이에요.
  const filtered = useMemo(() => (agent ? rows.filter((r) => historyAgent(r) === agent) : rows), [rows, agent]);
  const counts = useMemo(() => platformCounts(rows), [rows]);
  // 최근순·에이전트별 보기는 날짜가 바뀌는 곳에 구분 줄을 둡니다(now). 날짜는 목록을 다시 읽을 때마다 새로 셉니다.
  const now = useMemo(() => Date.now(), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => {
    const options = { closed: memo.closed, archOpen: memo.arch };
    return historyView === 'folder'
      ? sessionItems(filtered, { ...options, more: memo.more, selected: sel })
      : agentHistoryItems(filtered, { ...options, now, group: historyView });
  }, [filtered, historyView, sel, fold, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const byKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  const canPick = useCallback((key) => { const r = byKey.get(key); return !!r && !pickBlock(r); }, [byKey]);
  const scope = useMemo(() => ({ tab, agent, query: '', archived: null }), [tab, agent]);
  const picked = useMemo(() => pickedRows(picking, rows, scope, (r) => canPick(r.key)), [picking, rows, scope, canPick]);
  // 선택 모드의 고른 수를 Home 에 알려 오른쪽 빈 칸이 '선택한 작업 N개'를 보이게 해요(선택 모드가 아니면 null).
  const pickCount = picking ? picked.length : null;
  useEffect(() => { onPickCount?.(pickCount); }, [pickCount, onPickCount]);
  useEffect(() => () => onPickCount?.(null), [onPickCount]);
  // ---- 가상 목록: 보이는 줄(과 위아래 여유)만 그립니다. 줄 높이는 그린 뒤 재서 기억하고(lib/virtualList.js), 재기 전에는 어림값을 씁니다.
  // 그려진 줄은 흐름(앞 줄 높이 누적)으로 쌓아 서로 겹치지 않고, 잰 값은 위아래 여백(스크롤 길이)과 보이는 범위 계산에만 씁니다.
  const heights = memo.heights;
  heights.mode(picking ? 'pick' : ''); // 선택 모드는 체크 상자로 이름 칸이 좁아 줄 높이를 따로 기억
  const [ver, setVer] = useState(0); // 잰 높이가 바뀌면 올려 위치를 다시 셈
  const [view, setView] = useState({ top: memo.top, height: 800 });
  const [focusId, setFocusId] = useState(''); // 포커스가 있는 줄(화면 밖으로 스크롤해도 그려 두어 포커스를 잃지 않게)
  const lay = useMemo(() => layout(items, (it, i) => heights.get(it, i)), [items, ver, !!picking]); // eslint-disable-line react-hooks/exhaustive-deps
  const indexOf = useMemo(() => new Map(items.map((it, i) => [it.id, i])), [items]);
  const nav = useMemo(() => items.flatMap((it, i) => (it.type === 'day' || it.type === 'pinned' ? [] : [i])), [items]); // 고정한 세션 머리는 설명 줄이라 키보드 이동 대상에서 뺌
  const layRef = useRef(lay);
  layRef.current = lay;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const frame = useRef(0);
  const bump = () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; setVer((v) => v + 1); }); };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // 줄 높이 재기: 그려진 줄마다 ResizeObserver(소수점 그대로). 흐름으로 쌓인 줄 가운데 보이는 곳보다 위의 줄 높이가 바뀌면
  // 그 아래가 이미 그만큼 밀렸으므로, 같은 그리기 안에서 스크롤을 옮겨 보던 줄이 제자리에 있게 합니다.
  const ro = useMemo(() => (typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
    let moved = 0;
    let changed = false;
    for (const e of entries) {
      const id = e.target.dataset.vid;
      const i = id === undefined ? -1 : itemsRef.current.findIndex((it) => it.id === id);
      if (i < 0 || !e.target.isConnected) continue;
      const h = e.borderBoxSize?.[0]?.blockSize ?? e.target.getBoundingClientRect().height;
      // 목록이 숨으면(채팅 목록으로 바꿈, display:none) 줄 높이가 0 으로 알려 와요. 그 값은 버려 돌아왔을 때 스크롤이 밀리지 않게.
      if (!h) continue;
      const d = heights.set(itemsRef.current[i], h, i);
      if (!d) continue;
      changed = true;
      if (box.current && e.target.dataset.flow && e.target.getBoundingClientRect().top < box.current.getBoundingClientRect().top) moved += d;
    }
    if (moved && box.current) box.current.scrollTop += moved;
    if (changed) bump();
  })), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ro?.disconnect(), [ro]);
  const measure = useCallback((el) => { if (!el || !ro) return undefined; ro.observe(el); return () => ro.unobserve(el); }, [ro]);
  // 지금 그려진 줄을 모두 다시 재어 넣음(폭이 바뀌어 기억을 비운 직후: 크기가 그대로인 줄은 ResizeObserver 가 다시 알리지 않으므로)
  const remeasure = () => {
    const el = box.current;
    if (!el) return 0;
    const at = new Map(itemsRef.current.map((it, i) => [it.id, i]));
    return heights.remeasure([...el.querySelectorAll('.vrow[data-vid]')].map((r) => { const i = at.get(r.dataset.vid); return [itemsRef.current[i], i, r.getBoundingClientRect().height]; }));
  };
  // 목록 칸의 크기: 높이는 보이는 범위에, 폭은 이름 줄 수에 영향(폭이 바뀌면 잰 높이를 버리고, 그려진 줄은 곧바로 다시 잼)
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    el.scrollTop = memo.top;
    const sync = () => { if (!el.clientWidth) return; /* 숨은 동안(폭 0)은 잰 높이·보이는 범위를 그대로 둬요 */ if (heights.setWidth(el.clientWidth)) { remeasure(); bump(); } setView({ top: el.scrollTop, height: el.clientHeight }); };
    sync();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const r = new ResizeObserver(sync);
    r.observe(el);
    return () => r.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const scrollFrame = useRef(0);
  const onScroll = (e) => {
    memo.top = e.currentTarget.scrollTop;
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => { scrollFrame.current = 0; if (box.current) setView({ top: box.current.scrollTop, height: box.current.clientHeight }); });
  };
  const scrollTo = (top) => { if (box.current) { box.current.scrollTop = top; memo.top = top; setView({ top, height: box.current.clientHeight }); } };
  // 줄로 옮기기: 위치 계산으로 그 줄이 보이게 스크롤한 뒤(브라우저의 자동 스크롤 대신), 그려지면 포커스를 둡니다.
  const pendingFocus = useRef('');
  const goTo = (i, { focus = true, align = 'nearest' } = {}) => {
    const it = items[i];
    if (!it) return;
    scrollTo(scrollFor(lay.offsets, i, { top: box.current?.scrollTop || 0, height: box.current?.clientHeight || view.height, align }));
    if (focus) { pendingFocus.current = it.id; setFocusId(it.id); }
  };
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id || !box.current) return;
    const el = box.current.querySelector(`[data-vid="${CSS.escape(id)}"] [data-nav]`);
    if (el) { pendingFocus.current = ''; el.focus({ preventScroll: true }); }
  });
  // 고른 세션이 바뀌면(새 세션·갈래·다른 곳에서 고름) 그 줄이 보이게 합니다(위치 계산으로).
  const lastSel = useRef(sel);
  useEffect(() => {
    if (lastSel.current === sel) return;
    const i = indexOf.get(sel);
    // 새 대화·갈래는 목록이 다시 읽혀야 줄이 생깁니다. 줄을 찾았을 때만 처리한 것으로 적어, 줄이 생기면 그때 옮깁니다.
    if (i === undefined || !box.current) return;
    lastSel.current = sel;
    const top = box.current.scrollTop;
    if (lay.offsets[i] < top || lay.offsets[i + 1] > top + box.current.clientHeight) goTo(i, { focus: false, align: 'center' });
  }, [sel, indexOf]); // eslint-disable-line react-hooks/exhaustive-deps
  // 탭·검색을 바꾸면 전체 선택은 끝냅니다(보이지 않는 세션이 선택된 채로 남지 않게). 탭을 바꾸면 선택 모드도 끝냅니다.
  useEffect(() => { setPicking(null); }, [tab]);
  // 일괄 보관·삭제가 실제로 시작되면(확인 뒤 첫 진행) 선택 모드를 끝냅니다. 도는 동안에도 줄을 눌러 다른 세션을 열 수 있게.
  const jobStarted = !!job && job.done > 0;
  useEffect(() => { if (jobStarted) setPicking(null); }, [jobStarted]);
  // 선택 모드는 Esc(어디에 포커스가 있든)와 다른 화면으로 가기(채팅 목록으로 바꿈·홈·채널)로 끝나요(U-045).
  useEscape(() => setPicking(null), !!picking);
  useEffect(() => { if (!onScreen || !shown) setPicking(null); }, [onScreen, shown]);
  // 대화 머리 줄의 세션 메뉴에서 "선택"을 고름: 그 세션을 선택한 채 선택 모드로
  // 대화 머리 줄의 '선택' 요청은 한 번만 씁니다(남겨 두면 목록을 다시 열 때마다 선택 모드가 다시 켜짐).
  useEffect(() => { if (pickReq?.key) { setPicking(pickStart(canPick(pickReq.key) ? [pickReq.key] : [], pickReq.key)); onPickUsed?.(); } }, [pickReq]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (set, key) => { if (set.has(key)) set.delete(key); else set.add(key); setFold((n) => n + 1); };
  // Shift 범위의 순서: 화면에 그려진 줄이 아니라 목록 전체의 순서(가상 목록이라 화면 밖의 줄도 셈)
  const order = () => items.flatMap((it) => (it.type === 'row' ? [it.row.key] : []));
  const focusRow = (key) => { const i = indexOf.get(key); if (i !== undefined) goTo(i); };
  // 줄이 쓰는 처리 함수(ref 로 넘겨 줄마다 다시 그리지 않음)
  const ev = useRef({});
  ev.current = {
    pick: (row, e, pin = false) => {
      // 그냥 누르면 미리보기 탭, ⌘클릭·가운데 클릭(pin)은 고정 탭으로 열어요(U-060).
      if (!picking) { onJump?.(null); return onPick(row, { pin: pin || !!(e?.metaKey || e?.ctrlKey) }); } // 목록에서 연 작업은 ⌘K 로 찾은 자리로 옮겨 가지 않아요
      setPicking((cur) => (e?.shiftKey ? pickRange(cur, row.key, order(), canPick) : pickToggle(cur, row.key, canPick)));
      return undefined;
    },
    // 두 번 누르면 미리보기 탭을 고정 탭으로(U-060)
    pin: (row) => { if (!picking) onPinRow?.(row.key); },
    menu: (row, where) => setMenu({ row, ...where }),
    rename: async (row, value, { blur = false } = {}) => {
      setRenaming('');
      if (!blur) focusRow(row.key);
      if (value === null) return undefined;
      const next = String(value || '').trim();
      if (!next || next === sessionName(row)) return undefined;
      try {
        await window.room.soloRename(row.key, next, row.id);
        return true;
      } catch (e) {
        onToast(e.message, null, 'error');
        return false;
      }
    },
  };
  const act = (id, row) => {
    if (id === 'rename') return setRenaming(row.key);
    if (id === 'pick') return setPicking(pickStart(canPick(row.key) ? [row.key] : [], row.key));
    return onSessionAct(id, row);
  };
  // 키보드: ↑↓ 줄 사이 이동, Home·End 처음·끝, 묶음 머리에서 ← 접기·→ 펴기, 세션 줄에서 ← 그 묶음 머리로. 선택 모드에서는 Space 로 선택, Esc 로 끝.
  // 가상 목록이라 줄 번호(목록 전체)로 셉니다. 옮길 줄이 화면 밖이면 위치 계산으로 스크롤한 뒤 포커스합니다.
  const onKeyDown = (e) => {
    if (picking && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPicking(null); return; }
    const el = document.activeElement?.closest?.('[data-nav]');
    const wrap = el?.closest('[data-vid]');
    if (!el || !wrap || !box.current?.contains(el)) return;
    const at = indexOf.get(wrap.dataset.vid);
    const i = nav.indexOf(at);
    if (i < 0) return;
    const kind = el.dataset.nav;
    if (picking && kind === 'row' && e.key === ' ') {
      e.preventDefault();
      const row = byKey.get(el.dataset.key);
      if (row) setPicking((cur) => (e.shiftKey ? pickRange(cur, row.key, order(), canPick) : pickToggle(cur, row.key, canPick)));
      return;
    }
    // Delete·⌘⌫: 줄의 메뉴에 있는 삭제와 같게(확인 창을 거침). 선택 모드에서는 고른 것을.
    if (kind === 'row' && (e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey))) {
      e.preventDefault();
      const row = byKey.get(el.dataset.key);
      if (busyAll || !row) return;
      if (picking) pickAction('delete'); else act('delete', row);
      return;
    }
    const open = el.getAttribute('aria-expanded') === 'true';
    // 세션 줄의 ← 는 그 묶음 머리로(세션이 하나뿐이라 머리 없이 한 줄인 폴더는 갈 곳이 없음)
    const head = kind === 'row' && !el.dataset.compact ? nav.slice(0, i).map((x) => items[x].type).lastIndexOf('group') : -1;
    const t = navTarget({ key: e.key, index: i, count: nav.length, kind, open, groupIndex: head });
    if (!t) return;
    e.preventDefault();
    if (t.toggle) toggle(kind === 'arch' ? memo.arch : memo.closed, el.dataset.fold);
    else if (t.focus === 0) { scrollTo(0); goTo(nav[0]); } // 맨 위(위의 날짜 구분 줄까지 보이게)
    else goTo(nav[t.focus]);
  };
  // 쓸 수 없는 플랫폼의 설치·로그인 안내는 그 플랫폼 탭을 골랐을 때만 둡니다(전체에서는 쓰지 않는 AI 안내가 늘 떠 있지 않게).
  // 세션 목록을 읽지 못한 오류는 전체에서도 보입니다.
  const notes = CHAT_PLATFORM_IDS.filter((k) => check?.[k]?.connected).map((k) => ({ k, s: aiCheckLabel(check && (check[k] || { available: false }), agentName(k)), error: data?.errors?.[k] || '' }))
    .filter((x) => (tab ? tab === x.k && (!x.s.ok || x.error) : !!x.error && x.s.ok));
  // 읽지 못한 목록은 한 줄(누르면 다시 읽기). 여럿이 같은 까닭이면 이름을 늘어놓지 않아요.
  const unread = notes.filter((x) => x.s.ok);
  const unreadWhy = new Set(unread.map((x) => x.error));
  const readAgain = () => onRefresh?.();
  const busyAll = !!job;
  const pickState = (row) => (!picking ? undefined : !canPick(row.key) ? 'no' : isPicked(picking, row.key) ? 'on' : 'off');
  const pickAction = (action) => picked.length > 0 && onManage(action, picked, { after: () => setPicking(null), pick: picking, scope });
  // 폴더 묶음의 모두 보관·삭제: 그 묶음을 범위(탭·검색·보관 여부·폴더)로 보냅니다.
  const groupAll = (action, it) => {
    const archived = it.fold.startsWith('arch|');
    // 보이는 묶음과 같은 범위: 플랫폼으로 거르지 않았으면 그 폴더의 모든 플랫폼
    return onManage(action, it.rows, { scope: { tab, agent, query: '', archived, folder: it.cwd, skipPinned: !archived } });
  };
  // 그릴 줄: 보이는 범위와, 포커스·메뉴·이름 고치기 중인 줄(화면 밖이어도 그려 두어 포커스·입력을 잃지 않게)
  const range = visibleRange(lay.offsets, { top: view.top, height: view.height });
  const keep = [focusId, menu?.row.key, renaming].map((id) => indexOf.get(id)).filter((i) => i !== undefined && (i < range.start || i > range.end));
  const slice = sliceRows(lay.offsets, range, keep);
  const loadingRows = !data || (!items.length && (agent ? !!data.waiting?.includes(agent) : listLoading(data))); // 고른 플랫폼을 아직 읽는 중
  const arrival = useArrivals(items.map((it) => it.id), !!data);
  // 새 답·새 대화로 줄 순서가 바뀌거나 줄이 보관·삭제로 빠지면 남은 줄이 새 자리로 미끄러집니다(lib/listMotion.js 의 useFlip).
  // 가상 목록이라 그려진 줄이 아니라 전체 줄 차례가 바뀔 때만 움직입니다(스크롤로 줄을 바꿔 그리거나 높이를 다시 잴 때는 그대로).
  useFlip(box, '.vrow[data-vid]', 'data-vid', items.map((it) => it.id).join('\n'), !motion);
  useSlideThumb(box, { item: '.solo-row.on', variant: 'row' }); // 고른 줄 바탕이 미끄러져 옮겨 감(lib/slideThumb.js)
  const renderItem = (it) => {
    if (it.type === 'row') return <SessionRow key={it.id} row={it.row} providerLabel={it.row.model ? agentName(historyAgent(it.row)) + ' · ' + it.row.model : agentName(historyAgent(it.row))} compact={!!it.compact} home={data?.home || ''} active={it.row.key === sel} busy={!!activity[it.row.key]} queued={!!activity[it.row.key]?.slotWait} wait={waiting.get(it.row.key) || ''} failed={failed[it.row.key] || ''} term={termByKey.get(it.row.key) || null} pick={pickState(it.row)} editing={renaming === it.row.key} menuOpen={menu?.row.key === it.row.key} ev={ev} />;
    if (it.type === 'day') return <div className="solo-day">{it.label}</div>;
    if (it.type === 'more') return <button key={it.id} type="button" data-nav="more" className="solo-more" onClick={() => toggle(memo.more, it.fold)}>{t('solo.ui.moreRows', { n: it.rest })}</button>;
    if (it.type === 'ai') {
      return (
        <button key={it.id} type="button" data-nav="ai" data-fold={it.fold} className="solo-platform" aria-expanded={it.open} onClick={() => toggle(memo.closed, it.fold)}>
          {<Icon.Chevron open={it.open} size={12} />}<span className={`solo-ai ${it.ai || it.agent}`}><AgentIcon icon={agentIconOf(it.agent || it.ai)} label={agentName(it.agent || it.ai)} size={12} />{agentName(it.agent || it.ai)}</span><span className="grow" /><span className="solo-group-n">{num(it.count)}</span>
        </button>
      );
    }
    if (it.type === 'arch') {
      return (
        <button key={it.id} type="button" data-nav="arch" data-fold={it.fold} className="solo-platform solo-arch" aria-expanded={it.open} onClick={() => toggle(memo.arch, it.fold)}>
          {<Icon.Chevron open={it.open} size={12} />}<Icon.Archive size={13} />
          <span className="solo-group-name">{t('solo.ui.archived')}</span><span className="grow" /><span className="solo-group-n">{num(it.count)}</span>
        </button>
      );
    }
    if (it.type === 'pinned') {
      return <div key={it.id} className="solo-platform solo-pinned" role="heading" aria-level="2">
        <Icon.Pin size={13} /><span className="solo-group-name">{t('solo.ui.pinned')}</span><span className="grow" /><span className="solo-group-n">{num(it.count)}</span>
      </div>;
    }
    return <GroupHead key={it.id} it={it} home={data?.home} archived={it.fold.startsWith('arch|')} disabled={busyAll || !!picking} onToggle={() => toggle(memo.closed, it.fold)} onAll={groupAll} />;
  };
  return (
    // motion: 여닫기 움직임 단계. 닫는 동안에는 누를 수 없고 읽기 프로그램·Tab 에서 빠집니다(대화 목록과 같음).
    <aside className={`solo-list${motion ? ` list-${motion}` : ''}${swapFrom ? ' list-swap-in' : ''}`} inert={motion === 'closing' || undefined} aria-hidden={motion === 'closing' || undefined} aria-label={t('solo.ui.listAria')} onAnimationEnd={onListAnimEnd(onMotionEnd)}>
      {/* 머리: 대화 목록과 같은 부품(ListHead)·같은 자리. 제목을 누르면 목록 맨 위로(Home 키와 같음). 오른쪽 '정렬과 보기'는 대화 목록과 같은 자리·아이콘으로
          보기(최근순·에이전트별·폴더별)를 고르고, 구분선 아래 여러 작업 선택(선택 중이면 끝내기). 목록 새로 고침은 맨 위에서 당겨서 합니다(PullRefresh). */}
      <ListHead title={t('nav.lists.agent')} label={t('nav.lists.agent')} onTitle={() => { scrollTo(0); setFocusId(''); }} from={swapFrom}>
        <Select value={historyView} aria-label={t('nav.sort.label')} menuWidth={280}
          trigger={({ expanded, toggle }) => <IconButton label={t('nav.sort.label')} aria-haspopup="menu" aria-expanded={expanded} active={expanded} onClick={(e) => toggle(e.currentTarget)}><Icon.Sort2 size={15} /></IconButton>}
          footer={(close) => <MenuItem icon={<Icon.Select size={16} />} disabled={!picking && (busyAll || !filtered.length)} onClick={() => { close(); setPicking(picking ? null : pickStart()); }}>{picking ? t('solo.ui.endPick') : t('solo.ui.pickMany')}</MenuItem>}
          options={[{ value: 'recent', label: t('solo.ui.byRecent') }, { value: 'agent', label: t('solo.ui.byAgent') }, { value: 'folder', label: t('solo.ui.byFolder') }]}
          onChange={(value) => {
            memo.historyView = value;
            setHistoryView(value);
            scrollTo(0);
          }} />
      </ListHead>
      {/* 위 막대가 없는 창(따로 띄운 창)만: 이미 목록이 있는 동안 다시 읽을 때 머리 아래 선 위에 가는 막대(motion.css 의 .solo-list > .load-bar, 예외 곳은 지금 표시 그대로) */}
      {!hosted && data && <div className={`load-bar${headBar ? ' on' : ''}`} aria-hidden="true" />}
      {/* 새 작업: 대화 칸의 '새 대화' 줄과 같은 모양(앞에 연필 + '새 작업' + ▾ 만). 창 없이 오른쪽 칸에 새 작업 시작 화면을 바로 열어요(Home 의 newChat, 2026-12-15 소유자 결정).
          갈 곳(아래 거르기로 고른 플랫폼, '전체'면 '에이전트 선택')과 단축키 ⌘⇧N 은 말풍선으로만 보여요.
          ⌄ 는 거르기와 상관없이 플랫폼 고르기를 펼친 채로 열어요(이번만 다른 에이전트). */}
      {/* 연결한 에이전트가 없으면 새 작업 단추를 숨기고, 가운데 빈 칸의 [에이전트 연결] 하나로 안내해요(U-043). */}
      {!noAgents && <div className="solo-new2" role="group" aria-label={t('solo.newTask')}>
        <Tip text={newTarget ? t('solo.ui.newWith', { name: agentName(newTarget) }) : t('solo.newTask')} kbd="⌘⇧N" className="solo-new2-tip">
          {(id) => <button type="button" className="solo-new2-main" aria-describedby={id} aria-keyshortcuts="Meta+Shift+N" onClick={(e) => onNew(e.currentTarget)}>
            <Icon.Edit size={15} /><b>{t('solo.newTask')}</b>
          </button>}
        </Tip>
        <button type="button" className="solo-new2-more" aria-label={t('solo.ui.newOther')} title={t('solo.ui.newOtherOnce')} onClick={() => onNewMore(agent)}><Icon.Down size={13} /></button>
      </div>}
      {/* 작업이 없거나 고를 에이전트가 없으면 칩 줄([전체]·격자)을 숨겨요(거를 것이 없음). */}
      {stripShown && (
        <div className="solo-strip" role="group" aria-label={t('solo.ui.filterAria')}>
          <div className="solo-strip-vp">
            <button type="button" className={`solo-snav l${edge.l ? ' can' : ''}`} aria-label={t('solo.ui.left')} tabIndex={edge.l ? 0 : -1} onClick={() => slide(-1)}><Icon.Left size={13} /></button>
            {/* 고른 칩의 흰 받침은 하나가 칩 사이를 미끄러져요(ui/slide.jsx, 설정 › 화면 › 밝기와 같은 움직임). 고른 칩이 넓어지며 수를 보이는 동안에도 따라가요. */}
            <SlideGroup className={`solo-strip-sc${edge.l ? ' mid-l' : ''}${edge.r ? '' : ' end'}`} data-strip ref={stripRef}>
              {/* 고른 칩만 넓어지며 수를 보여요(전체 170 · [아이콘] 42, 2026-12-15 소유자 결정). 고르지 않은 칩은 아이콘만, 수는 말풍선·읽기 이름으로. 검색 중이면 찾은 작업 수 */}
              <button type="button" className={`solo-chip all${agent ? '' : ' on'}`} aria-pressed={!agent} aria-label={t('solo.ui.allAgentsTitle', { n: counts.all })} title={t('solo.ui.allAgentsTitle', { n: counts.all })} onClick={() => pickAgent('')}><span className="solo-chip-nm">{t('nav.allGroups')}</span><span className="solo-chip-n" aria-hidden="true">{num(counts.all)}</span></button>
              {stripChips.map(({ id }) => {
                const n = counts.by.get(id) || 0;
                const notYet = !n && !!data?.waiting?.includes(id); // 아직 읽는 중: 0 으로 보이지 않게
                const waits = rows.some((r) => historyAgent(r) === id && waiting.has(r.key));
                return (
                  <button key={id} type="button" className={`solo-chip${agent === id ? ' on' : ''}`} aria-pressed={agent === id} aria-label={notYet ? agentName(id) : t('solo.ui.groupAria', { name: agentName(id), n })} title={notYet ? agentName(id) : `${agentName(id)} · ${t('solo.ui.tasksN', { n })}`} onClick={() => pickAgent(agent === id ? '' : id)}
                    onContextMenu={(e) => { e.preventDefault(); setChipMenu({ id, at: { x: e.clientX, y: e.clientY } }); }}>
                    <AgentIcon icon={agentIconOf(id)} label={agentName(id)} size={16} />
                    {waits && <i className="solo-chip-st" aria-hidden="true" />}
                    {!notYet && <span className="solo-chip-n" aria-hidden="true">{num(n)}</span>}
                    <span className="solo-cp" role="button" aria-label={t('solo.ui.newWith', { name: agentName(id) })} title={t('solo.ui.newWith', { name: agentName(id) })} onClick={(e) => { e.stopPropagation(); onNew(e.currentTarget, id); }}><Icon.Plus size={10} /></span>
                  </button>
                );
              })}
            </SlideGroup>
            <button type="button" className={`solo-snav r${edge.r ? ' can' : ''}`} aria-label={t('solo.ui.right')} tabIndex={edge.r ? 0 : -1} onClick={() => slide(1)}><Icon.Right size={13} /></button>
          </div>
          <Select variant="quiet" size="sm" aria-label={t('solo.ui.viewAll')} value={agent} menuWidth={240}
            trigger={({ expanded, toggle }) => <IconButton className="solo-all" label={t('solo.ui.viewAll')} aria-haspopup="menu" aria-expanded={expanded} active={expanded} onClick={(e) => toggle(e.currentTarget)}><Icon.Grid size={14} /></IconButton>}
            options={[{ value: '', label: t('solo.ui.allAgents'), icon: <Icon.Bot size={14} /> }, ...chips.map(({ id }) => ({ value: id, label: agentName(id), icon: <AgentIcon icon={agentIconOf(id)} label={agentName(id)} size={14} /> }))]}
            onChange={pickAgent} />
        </div>
      )}
      {chipMenu && <ChipMenu chip={chips.find((c) => c.id === chipMenu.id)} at={chipMenu.at} pinned={!hidden.has(chipMenu.id)} onClose={() => setChipMenu(null)}
        onSettings={onSettings}
        onPin={() => { const next = new Set(hidden); if (next.has(chipMenu.id)) next.delete(chipMenu.id); else next.add(chipMenu.id); setHiddenSaved(next); if (agent === chipMenu.id && next.has(chipMenu.id)) pickAgent(''); }} />}
      {picking && !job && <PickBar rows={picked} allState={pickAllState(picking, picked.length)} onAll={(on) => setPicking((cur) => pickAll(cur, on))} onCancel={() => setPicking(null)} onAction={pickAction} />}
      <div className={`solo-rows${picking ? ' picking' : ''}`} ref={box} onKeyDown={onKeyDown} onScroll={onScroll} onFocus={(e) => { const id = e.target.closest?.('[data-vid]')?.dataset.vid; if (id && id !== focusId) setFocusId(id); }}>
        <PullRefresh pull={pull} />
        {[...unreadWhy].map((error) => {
          const names = unread.filter((x) => x.error === error).map((x) => agentName(x.k));
          return <FailRow key={error} local text={names.length > 1 ? t('solo.ui.listReadFailed', { error }) : t('solo.ui.listReadFailedOf', { name: names[0], error })} onRetry={readAgain} />;
        })}
        {notes.filter((x) => !x.s.ok).map(({ k, s }) => (
          <div key={k} className="solo-note" role="status">
            <b><AgentIcon icon={agentIconOf(k)} label={agentName(k)} size={13} />{agentName(k)}</b>
            <span>{sentenceLines(s.help || `${s.text}.`)}</span>
          </div>
        ))}
        {/* 불러오는 중: 글자 한 줄 대신 은은한 뼈대 줄(멈춘 것처럼 보이지 않게). 화면 읽기에는 글로 알려 줍니다. */}
        {/* 실제 줄과 같은 모양(아이콘 · 제목 · 폴더 줄 · 시각)의 뼈대예요. 300ms 뒤부터 빛이 위에서 아래로 차례로 지나가요(loading.css 의 .sk). */}
        {loadingRows && <div className="solo-skeleton" role="status" aria-label={t('solo.ui.loading')}>{[0, 1, 2, 3, 4].map((i) => <span key={i} className="solo-skeleton-row" style={{ '--sk-i': i }}><i className="sk" /><span><b className="sk" /><em className="sk" /></span><s className="sk" /></span>)}</div>}
        {!loadingRows && items.length === 0 && !unread.length && (!agent
          // 빈 목록: 새 작업은 목록 위 '새 작업' 입구 하나로 열어요(빈 칸에 같은 단추를 또 두지 않음, 2026-12 소유자 결정). 에이전트가 없으면 가운데 빈 칸의 [에이전트 연결] 하나만(U-043).
          ? <div className="side-empty">{t('solo.ui.noTasks')}</div>
          : (() => { const nm = agentName(agent); return (
            // 왼쪽 목록의 빈 안내는 어디서나 side-empty 글 + 필요하면 btn sm 하나(Mac 보고 #18)
            <div className="side-empty side-first">
              <span>{t('solo.ui.noneWith', {
                name: nm,
                josa: josa(nm, '와', '과'), // hangul-ok: phase 4.4 (josa arg of the core helper)
              })}</span>
              <span>{t('solo.ui.startOne')}</span>
            </div>); })())}
        {items.length > 0 && (
          // 보이는 범위의 줄은 흐름으로 쌓고(첫 줄 자리는 위 여백 slice.pad), 범위 밖에 그려 둘 줄만 제자리에 절대 위치로 둡니다.
          <div className="vlist" style={{ height: lay.total, paddingTop: slice.pad }}>
            {slice.rows.map(({ i, flow }) => {
              const it = items[i];
              const enter = arrival(it.id); // 불러오기를 기다린 뒤 온 줄·새로 생긴 줄만 차례로 떠오름(lib/arrivals.js)
              return <div key={it.id} className={`vrow${flow ? '' : ' vrow-kept'}${enter ? ` ${enter.className}` : ''}`} data-vid={it.id} data-flow={flow || undefined} ref={measure} style={flow ? enter?.style : { top: lay.offsets[i], ...enter?.style }}>{renderItem(it)}</div>;
            })}
          </div>
        )}
      </div>
      {menu && (
        <SessionMenu target={menuTarget(menu.row, !!activity[menu.row.key])} anchor={menu.anchor} at={menu.at} working={!!activity[menu.row.key]} wait={waiting.get(menu.row.key) || ''} job={busyAll} beside={beside}
          onClose={() => setMenu(null)} onAct={(id) => act(id, menu.row)} />
      )}
      {job ? (
        <div className="solo-list-foot solo-job" role="status">
          <span className="grow">{t('solo.ui.jobProgress', { verb: t(`solo.verb.${job.action}`), action: job.action, total: job.total, done: job.done })}</span>
          <button type="button" className="btn sm" disabled={job.stopping} onClick={onStop}>{t('solo.ui.stop')}</button>
        </div>
      ) : null}
      {resize}
    </aside>
  );
}

// 목록 줄 → 세션 메뉴의 대상
const menuTarget = (row, busy = false) => ({ key: row.key, unreadReply: row.unreadReply, pinned: !!row.pinned, ai: row.ai, model: row.model, name: sessionName(row), has: !!row.id && !row.fresh, hasLocalTranscript: row.hasLocalTranscript, channel: row.channel || null, archived: !!row.archived, elsewhere: !!row.elsewhere, busy: !!row.busy || busy });

// ---------- 고른 세션의 대화

const resumeDone = (id) => tNow(`solo.ui.resume.${id}`);

// renderWorkspace(channel): 목록 줄이 없어(목록을 읽기 전 되살린 탭) 세션 정보로 채널 작업 공간 세션임을 알았을 때 그 탭(WorkspaceTab)을 그려요.
const NO_IMPORT = [];
function SoloView({ onFindTask = null, skey, row, unreadJump, obscured, visible = false, paneShown = true, jump = null, check, activity, approvals, approvalFocus, usageWarnAt, draftKey, draftKeyOf, listOpen, busyJob, infoMode = 'dock', onInfoOpen = null, onSideOpen = null, defaultFolder, onShowList, onOpenAi, onOpenKey = null, onOpenTerminal = null, onSwitched, onSessionAct, onPickHere, onNewAt, onSwitchAi = null, pickAi = 0, onPickAiUsed = null, onImport = null, noImport = NO_IMPORT, onSettings = null, onForgetFolder = null, tabName = '', slotAsks = null, onRecheck = null, onCheck = null, onToast, focused, onRenamed, renderWorkspace = null }) {
  const { t } = useT();
  const viewRef = useRef(null);
  const desk = useContext(TerminalContext);
  // 글을 보내면(대화·끼어들기·셸) 그 작업의 미리보기 탭은 고정 탭이 돼요(U-060, lib/sessionDesk.js).
  const pinRef = useRef(null);
  pinRef.current = desk?.pin || null;
  const api = useMemo(() => {
    const base = soloAi(skey);
    const pinned = (fn) => (...args) => { pinRef.current?.(skey); return fn(...args); };
    return { ...base, chat: pinned(base.chat), steer: pinned(base.steer), shell: pinned(base.shell) };
  }, [skey]);
  // 숨은 탭(display: none)에서는 진행을 받아만 두고 다시 그리지 않아요(다시 보이면 한 번에, PERF-w7).
  const log = useAiLog(api, { paused: !paneShown, store: true });
  const [info, setInfo] = useState(null);
  const tabRef = useRef(tabName); // 작업을 더 찾을 수 없을 때(다른 곳에서 지움) 머리에 남길 마지막 이름
  tabRef.current = tabName;
  // 작업 정보 칸이 이 Mac 의 폴더에서 읽은 git 상태(SessionInfo readGit). 읽은 뒤에는 머리 줄 브랜치도 같은 값을 써서
  // 정보 칸이 'git 저장소가 아니에요'인데 머리에 기록 속 브랜치가 남는 일이 없게 해요(U-048). 읽기 전에는 기록의 브랜치.
  const [gitSeen, setGitSeen] = useState(null);
  const [hist, setHist] = useState(() => memo.history.get(skey) || null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [edit, setEdit] = useState(null); // 고치는 중인 세션 이름
  const [menu, setMenu] = useState(null);
  const [infoOpen, toggleInfo] = useInfoPane(skey, infoMode, focused, onInfoOpen);
  // 변경 사항 창(ReviewPane): 작업 정보 칸과 같은 자리에 둘 중 하나만. 이 창을 열면 작업 정보 칸을 잠깐 내리고(기억한 열림은 그대로),
  // 작업 정보 칸을 다시 열면(⌘I·단추) 이 창을 닫아요.
  const [reviewReq, closeReview] = useReviewPane(skey);
  useEffect(() => { if (reviewReq) hideInfoPane(skey); }, [reviewReq?.n, skey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 보조 에이전트 상세 창(설계 agent-activity P4·D1): 같은 오른쪽 자리. 열면 작업 정보 칸을 내리고, 변경 사항 창이 열려 있는 동안은 그 아래에 있다가 닫히면 다시 보여요.
  const [agentReq, closeAgent] = useAgentPane(skey);
  useEffect(() => { if (agentReq) hideInfoPane(skey); }, [agentReq?.n, skey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 파일 칸(확정 시안 2): 같은 자리. 보조 에이전트 칸에서 연 파일은 [뒤로]로 그 칸에 돌아가고, 닫기는 둘 다 닫아요.
  const [fileReq, closeFile] = useFilePane(skey);
  useEffect(() => { if (fileReq) hideInfoPane(skey); }, [fileReq?.n, skey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 옆 칸이 열려 있는지를 알려 이 칸의 최소 너비에 더해요(Home paneMin). 처음 그릴 때(다른 탭에서 돌아옴)와 사람이 방금 연 것을 갈라요. 그려지기 전에 알려야 겹쳤다가 나란히 놓이는 장면이 보이지 않아요.
  const sideKind = reviewReq ? 'review' : fileReq ? 'file' : agentReq ? 'agent' : '';
  const sideTold = useRef(null);
  useLayoutEffect(() => { onSideOpen?.(sideKind, sideTold.current === skey); sideTold.current = skey; }, [sideKind, skey]); // eslint-disable-line react-hooks/exhaustive-deps
  const infoWas = useRef(infoOpen);
  useEffect(() => { if (infoOpen && !infoWas.current && reviewReq) closeReview(); if (infoOpen && !infoWas.current && agentReq) closeAgent(); if (infoOpen && !infoWas.current && fileReq) closeFile(); infoWas.current = infoOpen; }, [infoOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // 칸 안에서 닫으면(Esc·칸 머리의 토글) 포커스를 대화 머리의 '대화 정보 열기' 단추로 돌려줍니다.
  const closeInfo = () => { toggleInfo(); requestAnimationFrame(() => viewRef.current?.querySelector('.solo-head button[data-info-toggle]')?.focus()); };
  const working = !!activity;
  const ai = info?.ai || row?.ai || parseSolo(skey)?.ai || '';
  // ACP 대화(Cursor·Copilot 등): 갈래·되감기·곁 질문·터미널로 보기가 없어 그 단추를 두지 않습니다(AiChat 도 같은 까닭으로 숨김).
  const acp = isAcpPlatform(ai);
  const providerLabel = providerDisplayName(ai, check, info?.model);

  // 세션 정보(이름·폴더·이어 갈 수 있는지): 세션을 바꿨을 때, 일이 끝났을 때, 메인이 바뀌었다고 알릴 때 다시 읽습니다.
  useEffect(() => {
    let alive = true;
    const read = () => window.room.soloInfo(skey).then((x) => {
      if (!alive) return;
      setInfo(x);
      if (x.custom && !x.has && x.name) onRenamed?.(x.name);
    }).catch((e) => alive && setInfo({ key: skey, ai, name: tabRef.current, cwd: '', has: false, blocked: e.message, lost: e.code === 'task_gone' }));
    read();
    const off = window.room.onSoloSession?.((p) => { if (p?.key === skey) read(); });
    return () => { alive = false; off?.(); };
  }, [skey, working, defaultFolder, row?.cwd]); // eslint-disable-line react-hooks/exhaustive-deps

  // 지난 대화: 처음 열 때 최근 쪽을 읽어 두고(채널에 다녀와도 그대로), 위로 올리면 앞쪽을 더 읽습니다.
  const stamp = row?.at || 0;
  // 머리 줄 이름 고치기는 다른 대화로 바뀔 때만 닫습니다(답이 끝나 목록이 새로 읽혀도 쓰던 이름이 사라지지 않게).
  useEffect(() => { setEdit(null); }, [skey]);
  const histRef = useRef(hist);
  const histRead = useReread(); // 읽지 못한 기록을 다시 읽기
  histRef.current = hist;
  useEffect(() => {
    let alive = true;
    // 기억해 둔 기록(memo)은 열린 탭이 많으면 밀려나 사라질 수 있어, 이 화면이 들고 있는 기록도 함께 봅니다
    // (밀려났다고 비우면 기록이 잠깐 사라지고 읽던 자리를 잃음).
    const hit = memo.history.get(skey) || (histRef.current?.skey === skey ? histRef.current : null);
    setHist(hit || null); // 읽지 못한 것(hit.error)은 다시 읽는 동안 그대로 두고 결과가 오면 바꿔요
    // 읽어 둔 뒤로 다른 곳에서 이 세션에 더 쓴 것 같으면(마지막 사용 시각이 바뀜) 다시 읽습니다. 앞쪽을 더 읽어 둔 것은 그대로 둡니다.
    if (hit && (hit.stamp === stamp || hit.pages > 1) && !hit.error) { histRead.done(); return undefined; }
    api.history(null).then((r) => {
      if (!alive) return;
      const next = { skey, entries: r.entries || [], cursor: r.cursor || null, stamp, pages: 1 };
      memo.history.delete(skey);
      memo.history.set(skey, next);
      while (memo.history.size > HISTORY_KEEP) memo.history.delete(memo.history.keys().next().value);
      setHist(next);
    }).catch((e) => { if (alive) setHist({ skey, entries: [], cursor: null, stamp, pages: 1, error: e.message }); }).finally(() => { if (alive) histRead.done(); });
    return () => { alive = false; };
  }, [skey, stamp, histRead.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadOlder = useCallback(() => {
    const cur = memo.history.get(skey) || (histRef.current?.skey === skey ? histRef.current : null);
    if (!cur?.cursor || olderBusy) return;
    setOlderBusy(true);
    api.history(cur.cursor).then((r) => {
      const seen = new Set(cur.entries.map((e) => e.id));
      const next = { ...cur, entries: [...(r.entries || []).filter((e) => !seen.has(e.id)), ...cur.entries], cursor: r.cursor || null, pages: (cur.pages || 1) + 1 };
      memo.history.delete(skey);
      memo.history.set(skey, next);
      while (memo.history.size > HISTORY_KEEP) memo.history.delete(memo.history.keys().next().value);
      setHist(next);
    }).catch((e) => onToast(e.message, null, 'error')).finally(() => setOlderBusy(false));
  }, [skey, api, olderBusy, onToast]);
  // 대화 칸 당기기·⌘R(U-041): 작업 정보(이름·폴더·이어 갈 수 있는지)와 최근 기록을 다시 읽어요. 앞쪽을 더 읽어 둔 기록은 남기고 최근 쪽만 바꿔 끼워요.
  // 실패하면 throw(짧은 알림 줄), 보이는 기록은 지우지 않아요. 모델·사용량은 AiChat 이 같이 다시 읽어요.
  const refreshTask = useCallback(async () => {
    const [x, r] = await Promise.all([window.room.soloInfo(skey), api.history(null)]);
    setInfo(x);
    const cur = memo.history.get(skey) || (histRef.current?.skey === skey ? histRef.current : null);
    const fresh = r?.entries || [];
    const seen = new Set(fresh.map((e) => e.id));
    const kept = (cur?.pages || 1) > 1 ? (cur.entries || []).filter((e) => !seen.has(e.id)) : [];
    const next = { skey, entries: [...kept, ...fresh], cursor: kept.length ? cur.cursor : r?.cursor || null, stamp: cur?.stamp ?? stamp, pages: kept.length ? cur.pages : 1 };
    memo.history.delete(skey);
    memo.history.set(skey, next);
    while (memo.history.size > HISTORY_KEEP) memo.history.delete(memo.history.keys().next().value);
    setHist(next);
  }, [skey, api, stamp]);
  const entries = useMemo(() => [...(hist?.entries || []), ...log.entries], [hist, log.entries]);
  // 입력칸(AiChat)이 '보낼 말이 하나도 없음'이라고 알려 준 것: 줄 서 있는 요청이나 쓰는 중인 답이 있으면 시작 화면을 접습니다.
  const [chatBlank, setChatBlank] = useState(true);

  // 입력칸의 앱 명령: /clear·/new 는 같은 폴더의 새 세션, /resume 은 세션 목록, /fork 는 갈래 만들기
  const chatActions = useMemo(() => ({
    newSession: () => window.room.soloNewHere(skey).then((k) => { if (k !== skey) { onSwitched(k, false); } }).catch((e) => onToast(e.message, null, 'error')),
    resume: () => onFindTask?.(), // /resume: ⌘K 를 '에이전트 작업' 범위 칩을 단 채로 열어요(목록 위 찾기 칸은 없음, 2026-12-21 소유자)
    ...(acp ? {} : { fork: () => onSessionAct('fork', { key: skey, ai }) }),
  }), [skey, acp, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const usable = aiCheckLabel(check && (check[ai] || { available: false }), agentName(ai));
  // 쓸 수 없는 까닭 한 줄과 그 자리에서 할 일(아래 need). 까닭 글에 플랫폼 이름이 없는 것(연결 끊김)만 이름을 앞에 붙여요.
  const blocked = info?.blocked || (usable.ok ? '' : check?.[ai]?.connected === false || !usable.help ? `${agentName(ai)}: ${usable.text}. ${usable.help || ''}`.trim() : usable.help);
  const ready = !!info && !blocked && !(info.home && !info.homeOk);
  useEffect(() => {
    if (!focused || !ready) return;
    const timer = requestAnimationFrame(() => {
      const view = viewRef.current;
      if (view && (document.activeElement === document.body || document.activeElement === view.closest('.desk-view')) &&
          !document.querySelector('[role="dialog"], [role="menu"]')) {
        view.querySelector('textarea.composer-input:not(:disabled)')?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(timer);
  }, [skey, focused, ready]);

  const sessionFolder = info?.cwd || row?.cwd || '';
  const folder = folderName(sessionFolder, memo.list?.home);
  const name = taskTitle(row, info);
  // 세션 메뉴의 대상(목록 줄이 없으면 세션 정보로 만든 줄). 목록 줄의 메뉴와 같은 항목·같은 처리 함수를 씁니다.
  const target = {
    ...menuTarget(row || { key: skey, ai }, working), name,
    model: info?.model || row?.model,
    has: info?.has ?? (!!row?.id && !row.fresh),
    hasLocalTranscript: log.entries.some(e => !e.rewound && ['me', 'ai', 'error'].includes(e.type)),
    channel: info?.channel || row?.channel || null,
    archived: !!info?.archived, elsewhere: !!info?.elsewhere,
  };
  const homeAsk = !!info?.home && !info.homeOk && !info.channel;
  // 작업 폴더 바꾸기: 아직 아무것도 보내지 않은 새 대화에서만(에이전트의 세션은 처음 보낼 때 그 폴더에서 만들어짐). 고르면 같은 탭 자리에서
  // 그 폴더의 새 대화로 바뀝니다(/clear 와 같게 모델은 이어 받음). 첫 요청을 보낸 뒤에는 폴더 표시의 말풍선이 바꿀 수 없다고 알려요.
  const pickOpen = useRef(false); // [새 작업] 옆 ⌄ 로 플랫폼 고르기를 펼친 채 연 동안
  const [folderMenu, setFolderMenu] = useState(null);
  const [moving, setMoving] = useState(false); // 폴더를 바꾸는 중(두 번 눌러 빈 대화가 남지 않게)
  const movingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const started = !!info?.has || !!info?.used || target.hasLocalTranscript || entries.length > 0;
  const offText = !info ? t('solo.ui.checkingTask') : started || info.lost ? t('solo.ui.cantContinue') : t('solo.ui.cantStart');
  const folderFree = !!info && !started && !working && !info.channel && !info.locked;
  // 새 대화로 옮기지 못하는 것이 있으면 폴더를 바꾸지 않고 까닭을 보입니다: 예약 작업(이 대화에 매임).
  const folderBlock = info?.routine ? t('solo.ui.routineLock') : '';
  async function moveFolder(next) { // next: '' 기본 작업 폴더 · 경로(최근 폴더) · null(고르기 창)
    setFolderMenu(null);
    if (movingRef.current) return;
    movingRef.current = true;
    setMoving(true);
    try {
      const picked = next === null ? await window.room.pickFolder() : next;
      if (!mounted.current || picked === null || picked === undefined || (picked || defaultFolder) === sessionFolder) return;
      takeBackAsks(draftKey); // 새 작업을 만드는 사이 앞 폴더에서 시작하지 않게
      // 입력칸에서 고른 모델(이 대화의 설정)을 새 대화로 이어 받습니다. ACP 는 모델을 넘기지 않습니다(createSoloSession).
      const model = acp ? '' : ((await window.room.aiInfo(ai, false, api.scope).catch(() => null))?.model || '');
      const key = await createSoloSession(window.room, ai, picked, model);
      if (key === skey || !mounted.current) return;
      // 붙여 둔 이름은 새 대화에도 붙이고, 쓰던 글·첨부·선택한 메시지는 새 대화의 입력칸으로 옮깁니다.
      if (info?.custom && info.name) await window.room.soloRename(key, info.name).catch(() => null);
      if (!mounted.current) return;
      await carryAiDraft(draftKey, draftKeyOf(key), skey, key);
      onSwitched(key, true);
    } catch (e) {
      if (e.code !== 'cancelled' && mounted.current) onToast(e.message, null, 'error');
    } finally {
      movingRef.current = false;
      if (mounted.current) setMoving(false);
    }
  }
  async function allowHome() {
    try {
      await window.room.soloAllowHome(skey);
    } catch (e) {
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    }
  }

  // 터미널로 보기(⌘⇧J): 이 세션을 공식 CLI(claude --resume · codex resume)로 작업 공간의 터미널 탭에 엽니다(이미 열려 있으면 그 탭으로).
  // 한 세션을 두 프로세스가 함께 쓰지 않게, 일하는 중에는 열지 않습니다(메인도 같은 까닭으로 거절: electron/main.mjs terminal:open).
  // 터미널 탭에서는 작업 공간 탭 줄의 [대화로 보기](같은 단축키)로 돌아옵니다(SessionDesk.jsx).
  // ACP 에이전트는 세션을 이어 여는 공통 명령이 없어(ACP 표준 밖) 단추를 흐리게 두고 까닭을 보여요(모든 플랫폼이 같은 자리).
  const headBranch = gitSeen?.skey === skey && gitSeen.folders.length ? gitBranchOf(gitSeen.folders, info?.cwd || row?.cwd) : info?.branch || '';
  const termShown = !!ai && !target.channel;
  const termBlock = acp ? unsupportedText() : !target.has ? t('solo.ui.termAfterAsk') : working ? t('solo.ui.termBusy') : '';
  const openTerminal = () => {
    if (termBlock) { onToast(termBlock, null, 'note'); return undefined; }
    return desk.open(skey, 'resume').then(focusDeskInput);
  };


  async function saveName(value) {
    setEdit(null);
    const next = String(value || '').trim();
    if (!next || next === name) return undefined;
    try {
      const r = await window.room.soloRename(skey, next);
      setInfo((cur) => (cur?.key === skey ? { ...cur, name: r.name, custom: true } : cur));
      onRenamed?.(r.name);
      return true;
    } catch (e) {
      onToast(e.message, null, 'error');
      return false;
    }
  }
  const act = (id) => {
    if (id === 'rename') return setEdit(blankName(name) ? '' : name);
    if (id === 'pick') return onPickHere(skey);
    return onSessionAct(id, { ...target, ...(row || {}), key: skey, ai, name });
  };

  // 검토·정보 칸이 열려 있을 때만 진행을 구독해요(닫혀 있으면 묶음마다 이 세션을 다시 그리지 않음).
  const panelLive = useLiveStore(reviewReq || infoOpen || agentReq ? log.liveStore : null, null);
  const agentBoard = useMemo(() => (agentReq ? boardOf(panelLive) : null), [agentReq, panelLive?.extra?.tasks, !panelLive?.streamId]);
  if (info?.channel?.workspace && renderWorkspace) return renderWorkspace(info.channel);
  // 새 작업 시작 화면: 아직 한 번도 보내지 않은 새 탭(폴더를 바꿀 수 있는 동안). 보내면 그대로 이 탭이 작업으로 이어져요.
  const startPage = folderFree && !hist?.error && entries.length === 0 && chatBlank;
  const startChoices = startPage ? newSessionChoices(check) : { chat: [], terminal: [] };
  const recentRows = recentTasks(memo.list?.rows);
  const recentFolders = (memo.list?.folders || []).slice(0, 5);
  const lastRow = recentRows.find((r) => !sessionFolder || plainFolder(r.cwd) === plainFolder(sessionFolder)) || recentRows[0] || null;
  const startPart = startPage ? (
    <div className="ai-start-more">
      {/* 다른 길 셋은 입력칸 아래 한 줄로만: 이 화면의 일은 입력칸이에요. 무엇이 열리는지는 말풍선으로 */}
      <div className="ai-start-ways">
        {lastRow && onOpenKey && <Tip text={sessionName(lastRow)}>{(id) => <button type="button" className="ai-start-way" aria-describedby={id} onClick={() => onOpenKey(lastRow.key)}><Icon.Clock size={14} />{t('solo.ui.resumeRecent')}</button>}</Tip>}
        {onOpenTerminal && <Tip text={`${aiLabelOf(ai)}${folder.name ? t('solo.ui.inFolder', { name: folder.name }) : ''}`}>{(id) => <button type="button" className="ai-start-way" aria-describedby={id} onClick={() => onOpenTerminal(ai, sessionFolder)}><Icon.Terminal size={14} />{t('solo.ui.termMode')}</button>}</Tip>}
        {/* ⌘P 와 같은 작업 찾기 창(이름·폴더로 찾음, SessionSwitcher). 목록만 여는 것은 목록이 이미 열려 있으면 바뀌는 게 없었어요(점검 MF-14). 여기서 고르면 [최근 작업 이어 하기]처럼 이 시작 탭을 바꿔 끼워요(replaceKey) */}
        <Tip text={t('solo.ui.openExistingSub')} kbd="⌘P">{(id) => <button type="button" className="ai-start-way" aria-describedby={id} onClick={() => (desk?.showSwitcher ? desk.showSwitcher(hasAiDraft(draftKey) || hasSideNotes(skey) ? null : { replaceKey: skey }) : chatActions.resume())}><Icon.Search size={14} />{t('solo.ui.openExisting')}</button>}</Tip>
      </div>
      {recentFolders.length > 0 && (
        <div className="ai-start-folders">
          <h3>{t('solo.ui.recentFolders')}</h3>
          {recentFolders.map((p) => {
            const f = folderName(p, memo.list?.home);
            const n = memo.list?.folderCounts?.[p] ?? 0;
            return (
              <button key={p} type="button" className={`ai-start-folder${p === sessionFolder ? ' on' : ''}`} disabled={moving || !!folderBlock} onClick={() => p !== sessionFolder && moveFolder(p)}>
                <Icon.Folder size={14} /><span className="ai-start-folder-nm">{f.name}<small>{f.path}</small></span><span className="grow" /><small>{t('solo.ui.tasksN', { n })}</small>{p === sessionFolder && <Icon.Check size={13} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  ) : null;
  // 입력칸 위 밖에는 작업 폴더 칩만 둬요. 플랫폼은 입력칸 안의 칩(AiChat.jsx AiMeter)에서 골라요(2026-12-15 소유자 결정).
  const startTop = startPage && folder.path ? (
    <div className="ai-start-chips" role="group" aria-label={t('solo.ui.taskSettings')}>
      <button type="button" className="ai-start-chip" disabled={moving || !!folderBlock} aria-haspopup="menu" aria-expanded={!!folderMenu} onClick={(e) => setFolderMenu(e.currentTarget)} title={t('solo.ui.folderFreeTip', { path: folder.path })}><Icon.Folder size={14} />{folder.name}<small>{folder.path.slice(0, Math.max(0, folder.path.lastIndexOf('/')))}</small><Icon.Down size={12} /></button>
    </div>
  ) : null;
  // 입력칸 칩의 왼쪽 칸(플랫폼). 새 작업: 연결한 대화 에이전트(고르면 같은 폴더에서 그 플랫폼의 새 작업으로 바뀌고, 칸은 그대로 열려 있어요),
  // 그 아래 터미널로 여는 에이전트, 맨 아래 이전 작업 가져오기·에이전트 연결. [새 작업]이 '전체'에서 연 새 작업이면 칸을 바로 펼쳐요(pickAi).
  // 시작한 작업: 플랫폼은 그대로(칩에 자물쇠), 칸에는 지금 플랫폼 하나와 안내 한 줄만. 모델·추론 강도 등은 바꿀 수 있어요.
  // 새 작업 화면은 위 히어로(마크 타일·"단둘이 일해요" 문구)가 플랫폼을 말하므로 칩은 이름 없이 마크 · 모델 · 강도(hideName, 잠그지 않음).
  // 칩에서 플랫폼을 바꾸면 switchStartAi 가 그 플랫폼의 새 시작 탭으로 바꿔 끼워 히어로도 함께 바뀌어요.
  const canImport = acp && !!onImport && !noImport.includes(ai);
  const platform = startPage ? {
    key: 'solo-start',
    head: t('ai.chat.platformHead'),
    hideName: true,
    menusDown: true,
    openNow: pickAi,
    onOpened: () => { pickOpen.current = true; onPickAiUsed?.(); },
    onPanelClose: () => { if (pickOpen.current) { pickOpen.current = false; focusDeskInput(); } }, // ⌄ 로 펼친 채 연 것이면 닫은 뒤 바로 글을 칠 수 있게
    items: () => [
      ...startChoices.chat.map((r) => ({ id: r.id, label: r.label, on: r.id === ai, login: r.login, disabled: !r.ok, title: r.ok ? undefined : `${r.label}: ${r.note}`, note: r.note })),
      ...startChoices.terminal.map((r, i) => ({ id: `term:${r.id}`, icon: r.id, label: r.label, disabled: !r.ok, title: r.ok ? undefined : `${r.label}: ${r.note}`, note: r.ok ? '' : r.note, ...(i === 0 ? { divider: true, group: t('solo.ui.termMode') } : {}) })),
    ],
    onLoginError: (m) => onToast(m, null, 'error'),
    onCheck, // ↻·로그인하고 돌아옴: 칸이 새로 읽은 상태로 줄을 다시 그리고, 고를 때도 그 상태로 판단해요
    onPick: (id) => {
      const term = id.startsWith('term:');
      if (!term && id === ai) return false;
      onSwitchAi?.(skey, term ? id.slice(5) : id, sessionFolder);
      return !term;
    },
    onSettings,
    // connecting: 오른쪽 칸이 이미 설정 › 에이전트를 여는 단추를 보이는 중(같은 단추를 둘 두지 않음)
    footer: ({ close, connecting }) => (canImport || (onSettings && !connecting)) && <>
      <div className="menu-sep" role="separator" />
      {canImport && <MenuItem icon={<Icon.Download size={15} />} onClick={() => { close(); onImport(ai); }}>{t('solo.ui.importOld', { name: agentName(ai) })}</MenuItem>}
      {onSettings && !connecting && <MenuItem icon={<Icon.Plug size={15} />} onClick={() => { close(); onSettings(); }}>{t('home.board.connect')}</MenuItem>}
    </>,
  } : { key: `solo:${skey}`, head: t('ai.chat.platformHead'), locked: true, onSettings };
  return (
    <div ref={viewRef} className={`solo-main${infoOpen ? ` info-${infoMode}` : ''}`}>
    {/* 겹쳐 연 대화 정보는 대화 쪽을 누르면 닫아 대화를 다시 보이게 합니다. */}
    <section className={`solo-chat ai-panel${startPage ? ' is-start' : ''}`} aria-label={t('solo.ui.task')} onMouseDownCapture={infoOpen && infoMode === 'overlay' ? (e) => { if (!menuDismissedBy(e.nativeEvent)) toggleInfo(); } : undefined}>
      {/* 머리 줄: 채팅 머리 줄(Room.jsx 의 room-header)과 같은 틀 — 왼쪽 [얼굴 타일 30 · 제목 / 부제(폴더·모델)], 오른쪽 테두리 있는 도구 묶음.
          두 책상이 나란히 놓여도 얼굴·제목·도구 자리가 같은 선에 와요(workspace-layout.css). */}
      <header className="solo-head drag">
        <div className="room-heading solo-heading">
        {/* 이 세션의 플랫폼: 목록 줄과 같은 아이콘(이름은 말풍선·읽기 프로그램으로). 플랫폼은 새 대화에서 고릅니다. */}
        <Tip text={providerLabel} className="solo-head-ai-tip room-head-face">{(id) => (
          <span className={`solo-ai solo-head-ai solo-ai-icon ${ai}`} role="img" tabIndex={0} aria-label={providerLabel} aria-describedby={id}>
            <AgentIcon icon={agentIconOf(ai)} label={providerLabel} size={16} tile />
          </span>
        )}</Tip>
        <span className="room-ttl solo-ttl">
        {/* 세션 이름을 누르면 이 세션의 메뉴(목록 줄의 메뉴와 같은 항목), 두 번 누르면 그 자리에서 이름 고치기(메뉴의 '이름 바꾸기'와 같음, 연필 단추는 없앰 U-047) */}
        {edit !== null ? <RenameInput initial={edit} onSave={saveName} onCancel={() => setEdit(null)} /> : <h2 className="solo-title"><button type="button" className="solo-title-btn" title={name} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)} onDoubleClick={info?.channel ? undefined : () => { setMenu(null); setEdit(blankName(name) ? '' : name); }}><span className="solo-title-text">{name}</span><Icon.Down size={13} /></button></h2>}
        <span className="room-sub solo-sub">
        <span className="solo-sub-ai">{providerLabel}</span>
        {folder.path && (folderFree && !folderBlock
          ? <Tip text={t('solo.ui.folderFreeTip', { path: folder.path })} className="solo-folder">{id => <button type="button" className="solo-folder-in" aria-label={t('solo.ui.changeFolder', { name: folder.name })} aria-haspopup="menu" aria-expanded={!!folderMenu} aria-busy={moving || undefined} disabled={moving} aria-describedby={id} onClick={(e) => setFolderMenu(e.currentTarget)}><Icon.Folder size={12} /><span>{folder.name}</span><Icon.Down size={11} /></button>}</Tip>
          : <Tip text={started ? t('solo.ui.folderLockedTip', { path: folder.path }) : folderFree && folderBlock ? `${folder.path} · ${folderBlock}` : folder.path} className="solo-folder">{id => <span className="solo-folder-in" tabIndex={0} aria-describedby={id}><Icon.Folder size={12} /><span>{folder.name}</span></span>}</Tip>)}
        {headBranch && <span className="solo-branch" title={t('solo.ui.branch', { name: headBranch })}><Icon.Branch size={12} /><span>{headBranch}</span></span>}
        </span>
        </span>
        </div>
        <span className="grow" />
        <div className="room-tools no-drag">
        {/* 도구 묶음(시안 ag.session): 테두리 한 덩어리 [터미널로 보기][잠금][나누기][⋯]. 잠금은 "나만 볼 수 있어요" 말풍선, ⋯ 는 이 작업의 메뉴(제목을 눌렀을 때와 같음).
            오른쪽 칸 토글은 칸이 닫혀 있으면 여기, 열려 있으면 칸 머리 줄의 같은 자리 */}
        <div className="room-tool-group">
        {termShown && <button type="button" className="btn sm text solo-term-btn" title={termBlock || t('solo.ui.viewTermTip')} aria-label={t('workspace.viewTerminal')} aria-disabled={!!termBlock || undefined} data-view-toggle="terminal" onClick={openTerminal}><Icon.Terminal size={14} /><span className="solo-term-text">{t('workspace.viewTerminal')}</span></button>}
        <Tip text={t('workspace.private')} className="solo-private">{(id) => <span className="private-note icon-btn" tabIndex={0} aria-label={t('workspace.private')} aria-describedby={id}><Icon.Lock size={14} /></span>}</Tip>
        {!infoOpen && <InfoToggle open={false} onToggle={toggleInfo} />}
        <IconButton label={t('workspace.panel.more')} aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
        </div>
        </div>
      </header>
      {menu && <SessionMenu target={target} anchor={menu} align={menu.closest?.('.room-tools') ? 'right' : 'left'} working={working} wait={waitingSessions(approvals).get(skey) || ''} job={busyJob} view onClose={() => setMenu(null)} onAct={act} onToast={onToast} />}
      {folderMenu && <Menu anchor={folderMenu} align="left" width={280} className="folder-menu" label={t('solo.ui.workFolder')} onClose={() => setFolderMenu(null)}>
        {defaultFolder && <MenuItem checked={sessionFolder === defaultFolder} onClick={() => moveFolder('')}>{t('solo.ui.defaultFolderIs', { name: folderName(defaultFolder, memo.list?.home).name })}</MenuItem>}
        {(memo.list?.folders || []).filter((p) => p !== defaultFolder).slice(0, 8).map((p) => { const f = folderName(p, memo.list?.home); return <MenuItem key={p} checked={p === sessionFolder} title={f.path} hint={parentPath(f.path)} onClick={() => moveFolder(p)}>{f.name}</MenuItem>; })}
        <MenuItem onClick={() => moveFolder(null)}>{t('solo.ui.chooseOther')}</MenuItem>
        {/* 최근 폴더에서 빼기: 지금 폴더가 기본 작업 폴더가 아닌 최근 폴더일 때만 */}
        {onForgetFolder && sessionFolder && sessionFolder !== defaultFolder && (memo.list?.folders || []).includes(sessionFolder) && <>
          <div className="menu-sep" role="separator" />
          <MenuItem onClick={() => { setFolderMenu(null); onForgetFolder(sessionFolder); }}>{t('solo.ui.forgetFolder')}</MenuItem>
        </>}
      </Menu>}
      {/* 새 답변은 이 작업이 화면에 보이면(나뉜 칸·채팅 옆에 놓인 칸 포함, 홈·서비스 봇 화면이 덮으면 아님) 바로 읽음이 돼요(ReadReply.jsx) */}
      {row?.unreadReply && visible && !obscured && <ReadReply view={viewRef} scope={skey} unread={row.unreadReply} entries={entries} jump={unreadJump} loaded={log.logLoaded && !!hist} />}
      <AiChat focused={focused} api={api} scopeKey={skey} ai={ai} ready={ready} working={working} activity={activity} slotAsks={slotAsks} entries={entries} liveStore={log.liveStore} approvals={approvals} approvalFocus={approvalFocus}
        draftKey={draftKey} usageWarnAt={usageWarnAt} folder={sessionFolder} onToast={onToast} actions={chatActions} onRefresh={refreshTask}
        older={{ more: !!hist?.cursor, loading: olderBusy, load: loadOlder }} jump={jump}
        idleText={startPage ? t('solo.ui.idleStart', { name: agentName(ai) }) : t('solo.ui.idleAsk', { name: agentName(ai) })} offText={offText}
        // 새 대화(아직 주고받은 말이 없음): 빈 본문 대신 어느 에이전트가 어느 폴더에서 일할지 한 줄로(실제 시험에서 본문이 완전히 비어 보였음)
        // 기록(이 Mac 의 지난 대화 hist·이 앱의 기록 log)을 다 받기 전에는 빈 화면 대신 뼈대를 보여요(AiChat 의 loaded).
        loaded={log.logLoaded && !!hist} holdBar={visible}
        start={startPart} startTop={startTop} platform={platform} onBlank={setChatBlank}
        empty={hist?.error ? <LoadFail local text={t('solo.ui.histFailed')} why={hist.error} onRetry={histRead.reread} />
          : startPage ? <div className="ai-start-hero"><span className="ai-start-tile"><AgentIcon icon={agentIconOf(ai)} label={providerLabel} size={20} tile /></span><div><h2>{t('solo.ui.heroTitle')}</h2><p>{folder.name ? t('solo.ui.heroInFolder', { folder: folder.name, name: agentName(ai) }) : t('solo.ui.hero', { name: agentName(ai) })}</p></div></div>
          : blocked ? null // 이어 갈 수 없는 작업에는 맡겨 보라고 권하지 않아요(까닭은 입력칸 위 한 줄)
          : <EmptyState icon={<AgentIcon icon={agentIconOf(ai)} label={agentName(ai)} size={32} />} title={t('solo.ui.emptyTitle', { name: agentName(ai) })}>{folder.name ? t('solo.ui.emptyInFolder', { folder: folder.name }) : null}</EmptyState>}
        composer={info?.locked && !info.channel ? (
          // 쓸 수 없는 폴더(디스크 전체·시스템 폴더 등): 지난 대화는 읽기만, 입력칸 자리에 짧은 안내와 새 세션 단추
          <div className="solo-locked" role="status">
            <div className="grow"><b>{t('solo.ui.cantHere')}</b><span>{info.locked}</span></div>
            <button type="button" className="btn sm" onClick={() => onNewAt(ai, skey)}><Icon.Plus size={14} />{t('solo.ui.newOtherFolder')}</button>
          </div>
        ) : homeAsk ? (
          <div className="solo-locked" role="status">
            <div className="grow"><b>{t('solo.ui.homeWide')}</b></div>
            <BusyButton className="btn sm primary" onClick={allowHome}>{t('solo.ui.continue')}</BusyButton>
          </div>
        ) : null}
        top={((blocked && !info?.locked) || info?.elsewhere) ? (
          <div className="ai-need" role="status">
            <Icon.Info size={14} /><span className="grow">{sentenceLines(blocked || t('solo.note.elsewhere'))}</span>
            {info?.channel ? <button type="button" className="btn sm" onClick={() => onOpenAi(info.channel.roomId)}>{t('solo.ui.goTo', {
                title: info.channel.title || '', where: thatRoom(info.channel.dm, '으로/로', t), // hangul-ok: phase 4.4 (josa arg of the core helper)
              })}</button>
              : info?.lost ? <button type="button" className="btn sm" onClick={() => onNewAt(ai, skey, false)}>{t('solo.newTask')}</button>
              : info?.gone ? <button type="button" className="btn sm" onClick={() => onNewAt(ai, skey)}>{t('solo.ui.newOtherFolder')}</button>
              : info?.blocked || usable.ok ? null
              : usable.login ? <AiLoginButton ai={ai} onChecked={onRecheck} onError={(m) => onToast(m, null, 'error')} />
              : check?.[ai]?.connected === false && !usable.failed ? <button type="button" className="btn sm" onClick={() => onSettings?.()}>{t('solo.ui.openConnect')}</button>
              : <RetryButton onClick={onRecheck}>{t('solo.ui.recheck')}</RetryButton>}
          </div>
        ) : null} />
    </section>
    {reviewReq && <ReviewPane api={api} scopeKey={skey} request={reviewReq} entries={entries} live={panelLive} working={working} ready={ready} offText={offText} storeKey={draftKey ? `${draftKey}:review` : ''} mode={infoMode === 'dock' ? 'dock' : 'overlay'} escActive={focused && !obscured} onClose={closeReview} onToast={onToast} />}
    {fileReq && !reviewReq && <FilePane request={fileReq} key={`f${fileReq.n}`} mode={infoMode === 'dock' ? 'dock' : 'overlay'} escActive={focused && !obscured} onClose={() => { closeFile(); closeAgent(); }} onBack={fileReq.from === 'info' ? () => { closeFile(); toggleInfo(); } : agentReq ? closeFile : null} onToast={onToast} />}
    {agentReq && !reviewReq && !fileReq && <AgentPane api={api} scopeKey={skey} request={agentReq} key={agentReq.n} entries={entries} liveParts={panelLive?.parts} board={agentBoard} mode={infoMode === 'dock' ? 'dock' : 'overlay'} visible={visible} escActive={focused && !obscured} onClose={closeAgent} onGoTurn={infoMode === 'dock' ? null : (x) => { closeAgent(); goAgentTurn(skey, x); }} onToast={onToast} />}
    {infoOpen && !reviewReq && !agentReq && !fileReq && <SessionInfo api={api} ai={ai} providerLabel={providerLabel} model={info?.model} cwd={info?.cwd || row?.cwd} entries={entries} live={panelLive} working={working} mode={infoMode} toggle={<InfoToggle open onToggle={closeInfo} />} onClose={closeInfo} escActive={focused && !obscured} onGit={(folders) => setGitSeen({ skey, folders })}
      routine={info && !info.channel && info.routine ? <RoutineRow routine={info.routine} task={{ key: skey, ai }} onToast={onToast} onSave={async (next) => { const routine = await window.room.soloRoutine(skey, next); setInfo((cur) => (cur ? { ...cur, routine } : cur)); }} /> : undefined} onToast={onToast} />}
    </div>
  );
}

// ---------- 홈

// 한 작업 공간(lib/workspace.js): 주 창은 listSlot 을 넘겨(둘째 칸 자리 요소, 채팅 목록을 보는 동안은 null) 에이전트 목록을 그 자리(.list-slot)에 portal 로 그려요.
// 목록은 막대로 고른 목록 축을 따르고, 오른쪽 작업 공간(이 화면의 에이전트 책상)이 숨어 있어도 보여요. 별도 창은 넘기지 않아(undefined) 예전처럼 이 화면 안 왼쪽에. dragRoot: 끌기를 받을 뿌리(.app, 목록 줄이 portal 이라).
// onAgentList: 에이전트 화면 안에서 목록을 여는 단추(기존 대화 열기 등)가 둘째 칸을 에이전트 목록으로 바꿀 때.
const agentDrag = (source) => source.dataset.dragKind === 'agent';

export default function Home({ listWidth = SIDEBAR_W, listResize = null, listSlot = undefined, slotNarrow = false, listFloat = false, onListFloat = null, listShown = true, dragRoot = null, onAgentList = null, work = null, homeOpenRef = null, homeNewRef = null, homeJump = null, onFindTask = null, onListOpen = null, listToggleRef = null, listOpenPref = true, onListOpenPref = null, active = true, unreadJump, topStrip = null, sel = '', onSel, activity = {}, approvals = [], failed = {}, approvalFocus = 0, roomActivity = {}, roomApprovals = [], defaultFolder = '', usageWarnAt, canDecideReply = false, draftKeyOf, onOpenAi, onSettings, onToast, deskCovered = false, firstTaskRequested = false, onFirstTaskOpened }) {
  const { t } = useT();
  const desk = useContext(TerminalContext);
  const [data, setData] = useState(memo.list);
  const [check, setCheck] = useState(memo.check);
  // 목록 열림·닫힘은 대화 화면과 같은 값 하나(App 의 listOpenPref)를 따릅니다. 좁은 창에서 겹쳐 여닫는 것만 이 화면 안에서 따로 둡니다.
  const [ownOpen, setListOpenState] = useState(listOpenPref);
  const inSlot = listSlot !== undefined;
  const [narrowSelf, setNarrow] = useState(false);
  // 둘째 칸 자리가 있으면(주 창) 자리가 없어 접혔는지(slotNarrow)와 겹쳐 열렸는지(listFloat)를 모두 App 이 정해요(채널·DM 목록과 같은 규칙).
  const narrow = inSlot ? !!slotNarrow : narrowSelf;
  const listOpen = inSlot && narrow ? listFloat : ownOpen;
  const narrowRef = useRef(false);
  narrowRef.current = narrow;
  // 좁은 창에서 넓은 창으로 돌아오면 저장해 둔 목록 접기 설정으로(좁은 창에서 저절로 닫힌 것을 이어 가지 않게).
  const wasNarrow = useRef(false);
  useEffect(() => {
    if (wasNarrow.current && !narrow) setListOpenState(listOpenPref);
    else if (!wasNarrow.current && narrow) setListOpenState(false); // 좁아지면 목록은 접어 두고 단추로 겹쳐 열어요
    wasNarrow.current = narrow;
  }, [narrow]); // eslint-disable-line react-hooks/exhaustive-deps
  // 대화 화면에서 목록을 여닫으면 이 화면도 같은 상태로(좁은 창이면 넓어질 때 위에서 맞춤).
  useEffect(() => { if (!narrowRef.current) setListOpenState(listOpenPref); }, [listOpenPref]);
  const [bodyW, setBodyW] = useState(0);
  // 작업 탭마다 작업 정보 칸을 열어 두었는지(SoloView 가 알려 줌): 그 칸의 최소 너비에 정보 칸을 더해요(lib/sessionInfo.js soloPaneMin).
  const [infoOpenOf, setInfoOpenOf] = useState({});
  const [sideReqOf, setSideReqOf] = useState({}); // 작업 탭마다 변경 사항('review')·보조 에이전트('agent')·파일('file') 칸을 열어 두었는지: 작업 정보 칸과 같은 자리를 써요
  const sideOf = (key) => sideReqOf[key] || (infoOpenOf[key] ? 'info' : '');
  const sideJust = useRef(0); // 사람이 방금 옆 칸을 열었음(창을 넓히거나 목록을 접는 동안)
  const askSide = () => { work?.askRoom('side'); clearTimeout(sideJust.current); sideJust.current = setTimeout(() => { sideJust.current = 0; }, 1000); };
  // 에이전트 목록의 너비는 대화 목록과 같은 값 하나(App 의 listWidth)를 쓰므로, 예전에 이 목록만 따로 기억해 둔 너비는 지웁니다.
  useEffect(() => { forgetListWidth(); }, []);
  // [새 작업]이 '전체'에서 연 새 작업 탭: 그 시작 화면의 플랫폼 고르기를 펼쳐요({ key, n }, SoloView 의 pickAi).
  const [aiPick, setAiPick] = useState(null);
  // 시작 목록의 '첫 작업 맡기기': 책상이 그려지고 에이전트 연결을 확인한 뒤 [새 작업]과 같은 길로 열어요.
  useEffect(() => {
    if (!firstTaskRequested || !check) return;
    onFirstTaskOpened?.();
    void newChat(); // eslint-disable-line no-use-before-define
  }, [firstTaskRequested, onFirstTaskOpened, check]); // eslint-disable-line react-hooks/exhaustive-deps
  const [importAi, setImportAi] = useState(''); // 지난 대화를 가져올 ACP 에이전트(가져오기 창)
  const [job, setJob] = useState(null); // 도는 보관·삭제: { action, done, total, stopping }
  const [ask, setAsk] = useState(null); // 확인 창: { action, rows, title, after, scope }
  const [pickReq, setPickReq] = useState(null); // 대화 머리 줄의 세션 메뉴에서 고른 "선택": { key, n }
  const [pickCount, setPickCount] = useState(null); // 목록이 선택 모드면 고른 수(오른쪽 빈 칸 안내), 아니면 null
  const [jump, setJump] = useState(null); // 내용으로 찾은 세션을 열 때 옮겨 갈 자리: { key, entryId, query, n }
  // 그 탭을 닫으면 옮겨 갈 자리도 지웁니다(남겨 두면 다시 열 때 옛 검색어로 찾기 줄이 다시 열림).
  useEffect(() => { if (jump && !desk.tabs.some((t) => t.id === jump.key)) setJump(null); }, [desk.tabs, jump]);
  const root = useRef(null);
  const listRequest = useRef(null);
  const platformRequest = useRef(0);
  const opening = useRef(new Map());
  const liveDesk = useRef(desk);
  liveDesk.current = desk;
  useEffect(() => () => { platformRequest.current++; }, []);
  // 좁은 창에서는 목록이 겹쳐 열렸다가 대화를 고르면 저절로 닫힙니다. 그 열림·닫힘은 넓은 창의 '접기' 설정으로 저장하지 않습니다
  // (저장하면 창을 넓히거나 앱을 다시 켜도 목록이 접힌 채 남음). 넓은 창으로 돌아오면 저장해 둔 설정으로 되돌립니다.
  const setListOpen = (v) => { if (inSlot && narrowRef.current) { onListFloat?.(v); return; } if (!narrowRef.current) onListOpenPref?.(v); setListOpenState(v); };
  // 목록 여닫기 움직임(대화 목록과 같음, lib/listMotion.js). 좁은 창에서 겹쳐 여는 목록은 움직이지 않습니다.
  // 숨어 있는 동안(대화 화면에서 여닫아 따라 바뀔 때)은 움직이지 않습니다.
  // 접어 둔 목록을 잠깐 겹쳐 열었다 닫을 때도 칸 너비를 움직이지 않아요(겹친 목록은 App 이 사라지게 함).
  const floated = useRef(listFloat);
  useEffect(() => { floated.current = listFloat; }, [listFloat]);
  const [listMotion, endListMotion] = useListMotion(listOpen, !narrow && !floated.current && (active || (!!listSlot && listShown)));
  // 에이전트 화면 안에서 목록을 열 때: 둘째 칸이 채팅 목록이면 에이전트 목록으로 바꾼 뒤 펼쳐요.
  const showList = () => { onAgentList?.(); setListOpen(true); };
  // 목록 열기: 둘째 칸 자리(portal)는 목록을 바꾼 다음 렌더에야 생겨서, 두 프레임 뒤 문서에서 찾아요. 찾기 칸이 없어(찾기는 ⌘K) 고른 줄, 없으면 첫 줄로 포커스가 가요.
  const focusList = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    const list = document.querySelector('.app > .list-slot .solo-list') || root.current?.querySelector('.solo-list');
    (list?.querySelector('.solo-row[aria-current="true"]') || list?.querySelector('[data-nav="row"]'))?.focus();
  }));
  // 좁은 별도 창에서 겹쳐 연 목록: Esc 로 닫고, 열면 목록 줄로 포커스가 가요(주 창은 App 이 함).
  useEscape(() => setListOpen(false), !inSlot && narrow && listOpen);
  const floatWas = useRef(false);
  useEffect(() => {
    const floating = !inSlot && narrow && listOpen;
    if (floating && !floatWas.current) focusList();
    floatWas.current = floating;
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // 둘째 칸 접기·펼치기 단추는 App 에 하나만 있으므로, 목록 열림 상태를 알리고 그 단추가 부를 토글을 내어 줍니다.
  useEffect(() => { onListOpen?.(listOpen); }, [listOpen, onListOpen]);
  useEffect(() => { if (listToggleRef) listToggleRef.current = () => setListOpen(!listOpen); });

  // 원래 선택한 칸에서만 완료합니다. 다른 칸에 보이는 세션이나 이미 대화한 탭을 가져오지 않습니다.
  // quick: 거르기로 고른 플랫폼의 바로 시작(newChat). 누른 뒤 탭을 바꿔도 만든 대화를 그때의 칸에 엽니다(조용히 사라지지 않게).
  // carry(key): 쓰던 글을 새 작업으로 옮기는 일(switchStartAi). 있으면 이미 그려 둔 빈 탭을 다시 쓰지 않아요(그 입력칸은 옮긴 글을 읽지 못함).
  async function startPlatform(ai, { chooseFolder = false, selectedFolder = '', quick = false, carry = null } = {}) {
    const request = ++platformRequest.current;
    const pane = desk.activePane;
    const anchor = desk.panes[pane];
    // 한 작업 공간: 시작할 때 에이전트 책상이 숨어 있었으면(채팅만 보는 중에 막대로 에이전트 목록만 연 상태) 아직 숨어 있는 동안은 이어 가고,
    // 그 사이 책상을 띄워 다른 칸·탭으로 옮겼으면 열지 않아요(lib/workspace.js startStillCurrent). 화면(포커스·보임)은 실제로 탭을 열기 바로 앞에서만 바꿔요(show).
    // 폴더 고르기를 취소하면 화면은 그대로이고, 만들기에 실패하면 책상을 보이게 해 새 작업 탭과 알림을 띄워요.
    // 숨은 책상에서 시작했는데 끝날 때 채팅 입력칸에 쓰는 중이면 포커스를 빼앗지 않고 탭만 열어 둬요(숨은 쪽 표시 "에이전트 작업 N"이 늘어남).
    const wasHidden = !desk.visible;
    const current = () => startStillCurrent({ sameRequest: request === platformRequest.current, quick, wasHidden, visible: liveDesk.current.visible,
      samePane: liveDesk.current.activePane === pane && liveDesk.current.panes[pane] === anchor });
    const quiet = () => { const at = document.activeElement; return wasHidden && !liveDesk.current.visible && !!at?.closest?.('.chat-desk') && at.matches('textarea, input, [contenteditable="true"]'); };
    const show = () => { if (!quiet()) desk.activate?.(); };
    const focusOpened = () => { if (liveDesk.current.visible) focusDeskInput(); };
    if (!ai) return;
    if (narrow) setListOpen(false);
    try {
      if (!aiCheckLabel(check?.[ai], aiLabelOf(ai)).ok) { show(); desk.openNew(ai); return; }
      const folder = await homeStartFolder(window.room, { chooseFolder, selectedFolder });
      if (!current()) return;
      if (!folder) {
        if (!chooseFolder) { show(); desk.openNew(ai); }
        return;
      }
      const launchFolder = selectedFolder || folder;
      const candidates = carry ? [] : desk.tabs.filter(t => {
        const session = t.kind === 'chat' && parseSolo(t.id);
        return session?.fresh && session.ai === ai && (t.id === anchor || !desk.panes.includes(t.id)) && !activity[t.id];
      });
      for (const tab of candidates) {
        const row = data?.rows?.find(r => r.key === tab.id);
        if (row?.id || row?.archived || row?.channel) continue;
        const info = await window.room.soloInfo(tab.id).catch(() => null);
        if (!current()) return;
        if (!blankTask(info, launchFolder)) continue;
        if (keepsWork(tab.id) || !liveDesk.current.tabs.some(t => t.id === tab.id)) continue;
        if (tab.id !== anchor && liveDesk.current.panes.includes(tab.id)) continue;
        seedAiDraft(draftKeyOf(tab.id), takeAskHandoff());
        show();
        desk.openChat(tab.id);
        focusOpened();
        return tab.id;
      }
      const slot = JSON.stringify([pane, ai, launchFolder]);
      let session = opening.current.get(slot);
      if (!session) {
        // 모델은 메인이 이 플랫폼에서 마지막으로 고른 값으로 적어요(soloRunner.create). 여기서 모델 목록을 읽어 기다리지 않아요(누르자마자 열림).
        session = createSoloSession(window.room, ai, chooseFolder || selectedFolder ? launchFolder : '');
        opening.current.set(slot, session);
      }
      let key;
      try { key = await session; } finally { if (opening.current.get(slot) === session) opening.current.delete(slot); }
      if (!current()) {
        // 기다리는 동안 책상을 숨기거나 다른 칸·탭으로 옮겨 탭을 열지 않았어요: 만든 작업이 조용히 남지 않게 목록을 다시 읽고 알려요.
        // 다른 시작 요청이 대신한 경우도 알려요(화면이 닫혀 Home 이 사라진 때만 빼고).
        if (key && root.current) { load(); onToast(t('solo.ui.created')); }
        return;
      }
      await carry?.(key);
      seedAiDraft(draftKeyOf(key), takeAskHandoff());
      show();
      desk.openChat(key);
      focusOpened();
      load();
      return key;
    } catch (e) {
      // 폴더를 찾지 못했거나 쓸 수 없는 폴더(기본 폴더가 지워짐 등): 알림이 '폴더를 다시 선택해 주세요' 라서, 막힌 빈 탭을 남기지 않고 폴더 선택 창을 바로 열어요.
      // 고른 뒤에는 그 폴더로 이어서 시작하고, 취소하면 화면은 그대로예요(quickStartFolder ③ 과 같은 흐름).
      if (current() && e.code === 'folder_blocked' && !chooseFolder) {
        onToast(e.message, null, 'error');
        return startPlatform(ai, { chooseFolder: true, quick, carry });
      }
      if (current() && e.code !== 'cancelled') { show(); if (!carry) desk.openNew(ai); onToast(e.message, null, 'error'); }
    }
  }

  // 터미널로 여는 에이전트: 고른 폴더에서 그 CLI 를 작업 공간의 터미널 탭으로 엽니다(시작 화면·나눈 빈 칸의 [터미널로 열기], 터미널로만 쓰는 Aider·Amp 등).
  // 메인은 방금 누른 입력 뒤에만 터미널을 열어 주므로, 고르기 창의 [터미널에서 열기]를 누른 그 자리에서 부릅니다.
  // 폴더: 기본 작업 폴더는 '', 최근 폴더는 그 경로, '다른 폴더 선택'은 넘기지 않아 메인이 폴더 고르기 창을 띄웁니다. 정하지 않고 부르면 새 작업과 같은 차례로 정해요(quickStartFolder).
  async function startTerminal(agent, where = {}) {
    ++platformRequest.current;
    if (!agent) return undefined;
    const { chooseFolder = false, selectedFolder = '' } = where.chooseFolder || where.selectedFolder ? where
      : quickStartFolder(await window.room.defaultWorkFolder().catch(() => ''), memo.list?.folders || data?.folders);
    // 숨은 에이전트 책상은 터미널이 실제로 열리면 보여요(TerminalWorkspace 의 open 이 성공한 뒤 onHome). 취소하면 화면은 그대로.
    if (narrow) setListOpen(false);
    return desk.openAgent(agent, chooseFolder ? undefined : selectedFolder || '').then(focusDeskInput);
  }

  const keepsWork = (key) => hasAiDraft(draftKeyOf(key)) || hasSideNotes(key); // 닫으면 사라질 것이 있는 새 작업인지
  const carryFrom = (from) => (from && hasAiDraft(draftKeyOf(from)) ? (key) => carryAiDraft(draftKeyOf(from), draftKeyOf(key), from, key) : null);
  // 시작 화면에서 플랫폼 칩으로 다른 플랫폼을 고름: 같은 폴더에서 그 플랫폼의 새 작업 탭을 열고(모델은 마지막으로 고른 것), 쓰지 않은 지금 시작 탭은 닫아요.
  // 쓸 수 없는 플랫폼이면(목록에서 막혀 있지만 그 사이 바뀐 때) 까닭만 알리고 지금 시작 화면을 그대로 둬요.
  async function switchStartAi(fromKey, ai, folder = '') {
    const plan = quickStartPlan(check, ai);
    if (!plan.start || plan.ai !== ai) { onToast(plan.note || t('home.ai.notConnected', { label: aiLabelOf(ai) }), null, 'note'); return; }
    if (plan.start === 'terminal') { startTerminal(ai, { selectedFolder: folder }); return; }
    takeBackAsks(draftKeyOf(fromKey)); // 새 작업을 만드는 사이 앞 플랫폼으로 가지 않게
    // 쓰던 글·첨부·선택한 메시지는 새 탭을 그리기 전에 옮겨요. 새 작업을 만들거나 옮기지 못하면 까닭만 알리고 지금 시작 화면을 그대로 둬요.
    const carry = carryFrom(fromKey);
    const key = await startPlatform(ai, { selectedFolder: folder, quick: true, carry });
    if (key && key !== fromKey && !hasAiDraft(draftKeyOf(fromKey)) && liveDesk.current.tabs.some((tab) => tab.id === fromKey)) { moveSideNotes(fromKey, key); desk.closeChat(fromKey); } // 바꾸기 직전에 이미 넘긴 요청이 있으면 그 작업은 남겨 둠
  }

  // 새 작업(목록 위 주 단추·⌄·칩의 +·빈 목록의 [새 작업]·⌘⇧N·⌘K·홈 대시보드·시작 목록이 모두 여기로): 새 작업 창 없이
  // 오른쪽 칸에 새 작업 시작 화면(플랫폼 고르기 · 폴더 · 모델 · 입력칸)을 바로 엽니다(2026-12-15 소유자 결정, lib/homeAi.js 의 quickStartPlan).
  // 목록 거르기로 플랫폼을 골라 두었으면 그 플랫폼으로, '전체'면 목록 칩 줄의 첫 플랫폼으로 열어요. 입력칸에 바로 쓸 수 있게 플랫폼 고르기는 펼치지 않아요(입력칸 칩에서 바꿈).
  // 고른 플랫폼을 쓸 수 없으면(연결 안 됨·로그인·설치 필요) 까닭을 알리고 '전체'처럼 엽니다. 쓸 수 있는 에이전트가 하나도 없으면 까닭을 알리고 에이전트 연결을 엽니다.
  // pick: ⌄(이번만 다른 에이전트)처럼 거르기와 상관없이 플랫폼 고르기를 펼침. chooseFolder: 쓸 수 없는 폴더의 [다른 폴더에서 새 작업](폴더 선택 창부터).
  // 모델은 마지막으로 고른 모델, 폴더는 기본 작업 폴더 → 없으면 가장 최근 폴더 → 그것도 없으면 폴더 선택 창(lib/homeAi.js 의 quickStartFolder). 시작한 뒤 시작 화면에서 바꿉니다.
  // 바로 시작하는 동안 다시 누르면 받지 않습니다(한 번 누르면 작업 하나만 만들어 엶). 누른 순간 도는 다른 시작은 멈춥니다(요청 번호).
  const quickStarting = useRef(false);
  // from: 이어 갈 수 없는 작업의 탭에서 시작함 — 그 입력칸에 쓰던 글·첨부를 새 작업으로 옮겨요. closeFrom: 지워진 작업이라 더 볼 것이 없어, 새 작업이 열리면 그 탭을 닫아요(폴더만 없어진 작업은 기록이 있어 남김).
  async function newChat(_anchor, only = '', { pick = false, chooseFolder = false, from = '', closeFrom = false } = {}) {
    const filter = typeof only === 'string' && only ? only : memo.historyFilter;
    const plan = quickStartPlan(check, filter, stripOrder(agentChoices(check), readStripHidden()));
    if (plan.note) onToast(plan.note, null, 'note');
    if (!plan.start) {
      if (check) onSettings?.();
      return undefined;
    }
    if (quickStarting.current) return undefined;
    quickStarting.current = true;
    ++platformRequest.current;
    if (from) takeBackAsks(draftKeyOf(from)); // 폴더를 고르는 사이 막혔던 작업으로 가지 않게(글·첨부와 함께 새 작업으로)
    try {
      const where = chooseFolder ? { chooseFolder: true } : quickStartFolder(await window.room.defaultWorkFolder().catch(() => ''), memo.list?.folders || data?.folders);
      if (plan.start === 'terminal') return await startTerminal(plan.ai, where);
      const key = await startPlatform(plan.ai, { ...where, quick: true, carry: carryFrom(from) });
      if (key && pick) setAiPick((cur) => ({ key, n: (cur?.n || 0) + 1 }));
      if (closeFrom && key && key !== from && liveDesk.current.tabs.some((tab) => tab.id === from)) { moveSideNotes(from, key); desk.closeChat(from); } // 입력칸이 비어 있으면 carry 가 없어, 곁 질문은 닫기 전에 옮겨요
      return key;
    } finally {
      quickStarting.current = false;
    }
  }
  // 최근 작업 폴더에서 빼기(시작 화면의 폴더 메뉴): 메인이 돌려준 최근 폴더로 목록 자료를 고쳐요.
  async function forgetFolder(folder) {
    try {
      const folders = await window.room.soloForgetFolder(folder);
      setData((current) => { const next = current && { ...current, folders }; if (next) memo.list = next; return next; });
    } catch (e) { onToast(e.message, null, 'error'); }
  }

  // 조회 중에 도착한 새 답·읽음·보관 이벤트는 현재 응답 뒤에 다시 읽습니다.
  const toastRef = useRef(onToast);
  toastRef.current = onToast;
  // reading: 사람이 기다리는 읽기(목록 없이 처음 엶·작업 뒤)가 도는 중. 통합 검색창 아래 막대로 보여요(SessionList, lib/busyBar.js).
  // 창에 돌아옴·목록이 있는 채 화면에 들어옴·주기적 읽기·메인의 바뀜 알림·당겨서 새로 고침(제 표시가 있음)은 quiet 로, 기억해 둔 목록 읽기(cached, 곧 끝남)와 함께 막대 없이 읽어요.
  // 당기기와 겹쳐도 막대는 앱에 하나라 하나만 흘러요.
  const [reading, setReading] = useState(false);
  // pull: 당기기·⌘R 이 부른 읽기. 실패하면 알림 대신 throw 해 짧은 알림 줄로 알려요(보이는 목록은 그대로).
  const load = useCallback((force = false, cached = false, quiet = false, pull = false) => {
    if (!quiet && !cached) setReading(true);
    if (listRequest.current) {
      listRequest.current.again = true;
      listRequest.current.force ||= force;
      listRequest.current.cached &&= cached;
      listRequest.current.pull ||= pull;
      return listRequest.current.result;
    }
    const owner = memo;
    const request = { again: false, force, cached, pull };
    listRequest.current = request;
    request.result = (async () => {
      try {
        do {
          const { force: refresh, cached: fromCache } = request;
          request.again = request.force = false;
          request.cached = true;
          const result = await window.room.soloList(refresh, fromCache);
          if (owner !== memo) return;
          if (!memo.list && listLoading(result)) continue; // 첫 읽기보다 먼저 온 알림: 뼈대를 그대로 둬요
          memo.list = result;
          setData(result);
        } while (request.again);
      } catch (e) {
        if (owner === memo && !memo.list) setData({ rows: [], errors: { claude: e.message, codex: e.message }, folders: [], home: '' });
        else if (owner === memo && request.pull) throw e;
        // 이미 목록이 있으면 그대로 두되, 직접 새로 고친 것이면 실패를 알립니다(낡은 목록을 새것으로 알지 않게).
        else if (owner === memo && force) toastRef.current?.(tNow('solo.ui.reloadFailed', { error: e.message }), null, 'error');
      } finally {
        listRequest.current = null;
        setReading(false);
      }
    })();
    return request.result;
  }, []);
  const takeCheck = useCallback((c) => { memo.check = c; setCheck(c); }, []);
  const readCheck = useCallback((refresh = false) => window.room.checkAi(refresh).then(takeCheck).catch((e) => { if (refresh) toastRef.current?.(tNow('solo.ui.checkFailed', { error: e.message }), null, 'error'); }), []);

  // 목록은 처음 열 때, 창에 포커스가 올 때, 창이 앞에 있는 동안 주기적으로, 메인이 바뀌었다고 알릴 때 새로 읽습니다.
  // 목록을 읽는 화면: 작업 책상이 보이거나 둘째 칸 목록이 펼쳐져 있을 때. 숨은 채 마운트된 동안은 읽지 않고, 위 막대에도 표를 올리지 않아요(SessionList 의 wanted).
  const listWanted = listReadWanted({ deskVisible: desk.visible, listSlot: !!listSlot, listShown });
  useEffect(() => {
    if (!listWanted) return undefined;
    let active = true;
    readCheck().then(() => { if (active) load(false, false, !!memo.list); });
    const onFocus = () => load(false, false, true);
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => { if (document.hasFocus()) load(false, false, true); }, LIST_EVERY_MS);
    let cached = true;
    const soon = gather(() => { void load(false, cached, true); cached = true; }, 300);
    // 에이전트를 연결하거나 끊으면 AI 상태를 다시 읽습니다(에이전트 탭과 새 대화 메뉴).
    const offAi = window.room.onAiChanged?.(() => { void readCheck(); });
    const off = window.room.onSoloList?.(change => {
      cached &&= !!change?.cached;
      soon.run();
    });
    return () => { active = false; window.removeEventListener('focus', onFocus); clearInterval(timer); soon.cancel(); off?.(); offAi?.(); };
  }, [listWanted, load, readCheck]);
  // 좁은 창: 세션 목록을 대화 위에 겹쳐 열고, 세션을 고르면 닫습니다.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !desk.visible) return undefined;
    const sync = () => {
      const width = el.clientWidth;
      if (!width) return;
      // 목록이 둘째 칸 자리(listSlot)에 있으면 겹쳐 여는 좁은 목록을 쓰지 않아요.
      setNarrow(!inSlot && width < NARROW);
      setBodyW(width);
    };
    sync();
    // 옆 칸을 열며 목록이 접혀 넓어진 것은 그 장면을 그리기 전에 받아요(다음 장면에 받으면 칸이 겹쳤다가 나란히 놓임).
    const ro = new ResizeObserver(() => { if (sideJust.current) flushSync(sync); else sync(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [desk.visible, inSlot]);

  // 보관·삭제의 진행(메인 프로세스가 처리하며 알림). 홈을 떠났다 돌아와도 도는 작업의 진행을 이어 보입니다.
  useEffect(() => {
    window.room.soloManageState?.().then((st) => { if (st) setJob((cur) => cur || st); }).catch(() => {});
    return window.room.onSoloManage?.((p) => setJob((cur) => mergeManage(cur, p)));
  }, []);

  const rows = data?.rows || [];
  const row = rows.find((r) => r.key === sel) || null;
  // 연결한 대화 에이전트(빈 칸 안내의 아이콘)
  const connectedChat = useMemo(() => CHAT_PLATFORM_IDS.filter((id) => check?.[id]?.connected), [check]);
  // 연결한 에이전트가 하나도 없음(확인이 끝난 뒤에만): 띠·목록 바닥 카드·[새 작업]을 숨기고 가운데 한 곳에서 [에이전트 연결]로 안내해요(U-043).
  const noAgents = useMemo(() => { if (!check) return false; const c = newSessionChoices(check); return c.chat.length + c.terminal.length === 0; }, [check]);
  // 내 차례(승인·질문·계획 확인을 기다리는 세션): 목록 줄·탭의 주황 점
  const waiting = useMemo(() => waitingSessions(approvals), [approvals]);
  // 도는 작업이 모두 내 답을 기다려 다른 작업이 시작하지 못할 때: 차례를 기다리는 대화가 몇 개인지 말하고 [보기]로 첫 작업을 열어요(MA5b-09).
  const slotAsks = useMemo(() => {
    const held = Object.keys(activity).filter((k) => activity[k] && !activity[k].slotWait);
    return held.length && held.every((k) => waiting.has(k)) ? { n: held.length, key: [...waiting.keys()].find((k) => held.includes(k)) } : null;
  }, [activity, waiting]);
  // 이어 열기 터미널(⌘⇧J)이 보낸 상태(OSC 7501): 세션 키 → 항목. 목록 줄에 대화 실행 상태와 같은 모양으로 보입니다.
  const termByKey = useMemo(() => resumeTerminalStatus(desk.tabs, desk.termStatus || {}), [desk.tabs, desk.termStatus]);
  // how: 목록에서 누른 방법(U-060). 그냥 누름은 미리보기 탭, how.pin(⌘클릭·가운데 클릭)은 고정 탭. how 가 없으면(다른 길) 지금처럼 고정 탭.
  const open = (r, how = null) => {
    ++platformRequest.current;
    if (desk.tabs.some((tab) => tab.id === r.key)) { desk.select(r.key); if (how?.pin) desk.pin?.(r.key); }
    else desk.openChat(r.key, how && !how.pin ? { preview: true } : null);
    // 목록 줄을 누르면 포커스가 에이전트 책상으로(숨어 있었으면 작업 공간이 이 대화로 바뀜, lib/workspace.js).
    desk.activate?.();
    if (narrow) setListOpen(false);
  };
  const openListed = (r, show) => {
    // 클릭과 드래그 모두 홈 폴더 전체를 쓰는 세션의 기존 확인 절차를 거칩니다.
    if (r.home && !r.homeOk) {
      return window.room.soloAllowHome(r.key).then(() => { show(); load(); }).catch((e) => { if (e.code !== 'cancelled') onToast(e.message, null, 'error'); });
    }
    return show();
  };
  // 채널 작업 공간 세션(channel.workspace)은 에이전트 탭으로 열어 이어 가요(서비스 봇 v2 PR 7). 옮기지 않은 옛 방 세션만 채널로 보내요.
  const pick = (r, how = null) => r.channel && !r.channel.workspace ? onOpenAi(r.channel.roomId) : openListed(r, () => open(r, how));
  // 채널 작업 공간 탭(WorkspaceTab): 그 채널 범위의 진행·승인(App 의 방 진행·승인 요청)으로 그려요. 탭 줄·목록의 일하는 중도 그 진행으로 봐요.
  // visible: 그 칸이 보이는지(SoloView 와 같이 책상이 보이고 가려지지 않았을 때). 숨은 탭이 기록을 처음 받는 동안은 위 막대에 올리지 않아요.
  const workspaceTab = (tab, channel, focused, visible = focused) => <WorkspaceTab key={`ws-${tab.id}`} visible={visible} skey={tab.id} channel={channel} sessionAi={parseSolo(tab.id)?.ai || ''} rowName={(() => { const r = rows.find((x) => x.key === tab.id); return r ? sessionName(r) : ''; })()} activity={roomActivity[channel.roomId] || null}
    approvals={roomApprovals.filter((a) => a.roomId === channel.roomId)} approvalFocus={0} usageWarnAt={usageWarnAt} draftKey={draftKeyOf(tab.id)} focused={focused} canDecideReply={canDecideReply} onOpenAi={onOpenAi} onSettings={onSettings} onToast={onToast} />;
  const deskActivity = useMemo(() => {
    const linked = rows.filter((r) => r.channel?.workspace && roomActivity[r.channel.roomId]);
    return linked.length ? { ...activity, ...Object.fromEntries(linked.map((r) => [r.key, roomActivity[r.channel.roomId]])) } : activity;
  }, [rows, activity, roomActivity]);
  // 작업 공간에 끌어 놓은 줄·'옆에 나란히 열기'(한 작업 공간): 누른 것과 같은 길(홈 폴더 확인 포함)로 열고, 열었으면 true.
  // 확인을 취소했거나 열 수 없는 줄이면 false 라 부른 쪽이 나란히 놓기·바꿔 보기를 하지 않아요.
  const openRow = async (key) => {
    const r = rows.find((item) => item.key === key);
    if (!r || (r.channel && !r.channel.workspace)) return false;
    if (r.home && !r.homeOk) {
      try { await window.room.soloAllowHome(r.key); load(); } catch (e) { if (e.code !== 'cancelled') onToast(e.message, null, 'error'); return false; }
    }
    open(r);
    return true;
  };
  useEffect(() => { if (homeOpenRef) homeOpenRef.current = openRow; });
  // ⌘K '에이전트 작업' 줄을 대화 내용으로 찾았으면 그 작업을 열 때 찾은 자리로 옮겨 가요(App 의 openBoardAgent 가 부름).
  useEffect(() => homeJump?.attach(setJump), [homeJump]); // ⌘K 에서 작업 기록으로 찾은 자리(처음 마운트 전에 맡겨 둔 것도 여기서 가져가요)
  useEffect(() => { if (homeNewRef) homeNewRef.current = () => { void newChat(); }; });
  // 에이전트 줄·탭만 받아요(채팅 줄·탭은 채팅 책상이 받음). 목록 줄이 portal 이면 뿌리를 .app 으로.
  useSessionDrag({ rootRef: dragRoot || root, desk, mins: (state) => desk.geometryOpts?.current?.(state), accepts: agentDrag, listBar: '.session-desk-toolbar [data-tab-drop-zone]', onReorder: (id, to, bar, source) => {
    desk.activate?.();
    if (source !== 'list') { desk.reorder(id, to); return; }
    // 목록 줄(고정한 작업 포함)을 탭 줄에 놓으면 그 자리의 탭으로 열어요.
    const listed = rows.find(item => item.key === id);
    if (listed && !(listed.channel && !listed.channel.workspace)) openListed(listed, () => {
      // 홈 폴더 확인을 기다리는 사이 화면이 바뀔 수 있어, 열려 있는지·놓을 칸은 확인한 시점의 책상으로 봐요.
      const live = liveDesk.current;
      if (live.tabs.some((tab) => tab.id === id)) desk.reorder(id, to); // 이미 열린 탭은 자리만 바꿔요
      else {
        desk.drop(id, 'list', { pane: live.activePane, zone: 'center' });
        desk.reorder(id, to);
      }
      if (narrow) setListOpen(false);
    });
  }, onDrop: (id, source, target) => {
    desk.activate?.();
    if (source === 'tab') return desk.drop(id, source, target);
    const listed = rows.find(item => item.key === id);
    if (listed && !(listed.channel && !listed.channel.workspace)) openListed(listed, () => {
      // 홈 폴더 확인을 기다리는 사이 칸이 줄었으면 확인한 시점에 있는 칸으로 놓아요.
      const last = Math.max(0, liveDesk.current.panes.length - 1);
      desk.drop(id, source, target?.pane > last ? { ...target, pane: last } : target);
      if (narrow) setListOpen(false);
    });
  } });
  // 보관·삭제: 막힌 세션(삭제할 때 채널에 묶임·다른 앱에서 열림)은 빼고 셉니다. 하나 보관·보관 해제는 묻지 않고, 그 밖의 보관은 확인 창을 거칩니다.
  // opts: { after, single(하나일 때 이름), scope(범위: 전체 선택·폴더 묶음 전체), pick(선택 모드 상태) }
  // 범위로 보낼 때는 메인이 그때의 목록으로 세션을 다시 계산합니다(개수 제한 없음). 키 목록으로 보낼 때만 한 번에 2,000개까지입니다.
  const manage = async (action, list, opts = {}) => {
    const after = typeof opts === 'function' ? opts : opts.after;
    const single = typeof opts === 'object' ? opts.single : '';
    const mine = actionRows(list, action);
    const doable = mine.filter((r) => !manageBlock(r, { action }));
    if (!doable.length) return onToast(manageBlock(mine[0] || list[0], { action }) || t('solo.ui.nothingToManage'), null, 'error');
    // 일하는 중인 세션은 막지 않고 확인 창에서 멈추는 것을 알립니다(Claude·Codex 앱과 같게).
    const busy = doable.some((r) => stopsWork(r, action) || (activity[r.key] && !r.channel));
    let req = { keys: doable.map((r) => r.key) };
    if (opts.scope && opts.pick) req = pickRequest(opts.pick, opts.scope, doable, MANAGE_KEYS_MAX);
    else if (opts.scope) req = { scope: opts.scope };
    if (req.too || (req.keys && req.keys.length > MANAGE_KEYS_MAX)) return onToast(t('solo.ui.tooMany', { n: MANAGE_KEYS_MAX }), null, 'error');
    // 삭제는 메인 프로세스가 확인 창을 띄우므로 화면에서는 묻지 않습니다(두 번 뜨지 않게). 하나 보관·보관 해제는 묻지 않습니다.
    // 일하는 중인 세션은 하나라도 보관·보관 해제 전에 묻습니다(하던 일이 멈추므로).
    if (action === 'delete' || (single && !busy)) return run(action, doable, { after, req });
    // 범위로 보내면 불러오지 않은 줄에도 되풀이가 있을 수 있어 메인이 센 수를 말해요(뒤에서 또 묻지 않게).
    if (action === 'archive') req.told = req.scope ? await window.room.soloScopeRepeats(action, req.scope).catch(() => stopsOf(doable, action).repeats) : stopsOf(doable, action).repeats;
    setAsk({ action, rows: doable, after, req, title: manageAsk(action, doable, { name: single && doable.length === 1 ? single : '', stops: { ...stopsOf(doable, action, (r) => worksNow(r) || (!!activity[r.key] && !r.bgOnly)), ...(action === 'archive' ? { repeats: req.told } : {}) } }) });
    return undefined;
  };
  const idsOf = (list) => Object.fromEntries(list.filter((r) => r.id).map((r) => [r.key, r.id])); // 줄마다 보여 준 세션(메인이 처리하기 바로 앞에 견줌)
  async function run(action, list, { after, req }) {
    const owner = memo;
    if (action !== 'delete') setJob({ action, done: 0, total: list.length, stopping: false }); // 삭제는 메인의 확인 창에 답한 뒤 메인이 진행을 알려요(onSoloManage)
    try {
      const res = req?.scope ? await window.room.soloManageScope(action, req.scope, req.told) : await window.room.soloManage(action, req?.keys || list.map((r) => r.key), req?.told, idsOf(list));
      if (res?.cancelled) return;
      const r = manageResult(res, { name: list.length === 1 ? sessionName(list[0]) : '' });
      // 보관은 묻지 않고 바로 하므로 알림에서 되돌릴 수 있어요(되돌린 것도 조용히, 안 된 것만 알림)
      const keys = action === 'archive' && Array.isArray(res?.keys) && res.keys.length <= MANAGE_KEYS_MAX ? res.keys : [];
      onToast(r.text, null, r.kind || undefined, keys.length ? { label: t('chat.msg.sendUndo'), run: async () => {
        if (owner !== memo) return; // 그사이 계정이 바뀜
        try { const left = undoResult(await window.room.soloManage('unarchive', keys, undefined, idsOf(list), true)); if (left) onToast(left.text, null, left.kind || undefined); } catch (e) { onToast(e.message, null, 'error'); } finally { load(); }
      } } : null);
      if (action === 'delete' && res?.done > 0) {
        // 메인이 실제로 지운 대화를 알려 주면 그 탭을 닫습니다(전체 선택·폴더 단위처럼 목록을 마지막으로 읽은 뒤에 생긴 대화도 포함).
        if (Array.isArray(res.keys)) res.keys.forEach(key => desk.closeChat(key));
        else if (!res.failed && !Object.values(res.skipped || {}).some(Boolean)) list.forEach(item => desk.closeChat(item.key));
        else {
          // 일부만 지워졌으면(실패·건너뜀) 목록을 새로 읽어 실제로 사라진 대화의 탭만 닫습니다(지워진 대화 탭이 남지 않게).
          await load();
          const left = new Set((memo.list?.rows || []).map((r) => r.key));
          list.forEach(item => { if (!left.has(item.key)) desk.closeChat(item.key); });
        }
      }
      after?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setJob(null);
      load(); // 메인이 처리한 것은 읽어 둔 목록에 이미 반영됨
    }
  }
  // ⋯ 메뉴의 "정해진 시각에 되풀이하기": 이미 있으면 그것을 고치고, 저장하면 다음에 할 때를 알려요.
  const [routineOf, setRoutineOf] = useState(null); // { key, id(그 줄의 세션), routine }
  const saveRoutine = async (next) => {
    const saved = await window.room.soloRoutine(routineOf.key, next, routineOf.id);
    setRoutineOf(null);
    load(false, true);
    if (next && saved?.next) onToast(t('session.routine.savedNext', { when: whenText(saved.next) }));
  };
  // 세션 메뉴의 동작(목록 줄·대화 머리 줄이 함께 씀). 이름 바꾸기·선택은 부른 쪽이 그 자리에서 합니다.
  const sessionAct = async (id, target) => {
    const key = target.key;
    const sid = target.id || rows.find((r) => r.key === key)?.id; // 그 줄이 보여 준 세션: 그사이 되감아 바뀌었으면 메인이 하지 않아요
    // 옆에 나란히 열기(한 작업 공간): 누른 것과 같은 길로 연 뒤(홈 폴더 확인 포함), 열었으면 에이전트 책상을 채팅 오른쪽에 나란히
    if (id === 'beside') { if (await openRow(key)) work?.place('agent'); return; }
    if (id === 'pin') {
      try { await window.room.soloPin(key, !target.pinned, sid); load(false, true); } catch (e) { onToast(e.message, null, 'error'); }
      return;
    }
    if (id === 'routine') {
      try { const cur = await window.room.soloInfo(key); setRoutineOf({ key, id: sid, routine: cur?.routine || null }); } catch (e) { onToast(e.message, null, 'error'); }
      return;
    }
    if (id === 'read') {
      try { await window.room.soloReadReply(key, target.unreadReply); } catch (e) { onToast(e.message, null, 'error'); }
      return;
    }
    if (id === 'archive' || id === 'unarchive' || id === 'delete') return manage(id, [rows.find((r) => r.key === key) || target], { single: target.name || sessionName(target) });
    try {
      if (id === 'fork') {
        const next = await window.room.soloFork(key, sid);
        onSel(next);
        load();
        onToast(t('solo.ui.forked'));
      } else if (id === 'export') {
        if (await window.room.soloExport(key, sid)) onToast(t('workspace.panel.exported'));
      } else if (id === 'open') {
        // 채널 작업 공간이 이어 가는 대화는 작업 공간의 [터미널로 보기]와 같은 길로 열어요(터미널에서 나눈 말이 작업 공간 기록에 남음). 작업 공간이 지금 다른 플랫폼을 쓰면 이 작업만 따로
        const ch = target.channel, ws = ch ? await window.room.wsInfo(ch.roomId) : null;
        await desk.open(ch && (!ws?.has || ws.platform === target.ai) ? ch.roomId : key, 'resume'); // 열리면 보여요(TerminalWorkspace 의 open 이 성공한 뒤 onHome), 취소하면 화면은 그대로
      } else if (id === 'desktop' || id === 'copy') {
        await window.room.soloResume(key, id, sid);
        onToast(resumeDone(id));
      }
    } catch (e) {
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    }
    return undefined;
  };
  const stop = () => { setJob((cur) => (cur ? { ...cur, stopping: true } : cur)); window.room.soloManageStop().catch(() => {}); };

  // 에이전트 목록: 주 창은 둘째 칸 자리(listSlot)에 portal 로, 별도 창·자리가 없을 때는 예전처럼 이 화면 안 왼쪽에.
  const listEl = (listOpen || listMotion === 'closing') && <SessionList noAgents={noAgents} wanted={listWanted} onScreen={active} onPickCount={setPickCount} shown={!listSlot || listShown} beside={!!work?.canBeside?.('agent')} motion={listMotion} onMotionEnd={endListMotion} data={data} reading={reading} check={check} defaultFolder={defaultFolder} sel={sel} activity={activity} waiting={waiting} failed={failed} termByKey={termByKey} job={job} pickReq={pickReq} onPickUsed={() => setPickReq(null)} onPick={pick} onPinRow={(key) => desk.pin?.(key)} onJump={setJump} onNew={newChat} onNewMore={(ai) => newChat(null, ai, { pick: true })} onRefresh={({ silent } = {}) => (silent ? load(false, false, true) : Promise.all([readCheck(true), load(true, false, true, true), refreshAgentLimits()]))} resize={narrow ? null : listResize}
    onManage={manage} onStop={stop} onSessionAct={sessionAct} onSettings={onSettings} onToast={onToast} />;

  // 위쪽 알림 줄은 작업 탭 줄 바로 아래 흐름 속에 둬요(home.css .home-strips, 채팅 화면의 띠와 같은 자리). 겹쳐 띄우면 내 말풍선을 가렸고,
  // 탭 줄 위에 두면 목록을 접었을 때 [목록 펼치기]가 띠에 겹치고 탭이 그 아래로 밀렸어요.
  const strips = <>
      {(topStrip || (job && !listOpen)) && <div className="home-strips">{topStrip}{job && !listOpen && <ManageStrip job={job} onStop={stop} />}</div>}
      {/* 작업을 열어 둔 칸에는 그 입력칸 위 줄이 같은 까닭과 할 일을 알리므로 띠를 또 두지 않아요. */}
      {check && !noAgents && !desk.panes.some((id) => desk.tabs.some((x) => x.id === id && x.kind === 'chat')) && CHAT_PLATFORM_IDS.every(ai => !aiCheckLabel(check[ai] || { available: false }, aiLabelOf(ai)).ok) &&
        <div className="home-strips"><div className="ai-need home-ai-need" role="status"><Icon.Info size={14} /><span className="grow">{t('solo.ui.noneAvailable')}</span>
          <RetryButton onClick={() => readCheck(true).then(() => load(true))}>{t('solo.ui.recheck')}</RetryButton>
          {onSettings && <button type="button" className="btn sm" onClick={onSettings}>{t('home.board.connect')}</button>}
        </div></div>}
  </>;

  return (
    <main className="main home solo" ref={root}>
        <div className={`solo-body${listOpen ? '' : ' list-closed'}${narrow ? ' narrow' : ''}${listMotion ? ' list-moving' : ''}${inSlot ? ' slotted' : ''}`}>
          {listOpen && narrow && !inSlot && <div className="solo-scrim" onMouseDown={(e) => { if (!menuDismissedBy(e.nativeEvent)) setListOpen(false); }} />}
          {!inSlot && listEl}
          <SessionDesk strips={strips} paneMin={(tab) => (tab.kind === 'chat' ? soloPaneMin(sideOf(tab.id)) : 0)} work={work} rows={rows} home={memo.list?.home} activity={deskActivity} waiting={waiting} failed={failed} agents={connectedChat} noAgents={noAgents} onConnect={onSettings} onNewChat={(el) => newChat(el)} onNewTerminal={(ai) => startTerminal(ai)} picked={pickCount} listOpen={listOpen} onShowList={onFindTask || showList}
          renderChat={(tab, focused, paneW, shown = focused) => rows.find(r => r.key === tab.id)?.channel?.workspace ? workspaceTab(tab, rows.find(r => r.key === tab.id).channel, focused, shown && !deskCovered) : <SoloView defaultFolder={defaultFolder} renderWorkspace={(channel) => workspaceTab(tab, channel, focused, shown && !deskCovered)} unreadJump={unreadJump?.key === tab.id ? unreadJump : null} obscured={narrow && listOpen} visible={shown && !deskCovered} paneShown={shown} skey={tab.id} row={rows.find(r => r.key === tab.id)} check={check} activity={activity[tab.id]} slotAsks={activity[tab.id]?.slotWait && slotAsks ? { n: slotAsks.n, open: () => openRow(slotAsks.key) } : null}
              listOpen={true} focused={focused} infoMode={paneW ? infoPaneMode(paneW, 0, sideOf(tab.id)) : infoPaneMode(bodyW, listOpen && !narrow && !inSlot ? listWidth : 0, sideOf(tab.id))} /* 칸이 나뉘면 그 칸의 폭으로(작업 폭이 최소 폭보다 좁아지지 않게) */
              onInfoOpen={(open, byHand) => { if (open && byHand) askSide(); setInfoOpenOf((cur) => (!!cur[tab.id] === open ? cur : { ...cur, [tab.id]: open })); }}
              onSideOpen={(kind, byHand) => { if (kind && byHand) askSide(); setSideReqOf((cur) => ((cur[tab.id] || '') === kind ? cur : { ...cur, [tab.id]: kind })); }}
              approvals={approvals.filter(a => a.roomId === tab.id)} approvalFocus={focused ? approvalFocus : 0} usageWarnAt={usageWarnAt} draftKey={draftKeyOf(tab.id)} draftKeyOf={draftKeyOf}
              jump={jump?.key === tab.id ? jump : null} busyJob={!!job} onShowList={showList} onFindTask={onFindTask} onOpenAi={onOpenAi} onOpenKey={(key) => { desk.openChat(key); if (!keepsWork(tab.id)) desk.closeChat(tab.id); }} /* 쓰던 글·첨부·곁 질문이 있으면 시작 탭을 남겨요 */ onOpenTerminal={(a, f) => startTerminal(a, f ? { selectedFolder: f } : {})} onToast={onToast} onSessionAct={sessionAct} tabName={tab.name || ''} onRecheck={() => readCheck(true)} onCheck={takeCheck}
              onNewAt={(ai, from = tab.id, chooseFolder = true) => newChat(null, ai, { chooseFolder, from, closeFrom: !chooseFolder })} onSwitchAi={switchStartAi}
              pickAi={aiPick?.key === tab.id ? aiPick.n : 0} onPickAiUsed={() => setAiPick(null)} onImport={setImportAi} noImport={data?.noImport} onSettings={onSettings} onForgetFolder={forgetFolder}
              onPickHere={key => { showList(); setPickReq(cur => ({key, n:(cur?.n || 0)+1})); }}
              onSwitched={(key, replace = true) => { if (replace) desk.replaceChat(tab.id, key); else desk.openChat(key); load(); }} onRenamed={name => desk.renameChat(tab.id, name)} />} />
        </div>
      {importAi && <AgentImport ai={importAi} home={data?.home} onClose={() => setImportAi('')}
        onOpen={(key) => { setImportAi(''); if (narrow) setListOpen(false); desk.activate?.(); desk.openChat(key); focusDeskInput(); load(); }} />}
      {routineOf && <RoutineDialog routine={routineOf.routine} task={{ key: routineOf.key, ai: parseSolo(routineOf.key)?.ai || '' }} onClose={() => setRoutineOf(null)} onSave={saveRoutine} />}
      {ask && <Confirm title={ask.title} onClose={() => setAsk(null)} onConfirm={() => { const a = ask; setAsk(null); return run(a.action, a.rows, { after: a.after, req: a.req }); }} />}
      {listSlot && listEl && createPortal(listEl, listSlot)}
    </main>
  );
}
