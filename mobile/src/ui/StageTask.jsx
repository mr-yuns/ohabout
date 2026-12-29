// 할 일 하나의 시트(진행 단계 화면 StageFlow.jsx). Mac 진행 현황의 펼친 할 일 · ⋯ 메뉴 · [할 일 추가]와 같은 일을 해요.
// 사람이 적은 내 할 일은 제목과 메모를 그 자리에서 고치고, 에이전트가 만든 할 일과 다른 사람의 할 일은 읽기만 해요(D-19).
// 쓰던 글은 저장하지 못했거나 화면이 저절로 사라져도 남아서(@app/lib/flowDrafts.js) 다시 열면 이어 써요. 시트가 닫을지 물었을 때 [닫기]를 누르면 버려요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { TASK_STATUS, TASK_TITLE_LIMIT, cleanTaskTitle, objectJosa, statusMoves } from '@app/lib/flow.js';
import { forgetKept, useKept } from '@app/lib/flowDrafts.js';
import { lockedText } from '@app/lib/locked.js';
import { taskCreator } from '@app/lib/stages.js';
import { mergeTaskEdit } from '@app/lib/taskEdit.js';
import { flowStartText } from '@core/flowStart.mjs';
import { Busy, ConfirmSheet, Sheet, SheetAction, SheetFooter, caretToEnd, errorText, haptic, useSheetPage } from './parts.jsx';

const NOTE_MAX = 2000;
const HANDOFF_MAX = 4000;
const CLOSED = ['done', 'dropped'];
const MOVE_ICON = { doing: 'Clock', dropped: 'Ban', todo: 'Undo' };

/** 할 일을 눌러 볼 것이 있는지: 내가 할 수 있는 일이 있거나 읽을 글이 있을 때만 줄이 눌려요(Mac 의 펼치기와 같은 기준) */
export const taskOpens = (x, can) => !!(can.running || (can.act && !x.byAi) || can.decline || can.recall || x.note || x.waitReason || x.returnReason || x.handoff || (x.status !== 'done' && x.approvedResult) || (x.status === 'waiting' && x.questionId));

const FIELDS = ['title', 'note'];
const baseOf = (task) => ({ title: task?.title || '', note: task?.note || '' });

/**
 * task: 연 할 일(없으면 새 할 일). can: StageFlow 가 판단한 내가 할 수 있는 일. who: 다른 사람의 할 일이면 그 이름.
 * mates: 새 할 일을 나눠 맡길 수 있는 같은 역할 사람들. stageName: 지금 단계의 이름.
 * onAdd(item)·onPatch(task, patch, revision): 저장하는 요청(실패하면 던져요). onReload: 할 일을 다시 읽기(그사이 바뀌었을 때)
 */
export function TaskSheet({ open, roomId, task = null, meId = 0, can = {}, who = '', mates = [], members = [], stageName = '', onAdd, onPatch, onReload, onStart, onStop, onWorkspace = null, onJump, onClose, toast }) {
  const { t } = useT();
  const adding = !task;
  const keepId = adding ? `add:${roomId}` : `edit:${task.id}`;
  const [kept, setKept] = useKept(keepId, roomId); // 고친 것이 있을 때만: { title, note, base, revision, ownerId }
  const handoffId = `handoff:${task?.id || 0}`;
  const [handoff, setHandoff] = useKept(handoffId, roomId); // 다음 담당자에게 남길 글을 고쳤을 때만: { text }
  const [clash, setClash] = useState({}); // 나와 다른 사람이 같은 칸을 고침: { title|note: { mine, remote } }
  const [back, setBack] = useState(''); // 'decline' | 'recall' 물음
  const page = useSheetPage(open);
  const form = kept || { ...baseOf(task), base: baseOf(task), revision: task?.revision, ownerId: 0 };
  const opened = useRef(JSON.stringify([form, handoff])); // 열 때의 글: 그 뒤에 고친 것이 있으면 시트가 닫기 전에 물어요
  const startStage = useRef(stageName);
  const going = useRef(false);
  const name = cleanTaskTitle(form.title);
  const patchOf = () => ({ ...(name !== form.base.title ? { title: name } : {}), ...(form.note.trim() !== form.base.note ? { note: form.note.trim() } : {}) });
  const edited = !!kept;
  const writing = adding || can.edit || edited;
  const stuck = Object.keys(clash).length > 0;
  const write = (more) => setKept((was) => {
    const next = { ...(was || form), ...more };
    return next.ownerId || FIELDS.some((k) => next[k] !== next.base[k]) ? next : null;
  });

  // 고치는 사이 할 일이 바뀜: 서로 다른 칸이면 조용히 합치고, 같은 칸일 때만 둘을 나란히 보여요(Mac 과 같음)
  const again = useRef(false); // [저장]을 눌렀는데 그사이 바뀌어 있었음: 합친 뒤 한 번만 이어서 저장해요
  useEffect(() => {
    if (!open || !task || !kept || task.locked || task.revision === undefined || task.revision === kept.revision) return;
    const merged = mergeTaskEdit(kept.base, kept, task, clash);
    const base = baseOf(task);
    again.current = again.current && !Object.keys(merged.conflicts).length;
    setClash(merged.conflicts);
    setKept(FIELDS.some((k) => merged[k] !== base[k]) ? { ...kept, title: merged.title, note: merged.note, base, revision: task.revision } : null);
  }, [task, kept]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 한 번에 하나만. 실패하면 적은 글을 그대로 두고 까닭을 말해요 → 됐는지 */
  const once = async (fn) => {
    if (going.current) return false;
    going.current = true;
    try { await fn(); haptic('ok'); return true; } catch (e) {
      const merge = e?.code === 'task_changed' && again.current; // 최신 내용을 받아 합친 뒤 이어서 저장해요(아래 effect)
      going.current = false;
      if (e?.code === 'task_changed') await onReload();
      if (!merge) { again.current = false; toast(errorText(e), 'bad'); }
      return false;
    } finally { going.current = false; }
  };
  const done = () => { forgetKept(keepId); forgetKept(handoffId); onClose(); };
  const save = async (retry = true) => {
    if (adding) {
      if (await once(() => onAdd({ title: name, note: form.note.trim(), ...(form.ownerId ? { ownerId: form.ownerId } : {}) }))) done();
      return;
    }
    const patch = patchOf();
    if (!Object.keys(patch).length) { done(); return; }
    again.current = retry;
    if (await once(() => onPatch(task, patch, form.revision))) { again.current = false; done(); }
  };
  useEffect(() => {
    if (!open || !again.current || !task || (kept && kept.revision !== task.revision) || stuck) return;
    if (going.current) return;
    again.current = false;
    if (kept) void save(false); else done(); // 다른 사람이 같은 내용으로 고쳐 둠: 저장할 것이 없어요
  }, [kept, task?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  // 상태를 바꾸는 단추: 고친 글이 있으면 함께 저장해요
  const run = (patch) => async () => { if (await once(() => onPatch(task, { ...(can.edit ? patchOf() : {}), ...patch }, form.revision))) done(); };
  const start = async () => {
    if (can.edit && edited && !await once(() => onPatch(task, patchOf(), form.revision))) return;
    done();
    onStart(task);
  };
  // 시트가 스스로 닫힘(아래로 밀기·바깥 누르기): 열고 나서 고친 것이 있었으면 이미 [닫기]를 눌러 버리기로 한 것이에요
  const leave = () => { if (JSON.stringify([form, handoff]) !== opened.current) done(); else onClose(); };

  const title = task ? lockedText(task) || task.title : '';
  const creator = task ? members.find((m) => m.userId === taskCreator(task))?.name || '' : '';
  const hands = !!task && can.act && !task.byAi && !can.decline;
  const moves = hands ? statusMoves(task).filter((m) => m.to !== 'done') : [];
  const rows = task ? [
    can.running && onWorkspace && <SheetAction key="ws" icon="Bot" onClick={() => { onClose(); onWorkspace(); }}>{t('flow.panel.task.openWork')}</SheetAction>,
    can.running && <SheetAction key="stop" icon="Stop" onClick={() => { onClose(); void onStop(); }}>{t('flow.panel.task.stop')}</SheetAction>,
    can.start && !task.byAi && (writing || !can.go) && <SheetAction key="start" icon="Bot" onClick={start}>{t('flow.panel.task.give')}</SheetAction>,
    task.status === 'waiting' && task.questionId && <SheetAction key="q" icon="Question" onClick={() => { onClose(); onJump(task.questionId); }}>{t('flow.panel.task.viewWaiting')}</SheetAction>,
    hands && !CLOSED.includes(task.status) && <SheetAction key="handoff" icon="Check" sub={t('flow.panel.task.handoffDoneSub')} onClick={page.open}>{t('flow.panel.task.handoffDone')}</SheetAction>,
    ...moves.map((m) => <SheetAction key={m.to} icon={MOVE_ICON[m.to]} onClick={run({ status: m.to })}>{m.label}</SheetAction>),
    can.decline && <SheetAction key="decline" icon="Reply" onClick={() => setBack('decline')}>{t('flow.panel.task.sendBack')}</SheetAction>,
    can.recall && <SheetAction key="recall" icon="Undo" onClick={() => setBack('recall')}>{t('flow.panel.task.recall')}</SheetAction>,
  ].filter(Boolean) : [];
  const state = task && !writing && !can.running ? [can.decline ? t('flow.panel.task.awaitingApproval') : task.status === 'todo' ? '' : TASK_STATUS[task.status], who].filter(Boolean).join(' · ') : '';
  const block = (label, text) => (text ? <><h3>{label}</h3><p className="selectable">{text}</p></> : null);
  return (
    <>
      <Sheet open={open && !back} onClose={leave} {...page.head(adding ? t('flow.panel.addTask') : writing ? t('flow.panel.task.editGroup') : title, t('flow.panel.task.handoffDone'))}>
        {page.on ? (
          <div className="sf-form"><textarea autoFocus onFocus={caretToEnd} rows={5} value={handoff?.text ?? task?.handoff ?? ''} maxLength={HANDOFF_MAX} placeholder={t('flow.panel.task.handoffLeave')} aria-label={t('flow.panel.task.handoffLeave')} onChange={(e) => setHandoff({ text: e.target.value })} /></div>
        ) : writing ? (
          <div className="sf-form">
            {/* 쓰는 사이 단계가 넘어갔으면 어느 단계에 더하는지 말해요 */}
            {adding && stageName !== startStage.current ? <p className="sf-read-state" role="status">{t('flow.panel.add.to', { stage: stageName })}</p> : null}
            <label className="field"><span className="field-label">{t('mobile.stage.taskTitle')}</span>
              <input value={form.title} maxLength={TASK_TITLE_LIMIT} autoFocus={adding} enterKeyHint="done" onChange={(e) => write({ title: e.target.value })} /></label>
            <Clash field="title" value={clash.title} mine={form.title} onPick={(v) => { write({ title: v }); setClash(({ title: _, ...rest }) => rest); }} />
            <label className="field"><span className="field-label">{t('mobile.stage.taskNote')}</span>
              <textarea rows={3} value={form.note} maxLength={NOTE_MAX} placeholder={t('flow.panel.task.notePhOptional')} onChange={(e) => write({ note: e.target.value })} /></label>
            <Clash field="note" value={clash.note} mine={form.note} onPick={(v) => { write({ note: v }); setClash(({ note: _, ...rest }) => rest); }} />
            {adding && mates.length ? (
              <div className="field"><span className="field-label" id="sf-mate">{t('flow.panel.owner')}</span>
                <div className="role-chips" role="group" aria-labelledby="sf-mate">
                  {[{ userId: 0, name: t('flow.panel.me') }, ...mates].map((m) => <button key={m.userId} type="button" className={`role-chip${form.ownerId === m.userId ? ' on' : ''}`} aria-pressed={form.ownerId === m.userId} onClick={() => { haptic('select'); write({ ownerId: m.userId }); }}>{m.name}</button>)}
                </div></div>
            ) : null}
            {!adding && !can.edit ? <p className="field-hint warn" role="alert">{t('flow.panel.task.conflictCannot')}</p> : null}
          </div>
        ) : (
          <div className="sf-read">
            {state ? <p className="sf-read-state">{state}</p> : null}
            {task.note ? <p className="selectable">{task.note}</p> : null}
            {block(t('flow.panel.blockedWhy'), task.waitReason || task.returnReason)}
            {block(t('flow.panel.task.prevApproved'), task.status !== 'done' && task.approvedResult)}
            {block(t('flow.panel.handoff'), task.handoff)}
          </div>
        )}
        {!page.on && rows.length ? <div className={`sf-acts${writing ? ' line' : ''}`}>{rows}</div> : null}
        <SheetFooter>
          {page.on ? <Busy className="btn primary lg wide" onClick={run({ status: 'done', handoff: (handoff?.text ?? task?.handoff ?? '').trim() })}>{t('flow.move.done')}</Busy>
            : writing ? <Busy className="btn primary lg wide" disabled={!name || stuck || (!adding && !can.edit)} onClick={() => save()}>{t(adding ? (form.ownerId ? 'flow.panel.add.split' : 'flow.panel.add.add') : 'common.save')}</Busy>
              : can.go ? <button type="button" className="btn primary lg wide" onClick={() => { haptic('tap'); onClose(); onStart(task); }}>{flowStartText(t).startButton}</button> : null}
        </SheetFooter>
      </Sheet>
      <ConfirmSheet open={open && !!back} onClose={() => setBack('')} danger={false} confirm={t(back === 'recall' ? 'flow.panel.task.recall' : 'flow.panel.task.sendBack')}
        title={!task ? '' : back === 'recall' ? t('flow.panel.task.recallConfirm', { title }) : t(creator ? 'flow.panel.task.sendBackTo' : 'flow.panel.task.sendBackToAsker', { title, josa: objectJosa(title), name: creator })}
        onConfirm={async () => { const recall = back === 'recall'; const ok = await once(() => onPatch(task, { ownerId: recall ? meId : taskCreator(task) }, task.revision)); setBack(''); if (ok) done(); }} />
    </>
  );
}

/** 같은 칸을 둘이 고쳤을 때만: 내 글과 새 글을 나란히 보여 주고 하나를 정해요 */
function Clash({ field, value, mine, onPick }) {
  const { t } = useT();
  if (!value) return null;
  const empty = t('flow.panel.conflict.empty');
  return (
    <div className="sf-clash" role="group" aria-label={t(field === 'title' ? 'flow.panel.conflict.titleResolve' : 'flow.panel.conflict.noteResolve')}>
      <p role="alert">{t('flow.panel.task.conflictCompare')}</p>
      <p className="selectable">{t('flow.panel.conflict.mine', { value: mine || empty })}</p>
      <button type="button" className="btn sm" onClick={() => { haptic('tap'); onPick(mine); }}>{t('flow.panel.conflict.useMine')}</button>
      <p className="selectable">{t('flow.panel.conflict.latest', { value: value.remote || empty })}</p>
      <button type="button" className="btn sm" onClick={() => { haptic('tap'); onPick(value.remote); }}>{t('flow.panel.conflict.useLatest')}</button>
    </div>
  );
}
