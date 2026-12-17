import React, { useEffect, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Field, Icon, Seg, Toggle } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { GUIDE_MAX } from '../lib/guideFile.js';
import { GuideEditor } from './Guide.jsx';
import { roomStages, sameStages, spaceStages, stagesPayload, stagesProblem } from '../lib/stages.js';
import StageEditor from './StageEditor.jsx';
import { FlowSwitch } from './FlowSwitch.jsx';
import RoomBotSection from './RoomBotSettings.jsx';
import { PresetSaveButton, PresetSaveForm, useMyPresets } from './Presets.jsx';
import { linkHint, LinkInput } from './RoomLink.jsx';
import { cleanLinks } from '../lib/roomLink.js';
import { baseChanged, baseField, fieldChanged, followField, openField, syncField } from '../lib/lockedField.js';
import { guideExample, useSubmit, visibilityOptions } from '../dialogs/RoomDialogs.jsx';
import { infoTitle } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// 방 설정의 보통 칸 하나: 연 때의 값이 기준(base)이고, 고치지 않은 칸은 여는 동안 다른 사람이 바꾼 지금 값(now)을 따라갑니다(lib/lockedField.js).
// 돌려주는 값: [칸의 값, 바꾸기, 내가 기준에서 고쳤는지]
function useBaseField(now, same = Object.is) {
  const [field, setField] = useState(() => baseField(now));
  useEffect(() => { setField((f) => followField(f, now, same)); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  return [field.value, (value) => setField((f) => ({ ...f, value })), baseChanged(field, same)];
}
const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

// 채널 설정: 옆 칸 › 채널 정보 안의 한 화면(r3, P6). 예전에는 가운데 큰 창이었어요.
// 봇 지침은 채널 정보의 봇 지침 구역 한 곳에서 고치고(GuideEditForm), 에이전트 전송 동의는 설정 › 에이전트 전송 동의 한 곳에서 해요(P2).
// 머리의 ‹ 로 채널 정보에 돌아가요. 고친 칸이 있으면 돌아가기 전에 한 번 물어요(창의 Esc·바깥 누르기 확인과 같은 판정).
// linkDraft: 채널을 만들 때 쓴 링크를 올리지 못해 다시 올리는 경우(채널 안의 다시 올리기 안내)
export default function RoomSettingsPane({ snap, space, linkDraft, onBack }) {
  const { t } = useT();
  const room = snap.room;
  // 이름·설명·종류·단계·작업 흐름·질문 조사·이전 대화 보이기: 내가 고친 칸만 보내고, 고치지 않은 칸은 다른 사람이 바꾼 값을 따라갑니다.
  const [title, setTitle, titleChanged] = useBaseField(room.title, sameText);
  const [description, setDescription, descriptionChanged] = useBaseField(room.description || '', sameText);
  const [kind, setKind, kindChanged] = useBaseField(room.kind);
  // 공개 범위: 이름·설명처럼 채널 구성원이면 바꿔요. 비공개 → 공개는 저장 전에 한 번 묻습니다(누가 찾아 들어오고 무엇을 보게 되는지).
  const [visibility, setVisibility, visibilityChanged] = useBaseField(room.visibility === 'public' ? 'public' : 'private');
  const [askPublic, setAskPublic] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  // 링크 칸: 바뀌었는지는 칸을 채운 때의 값(base)과 견줍니다(lib/lockedField.js). 여는 동안 열쇠가 도착하거나 다른 사람이 바꿔도
  // 내가 고치지 않은 칸을 보내 지우거나 되돌리지 않게.
  const [linkField, setLinkField] = useState(() => openField({ text: room.link, locked: room.linkLocked, draft: linkDraft }));
  useEffect(() => { setLinkField((f) => syncField(f, { text: room.link, locked: room.linkLocked })); }, [room.link, room.linkLocked]);
  const [stages, setStages, stagesChanged] = useBaseField(roomStages(room), sameStages);
  const [flow, setFlow, flowChanged] = useBaseField(!!room.flow);
  const [mine, setMine, presetsLoad] = useMyPresets(); // "내 방식으로 저장"의 이름 겹침·개수 확인용
  const [saving, setSaving] = useState(false); // "내 방식으로 저장" 칸을 열었는지
  const stagesError = kind === 'feature' ? stagesProblem(stages) : '';
  const canGuide = !!snap.canEditGuide;
  // 질문 조사 때 방의 최근 대화 참고(방 단위, 기본 꺼짐). 이 값을 모르는 예전 서버면 항목을 숨깁니다.
  const hasContext = 'questionContext' in room;
  const canContext = !!snap.canEditContext; // AI 지침보다 좁게: 방을 만든 사람과 관리자만
  const [questionContext, setQuestionContext, contextChanged] = useBaseField(!!room.questionContext);
  // 새 구성원에게 이전 대화 보이기(방 단위, 기본 켬). 최근 대화 참고와 같은 사람이 바꿉니다. 이 값을 모르는 예전 서버면 항목을 숨깁니다.
  const hasHistory = 'historyVisible' in room;
  const [historyVisible, setHistoryVisible, historyChanged] = useBaseField(room.historyVisible !== false);
  // 이 방의 참고 링크: 기능 개발 방(이슈 처리로 만든 방 포함)에서 넣고 고칩니다. 링크를 모르는 예전 서버(room.link 없음)면 칸을 숨깁니다.
  const linkKnown = room.link !== undefined;
  const link = linkField.value;
  const setLink = (value) => setLinkField((f) => ({ ...f, value }));
  const linkEditable = kind === 'feature' && linkKnown && canGuide && linkField.base !== null; // 열쇠를 기다리는 중이면 막음('failed' 는 빈 칸에서 새로 넣기·지우기)
  const linkCheck = linkEditable ? cleanLinks(link, t) : { value: '', problem: '' };
  const linkChanged = linkEditable && fieldChanged(linkField, (v) => cleanLinks(v).value);
  // 내가 연 때의 값에서 바꾼 항목만 보냅니다(여는 동안 다른 사람이 바꾼 값을 되돌리지 않게).
  // 돌아가기 전 확인도 이 목록을 씁니다(보낼 것이 있으면 물음).
  const patch = {};
  if (titleChanged) patch.title = title.trim();
  if (descriptionChanged) patch.description = description.trim();
  if (kindChanged) patch.kind = kind;
  if (canContext && visibilityChanged && !room.dm) patch.visibility = visibility;
  if (kind === 'feature' && stagesChanged) patch.stages = stagesPayload(stages);
  if (kind === 'feature' && flowChanged) patch.flow = flow;
  if (linkChanged) patch.link = linkCheck.value;
  if (canContext && hasContext && contextChanged) patch.questionContext = questionContext;
  if (canContext && hasHistory && historyChanged) patch.historyVisible = historyVisible;
  const edited = Object.keys(patch).length > 0;
  const { busy, error, submit } = useSubmit(async () => {
    if (edited) await window.room.api('PATCH', `/api/rooms/${room.id}`, patch);
    onBack();
  });
  const save = () => (patch.visibility === 'public' && room.visibility !== 'public' ? setAskPublic(true) : submit());
  const back = () => (edited ? setAskLeave(true) : onBack());
  // 지금 지침(프리셋 저장 칸의 '지침도 함께 저장'): 고치는 곳은 채널 정보의 봇 지침 구역이에요.
  const guideNow = room.aiGuideLocked ? '' : room.aiGuide || '';
  return (
    <div className="room-settings-pane">
      <div className="pane-sub-nav">
        <button type="button" className="pane-sub-back" aria-label={t('misc.pane.back', { title: infoTitle(room, t) })} onClick={back}>
          <Icon.Left size={14} /><span>{infoTitle(room, t)}</span>
        </button>
        <h3 className="pane-sub-title">{t('room.dlg.settingsTitle')}</h3>
      </div>
      <div className="panel-scroll room-settings-body" onKeyDown={(e) => { if (e.key === 'Escape' && edited) { e.stopPropagation(); setAskLeave(true); } }}>
        <Field label={t('room.dlg.channelName')} htmlFor="rs-title"><input id="rs-title" className="input" autoFocus value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label={t('room.dlg.description')} htmlFor="rs-desc" optional help={t('room.dlg.descHelp')}><input id="rs-desc" className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} /></Field>
        {!room.dm && (
          <Field label={t('room.dlg.visibility')} hint={canContext ? undefined : t('room.dlg.contextLocked')}>
            {/* 공개 범위는 만든 사람과 관리자만 바꿔요(서버 canEditContext): 다른 구성원에게는 지금 값만 보이고 칸이 잠겨요 */}
            <Seg cols={2} aria-label={t('room.dlg.visibility')} value={visibility} onChange={setVisibility} options={visibilityOptions(t).map((o) => (canContext || o.value === visibility ? o : { ...o, disabled: true }))} />
          </Field>
        )}
        <Field label={t('room.dlg.type')}>
          <Seg cols={2} value={kind} onChange={setKind} options={[
            { value: 'feature', label: t('room.dlg.typeFeature'), desc: t('room.dlg.typeFeatureDesc') },
            { value: 'discussion', label: t('room.dlg.typeDiscussion'), desc: t('room.dlg.typeDiscussionDesc') },
          ]} />
        </Field>
        {kind === 'feature' && linkKnown && (
          <Field label={t('room.dlg.link')} htmlFor="rs-link" optional help={linkHint()} hint={!canGuide ? t('room.dlg.linkMembersOnly') : linkField.base === null ? t('room.dlg.linkWaiting') : room.linkLocked ? t('room.dlg.linkLocked') : undefined}>
            <LinkInput id="rs-link" value={link} onChange={setLink} disabled={!linkEditable} />
          </Field>
        )}
        {kind === 'feature' && (
          <Field label={t('room.dlg.stages')} aside={<FlowSwitch checked={flow} onChange={setFlow} />}>
            <StageEditor value={stages} onChange={setStages} defaults={spaceStages(space)} current={room.stage} />
            <div className="preset-save-bar"><PresetSaveButton open={saving} onClick={() => setSaving((v) => !v)} /></div>
            {saving && <PresetSaveForm mine={mine} stages={stages} flow={flow} guide={guideNow} withGuideChoice onClose={() => setSaving(false)} onSaved={(p) => setMine([...(mine || []), p])} />}
            {saving && presetsLoad.failed && <ErrorLine text={t('presets.card.loadFailed')} onRetry={presetsLoad.retry} />}
          </Field>
        )}
        {/* 채널 봇(채널마다 하나, components/RoomBotSettings.jsx). 칸마다 바로 저장해요. 다이렉트 메시지에는 없어요. */}
        {!room.dm && <RoomBotSection roomId={room.id} />}
        {hasContext && (
          <div className="set-row">
            <div>
              <b>{t('room.dlg.ctxTitle')}</b>
              <p>{sentenceLines(!room.questionContextAllowed
                ? t('room.dlg.ctxBlocked')
                : t('room.dlg.ctxOn'))}</p>
            </div>
            <span title={room.questionContextAllowed && !canContext ? t('room.dlg.contextLocked') : undefined}><Toggle checked={questionContext} disabled={!canContext || (!room.questionContextAllowed && !questionContext)} onChange={setQuestionContext} label={t('room.dlg.ctxTitle')} /></span>
          </div>
        )}
        {hasHistory && (
          <div className="set-row">
            <div className="set-title"><b>{t('room.dlg.historyTitle')}</b></div>
            <span title={!canContext ? t('room.dlg.contextLocked') : undefined}><Toggle checked={historyVisible} disabled={!canContext} onChange={setHistoryVisible} label={t('room.dlg.historyTitle')} /></span>
          </div>
        )}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      </div>
      <div className="pane-sub-foot">
        <BusyButton className="btn primary" busy={busy} busyText={t('room.dlg.saving')} disabled={!edited || !title.trim() || !!stagesError || !!linkCheck.problem} onClick={save}>{t('common.save')}</BusyButton>
      </div>
      {askPublic && (
        // 들어온 사람이 무엇을 보는지는 '새 구성원에게 이전 메시지 보이기'를 따라요(저장할 값 기준). 메시지는 구성원이 승인한 뒤 열려요.
        <Confirm title={`${t('room.dlg.visPublicAsk')}\n${t('room.dlg.visPublicAskBody', { history: hasHistory ? historyVisible : room.historyVisible !== false })}`}
          confirmLabel={t('room.dlg.visPublicConfirm')} danger={false} onClose={() => setAskPublic(false)} onConfirm={async () => { setAskPublic(false); await submit(); }} />
      )}
      {askLeave && <Confirm title={t('ui.discardAsk')} confirmLabel={t('common.close')} danger onClose={() => setAskLeave(false)} onConfirm={() => { setAskLeave(false); onBack(); }} />}
    </div>
  );
}

// 봇 지침 고치기(옆 칸 › 채널 정보 › 봇 지침 구역 안, 한 곳): 지침 칸 + [취소][저장].
// 내가 고친 것만 보내요(열 때의 값과 견줌, lib/lockedField.js). draft: 채널을 만들 때 올리지 못한 지침을 다시 올리는 경우.
export function GuideEditForm({ room, draft = '', onDone }) {
  const { t } = useT();
  const [field, setField] = useState(() => openField({ text: room.aiGuide, locked: room.aiGuideLocked, draft }));
  useEffect(() => { setField((f) => syncField(f, { text: room.aiGuide, locked: room.aiGuideLocked })); }, [room.aiGuide, room.aiGuideLocked]);
  const [loading, setLoading] = useState(false);
  const changed = fieldChanged(field);
  const over = changed && field.value.trim().length > GUIDE_MAX;
  const { busy, error, submit } = useSubmit(async () => {
    if (changed) await window.room.api('PATCH', `/api/rooms/${room.id}`, { aiGuide: field.value.trim() });
    onDone();
  });
  return (
    <div className="guide-edit">
      <GuideEditor id="info-guide-edit" onLoadingChange={setLoading} value={field.value} onChange={(value) => setField((f) => ({ ...f, value }))} disabled={field.base === null} placeholder={guideExample(t, 'feature')} />
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="guide-edit-actions">
        <button type="button" className="btn text sm" disabled={busy} onClick={onDone}>{t('common.cancel')}</button>
        <BusyButton className="btn sm primary" busy={busy} busyText={t('room.dlg.saving')} disabled={!changed || loading || over} onClick={submit}>{t('common.save')}</BusyButton>
      </div>
    </div>
  );
}
