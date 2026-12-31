// 에이전트 탭에서 이어 가는 채널 작업 공간(서비스 봇 v2 설계안 9절 PR 7, 개념 B: "작업 공간은 업무 채널에서 사람마다 하나인 에이전트이고, 에이전트 탭의 세션에서 이어 갈 수 있다").
// 에이전트 목록에서 채널 작업 공간에 묶인 줄을 누르면 채널로 보내지 않고 이 탭이 열려요.
// - 통로는 채널 작업 공간 패널과 같은 범위(채널 번호, lib/aiBackend.js workspaceDeskAi)예요: 같은 기록·진행·대기 줄을 보고, 같은 세션·폴더·브랜치·작업 기억(WORK.md)·권한으로 돌아요.
//   조정부가 범위마다 한 번에 하나만 돌리므로(enqueue), 두 화면에서 함께 보내도 하나는 대기 줄에서 기다려요. 차례는 작업 공간 일지에 그대로 남아요.
// - 채널 대화는 자동으로 읽지 않아요(작업 공간 규칙 그대로). 필요한 메시지는 채널에서 골라 넘겨요.
// - [터미널로 보기]: 작업 공간 플랫폼의 세션을 공식 CLI 로 이어 열어요(terminal:open, 범위 = 채널 번호, mode 'resume'). ACP 는 지원하지 않아요.
// - [채널에 공유]·[질문으로 보내기]·넘겨받은 요청의 [방에 올리기]는 채널 패널과 같은 부품이에요.
// - 누른 작업의 플랫폼이 작업 공간 플랫폼과 다르면 알리고 [○○로 바꾸기](작업 공간 플랫폼 전환: 일지로 그사이 한 일만 넘김, docs/ACP.md "작업 공간 플랫폼 전환")를 둬요.
import React, { useContext, useEffect, useMemo, useState } from 'react';
import { BusyButton, EmptyState, Icon, IconButton, Menu, MenuItem, Tip } from '../ui.jsx';
import { aiLabelOf, aiSwitchBlockOf } from '../lib/format.js';
import { workspaceDeskAi } from '../lib/aiBackend.js';
import { AiChat, useAiLog, ViewMenuItems } from './AiChat.jsx';
import ShareBox from './ShareBox.jsx';
import TaskChangeNote from './TaskChangeNote.jsx';
import { HandoffMeNote, HandoffPost } from './HandoffParts.jsx';
import { useWorkspace, WorkspaceHead, WorkspaceNotes } from './WorkspaceParts.jsx';
import { useWorkspaceSwitch, workspacePlatform } from './WorkspacePlatform.jsx';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { focusDeskInput, TerminalContext } from './TerminalWorkspace.jsx';
import { askableMembers } from '../../core/botName.mjs';
import { roomWord } from '../../core/roomTerms.mjs';
import { wsDeskText } from '../../core/workspaceText.mjs';
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { unsupportedText } from '../lib/soloList.js';
import { useT } from '../lib/i18n.jsx';
import { useRoomMembers } from '../lib/useRoomMembers.js';
import { keepPeople } from '../lib/profiles.js';
import { useWorkspaceShown } from '../lib/shownRooms.js';

const TERMINAL_AIS = new Set(['claude', 'codex']); // 공식 CLI 로 세션을 이어 여는 플랫폼(main.mjs terminalLaunch 'resume')

// 터미널을 열 수 없는 까닭(없으면 ''): 지원하지 않는 플랫폼 · 아직 세션 없음 · 일하는 중
export function deskTermBlock({ ai, has, working, off = '' }, t) {
  if (!TERMINAL_AIS.has(ai)) return unsupportedText();
  if (off) return off; // 보관한 방: 물어볼 수도 없으니 "먼저 물어보세요"가 아니라 그 까닭을
  if (!has) return wsDeskText(t).termNeedFirst;
  if (working) return wsDeskText(t).termBusy;
  return '';
}

// 멘션 명단(구성원이 많은 방, lib/useRoomMembers.js)
const rosterGet = (path) => window.room.api('GET', path);

/**
 * visible: 이 칸이 보이는지(숨은 탭이 기록을 처음 받는 동안은 통합 검색창 아래 막대에 올리지 않음, SoloView 와 같음)
 * skey: 탭 번호(그 세션의 홈 줄 키) · channel: { roomId, title, dm, workspace } · sessionAi: 누른 작업의 플랫폼 · rowName: 목록 줄의 작업 이름(세션 이름이 없을 때)
 * activity·approvals: 그 채널 범위의 진행·승인(App 의 방 진행·승인 요청) · draftKey: 이 탭 입력칸의 초안 자리(채널 패널과 따로) · onSettings: 설정 › 에이전트 열기
 */
export default function WorkspaceTab({ visible = true, skey, channel, sessionAi = '', rowName = '', activity = null, approvals = [], approvalFocus = 0, usageWarnAt, draftKey, focused, canDecideReply = false, onOpenAi, onSettings, onToast }) {
  const { t } = useT();
  const roomId = channel.roomId;
  useWorkspaceShown(roomId, visible);
  const desk = useContext(TerminalContext);
  const api = useMemo(() => workspaceDeskAi(roomId), [roomId]);
  const log = useAiLog(api);
  const working = !!activity;
  const [ws, readWs] = useWorkspace(roomId, working);
  // 이 Mac 의 방 상태(작업 공간 플랫폼의 준비): 채널 패널과 같은 room:local 의 ws* 칸
  const [local, setLocal] = useState(null);
  const [menu, setMenu] = useState(null); // 머리 줄 ⋯ 메뉴(보기 방식·채널에서 열기)
  useEffect(() => {
    let alive = true;
    const read = () => window.room.local(roomId).then((l) => alive && setLocal(l)).catch(() => {});
    read();
    const off = window.room.onRoomLocal?.((p) => { if (!p || p.roomId === roomId) read(); });
    return () => { alive = false; off?.(); };
  }, [roomId, working]);
  // 채널(구성원·보관·종류): [채널에 공유]·[질문으로 보내기]의 받는 사람
  const [snap, setSnap] = useState(null);
  useEffect(() => {
    let alive = true;
    window.room.api('GET', `/api/rooms/${roomId}?limit=1`).then(keepPeople).then((s) => alive && setSnap(s)).catch(() => alive && setSnap(null));
    return () => { alive = false; };
  }, [roomId]);
  const wsAi = ws?.has && ws.platform ? ws.platform : local?.wsAi && local.wsAi !== 'none' ? local.wsAi : sessionAi;
  const name = aiLabelOf(wsAi) || wsAi;
  // 세션 이름·있는지(작업 공간 플랫폼의 세션)
  const [session, setSession] = useState(null);
  useEffect(() => {
    if (!wsAi || wsAi === 'none') { setSession(null); return undefined; }
    let alive = true;
    const read = () => window.room.aiSession(roomId, wsAi).then((s) => alive && setSession(s)).catch(() => alive && setSession(null));
    read();
    const off = window.room.onAiSession?.((p) => { if (p?.roomId === roomId) read(); });
    return () => { alive = false; off?.(); };
  }, [roomId, wsAi, working]);

  const room = snap?.room || null;
  const dm = typeof room?.dm === 'boolean' ? room.dm : channel.dm;
  const place = { title: room?.title ?? channel.title, dm };
  const archived = !!room?.archived;
  const meId = snap?.me?.userId ?? null;
  // 구성원이 많은 방(members=lite)은 핵심 구성원 + 멘션 명단(질문 받을 사람을 모두 고를 수 있게, lib/useRoomMembers.js)
  const roster = useRoomMembers(snap, rosterGet, meId);
  useEffect(() => { roster.want?.(); }, [roster.want]);
  const others = useMemo(() => askableMembers(roster.members, { meId, activeOnly: true }), [roster.members, meId]);
  const chan = useMemo(() => ({
    // 채널 작업 공간 패널(WorkspacePanel.jsx)과 같은 답 줄: 진행 단계가 있는 채널은 [결정 부탁하기], 받은 질문의 답은 결정 목록에도 남길 수 있어요
    roomId, meId, dm: !!dm, draftKey, members: others, canDecideReply, flow: room?.kind === 'feature', ShareBox: archived || !snap ? null : ShareBox,
    onShare: (text, opts) => window.room.aiShare(roomId, text, opts),
    TaskChange: (p) => <TaskChangeNote {...p} roomId={roomId} />, // 말로 바꾼 내 할 일의 결과·[바꾸기]·[되돌리기]
    HandoffMe: (p) => <HandoffMeNote {...p} roomId={roomId} />,
    HandoffPost: (p) => <HandoffPost {...p} roomId={roomId} dm={!!dm} archived={archived} onJump={() => onOpenAi(roomId)} />,
    commands: [],
  }), [roomId, meId, dm, draftKey, others, archived, snap, canDecideReply]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchBlock = aiSwitchBlockOf({ activity, live: log.live, approvals });
  const preview = useWorkspaceSwitch({ ws, roomId, busy: switchBlock, archived, onChanged: () => readWs(), onToast });
  const ready = !!ws?.has && !!local?.wsReady && !archived;
  const other = !!ws?.has && !!sessionAi && isChatPlatform(sessionAi) && sessionAi !== ws.platform;
  const switchBack = () => preview.request(sessionAi, true);

  const archivedOff = archived ? t('workspace.archivedOff', { room: roomWord(place, '', t) }) : '';
  const termBlock = deskTermBlock({ ai: wsAi, has: !!session?.has, working, off: archivedOff }, t);
  const openTerminal = () => {
    if (termBlock) { onToast(termBlock, null, 'note'); return undefined; }
    return desk.open(roomId, 'resume').then(focusDeskInput).catch((e) => onToast(e.message, null, 'error'));
  };
  // 이름: 작업 공간 플랫폼 세션의 이름 → 누른 줄의 이름 → 채널 이름(플랫폼 이름은 얼굴 타일·칩이 보여요). 폴더·브랜치는 아래 칩 줄에 있어 머리 줄에 다시 쓰지 않아요.
  const title = session?.name || rowName || place.title || t('workspace.name');

  return (
    <div className="solo-main ws-desk">
      {preview.dialog}
      <section className="solo-chat ai-panel" aria-label={t('workspace.name')}>
        {/* 머리 줄: 에이전트 탭(SoloView)과 같은 틀 — 얼굴 타일 · 이름 / 어느 채널의 작업 공간 · 폴더, 오른쪽 도구 묶음 */}
        <header className="solo-head drag">
          <div className="room-heading solo-heading">
            <span className="room-head-face"><AgentIcon icon={agentIconOf(wsAi)} label={name} size={16} tile /></span>
            <span className="room-ttl solo-ttl">
              <h2 className="solo-title"><span className="solo-title-btn" title={title}><span className="solo-title-text">{title}</span></span></h2>
              <span className="room-sub solo-sub">
                <span className="solo-folder ws-desk-place"><span className="solo-folder-in"><Icon.Chat size={12} /><span>{wsDeskText(t).place(place)}</span></span></span>
              </span>
            </span>
          </div>
          <span className="grow" />
          <div className="room-tools no-drag">
            <Tip text={t('workspace.private')} className="solo-private">{(id) => <span className="private-note" tabIndex={0} aria-label={t('workspace.private')} aria-describedby={id}><Icon.Lock size={12} /></span>}</Tip>
            <div className="room-tool-group">
              <IconButton label={wsDeskText(t).open(place)} onClick={() => onOpenAi(roomId)}><Icon.Chat size={16} /></IconButton>
              <IconButton label={t('workspace.viewTerminal')} shortcut="⌘⇧J" title={termBlock || undefined} aria-disabled={!!termBlock || undefined} data-view-toggle="terminal" onClick={openTerminal}><Icon.Terminal size={16} /></IconButton>
              {/* ⋯: 에이전트 탭(Home.jsx SessionMenu view)·채널 작업 공간 패널과 같은 보기 방식(간단히·보통·자세히, ⌃O) 구획을 맨 위에(2026-12-16 소유자: 같은 세션인데 여기만 없었음) */}
              <IconButton label={t('workspace.panel.more')} aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
            </div>
          </div>
          {menu && (
            <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={250} label={t('workspace.panel.more')}>
              <ViewMenuItems close={() => setMenu(null)} onToast={onToast} />
              <MenuItem icon={<Icon.Chat size={16} />} onClick={() => { setMenu(null); onOpenAi(roomId); }}>{wsDeskText(t).open(place)}</MenuItem>
            </Menu>
          )}
        </header>
        {ws && !ws.has ? (
          <EmptyState title={wsDeskText(t).closed(place)} action={<button type="button" className="btn sm" onClick={() => onOpenAi(roomId)}>{wsDeskText(t).open(place)}</button>} />
        ) : (
          <>
            <WorkspaceHead ws={ws} dm={dm} />
            <WorkspaceNotes ws={ws} roomId={roomId} onChanged={() => readWs()} />
            <AiChat holdBar={visible} api={api} scopeKey={`desk:${roomId}`} ai={wsAi} platform={workspacePlatform({ ws, roomId, busy: switchBlock, archived, preview, onSettings, onToast })} ready={ready} working={working} activity={activity} entries={log.entries} live={log.live} loaded={log.logLoaded} logFail={log.logFail}
              approvals={approvals} approvalFocus={approvalFocus} draftKey={draftKey} usageWarnAt={usageWarnAt} folder={ws?.folder || local?.folder} channel={chan} focused={focused} reviewKey={skey} onToast={onToast}
              // 대화 칸 새로고침(U-041): 최신 끝에서 더 내리기·⌘R. 이 Mac 의 방 상태·작업 공간 정보를 다시 읽고(못 읽으면 실패 줄), 모델·사용량은 AiChat 이 읽어요.
              onRefresh={async () => { setLocal(await window.room.local(roomId)); await readWs(); }}
              idleText={wsDeskText(t).idle(name)} offText={archivedOff || wsDeskText(t).off(place)}
              empty={<EmptyState title={wsDeskText(t).emptyTitle}>{wsDeskText(t).readRule(place)}</EmptyState>}
              top={other ? (
                <div className="ai-need" role="status">
                  <Icon.Info size={14} /><span className="grow">{wsDeskText(t).otherPlatform(name)}</span>
                  <BusyButton className="btn sm" disabled={archived || !!switchBlock || !!ws.switchBusy} title={switchBlock || undefined} onClick={switchBack}>{wsDeskText(t).switchTo(aiLabelOf(sessionAi) || sessionAi)}</BusyButton>
                </div>
              ) : !ready && local && ws?.has && !archived && local.wsNotReady ? (
                <div className="ai-need" role="status"><Icon.Info size={14} /><span className="grow">{t('workspace.panel.notReady', { reason: local.wsNotReady })}</span>
                  <button type="button" className="btn sm" onClick={() => onOpenAi(roomId)}>{wsDeskText(t).open(place)}</button></div>
              ) : null} />
          </>
        )}
      </section>
    </div>
  );
}
