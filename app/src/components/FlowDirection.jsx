// 채널 방향 카드(채널 흐름 패널 맨 위): 단계마다 만들 것·정할 사람·끝 기준과 사람마다의 동의를 보여 줍니다.
// 값: 방(room.direction·directionRev·directionBy), 동의 기록(answers), 흐름 상태의 flow.direction({draft, locked, solo}).
// 동의는 저장된 답으로만 셉니다(electron/direction.mjs). 답하지 않은 사람에게는 ✓ 를 그리지 않습니다.
// 보내는 길: window.room.flowDirection(roomId, action, payload) 하나(action: 'answer' | 'post' | 'propose' | 'revise').
import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Chip } from '../ui.jsx';
import { EvidenceChips } from './FlowBrief.jsx';
import { useT } from '../lib/i18n.jsx';
import { roleLabel, stageLabelOf } from '../lib/stages.js';
import { directionStatus, mineOf } from '../../electron/direction.mjs';

/** 방향 카드의 [이 줄 고치기]를 다른 카드(요약 확인의 다른 점)가 열 때 쓰는 창 이벤트 이름. detail: {roomId, stageId} */
export const DIRECTION_REVISE_EVENT = 'room:direction-revise';

const STATUS_TONE = { agreed: 'ok', solo: 'ok', proposed: 'warn', split: 'danger', unknown: '' };
const ROW_TONE = { agreed: 'ok', proposed: 'warn', split: 'danger', vacant: 'danger' };

/** 줄의 정할 사람 글: 사람(이름)·역할(보는 사람 언어)·빈 자리. solo(혼자인 채널)면 빈 자리 대신 그 한 사람(나)이에요. */
export function deciderText(decider, members, t, solo = false) {
  const alone = (members || []).filter((m) => m && !m.disabled);
  const vacant = solo && alone.length === 1 && alone[0].name ? alone[0].name : t('flow.direction.emptySeat');
  if (Number.isSafeInteger(decider?.userId)) return (members || []).find((m) => m.userId === decider.userId)?.name || vacant;
  return decider?.role ? roleLabel(decider.role, t) : vacant;
}

const sourcesOf = (flow) => flow?.brief?.sources || [];
// 인용의 출처 칸은 앱이 원문과 대조해 정한 값('guide'·링크 주소·'answer')이라, 읽은 자료 번호(S1…)와 같으면 그 자료로, 아니면 이름 있는 자료로 풀어 줍니다.
function resolveQuotes(row, sources, t) {
  const extra = [];
  const items = (row.quotes || []).map((q) => {
    const hit = sources.find((s) => s.id === q.src || (q.src === 'guide' && s.kind === 'guide') || (s.url && s.url === q.src));
    if (hit) return { sourceId: hit.id, quote: q.text };
    const made = q.src === 'guide' ? { id: q.src, kind: 'guide' } : q.src === 'answer' ? { id: q.src, kind: 'answer', title: t('flow.panel.src.answer') } : /^https?:\/\//.test(q.src) ? { id: q.src, kind: 'link', url: q.src, title: q.src } : null;
    if (made && !extra.some((e) => e.id === made.id)) extra.push(made);
    return { sourceId: q.src, quote: q.text };
  });
  return { items, sources: extra.length ? [...sources, ...extra] : sources };
}

// 한 줄(읽기용): 단계 · 만들 것 · 정할 사람 · 끝 기준 · 근거 칩 · 추측 표시.
export function RowBody({ row, stage, members, sources, idPrefix, mineHabit = false, solo = false }) {
  const { t } = useT();
  const evidence = row.quotes?.length > 0 ? resolveQuotes(row, sources || [], t) : null;
  return (
    <>
      <div className="direction-row-head">
        <b className="direction-stage">{stageLabelOf(stage || { label: row.stageId }, t)}</b>
        {row.certainty === 'guess' && <Chip tone="warn">{t('flow.direction.guess')}</Chip>}
        {row.certainty === 'habit' && <Chip>{t(mineHabit ? 'flow.direction.fromMyStyle' : 'flow.direction.habitOther')}</Chip>}
      </div>
      <dl className="direction-fields">
        <dt>{t('flow.direction.produce')}</dt><dd className="selectable">{row.produce}</dd>
        <dt>{t('flow.direction.decider')}</dt><dd className="selectable">{deciderText(row.decider, members, t, solo)}</dd>
        {row.done && <><dt>{t('flow.direction.done')}</dt><dd className="selectable">{row.done}</dd></>}
      </dl>
      {evidence && <EvidenceChips sources={evidence.sources} items={evidence.items} id={`${idPrefix}-${row.stageId}`} />}
    </>
  );
}

// 줄 하나를 고치는 짧은 입력(만들 것·끝 기준). 사람이 쓴 값으로 새 안을 만들고, 올리기는 따로 눌러요.
function FixForm({ row, busy, onSend, onCancel }) {
  const labelId = `direction-fix-${row.stageId}`;
  const { t } = useT();
  const [produce, setProduce] = useState(row.produce);
  const [done, setDone] = useState(row.done || '');
  return (
    <div className="direction-fix">
      <label className="mini-label"><span id={labelId}>{t('flow.direction.produce')}</span>
        <AutoTextarea className="share-input" value={produce} min={42} max={100} maxLength={160} autoFocus disabled={busy} onChange={(e) => setProduce(e.target.value)} />
      </label>
      <label className="mini-label">{t('flow.direction.done')}
        <AutoTextarea className="share-input" value={done} min={42} max={100} maxLength={160} disabled={busy} onChange={(e) => setDone(e.target.value)} />
      </label>
      <div className="flow-card-actions">
        <button type="button" className="btn text sm" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary sm" busy={busy} busyText={t('flow.briefUi.sending')} disabled={busy || !produce.trim()} aria-describedby={labelId} onClick={() => onSend({ produce: produce.trim(), done: done.trim() })}>{t('flow.direction.propose')}</BusyButton>
      </div>
    </div>
  );
}

// 줄 하나의 단추: [동의] [이 줄 고치기] [반대](이유를 적어야 켜짐).
function RowActions({ row, busy, canAnswer, onAnswer, onFix }) {
  const { t } = useT();
  const [objecting, setObjecting] = useState(false);
  const [reason, setReason] = useState('');
  const reasonId = `direction-reason-${row.stageId}`;
  return (
    <div className="direction-row-actions">
      <div className="flow-card-actions">
        {canAnswer && <BusyButton className="btn primary sm" busy={busy === `agree:${row.stageId}`} busyText={t('flow.briefUi.sending')} disabled={!!busy} onClick={() => onAnswer({ [row.stageId]: 'agree' })}>{t('flow.direction.agree')}</BusyButton>}
        <button type="button" className="btn sm" disabled={!!busy} onClick={onFix}>{t('flow.direction.fixRow')}</button>
        {canAnswer && <button type="button" className="btn sm" aria-expanded={objecting} disabled={!!busy} onClick={() => setObjecting(!objecting)}>{t('flow.direction.object')}</button>}
      </div>
      {canAnswer && objecting && (
        <div className="direction-object">
          <span id={reasonId} className="hint">{t('flow.direction.objectReason')}</span>
          <AutoTextarea className="share-input" value={reason} min={42} max={100} maxLength={400} autoFocus disabled={!!busy}
            aria-label={t('flow.direction.objectReason')} placeholder={t('flow.direction.objectReason')} onChange={(e) => setReason(e.target.value)} />
          <div className="flow-card-actions">
            <BusyButton className="btn danger sm" busy={busy === `object:${row.stageId}`} busyText={t('flow.briefUi.sending')} disabled={!!busy || !reason.trim()} aria-describedby={reasonId}
              onClick={async () => { if (await onAnswer({ [row.stageId]: 'object' }, reason.trim())) { setObjecting(false); setReason(''); } }}>{t('flow.direction.object')}</BusyButton>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * props: roomId, room(direction·directionRev·directionBy), answers(방 정보의 동의 기록), members, stages, me({id}),
 *   flow(flow.direction: {draft:{id,rows,solo?}, locked, ...}), onToast, onFlowState, api(기본 window.room)
 */
export default function FlowDirection({ roomId, room, answers, members = [], stages = [], me, flow, onToast, onFlowState, api }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const [fixing, setFixing] = useState('');
  const top = useRef(null);
  // 요약 확인의 [방향을 고칠까요?]가 이 카드의 그 줄 고치기를 엽니다.
  useEffect(() => {
    const open = (ev) => {
      if (ev.detail?.roomId !== roomId || !ev.detail?.stageId) return;
      setFixing(ev.detail.stageId);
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

  if (locked === 'waiting') return <div className="flow-card direction-card" role="group" aria-label={t('flow.direction.title')}><p className="hint">{t('flow.direction.keyWaiting')}</p></div>;
  if (locked) return null;

  async function call(key, action, payload) {
    if (!send) return false;
    setBusy(key);
    try {
      const r = await send(roomId, action, payload);
      if (r?.stale) { onToast?.(t('errors.direction_stale'), null, 'error'); return false; }
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r);
      return true;
    } catch (e) {
      onToast?.(e?.code === 'direction_stale' || e?.code === 'bad_direction' ? t(`errors.${e.code}`) : t('room.info.failedChange'), null, 'error');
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
  const mine = mineOf(status, me_);
  const by = nameOf(room.directionBy);
  const waitingIds = [...new Set(status.rows.flatMap((r) => r.waiting))];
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
  const revise = async (stageId, fields) => { if (await call(`fix:${stageId}`, 'revise', { stageId, fields })) setFixing(''); };

  return (
    <div className="flow-card direction-card" role="group" aria-label={t('flow.direction.title')} ref={top} data-sim-pin>
      <div className="flow-card-head">
        <span className="flow-card-kind">{t('flow.direction.title')}</span>
        <span className="flow-card-sub">{[t('flow.direction.version', { rev }), sayable, by ? t(direction.ai ? 'flow.direction.byAi' : 'flow.direction.byPerson', { name: by }) : ''].filter(Boolean).join(' · ')}</span>
        {sayable && <Chip tone={STATUS_TONE[status.status]}>{sayable}</Chip>}
      </div>
      {openRows.length > 1 && !fixing && (
        <div className="flow-card-actions">
          <BusyButton className="btn primary sm" busy={busy === 'agreeAll'} busyText={t('flow.briefUi.sending')} disabled={!!busy} onClick={agreeAll}>{t('flow.direction.agreeAll')}</BusyButton>
        </div>
      )}
      <ul className="direction-rows">
        {direction.rows.map((row, i) => {
          const st = status.rows[i];
          const isMine = st.need.includes(me_);
          const needMe = st.waiting.includes(me_) || st.objected.includes(me_);
          return (
            <li key={row.stageId} className={`direction-row${isMine ? ' mine' : ''}`}>
              <RowBody row={row} stage={stages.find((s) => s.id === row.stageId)} members={members} sources={sources} idPrefix="dr" mineHabit={room.directionBy === me_} solo={status.status === 'solo'} />
              <div className="direction-row-state">
                {/* 혼자 정한 방향(piece1 2.3 "혼자 정함")의 빈 줄은 빈 자리가 아니라 내가 정한 줄이에요 */}
                {st.status === 'vacant' && status.status === 'solo'
                  ? <Chip tone={STATUS_TONE.solo}>{t('flow.direction.solo')}</Chip>
                  : <Chip tone={ROW_TONE[st.status]}>{t(st.status === 'vacant' ? 'flow.direction.emptySeat' : `flow.direction.${st.status}`)}</Chip>}
                {isMine && <Chip>{t('flow.direction.mine')}</Chip>}
                {st.waiting.includes(me_) && <span className="hint">{t('flow.direction.mineNeeded')}</span>}
                {st.othersAgreed && <span className="hint">{t('flow.direction.onlyYouLeft')}</span>}
              </div>
              {st.objected.map((id) => noteOf(id, row.stageId) && <p key={id} className="hint selectable">{t('flow.direction.objectedNotice', { name: nameOf(id), stage: stageLabelOf(stages.find((s) => s.id === row.stageId) || { label: row.stageId }, t), reason: noteOf(id, row.stageId) })}</p>)}
              {fixing === row.stageId
                ? <FixForm row={row} busy={busy.startsWith('fix:')} onSend={(f) => revise(row.stageId, f)} onCancel={() => setFixing('')} />
                : active && <RowActions row={row} busy={busy} canAnswer={needMe} onAnswer={answer} onFix={() => setFixing(row.stageId)} />}
            </li>
          );
        })}
      </ul>
      <p className="direction-who selectable">
        {agreedIds.map((id) => <span key={id} className="direction-ok">✓ {nameOf(id)}</span>)}
        {waitingIds.map((id) => <span key={id} className="direction-wait">{t('flow.direction.waitingFor', { name: nameOf(id) })}</span>)}
      </p>
    </div>
  );
}
