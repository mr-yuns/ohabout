// 채널 설정 화면(폰): Mac 채널 설정 창(app/src/dialogs/RoomDialogs.jsx RoomSettingsDialog)과 같은 칸·같은 권한·같은 요청(PATCH /api/rooms/:id).
//   이름 · 설명 · 공개 범위(만든 사람·관리자) · 종류(단계가 있는 협업/자유 논의) · 링크(단계가 있는 협업, 구성원) · 진행 단계 · 봇 지침(구성원)
//   · 질문 조사 때 최근 메시지 참고 · 새 구성원에게 이전 메시지 보이기(둘 다 만든 사람·관리자)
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
import { AutoTextarea, Busy, ConfirmSheet, ErrorState, Header, Icon, NavRow, Sheet, Skeleton, Switch, errorText, haptic, usePull } from './parts.jsx';
import RoomBotSection from './RoomBotSettings.jsx';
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
    <div className="preset-cards" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} className={`preset-card${value === o.value ? ' on' : ''}`}
          onClick={() => { if (o.value !== value) { haptic('select'); onChange(o.value); } }}>
          <b>{o.label}</b>
          <small>{o.desc}</small>
        </button>
      ))}
    </div>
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
                <button type="button" className="icon-btn small" disabled={disabled || last} aria-label={t('mobile.roomSettings.moveDown', { n: i + 1 })} onClick={() => move(i, 1)}><Icon.Down size={16} /></button>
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

// 받은 방(snap: GET /api/rooms/:id 의 room·canEditGuide·canEditContext)으로 칸을 채운 본문. 방이 바뀌면(room.changed) 고치지 않은 칸만 따라가요.
// pull: 당겨서 다시 읽기(바꾼 칸이 없을 때만 — 고친 글이 새 값에 밀리지 않게, U-095)
function SettingsForm({ c, snap, roomId, pull = null, onSaved }) {
  const { t } = useT();
  const room = snap.room;
  const space = (c.spaces || []).find((s) => s.id === room.spaceId) || null;
  const [title, setTitle, titleChanged] = useBaseField(room.title, sameText);
  const [description, setDescription, descriptionChanged] = useBaseField(room.description || '', sameText);
  const [kind, setKind, kindChanged] = useBaseField(room.kind);
  const [visibility, setVisibility, visibilityChanged] = useBaseField(room.visibility === 'public' ? 'public' : 'private');
  const [askPublic, setAskPublic] = useState(false);
  const [guideField, setGuideField] = useState(() => openField({ text: room.aiGuide, locked: room.aiGuideLocked }));
  const [linkField, setLinkField] = useState(() => openField({ text: room.link, locked: room.linkLocked }));
  useEffect(() => { setGuideField((f) => syncField(f, { text: room.aiGuide, locked: room.aiGuideLocked })); }, [room.aiGuide, room.aiGuideLocked]);
  useEffect(() => { setLinkField((f) => syncField(f, { text: room.link, locked: room.linkLocked })); }, [room.link, room.linkLocked]);
  const [stages, setStages, stagesChanged] = useBaseField(roomStages(room), sameStages);
  const [flow, setFlow, flowChanged] = useBaseField(!!room.flow);
  const stagesError = kind === 'feature' ? stagesProblem(stages) : '';
  const canGuide = !!snap.canEditGuide;
  const canContext = !!snap.canEditContext;
  const hasContext = 'questionContext' in room;
  const [questionContext, setQuestionContext, contextChanged] = useBaseField(!!room.questionContext);
  const hasHistory = 'historyVisible' in room;
  const [historyVisible, setHistoryVisible, historyChanged] = useBaseField(room.historyVisible !== false);
  const aiGuide = guideField.value;
  const guideChanged = canGuide && fieldChanged(guideField);
  const guideOver = guideChanged && aiGuide.trim().length > GUIDE_MAX;
  const linkKnown = room.link !== undefined;
  const link = linkField.value;
  const linkEditable = kind === 'feature' && linkKnown && canGuide && linkField.base !== null;
  const linkCheck = linkEditable ? cleanLinks(link, t) : { value: '', problem: '' };
  const linkChanged = linkEditable && fieldChanged(linkField, (v) => cleanLinks(v).value);
  const patch = {};
  if (titleChanged) patch.title = title.trim();
  if (descriptionChanged) patch.description = description.trim();
  if (kindChanged) patch.kind = kind;
  if (canContext && visibilityChanged && !room.dm) patch.visibility = visibility;
  if (kind === 'feature' && stagesChanged) patch.stages = stagesPayload(stages);
  if (kind === 'feature' && flowChanged) patch.flow = flow;
  if (guideChanged) patch.aiGuide = aiGuide.trim();
  if (linkChanged) patch.link = linkCheck.value;
  if (canContext && hasContext && contextChanged) patch.questionContext = questionContext;
  if (canContext && hasHistory && historyChanged) patch.historyVisible = historyVisible;
  const edited = Object.keys(patch).length > 0;
  const [error, setError] = useState('');
  const [leaveAsk, setLeaveAsk] = useState(false);
  // 저장을 막는 까닭(Mac 과 같은 조건): 빈 이름 · 단계 문제 · 지침 글자 수 초과 · 링크 문제. 빈 이름은 단추만 막고, 나머지는 칸 아래에 이미 보여요.
  const blocked = !title.trim() || !!stagesError || guideOver || !!linkCheck.problem;
  const submit = async () => {
    setError('');
    try {
      if (edited) await c.room.api('PATCH', `/api/rooms/${roomId}`, patch);
      haptic('ok');
      onSaved();
    } catch (e) { setError(errorText(e)); throw e; }
  };
  const save = () => (patch.visibility === 'public' && room.visibility !== 'public' ? (setAskPublic(true), undefined) : submit());
  // 뒤로 가기: 고친 칸이 있으면 한 번 물어요(Mac 창은 고친 동안 Esc 로 닫히지 않음)
  const back = () => (edited ? setLeaveAsk(true) : c.back());
  const guideLock = room.aiGuideLocked ? LOCKED_LONG[room.aiGuideLocked] || LOCKED_LONG.failed : '';
  return (
    <div className="screen">
      <Header title={t('room.dlg.settingsTitle')} onBack={back} />
      <div className="scroll list-scroll rs-body" {...(pull && !edited ? pull.bind : {})}>
        {pull ? pull.indicator : null}
        <label className="field">
          <span className="field-label">{t('room.dlg.channelName')}</span>
          <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{t('room.dlg.description')} <small>{t('ui.optional')}</small></span>
          <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          <span className="field-hint">{t('room.dlg.descHelp')}</span>
        </label>
        {!room.dm ? (
          <section className="field">
            <h2 className="field-label">{t('room.dlg.visibility')}</h2>
            {/* 공개 범위는 만든 사람과 관리자만 바꿔요(서버 canEditContext): 다른 구성원에게는 지금 값만 고를 수 있게 보이고 까닭을 적어요 */}
            <CardPick label={t('room.dlg.visibility')} value={visibility} onChange={setVisibility} options={[
              { value: 'private', label: t('room.dlg.visPrivate'), desc: t('room.dlg.visPrivateDesc') },
              { value: 'public', label: t('room.dlg.visPublic'), desc: t('room.dlg.visPublicDesc') },
            ].map((o) => (canContext || o.value === visibility ? o : { ...o, disabled: true }))} />
            {!canContext ? <span className="field-hint">{t('room.dlg.contextLocked')}</span> : null}
          </section>
        ) : null}
        <section className="field">
          <h2 className="field-label">{t('room.dlg.type')}</h2>
          <CardPick label={t('room.dlg.type')} value={kind} onChange={setKind} options={[
            { value: 'feature', label: t('room.dlg.typeFeature'), desc: t('room.dlg.typeFeatureDesc') },
            { value: 'discussion', label: t('room.dlg.typeDiscussion'), desc: t('room.dlg.typeDiscussionDesc') },
          ]} />
        </section>
        {kind === 'feature' && linkKnown ? (
          <label className="field">
            <span className="field-label">{t('room.dlg.link')} <small>{t('ui.optional')}</small></span>
            <AutoTextarea value={link} disabled={!linkEditable} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={t('chat.roomLink.placeholder')} onChange={(e) => setLinkField((f) => ({ ...f, value: e.target.value }))} />
            <span className={`field-hint${linkCheck.problem ? ' warn' : ''}`}>{linkCheck.problem || (!canGuide ? t('room.dlg.linkMembersOnly') : linkField.base === null ? t('room.dlg.linkWaiting') : room.linkLocked ? t('room.dlg.linkLocked') : t('chat.roomLink.hint'))}</span>
          </label>
        ) : null}
        {kind === 'feature' ? (
          <section className="field">
            <h2 className="field-label">{t('room.dlg.stages')}</h2>
            <StageRows value={stages} onChange={setStages} defaults={spaceStages(space)} current={room.stage} />
            {stagesError ? <span className="field-hint warn" role="alert">{stagesError}</span> : null}
            <div className="rs-switches"><Switch label={t('flow.panel.flow')} hint={flowHelp()} checked={flow} onChange={setFlow} /></div>
          </section>
        ) : null}
        <section className="field">
          <h2 className="field-label">{t('room.dlg.botGuide')} <small>{t('ui.optional')}</small></h2>
          {guideLock ? <span className="field-hint">{guideLock}</span> : null}
          <GuideField value={aiGuide} onChange={(value) => setGuideField((f) => ({ ...f, value }))} disabled={!canGuide || guideField.base === null} placeholder={guideExample(t)} />
          {!canGuide ? <span className="field-hint">{t('room.dlg.guideMembersOnly')}</span> : null}
        </section>
        {/* 채널 봇(Mac 채널 설정과 같은 자리: 봇 지침 바로 아래, RoomBotSettings.jsx). 칸마다 바로 저장해요. */}
        <RoomBotSection c={c} roomId={roomId} />
        {/* 에이전트 전송 동의는 내 계정의 설정이라(워크스페이스 모든 채널) 이 화면에 펼치지 않고 설정 화면으로 이어요(U-106) */}
        <section className="field">
          <h2 className="field-label">{t('composer.consent.heading')}</h2>
          <div className="rs-consent"><NavRow icon="Shield" tone="t5" title={t('mobile.roomSettings.consentWhere')} onClick={() => c.go('settings.aiPermissions')} /></div>
        </section>
        {hasContext || hasHistory ? (
          <div className="rs-switches">
            {hasContext ? (
              <Switch label={t('room.dlg.ctxTitle')} checked={questionContext} disabled={!canContext || (!room.questionContextAllowed && !questionContext)} onChange={setQuestionContext}
                hint={!room.questionContextAllowed ? t('room.dlg.ctxBlocked') : canContext ? t('room.dlg.ctxOn') : `${t('room.dlg.ctxOn')} ${t('room.dlg.contextLocked')}`} />
            ) : null}
            {hasHistory ? <Switch label={t('room.dlg.historyTitle')} checked={historyVisible} disabled={!canContext} onChange={setHistoryVisible} hint={canContext ? null : t('room.dlg.contextLocked')} /> : null}
          </div>
        ) : null}
      </div>
      <div className="dock-action">
        {error ? <p className="inline-error" role="alert">{error}</p> : <p className="dock-hint">{t('mobile.roomSettings.saveScope')}</p>}
        <Busy className="btn primary lg wide" disabled={!edited || blocked} onClick={save}>{t('common.save')}</Busy>
      </div>
      <ConfirmSheet open={askPublic} onClose={() => setAskPublic(false)} title={t('room.dlg.visPublicAsk')} danger={false}
        note={t('room.dlg.visPublicAskBody', { history: hasHistory ? historyVisible : room.historyVisible !== false })}
        confirm={t('room.dlg.visPublicConfirm')} onConfirm={async () => { setAskPublic(false); await submit(); }} onError={() => setAskPublic(false)} />
      <ConfirmSheet open={leaveAsk} onClose={() => setLeaveAsk(false)} title={t('mobile.parts.discardQ')} note={t('mobile.parts.discardSub')} confirm={t('common.close')} danger
        onConfirm={() => { setLeaveAsk(false); c.back(); }} />
    </div>
  );
}

/** 채널 설정 화면: 방을 한 번 읽고(구성원만), 방이 바뀌면 다시 읽어 고치지 않은 칸을 맞춰요. */
export default function RoomSettings({ c, roomId }) {
  const { t } = useT();
  const [snap, setSnap] = useState(null);
  const [problem, setProblem] = useState('');
  // quiet: 당겨서 다시 읽기(U-095) — 실패는 던져 당기기 실패 줄이 말해요(보이던 칸은 그대로)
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
  if (snap && !problem) return <SettingsForm c={c} snap={snap} roomId={roomId} pull={pull} onSaved={() => { void c.refreshAll(); c.back(); }} />;
  return (
    <div className="screen">
      <Header title={t('room.dlg.settingsTitle')} onBack={c.back} />
      <div className="scroll list-scroll rs-body" {...pull.bind}>
        {pull.indicator}
        {problem ? <ErrorState text={problem} onRetry={() => load()} hint={t('mobile.parts.pullHint')} /> : <Skeleton rows={6} />}
      </div>
    </div>
  );
}
