// 채널 설정 화면(폰): Mac 채널 설정 창(app/src/dialogs/RoomDialogs.jsx RoomSettingsDialog)과 같은 칸·같은 권한·같은 요청(PATCH /api/rooms/:id).
// 첫 화면은 줄 목록이고 줄마다 작은 화면이 밀려 들어와요:
//   이름·설명(+ 링크: 단계가 있는 협업, 구성원) · 공개 범위(만든 사람·관리자) · 진행 단계(StageRows.jsx) · 봇 지침(구성원)
//   · 채널 도우미(RoomBotSettings.jsx) · 스위치 둘(질문 조사 때 최근 메시지 참고 · 새 구성원에게 이전 메시지 보이기, 만든 사람·관리자) · 에이전트 전송 동의
// 저장 규칙은 하나: 글을 쓰는 화면은 머리 오른쪽 [저장], 스위치와 진행 단계는 바로 저장.
// 내가 고친 칸만 보내고, 고치지 않은 칸은 화면을 연 동안 다른 사람이 바꾼 값을 따라가요(Mac 과 같은 lockedField 규칙).
// 들어오는 길: 채널 정보 시트의 [채널 설정], 채널 목록 줄을 길게 눌러 여는 시트의 [채널 설정].
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { baseChanged, baseField, fieldChanged, followField, openField, syncField } from '@app/lib/lockedField.js';
import { roomStages, spaceStages, stagesHold } from '@app/lib/stages.js';
import { useStageSaver } from '@app/lib/stageEdit.js';
import { cleanLinks } from '@app/lib/roomLink.js';
import { GUIDE_MAX } from '@app/lib/guideFile.js';
import { LOCKED_LONG } from '@app/lib/locked.js';
import { AutoTextarea, ConfirmSheet, ErrorState, FormScreen, Header, NavRow, PushedScreen, Section, Skeleton, SlideGroup, Spinner, Switch, errorText, haptic, usePull } from './parts.jsx';
import { GuideField } from './GuideField.jsx';
import RoomBotPage from './RoomBotSettings.jsx';
import { StageRows } from './StageRows.jsx';
import { useRoomBot } from '@app/lib/useRoomBot.js';
import { changeVisibility, useVisibilityGoing } from '@app/lib/roomVisibility.js';
import { roomActions } from '@app/lib/roomActions.js';
import { useRoomActions } from './RowActions.jsx';
import './roomSettings.css';

const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
// 방 설정의 보통 칸 하나(Mac useBaseField 와 같음): [칸의 값, 바꾸기, 내가 고쳤는지]
function useBaseField(now, same = Object.is) {
  const [field, setField] = useState(() => baseField(now));
  useEffect(() => { setField((f) => followField(f, now, same)); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  return [field.value, (value) => setField((f) => ({ ...f, value })), baseChanged(field, same)];
}
const guideExample = (t) => t('room.dlg.guideEx.feature');

/** 고를 수 있는 두 값(공개 범위): 라디오 두 줄(Mac 채널 설정과 같은 모양·같은 글). going: 저장하는 중인 값(그 줄의 동그라미 자리에서 돌고, 끝날 때까지 어느 줄도 받지 않아요) */
function PickRows({ label, value, onChange: change, options, disabled = false, going = '' }) {
  const { t } = useT();
  const onChange = going ? null : change;
  return (
    <SlideGroup className="pm-opts rs-picks" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={disabled && value !== o.value} aria-busy={going === o.value || undefined} aria-disabled={!!going || undefined} className={`pm-opt${value === o.value ? ' on' : ''}`}
          onClick={() => { if (!onChange) return; if (o.value !== value && !disabled) { haptic('select'); onChange(o.value); } }}>
          {going === o.value ? <span className="rs-going"><Spinner small /></span> : <span className="pm-tick" aria-hidden="true">{value === o.value ? <i /> : null}</span>}
          <span className="pm-opt-text"><b>{o.label}</b><span>{o.desc}</span></span>
        </button>
      ))}
      <span className="sr-only" role="status">{going ? t('room.dlg.saving') : ''}</span>
    </SlideGroup>
  );
}

// 작은 화면마다 그 화면의 칸만 담아요. 열 때마다 새로 채우고(닫으면 고친 것은 버려요), 방이 바뀌면(room.changed) 고치지 않은 칸만 따라가요.
// send: 고친 칸만 PATCH 로 보내고 그 화면을 닫아요. save: 닫지 않고 저장해요(진행 단계).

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
    <FormScreen open={open} title={t('room.set.name')} edited={Object.keys(patch).length > 0} blocked={!title.trim() || !!linkCheck.problem} onSave={() => send(patch)} onClose={onClose}>
      <div className="rs-body">
        <label className="field">
          <span className="field-label">{t('room.dlg.channelName')}</span>
          <input value={title} maxLength={80} aria-invalid={!title.trim() || undefined} onChange={(e) => setTitle(e.target.value)} />
          {!title.trim() ? <span className="field-hint warn" role="alert">{t('flow.create.nameRequired')}</span> : null}
        </label>
        <label className="field">
          <span className="field-label">{t('room.dlg.description')} <small>{t('ui.optional')}</small></span>
          <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          <span className="field-hint">{t('room.dlg.descHelp')}</span>
        </label>
        {linkShown ? (
          <label className="field">
            <span className="field-label">{t('room.dlg.link')} <small>{t('ui.optional')}</small></span>
            <AutoTextarea value={link} disabled={!linkEditable} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={t(linkShown && linkField.base === null ? 'common.loading' : 'chat.roomLink.placeholder')} onChange={(e) => setLinkField((f) => ({ ...f, value: e.target.value }))} />
            <span className={`field-hint${linkCheck.problem ? ' warn' : ''}`}>{linkCheck.problem || (!canGuide ? t('room.dlg.linkMembersOnly') : room.linkLocked === 'failed' ? t('chat.roomLink.locked') : t('chat.roomLink.hint'))}</span>
          </label>
        ) : null}
      </div>
    </FormScreen>
  );
}

/** 공개 범위: 만든 사람과 관리자만 바꿔요(서버 canEditContext). 다른 구성원에게는 지금 값만 보이고 까닭을 적어요. */
function VisibilityPage({ c, snap, roomId, open, onClose, live }) {
  const { t } = useT();
  const room = snap.room;
  const can = !!snap.canEditContext;
  const [askPublic, setAskPublic] = useState(false);
  const visibility = live.on.visibility;
  return (
    <FormScreen open={open} title={t('room.dlg.visibility')} readOnly edited={false} onClose={onClose}>
      <div className="rs-body">
        <PickRows label={t('room.dlg.visibility')} value={visibility} disabled={!can} onChange={(v) => (v === 'public' ? setAskPublic(true) : void live.put('visibility', v))} going={live.going} options={[
          { value: 'private', label: t('room.dlg.visPrivate'), desc: t('room.dlg.visPrivateDesc') },
          { value: 'public', label: t('room.dlg.visPublic'), desc: t('room.dlg.visPublicDesc') },
        ]} />
        {'historyVisible' in room ? <div className="rs-switches"><Switch label={t('room.dlg.historyTitle')} checked={live.on.historyVisible} disabled={!can} onChange={(v) => void live.put('historyVisible', v)} /></div> : null}
        {!can ? <span className="field-hint">{t('room.dlg.contextLocked')}</span> : null}
      </div>
      <ConfirmSheet open={askPublic} onClose={() => setAskPublic(false)} title={t('room.dlg.visPublicAsk')} danger={false}
        note={t('room.dlg.visPublicAskBody', { history: live.on.historyVisible })}
        confirm={t('room.dlg.visPublicConfirm')} onConfirm={async () => { setAskPublic(false); await live.put('visibility', 'public'); }}
        onError={(e) => { setAskPublic(false); c.toast(errorText(e), 'bad'); }} />
    </FormScreen>
  );
}

/**
 * 진행 단계: 맨 위 스위치로 쓰거나 쓰지 않고, 켜면 단계 목록(StageRows) → 할 일과 차례 알림. 모두 누르는 대로 저장돼요(Mac RoomSettingsPane StagesPage 와 같은 차례).
 * 꺼도 할 일과 지금 단계는 그대로라 묻지 않아요. 다시 켜면 끄기 전 단계와 할 일 제안으로 돌아가요(서버).
 */
function StagesPage({ c, snap, open, onClose, save, still }) {
  const { t } = useT();
  const room = snap.room;
  const space = (c.spaces || []).find((s) => s.id === room.spaceId) || null;
  const [on, setOn] = useState({}); // 누른 즉시 바뀌어 보이게(저장이 끝나면 방의 값을 따름)
  const [leaveAsk, setLeaveAsk] = useState(false);
  useEffect(() => { setOn({}); }, [room]);
  const put = async (patch) => {
    setOn((s) => ({ ...s, ...patch }));
    try { await save(patch); } catch (e) { setOn({}); haptic('bad'); c.toast(errorText(e), 'bad'); }
  };
  const feature = (on.kind ?? room.kind) === 'feature';
  // 내가 방금 켜서 방의 값이 아직 오지 않았으면 켜는 것도 함께 보내요(다른 사람이 끈 것을 단계만 고치면서 다시 켜지 않게)
  const [saver, stages] = useStageSaver(room, (patch) => c.room.api('PATCH', `/api/rooms/${room.id}`, { ...(room.kind !== 'feature' && feature ? { kind: 'feature' } : {}), ...patch }), !c.conn?.notice);
  // 저장하지 못한 채(연결, 비었거나 겹친 이름) 나갈 때만 물어요. 저장하는 중이면 마저 저장하고, 그것이 실패하면 알려요
  const held = () => stagesHold(saver.state.list, saver.base);
  const leave = () => {
    if (saver.dirty && (stages.error || held())) { setLeaveAsk(true); return; }
    if (saver.dirty) void saver.commit().then((ok) => { const why = ok ? '' : saver.state.error?.text || held(); if (why) c.toast(why, 'bad'); });
    onClose();
  };
  return (
    <PushedScreen open={open} title={t('room.set.stagesTitle')} onBack={leave} still={still}>
      <div className="rs-body rs-stages">
        <div className="rs-switches"><Switch label={t('room.dlg.stages')} checked={feature} onChange={(v) => void put({ kind: v ? 'feature' : 'discussion' })} /></div>
        {feature ? (
          <>
            <StageRows saver={saver} state={stages} defaults={spaceStages(space)} current={room.stage} tasks={snap.tasks} toast={c.toast} />
            <div className="rs-switches"><Switch label={t('flow.panel.flowOn')} checked={on.flow ?? !!room.flow} onChange={(v) => void put({ flow: v })} /></div>
          </>
        ) : null}
      </div>
      <ConfirmSheet open={leaveAsk} onClose={() => setLeaveAsk(false)} title={t('mobile.parts.discardQ')} cancel={t('mobile.parts.keepWriting')} confirm={t('common.close')} danger
        onConfirm={() => { setLeaveAsk(false); saver.drop(); onClose(); }} />
    </PushedScreen>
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
    <FormScreen className="rs-guide-page" open={open} title={t('room.dlg.botGuide')} readOnly={!canGuide} edited={changed} blocked={aiGuide.trim().length > GUIDE_MAX} onSave={() => send({ aiGuide: aiGuide.trim() })} onClose={onClose}>
      <div className="rs-body">
        {guideLock ? <span className="field-hint">{guideLock}</span> : null}
        <GuideField fill value={aiGuide} onChange={(value) => setGuideField((f) => ({ ...f, value }))} disabled={!canGuide || guideField.base === null} placeholder={guideExample(t)} />
        {!canGuide ? <span className="field-hint">{t('room.dlg.guideMembersOnly')}</span> : null}
      </div>
    </FormScreen>
  );
}

/** 누르는 즉시 저장하는 값(공개 범위·이전 메시지·최근 메시지): 그 값만 보내고, 실패하면 되돌리고 알려요. going: 바꾸는 중인 공개 범위 */
function useLive(c, room, roomId) {
  const now = { visibility: room.visibility === 'public' ? 'public' : 'private', questionContext: !!room.questionContext, historyVisible: room.historyVisible !== false };
  const [on, setOn] = useState(now);
  useEffect(() => { setOn(now); }, [now.visibility, now.questionContext, now.historyVisible]); // eslint-disable-line react-hooks/exhaustive-deps
  // 공개 범위는 끝난 뒤에 바뀌어 보여요(@app/lib/roomVisibility.js). 화면을 닫아도 이어지고, 실패는 알림으로 알려요
  const going = useVisibilityGoing(c.user?.id, roomId);
  const put = async (key, value) => {
    if (key === 'visibility') {
      try { if (await changeVisibility(c.user?.id, roomId, value, () => c.room.api('PATCH', `/api/rooms/${roomId}`, { visibility: value }))) setOn((s) => ({ ...s, visibility: value })); }
      catch (e) { haptic('bad'); c.toast(errorText(e), 'bad'); }
      return;
    }
    const was = on[key];
    setOn((s) => ({ ...s, [key]: value }));
    try { await c.room.api('PATCH', `/api/rooms/${roomId}`, { [key]: value }); }
    catch (e) { setOn((s) => ({ ...s, [key]: was })); haptic('bad'); c.toast(errorText(e), 'bad'); }
  };
  return { on, put, going };
}

/** 봇이 참고하는 것: 채널의 최근 메시지(스위치) · 봇 지침 */
function ReadsPage({ snap, open, onClose, live, onGuide }) {
  const { t } = useT();
  const room = snap.room;
  const can = !!snap.canEditContext;
  return (
    <FormScreen open={open} title={t('room.set.reads')} readOnly edited={false} onClose={onClose}>
      <div className="rs-body">
        {'questionContext' in room ? <div className="rs-switches"><Switch label={t('room.set.recentTitle')} hint={t(room.questionContextAllowed ? 'room.set.recentHint' : 'room.dlg.ctxBlocked')} checked={live.on.questionContext}
          disabled={!can || (!room.questionContextAllowed && !live.on.questionContext)} onChange={(v) => void live.put('questionContext', v)} /></div> : null}
        <div className="rs-switches"><NavRow title={t('room.dlg.botGuide')} value={t(room.aiGuide || room.aiGuideLocked ? 'room.set.has' : 'room.info.none')} onClick={onGuide} /></div>
        {!can ? <span className="field-hint">{t('room.dlg.contextLocked')}</span> : null}
      </div>
    </FormScreen>
  );
}

const PAGES = { name: NamePage, visibility: VisibilityPage, stages: StagesPage, reads: ReadsPage, guide: GuidePage };

// 채널 설정 첫 화면: 줄 목록 → 줄마다 작은 화면(Mac 채널 설정 창과 같은 칸·같은 권한·같은 요청)
// start: 바로 열 화면(진행 단계 화면의 [진행 단계 설정]). 그때 뒤로는 온 화면으로 바로 가요(Mac 의 startPage 와 같음)
function SettingsList({ c, snap, roomId, pull, onSaved, start = '' }) {
  const { t } = useT();
  const room = snap.room;
  const [page, setPage] = useState(start);
  const [opened, setOpened] = useState(0);
  const go = (p) => { setOpened((n) => n + 1); setPage(p); };
  const close = () => (start && page === start && !opened ? c.back() : setPage(''));
  const save = async (patch) => {
    if (Object.keys(patch).length) await c.room.api('PATCH', `/api/rooms/${roomId}`, patch);
    haptic('ok');
    onSaved();
  };
  const send = async (patch) => { await save(patch); close(); };
  const feature = room.kind === 'feature';
  const live = useLive(c, room, roomId);
  const bot = useRoomBot(roomId, true, { api: (...a) => c.room.api(...a), listen: (fn) => { c.room.on('event', fn); return () => c.room.off('event', fn); } });
  const row = c.rooms?.find?.((r) => r.id === roomId) || null;
  const actions = useRoomActions({ c });
  const exits = row ? roomActions(row, c.user, { platform: 'phone' }).filter((x) => ['archive', 'leave', 'deleteRoom'].includes(x.id)) : [];
  const reads = [live.on.questionContext && t('room.set.recent'), (room.aiGuide || room.aiGuideLocked) && t('room.dlg.botGuide')].filter(Boolean).join(' · ') || t('room.info.none');
  return (
    <div className="screen">
      <Header title={t('room.dlg.settingsTitle')} onBack={c.back} />
      <div className="scroll grouped rs-first" {...pull.bind}>
        {pull.indicator}
        {/* 줄 다섯 개, 오른쪽에 지금 값(Mac 채널 설정과 같은 차례·같은 말) */}
        <Section>
          <NavRow title={t('room.set.name')} value={room.title} onClick={() => go('name')} />
          <NavRow title={t('room.dlg.visibility')} value={t(live.on.visibility === 'public' ? 'room.dlg.visPublic' : 'room.dlg.visPrivate')} onClick={() => go('visibility')} />
          <NavRow title={t('room.set.stagesTitle')} value={feature ? t('room.set.stagesN', { n: roomStages(room).length }) : t('room.set.noStages')} onClick={() => go('stages')} />
          <NavRow title={t('room.set.bot')} value={bot.state ? t(bot.state.bot.on ? 'room.set.on' : 'room.set.off') : ''} onClick={() => go('bot')} />
          <NavRow title={t('room.set.reads')} value={reads} onClick={() => go('reads')} />
        </Section>
        {/* 에이전트 전송 동의는 내 계정의 설정이라(워크스페이스 모든 채널) 설정 화면으로 이어요(U-106) */}
        <Section>
          <NavRow title={t('composer.consent.heading')} onClick={() => c.go('settings.aiPermissions')} />
        </Section>
        {exits.length ? <Section className="room-exits">{exits.map((x) => <NavRow key={x.id} danger={x.id !== 'archive'} chevron={false} title={t(x.id === 'archive' ? 'room.set.archive' : x.label)} onClick={() => actions.run(row, x.id)} />)}</Section> : null}
      </div>
      {actions.elements}
      {Object.entries(PAGES).map(([id, Page]) => <Page key={`${id}:${opened}`} c={c} snap={snap} roomId={roomId} live={live} onGuide={() => setPage('guide')} open={page === id} onClose={id === 'guide' ? () => setPage('reads') : close} send={send} save={save} still={!opened} />)}
      <RoomBotPage key={`bot:${opened}`} c={c} roomId={roomId} open={page === 'bot'} onClose={close} />
    </div>
  );
}

/** 채널 설정 화면: 방을 한 번 읽고(구성원만), 방이 바뀌면 다시 읽어 고치지 않은 칸을 맞춰요. */
export default function RoomSettings({ c, roomId, start = '' }) {
  const { t } = useT();
  const [snap, setSnap] = useState(null);
  const [problem, setProblem] = useState('');
  // quiet: 당겨서 다시 읽기(U-095)·[다시 시도] — 읽는 동안 보이던 것을 그대로 두고 실패는 던져요
  const load = async (quiet = false) => {
    if (!quiet) setProblem('');
    try {
      const out = await c.room.api('GET', `/api/rooms/${roomId}?limit=1`);
      if (!out?.me || out.room?.dm) { setProblem(t('mobile.roomSettings.cannot')); return; }
      setProblem('');
      setSnap({ room: out.room, tasks: Array.isArray(out.tasks) ? out.tasks : [], canEditGuide: !!out.canEditGuide, canEditContext: !!out.canEditContext });
    } catch (e) { if (quiet) throw e; setProblem(e); }
  };
  const pull = usePull(() => load(true));
  useEffect(() => {
    void load();
    const changed = (msg) => {
      if (msg?.type !== 'event' || Number(msg.roomId) !== roomId) return;
      if (msg.event === 'room.changed') load(true).catch(() => {}); // 뒤에서 다시 읽다 실패해도 고치던 화면은 그대로(PA4-06). 첫 읽기 실패만 화면에서 알려요
      else if (msg.event === 'tasks.changed' && Array.isArray(msg.data)) setSnap((s) => (s ? { ...s, tasks: msg.data } : s)); // 할 일이 있는 단계는 삭제하지 못해요
    };
    c.room.on('event', changed);
    return () => c.room.off('event', changed);
  }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (snap && !problem) return <SettingsList c={c} snap={snap} roomId={roomId} start={start} pull={pull} onSaved={() => { void c.refreshAll(); load(true).catch(() => {}); }} />;
  return (
    <div className="screen">
      <Header title={t('room.dlg.settingsTitle')} onBack={c.back} />
      <div className="scroll grouped" {...pull.bind}>
        {pull.indicator}
        {problem ? <ErrorState error={problem} onRetry={() => load(true).catch(setProblem)} /> : <Skeleton rows={6} />}
      </div>
    </div>
  );
}
