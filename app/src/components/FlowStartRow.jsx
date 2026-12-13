// 흐름 작업의 시작 줄: 할 일이 와도 바로 시작하지 않고
// "할 일이 왔어요" [시작]·[지시 더하기]를 흐름 카드(진행 현황)와 작업 공간 패널에 같은 모양으로 보여요. 폰(WorkspaceScreen.jsx)과 같은 문구·차례(core/flowStart.mjs).
// - [시작]: 작업 공간이 없으면 메인이 열어요(폴더가 없으면 먼저 고르게 no_folder, 옮기지 않은 옛 세션이 있으면 이어 갈지 고르게 ws_choose, 다른 Mac 에 열려 있으면 메인의 넘겨받기 확인 창).
// - [지시 더하기]: 도는 중이면 그 차례에 이어 넣고, 시작 전이면 그 지시를 담아 시작하고, 끝나 결과를 확인하기 전이면 그 지시로 같은 세션에서 다시 해요.
// 흐름 상태는 스스로 읽고 메인의 알림(flow:changed)으로 맞춰요(App 의 props 를 늘리지 않게).
import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, BusyButton } from '../ui.jsx';
import { flowStartButtons, flowStartRow, flowStartText } from '../../core/flowStart.mjs';
import { openButtons, wsText } from '../../core/workspaceText.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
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

/**
 * [시작]의 한 길(시작 줄·진행 단계의 할 일 줄 같음, 3a-2): 메인 flow:start(작업 공간 열기·넘겨받기 확인 창·확인 카드)로 가고,
 * 옮기지 않은 옛 세션이 있어 이어 갈지 골라야 하면(ws_choose) onChoose 를 불러 고르게 해요(고르면 carry 를 담아 다시). → 흐름 상태 또는 null
 */
export async function startFlowTask(roomId, taskId, { carry = null, onChoose = null, onToast, onFlowState } = {}) {
  try {
    const r = await window.room.flowStart(roomId, taskId, carry);
    if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r);
    onToast?.(r?.cancelled ? flowStartText(tNow).cancelled : flowStartText(tNow).started);
    return r;
  } catch (e) {
    if (e?.code === 'ws_choose' && onChoose) { onChoose(); return null; }
    onToast?.(e?.message || flowStartText(tNow).cancelled, null, 'error');
    return null;
  }
}

/**
 * 확인할 것(결과·내 답이 필요한 질문·막힌 할 일)의 카드로 가요(3a-2 2차 [확인하기]): 그 카드(data-flow-result)를 보이게 하고 초점을 옮겨요.
 * 접힌 칸(details) 안이면 펼치고, 패널이 막 열려 아직 그려지지 않았으면 잠깐 뒤에 한 번 더 찾아요.
 * 그래도 못 찾으면(진행 현황이 닫혀 있고 열 수 없음) onMissing 을 불러요(조용히 끝나지 않게, 3a-2 3차). → 찾았는지
 */
export function openFlowResult(id, { retry = true, onMissing = null } = {}) {
  const el = id != null ? document.querySelector(`[data-flow-result="${CSS.escape(String(id))}"]`) : document.querySelector('[data-flow-result]');
  if (el) {
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) d.open = true;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus?.({ preventScroll: true });
    return true;
  }
  if (retry) setTimeout(() => openFlowResult(id, { retry: false, onMissing }), 200);
  else onMissing?.();
  return false;
}

/** 옮기지 않은 옛 세션이 있을 때 이어 갈지 고르는 단추(시작 줄·할 일 줄 같음). */
export function CarryChoice({ busy = false, onPick, onCancel }) {
  const { t } = useT();
  return (
    <div className="flow-go-actions">
      <p className="hint flow-go-wide">{wsText(t).carryHelp}</p>
      {openButtons({ carry: true }, t).map((b) => (
        <BusyButton key={b.label} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy} onClick={() => onPick(b.carry)}>{b.carry ? flowStartText(t).carryAndStart : flowStartText(t).freshAndStart}</BusyButton>
      ))}
      <button type="button" className="btn sm text" disabled={busy} onClick={onCancel}>{flowStartText(t).noteCancel}</button>
    </div>
  );
}

export default function FlowStartRow({ roomId, flow: given = null, ws = null, archived = false, onPick = null, onToast, onFlowState, onCheck = null }) {
  const { t } = useT();
  const [flow, setFlow] = useFlow(roomId, given);
  const [busy, setBusy] = useState('');
  const [choose, setChoose] = useState(null); // 옮기지 않은 옛 세션이 있어 이어 갈지 고를 때: { note }
  const [note, setNote] = useState(null); // [지시 더하기] 글
  const box = useRef(null);
  const row = flowStartRow(flow, t);
  useEffect(() => { setChoose(null); setNote(null); }, [roomId, row?.taskId, row?.kind]);
  if (!row || archived) return null;
  const take = (state) => { if (state && typeof state === 'object' && 'incoming' in state) { setFlow(state); onFlowState?.(state); } };
  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); } catch (e) {
      if (e?.code === 'ws_choose') { setChoose({ text: key === 'note' ? note : null }); return; }
      if (e?.code === 'no_folder' && onPick) {
        const picked = await onPick();
        if (picked) { setBusy(''); return run(key, fn); }
        return;
      }
      onToast?.(e?.message || flowStartText(t).cancelled, null, 'error');
    } finally { setBusy(''); }
  };
  const start = (carry = null) => run('start', async () => {
    // no_folder 는 run 이 폴더를 고르게 한 뒤 다시 하므로 여기서는 그대로 던지고, 나머지는 할 일 줄과 같은 길(startFlowTask)
    const r = await window.room.flowStart(roomId, row.taskId, carry);
    setChoose(null);
    take(r);
    onToast?.(r?.cancelled ? flowStartText(t).cancelled : flowStartText(t).started);
  });
  const send = (carry = null) => run('note', async () => {
    const text = String(note || '').trim();
    if (!text) return;
    const r = await window.room.flowNote(roomId, row.taskId, text, carry);
    setChoose(null);
    setNote(null);
    take(r?.state);
    onToast?.(r?.how === 'steered' ? flowStartText(t).noteSteered : r?.how === 'queued' ? flowStartText(t).noteQueued : r?.how === 'cancelled' ? flowStartText(t).cancelled : flowStartText(t).noteStarted);
  });
  const buttons = flowStartButtons(row, t);
  return (
    <div className={`flow-go flow-go-${row.kind}`} role="group" aria-label={row.text}>
      <div className="flow-go-text">
        <b>{row.text}</b>
        {row.kind === 'incoming' && row.title && <span className="flow-go-title" title={row.title}>{row.more > 0 ? t('flow.start.titleMore', { title: row.title, more: row.more }) : t('flow.start.title', { title: row.title })}</span>}
        {row.sub && <p className="hint">{row.sub}</p>}
      </div>
      {choose ? (
        <CarryChoice busy={!!busy} onPick={(carry) => (choose.text != null ? send(carry) : start(carry))} onCancel={() => setChoose(null)} />
      ) : note !== null ? (
        <div className="flow-go-note">
          <AutoTextarea ref={box} autoFocus className="share-input" value={note} min={42} max={160} maxLength={4000} placeholder={flowStartText(t).notePlaceholder} aria-label={flowStartText(t).noteButton} disabled={!!busy}
            onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); setNote(null); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
          <div className="flow-go-actions">
            <BusyButton className="btn sm primary" busy={busy === 'note'} disabled={!String(note).trim() || (!!busy && busy !== 'note')} onClick={() => send()}>{flowStartText(t).noteSend}</BusyButton>
            <button type="button" className="btn sm text" disabled={!!busy} onClick={() => setNote(null)}>{flowStartText(t).noteCancel}</button>
          </div>
        </div>
      ) : buttons.length > 0 && (
        <div className="flow-go-actions">
          {buttons.map((b) => (
            <BusyButton key={b.id} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy === b.id} disabled={!!busy && busy !== b.id} onClick={() => (b.id === 'start' ? start() : b.id === 'check' ? (onCheck ? onCheck(row) : openFlowResult(row.resultId, { onMissing: () => onToast?.(flowStartText(t).checkInFlow) })) : setNote(''))}>{b.label}</BusyButton>
          ))}
          {/* 위에 '[시작]을 누르면 …에서 시작해요' 줄(row.sub)이 있으면 같은 뜻이라 다시 쓰지 않아요 */}
          {row.kind === 'incoming' && !row.sub && ws && ws.available !== false && !ws.has && <span className="hint flow-go-wide">{flowStartText(t).needWorkspace}</span>}
        </div>
      )}
    </div>
  );
}
