// 작업 공간 패널의 작업 공간 부분: 작업 공간 정보 읽기, 머리줄(폴더·브랜치·플랫폼·크기),
// 작업 공간이 없을 때의 [작업 공간 열기]·[작업 공간 열기로 이어 가기] 줄, ⋯ 메뉴의 추가 폴더 창. 폰(mobile/src/ui/WorkspaceScreen.jsx)과 같은 문구·순서예요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton, Icon, IconButton, Modal, Tip } from '../ui.jsx';
import { useFolderPick } from './FolderPick.jsx';
import { sentenceLines } from '../lib/lines.js';
import { fileSize } from '../lib/format.js';
import { pathParts } from '../lib/pathParts.js';
import { useT } from '../lib/i18n.jsx';
import { headNotes, openButtons, openHint, wsText } from '../../core/workspaceText.mjs';
import { flowStartText, workspaceNoticeOf } from '../../core/flowStart.mjs';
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
    const offAi = window.room.onAiChanged?.(read); // 연결한 에이전트가 바뀌면 고를 플랫폼도 바뀌어요(MR-06)
    return () => { request.current++; off?.(); offAi?.(); };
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
// onClose: 다른 Mac 에도 열려 있을 때 그 안내 띠에서 바로 닫기(메뉴의 [작업 공간 닫기]와 같은 확인 창)
export function WorkspaceHead({ ws, dm = null, onFolder = null, onClose = null, folderBusy = false, folderError = '', nextFolder = '' }) {
  const { t } = useT();
  if (!ws?.has) return null;
  const folder = pathParts(ws.folder || '');
  const size = ws.sizing ? wsText(t).sizing : `${wsText(t).sizeChip} ${fileSize(ws.bytes || 0)}${ws.more ? '+' : ''}`;
  const chips = [
    // 폴더 크기는 칩으로 두지 않고(숫자만으로는 뜻을 알 수 없음) 폴더 칩의 풍선말에 이름과 함께 적어요.
    { key: 'folder', icon: <Icon.Folder size={12} />, text: folder.base || ws.folder, full: [ws.folder, ws.mode !== 'worktree' && wsText(t).directHelp, size].filter(Boolean).join('\n'), label: wsText(t).folderChip },
    ...(ws.mode === 'worktree' ? [{ key: 'branch', icon: <Icon.Split size={12} />, text: ws.branch, full: ws.branch, label: wsText(t).branchChip }] : []), // 폴더에서 바로 일하는 것은 폴더 칩의 풍선말로(DM-108)
  ];
  const notes = headNotes(ws, dm, t);
  const other = notes.find((n) => n.other);
  return (<>
    <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
      {chips.map((c) => (c.key === 'folder' && onFolder ? (
          <Tip key={c.key} text={`${c.full}\n${t('workspace.panel.folderChange')}`}>{(id) => (
            <button type="button" className="ws-chip ws-chip-folder" aria-label={`${c.label} ${c.text}`} aria-describedby={id} disabled={folderBusy} onClick={onFolder}>{c.icon}<span className="ws-chip-text">{c.text}</span></button>
          )}</Tip>
        ) : (
          <Tip key={c.key} text={c.full}>{(id) => (
            <span className={`ws-chip ws-chip-${c.key}`} tabIndex={0} aria-label={`${c.label} ${c.text}`} aria-describedby={id}>{c.icon}<span className="ws-chip-text">{c.text}</span></span>
          )}</Tip>
        )))}
      {notes.filter((n) => !n.other).map((n) => <p key={n.text} className={`ws-note${n.warn ? ' warn' : ''}`} role={n.warn ? 'status' : 'note'}>{n.text}</p>)}
      {nextFolder && <p className="ws-note" role="note">{t('workspace.panel.folderNext', { name: nextFolder })}</p>}
      {folderError && <p className="ws-note warn" role="alert">{sentenceLines(folderError)}</p>}
    </div>
    {other && (
      <div className="ws-fail" role="status">
        <Icon.Alert size={14} />
        <span>{other.text}</span>
        {onClose && <button type="button" className="btn sm" onClick={onClose}>{wsText(t).closeHere}</button>}
      </div>
    )}
  </>);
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
        {extras.map((f) => {
          const { dir, base } = pathParts(f);
          return (
            <div key={f} className="ws-extra-row">
              <Icon.Folder size={16} />
              <span className="ws-extra-name" title={f}><b>{base || f}</b><small>{dir}</small></span>
              <IconButton label={t('workspace.panel.extraRemove', { name: base || f })} disabled={folders.busy} onClick={() => setExtras(extras.filter((x) => x !== f))}><Icon.Close size={14} /></IconButton>
            </div>
          );
        })}
        <div className="ws-extra-foot">
          {extras.length < EXTRA_MAX
            ? <button type="button" className="btn sm text" disabled={folders.busy} onClick={addExtra}><Icon.Plus size={14} />{t('workspace.panel.extraAdd')}</button>
            : <span className="grow" />}
          <span className="hint" aria-hidden="true">{extras.length}/{EXTRA_MAX}</span>
        </div>
        {folders.error && <span className="hint warn" role="alert">{sentenceLines(folders.error)}</span>}
      </div>
    </Modal>
  );
}

/**
 * 작업 공간 위쪽의 안내(3a-2): 남의 글이 든 차례 뒤 모든 권한 건너뛰기로 쓸 때, 그런 차례에서 작업 기억(WORK.md)이 바뀌었을 때. 막지 않는 낮은 강조의 줄이에요.
 * 한 번에 하나, 짧은 한 줄이에요(뒤에 남은 것은 "외 1개", DM-123). 긴 풀이는 두지 않아요(D-24). [닫기]·[확인]을 누르면 다음 안내로 넘어가요.
 * 차례·짧은 글은 폰(WorkspaceScreen.jsx WorkspaceNotes)과 같아요(core/flowStart.mjs workspaceNoticeOf). 작업 기억 표시가 있는 동안 흐름 차례는 남의 글 차례로 봐요.
 */
export function WorkspaceNotes({ ws, roomId, onChanged }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const note = workspaceNoticeOf(ws, t);
  if (!note) return null;
  const memory = note.kind === 'memory';
  const done = async () => {
    if (busy) return;
    setBusy(true);
    try { onChanged?.(await (memory ? window.room.wsMemoryOk(roomId, ws.memoryMark) : window.room.wsNoticeClose(roomId))); } catch { /* 다음에 다시 보임 */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note" aria-label={t('workspace.alerts')}>
      <Icon.Info size={14} />
      <span className="ws-alert-text" title={note.short}>{note.short}</span>
      {note.rest > 0 && <span className="ws-alert-rest">{t('workspace.alertsMore', { n: note.rest })}</span>}
      <span className="grow" />
      {memory && <BusyButton className="btn sm text" onClick={() => window.room.wsMemoryReveal(roomId).catch(() => {})}>{flowStartText(t).memoryOpen}</BusyButton>}
      <BusyButton className="btn sm text" busy={busy} onClick={done}>{memory ? flowStartText(t).memoryOk : flowStartText(t).sharedNoticeClose}</BusyButton>
    </div>
  );
}

/**
 * 작업 공간이 없을 때 입력칸 자리: 옛 기록이 있으면 [작업 공간 열기로 이어 가기]·[새 작업 공간 열기], 없으면 [작업 공간 열기].
 * 폴더가 없으면 먼저 폴더를 골라요(onPick). 작업 공간은 이 단추로만 생겨요(봇 호출·패널 열기로는 생기지 않음).
 */
// dock: 기록이 남은 대화의 입력칸 자리(닫은 작업 공간 아래): 설명 없이 단추만, [새 작업 공간 열기]로(폰 OpenBar 와 같은 자리).
export function WorkspaceOpenBar({ ws, roomId, needFolder, archived, onPick, onToast, collaboration = false, skipFirst = false, held = '', openingPlatform, onChooseSession, onOpened, dock = false }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  if (!ws || ws.has) return null;
  if (!ws.available) return <div className="ws-open"><p className="hint">{wsText(t).unavailable}</p></div>;
  const open = async (carry, key) => {
    if (busy) return;
    setBusy(key);
    try {
      if (needFolder) { const picked = await onPick?.(); if (!picked) return; }
      const next = await window.room.wsOpen(roomId, carry, { skipFirst, openingPlatform }); // 연 것은 머리줄과 기록이 바로 보여 줘요
      if (!next?.cancelled) await onOpened?.(); // 고른 플랫폼이 바로 보이게 이 칸의 값을 다시 읽어요(MR-18)
    } catch (e) {
      if (e?.code !== 'cancelled') onToast?.(e?.message || wsText(t).openFailed, null, 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <div className={`ws-open${dock ? ' ws-open-dock' : ''}`}>
      {ws.carry && <p className="ws-open-text">{wsText(t).carryText}</p>}
      {held ? <p className="hint">{held}</p> : (needFolder || (!dock && !ws.carry)) && <p className="hint">{openHint(ws, { needFolder }, t)}</p>}
      {!archived && (
        <div id="workspace-open-actions" className="ws-open-actions">
          {openButtons(ws, t, { again: dock }).map((b) => (
            <BusyButton key={b.label} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy === b.label} disabled={!!busy && busy !== b.label} onClick={() => open(b.carry, b.label)}>{b.label}</BusyButton>
          ))}
          {onChooseSession && <button type="button" className="btn sm" disabled={!!busy} onClick={onChooseSession}>{t('workspace.panel.adopt')}</button>}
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
