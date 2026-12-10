// 작업 공간 플랫폼 칩·고르기(4단계, docs/ACP.md "작업 공간 플랫폼 전환"). 작업 공간 머리줄(WorkspaceParts.jsx WorkspaceHead)의 플랫폼 칩 자리에 들어가요.
// 봇 플랫폼 고르기와 같은 줄 부품(AiSetup.jsx AiRows)을 써서 아이콘·"지금"·상태 글·로그인 단추가 같아요.
import React, { useState } from 'react';
import { Icon, Menu, Tip } from '../ui.jsx';
import { AiRows, Head } from './AiSetup.jsx';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { shortAiName } from '../../electron/agentPlatforms.mjs';
import { wsText } from '../../core/workspaceText.mjs';
import { switchText } from '../../core/workspaceSwitch.mjs';
import { useT } from '../lib/i18n.jsx';

/**
 * 작업 공간 플랫폼 칩·고르기(4단계, docs/ACP.md "작업 공간 플랫폼 전환"). 칩 모양 그대로(뒤에 작은 ▾만) 두고, 누르면 이 Mac 에서 연결한 대화용 플랫폼을
 * 봇 플랫폼 고르기와 같은 줄(AiRows: 아이콘·지금·상태 글·로그인 단추)로 보여요. 준비 안 된 것은 고를 수 없고, 도는 중·카드 중이면 까닭 한 줄과 함께 막아요.
 */
// 메인 프로세스가 한국어로 던진 전환 오류는 코드로 보는 사람의 언어 글을 찾아요(그 밖의 글은 원문 그대로).
const switchErrorText = (SW, e) => ({ ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed, flow_gate_cancel: SW.cardCancelled })[e?.code];

export function PlatformChip({ ws, roomId, busy, onChanged, onToast }) {
  const { t } = useT();
  const SW = switchText(t);
  const [menu, setMenu] = useState(null);
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const runCheck = (refresh) => {
    setChecking(true);
    window.room.checkAi(refresh).then(setCheck).catch(() => setCheck({})).finally(() => setChecking(false));
  };
  const name = shortAiName(ws.platform) || ws.platform; // 고르기 줄(봇 플랫폼 고르기)과 같은 이름(4단계 검토 K9)
  const busyReason = busy || ws.switchBusy ? SW.busy : '';
  const pick = async (id) => {
    if (id === ws.platform || saving) return;
    setSaving(true);
    try {
      const r = await window.room.wsSetPlatform(roomId, id);
      setMenu(null);
      if (r?.workspace) onChanged?.(r.workspace);
    } catch (e) {
      onToast?.(switchErrorText(SW, e) || e?.message || SW.failed, null, 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Tip text={`${name}\n${SW.pickHelp}`}>{(id) => (
        <button type="button" className="ws-chip ws-chip-platform ws-chip-pick" aria-haspopup="menu" aria-expanded={!!menu} aria-label={`${wsText(t).platformChip} ${name}`} aria-describedby={id}
          onClick={(e) => { setMenu(e.currentTarget); runCheck(false); }}>
          {/* 앞머리는 플랫폼 아이콘(고르기 줄·내 봇 칩과 같은 것) */}
          <AgentIcon icon={agentIconOf(ws.platform)} label={name} size={13} /><span className="ws-chip-text">{name}</span><Icon.Down size={10} />
        </button>
      )}</Tip>
      {menu && (
        <Menu anchor={menu} align="left" onClose={() => setMenu(null)} width={300} label={SW.pickLabel} reflow={`${check ? 1 : 0}:${ws.platform}:${busyReason}`}>
          <div className="ai-setup">
            <Head label={SW.pickLabel} help={SW.pickHelp}>
              <button type="button" className="mode-refresh" onClick={() => runCheck(true)} disabled={checking} aria-busy={checking || undefined} aria-label={checking ? t('workspace.platformChecking') : t('workspace.platformRefresh')} title={t('workspace.platformRefresh')}>{checking ? <i className="spin sm" aria-hidden="true" /> : <Icon.Refresh size={14} />}</button>
            </Head>
            <AiRows ai={ws.platform} check={check} checking={checking} saving={saving} busyReason={busyReason} onPick={pick} onRecheck={() => runCheck(true)} onLoginError={(m) => onToast?.(m, null, 'error')} />
          </div>
        </Menu>
      )}
    </>
  );
}
