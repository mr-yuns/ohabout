// 협의 요청 카드 두 가지.
//  - ConsultDraft: 내가 보낼 협의 요청 초안(흐름 패널). 받을 사람·기한·글을 확인하고 [보내기], 근거가 없으면 먼저 그 표시를 보여 줘요.
//  - ConsultAnswer: 받은 협의 요청 질문 카드 안의 답 칸. 받는 사람만 안을 고르고 답하며, 다른 사람은 기다림만, 보낸 사람은 기한이 지나면 다시 묻기를 봐요.
// 보내는 길: window.room.flowConsultSend / flowConsultDiscard / flowConsultAnswer / flowConsultReask (api 로 바꿔 끼울 수 있음).
import React, { useEffect, useState } from 'react';
import { AutoTextarea, BusyButton, Chip, Confirm, Icon, Menu, MenuItem, Select } from '../ui.jsx';
import { EvidenceChips } from './FlowBrief.jsx';
import DuePick from './DuePick.jsx';
import { shownTargets } from '../../core/displayNames.mjs';
import { consultAnswerErrorKey, consultOf } from '../lib/consultView.js';
export { consultAnswerErrorKey };
import { quoteEvidence } from '../lib/flowBrief.js';
import { dueFromChoice } from '../lib/myTurn.js';
import { useDue } from '../lib/useDue.js';
import { duePassed, duePassedNote } from '../lib/sendBlock.js';
import { consultAnswers, consultDrafts } from '../lib/flowDrafts.js';
import { roleLabel } from '../lib/stages.js';
import { flowErrorText } from '../lib/flow.js';
import { useT } from '../lib/i18n.jsx';

// busy: 같은 요청을 이미 처리하는 중(flowRunner once)이라 거절했어요. 실패가 아니라 "이미 처리하고 있어요" 를 보여요.
const CODE_KEY = { stale_consult: 'flow.consult.closed', consult_changed: 'flow.consult.changed', no_grounds: 'flow.consult.noGrounds', empty_seat: 'flow.consult.emptySeat', consult_not_target: 'flow.consult.closed', decided: 'flow.consult.closed', busy: 'notes.local.flowRun.alreadyHandling' };
/** 협의 요청 보내기·다시 묻기가 거절당했을 때의 안내 글 키. */
export const consultErrorKey = (e) => (Object.hasOwn(CODE_KEY, e?.code || '') ? CODE_KEY[e.code] : 'room.info.failedChange');
const errorText = (e, t) => (Object.hasOwn(CODE_KEY, e?.code || '') ? t(CODE_KEY[e.code]) : flowErrorText(e, t));
/** [보내기]가 부르는 flowConsultSend 의 인자(draftId, to, dueAt, edits). 근거 없음 초안은 그 표시를 보여 줬다는 뜻으로 noGroundsShown 을 함께 보냅니다. */
export function consultSendArgs(draft, { to = null, due = '', edits = null } = {}) {
  return [draft.id, to ?? null, due ? dueFromChoice(due) : null, { ...(edits || {}), ...(draft.noGrounds ? { noGroundsShown: true } : {}) }];
}

/** [답 보내기]가 부르는 flowConsultAnswer 의 인자(qid, choice, note, files, rev). rev 는 사람이 본 질문의 bodyRev 예요(요청이 그사이 수정됐으면 서버가 거절). */
export function consultAnswerArgs(m, { choice, note = '' }) {
  return [m.id, choice, choice === 'other' ? String(note).trim() : '', [], m.bodyRev];
}
const nameOf = (members, id) => (members || []).find((m) => m.userId === id)?.name || '';
const whoName = (members, v) => (Number.isSafeInteger(v) ? nameOf(members, v) : String(v || ''));
// 이름이 같은 사람이 있으면 역할까지 보고 고르게, 이름 아래에 역할을 함께 보여요.
const personOption = (t) => (m) => ({ value: m.userId, label: m.name, hint: roleLabel(m.role, t) || undefined });

/** 선택지 한 줄: 이름표와 글, 그 안으로 하면 무엇이 달라지는지는 아래 회색 줄. */
function OptionText({ o }) {
  const { t } = useT();
  return (
    <span className="consult-option-text">
      <span><b>{t('flow.consult.option', { label: o.label })}</b> <span className="selectable">{o.text}</span></span>
      {o.impact && <span className="consult-impact">{t('flow.consult.impact')}: <span className="selectable">{o.impact}</span></span>}
    </span>
  );
}

const optionsOf = (list) => (list || []).map((o) => ({ text: o.text || '', impact: o.impact || '' }));

/** 협의 요청 초안 카드. 정할 사람이 비어 있으면(emptySeat) 받을 사람을 고르기 전에는 보낼 수 없어요. 혼자(solo)·나뿐(self)이면 받는 사람은 나예요. */
export function ConsultDraft({ roomId, draft, flow, members = [], me, api, onToast, onFlowState, onFlowReload }) {
  const { t } = useT();
  const saved = consultDrafts.get(draft.id); // 채널을 옮기거나 칸을 닫았다 와도 고치던 글이 남게
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(!!saved?.editing);
  const [issue, setIssue] = useState(saved?.issue ?? draft.issue ?? '');
  const [why, setWhy] = useState(saved?.why ?? draft.why ?? '');
  const [options, setOptions] = useState(() => saved?.options ?? optionsOf(draft.options));
  const [picked, setPicked] = useState(saved?.picked ?? null);
  const [due, setDue] = useState(saved?.due ?? '');
  const [dueError, setDueError] = useState('');
  useEffect(() => { consultDrafts.set(draft.id, { roomId, issue, why, options, picked, due, editing }); }, [draft.id, roomId, issue, why, options, picked, due, editing]);
  useEffect(() => { setDueError(''); }, [due]);
  const rpc = api || (typeof window !== 'undefined' ? window.room : null);
  const choosable = (members || []).filter((m) => !m.disabled && m.userId !== me?.id);
  // 받는 사람이 나(내 "@나" 목록)인 초안: 이 단계를 정할 사람이 나뿐이거나(self), 고를 다른 구성원이 없어요(혼자 채널·빈 자리). 메인의 sendConsult 판정과 같아요.
  // 혼자일 때 만든 초안이라도 그사이 다른 구성원이 들어왔으면 예전처럼 받을 사람을 골라요. self 는 다른 구성원이 있으면 받는 사람을 바꿀 수 있어요.
  const toMe = (draft.self === true && !draft.emptySeat) || (!choosable.length && (draft.solo === true || draft.emptySeat === true));
  // 고른 사람이 그사이 채널을 나갔으면 다시 골라요
  const chosen = picked !== null && choosable.some((m) => m.userId === picked) ? picked : null;
  const mine = toMe && chosen === null; // 지금 받는 사람이 나
  const suggested = !toMe && !draft.emptySeat && choosable.some((m) => m.userId === draft.to) ? draft.to : null;
  const to = chosen ?? suggested;
  const seatEmpty = !mine && to === null;
  const edited = issue !== (draft.issue || '') || why !== (draft.why || '') || JSON.stringify(options) !== JSON.stringify(optionsOf(draft.options));
  const ready = !!issue.trim() && options.length >= 2 && options.every((o) => o.text.trim());
  const labeled = options.map((o, i) => ({ ...o, label: 'ABC'[i] }));

  async function call(key, fn) {
    setBusy(key);
    try {
      const r = await fn();
      consultDrafts.delete(draft.id);
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r); else onFlowReload?.();
    } catch (e) {
      onToast?.(errorText(e, t), null, 'error');
      if (e?.code === 'stale_consult' || e?.code === 'consult_changed') onFlowReload?.();
    } finally {
      setBusy('');
    }
  }
  const send = () => {
    if (!mine && duePassed(due)) { setDueError(duePassedNote()); return; } // 자정을 넘겨 지난 기한이 된 것까지(질문 입력칸과 같게)
    call('send', () => rpc?.flowConsultSend?.(roomId, ...consultSendArgs(draft, { to: mine ? null : to, due: mine ? '' : due, edits: edited ? { issue, why, options } : null })));
  };
  const discard = () => call('discard', () => rpc?.flowConsultDiscard?.(roomId, draft.id));
  const hint = draft.hint ? C_HINT(t, whoName(members, draft.hint.named), whoName(members, draft.hint.decider)) : '';
  const pickable = [...(toMe ? [{ value: 'me', label: t('flow.panel.me') }] : []), ...choosable.map(personOption(t))];

  return (
    <div id={`consult-${draft.id}`} className="flow-card consult-card" role="group" aria-label={t('flow.consult.draftTitle')}>
      <div className="flow-card-head"><span className="flow-card-kind">{t('flow.consult.draftTitle')}</span></div>
      <div className="consult-row">
        <span className="consult-key" id={`consult-to-${draft.id}`}>{t('flow.consult.pickTo')}</span>
        {toMe && !choosable.length ? <b>{t('flow.panel.me')}</b>
          : <Select size="sm" aria-labelledby={`consult-to-${draft.id}`} value={mine ? 'me' : to} placeholder={t('flow.consult.pickToPlaceholder')} disabled={!!busy} options={pickable} onChange={(v) => setPicked(v === 'me' ? null : v)} />}
      </div>
      {hint && !seatEmpty && <p className="hint consult-hint" role="status">{hint}</p>}
      {editing ? (
        <>
          <label className="mini-label">{t('flow.consult.issue')}<AutoTextarea className="share-input" value={issue} min={42} max={100} maxLength={300} disabled={!!busy} onChange={(e) => setIssue(e.target.value)} /></label>
          <label className="mini-label">{t('flow.consult.why')}<AutoTextarea className="share-input" value={why} min={42} max={100} maxLength={300} disabled={!!busy} onChange={(e) => setWhy(e.target.value)} /></label>
          {labeled.map(({ label, text, impact }, i) => (
            <div key={label} className="consult-option edit">
              <label className="mini-label">{t('flow.consult.optionText', { label })}<AutoTextarea className="share-input" value={text} min={42} max={100} maxLength={200} disabled={!!busy} onChange={(e) => setOptions((cur) => cur.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} /></label>
              <label className="mini-label">{t('flow.consult.optionImpact', { label })}<AutoTextarea className="share-input" value={impact} min={42} max={100} maxLength={200} disabled={!!busy} onChange={(e) => setOptions((cur) => cur.map((x, j) => (j === i ? { ...x, impact: e.target.value } : x)))} /></label>
            </div>
          ))}
        </>
      ) : (
        <>
          {/* 보이는 글이 곧 보내는 글이에요: 고친 뒤 닫아도 고친 글을 보여요(MA4b-06) */}
          <p className="consult-issue selectable">{issue || t('flow.consult.issueEmpty')}</p>
          {why && <p className="consult-why selectable">{why}</p>}
          <ul className="consult-options">{labeled.map((o) => <li key={o.label} className="consult-option"><OptionText o={o} /></li>)}</ul>
          {draft.noGrounds && <p className="hint consult-grounds"><Chip tone="warn">{t('flow.consult.noGrounds')}</Chip></p>}
          {draft.quotes?.length > 0 && <EvidenceChips {...quoteEvidence(draft.quotes, flow?.brief?.sources || [])} id={`cd-${draft.id}`} />}
        </>
      )}
      {!mine && <div className="consult-row"><span className="consult-key">{t('flow.consult.due')}</span><DuePick value={due} onChange={setDue} disabled={!!busy} align="left" /></div>}
      {dueError && <p className="hint warn" role="alert">{dueError}</p>}
      <div className="flow-card-actions">
        <button type="button" className="btn text sm" disabled={!!busy} onClick={discard}>{t('flow.consult.discard')}</button>
        <button type="button" className="btn text sm" aria-pressed={editing} disabled={!!busy} onClick={() => setEditing((v) => !v)}>{t(editing ? 'flow.panel.editDone' : 'flow.consult.edit')}</button>
        <BusyButton className="btn primary sm" busy={busy === 'send'} busyText={t('flow.briefUi.sending')} disabled={!!busy || seatEmpty || !ready} onClick={send}>{t('flow.consult.send')}</BusyButton>
      </div>
    </div>
  );
}
// 고른 답 한 줄. name 이 빈 값이면 내가 고른 것이에요.
function answeredText(t, picked, name) {
  if (picked === 'other') return t(name ? 'flow.consult.choseOther' : 'flow.consult.choseOtherMe', { name });
  if (/^[ABC]$/.test(picked || '')) return t(name ? 'flow.consult.chose' : 'flow.consult.choseMe', { name, label: picked });
  return t(name ? 'chat.msg.qs.answered' : 'chat.msg.qs.answeredMe', { who: name });
}
const C_HINT = (t, named, decider) => t('flow.consult.deciderHint', { named, decider });

/** 고를 수 없는 선택지 목록(기다리는 사람·끝난 요청): 고른 안에만 체크. */
function OptionList({ consult, picked = '' }) {
  if (!consult) return null;
  return (
    <ul className={`consult-options${picked ? ' done' : ''}`}>
      {consult.options.map((o) => <li key={o.label} className={`consult-option${o.label === picked ? ' on' : ''}`}>{picked && <span className="consult-mark" aria-hidden="true">{o.label === picked && <Icon.Check size={14} />}</span>}<OptionText o={o} /></li>)}
    </ul>
  );
}

/** 고르는 답: 안마다 한 줄과 "이 중에 없음". 받은 협의 요청(ConsultAnswer)과 내가 정할 것(FlowPanel ResultCard)이 같이 써요. */
export function ConsultPick({ name, options, choice, note, disabled = false, onChoice, onNote }) {
  const { t } = useT();
  const row = (value, body) => (
    <label key={value} className={`consult-choice${choice === value ? ' on' : ''}`}>
      <input type="radio" name={name} value={value} checked={choice === value} disabled={disabled} onChange={() => onChoice(value)} />{body}
    </label>
  );
  return <>
    {options.map((o) => row(o.label, <OptionText o={o} />))}
    {row('other', <span className="consult-option-text">{t('flow.consult.other')}</span>)}
    {choice === 'other' && <AutoTextarea className="share-input" autoFocus value={note} min={42} max={100} maxLength={500} disabled={disabled} placeholder={t('flow.consult.otherReason')} aria-label={t('flow.consult.otherReason')} onChange={(e) => onNote(e.target.value)} />}
  </>;
}

/** 내가 정할 것에 남길 답: 고른 안의 이름과 글, "이 중에 없음"이면 적은 글. 아직 고르지 않았으면 빈 값. */
export function ownChoiceText(t, options, choice, note = '') {
  if (choice === 'other') return String(note).trim();
  const o = (options || []).find((x) => x.label === choice);
  return o ? `${t('flow.consult.option', { label: o.label })} · ${o.text}` : '';
}

/**
 * 받은 협의 요청 질문 카드 안의 답 칸. 선택지는 이 칸이 보여 줘요(글에서는 뺌, lib/consultView.js consultLead).
 * props: m(질문 글: meta.consult·meta.dueAt·targetUserId·authorId), user, members, state('open'|'answered'|'closed'), picked(고른 답 'A'|'B'|'C'|'other', 모르면 빈 값), opinion({share,memo} 받는 사람의 봇 참고 의견),
 *        canPost(이 채널에 글을 쓸 수 있는지), initial({choice,note}: 첫 값), now(기한 비교 시각, 기본 지금).
 */
export function ConsultAnswer({ roomId, m, user, members = [], state = 'open', picked = '', opinion = null, initial = null, reaskPending = false, canPost = true, now = Date.now(), api, onToast, onFlowState, onFlowReload, onReload }) {
  const { t } = useT();
  const memoKey = `${roomId}:${m?.id}`;
  const memo = consultAnswers.get(memoKey);
  const kept = memo && memo.rev === m?.bodyRev ? memo : null; // 요청이 수정됐으면 앞서 고른 답은 버려요
  const [choice, setChoice] = useState(initial?.choice || kept?.choice || '');
  const [note, setNote] = useState(initial?.note || kept?.note || '');
  const [busy, setBusy] = useState('');
  const [sent, setSent] = useState(false); // 답이 올라갔지만 판정 알림이 아직 오지 않은 동안: 단추를 다시 누르지 않게
  const [menuAt, setMenuAt] = useState(null);
  const [askTo, setAskTo] = useState(null); // 다시 물을 사람(확인 창)
  const rpc = api || (typeof window !== 'undefined' ? window.room : null);
  const consult = consultOf(m);
  const closed = state === 'closed' || m?.meta?.closedByServer === true;
  const asker = user?.id === m?.authorId;
  const reasking = closed && asker && reaskPending; // 닫았지만 새 요청이 아직 안 나갔어요: 다음 누름이 마저 보내요
  const over = closed || state === 'answered';
  useDue(over ? null : m?.meta?.dueAt); // 열어 둔 채 기한이 지나면 다시 그려 '기한이 지났어요'와 다시 묻기가 나와요(아래 overdue)
  useEffect(() => {
    if (over || (!choice && !note)) consultAnswers.delete(memoKey);
    else consultAnswers.set(memoKey, { roomId, rev: m?.bodyRev, choice, note });
  }, [memoKey, roomId, m?.bodyRev, choice, note, over]);
  if (closed && !reasking) return <><OptionList consult={consult} /><p className="hint consult-closed" role="status">{t('flow.consult.ended')}</p></>;
  const target = m.targetUserId ?? m.meta?.targets?.[0]?.userId;
  const targetName = nameOf(members, target) || m.targetName || shownTargets(m, t)[0].name || '';
  if (state === 'answered') {
    return <><OptionList consult={consult} picked={picked} /><div className="q-state answered" role="status"><Icon.Check size={14} /><span>{answeredText(t, picked, user?.id === target ? '' : targetName)}</span></div></>;
  }
  if (!consult && !reasking) return null;
  const addressee = user?.id === target;
  const due = m.meta?.dueAt ? Date.parse(m.meta.dueAt) : NaN;
  const overdue = Number.isFinite(due) && due < now && !reasking;

  async function reask(person) {
    setBusy('reask');
    try {
      const r = await rpc?.flowConsultReask?.(roomId, m.id, person.userId);
      if (!r?.answered && !r?.closed) onToast?.(t('flow.consult.reaskDone', { name: person.name }));
      onFlowReload?.();
    } catch (e) {
      onToast?.(errorText(e, t), null, 'error');
    } finally {
      setBusy('');
      setAskTo(null);
    }
  }

  if (!addressee) {
    const others = (members || []).filter((x) => !x.disabled && x.userId !== user?.id && x.userId !== target);
    return (
      <div className="consult-answer wait">
        {!reasking && <OptionList consult={consult} />}
        <div className={`q-state${overdue || reasking ? ' warn' : ''}`} role="status">
          <Icon.Clock size={14} /><span>{t(reasking ? 'flow.consult.reaskLeft' : overdue ? 'flow.consult.overdue' : 'flow.consult.waiting', { name: targetName })}</span>
          {asker && canPost && (overdue || reasking) && others.length > 0 && (
            <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menuAt} disabled={!!busy} onClick={(e) => setMenuAt(menuAt ? null : e.currentTarget)}>{t('flow.consult.reask')}<Icon.Down size={12} /></button>
          )}
        </div>
        {menuAt && (
          <Menu anchor={menuAt} width={220} label={t('flow.consult.reaskTo')} onClose={() => setMenuAt(null)}>
            {others.map((x) => <MenuItem key={x.userId} hint={roleLabel(x.role, t) || undefined} onClick={() => { setMenuAt(null); setAskTo(x); }}>{x.name}</MenuItem>)}
          </Menu>
        )}
        {askTo && <Confirm title={t('flow.consult.reaskConfirm', { name: askTo.name })} confirmLabel={t('flow.consult.reaskGo')} danger={false} onClose={() => setAskTo(null)} onConfirm={() => reask(askTo)} />}
      </div>
    );
  }

  async function answer() {
    setBusy('answer');
    try {
      const r = await rpc?.flowConsultAnswer?.(roomId, ...consultAnswerArgs(m, { choice, note }));
      setSent(true);
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r); else onFlowReload?.();
    } catch (e) {
      onToast?.(t(consultAnswerErrorKey(e)), null, 'error');
      if (e?.code === 'question_changed' || e?.code === 'consult_changed') { setChoice(''); setNote(''); onReload?.(); }
      if (e?.code === 'decided') onReload?.(); // 다른 기기에서 먼저 답했거나 닫혔어요
    } finally {
      setBusy('');
    }
  }
  if (sent) return <><OptionList consult={consult} picked={choice} /><div className="q-state answered" role="status"><Icon.Check size={14} /><span>{answeredText(t, choice, '')}</span></div></>;
  if (!canPost) return <OptionList consult={consult} />;
  const needNote = choice === 'other' && !note.trim();
  return (
    <fieldset className="consult-answer" disabled={!!busy}>
      <legend className="sr-only">{t('flow.consult.answerPick')}</legend>
      {opinion && (
        <div className="consult-opinion">
          <b>{t('flow.consult.aiOpinion')}</b>
          {opinion.share && <p className="selectable">{opinion.share}</p>}
          {opinion.memo && <p className="selectable">{opinion.memo}</p>}
        </div>
      )}
      {consult.quotes?.length > 0 && <EvidenceChips {...quoteEvidence(consult.quotes, [], { own: false })} id={`ca-${m.id}`} />}
      <ConsultPick name={`consult-${m.id}`} options={consult.options} choice={choice} note={note} onChoice={setChoice} onNote={setNote} />
      <div className="flow-card-actions">
        <BusyButton className="btn primary sm" busy={busy === 'answer'} busyText={t('flow.briefUi.sending')} disabled={!!busy || !choice || needNote} onClick={answer}>{t('flow.consult.sendAnswer')}</BusyButton>
      </div>
    </fieldset>
  );
}
