import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Confirm, FailRow, Field, Icon, Toggle } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { GUIDE_MAX } from '../lib/guideFile.js';
import { GuideEditor } from './Guide.jsx';
import { roomStages, spaceStages } from '../lib/stages.js';
import { useStageSaver } from '../lib/stageEdit.js';
import { StageWindow } from './StageEditor.jsx';
import RoomBotPage, { roomBotKeep } from './RoomBotSettings.jsx';
import { PresetSaveButton, PresetSaveForm, useMyPresets } from './Presets.jsx';
import { linkHint, LinkInput } from './RoomLink.jsx';
import { cleanLinks } from '../lib/roomLink.js';
import { baseChanged, baseField, fieldChanged, followField, keptText, openField, syncField } from '../lib/lockedField.js';
import { forgetPromptDraft, keepDraft, keptDraft } from '../lib/promptDraft.js';
import { guideExample, useSubmit, visibilityOptions } from '../dialogs/RoomDialogs.jsx';
import { roomActions } from '../lib/roomActions.js';
import { useRoomBot } from '../lib/useRoomBot.js';
import { changeVisibility, useVisibilityGoing } from '../lib/roomVisibility.js';
import { infoTitle } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// 방 설정의 보통 칸 하나: 연 때의 값이 기준(base)이고, 고치지 않은 칸은 여는 동안 다른 사람이 바꾼 지금 값(now)을 따라갑니다(lib/lockedField.js).
// kept: 칸을 닫기 전에 쓰던 값(있으면 그 글로 이어 씀). 돌려주는 값: [칸의 값, 바꾸기, 내가 기준에서 고쳤는지, 저장한 값을 새 기준으로]
function useBaseField(now, same = Object.is, kept = undefined) {
  const [field, setField] = useState(() => (kept === undefined ? baseField(now) : { value: kept, base: now }));
  useEffect(() => { setField((f) => followField(f, now, same)); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  return [field.value, (value) => setField((f) => ({ ...f, value })), baseChanged(field, same), (saved) => setField(baseField(saved))];
}
const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
// 쓰던 글을 두는 이름: 옆 칸을 닫거나 다른 채널로 옮겨도 묻지 않고 버리지 않게 앱이 켜 있는 동안 들고 있어요. 저장하거나 [닫기]로 버리면 지워요.
const editId = (snap) => `room-edit:${snap.me?.userId || 0}:${snap.room.id}`;
const guideId = (roomId) => `room-guide:${roomId}`;

// 채널 설정: 옆 칸 › 채널 정보 안의 화면. 첫 화면은 줄 다섯 개(오른쪽에 지금 값)이고, 누르면 그 구역만 열려요(폰 RoomSettings.jsx 와 같은 차례).
// 저장은 한 가지로: 스위치와 고르는 줄은 누르는 즉시, 글을 쓰는 화면은 맨 아래 [저장] 하나.
// 봇 지침은 채널 정보의 봇 지침 구역 한 곳에서 고치고(onGuide), 에이전트 전송 동의는 설정 한 곳에서 해요.
// startPage: 바로 열 화면(채널 정보의 진행 단계 › [설정]). linkDraft: 채널을 만들 때 쓴 링크를 올리지 못해 다시 올리는 경우(이름과 설명 화면이 바로 열려요)
// asked: 밖(⋯ 메뉴)에서 채널 설정을 열 때마다 바뀌는 값. 안쪽 화면을 보고 있었으면 첫 화면으로 돌아가요
export default function RoomSettingsPane({ snap, space, info = null, user = null, linkDraft, startPage = '', connected = true, asked, onBack, onGuide = null, onRoomAction = null, onToast = null }) {
  const { t } = useT();
  const room = snap.room;
  const [page, setPage] = useState(linkDraft ? 'name' : startPage);
  const direct = !!startPage && page === startPage; // 채널 정보의 [설정]에서 그 화면으로 바로 온 경우: 뒤로는 채널 정보로
  const [edited, setEdited] = useState(false); // 글을 고친 채로 나가려는지(글을 쓰는 화면이 알려 줘요: 이름과 설명 · 입장 인사)
  const [askLeave, setAskLeave] = useState(null);
  const bot = useRoomBot(room.id, !room.dm, { api: (...a) => window.room.api(...a), listen: (fn) => window.room.onEvent?.(fn) });
  const [on, setOn] = useState({}); // 누른 즉시 바뀌어 보이게(저장이 끝나면 방의 값을 따름)
  const [error, setError] = useState('');
  useEffect(() => { setOn({}); }, [room]);
  const value = (k, now) => (k in on ? on[k] : now);
  // 공개 범위는 끝난 뒤에 바뀌어 보여요(lib/roomVisibility.js). 그사이 이 칸을 닫았거나 다른 화면을 열어 까닭을 보일 곳이 없으면 알림 줄로 알려요
  const going = useVisibilityGoing(snap.me?.userId, room.id);
  const shown = useRef(true);
  shown.current = !page || page === 'visibility';
  useEffect(() => () => { shown.current = false; }, []);
  const putVisibility = async (visibility) => {
    setError('');
    try { if (await changeVisibility(snap.me?.userId, room.id, visibility, () => window.room.api('PATCH', `/api/rooms/${room.id}`, { visibility }))) setOn((s) => ({ ...s, visibility })); return true; }
    catch (e) { const why = e?.message || t('room.set.failed'); if (shown.current || !onToast) setError(why); else onToast(why, room.id, 'error'); return false; }
  };
  const put = async (patch) => {
    setError(''); setOn((s) => ({ ...s, ...patch }));
    try { await window.room.api('PATCH', `/api/rooms/${room.id}`, patch); return true; }
    catch (e) { setOn({}); setError(e?.message || t('room.set.failed')); return false; }
  };
  const go = (id) => { setError(''); setPage(id); };
  const leave = (fn) => (edited ? setAskLeave(() => fn) : fn());
  const drop = () => { if (edited) forgetPromptDraft(page === 'bot' ? roomBotKeep(room.id) : editId(snap)); setEdited(false); };
  const back = () => leave(page && !direct ? () => { drop(); go(''); } : onBack);
  const writing = { onEdited: setEdited, onLeave: () => setAskLeave(() => () => { drop(); go(''); }), onDone: () => { setEdited(false); go(''); } }; // 글을 쓰는 화면(맨 아래 [저장])
  const shownFor = useRef(asked);
  useEffect(() => { if (shownFor.current === asked) return; shownFor.current = asked; if (page) back(); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibility = value('visibility', room.visibility === 'public' ? 'public' : 'private');
  const kind = value('kind', room.kind);
  const context = value('questionContext', !!room.questionContext);
  const guide = !!(room.aiGuide || room.aiGuideLocked);
  const reads = [context && t('room.set.recent'), guide && t('room.dlg.botGuide')].filter(Boolean).join(' · ') || t('room.info.none');
  const rows = [
    { id: 'name', label: t('room.set.name'), value: room.title },
    !room.dm && { id: 'visibility', label: t('room.dlg.visibility'), value: t(visibility === 'public' ? 'room.dlg.visPublic' : 'room.dlg.visPrivate') },
    { id: 'stages', label: t('room.set.stagesTitle'), value: kind === 'feature' ? t('room.set.stagesN', { n: roomStages(room).length }) : t('room.set.noStages') },
    !room.dm && { id: 'bot', label: t('room.set.bot'), value: bot.state ? t(bot.state.bot.on ? 'room.set.on' : 'room.set.off') : '' },
    { id: 'reads', label: t('room.set.reads'), value: reads },
  ].filter(Boolean);
  const title = page ? rows.find((r) => r.id === page)?.label || '' : t('room.dlg.settingsTitle');
  const from = page && !direct ? t('room.dlg.settingsTitle') : infoTitle(room, t);
  // 맨 아래 줄: 채널 ⋯ 메뉴에 있는 보관·나가기(혼자면 삭제)를 여기에도(누르면 같은 확인 창)
  const exits = onRoomAction && info ? roomActions(info, user).filter((x) => ['archive', 'leave', 'deleteRoom'].includes(x.id)) : [];
  return (
    <div className="room-settings-pane">
      <div className="pane-sub-nav">
        <button type="button" className="pane-sub-back" aria-label={t('misc.pane.back', { title: from })} onClick={back}>
          <Icon.Left size={14} /><span>{from}</span>
        </button>
        <h3 className="pane-sub-title">{title}</h3>
      </div>
      {page === 'name' ? <NamePage snap={snap} linkDraft={linkDraft} {...writing} /> : page === 'bot' ? <RoomBotPage roomId={room.id} {...writing} /> : (
        <div className="panel-scroll room-settings-body">
          {!page && <ul className="rs-list">
            {rows.map((r) => (
              <li key={r.id}><button type="button" className="rs-row" onClick={() => go(r.id)}><b>{r.label}</b><span>{r.value}</span><Icon.Right size={14} /></button></li>
            ))}
          </ul>}
          {!page && exits.length > 0 && <ul className="rs-list rs-exits">
            {exits.map((x) => <li key={x.id}><button type="button" className={`rs-row${x.id === 'archive' ? '' : ' danger'}`} onClick={() => onRoomAction(x.id)}><b>{t(x.id === 'archive' ? 'room.set.archive' : x.label)}</b></button></li>)}
          </ul>}
          {page === 'visibility' && <VisibilityPage snap={snap} value={visibility} going={going} history={value('historyVisible', room.historyVisible !== false)} put={(patch) => (patch.visibility ? putVisibility(patch.visibility) : put(patch))} />}
          {page === 'stages' && <StagesPage snap={snap} space={space} connected={connected} kind={kind} flow={value('flow', !!room.flow)} put={put} onToast={onToast} />}
          {page === 'reads' && <ReadsPage snap={snap} context={context} put={put} guide={guide} onGuide={onGuide} />}
          {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        </div>
      )}
      {askLeave && <Confirm title={t('ui.discardAsk')} cancelLabel={t('ui.keepWriting')} confirmLabel={t('common.close')} danger onClose={() => setAskLeave(null)} onConfirm={() => { const fn = askLeave; setAskLeave(null); fn(); }} />}
    </div>
  );
}

// 고르는 줄(라디오): 누르는 즉시 저장. going: 저장하는 중인 값(그 줄의 동그라미 자리에서 돌고, 끝날 때까지 어느 줄도 받지 않아요)
function PickRows({ label, value, options, disabled, going = '', onPick: pick }) {
  const { t } = useT();
  const onPick = going ? () => {} : pick;
  return (
    <div className="rs-picks" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={disabled && value !== o.value} aria-busy={going === o.value || undefined} aria-disabled={!!going || undefined} className={`rs-pick${value === o.value ? ' on' : ''}`} onClick={() => value !== o.value && !disabled && onPick(o.value)}>
          {going === o.value ? <span className="spin md" aria-hidden="true" /> : <i aria-hidden="true" />}<span><b>{o.label}</b><small>{o.desc}</small></span>
        </button>
      ))}
      <span className="sr-only" role="status">{going ? t('room.dlg.saving') : ''}</span>
    </div>
  );
}

// 이름과 설명(진행 단계를 쓰면 링크도): 글을 쓰는 화면이라 맨 아래 [저장] 하나.
// 내가 고친 칸만 보내고, 고치지 않은 칸은 여는 동안 다른 사람이 바꾼 값을 따라가요(lib/lockedField.js).
export function NamePage({ snap, linkDraft, onEdited, onLeave, onDone }) {
  const { t } = useT();
  const room = snap.room;
  const keep = editId(snap);
  const [title, setTitle, titleChanged] = useBaseField(room.title, sameText, keptDraft(keep, 'title'));
  const [description, setDescription, descriptionChanged] = useBaseField(room.description || '', sameText, keptDraft(keep, 'description'));
  const [linkField, setLinkField] = useState(() => openField({ text: room.link, locked: room.linkLocked, draft: linkDraft || keptDraft(keep, 'link') }));
  useEffect(() => { setLinkField((f) => syncField(f, { text: room.link, locked: room.linkLocked })); }, [room.link, room.linkLocked]);
  const canGuide = !!snap.canEditGuide;
  const linkKnown = room.kind === 'feature' && room.link !== undefined;
  const linkEditable = linkKnown && canGuide && linkField.base !== null;
  const linkCheck = linkEditable ? cleanLinks(linkField.value, t) : { value: '', problem: '' };
  const patch = {};
  if (titleChanged) patch.title = title.trim();
  if (descriptionChanged) patch.description = description.trim();
  const linkChanged = linkEditable && fieldChanged(linkField, (v) => cleanLinks(v).value);
  if (linkChanged) patch.link = linkCheck.value;
  const edited = Object.keys(patch).length > 0;
  useEffect(() => { onEdited(edited); }, [edited]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { keepDraft(keep, 'title', titleChanged ? title : undefined); }, [keep, title, titleChanged]);
  useEffect(() => { keepDraft(keep, 'description', descriptionChanged ? description : undefined); }, [keep, description, descriptionChanged]);
  useEffect(() => { keepDraft(keep, 'link', keptText(linkField, linkChanged)); }, [keep, linkField.value, linkChanged]);
  const { busy, error, submit } = useSubmit(async () => {
    if (edited) await window.room.api('PATCH', `/api/rooms/${room.id}`, patch);
    for (const name of ['title', 'description', ...(linkField.base === null ? [] : ['link'])]) keepDraft(keep, name, undefined); // 열쇠를 기다리는 링크 초안은 남겨요
    onDone();
  });
  return (
    <>
      <div className="panel-scroll room-settings-body" onKeyDown={(e) => { if (e.key !== 'Escape' || e.nativeEvent.isComposing) return; e.stopPropagation(); if (edited) onLeave(); else onDone(); }}>
        <Field label={t('room.dlg.channelName')} htmlFor="rs-title"><input id="rs-title" className="input" autoFocus value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label={t('room.dlg.description')} htmlFor="rs-desc" optional help={t('room.dlg.descHelp')}><input id="rs-desc" className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} /></Field>
        {linkKnown && (
          <Field label={t('room.dlg.link')} htmlFor="rs-link" optional help={linkHint()} hint={!canGuide ? t('room.dlg.linkMembersOnly') : room.linkLocked === 'failed' ? t('chat.roomLink.locked') : undefined}>
            <LinkInput id="rs-link" value={linkField.value} onChange={(value) => setLinkField((f) => ({ ...f, value }))} disabled={!linkEditable} waiting={linkField.base === null} />
          </Field>
        )}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      </div>
      <div className="pane-sub-foot">
        <BusyButton className="btn primary" busy={busy} busyText={t('room.dlg.saving')} disabled={!edited || !title.trim() || !!linkCheck.problem} why={!title.trim() ? t('flow.create.nameRequired') : linkCheck.problem || t('common.need.change')} onClick={submit}>{t('common.save')}</BusyButton>
      </div>
    </>
  );
}

// 공개 범위와 이전 메시지 보이기: 만든 사람과 관리자만 바꿔요(서버 canEditContext). 비공개 → 공개는 누구나 들어오게 되니 한 번 물어요.
function VisibilityPage({ snap, value, going, history, put }) {
  const { t } = useT();
  const room = snap.room;
  const can = !!snap.canEditContext;
  const [ask, setAsk] = useState(false);
  return (
    <>
      <PickRows label={t('room.dlg.visibility')} value={value} disabled={!can} options={visibilityOptions(t)} going={going} onPick={(v) => (v === 'public' ? setAsk(true) : void put({ visibility: v }))} />
      {'historyVisible' in room && <div className="rs-switch"><b>{t('room.dlg.historyTitle')}</b><Toggle checked={history} disabled={!can} onChange={(v) => void put({ historyVisible: v })} label={t('room.dlg.historyTitle')} /></div>}
      {!can && <p className="hint">{t('room.dlg.contextLocked')}</p>}
      {ask && <Confirm title={`${t('room.dlg.visPublicAsk')}\n${t('room.dlg.visPublicAskBody', { history })}`} confirmLabel={t('room.dlg.visPublicConfirm')} danger={false}
        onClose={() => setAsk(false)} onConfirm={async () => { setAsk(false); await put({ visibility: 'public' }); }} />}
    </>
  );
}

// 진행 단계: 맨 위 스위치로 쓰거나 쓰지 않고, 켜면 단계 목록(창에서 고쳐요) → 할 일과 차례 알림 → 내 방식으로 저장. 폰(RoomSettings.jsx)과 같은 차례예요.
// 꺼도 할 일과 지금 단계는 그대로라 묻지 않아요. 다시 켜면 끄기 전 단계와 할 일과 차례 알림 값으로 돌아가요(서버).
function StagesPage({ snap, space, connected, kind, flow, put, onToast }) {
  const { t } = useT();
  const room = snap.room;
  // 고치는 대로 저장해요. 내가 방금 켜서 방의 값이 아직 오지 않았으면 켜는 것도 함께 보내요(다른 사람이 끈 것을 단계만 고치면서 다시 켜지 않게).
  const [saver, stages] = useStageSaver(room, (patch) => window.room.api('PATCH', `/api/rooms/${room.id}`, { ...(room.kind !== 'feature' && kind === 'feature' ? { kind } : {}), ...patch }), connected);
  const [mine, setMine, presetsLoad] = useMyPresets();
  const [saving, setSaving] = useState(false);
  const guideNow = room.aiGuideLocked ? '' : room.aiGuide || '';
  return (
    <>
      <div className="rs-switch"><b>{t('room.dlg.stages')}</b><Toggle checked={kind === 'feature'} onChange={(on) => void put({ kind: on ? 'feature' : 'discussion' })} label={t('room.dlg.stages')} /></div>
      {kind === 'feature' && <>
        <StageWindow saver={saver} state={stages} defaults={spaceStages(space)} current={room.stage} tasks={snap.tasks} onToast={onToast} />
        <div className="rs-switch"><b>{t('flow.panel.flowOn')}</b><Toggle checked={flow} onChange={(v) => void put({ flow: v })} label={t('flow.panel.flowOn')} /></div>
        <div className="preset-save-bar"><PresetSaveButton open={saving} onClick={() => setSaving((v) => !v)} /></div>
        {saving && <PresetSaveForm mine={mine} stages={stages.list} flow={flow} guide={guideNow} withGuideChoice onClose={() => setSaving(false)} onSaved={(p) => setMine([...(mine || []), p])} />}
        {saving && presetsLoad.failed && <FailRow beside onRetry={presetsLoad.retry} />}
      </>}
    </>
  );
}

// 봇이 참고하는 것: 질문을 조사할 때의 최근 메시지(스위치) · 봇 지침(채널 정보의 지침 구역으로)
function ReadsPage({ snap, context, put, guide, onGuide }) {
  const { t } = useT();
  const room = snap.room;
  const can = !!snap.canEditContext;
  return (
    <>
      {'questionContext' in room && <div className="rs-switch"><span><b>{t('room.set.recentTitle')}</b><small>{sentenceLines(t(room.questionContextAllowed ? 'room.set.recentHint' : 'room.dlg.ctxBlocked'))}</small></span>
        <Toggle checked={context} disabled={!can || (!room.questionContextAllowed && !context)} onChange={(v) => void put({ questionContext: v })} label={t('room.dlg.ctxTitle')} /></div>}
      {onGuide && <ul className="rs-list"><li><button type="button" className="rs-row" onClick={onGuide}><b>{t('room.dlg.botGuide')}</b><span>{guide ? t('room.set.has') : t('room.info.none')}</span><Icon.Right size={14} /></button></li></ul>}
      {!can && <p className="hint">{t('room.dlg.contextLocked')}</p>}
    </>
  );
}

// 봇 지침 고치기(옆 칸 › 채널 정보 › 봇 지침 구역 안, 한 곳): 지침 칸 + [취소][저장].
// 내가 고친 것만 보내요(열 때의 값과 견줌, lib/lockedField.js). draft: 채널을 만들 때 올리지 못한 지침을 다시 올리는 경우.
export function GuideEditForm({ room, draft = '', onDone }) {
  const { t } = useT();
  const keep = guideId(room.id);
  const [field, setField] = useState(() => openField({ text: room.aiGuide, locked: room.aiGuideLocked, draft: draft || keptDraft(keep, 'text') }));
  useEffect(() => { setField((f) => syncField(f, { text: room.aiGuide, locked: room.aiGuideLocked })); }, [room.aiGuide, room.aiGuideLocked]);
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false); // [취소]를 눌렀는데 고친 글이 있음
  const changed = fieldChanged(field);
  useEffect(() => { keepDraft(keep, 'text', keptText(field, changed)); }, [keep, field.value, changed]);
  // 열쇠를 기다리는 동안 닫으면 남겨 둔 초안을 버리지 않아요(아직 고칠 수도, 무엇이 달라졌는지 볼 수도 없음).
  const close = () => { if (field.base !== null) forgetPromptDraft(keep); onDone(); };
  const over = changed && field.value.trim().length > GUIDE_MAX;
  const { busy, error, submit } = useSubmit(async () => {
    if (changed) await window.room.api('PATCH', `/api/rooms/${room.id}`, { aiGuide: field.value.trim() });
    close();
  });
  return (
    <div className="guide-edit">
      <GuideEditor id="info-guide-edit" onLoadingChange={setLoading} value={field.value} onChange={(value) => setField((f) => ({ ...f, value }))} disabled={field.base === null} placeholder={guideExample(t, 'feature')} />
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="guide-edit-actions">
        <button type="button" className="btn text sm" disabled={busy} onClick={() => (changed ? setAsking(true) : close())}>{t('common.cancel')}</button>
        <BusyButton className="btn sm primary" busy={busy} busyText={t('room.dlg.saving')} disabled={!changed || loading || over} why={loading ? t('room.dlg.readingDoc') : changed ? '' : t('common.need.change')} onClick={submit}>{t('common.save')}</BusyButton>
      </div>
      {asking && <Confirm title={t('ui.discardAsk')} cancelLabel={t('ui.keepWriting')} confirmLabel={t('common.close')} danger onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); close(); }} />}
    </div>
  );
}
