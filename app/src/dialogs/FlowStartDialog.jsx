import React, { useEffect, useState } from 'react';
import { BusyButton, Icon, Modal } from '../ui.jsx';
import { AiRows, useFolderPick } from '../components/AiSetup.jsx';
import { AiMeter } from '../components/AiChat.jsx';
import { aiLabelOf, aiCheckLabel, josa } from '../lib/format.js';
import { pathParts } from '../lib/pathParts.js';
import { sentenceLines } from '../lib/lines.js';

// 작업 흐름 시작 창: 채널을 만들어도 AI는 스스로 일을 시작하지 않습니다(새 채널은 작업 흐름을 끈 채로 만듦).
// 여기서 이 채널의 내 AI(Claude·Codex), 모델·승인 방식, 참고 폴더를 확인하고 [시작]을 눌러야 작업 흐름이 켜집니다.
// 고르는 부품은 내 AI 선택 창(AiSetup.jsx)과 내 AI 입력칸 위의 모델·승인 방식 단추(AiChat.jsx 의 AiMeter)를 그대로 씁니다. 고르는 즉시 이 채널에 저장됩니다.
// 새 채널을 "작업 흐름"을 켠 채로 만들면 만든 직후 뜨고, 진행 줄의 [시작]·[켜기]로도 엽니다.

const FolderPath = ({ path }) => (
  <span className="folder-path mono" title={path}><span className="folder-dir">{pathParts(path).dir}</span><span className="folder-base">{pathParts(path).base}</span></span>
);

/**
 * @param {object} p
 * @param {object} p.snap 방 내용 @param {object|null} p.local 이 Mac 의 방 상태(room:local) @param {number} [p.usageWarnAt] 사용량 경고 구간
 * @param {(mine: { role: string, ai: string }) => Promise<void>} p.onMine 이 채널의 내 AI 저장(lib/roomAi.js 의 saveMine 과 방 다시 읽기)
 * @param {(local: object) => void} p.onLocal 폴더를 바꾼 뒤의 새 방 상태 @param {(state: object) => void} [p.onStarted] 켠 뒤의 내 흐름 상태
 */
export default function FlowStartDialog({ snap, local, usageWarnAt, onMine, onLocal, onStarted, onToast, onClose }) {
  const { room, me } = snap;
  const ai = me?.ai && me.ai !== 'none' ? me.ai : '';
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const folders = useFolderPick(room.id, onLocal);
  const runCheck = (refresh) => {
    setChecking(true);
    window.room.checkAi(refresh).then((c) => { setCheck(c); window.dispatchEvent(new CustomEvent('ohabout-ai-check', { detail: c })); }).catch(() => setCheck({})).finally(() => setChecking(false));
  };
  useEffect(() => { runCheck(false); }, []);
  useEffect(() => window.room.onAiChanged?.(() => runCheck(false)), []);

  const pickAi = async (next) => {
    if (next === ai || saving) return;
    setSaving(true);
    try { await onMine({ role: me?.role || '', ai: next }); } catch (e) { onToast(e.message, null, 'error'); } finally { setSaving(false); }
  };
  const folder = local?.folderState === 'missing' ? '' : local?.folder || '';
  const aiName = aiLabelOf(ai) || '';
  // 고른 AI를 이 Mac 에서 지금 쓸 수 있는지(설치·로그인). 확인 결과가 오기 전에는 시작하지 않습니다.
  const aiState = ai && check ? aiCheckLabel(check[ai] || { available: false }, aiLabelOf(ai)) : null;
  const aiDown = !!aiState && !aiState.ok && !aiState.pending;
  // 시작할 수 없는 까닭: AI를 고르지 않음, 고른 AI를 쓸 수 없음, Claude·Codex 인데 참고 폴더가 없음(폴더가 없으면 내 AI가 일하지 않음)
  const blockReason = !ai ? '봇 플랫폼을 선택해 주세요.'
    : !check ? '플랫폼 상태를 확인하고 있어요.'
    : aiDown ? '선택한 플랫폼을 지금 사용할 수 없어요. 다른 플랫폼을 선택해 주세요.'
    : !folder ? '참고 폴더를 선택해 주세요.' : '';
  const start = async () => {
    try {
      // 작업 흐름을 켜고(구성원 모두에게 안내 한 줄), 내 AI도 이 채널의 흐름에 참여하게 합니다(시작을 직접 눌렀으므로 묻지 않음).
      await window.room.api('PATCH', `/api/rooms/${room.id}`, { flow: true });
      const state = await window.room.flowSetAuto(room.id, true).catch(() => null);
      if (state) onStarted?.(state);
      onToast(`${aiName}${josa(aiName, '이', '가')} 이 채널의 작업을 시작해요.`);
      onClose();
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  };

  return (
    <Modal lockOutside title="작업 흐름 시작" desc="봇이 이 채널의 할 일을 먼저 제안해요. 할 일·결과·단계 넘기기는 내가 승인해야 진행돼요." onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" onClick={onClose}>나중에</button>
        <BusyButton className="btn primary" busyText="시작하는 중" disabled={!!blockReason || saving} title={blockReason || undefined} onClick={start}>시작</BusyButton>
      </>
    )}>
      <div className="flow-start">
        <div className="field" role="group" aria-label="봇 플랫폼">
          <div className="field-head mode-head">
            <label>봇 플랫폼</label>
            <button type="button" className="mode-refresh" onClick={() => runCheck(true)} disabled={checking} aria-busy={checking || undefined} aria-label={checking ? '플랫폼 상태를 확인하는 중' : '플랫폼 상태 새로고침'} title="플랫폼 상태 새로고침">{checking ? <i className="spin sm" aria-hidden="true" /> : <Icon.Refresh size={14} />}</button>
          </div>
          <div className="flow-start-ai">
            <AiRows ai={ai || 'none'} check={check} checking={checking} saving={saving} onPick={pickAi} onRecheck={() => runCheck(true)} onLoginError={(m) => onToast(m, null, 'error')} />
          </div>
          {!ai && <span className="hint">이 채널에서 봇이 사용할 플랫폼을 선택해 주세요.</span>}
          {aiDown && <span className="hint warn">{sentenceLines(aiState.help || '선택한 플랫폼을 지금 사용할 수 없어요. 다른 플랫폼을 선택해 주세요.')}</span>}
        </div>
        {ai && (
          <div className="field" role="group" aria-label="모델과 승인 방식">
            <label>모델과 승인 방식</label>
            <div className="flow-start-meter">
              <AiMeter key={`${room.id}:${ai}`} ai={ai} busy={false} warnAt={usageWarnAt} scope={{ roomId: room.id }} onToast={onToast} />
            </div>
          </div>
        )}
        {ai && (
          <div className="field" role="group" aria-label="참고 폴더">
            <label>참고 폴더</label>
            <div className="folder-pick">
              <Icon.Folder size={16} />
              {folder ? <FolderPath path={folder} /> : <span className="folder-path unset">아직 선택하지 않았어요</span>}
              <button type="button" className="btn sm" disabled={folders.busy} onClick={folders.pick}>{folder ? '바꾸기' : '선택'}</button>
            </div>
            {local?.folderState === 'missing' && <span className="hint warn">{sentenceLines(`전에 선택한 참고 폴더(${local.folder})를 찾을 수 없어요. 다시 선택해 주세요.`)}</span>}
            {!folder && local?.folderState !== 'missing' && <span className="hint">폴더를 선택해야 작업 공간에서 일해요.</span>}
            {folders.error && <span className="hint warn" role="alert">{sentenceLines(folders.error)}</span>}
          </div>
        )}
      </div>
    </Modal>
  );
}
