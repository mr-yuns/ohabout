// 작업 공간 패널의 작업 공간 부분: 작업 공간 정보 읽기, 머리줄(폴더·브랜치·플랫폼·크기),
// 작업 공간이 없을 때의 [작업 공간 열기]·[작업 공간 열기로 이어 가기] 줄, ⋯ 메뉴의 추가 폴더 창. 폰(mobile/src/ui/WorkspaceScreen.jsx)과 같은 문구·순서예요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton, Icon, Modal, Tip } from '../ui.jsx';
import { FolderPath, useFolderPick } from './FolderPick.jsx';
import { sentenceLines } from '../lib/lines.js';
import { fileSize } from '../lib/format.js';
import { pathParts } from '../lib/pathParts.js';
import { useT } from '../lib/i18n.jsx';
import { headNotes, openButtons, openHint, openedText, wsText } from '../../core/workspaceText.mjs';
import { flowStartText, memoryNoticeOf, sharedNoticeOf } from '../../core/flowStart.mjs';
import './workspace.css';

/** 이 방 작업 공간 정보(메인 ws:info). 방·일이 바뀌거나 메인이 알리면 다시 읽어요. null = 아직 읽는 중. */
export function useWorkspace(roomId, working) {
  const [snapshot, setSnapshot] = useState(null);
  const activeRoom = useRef(roomId);
  activeRoom.current = roomId;
  const request = useRef(0);
  const read = useCallback(async () => {
    if (activeRoom.current !== roomId) return;
    const revision = ++request.current;
    let info;
    try { info = await window.room.wsInfo(roomId); }
    catch { info = { has: false, available: false, carry: false }; }
    if (revision === request.current && activeRoom.current === roomId) setSnapshot({ roomId, info });
  }, [roomId]);
  useEffect(() => {
    read();
    const off = window.room.onWsChanged?.(p => { if (p?.roomId === roomId) read(); });
    return () => { request.current++; off?.(); };
  }, [roomId, working, read]);
  return [snapshot?.roomId === roomId ? snapshot.info : null, read];
}

/**
 * 머리줄 칩: 폴더 · 브랜치 · 크기. 긴 이름은 말줄임표로 줄이고 전체는 말풍선으로 보여요.
 * 플랫폼은 입력칸의 플랫폼 칩에서 보고 바꿔요(WorkspacePlatform.jsx, 2026-12-15 소유자 결정).
 * onFolder: 폴더 칩을 누르면 작업 폴더를 다시 골라요(FolderPick.jsx 의 useFolderPick: 확인 창·위험 폴더 차단을 거쳐 store.room.folder 에 저장). 없으면 보기만 하는 칩.
 * nextFolder: 이미 연 작업 공간의 폴더와 다른 작업 폴더를 골랐으면 그 폴더 이름(R1: 작업 공간은 다음에 열 때 바뀌어요, 지금 세션의 폴더는 그대로).
 * folderBusy·folderError: 고르는 중·고르지 못한 까닭(취소는 조용히).
 */
// dm: 작업 공간이 있는 방의 종류(room.dm): 안내 줄의 "이 채널의"/"이 다이렉트 메시지의"(core/roomTerms.mjs)
export function WorkspaceHead({ ws, dm = null, onFolder = null, folderBusy = false, folderError = '', nextFolder = '' }) {
  const { t } = useT();
  if (!ws?.has) return null;
  const folder = pathParts(ws.folder || '');
  const chips = [
    { key: 'folder', icon: <Icon.Folder size={12} />, text: folder.base || ws.folder, full: ws.folder, label: wsText(t).folderChip },
    ...(ws.mode === 'worktree' ? [{ key: 'branch', icon: <Icon.Split size={12} />, text: ws.branch, full: `${ws.branch}\n${wsText(t).branchHelp}`, label: wsText(t).branchChip }] : [{ key: 'direct', text: wsText(t).directChip, full: wsText(t).directHelp, label: wsText(t).directChip }]),
    { key: 'size', text: ws.sizing ? wsText(t).sizing : `${fileSize(ws.bytes || 0)}${ws.more ? '+' : ''}`, full: ws.sizing ? wsText(t).sizingHelp : wsText(t).sizeHelp, label: wsText(t).sizeChip },
  ];
  return (
    <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
      {chips.map((c) => (c.key === 'folder' && onFolder ? (
          <Tip key={c.key} text={`${c.full}\n${t('workspace.panel.folderChange')}`}>{(id) => (
            <button type="button" className="ws-chip ws-chip-folder" aria-label={`${c.label} ${c.text}`} aria-describedby={id} disabled={folderBusy} onClick={onFolder}>{c.icon}<span className="ws-chip-text">{c.text}</span></button>
          )}</Tip>
        ) : (
          <Tip key={c.key} text={c.full} className={`ws-chip-tip-${c.key}`}>{(id) => (
            <span className={`ws-chip ws-chip-${c.key}`} tabIndex={0} aria-label={`${c.label} ${c.text}`} aria-describedby={id}>{c.icon}<span className="ws-chip-text">{c.text}</span></span>
          )}</Tip>
        )))}
      {headNotes(ws, dm, t).map((n) => <p key={n.text} className={`ws-note${n.warn ? ' warn' : ''}`} role={n.warn ? 'status' : 'note'}>{n.text}</p>)}
      {nextFolder && <p className="ws-note" role="note">{t('workspace.panel.folderNext', { name: nextFolder })}</p>}
      {folderError && <p className="ws-note warn" role="alert">{sentenceLines(folderError)}</p>}
    </div>
  );
}

const EXTRA_MAX = 5;
/**
 * 작업 공간 ⋯ 메뉴의 추가 폴더 창(예전 내 봇 선택 창의 칸): 작업 폴더 말고 더 읽을 저장소·자료 폴더(5개까지). 저장은 같은 IPC(room:setExtraFolders → store.room.extraFolders),
 * 더할 때는 메인 프로세스의 확인 창·위험 폴더 차단을 거쳐요. 작업 폴더를 고른 뒤에만 열려요(메뉴가 막음).
 */
export function ExtraFoldersDialog({ roomId, local, onLocal, onClose }) {
  const { t } = useT();
  const folders = useFolderPick(roomId, onLocal);
  const folder = local?.folder || '';
  const extras = Array.isArray(local?.extraFolders) ? local.extraFolders : [];
  const setExtras = (list) => folders.run(() => window.room.setExtraFolders(roomId, list));
  const addExtra = () => folders.run(async () => {
    const p = await window.room.pickFolder();
    if (!p) return null;
    if (p === folder) throw new Error(t('workspace.panel.sameFolder'));
    if (extras.includes(p)) return null;
    return window.room.setExtraFolders(roomId, [...extras, p]);
  });
  return (
    <Modal title={t('workspace.panel.extraTitle')} desc={t('workspace.panel.extraHelp')} lockOutside={folders.busy} onClose={() => { if (!folders.busy) onClose(); }}
      foot={<button type="button" className="btn" disabled={folders.busy} onClick={onClose}>{t('common.close')}</button>}>
      <div className="ws-extra">
        {extras.length > 0 && (
          <ul className="folder-extra-list">
            {extras.map((f) => (
              <li key={f} className="folder-pick">
                <Icon.Folder size={16} />
                <FolderPath path={f} />
                <button type="button" className="btn sm" disabled={folders.busy} aria-label={t('workspace.panel.extraRemove', { name: pathParts(f).base })} onClick={() => setExtras(extras.filter((x) => x !== f))}>{t('workspace.panel.extraRemoveBtn')}</button>
              </li>
            ))}
          </ul>
        )}
        {extras.length < EXTRA_MAX
          ? <button type="button" className="btn sm" disabled={folders.busy} onClick={addExtra}>{t('workspace.panel.extraAdd')}</button>
          : <span className="hint">{t('workspace.panel.extraMax')}</span>}
        {folders.error && <span className="hint warn" role="alert">{sentenceLines(folders.error)}</span>}
      </div>
    </Modal>
  );
}

/**
 * 남의 글이 든 흐름 작업 차례가 이 세션에 들어간 뒤 내 대화를 모든 권한 건너뛰기로 쓰면 한 번 보이는 줄(3a-2, 막지 않음). [닫기]로 이 작업 공간에서는 다시 안 보여요.
 * 폰(WorkspaceScreen.jsx SharedNotice)과 같은 글(core/flowStart.mjs).
 */
export function SharedNotice({ ws, roomId, onClosed }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!ws?.sharedNotice) return null;
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try { onClosed?.(await window.room.wsNoticeClose(roomId)); } catch { /* 다음에 다시 보임 */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note">
      <Icon.Info size={14} />
      <p>{sharedNoticeOf(ws.sharedNotice, t)}</p>
      <div className="ws-alert-actions">
        <button type="button" className="btn sm text" disabled={busy} onClick={close}>{flowStartText(t).sharedNoticeClose}</button>
      </div>
    </div>
  );
}

/**
 * 남의 글·바깥 글 차례에서 작업 기억(WORK.md)이 바뀌었다는 줄(3a-2 2차): 같은 세션 알림과 같은 낮은 강조의 한 줄(3차, 승인 방식과 상관없이 보임). [작업 기억 위치 열기](Finder)·[확인했어요](표시 지움).
 * 표시가 있는 동안 흐름 차례는 남의 글 차례로 봐요(확인 카드·좁은 범위·결과 확인). 폰(WorkspaceScreen.jsx MemoryNotice)과 같은 글.
 */
export function MemoryNotice({ ws, roomId, onChanged }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!ws?.memoryTaint) return null;
  const ok = async () => {
    if (busy) return;
    setBusy(true);
    try { onChanged?.(await window.room.wsMemoryOk(roomId)); } catch { /* 다음에 다시 보임 */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note">
      <Icon.Info size={14} />
      <p>{memoryNoticeOf(ws.memoryTaint, t)}</p>
      <div className="ws-alert-actions">
        <BusyButton className="btn sm text" onClick={() => window.room.wsMemoryReveal(roomId).catch(() => {})}>{flowStartText(t).memoryOpen}</BusyButton>
        <BusyButton className="btn sm text" busy={busy} onClick={ok}>{flowStartText(t).memoryOk}</BusyButton>
      </div>
    </div>
  );
}

/**
 * 같은 세션 알림·작업 기억 알림을 한 묶음으로(3a-2 3차): 낮은 강조의 줄이고, 둘이 함께면 한 묶음 안에 두 줄(패널 위쪽을 두 상자가 차지하지 않게).
 * 차례는 같은 세션 알림 → 작업 기억 알림(폰 WorkspaceScreen.jsx WorkspaceNotes 와 같음). 둘 다 없으면 그리지 않아요.
 */
export function WorkspaceNotes({ ws, roomId, onChanged }) {
  const { t } = useT();
  if (!ws?.sharedNotice && !ws?.memoryTaint) return null;
  return (
    <div className="ws-alerts" role="group" aria-label={t('workspace.alerts')}>
      <SharedNotice ws={ws} roomId={roomId} onClosed={onChanged} />
      <MemoryNotice ws={ws} roomId={roomId} onChanged={onChanged} />
    </div>
  );
}

/**
 * 작업 공간이 없을 때 입력칸 자리: 옛 기록이 있으면 [작업 공간 열기로 이어 가기]·[새 작업 공간 열기], 없으면 [작업 공간 열기].
 * 폴더가 없으면 먼저 폴더를 골라요(onPick). 작업 공간은 이 단추로만 생겨요(봇 호출·패널 열기로는 생기지 않음).
 */
// dock: 기록이 남은 대화의 입력칸 자리(닫은 작업 공간 아래): 설명 없이 단추만, [새 작업 공간 열기]로(폰 OpenBar 와 같은 자리).
export function WorkspaceOpenBar({ ws, roomId, needFolder, archived, onPick, onToast, collaboration = false, skipFirst = false, openingPlatform, onChooseSession, dock = false }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  if (!ws || ws.has) return null;
  if (!ws.available) return <div className="ws-open"><p className="hint">{wsText(t).unavailable}</p></div>;
  const open = async (carry, key) => {
    if (busy) return;
    setBusy(key);
    try {
      if (needFolder) { const picked = await onPick?.(); if (!picked) return; }
      const next = await window.room.wsOpen(roomId, carry, { skipFirst, openingPlatform });
      if (!next?.cancelled) onToast?.(openedText(next, t)); // 넘겨받기 확인 창에서 [취소]
    } catch (e) {
      onToast?.(e?.message || wsText(t).openFailed, null, 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <div className={`ws-open${dock ? ' ws-open-dock' : ''}`}>
      {ws.carry && <p className="ws-open-text">{wsText(t).carryText}</p>}
      {(!dock || needFolder || ws.carry) && <p className="hint">{collaboration && !skipFirst ? t('workspace.collaboration.openHint') : openHint(ws, { needFolder }, t)}</p>}
      {!archived && (
        <div id="workspace-open-actions" className="ws-open-actions">
          {openButtons(ws, t, { again: dock }).map((b) => (
            <BusyButton key={b.label} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy === b.label} disabled={!!busy && busy !== b.label} onClick={() => open(b.carry, b.label)}>{b.label}</BusyButton>
          ))}
          {onChooseSession && <button type="button" className="btn sm" disabled={!!busy} onClick={onChooseSession}>{t('workspace.collaboration.openExisting')}</button>}
        </div>
      )}
    </div>
  );
}

/**
 * 묻고 시작: 작업 공간을 열어도 첫 요청은 저절로 나가지 않아요. 열린 작업 공간이 첫 요청을 기다리는 동안(collaborationStart 'offered')
 * [채널 내용 먼저 살펴보기]를 열기 단추와 같은 자리·모양으로 두고, 누르면 그 첫 요청이 나가요(ws:continueChannelWork). 내 요청을 먼저 보내면 사라져요.
 * blocked: 지금 보낼 수 없는 까닭(입력칸과 같은 규칙: 준비 안 됨·실행 중·바꾸는 중). 있으면 흐리게 두고 까닭을 title 로.
 * 폰(mobile/src/ui/WorkspaceScreen.jsx LookBar)과 같은 글·같은 길이에요.
 */
export function WorkspaceLookBar({ ws, roomId, blocked = '', onDone, onToast }) {
  const { t } = useT();
  if (ws?.collaborationStart !== 'offered') return null;
  const look = () => window.room.wsContinueChannelWork(roomId).then(onDone).catch((e) => onToast?.(e.message, null, 'error'));
  return (
    <div className="ws-open">
      <p className="hint">{t('workspace.collaboration.lookHint')}</p>
      <div className="ws-open-actions">
        <BusyButton className="btn sm primary" disabled={!!blocked} title={typeof blocked === 'string' && blocked ? blocked : undefined} onClick={look}>{t('workspace.collaboration.look')}</BusyButton>
      </div>
    </div>
  );
}
