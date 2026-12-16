// 채널 설정 화면(폰): Mac 채널 설정 창(app/src/dialogs/RoomDialogs.jsx RoomSettingsDialog)과 같은 칸·같은 권한·같은 요청(PATCH /api/rooms/:id).
// 첫 화면은 줄 목록이고 줄마다 작은 화면이 밀려 들어와요:
//   이름·설명(+ 링크: 단계가 있는 협업, 구성원) · 공개 범위(만든 사람·관리자) · 진행 단계(종류 · 단계 · 작업 흐름) · 봇 지침(구성원)
//   · 입장 인사·매크로(RoomBotSettings.jsx) · 스위치 둘(질문 조사 때 최근 메시지 참고 · 새 구성원에게 이전 메시지 보이기, 만든 사람·관리자) · 에이전트 전송 동의
// 저장 규칙은 하나: 고치는 화면은 머리 오른쪽 [저장], 스위치는 바로 저장.
// 내가 고친 칸만 보내고, 고치지 않은 칸은 화면을 연 동안 다른 사람이 바꾼 값을 따라가요(Mac 과 같은 lockedField 규칙).
// 들어오는 길: 채널 정보 시트의 [채널 설정], 채널 목록 줄을 길게 눌러 여는 시트의 [채널 설정].
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { baseChanged, baseField, fieldChanged, followField, openField, syncField } from '@app/lib/lockedField.js';
import { STAGES_MAX, STAGES_MIN, STAGE_LABEL_MAX, STAGE_ROLES_MAX, roleLabel, roomStages, sameStages, spaceStages, stageLabelOf, stageRoles, stagesPayload, stagesProblem } from '@app/lib/stages.js';
import { STAGE_ROLE_CHOICES, flowHelp, rolesText, sameRole, toggleRole } from '@app/lib/flow.js';
import { cleanLinks } from '@app/lib/roomLink.js';
import { GUIDE_MAX, readGuideFiles } from '@app/lib/guideFile.js';
import { LOCKED_LONG } from '@app/lib/locked.js';
import { AutoTextarea, ConfirmSheet, ErrorState, FormScreen, Header, Icon, NavRow, Section, Sheet, Skeleton, SlideGroup, Switch, errorText, haptic, usePull } from './parts.jsx';
import RoomBotPage from './RoomBotSettings.jsx';
import './roomSettings.css';

const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
// 방 설정의 보통 칸 하나(Mac useBaseField 와 같음): [칸의 값, 바꾸기, 내가 고쳤는지]
function useBaseField(now, same = Object.is) {
  const [field, setField] = useState(() => baseField(now));
  useEffect(() => { setField((f) => followField(f, now, same)); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  return [field.value, (value) => setField((f) => ({ ...f, value })), baseChanged(field, same)];
}
const guideExample = (t) => t('room.dlg.guideEx.feature');

/** 고를 수 있는 두 값(공개 범위·종류): 채널 만들기 화면과 같은 카드 두 장(Mac Seg 두 칸과 같은 글·설명) */
function CardPick({ label, value, onChange, options }) {
  return (
    <SlideGroup variant="ring" className="preset-cards" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} className={`preset-card${value === o.value ? ' on' : ''}`}
          onClick={() => { if (o.value !== value) { haptic('select'); onChange(o.value); } }}>
          <b>{o.label}</b>
          <small>{o.desc}</small>
        </button>
      ))}
    </SlideGroup>
  );
}

/**
 * 진행 단계 고치기(Mac StageEditor 의 폰 모양): 줄마다 번호 · 이름 · 담당 역할 · 위/아래 · 빼기, 아래에 [단계 추가] · [기본값으로].
 * 끌어서 옮기기 대신 위·아래 단추(손가락으로 정확히 누르기 쉬움). 담당 역할은 시트에서 켜고 끄며, 직접 적은 역할도 그대로 둬요.
 */
export function StageRows({ value, onChange, defaults, current, disabled = false }) {
  const { t } = useT();
  const [roleAt, setRoleAt] = useState(-1);
  const [custom, setCustom] = useState('');
  const set = (i, patch) => onChange(value.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    haptic('select');
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const remove = (i) => { haptic('tap'); onChange(value.filter((_, k) => k !== i)); };
  const add = () => { if (value.length < STAGES_MAX) { haptic('tap'); onChange([...value, { label: '' }]); } };
  // 기본값으로(Mac 과 같음): 이름이 같은 단계는 지금 단계의 번호를 이어받아 현재 단계가 유지돼요.
  const reset = () => {
    haptic('tap');
    onChange(defaults.map((d) => {
      const same = value.find((s) => String(s.label ?? '').trim() === d.label);
      return { ...(same?.id ? { id: same.id } : {}), label: d.label, ...(Array.isArray(d.roles) ? { roles: [...d.roles] } : {}) };
    }));
  };
  const stage = roleAt >= 0 ? value[roleAt] : null;
  const roles = stage ? stageRoles(stage) : [];
  const full = roles.length >= STAGE_ROLES_MAX;
  const customRoles = roles.filter((r) => !STAGE_ROLE_CHOICES.some((p) => sameRole(p, r)));
  const addCustom = () => {
    const text = custom.trim();
    if (!text || full || roles.some((r) => sameRole(r, text))) return;
    set(roleAt, { roles: [...roles, text] });
    setCustom('');
  };
  return (
    <div className="rs-stages">
      <ol className="rs-stage-rows">
        {value.map((s, i) => {
          const last = i === value.length - 1;
          const now = current && s.id === current;
          return (
            <li key={`${i}:${s.id || 'n'}`} className="rs-stage-row">
              <span className={`rs-stage-n${now ? ' now' : ''}`} aria-hidden="true">{i + 1}</span>
              <span className="rs-stage-main">
                <input value={stageLabelOf(s, t)} maxLength={STAGE_LABEL_MAX} disabled={disabled} placeholder={t('presets.editor.namePh')} aria-label={t('presets.editor.nameLabel', { n: i + 1 })}
                  onChange={(e) => set(i, { label: e.target.value })} />
                <button type="button" className="rs-stage-roles" disabled={disabled} aria-label={t('presets.editor.rolesBtnLabel', { n: i + 1, roles: rolesText(s, last) })}
                  onClick={() => { haptic('tap'); setCustom(''); setRoleAt(i); }}>
                  {now ? <em className="rs-stage-now">{t('presets.editor.now')}</em> : null}
                  <span>{rolesText(s, last)}</span><Icon.Down size={12} />
                </button>
              </span>
              <span className="rs-stage-tools">
                <button type="button" className="icon-btn small" disabled={disabled || i === 0} aria-label={t('mobile.roomSettings.moveUp', { n: i + 1 })} onClick={() => move(i, -1)}><Icon.Up size={16} /></button>
                <button type="button" className="icon-btn small" disabled={disabled || last} aria-label={t('mobile.roomSettings.moveDown', { n: i + 1 })} onClick={() => move(i, 1)}><Icon.Up size={16} className="rs-arrow-down" /></button>
                <button type="button" className="icon-btn small" disabled={disabled || value.length <= STAGES_MIN} aria-label={t('presets.editor.removeLabel', { n: i + 1 })} onClick={() => remove(i)}><Icon.Close size={16} /></button>
              </span>
            </li>
          );
        })}
      </ol>
      {!disabled ? (
        <div className="rs-stage-foot">
          {value.length < STAGES_MAX ? <button type="button" className="btn sm" onClick={add}><Icon.Plus size={14} />{t('presets.editor.add')}</button> : null}
          <button type="button" className="btn sm text" onClick={reset}>{t('presets.editor.reset')}</button>
        </div>
      ) : null}
      <Sheet open={!!stage} onClose={() => setRoleAt(-1)} title={stage ? `${roleAt + 1}. ${stageLabelOf(stage, t) || t('presets.editor.noName')}` : ''}>
        <p className="sheet-label">{t('presets.editor.rolesLabel', { max: STAGE_ROLES_MAX })}</p>
        {STAGE_ROLE_CHOICES.map((p) => {
          const on = roles.some((r) => sameRole(r, p));
          return (
            <button key={p} type="button" className="sheet-item" role="menuitemcheckbox" aria-checked={on} disabled={!on && full}
              onClick={() => { haptic('select'); set(roleAt, { roles: toggleRole(roles, p) }); }}>
              {on ? <Icon.Check size={20} /> : <span className="sheet-item-gap" aria-hidden="true" />}<span>{roleLabel(p, t)}</span>
            </button>
          );
        })}
        {customRoles.map((r) => (
          <button key={r} type="button" className="sheet-item" role="menuitemcheckbox" aria-checked="true" onClick={() => { haptic('select'); set(roleAt, { roles: toggleRole(roles, r) }); }}>
            <Icon.Check size={20} /><span>{r}</span>
          </button>
        ))}
        <div className="rs-role-add">
          <input value={custom} maxLength={20} disabled={full} placeholder={t('mobile.roomSettings.rolePh')} aria-label={t('presets.editor.customLabel')} enterKeyHint="done"
            onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); addCustom(); } }} />
          <button type="button" className="btn sm" disabled={!custom.trim() || full} onClick={addCustom}>{t('mobile.roomSettings.roleAdd')}</button>
        </div>
      </Sheet>
    </div>
  );
}

/** 봇 지침 칸(Mac GuideEditor 의 폰 모양): 직접 쓰기 · md·txt 파일 붙이기(쓴 글이 있으면 뒤에 붙임) · 글자 수 */
export function GuideField({ value, onChange, disabled = false, placeholder, label = 'room.dlg.botGuide' }) {
  const { t } = useT();
  const [note, setNote] = useState({ file: '', appended: false, error: '' });
  const input = useRef(null);
  const load = async (files) => {
    if (!files?.length) return;
    const r = await readGuideFiles(Array.from(files));
    if (r.error) { setNote({ file: '', appended: false, error: r.error }); return; }
    const before = value.trim();
    onChange(before ? `${value.replace(/\s+$/, '')}\n\n${r.text}` : r.text);
    setNote({ file: r.name, appended: !!before, error: '' });
  };
  const n = value.trim().length;
  return (
    <>
      <AutoTextarea className="rs-guide" value={value} disabled={disabled} placeholder={placeholder} aria-label={t(label)}
        onChange={(e) => { setNote({ file: '', appended: false, error: '' }); onChange(e.target.value); }} />
      {!disabled ? (
        <>
          <input ref={input} type="file" multiple accept=".md,.markdown,.txt,text/plain,text/markdown" hidden onChange={(e) => { void load(e.target.files); e.target.value = ''; }} />
          <div className="rs-guide-tools">
            <button type="button" className="btn sm" onClick={() => input.current?.click()}><Icon.Clip size={14} />{t('settings.guide.attach')}</button>
            <span className={`rs-guide-count${n > GUIDE_MAX ? ' over' : ''}`}>{t('settings.guide.count', { n, max: GUIDE_MAX })}</span>
          </div>
          {note.file ? <span className="field-hint">{note.appended ? t('settings.guide.appended', { file: note.file }) : t('settings.guide.imported', { file: note.file })}</span> : null}
          {note.error ? <span className="field-hint warn" role="alert">{note.error}</span> : null}
        </>
      ) : null}
    </>
  );
}

// 작은 화면마다 그 화면의 칸만 담아요. 열 때마다 새로 채우고(닫으면 고친 것은 버려요), 방이 바뀌면(room.changed) 고치지 않은 칸만 따라가요.
// send: 고친 칸만 PATCH 로 보내고 그 화면을 닫아요. 저장 규칙은 하나: 고치는 화면은 머리 오른쪽 [저장], 스위치는 바로 저장.

/** 이름·설명(단계가 있는 협업이면 링크도) */
function NamePage({ snap, open, onClose, send }) {
  const { t } = useT();
  const room = snap.room;
  const canGuide = !!snap.canEditGuide;
  const [title, setTitle, titleChanged] = useBaseField(room.title, sameText);
  const [description, setDescription, descriptionChanged] = useBaseField(room.description || '', sameText);
  const [linkField, setLinkField] = useState(() => openField({ text: room.link, locked: room.linkLocked }));
  useEffect(() => { setLinkField((f) => syncField(f, { text: room.link, locked: room.linkLocked })); }, [room.link, room.linkLocked]);
  const linkShown = room.kind === 'feature' && room.link !== undefined;
  const linkEditable = linkShown && canGuide && linkField.base !== null;
  const link = linkField.value;
  const linkCheck = linkEditable ? cleanLinks(link, t) : { value: '', problem: '' };
  const patch = {};
  if (titleChanged) patch.title = title.trim();
  if (descriptionChanged) patch.description = description.trim();
  if (linkEditable && fieldChanged(linkField, (v) => cleanLinks(v).value)) patch.link = linkCheck.value;
  return (
    <FormScreen open={open} title={t('mobile.roomSettings.nameTitle')} edited={Object.keys(patch).length > 0} blocked={!title.trim() || !!linkCheck.problem} onSave={() => send(patch)} onClose={onClose}>
      <div className="rs-body">
        <label className="field">
          <span className="field-label">{t('room.dlg.channelName')}</span>
          <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{t('room.dlg.description')} <small>{t('ui.optional')}</small></span>
          <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          <span className="field-hint">{t('room.dlg.descHelp')}</span>
        </label>
        {linkShown ? (
          <label className="field">
            <span className="field-label">{t('room.dlg.link')} <small>{t('ui.optional')}</small></span>
            <AutoTextarea value={link} disabled={!linkEditable} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={t('chat.roomLink.placeholder')} onChange={(e) => setLinkField((f) => ({ ...f, value: e.target.value }))} />
            <span className={`field-hint${linkCheck.problem ? ' warn' : ''}`}>{linkCheck.problem || (!canGuide ? t('room.dlg.linkMembersOnly') : linkField.base === null ? t('room.dlg.linkWaiting') : room.linkLocked ? t('room.dlg.linkLocked') : t('chat.roomLink.hint'))}</span>
          </label>
        ) : null}
      </div>
    </FormScreen>
  );
}

/** 공개 범위: 만든 사람과 관리자만 바꿔요(서버 canEditContext). 다른 구성원에게는 지금 값만 보이고 까닭을 적어요. */
function VisibilityPage({ c, snap, open, onClose, send }) {
  const { t } = useT();
  const room = snap.room;
  const canContext = !!snap.canEditContext;
  const [visibility, setVisibility, changed] = useBaseField(room.visibility === 'public' ? 'public' : 'private');
  const [askPublic, setAskPublic] = useState(false);
  const patch = canContext && changed ? { visibility } : {};
  const save = () => (visibility === 'public' && room.visibility !== 'public' ? (setAskPublic(true), undefined) : send(patch));
  return (
    <FormScreen open={open} title={t('room.dlg.visibility')} readOnly={!canContext} edited={!!patch.visibility} onSave={save} onClose={onClose}>
      <div className="rs-body">
        <CardPick label={t('room.dlg.visibility')} value={visibility} onChange={setVisibility} options={[
          { value: 'private', label: t('room.dlg.visPrivate'), desc: t('room.dlg.visPrivateDesc') },
          { value: 'public', label: t('room.dlg.visPublic'), desc: t('room.dlg.visPublicDesc') },
        ].map((o) => (canContext || o.value === visibility ? o : { ...o, disabled: true }))} />
        {!canContext ? <span className="field-hint">{t('room.dlg.contextLocked')}</span> : null}
      </div>
      <ConfirmSheet open={askPublic} onClose={() => setAskPublic(false)} title={t('room.dlg.visPublicAsk')} danger={false}
        note={t('room.dlg.visPublicAskBody', { history: room.historyVisible !== false })}
        confirm={t('room.dlg.visPublicConfirm')} onConfirm={async () => { setAskPublic(false); await send(patch); }}
        onError={(e) => { setAskPublic(false); c.toast(errorText(e), 'bad'); }} />
    </FormScreen>
  );
}

/** 종류와 진행 단계: 단계가 있는 협업이면 단계 목록과 작업 흐름 */
function StagesPage({ c, snap, open, onClose, send }) {
  const { t } = useT();
  const room = snap.room;
  const space = (c.spaces || []).find((s) => s.id === room.spaceId) || null;
  const [kind, setKind, kindChanged] = useBaseField(room.kind);
  const [stages, setStages, stagesChanged] = useBaseField(roomStages(room), sameStages);
  const [flow, setFlow, flowChanged] = useBaseField(!!room.flow);
  const feature = kind === 'feature';
  const stagesError = feature ? stagesProblem(stages) : '';
  const patch = {};
  if (kindChanged) patch.kind = kind;
  if (feature && stagesChanged) patch.stages = stagesPayload(stages);
  if (feature && flowChanged) patch.flow = flow;
  return (
    <FormScreen open={open} title={t('room.dlg.stages')} edited={Object.keys(patch).length > 0} blocked={!!stagesError} onSave={() => send(patch)} onClose={onClose}>
      <div className="rs-body">
        <section className="field">
          <h2 className="field-label">{t('room.dlg.type')}</h2>
          <CardPick label={t('room.dlg.type')} value={kind} onChange={setKind} options={[
            { value: 'feature', label: t('room.dlg.typeFeature'), desc: t('room.dlg.typeFeatureDesc') },
            { value: 'discussion', label: t('room.dlg.typeDiscussion'), desc: t('room.dlg.typeDiscussionDesc') },
          ]} />
        </section>
        {feature ? (
          <section className="field">
            <h2 className="field-label">{t('room.dlg.stages')}</h2>
            <StageRows value={stages} onChange={setStages} defaults={spaceStages(space)} current={room.stage} />
            {stagesError ? <span className="field-hint warn" role="alert">{stagesError}</span> : null}
            <div className="rs-switches"><Switch label={t('flow.panel.flow')} hint={flowHelp()} checked={flow} onChange={setFlow} /></div>
          </section>
        ) : null}
      </div>
    </FormScreen>
  );
}

/** 봇 지침: 구성원만 고쳐요(서버 canEditGuide) */
function GuidePage({ snap, open, onClose, send }) {
  const { t } = useT();
  const room = snap.room;
  const canGuide = !!snap.canEditGuide;
  const [guideField, setGuideField] = useState(() => openField({ text: room.aiGuide, locked: room.aiGuideLocked }));
  useEffect(() => { setGuideField((f) => syncField(f, { text: room.aiGuide, locked: room.aiGuideLocked })); }, [room.aiGuide, room.aiGuideLocked]);
  const aiGuide = guideField.value;
  const changed = canGuide && fieldChanged(guideField);
  const guideLock = room.aiGuideLocked ? LOCKED_LONG[room.aiGuideLocked] || LOCKED_LONG.failed : '';
  return (
    <FormScreen open={open} title={t('room.dlg.botGuide')} readOnly={!canGuide} edited={changed} blocked={aiGuide.trim().length > GUIDE_MAX} onSave={() => send({ aiGuide: aiGuide.trim() })} onClose={onClose}>
      <div className="rs-body">
        {guideLock ? <span className="field-hint">{guideLock}</span> : null}
        <GuideField value={aiGuide} onChange={(value) => setGuideField((f) => ({ ...f, value }))} disabled={!canGuide || guideField.base === null} placeholder={guideExample(t)} />
        {!canGuide ? <span className="field-hint">{t('room.dlg.guideMembersOnly')}</span> : null}
      </div>
    </FormScreen>
  );
}

/** 바로 저장되는 스위치 두 개(만든 사람·관리자): 누르면 그 값만 보내고, 실패하면 되돌리고 알려요. */
function LiveSwitches({ c, snap, roomId }) {
  const { t } = useT();
  const room = snap.room;
  const canContext = !!snap.canEditContext;
  const hasContext = 'questionContext' in room;
  const hasHistory = 'historyVisible' in room;
  const now = { questionContext: !!room.questionContext, historyVisible: room.historyVisible !== false };
  const [on, setOn] = useState(now);
  useEffect(() => { setOn(now); }, [now.questionContext, now.historyVisible]); // eslint-disable-line react-hooks/exhaustive-deps
  const flip = async (key, value) => {
    setOn((s) => ({ ...s, [key]: value }));
    try { await c.room.api('PATCH', `/api/rooms/${roomId}`, { [key]: value }); }
    catch (e) { setOn((s) => ({ ...s, [key]: !value })); haptic('bad'); c.toast(errorText(e), 'bad'); }
  };
  if (!hasContext && !hasHistory) return null;
  return (
    <Section footer={canContext ? null : t('room.dlg.contextLocked')}>
      {hasContext ? (
        <Switch label={t('room.dlg.ctxTitle')} checked={on.questionContext} disabled={!canContext || (!room.questionContextAllowed && !on.questionContext)} onChange={(v) => void flip('questionContext', v)}
          hint={room.questionContextAllowed ? t('room.dlg.ctxOn') : t('room.dlg.ctxBlocked')} />
      ) : null}
      {hasHistory ? <Switch label={t('room.dlg.historyTitle')} checked={on.historyVisible} disabled={!canContext} onChange={(v) => void flip('historyVisible', v)} /> : null}
    </Section>
  );
}

const PAGES = { name: NamePage, visibility: VisibilityPage, stages: StagesPage, guide: GuidePage };

// 채널 설정 첫 화면: 줄 목록 → 줄마다 작은 화면(Mac 채널 설정 창과 같은 칸·같은 권한·같은 요청)
function SettingsList({ c, snap, roomId, pull, onSaved }) {
  const { t } = useT();
  const room = snap.room;
  const [page, setPage] = useState('');
  const [opened, setOpened] = useState(0);
  const go = (p) => { setOpened((n) => n + 1); setPage(p); };
  const close = () => setPage('');
  const send = async (patch) => {
    if (Object.keys(patch).length) await c.room.api('PATCH', `/api/rooms/${roomId}`, patch);
    haptic('ok');
    close();
    onSaved();
  };
  const feature = room.kind === 'feature';
  return (
    <div className="screen">
      <Header title={t('room.dlg.settingsTitle')} onBack={c.back} />
      <div className="scroll grouped" {...pull.bind}>
        {pull.indicator}
        <Section>
          <NavRow icon="Edit" tone="accent" title={t('mobile.roomSettings.nameTitle')} sub={room.title} onClick={() => go('name')} />
          <NavRow icon={room.visibility === 'public' ? 'Globe' : 'Lock'} tone="t3" title={t('room.dlg.visibility')} value={t(room.visibility === 'public' ? 'room.dlg.visPublic' : 'room.dlg.visPrivate')} onClick={() => go('visibility')} />
          <NavRow icon="Layers" tone="t2" title={t('room.dlg.stages')} value={feature ? t('mobile.roomSettings.stagesCount', { n: roomStages(room).length }) : t('room.dlg.typeDiscussion')} onClick={() => go('stages')} />
        </Section>
        <Section>
          <NavRow icon="Sparkle" tone="t4" title={t('room.dlg.botGuide')} onClick={() => go('guide')} />
          <NavRow icon="Bot" tone="t4" title={t('room.bot.title')} onClick={() => go('bot')} />
        </Section>
        <LiveSwitches c={c} snap={snap} roomId={roomId} />
        {/* 에이전트 전송 동의는 내 계정의 설정이라(워크스페이스 모든 채널) 설정 화면으로 이어요(U-106) */}
        <Section>
          <NavRow icon="Shield" tone="t5" title={t('composer.consent.heading')} sub={t('mobile.roomSettings.consentWhere')} onClick={() => c.go('settings.aiPermissions')} />
        </Section>
      </div>
      {Object.entries(PAGES).map(([id, Page]) => <Page key={`${id}:${opened}`} c={c} snap={snap} open={page === id} onClose={close} send={send} />)}
      <RoomBotPage key={`bot:${opened}`} c={c} roomId={roomId} open={page === 'bot'} onClose={close} />
    </div>
  );
}

/** 채널 설정 화면: 방을 한 번 읽고(구성원만), 방이 바뀌면 다시 읽어 고치지 않은 칸을 맞춰요. */
export default function RoomSettings({ c, roomId }) {
  const { t } = useT();
  const [snap, setSnap] = useState(null);
  const [problem, setProblem] = useState('');
  // quiet: 당겨서 다시 읽기(U-095) — 실패는 던져 앱 맨 위 안내 띠가 말해요(보이던 칸은 그대로)
  const load = async (quiet = false) => {
    if (!quiet) setProblem('');
    try {
      const out = await c.room.api('GET', `/api/rooms/${roomId}?limit=1`);
      if (!out?.me || out.room?.dm) { setProblem(t('mobile.roomSettings.cannot')); return; }
      setProblem('');
      setSnap({ room: out.room, canEditGuide: !!out.canEditGuide, canEditContext: !!out.canEditContext });
    } catch (e) { if (quiet) throw e; setProblem(errorText(e)); }
  };
  const pull = usePull(() => load(true));
  useEffect(() => {
    void load();
    const changed = (msg) => { if (msg?.type === 'event' && Number(msg.roomId) === roomId && msg.event === 'room.changed') void load(); };
    c.room.on('event', changed);
    return () => c.room.off('event', changed);
  }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (snap && !problem) return <SettingsList c={c} snap={snap} roomId={roomId} pull={pull} onSaved={() => { void c.refreshAll(); load(true).catch(() => {}); }} />;
  return (
    <div className="screen">
      <Header title={t('room.dlg.settingsTitle')} onBack={c.back} />
      <div className="scroll grouped" {...pull.bind}>
        {pull.indicator}
        {problem ? <ErrorState text={problem} onRetry={() => load()} /> : <Skeleton rows={6} />}
      </div>
    </div>
  );
}
