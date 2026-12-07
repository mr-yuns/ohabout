// 작업 공간 패널의 작업 공간 부분: 작업 공간 정보 읽기, 머리줄(폴더·브랜치·플랫폼·크기),
// 작업 공간이 없을 때의 [작업 공간 열기]·[작업 공간 열기로 이어 가기] 줄. 폰(mobile/src/ui/WorkspaceScreen.jsx)과 같은 문구·순서예요.
import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Tip } from '../ui.jsx';
import { fileSize } from '../lib/format.js';
import { shortAiName } from '../../electron/agentPlatforms.mjs';
import { pathParts } from '../lib/pathParts.js';
import { useT } from '../lib/i18n.jsx';
import { headNotes, openButtons, openHint, openedText, wsText } from '../../core/workspaceText.mjs';
import { flowStartText, memoryNoticeOf, sharedNoticeOf } from '../../core/flowStart.mjs';
import './workspace.css';

/** 이 방 작업 공간 정보(메인 ws:info). 방·일이 바뀌거나 메인이 알리면 다시 읽어요. null = 아직 읽는 중. */
export function useWorkspace(roomId, working) {
  const [ws, setWs] = useState(null);
  const read = useCallback(() => window.room.wsInfo(roomId).then(setWs).catch(() => setWs({ has: false, available: false, carry: false })), [roomId]);
  useEffect(() => { setWs(null); }, [roomId]);
  useEffect(() => {
    let alive = true;
    const go = () => window.room.wsInfo(roomId).then((w) => alive && setWs(w)).catch(() => alive && setWs({ has: false, available: false, carry: false }));
    go();
    const off = window.room.onWsChanged?.((p) => { if (p?.roomId === roomId) go(); });
    return () => { alive = false; off?.(); };
  }, [roomId, working]);
  return [ws, read];
}

/**
 * 머리줄 칩: 폴더 · 브랜치 · 플랫폼 · 크기. 긴 이름은 말줄임표로 줄이고 전체는 말풍선으로 보여요.
 * pick(4단계): 플랫폼 칩 자리에 둘 고르기 단추(WorkspacePlatform.jsx 의 PlatformChip, 같은 자리·같은 칩 모양). Mac 이 고르기 목록(ws.platforms)을 줄 때만 써요.
 */
// dm: 작업 공간이 있는 방의 종류(room.dm): 안내 줄의 "이 채널의"/"이 다이렉트 메시지의"(core/roomTerms.mjs)
export function WorkspaceHead({ ws, pick = null, dm = null }) {
  const { t } = useT();
  if (!ws?.has) return null;
  const folder = pathParts(ws.folder || '');
  const chips = [
    { key: 'folder', icon: <Icon.Folder size={12} />, text: folder.base || ws.folder, full: ws.folder, label: wsText(t).folderChip },
    ...(ws.mode === 'worktree' ? [{ key: 'branch', icon: <Icon.Split size={12} />, text: ws.branch, full: `${ws.branch}\n${wsText(t).branchHelp}`, label: wsText(t).branchChip }] : [{ key: 'direct', text: wsText(t).directChip, full: wsText(t).directHelp, label: wsText(t).directChip }]),
    ...(ws.platform ? [{ key: 'platform', text: shortAiName(ws.platform) || ws.platform, full: shortAiName(ws.platform) || ws.platform, label: wsText(t).platformChip }] : []),
    { key: 'size', text: ws.sizing ? wsText(t).sizing : `${fileSize(ws.bytes || 0)}${ws.more ? '+' : ''}`, full: ws.sizing ? wsText(t).sizingHelp : wsText(t).sizeHelp, label: wsText(t).sizeChip },
  ];
  return (
    <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
      {chips.map((c) => (c.key === 'platform' && pick && Array.isArray(ws.platforms)
        ? <React.Fragment key={c.key}>{pick}</React.Fragment>
        : (
          <Tip key={c.key} text={c.full}>{(id) => (
            <span className={`ws-chip ws-chip-${c.key}`} tabIndex={0} aria-label={`${c.label} ${c.text}`} aria-describedby={id}>{c.icon}<span className="ws-chip-text">{c.text}</span></span>
          )}</Tip>
        )))}
      {headNotes(ws, dm, t).map((n) => <p key={n.text} className={`ws-note${n.warn ? ' warn' : ''}`} role={n.warn ? 'status' : 'note'}>{n.text}</p>)}
    </div>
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
export function WorkspaceOpenBar({ ws, roomId, needFolder, archived, onPick, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  if (!ws || ws.has) return null;
  if (!ws.available) return <div className="ws-open"><p className="hint">{wsText(t).unavailable}</p></div>;
  const open = async (carry, key) => {
    if (busy) return;
    setBusy(key);
    try {
      if (needFolder) { const picked = await onPick?.(); if (!picked) return; }
      const next = await window.room.wsOpen(roomId, carry);
      if (!next?.cancelled) onToast?.(openedText(next, t)); // 넘겨받기 확인 창에서 [취소]
    } catch (e) {
      onToast?.(e?.message || wsText(t).openFailed, null, 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="ws-open">
      {ws.carry && <p className="ws-open-text">{wsText(t).carryText}</p>}
      <p className="hint">{openHint(ws, { needFolder }, t)}</p>
      {!archived && (
        <div className="ws-open-actions">
          {openButtons(ws, t).map((b) => (
            <BusyButton key={b.label} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy === b.label} disabled={!!busy && busy !== b.label} onClick={() => open(b.carry, b.label)}>{b.label}</BusyButton>
          ))}
        </div>
      )}
    </div>
  );
}
