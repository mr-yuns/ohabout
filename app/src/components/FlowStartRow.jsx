// 흐름 작업의 시작 줄: 할 일이 와도 바로 시작하지 않고
// "할 일이 왔어요" [지시 더하기]·[시작]을 작업 공간 패널에 보여요(채널 정보에서는 그 할 일 줄 끝의 [시작], FlowPanel.jsx). 폰(WorkspaceScreen.jsx)과 같은 문구·차례(core/flowStart.mjs).
// - [시작]: 작업 공간이 없으면 메인이 열어요(폴더가 없으면 먼저 고르게 no_folder, 옮기지 않은 옛 세션이 있으면 이어 갈지 고르게 ws_choose, 다른 Mac 에 열려 있으면 메인의 넘겨받기 확인 창).
// - 쓰던 지시는 할 일마다 남겨요(flowDrafts.keptTexts): 차례가 끝나거나 채널을 옮겼다 와도 그대로이고, 보낼 수 없는 동안에는 글만 두고 그 줄의 단추를 보여요.
//   보내는 중 표시(sending)도 거기 둬요: 보내는 사이 패널을 닫았다 열어도 같은 글을 다시 보낼 수 없게
// - [지시 더하기]: 도는 중이면 그 차례에 이어 넣고, 시작 전이면 그 지시를 담아 시작하고, 끝나 결과를 확인하기 전이면 그 지시로 같은 세션에서 다시 해요.
// 흐름 상태는 스스로 읽고 메인의 알림(flow:changed)으로 맞춰요(App 의 props 를 늘리지 않게).
import React, { useEffect, useReducer, useRef, useState } from 'react';
import { AutoTextarea, BusyButton } from '../ui.jsx';
import { flowStartButtons, flowStartRow, flowStartText, keptNoteRow } from '../../core/flowStart.mjs';
import { openButtons } from '../../core/workspaceText.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { scrollBehavior } from '../lib/scrollBehavior.js';
import { keptTexts } from '../lib/flowDrafts.js';
import './workspace.css';

/** 이 방의 흐름 상태(메인 flow:state + flow:changed). given 이 있으면 그것을 먼저 써요. */
function useFlow(roomId, given) {
  const [flow, setFlow] = useState(given || null);
  useEffect(() => { if (given) setFlow(given); }, [given]);
  useEffect(() => {
    let alive = true;
    if (!given) window.room.flowState?.(roomId).then((s) => alive && setFlow(s)).catch(() => {});
    const off = window.room.onFlow?.((p) => { if (alive && p?.roomId === roomId) setFlow(p.state); });
    return () => { alive = false; off?.(); };
  }, [roomId, given]);
  return [flow, setFlow];
}

/** 작업 폴더가 없을 때 [시작] 앞에서 폴더를 고르고 이 채널에 연결해요(메인의 확인 창을 거침). 고르지 않았거나 연결하지 못하면 false */
export async function pickStartFolder(roomId, onToast) {
  const picked = await window.room.pickFolder().catch(() => null);
  if (!picked) return false;
  try { return !!(await window.room.setFolder(roomId, picked, false)); } catch (e) { if (e?.code !== 'cancelled') onToast?.(e?.message || flowStartText(tNow).startFailed(), null, 'error'); return false; }
}

/**
 * [시작]의 한 길(시작 줄·진행 단계의 할 일 줄 같음, 3a-2): 메인 flow:start(작업 공간 열기·넘겨받기 확인 창·확인 카드)로 가고,
 * 옮기지 않은 옛 세션이 있어 이어 갈지 골라야 하면(ws_choose) onChoose 를 불러 고르게 해요(고르면 carry 를 담아 다시).
 * 작업 폴더가 없으면(no_folder) 그 자리에서 고르게 하고 이어서 시작해요. 시작한 것·취소한 것은 줄이 바로 바뀌어 따로 알리지 않아요(D-24). → 흐름 상태 또는 null
 */
export async function startFlowTask(roomId, taskId, { carry = null, onChoose = null, onToast, onFlowState } = {}) {
  try {
    const r = await window.room.flowStart(roomId, taskId, carry);
    if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r);
    return r;
  } catch (e) {
    if (e?.code === 'ws_choose' && onChoose) { onChoose(); return null; }
    if (e?.code === 'no_folder') return (await pickStartFolder(roomId, onToast)) ? startFlowTask(roomId, taskId, { carry, onChoose, onToast, onFlowState }) : null;
    if (e?.code !== 'cancelled') onToast?.(e?.message || flowStartText(tNow).startFailed(), null, 'error');
    return null;
  }
}

/**
 * 확인할 것(결과·내 답이 필요한 질문·막힌 할 일)의 카드로 가요(3a-2 2차 [확인하기]): 그 카드(data-flow-result)를 보이게 하고 초점을 옮겨요.
 * 접힌 칸(details) 안이면 펼치고, 부르는 쪽이 막 연 진행 단계가 아직 그려지지 않았으면 그려질 때까지(3초) 찾아요. "진행 현황에서 확인해 주세요"라고 시키지 않아요(D-24).
 * → 바로 찾았는지
 */
export function openFlowResult(id, { until = Date.now() + 3000 } = {}) {
  const el = id != null ? document.querySelector(`[data-flow-result="${CSS.escape(String(id))}"]`) : document.querySelector('[data-flow-result]');
  if (el) {
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) d.open = true;
    el.scrollIntoView({ block: 'center', behavior: scrollBehavior() }); el.focus?.({ preventScroll: true });
    return true;
  }
  if (Date.now() < until) setTimeout(() => openFlowResult(id, { until }), 100);
  return false;
}

/** 옮기지 않은 옛 세션이 있을 때 이어 갈지 고르는 단추(시작 줄·할 일 줄 같음). */
export function CarryChoice({ busy = false, onPick, onCancel }) {
  const { t } = useT();
  return (
    <div className="flow-go-actions">
      <p className="flow-go-wide">{flowStartText(t).carryAsk}</p>
      <button type="button" className="btn sm text" disabled={busy} onClick={onCancel}>{flowStartText(t).noteCancel}</button>
      {[...openButtons({ carry: true }, t)].sort((a, b) => !!a.primary - !!b.primary).map((b) => (
        <BusyButton key={b.label} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy} onClick={() => onPick(b.carry)}>{b.carry ? flowStartText(t).carryAndStart : flowStartText(t).freshAndStart}</BusyButton>
      ))}
    </div>
  );
}

const drawn = new Set(); // 지금 그려진 시작 줄들의 다시 그리기: 닫힌 패널에서 보낸 것이 끝나도 새로 연 줄이 알게
const noteKept = (id, x) => id.startsWith('flow-note:') && !!String(x.value).trim(); // 적은 글이 있는 [지시 더하기] 칸

export default function FlowStartRow({ roomId, flow: given = null, archived = false, onPick = null, onToast, onFlowState, onCheck = null }) {
  const { t } = useT();
  const [flow, setFlow] = useFlow(roomId, given);
  const [doing, setBusy] = useState('');
  const [choose, setChoose] = useState(null); // 옮기지 않은 옛 세션이 있어 이어 갈지 고를 때: { note }
  const [, redraw] = useReducer((n) => n + 1, 0);
  const box = useRef(null);
  const tapped = useRef(''); // 방금 [지시 더하기]를 누른 할 일: 그때만 초점을 옮겨요(돌아와 다시 보이는 칸이 초점을 가져가지 않게)
  const keeping = useRef(''); // 줄이 없어진 뒤 글만 보이는 할 일: 그 글을 다 지우고 고쳐 쓰는 사이 칸이 사라지지 않게
  const row = flowStartRow(flow, t) || (flow ? keptNoteRow([...keptTexts].findLast(([id, x]) => x.roomId === roomId && (noteKept(id, x) || id === keeping.current))?.[1], t) : null);
  // [지시 더하기] 글(null 이면 칸이 닫힘). 보내는 사이 줄이 다른 할 일로 바뀌어도 보낸 할 일의 것을 지워요(noteId 는 그릴 때의 것)
  const noteId = row ? `flow-note:${roomId}:${row.taskId}` : '';
  const note = keptTexts.get(noteId)?.value ?? null;
  const busy = doing || (keptTexts.get(noteId)?.sending ? 'note' : '');
  const setNote = (value) => { if (value == null) keptTexts.delete(noteId); else keptTexts.set(noteId, { ...keptTexts.get(noteId), roomId, value, taskId: row.taskId, title: row.title || keptTexts.get(noteId)?.title || '' }); redraw(); };
  useEffect(() => { drawn.add(redraw); return () => { drawn.delete(redraw); }; }, []);
  useEffect(() => { keeping.current = row?.kind === 'kept' ? noteId : ''; }, [noteId, row?.kind]);
  useEffect(() => { setChoose(null); }, [roomId, row?.taskId, row?.kind]);
  useEffect(() => () => { tapped.current = ''; if (!keptTexts.get(noteId)?.value) keptTexts.delete(noteId); }, [noteId]); // 빈 칸은 남기지 않아요
  if (!row || archived) return null;
  const take = (state) => { if (state && typeof state === 'object' && 'incoming' in state) { setFlow(state); onFlowState?.(state); } };
  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); } catch (e) {
      if (e?.code === 'ws_choose') { setChoose({ text: key === 'note' ? note : null }); return; }
      if (e?.code === 'no_folder') {
        const picked = await (onPick ? onPick() : pickStartFolder(roomId, onToast));
        if (picked) { setBusy(''); return run(key, fn); }
        return;
      }
      if (e?.code !== 'cancelled') onToast?.(e?.message || flowStartText(t).startFailed(), null, 'error');
    } finally { setBusy(''); }
  };
  const start = (carry = null) => run('start', async () => {
    // no_folder 는 run 이 폴더를 고르게 한 뒤 다시 하므로 여기서는 그대로 던지고, 나머지는 할 일 줄과 같은 길(startFlowTask)
    const r = await window.room.flowStart(roomId, row.taskId, carry);
    setChoose(null);
    take(r);
  });
  const send = (carry = null) => run('note', async () => {
    const text = String(note || '').trim();
    if (!text) return;
    const mine = { ...keptTexts.get(noteId), sending: {} };
    keptTexts.set(noteId, mine);
    let r;
    try { r = await window.room.flowNote(roomId, row.taskId, text, carry); } finally {
      const now = keptTexts.get(noteId);
      if (now?.sending === mine.sending) { // 그사이 자료를 비웠으면(로그아웃 등) 손대지 않아요
        // 확인 창에서 [취소]했거나 보내지 못했거나 그사이 고쳤으면 적은 글을 그대로 둬요
        if (r && r.how !== 'cancelled' && now.value === mine.value) keptTexts.delete(noteId); else keptTexts.set(noteId, { ...now, sending: null });
      }
      for (const again of drawn) again();
    }
    setChoose(null);
    take(r?.state);
    // 이어 넣은 것·시작한 것은 줄과 대화에 바로 보여요. 아직 하지 않은 것(같은 일이 끝난 뒤)만 알려요.
    if (r?.how === 'queued' && !r?.state?.queued) onToast?.(flowStartText(t).noteQueued);
  });
  const cancelWait = () => run('unqueue', async () => take(await window.room.flowUnqueue(roomId, row.queuedId)));
  const buttons = flowStartButtons(row, t);
  const canNote = row.buttons.includes('note');
  const rowButtons = buttons.map((b) => (
    <BusyButton key={b.id} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy === b.id} disabled={!!busy && busy !== b.id} onClick={() => (b.id === 'start' ? start() : b.id === 'unqueue' ? cancelWait() : b.id === 'check' ? (onCheck ? onCheck(row) : openFlowResult(row.resultId)) : (tapped.current = noteId, setNote('')))}>{b.label}</BusyButton>
  ));
  return (
    <div className={`flow-go flow-go-${row.kind}`} role="group" aria-label={row.text}>
      <div className="flow-go-text">
        <b className="flow-go-what" title={row.text}>{row.text}</b>
        {['incoming', 'queued'].includes(row.kind) && row.title && <span className="flow-go-title" title={row.title}>{row.more > 0 ? t('flow.start.titleMore', { title: row.title, more: row.more }) : t('flow.start.title', { title: row.title })}</span>}
        {row.sub && <p className="hint">{row.sub}</p>}
      </div>
      {choose ? (
        <CarryChoice busy={!!busy} onPick={(carry) => (choose.text != null ? send(carry) : start(carry))} onCancel={() => setChoose(null)} />
      ) : note !== null ? (
        <div className="flow-go-note">
          <AutoTextarea key={noteId} ref={box} autoFocus={tapped.current === noteId} className="share-input" value={note} min={42} max={160} maxLength={4000} placeholder={flowStartText(t).notePlaceholder} aria-label={flowStartText(t).noteButton} disabled={!!busy}
            onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); setNote(null); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (canNote) send(); } }} />
          <div className="flow-go-actions">
            <button type="button" className="btn sm text" disabled={!!busy} onClick={() => setNote(null)}>{flowStartText(t).noteCancel}</button>
            {canNote ? <BusyButton className="btn sm primary" busy={busy === 'note'} disabled={!String(note).trim() || (!!busy && busy !== 'note')} onClick={() => send()}>{flowStartText(t).noteSend}</BusyButton> : rowButtons}
          </div>
        </div>
      ) : buttons.length > 0 && <div className="flow-go-actions">{rowButtons}</div>}
    </div>
  );
}
