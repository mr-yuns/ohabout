// 채널 방향 카드(채널 흐름 패널 맨 위): 단계마다 만들 것·정할 사람·끝 기준과 사람마다의 동의를 보여 줍니다.
// 값: 방(room.direction·directionRev·directionBy), 동의 기록(answers), 흐름 상태의 flow.direction({draft, locked, solo}).
// 동의는 저장된 답으로만 셉니다(electron/direction.mjs). 답하지 않은 사람에게는 ✓ 를 그리지 않습니다.
// 보내는 길: window.room.flowDirection(roomId, action, payload) 하나(action: 'answer' | 'post' | 'propose' | 'revise').
import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Chip, Icon, LoadingText } from '../ui.jsx';
import { EvidenceChips } from './FlowBrief.jsx';
import { quoteEvidence } from '../lib/flowBrief.js';
import { useT } from '../lib/i18n.jsx';
import { roleLabel, stageLabelOf } from '../lib/stages.js';
import { flowErrorText } from '../lib/flow.js';
import { forgetKept, useKept } from '../lib/flowDrafts.js';
import { directionStatus } from '../../electron/direction.mjs';

/** 방향 카드의 [이 줄 고치기]를 다른 카드(요약 확인의 다른 점)가 열 때 쓰는 창 이벤트 이름. detail: {roomId, stageId} */
export const DIRECTION_REVISE_EVENT = 'room:direction-revise';

const STATUS_TONE = { agreed: 'ok', solo: 'ok', proposed: '', split: 'danger', unknown: '' };
const ROW_TONE = { agreed: 'ok', proposed: '', split: 'danger', vacant: 'danger' };

/** 줄의 정할 사람 글: 사람(이름)·역할(보는 사람 언어)·빈 자리. solo(혼자인 채널)면 빈 자리 대신 그 한 사람(나)이에요. */
export function deciderText(decider, members, t, solo = false) {
  const alone = (members || []).filter((m) => m && !m.disabled);
  const vacant = solo && alone.length === 1 && alone[0].name ? alone[0].name : t('flow.direction.emptySeat');
  if (Number.isSafeInteger(decider?.userId)) return (members || []).find((m) => m.userId === decider.userId)?.name || vacant;
  return decider?.role ? roleLabel(decider.role, t) : vacant;
}

const sourcesOf = (flow) => flow?.brief?.sources || [];
// 한 줄(읽기용): 단계 · 만들 것 · 정할 사람 · 끝 기준 · 근거 칩. 표시(칩)는 줄마다 지금 상태 하나만 두고(state), 어디서 온 줄인지는 아래 작은 글로 적어요(DM-104).
export function RowBody({ row, stage, members, sources, idPrefix, own = true, mineHabit = false, solo = false, state = null, headOnly = false }) {
  const { t } = useT();
  const evidence = row.quotes?.length > 0 ? quoteEvidence(row.quotes, sources || [], { own }) : null;
  return (
    <>
      <div className="direction-row-head">
        <b className="direction-stage">{stage ? stageLabelOf(stage, t) : t('room.stageGone.stage')}</b>
        {state}
      </div>
      {!headOnly && <>
      <dl className="direction-fields">
        <dt>{t('flow.direction.produce')}</dt><dd className="selectable">{row.produce}</dd>
        <dt>{t('flow.direction.decider')}</dt><dd className="selectable">{deciderText(row.decider, members, t, solo)}</dd>
        {row.done && <><dt>{t('flow.direction.done')}</dt><dd className="selectable">{row.done}</dd></>}
      </dl>
      {evidence && <EvidenceChips sources={evidence.sources} items={evidence.items} id={`${idPrefix}-${row.stageId}`} />}
      {row.certainty === 'guess' && <p className="direction-from">{t('flow.direction.guess')}</p>}
      {row.certainty === 'habit' && <p className="direction-from">{t(mineHabit ? 'flow.direction.fromMyStyle' : 'flow.direction.habitOther')}</p>}
      </>}
    </>
  );
}

// 줄 하나를 고치는 짧은 입력(만들 것·끝 기준). 사람이 쓴 값으로 새 안을 만들고, 올리기는 따로 눌러요. 카드를 접거나 옆 칸을 닫아도 쓰던 글이 남아요.
function FixForm({ row, roomId, busy, onSend, onCancel }) {
  const labelId = `direction-fix-${row.stageId}`;
  const { t } = useT();
  const keep = `fix:${roomId}:${row.stageId}`;
  const [draft, setDraft] = useKept(keep, roomId);
  const { produce, done } = draft || { produce: row.produce, done: row.done || '' };
  return (
    <div className="direction-fix">
      <label className="mini-label"><span id={labelId}>{t('flow.direction.produce')}</span>
        <AutoTextarea className="share-input" value={produce} min={42} max={100} maxLength={160} autoFocus disabled={busy} onChange={(e) => setDraft({ produce: e.target.value, done })} />
      </label>
      <label className="mini-label">{t('flow.direction.done')}
        <AutoTextarea className="share-input" value={done} min={42} max={100} maxLength={160} disabled={busy} onChange={(e) => setDraft({ produce, done: e.target.value })} />
      </label>
      <div className="flow-card-actions">
        <button type="button" className="btn text sm" disabled={busy} onClick={() => { forgetKept(keep); onCancel(); }}>{t('common.cancel')}</button>
        <BusyButton className="btn primary sm" busy={busy} busyText={t('flow.briefUi.sending')} disabled={busy || !produce.trim()} aria-describedby={labelId} onClick={async () => { if (await onSend({ produce: produce.trim(), done: done.trim() })) forgetKept(keep); }}>{t('flow.direction.propose')}</BusyButton>
      </div>
    </div>
  );
}

// 줄 하나의 단추: [이 줄 수정] [반대](이유를 적어야 켜짐) [동의]. 동의할 줄이 여럿이면 카드 맨 아래 [모두 동의]가 주 단추라 여기는 보통 단추(main=false)예요.
function RowActions({ row, roomId, busy, canAnswer, main = false, onAnswer, onFix }) {
  const { t } = useT();
  const [reason, setReason] = useKept(`object:${roomId}:${row.stageId}`, roomId, '');
  const [objecting, setObjecting] = useState(!!reason);
  return (
    <div className="direction-row-actions">
      <div className="flow-card-actions">
        <button type="button" className="btn text sm" disabled={!!busy} onClick={onFix}>{t('flow.direction.fixRow')}</button>
        {canAnswer && <button type="button" className="btn sm" aria-expanded={objecting} disabled={!!busy} onClick={() => setObjecting(!objecting)}>{t('flow.direction.object')}</button>}
        {canAnswer && <BusyButton className={`btn sm${main ? ' primary' : ''}`} busy={busy === `agree:${row.stageId}`} busyText={t('flow.briefUi.sending')} disabled={!!busy} onClick={() => onAnswer({ [row.stageId]: 'agree' })}>{t('flow.direction.agree')}</BusyButton>}
      </div>
      {canAnswer && objecting && (
        <div className="direction-object">
          <AutoTextarea className="share-input" value={reason} min={42} max={100} maxLength={400} autoFocus disabled={!!busy}
            aria-label={t('flow.direction.objectReason')} placeholder={t('flow.direction.objectReason')} onChange={(e) => setReason(e.target.value)} />
          <div className="flow-card-actions">
            <BusyButton className="btn danger sm" busy={busy === `object:${row.stageId}`} busyText={t('flow.briefUi.sending')} disabled={!!busy || !reason.trim()}
              onClick={async () => { if (await onAnswer({ [row.stageId]: 'object' }, reason.trim())) { setObjecting(false); setReason(null); } }}>{t('flow.direction.object')}</BusyButton>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * props: roomId, room(direction·directionRev·directionBy), answers(방 정보의 동의 기록), members, stages, me({id}),
 *   openAt(0 이 아니면 그 번호가 바뀔 때 펼침: 알림 줄의 [보기]로 왔을 때), flow(flow.direction: {draft:{id,rows,solo?}, locked, ...}), onToast, onFlowState, api(기본 window.room), initialOpen(시험: 처음부터 펼침)
 * 내가 답할 것이 없으면(모두 동의했거나 남을 기다리는 중) 한 줄로 접혀 있고, 누르면 펼쳐져요. 답할 것이 생기면 저절로 펼쳐요.
 */
export default function FlowDirection({ roomId, room, answers, members = [], stages = [], me, flow, openAt = 0, onToast, onFlowState, api, initialOpen = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const [fixing, setFixing] = useState('');
  const [opened, setOpened] = useState(initialOpen); // 사람이 접거나 펼친 것(null = 정하지 않음)
  const top = useRef(null);
  useEffect(() => { setOpened(initialOpen); }, [roomId, room?.directionRev]); // eslint-disable-line react-hooks/exhaustive-deps -- 새 판은 다시 처음 모습으로
  useEffect(() => { if (openAt) setOpened(true); }, [openAt]);
  // 요약 확인의 [방향을 고칠까요?]가 이 카드의 그 줄 고치기를 엽니다.
  useEffect(() => {
    const open = (ev) => {
      if (ev.detail?.roomId !== roomId || !ev.detail?.stageId) return;
      setFixing(ev.detail.stageId);
      setOpened(true);
      top.current?.scrollIntoView?.({ block: 'start' });
    };
    window.addEventListener?.(DIRECTION_REVISE_EVENT, open);
    return () => window.removeEventListener?.(DIRECTION_REVISE_EVENT, open);
  }, [roomId]);
  const dir = flow?.direction || null;
  const send = (api || window.room)?.flowDirection?.bind(api || window.room);
  const locked = room?.directionLocked || dir?.locked || null;
  const draft = dir?.draft || null;
  const direction = room?.direction || null;
  const sources = sourcesOf(flow);
  const nameOf = (id) => members.find((m) => m.userId === id)?.name || '';

  if (locked === 'waiting') return <div className="flow-card direction-card" role="group" aria-label={t('flow.direction.title')}><p className="hint" role="status"><LoadingText text={t('common.loading')} /></p></div>;
  if (locked) return null;

  async function call(key, action, payload) {
    if (!send) return false;
    setBusy(key);
    try {
      const r = await send(roomId, action, payload);
      if (r?.stale) { onToast?.(t('errors.direction_stale'), null, 'error'); return false; }
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r);
      if (r?.planWaits) onToast?.(r.planWaits, null, 'note'); // 방향은 올라갔고, 할 일 제안만 아직(MA4b-09)
      return true;
    } catch (e) {
      if (e?.code !== 'cancelled') onToast?.(e?.code === 'direction_stale' || e?.code === 'bad_direction' ? t(`errors.${e.code}`) : flowErrorText(e, t), null, 'error');
      return false;
    } finally {
      setBusy('');
    }
  }

  // 초안: 단추는 [채널에 올리기] 하나(혼자인 채널의 기준 문서 초안은 요약 확인 카드가 맡음. 내가 [이 줄 고치기]로 만든 초안(own)은 혼자여도 여기)
  if (draft && (!draft.solo || draft.own)) {
    const post = () => call('post', direction ? 'propose' : 'post', direction ? { baseRev: room.directionRev ?? direction.rev ?? 0, rows: draft.rows } : { entryId: draft.id });
    return (
      <div className="flow-card direction-card" role="group" aria-label={t('flow.direction.title')}>
        <div className="flow-card-head">
          <span className="flow-card-kind">{t('flow.direction.draft')}</span>
        </div>
        <ul className="direction-rows">
          {draft.rows.map((row) => (
            <li key={row.stageId} className="direction-row"><RowBody row={row} stage={stages.find((s) => s.id === row.stageId)} members={members} sources={sources} idPrefix="dd" mineHabit solo={!!draft.solo} /></li>
          ))}
        </ul>
        <p className="hint">{t('flow.direction.postAgrees')}</p>
        <div className="flow-card-actions">
          <button type="button" className="btn text sm" disabled={!!busy} onClick={() => call('discard', 'discard', {})}>{t('flow.direction.discard')}</button>
          <BusyButton className="btn primary sm" busy={busy === 'post'} busyText={t('flow.briefUi.sending')} disabled={!!busy} onClick={post}>{t('flow.direction.post')}</BusyButton>
        </div>
      </div>
    );
  }
  if (!direction?.rows?.length) return null;

  const me_ = me?.id ?? null;
  const rev = room.directionRev ?? direction.rev ?? 0;
  const status = directionStatus(direction, answers, members, stages, me_);
  const by = nameOf(room.directionBy);
  const waitingIds = [...new Set(status.rows.flatMap((r) => r.waiting))];
  const waitingOthers = waitingIds.filter((id) => id !== me_);
  const agreedIds = [...new Set(status.rows.flatMap((r) => r.agreed))].filter((id) => !waitingIds.includes(id) && !status.rows.some((r) => r.objected.includes(id)));
  const sayable = status.status === 'unknown' ? '' : t(`flow.direction.${status.status === 'solo' ? 'solo' : status.status}`);
  const active = members.some((m) => m.userId === me_ && !m.disabled);
  const noteOf = (userId, stageId) => {
    const a = (answers || []).filter((x) => x?.userId === userId && x.rev <= rev && x.note && !x.noteLocked && (x.rows?.[stageId] === 'object' || x.rows?.[stageId] === 'change')).sort((x, y) => y.rev - x.rev)[0];
    return a?.note || '';
  };
  const openRows = status.rows.filter((r) => r.waiting.includes(me_) || r.objected.includes(me_));

  const answer = (rows, note) => call(Object.keys(rows).map((k) => `${rows[k]}:${k}`)[0], 'answer', { rev, rows, ...(note ? { note } : {}) });
  const agreeAll = () => call('agreeAll', 'answer', { rev, rows: Object.fromEntries(openRows.map((r) => [r.stageId, 'agree'])) });
  const revise = async (stageId, fields) => { const ok = await call(`fix:${stageId}`, 'revise', { stageId, fields }); if (ok) setFixing(''); return ok; };

  const open = opened ?? (openRows.length > 0 || !!fixing);
  const headTone = openRows.length ? 'accent' : STATUS_TONE[status.status];
  const headText = openRows.length ? t('flow.direction.mineNeeded') : sayable;
  const who = [...agreedIds.map((id) => <span key={id} className="direction-ok">✓ {nameOf(id)}</span>), ...waitingOthers.map((id) => <span key={id} className="direction-wait">{t('flow.direction.waitingFor', { name: nameOf(id) })}</span>)];
  // 접힌 줄의 한마디: 남을 기다리면 누구를(여럿이면 몇 명), 아니면 단계 수
  const foldText = waitingOthers.length > 1 ? t('flow.direction.waitingMany', { name: nameOf(waitingOthers[0]), n: waitingOthers.length - 1 }) : waitingOthers.length ? t('flow.direction.waitingFor', { name: nameOf(waitingOthers[0]) }) : t('flow.direction.stages', { n: direction.rows.length });

  return (
    <div className={`flow-card direction-card${open ? '' : ' folded'}`} role="group" aria-label={t('flow.direction.title')} ref={top} data-sim-pin>
      <button type="button" className="direction-fold" aria-expanded={open} title={t('flow.direction.version', { rev })} onClick={() => setOpened(!open)}>
        <span className="flow-card-kind">{t('flow.direction.title')}</span>
        {!open && headText && <Chip tone={headTone}>{headText}</Chip>}{/* 펼치면 줄마다 제 상태를 말해요 */}
        {!open && !openRows.length && <span className="flow-card-sub">{foldText}</span>}{/* 내 차례면 그것만: 누구를 더 기다리는지는 펼치면 보여요 */}
        <span className="direction-chev" aria-hidden="true"><Icon.Chevron open={open} size={14} /></span>
      </button>
      {open && by && <p className="direction-by">{t(direction.ai ? 'flow.direction.byAi' : 'flow.direction.byPerson', { name: by })}</p>}
      {open && <ul className="direction-rows">
        {direction.rows.map((row, i) => {
          const st = status.rows[i];
          const needMe = st.waiting.includes(me_) || st.objected.includes(me_);
          // 표시는 하나만: 내가 할 일이 있으면 그것, 없으면 지금 상태. 혼자 정한 방향(piece1 2.3 "혼자 정함")의 빈 줄은 빈 자리가 아니라 내가 정한 줄이에요
          const state = needMe && st.waiting.includes(me_) ? <Chip tone="accent">{t('flow.direction.mineNeeded')}</Chip>
            : st.status === 'vacant' && status.status === 'solo' ? <Chip tone={STATUS_TONE.solo}>{t('flow.direction.solo')}</Chip>
              : <Chip tone={ROW_TONE[st.status]}>{t(st.status === 'vacant' ? 'flow.direction.emptySeat' : `flow.direction.${st.status}`)}</Chip>;
          return (
            <li key={row.stageId} className="direction-row">
              <RowBody row={row} stage={stages.find((s) => s.id === row.stageId)} members={members} sources={sources} idPrefix="dr" own={false} mineHabit={room.directionBy === me_} solo={status.status === 'solo'} state={state} headOnly={fixing === row.stageId} />
              {st.othersAgreed && <p className="direction-from">{t('flow.direction.onlyYouLeft')}</p>}
              {st.objected.map((id) => noteOf(id, row.stageId) && <p key={id} className="hint warn selectable">{t('flow.direction.objectedNotice', { name: nameOf(id), stage: stageLabelOf(stages.find((s) => s.id === row.stageId) || { label: t('room.stageGone.stage') }, t), reason: noteOf(id, row.stageId) })}</p>)}
              {fixing === row.stageId
                ? <FixForm row={row} roomId={roomId} busy={busy.startsWith('fix:')} onSend={(f) => revise(row.stageId, f)} onCancel={() => setFixing('')} />
                : active && <RowActions row={row} roomId={roomId} busy={busy} canAnswer={needMe} main={openRows.length === 1} onAnswer={answer} onFix={() => setFixing(row.stageId)} />}
            </li>
          );
        })}
      </ul>}
      {open && who.length > 0 && <p className="direction-who selectable">{who}</p>}
      {openRows.length > 1 && !fixing && open && (
        <div className="flow-card-actions">
          <BusyButton className="btn primary sm" busy={busy === 'agreeAll'} busyText={t('flow.briefUi.sending')} disabled={!!busy} onClick={agreeAll}>{t('flow.direction.agreeAll')}</BusyButton>
        </div>
      )}
    </div>
  );
}
