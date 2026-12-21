// 협의 요청 카드 두 가지.
//  - ConsultDraft: 내가 보낼 협의 요청 초안(흐름 패널). 받을 사람·기한·글을 확인하고 [보내기], 근거가 없으면 먼저 그 표시를 보여 줘요.
//  - ConsultAnswer: 받은 협의 요청 질문 카드 안의 답 칸. 받는 사람만 안을 고르고 답하며, 다른 사람은 기다림만, 보낸 사람은 기한이 지나면 다시 묻기를 봐요.
// 보내는 길: window.room.flowConsultSend / flowConsultDiscard / flowConsultAnswer / flowConsultReask (api 로 바꿔 끼울 수 있음).
import React, { useState } from 'react';
import { AutoTextarea, BusyButton, Chip, RetryButton } from '../ui.jsx';
import { EvidenceChips } from './FlowBrief.jsx';
import { useT } from '../lib/i18n.jsx';

const itemsOf = (quotes) => (quotes || []).map((q) => ({ sourceId: q.src, quote: q.text }));
// busy: 같은 요청을 이미 처리하는 중(flowRunner once)이라 거절했어요. 실패가 아니라 "이미 처리하고 있어요" 를 보여요.
const CODE_KEY = { stale_consult: 'flow.consult.closed', consult_changed: 'flow.consult.changed', no_grounds: 'flow.consult.noGrounds', empty_seat: 'flow.consult.emptySeat', consult_not_target: 'flow.consult.closed', decided: 'flow.consult.closed', busy: 'notes.local.flowRun.alreadyHandling' };
/** 협의 요청 보내기·다시 묻기가 거절당했을 때의 안내 글 키. */
export const consultErrorKey = (e) => (Object.hasOwn(CODE_KEY, e?.code || '') ? CODE_KEY[e.code] : 'room.info.failedChange');
const errorText = (e, t) => t(consultErrorKey(e));
const dayEnd = (v) => {
  if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).toISOString() : v;
};

/** [보내기]가 부르는 flowConsultSend 의 인자(draftId, to, dueAt, edits). 근거 없음 초안은 그 표시를 보여 줬다는 뜻으로 noGroundsShown 을 함께 보냅니다. */
export function consultSendArgs(draft, { to = null, due = '', edits = null } = {}) {
  return [draft.id, to ?? null, dayEnd(due), { ...(edits || {}), ...(draft.noGrounds ? { noGroundsShown: true } : {}) }];
}

/** [답 보내기]가 부르는 flowConsultAnswer 의 인자(qid, choice, note, files, rev). rev 는 사람이 본 질문의 bodyRev 예요(요청이 그사이 수정됐으면 서버가 거절). */
export function consultAnswerArgs(m, { choice, note = '' }) {
  return [m.id, choice, choice === 'other' ? String(note).trim() : '', [], m.bodyRev];
}
/** 답을 보내다 거절당했을 때의 안내 글 키. */
export function consultAnswerErrorKey(e) {
  if (e?.code === 'question_changed' || e?.code === 'consult_changed') return 'flow.consult.changed';
  if (e?.code === 'consult_not_target' || e?.code === 'decided' || e?.code === 'stale_consult') return 'flow.consult.closed';
  return 'flow.consult.answerFailed';
}

const nameOf = (members, id) => (members || []).find((m) => m.userId === id)?.name || '';
const whoName = (members, v) => (Number.isSafeInteger(v) ? nameOf(members, v) : String(v || ''));

/** 협의 요청 초안 카드. 정할 사람이 비어 있으면(emptySeat) 받을 사람을 고르기 전에는 보낼 수 없어요. 혼자(solo)·나뿐(self)이면 받는 사람은 나예요. */
export function ConsultDraft({ roomId, draft, flow, members = [], me, api, onToast, onFlowState, onFlowReload }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(false);
  const [issue, setIssue] = useState(draft.issue || '');
  const [why, setWhy] = useState(draft.why || '');
  const [options, setOptions] = useState((draft.options || []).map((o) => ({ text: o.text, impact: o.impact })));
  const [picked, setPicked] = useState(null);
  const [changing, setChanging] = useState(false);
  const [due, setDue] = useState('');
  const rpc = api || (typeof window !== 'undefined' ? window.room : null);
  const choosable = (members || []).filter((m) => !m.disabled && m.userId !== me?.id);
  // 받는 사람이 나(내 "@나" 목록)인 초안: 이 단계를 정할 사람이 나뿐이거나(self), 고를 다른 구성원이 없어요(혼자 채널·빈 자리). 메인의 sendConsult 판정과 같아요.
  // 혼자일 때 만든 초안이라도 그사이 다른 구성원이 들어왔으면 예전처럼 받을 사람을 골라요. self 는 다른 구성원이 있으면 [받는 사람 바꾸기]로 고를 수 있어요.
  const toMe = (draft.self === true && !draft.emptySeat) || (!choosable.length && (draft.solo === true || draft.emptySeat === true));
  const mine = toMe && picked === null; // 지금 받는 사람이 나
  const to = picked ?? draft.to ?? null;
  const seatEmpty = !toMe && (draft.emptySeat || to === null) && picked === null;
  const edited = issue !== (draft.issue || '') || why !== (draft.why || '') || JSON.stringify(options) !== JSON.stringify((draft.options || []).map((o) => ({ text: o.text, impact: o.impact })));
  const optionsOk = options.length >= 2 && options.every((o) => o.text.trim());

  async function call(key, fn) {
    setBusy(key);
    try {
      const r = await fn();
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r); else onFlowReload?.();
    } catch (e) {
      onToast?.(errorText(e, t), null, 'error');
      if (e?.code === 'stale_consult' || e?.code === 'consult_changed') onFlowReload?.();
    } finally {
      setBusy('');
    }
  }
  const send = () => call('send', () => rpc?.flowConsultSend?.(roomId, ...consultSendArgs(draft, { to, due: mine ? '' : due, edits: edited ? { issue, why, options } : null })));
  const discard = () => call('discard', () => rpc?.flowConsultDiscard?.(roomId, draft.id));
  const hint = draft.hint ? C_HINT(t, whoName(members, draft.hint.named), whoName(members, draft.hint.decider)) : '';
  const toName = mine ? t('flow.panel.me') : nameOf(members, to) || draft.namedName || '';

  return (
    <div id={`consult-${draft.id}`} className="flow-card consult-card" role="group" aria-label={t('flow.consult.draftTitle')}>
      <div className="flow-card-head"><span className="flow-card-kind">{t('flow.consult.draftTitle')}</span></div>
      {hint && <p className="hint consult-hint" role="status">{hint}</p>}
      {draft.noGrounds && <p className="hint consult-grounds"><Chip tone="warn">{t('flow.consult.noGrounds')}</Chip></p>}
      {seatEmpty && <p className="hint" role="status">{t('flow.consult.emptySeat')}</p>}
      <div className="consult-to">
        {!seatEmpty && toName && <span>{t('flow.consult.to', { name: toName })}</span>}
        {toMe && !choosable.length ? null : (seatEmpty || changing) ? (
          <label className="mini-label">{t('flow.consult.pickTo')}
            <select className="share-input" value={picked ?? ''} disabled={!!busy} onChange={(e) => { setPicked(e.target.value ? Number(e.target.value) : null); setChanging(false); }}>
              <option value="">{t('flow.consult.pickToPlaceholder')}</option>
              {choosable.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </select>
          </label>
        ) : <button type="button" className="btn text sm" disabled={!!busy} onClick={() => setChanging(true)}>{t('flow.consult.changeTo')}</button>}
      </div>
      {editing ? (
        <>
          <label className="mini-label">{t('flow.consult.issue')}<AutoTextarea className="share-input" value={issue} min={42} max={100} maxLength={300} disabled={!!busy} onChange={(e) => setIssue(e.target.value)} /></label>
          <label className="mini-label">{t('flow.consult.why')}<AutoTextarea className="share-input" value={why} min={42} max={100} maxLength={300} disabled={!!busy} onChange={(e) => setWhy(e.target.value)} /></label>
          {options.map((o, i) => {
            const label = 'ABC'[i];
            return (
              <div key={i} className="consult-option edit">
                <label className="mini-label">{t('flow.consult.optionText', { label })}<AutoTextarea className="share-input" value={o.text} min={42} max={100} maxLength={200} disabled={!!busy} onChange={(e) => setOptions((cur) => cur.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} /></label>
                <label className="mini-label">{t('flow.consult.optionImpact', { label })}<AutoTextarea className="share-input" value={o.impact} min={42} max={100} maxLength={200} disabled={!!busy} onChange={(e) => setOptions((cur) => cur.map((x, j) => (j === i ? { ...x, impact: e.target.value } : x)))} /></label>
              </div>
            );
          })}
        </>
      ) : (
        <>
          <dl className="direction-fields">
            <dt>{t('flow.consult.issue')}</dt><dd className="selectable">{draft.issue}</dd>
            {draft.why && <><dt>{t('flow.consult.why')}</dt><dd className="selectable">{draft.why}</dd></>}
          </dl>
          <ul className="consult-options">
            {(draft.options || []).map((o) => (
              <li key={o.label} className="consult-option">
                <b>{t('flow.consult.option', { label: o.label })}</b> <span className="selectable">{o.text}</span>
                {o.impact && <span className="consult-impact"> · {t('flow.consult.impact')} <span className="selectable">{o.impact}</span></span>}
              </li>
            ))}
          </ul>
          {draft.quotes?.length > 0 && <EvidenceChips sources={flow?.brief?.sources || []} items={itemsOf(draft.quotes)} id={`cd-${draft.id}`} />}
        </>
      )}
      {!mine && <label className="mini-label">{t('flow.consult.due')}<input type="date" className="due-date" value={due} disabled={!!busy} onChange={(e) => setDue(e.target.value)} /></label>}
      <div className="flow-card-actions">
        <button type="button" className="btn text sm" disabled={!!busy} onClick={discard}>{t('flow.consult.discard')}</button>
        <button type="button" className="btn text sm" disabled={!!busy} onClick={() => setEditing((v) => !v)}>{t('flow.consult.edit')}</button>
        <BusyButton className="btn primary sm" busy={busy === 'send'} busyText={t('flow.briefUi.sending')} disabled={!!busy || seatEmpty || (editing && !optionsOk)} onClick={send}>{t('flow.consult.send')}</BusyButton>
      </div>
    </div>
  );
}
const C_HINT = (t, named, decider) => t('flow.consult.deciderHint', { named, decider });

/**
 * 받은 협의 요청 질문 카드 안의 답 칸.
 * props: m(질문 글: meta.consult·meta.dueAt·targetUserId·authorId), user, members, state('open'|'answered'|'closed'), opinion({share,memo} 받는 사람의 봇 참고 의견),
 *        initial({choice,note}: 첫 값), now(기한 비교 시각, 기본 지금).
 */
export function ConsultAnswer({ roomId, m, user, members = [], state = 'open', opinion = null, initial = null, reaskPending = false, now = Date.now(), api, onToast, onFlowState, onFlowReload, onReload }) {
  const { t } = useT();
  const [choice, setChoice] = useState(initial?.choice || '');
  const [note, setNote] = useState(initial?.note || '');
  const [busy, setBusy] = useState('');
  const [reaskTo, setReaskTo] = useState('');
  const rpc = api || (typeof window !== 'undefined' ? window.room : null);
  const consult = m?.meta?.consult && typeof m.meta.consult === 'object' ? m.meta.consult : null;
  const closed = state === 'closed' || m?.meta?.closedByServer === true;
  const asker = user?.id === m?.authorId;
  const reasking = closed && asker && reaskPending; // 닫았지만 새 요청이 아직 안 나갔어요: 다음 누름이 마저 보내요
  if (closed && !reasking) return <p className="hint consult-closed" role="status">{t('flow.consult.closed')}</p>;
  if ((!consult && !reasking) || state === 'answered') return null;
  const target = m.targetUserId ?? m.meta?.targets?.[0]?.userId;
  const targetName = nameOf(members, target) || m.targetName || m.meta?.targets?.[0]?.name || '';
  const addressee = user?.id === target;
  const due = m.meta?.dueAt ? Date.parse(m.meta.dueAt) : NaN;
  const overdue = Number.isFinite(due) && due < now && !reasking;

  if (!addressee) {
    return (
      <div className="consult-answer wait">
        {!reasking && <p className="hint" role="status">{t('flow.consult.waiting', { name: targetName })}</p>}
        {asker && (overdue || reasking) && (
          <div className="consult-reask">
            {overdue && <p className="hint" role="status">{t('flow.consult.overdue')}</p>}
            <label className="mini-label">{t('flow.consult.reaskTo')}
              <select className="share-input" value={reaskTo} disabled={!!busy} onChange={(e) => setReaskTo(e.target.value)}>
                <option value="">{t('flow.consult.pickToPlaceholder')}</option>
                {(members || []).filter((x) => !x.disabled && x.userId !== user?.id && x.userId !== target).map((x) => <option key={x.userId} value={x.userId}>{x.name}</option>)}
              </select>
            </label>
            <RetryButton className="btn sm" busy={busy === 'reask'} busyText={t('flow.briefUi.sending')} disabled={!!busy || !reaskTo} onClick={() => reask()}>{t('flow.consult.reask')}</RetryButton>
          </div>
        )}
      </div>
    );
  }

  async function reask() {
    setBusy('reask');
    try {
      const r = await rpc?.flowConsultReask?.(roomId, m.id, Number(reaskTo));
      if (r?.answered) onToast?.(t('flow.consult.reaskAnswered'));
      else if (r?.closed) onToast?.(t('flow.consult.reaskClosed'));
      onFlowReload?.();
    } catch (e) {
      onToast?.(errorText(e, t), null, 'error');
    } finally {
      setBusy('');
    }
  }
  async function answer() {
    setBusy('answer');
    try {
      const r = await rpc?.flowConsultAnswer?.(roomId, ...consultAnswerArgs(m, { choice, note }));
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r); else onFlowReload?.();
    } catch (e) {
      onToast?.(t(consultAnswerErrorKey(e)), null, 'error');
      if (e?.code === 'question_changed' || e?.code === 'consult_changed') { setChoice(''); setNote(''); onReload?.(); }
    } finally {
      setBusy('');
    }
  }
  const needNote = choice === 'other' && !note.trim();
  return (
    <fieldset className="consult-answer" disabled={!!busy}>
      <legend className="consult-legend">{t('flow.consult.answerPick')}</legend>
      {opinion && (
        <div className="consult-opinion">
          <b>{t('flow.consult.aiOpinion')}</b>
          {opinion.share && <p className="selectable">{opinion.share}</p>}
          {opinion.memo && <p className="selectable">{opinion.memo}</p>}
        </div>
      )}
      {consult.why && <p className="hint selectable">{consult.why}</p>}
      {consult.quotes?.length > 0 && <EvidenceChips sources={[]} items={itemsOf(consult.quotes)} id={`ca-${m.id}`} />}
      {consult.options.map((o) => (
        <label key={o.label} className={`consult-choice${choice === o.label ? ' on' : ''}`}>
          <input type="radio" name={`consult-${m.id}`} value={o.label} checked={choice === o.label} onChange={() => setChoice(o.label)} />
          <span><b>{t('flow.consult.option', { label: o.label })}</b> <span className="selectable">{o.text}</span>{o.impact && <span className="consult-impact"> · {t('flow.consult.impact')} <span className="selectable">{o.impact}</span></span>}</span>
        </label>
      ))}
      <label className={`consult-choice${choice === 'other' ? ' on' : ''}`}>
        <input type="radio" name={`consult-${m.id}`} value="other" checked={choice === 'other'} onChange={() => setChoice('other')} />
        <span>{t('flow.consult.other')}</span>
      </label>
      {choice === 'other' && <AutoTextarea className="share-input" value={note} min={42} max={100} maxLength={500} placeholder={t('flow.consult.otherReason')} aria-label={t('flow.consult.otherReason')} onChange={(e) => setNote(e.target.value)} />}
      <div className="flow-card-actions">
        <BusyButton className="btn primary sm" busy={busy === 'answer'} busyText={t('flow.briefUi.sending')} disabled={!!busy || !choice || needNote} onClick={answer}>{t('flow.consult.sendAnswer')}</BusyButton>
      </div>
    </fieldset>
  );
}
