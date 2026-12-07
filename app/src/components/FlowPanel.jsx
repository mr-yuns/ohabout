import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AutoTextarea, Avatar, BusyButton, Chip, Confirm, Dot, HelpIcon, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, Select, Tip, Toggle } from '../ui.jsx';
import { RoomReferenceLink } from './RoomLink.jsx';
import { BriefCheck, EvidenceChips } from './FlowBrief.jsx';
import { CERTAINTY_HELP, CERTAINTY_LABEL, CERTAINTY_TONE, cardDone, cardPlan, cardWhy, waitRows } from '../lib/flowBrief.js';
import { Markdown } from '../lib/markdown.jsx';
import { clock, supportsAgentWork } from '../lib/format.js';
import { lockedText } from '../lib/locked.js';
import { mergeTaskEdit } from '../lib/taskEdit.js';
import { sentenceLines } from '../lib/lines.js';
import { roomStages, stageRoles, canActOnStage, taskCreator } from '../lib/stages.js';
import { askableMembers } from '../../core/botName.mjs';
import { FLOW_START_TEXT, blocksStart, flowStartRow } from '../../core/flowStart.mjs';
import { CarryChoice, openFlowResult, startFlowTask } from './FlowStartRow.jsx';
import {
  STAGE_STATE, TASK_STATUS, advanceAsk, advanceInfo, advanceView, canApprovePlan, canStartWithAi, cleanTaskTitle, judgeInfos, judgeLine, judgeWaiting,
  questionLine, stageKind,
  stageState, stageTasks, statusMoves, taskCounts, TASK_TITLE_LIMIT,
  approvableResults, bulkApproveText, planReceiptLabel, advanceFailure, checkLists, assignedLine, canDeclineTask, canRecallTask, objectJosa, claimLines, claimView, flowHelp,
  notReadyText,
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
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <>
      <button type="button" className="memo-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {<Icon.Chevron open={open} size={12} />}나만 보는 메모
      </button>
      {open && <Markdown text={text} className="ai-text memo" />}
    </>
  );
}

function ConditionAnswer({ roomId, entry, onToast, onDone, disabled }) {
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

  return <div className="flow-condition-answer" role="group" aria-label="조건 대기 답변">
    <p className="hint">나와 내 작업 공간만 봐요.</p>
    {conditions.length > 1 ? <><label className="flow-condition-label" htmlFor={`condition-${entry.id}`}>답할 조건</label>
    <Select id={`condition-${entry.id}`} className="flow-condition-select" value={selected} disabled={busy} onChange={setSelected} options={conditions.map((condition, index) => ({ value: index, label: condition }))} /></> : <p className="selectable">{current}</p>}
    <AutoTextarea className="share-input flow-condition-input" value={answer} disabled={busy} min={48} max={160} maxLength={4000}
      aria-label="조건에 대한 답변" placeholder="답변 입력" onChange={event => setAnswer(event.target.value)} />
    <BusyButton className="btn sm primary" busy={busy} busyText="답변하는 중" disabled={disabled || !current || !answer.trim()} onClick={submit}>답하고 제안받기</BusyButton>
  </div>;
}

// 질문 목록: 승인하면 그 구성원에게 내 AI 이름으로 올라가요. 하나씩 뺄 수 있어요.
// offline: 지금 앱이 꺼져 있는 구성원 번호(그 사람에게 가는 질문 옆에 "앱이 꺼져 있어요"를 붙임. 뺄지는 사람이 정함)
function QuestionList({ list, onRemove, label, offline = null, disabled = false, recipients, onRecipient }) {
  if (!list.length) return null;
  return (
    <div className="flow-qs">
      <div className="mini-label">{label}</div>
      <ul>
        {list.map((q) => (
          <li key={q.k}>
            <span className="flow-q-text selectable">{questionLine(q)}</span>
            {recipients && onRecipient && <PlanPerson people={recipients} value={q.to} missingName={q.toName}
              label={`‘${q.text}’ 수신자 선택`} disabled={disabled} onChange={person => onRecipient(q.k, person)} />}
            {offline?.has(q.to) && <Chip tone="warn" title="이 구성원의 앱이 꺼져 있어 답이 늦을 수 있어요.">앱이 꺼져 있어요</Chip>}
            <IconButton disabled={disabled} label={`${q.toName || '구성원'}에게 보낼 질문 빼기`} onClick={() => onRemove(q.k)}><Icon.Close size={12} /></IconButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

const withKeys = (list) => (list || []).map((x, k) => ({ ...x, k }));

// 내 AI가 제안한 할 일: 항목마다 제목을 고치거나 뺄 수 있고, [승인]하면 방에 올라갑니다.
// mates: 나눠 맡길 수 있는 같은 역할 구성원(내가 맡았거나 아직 아무도 맡지 않았을 때). 있으면 항목마다 맡을 사람을 고릅니다(기본은 AI의 제안).
// onDone: 처리에 성공한 뒤 흐름 상태를 다시 읽습니다. 바뀐 상태 알림이 오지 않아도 카드가 "올리는 중"에 머물지 않게, 읽은 뒤에는 단추를 풉니다(다른 카드도 같음).
const planDrafts = new Map();
const resultDrafts = new Map();
// 작성 중인 검토본은 이 창에서만 유지합니다. 방·계정 자료를 비우면 함께 지웁니다.
export function clearPlanDrafts(roomId) {
  for (const drafts of [planDrafts, resultDrafts]) {
    for (const [id, draft] of drafts) if (roomId == null || draft.roomId === roomId) drafts.delete(id);
  }
}

function PlanPerson({ people, value, missingName, self, label, disabled, onChange }) {
  const [anchor, setAnchor] = useState(null);
  const who = people.find(p => p.userId === value);
  const missing = value != null && !who;
  const shown = who?.name || (missing ? `${missingName || '구성원'} · 다시 선택` : self ? '나' : '수신자 선택');
  return <div className="flow-plan-person">
    {/* 읽어 주는 이름에도 지금 고른 사람을 넣습니다(aria-label 이 단추 글자를 가리므로). */}
    <button type="button" className="btn sm" aria-label={`${label}: ${shown}`}
      aria-haspopup="menu" aria-expanded={!!anchor} disabled={disabled} onClick={e => setAnchor(e.currentTarget)}>
      {shown} <Icon.Down size={12} />
    </button>
    {anchor && !disabled && <Menu anchor={anchor} width={210} onClose={() => setAnchor(null)}>
      {self && <MenuItem checked={value == null} onClick={() => { onChange(null); setAnchor(null); }}>나</MenuItem>}
      {people.map(p => <MenuItem key={p.userId} checked={p.userId === value} hint={people.some(other => other.userId !== p.userId && other.name === p.name) ? p.email || p.role : p.role || p.email} onClick={() => { onChange(p); setAnchor(null); }}>{p.name}</MenuItem>)}
    </Menu>}
  </div>;
}

// 짧은 카드 형식(entry.cards): 할 일마다 제목·까닭·확실한 정도·근거 칩·완료 기준과 [승인][수정][나중에][질문]. 승인을 누른 카드만 등록합니다.
// 다른 사람을 기다리는 것은 접힌 "기다리는 것"에, 나중에로 뺀 카드는 접힌 목록에 두고 되돌릴 수 있습니다. 예전 제안은 제목·메모 칸으로 보입니다.
function PlanCard({ entry, roomId, tasks, mates = [], recipients, offline, onToast, onDone }) {
  const cards = cardPlan(entry);
  const [draft, setDraft] = useState(() => planDrafts.get(entry.id) || {items:withKeys(entry.items), questions:withKeys(entry.questions), picked:[], later:[]});
  const [editing, setEditing] = useState(null); // 카드 형식에서 [수정]을 누른 할 일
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
  // 등록할 할 일: 카드 형식은 [승인]을 누른 카드만, 예전 형식은 목록 전체
  const sending = cards && !pending ? items.filter(item => picked.includes(item.k)) : items;
  const hasWait = !!entry.held?.length;
  const ok = canApprovePlan(sending, questions) &&
    sending.every(item => item.ownerId == null || mates.some(p => p.userId === item.ownerId)) &&
    questions.every(q => q.text.trim() && recipients.some(p => p.userId === q.to));
  // 승인할 수 없을 때 까닭(단추 아래에 보임)
  const blockedWhy = pending || ok ? ''
    : cards && items.length && !sending.length && !questions.length ? '등록할 할 일에서 ‘승인’을 눌러 주세요.'
    : !items.length && !questions.length ? '올릴 할 일과 질문이 없어요. 이 단계에서 할 일이 없으면 ‘할 일 없음으로 표시’를 눌러 주세요.'
    : !items.every(item => item.ownerId == null || mates.some(p => p.userId === item.ownerId)) ? '담당자가 채널에서 빠졌어요. 담당자를 다시 선택해 주세요.'
    : !questions.every(q => q.text.trim() && recipients.some(p => p.userId === q.to)) ? '질문 내용과 받을 사람을 확인해 주세요.'
    : '할 일 제목과 내용을 확인해 주세요.';
  const existing = new Map((tasks || []).filter(t => t.stageId === entry.stageId && !t.locked && ['todo', 'doing', 'waiting'].includes(t.status))
    .map(t => [cleanTaskTitle(t.title).toLocaleLowerCase(), t]));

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
    // 카드 형식에서 새로 더한 할 일은 바로 수정 칸으로 열고 등록 대상에 넣습니다.
    if (cards && field === 'items') setEditing(k);
    update({...draft, [field]:[...draft[field], {k, ...row}], ...(cards && field === 'items' ? {picked:[...picked, k]} : {})});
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
      if (result?.unposted) onToast('등록된 항목이 없어요. 제안을 수정하거나 다시 승인할 수 있어요.');
      else {
        planDrafts.delete(entry.id);
        if (action !== 'decline') {
          onToast(`승인했어요. ${planReceiptLabel(result)}`);
        }
      }
      await onDone?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }

  const owner = (it, i) => (mates.length > 0 || it.ownerId) && <div className="flow-item-owner-row"><span>담당자</span><PlanPerson people={mates} value={it.ownerId} missingName={it.ownerName} self label={`할 일 ${i+1} 담당자`}
    disabled={locked} onChange={p => patch('items',it.k,{ownerId:p?.userId,ownerName:p?.name})} /></div>;
  const source = it => it.sourceQuote && (
    <details className="flow-source">
      <summary>{it.sourceAnswer ? '내가 입력한 조건 답변' : it.sourceReported ? '봇 인용 · 원문 확인 필요' : it.sourceTool ? '연결된 도구에서 확인한 근거' : '문서 근거'}</summary>
      <blockquote className="selectable">{it.sourceQuote}</blockquote>
      {it.sourceUrl && <RoomReferenceLink url={it.sourceUrl} />}
    </details>
  );
  const waits = cards ? waitRows(entry) : [];
  const cardList = <ul className="flow-items plan-cards">
    {items.map((it, i) => {
      const on = pending || picked.includes(it.k);
      const open = editing === it.k && !locked;
      const overlap = existing.get(cleanTaskTitle(it.title).toLocaleLowerCase());
      const why = cardWhy(it);
      const done = cardDone(it);
      return <li key={it.k} className={`plan-card${on ? ' on' : ''}`}>
        {open ? <>
          <input className="flow-item-title" data-plan-input={'items'+it.k} value={it.title} maxLength={TASK_TITLE_LIMIT} aria-label={`할 일 ${i+1} 제목`} placeholder="할 일 제목" onChange={e => patch('items',it.k,{title:e.target.value})} />
          <AutoTextarea className="share-input" value={it.note || ''} min={42} max={180} maxLength={2000}
            placeholder="작업 메모와 완료 기준" aria-label={`할 일 ${i+1} 작업 메모와 완료 기준`} onChange={e => patch('items',it.k,{note:e.target.value})} />
        </> : <>
          <div className="plan-card-head">
            <span className="plan-card-title selectable">{it.title || '제목 없음'}</span>
            {it.certainty && <Chip tone={CERTAINTY_TONE[it.certainty]} title={CERTAINTY_HELP[it.certainty]}>{CERTAINTY_LABEL[it.certainty]}</Chip>}
          </div>
          {why && <p className="plan-card-why selectable">{why}</p>}
          {it.evidence?.length ? <EvidenceChips sources={entry.sources} items={it.evidence} id={`ev-${entry.id}-${it.k}`} /> : source(it)}
          {done && <p className="plan-card-done selectable"><b>완료 기준</b> {done}</p>}
        </>}
        {overlap && <p className="hint warn">같은 제목의 할 일이 있어요 · {overlap.ownerName || '구성원'} · {TASK_STATUS[overlap.status]}</p>}
        {owner(it, i)}
        {!pending && <div className="plan-card-actions">
          <button type="button" className={`btn sm${on ? ' primary' : ''}`} aria-pressed={on} disabled={locked || !cleanTaskTitle(it.title)} onClick={() => togglePick(it.k)}>{on ? <><Icon.Check size={12} />승인함</> : '승인'}</button>
          <button type="button" className="btn text sm" aria-expanded={open} disabled={locked} onClick={() => setEditing(open ? null : it.k)}>{open ? '수정 끝' : '수정'}</button>
          <button type="button" className="btn text sm" disabled={locked} onClick={() => putOff(it)}>나중에</button>
          {recipients.length > 0 && <button type="button" className="btn text sm" disabled={locked || questions.length >= 2} title={questions.length >= 2 ? '질문은 두 개까지 보낼 수 있어요.' : undefined} onClick={() => add('questions', `「${cleanTaskTitle(it.title)}」 `)}>질문</button>}
        </div>}
      </li>;
    })}
  </ul>;
  const fields = <div className="flow-plan-form" ref={form}>
    {entry.reason && <p className="approval-reason warn">{sentenceLines(entry.reason)}</p>}
    {cards ? cardList : <ul className="flow-items">
      {items.map((it,i) => {
        const overlap = existing.get(cleanTaskTitle(it.title).toLocaleLowerCase());
        return <li key={it.k}>
          <div className="flow-item-row">
            <input className="flow-item-title" data-plan-input={'items'+it.k} value={it.title} maxLength={TASK_TITLE_LIMIT} aria-label={`할 일 ${i+1} 제목`} placeholder="할 일 제목" disabled={locked} onChange={e => patch('items',it.k,{title:e.target.value})} />
            <IconButton label={`할 일 ${i+1} 빼기`} disabled={locked} onClick={() => change('items', items.filter(x=>x.k!==it.k))}><Icon.Close size={12} /></IconButton>
          </div>
          <AutoTextarea className="share-input" value={it.note || ''} min={42} max={180} maxLength={2000} disabled={locked}
            placeholder="작업 메모와 완료 기준" aria-label={`할 일 ${i+1} 작업 메모와 완료 기준`} onChange={e => patch('items',it.k,{note:e.target.value})} />
          {it.sourceQuote && (
            <details className="flow-source">
              <summary>{it.sourceAnswer ? '내가 입력한 조건 답변' : it.sourceReported ? '봇 인용 · 원문 확인 필요' : it.sourceTool ? '연결된 도구에서 확인한 근거' : '문서 근거'}</summary>
              <blockquote className="selectable">{it.sourceQuote}</blockquote>
              {it.sourceUrl && <RoomReferenceLink url={it.sourceUrl} />}
            </details>
          )}
          {overlap && <p className="hint warn">같은 제목의 할 일이 있어요 · {overlap.ownerName || '구성원'} · {TASK_STATUS[overlap.status]}</p>}
          {owner(it, i)}
        </li>;
      })}
    </ul>}
    {later.length > 0 && <details className="flow-fold">
      <summary>{`나중에 볼 할 일 ${later.length}`}</summary>
      <ul>{later.map(it => <li key={it.k}><span className="selectable">{it.title}</span><button type="button" className="link-btn" disabled={locked} onClick={() => bringBack(it)}>되돌리기</button></li>)}</ul>
    </details>}
    {!pending && <button className="link-btn flow-plan-add" type="button" disabled={busy || items.length >= 20} onClick={() => add('items')}><Icon.Plus size={14}/>할 일 추가</button>}
    {(questions.length > 0 || recipients.length > 0) && <div className="flow-plan-questions">
      {questions.length > 0 && <div className="mini-label">구성원에게 보낼 질문</div>}
      {questions.map((q,i) => <div key={q.k} className="flow-plan-question">
        <div className="flow-item-row">
          <PlanPerson people={recipients} value={q.to} missingName={q.toName} label={`질문 ${i+1} 받을 사람`} disabled={locked} onChange={p=>patch('questions',q.k,{to:p.userId,toName:p.name})} />
          {offline?.has(q.to) && <Chip tone="warn">오프라인</Chip>}
          <IconButton label={`질문 ${i+1} 빼기`} disabled={locked} onClick={() => change('questions',questions.filter(x=>x.k!==q.k))}><Icon.Close size={12}/></IconButton>
        </div>
        <AutoTextarea className="share-input" data-plan-input={'questions'+q.k} aria-label={`질문 ${i+1} 내용`} placeholder="확인이 필요한 내용" value={q.text} disabled={locked} maxLength={2000} min={42} max={150} onChange={e=>patch('questions',q.k,{text:e.target.value})} />
      </div>)}
      {!pending && !!recipients.length && <button className="link-btn" type="button" disabled={busy || questions.length >= 2} onClick={()=>add('questions')}><Icon.Plus size={14}/>질문 추가</button>}
    </div>}
    {cards ? <>
      {waits.length > 0 && <details className="flow-fold">
        <summary>{`기다리는 것 ${waits.length}`}</summary>
        <ul>{waits.map((w, i) => <li key={i}><b className="selectable">{w.title}</b>{(w.who || w.what) && <span className="flow-fold-sub selectable">{[w.who, w.what].filter(Boolean).join(' · ')}</span>}</li>)}</ul>
      </details>}
      {!!entry.notes?.length && <details className="flow-fold">
        <summary>{`제안에서 뺀 것 ${entry.notes.length}`}</summary>
        <ul>{entry.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      </details>}
    </> : <>
      {!!entry.held?.length && <div className="flow-notes"><div className="mini-label">보류 중인 일</div><ul>{entry.held.map((n,i)=><li key={i}>{n}</li>)}</ul></div>}
      {!!entry.notes?.length && <div className="flow-notes"><div className="mini-label">제안에서 제외한 내용</div><ul>{entry.notes.map((n,i)=><li key={i}>{n}</li>)}</ul></div>}
    </>}
    <Memo text={entry.memo}/>
    {pending && <p className="hint" role="status">등록 여부 확인하는 중</p>}
  </div>;
  const actions = <div className="flow-card-actions">
      {blockedWhy && <p className="hint flow-card-hint" role="status">{blockedWhy}</p>}
      {!pending && <button className="btn danger sm" disabled={busy} onClick={()=>resolve('decline')}>{hasWait ? '제안 닫기' : '할 일 없음으로 표시'}</button>}
      <BusyButton className="btn primary sm" busy={busy} busyText={pending ? '확인하는 중' : '등록하는 중'} disabled={!pending && !ok} onClick={()=>resolve(pending ? 'check' : 'approve')}>{pending ? '승인 결과 확인' : cards ? (sending.length ? `승인한 ${sending.length}개 등록` : questions.length ? '질문 보내기' : '등록') : '승인'}</BusyButton>
  </div>;
  return <div className="flow-card" role="group" aria-label="할 일 제안 검토">
    <CardHead kind="할 일 제안" sub={`‘${entry.stageLabel}’ 단계`} at={entry.at}>
      <button type="button" className="link-btn" aria-label="제안 넓게 보기" aria-haspopup="dialog" onClick={() => setExpanded(true)}>넓게 보기</button>
    </CardHead>
    {expanded ? createPortal(
      // 넓게 보기: 고친 내용은 카드(이 컴포넌트)에 남으므로 창을 닫아도 잃지 않습니다. 바깥 누르기·Esc 에 "쓴 내용이 사라져요"를 묻지 않습니다.
      <Modal title="할 일 제안 검토" desc={`‘${entry.stageLabel}’ 단계`} size="plan-review" dirty={false} onClose={() => setExpanded(false)} foot={actions}>
        {fields}
      </Modal>, document.body,
    ) : <>{fields}{actions}</>}
  </div>;
}

// 남이 보낸 질문에 내 AI가 쓴 답: 내가 확인해야 방에 올라갑니다(답을 기다리는 다른 담당자의 일이 멈추지 않게 여기에서 바로 확인).
function AnswerCard({ entry, roomId, onToast, onDone }) {
  const [text, setText] = useState(entry.share || '');
  const [busy, setBusy] = useState(false);
  async function resolve(action) {
    setBusy(true);
    try {
      await window.room.aiReview(roomId, entry.id, action, action === 'share' ? { share: text.trim() } : undefined);
      await onDone?.();
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flow-card">
      <CardHead kind="답 확인" sub={`「${entry.title}」`} at={entry.at} />
      {entry.reason && <p className="approval-reason warn">{sentenceLines(entry.reason)}</p>}
      <AutoTextarea className="share-input" value={text} min={64} max={240} disabled={busy} aria-label="채널에 올릴 답" onChange={(e) => setText(e.target.value)} />
      <Memo text={entry.memo} />
      <p className="hint flow-card-hint">승인하면 이 답을 채널에 공유해요.</p>
      <div className="flow-card-actions">
        <button className="btn danger sm" disabled={busy} onClick={() => resolve('discard')}>버리기</button>
        <BusyButton className="btn primary sm" busy={busy} busyText="공유하는 중" disabled={!text.trim()} onClick={() => resolve('share')}>승인</BusyButton>
      </div>
    </div>
  );
}

// 같은 역할 구성원이 나에게 맡긴 할 일: 내가 승인해야 내 AI가 작업합니다(제목·메모를 고쳐 승인할 수 있음). 거절하면 맡긴 사람에게 돌려보냅니다.
function AssignedCard({ entry, roomId, userId, onToast, onFlowState }) {
  const [draft, setDraft] = useState(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const { title, note, revision } = draft || entry;
  const stale = conflict || (draft && entry.revision > draft.revision);
  const change = fields => setDraft({ title, note, revision, ...fields });
  async function reload() {
    setBusy(true);
    try {
      const snap = await window.room.api('GET', `/api/rooms/${roomId}`);
      const task = snap.tasks?.find(t => t.id === entry.id);
      if (!task || task.locked || task.status !== 'todo' || task.ownerId !== userId || taskCreator(task) === userId || task.stageId !== snap.room.stage) {
        onToast('이 분담 요청을 더 이상 처리할 수 없어요.');
        return;
      }
      setDraft({ title: task.title, note: task.note || '', revision: task.revision });
      setConflict(false);
    } catch (e) { onToast(e.message, null, 'error'); }
    finally { setBusy(false); }
  }
  async function resolve(action) {
    if (stale || busy) return;
    setBusy(true);
    try {
      const edited = action === 'approve' ? { title: cleanTaskTitle(title), note } : {};
      if (Number.isSafeInteger(revision)) edited.expectedRevision = revision;
      onFlowState?.(await window.room.flowResolveAssigned(roomId, entry.id, action, edited));
    } catch (e) {
      if (e.code === 'task_changed') setConflict(true);
      else onToast(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flow-card">
      <CardHead kind="분담 요청" sub={`${entry.fromName || '구성원'} 님이 분담을 요청했어요`} at={entry.at} />
      <div className="flow-item-row"><input className="flow-item-title" value={title} maxLength={TASK_TITLE_LIMIT} aria-label="분담 요청 할 일 제목" title={assignedLine(entry)} disabled={busy} onChange={(e) => change({ title: e.target.value })} /></div>
      <AutoTextarea className="share-input" value={note} min={48} max={200} maxLength={2000} disabled={busy} placeholder="메모가 없어요." aria-label="분담 요청 할 일 메모" onChange={(e) => change({ note: e.target.value })} />
      {stale && <p className="hint warn" role="alert">분담 요청이 바뀌었어요. <button type="button" className="link-btn" disabled={busy} onClick={reload}>최신 요청으로 입력 바꾸기</button></p>}
      <p className="hint flow-card-hint">승인하면 내 할 일이 돼요.</p>
      <div className="flow-card-actions">
        <button className="btn danger sm" disabled={busy || stale} onClick={() => resolve('decline')}>거절</button>
        <BusyButton className="btn primary sm" busy={busy} busyText="처리하는 중" disabled={stale || !cleanTaskTitle(title)} onClick={() => resolve('approve')}>승인</BusyButton>
      </div>
    </div>
  );
}

// 내 AI가 끝낸(또는 막힌) 할 일의 결과: 끝낸 결과는 방에 올릴 글을 고칠 수 있고, 막힌 결과는 이유와 올릴 질문을 봅니다.
// locked: [모두 승인]이 도는 동안에는 이 카드의 칸과 단추도 막습니다(같은 결과를 두 번 올리지 않게).
function ResultCard({ entry, roomId, recipients, onOpenThread, onToast, onDone, onDirty, onWorking, locked = false }) {
  const done = entry.outcome === 'done';
  const ask = entry.outcome === 'ask'; // 내 AI가 나에게 물은 것: 여기서 답하면 그 답으로 이어 함
  const saved = resultDrafts.get(entry.id);
  const [text, setText] = useState(() => saved?.text ?? entry.share ?? '');
  const [answer, setAnswer] = useState(() => saved?.answer ?? '');
  const [handoff, setHandoff] = useState(() => saved?.handoff ?? entry.handoff ?? '');
  const [qs, setQs] = useState(() => saved?.qs ?? withKeys(entry.questions));
  useEffect(() => {
    if (entry.publishPending) resultDrafts.delete(entry.id);
    else resultDrafts.set(entry.id, {roomId, text, answer, handoff, qs});
  }, [entry.id, entry.publishPending, roomId, text, answer, handoff, qs]);
  const [working, setBusy] = useState(false);
  const busy = working || locked;
  const readyQuestions = qs.length > 0 && qs.every(q => recipients.some(person => person.userId === q.to));
  // 고치는 중인지([모두 승인]은 적힌 그대로 올리므로, 고친 카드가 있으면 막습니다)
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
    } finally {
      setBusy(false);
      onWorking?.(entry.id, false);
    }
  }

  return (
    <div className="flow-card" data-flow-result={entry.id} tabIndex={-1}>
      <CardHead kind={done ? '결과 확인' : ask ? '내 답이 필요한 할 일' : '막힌 할 일'} sub={`「${entry.title}」`} at={entry.at} />
      {entry.reason && <p className="approval-reason warn">{sentenceLines(entry.reason)}</p>}
      {done ? (
        <>
          {entry.basis?.lines?.length > 0 && <details className="review-answer-basis" open={!!entry.basisChanged}>
            <summary>{entry.basisChanged ? '변경된 팀 답변' : '참고한 팀 답변'}</summary>
            <p className="selectable">{entry.basis.lines.join('\n')}</p>
            {entry.basis.questionIds.map((id, i) => <button type="button" className="link-btn" key={id} onClick={() => onOpenThread?.(id)}>질문 원문 보기{entry.basis.questionIds.length > 1 ? ' ' + (i + 1) : ''}</button>)}
          </details>}
          <AutoTextarea className="share-input" value={entry.publishPending ? entry.share : text} min={64} max={240} disabled={busy || entry.publishPending} aria-label="채널에 올릴 결과" onChange={(e) => setText(e.target.value)} />
          <div className="mini-label">넘길 내용</div>
          <AutoTextarea className="share-input" value={entry.publishPending ? entry.handoff : handoff} min={64} max={320} maxLength={4000} disabled={busy || entry.publishPending} placeholder="넘길 내용이 없어요." aria-label="다음 담당자에게 넘길 내용" onChange={(e) => setHandoff(e.target.value)} />
          {entry.evidence && (
            <>
              <div className="mini-label">실행 증거</div>
              <p className="flow-blocked selectable">{entry.evidence}</p>
            </>
          )}
        </>
      ) : ask ? (
        <>
          <div className="mini-label">막힌 이유</div>
          <p className="flow-blocked selectable">{entry.share || '이유를 적지 않았어요.'}</p>
          <div className="mini-label">작업 공간의 질문</div>
          <ul className="flow-ask-list">{(entry.questions || []).map((q, i) => <li key={i} className="selectable">{q.text}</li>)}</ul>
          <AutoTextarea className="share-input" value={answer} min={64} max={240} maxLength={4000} disabled={busy} placeholder="내 답을 입력해 주세요." aria-label="작업 공간의 질문에 대한 내 답" onChange={(e) => setAnswer(e.target.value)} />
          {entry.notes?.length > 0 && (
            <div className="flow-notes">
              <div className="mini-label">질문으로 만들지 못한 것</div>
              <ul>{entry.notes.map((n, i) => <li key={i} className="selectable">{n}</li>)}</ul>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="mini-label">막힌 이유</div>
          <p className="flow-blocked selectable">{entry.share || '이유를 적지 않았어요.'}</p>
          <QuestionList list={entry.publishPending ? withKeys(entry.questions) : qs} label="올릴 질문" recipients={recipients} onRecipient={(key, person) => setQs(list => list.map(q => q.k === key ? { ...q, to:person.userId, toName:person.name } : q))}
            disabled={busy || entry.publishPending} onRemove={(k) => setQs((l) => l.filter((x) => x.k !== k))} />
          {entry.notes?.length > 0 && (
            <div className="flow-notes">
              <div className="mini-label">질문으로 만들지 못한 것</div>
              <ul>{entry.notes.map((n, i) => <li key={i} className="selectable">{n}</li>)}</ul>
            </div>
          )}
        </>
      )}
      <Memo text={entry.memo} />
      <p className="hint flow-card-hint">{sentenceLines(entry.publishPending ? '먼저 채널에 결과가 공유됐는지 확인해 주세요.' : done ? '승인하면 채널에 공유해요.' : ask ? '답하면 작업 공간에서 그 답으로 이어서 해요.' : '승인하면 질문이 올라가요.')}</p>
      <div className="flow-card-actions">
        {!entry.publishPending && <button className="btn danger sm" disabled={busy} title="할 일로 돌아가 멈춰 둬요" onClick={() => resolve('discard')}>버리기</button>}
        <BusyButton className="btn primary sm" busy={working} busyText={entry.publishPending ? '확인하는 중' : ask ? '보내는 중' : '공유하는 중'} disabled={locked || (!entry.publishPending && (done ? !text.trim() : ask ? !answer.trim() : !readyQuestions))} onClick={() => resolve('share')}>{entry.publishPending ? '게시 결과 확인' : ask ? '답하고 이어 하기' : entry.basisChanged ? '최신 답 확인 후 승인' : '승인'}</BusyButton>
      </div>
    </div>
  );
}

// ---------- 할 일 한 줄

function StatusGlyph({ status, running }) {
  if (status === 'done') return <Icon.Check size={14} />;
  if (status === 'doing') return running ? <i className="spin sm accent" aria-hidden="true" /> : <Dot tone="accent" />;
  if (status === 'waiting') return <Dot tone="warn" />;
  return <Dot tone="idle" />;
}

function WaitingQuestion({ roomId, id, userId, onAnswer }) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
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
    });
    return () => { current = false; off(); };
  }, [roomId, id, retry]);
  if (!result) return <p className="hint" role="status"><LoadingText text="질문 원문을 불러오는 중" /></p>;
  const m = result.message;
  if (!m) return <p className="hint warn" role="alert">{result.missing ? '질문 원문을 볼 수 없어요.' : '질문을 불러오지 못했어요.'} <button type="button" className="link-btn" onClick={() => { setResult(null); setRetry(n => n + 1); }}>다시 시도</button></p>;
  const targets = m.meta?.targets?.length ? m.meta.targets : [{userId: m.targetUserId, name: m.targetName}];
  const mine = targets.some(t => t.userId === userId);
  const declinedAi = m.meta?.closed || m.meta?.closedBy?.includes(userId);
  return <div className="flow-task-question-card">
    <p className="flow-task-question-meta">{targets.map(t => t.name || '담당자').join(', ')}에게 보낸 질문</p>
    <p className="flow-task-question-body selectable">{lockedText(m) || m.body}</p>
    {declinedAi && <p className="hint">봇의 답변은 닫혔어요. 직접 작성한 답글은 할 일에 전달돼요.</p>}
    {mine && !m.locked && onAnswer && <button type="button" className="btn sm" onClick={() => onAnswer(id)}>질문에 답하기</button>}
  </div>;
}

function TaskRow({ task, reveal, stageId, roomId, user, creatorName = '', mine, running, held, flow, canAi, archived, onTasks, onJump, onOpenThread, onToast, onFlowState }) {
  const [open, setOpen] = useState(false);
  const rowButton = useRef(null);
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
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(task.title || '');
  const [editNote, setEditNote] = useState(task.note || '');
  const [editOriginalTitle, setEditOriginalTitle] = useState(task.title || '');
  const [editOriginalNote, setEditOriginalNote] = useState(task.note || '');
  const [editRevision, setEditRevision] = useState(task.revision);
  const [editConflict, setEditConflict] = useState(false);
  const [fieldConflicts, setFieldConflicts] = useState({});
  const [declining, setDeclining] = useState(false); // [돌려보내기] 확인 창
  const [recalling, setRecalling] = useState(false); // [거두기] 확인 창
  const [handoffDraft, setHandoffDraft] = useState(null);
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

  useEffect(() => {
    if (!editing) return;
    if (!editable || (editRevision !== undefined && task.revision !== undefined && task.revision !== editRevision)) setEditConflict(true);
  }, [editing, editable, editRevision, task.revision]);

  function beginEdit() {
    setEditTitle(task.title || '');
    setEditNote(task.note || '');
    setEditOriginalTitle(task.title || '');
    setEditOriginalNote(task.note || '');
    setEditRevision(task.revision);
    setEditConflict(false);
    setFieldConflicts({});
    setEditing(true);
  }

  useEffect(() => {
    if (!editing) return undefined;
    const focus = requestAnimationFrame(() => document.querySelector(`[aria-label="할 일 제목 수정"][data-task-id="${task.id}"]`)?.focus());
    return () => cancelAnimationFrame(focus);
  }, [editing, task.id]);

  function cancelEdit() {
    setEditing(false);
    setEditConflict(false);
    setFieldConflicts({});
    requestAnimationFrame(() => document.querySelector(`[data-task-row="${task.id}"]`)?.focus());
  }

  const saveEdit = () => run(async () => {
    if (!editable || editConflict || Object.keys(fieldConflicts).length) return;
    const titleValue = cleanTaskTitle(editTitle);
    if (!titleValue) {
      onToast('할 일 제목을 입력해 주세요.', null, 'error');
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
      setEditConflict(false);
      setFieldConflicts({});
      requestAnimationFrame(() => document.querySelector(`[data-task-row="${task.id}"]`)?.focus());
    } catch (e) {
      if (e.code === 'task_changed') {
        setEditConflict(true);
        return;
      }
      throw e;
    }
  });

  const refreshEdit = () => run(async () => {
    const latestTasks = await window.room.tasksList(roomId) || [];
    const latest = latestTasks.find((item) => item.id === task.id);
    if (!latest) {
      cancelEdit();
      onToast('이 할 일이 더 이상 보이지 않아요.', null, 'error');
      return;
    }
    onTasks(latestTasks);
    const merged = mergeTaskEdit(
      { title: editOriginalTitle, note: editOriginalNote },
      { title: editTitle, note: editNote },
      latest,
      fieldConflicts,
    );
    setEditTitle(merged.title);
    setEditNote(merged.note);
    setEditOriginalTitle(latest.title || '');
    setEditOriginalNote(latest.note || '');
    setEditRevision(latest.revision);
    setEditConflict(!!latest.locked || latest.ownerId !== user.id || !['todo', 'doing', 'waiting'].includes(latest.status));
    setFieldConflicts(merged.conflicts);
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
    const revision = draft?.revision ?? task.revision;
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
  // [시작]: 시작 줄과 같은 길(작업 공간 열기·넘겨받기 확인 창·확인 카드, 옛 세션이 있으면 이어 갈지 고르기)
  const [choosing, setChoosing] = useState(false);
  const start = (carry = null) => run(() => startFlowTask(roomId, task.id, { carry, onChoose: () => setChoosing(true), onToast, onFlowState }));
  // 이 할 일이 위의 시작 줄("할 일이 왔어요")에 떠 있으면 그 줄의 [시작]만 보여요(같은 단추를 두 번 두지 않음)
  const inStartRow = (() => { const r = flowStartRow(flow); return r?.kind === 'incoming' && r.taskId === task.id; })();
  // 이 단계에 확인할 것(결과·내 답이 필요한 질문·막힌 할 일)이 있으면 [시작] 대신 [확인하기](답하지 않은 채 같은 일을 다시 돌리지 않게, 3a-2 2차)
  // 기준은 시작 줄·진행 줄과 같아요(core/flowStart.mjs blocksStart: 그 할 일의 것이거나 같은 단계의 것)
  const checkFirst = (flow?.results || []).find((r) => blocksStart(r, task.id, stageId)) || null;
  const stop = () => run(async () => {
    const stopped = await window.room.flowStop(roomId);
    if (stopped === false) onToast?.('지금 멈출 작업이 없어요. 이미 끝났을 수 있어요.');
  });
  // [시작]은 작업 공간 플랫폼의 준비로(4단계, 옛 Mac 이면 봇 플랫폼의 값)
  const startBlock = !(flow?.wsReady ?? flow?.ready) ? notReadyText(flow?.wsReady === undefined ? flow?.notReady : flow?.wsNotReady) : flow?.running ? '이 채널의 작업 공간에서 일하고 있어요.' : '';

  return (
    <li className={`flow-task ${task.status}${open ? ' open' : ''}`}>
      <button type="button" ref={rowButton} className="flow-task-row" data-task-row={task.id} aria-expanded={open} title={title} onClick={() => setOpen(!open)}>
        <span className="flow-task-st" title={TASK_STATUS[task.status]}><StatusGlyph status={task.status} running={running} /></span>
        <span className="flow-task-title">{title}</span>
        {task.status === 'waiting' && <span className="flow-tag wait">답 기다림</span>}
        {task.byAi && <span className="flow-tag" title="봇이 제안한 할 일이에요.">봇</span>}
        <span className="flow-task-owner" title={`${TASK_STATUS[task.status]} · ${mine ? '내가' : `${task.ownerName} 님이`} 담당해요.`}>{mine ? '나' : task.ownerName}</span>
      </button>
      {actable && !running && !open && !unapproved && ['todo', 'doing'].includes(task.status) && (!canAi || !flow?.auto) && (
        <div className="flow-task-quick">
          <button type="button" className="btn sm" disabled={busy} title="이 할 일을 끝냈어요." aria-label={`‘${title}’ 완료`} onClick={() => move('done')}>완료</button>
        </div>
      )}
      {running && (
        <div className="flow-task-live">
          <i className="spin sm accent" aria-hidden="true" /><span>작업 공간에서 작업 중이에요.</span>
          {mine && <button type="button" className="btn sm" disabled={busy} onClick={stop} aria-label="작업 공간의 작업 멈추기" title="지금 하는 일을 멈춰요.">멈추기</button>}
        </div>
      )}
      {task.status === 'waiting' && task.questionId && (
        <div className="flow-task-question">
          <button type="button" className="link-btn flow-task-q" onClick={() => onJump(task.questionId)}><Icon.Question size={14} />기다리는 질문 보기</button>
          {open && <WaitingQuestion key={`${roomId}:${task.questionId}`} roomId={roomId} id={task.questionId} userId={user.id} onAnswer={archived ? null : onOpenThread} />}
        </div>
      )}
      {stopped && <p className="hint warn flow-task-held">{sentenceLines(held === '멈췄어요.' ? '멈춰 뒀어요.' : `멈춰 뒀어요. ${held}`)}</p>}
      {open && (
        <div className="flow-task-detail">
          {handoffDraft && actable && ['todo', 'doing', 'waiting'].includes(task.status) && <div className="flow-task-complete" role="group" aria-label="완료 내용">
            <AutoTextarea autoFocus className="share-input" value={handoffDraft.text} min={42} max={180} maxLength={4000} placeholder="다음 담당자에게 남길 내용" aria-label="다음 담당자에게 남길 내용" disabled={busy} onChange={(e) => setHandoffDraft({ ...handoffDraft, text: e.target.value })} />
            {handoffDraft.revision !== task.revision && <p role="alert" className="hint warn">작성 중 할 일이 바뀌었어요. <button className="link-btn" onClick={() => setHandoffDraft({ ...handoffDraft, revision: task.revision })}>최신 내용 확인했어요</button></p>}
            <div className="flow-task-actions"><BusyButton className="btn sm primary" busy={busy} busyText="저장하는 중" disabled={handoffDraft.revision !== task.revision} onClick={() => move('done', handoffDraft)}>완료 저장</BusyButton><button type="button" className="btn sm text" disabled={busy} onClick={() => setHandoffDraft(null)}>취소</button></div>
          </div>}
          {editing ? (
            <div className="flow-task-edit" role="group" aria-label="할 일 수정">
              <input className="flow-item-title" data-task-id={task.id} value={editTitle} maxLength={TASK_TITLE_LIMIT} aria-label="할 일 제목 수정" disabled={busy}
                onChange={(e) => setEditTitle(e.target.value)} onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); } }} />
              <AutoTextarea className="share-input" value={editNote} min={42} max={180} maxLength={2000} placeholder="작업 메모와 완료 기준 (선택)" aria-label="할 일 작업 메모와 완료 기준 수정" disabled={busy}
                onChange={(e) => setEditNote(e.target.value)} />
              {editConflict && <p className="hint warn" role="alert">{editable ? '할 일이 바뀌었어요. 최신 내용과 내 수정을 비교해 주세요.' : '담당이나 상태가 바뀌어 이 수정을 저장할 수 없어요.'}</p>}
              {Object.entries(fieldConflicts).map(([field, values]) => (
                <div className="flow-task-conflict" key={field} role="group" aria-label={`${field === 'title' ? '제목' : '메모'} 충돌 해결`}>
                  <span className="mini-label">{field === 'title' ? '제목' : '작업 메모'} 충돌</span>
                  <span className="flow-task-conflict-value">내 수정 · {(field === 'title' ? editTitle : editNote) || '(비어 있음)'}</span>
                  <button type="button" className="btn sm" disabled={busy} onClick={() => chooseConflict(field, field === 'title' ? editTitle : editNote)}>내 수정 사용</button>
                  <span className="flow-task-conflict-value">최신 저장본 · {values.remote || '(비어 있음)'}</span>
                  <button type="button" className="btn sm" disabled={busy} onClick={() => chooseConflict(field, values.remote)}>최신 값 사용</button>
                </div>
              ))}
              <div className="flow-task-actions">
                <BusyButton className="btn sm primary" busy={busy} busyText="저장하는 중" disabled={editConflict || Object.keys(fieldConflicts).length > 0 || !editable || !cleanTaskTitle(editTitle)} onClick={saveEdit}>저장</BusyButton>
                {editConflict && <button type="button" className="btn sm" disabled={busy} onClick={refreshEdit}>최신 내용 불러오기</button>}
                <button type="button" className="btn sm text" disabled={busy} onClick={cancelEdit}>취소</button>
              </div>
            </div>
          ) : (
            <>
              {task.note && <p className="flow-task-note selectable">{task.note}</p>}
              {blockedReason && <div className="flow-task-wait-reason"><div className="mini-label">막힌 이유</div><p className="flow-task-note selectable">{blockedReason}</p></div>}
            </>
          )}
          {task.status !== 'done' && task.approvedResult && <div>
            <div className="mini-label">이전 승인 결과</div><p className="flow-task-note selectable">{task.approvedResult}</p>
          </div>}
          {task.handoff && (
            <details ref={handoffBox} className="flow-task-handoff" open={task.handoff.length <= 600}>
              <summary>넘길 내용</summary>
              <Markdown text={task.handoff} className="ai-text memo selectable" />
            </details>
          )}
          {actable && !editing && (!handoffDraft || ['done', 'dropped'].includes(task.status)) && (
            <div className="flow-task-actions">
              {editable && <button type="button" className="btn sm" disabled={busy} onClick={beginEdit}>수정</button>}
              {canAi && canStartWithAi(task) && !running && !unapproved && !inStartRow && !choosing && (checkFirst
                ? <button type="button" className="btn sm primary" onClick={() => openFlowResult(checkFirst.id)}>{FLOW_START_TEXT.checkButton}</button>
                : <button type="button" className="btn sm primary" disabled={busy || !!startBlock} title={startBlock || undefined} onClick={() => start()}>{FLOW_START_TEXT.startButton}</button>
              )}
              {/* 승인 전 분담 요청: 상태는 승인 카드에서 정합니다(빠른 [완료]와 같게 숨김). [돌려보내기]와 "승인 대기"는 남깁니다. */}
              {!unapproved && statusMoves(task).map((m) => (
                <button key={m.to} type="button" className="btn sm" disabled={busy} onClick={() => move(m.to)}>{m.label}</button>
              ))}
              {!running && !unapproved && ['todo', 'doing', 'waiting'].includes(task.status) && <button className="btn sm" disabled={busy} onClick={() => setHandoffDraft({ text: task.handoff || '', revision: task.revision })}>인계하고 완료</button>}
              {declinable && <button type="button" className="btn sm" disabled={busy} onClick={() => setDeclining(true)}>돌려보내기</button>}
            </div>
          )}
          {recallable && (
            <div className="flow-task-actions">
              <button type="button" className="btn sm" disabled={busy} onClick={() => setRecalling(true)}>거두기</button>
            </div>
          )}
          {choosing && <CarryChoice busy={busy} onPick={(carry) => { setChoosing(false); start(carry); }} onCancel={() => setChoosing(false)} />}
          {actable && canAi && canStartWithAi(task) && !running && !unapproved && !inStartRow && startBlock && <p className="hint">{sentenceLines(startBlock)}</p>}
          {unapproved && <p className="hint">승인 대기</p>}
        </div>
      )}
      {recalling && (
        <Confirm title={`‘${title}’ 분담 요청을 거둘까요?`} onClose={() => setRecalling(false)}
          onConfirm={() => run(async () => { onFlowState(await window.room.flowClaim(roomId, 'recall', task.id)); setRecalling(false); })} />
      )}
      {declining && (
        <Confirm title={`‘${title}’${objectJosa(title)} ${creatorName ? `${creatorName} 님에게` : '요청한 사람에게'} 돌려보낼까요?`} onClose={() => setDeclining(false)}
          onConfirm={() => run(async () => { onFlowState(await window.room.flowClaim(roomId, 'decline', task.id)); setDeclining(false); })} />
      )}
    </li>
  );
}

// 제목에서 Enter로 바로 추가할 수 있고, 작업 조건이 있으면 메모에 함께 적습니다.
// 쓰던 할 일(채널마다 하나): 쓰는 중에 다른 사람이 단계를 넘겨 입력칸이 사라져도, 새 지금 단계에서 이어 쓰게 기억합니다.
const taskDrafts = new Map(); // roomId → { stageId, stageLabel, text, note }
export const hasTaskDraft = (roomId) => taskDrafts.has(roomId);

function AddTask({ roomId, stageId, stageLabel = '', mates = [], onTasks, onToast, onClose }) {
  const draft = taskDrafts.get(roomId);
  const [text, setText] = useState(draft?.text || '');
  const [note, setNote] = useState(draft?.note || '');
  const [moved] = useState(() => (draft && draft.stageId !== stageId ? draft.stageLabel : '')); // 쓰던 단계가 넘어가 지금 단계로 옮겨 온 경우(열 때 한 번 정함)
  useEffect(() => {
    if (text || note) taskDrafts.set(roomId, { stageId, stageLabel, text, note });
    else taskDrafts.delete(roomId);
  }, [roomId, stageId, stageLabel, text, note]);
  const close = () => { taskDrafts.delete(roomId); onClose(); };
  const [busy, setBusy] = useState(false);
  const [ownerId, setOwnerId] = useState(null);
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
      taskDrafts.delete(roomId);
      setText('');
      setNote('');
      setOwnerId(null);
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      refocus.current = true;
      setBusy(false);
    }
  }
  return (
    <div className="flow-add">
      <input ref={ref} className="flow-add-input" value={text} maxLength={TASK_TITLE_LIMIT} placeholder="할 일 한 줄" aria-label="추가할 할 일" disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') { e.preventDefault(); add(); }
          if (e.key === 'Escape') { e.stopPropagation(); close(); }
        }} />
      {moved && <p className="hint flow-add-moved" role="status">‘{moved}’ 단계가 넘어가서 지금 단계에 추가해요.</p>}
      <AutoTextarea className="share-input" value={note} min={42} max={160} maxLength={2000} disabled={busy}
        placeholder="작업 메모와 완료 기준 (선택)" aria-label="추가할 할 일의 작업 메모와 완료 기준" onChange={(e) => setNote(e.target.value)} />
      {(mates.length > 0 || missing) && <div className="flow-add-owner">
        <span>담당자</span><button type="button" className="btn sm" aria-label={`분담할 사람: ${teammate?.name || (missing ? '다시 선택' : '나')}`} aria-haspopup="menu" aria-expanded={!!anchor} disabled={busy} onClick={e => setAnchor(e.currentTarget)}>{teammate?.name || (missing ? '다시 선택' : '나')} <Icon.Down size={12} /></button>
        {anchor && <Menu anchor={anchor} onClose={() => setAnchor(null)} width={210}>
          <MenuItem checked={ownerId === null} onClick={() => { setOwnerId(null); setAnchor(null); }}>나</MenuItem>
          {mates.map(member => <MenuItem key={member.userId} checked={ownerId === member.userId} onClick={() => { setOwnerId(member.userId); setAnchor(null); }}>{member.name}</MenuItem>)}
        </Menu>}
      </div>}
      <button type="button" className="btn sm primary" disabled={busy || !title || missing} onClick={add}>{teammate ? '분담 요청' : '추가'}</button>
      <button type="button" className="btn sm text" disabled={busy} onClick={close}>닫기</button>
    </div>
  );
}

// ---------- 단계 하나

function StageItem({ stage, reveal, index, state, open, onToggle, snap, user, online, flow, roomId, clock, onTasks, onRoomPatch, onJump, onOpenThread, onToast, onFlowState, onAsk }) {
  const { room, members, tasks, me } = snap;
  const list = useMemo(() => stageTasks(tasks, stage.id), [tasks, stage.id]);
  const dropped = useMemo(() => (tasks || []).filter((t) => t.stageId === stage.id && t.status === 'dropped'), [tasks, stage.id]);
  const counts = taskCounts(list);
  // 응답할 사람들: 담당자들, 담당자가 없는 단계("AI가 판단하는 단계")는 구성원 모두. 흐름을 닫는 마지막 단계는 없음.
  const kind = stageKind(room, stage, members);
  const judged = kind === 'judged';
  const people = judgeInfos(stage, { room, members, tasks, passes: snap.passes, meId: user.id, online });
  const waitingOn = state === 'now' && room.flow ? judgeWaiting(people) : [];
  const mine = state === 'now' ? people.find((p) => p.me) : null;
  const roles = stageRoles(stage);
  const [whyOpen, setWhyOpen] = useState(null); // 이유를 펼쳐 본 사람
  const now = state === 'now';
  const archived = !!room.archived;
  // 넘길 수 있는 사람: 담당자(담당자가 없으면 구성원 누구나). 응답 없이 기다리는 시간이 지났으면 구성원 누구나.
  const view = state === 'now' ? advanceView({ room, members, tasks, passes: snap.passes, meId: user.id, online, now: clock }) : null;
  const canAct = !!me && !archived && (canActOnStage(stage, members, user.id) || !!view?.open);
  const canAi = supportsAgentWork(me?.ai);
  // 다른 단계에서 쓰던 할 일이 남아 있으면(그 단계가 넘어감) 지금 단계에서 입력칸을 열어 이어 쓰게 합니다.
  const [adding, setAdding] = useState(() => !!now && hasTaskDraft(roomId));
  useEffect(() => { if (now && hasTaskDraft(roomId)) setAdding(true); }, [now, roomId]);
  const [planBusy, setPlanBusy] = useState(false);
  const info = advanceInfo({ room, tasks });
  const runningId = flow?.running?.kind === 'work' ? flow.running.taskId : null;
  const planning = flow?.running?.kind === 'plan';
  const planBlock = !flow ? '' : !flow.ready ? notReadyText(flow.notReady) : flow.plans?.length ? '확인할 제안이 있어요. 먼저 승인하거나 거절해 주세요.' : flow.running ? '이 채널의 작업 공간에서 일하고 있어요.' : '';

  async function plan(fresh = false) {
    setPlanBusy(true);
    try { onFlowState(await window.room.flowPlan(roomId, fresh)); } catch (e) { onToast(e.message, null, 'error'); } finally { setPlanBusy(false); }
  }
  // 같은 역할이 여럿인 단계: 맡은 사람 표시와 [내가 맡기]·[맡기 그만두기]
  const claims = claimLines(stage, { room, members, tasks });
  const cv = now ? claimView(stage, { room, members, tasks, meId: user.id }) : null;
  const [claimAsk, setClaimAsk] = useState(null); // 'take' | 'release' | 'plan'
  async function claim(action) {
    try { onFlowState(await window.room.flowClaim(roomId, action)); } catch (e) { onToast(e.message, null, 'error'); } finally { setClaimAsk(null); }
  }
  // 같은 역할의 다른 사람이 맡았는데 아직 내 할 일이 없으면: 나눠 맡을 일을 제안받을지 먼저 묻습니다.
  const askPlan = () => (cv?.claimer && mine?.state === 'claimed' ? setClaimAsk('plan') : plan());
  const [passBusy, setPassBusy] = useState(false);
  // "이 단계에서 할 일 없음"을 손으로 표시하거나 지웁니다(표시는 방 구성원 모두가 봄).
  async function pass(on) {
    setPassBusy(true);
    // 서버가 돌려준 표시 목록을 바로 반영합니다(이벤트를 기다리는 사이 단추가 다시 눌려 같은 요청이 두 번 가지 않게).
    try { const passes = await window.room.flowPass(roomId, stage.id, on, ''); if (Array.isArray(passes)) onRoomPatch?.({ passes }); } catch (e) { onToast(e.message, null, 'error'); } finally { setPassBusy(false); }
  }
  const subNames = judged ? '봇이 판단하는 단계' : people.length ? people.map((p) => p.name).join(', ') : '';
  const ready = !!view?.ready && (view.mine || view.open);
  const planFailed = now && flow?.planFailed === stage.id; // 내 AI가 할 일이 있는지 판단하지 못함

  return (
    <li className={`flow-stage ${state}`}>
      {/* 접힌 카드의 담당자 줄도 단추 안에 둡니다: 밖에 두면 마우스를 올렸을 때 강조가 카드 윗부분에서 끊기고 그 줄 글자에 걸쳐 보입니다. */}
      <button type="button" className={`flow-stage-head${!open && subNames ? ' has-sub' : ''}`} aria-expanded={open} onClick={onToggle} title={`${stage.label} · ${STAGE_STATE[state]}`}>
        <span className="flow-stage-n">{index + 1}</span>
        <span className="flow-stage-name">{stage.label}</span>
        <Chip tone={now ? 'accent' : state === 'done' ? 'ok' : undefined}>{STAGE_STATE[state]}</Chip>
        <span className="flow-stage-count">{counts.total ? `${counts.done}/${counts.total}` : ''}</span>
        <span className="flow-stage-chev" aria-hidden="true"><Icon.Down size={14} /></span>
        {!open && subNames && <span className="flow-stage-sub">{subNames}</span>}
      </button>
      {open && (
        <div className="flow-stage-body">
          {/* 담당자: 이름·역할, 그 사람의 AI가 지금 하는 일, 앱이 꺼져 있으면 그 표시 */}
          {people.length > 0 ? (
            <ul className="flow-people">
              {people.map((p) => (
                <li key={p.userId}>
                  <Avatar id={p.userId} name={p.name} size="sm" />
                  <span className="flow-person">
                    <span className="flow-person-name"><span className="nm">{p.name}</span>{p.me && <span className="me-tag">나</span>}{p.role && <span className="flow-role">{p.role}</span>}</span>
                    {/* 한 줄로 보이고, "할 일 없음"의 이유는 눌러서 펼칩니다. */}
                    {p.me && planFailed && p.state !== 'tasks' && p.state !== 'pass'
                      ? <span className="flow-person-line warn">할 일이 있는지 판단하지 못했어요.</span>
                      : p.state === 'pass' && (lockedText(p.pass) || p.pass.note)
                        ? <button type="button" className="flow-person-line flow-why" aria-expanded={whyOpen === p.userId} title="이유 보기" onClick={() => setWhyOpen(whyOpen === p.userId ? null : p.userId)}>{judgeLine(p, tasks)}<Icon.Down size={12} /></button>
                        : <span className="flow-person-line">{judgeLine(p, tasks)}</span>}
                    {p.state === 'pass' && whyOpen === p.userId && <span className="flow-person-line selectable">{lockedText(p.pass) || p.pass.note}</span>}
                  </span>
                  {p.me && planFailed && p.state !== 'tasks' && p.state !== 'pass' && canAi && <button type="button" className="btn sm" disabled={planBusy || planning || !!planBlock} title={planBlock || '봇이 다시 판단해요.'} onClick={() => plan()}>다시</button>}
                  {p.off && <Chip tone="warn" title="이 구성원의 앱이 꺼져 있어서 봇이 일하지 않아요.">앱 꺼짐</Chip>}
                </li>
              ))}
            </ul>
          ) : null}
          {claims.map((line) => <p key={line} className="flow-claim">{line}</p>)}
          {people.length > 0 && !(claims.length && !waitingOn.length && !(view?.ready && view.asker && view.asker !== user.id && !view.unanswered) && !view?.unanswered && !judged) && (
            <p className="hint flow-roles">{waitingOn.length
              ? `${waitingOn.map((p) => (p.me ? '나' : p.name)).join(', ')}의 응답을 기다려요.`
              : view?.ready && view.asker && view.asker !== user.id && !view.unanswered ? `${view.askerName || '구성원'} 님에게 넘길지 묻고 있어요.`
                : view?.unanswered ? '응답이 없어 구성원 누구나 넘길 수 있어요.'
              : judged ? (roles.length ? `‘${roles.join('’, ‘')}’ 역할의 구성원이 없어 각자의 봇이 판단해요.` : '각자의 봇이 할 일이 있는지 판단해요.') : `담당 역할 · ${roles.join(', ')}`}</p>
          )}

            {now && flow?.deferredPlan?.stageId === stage.id && <div className="flow-notes">
              <div className="mini-label">내 업무가 기다리는 조건</div>
              {canAct && canAi && !archived
                ? <ConditionAnswer key={flow.deferredPlan.id} roomId={roomId} entry={flow.deferredPlan} onToast={onToast} onDone={onFlowState} disabled={!!planBlock || planBusy || planning} />
                : <ul>{flow.deferredPlan.held.map((line, i) => <li key={i}>{line}</li>)}</ul>}
              {canAct && canAi && !archived && <button type="button" className="link-btn" disabled={planBusy || planning || !!planBlock} onClick={() => plan(true)}>조건 다시 조사</button>}
            </div>}
          {list.length === 0 ? <p className="section-empty">할 일이 없어요.</p> : (
            <ul className="flow-tasks">
              {list.map((t) => (
                <TaskRow key={t.id} task={t} reveal={reveal?.taskId === t.id ? reveal : null} stageId={stage.id} roomId={roomId} user={user} creatorName={members.find((m) => m.userId === taskCreator(t))?.name || ''} mine={t.ownerId === user.id} running={runningId === t.id}
                  held={flow?.held?.[t.id]} flow={flow} canAi={canAi} archived={archived} onTasks={onTasks} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} onFlowState={onFlowState} />
              ))}
            </ul>
          )}
          {dropped.length > 0 && (
            <details className="flow-dropped">
              <summary>안 함 {dropped.length}개</summary>
              <ul className="flow-tasks">
                {dropped.map((t) => (
                  <TaskRow key={t.id} task={t} reveal={reveal?.taskId === t.id ? reveal : null} stageId={stage.id} roomId={roomId} user={user} mine={t.ownerId === user.id} running={false}
                    held={undefined} flow={flow} canAi={false} archived={archived} onTasks={onTasks} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} onFlowState={onFlowState} />
                ))}
              </ul>
            </details>
          )}

          {/* 지금 단계에서 내가 행동할 수 있을 때 */}
          {now && canAct && (
            <div className="flow-stage-actions">
              {adding
                ? <AddTask roomId={roomId} stageId={stage.id} stageLabel={stage.label} mates={cv?.mates || []} onTasks={onTasks} onToast={onToast} onClose={() => setAdding(false)} />
                : (
                  <div className="flow-action-row">
                    <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={14} />할 일 추가</button>
                    {canAi && flow?.deferredPlan?.stageId !== stage.id && <BusyButton className="btn sm" busy={planning} busyText="정리하는 중" disabled={planBusy || !!planBlock} title={planBlock || undefined} onClick={mine?.state === 'pass' ? () => plan(true) : askPlan}>{mine?.state === 'pass' ? '다시 조사' : '봇에게 할 일 제안받기'}</BusyButton>}
                    {mine && mine.state === 'pass' && <button type="button" className="btn sm" disabled={passBusy} onClick={() => pass(false)}>할 일 없음 취소</button>}
                    {mine && !['pass', 'tasks', 'claimed'].includes(mine.state) && <button type="button" className="btn sm" disabled={passBusy} onClick={() => pass(true)}>할 일 없음으로 표시</button>}
                    {cv?.take && <button type="button" className="btn sm" onClick={() => setClaimAsk('take')}>넘겨받기</button>}
                    {cv?.release && <button type="button" className="btn sm" title="남은 할 일은 ‘안 함’이 돼요" onClick={() => setClaimAsk('release')}>담당 넘기기</button>}
                  </div>
                )}
              {canAi && !adding && flow && !flow.ready && <p className="hint">{sentenceLines(notReadyText(flow.notReady))}</p>}
              {info && !info.last && (
                <button type="button" className={`btn sm flow-advance${ready ? ' primary' : ''}`} onClick={() => onAsk(info)}>다음 단계로 넘기기<Icon.Right size={14} /></button>
              )}
            </div>
          )}
          {claimAsk && (
            <Confirm title={claimAsk === 'take' ? `‘${stage.label}’ 담당을 넘겨받을까요?` : claimAsk === 'release' ? `${runningId || planning ? '작업 공간의 작업을 멈추고 ' : ''}‘${stage.label}’ 담당을 다른 사람에게 넘길까요?` : `${cv?.claimer || '같은 역할의 구성원'} 님이 담당하고 있어요. 분담할 일을 제안받을까요?`}
              onClose={() => setClaimAsk(null)} onConfirm={() => (claimAsk === 'plan' ? (setClaimAsk(null), plan()) : claim(claimAsk))} />
          )}
        </div>
      )}
    </li>
  );
}

// ---------- 내 차례가 오면 내 AI가 알아서 진행 (진행 현황 창과 "내 역할과 AI" 창이 함께 씁니다)

export function FlowAuto({ roomId, flow, onFlowState, onToast }) {
  const [busy, setBusy] = useState(false);
  // 3a-2: 자동 진행은 할 일 제안과 알림까지만(작업은 [시작]을 눌러야), 그 뜻이 보이게 이름과 도움말을 맞춰요(core/flowStart.mjs)
  const label = FLOW_START_TEXT.autoLabel;
  async function change(on) {
    setBusy(true);
    try { onFlowState(await window.room.flowSetAuto(roomId, on)); } catch (e) { onToast(e.message, null, 'error'); } finally { setBusy(false); }
  }
  return (
    <div className="flow-auto">
      <div className="flow-auto-text set-title">
        <b>{label}</b>
        <p className="hint">{FLOW_START_TEXT.autoHelp}</p>
      </div>
      <Toggle checked={!!flow?.auto} disabled={busy || !flow} onChange={change} label={label} />
    </div>
  );
}

// ---------- 방 정보의 흐름 구역: 내가 확인할 것, 진행 단계

// 내가 확인할 것(있을 때만, 늘 펼침): 채널 이해 요약 확인·분담 요청·할 일 제안·결과·답 확인 카드와, 지난 단계의 결과.
export function FlowChecks({ snap, user, online, flow, onOpenThread, onFlowState, onFlowReload, onToast }) {
  const { room } = snap;
  const roomId = room.id;
  const stages = roomStages(room);
  const { brief, plans, results, pastResults, answers, assigned, total } = checkLists(flow, room);
  const recipients = askableMembers(snap.members, { meId: user.id, activeOnly: true }); // 질문 받을 사람(core/botName.mjs)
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
  const editing = bulk.some((r) => dirtyIds.has(r.id));
  // 카드가 처리된 뒤 흐름 상태를 다시 읽습니다(App 이 번호표로 순서를 지킴). 읽지 못해도 카드의 단추는 풀립니다.
  const reload = useCallback(() => Promise.resolve(onFlowReload?.()).catch(() => {}), [onFlowReload]);
  async function approveAll() {
    if (bulkBusy || submitting || editing) return;
    setBulkBusy(true);
    let done = 0;
    try {
      for (const r of bulk) { await window.room.flowResolveResult(roomId, r.id, 'share'); done += 1; }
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
    <section id="info-checks" className="flow-checks" aria-label="내가 확인할 것">
      <h3>내가 확인할 것 <span>{total}</span></h3>
      {brief && <BriefCheck roomId={roomId} brief={brief} onToast={onToast} onDone={reload} />}
      {assigned.map((a) => <AssignedCard key={`${roomId}:${a.id}`} entry={a} roomId={roomId} userId={user.id} onToast={onToast} onFlowState={onFlowState} />)}
      {plans.map((p) => <PlanCard key={p.id} entry={p} roomId={roomId} tasks={snap.tasks} recipients={recipients} mates={p.stageId === room.stage ? claimView(stages.find((s) => s.id === room.stage), { room, members: snap.members, tasks: snap.tasks, meId: user.id }).mates : []} offline={offlineIds} onToast={onToast} onDone={reload} />)}
      {bulk.length > 1 && (
        <div className="flow-card-actions">
          <BusyButton className="btn primary sm" busy={bulkBusy} busyText="공유하는 중" disabled={submitting || editing} title={editing ? '수정하는 중인 결과가 있어요. 그 카드에서 승인해 주세요.' : '아래 결과를 적힌 그대로 채널에 공유해요.'} onClick={approveAll}>{`결과 ${bulk.length}개 모두 승인`}</BusyButton>
        </div>
      )}
      {results.map((r) => <ResultCard onOpenThread={onOpenThread} recipients={recipients} key={r.id} entry={r} roomId={roomId} onToast={onToast} onDirty={markDirty} onWorking={markWorking} onDone={reload} locked={bulkBusy} />)}
      {answers.map((a) => <AnswerCard key={a.id} entry={a} roomId={roomId} onToast={onToast} onDone={reload} />)}
      {pastResults.length > 0 && (
        <>
          <div className="mini-label flow-past">이전 단계의 결과</div>
          {pastResults.map((r) => <ResultCard onOpenThread={onOpenThread} recipients={recipients} key={r.id} entry={r} roomId={roomId} onToast={onToast} onDone={reload} />)}
        </>
      )}
    </section>
  );
}

// 작업 흐름 스위치: "작업 흐름" 글자 + 도움말 아이콘 + 스위치. 셋 중 어디에 마우스를 올리거나 포커스해도 도움말 말풍선이 뜨고(ui.jsx 의 Tip),
// 스위치는 같은 글을 설명(aria-describedby)으로 읽힙니다. 진행 단계 제목 줄 오른쪽 끝에 둡니다(방 정보·새 방·방 설정).
export function FlowSwitch({ checked, onChange, disabled }) {
  return (
    <Tip text={flowHelp()} className="flow-switch">
      {(tipId) => (
        <>
          <span className="flow-switch-label" aria-hidden="true">작업 흐름</span>
          <HelpIcon label="작업 흐름" describedBy={tipId} />
          <Toggle checked={checked} onChange={onChange} disabled={disabled} label="작업 흐름 켜기" describedBy={tipId} />
        </>
      )}
    </Tip>
  );
}

// 진행 단계(늘 펼침): 제목 줄의 작업 흐름 스위치, 단계 목록(지금 단계만 펼침), 맨 아래 "내 AI 자동 진행" 스위치.
export function FlowStages({ snap, taskFocus, user, online, flow, clock = undefined, onFlowState, onTasks, onRoomPatch, onJump, onOpenThread, onToast }) {
  const { room, me } = snap;
  const roomId = room.id;
  const stages = roomStages(room);
  const [openMap, setOpenMap] = useState({}); // 단계별로 사람이 접거나 펼친 것(없으면 지금 단계만 펼침)
  const focusedStage = taskFocus && snap.tasks?.find(task => task.id === taskFocus.taskId)?.stageId;
  useLayoutEffect(() => {
    if (focusedStage) setOpenMap(map => map[focusedStage] ? map : { ...map, [focusedStage]:true });
  }, [taskFocus, focusedStage]);
  const [ask, setAsk] = useState(null); // 단계 넘기기 확인 { open, stage, next }
  const [flowBusy, setFlowBusy] = useState(false);
  // 작업 흐름 켜고 끄기: 방 구성원이면 누구나. 바꾸면 방에 안내 한 줄이 남고, 켜면 그때부터 각자의 AI가 움직입니다.
  async function setFlowOn(on) {
    setFlowBusy(true);
    try { await window.room.api('PATCH', `/api/rooms/${roomId}`, { flow: on }); } catch (e) { onToast(e.message, null, 'error'); } finally { setFlowBusy(false); }
  }
  const canAi = supportsAgentWork(me?.ai) && !room.archived;

  async function advance(info, force) {
    try {
      const next = await window.room.flowAdvance(roomId, info.stage.id, force);
      if (next?.id === roomId) onRoomPatch?.({ room: next }); // 넘긴 결과(다음 단계)를 이벤트 전에 바로 보입니다.
      setAsk(null);
    } catch (e) {
      setAsk(null);
      const fail = advanceFailure(e, { force, open: info.open });
      if (fail.reask) return setAsk({ ...info, open: fail.reask });
      onToast(fail.text, null, fail.tone);
    }
  }

  return (
    <section id="info-stages" className="flow-stages-sec">
      <h3>진행 단계 <span>{stages.length}</span>
        <FlowSwitch checked={!!room.flow} disabled={flowBusy || !me || !!room.archived} onChange={setFlowOn} />
      </h3>
      <ol className="flow-stage-list">
        {stages.map((s, i) => {
          const state = stageState(stages, room.stage, s.id);
          const open = openMap[s.id] ?? state === 'now';
          return (
            <StageItem key={s.id} stage={s} reveal={s.id === focusedStage ? taskFocus : null} index={i} state={state} open={open} onToggle={() => setOpenMap((m) => ({ ...m, [s.id]: !open }))}
              snap={snap} user={user} online={online} flow={flow} roomId={roomId} clock={clock} onTasks={onTasks} onRoomPatch={onRoomPatch} onJump={onJump} onOpenThread={onOpenThread} onToast={onToast} onFlowState={onFlowState} onAsk={setAsk} />
          );
        })}
      </ol>
      {canAi && <FlowAuto roomId={roomId} flow={flow} onFlowState={onFlowState} onToast={onToast} />}
      {ask && (
        <Confirm title={advanceAsk({ open: ask.open, fromLabel: ask.stage.label, toLabel: ask.next?.label })} onClose={() => setAsk(null)} onConfirm={() => advance(ask, ask.open > 0)} />
      )}
    </section>
  );
}
