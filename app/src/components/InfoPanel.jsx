import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PaneBack from './PaneBack.jsx';
import { Avatar, Chip, Confirm, Dot, FailRow, HelpTip, Icon, IconButton, LoadingText, Menu, MenuItem, MoreRow, Select, Toggle, WorkSpin } from '../ui.jsx';
import { useReadOn } from '../lib/useReadOn.js';
import { aiLabelOf, AI_STATUS, outcomeTone, outcomeLabel, shortWhen, dupNameSet, nameHint, fileSize, distinctInitials, num, ROLE_PRESETS } from '../lib/format.js';
import { lockedText } from '../lib/locked.js';
import { GuideEditButton, GuideSection } from './Guide.jsx';
import { lazyScreen } from '../lib/lazyScreen.jsx';
// 흐름 판(FlowPanel.jsx)은 크고 작업 흐름 채널에서만 써서 따로 받아요(한가할 때 미리 받고, 실패하면 다시 시도 안내).
const FlowChecks = lazyScreen(() => import('./FlowPanel.jsx'), { pick: (m) => m.FlowChecks, where: 'flowChecks' });
const FlowStages = lazyScreen(() => import('./FlowPanel.jsx'), { pick: (m) => m.FlowStages, where: 'flowStages' });
// 채널 설정과 봇 지침 고치기도 눌러야 열려요. 받는 동안은 같은 틀만 그려 자리가 움직이지 않아요.
const RoomSettingsPane = lazyScreen(() => import('./RoomSettingsPane.jsx'), { where: 'roomSettings', fallback: <div className="room-settings-pane" aria-busy="true" /> });
const GuideEditForm = lazyScreen(() => import('./RoomSettingsPane.jsx'), { pick: (m) => m.GuideEditForm, where: 'guideEdit' });
import { SourceStatus } from './FlowBrief.jsx';
import { ReviewSection } from './FlowReview.jsx';
import FlowDirection from './FlowDirection.jsx';
import ChannelWorkOverview from './ChannelWorkOverview.jsx';
import MyStyleAsk from './MyStyleAsk.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { hiddenIds, setDecisionView, showAllDecisions, useDecisionView } from '../lib/decisionView.js';
import { cardsForMe, checkLists, hasFlow, waitingInFold } from '../lib/flow.js';
import { directionStatus } from '../../electron/direction.mjs';
import { askedLine } from '../lib/consultView.js';
import { flowBasis, roleLabel, roomStages, stageLabelOf } from '../lib/stages.js';
import { LinkLine } from './RoomLink.jsx';
import { quiet } from '../lib/quiet.js';
import { openProfile } from '../lib/profileCard.js';
import { avatarRow, focusTarget, guideSummary, jumpTargets, readFolds, recordSummary, writeFolds } from '../lib/infoPanel.js';
import { activityShelfItems, activityShelfPage, joinActivityPages, updateActivity } from '../lib/roomActivity.js';
import { forgetRead, holdsLocked, keepRead, oldestSeen, onReadsStale, recallRead } from '../lib/roomReads.js';
import { roomActions } from '../lib/roomActions.js';
import { gameName, gameSummary, isMyGameTurn, useGame } from '../lib/games.js';
import { GameIcon } from './GameIcon.jsx';
import { noticeLine, noticeList, noticeWho } from '../lib/notice.js';
import { shelfLists, shelfLost } from '../lib/roomShelf.js';
import { hearGone, NOTHING } from '../lib/shotPages.js';
import { roomFiles } from '../lib/fileSource.js';
import FilePreview, { ShotPreview } from './FilePreview.jsx';
import { shotFile } from '../lib/shots.js';
import { aiMentionStatus, aiMentionStatusLabel } from '../../electron/aiMentionText.mjs';
import { botNameOf } from '../../core/botName.mjs';
import { infoTitle, roomWord, thisRoom } from '../../core/roomTerms.mjs';
import { PlatformIcon } from './AgentIcon.jsx';
import { saveMine } from '../lib/roomAi.js';
import { rolePatch } from '../lib/agentSettings.js';
import { useRoleSave } from '../lib/roleSave.js';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';
import { shownName } from '../../core/displayNames.mjs';
import { plainPreview } from '../../core/notificationPreview.mjs';
import { failure, failureText } from '../lib/failure.js';
import { Fold } from '../lib/fold.jsx';
import { useMemberPages, useRoomMembers } from '../lib/useRoomMembers.js';
import { useReread } from '../lib/useReread.js';
import { useLeaveSave, worthTelling } from '../lib/leaveSave.js';

const STATUS_TONE = { online: 'ok', busy: 'accent', offline: 'idle' };
const store = () => { try { return window.localStorage; } catch { return null; } };

// 접는 구역의 제목 줄: 단추 하나(키보드로 열고 닫기). 접혀 있을 때는 오른쪽에 요약(summary)을 보입니다.
// 줄마다 이름 · 요약 · › 뿐이에요. 고치는 일은 펼친 안에서 해요(봇 지침의 [지침 수정]).
function FoldHead({ label, count, open, onToggle, summary, id }) {
  return (
    <h3 className="fold-head">
      <button type="button" className="fold-btn" aria-expanded={open} aria-controls={`${id}-body`} onClick={onToggle}>
        <span className="fold-label">{label}</span>
        {count !== undefined && count !== '' && <span className="fold-count">{num(count)}</span>}
        {!open && summary && <span className="fold-sum">{summary}</span>}
        <span className="fold-chev" aria-hidden="true">{<Icon.Chevron open={open} size={14} />}</span>
      </button>
    </h3>
  );
}

// 방 정보(한 화면): 기능 개발 방은 AI 지침 → 내가 확인할 것 → 진행 단계 → 구성원 → 기록. 자유 논의 방은 흐름 구역 없이, 1:1 대화는 구성원(펼침)·기록.
// focus: { section: 'flow' | 'stages' | 'guide' | 'members' | 'files', nonce } 진행 줄·"내 차례"·알림·채널 메뉴에서 들어오면 그 구역을 펼쳐 보입니다.
// onOpenMessage(메시지 번호, 스레드 원글 번호): 파일·링크에서 그 메시지로 갑니다(스레드 답글이면 스레드를 엶).

// 이 채널에서 내 역할(채널에서 나): 진행 단계 담당 판정(stageRoles)이 써요. 예전에는 내 봇 선택 창에 있던 칸이에요.
// 한 번 정하면 거의 바꾸지 않는 값이라 칩을 늘어놓지 않고 지금 값 한 줄만 보여요(누르면 메뉴, 고르면 바로 저장).
// 직접 적으면 칸을 벗어나거나 Enter 를 누를 때 저장해요(lib/roleSave.js). 봇 플랫폼은 지금 값 그대로 보내요(lib/agentSettings.js rolePatch).
const OWN_ROLE = '\u0000own'; // 메뉴의 [직접 입력] 줄(역할 값과 겹치지 않는 글)
export function MyRoleRow({ room, me, onToast }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const field = useRef(null);
  const mine = useRoleSave(me.role, (next) => saveMine(window.room, room.id, rolePatch(me, next)), {
    locked: !!room.archived,
    onFail: (e) => { setError(e.message || t('room.info.roleFailed')); if (worthTelling(left, e)) onToast?.(t('room.info.roleFailed'), null, 'error'); },
  });
  const { role, typing } = mine;
  const left = useLeaveSave(() => mine.leave()); // 적던 채로 다른 대화로 가거나 옆 칸이 닫혀도 저장해요
  const typingNow = typing !== null;
  useEffect(() => { if (typingNow) field.current?.focus(); }, [typingNow]);
  const options = [
    ...[...new Set([...ROLE_PRESETS, role].filter(Boolean))].map((r) => ({ value: r, label: roleLabel(r, t) })),
    { value: OWN_ROLE, label: t('room.dlg.typeOwn') },
    { value: '', label: t('room.info.notSet'), muted: true },
  ];
  return (
    <div className="my-role-row">
      <span className="bot-others-label">{t('room.info.myRole')}<HelpTip label={t('room.info.myRole')} text={t('room.info.myRoleHelp')} /></span>
      {typingNow ? (
        <input ref={field} className="input sm" value={typing} maxLength={20} placeholder={t('room.dlg.typeOwn')} aria-label={t('room.info.myRole')} readOnly={mine.busy}
          onChange={(e) => { setError(''); mine.type(e.target.value); }} onBlur={() => void mine.leave()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); void mine.leave(); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setError(''); mine.stopTyping(); }
          }} />
      ) : (
        <Select variant="quiet" size="sm" value={role} options={options} disabled={!!room.archived} aria-label={t('room.info.myRole')} menuWidth={180}
          onChange={(v) => { setError(''); if (v === OWN_ROLE) mine.startTyping(); else void mine.pick(v); }} />
      )}
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
    </div>
  );
}

const rosterGet = (path) => window.room.api('GET', path); // 구성원이 많은 방의 멘션 명단·구성원 쪽(lib/useRoomMembers.js)

export default function InfoPanel({ snap, muted = false, onRoomAction = null, roomRow = null, onWorkspaceFile, space = null, user, prefs = null, local = null, online, connected = true, flow = null, clock, focus = null, onFocusUsed, onRoomPatch, onClose, onOpen, onDm, onJump, onOpenThread, onOpenMessage, onArtifact, onRemoveArtifact, onExport, onFlowState, onFlowReload, onTasks, onToast, onReload = null }) {
  const { t } = useT();
  // 내가 대화 화면에서 숨긴 판정 카드(이 Mac 에만 기억). 여기서 다시 보이게 할 수 있습니다.
  const hidden = hiddenIds(useDecisionView(snap.room.id));
  const hiddenWhere = roomWord(snap.room, '에서', t); // hangul-ok: phase 4.4 (josa arg of the core helper)
  const [exportMenu, setExportMenu] = useState(null);
  const [guideLong, setGuideLong] = useState(false); // 지침 전체를 펼쳤는지(길면 [더 보기])
  // 채널 설정은 이 칸 안의 한 화면이에요(r3): view 'settings' 면 채널 정보 대신 설정을 보여요. linkDraft: 다시 올릴 링크
  const [view, setView] = useState({ name: 'info' });
  // 봇 지침 고치기(한 곳): 지침 구역 안에서 바로 고쳐요. draft: 채널을 만들 때 올리지 못한 지침을 다시 올리는 경우
  const [guideEdit, setGuideEdit] = useState(null);
  // 구성원 내보내기 확인 창의 대상({ userId, name }). 채널 관리자에게만 줄마다 [내보내기]가 보여요(snap.canManageMembers).
  const [kickAsk, setKickAsk] = useState(null);
  const scroll = useRef(null);
  const scrollFrame = useRef(0);
  // 칸 맨 위에서 위로 더 당기면 구성원·파일·기록(이 대화)과 투표·게임, 작업 흐름을 한 번에 다시 읽어요(U-028). 보이던 내용은 그대로 두고, 실패하면 맨 위 한 줄.
  const [refreshNonce, setRefreshNonce] = useState(0);
  const pull = usePullRefresh(async () => {
    await Promise.all([onReload(), hasFlow(snap.room) && onFlowReload ? Promise.resolve(onFlowReload()).catch(() => {}) : null]);
    setRefreshNonce((n) => n + 1);
  }, { scrollRef: scroll, staleMs: 0, disabled: !onReload });
  const { room, artifacts, decisions, messages, me } = snap;
  const pins = useMemo(() => noticeList(snap.pins), [snap.pins]);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [open, setOpen] = useState(() => readFolds(store(), room.id));
  const detailsOpen = open.flow;
  const setDetailsOpen = (v) => setOpen((o) => { if (o.flow === v) return o; const next = { ...o, flow: v }; writeFolds(store(), room.id, next); return next; });
  const toggle = (k) => setOpen((o) => { const next = { ...o, [k]: !o[k] }; writeFolds(store(), room.id, next); return next; });
  // 구성원이 많은 방(members=lite): members 는 핵심 구성원 + 멘션 명단(수·접속 수·이름 찾기), 구성원 칸의 줄은 쪽으로 받아요(lib/useRoomMembers.js)
  const roster = useRoomMembers(snap, rosterGet, user.id);
  const members = roster.members;
  const dm = !!room.dm;
  const membersOpen = dm || open.members;
  const pages = useMemberPages(room.id, roster.lite && membersOpen, rosterGet);
  const memberRows = pages?.started ? pages.rows : snap.members;
  const exact = !roster.lite || roster.full; // 구성원 모두를 알고 있는지(아니면 접속 수는 보이지 않음. 다시 연결 뒤 다시 받는 동안은 지난 명단으로)
  const memberTotal = roster.lite ? roster.total : members.length;
  const onlineHere = exact && online ? members.filter((m) => online.has(m.userId)).length : null;
  useEffect(() => { if (roster.lite && membersOpen) roster.want?.(); }, [roster.lite, membersOpen, roster.want]);
  const memberList = useRef(null);
  const lastTop = useRef(0);
  // 구성원 칸 끝에서 한 화면 앞까지 아래로 내렸을 때만 다음 쪽(당겨서 새로고침은 맨 위에서 위로 당길 때라 겹치지 않음). 실패는 끝 한 줄(MoreRow)
  const onPaneScroll = (e) => {
    const pane = e.currentTarget;
    const top = pane.scrollTop;
    const down = top > 0 && top > lastTop.current;
    lastTop.current = top;
    const list = memberList.current;
    if (!pages || !down || !list || pages.done || pages.loading || pages.failed) return;
    if (list.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom <= pane.clientHeight) pages.more();
  };
  const dupNames = dupNameSet(members); // 같은 이름이 둘 이상이면 메일 앞부분을 함께 보여 줍니다.
  const canEdit = !!me && !room.archived;
  // 맨 아래 나가기 줄: 머리 ⋯ 메뉴와 같은 규칙(혼자 남은 채널이면 나가기 대신 채널 삭제)
  const exit = onRoomAction ? roomActions(roomRow || { id: room.id, joined: true }, user).find((x) => ['leave', 'deleteRoom'].includes(x.id)) || null : null;
  // 판정 대기: 불러온 메시지에 있는 요청에, 서버가 방 전체에서 따로 준 대기 요청(openRequests)을 더합니다.
  // 불러온 범위(최근 쪽)에만 기대면 오래된 요청이 빠지고, 위로 올려 불러오는 데 따라 목록과 수가 바뀝니다.
  const waiting = useMemo(() => {
    const here = messages.filter((m) => m.kind === 'decision_request' && !m.decision);
    const seen = new Set(here.map((m) => m.id));
    const more = (snap.openRequests || []).filter((r) => !seen.has(r.id) && !r.locked && r.title).map((r) => ({
      id: r.id, kind: 'decision_request', targetUserId: r.targetUserId, outdatedQuestion: !!r.outdatedQuestion, body: '', meta: { title: r.title },
      targetName: members.find((x) => x.userId === r.targetUserId)?.name || '',
    }));
    return [...more, ...here].sort((x, y) => x.id - y.id);
  }, [messages, snap.openRequests, members]);
  // 판정 카드가 현재 메시지 페이지 밖에 있어도 서버가 원 요청에서 보낸 종류를 우선합니다.
  // 옛 서버 응답에는 decisionKind가 없으므로 기존 메시지 조회와 기술 검토 기본값을 유지합니다.
  const kindOf = (requestId) => messages.find((m) => m.id === requestId)?.meta?.decisionKind || 'tech';
  const feature = hasFlow(room);
  const stagesHere = feature ? roomStages(room) : [];
  const nowAt = stagesHere.findIndex((s) => s.id === room.stage);
  const stageNow = nowAt >= 0 ? stageLabelOf(stagesHere[nowAt], t) : '';
  const { total: checks } = feature ? checkLists(flow, room) : { total: 0 };
  const directionRows = feature && room.direction?.rows?.length ? directionStatus(room.direction, snap.directionAnswers, members, stagesHere, user.id).rows.filter((r) => r.waiting.includes(user.id)).length : 0;
  const canSet = !!me && !room.archived; // 진행 단계 줄의 [설정]
  const foldChecks = feature ? checks + cardsForMe(flow, { directionRows }) + waitingInFold(flow, room) : 0; // 접힌 진행 단계 묶음의 수: 묶음 안에서 내가 정할 카드 모두
  const showGuide = !dm && (room.aiGuide || room.aiGuideLocked || snap.canEditGuide || room.questionContext);
  const recordCount = decisions.length + waiting.length;
  // 기록 줄의 제목은 무엇을 물었는지(질문의 첫 줄). 질문이 받아 둔 글에 없으면(오래된 판정) 예전처럼 답의 첫 줄이에요.
  const askedOf = (questionId) => (questionId ? askedLine((snap.messages || []).find((m) => m.id === questionId), t) : '');
  // [내보내기]를 보일 구성원: 채널 관리자(서버가 준 canManageMembers)에게만, 나와 채널을 만든 사람은 빼고(서버 규칙과 같음).
  const kickable = (m) => !!snap.canManageMembers && !dm && !room.archived && m.userId !== user.id && m.userId !== room.createdBy;
  // 내보내기: 끝나면 서버가 보내는 구성원 변경 알림(member.changed)이 목록에서 그 사람을 빼요. 실패는 알림으로(서버가 준 까닭 그대로).
  const kick = async () => {
    const target = kickAsk;
    try {
      await window.room.api('DELETE', `/api/rooms/${room.id}/members/${target.userId}`);
      setKickAsk(null);
    } catch (e) {
      setKickAsk(null);
      onToast?.(e.message, null, 'error');
    }
  };
  // 파일·링크를 다시 모을 때: 불러온 메시지의 번호·수정 시각·삭제·스레드 답글 수 가운데 하나라도 바뀌거나, 스레드 답글을 고치거나 지웠으면(shelfNonce)
  const shelfVersion = `${snap.shelfNonce || 0}:${messages.map((m) => `${m.id}.${m.editedAt || ''}.${m.deleted ? 1 : 0}.${m.thread?.count || 0}`).join(',')}`;

  // 들어온 곳에 맞는 구역을 펼치고 그 자리로 옮깁니다(접힌 구역이면 먼저 펼침).
  function showSection(id) {
    cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      const pane = scroll.current;
      if (!pane) return;
      const section = id && pane.querySelector(`#${id}`);
      const top = section ? pane.scrollTop + section.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8 : 0;
      pane.scrollTo({top, behavior:'instant'});
    });
  }
  // 다른 채널로 옮기면 채널 정보 첫 화면으로 돌아가요.
  // 아래에서 옮겨 온 자리(focus)를 여는 것보다 먼저 돌아야 해요. 나중에 돌면 처음 열 때 채널 설정·지침 고치기를 다시 덮어요(QA MA4c-01).
  useLayoutEffect(() => { setView({ name: 'info' }); setGuideEdit(null); }, [room.id]);
  // 봇 지침 고치기를 열어요: 지침 구역을 펼치고 그 자리로 옮겨요.
  function editGuide(draft = '') {
    setView({ name: 'info' });
    setGuideEdit({ draft });
    if (!open.guide) toggle('guide');
    showSection('info-guide');
  }
  useLayoutEffect(() => {
    if (!focus || (focus.roomId && focus.roomId !== room.id)) return; // 다른 방에서 연 구역은 따르지 않음
    usedFocus.current = focus.nonce;
    if (focus.section === 'settings') { setView({ name: 'settings', linkDraft: focus.linkDraft || '', asked: focus.nonce }); return undefined; }
    if (focus.section === 'guideEdit') { editGuide(focus.guideDraft || ''); return () => cancelAnimationFrame(scrollFrame.current); }
    setView({ name: 'info' });
    const id = focusTarget(focus.section, { feature, checks });
    if (id === 'info-stages' || id === 'info-checks' || id === 'info-direction') setDetailsOpen(true);
    if (id === 'info-guide' && !open.guide) toggle('guide');
    if (id === 'info-members' && !membersOpen) toggle('members');
    if (id === 'info-files' && !open.files) toggle('files');
    if (!focus.taskId || !snap.tasks?.some(t => t.id === focus.taskId && !t.locked && t.status !== 'dropped')) showSection(id);
    return () => cancelAnimationFrame(scrollFrame.current);
  }, [focus?.nonce]);
  // 옮긴 요청은 이 패널이 내려갈 때(닫음·다른 방·스레드에 가려짐) App 에 알려 비웁니다. 남겨 두면 다시 열 때마다 접어 둔 구역이 다시
  // 펼쳐지고 그 자리로 튑니다. 바로 비우지 않는 까닭: 접힌 단계의 할 일로 갈 때 단계를 펼친 다음 렌더에서 그 요청을 씁니다.
  const usedFocus = useRef(null);
  const usedFocusDone = useRef(onFocusUsed);
  usedFocusDone.current = onFocusUsed;
  useEffect(() => () => { if (usedFocus.current != null) usedFocusDone.current?.(usedFocus.current); }, []);

  // 바로 가기: 접힌 구역이면 펼친 뒤 옮깁니다.
  function jump(id) {
    if (id === 'info-stages' || id === 'info-checks') setDetailsOpen(true);
    if (id === 'info-members' && !membersOpen) toggle('members');
    if (id === 'info-files' && !open.files) toggle('files');
    if (id === 'info-records' && !open.records) toggle('records');
    showSection(id);
  }

  return (
    <aside className="side-panel info-panel">
      <header className="panel-head">
        <PaneBack title={room.title} onClick={onClose} />
        <div className="panel-title"><h2>{infoTitle(room, t)}</h2></div>
        <IconButton className="pane-head-close" tipClass="pane-head-close-tip" label={t('room.info.closeSide')} shortcut="⌘J" onClick={onClose}><Icon.Close size={16} /></IconButton>
      </header>
      {view.name === 'settings' ? <RoomSettingsPane key={room.id} snap={snap} space={space} linkDraft={view.linkDraft} startPage={view.page} asked={view.asked} connected={connected} info={roomRow} user={user} onRoomAction={onRoomAction} onToast={onToast} onGuide={showGuide ? () => editGuide() : null} onBack={() => setView({ name: 'info' })} /> : <>
      {/* 둘째 머리 줄(52px): 옆 대화 칸 머리 줄과 같은 높이라 아래 선이 이어집니다. 무엇의 정보인지(대화 이름·구성원 수)를 보여 줍니다. */}
      <div className="panel-subhead"><span className="panel-subhead-title">{room.title}</span><span className="panel-subhead-meta">{room.dm ? t('room.share.dm') : t('room.info.meta.members', { n: roster.lite ? memberTotal : members.filter((x) => !x.disabled).length })}</span></div>
      {/* 지침을 펼쳐 길어졌을 때 아래 구역으로 바로 가는 줄(펼쳤을 때만 보여요) */}
      {showGuide && open.guide && guideLong && (
        <nav className="info-jump" aria-label={t('room.info.jump')}>
          {jumpTargets({ feature, checks }).map(([id, label]) => <button key={id} onClick={() => jump(id)}>{label}</button>)}
        </nav>
      )}
      <div className="panel-scroll" ref={scroll} onScroll={onPaneScroll}>
        <PullRefresh pull={pull} />
        {/* 채널이 무엇인지 먼저: 설명과 참고 링크. 이름은 바로 위 머리 줄에 있어요. */}
        {/* 둘 다 없으면 빈 칸이라 CSS(:empty)가 숨겨요. 링크 줄은 늘 그려 둬요: 고치는 중에 링크가 비워져도 쓰던 글과 포커스를 잃지 않게. */}
        {!dm && (
          <section className="info-about">
            {room.description && <p className="info-desc selectable">{room.description}</p>}
            <LinkLine room={room} canEdit={!!snap.canEditGuide} />
          </section>
        )}

        <section id="info-members" className={dm ? '' : 'fold info-main'}>
          {dm ? (
            <h3>{t('room.info.members')} <span>{num(members.length)}</span>{connected && onlineHere != null && <span className="h3-note">{t('room.info.online', { n: onlineHere })}</span>}</h3>
          ) : (
            <FoldHead id="info-members" label={t('room.info.members')} count={memberTotal} open={open.members} onToggle={() => toggle('members')}
              summary={connected && onlineHere != null ? t('room.info.online', { n: onlineHere }) : ''} />
          )}
          {/* 접혀 있어도 얼굴이 보이고(누르면 프로필), 그 옆에서 바로 초대해요. 모두 보기는 제목 줄 */}
          <Fold open={!dm && !membersOpen}>{!dm && !membersOpen && <MemberFaces roomId={room.id} members={memberRows} total={memberTotal} online={connected ? online : null} onInvite={canEdit ? () => onOpen('invite') : null} />}</Fold>
          <Fold open={membersOpen}>{membersOpen && (
            <div id="info-members-body">
              {!dm && connected && onlineHere != null && <p className="fold-note">{t('room.info.online', { n: onlineHere })}</p>}
              {/* 채널에서 나: 내 역할(진행 단계 담당 판정). 사람이 많아도 내려가지 않고 보이게 목록 위에 둬요. 다이렉트 메시지에는 진행 단계가 없어 두지 않아요 */}
              {me && !dm && <MyRoleRow room={room} me={me} onToast={onToast} />}
              <ul className="member-list" ref={memberList}>
                {memberRows.map((m) => (
                  <li key={m.userId}>
                    {/* 구성원 줄을 누르면 그 사람의 프로필 창이 뜹니다. */}
                    <button type="button" className="who-btn row" aria-label={t('room.info.profileOf', { name: m.name })} onClick={() => openProfile({ userId: m.userId, roomId: room.id })}>
                      <span className="avatar-wrap" title={connected ? (online?.has(m.userId) ? t('room.presence.online') : t('room.presence.offline')) : undefined}>
                        <Avatar id={m.userId} name={m.name} />
                        {connected && online?.has(m.userId) && <i className="presence" />}
                      </span>
                      <span className="member-text">
                        <span className="member-name">{m.name}{m.userId === user.id && <span className="me-tag">{t('room.info.me')}</span>}{m.disabled && <span className="me-tag">{t('room.people.disabled')}</span>}</span>
                        <span className="member-sub">{[...new Set([roleLabel(m.role, t), roleLabel(m.title, t), nameHint({ ...m, title: roleLabel(m.title, t) }, dupNames), m.statusText].filter(Boolean))].join(' · ') || t('room.info.noRole')}</span>
                      </span>
                    </button>
                    {/* 다른 구성원과 바로 1:1 대화를 엽니다(1:1 대화 안에서는 이미 그 대화라 숨김). */}
                    {!dm && m.userId !== user.id && !m.disabled && onDm && (
                      <IconButton className="member-dm" label={t('room.info.messageTo', { name: m.name })} busyLabel={t('room.info.openingDm')} onClick={() => quiet(onDm(m.userId))}><Icon.Chat size={14} /></IconButton>
                    )}
                    {/* 채널 관리자의 [내보내기]: 나와 채널을 만든 사람은 빼고(서버도 거절). 확인 창을 거쳐요 */}
                    {kickable(m) && (
                      <IconButton className="member-kick" label={t('room.members.kickOf', { name: m.name })} onClick={() => setKickAsk({ userId: m.userId, name: m.name })}><Icon.PersonRemove size={14} /></IconButton>
                    )}
                    {m.ai !== 'none' && !m.disabled && (
                      <span className="member-ai" title={t('room.info.aiTitle', { bot: botNameOf(m, t), call: aiMentionStatusLabel(m), research: AI_STATUS[m.aiStatus] || AI_STATUS.offline })}>
                        {aiMentionStatus(m) === 'busy' ? <WorkSpin /> : <Dot tone={STATUS_TONE[aiMentionStatus(m)] || 'idle'} />}<span className="member-ai-text">{botNameOf(m, t)} · <span className="member-ai-plat"><PlatformIcon id={m.ai} label={aiLabelOf(m.ai) || m.ai} size={12} />{aiLabelOf(m.ai) || m.ai}</span> · {aiMentionStatusLabel(m)}</span>
                      </span>
                    )}
                  </li>
                ))}
                {/* 다음 쪽: 방 목록·접속자 목록 끝과 같은 줄(받는 중 · 못 받음, 누르면 그 쪽만 다시) */}
                {pages && <MoreRow as="li" className="member-more" loading={pages.loading && pages.started} failed={pages.failed} error={pages.error} text={t('room.members.moreFailed')} onMore={pages.more} />}
              </ul>
              {canEdit && !dm && <button className="quiet-row" onClick={() => onOpen('invite')}><Icon.PersonAdd size={16} />{t('room.members.invite')}</button>}
              {/* 채널 봇의 플랫폼·모델은 채널 입력칸의 내 봇 칩(BotChip.jsx) 한곳에서 정해요 */}
            </div>
          )}</Fold>
        </section>

        {/* 파일·링크: 이 Mac 에 받아 둔 메시지에서 모은 첨부와 링크. 참여한 채널만(검색과 같은 범위). 기본은 접힘(요약 "파일 3 · 링크 5"). */}
        {me && <ShelfSection room={room} members={members} onWorkspaceFile={!room.dm && !room.archived ? onWorkspaceFile : null} version={shelfVersion} open={open.files} onToggle={() => toggle('files')} onOpenMessage={onOpenMessage} onToast={onToast} />}
        {feature && (
          <details id="info-flow" className="channel-work-details" open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)}>
            <summary><span className="fold-label">{t('room.dlg.stages')}</span>{detailsOpen && !foldChecks && <span className="fold-count">{num(roomStages(room).length)}</span>}{foldChecks > 0 && <span className="fold-count">{t('room.info.toCheck', { n: foldChecks })}</span>}{!detailsOpen && stageNow && <span className="fold-sum">{stageNow}</span>}{detailsOpen && canSet && <span className="flow-set-room" aria-hidden="true">{t('flow.panel.settings')}</span>}<span className="fold-chev" aria-hidden="true"><Icon.Chevron open={detailsOpen} size={14} /></span></summary>
            {detailsOpen && <>
            {/* 제목은 접는 줄 하나뿐이에요. 단계 고치기와 켜고 끄기는 채널 설정 한 곳(U-030)으로 바로 가요 */}
            {canSet && <button type="button" className="link-btn flow-set" aria-label={t('chat.room.changeInSettings')} onClick={() => setView({ name: 'settings', page: 'stages' })}>{t('flow.panel.settings')}</button>}
            {/* 이 채널의 방향(단계마다 만들 것·정할 사람·끝 기준과 동의): 단계 줄을 열지 않아도 맨 위에 보여요 */}
            <section id="info-direction" data-sim-pin>
              <FlowDirection roomId={room.id} room={room} answers={snap.directionAnswers} members={members} stages={roomStages(room)} me={user} flow={flow} openAt={focus?.section === 'direction' ? focus.nonce : 0} onToast={onToast} onFlowState={onFlowState} />
            </section>
            {/* 다시 검토 카드·받은 답으로 다시 검토·협의 요청 초안: 방향 카드 바로 아래 */}
            <section id="info-review" data-sim-pin>
              <ReviewSection roomId={room.id} review={flow?.review || null} consults={flow?.consults || []} flow={flow} stages={roomStages(room)} members={members} me={user} onToast={onToast} onFlowState={onFlowState} onFlowReload={onFlowReload} />
            </section>
            {/* 내 방식 제안("다음에도 이렇게 할까요?"): 나에게만 떠요 */}
            {flow?.myStyle?.ask && <section id="info-my-style-ask" data-sim-pin><MyStyleAsk key={flow.myStyle.ask.id} roomId={room.id} flow={flow} onToast={onToast} onFlowState={onFlowState} /></section>}
            <FlowChecks onOpenThread={onOpenThread} snap={snap} user={user} online={online} flow={flow} onFlowState={onFlowState} onFlowReload={onFlowReload} onToast={onToast} />
            <FlowStages onWorkspace={() => onOpen('workspace')} taskFocus={focus?.roomId === room.id && focus.taskId ? focus : null} snap={snap} user={user} online={online} flow={flow} local={local} clock={clock} onFlowState={onFlowState} onTasks={onTasks} onRoomPatch={onRoomPatch} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} />
          </>}
          </details>
        )}

        {/* 답·판정을 기다리는 것은 작업 흐름을 접어 두어도 보여요 */}
        {feature && <ChannelWorkOverview pendingOnly snap={snap} connected={connected} waiting={waiting.filter(m => !m.locked && (m.meta?.title || m.body))} onJump={onJump} />}
        {/* 작업 공간이 기준 문서를 정리하며 읽은 자료(링크·지침·폴더)의 상태: "에이전트가 읽은 자료 N/M", 펼치면 자료마다 상태와 고칠 단추 */}
        {feature && <SourceStatus roomId={room.id} brief={flow?.brief} onOpen={onOpen} onToast={onToast} />}

        {/* 고정한 글(공지): 본문 위 공지 줄을 숨겨도 여기서 다시 찾아요 */}
        {pins.length > 0 && (
          <section id="info-pins" className="fold">
            <FoldHead id="info-pins" label={t('room.info.pins')} count={pins.length} open={pinsOpen} onToggle={() => setPinsOpen((o) => !o)} summary={noticeLine(pins[0])} />
            <Fold open={pinsOpen}>{pinsOpen && (
              <div id="info-pins-body">
                <ul className="decision-list">
                  {pins.map((p) => (
                    <li key={p.messageId}><button type="button" onClick={() => onJump(p.messageId)}><span className="decision-list-title">{noticeLine(p)}</span><span className="decision-list-sub">{noticeWho(p, members)}</span></button></li>
                  ))}
                </ul>
              </div>
            )}</Fold>
          </section>
        )}
        {me && <ActivityCollectionSection key={`${user.id}:${room.id}`} refresh={refreshNonce} roomId={room.id} dm={!!room.dm} messages={messages} open={open.activities} onToggle={() => toggle('activities')} onOpenMessage={onOpenMessage}
          meId={user.id} nameOf={(id) => (members || []).find((m) => m.userId === id)?.name || ''} />}

        {/* 기록: 산출물과 판정 기록. 기본은 접힘(요약 "산출물 2 · 판정 3"). */}
        <section id="info-records" className="fold">
          <FoldHead id="info-records" label={t('room.info.records')} open={open.records} onToggle={() => toggle('records')} summary={recordSummary(artifacts.length, recordCount)} />
          <Fold open={open.records}>{open.records && (
            <div id="info-records-body">
              <h4 className="fold-sub">{t('room.info.materials')} <span>{artifacts.length ? num(artifacts.length) : ''}</span></h4>
              <ul className="artifact-list record-list">
                {artifacts.map((a) => (
                  <li key={a.id}>
                    <span className="artifact-text">
                      <span className="artifact-kind">{a.kind}</span>
                      {a.url
                        ? <a className="artifact-title link" {...externalLinkProps(a.url, (u) => window.room.openExternal(u))} title={a.url}>{a.title}<Icon.Out size={12} /></a>
                        : <span className="artifact-title">{lockedText(a) || a.title}</span>}
                      <span className="artifact-sub">{a.ref && <code>{a.ref}</code>}{a.updatedByName} · {shortWhen(a.updatedAt)}</span>
                    </span>
                    {canEdit && (
                      <span className="row-actions">
                        <IconButton label={t('common.edit')} onClick={() => onArtifact(a)}><Icon.Edit size={14} /></IconButton>
                        <IconButton label={t('common.delete')} onClick={() => onRemoveArtifact(a)}><Icon.Trash size={14} /></IconButton>
                      </span>
                    )}
                    <Chip tone={a.status === 'confirmed' ? 'ok' : undefined}>{a.status === 'confirmed' ? t('room.info.confirmed') : t('room.info.draft')}</Chip>
                  </li>
                ))}
              </ul>
              {!artifacts.length && !canEdit && <p className="section-empty">{t('room.info.noMaterials')}</p>}
              {canEdit && <button className="quiet-row" onClick={() => onArtifact(null)}><Icon.Plus size={16} />{t('room.info.addMaterial')}</button>}

              <h4 className="fold-sub" id="info-decisions">{t('room.info.decisionLog')} <span>{recordCount ? num(recordCount) : ''}</span>
                {onExport && <button className="h3-action" aria-haspopup="menu" aria-expanded={!!exportMenu} onClick={(e) => setExportMenu(e.currentTarget)}><Icon.Download size={14} />{t('room.info.export')}</button>}
              </h4>
              {exportMenu && (
                <Menu anchor={exportMenu} align="right" onClose={() => setExportMenu(null)} width={210}>
                  <MenuItem icon={<Icon.Download size={16} />} onClick={() => { setExportMenu(null); quiet(onExport('file')); }}>{t('room.info.saveFile')}</MenuItem>
                  <MenuItem icon={<Icon.Copy size={16} />} onClick={() => { setExportMenu(null); quiet(onExport('copy')); }}>{t('room.info.copyClip')}</MenuItem>
                </Menu>
              )}
              {hidden.length > 0 && (
                <p className="section-empty">{t('room.info.hiddenCards', { where: hiddenWhere, n: hidden.length })} · <button type="button" className="link-btn" onClick={() => showAllDecisions(snap.room.id)}>{t('room.info.showAgain')}</button></p>
              )}
              {recordCount === 0 && <p className="section-empty">{t('room.info.noDecisions')}</p>}
              <ul className="decision-list">
                {waiting.map((m) => (
                  <li key={`w${m.id}`}>
                    <button onClick={() => onJump(m.id)}>
                      <span className="decision-list-title">{askedOf(m.meta?.questionId) || m.meta?.title || m.body}</span>
                      <span className="decision-list-sub"><Icon.Clock size={12} />{m.outdatedQuestion || m.meta?.outdatedQuestion ? t('room.info.recheck') : m.targetUserId === user.id ? t('room.info.waitMine') : t('room.info.waitOther', { name: m.targetName || t('home.myTurn.owner') })}</span>
                    </button>
                  </li>
                ))}
                {[...decisions].reverse().map((d) => (
                  <li key={d.id}>
                    <button onClick={() => { setDecisionView(snap.room.id, d.requestId, ''); onJump(d.requestId); }}>
                      <span className="decision-list-title">{lockedText(d) || askedOf(d.questionId ?? snap.messages.find((m) => m.id === d.requestId)?.meta?.questionId) || plainPreview(d.title)}</span>
                      <span className="decision-list-sub"><Chip tone={outcomeTone(d.outcome, d.choice)}>{d.outcome === 'chosen' ? outcomeLabel('tech', d.outcome, d.choice) : outcomeLabel(d.decisionKind || kindOf(d.requestId), d.outcome, d.choice)}</Chip>{shownName(d.decidedByName, t)} · {shortWhen(d.createdAt)}{d.answerEdited && ` · ${t('chat.msg.answerEditedAfter')}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}</Fold>
        </section>
        {/* 이 방의 AI 지침(이 방의 기획): 누구나 볼 수 있고, 방 구성원과 공간·서버 관리자가 방 설정에서 고칩니다. 기본은 접힘. */}
        {showGuide && (
          <section id="info-guide" className="fold">
            <FoldHead id="info-guide" label={t('room.info.guide')} open={open.guide} onToggle={() => toggle('guide')}
              summary={room.aiGuide ? guideSummary(room.aiGuide) : room.aiGuideLocked || flowBasis(room) ? '' : t('room.info.none')} />
            <Fold open={open.guide}>{open.guide && (
              <>
                <div id="info-guide-body">
                  {guideEdit && snap.canEditGuide && !room.archived
                    ? <GuideEditForm room={room} draft={guideEdit.draft} onDone={() => setGuideEdit(null)} />
                    : <GuideSection room={room} open={guideLong} onToggle={() => setGuideLong((o) => !o)} />}
                </div>
                {!guideEdit && !flowBasis(room) && !room.aiGuideLocked && feature && (
                  <div className="guide-empty">
                    <p className="hint">{t('room.info.guideStart')}</p>
                  </div>
                )}
                {!guideEdit && <GuideEditButton room={room} canEdit={snap.canEditGuide} onEdit={() => editGuide()} />}
              </>
            )}</Fold>
          </section>
        )}

        {/* 맨 아래: 자주 바꾸는 알림은 스위치로, 채널 설정은 이 칸 안의 한 화면으로(머리 ⋯ 의 채널 설정과 같은 곳), 나가기는 확인 창을 거쳐요 */}
        {me && !room.archived && (
          <section className="info-foot">
            {onRoomAction && <div className="info-row"><Icon.Bell size={16} /><span>{t('room.info.notify')}</span><Toggle checked={!muted} onChange={() => onRoomAction('mute')} label={t('room.info.notify')} /></div>}
            {!dm && <button type="button" className="info-row" onClick={() => setView({ name: 'settings' })}><Icon.Gear size={16} /><span>{t('room.dlg.settingsTitle')}</span><Icon.Right size={14} /></button>}
            {!dm && exit && <button type="button" className="info-row danger" onClick={() => onRoomAction(exit.id)}>{exit.id === 'deleteRoom' ? <Icon.Trash size={16} /> : <Icon.Exit size={16} />}<span>{t(exit.label)}</span></button>}
          </section>
        )}
      </div>
      </>}
      {/* 단추 이름·위험색은 정해서 줘요: 질문의 동사로 고르면 영어 화면에서 한글 이름("Remove 이동료 …")일 때 [Confirm]으로 바뀌어요 */}
      {kickAsk && <Confirm title={t('room.members.askKick', { name: kickAsk.name })} confirmLabel={t('room.members.kick')} danger onClose={() => setKickAsk(null)} onConfirm={kick} />}
    </aside>
  );
}

const cannotRead = (error) => [401, 403, 404].includes(error?.status) || ['no_room', 'not_member', 'session_changed'].includes(error?.code);
// 대화 목록에 아직 열지 않은 이전 페이지도 방 구성원 권한으로 읽습니다. 읽은 것은 채널마다 기억해, 다시 열면 새 쪽만 더 읽어요(lib/roomReads.js).
export function ActivityCollectionSection({ roomId, refresh = 0, dm = null, messages, open, onToggle, onOpenMessage, meId = null, nameOf = () => '' }) {
  const { t } = useT();
  const [history, setHistory] = useState(() => recallRead(roomId));
  const [problem, setProblem] = useState('');
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const tried = useRef(null); // 마지막에 읽으려던 자리(null 이면 최신 쪽): 실패하면 그 쪽만 다시
  const rereading = useRef(null); // 다시 이어진 뒤 새로 읽는 중인 것
  const body = useRef(null); // 목록이 있는 자리(지금 보이는 줄을 찾아요)
  const behind = useRef(false); // 보이는 목록이 끊기기 전 것(다시 읽는 중이거나 읽지 못함): 기억해 두지 않아요
  const load = useCallback(async (before = null, reset = false) => {
    if (pending.current && !reset) return;
    const seq = ++generation.current;
    pending.current = true;
    setLoading(true);
    tried.current = before;
    if (reset) { rereading.current = null; behind.current = false; setHistory(null); setProblem(''); }
    try {
      const query = before === null ? 'latest=1' : `before=${before}`;
      const reply = await window.room.api('GET', `/api/rooms/${roomId}?${query}&limit=80`);
      if (seq !== generation.current) return;
      if (reply.me === null) {
        setHistory(null);
        forgetRead(roomId);
        setDenied(true);
        setProblem(failure(null, 'room.info.collectionDenied', { where: thisRoom(dm, '의', t) })); // hangul-ok: phase 4.4 (josa arg of the core helper)
        return;
      }
      const page = activityShelfPage(reply, before);
      setDenied(false);
      setHistory(previous => joinActivityPages(previous, page, before));
      setProblem('');
    } catch (error) {
      if (seq !== generation.current) return;
      if (cannotRead(error)) {
        setDenied(true);
        setHistory(null);
        forgetRead(roomId);
      }
      setProblem(failure(error, 'room.info.collectionFailed'));
    } finally {
      if (seq === generation.current) { pending.current = false; setLoading(false); }
    }
  }, [roomId, t]);
  useEffect(() => {
    if (!open) return undefined;
    void load(null);
    const unsubscribe = window.room.onEvent?.(message => {
      if (['blocks.changed', 'account.cache.removed'].includes(message.type) || (message.type === 'room.cleared' && message.roomId === roomId)) {
        setDenied(true);
        void load(null, true);
      } else if (message.type === 'event' && message.roomId === roomId) {
        setHistory(previous => updateActivity(previous, message));
        rereading.current = updateActivity(rereading.current, message);
      }
    });
    return () => {
      generation.current += 1; pending.current = false; unsubscribe?.();
      if (behind.current) { rereading.current = null; behind.current = false; setHistory(null); } // 다시 읽는 사이 접으면 남기지 않고 버려요
    };
  }, [open, roomId, load]);

  useEffect(() => { if (history && !behind.current) keepRead(roomId, history, updateActivity); }, [roomId, history]);

  // 끊겼다 다시 이어짐: 그사이 고치거나 지운 것이 남아 있을 수 있어요. 접혀 있으면 버리고, 펴 있으면 보이던 목록은 둔 채 지금 보는 자리까지 새로 읽어 한 번에 바꿔요(폰 RoomDetails.jsx 와 같음). 읽지 못하면 그대로 두고 다음 연결을 기다려요.
  const [round, setRound] = useState(0);
  const reread = useRef(null);
  reread.current = async () => {
    setRound(n => n + 1);
    if (!open || !history) { setHistory(null); if (open) void load(null, true); return; }
    const seq = ++generation.current;
    pending.current = true;
    setLoading(true);
    setProblem('');
    const to = Math.max(history.before ?? 0, oldestSeen(body.current));
    rereading.current = { messages: [], before: null, last: null, hasMore: true };
    behind.current = true;
    try {
      while (rereading.current.hasMore && !(rereading.current.before !== null && rereading.current.before <= to)) {
        const { before } = rereading.current;
        const reply = await window.room.api('GET', `/api/rooms/${roomId}?${before === null ? 'latest=1' : `before=${before}`}&limit=80`);
        if (seq !== generation.current) return;
        if (reply.me === null) throw Object.assign(new Error('no access'), { status: 403 });
        rereading.current = joinActivityPages(rereading.current, activityShelfPage(reply, before), before);
      }
      behind.current = false;
      setHistory(rereading.current);
    } catch (error) {
      if (seq !== generation.current) return;
      if (cannotRead(error)) { void load(null, true); return; } // 볼 수 없게 됨: 까닭을 보여요
    }
    rereading.current = null;
    pending.current = false;
    setLoading(false);
  };
  const locked = useRef(false); // 열리지 않은 글이 있는지: 열쇠가 온 것은 그때만 다시 읽어요
  locked.current = holdsLocked(history);
  useEffect(() => onReadsStale((why) => { if (why !== 'keys' || locked.current || holdsLocked(rereading.current)) void reread.current(); }), []);

  // 정보 칸을 당겨 새로 읽으면(refresh) 보이던 목록은 둔 채 최신 쪽을 다시 받아요.
  const refreshed = useRef(refresh);
  useEffect(() => {
    if (refreshed.current === refresh) return;
    refreshed.current = refresh;
    if (open) void (behind.current ? reread.current() : load(null));
  }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  // 대화방 게임은 서버 목록(GET /games)으로 오래된 것도 찾아요. 불러온 글에 없는 카드는 글 하나씩 받아 제목을 풀어요(20개까지).
  const [olderGames, setOlderGames] = useState([]);
  useEffect(() => {
    if (!open || denied) return undefined;
    let alive = true;
    window.room.api('GET', `/api/rooms/${roomId}/games?limit=20`).then(async (r) => {
      const known = new Set([...(history?.messages || []), ...(messages || [])].map((m) => m.id));
      const missing = (r.games || []).filter((g) => !known.has(g.id)).slice(0, 20);
      const got = await Promise.all(missing.map((g) => window.room.api('GET', `/api/rooms/${roomId}/messages/${g.id}`).then((x) => x.message, () => null)));
      if (alive) setOlderGames(got.filter(Boolean));
    }).catch(() => {});
    return () => { alive = false; };
  }, [open, denied, roomId, refresh, round]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => {
    if (denied) return [];
    const merged = new Map([...olderGames, ...(history?.messages || [])].map(message => [message.id, message]));
    for (const message of messages || []) merged.set(message.id, message);
    return activityShelfItems(merged.values());
  }, [denied, history, messages, olderGames]);
  const polls = items.filter(item => item.kind === 'poll').length;
  const summary = items.length ? t('room.info.collectionSummary', { polls, games: items.length - polls }) : history && !history.hasMore && !denied && !problem ? t('room.info.none') : ''; // 다 읽어 보고 없을 때만 없음
  const openMessage = (event, item) => onOpenMessage?.(item.id, item.threadId, event.detail === 0);
  // 끝이 보이는 동안 더 지난 메시지에서 저절로 이어 찾아요(폰 모아보기와 같음). 오래 찾아도 없으면 멈추고 [더 보기]를 둬요
  const readOn = open && !!history?.hasMore && !denied && !problem;
  const { end, stopped, again } = useReadOn({ id: `${roomId}:acts`, more: readOn, loading, count: items.length, onMore: () => load(history.before) });
  const failedNew = !!history && tried.current === null; // 보이던 것은 그대로이고 새로 읽기만 실패함
  return <section id="info-activities" className="fold">
    <FoldHead id="info-activities" label={t('room.info.collection')} open={open} onToggle={onToggle} summary={summary} />
    <Fold open={open}>{open && <div id="info-activities-body" ref={body} aria-busy={loading}>
      {!items.length && !stopped && (!problem || denied) && <p className="section-empty">{problem && !loading ? failureText(t, problem) : loading || !history || history.hasMore ? <LoadingText text={t('room.info.collectionLoading')} /> : t('room.info.collectionNone')}</p>}
      {items.length > 0 && <ul className="artifact-list shelf-list">{items.map(item => item.kind === 'game' ? <GameShelfRow key={item.id} item={item} meId={meId} nameOf={nameOf} onOpen={openMessage} /> : (
        <li key={item.id} data-post={item.id}>
          <button type="button" className="artifact-text shelf-open" onClick={event => openMessage(event, item)}>
            <span className="artifact-title">{item.kind === 'poll' ? <Icon.Poll size={14} /> : <Icon.Ladder size={14} />}{item.title}</span>
            <span className="artifact-sub">{item.kind === 'poll' ? t('room.info.pollLine', { n: item.count, state: item.closed ? t('room.info.pollClosed') : t('room.info.pollOpen') }) : t('room.info.ladderLine', { n: item.count })}</span>
          </button>
          <span className="row-actions"><IconButton label={t('nav.search.goToMessage')} onClick={event => openMessage(event, item)}><Icon.Chat size={14} /></IconButton></span>
        </li>
      ))}</ul>}
      {/* 못 읽음: 한 줄(누르면 실패한 그 쪽만 다시). 볼 권한이 없으면 다시 해도 같아 위 글로만 알려요 */}
      {problem && !denied && <FailRow beside={items.length > 0} later={failedNew} error={problem} onRetry={() => load(tried.current)} />}
      {stopped ? <div className="fold-end"><button type="button" className="btn text sm" onClick={again}>{t('room.info.more')}</button></div> : readOn && <div ref={end} className="fold-end" role="status">{items.length > 0 && <LoadingText text={<span className="sr-only">{t('room.info.collectionLoading')}</span>} />}</div>}
    </div>}</Fold>
  </section>;
}

// 게임 한 줄: 앞머리(게임 아이콘) · 제목 · 보조 줄("주사위 · 끝 · 가장 높은 사람 지영님 · 3명"), 내 차례면 주황 점(design.md 1.9).
function GameShelfRow({ item, meId, nameOf, onOpen }) {
  const { t } = useT();
  const game = useGame(item.id, item.game);
  return (
    <li data-post={item.id}>
      <button type="button" className="artifact-text shelf-open" onClick={event => onOpen(event, item)}>
        <span className="artifact-title"><GameIcon type={item.type} />{item.title}{isMyGameTurn(game, meId) && <Dot tone="warn" />}</span>
        <span className="artifact-sub">{game ? gameSummary(game, nameOf, meId, item) : gameName(item.type)}</span>
      </button>
      <span className="row-actions"><IconButton label={t('nav.search.goToMessage')} onClick={event => onOpen(event, item)}><Icon.Chat size={14} /></IconButton></span>
    </li>
  );
}

// 파일·링크 구역. 펼쳐 둔 동안에만 모읍니다: 펼칠 때, 그리고 채널의 메시지가 바뀔 때(version: 새 메시지·수정·삭제·스레드 답글 수) 잠깐 기다렸다가 다시 모읍니다.
// 이전 메시지를 받는 중이면 5초마다 다시 모아 목록을 채웁니다(그동안은 "없어요"라고 하지 않아요). 목록은 메인 프로세스가 이 Mac 의 보관소에서 만듭니다(electron/roomShelf.mjs).
// 파일 줄 앞의 그림: 사진·동영상은 문서와 한눈에 갈리게
function ShelfGlyph({ file }) {
  const G = file.image === true ? Icon.Image : shotFile(file) ? Icon.Play : Icon.Doc;
  return <G size={14} />;
}

export function ShelfSection({ room, members = null, onWorkspaceFile, version, open, onToggle, onOpenMessage, onToast }) {
  const { t } = useT();
  const [data, setData] = useState(null); // { rows, more: 밀려난 더 오래된 줄이 있음, filling } · 못 읽었으면 { rows: [], failed: 오류 }
  const [q, setQ] = useState('');
  const [viewing, setViewing] = useState(null);
  const [poll, setPoll] = useState(0);
  const again = useReread();
  const source = useMemo(() => roomFiles(room.id), [room.id]);
  const loaded = !!data;
  useEffect(() => {
    let alive = true;
    // 접혀 있어도 최근 세 개를 보이려고 모아요. 접힌 동안은 글이 이어질 때마다 모으지 않게 조금 더 기다려요.
    const t = setTimeout(() => {
      window.room.roomShelf(room.id).then((d) => alive && setData({ ...d, version })).catch((e) => alive && setData((was) => ({ rows: was?.rows || [], more: was?.more, failed: e || true, version }))).finally(() => { if (alive) again.done(); });
    }, loaded && !again.again.current ? (open ? 300 : 1500) : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [open, room.id, version, poll, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !data?.filling) return undefined;
    const t = setTimeout(() => setPoll((n) => n + 1), 5000);
    return () => clearTimeout(t);
  }, [open, data]);
  // 지우거나 차단했거나 1:1 대화를 나갔으면 바로 다시 모아요(크게 보던 사진이 남지 않게)
  const [gone, setGone] = useState(NOTHING);
  useEffect(() => window.room.onEvent?.((msg) => {
    setGone((was) => hearGone(was, msg, { roomId: room.id, userId: msg.userId, dm: !!room.dm }));
    if (['blocks.changed', 'account.cache.removed'].includes(msg.type) || (msg.roomId === room.id && (msg.type === 'room.cleared' || (msg.event === 'message.updated' && msg.data?.deleted)))) void again.reread();
  }), [room.id, room.dm, again.reread]);
  const all = useMemo(() => shelfLists(data?.rows, '', members), [data, members]);
  const { files, links } = useMemo(() => (q ? shelfLists(data?.rows, q, members) : all), [all, data, q, members]);
  const recent = useMemo(() => [...all.files.map((f) => ({ ...f, file: true })), ...all.links].sort((a, b) => b.msg.id - a.msg.id).slice(0, 3), [all]);
  const total = all.files.length + all.links.length;
  // 사진·동영상은 보이는 목록의 차례대로 넘겨 봐요. 아직 모으는 중이면(whole) 전체 수를 말하지 않아요.
  const shotRow = (f) => ({ key: `${f.msg.id}:${f.id}`, m: f.msg, f });
  const shots = useMemo(() => (open ? files : all.files).filter(shotFile).map(shotRow), [open, files, all]);
  const lost = (x) => shelfLost(x, data, gone);
  const sub = (msg, extra) => [msg.authorName, shortWhen(msg.createdAt), extra].filter(Boolean).join(' · ');
  // 키보드·보조 기술의 클릭(detail 0)은 원래 메시지에도 초점을 옮깁니다.
  const toMessage = (msg) => <IconButton label={t('nav.search.goToMessage')} onClick={(event) => onOpenMessage?.(msg.id, msg.threadId, event.detail === 0)}><Icon.Chat size={14} /></IconButton>;
  return (
    <section id="info-files" className="fold">
      {/* 수는 다른 묶음과 같은 자리(오른쪽 회색)에 종류별로. 접혀 있어도 새로 모아 맞추고, 못 읽었으면 비우고, 받는 중이면 "3+"처럼 다 세지 못했다고 보입니다. */}
      <FoldHead id="info-files" label={t('room.info.shelf')} open={open} onToggle={onToggle} summary={!data || data.failed ? '' : total ? t('room.info.shelfSummary', { files: all.files.length, links: all.links.length, more: data.filling ? '+' : '' }) : data.filling ? '' : t('room.info.none')} />
      {!open && recent.length > 0 && (
        <ul className="artifact-list shelf-list info-recent">
          {recent.map((x) => (
            <li key={x.file ? x.id : x.url}>
              {x.file
                ? <button type="button" className="artifact-text shelf-open" title={x.name} onClick={() => setViewing(x)}><span className="artifact-title"><ShelfGlyph file={x} />{x.name}</span><span className="artifact-sub">{sub(x.msg, fileSize(x.size))}</span></button>
                : <a className="artifact-text shelf-open" {...externalLinkProps(x.url, (u) => window.room.openExternal(u))} title={x.url}><span className="artifact-title"><Icon.Link size={14} />{x.label}</span><span className="artifact-sub">{sub(x.msg)}</span></a>}
              <span className="row-actions">{toMessage(x.msg)}</span>
            </li>
          ))}
        </ul>
      )}
      <Fold open={open}>{open && (
        <div id="info-files-body">
          {(all.files.length + all.links.length > 8 || q) && (
            <label className="search-field shelf-search"><Icon.Search size={14} /><input value={q} placeholder={t('room.info.shelfSearchPh')} aria-label={t('room.info.shelfSearch')} onChange={(e) => setQ(e.target.value)} /></label>
          )}
          {!(data?.failed && !total) && <h4 className="fold-sub">{t('room.info.files')} <span>{files.length ? num(files.length) : ''}</span></h4>}
          {data && !data.failed && !files.length && <p className="section-empty">{data.filling ? <LoadingText text={t('common.loading')} /> : q ? t('room.info.noFileMatch') : t('room.info.noFiles')}</p>}
          <ul className="artifact-list shelf-list">
            {files.map((f) => (
              <li key={f.id}>
                <button type="button" className="artifact-text shelf-open" title={f.name} onClick={() => setViewing(f)}>
                  <span className="artifact-title"><ShelfGlyph file={f} />{f.name}</span>
                  <span className="artifact-sub">{sub(f.msg, fileSize(f.size))}</span>
                </button>
                <span className="row-actions">
                  {onWorkspaceFile && <IconButton label={t('chat.attachUi.workAttachName', { name: f.name })} onClick={() => onWorkspaceFile({ messageId: f.msg.id, fileId: f.id, name: f.name })}><Icon.Clip size={14} /></IconButton>}
                  {toMessage(f.msg)}
                </span>
              </li>
            ))}
          </ul>
          {!(data?.failed && !total) && <h4 className="fold-sub">{t('room.info.links')} <span>{links.length ? num(links.length) : ''}</span></h4>}
          {data && !data.failed && !links.length && <p className="section-empty">{data.filling ? <LoadingText text={t('common.loading')} /> : q ? t('room.info.noLinkMatch') : t('room.info.noLinks')}</p>}
          <ul className="artifact-list shelf-list">
            {links.map((l) => (
              <li key={l.url}>
                <a className="artifact-text shelf-open" {...externalLinkProps(l.url, (u) => window.room.openExternal(u))} title={l.url}>
                  <span className="artifact-title"><Icon.Link size={14} />{l.label}</span>
                  <span className="artifact-sub">{sub(l.msg)}</span>
                </a>
                <span className="row-actions">{toMessage(l.msg)}</span>
              </li>
            ))}
          </ul>
          {data?.failed && <FailRow later={!!total} error={data.failed} onRetry={again.reread} />}
        </div>
      )}</Fold>
      {viewing && shotFile(viewing) && <ShotPreview start={shotRow(viewing)} list={shots} newest whole={!data?.filling} lost={lost} source={source} onWorkspaceFile={onWorkspaceFile} onToast={onToast} onClose={() => setViewing(null)} />}
      {viewing && !shotFile(viewing) && <FilePreview onWorkspaceFile={onWorkspaceFile} messageId={viewing.msg.id} file={viewing} source={source} onClose={() => setViewing(null)} onToast={onToast} />}
    </section>
  );
}

// 접힌 구성원 칸의 얼굴 줄(최대 6명 + "+N", 접속 중이면 점)과 초대
function MemberFaces({ roomId, members, total, online, onInvite }) {
  const { t } = useT();
  const { shown, more } = avatarRow(members, 6, total);
  const letters = distinctInitials(shown.map((m) => m.name)); // 첫 글자가 겹치면 구분되는 글자로
  return (
    <div className="info-faces">
      {shown.map((m) => (
        <button key={m.userId} type="button" className="info-face" title={m.name} aria-label={t('room.info.profileOf', { name: m.name })} onClick={() => openProfile({ userId: m.userId, roomId })}>
          <span className="avatar-wrap"><Avatar id={m.userId} name={m.name} letter={letters.get(String(m.name || '').trim())} />{online?.has(m.userId) && <i className="presence" />}</span>
        </button>
      ))}
      {more > 0 && <span className="stack-more">+{num(more)}</span>}
      {onInvite && <IconButton className="info-invite" label={t('room.members.invite')} onClick={onInvite}><Icon.PersonAdd size={16} /></IconButton>}
    </div>
  );
}
