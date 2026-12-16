// 작업 공간 플랫폼 고르기(4단계, docs/ACP.md "작업 공간 플랫폼 전환"): 작업 공간 입력칸의 플랫폼 칩(AiChat.jsx AiMeter)이 여는 칸의 왼쪽 칸이에요(2026-12-15 소유자 결정).
// 채널 봇 고르기와 같은 줄(PlatformRows.jsx: 아이콘·지금·상태 글·로그인 단추)을 써요. 준비 안 된 것은 고를 수 없고, 도는 중·카드 중이면 까닭 한 줄과 함께 막아요.
// 고르면 칸은 열린 채로 오른쪽이 그 플랫폼에서 마지막으로 고른 값으로 바뀌어요(바꾸기는 window.room.wsSetPlatform, 같은 길).
import React from 'react';
import { HelpTip } from '../ui.jsx';
import { PlatformNotes, platformRows } from './PlatformRows.jsx';
import { switchText } from '../../core/workspaceSwitch.mjs';
import { t } from '../../core/i18n/index.mjs';

// 메인 프로세스가 한국어로 던진 전환 오류는 코드로 보는 사람의 언어 글을 찾아요(그 밖의 글은 원문 그대로).
const switchErrorText = (SW, e) => ({ ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed, flow_gate_cancel: SW.cardCancelled })[e?.code];

/**
 * 작업 공간 입력칸 칩의 플랫폼 칸(AiMeter 의 platform). 고를 수 없는 작업 공간(보관한 채널·아직 없음·Mac 이 목록을 주지 않음)이면 null(지금 플랫폼만 보여요).
 * @param {{ ws: object, roomId: number, busy: boolean, archived: boolean, onChanged: () => void, onToast: Function }} p
 */
export function workspacePlatform({ ws, roomId, busy, archived, onChanged, onToast }) {
  if (archived || !ws?.has || !Array.isArray(ws.platforms) || !ws.platform) return null;
  const SW = switchText(t);
  const busyReason = busy || ws.switchBusy ? SW.busy : '';
  const pick = async (id) => {
    try {
      const r = await window.room.wsSetPlatform(roomId, id);
      if (r?.workspace) onChanged?.(r.workspace);
    } catch (e) {
      onToast?.(switchErrorText(SW, e) || e?.message || SW.failed, null, 'error');
    }
  };
  return {
    key: `ws:${roomId}`,
    head: SW.pickLabel,
    headExtra: <HelpTip label={SW.pickLabel} text={SW.pickHelp} />,
    items: (check) => platformRows(check, ws.platform, { busyReason }),
    onPick: (id) => { if (id === ws.platform) return false; void pick(id); return true; },
    footer: ({ check, recheck }) => <PlatformNotes rows={platformRows(check, ws.platform, { busyReason })} busyReason={busyReason} onRecheck={recheck} onLoginError={(m) => onToast?.(m, null, 'error')} />,
  };
}
