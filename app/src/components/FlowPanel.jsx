import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AutoTextarea, Avatar, BusyButton, Chip, Confirm, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, FailRow, RetryButton, Select, Toggle, WorkSpin } from '../ui.jsx';
import StageAssignment, { StageAsk } from './StageAssignment.jsx';
import { pastOwnerName } from '../lib/stageAssignment.js';
import RelayOriginalFold from './RelayOriginalFold.jsx';
import { RoomReferenceLink } from './RoomLink.jsx';
import { BriefCheck, EvidenceChips } from './FlowBrief.jsx';
import { DIRECTION_REVISE_EVENT } from './FlowDirection.jsx';
import { CERTAINTY_HELP, CERTAINTY_LABEL, cardDone, cardNote, cardPlan, cardWhy, waitRows } from '../lib/flowBrief.js';
import { Markdown } from '../lib/markdown.jsx';
import { num, clock, supportsAgentWork } from '../lib/format.js';
import { agentAiOf } from '../lib/agentSettings.js';
import { useT } from '../lib/i18n.jsx';
import { shownName, shownTargets } from '../../core/displayNames.mjs';
import { lockedText } from '../lib/locked.js';
import { mergeTaskEdit } from '../lib/taskEdit.js';
import { sentenceLines } from '../lib/lines.js';
import { useReread } from '../lib/useReread.js';
import { roomStages, stageRoles, canActOnStage, taskCreator, roleLabel, stageLabelOf } from '../lib/stages.js';
import { askableMembers } from '../../core/botName.mjs';
import { queuedStarts, flowStartText, startHeld } from '../../core/flowStart.mjs';
import { messageText } from '../../core/l10n.mjs';
import { CarryChoice, openFlowResult, pickStartFolder, startFlowTask } from './FlowStartRow.jsx';
import AdvanceConfirm from './AdvanceConfirm.jsx';
import { ConsultPick, ownChoiceText } from './ConsultCard.jsx';
import { forgetKept, keptTexts, planDrafts, resultDrafts, useKept } from '../lib/flowDrafts.js';
import { toggleCheck } from '../lib/taskCheck.js';
import {
  STAGE_STATE, TASK_STATUS, advanceInfo, advanceView, canApprovePlan, canStartWithAi, cleanTaskTitle, judgeInfos, judgeLine, personLine,
  questionLine, stageHint, stageKind,
  stageState, stageTasks, statusMoves, taskCounts, TASK_TITLE_LIMIT,
  approvableResults, bulkApproveText, advanceFailure, checkLists, assignedLine, canDeclineTask, canRecallTask, objectJosa, claimLines, claimView,
  notReadyText, heldLineText, heldStopped, heldText,
} from '../lib/flow.js';

// ---------- 확인할 것: AI가 제안한 할 일, AI가 끝낸 일의 결과

function CardHead({ kind, sub, at, children }) {
  return (
    <div className="flow-card-head">
      <span className="flow-card-kind">{kind}</span>
      <span className="flow-card-sub">{sub}</span>
      {at && <time>{clock(at)}</time>}
      {children}
    </div>
  );
}

function Memo({ text }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <>
      <button type="button" className="memo-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {<Icon.Chevron open={open} size={12} />}{t('flow.panel.memo')}
      </button>
      {open && <Markdown text={text} className="ai-text memo" />}
    </>
  );
}

function ConditionAnswer({ roomId, entry, onToast, onDone, disabled }) {
  const { t } = useT();
  const conditions = entry.held || [];
  const [selected, setSelected] = useState(0);
  // 조건마다 쓰던 답을 따로 둡니다(다른 조건을 골랐다 돌아와도 쓰던 글이 남게). 쓰지 않은 조건은 저장된 답을 보입니다.
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const current = conditions[selected] || '';
  const saved = (entry.conditionAnswers || []).find(item => item.condition === current);
  const answer = Object.hasOwn(drafts, current) ? drafts[current] : saved?.answer || '';
  const setAnswer = text => setDrafts(d => ({ ...d, [current]: text }));

  if (!conditions.length) return null;

  async function submit() {
    const text = answer.trim();
    if (!current || !text || busy || disabled) return;
    setBusy(true);
    try {
      const state = await window.room.flowAnswerPlan(roomId, entry.id, current, text);
      onDone?.(state);
    } catch (error) {
      onToast(error.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }

  return <div className="flow-condition-answer" role="group" aria-label={t('flow.panel.cond.group')}>
    <p className="hint">{t('flow.panel.cond.mineOnly')}</p>
    {conditions.length > 1 ? <><label className="flow-condition-label" htmlFor={`condition-${entry.id}`}>{t('flow.panel.cond.pick')}</label>
    <Select id={`condition-${entry.id}`} className="flow-condition-select" value={selected} disabled={busy} onChange={setSelected} options={conditions.map((condition, index) => ({ value: index, label: heldLineText(condition) }))} /></> : <p className="selectable">{heldLineText(current)}</p>}
    <AutoTextarea className="share-input flow-condition-input" value={answer} disabled={busy} min={48} max={160} maxLength={4000}
      aria-label={t('flow.panel.cond.answerLabel')} placeholder={t('flow.panel.cond.placeholder')} onChange={event => setAnswer(event.target.value)} />
    <BusyButton className="btn sm primary" busy={busy} busyText={t('flow.panel.cond.busy')} disabled={disabled || !current || !answer.trim()} onClick={submit}>{t('flow.panel.cond.submit')}</BusyButton>
  </div>;
}

// 질문 목록: 승인하면 그 구성원에게 내 AI 이름으로 올라가요. 하나씩 뺄 수 있어요.
// offline: 지금 앱이 꺼져 있는 구성원 번호(그 사람에게 가는 질문 옆에 "앱이 꺼져 있어요"를 붙임. 뺄지는 사람이 정함)
function QuestionList({ list, onRemove, label, offline = null, disabled = false, recipients, onRecipient }) {
  const { t } = useT();
  if (!list.length) return null;
  return (
    <div className="flow-qs">
      <div className="mini-label">{label}</div>
      <ul>
        {list.map((q) => (
          <li key={q.k}>
            <span className="flow-q-text selectable">{questionLine(q)}</span>
            {recipients && onRecipient && <PlanPerson people={recipients} value={q.to} missingName={q.toName}
              label={t('flow.panel.q.pickRecipient', { text: q.text })} disabled={disabled} onChange={person => onRecipient(q.k, person)} />}
            {offline?.has(q.to) && <Chip tone="warn">{t('flow.panel.q.offline')}</Chip>}
            <IconButton disabled={disabled} label={t('flow.panel.q.remove', { name: q.toName || t('flow.panel.someone') })} onClick={() => onRemove(q.k)}><Icon.Close size={12} /></IconButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

// 고친 글이 있을 때만 한 번 묻고 버리는 글자 단추(고치지 않았으면 바로, MA4a-08)
function DiscardButton({ edited, children, onDiscard, ...props }) {
  const { t } = useT();
  const [asking, setAsking] = useState(false);
  return <>
    <button type="button" className="btn text sm" {...props} onClick={() => (edited ? setAsking(true) : onDiscard())}>{children}</button>
    {asking && <Confirm title={t('flow.panel.discardAsk')} danger confirmLabel={t('flow.panel.discard')} onClose={() => setAsking(false)} onConfirm={async () => { setAsking(false); await onDiscard(); }} />}
  </>;
}

// 서버가 받았는지 모르게 끝난 승인·공유(응답만 끊김): 앱이 같은 요청 번호로 스스로 확인해요(D-24). 세 번 묻고도 모르면 그때만 [다시 확인]을 보여요.
const CHECK_WAITS = [0, 3e3, 10e3];
function useAutoCheck(pending, check) {
  const [asked, setAsked] = useState(false); // 스스로 확인하지 못해 [다시 확인]을 보이는 중
  const run = useRef(check);
  run.current = check;
  useEffect(() => {
    setAsked(false);
    if (!pending) return undefined;
    let live = true;
    let timer = 0;
    const go = (i) => { timer = setTimeout(async () => {
      const ok = await run.current();
      if (!live || ok) return;
      if (i + 1 < CHECK_WAITS.length) go(i + 1); else setAsked(true);
    }, CHECK_WAITS[i]); };
    go(0);
    return () => { live = false; clearTimeout(timer); };
  }, [pending]);
  return asked;
}

const withKeys = (list) => (list || []).map((x, k) => ({ ...x, k }));
const sourceLabel = (it, t) => it.sourceAnswer ? t('flow.panel.src.answer') : it.sourceReported ? t('flow.panel.src.reported') : it.sourceTool ? t('flow.panel.src.tool') : t('flow.panel.src.doc');

// 내 AI가 제안한 할 일: 항목마다 제목을 고치거나 뺄 수 있고, [승인]하면 방에 올라갑니다.
// mates: 나눠 맡길 수 있는 같은 역할 구성원(내가 맡았거나 아직 아무도 맡지 않았을 때). 있으면 항목마다 맡을 사람을 고릅니다(기본은 AI의 제안).
// onDone: 처리에 성공한 뒤 흐름 상태를 다시 읽습니다. 바뀐 상태 알림이 오지 않아도 카드가 "올리는 중"에 머물지 않게, 읽은 뒤에는 단추를 풉니다(다른 카드도 같음).
// 작성 중인 검토본(planDrafts·resultDrafts)은 이 창에서만 유지합니다. 방·계정 자료를 비우면 함께 지웁니다(lib/flowDrafts.js 의 clearPlanDrafts).

function PlanPerson({ people, value, missingName, self, label, disabled, onChange }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const who = people.find(p => p.userId === value);
  const missing = value != null && !who;
  const shown = who?.name || (missing ? t('flow.panel.reselect', { name: missingName || t('flow.panel.someoneLead') }) : self ? t('flow.panel.me') : t('flow.panel.pickRecipient'));
  return <div className="flow-plan-person">
    {/* 읽어 주는 이름에도 지금 고른 사람을 넣습니다(aria-label 이 단추 글자를 가리므로). */}
    <button type="button" className="btn sm" aria-label={`${label}: ${shown}`}
      aria-haspopup="menu" aria-expanded={!!anchor} disabled={disabled} onClick={e => setAnchor(e.currentTarget)}>
      {shown} <Icon.Down size={12} />
    </button>
    {anchor && !disabled && <Menu anchor={anchor} width={210} onClose={() => setAnchor(null)}>
      {self && <MenuItem checked={value == null} onClick={() => { onChange(null); setAnchor(null); }}>{t('flow.panel.me')}</MenuItem>}
      {people.map(p => <MenuItem key={p.userId} checked={p.userId === value} hint={people.some(other => other.userId !== p.userId && other.name === p.name) ? p.email || roleLabel(p.role, t) : roleLabel(p.role, t) || p.email} onClick={() => { onChange(p); setAnchor(null); }}>{p.name}</MenuItem>)}
    </Menu>}
  </div>;
}

// 할 일마다 한 줄(제목·까닭·근거·완료 기준)이고, 처음부터 모두 골라져 있어 [n개 승인] 한 번으로 등록해요(DM-92). 뺄 것은 왼쪽 체크를 풀고,
// 고치기·질문·나중에는 줄 끝 ⋯ 에 있어요. 자료가 모자라거나 이미 같은 할 일이 있는 줄은 골라 두지 않아요. 다른 사람을 기다리는 것은 접힌 "기다리는 것"에 둬요.
const taskKey = (title) => cleanTaskTitle(title).toLocaleLowerCase();
const openTasksOf = (tasks, stageId) => new Map((tasks || []).filter((task) => task.stageId === stageId && !task.locked && ['todo', 'doing', 'waiting'].includes(task.status)).map((task) => [taskKey(task.title), task]));
/** 처음 골라 두는 할 일(번호 k). */
export const firstPicks = (items, existing) => items.filter((it) => it.certainty !== 'missing' && !it.reviewStale && !existing.has(taskKey(it.title))).map((it) => it.k);
function PlanCard({ entry, roomId, tasks, mates = [], recipients, offline, onToast, onDone }) {
  const { t } = useT();
  const cards = cardPlan(entry);
  const existing = openTasksOf(tasks, entry.stageId);
  const [draft, setDraft] = useState(() => planDrafts.get(entry.id) || { items: withKeys(entry.items), questions: withKeys(entry.questions), picked: firstPicks(withKeys(entry.items), existing), later: [] });
  const [editing, setEditing] = useState(null); // ⋯ 의 [수정]을 누른 할 일
  const [menu, setMenu] = useState(null); // 줄 끝 ⋯ 메뉴 { k, anchor }
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useRef(null);
  const nextKey = useRef(Math.max(0, ...draft.items.map(x=>x.k), ...draft.questions.map(x=>x.k)) + 1);
  const focusKey = useRef(null);
  const pending = !!entry.publishPending;
  const locked = busy || pending;
  const items = pending ? withKeys(entry.items) : draft.items;
  const questions = pending ? withKeys(entry.questions) : draft.questions;
  const picked = draft.picked || [];
  const later = pending ? [] : draft.later || [];
  const [leaving, setLeaving] = useState(false); // 고르지 않은 할 일이 있는데 [n개 승인]을 눌러 한 번 묻는 중
  // 고친 글·더한 줄이 있는지(체크를 풀거나 나중에로 미룬 것은 아님): 있으면 닫기 전에 한 번 물어요
  const edited = !pending && [[[...draft.items, ...later], entry.items], [draft.questions, entry.questions]].some(([rows, base]) => rows.some((x) => {
    const was = base?.[x.k];
    return was ? (was.title ?? was.text) !== (x.title ?? x.text) || (was.note || '') !== (x.note || '') || (was.ownerId ?? null) !== (x.ownerId ?? null) || (was.to ?? null) !== (x.to ?? null) : !!(x.title || x.text || '').trim();
  }));
  // 등록할 할 일: 체크한 줄만
  const sending = pending ? items : items.filter(item => picked.includes(item.k));
  const hasWait = !!entry.held?.length;
  const ok = canApprovePlan(sending, questions) &&
    sending.every(item => item.ownerId == null || mates.some(p => p.userId === item.ownerId)) &&
    questions.every(q => q.text.trim() && recipients.some(p => p.userId === q.to));
  // 승인할 수 없을 때 까닭(단추 아래에 보임). 하나도 고르지 않았으면 꺼진 단추로 충분해요.
  const blockedWhy = pending || ok || (items.length && !sending.length && !questions.length) ? ''
    : !items.length && !questions.length ? t('flow.panel.why.empty')
    : !sending.every(item => item.ownerId == null || mates.some(p => p.userId === item.ownerId)) ? t('flow.panel.why.ownerGone')
    : !questions.every(q => q.text.trim() && recipients.some(p => p.userId === q.to)) ? t('flow.panel.why.question')
    : t('flow.panel.why.check');
  useLayoutEffect(() => {
    if (focusKey.current) {
      form.current?.querySelector(`[data-plan-input="${focusKey.current}"]`)?.focus();
      focusKey.current = null;
    }
  }, [draft]);

  useEffect(() => {
    if (!pending) return;
    // 다른 창에서 먼저 보낸 경우에도 승인 당시 편집본을 복구해야 합니다.
    const submitted = {items:withKeys(entry.items), questions:withKeys(entry.questions), picked:[], later:[]};
    planDrafts.delete(entry.id);
    setDraft(submitted);
    nextKey.current = Math.max(0, submitted.items.length, submitted.questions.length);
  }, [pending, entry.id]); // 같은 전송을 확인하는 동안 검토본은 고정됩니다.

  function update(next) {
    planDrafts.set(entry.id, { ...next, roomId });
    setDraft(next);
  }
  function change(field, rows) {
    update({...draft, [field]:rows});
  }
  function patch(field, key, fields) {
    change(field, draft[field].map(row => row.k === key ? {...row, ...fields} : row));
  }
  function add(field, text = '') {
    const k = nextKey.current++;
    focusKey.current = field + k;
    const row = field === 'items' ? {title:'', note:''} : {text, to:recipients.length === 1 ? recipients[0].userId : null};
    // 새로 더한 할 일은 바로 수정 칸으로 열고 등록 대상에 넣습니다.
    if (field === 'items') setEditing(k);
    update({...draft, [field]:[...draft[field], {k, ...row}], ...(field === 'items' ? {picked:[...picked, k]} : {})});
  }
  const togglePick = k => change('picked', picked.includes(k) ? picked.filter(x => x !== k) : [...picked, k]);
  const putOff = it => update({...draft, items:draft.items.filter(x => x.k !== it.k), picked:picked.filter(x => x !== it.k), later:[...later, it]});
  const bringBack = it => update({...draft, items:[...draft.items, it], later:later.filter(x => x.k !== it.k)});

  async function resolve(action) {
    setBusy(true);
    try {
      const edited = action === 'approve' ? {
        items:sending.map(i => ({title:cleanTaskTitle(i.title),note:i.note || '', ...(i.ownerId ? {ownerId:i.ownerId} : {})})),
        questions:questions.map(q => ({to:q.to,text:q.text.trim()})),
      } : undefined;
      const result = await window.room.flowResolvePlan(roomId, entry.id, action, edited);
      if (!result?.unposted) planDrafts.delete(entry.id); // 올라가지 않았으면(unposted) 카드가 까닭과 함께 그대로 남아요
      await onDone?.();
    } catch (e) {
      onToast(e.message, null, 'error');
      await onDone?.(); // 다른 기기에서 먼저 처리했거나 단계가 넘어갔으면 카드가 바로 지금 상태로
    } finally {
      setBusy(false);
    }
  }

  // 받았는지 모르는 승인은 앱이 스스로 확인해요. 확인하는 동안 카드는 잠기고, 모르는 채로 끝나면 [다시 확인]
  const recheck = async () => {
    try { await window.room.flowResolvePlan(roomId, entry.id, 'check'); await onDone?.(); return true; } catch { return false; }
  };
  const unknown = useAutoCheck(pending && !busy, recheck);

  const owner = (it, i) => (mates.length > 0 || it.ownerId) && <div className="flow-item-owner-row"><span>{t('flow.panel.owner')}</span><PlanPerson people={mates} value={it.ownerId} missingName={it.ownerName} self label={t('flow.panel.ownerOf', { n: i + 1 })}
    disabled={locked} onChange={p => patch('items',it.k,{ownerId:p?.userId,ownerName:p?.name})} /></div>;
  const source = it => it.sourceQuote && (
    <details className="flow-source">
      <summary><Icon.Chevron size={12} />{sourceLabel(it, t)}</summary>
      <blockquote className="selectable">{it.sourceQuote}</blockquote>
      {it.sourceUrl && <RoomReferenceLink url={it.sourceUrl} />}
    </details>
  );
  const waits = cards ? waitRows(entry) : [];
  const cardList = <ul className="flow-items plan-cards">
    {items.map((it, i) => {
      const on = pending || picked.includes(it.k);
      const open = editing === it.k && !locked;
      const overlap = existing.get(taskKey(it.title));
      const why = cards ? cardWhy(it) : cardNote(it);
      const done = cardDone(it);
      const act = (fn) => () => { setMenu(null); fn(); };
      return <li key={it.k} className={`plan-card${on ? ' on' : ''}`}>
        <button type="button" className={`plan-pick${on ? ' on' : ''}`} role="checkbox" aria-checked={on} disabled={locked || !cleanTaskTitle(it.title)}
          aria-label={t('flow.panel.pickItem', { title: it.title || t('flow.panel.untitled') })} onClick={() => togglePick(it.k)}>{on && <Icon.Check size={12} />}</button>
        <div className="plan-card-body">
        {open ? <>
          <input className="flow-item-title" data-plan-input={'items'+it.k} value={it.title} maxLength={TASK_TITLE_LIMIT} aria-label={t('flow.panel.itemTitle', { n: i + 1 })} placeholder={t('flow.panel.itemTitlePh')} onChange={e => patch('items',it.k,{title:e.target.value})}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); setEditing(null); } }} />
          <AutoTextarea className="share-input" value={it.note || ''} min={42} max={180} maxLength={2000}
            placeholder={t('flow.panel.notePh')} aria-label={t('flow.panel.itemNote', { n: i + 1 })} onChange={e => patch('items',it.k,{note:e.target.value})} />
          <button type="button" className="btn sm plan-edit-done" onClick={() => setEditing(null)}>{t('flow.panel.editDone')}</button>
        </> : <>
          <span className="plan-card-title selectable">{it.title || t('flow.panel.untitled')}</span>
          {why && <p className="plan-card-why selectable">{why}</p>}
          {it.evidence?.length ? <EvidenceChips sources={entry.sources} items={it.evidence} id={`ev-${entry.id}-${it.k}`} /> : source(it)}
          {done && <p className="plan-card-done selectable"><b>{t('flow.panel.doneCriteria')}</b> {done}</p>}
          {it.certainty && it.certainty !== 'doc' && <p className={`plan-card-from${it.certainty === 'missing' ? ' warn' : ''}`} title={CERTAINTY_HELP[it.certainty]}>{CERTAINTY_LABEL[it.certainty]}</p>}
          {it.reviewStale && <p className="plan-card-from warn">{t('flow.review.staleTask')}</p>}
        </>}
        {overlap && <p className="hint warn">{t('flow.panel.overlap', { owner: overlap.ownerName || t('flow.panel.someone'), status: TASK_STATUS[overlap.status] })}</p>}
        {owner(it, i)}
        </div>
        {!pending && !open && <IconButton label={t('flow.panel.itemMore', { title: it.title || t('flow.panel.untitled') })} aria-haspopup="menu" aria-expanded={menu?.k === it.k} active={menu?.k === it.k} disabled={locked}
          onClick={(e) => setMenu(menu?.k === it.k ? null : { k: it.k, anchor: e.currentTarget })}><Icon.More size={16} /></IconButton>}
        {menu?.k === it.k && <Menu anchor={menu.anchor} align="right" width={200} label={t('flow.panel.itemMore', { title: it.title || t('flow.panel.untitled') })} onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={16} />} onClick={act(() => setEditing(it.k))}>{t('flow.panel.edit')}</MenuItem>
          {recipients.length > 0 && <MenuItem icon={<Icon.Question size={16} />} disabled={questions.length >= 2} hint={questions.length >= 2 ? t('flow.panel.questionLimit') : undefined} onClick={act(() => add('questions', `${t('flow.start.title', { title: cleanTaskTitle(it.title) })} `))}>{t('flow.panel.ask')}</MenuItem>}
          <MenuItem icon={<Icon.Clock size={16} />} onClick={act(() => putOff(it))}>{t('flow.panel.later')}</MenuItem>
        </Menu>}
      </li>;
    })}
  </ul>;
  const fields = <div className="flow-plan-form" ref={form}>
    {entry.reason && <p className="approval-reason warn">{sentenceLines(entry.reason)}</p>}
    {cardList}
    {later.length > 0 && <details className="flow-fold">
      <summary><Icon.Chevron size={12} />{t('flow.panel.laterSummary', { n: later.length })}</summary>
      <ul>{later.map(it => <li key={it.k}><span className="selectable">{it.title}</span><button type="button" className="link-btn" disabled={locked} onClick={() => bringBack(it)}>{t('flow.panel.putBack')}</button></li>)}</ul>
    </details>}
    {!pending && <button className="link-btn flow-plan-add" type="button" disabled={busy || items.length >= 20} onClick={() => add('items')}><Icon.Plus size={14}/>{t('flow.panel.addTask')}</button>}
    {(questions.length > 0 || recipients.length > 0) && <div className="flow-plan-questions">
      {questions.length > 0 && <div className="mini-label">{t('flow.panel.questionsLabel')}</div>}
      {questions.map((q,i) => <div key={q.k} className="flow-plan-question">
        <div className="flow-item-row">
          <PlanPerson people={recipients} value={q.to} missingName={q.toName} label={t('flow.panel.qRecipient', { n: i + 1 })} disabled={locked} onChange={p=>patch('questions',q.k,{to:p.userId,toName:p.name})} />
          {offline?.has(q.to) && <Chip tone="warn">{t('flow.panel.offlineChip')}</Chip>}
          <IconButton label={t('flow.panel.qRemove', { n: i + 1 })} disabled={locked} onClick={() => change('questions',questions.filter(x=>x.k!==q.k))}><Icon.Close size={12}/></IconButton>
        </div>
        <AutoTextarea className="share-input" data-plan-input={'questions'+q.k} aria-label={t('flow.panel.qContent', { n: i + 1 })} placeholder={t('flow.panel.qPh')} value={q.text} disabled={locked} maxLength={2000} min={42} max={150} onChange={e=>patch('questions',q.k,{text:e.target.value})} />
      </div>)}
      {!pending && !!recipients.length && <button className="link-btn" type="button" disabled={busy || questions.length >= 2} title={questions.length >= 2 ? t('flow.panel.questionLimit') : undefined} onClick={()=>add('questions')}><Icon.Plus size={14}/>{t('flow.panel.addQuestion')}</button>}
    </div>}
    {cards ? <>
      {waits.length > 0 && <details className="flow-fold">
        <summary><Icon.Chevron size={12} />{t('flow.panel.waitSummary', { n: waits.length })}</summary>
        <ul>{waits.map((w, i) => <li key={i}><b className="selectable">{w.title}</b>{(w.who || w.what) && <span className="flow-fold-sub selectable">{[w.who, w.what].filter(Boolean).join(' · ')}</span>}</li>)}</ul>
      </details>}
      {!!entry.notes?.length && <details className="flow-fold">
        <summary><Icon.Chevron size={12} />{t('flow.panel.droppedSummary', { n: entry.notes.length })}</summary>
        <ul>{entry.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      </details>}
    </> : <>
      {!!entry.held?.length && <div className="flow-notes"><div className="mini-label">{t('flow.panel.held')}</div><ul>{entry.held.map((n,i)=><li key={i}>{heldLineText(n)}</li>)}</ul></div>}
      {!!entry.notes?.length && <div className="flow-notes"><div className="mini-label">{t('flow.panel.excluded')}</div><ul>{entry.notes.map((n,i)=><li key={i}>{n}</li>)}</ul></div>}
    </>}
    <Memo text={entry.memo}/>
  </div>;
  const rest = items.length - sending.length + later.length; // 등록하지 않는 할 일 수(제안이 끝나면 함께 사라짐)
  const actions = <div className="flow-card-actions">
      {leaving && <Confirm title={t('flow.panel.leaveRest', { n: sending.length, rest })} danger={false} confirmLabel={t('flow.panel.leaveRestGo', { n: sending.length })} onClose={() => setLeaving(false)} onConfirm={async () => { setLeaving(false); await resolve('approve'); }} />}
      {blockedWhy && <p className="hint flow-card-hint" role="status">{blockedWhy}</p>}
      {!pending && <DiscardButton edited={edited} disabled={busy} onDiscard={() => resolve('decline')}>{hasWait ? t('flow.panel.closeSuggestion') : t('flow.panel.markNone')}</DiscardButton>}
      <BusyButton className="btn primary sm" busy={busy || (pending && !unknown)} busyText={pending ? t('flow.panel.checkingBusy') : t('flow.panel.adding')} disabled={!pending && !ok} onClick={()=>(!pending && rest > 0 ? setLeaving(true) : resolve(pending ? 'check' : 'approve'))}>{pending ? t('flow.panel.recheck') : sending.length ? t('flow.panel.addApproved', { n: sending.length }) : questions.length ? t('flow.panel.sendQuestions') : t('flow.panel.approve')}</BusyButton>
  </div>;
  return <div className="flow-card" role="group" aria-label={t('flow.panel.review')}>
    <CardHead kind={t('flow.panel.suggestion')} sub={t('flow.panel.stageSub', { stage: stageLabelOf({ label: entry.stageLabel }, t) })} at={entry.at}>
      <button type="button" className="link-btn" aria-label={t('flow.panel.expandLabel')} aria-haspopup="dialog" onClick={() => setExpanded(true)}>{t('flow.panel.expand')}</button>
    </CardHead>
    {expanded ? createPortal(
      // 넓게 보기: 고친 내용은 카드(이 컴포넌트)에 남으므로 창을 닫아도 잃지 않습니다. 바깥 누르기·Esc 에 "쓴 내용이 사라져요"를 묻지 않습니다.
      <Modal title={t('flow.panel.review')} desc={t('flow.panel.stageSub', { stage: stageLabelOf({ label: entry.stageLabel }, t) })} size="plan-review" dirty={false} onClose={() => setExpanded(false)} foot={actions}>
        {fields}
      </Modal>, document.body,
    ) : <>{fields}{actions}</>}
  </div>;
}

// 남이 보낸 질문에 내 AI가 쓴 답: 내가 확인해야 방에 올라갑니다(답을 기다리는 다른 담당자의 일이 멈추지 않게 여기에서 바로 확인).
function AnswerCard({ entry, roomId, onToast, onDone }) {
  const { t } = useT();
  const keep = `answer:${entry.id}`; // 옆 칸을 닫아도 쓰던 글이 남아요
  const [draft, setText] = useKept(keep, roomId);
  const text = draft ?? entry.share ?? '';
  const [busy, setBusy] = useState(false);
  async function resolve(action) {
    setBusy(true);
    try {
      await window.room.aiReview(roomId, entry.id, action, action === 'share' ? { share: text.trim() } : undefined);
      forgetKept(keep);
      await onDone?.();
    } catch (e) {
      onToast(e.message, null, 'error');
      await onDone?.();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flow-card">
      <CardHead kind={t('flow.panel.reply.kind')} sub={t('flow.start.title', { title: entry.title })} at={entry.at} />
      {entry.reason && <p className="approval-reason warn">{sentenceLines(entry.reason)}</p>}
      <AutoTextarea className="share-input" value={text} min={64} max={240} disabled={busy} aria-label={t('flow.panel.reply.label')} onChange={(e) => setText(e.target.value)} />
      <RelayOriginalFold entry={entry} />
      <Memo text={entry.memo} />
      <div className="flow-card-actions">
        <DiscardButton edited={text !== (entry.share || '')} disabled={busy} onDiscard={() => resolve('discard')}>{t('flow.panel.discard')}</DiscardButton>
        <BusyButton className="btn primary sm" busy={busy} busyText={t('flow.panel.sharing')} disabled={!text.trim()} onClick={() => resolve('share')}>{t('flow.panel.approveShare')}</BusyButton>
      </div>
    </div>
  );
}

// 같은 역할 구성원이 나에게 맡긴 할 일: 내가 승인해야 내 AI가 작업합니다(제목·메모를 고쳐 승인할 수 있음). 거절하면 맡긴 사람에게 돌려보냅니다.
function AssignedCard({ entry, roomId, userId, onToast, onFlowState }) {
  const { t } = useT();
  const keep = `assigned:${entry.id}`; // 옆 칸을 닫아도 쓰던 글이 남아요
  const [draft, setDraft] = useKept(keep, roomId); // 고친 값. 고치지 않았으면 늘 최신 요청을 보여요
  const [latest, setLatest] = useState(null); // 누른 순간 이미 바뀌어 있던 요청을 바로 읽은 것(흐름 상태가 오기 전)
  const [changed, setChanged] = useState(false); // 바뀐 것을 모르고 눌러 받지 않음: 바뀐 내용을 보여 준 채 다시 누르게 해요
  const [busy, setBusy] = useState(false);
  const base = latest && latest.revision > (entry.revision ?? -1) ? latest : entry;
  const { title, note, revision } = draft || base;
  const stale = !!draft && base.revision > draft.revision;
  const change = fields => { setChanged(false); setDraft({ title, note, revision, ...fields }); };
  async function refresh() {
    const snap = await window.room.api('GET', `/api/rooms/${roomId}`);
    const task = snap.tasks?.find(item => item.id === entry.id);
    if (!task || task.locked || task.status !== 'todo' || task.ownerId !== userId || taskCreator(task) === userId || task.stageId !== snap.room.stage) {
      onToast(t('flow.panel.assigned.gone'), null, 'note');
      return onFlowState?.(await window.room.flowState(roomId));
    }
    setLatest({ title: task.title, note: task.note || '', revision: task.revision });
    setChanged(true);
  }
  async function resolve(action) {
    if (stale || busy) return;
    setBusy(true);
    try {
      const edited = action === 'approve' ? { title: cleanTaskTitle(title), note } : {};
      if (Number.isSafeInteger(revision)) edited.expectedRevision = revision;
      onFlowState?.(await window.room.flowResolveAssigned(roomId, entry.id, action, edited));
      forgetKept(keep);
    } catch (e) {
      if (e.code === 'task_changed') await refresh().catch((err) => onToast(err.message, null, 'error'));
      else onToast(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flow-card">
      <CardHead kind={t('flow.panel.assigned.kind')} sub={t('flow.panel.assigned.sub', { name: entry.fromName || t('flow.panel.someoneLead') })} at={entry.at} />
      <div className="flow-item-row"><input className="flow-item-title" value={title} maxLength={TASK_TITLE_LIMIT} aria-label={t('flow.panel.assigned.titleLabel')} title={assignedLine(entry)} disabled={busy} onChange={(e) => change({ title: e.target.value })} /></div>
      <AutoTextarea className="share-input" value={note} min={48} max={200} maxLength={2000} disabled={busy} placeholder={t('flow.panel.assigned.noNote')} aria-label={t('flow.panel.assigned.noteLabel')} onChange={(e) => change({ note: e.target.value })} />
      {(stale || changed) && <p className="hint warn" role="alert">{t('flow.panel.assigned.changed')}{stale && <> <button type="button" className="link-btn" disabled={busy} onClick={() => { setDraft(null); setChanged(false); }}>{t('flow.panel.assigned.useLatest')}</button></>}</p>}
      <div className="flow-card-actions">
        <button className="btn danger sm" disabled={busy || stale} onClick={() => resolve('decline')}>{t('flow.panel.decline')}</button>
        <BusyButton className="btn primary sm" busy={busy} busyText={t('flow.panel.processing')} disabled={stale || !cleanTaskTitle(title)} onClick={() => resolve('approve')}>{t('flow.panel.approve')}</BusyButton>
      </div>
    </div>
  );
}

// 내 AI가 끝낸(또는 막힌) 할 일의 결과: 끝낸 결과는 방에 올릴 글을 고칠 수 있고, 막힌 결과는 이유와 올릴 질문을 봅니다.
// locked: [모두 승인]이 도는 동안에는 이 카드의 칸과 단추도 막습니다(같은 결과를 두 번 올리지 않게).
function ResultCard({ entry, consult = null, roomId, recipients, onOpenThread, onToast, onDone, onDirty, onWorking, locked = false }) {
  const { t } = useT();
  const done = entry.outcome === 'done';
  const ask = entry.outcome === 'ask'; // 내 AI가 나에게 물은 것: 여기서 답하면 그 답으로 이어 함
  // 할 일 없이 내게 온 협의(혼자·나뿐인 채널의 "@나"): 이어 할 할 일이 없어요. 답은 내 다음 정리·할 일 제안에 들어가요(할 일·이어 하기를 약속하지 않음).
  const decide = ask && entry.taskId == null && !!entry.consultId;
  const picks = decide && consult?.options?.length ? consult : null; // 안이 있는 질문은 남에게 받은 협의 요청처럼 안을 골라 답해요
  const saved = resultDrafts.get(entry.id);
  const [text, setText] = useState(() => saved?.text ?? entry.share ?? '');
  const [typed, setTyped] = useState(() => saved?.typed ?? '');
  const [choice, setChoice] = useState(() => saved?.choice ?? '');
  const answer = picks ? ownChoiceText(t, picks.options, choice, typed) : typed;
  const [handoff, setHandoff] = useState(() => saved?.handoff ?? entry.handoff ?? '');
  const [qs, setQs] = useState(() => saved?.qs ?? withKeys(entry.questions));
  useEffect(() => {
    if (entry.publishPending) resultDrafts.delete(entry.id);
    else resultDrafts.set(entry.id, {roomId, text, typed, choice, handoff, qs});
  }, [entry.id, entry.publishPending, roomId, text, typed, choice, handoff, qs]);
  const [working, setBusy] = useState(false);
  const unknown = useAutoCheck(!!entry.publishPending && !working, async () => {
    try { await window.room.flowResolveResult(roomId, entry.id, 'check'); await onDone?.(); return true; } catch { return false; }
  });
  const busy = working || locked;
  const readyQuestions = qs.length > 0 && qs.every(q => recipients.some(person => person.userId === q.to));
  // 고치는 중인지([모두 공유]는 고친 글이 있으면 고친 글로 올려요)
  const dirty = text !== (entry.share || '') || handoff !== (entry.handoff || '');
  useEffect(() => { onDirty?.(entry.id, dirty); return () => onDirty?.(entry.id, false); }, [entry.id, dirty, onDirty]);

  async function resolve(action) {
    setBusy(true);
    onWorking?.(entry.id, true);
    try {
      if (entry.publishPending) await window.room.flowResolveResult(roomId, entry.id, 'check');
      else if (action === 'discard') await window.room.flowResolveResult(roomId, entry.id, 'discard');
      else if (ask) await window.room.flowResolveResult(roomId, entry.id, 'answer', { answer: answer.trim().slice(0, 4000) });
      else await window.room.flowResolveResult(roomId, entry.id, 'share', done ? { share: text.trim(), handoff: handoff.trim().slice(0, 4000), ...(entry.basisChanged ? {basisStamp:entry.basis.stamp} : {}) } : { questions: qs.map((q) => ({ to: q.to, text: q.text })) });
      await onDone?.();
    } catch (e) {
      onToast(e.message, null, 'error');
      await onDone?.(); // 거절된 까닭(바뀐 답·이미 처리됨)이 카드에 바로 보이게(MA4a-06)
    } finally {
      setBusy(false);
      onWorking?.(entry.id, false);
    }
  }

  return (
    <div className="flow-card" data-flow-result={entry.id} tabIndex={-1}>
      <CardHead kind={done ? t('flow.panel.result.kindDone') : decide ? t('flow.panel.result.kindDecide') : ask ? t('flow.panel.result.kindAsk') : t('flow.panel.result.kindBlocked')} sub={picks ? '' : t('flow.start.title', { title: entry.title })} at={entry.at} />
      {entry.reason && <p className="approval-reason warn">{sentenceLines(entry.reason)}</p>}
      {done ? (
        <>
          {entry.basis?.lines?.length > 0 && <details className="review-answer-basis" open={!!entry.basisChanged}>
            <summary><Icon.Chevron size={12} />{entry.basisChanged ? t('flow.panel.result.basisChanged') : t('flow.panel.result.basis')}</summary>
            <p className="selectable">{entry.basis.lines.join('\n')}</p>
            {entry.basis.questionIds.map((id, i) => <button type="button" className="link-btn" key={id} onClick={() => onOpenThread?.(id)}>{entry.basis.questionIds.length > 1 ? t('flow.panel.result.viewQuestionN', { n: i + 1 }) : t('flow.panel.result.viewQuestion')}</button>)}
          </details>}
          <div className="mini-label">{t('flow.panel.result.label')}</div>
          <AutoTextarea className="share-input" value={entry.publishPending ? entry.share : text} min={64} max={240} disabled={busy || entry.publishPending} aria-label={t('flow.panel.result.label')} onChange={(e) => setText(e.target.value)} />
          <RelayOriginalFold entry={entry} />
          <div className="mini-label">{t('flow.panel.handoff')}</div>
          <AutoTextarea className="share-input" value={entry.publishPending ? entry.handoff : handoff} min={64} max={320} maxLength={4000} disabled={busy || entry.publishPending} placeholder={t('flow.panel.noHandoff')} aria-label={t('flow.panel.handoffFor')} onChange={(e) => setHandoff(e.target.value)} />
          {entry.evidence && (
            <>
              <div className="mini-label">{t('flow.panel.result.evidence')}</div>
              <p className="flow-blocked selectable">{entry.evidence}</p>
            </>
          )}
        </>
      ) : picks ? (
        <>
          <p className="consult-issue selectable">{picks.issue || entry.title}</p>
          {picks.why && <p className="consult-why selectable">{picks.why}</p>}
          <fieldset className="consult-answer" disabled={busy}>
            <legend className="sr-only">{t('flow.panel.result.decideAnswerLabel')}</legend>
            <ConsultPick name={`own-${entry.id}`} options={picks.options} choice={choice} note={typed} onChoice={setChoice} onNote={setTyped} />
          </fieldset>
        </>
      ) : ask ? (
        <>
          <div className="mini-label">{decide ? t('flow.consult.why') : t('flow.panel.blockedWhy')}</div>
          <p className="flow-blocked selectable">{entry.share || t('flow.panel.result.noReason')}</p>
          <div className="mini-label">{decide ? t('flow.panel.result.decideQuestions') : t('flow.panel.result.areaQuestions')}</div>
          <ul className="flow-ask-list">{(entry.questions || []).map((q, i) => <li key={i} className="selectable">{q.text}</li>)}</ul>
          <AutoTextarea className="share-input" value={typed} min={64} max={240} maxLength={4000} disabled={busy} placeholder={t('flow.panel.result.answerPh')} aria-label={decide ? t('flow.panel.result.decideAnswerLabel') : t('flow.panel.result.answerLabel')} onChange={(e) => setTyped(e.target.value)} />
          {entry.notes?.length > 0 && (
            <div className="flow-notes">
              <div className="mini-label">{t('flow.panel.result.notQuestions')}</div>
              <ul>{entry.notes.map((n, i) => <li key={i} className="selectable">{n}</li>)}</ul>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="mini-label">{t('flow.panel.blockedWhy')}</div>
          <p className="flow-blocked selectable">{entry.share || t('flow.panel.result.noReason')}</p>
          <QuestionList list={entry.publishPending ? withKeys(entry.questions) : qs} label={t('flow.panel.result.toPost')} recipients={recipients} onRecipient={(key, person) => setQs(list => list.map(q => q.k === key ? { ...q, to:person.userId, toName:person.name } : q))}
            disabled={busy || entry.publishPending} onRemove={(k) => setQs((l) => l.filter((x) => x.k !== k))} />
          <RelayOriginalFold entry={entry} />
          {entry.notes?.length > 0 && (
            <div className="flow-notes">
              <div className="mini-label">{t('flow.panel.result.notQuestions')}</div>
              <ul>{entry.notes.map((n, i) => <li key={i} className="selectable">{n}</li>)}</ul>
            </div>
          )}
        </>
      )}
      <Memo text={entry.memo} />
      <div className="flow-card-actions">
        {!entry.publishPending && <DiscardButton edited={dirty || !!answer.trim()} disabled={busy} onDiscard={() => resolve('discard')}>{t('flow.panel.discard')}</DiscardButton>}
        <BusyButton className="btn primary sm" busy={working || (entry.publishPending && !unknown)} busyText={entry.publishPending ? t('flow.panel.checkingBusy') : ask ? t('flow.panel.result.sending') : t('flow.panel.sharing')} disabled={locked || (!entry.publishPending && (done ? !text.trim() : ask ? !answer.trim() : !readyQuestions))} onClick={() => resolve('share')}>{entry.publishPending ? t('flow.panel.recheck') : decide ? t('flow.panel.result.answerSave') : ask ? t('flow.panel.result.answerContinue') : done ? t('flow.panel.approveShare') : t('flow.panel.result.postQuestions')}</BusyButton>
      </div>
    </div>
  );
}

// ---------- 할 일 한 줄

function WaitingQuestion({ roomId, id, userId, onAnswer }) {
  const { t } = useT();
  const [result, setResult] = useState(null);
  const read = useReread();
  useEffect(() => {
    let current = true;
    const show = message => setResult(message?.id === id && message.kind === 'question' && !message.deleted ? { message } : { missing: true });
    // 새로 고치거나 삭제한 원문이 먼저 도착하면, 그 전의 조회 응답으로 되돌리지 않습니다.
    const off = window.room.onEvent(event => {
      if (event.roomId === roomId && event.event === 'message.updated' && event.data?.id === id) {
        current = false;
        show(event.data);
      }
    });
    window.room.api('GET', `/api/rooms/${roomId}/messages/${id}`).then(({message}) => {
      if (current) show(message);
    }, error => {
      if (current) setResult({ missing: error.code === 'no_message' || error.code === 'no_room' });
    }).finally(() => { if (current) read.done(); });
    return () => { current = false; off(); };
  }, [roomId, id, read.tick]);
  if (!result) return <p className="hint" role="status"><LoadingText text={t('flow.panel.waitQ.loading')} /></p>;
  const m = result.message;
  // 원문이 지워졌거나 볼 수 없는 방이면 다시 읽어도 같아서 글만 둬요.
  if (!m) return result.missing ? <p className="hint" role="status">{t('flow.panel.waitQ.missing')}</p> : <FailRow text={t('flow.panel.waitQ.failed')} onRetry={read.reread} />;
  const targets = shownTargets(m, t);
  const mine = targets.some(target => target.userId === userId);
  const declinedAi = m.meta?.closed || m.meta?.closedBy?.includes(userId);
  return <div className="flow-task-question-card">
    <p className="flow-task-question-meta">{t('flow.panel.waitQ.sentTo', { names: targets.map(target => target.name || t('flow.panel.ownerFallback')).join(', ') })}</p>
    <p className="flow-task-question-body selectable">{lockedText(m) || messageText(m, t)}</p>
    {declinedAi && <p className="hint">{t('flow.panel.waitQ.closed')}</p>}
    {mine && !m.locked && onAnswer && <button type="button" className="btn sm" onClick={() => onAnswer(id)}>{t('flow.panel.waitQ.answer')}</button>}
  </div>;
}

export function TaskRow({ task, reveal, stageId, roomId, user, creatorName = '', mine, running, held, flow, canAi, archived, onTasks, onJump, onOpenThread, onToast, onFlowState, onWorkspace = null }) {
  const { t } = useT();
  // 쓰던 수정 글과 넘길 내용은 옆 칸을 닫거나 다른 단계를 보고 와도 남아요(그 줄이 펼쳐진 채로 돌아와요)
  const keepEdit = `edit:${task.id}`;
  const [kept, setKept] = useKept(keepEdit, roomId);
  const [handoffDraft, setHandoffDraft] = useKept(`handoff:${task.id}`, roomId);
  const [open, setOpen] = useState(!!(kept || handoffDraft));
  const rowButton = useRef(null);
  const rowFocused = useRef(false); // 초점이 이 줄에 있는지
  const titleBox = useRef(null);
  const [nameCut, setNameCut] = useState(false);
  const handoffBox = useRef(null);
  useLayoutEffect(() => {
    if (!reveal) return;
    setOpen(true);
    const frame = requestAnimationFrame(() => {
      if (handoffBox.current) handoffBox.current.open = true;
      rowButton.current?.focus({preventScroll:true});
      rowButton.current?.scrollIntoView({block:'nearest'});
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal]);

  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(!!kept);
  const [leavingEdit, setLeavingEdit] = useState(false); // 고친 글을 버릴지 묻는 중
  const [editTitle, setEditTitle] = useState(kept?.title ?? task.title ?? '');
  const [editNote, setEditNote] = useState(kept?.note ?? task.note ?? '');
  const [editOriginalTitle, setEditOriginalTitle] = useState(kept?.baseTitle ?? task.title ?? '');
  const [editOriginalNote, setEditOriginalNote] = useState(kept?.baseNote ?? task.note ?? '');
  const [editRevision, setEditRevision] = useState(kept ? kept.revision : task.revision);
  const [fieldConflicts, setFieldConflicts] = useState({});
  const [declining, setDeclining] = useState(false); // [돌려보내기] 확인 창
  const [recalling, setRecalling] = useState(false); // [거두기] 확인 창
  const recallable = !archived && canRecallTask(task, user.id) && task.stageId === stageId;
  const declinable = !archived && !running && canDeclineTask(task, user.id);
  const unapproved = declinable && canAi; // 맡겨진 할 일을 아직 승인하지 않음(내가 확인할 것에서 승인)
  const pendingAssignment = declinable;
  const locked = lockedText(task);
  const title = locked || task.title;
  const actable = mine && !archived && !task.locked;
  const editable = actable && !pendingAssignment && !running && ['todo', 'doing', 'waiting'].includes(task.status);
  const stopped = !!held;
  const blockedReason = task.waitReason || task.returnReason;

  const edited = editing && (editTitle !== editOriginalTitle || editNote !== editOriginalNote);
  useEffect(() => {
    setKept(edited ? { title: editTitle, note: editNote, baseTitle: editOriginalTitle, baseNote: editOriginalNote, revision: editRevision } : null);
  }, [edited, editTitle, editNote, editOriginalTitle, editOriginalNote, editRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveAgain = useRef(false); // [저장]을 눌렀는데 그사이 다른 칸이 바뀌어 있었음: 합친 뒤 한 번만 이어서 저장해요
  // 고치는 사이 할 일이 바뀜: 내가 고친 칸과 남이 고친 칸이 다르면 조용히 합치고, 같은 칸일 때만 둘을 나란히 보여요(D-24).
  // 담당이나 상태가 바뀌어 더는 고칠 수 없으면(editable) 저장을 막고 그 까닭만 말해요.
  useEffect(() => {
    if (!editing || task.locked || task.revision === undefined || task.revision === editRevision) return;
    const merged = mergeTaskEdit({ title: editOriginalTitle, note: editOriginalNote }, { title: editTitle, note: editNote }, task, fieldConflicts);
    setEditTitle(merged.title);
    setEditNote(merged.note);
    setEditOriginalTitle(task.title || '');
    setEditOriginalNote(task.note || '');
    setEditRevision(task.revision);
    setFieldConflicts(merged.conflicts);
    saveAgain.current = saveAgain.current && !Object.keys(merged.conflicts).length;
  }, [editing, task]); // eslint-disable-line react-hooks/exhaustive-deps -- 새 할 일이 왔을 때만 합쳐요
  useEffect(() => {
    if (!saveAgain.current || !editing || busy || editRevision !== task.revision) return;
    saveAgain.current = false;
    saveEdit(false);
  }, [editing, busy, editRevision, task.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  function beginEdit() {
    setEditTitle(task.title || '');
    setEditNote(task.note || '');
    setEditOriginalTitle(task.title || '');
    setEditOriginalNote(task.note || '');
    setEditRevision(task.revision);
    setFieldConflicts({});
    setEditing(true);
  }

  useEffect(() => {
    if (!editing) return undefined;
    const focus = requestAnimationFrame(() => document.querySelector(`[data-task-edit="title"][data-task-id="${task.id}"]`)?.focus());
    return () => cancelAnimationFrame(focus);
  }, [editing, task.id]);

  // [취소]·Esc: 고친 글이 있으면 한 번 물어요
  const leaveEdit = () => (edited ? setLeavingEdit(true) : cancelEdit());
  function cancelEdit() {
    setLeavingEdit(false);
    setEditing(false);
    setFieldConflicts({});
    requestAnimationFrame(() => document.querySelector(`[data-task-row="${task.id}"]`)?.focus());
  }

  const saveEdit = (again = true) => run(async () => {
    if (!editable || Object.keys(fieldConflicts).length) return;
    const titleValue = cleanTaskTitle(editTitle);
    if (!titleValue) {
      onToast(t('flow.panel.task.needTitle'), null, 'error');
      return;
    }
    const patch = {};
    if (titleValue !== editOriginalTitle) patch.title = titleValue;
    const noteValue = editNote.trim();
    if (noteValue !== editOriginalNote) patch.note = noteValue;
    if (Number.isSafeInteger(editRevision)) patch.expectedRevision = editRevision;
    if (!Object.keys(patch).length || (Object.keys(patch).length === 1 && patch.expectedRevision !== undefined)) {
      cancelEdit();
      return;
    }
    try {
      onTasks(await window.room.tasksUpdate(roomId, task.id, patch));
      setEditing(false);
        setFieldConflicts({});
      requestAnimationFrame(() => document.querySelector(`[data-task-row="${task.id}"]`)?.focus());
    } catch (e) {
      if (e.code !== 'task_changed') throw e;
      const latest = await window.room.tasksList(roomId) || [];
      saveAgain.current = again === true;
      onTasks(latest); // 합치는 것은 위의 effect 가 해요
      if (latest.some((item) => item.id === task.id)) return;
      cancelEdit();
      onToast(t('flow.panel.task.gone'), null, 'note');
    }
  });

  function chooseConflict(field, value) {
    if (field === 'title') setEditTitle(value);
    if (field === 'note') setEditNote(value);
    setFieldConflicts((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function run(fn) {
    setBusy(true);
    try { return await fn(); } catch (e) { onToast(e.message, null, 'error'); return undefined; } finally { setBusy(false); }
  }
  // 상태를 바꾸면 누른 단추가 사라지므로, 성공한 뒤 그 할 일 줄로 포커스를 옮깁니다(키보드로 눌러도 포커스가 문서 맨 앞으로 가지 않게).
  // 줄이 접힌 묶음(안 함)으로 갔으면 단계 머리로 옮깁니다. 그사이 다른 곳에 포커스를 두었으면 건드리지 않습니다.
  function move(to, draft) {
    const revision = task.revision; // 지금 화면에 보이는 할 일에만 통해요
    const stageBox = rowButton.current?.closest('.flow-stage');
    const from = document.activeElement; // 누른 단추(키보드로 누른 곳). 끝난 뒤 이것이 사라졌을 때만 할 일 줄로 옮깁니다.
    return run(async () => {
      onTasks(await window.room.tasksUpdate(roomId, task.id, {
        status: to, ...(draft ? { handoff: draft.text.trim() } : {}),
        ...(Number.isSafeInteger(revision) ? { expectedRevision: revision } : {}),
      }));
      setHandoffDraft(null);
      requestAnimationFrame(() => {
        const now = document.activeElement;
        // 포커스를 잃었거나(누른 단추가 사라짐) 아직 누른 단추에 있을 때만 옮깁니다. 같은 단계의 다른 칸에 쓰는 중이면 그대로 둡니다.
        if (!stageBox?.isConnected || (now && now !== document.body && now !== from)) return;
        const row = stageBox.querySelector(`[data-task-row="${task.id}"]`);
        (row && !row.closest('details:not([open])') ? row : stageBox.querySelector('.flow-stage-head'))?.focus({ preventScroll: true });
      });
    });
  }
  // 왼쪽 동그라미: 한 번에 완료하고, 끝난 할 일을 다시 누르면 끝내기 전 상태로 돌아가요(답을 기다리던 것은 그 질문과 함께).
  // 에이전트가 만든 할 일의 동그라미는 진행 표시일 뿐이에요(D-19): 끝내는 것은 에이전트이고, 사람이 바꾸고 싶으면 [에이전트에게 말하기]로 해요.
  const checkable = !task.byAi && actable && !running && !unapproved && !editing && ['todo', 'doing', 'waiting', 'done'].includes(task.status);
  const check = () => run(async () => onTasks(await toggleCheck(roomId, task, (patch) => window.room.tasksUpdate(roomId, task.id, patch))));
  const [moreAt, setMoreAt] = useState(null); // 펼친 할 일의 ⋯ 메뉴 자리
  // [시작]: 시작 줄과 같은 길(작업 공간 열기·넘겨받기 확인 창·확인 카드, 옛 세션이 있으면 이어 갈지 고르기)
  const [choosing, setChoosing] = useState(false);
  const start = (carry = null) => run(() => startFlowTask(roomId, task.id, { carry, onChoose: () => setChoosing(true), onToast, onFlowState }));
  // 다시 온 할 일(답이 왔거나 끊겼던 것)만 까닭을 한 줄로 말해요. 새로 온 것은 줄 끝의 [시작]이면 돼요(DM-93).
  const came = (flow?.incoming || []).find((x) => x.taskId === task.id) || null;
  const repeats = mine && !running ? startHeld(flow, task.id, t) : null; // 걸어 둔 [시작]이 시작하지 않고 멈춤(되풀이가 남음·앱을 다시 켠 뒤 달라짐): 까닭과 [시작]을 이 줄에
  // 다른 일을 하는 중에 누른 [시작]은 그 일이 끝나면 건 차례대로 이어서 해요(D-24). 기다리는 중임이 줄에 보이고 취소할 수 있어요(그동안 다른 까닭은 보이지 않아요).
  const queued = queuedStarts(flow).some((x) => x.taskId === task.id);
  const why = queued ? '' : repeats?.why || (came && !running ? flowStartText(t).why[came.why] || '' : '');
  const confirming = flow?.confirming === task.id; // 확인 창의 답을 기다리는 중
  // 이 할 일에 확인할 것(결과·내 답이 필요한 질문·막힌 할 일)이 있으면 [시작] 대신 [확인하기](답하지 않은 채 같은 일을 다시 돌리지 않게, 3a-2 2차)
  // 다른 할 일의 것은 그 할 일의 줄에만 보이고, 여기서 누른 [시작]은 그것을 확인할 때까지 기다려요
  const checkFirst = (flow?.results || []).find((r) => r.taskId === task.id) || null;
  const stop = () => run(async () => {
    const stopped = await window.room.flowStop(roomId);
    if (stopped === false) onFlowState?.(await window.room.flowState(roomId)); // 이미 끝남: 줄만 새로 그려요
  });
  // [시작]은 작업 공간 플랫폼의 준비로(4단계, 옛 Mac 이면 봇 플랫폼의 값)
  const startBlock = !(flow?.wsReady ?? flow?.ready) ? notReadyText(flow?.wsReady === undefined ? flow?.notReady : flow?.wsNotReady) : '';
  const unqueue = () => run(async () => onFlowState?.(await window.room.flowUnqueue(roomId, task.id)));

  const startable = actable && canAi && canStartWithAi(task) && !running && !queued && !unapproved && !confirming && !choosing;
  // 에이전트가 만든 할 일의 줄 끝 [시작]: 시작할 수 있는 것마다 보이고, 하나가 도는 동안에는 모두 숨겨요. 확인할 것이 있는 할 일의 줄에는 [확인하기]가 있어요.
  // 사람이 적은 할 일은 걸어 둔 [시작]이 시작하지 않고 멈췄을 때만 줄 끝에 보여요(펼친 칸의 [에이전트에게 맡기기] 대신).
  const rowGo = (task.byAi || !!repeats) && startable && !flow?.running && (!!checkFirst || task.status !== 'waiting' || !!came || !!repeats);
  const closed = ['done', 'dropped'].includes(task.status);
  const workOpen = running && mine; // 도는 할 일은 눌러서 [작업 공간에서 보기]·[멈추기]
  const readable = !!(workOpen || task.note || blockedReason || (task.status !== 'done' && task.approvedResult) || task.handoff || (task.status === 'waiting' && task.questionId) || unapproved || declinable || recallable);
  const detailed = readable || (actable && !task.byAi);
  // 이름이 두 줄에 다 들어가지 않으면 펼칠 것이 없어도 눌러서 다 읽어요(펼친 동안에는 재지 않아요)
  const expandable = detailed || nameCut;
  const shown = open && expandable;
  useLayoutEffect(() => {
    const el = titleBox.current;
    if (!el || shown) return undefined;
    const measure = () => setNameCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [title, shown, expandable]);
  // 누를 것이 생기거나 없어지면 줄이 단추와 글 사이에서 새로 그려져요. 그 줄에 있던 초점이 문서 맨 앞으로 가지 않게 새 줄로 옮겨요.
  useLayoutEffect(() => {
    if (!rowFocused.current || (document.activeElement && document.activeElement !== document.body)) return;
    rowButton.current?.focus({ preventScroll: true });
  }, [expandable]);
  const rowFocus = { onFocus: () => { rowFocused.current = true; }, onBlur: () => { rowFocused.current = false; } };
  // 에이전트가 만든 할 일은 [시작], 사람이 적은 할 일은 [에이전트에게 맡기기](둘 다 내 에이전트가 작업 공간에서 해요)
  const goLabel = task.byAi || repeats ? flowStartText(t).startButton : t('flow.panel.task.give');
  const go = (cls) => (checkFirst
    ? <button type="button" className={cls} onClick={() => openFlowResult(checkFirst.id)}>{flowStartText(t).checkButton}</button>
    : <button type="button" className={cls} disabled={busy || !!startBlock} title={startBlock || undefined} aria-label={`${title}: ${goLabel}`} onClick={() => start()}>{goLabel}</button>);
  const face = !mine && task.ownerId ? <span className="flow-task-owner" title={t('flow.panel.task.ownerOther', { status: TASK_STATUS[task.status], name: shownName(task.ownerName, t) })}><Avatar id={task.ownerId} name={task.ownerName} size="xs" /><span className="sr-only">{shownName(task.ownerName, t)}</span></span> : null;
  const line = <>
    <span ref={titleBox} className="flow-task-title">{title}</span>
    {task.status === 'waiting' && <span className="flow-tag wait">{t('flow.panel.task.waitingTag')}</span>}
    {face}
  </>;

  return (
    <li className={`flow-task ${task.status}${task.byAi ? ' byai' : ''}${shown ? ' open' : ''}`}>
      <div className="flow-task-line">
      {checkable
        ? <button type="button" className={`flow-check ${task.status}`} role="checkbox" aria-checked={task.status === 'done'} disabled={busy} title={task.status === 'done' ? t('flow.panel.task.undoTitle') : undefined} aria-label={t('flow.panel.task.doneLabel', { title })} onClick={check}><span className="flow-check-mark" aria-hidden="true"><Icon.Check size={12} /></span></button>
        : <span className={`flow-check still ${task.status}`} role="img" title={task.byAi ? `${t('flow.panel.task.byAgentTitle')} · ${TASK_STATUS[task.status]}` : TASK_STATUS[task.status]} aria-label={task.byAi ? `${t('flow.panel.task.byAgentTitle')} · ${TASK_STATUS[task.status]}` : TASK_STATUS[task.status]}>{running ? <WorkSpin /> : <span className="flow-check-mark" aria-hidden="true">{task.status === 'done' && <Icon.Check size={12} />}</span>}</span>}
      {expandable
        ? <button type="button" ref={rowButton} className="flow-task-row" data-task-row={task.id} {...rowFocus} aria-expanded={shown} title={title} onClick={() => setOpen(!open)}>{line}<span className="flow-task-chev" aria-hidden="true"><Icon.Down size={12} /></span></button>
        : <div ref={rowButton} className="flow-task-row" data-task-row={task.id} {...rowFocus} tabIndex={-1} title={title}>{line}</div>}
      {rowGo && go('btn sm flow-task-go')}
      </div>
      {(why || (confirming && flowStartText(t).confirming)) && <p className="hint flow-task-held">{sentenceLines(why || flowStartText(t).confirming)}</p>}
      {queued && mine && !running && (
        <div className="flow-task-live">
          <Icon.Clock size={14} /><span>{flowStartText(t)[!flow?.running && flow?.results?.length ? 'busyReview' : 'busy']}</span>
          <button type="button" className="btn sm" disabled={busy} onClick={unqueue}>{flowStartText(t).unqueue}</button>
        </div>
      )}
      {task.status === 'waiting' && task.questionId && (
        <div className="flow-task-question">
          <button type="button" className="link-btn flow-task-q" onClick={() => onJump(task.questionId)}><Icon.Question size={14} />{t('flow.panel.task.viewWaiting')}</button>
          {shown && <WaitingQuestion key={`${roomId}:${task.questionId}`} roomId={roomId} id={task.questionId} userId={user.id} onAnswer={archived ? null : onOpenThread} />}
        </div>
      )}
      {stopped && <p className="hint warn flow-task-held">{sentenceLines(heldStopped(held) ? t('flow.panel.task.paused') : t('flow.panel.task.pausedWith', { held: heldText(held) }))}</p>}
      {choosing && (task.byAi || !(shown && detailed)) && <div className="flow-task-detail"><CarryChoice busy={busy} onPick={(carry) => { setChoosing(false); start(carry); }} onCancel={() => setChoosing(false)} /></div>}
      {shown && detailed && (
        <div className="flow-task-detail">
          {handoffDraft && actable && ['todo', 'doing', 'waiting'].includes(task.status) && <div className="flow-task-complete" role="group" aria-label={t('flow.panel.task.completion')}>
            <AutoTextarea autoFocus className="share-input" value={handoffDraft.text} min={42} max={180} maxLength={4000} placeholder={t('flow.panel.task.handoffLeave')} aria-label={t('flow.panel.task.handoffLeave')} disabled={busy} onChange={(e) => setHandoffDraft({ ...handoffDraft, text: e.target.value })} />
            <div className="flow-task-actions"><BusyButton className="btn sm primary" busy={busy} busyText={t('flow.panel.saving')} onClick={() => move('done', handoffDraft)}>{t('flow.panel.task.saveDone')}</BusyButton><button type="button" className="btn sm text" disabled={busy} onClick={() => setHandoffDraft(null)}>{t('flow.panel.cancel')}</button></div>
          </div>}
          {editing ? (
            <div className="flow-task-edit" role="group" aria-label={t('flow.panel.task.editGroup')} onKeyDown={(e) => { if (e.key === 'Escape' && !leavingEdit && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); if (!busy) leaveEdit(); } }}>
              <input className="flow-item-title" data-task-edit="title" data-task-id={task.id} value={editTitle} maxLength={TASK_TITLE_LIMIT} aria-label={t('flow.panel.task.editTitle')} disabled={busy}
                onChange={(e) => setEditTitle(e.target.value)} onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') { e.preventDefault(); if (!busy && editable && !Object.keys(fieldConflicts).length && cleanTaskTitle(editTitle)) saveEdit(); } // 할 일 추가 칸과 같게
                }} />
              <AutoTextarea className="share-input" value={editNote} min={42} max={180} maxLength={2000} placeholder={t('flow.panel.task.notePhOptional')} aria-label={t('flow.panel.task.editNote')} disabled={busy}
                onChange={(e) => setEditNote(e.target.value)} />
              {(!editable || Object.keys(fieldConflicts).length > 0) && <p className="hint warn" role="alert">{editable ? t('flow.panel.task.conflictCompare') : t('flow.panel.task.conflictCannot')}</p>}
              {Object.entries(fieldConflicts).map(([field, values]) => (
                <div className="flow-task-conflict" key={field} role="group" aria-label={field === 'title' ? t('flow.panel.conflict.titleResolve') : t('flow.panel.conflict.noteResolve')}>
                  <span className="mini-label">{field === 'title' ? t('flow.panel.conflict.title') : t('flow.panel.conflict.note')}</span>
                  <span className="flow-task-conflict-value">{t('flow.panel.conflict.mine', { value: (field === 'title' ? editTitle : editNote) || t('flow.panel.conflict.empty') })}</span>
                  <button type="button" className="btn sm" disabled={busy} onClick={() => chooseConflict(field, field === 'title' ? editTitle : editNote)}>{t('flow.panel.conflict.useMine')}</button>
                  <span className="flow-task-conflict-value">{t('flow.panel.conflict.latest', { value: values.remote || t('flow.panel.conflict.empty') })}</span>
                  <button type="button" className="btn sm" disabled={busy} onClick={() => chooseConflict(field, values.remote)}>{t('flow.panel.conflict.useLatest')}</button>
                </div>
              ))}
              <div className="flow-task-actions">
                <BusyButton className="btn sm primary" busy={busy} busyText={t('flow.panel.saving')} disabled={Object.keys(fieldConflicts).length > 0 || !editable || !cleanTaskTitle(editTitle)} onClick={() => saveEdit()}>{t('flow.panel.save')}</BusyButton>
                <button type="button" className="btn sm text" disabled={busy} onClick={leaveEdit}>{t('flow.panel.cancel')}</button>
                {leavingEdit && <Confirm title={t('flow.panel.discardAsk')} danger confirmLabel={t('flow.panel.discard')} onClose={() => setLeavingEdit(false)} onConfirm={async () => cancelEdit()} />}
              </div>
            </div>
          ) : (
            <>
              {task.note && <p className="flow-task-note selectable">{task.note}</p>}
              {blockedReason && <div className="flow-task-wait-reason"><div className="mini-label">{t('flow.panel.blockedWhy')}</div><p className="flow-task-note selectable">{blockedReason}</p></div>}
            </>
          )}
          {task.status !== 'done' && task.approvedResult && <div>
            <div className="mini-label">{t('flow.panel.task.prevApproved')}</div><p className="flow-task-note selectable">{task.approvedResult}</p>
          </div>}
          {/* 넘긴 글만 있으면 제목 없이 바로 보여요. 적어 둔 것과 함께이거나 길면 이름을 붙여 접을 수 있게 */}
          {task.handoff && (!task.note && task.handoff.length <= 600 ? <div className="flow-task-handoff"><Markdown text={task.handoff} className="ai-text memo selectable" /></div> : (
            <details ref={handoffBox} className="flow-task-handoff" open={task.handoff.length <= 600}>
              <summary><Icon.Chevron size={12} />{t('flow.panel.handoff')}</summary>
              <Markdown text={task.handoff} className="ai-text memo selectable" />
            </details>
          ))}
          {actable && !task.byAi && !running && !editing && (!handoffDraft || closed) && (
            (() => {
              // 사람이 적은 할 일: 단추는 하나([에이전트에게 맡기기] 또는 [확인하기]). 나머지는 ⋯ 에 모아요. 주 단추가 없으면 [수정]·[되돌리기]가 그 자리에 와요.
              const act = (fn) => () => { setMoreAt(null); fn(); };
              const more = [
                editable && startable && <MenuItem key="edit" disabled={busy} onClick={act(beginEdit)}>{t('flow.panel.edit')}</MenuItem>,
                !running && !unapproved && !closed && <MenuItem key="handoff" disabled={busy} hint={t('flow.panel.task.handoffDoneSub')} onClick={act(() => setHandoffDraft({ text: task.handoff || '' }))}>{t('flow.panel.task.handoffDone')}</MenuItem>,
                // 승인 전 분담 요청: 상태는 승인 카드에서 정합니다. [돌려보내기]와 "승인 대기"는 남깁니다. 완료는 왼쪽 동그라미가 해요.
                ...(!unapproved && (!closed || task.byAi) ? statusMoves(task).filter((m) => m.to !== 'done').map((m) => <MenuItem key={m.to} disabled={busy} onClick={act(() => move(m.to))}>{m.label}</MenuItem>) : []),
                declinable && <MenuItem key="decline" disabled={busy} onClick={act(() => setDeclining(true))}>{t('flow.panel.task.sendBack')}</MenuItem>,
              ].filter(Boolean);
              return (
                <div className="flow-task-actions">
                  {startable && !rowGo && go('btn sm')}
                  {editable && !startable && <button type="button" className="btn sm" disabled={busy} onClick={beginEdit}>{t('flow.panel.edit')}</button>}
                  {closed && !unapproved && !task.byAi && statusMoves(task).map((m) => <button key={m.to} type="button" className="btn sm" disabled={busy} onClick={() => move(m.to)}>{m.label}</button>)}
                  {more.length > 0 && <IconButton className="flow-action-more" label={t('flow.panel.task.more')} aria-haspopup="menu" aria-expanded={!!moreAt} active={!!moreAt} onClick={(e) => setMoreAt(moreAt ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>}
                  {moreAt && more.length > 0 && <Menu anchor={moreAt} inside=".info-panel" width={200} onClose={() => setMoreAt(null)} label={t('flow.panel.task.more')}>{more}</Menu>}
                </div>
              );
            })()
          )}
          {workOpen && <div className="flow-task-actions">
            {onWorkspace && <button type="button" className="btn sm" onClick={onWorkspace}>{t('flow.panel.task.openWork')}</button>}
            <button type="button" className="btn sm" disabled={busy} onClick={stop} aria-label={t('flow.panel.task.stopLabel')}>{t('flow.panel.task.stop')}</button>
          </div>}
          {/* 다른 사람이 나에게 맡긴 할 일은 에이전트가 만든 것이어도 돌려보낼 수 있어요(사람끼리의 부탁) */}
          {task.byAi && declinable && <div className="flow-task-actions"><button type="button" className="btn sm" disabled={busy} onClick={() => setDeclining(true)}>{t('flow.panel.task.sendBack')}</button></div>}
          {recallable && (
            <div className="flow-task-actions">
              <button type="button" className="btn sm" disabled={busy} onClick={() => setRecalling(true)}>{t('flow.panel.task.recall')}</button>
            </div>
          )}
          {choosing && !task.byAi && <CarryChoice busy={busy} onPick={(carry) => { setChoosing(false); start(carry); }} onCancel={() => setChoosing(false)} />}
          {startable && !task.byAi && startBlock && <p className="hint">{sentenceLines(startBlock)}</p>}
          {unapproved && <p className="hint">{t('flow.panel.task.awaitingApproval')}</p>}
        </div>
      )}
      {recalling && (
        <Confirm title={t('flow.panel.task.recallConfirm', { title })} onClose={() => setRecalling(false)}
          onConfirm={() => run(async () => { onFlowState(await window.room.flowClaim(roomId, 'recall', task.id)); setRecalling(false); })} />
      )}
      {declining && (
        <Confirm title={creatorName ? t('flow.panel.task.sendBackTo', { title, josa: objectJosa(title), name: creatorName }) : t('flow.panel.task.sendBackToAsker', { title, josa: objectJosa(title) })} onClose={() => setDeclining(false)}
          onConfirm={() => run(async () => { onFlowState(await window.room.flowClaim(roomId, 'decline', task.id)); setDeclining(false); })} />
      )}
    </li>
  );
}

// 제목에서 Enter로 바로 추가할 수 있고, 작업 조건이 있으면 메모에 함께 적습니다.
// 쓰던 할 일(채널마다 하나): 쓰는 중에 다른 사람이 단계를 넘겨 입력칸이 사라져도, 새 지금 단계에서 이어 쓰게 기억합니다.
const addKey = (roomId) => `add:${roomId}`;
export const hasTaskDraft = (roomId) => keptTexts.has(addKey(roomId));

function AddTask({ roomId, stageId, stageLabel = '', mates = [], onTasks, onToast, onClose }) {
  const { t } = useT();
  const [draft, setDraft] = useKept(addKey(roomId), roomId);
  const { text = '', note = '', ownerId = null } = draft || {};
  const write = (more) => setDraft((d) => {
    const next = { at: stageId, ...d, ...more }; // at: 쓰기 시작한 단계
    return next.text || next.note || next.ownerId != null ? next : null;
  });
  const [leaving, setLeaving] = useState(false); // 쓰던 것을 버릴지 묻는 중
  const close = () => { forgetKept(addKey(roomId)); onClose(); };
  const leave = () => (text.trim() || note.trim() ? setLeaving(true) : close());
  const [busy, setBusy] = useState(false);
  const [anchor, setAnchor] = useState(null);
  const teammate = mates.find(member => member.userId === ownerId);
  const missing = ownerId !== null && !teammate;
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  // 추가하는 동안 입력칸이 꺼져(disabled) 있어 그때 준 포커스는 듣지 않습니다. 칸이 다시 켜진 뒤에 포커스를 돌려줍니다.
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    // 그사이 다른 곳(채널 입력칸·다른 할 일)으로 옮겼으면 빼앗지 않습니다. 포커스를 잃었거나 이 추가 칸 안이면 돌려줍니다.
    const now = document.activeElement;
    if (now && now !== document.body && !ref.current?.closest('.flow-add')?.contains(now)) return;
    ref.current?.focus();
  }, [busy]);
  const title = cleanTaskTitle(text);
  async function add() {
    if (!title || busy || missing) return;
    setBusy(true);
    try {
      onTasks(await window.room.tasksAdd(roomId, [{ stageId, title, note: note.trim(), ...(teammate ? { ownerId } : {}) }]));
      setDraft(null);
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      refocus.current = true;
      setBusy(false);
    }
  }
  return (
    <div className="flow-add" onKeyDown={(e) => { if (e.key === 'Escape' && !leaving && !anchor && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); if (!busy) leave(); } }}>
      {/* 쓰는 동안 단계가 넘어갔을 때만 어느 단계에 더하는지 말해요(iPhone 과 같음) */}
      {draft && draft.at !== stageId && <span className="mini-label flow-add-to" role="status">{t('flow.panel.add.to', { stage: stageLabelOf({ label: stageLabel }, t) })}</span>}
      <input ref={ref} className="flow-add-input" value={text} maxLength={TASK_TITLE_LIMIT} placeholder={t('flow.panel.add.line')} aria-label={t('flow.panel.add.label')} disabled={busy}
        onChange={(e) => write({ text: e.target.value })}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} />
      {/* 메모 칸은 할 일을 적기 시작하면 나와요(처음에는 한 줄만) */}
      {(title || note) && <AutoTextarea className="share-input" value={note} min={42} max={160} maxLength={2000} disabled={busy}
        placeholder={t('flow.panel.task.notePhOptional')} aria-label={t('flow.panel.add.noteLabel')} onChange={(e) => write({ note: e.target.value })} />}
      {(mates.length > 0 || missing) && <div className="flow-add-owner">
        <span>{t('flow.panel.owner')}</span><button type="button" className="btn sm" aria-label={t('flow.panel.add.assignee', { name: teammate?.name || (missing ? t('flow.panel.add.chooseAgain') : t('flow.panel.me')) })} aria-haspopup="menu" aria-expanded={!!anchor} disabled={busy} onClick={e => setAnchor(e.currentTarget)}>{teammate?.name || (missing ? t('flow.panel.add.chooseAgain') : t('flow.panel.me'))} <Icon.Down size={12} /></button>
        {anchor && <Menu anchor={anchor} onClose={() => setAnchor(null)} width={210}>
          <MenuItem checked={ownerId === null} onClick={() => { write({ ownerId: null }); setAnchor(null); }}>{t('flow.panel.me')}</MenuItem>
          {mates.map(member => <MenuItem key={member.userId} checked={ownerId === member.userId} onClick={() => { write({ ownerId: member.userId }); setAnchor(null); }}>{member.name}</MenuItem>)}
        </Menu>}
      </div>}
      <div className="flow-add-foot">
        <button type="button" className="btn sm text" disabled={busy} onClick={leave}>{t('flow.panel.cancel')}</button>
        <button type="button" className="btn sm primary" disabled={busy || !title || missing} onClick={add}>{teammate ? t('flow.panel.add.split') : t('flow.panel.add.add')}</button>
      </div>
      {leaving && <Confirm title={t('ui.discardAsk')} cancelLabel={t('ui.keepWriting')} danger confirmLabel={t('common.close')} onClose={() => setLeaving(false)} onConfirm={async () => close()} />}
    </div>
  );
}

// ---------- 단계 하나

const FACES = 5; // 얼굴 줄에 보일 사람 수

function StageItem({ stage, mixed = false, reveal, index, state, open, onToggle, snap, user, online, flow, roomId, agentAi = null, clock, onTasks, onRoomPatch, onJump, onOpenThread, onToast, onFlowState, onAsk, onWorkspace = null }) {
  const { t } = useT();
  const { room, members, tasks, me } = snap;
  const list = useMemo(() => stageTasks(tasks, stage.id), [tasks, stage.id]);
  const dropped = useMemo(() => (tasks || []).filter((task) => task.stageId === stage.id && task.status === 'dropped'), [tasks, stage.id]);
  const counts = taskCounts(list);
  // 응답할 사람들: 담당자들, 담당자가 없는 단계("AI가 판단하는 단계")는 구성원 모두. 흐름을 닫는 마지막 단계는 없음.
  const kind = stageKind(room, stage, members);
  const judged = kind === 'judged';
  // 끝난 단계는 그때의 담당자와 할 일만: 지금 앱이 꺼졌는지·에이전트가 판단하는지는 지난 단계의 일이 아니에요(MA4a-04)
  const people = state === 'done' ? [] : judgeInfos(stage, { room, members, tasks, passes: snap.passes, meId: user.id, online });
  const mine = state === 'now' ? people.find((p) => p.me) : null;
  const roles = stageRoles(stage);
  const [whyOpen, setWhyOpen] = useState(null); // 이유를 펼쳐 본 사람
  const now = state === 'now';
  const archived = !!room.archived;
  // 넘길 수 있는 사람: 담당자(담당자가 없으면 구성원 누구나). 응답 없이 기다리는 시간이 지났으면 구성원 누구나.
  const view = state === 'now' ? advanceView({ room, members, tasks, passes: snap.passes, meId: user.id, online, now: clock }) : null;
  const canAct = !!me && !archived && (canActOnStage(stage, members, user.id) || !!view?.open);
  // [AI로 시작]·[다시]·다시 보기·제안받기는 작업 공간 에이전트의 일이라 봇이 아니라 에이전트 플랫폼(FlowStages 의 agentAi)으로 봐요.
  const canAi = !!me && supportsAgentWork(agentAi);
  // 다른 단계에서 쓰던 할 일이 남아 있으면(그 단계가 넘어감) 지금 단계에서 입력칸을 열어 이어 쓰게 합니다.
  const [adding, setAdding] = useState(() => !!now && hasTaskDraft(roomId)); // 목록 끝의 [할 일 추가] 줄을 눌러 입력칸을 연 상태
  useEffect(() => { if (now && hasTaskDraft(roomId)) setAdding(true); }, [now, roomId]);
  const [planBusy, setPlanBusy] = useState(false);
  const info = advanceInfo({ room, tasks });
  const runningId = flow?.running?.kind === 'work' ? flow.running.taskId : null;
  const planning = flow?.running?.kind === 'plan';
  const planBlock = !flow ? '' : !flow.ready ? notReadyText(flow.notReady) : '';
  const planOff = planBusy || planning || !!planBlock || !!flow?.plans?.length || !!flow?.running; // 확인할 제안이 있거나 다른 일을 하는 중이면 단추만 꺼요

  const [folderBusy, setFolderBusy] = useState(false);
  async function pickFolder() {
    setFolderBusy(true);
    try { if (await pickStartFolder(roomId, onToast)) onFlowState?.(await window.room.flowState(roomId)); } catch { /* 연결은 됐고 상태는 flow:changed 로 다시 와요 */ } finally { setFolderBusy(false); }
  }
  async function plan(fresh = false) {
    setPlanBusy(true);
    try { onFlowState(await window.room.flowPlan(roomId, fresh)); } catch (e) { onToast(e.message, null, 'error'); } finally { setPlanBusy(false); }
  }
  // 같은 역할이 여럿인 단계: 맡은 사람 표시와 [내가 맡기]·[맡기 그만두기]
  const claims = claimLines(stage, { room, members, tasks });
  const cv = now ? claimView(stage, { room, members, tasks, meId: user.id }) : null;
  const [claimAsk, setClaimAsk] = useState(null); // 'take' | 'release'
  const [moreAt, setMoreAt] = useState(null); // 단계 동작 줄의 ⋯ 메뉴 자리
  async function claim(action) {
    try { onFlowState(await window.room.flowClaim(roomId, action)); } catch (e) { onToast(e.message, null, 'error'); } finally { setClaimAsk(null); }
  }
  // 할 일은 작업 공간에서 에이전트에게 말해 정해요(에이전트가 있고 작업 공간을 열 수 있을 때). 담당자 지정을 쓰는 서버에서는 예전 [담당 넘기기]를 두지 않아요.
  const talk = canAi && !!onWorkspace;
  const canAssign = user?.features?.stageAssignment === true;
  const [passBusy, setPassBusy] = useState(false);
  // "이 단계에서 할 일 없음"을 손으로 표시하거나 지웁니다(표시는 방 구성원 모두가 봄).
  async function pass(on) {
    setPassBusy(true);
    // 서버가 돌려준 표시 목록을 바로 반영합니다(이벤트를 기다리는 사이 단추가 다시 눌려 같은 요청이 두 번 가지 않게).
    try { const passes = await window.room.flowPass(roomId, stage.id, on, ''); if (Array.isArray(passes)) onRoomPatch?.({ passes }); } catch (e) { onToast(e.message, null, 'error'); } finally { setPassBusy(false); }
  }
  // 끝난 단계: 그 단계를 떠날 때의 담당자(있었으면)를 남겨요.
  const pastOwner = state === 'done' ? pastOwnerName(stage, members, t) : '';
  const subNames = now ? '' : [state === 'done' ? '' : judged ? (mixed ? t('flow.panel.judgedStage') : '') : people.length ? people.map((p) => p.name).join(', ') : '', pastOwner && t('flow.assignment.pastOwner', { name: pastOwner })].filter(Boolean).join(' · ');
  const ready = !!view?.ready && (view.mine || view.open);
  const planFailed = now && flow?.planFailed === stage.id; // 내 AI가 할 일이 있는지 판단하지 못함
  const [peopleShown, setPeopleShown] = useState(null); // 얼굴 줄을 사람이 접거나 펼친 것(없으면 판단하지 못했을 때만 펼침)
  const peopleOpen = peopleShown ?? !!planFailed;
  const rolesHint = stageHint(stage, { people, view, room, members, tasks, meId: user.id });
  // 위의 담당자 줄에 보이는 한 사람뿐이고 따로 알릴 것도 없으면 얼굴 줄을 되풀이하지 않아요
  const soloOwner = now && !rolesHint && !planFailed && people.length === 1 && !people[0].off && people[0].userId === stage.assignment?.ownerId;
  // 내 할 일이 먼저, 그다음 다른 사람 할 일. 두 쪽이 다 있을 때만 이름표를 붙여요.
  const myTasks = list.filter((task) => task.ownerId === user.id);
  const otherTasks = list.filter((task) => task.ownerId !== user.id);
  const planFixWhy = planFailed && flow?.planFailedWhy; // 다시 해도 같은 까닭으로 실패함: [다시] 대신 까닭과 다음 할 일을 보여요

  return (
    <li className={`flow-stage ${state}`}>
      {/* 접힌 카드의 담당자 줄도 단추 안에 둡니다: 밖에 두면 마우스를 올렸을 때 강조가 카드 윗부분에서 끊기고 그 줄 글자에 걸쳐 보입니다. */}
      <button type="button" className={`flow-stage-head${!open && subNames ? ' has-sub' : ''}`} aria-expanded={open} onClick={onToggle} title={`${stageLabelOf(stage, t)} · ${STAGE_STATE[state]}`}>
        <span className="flow-stage-n">{index + 1}</span>
        <span className="flow-stage-name">{stageLabelOf(stage, t)}</span>
        <span className="flow-stage-count">{counts.total ? `${num(counts.done)}/${num(counts.total)}` : ''}</span>
        <span className="flow-stage-chev" aria-hidden="true"><Icon.Down size={14} /></span>
        {!open && subNames && <span className="flow-stage-sub">{subNames}</span>}
      </button>
      {open && (
        <div className="flow-stage-body">
          {now && <StageAssignment key={`${room.id}:${room.stageSeq}:${stage.assignment?.revision ?? 0}`}
            snap={snap} stage={stage} user={user} onRoomPatch={onRoomPatch} onJump={onJump} onToast={onToast} />}
          {pastOwner && <div className="stage-assignment"><div className="stage-owner"><span className="stage-owner-label">{t('flow.assignment.label')}</span><span className="stage-owner-value"><span>{pastOwner}</span></span></div></div>}
          {/* 담당자: 평소에는 얼굴 줄과 한 문장. 누르면 이름·역할과 그 사람의 에이전트가 지금 하는 일을 펼쳐요. 내 에이전트가 판단하지 못했으면 펼쳐 둬요. */}
          {people.length > 0 && !soloOwner && (
            <button type="button" className="flow-faces" aria-expanded={peopleOpen} onClick={() => setPeopleShown(!peopleOpen)}>
              <span className="flow-face-row">
                {people.slice(0, FACES).map((p) => <span key={p.userId} className="flow-face" title={`${p.name} · ${personLine(p, tasks)}`}><Avatar id={p.userId} name={p.name} size="sm" /></span>)}
                {people.length > FACES && <span className="flow-face-more">+{num(people.length - FACES)}</span>}
              </span>
              <span className="flow-faces-text">{rolesHint || people.map((p) => p.name).join(', ')}</span>
              <span className="flow-stage-chev" aria-hidden="true"><Icon.Down size={14} /></span>
            </button>
          )}
          {people.length > 0 && !soloOwner && peopleOpen ? (
            <ul className="flow-people">
              {people.map((p) => (
                <li key={p.userId}>
                  <Avatar id={p.userId} name={p.name} size="sm" />
                  <span className="flow-person">
                    <span className="flow-person-name"><span className="nm">{p.name}</span>{p.me && <span className="me-tag">{t('flow.panel.me')}</span>}{p.role && <span className="flow-role">{roleLabel(p.role, t)}</span>}</span>
                    {/* 한 줄로 보이고, "할 일 없음"의 이유는 눌러서 펼칩니다. */}
                    {p.me && planFailed && p.state !== 'tasks' && p.state !== 'pass'
                      ? <span className="flow-person-line warn">{t('flow.panel.stage.judgeFailed')}</span>
                      : p.state === 'pass' && (lockedText(p.pass) || p.pass.note)
                        ? <button type="button" className="flow-person-line flow-why" aria-expanded={whyOpen === p.userId} title={t('flow.panel.stage.seeWhy')} onClick={() => setWhyOpen(whyOpen === p.userId ? null : p.userId)}>{judgeLine(p, tasks)}<Icon.Down size={12} /></button>
                        : <span className="flow-person-line">{personLine(p, tasks)}</span>}
                    {p.state === 'pass' && whyOpen === p.userId && <span className="flow-person-line selectable">{lockedText(p.pass) || p.pass.note}</span>}
                    {p.me && planFixWhy && p.state !== 'tasks' && p.state !== 'pass' && <span className="flow-person-line selectable">{planFixWhy}</span>}
                  </span>
                  {p.me && planFailed && !planFixWhy && p.state !== 'tasks' && p.state !== 'pass' && canAi && <RetryButton disabled={planOff} title={planBlock || undefined} onClick={() => plan()}>{t('flow.panel.stage.retry')}</RetryButton>}
                </li>
              ))}
            </ul>
          ) : null}
          {claims.map((line) => <p key={line} className="flow-claim">{line}</p>)}

            {now && flow?.deferredPlan?.stageId === stage.id && <div className="flow-notes">
              <div className="mini-label">{t('flow.panel.stage.myConditions')}</div>
              {canAct && canAi && !archived
                ? <ConditionAnswer key={flow.deferredPlan.id} roomId={roomId} entry={flow.deferredPlan} onToast={onToast} onDone={onFlowState} disabled={planOff} />
                : <ul>{flow.deferredPlan.held.map((line, i) => <li key={i}>{heldLineText(line)}</li>)}</ul>}
              {canAct && canAi && !archived && <RetryButton disabled={planOff} onClick={() => plan(true)}>{t('flow.panel.stage.recheck')}</RetryButton>}
            </div>}
          {list.length === 0 ? <p className="section-empty">{t(state === 'done' ? 'flow.panel.stage.noTasksPast' : 'flow.panel.stage.noTasks')}{now && canAct && talk && <button type="button" className="btn sm" onClick={onWorkspace}>{t('flow.panel.stage.talk')}</button>}</p> : (
            [['mine', myTasks], ['others', otherTasks]].filter(([, rows]) => rows.length).map(([who, rows]) => (
              <React.Fragment key={who}>
                {myTasks.length > 0 && otherTasks.length > 0 && <div className="flow-who">{t(who === 'mine' ? 'flow.panel.stage.myTasks' : 'flow.panel.stage.otherTasks')}<span>{num(rows.length)}</span></div>}
                <ul className="flow-tasks">
                  {rows.map((task) => (
                <TaskRow key={task.id} task={task} reveal={reveal?.taskId === task.id ? reveal : null} stageId={stage.id} roomId={roomId} user={user} creatorName={members.find((m) => m.userId === taskCreator(task))?.name || ''} mine={task.ownerId === user.id} running={runningId === task.id}
                  held={flow?.held?.[task.id]} flow={flow} canAi={canAi} archived={archived} onTasks={onTasks} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} onFlowState={onFlowState} onWorkspace={onWorkspace} />
                  ))}
                </ul>
              </React.Fragment>
            ))
          )}
          {/* 사람이 할 일을 더하는 길은 목록 끝 한 줄(미리알림처럼). 누르면 그 자리에 입력칸이 열려요 */}
          {now && canAct && (adding
            ? <AddTask roomId={roomId} stageId={stage.id} stageLabel={stage.label} mates={cv?.mates || []} onTasks={onTasks} onToast={onToast} onClose={() => setAdding(false)} />
            : <button type="button" className="flow-add-line" onClick={() => setAdding(true)}><Icon.Plus size={16} /><span>{t('flow.panel.addTask')}</span></button>)}
          {dropped.length > 0 && (
            <details className="flow-dropped">
              <summary><Icon.Chevron size={12} />{t('flow.panel.stage.skipped', { n: dropped.length })}</summary>
              <ul className="flow-tasks">
                {dropped.map((task) => (
                  <TaskRow key={task.id} task={task} reveal={reveal?.taskId === task.id ? reveal : null} stageId={stage.id} roomId={roomId} user={user} mine={task.ownerId === user.id} running={false}
                    held={undefined} flow={flow} canAi={false} archived={archived} onTasks={onTasks} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} onFlowState={onFlowState} />
                ))}
              </ul>
            </details>
          )}

          {/* 지금 단계에서 내가 행동할 수 있을 때 */}
          {now && canAct && (
            <div className="flow-stage-actions">
              {/* 동작은 한 줄, 오른쪽 끝: 드문 동작(에이전트에게 말하기·할 일 없음·넘겨받기)이 하나면 이름이 보이는 글자 단추로, 둘부터는 ⋯ 메뉴에. [다음 단계로 넘기기]는 넘길 때가 되면 주 단추 */}
              {(() => {
                const more = [
                  talk && list.length > 0 && { key: 'talk', label: t('flow.panel.stage.talk'), run: onWorkspace },
                  mine && mine.state === 'pass' && { key: 'clear', label: t('flow.panel.stage.clearNone'), disabled: passBusy, run: () => pass(false) },
                  mine && !['pass', 'tasks', 'claimed'].includes(mine.state) && { key: 'none', label: t('flow.panel.markNone'), disabled: passBusy, run: () => pass(true) },
                  cv?.take && { key: 'take', label: t('flow.panel.stage.takeOver'), run: () => setClaimAsk('take') },
                  // 담당자를 바꾸는 일은 위의 [담당자 지정·변경]이 해요. 그 기능이 없는 서버에서만 예전 [담당 넘기기]를 둬요.
                  cv?.release && !canAssign && { key: 'release', label: t('flow.panel.stage.handOver'), run: () => setClaimAsk('release') },
                ].filter(Boolean);
                return (
                  <div className="flow-action-row">
                    {more.length === 1 && <button type="button" className="btn text sm" disabled={more[0].disabled} onClick={more[0].run}>{more[0].label}</button>}
                    {more.length > 1 && <IconButton className="flow-action-more" label={t('flow.panel.stage.more')} aria-haspopup="menu" aria-expanded={!!moreAt} active={!!moreAt} onClick={(e) => setMoreAt(moreAt ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>}
                    {moreAt && more.length > 1 && <Menu anchor={moreAt} align="right" width={200} onClose={() => setMoreAt(null)} label={t('flow.panel.stage.more')}>{more.map((m) => <MenuItem key={m.key} disabled={m.disabled} onClick={() => { setMoreAt(null); m.run(); }}>{m.label}</MenuItem>)}</Menu>}
                    {info && !info.last && (
                      <button type="button" className={`btn sm flow-advance${ready ? ' primary' : ''}`} onClick={() => onAsk(info)}>{t('flow.panel.stage.next')}<Icon.Right size={14} /></button>
                    )}
                  </div>
                );
              })()}
              {info?.last && !info.open && !adding && <p className="hint">{t('flow.panel.stage.lastStage')}</p>}
              {canAi && !adding && flow && !flow.ready && (flow.noFolder
                ? <p className="hint flow-need-folder"><span>{t('flow.panel.stage.needFolder')}</span><BusyButton className="btn sm text" busy={folderBusy} onClick={pickFolder}>{t('flow.brief.fix.folder')}</BusyButton></p>
                : <p className="hint">{sentenceLines(notReadyText(flow.notReady))}</p>)}
            </div>
          )}
          {claimAsk && (
            <Confirm title={claimAsk === 'take' ? t('flow.panel.stage.takeConfirm', { stage: stageLabelOf(stage, t) }) : t(runningId || planning ? 'flow.panel.stage.releaseStopConfirm' : 'flow.panel.stage.releaseConfirm', { stage: stageLabelOf(stage, t) })}
              {...(claimAsk === 'release' && (runningId || planning) ? { confirmLabel: t('misc.confirm.handOff'), danger: false } : {})} // 한국어 단추(넘기기)와 같이: 제목이 "멈추고 넘길까요"라 영어 제목 추측은 Stop(빨강)이 됨
              onClose={() => setClaimAsk(null)} onConfirm={() => claim(claimAsk)}>
              {claimAsk === 'release' && myTasks.some((task) => ['todo', 'doing', 'waiting'].includes(task.status)) && <p className="hint">{t('flow.panel.stage.releaseTitle')}</p>}
            </Confirm>
          )}
        </div>
      )}
    </li>
  );
}

// ---------- 내 차례가 오면 내 AI가 알아서 진행
// 켜도 스스로 제안하지 않는 채널(flow.autoIdle: 작업 공간이 없거나 작업 공간에서 함께 정하는 방식)에서는 바꿀 것이 없어 보이지 않아요(MR-02).

export function FlowAuto({ roomId, flow, onFlowState, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  // 3a-2: 자동 진행은 할 일 제안과 알림까지만(작업은 [시작]을 눌러야), 그 뜻이 보이는 이름을 써요(core/flowStart.mjs)
  const label = flowStartText(t).autoLabel;
  async function change(on) {
    setBusy(true);
    try { onFlowState(await window.room.flowSetAuto(roomId, on)); } catch (e) { onToast(e.message, null, 'error'); } finally { setBusy(false); }
  }
  return (
    <div className="flow-auto">
      <div className="flow-auto-text set-title">
        <b>{label}</b>
      </div>
      <Toggle checked={!!flow.auto} disabled={busy} onChange={change} label={label} />
    </div>
  );
}

// ---------- 방 정보의 흐름 구역: 내가 확인할 것, 진행 단계

// 내가 확인할 것(있을 때만, 늘 펼침): 채널 이해 요약 확인·분담 요청·할 일 제안·결과·답 확인 카드와, 지난 단계의 결과.
export function FlowChecks({ snap, user, online, flow, onOpenThread, onFlowState, onFlowReload, onToast }) {
  const { t } = useT();
  const { room } = snap;
  const roomId = room.id;
  const stages = roomStages(room);
  const { brief, plans, results, pastResults, answers, assigned, total } = checkLists(flow, room);
  const recipients = askableMembers(snap.members, { meId: user.id, activeOnly: true }); // 질문 받을 사람(core/botName.mjs)
  const consultFor = (r) => (flow?.consults || []).find((c) => c.id === r.consultId) || null;
  useEffect(() => {
    if (!flow) return;
    for (const [drafts, entries] of [[planDrafts, flow.plans], [resultDrafts, flow.results]]) {
      const pending = new Set((entries || []).map(entry => entry.id));
      for (const [id, draft] of drafts) if (draft.roomId === roomId && !pending.has(id)) drafts.delete(id);
    }
  }, [roomId, flow]);
  // 앱이 꺼져 있는 구성원(제안 카드의 질문 옆에 표시). 접속 정보를 모르면 표시하지 않음.
  const offlineIds = online instanceof Set ? new Set((snap.members || []).filter((m) => m.userId !== user.id && !online.has(m.userId)).map((m) => m.userId)) : null;
  // 따로 확인할 이유가 없는 결과가 둘 이상이면 한 번에 승인할 수 있습니다(카드에 요약과 넘길 내용이 그대로 보임).
  const bulk = approvableResults(results);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [dirtyIds, setDirtyIds] = useState(() => new Set());
  const markDirty = useCallback((id, on) => setDirtyIds((cur) => { if (cur.has(id) === on) return cur; const next = new Set(cur); if (on) next.add(id); else next.delete(id); return next; }), []);
  const [workingIds, setWorkingIds] = useState(() => new Set());
  const markWorking = useCallback((id, on) => setWorkingIds(cur => {
    const next = new Set(cur);
    if (on) next.add(id); else next.delete(id);
    return next;
  }), []);
  const submitting = bulk.some(result => workingIds.has(result.id));
  // 카드가 처리된 뒤 흐름 상태를 다시 읽습니다(App 이 번호표로 순서를 지킴). 읽지 못해도 카드의 단추는 풀립니다.
  const reload = useCallback(() => Promise.resolve(onFlowReload?.()).catch(() => {}), [onFlowReload]);
  async function approveAll() {
    if (bulkBusy || submitting) return;
    setBulkBusy(true);
    let done = 0;
    try {
      for (const r of bulk) {
        const own = dirtyIds.has(r.id) ? resultDrafts.get(r.id) : null; // 카드에서 고친 글이 있으면 고친 글로
        if (own && !own.text.trim()) continue; // 비워 둔 결과는 올리지 않고 카드에 남겨요
        await window.room.flowResolveResult(roomId, r.id, 'share', own ? { share: own.text.trim(), handoff: own.handoff.trim().slice(0, 4000) } : undefined);
        done += 1;
      }
    } catch (e) {
      // 중간에 실패하면 어디까지 올렸는지 함께 알립니다.
      onToast(bulkApproveText(bulk.length, done, e.message), null, 'error');
    } finally {
      await reload();
      setBulkBusy(false);
    }
  }
  if (!total) return null;
  return (
    <section id="info-checks" className="flow-checks" aria-label={t('flow.panel.checks.title')}>
      <h3>{t('flow.panel.checks.title')} <span>{num(total)}</span></h3>
      {brief && <BriefCheck roomId={roomId} brief={brief} members={snap.members} stages={stages} onRevise={room.direction?.rows?.length && !room.directionLocked ? (stageId) => window.dispatchEvent(new CustomEvent(DIRECTION_REVISE_EVENT, { detail: { roomId, stageId } })) : undefined} onToast={onToast} onDone={reload} />}
      {assigned.map((a) => <AssignedCard key={`${roomId}:${a.id}`} entry={a} roomId={roomId} userId={user.id} onToast={onToast} onFlowState={onFlowState} />)}
      {plans.map((p) => <PlanCard key={p.id} entry={p} roomId={roomId} tasks={snap.tasks} recipients={recipients} mates={p.stageId === room.stage ? claimView(stages.find((s) => s.id === room.stage), { room, members: snap.members, tasks: snap.tasks, meId: user.id }).mates : []} offline={offlineIds} onToast={onToast} onDone={reload} />)}
      {bulk.length > 1 && (
        <div className="flow-card-actions">
          <BusyButton className="btn primary sm" busy={bulkBusy} busyText={t('flow.panel.sharing')} disabled={submitting} onClick={approveAll}>{t('flow.panel.checks.approveAll', { n: bulk.length })}</BusyButton>
        </div>
      )}
      {results.map((r) => <ResultCard consult={consultFor(r)} onOpenThread={onOpenThread} recipients={recipients} key={r.id} entry={r} roomId={roomId} onToast={onToast} onDirty={markDirty} onWorking={markWorking} onDone={reload} locked={bulkBusy} />)}
      {answers.map((a) => <AnswerCard key={a.id} entry={a} roomId={roomId} onToast={onToast} onDone={reload} />)}
      {pastResults.length > 0 && (
        <>
          <div className="mini-label flow-past">{t('flow.panel.checks.past')}</div>
          {pastResults.map((r) => <ResultCard consult={consultFor(r)} onOpenThread={onOpenThread} recipients={recipients} key={r.id} entry={r} roomId={roomId} onToast={onToast} onDone={reload} />)}
        </>
      )}
    </section>
  );
}

// 진행 단계(늘 펼침): 나에게 온 부탁, 단계 목록(지금 단계만 펼침), 맨 아래 "내 에이전트가 할 일 제안" 스위치.
export function FlowStages({ snap, onWorkspace = null, taskFocus, user, online, flow, local = null, clock = undefined, onFlowState, onTasks, onRoomPatch, onJump, onOpenThread, onToast }) {
  const { t } = useT();
  const { room, me } = snap;
  const roomId = room.id;
  const stages = roomStages(room);
  const [openMap, setOpenMap] = useState({}); // 단계별로 사람이 접거나 펼친 것(없으면 지금 단계만 펼침)
  const focusedStage = taskFocus && snap.tasks?.find(task => task.id === taskFocus.taskId)?.stageId;
  useLayoutEffect(() => {
    if (focusedStage) setOpenMap(map => map[focusedStage] ? map : { ...map, [focusedStage]:true });
  }, [taskFocus, focusedStage]);
  const [groupOpen, setGroupOpen] = useState({}); // 끝난 단계·다음 단계 묶음을 펼쳤는지
  const listed = stages.map((stage, index) => ({ stage, index, state: stageState(stages, room.stage, stage.id) }));
  const groups = ['done', 'now', 'next'].map((kind) => ({ kind, items: listed.filter((s) => s.state === kind) })).filter((g) => g.items.length);
  // "에이전트가 판단하는 단계"는 담당 역할이 있는 단계와 섞여 있을 때만 적어요(모두 같으면 줄마다 같은 말이 되풀이돼요).
  const kinds = new Set(stages.map((s) => stageKind(room, s, snap.members)));
  const mixed = kinds.has('judged') && kinds.size > 1;
  const nowStage = stages.find((x) => x.id === room.stage) || null;
  const [ask, setAsk] = useState(null); // 단계 넘기기 확인 { open, stage, next }
  // 흐름의 일은 작업 공간 에이전트가 해요: 봇을 꺼 둬도 에이전트 플랫폼(room:local 의 agentAi, R2)이 있으면 자동 진행 스위치·제안 단추를 보여요.
  const agentAi = agentAiOf(local?.roomId === roomId ? local : null, me);
  const canAi = !!me && supportsAgentWork(agentAi) && !room.archived;

  async function advance(info, force, nominee = null) {
    try {
      const next = await window.room.flowAdvance(roomId, info.stage.id, force, nominee);
      if (next?.id === roomId) onRoomPatch?.({ room: next }); // 넘긴 결과(다음 단계)를 이벤트 전에 바로 보입니다.
      setAsk(null);
    } catch (e) {
      setAsk(null);
      const fail = advanceFailure(e, { force, open: info.open });
      if (fail.reask) return setAsk({ ...info, open: fail.reask, nominee }); // 고른 다음 단계 담당자는 다시 묻는 창에도 그대로(진행 줄 [넘기기]와 같음)
      onToast(fail.text, null, fail.tone);
    }
  }

  return (
    // 제목과 [설정]은 접는 줄(InfoPanel)에 있어요. 켜졌는지 꺼졌는지는 따로 말하지 않아요(D-24). 내 에이전트의 제안 스위치는 채널에서 켜져 있을 때만 뜻이 있어 그때만 보여요
    <section id="info-stages" className="flow-stages-sec" aria-label={t('flow.panel.stages')}>
      {/* 나에게 온 부탁이 맨 위(iPhone 진행 단계와 같은 자리) */}
      {nowStage && <StageAsk key={`${room.id}:${room.stageSeq}:${nowStage.assignment?.revision ?? 0}`} snap={snap} stage={nowStage} user={user} onRoomPatch={onRoomPatch} onToast={onToast} />}
      {/* 끝난 단계 한 줄 → 지금 단계(늘 펼침) → 다음 단계 한 줄. 누르면 그 묶음의 단계가 줄로 펼쳐져요. */}
      {groups.map(({ kind, items }) => {
        const rows = items.map(({ stage: s, index: i, state }) => {
          const open = openMap[s.id] ?? state === 'now';
          return (
            <StageItem key={s.id} stage={s} mixed={mixed} reveal={s.id === focusedStage ? taskFocus : null} index={i} state={state} open={open} onToggle={() => setOpenMap((m) => ({ ...m, [s.id]: !open }))}
              snap={snap} user={user} online={online} flow={flow} roomId={roomId} agentAi={agentAi} clock={clock} onTasks={onTasks} onRoomPatch={onRoomPatch} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} onFlowState={onFlowState} onAsk={setAsk} onWorkspace={onWorkspace} />
          );
        });
        if (kind === 'now') return <ol key={kind} className="flow-stage-list">{rows}</ol>;
        const open = groupOpen[kind] ?? items.some(({ stage }) => stage.id === focusedStage);
        const first = items[0].index + 1;
        const last = items[items.length - 1].index + 1;
        const left = kind === 'done' ? items.reduce((n, { stage }) => n + taskCounts(stageTasks(snap.tasks, stage.id)).open, 0) : 0; // 끝낸 단계에 두고 온 할 일(접혀 있어도 보이게)
        const names = items.map(({ stage }) => stageLabelOf(stage, t)).join(' · ');
        return (
          <div key={kind} className={`flow-group ${kind}${open ? ' open' : ''}`}>
            <button type="button" className="flow-group-head" aria-expanded={open} title={names} onClick={() => setGroupOpen((m) => ({ ...m, [kind]: !open }))}>
              {kind === 'done' && <span className="flow-group-mark" aria-hidden="true"><Icon.Check size={14} /></span>}
              <span className="flow-group-text">{kind === 'done' ? t(first === last ? 'flow.panel.doneOne' : 'flow.panel.doneRange', { first, last }) : t('flow.panel.nextStages', { names })}</span>
              {left > 0 && <span className="flow-group-left">{t('flow.panel.leftOpen', { n: left })}</span>}
              <span className="flow-stage-chev" aria-hidden="true"><Icon.Down size={14} /></span>
            </button>
            {open && <ol className="flow-stage-list">{rows}</ol>}
          </div>
        );
      })}
      {canAi && room.flow && flow && !flow.autoIdle && <FlowAuto roomId={roomId} flow={flow} onFlowState={onFlowState} onToast={onToast} />}
      {ask && (
        <AdvanceConfirm info={ask} room={room} members={snap.members} user={user} onClose={() => setAsk(null)} onConfirm={nominee => advance(ask, ask.open > 0, nominee)} />
      )}
    </section>
  );
}
