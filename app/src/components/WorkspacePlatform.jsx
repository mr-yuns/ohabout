// 작업 공간 플랫폼 고르기(4단계, docs/ACP.md "작업 공간 플랫폼 전환"): 작업 공간 입력칸의 플랫폼 칩(AiChat.jsx AiMeter)이 여는 칸의 왼쪽 칸이에요(2026-12-15 소유자 결정).
// 채널 봇 고르기와 같은 줄(PlatformRows.jsx: 아이콘·지금·상태 글·로그인 단추)을 써요. 준비 안 된 것은 고를 수 없고, 도는 중·카드 중이면 까닭 한 줄과 함께 막아요.
// 고르면 칸은 열린 채로 오른쪽이 그 플랫폼에서 마지막으로 고른 값으로 바뀌어요(바꾸기는 window.room.wsSetPlatform, 같은 길).
import React, { useEffect, useState } from 'react';
import { workspaceToolDiff } from '../lib/workspaceToolDiff.js';
import { aiLabelOf } from '../lib/format.js';
import { keepPanelOpen } from './AiOptionsPanel.jsx';
import LoadingText from './LoadingText.jsx';
import { HelpTip, Modal } from '../ui.jsx';
import { PlatformNotes, platformRows } from './PlatformRows.jsx';
import { switchText } from '../../core/workspaceSwitch.mjs';
import { t } from '../../core/i18n/index.mjs';

// 메인 프로세스가 한국어로 던진 전환 오류는 코드로 보는 사람의 언어 글을 찾아요(그 밖의 글은 원문 그대로).
const switchErrorText = (SW, e) => ({ ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed, flow_gate_cancel: SW.cardCancelled })[e?.code];

/**
 * 작업 공간 입력칸 칩의 플랫폼 칸(AiMeter 의 platform). 고를 수 없는 작업 공간(보관한 채널·아직 없음·Mac 이 목록을 주지 않음)이면 null(지금 플랫폼만 보여요).
 * @param {{ ws: object, roomId: number, busy: boolean, archived: boolean, preview: object, onToast: Function }} p
 */
export function workspacePlatform({ ws, roomId, busy, archived, preview, onToast }) {
  if (archived || !ws?.has || !Array.isArray(ws.platforms) || !ws.platform) return null;
  const SW = switchText(t);
  const busyReason = busy || ws.switchBusy ? SW.busy : '';
  return {
    key: `ws:${roomId}`,
    head: SW.pickLabel,
    headExtra: <HelpTip label={SW.pickLabel} text={SW.pickHelp} />,
    items: (check) => platformRows(check, ws.platform, { busyReason }),
    closeNow: !!preview.dialog,
    onPick: (id) => { preview.request(id); return false; },
    footer: ({ check, recheck }) => <PlatformNotes rows={platformRows(check, ws.platform, { busyReason })} busyReason={busyReason} onRecheck={recheck} onLoginError={(m) => onToast?.(m, null, 'error')} />,
  };
}

// Both the platform picker and the wide view's return button go through this confirmation.
export function useWorkspaceSwitch({ ws, roomId, busy, archived, onChanged, onToast }) {
  const [pending, setPending] = useState(null);
  const from = ws?.platform;
  const enabled = ws?.has && !!from && !archived && Array.isArray(ws.platforms);
  const active = enabled && pending?.roomId === roomId && pending?.from === from;
  useEffect(() => { if (!active) setPending(null); }, [active]);
  const request = (to, onReturn) => {
    if (enabled && !busy && !ws.switchBusy && to !== from) setPending({ roomId, from, to, onReturn });
  };
  const confirm = async () => {
    if (!active || busy || ws.switchBusy) return;
    setPending(null);
    if (!pending.onReturn) keepPanelOpen(`ws:${roomId}`);
    try {
      const r = await window.room.wsSetPlatform(roomId, pending.to);
      if (r?.workspace) onChanged?.(r.workspace);
      pending.onReturn?.();
    } catch (e) {
      const SW = switchText(t);
      onToast?.(switchErrorText(SW, e) || e?.message || SW.failed, null, 'error');
    }
  };
  return {
    request,
    dialog: active && <SwitchPreview roomId={roomId} platforms={ws.platforms} from={from} to={pending.to}
      blocked={busy || ws.switchBusy} onClose={() => setPending(null)} onConfirm={confirm} />,
  };
}

function SwitchPreview({ roomId, platforms, from, to, ...props }) {
  const [diff, setDiff] = useState(null);
  useEffect(() => {
    let alive = true;
    workspaceToolDiff(window.room, roomId, platforms, from, to).then((result) => { if (alive) setDiff(result); });
    return () => { alive = false; };
  }, [roomId, from, to]); // Capture connected platforms at the time of selection.
  return <SwitchDialog {...props} from={from} to={to} diff={diff} />;
}

export function SwitchDialog({ from, to, diff, blocked, onClose, onConfirm }) {
  const a = aiLabelOf(from);
  const b = aiLabelOf(to);
  return (
    <Modal title={t('workspace.switchTools.title', { from: a, to: b })} desc={t('workspace.switchTools.note')} onClose={onClose} containFocus
      foot={<>
        <button type="button" className="btn text" onClick={onClose}>{t('workspace.switchTools.keep', { name: a })}</button>
        <button type="button" className="btn primary" disabled={!diff || !!blocked} onClick={onConfirm}>{t('workspace.switchTools.switch', { name: b })}</button>
      </>}>
      {!diff ? <LoadingText text={t('workspace.panel.toolsChecking')} /> : <>
        <ToolGroup title={t('main.aiCommands.group.skill')} group={diff.skills} a={a} b={b} />
        <ToolGroup title={t('workspace.panel.plugins')} group={diff.plugins} a={a} b={b} />
        <ToolGroup title={t('workspace.switchTools.mcp')} group={diff.mcp} a={a} b={b} />
      </>}
      {blocked && <p className="hint" role="status">{switchText(t).busy}</p>}
    </Modal>
  );
}

function Tags({ items }) {
  return <div className="tag-list">{items.map((name) => <span className="tag" key={name} title={name}>{name}</span>)}</div>;
}

function ToolGroup({ title, group, a, b }) {
  const list = (label, items) => items?.length > 0 && <>
    <p className="hint">{label}</p>
    <Tags items={items} />
  </>;
  const label = (name) => t(group.comparable ? 'workspace.switchTools.only' : 'workspace.switchTools.list', { name });
  const unknown = (name) => t('workspace.switchTools.unknown', { name });
  return (
    <section>
      <h3 className="mini-label">{title}</h3>
      {!group.comparable && <p className="hint">{group.from.length ? unknown(b) : group.to.length ? unknown(a) : t('workspace.switchTools.neither')}</p>}
      {list(label(a), group.from)}
      {list(label(b), group.to)}
      {list(unknown(a), group.unverifiedFrom)}
      {list(unknown(b), group.unverifiedTo)}
      {group.shared.length > 0 && <details>
        <summary className="hint">{t('workspace.switchTools.shared', { n: group.shared.length })}</summary>
        <Tags items={group.shared} />
      </details>}
    </section>
  );
}
