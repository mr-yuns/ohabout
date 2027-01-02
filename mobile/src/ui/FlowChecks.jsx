// 진행 단계 화면의 "확인할 것"(Mac FlowPanel.jsx FlowChecks 와 같은 카드·같은 차례·같은 단추):
//   기준 문서 확인 → 나에게 맡긴 할 일 → 할 일 제안 → [모두 승인] → 결과(끝냄·물음·정할 것·막힘) → 남의 질문에 쓴 답 → 지난 단계의 결과.
// 카드 재료는 내 Mac 의 흐름 상태를 줄인 것(ws.flowChecks, app/electron/remoteWork.mjs slimChecks)이고, 처리는 Mac 화면과 같은 길(ws.flowPlan·ws.flowResult·ws.flowAssigned·room.answerReview)로 보내요.
// 그사이 Mac·다른 폰이 먼저 처리했으면 Mac 이 changed 로 거절하고 새 상태를 보내요('ws' 알림 → 카드를 다시 읽음). 고치던 글은 Mac 처럼 이 앱 안에만 남아요(lib/flowDrafts.js).
// 옛 Mac(info.flowChecks 없음)에서는 이 구역이 보이지 않아요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Markdown } from '@app/lib/markdown.jsx';
import { clock, num } from '@app/lib/format.js';
import { sentenceLines } from '@app/lib/lines.js';
import { TASK_STATUS, TASK_TITLE_LIMIT, approvableResults, assignedLine, bulkApproveText, canApprovePlan, checkLists, cleanTaskTitle, heldLineText, questionLine } from '@app/lib/flow.js';
import { CERTAINTY_LABEL, cardDone, cardNote, cardPlan, cardWhy, waitRows } from '@app/lib/flowBrief.js';
import { forgetKept, planDrafts, resultDrafts, useKept } from '@app/lib/flowDrafts.js';
import { stageLabelOf } from '@app/lib/stages.js';
import { askableMembers } from '@core/botName.mjs';
import { AutoTextarea, Busy, Choice, ConfirmSheet, Icon, IconButton, RetryButton, Sheet, SheetAction, errorText, haptic } from './parts.jsx';
import { BriefCheck, Evidence, SourceLink } from './WorkCards.jsx';
import { useMacFlag } from './macRead.js';
import { Fence } from './Fence.jsx';
import './workCards.css';

/** 이 채널의 확인 카드 재료: 화면이 열려 있는 동안 읽고, 작업 공간 알림(ws)이 올 때마다 다시 읽어요. → { checks, reload } */
export function useFlowChecks(remote, roomId, on, ws) {
  const can = useMacFlag(remote, 'flowChecks');
  const [checks, setChecks] = useState(null);
  const seq = useRef(0);
  const read = useCallback(async () => {
    if (!can || !on || !remote?.ws?.flowChecks) return;
    const id = ++seq.current;
    try { const v = await remote.ws.flowChecks(roomId); if (seq.current === id) setChecks(v || null); } catch { /* 읽지 못하면 지난 카드를 그대로 두고 다음 알림에 다시 읽어요 */ }
  }, [remote, roomId, on, can]);
  useEffect(() => { if (on && can) void read(); else { seq.current += 1; setChecks(null); } }, [read, on, can, ws]);
  return { checks: can && on ? checks : null, reload: read };
}

const withKeys = (list) => (list || []).map((x, k) => ({ ...x, k }));
const taskKey = (title) => cleanTaskTitle(title).toLocaleLowerCase();
const openTasksOf = (tasks, stageId) => new Map((tasks || []).filter((x) => x.stageId === stageId && !x.locked && ['todo', 'doing', 'waiting'].includes(x.status)).map((x) => [taskKey(x.title), x]));
/** 처음 골라 두는 할 일(Mac firstPicks 와 같음): 자료가 모자라거나 다시 검토로 낡았거나 이미 같은 할 일이 있는 줄은 빼요 */
export const firstPicks = (items, existing) => items.filter((it) => it.certainty !== 'missing' && !it.reviewStale && !existing.has(taskKey(it.title))).map((it) => it.k);
/** 정할 것의 답(Mac ConsultCard ownChoiceText 와 같음): 고른 안의 이름과 글, "이 중에 없음"이면 적은 글 */
export const ownChoiceText = (t, options, choice, note = '') => {
  if (choice === 'other') return String(note).trim();
  const o = (options || []).find((x) => x.label === choice);
  return o ? `${t('flow.consult.option', { label: o.label })} · ${o.text}` : '';
};
const sourceLabel = (it, t) => (it.sourceAnswer ? t('flow.panel.src.answer') : it.sourceReported ? t('flow.panel.src.reported') : it.sourceTool ? t('flow.panel.src.tool') : t('flow.panel.src.doc'));

// 받았는지 모르게 끝난 승인·공유: 같은 요청으로 스스로 세 번 확인하고, 그래도 모르면 그때만 [다시 확인](Mac useAutoCheck 와 같음)
const CHECK_WAITS = [0, 3e3, 10e3];
function useAutoCheck(pending, check) {
  const [asked, setAsked] = useState(false);
  const run = useRef(check);
  run.current = check;
  useEffect(() => {
    setAsked(false);
    if (!pending) return undefined;
    let live = true;
    let timer = 0;
    const go = (i) => { timer = setTimeout(async () => { const ok = await run.current(); if (!live || ok) return; if (i + 1 < CHECK_WAITS.length) go(i + 1); else setAsked(true); }, CHECK_WAITS[i]); };
    go(0);
    return () => { live = false; clearTimeout(timer); };
  }, [pending]);
  return asked;
}

function Head({ kind, sub, at }) {
  return <div className="wc-head"><span className="wc-kind">{kind}</span>{sub ? <span className="wc-title">{sub}</span> : null}{at ? <time className="wc-time">{clock(at)}</time> : null}</div>;
}
function Memo({ text }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return <>
    <button type="button" className="link-btn wc-memo" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(!open); }}><Icon.Down size={12} />{t('flow.panel.memo')}</button>
    {open ? <Markdown html text={text} names={[]} /> : null}
  </>;
}
function Fold({ title, children }) {
  return <details className="wc-fold"><summary>{title}</summary>{children}</details>;
}
function Relay({ entry }) {
  const { t } = useT();
  return entry.relayBy === 'bot' && entry.original?.trim() ? <Fold title={t('chat.msg.relayOriginal')}><p className="selectable">{entry.original}</p></Fold> : null;
}
function Notes({ label, list }) {
  return list?.length ? <div className="wc-group"><div className="wc-label">{label}</div><ul className="wc-list">{list.map((n, i) => <li key={i} className="selectable">{n}</li>)}</ul></div> : null;
}
/** 고친 글이 있을 때만 한 번 묻고 버리는 단추(Mac DiscardButton) */
function Discard({ edited, disabled, onDiscard, children }) {
  const { t } = useT();
  const [asking, setAsking] = useState(false);
  return <>
    <Busy className="btn text sm" disabled={disabled} onClick={() => (edited ? setAsking(true) : onDiscard())}>{children}</Busy>
    <ConfirmSheet open={asking} onClose={() => setAsking(false)} title={t('flow.panel.discardAsk')} danger confirm={t('flow.panel.discard')} onConfirm={async () => { setAsking(false); await onDiscard(); }} />
  </>;
}

/** 사람 고르기(Mac PlanPerson): 단추에 지금 고른 사람, 누르면 시트. self 면 맨 위에 "나" */
function PersonPick({ people, value, missingName, self = false, label, disabled, onChange }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const who = people.find((p) => p.userId === value);
  const missing = value != null && !who;
  const shown = who?.name || (missing ? t('flow.panel.reselect', { name: missingName || t('flow.panel.someoneLead') }) : self ? t('flow.panel.me') : t('flow.panel.pickRecipient'));
  const pick = (p) => { onChange(p); setOpen(false); };
  return <>
    <button type="button" className="btn sm fc-person" aria-label={`${label}: ${shown}`} aria-haspopup="dialog" disabled={disabled} onClick={() => { haptic('tap'); setOpen(true); }}>{shown}<Icon.Down size={12} /></button>
    <Sheet open={open && !disabled} onClose={() => setOpen(false)} title={label}>
      {self ? <Choice name={`pick-${label}`} label={t('flow.panel.me')} checked={value == null} onChange={() => pick(null)} onSame={() => setOpen(false)} /> : null}
      {people.map((p) => <Choice key={p.userId} name={`pick-${label}`} label={p.name} hint={p.email || ''} checked={p.userId === value} onChange={() => pick(p)} onSame={() => setOpen(false)} />)}
    </Sheet>
  </>;
}

// ---------- 할 일 제안(Mac PlanCard): 줄마다 고르기 체크·제목·까닭·근거·완료 기준, 줄 끝 ⋯ 에 고치기·질문·나중에. 담당자·질문 받을 사람은 시트로 골라요
function PlanCheck({ entry, remote, roomId, tasks, mates, recipients, toast, onDone }) {
  const { t } = useT();
  const cards = cardPlan(entry);
  const existing = openTasksOf(tasks, entry.stageId);
  const [draft, setDraft] = useState(() => planDrafts.get(entry.id) || { items: withKeys(entry.items), questions: withKeys(entry.questions), picked: firstPicks(withKeys(entry.items), existing), later: [] });
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null); // ⋯ 를 누른 줄의 번호
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const nextKey = useRef(Math.max(0, ...draft.items.map((x) => x.k), ...draft.questions.map((x) => x.k)) + 1);
  const pending = !!entry.publishPending;
  const locked = busy || pending;
  const items = pending ? withKeys(entry.items) : draft.items;
  const questions = pending ? withKeys(entry.questions) : draft.questions;
  const picked = draft.picked || [];
  const later = pending ? [] : draft.later || [];
  const edited = !pending && [[[...draft.items, ...later], entry.items], [draft.questions, entry.questions]].some(([rows, base]) => rows.some((x) => {
    const was = base?.[x.k];
    return was ? (was.title ?? was.text) !== (x.title ?? x.text) || (was.note || '') !== (x.note || '') || (was.ownerId ?? null) !== (x.ownerId ?? null) || (was.to ?? null) !== (x.to ?? null) : !!(x.title || x.text || '').trim();
  }));
  const sending = pending ? items : items.filter((it) => picked.includes(it.k));
  const ownersOk = sending.every((it) => it.ownerId == null || mates.some((p) => p.userId === it.ownerId));
  const questionsOk = questions.every((q) => q.text.trim() && recipients.some((p) => p.userId === q.to));
  const ok = canApprovePlan(sending, questions) && ownersOk && questionsOk;
  const blockedWhy = pending || ok || (items.length && !sending.length && !questions.length) ? ''
    : !items.length && !questions.length ? t('flow.panel.why.empty') : !ownersOk ? t('flow.panel.why.ownerGone') : !questionsOk ? t('flow.panel.why.question') : t('flow.panel.why.check');
  useEffect(() => {
    if (!pending) return;
    planDrafts.delete(entry.id);
    setDraft({ items: withKeys(entry.items), questions: withKeys(entry.questions), picked: [], later: [] });
  }, [pending, entry.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next) => { planDrafts.set(entry.id, { ...next, roomId }); setDraft(next); };
  const change = (field, rows) => update({ ...draft, [field]: rows });
  const patch = (field, k, fields) => change(field, draft[field].map((row) => (row.k === k ? { ...row, ...fields } : row)));
  const add = (field, text = '') => {
    const k = nextKey.current++;
    const row = field === 'items' ? { title: '', note: '' } : { text, to: recipients.length === 1 ? recipients[0].userId : null };
    if (field === 'items') setEditing(k);
    update({ ...draft, [field]: [...draft[field], { k, ...row }], ...(field === 'items' ? { picked: [...picked, k] } : {}) });
  };
  const togglePick = (k) => { haptic('select'); change('picked', picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]); };
  const putOff = (it) => update({ ...draft, items: draft.items.filter((x) => x.k !== it.k), picked: picked.filter((x) => x !== it.k), later: [...later, it] });
  const bringBack = (it) => update({ ...draft, items: [...draft.items, it], later: later.filter((x) => x.k !== it.k) });

  async function resolve(action) {
    setBusy(true);
    try {
      const out = action === 'approve' ? {
        items: sending.map((i) => ({ title: cleanTaskTitle(i.title), note: i.note || '', ...(i.ownerId ? { ownerId: i.ownerId } : {}) })),
        questions: questions.map((q) => ({ to: q.to, text: q.text.trim() })),
      } : null;
      const r = await remote.ws.flowPlan(roomId, entry.id, action, out);
      if (!r?.unposted) planDrafts.delete(entry.id); // 올라가지 않았으면 카드가 까닭과 함께 그대로 남아요
      haptic('ok');
    } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); } finally { setBusy(false); await onDone(); }
  }
  const unknown = useAutoCheck(pending && !busy, async () => { try { await remote.ws.flowPlan(roomId, entry.id, 'check'); await onDone(); return true; } catch { return false; } });

  const rest = items.length - sending.length + later.length;
  const menuItem = items.find((x) => x.k === menu);
  return (
    <div className="ai-card wc fc-card" role="group" aria-label={t('flow.panel.review')}>
      <Head kind={t('flow.panel.suggestion')} sub={t('flow.panel.stageSub', { stage: stageLabelOf({ label: entry.stageLabel }, t) })} at={entry.at} />
      {entry.reason ? <p className="wc-text warn">{sentenceLines(entry.reason)}</p> : null}
      <ul className="fc-items">
        {items.map((it, i) => {
          const on = pending || picked.includes(it.k);
          const open = editing === it.k && !locked;
          const overlap = existing.get(taskKey(it.title));
          const why = cards ? cardWhy(it) : cardNote(it);
          const done = cardDone(it);
          return (
            <li key={it.k} className={on ? 'on' : ''}>
              <button type="button" className="sf-check fc-pick" role="checkbox" aria-checked={on} disabled={locked || !cleanTaskTitle(it.title)} aria-label={t('flow.panel.pickItem', { title: it.title || t('flow.panel.untitled') })} onClick={() => togglePick(it.k)}>
                <span className="sf-mark" aria-hidden="true">{on ? <Icon.Check size={13} sw={2.4} /> : null}</span>
              </button>
              <div className="fc-item">
                {open ? <>
                  <input className="fc-title-field" value={it.title} maxLength={TASK_TITLE_LIMIT} autoFocus aria-label={t('flow.panel.itemTitle', { n: i + 1 })} placeholder={t('flow.panel.itemTitlePh')} onChange={(e) => patch('items', it.k, { title: e.target.value })} />
                  <AutoTextarea value={it.note || ''} rows={2} maxLength={2000} placeholder={t('flow.panel.notePh')} aria-label={t('flow.panel.itemNote', { n: i + 1 })} onChange={(e) => patch('items', it.k, { note: e.target.value })} />
                  <button type="button" className="btn sm fc-done" onClick={() => setEditing(null)}>{t('flow.panel.editDone')}</button>
                </> : <>
                  <span className="fc-title selectable">{it.title || t('flow.panel.untitled')}</span>
                  {why ? <p className="wc-sub selectable">{why}</p> : null}
                  {it.evidence?.length ? <Evidence items={it.evidence} sources={entry.sources} /> : it.sourceQuote ? (
                    <Fold title={sourceLabel(it, t)}><blockquote className="wc-quote selectable">{it.sourceQuote}</blockquote>{it.sourceUrl ? <SourceLink url={it.sourceUrl} /> : null}</Fold>
                  ) : null}
                  {done ? <p className="wc-text selectable"><b>{t('flow.panel.doneCriteria')}</b> {done}</p> : null}
                  {it.certainty && it.certainty !== 'doc' ? <p className={`hint${it.certainty === 'missing' ? ' warn' : ''}`}>{CERTAINTY_LABEL[it.certainty]}</p> : null}
                  {it.reviewStale ? <p className="hint warn">{t('flow.review.staleTask')}</p> : null}
                </>}
                {overlap ? <p className="hint warn">{t('flow.panel.overlap', { owner: overlap.ownerName || t('flow.panel.someone'), status: TASK_STATUS[overlap.status] })}</p> : null}
                {mates.length > 0 || it.ownerId ? <div className="fc-owner"><span className="wc-sub">{t('flow.panel.owner')}</span>
                  <PersonPick people={mates} value={it.ownerId ?? null} missingName={it.ownerName} self label={t('flow.panel.ownerOf', { n: i + 1 })} disabled={locked} onChange={(p) => patch('items', it.k, { ownerId: p?.userId ?? null, ownerName: p?.name || '' })} /></div> : null}
              </div>
              {!pending && !open ? <IconButton icon="More" size={18} label={t('flow.panel.itemMore', { title: it.title || t('flow.panel.untitled') })} disabled={locked} onClick={() => setMenu(it.k)} /> : null}
            </li>
          );
        })}
      </ul>
      {later.length ? <Fold title={t('flow.panel.laterSummary', { n: later.length })}>
        <ul className="wc-list">{later.map((it) => <li key={it.k}><span className="selectable">{it.title}</span> <button type="button" className="link-btn" disabled={locked} onClick={() => bringBack(it)}>{t('flow.panel.putBack')}</button></li>)}</ul>
      </Fold> : null}
      {!pending ? <button type="button" className="link-btn fc-add" disabled={busy || items.length >= 20} onClick={() => add('items')}><Icon.Plus size={14} />{t('flow.panel.addTask')}</button> : null}
      {questions.length || recipients.length ? <div className="wc-group">
        {questions.length ? <div className="wc-label">{t('flow.panel.questionsLabel')}</div> : null}
        {questions.map((q, i) => (
          <div key={q.k} className="fc-question">
            <div className="fc-owner">
              <PersonPick people={recipients} value={q.to ?? null} missingName={q.toName} label={t('flow.panel.qRecipient', { n: i + 1 })} disabled={locked} onChange={(p) => patch('questions', q.k, { to: p.userId, toName: p.name })} />
              <IconButton icon="Close" size={16} label={t('flow.panel.qRemove', { n: i + 1 })} disabled={locked} onClick={() => change('questions', questions.filter((x) => x.k !== q.k))} />
            </div>
            <AutoTextarea value={q.text} rows={2} maxLength={2000} disabled={locked} aria-label={t('flow.panel.qContent', { n: i + 1 })} placeholder={t('flow.panel.qPh')} onChange={(e) => patch('questions', q.k, { text: e.target.value })} />
          </div>
        ))}
        {!pending && recipients.length ? <button type="button" className="link-btn fc-add" disabled={busy || questions.length >= 2} onClick={() => add('questions')}><Icon.Plus size={14} />{t('flow.panel.addQuestion')}</button> : null}
      </div> : null}
      {cards ? <>
        {waitRows(entry).length ? <Fold title={t('flow.panel.waitSummary', { n: waitRows(entry).length })}>
          <ul className="wc-list">{waitRows(entry).map((w, i) => <li key={i}><b className="selectable">{w.title}</b>{w.who || w.what ? <span className="wc-sub selectable"> {[w.who, w.what].filter(Boolean).join(' · ')}</span> : null}</li>)}</ul>
        </Fold> : null}
        {entry.notes?.length ? <Fold title={t('flow.panel.droppedSummary', { n: entry.notes.length })}><ul className="wc-list">{entry.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Fold> : null}
      </> : <>
        <Notes label={t('flow.panel.held')} list={(entry.held || []).map(heldLineText)} />
        <Notes label={t('flow.panel.excluded')} list={entry.notes} />
      </>}
      <Memo text={entry.memo} />
      {blockedWhy ? <p className="hint" role="status">{blockedWhy}</p> : null}
      <div className="wc-acts">
        {!pending ? <Discard edited={edited} disabled={busy} onDiscard={() => resolve('decline')}>{entry.held?.length ? t('flow.panel.closeSuggestion') : t('flow.panel.markNone')}</Discard> : null}
        <Busy className="btn primary sm" pending={busy || (pending && !unknown)} disabled={!pending && !ok} onClick={() => (!pending && rest > 0 ? setLeaving(true) : resolve(pending ? 'check' : 'approve'))}>
          {pending ? t('flow.panel.recheck') : sending.length ? t('flow.panel.addApproved', { n: sending.length }) : questions.length ? t('flow.panel.sendQuestions') : t('flow.panel.approve')}
        </Busy>
      </div>
      <Sheet open={menuItem != null && !locked} onClose={() => setMenu(null)} title={t('flow.panel.itemMore', { title: menuItem?.title || t('flow.panel.untitled') })}>
        <SheetAction icon="Edit" onClick={() => { setMenu(null); setEditing(menuItem.k); }}>{t('flow.panel.edit')}</SheetAction>
        {recipients.length ? <SheetAction icon="Question" off={questions.length >= 2 ? t('flow.panel.questionLimit') : ''} onClick={() => { setMenu(null); add('questions', `${t('flow.start.title', { title: cleanTaskTitle(menuItem.title) })} `); }}>{t('flow.panel.ask')}</SheetAction> : null}
        <SheetAction icon="Clock" onClick={() => { setMenu(null); putOff(menuItem); }}>{t('flow.panel.later')}</SheetAction>
      </Sheet>
      <ConfirmSheet open={leaving} onClose={() => setLeaving(false)} title={t('flow.panel.leaveRest', { n: sending.length, rest })} danger={false} confirm={t('flow.panel.leaveRestGo', { n: sending.length })} onConfirm={async () => { setLeaving(false); await resolve('approve'); }} />
    </div>
  );
}

// ---------- 남의 질문에 내 에이전트가 쓴 답(Mac AnswerCard): 고쳐서 공유하거나 버려요. 그사이 Mac 에서 고쳤으면 Mac 이 changed 로 거절해요(base)
function AnswerCheck({ entry, remote, roomId, toast, onDone }) {
  const { t } = useT();
  const keep = `answer:${entry.id}`;
  const [draft, setText] = useKept(keep, roomId);
  const text = draft ?? entry.share ?? '';
  async function resolve(action) {
    try {
      await remote.room.answerReview(roomId, entry.id, action, { ...(action === 'share' ? { share: text.trim(), edited: draft != null } : {}), ...(entry.base ? { base: entry.base } : {}) });
      forgetKept(keep);
      haptic('ok');
    } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); if (e?.code === 'changed') { setText(null); } } finally { await onDone(); }
  }
  return (
    <div className="ai-card wc fc-card">
      <Head kind={t('flow.panel.reply.kind')} sub={t('flow.start.title', { title: entry.title })} at={entry.at} />
      {entry.reason ? <p className="wc-text warn">{sentenceLines(entry.reason)}</p> : null}
      <AutoTextarea value={text} rows={3} maxLength={20000} aria-label={t('flow.panel.reply.label')} onChange={(e) => setText(e.target.value)} />
      <Relay entry={entry} />
      <Memo text={entry.memo} />
      <div className="wc-acts">
        <Discard edited={text !== (entry.share || '')} onDiscard={() => resolve('discard')}>{t('flow.panel.discard')}</Discard>
        <Busy className="btn primary sm" disabled={!text.trim()} onClick={() => resolve('share')}>{t('flow.panel.approveShare')}</Busy>
      </div>
    </div>
  );
}

// ---------- 같은 역할 구성원이 나에게 맡긴 할 일(Mac AssignedCard): 제목·메모를 고쳐 승인하거나 거절해요. 그사이 바뀌었으면 바뀐 것을 보여 주고 다시 누르게 해요
function AssignedCheck({ entry, remote, roomId, toast, onDone }) {
  const { t } = useT();
  const keep = `assigned:${entry.id}`;
  const [draft, setDraft] = useKept(keep, roomId);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const { title, note, revision } = draft || entry;
  const stale = !!draft && (entry.revision ?? -1) > (draft.revision ?? -1);
  const change = (fields) => { setChanged(false); setDraft({ title, note, revision, ...fields }); };
  async function resolve(action) {
    if (stale || busy) return;
    setBusy(true);
    try {
      await remote.ws.flowAssigned(roomId, entry.id, action, { ...(action === 'approve' ? { title: cleanTaskTitle(title), note: note || '' } : {}), ...(Number.isSafeInteger(revision) ? { expectedRevision: revision } : {}) });
      forgetKept(keep);
      haptic('ok');
    } catch (e) {
      haptic('bad');
      if (e?.code === 'changed') setChanged(true); else toast(errorText(e), 'bad');
    } finally { setBusy(false); await onDone(); }
  }
  return (
    <div className="ai-card wc fc-card">
      <Head kind={t('flow.panel.assigned.kind')} sub={t('flow.panel.assigned.sub', { name: entry.fromName || t('flow.panel.someoneLead') })} at={entry.at} />
      <input className="fc-title-field" value={title} maxLength={TASK_TITLE_LIMIT} aria-label={t('flow.panel.assigned.titleLabel')} title={assignedLine(entry)} disabled={busy} onChange={(e) => change({ title: e.target.value })} />
      <AutoTextarea value={note || ''} rows={2} maxLength={2000} disabled={busy} placeholder={t('flow.panel.assigned.noNote')} aria-label={t('flow.panel.assigned.noteLabel')} onChange={(e) => change({ note: e.target.value })} />
      {stale || changed ? <p className="hint warn" role="alert">{t('flow.panel.assigned.changed')}{stale ? <> <button type="button" className="link-btn" disabled={busy} onClick={() => { setDraft(null); setChanged(false); }}>{t('flow.panel.assigned.useLatest')}</button></> : null}</p> : null}
      <div className="wc-acts">
        <Busy className="btn sm danger" disabled={busy || stale} onClick={() => resolve('decline')}>{t('flow.panel.decline')}</Busy>
        <Busy className="btn primary sm" pending={busy} disabled={stale || !cleanTaskTitle(title || '')} onClick={() => resolve('approve')}>{t('flow.panel.approve')}</Busy>
      </div>
    </div>
  );
}

// ---------- 내 에이전트가 끝낸(또는 막힌·물은) 할 일의 결과(Mac ResultCard)
function ResultCheck({ entry, consult, remote, roomId, recipients, toast, onDone, onDirty, onWorking, onJump, locked = false }) {
  const { t } = useT();
  const done = entry.outcome === 'done';
  const ask = entry.outcome === 'ask';
  const decide = ask && entry.taskId == null && !!entry.consultId;
  const picks = decide && consult?.options?.length ? consult : null;
  const saved = resultDrafts.get(entry.id);
  const [text, setText] = useState(() => saved?.text ?? entry.share ?? '');
  const [typed, setTyped] = useState(() => saved?.typed ?? '');
  const [choice, setChoice] = useState(() => saved?.choice ?? '');
  const [handoff, setHandoff] = useState(() => saved?.handoff ?? entry.handoff ?? '');
  const [qs, setQs] = useState(() => saved?.qs ?? withKeys(entry.questions));
  const [working, setWorking] = useState(false);
  const answer = picks ? ownChoiceText(t, picks.options, choice, typed) : typed;
  useEffect(() => {
    if (entry.publishPending) resultDrafts.delete(entry.id);
    else resultDrafts.set(entry.id, { roomId, text, typed, choice, handoff, qs });
  }, [entry.id, entry.publishPending, roomId, text, typed, choice, handoff, qs]);
  const unknown = useAutoCheck(!!entry.publishPending && !working, async () => { try { await remote.ws.flowResult(roomId, entry.id, 'check'); await onDone(); return true; } catch { return false; } });
  const busy = working || locked;
  const readyQuestions = qs.length > 0 && qs.every((q) => recipients.some((p) => p.userId === q.to));
  const dirty = text !== (entry.share || '') || handoff !== (entry.handoff || '');
  useEffect(() => { onDirty?.(entry.id, dirty); return () => onDirty?.(entry.id, false); }, [entry.id, dirty, onDirty]);

  async function resolve(action) {
    setWorking(true);
    onWorking?.(entry.id, true);
    try {
      if (entry.publishPending) await remote.ws.flowResult(roomId, entry.id, 'check');
      else if (action === 'discard') await remote.ws.flowResult(roomId, entry.id, 'discard');
      else if (ask) await remote.ws.flowResult(roomId, entry.id, 'answer', { answer: answer.trim().slice(0, 4000), task: entry.taskId != null });
      else await remote.ws.flowResult(roomId, entry.id, 'share', done ? { share: text.trim(), handoff: handoff.trim().slice(0, 4000), ...(entry.basisChanged && entry.basis?.stamp ? { basisStamp: entry.basis.stamp } : {}) } : { questions: qs.map((q) => ({ to: q.to, text: q.text })) });
      haptic('ok');
    } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); } finally { setWorking(false); onWorking?.(entry.id, false); await onDone(); }
  }
  const qList = entry.publishPending ? withKeys(entry.questions) : qs;
  return (
    <div className="ai-card wc fc-card" data-flow-result={entry.id}>
      <Head kind={done ? t('flow.panel.result.kindDone') : decide ? t('flow.panel.result.kindDecide') : ask ? t('flow.panel.result.kindAsk') : t('flow.panel.result.kindBlocked')} sub={picks ? '' : t('flow.start.title', { title: entry.title })} at={entry.at} />
      {entry.reason ? <p className="wc-text warn">{sentenceLines(entry.reason)}</p> : null}
      {done ? <>
        {entry.basis?.lines?.length ? <details className="wc-fold" open={!!entry.basisChanged}>
          <summary>{entry.basisChanged ? t('flow.panel.result.basisChanged') : t('flow.panel.result.basis')}</summary>
          <p className="selectable">{entry.basis.lines.join('\n')}</p>
          {entry.basis.questionIds.map((id, i) => <button type="button" className="link-btn" key={id} onClick={() => onJump?.(id)}>{entry.basis.questionIds.length > 1 ? t('flow.panel.result.viewQuestionN', { n: i + 1 }) : t('flow.panel.result.viewQuestion')}</button>)}
        </details> : null}
        <div className="wc-label">{t('flow.panel.result.label')}</div>
        <AutoTextarea value={entry.publishPending ? entry.share : text} rows={3} maxLength={20000} disabled={busy || !!entry.publishPending} aria-label={t('flow.panel.result.label')} onChange={(e) => setText(e.target.value)} />
        <Relay entry={entry} />
        <div className="wc-label">{t('flow.panel.handoff')}</div>
        <AutoTextarea value={entry.publishPending ? entry.handoff : handoff} rows={2} maxLength={4000} disabled={busy || !!entry.publishPending} placeholder={t('flow.panel.noHandoff')} aria-label={t('flow.panel.handoffFor')} onChange={(e) => setHandoff(e.target.value)} />
        {entry.evidence ? <><div className="wc-label">{t('flow.panel.result.evidence')}</div><p className="wc-text selectable">{entry.evidence}</p></> : null}
      </> : picks ? <>
        <p className="wc-text selectable"><b>{picks.issue || entry.title}</b></p>
        {picks.why ? <p className="wc-sub selectable">{picks.why}</p> : null}
        <div className="fc-picks" role="radiogroup" aria-label={t('flow.panel.result.decideAnswerLabel')}>
          {picks.options.map((o) => <Choice key={o.label} name={`own-${entry.id}`} label={`${t('flow.consult.option', { label: o.label })} · ${o.text}`} hint={o.impact ? `${t('flow.consult.impact')}: ${o.impact}` : ''} checked={choice === o.label} disabled={busy} onChange={() => setChoice(o.label)} />)}
          <Choice name={`own-${entry.id}`} label={t('flow.consult.other')} checked={choice === 'other'} disabled={busy} onChange={() => setChoice('other')} />
        </div>
        {choice === 'other' ? <AutoTextarea value={typed} rows={2} maxLength={500} disabled={busy} placeholder={t('flow.consult.otherReason')} aria-label={t('flow.consult.otherReason')} onChange={(e) => setTyped(e.target.value)} /> : null}
      </> : ask ? <>
        <div className="wc-label">{decide ? t('flow.consult.why') : t('flow.panel.blockedWhy')}</div>
        <p className="wc-text selectable">{entry.share || t('flow.panel.result.noReason')}</p>
        <div className="wc-label">{decide ? t('flow.panel.result.decideQuestions') : t('flow.panel.result.areaQuestions')}</div>
        <ul className="wc-list">{(entry.questions || []).map((q, i) => <li key={i} className="selectable">{q.text}</li>)}</ul>
        <AutoTextarea value={typed} rows={3} maxLength={4000} disabled={busy} placeholder={t('flow.panel.result.answerPh')} aria-label={decide ? t('flow.panel.result.decideAnswerLabel') : t('flow.panel.result.answerLabel')} onChange={(e) => setTyped(e.target.value)} />
        <Notes label={t('flow.panel.result.notQuestions')} list={entry.notes} />
      </> : <>
        <div className="wc-label">{t('flow.panel.blockedWhy')}</div>
        <p className="wc-text selectable">{entry.share || t('flow.panel.result.noReason')}</p>
        {qList.length ? <div className="wc-group">
          <div className="wc-label">{t('flow.panel.result.toPost')}</div>
          {qList.map((q) => (
            <div key={q.k} className="fc-question">
              <span className="selectable">{questionLine(q)}</span>
              <div className="fc-owner">
                <PersonPick people={recipients} value={q.to ?? null} missingName={q.toName} label={t('flow.panel.q.pickRecipient', { text: q.text })} disabled={busy || !!entry.publishPending} onChange={(p) => setQs((list) => list.map((x) => (x.k === q.k ? { ...x, to: p.userId, toName: p.name } : x)))} />
                <IconButton icon="Close" size={16} label={t('flow.panel.q.remove', { name: q.toName || t('flow.panel.someone') })} disabled={busy || !!entry.publishPending} onClick={() => setQs((l) => l.filter((x) => x.k !== q.k))} />
              </div>
            </div>
          ))}
        </div> : null}
        <Relay entry={entry} />
        <Notes label={t('flow.panel.result.notQuestions')} list={entry.notes} />
      </>}
      <Memo text={entry.memo} />
      <div className="wc-acts">
        {!entry.publishPending ? <Discard edited={dirty || !!answer.trim()} disabled={busy} onDiscard={() => resolve('discard')}>{t('flow.panel.discard')}</Discard> : null}
        <Busy className="btn primary sm" pending={working || (!!entry.publishPending && !unknown)} disabled={locked || (!entry.publishPending && (done ? !text.trim() : ask ? !answer.trim() : !readyQuestions))} onClick={() => resolve('share')}>
          {entry.publishPending ? t('flow.panel.recheck') : decide ? t('flow.panel.result.answerSave') : ask ? t('flow.panel.result.answerContinue') : done ? t('flow.panel.approveShare') : t('flow.panel.result.postQuestions')}
        </Busy>
      </div>
    </div>
  );
}

/**
 * 확인할 것 구역. checks: useFlowChecks 가 읽은 재료, room: 이 채널(지금 단계 room.stage), members: 구성원, mates: 지금 단계의 같은 역할 구성원(제안의 담당자 고르기),
 * brief: 작업 공간 정보의 기준 문서 상태(ws.flow.brief, [맞아요]·[고쳐 주세요]), onWs: 받은 작업 공간 정보, onJump: 그 글로 가기
 */
export default function FlowChecks({ remote, checks, room, members, tasks, user, mates = [], brief = null, toast, onReload, onWs, onJump }) {
  const { t } = useT();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [dirtyIds, setDirtyIds] = useState(() => new Set());
  const [workingIds, setWorkingIds] = useState(() => new Set());
  const mark = (set) => (id, on) => set((cur) => { if (cur.has(id) === on) return cur; const next = new Set(cur); if (on) next.add(id); else next.delete(id); return next; });
  const markDirty = useCallback(mark(setDirtyIds), []); // eslint-disable-line react-hooks/exhaustive-deps
  const markWorking = useCallback(mark(setWorkingIds), []); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => Promise.resolve(onReload?.()).catch(() => {}), [onReload]);
  useEffect(() => { // 처리된 카드의 고치던 글은 지워요(Mac 과 같음)
    if (!checks) return;
    for (const [drafts, entries] of [[planDrafts, checks.plans], [resultDrafts, checks.results]]) {
      const live = new Set((entries || []).map((x) => x.id));
      for (const [id, d] of drafts) if (d.roomId === room.id && !live.has(id)) drafts.delete(id);
    }
  }, [room.id, checks]);
  if (!checks || !room) return null;
  const roomId = room.id;
  const { plans, results, pastResults, answers, assigned, total: listed } = checkLists({ ...checks, brief: null }, room);
  const briefEntry = checks.brief && brief?.id === checks.brief.id ? checks.brief : null;
  const total = listed + (briefEntry ? 1 : 0);
  if (!total) return null;
  const recipients = askableMembers(members, { meId: user.id, activeOnly: true });
  const consultFor = (r) => (checks.consults || []).find((c) => c.id === r.consultId) || null;
  const bulk = approvableResults(results);
  const submitting = bulk.some((r) => workingIds.has(r.id));
  const place = { roomId, remote, me: { id: user.id, name: user.name || '' }, onWs };
  async function approveAll() {
    if (bulkBusy || submitting) return;
    setBulkBusy(true);
    let done = 0;
    try {
      for (const r of bulk) {
        const own = dirtyIds.has(r.id) ? resultDrafts.get(r.id) : null;
        if (own && !own.text.trim()) continue; // 비워 둔 결과는 올리지 않고 카드에 남겨요
        await remote.ws.flowResult(roomId, r.id, 'share', { share: (own ? own.text : r.share).trim(), handoff: (own ? own.handoff : r.handoff || '').trim().slice(0, 4000) });
        done += 1;
      }
      haptic('ok');
    } catch (e) { haptic('bad'); toast(bulkApproveText(bulk.length, done, errorText(e)), 'bad'); } finally { await reload(); setBulkBusy(false); }
  }
  const common = { remote, roomId, toast, onDone: reload };
  return (
    <section className="sf-checks" aria-label={t('flow.panel.checks.title')}>
      <h2>{t('flow.panel.checks.title')} <span>{num(total)}</span></h2>
      {briefEntry ? <Fence where="flow-check" id={briefEntry.id}><div className="ai-card wc fc-card"><BriefCheck e={briefEntry} now={brief} place={place} say={(e) => { haptic('bad'); toast(errorText(e), 'bad'); }} /></div></Fence> : null}
      {/* 카드마다 울타리: 에이전트·동료가 쓴 글(메모·공유 글)을 그리지 못한 카드만 빠지고 나머지는 그대로(AiEntry 와 같음) */}
      {assigned.map((a) => <Fence where="flow-check" key={`${roomId}:${a.id}`} id={a.id}><AssignedCheck entry={a} {...common} /></Fence>)}
      {plans.map((p) => <Fence where="flow-check" key={p.id} id={p.id}><PlanCheck entry={p} tasks={tasks} recipients={recipients} mates={p.stageId === room.stage ? mates : []} {...common} /></Fence>)}
      {bulk.length > 1 ? <div className="wc-acts"><Busy className="btn primary sm" pending={bulkBusy} disabled={submitting} onClick={approveAll}>{t('flow.panel.checks.approveAll', { n: bulk.length })}</Busy></div> : null}
      {results.map((r) => <Fence where="flow-check" key={r.id} id={r.id}><ResultCheck entry={r} consult={consultFor(r)} recipients={recipients} onDirty={markDirty} onWorking={markWorking} onJump={onJump} locked={bulkBusy} {...common} /></Fence>)}
      {answers.map((a) => <Fence where="flow-check" key={a.id} id={a.id}><AnswerCheck entry={a} {...common} /></Fence>)}
      {pastResults.length ? <>
        <div className="wc-label">{t('flow.panel.checks.past')}</div>
        {pastResults.map((r) => <Fence where="flow-check" key={r.id} id={r.id}><ResultCheck entry={r} consult={consultFor(r)} recipients={recipients} onJump={onJump} {...common} /></Fence>)}
      </> : null}
    </section>
  );
}

/**
 * 지금 단계의 내 조건(Mac 진행 단계의 "내 조건"·[조건 다시 확인])과 내 에이전트가 판단하지 못했을 때의 [다시](Mac 사람 줄의 RetryButton).
 * checks: 확인 카드 재료(deferredPlan·planFailed), stageId: 지금 단계, canAct: 이 단계에서 일할 수 있는지
 */
export function FlowConditions({ remote, roomId, checks, stageId, canAct, toast }) {
  const { t } = useT();
  const dp = checks?.deferredPlan?.stageId === stageId ? checks.deferredPlan : null;
  const failed = checks?.planFailed === stageId;
  const [selected, setSelected] = useState(0);
  const [drafts, setDrafts] = useState({});
  useEffect(() => { setSelected(0); setDrafts({}); }, [dp?.id]);
  if (!dp && !failed) return null;
  const say = (e) => { haptic('bad'); toast(errorText(e), 'bad'); };
  const replan = (fresh) => remote.ws.flowReplan(roomId, fresh).then(() => haptic('ok'), say);
  if (!dp) {
    return (
      <div className="sf-cond">
        <p className="wc-text warn">{t('flow.panel.stage.judgeFailed')}</p>
        {checks.planFailedWhy ? <p className="wc-sub selectable">{checks.planFailedWhy}</p> : canAct ? <RetryButton onClick={() => replan(false)}>{t('flow.panel.stage.retry')}</RetryButton> : null}
      </div>
    );
  }
  const conditions = dp.held || [];
  const current = conditions[selected] || '';
  const saved = (dp.conditionAnswers || []).find((x) => x.condition === current);
  const answer = Object.hasOwn(drafts, current) ? drafts[current] : saved?.answer || '';
  const submit = async () => {
    try { await remote.ws.flowAnswerPlan(roomId, dp.id, current, answer.trim()); haptic('ok'); } catch (e) { say(e); }
  };
  return (
    <div className="sf-cond">
      <div className="wc-label">{t('flow.panel.stage.myConditions')}</div>
      {canAct && conditions.length ? <div className="wc-group" role="group" aria-label={t('flow.panel.cond.group')}>
        <p className="hint">{t('flow.panel.cond.mineOnly')}</p>
        {conditions.length > 1 ? conditions.map((c, i) => <Choice key={i} name={`cond-${dp.id}`} label={heldLineText(c)} checked={selected === i} onChange={() => setSelected(i)} />) : <p className="selectable">{heldLineText(current)}</p>}
        <AutoTextarea value={answer} rows={2} maxLength={4000} aria-label={t('flow.panel.cond.answerLabel')} placeholder={t('flow.panel.cond.placeholder')} onChange={(e) => setDrafts((d) => ({ ...d, [current]: e.target.value }))} />
        <div className="wc-acts"><Busy className="btn sm primary" disabled={!current || !answer.trim()} onClick={submit}>{t('flow.panel.cond.submit')}</Busy></div>
      </div> : <ul className="wc-list">{conditions.map((c, i) => <li key={i}>{heldLineText(c)}</li>)}</ul>}
      {canAct ? <RetryButton onClick={() => replan(true)}>{t('flow.panel.stage.recheck')}</RetryButton> : null}
    </div>
  );
}
