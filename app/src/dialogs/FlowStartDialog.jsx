import React, { useEffect, useState } from 'react';
import { BusyButton, Icon, Modal } from '../ui.jsx';
import { useFolderPick } from '../components/FolderPick.jsx';
import { AiMeter } from '../components/AiChat.jsx';
import AgentIcon from '../components/AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf, aiCheckLabel } from '../lib/format.js';
import { agentAiOf, flowStartBlock } from '../lib/agentSettings.js';
import { flowBasis } from '../lib/stages.js';
import { pathParts } from '../lib/pathParts.js';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';

// 작업 흐름 시작 창: 채널을 만들어도 AI는 스스로 일을 시작하지 않습니다(새 채널은 작업 흐름을 끈 채로 만듦).
// 흐름의 일은 작업 공간 에이전트가 해요(채널 봇은 채팅만). 여기서 일할 작업 공간 플랫폼, 모델·승인 방식, 작업 폴더를 확인하고 [시작]을 눌러야 작업 흐름이 켜집니다.
// 작업 공간 플랫폼은 이 창에서 고르지 않아요: 작업 공간이 생기기 전에는 방마다 둘 곳이 없어(R2·R3) 설정의 기본 플랫폼을, 작업 공간이 있으면 작업 공간 머리줄의 플랫폼 칩을 따라요.
// 그래서 그 값을 읽기만 하고 [설정 열기]·[작업 공간 열기]로 고치는 곳에 데려가요. 봇 플랫폼은 이 창에서 바꾸지 않아요.
// 모델·승인 방식은 에이전트의 방별 칸(AiMeter scope { roomId }, R5), 폴더는 작업 폴더(useFolderPick, R1)예요.
// 새 채널을 "작업 흐름"을 켠 채로 만들면 만든 직후 뜨고, 진행 줄의 [시작]·[켜기]로도 엽니다.

// 위 '플랫폼' 줄이 아이콘·이름을 보여 주므로 모델·승인 방식 칩은 이름 없이 마크 · 모델 · 강도(화면 읽기에는 이름까지 읽어요).
const CHIP_NO_NAME = { hideName: true };

const FolderPath = ({ path }) => (
  <span className="folder-path mono" title={path}><span className="folder-dir">{pathParts(path).dir}</span><span className="folder-base">{pathParts(path).base}</span></span>
);

/**
 * @param {object} p
 * @param {object} p.snap 방 내용 @param {object|null} p.local 이 Mac 의 방 상태(room:local, agentAi·ws* 칸) @param {number} [p.usageWarnAt] 사용량 경고 구간
 * @param {() => void} p.onOpenSettings 설정 › 에이전트 연결(기본 플랫폼) 열기 @param {() => void} p.onOpenWorkspace 작업 공간 패널 열기(작업 공간 플랫폼 칩)
 * @param {(local: object) => void} p.onLocal 폴더를 바꾼 뒤의 새 방 상태 @param {(state: object) => void} [p.onStarted] 켠 뒤의 내 흐름 상태
 */
export default function FlowStartDialog({ snap, local, usageWarnAt, onOpenSettings, onOpenWorkspace, onOpenGuide, onLocal, onStarted, onToast, onClose }) {
  const { t } = useT();
  const { room, me } = snap;
  // 일할 작업 공간 에이전트의 플랫폼(R2: 작업 공간 → 기본 플랫폼 → 봇, 없으면 null)
  const ai = agentAiOf(local, me) || '';
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [hasWs, setHasWs] = useState(false);
  const folders = useFolderPick(room.id, onLocal);
  const runCheck = (refresh) => {
    setChecking(true);
    window.room.checkAi(refresh).then((c) => { setCheck(c); window.dispatchEvent(new CustomEvent('ohabout-ai-check', { detail: c })); }).catch(() => setCheck({})).finally(() => setChecking(false));
  };
  useEffect(() => { runCheck(false); }, []);
  useEffect(() => window.room.onAiChanged?.(() => runCheck(false)), []);
  // 작업 공간이 이미 있으면 플랫폼은 작업 공간 머리줄에서, 없으면 설정의 기본 플랫폼에서 바꿔요.
  useEffect(() => {
    let live = true;
    Promise.resolve(window.room.wsInfo?.(room.id)).then((w) => { if (live) setHasWs(!!w?.has); }).catch(() => {});
    return () => { live = false; };
  }, [room.id, ai]);

  const folder = local?.folderState === 'missing' ? '' : local?.folder || '';
  const aiName = aiLabelOf(ai) || '';
  // 에이전트 플랫폼을 이 Mac 에서 지금 쓸 수 있는지(설치·로그인). 확인 결과가 오기 전에는 시작하지 않습니다.
  const aiState = ai && check ? aiCheckLabel(check[ai] || { available: false }, aiName) : null;
  const aiDown = !!aiState && !aiState.ok && !aiState.pending;
  // 시작할 수 없는 까닭: 에이전트 플랫폼이 없음, 그 플랫폼을 쓸 수 없음, 작업 폴더가 없음, 에이전트가 준비되지 않음(봇과 상관없음)
  const hasBasis = flowBasis(room);
  const blockReason = !hasWs ? t('flow.startDialog.workspaceFirst') : !hasBasis ? t('flow.startDialog.materialsFirst') : flowStartBlock({ ai, check, local, folder });
  const fix = hasWs ? { label: t('flow.startDialog.openWorkspace'), hint: t('flow.startDialog.platformWsHint'), run: onOpenWorkspace } : { label: t('flow.startDialog.openSettings'), hint: t('flow.startDialog.platformHint'), run: onOpenSettings };
  const start = async () => {
    if (blockReason) return;
    try {
      // 작업 흐름을 켜고(구성원 모두에게 안내 한 줄), 내 작업 공간도 이 채널의 흐름에 참여하게 합니다(시작을 직접 눌렀으므로 묻지 않음).
      await window.room.api('PATCH', `/api/rooms/${room.id}`, { flow: true });
      const state = await window.room.flowSetAuto(room.id, true);
      if (state) onStarted?.(state);
      onToast(t('flow.startDialog.enabled'));
      onClose();
    } catch (e) {
      onToast(e.message, null, 'error');
    }
  };

  return (
    <Modal lockOutside title={t('flow.startDialog.title')} desc={t('flow.startDialog.desc')} onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" onClick={onClose}>{t('flow.startDialog.later')}</button>
        <BusyButton className="btn primary" busyText={t('flow.startDialog.starting')} disabled={!!blockReason} title={blockReason || undefined} onClick={start}>{t('flow.startDialog.start')}</BusyButton>
      </>
    )}>
      <div className="flow-start">
        {!hasWs && <button type="button" className="btn" onClick={onOpenWorkspace}>{t('room.info.viewWorkArea')}</button>}
        {!hasBasis && onOpenGuide && <button type="button" className="btn" onClick={onOpenGuide}>{t('room.dlg.goalAndMaterials')}</button>}
        {blockReason && <p className="hint" role="status">{blockReason}</p>}
        <div className="field" role="group" aria-label={t('flow.startDialog.platform')}>
          <div className="field-head mode-head">
            <label>{t('flow.startDialog.platform')}</label>
            <button type="button" className="mode-refresh" onClick={() => runCheck(true)} disabled={checking} aria-busy={checking || undefined} aria-label={checking ? t('flow.startDialog.checkingNow') : t('flow.startDialog.refresh')} title={t('flow.startDialog.refresh')}>{checking ? <i className="spin sm" aria-hidden="true" /> : <Icon.Refresh size={14} />}</button>
          </div>
          <div className="flow-start-ai flow-start-agent">
            {ai ? (
              <span className="flow-start-agent-row"><AgentIcon icon={agentIconOf(ai)} label={aiName} size={15} /><b>{aiName}</b>{aiState && <span className="hint">{aiState.text}</span>}</span>
            ) : <span className="folder-path unset">{t('flow.startDialog.platformUnset')}</span>}
            {fix.run && <button type="button" className="btn sm" onClick={fix.run}>{fix.label}</button>}
          </div>
          <span className="hint">{fix.hint}</span>
          {aiDown && <span className="hint warn">{sentenceLines(aiState.help || t('flow.startDialog.down'))}</span>}
        </div>
        {ai && (
          <div className="field" role="group" aria-label={t('flow.startDialog.modelMode')}>
            <label>{t('flow.startDialog.modelMode')}</label>
            <div className="flow-start-meter ai-meter">
              <AiMeter key={`${room.id}:${ai}`} ai={ai} busy={false} warnAt={usageWarnAt} scope={{ roomId: room.id }} platform={CHIP_NO_NAME} limitsLine onToast={onToast} />
            </div>
          </div>
        )}
        {ai && (
          <div className="field" role="group" aria-label={t('flow.startDialog.folder')}>
            <label>{t('flow.startDialog.folder')}</label>
            <div className="folder-pick">
              <Icon.Folder size={16} />
              {folder ? <FolderPath path={folder} /> : <span className="folder-path unset">{t('flow.startDialog.folderUnset')}</span>}
              <button type="button" className="btn sm" disabled={folders.busy} onClick={folders.pick}>{folder ? t('flow.startDialog.change') : t('flow.startDialog.choose')}</button>
            </div>
            {local?.folderState === 'missing' && <span className="hint warn">{sentenceLines(t('flow.startDialog.folderMissing', { folder: local.folder }))}</span>}
            {!folder && local?.folderState !== 'missing' && <span className="hint">{t('flow.startDialog.folderNeeded')}</span>}
            {folders.error && <span className="hint warn" role="alert">{sentenceLines(folders.error)}</span>}
          </div>
        )}
      </div>
    </Modal>
  );
}
