import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PaneBack from './PaneBack.jsx';
import { Avatar, BusyButton, Chip, Dot, HelpTip, Icon, IconButton, LoadingText, Menu, MenuItem, Select, Toggle } from '../ui.jsx';
import { aiLabelOf, AI_STATUS, OUTCOME_TONE, outcomeLabel, shortWhen, dupNameSet, nameHint, fileSize, distinctInitials, ROLE_PRESETS } from '../lib/format.js';
import { lockedText } from '../lib/locked.js';
import { GuideSection } from './Guide.jsx';
import { FlowChecks, FlowStages } from './FlowPanel.jsx';
import { SourceStatus } from './FlowBrief.jsx';
import { ReviewSection } from './FlowReview.jsx';
import FlowDirection from './FlowDirection.jsx';
import ChannelWorkOverview from './ChannelWorkOverview.jsx';
import MyStyleAsk from './MyStyleAsk.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { hiddenIds, setDecisionView, showAllDecisions, useDecisionView } from '../lib/decisionView.js';
import { checkLists, hasFlow } from '../lib/flow.js';
import { flowBasis, roleLabel, roomStages } from '../lib/stages.js';
import { LinkLine } from './RoomLink.jsx';
import { quiet } from '../lib/quiet.js';
import { openProfile } from '../lib/profileCard.js';
import { avatarRow, focusTarget, guideSummary, jumpTargets, readFolds, recordSummary, writeFolds } from '../lib/infoPanel.js';
import { activityShelfItems, activityShelfPage } from '../lib/roomActivity.js';
import { gameName, gameSummary, isMyGameTurn, useGame } from '../lib/games.js';
import { GameIcon } from './Game.jsx';
import { shelfLists, shelfSummary } from '../lib/roomShelf.js';
import { roomFiles } from '../lib/fileSource.js';
import FilePreview from './FilePreview.jsx';
import { aiMentionStatus, aiMentionStatusLabel } from '../../electron/aiMentionText.mjs';
import { botNameOf, botOthersHere, botPlatformHere } from '../../core/botName.mjs';
import { infoTitle, roomWord, thisRoom } from '../../core/roomTerms.mjs';
import { chatAgents } from '../lib/agentCatalog.js';
import { PlatformIcon } from './AgentIcon.jsx';
import { saveMine } from '../lib/roomAi.js';
import { rolePatch } from '../lib/agentSettings.js';
import { ChipChoice } from '../dialogs/RoomDialogs.jsx';
import { sentenceLines } from '../lib/lines.js';
import { botOthersOf } from '../../core/settings.mjs';
import FlowStartRow from './FlowStartRow.jsx';
import { useT } from '../lib/i18n.jsx';
import { shownName } from '../../core/displayNames.mjs';
import { failure, failureText } from '../lib/failure.js';

const STATUS_TONE = { online: 'ok', busy: 'accent', offline: 'idle' };
const store = () => { try { return window.localStorage; } catch { return null; } };

// 접는 구역의 제목 줄: 단추 하나(키보드로 열고 닫기). 접혀 있을 때는 오른쪽에 요약(summary)을 보입니다.
function FoldHead({ label, count, open, onToggle, summary, id }) {
  return (
    <h3 className="fold-head">
      <button type="button" className="fold-btn" aria-expanded={open} aria-controls={`${id}-body`} onClick={onToggle}>
        <span className="fold-chev" aria-hidden="true">{<Icon.Chevron open={open} size={14} />}</span>
        <span className="fold-label">{label}</span>
        {count !== undefined && count !== '' && <span className="fold-count">{count}</span>}
        {!open && summary && <span className="fold-sum">{summary}</span>}
      </button>
    </h3>
  );
}

// 방 정보(한 화면): 기능 개발 방은 AI 지침 → 내가 확인할 것 → 진행 단계 → 구성원 → 기록. 자유 논의 방은 흐름 구역 없이, 1:1 대화는 구성원(펼침)·기록.
// focus: { section: 'flow' | 'stages' | 'guide' | 'members' | 'files', nonce } 진행 줄·"내 차례"·알림·채널 메뉴에서 들어오면 그 구역을 펼쳐 보입니다.
// onOpenMessage(메시지 번호, 스레드 원글 번호): 파일·링크에서 그 메시지로 갑니다(스레드 답글이면 스레드를 엶).

// 이 대화에서 "다른 사람이 내 봇 부르기"(docs/features.md "봇"): 기본값 따르기(설정 › 봇)·켜기·끄기. 대화 값이 기본값보다 앞서요.
// 서버(PUT /api/rooms/:id/me/bot-others)에 두어 Mac·폰이 같이 보고, 서버가 남의 호출을 막아요. 옛 서버면(features.personalBot 없음) 보이지 않아요.
function BotOthersRow({ room, me, prefs, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const value = me?.botOthers === 'members' || me?.botOthers === 'off' ? me.botOthers : '';
  const fallback = botOthersOf(null, prefs?.bot, prefs?.gameReferee) === 'off' ? t('room.info.off') : t('room.info.on');
  const change = async (next) => {
    setBusy(true);
    try {
      await window.room.api('PUT', `/api/rooms/${room.id}/me/bot-others`, { value: next || null });
    } catch (e) {
      onToast?.(e.message || t('room.info.failedChange'), null, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bot-others-row">
      <span className="bot-others-label">{botOthersHere(room, t)}<HelpTip label={botOthersHere(room, t)} text={t('mobile.me.othersHelp')} /></span>
      <Select size="sm" aria-label={botOthersHere(room, t)} value={value} disabled={busy || room.archived}
        onChange={change} options={[{ value: '', label: t('room.info.followDefault', { fallback }) }, { value: 'members', label: t('room.info.turnOn') }, { value: 'off', label: t('room.info.turnOff') }]} />
    </div>
  );
}

// 이 대화의 봇 플랫폼(docs/features.md "봇"): 기본 따르기(설정 › 봇 › 기본 플랫폼, 바꾸면 함께 바뀜)·이 대화에 고정·봇 쉬기.
// 고정은 서버 members.ai_pinned(본인 줄의 aiPinned)예요. 봇은 플랫폼 세션에 기억을 쌓지 않아서 바꿔도 방 기억과 최근 대화로 이어 가요.
function BotPlatformRow({ room, me, prefs, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState(null);
  useEffect(() => { window.room.checkAi(false).then(setCheck).catch(() => setCheck({})); }, []);
  const def = prefs?.bot?.platform || '';
  const defLabel = def === 'none' ? t('room.info.botRest') : chatAgents().find((a) => a.id === def)?.label || (def ? def : t('room.info.notSet'));
  const value = me.aiPinned === false && me.ai !== 'none' ? 'follow' : me.ai;
  const options = [
    // 줄마다 플랫폼 아이콘(내 봇 칩 메뉴와 같은 것): 기본 따르기는 기본 플랫폼의 아이콘, 쉬기는 꺼짐 아이콘
    { value: 'follow', label: t('room.info.followPlatform', { name: defLabel }), disabled: !def || def === 'none', icon: <PlatformIcon id={def && def !== 'none' ? def : 'none'} label={defLabel} /> },
    ...chatAgents().filter((a) => check?.[a.id]?.connected || a.id === me.ai).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon id={a.id} label={a.label} /> })),
    { value: 'none', label: t('room.info.botRestHere', { where: thisRoom(room, '에서', t) }), icon: <PlatformIcon id="none" label={t('room.info.botRest')} /> }, // hangul-ok: phase 4.4 (josa arg of the core helper)
  ];
  const change = async (next) => {
    if (next === value) return;
    setBusy(true);
    try {
      // 쉬던 대화의 기본 따르기는 기본 플랫폼으로 켜면서 고정을 풀어요(서버 unpin 은 봇 쉬기를 그대로 둠). 직접 고른 플랫폼은 늘 고정(내 봇 칩·폰과 같은 규칙).
      if (next === 'follow') await (me.ai === 'none' ? saveMine(window.room, room.id, { role: me.role, ai: def, pinned: false }) : window.room.api('POST', '/api/me/bot/unpin', { roomIds: [room.id] }));
      else await saveMine(window.room, room.id, { role: me.role, ai: next, pinned: true });
    } catch (e) {
      onToast?.(e.message || t('room.info.failedChange'), null, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bot-platform-row">
      <span className="bot-others-label">{botPlatformHere(room, t)}</span>
      <Select size="sm" aria-label={botPlatformHere(room, t)} value={value} disabled={busy || room.archived || !check} onChange={change} options={options} />
    </div>
  );
}

// 이 채널에서 내 역할(채널에서 나): 진행 단계 담당 판정(stageRoles)이 써요. 예전에는 내 봇 선택 창에 있던 칸이에요.
// 칩을 누르면 바로, 직접 적으면 칸을 벗어나거나 Enter 를 누를 때 저장해요. 봇 플랫폼은 지금 값 그대로 보내요(lib/agentSettings.js rolePatch).
export function MyRoleRow({ room, me, onToast }) {
  const { t } = useT();
  const [role, setRole] = useState(me.role || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saved = useRef(me.role || '');
  // 다른 기기·창에서 역할이 바뀌면(구성원 변경 알림) 적는 중이 아닐 때 따라가요.
  useEffect(() => { if (role === saved.current) setRole(me.role || ''); saved.current = me.role || ''; }, [me.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (value) => {
    const next = String(value || '').trim();
    if (next === saved.current || room.archived) return;
    const before = saved.current;
    saved.current = next;
    setError('');
    setBusy(true);
    try {
      await saveMine(window.room, room.id, rolePatch(me, next));
    } catch (e) {
      saved.current = before;
      setError(e.message || t('room.info.roleFailed'));
      onToast?.(t('room.info.roleFailed'), null, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="my-role-row" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) save(role); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.target.matches?.('input')) { e.preventDefault(); save(role); } }}>
      <span className="bot-others-label">{t('room.info.myRole')}<HelpTip label={t('room.info.myRole')} text={t('room.info.myRoleHelp')} /></span>
      <ChipChoice value={role} presets={ROLE_PRESETS} labelOf={(r) => roleLabel(r, t)} disabled={busy || !!room.archived} onChange={(v) => { setRole(v); if (ROLE_PRESETS.includes(v)) save(v); }} />
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
    </div>
  );
}

// 봇끼리 서로 부르기(3.7, 대화마다, 기본 켬): 대화 구성원 누구나 켜고 끄며, 끄면 지금 주고받던 봇끼리 대화도 멈춰요(서버).
function BotChainRow({ room, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const change = async (v) => {
    setBusy(true);
    try { await window.room.api('PATCH', `/api/rooms/${room.id}`, { botChain: v }); } catch (e) { onToast?.(e.message || t('room.info.failedChange'), null, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="bot-chain-row">
      <span className="bot-others-label">{t('settings.bot.chain')}<HelpTip label={t('settings.bot.chain')} text={t('bots.core.chainHelp')} /></span>
      <Toggle checked={room.botChain !== false} disabled={busy || room.archived} onChange={change} label={t('settings.bot.chain')} />
    </div>
  );
}

export default function InfoPanel({ snap, user, prefs = null, local = null, online, connected = true, flow = null, clock, focus = null, onFocusUsed, onRoomPatch, onClose, onOpen, onDm, onJump, onOpenThread, onOpenMessage, onArtifact, onRemoveArtifact, onExport, onFlowState, onFlowReload, onTasks, onToast }) {
  const { t } = useT();
  // 내가 대화 화면에서 숨긴 판정 카드(이 Mac 에만 기억). 여기서 다시 보이게 할 수 있습니다.
  const hidden = hiddenIds(useDecisionView(snap.room.id));
  const hiddenWhere = roomWord(snap.room, '에서', t); // hangul-ok: phase 4.4 (josa arg of the core helper)
  const [exportMenu, setExportMenu] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [guideLong, setGuideLong] = useState(false); // 지침 전체를 펼쳤는지(길면 [더 보기])
  const scroll = useRef(null);
  const scrollFrame = useRef(0);
  const { room, members, artifacts, decisions, messages, me } = snap;
  const [open, setOpen] = useState(() => readFolds(store(), room.id));
  const toggle = (k) => setOpen((o) => { const next = { ...o, [k]: !o[k] }; writeFolds(store(), room.id, next); return next; });
  const dupNames = dupNameSet(members); // 같은 이름이 둘 이상이면 메일 앞부분을 함께 보여 줍니다.
  const canEdit = !!me && !room.archived;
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
  const { total: checks } = feature ? checkLists(flow, room) : { total: 0 };
  const dm = !!room.dm;
  const showGuide = !dm && (room.aiGuide || room.aiGuideLocked || snap.canEditGuide || room.questionContext);
  const recordCount = decisions.length + waiting.length;
  const membersOpen = dm || open.members;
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
  useLayoutEffect(() => {
    if (!focus || (focus.roomId && focus.roomId !== room.id)) return; // 다른 방에서 연 구역은 따르지 않음
    const id = focusTarget(focus.section, { feature, checks });
    if (id === 'info-stages' || id === 'info-checks') setDetailsOpen(true);
    if (id === 'info-guide' && !open.guide) toggle('guide');
    if (id === 'info-members' && !membersOpen) toggle('members');
    if (id === 'info-files' && !open.files) toggle('files');
    if (!focus.taskId || !snap.tasks?.some(t => t.id === focus.taskId && !t.locked && t.status !== 'dropped')) showSection(id);
    usedFocus.current = focus.nonce;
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
        <IconButton className="pane-head-close" label={t('room.info.closeSide')} shortcut="⌘J" onClick={onClose}><Icon.Close size={16} /></IconButton>
      </header>
      {/* 둘째 머리 줄(52px): 옆 대화 칸 머리 줄과 같은 높이라 아래 선이 이어집니다. 무엇의 정보인지(대화 이름·구성원 수)를 보여 줍니다. */}
      <div className="panel-subhead"><span className="panel-subhead-title">{room.title}</span><span className="panel-subhead-meta">{room.dm ? t('room.share.dm') : t('room.info.meta.members', { n: members.filter((x) => !x.disabled).length })}</span></div>
      {/* 지침을 펼쳐 길어졌을 때 아래 구역으로 바로 가는 줄(펼쳤을 때만 보여요) */}
      {showGuide && open.guide && guideLong && (
        <nav className="info-jump" aria-label={t('room.info.jump')}>
          {jumpTargets({ feature, checks }).map(([id, label]) => <button key={id} onClick={() => jump(id)}>{label}</button>)}
        </nav>
      )}
      <div className="panel-scroll" ref={scroll}>
        {feature && <ChannelWorkOverview snap={snap} connected={connected} waiting={waiting.filter(m => !m.locked && (m.meta?.title || m.body))} onOpen={onOpen} onJump={onJump} />}
        {/* 이 방의 참고 링크: 다섯 구역보다 위에 한 줄. 누르면 바로 열리고, 방 구성원은 연필 단추로 그 자리에서 고칩니다. */}
        {!dm && <LinkLine room={room} canEdit={!!snap.canEditGuide} onToast={onToast} />}
        {/* 작업 공간이 기준 문서를 정리하며 읽은 자료(링크·지침·폴더)의 상태: "에이전트가 읽은 자료 N/M", 펼치면 자료마다 상태와 고칠 단추 */}
        {feature && <SourceStatus roomId={room.id} brief={flow?.brief} onOpen={onOpen} onToast={onToast} />}
        {room.description && <p className="room-desc selectable">{room.description}</p>}

        {/* 이 방의 AI 지침(이 방의 기획): 누구나 볼 수 있고, 방 구성원과 공간·서버 관리자가 방 설정에서 고칩니다. 기본은 접힘. */}
        {showGuide && (
          <section id="info-guide" className="fold">
            <FoldHead id="info-guide" label={t('room.info.guide')} open={open.guide} onToggle={() => toggle('guide')}
              summary={room.aiGuide ? guideSummary(room.aiGuide) : room.aiGuideLocked || feature ? '' : t('room.info.guideNone')} />
            {open.guide && (
              <div id="info-guide-body">
                <GuideSection room={room} canEdit={snap.canEditGuide} open={guideLong} onToggle={() => setGuideLong((o) => !o)} onEdit={() => onOpen('roomSettings')} />
              </div>
            )}
            {!open.guide && !flowBasis(room) && !room.aiGuideLocked && feature && (
              <div className="guide-empty">
                <p className="hint">{t('room.info.guideStart')}</p>
                {snap.canEditGuide && !room.archived && <button type="button" className="btn sm" onClick={() => onOpen('roomSettings')}>{t('room.info.upload')}</button>}
              </div>
            )}
          </section>
        )}

        {feature && (
          <details className="channel-work-details" open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)}>
            <summary><span className="fold-chev" aria-hidden="true"><Icon.Chevron open={detailsOpen} size={14} /></span>{t('room.info.stageDetails')}{checks > 0 && <span className="fold-count">{checks}</span>}</summary>
            {detailsOpen && <>
            {/* 이 채널의 방향(단계마다 만들 것·정할 사람·끝 기준과 동의): 단계 줄을 열지 않아도 맨 위에 보여요 */}
            <section id="info-direction" data-sim-pin>
              <FlowDirection roomId={room.id} room={room} answers={snap.directionAnswers} members={members} stages={roomStages(room)} me={user} flow={flow} onToast={onToast} onFlowState={onFlowState} />
            </section>
            {/* 다시 검토 카드·받은 답으로 다시 검토·협의 요청 초안: 방향 카드 바로 아래 */}
            <section id="info-review" data-sim-pin>
              <ReviewSection roomId={room.id} review={flow?.review || null} consults={flow?.consults || []} flow={flow} stages={roomStages(room)} members={members} me={user} onToast={onToast} onFlowState={onFlowState} onFlowReload={onFlowReload} />
            </section>
            {/* 내 방식 제안("다음에도 이렇게 할까요?"): 나에게만 떠요 */}
            {flow?.myStyle?.ask && <section id="info-my-style-ask" data-sim-pin><MyStyleAsk key={flow.myStyle.ask.id} roomId={room.id} flow={flow} onToast={onToast} onFlowState={onFlowState} /></section>}
            {/* 할 일이 왔어요 [시작]·[지시 더하기](3a-2): 흐름 작업은 담당자가 [시작]해야 작업 공간에서 돌아요 */}
            <FlowStartRow roomId={room.id} flow={flow} archived={room.archived} onToast={onToast} onFlowState={onFlowState} />
            <FlowChecks onOpenThread={onOpenThread} snap={snap} user={user} online={online} flow={flow} onFlowState={onFlowState} onFlowReload={onFlowReload} onToast={onToast} />
            <FlowStages onStartFlow={() => onOpen('flowStart')} taskFocus={focus?.roomId === room.id && focus.taskId ? focus : null} snap={snap} user={user} online={online} flow={flow} local={local} clock={clock} onFlowState={onFlowState} onTasks={onTasks} onRoomPatch={onRoomPatch} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} />
          </>}
          </details>
        )}

        <section id="info-members" className={dm ? '' : 'fold'}>
          {dm ? (
            <h3>{t('room.info.members')} <span>{members.length}</span>{connected && online && <span className="h3-note">{t('room.info.online', { n: members.filter((m) => online.has(m.userId)).length })}</span>}</h3>
          ) : (
            <FoldHead id="info-members" label={t('room.info.members')} count={members.length} open={open.members} onToggle={() => toggle('members')}
              summary={<MemberStack members={members} online={connected ? online : null} />} />
          )}
          {membersOpen && (
            <div id="info-members-body">
              {!dm && connected && online && <p className="fold-note">{t('room.info.online', { n: members.filter((m) => online.has(m.userId)).length })}</p>}
              <ul className="member-list">
                {members.map((m) => (
                  <li key={m.userId}>
                    {/* 구성원 줄을 누르면 그 사람의 프로필 창이 뜹니다. */}
                    <button type="button" className="who-btn row" aria-label={t('room.info.profileOf', { name: m.name })} onClick={() => openProfile({ userId: m.userId, roomId: room.id })}>
                      <span className="avatar-wrap" title={connected ? (online?.has(m.userId) ? t('room.presence.online') : t('room.presence.offline')) : undefined}>
                        <Avatar id={m.userId} name={m.name} />
                        {connected && online?.has(m.userId) && <i className="presence" />}
                      </span>
                      <span className="member-text">
                        <span className="member-name">{m.name}{m.userId === user.id && <span className="me-tag">{t('room.info.me')}</span>}{m.disabled && <span className="me-tag">{t('room.people.disabled')}</span>}</span>
                        <span className="member-sub">{[...new Set([roleLabel(m.role, t), m.title, nameHint(m, dupNames), m.statusText].filter(Boolean))].join(' · ') || t('room.info.noRole')}</span>
                      </span>
                    </button>
                    {/* 다른 구성원과 바로 1:1 대화를 엽니다(1:1 대화 안에서는 이미 그 대화라 숨김). */}
                    {!dm && m.userId !== user.id && !m.disabled && onDm && (
                      <IconButton className="member-dm" label={t('room.info.messageTo', { name: m.name })} busyLabel={t('room.info.openingDm')} onClick={() => quiet(onDm(m.userId))}><Icon.Chat size={14} /></IconButton>
                    )}
                    {m.ai !== 'none' && !m.disabled && (
                      <span className="member-ai" title={t('room.info.aiTitle', { bot: botNameOf(m, t), call: aiMentionStatusLabel(m, user.id), research: AI_STATUS[m.aiStatus] || AI_STATUS.offline })}>
                        {aiMentionStatus(m) === 'busy' ? <i className="spin sm accent" aria-hidden="true" /> : <Dot tone={STATUS_TONE[aiMentionStatus(m)] || 'idle'} />}<span className="member-ai-text">{botNameOf(m, t)} · <span className="member-ai-plat"><PlatformIcon id={m.ai} label={aiLabelOf(m.ai) || m.ai} size={12} />{aiLabelOf(m.ai) || m.ai}</span> · {aiMentionStatusLabel(m, user.id)}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {canEdit && !dm && <button className="quiet-row" onClick={() => onOpen('invite')}><Icon.PersonAdd size={16} />{t('room.members.invite')}</button>}
              {/* 채널에서 나: 내 역할(진행 단계 담당 판정). 다이렉트 메시지에는 진행 단계가 없어 두지 않아요 */}
              {me && !dm && <MyRoleRow room={room} me={me} onToast={onToast} />}
              {/* 내 구성원 줄의 botOthers(구성원 변경 알림으로 바로 바뀜). 서비스 봇이나 옛 서버(값이 없음)에는 줄이 없어요 */}
              {me && user.features?.personalBot === true && members.some((m) => m.userId === user.id && 'botOthers' in m) && <BotOthersRow room={room} me={members.find((m) => m.userId === user.id)} prefs={prefs} onToast={onToast} />}
              {/* 2단계: 이 대화의 봇 플랫폼(기본 따르기·고정)과 봇끼리 서로 부르기. 옛 서버(aiPinned·botChain 이 없음)에는 줄이 없어요 */}
              {me && user.features?.botPlatform === true && members.some((m) => m.userId === user.id && 'aiPinned' in m) && <BotPlatformRow room={room} me={members.find((m) => m.userId === user.id)} prefs={prefs} onToast={onToast} />}
              {me && !dm && user.features?.botChain === true && 'botChain' in room && <BotChainRow room={room} onToast={onToast} />}
            </div>
          )}
        </section>

        {/* 파일·링크: 이 Mac 에 받아 둔 메시지에서 모은 첨부와 링크. 참여한 채널만(검색과 같은 범위). 기본은 접힘(요약 "파일 3 · 링크 5"). */}
        {me && <ShelfSection room={room} version={shelfVersion} open={open.files} onToggle={() => toggle('files')} onOpenMessage={onOpenMessage} onToast={onToast} />}
        {me && <ActivityCollectionSection key={`${user.id}:${room.id}`} roomId={room.id} dm={!!room.dm} messages={messages} open={open.activities} onToggle={() => toggle('activities')} onOpenMessage={onOpenMessage}
          meId={user.id} nameOf={(id) => (members || []).find((m) => m.userId === id)?.name || ''} />}

        {/* 기록: 산출물과 판정 기록. 기본은 접힘(요약 "산출물 2 · 판정 3"). */}
        <section id="info-records" className="fold">
          <FoldHead id="info-records" label={t('room.info.records')} open={open.records} onToggle={() => toggle('records')} summary={recordSummary(artifacts.length, recordCount)} />
          {open.records && (
            <div id="info-records-body">
              <h4 className="fold-sub">{t('room.info.materials')} <span>{artifacts.length || ''}</span></h4>
              <ul className="artifact-list">
                {artifacts.map((a) => (
                  <li key={a.id}>
                    <span className="artifact-text">
                      <span className="artifact-kind">{a.kind}</span>
                      {a.url
                        ? <a className="artifact-title link" {...externalLinkProps(a.url, (u) => window.room.openExternal(u))} title={a.url}>{a.title}<Icon.Out size={12} /></a>
                        : <span className="artifact-title">{lockedText(a) || a.title}</span>}
                      <span className="artifact-sub">{a.ref && <code>{a.ref}</code>}{a.updatedByName} · {shortWhen(a.updatedAt)}</span>
                    </span>
                    <Chip tone={a.status === 'confirmed' ? 'ok' : undefined}>{a.status === 'confirmed' ? t('room.info.confirmed') : t('room.info.draft')}</Chip>
                    {canEdit && (
                      <span className="row-actions">
                        <IconButton label={t('common.edit')} onClick={() => onArtifact(a)}><Icon.Edit size={14} /></IconButton>
                        <IconButton label={t('common.delete')} onClick={() => onRemoveArtifact(a)}><Icon.Trash size={14} /></IconButton>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {!artifacts.length && !canEdit && <p className="section-empty">{t('room.info.noMaterials')}</p>}
              {canEdit && <button className="quiet-row" onClick={() => onArtifact(null)}><Icon.Plus size={16} />{t('room.info.addMaterial')}</button>}

              <h4 className="fold-sub" id="info-decisions">{t('room.info.decisionLog')} <span>{recordCount || ''}</span>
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
                      <span className="decision-list-title">{m.meta?.title || m.body}</span>
                      <span className="decision-list-sub"><Icon.Clock size={12} />{m.outdatedQuestion || m.meta?.outdatedQuestion ? t('room.info.recheck') : m.targetUserId === user.id ? t('room.info.waitMine') : t('room.info.waitOther', { name: m.targetName || t('home.myTurn.owner') })}</span>
                    </button>
                  </li>
                ))}
                {[...decisions].reverse().map((d) => (
                  <li key={d.id}>
                    <button onClick={() => { setDecisionView(snap.room.id, d.requestId, ''); onJump(d.requestId); }}>
                      <span className="decision-list-title">{lockedText(d) || d.title}</span>
                      <span className="decision-list-sub"><Chip tone={OUTCOME_TONE[d.outcome]}>{d.outcome === 'chosen' ? outcomeLabel('tech', d.outcome, d.choice) : outcomeLabel(d.decisionKind || kindOf(d.requestId), d.outcome)}</Chip>{shownName(d.decidedByName, t)} · {shortWhen(d.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}

// 대화 목록에 아직 열지 않은 이전 페이지도 방 구성원 권한으로 읽습니다.
function ActivityCollectionSection({ roomId, dm = null, messages, open, onToggle, onOpenMessage, meId = null, nameOf = () => '' }) {
  const { t } = useT();
  const [history, setHistory] = useState(null);
  const [problem, setProblem] = useState('');
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const load = useCallback(async (before = null, reset = false) => {
    if (pending.current && !reset) return;
    const seq = ++generation.current;
    pending.current = true;
    setLoading(true);
    setProblem('');
    if (reset) setHistory(null);
    try {
      const query = before === null ? 'latest=1' : `before=${before}`;
      const reply = await window.room.api('GET', `/api/rooms/${roomId}?${query}&limit=80`);
      if (seq !== generation.current) return;
      if (reply.me === null) {
        setHistory(null);
        setDenied(true);
        setProblem(failure(null, 'room.info.collectionDenied', { where: thisRoom(dm, '의', t) })); // hangul-ok: phase 4.4 (josa arg of the core helper)
        return;
      }
      const page = activityShelfPage(reply, before);
      setDenied(false);
      setHistory(previous => before === null ? page : {
        ...page, messages: [...page.messages, ...(previous?.messages || [])],
      });
    } catch (error) {
      if (seq !== generation.current) return;
      if ([401, 403, 404].includes(error?.status) || ['no_room', 'not_member', 'session_changed'].includes(error?.code)) {
        setDenied(true);
        setHistory(null);
      }
      setProblem(failure(error, 'room.info.collectionFailed'));
    } finally {
      if (seq === generation.current) { pending.current = false; setLoading(false); }
    }
  }, [roomId, t]);
  useEffect(() => {
    if (!open) return undefined;
    void load(null, true);
    const unsubscribe = window.room.onEvent?.(message => {
      if (['blocks.changed', 'account.cache.removed'].includes(message.type) || (message.type === 'room.cleared' && message.roomId === roomId)) {
        setDenied(true);
        void load(null, true);
      } else if (message.type === 'event' && message.roomId === roomId && message.event === 'message.updated' && Number.isSafeInteger(message.data?.id)) {
        setHistory(previous => previous && {
          ...previous, messages: previous.messages.map(stored => stored.id === message.data.id ? message.data : stored),
        });
      }
    });
    return () => { generation.current += 1; pending.current = false; unsubscribe?.(); };
  }, [open, roomId, load]);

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
  }, [open, denied, roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => {
    if (denied) return [];
    const merged = new Map([...olderGames, ...(history?.messages || [])].map(message => [message.id, message]));
    for (const message of messages || []) merged.set(message.id, message);
    return activityShelfItems(merged.values());
  }, [denied, history, messages, olderGames]);
  const polls = items.filter(item => item.kind === 'poll').length;
  const summary = items.length ? t('room.info.collectionSummary', { polls, games: items.length - polls }) : '';
  const openMessage = (event, item) => onOpenMessage?.(item.id, item.threadId, event.detail === 0);
  return <section id="info-activities" className="fold">
    <FoldHead id="info-activities" label={t('room.info.collection')} open={open} onToggle={onToggle} summary={summary} />
    {open && <div id="info-activities-body" aria-busy={loading}>
      {problem && <p className="section-empty" role="alert">{failureText(t, problem)} <button type="button" className="link-btn" onClick={() => load(history?.before ?? null)}>{t('common.retry')}</button></p>}
      {!items.length && !problem && <p className="section-empty">{loading ? <LoadingText text={t('room.info.collectionLoading')} /> : t('room.info.collectionNone')}</p>}
      {items.length > 0 && <ul className="artifact-list shelf-list">{items.map(item => item.kind === 'game' ? <GameShelfRow key={item.id} item={item} meId={meId} nameOf={nameOf} onOpen={openMessage} /> : (
        <li key={item.id}>
          <button type="button" className="artifact-text shelf-open" onClick={event => openMessage(event, item)}>
            <span className="artifact-title">{item.kind === 'poll' ? <Icon.Poll size={14} /> : <Icon.Ladder size={14} />}{item.title}</span>
            <span className="artifact-sub">{item.kind === 'poll' ? t('room.info.pollLine', { n: item.count, state: item.closed ? t('room.info.pollClosed') : t('room.info.pollOpen') }) : t('room.info.ladderLine', { n: item.count })}</span>
          </button>
          <span className="row-actions"><IconButton label={t('nav.search.goToMessage')} onClick={event => openMessage(event, item)}><Icon.Chat size={14} /></IconButton></span>
        </li>
      ))}</ul>}
      {history?.hasMore && !denied && <BusyButton className="btn text sm" busy={loading} busyText={t('room.info.earlierLoading')} onClick={() => load(history.before)}>{t('room.info.earlierMore')}</BusyButton>}
    </div>}
  </section>;
}

// 게임 한 줄: 앞머리(게임 아이콘) · 제목 · 보조 줄("주사위 · 끝 · 가장 높은 사람 지영님 · 3명"), 내 차례면 주황 점(design.md 1.9).
function GameShelfRow({ item, meId, nameOf, onOpen }) {
  const { t } = useT();
  const game = useGame(item.id, item.game);
  return (
    <li>
      <button type="button" className="artifact-text shelf-open" onClick={event => onOpen(event, item)}>
        <span className="artifact-title"><GameIcon type={item.type} />{item.title}{isMyGameTurn(game, meId) && <Dot tone="warn" />}</span>
        <span className="artifact-sub">{game ? gameSummary(game, nameOf, meId, item) : gameName(item.type)}</span>
      </button>
      <span className="row-actions"><IconButton label={t('nav.search.goToMessage')} onClick={event => onOpen(event, item)}><Icon.Chat size={14} /></IconButton></span>
    </li>
  );
}

// 파일·링크 구역. 펼쳐 둔 동안에만 모읍니다: 펼칠 때, 그리고 채널의 메시지가 바뀔 때(version: 새 메시지·수정·삭제·스레드 답글 수) 잠깐 기다렸다가 다시 모읍니다.
// 이전 메시지를 받는 중이면 5초마다 다시 모아 안내를 걷어 냅니다. 목록은 메인 프로세스가 이 Mac 의 보관소에서 만듭니다(electron/roomShelf.mjs).
function ShelfSection({ room, version, open, onToggle, onOpenMessage, onToast }) {
  const { t } = useT();
  const [data, setData] = useState(null); // { rows, filling } · 못 읽었으면 { rows: [], failed: true }
  const [q, setQ] = useState('');
  const [viewing, setViewing] = useState(null);
  const [poll, setPoll] = useState(0);
  const source = useMemo(() => roomFiles(room.id), [room.id]);
  const loaded = !!data;
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      window.room.roomShelf(room.id).then((d) => alive && setData({ ...d, version })).catch(() => alive && setData({ rows: [], failed: true, version }));
    }, loaded ? 300 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [open, room.id, version, poll]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !data?.filling) return undefined;
    const t = setTimeout(() => setPoll((n) => n + 1), 5000);
    return () => clearTimeout(t);
  }, [open, data]);
  const all = useMemo(() => shelfLists(data?.rows), [data]);
  const { files, links } = useMemo(() => (q ? shelfLists(data?.rows, q) : all), [all, data, q]);
  const sub = (msg, extra) => [msg.authorName, shortWhen(msg.createdAt), extra].filter(Boolean).join(' · ');
  // 키보드·보조 기술의 클릭(detail 0)은 원래 메시지에도 초점을 옮깁니다.
  const toMessage = (msg) => <IconButton label={t('nav.search.goToMessage')} onClick={(event) => onOpenMessage?.(msg.id, msg.threadId, event.detail === 0)}><Icon.Chat size={14} /></IconButton>;
  return (
    <section id="info-files" className="fold">
      {/* 접힌 동안에는 다시 모으지 않으므로, 그 뒤 메시지가 바뀌었으면(version) 낡은 수를 보이지 않습니다. 못 읽었으면 비우고, 받는 중이면 "파일 3+"처럼 다 세지 못했다고 보입니다. */}
      <FoldHead id="info-files" label={t('room.info.shelf')} open={open} onToggle={onToggle} summary={data && !data.failed && (open || data.version === version) ? shelfSummary(all, !!data.filling) : ''} />
      {open && (
        <div id="info-files-body">
          {(all.files.length + all.links.length > 8 || q) && (
            <div className="search-field shelf-search"><Icon.Search size={14} /><input value={q} placeholder={t('room.info.shelfSearchPh')} aria-label={t('room.info.shelfSearch')} onChange={(e) => setQ(e.target.value)} /></div>
          )}
          {data?.failed && <p className="section-empty" role="alert">{t('nav.list.failed')} <button type="button" className="link-btn" onClick={() => setPoll((n) => n + 1)}>{t('common.retry')}</button></p>}
          {data?.filling && <p className="fold-note">{t('room.info.shelfFilling')}</p>}
          <h4 className="fold-sub">{t('room.info.files')} <span>{files.length || ''}</span></h4>
          {data && !data.failed && !files.length && <p className="section-empty">{q ? t('room.info.noFileMatch') : t('room.info.noFiles')}</p>}
          <ul className="artifact-list shelf-list">
            {files.map((f) => (
              <li key={f.id}>
                <button type="button" className="artifact-text shelf-open" title={f.name} onClick={() => setViewing(f)}>
                  <span className="artifact-title"><Icon.Doc size={14} />{f.name}</span>
                  <span className="artifact-sub">{sub(f.msg, fileSize(f.size))}</span>
                </button>
                <span className="row-actions">{toMessage(f.msg)}</span>
              </li>
            ))}
          </ul>
          <h4 className="fold-sub">{t('room.info.links')} <span>{links.length || ''}</span></h4>
          {data && !data.failed && !links.length && <p className="section-empty">{q ? t('room.info.noLinkMatch') : t('room.info.noLinks')}</p>}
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
        </div>
      )}
      {viewing && <FilePreview file={viewing} source={source} onClose={() => setViewing(null)} onToast={onToast} />}
    </section>
  );
}

// 접힌 구성원 제목 옆의 아바타 줄(최대 6명 + "+N", 접속 중이면 점)
function MemberStack({ members, online }) {
  const { shown, more } = avatarRow(members, 6);
  const letters = distinctInitials(shown.map((m) => m.name)); // 첫 글자가 겹치면 구분되는 글자로
  return (
    <span className="fold-stack" aria-hidden="true">
      {shown.map((m) => (
        <span key={m.userId} className="avatar-wrap"><Avatar id={m.userId} name={m.name} letter={letters.get(String(m.name || '').trim())} size="sm" />{online?.has(m.userId) && <i className="presence" />}</span>
      ))}
      {more > 0 && <span className="stack-more">+{more}</span>}
    </span>
  );
}
