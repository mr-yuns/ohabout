// 작업 공간 플랫폼 고르기(4단계, docs/ACP.md "작업 공간 플랫폼 전환"): 작업 공간 입력칸의 플랫폼 칩(AiChat.jsx AiMeter)이 여는 칸의 왼쪽 칸이에요(2026-12-15 소유자 결정).
// 채널 봇 고르기와 같은 줄(PlatformRows.jsx: 아이콘·지금·상태 글·로그인 단추)을 써요. 준비 안 된 것은 고를 수 없고, 도는 중·카드 중이면 까닭 한 줄과 함께 막아요.
// 고르면 칸은 열린 채로 오른쪽이 그 플랫폼에서 마지막으로 고른 값으로 바뀌어요(바꾸기는 window.room.wsSetPlatform, 같은 길).
import React, { useEffect, useState } from 'react';
import { workspaceToolDiff } from '../lib/workspaceToolDiff.js';
import { aiLabelOf } from '../lib/format.js';
import { stopsLine } from '../lib/roomExit.js';
import { keepPanelOpen } from './AiOptionsPanel.jsx';
import LoadingText from './LoadingText.jsx';
import { HelpTip, Icon, Modal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { PlatformNotes, platformRows } from './PlatformRows.jsx';
import { switchText } from '../../core/workspaceSwitch.mjs';
import { t } from '../../core/i18n/index.mjs';

// 메인 프로세스가 한국어로 던진 전환 오류는 코드로 보는 사람의 언어 글을 찾아요(그 밖의 글은 원문 그대로).
const switchErrorText = (SW, e) => ({ ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed, flow_gate_cancel: SW.cardCancelled })[e?.code];

/**
 * 작업 공간 입력칸 칩의 플랫폼 칸(AiMeter 의 platform). 고를 수 없는 작업 공간(보관한 채널·아직 없음·Mac 이 목록을 주지 않음)이면 null(지금 플랫폼만 보여요).
 * @param {{ ws: object, roomId: number, busy: boolean, archived: boolean, preview: object, onSettings?: () => void(설정 › 에이전트 열기), onToast: Function }} p
 */
export function workspacePlatform({ ws, roomId, busy, archived, preview, onSettings, onToast }) {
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
    onLoginError: (m) => onToast?.(m, null, 'error'),
    onSettings,
    footer: () => <PlatformNotes busyReason={busyReason} />,
  };
}

// The dialog says what the switch stops (background tasks and repeats), so the main process asks again only when more were added.
// Both the platform picker and the wide view's return button go through this confirmation.
export function useWorkspaceSwitch({ ws, roomId, busy, archived, onChanged, onToast }) {
  const [pending, setPending] = useState(null);
  const from = ws?.platform;
  const enabled = ws?.has && !!from && !archived && Array.isArray(ws.platforms);
  const active = enabled && pending?.roomId === roomId && pending?.from === from;
  useEffect(() => { if (!active) setPending(null); }, [active]);
  const request = (to, fromDesk = false) => { // fromDesk: 에이전트 탭에서 바꿈(채널 옆 칸을 열어 두지 않음)
    if (enabled && !busy && !ws.switchBusy && to !== from) setPending({ roomId, from, to, fromDesk });
  };
  const confirm = async (stops) => {
    if (!active || busy || ws.switchBusy) return;
    setPending(null);
    if (!pending.fromDesk) keepPanelOpen(`ws:${roomId}`);
    try {
      const r = await window.room.wsSetPlatform(roomId, pending.to, stops);
      if (r?.workspace) onChanged?.(r.workspace);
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

function SwitchPreview({ roomId, platforms, from, to, onConfirm, ...props }) {
  const [seen, setSeen] = useState(null);
  useEffect(() => {
    let alive = true;
    Promise.all([workspaceToolDiff(window.room, roomId, platforms, from, to), Promise.resolve(window.room.aiRoomStops([roomId])).catch(() => null)])
      .then(([diff, stops]) => { if (alive) setSeen({ diff, stops }); });
    return () => { alive = false; };
  }, [roomId, from, to]); // Capture connected platforms at the time of selection.
  return <SwitchDialog {...props} to={to} diff={seen?.diff} stops={seen?.stops} onConfirm={() => onConfirm(seen?.stops)} />;
}

// 바꾸면 달라지는 것만 보여요: 두 플랫폼에서 모두 읽은 목록(comparable)끼리만 견주고, 읽지 못했거나 같으면 한 줄로 끝내요(DM-121).
const TOOL_KINDS = ['skills', 'plugins', 'mcp'];
const switchRows = (diff) => [['missing', 'from'], ['added', 'to']]
  .map(([key, side]) => ({ key, groups: TOOL_KINDS.filter((kind) => diff[kind].comparable && diff[kind][side].length).map((kind) => ({ kind, names: diff[kind][side] })) }))
  .filter((row) => row.groups.length);

export function SwitchDialog({ to, diff, stops, blocked, onClose, onConfirm }) {
  const { t } = useT();
  const name = aiLabelOf(to);
  const rows = diff ? switchRows(diff) : [];
  return (
    <Modal size="sm" title={t('workspace.switchTools.title', { name })} desc={stopsLine(stops) || undefined} onClose={onClose} containFocus
      foot={<>
        <button type="button" className="btn text" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={!diff || !!blocked} onClick={onConfirm}>{t('workspace.switchTools.switch', { name })}</button>
      </>}>
      {!diff ? <LoadingText text={t('workspace.panel.toolsChecking')} /> : <>
        {rows.map((row) => <SwitchRow key={row.key} label={t(`workspace.switchTools.${row.key}`, { name })} groups={row.groups} />)}
        <p className="hint">{t(`workspace.switchTools.${rows.length ? 'note' : 'same'}`)}</p>
      </>}
      {blocked && <p className="hint" role="status">{switchText(t).busy}</p>}
    </Modal>
  );
}

function SwitchRow({ label, groups }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <section className="switch-diff">
      <button type="button" className="switch-diff-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{label}</span>
        <span className="switch-diff-count">{groups.map((g) => t(`workspace.switchTools.${g.kind}`, { n: g.names.length })).join(', ')}</span>
        <Icon.Chevron open={open} size={12} />
      </button>
      {open && <div className="tag-list">{groups.flatMap((g) => g.names.map((n) => <span className="tag" key={`${g.kind}:${n}`} title={n}>{n}</span>))}</div>}
    </section>
  );
}
