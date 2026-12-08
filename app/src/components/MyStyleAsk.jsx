// "다음에도 이렇게 할까요?" 카드(채널 흐름 패널, 방향 카드 바로 아래). 나에게만 떠요(flow.myStyle.ask).
// 보내는 길: window.room.myStyleAnswer({roomId, askId, choice:'save'|'editSave'|'never'|'later', rows:[{fp, fields?}]}) -> {ok, unsafe?:[fp]}
// 저장은 내가 단추를 눌렀을 때만 해요. 닫기(X)는 아무것도 저장하지 않고 다음 합의 때 다시 물어요.
import React, { useState } from 'react';
import { BusyButton, Chip, Icon, IconButton } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

/** 항목 한 줄의 글(카드와 설정 화면이 같이 써요). 항목 글은 쓴 사람의 언어 그대로예요. */
export function styleLine(item, t) {
  const stage = item?.when?.stageRole || t(`flow.myStyle.pos.${item?.when?.position || 'any'}`);
  return t('flow.myStyle.row', { stage, produce: item?.produceKind || '', role: item?.deciderRole || '', done: item?.doneKind || '—' });
}

/** 답 요청 만들기: 체크된 줄만 담고, 고쳐서 저장이면 줄마다 고친 칸(fields)도 담아요. */
export function answerRequest(roomId, ask, choice, checked, edits) {
  const picked = choice === 'later' ? [] : ask.rows.filter((r) => checked[r.fp] !== false);
  return {
    roomId,
    askId: ask.id,
    choice,
    rows: picked.map((r) => (choice === 'editSave' ? { fp: r.fp, fields: edits[r.fp] } : { fp: r.fp })),
  };
}

const FIELDS = ['stageRole', 'produceKind', 'deciderRole', 'doneKind'];
const initEdits = (ask) => Object.fromEntries(ask.rows.map((r) => [r.fp, { when: { stageRole: r.item?.when?.stageRole || '', position: r.item?.when?.position || 'any' }, produceKind: r.item?.produceKind || '', deciderRole: r.item?.deciderRole || '', doneKind: r.item?.doneKind || '' }]));
const fieldValue = (e, k) => (k === 'stageRole' ? e.when.stageRole : e[k]);
const setField = (e, k, v) => (k === 'stageRole' ? { ...e, when: { ...e.when, stageRole: v } } : { ...e, [k]: v });

/** props: roomId, flow(flow.myStyle.ask 를 담은 흐름 상태), api(기본 window.room), onToast, onFlowState */
export default function MyStyleAsk({ roomId, flow, api, onToast, onFlowState }) {
  const { t } = useT();
  const ask = flow?.myStyle?.ask || null;
  const [busy, setBusy] = useState('');
  const [gone, setGone] = useState('');
  const [checked, setChecked] = useState({});
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState(null);
  const [unsafe, setUnsafe] = useState(false);
  if (!ask || ask.id === gone) return null;
  const rows = ask.rows || [];
  const many = rows.length > 1;
  const picked = rows.filter((r) => checked[r.fp] !== false);
  const none = picked.length === 0;
  const evictName = typeof ask.evict === 'string' ? ask.evict : ask.evict?.name || '';
  const hintId = `my-style-ask-hint-${ask.id}`;
  const send = (api || window.room)?.myStyleAnswer?.bind(api || window.room);

  async function answer(choice) {
    if (!send) return;
    setBusy(choice);
    try {
      const r = await send(answerRequest(roomId, ask, choice, checked, edits || initEdits(ask)));
      if (r?.unsafe?.length) { setUnsafe(true); return; }
      setUnsafe(false);
      setGone(ask.id);
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r);
    } catch (e) {
      onToast?.(e?.message || t('room.info.failedChange'), null, 'error');
    } finally {
      setBusy('');
    }
  }
  const startEdit = () => { setEdits((x) => x || initEdits(ask)); setEditing(true); };
  const label = (k) => t(k === 'stageRole' ? 'flow.direction.title' : k === 'produceKind' ? 'flow.direction.produce' : k === 'deciderRole' ? 'flow.direction.decider' : 'flow.direction.done');

  return (
    <div className="flow-card my-style-ask" role="group" aria-label={t('flow.myStyle.ask')}>
      <div className="flow-card-head">
        <span className="flow-card-kind">{t('flow.myStyle.ask')}</span>
        <Chip>{t('flow.myStyle.onlyMe')}</Chip>
        <span className="grow" />
        <IconButton label={t('common.close')} busy={busy === 'later'} onClick={() => answer('later')}><Icon.Close size={14} /></IconButton>
      </div>
      <p id={hintId} className="hint">{t('flow.myStyle.askWhy')}</p>
      <ul className="my-style-rows">
        {rows.map((r) => (
          <li key={r.fp} className="my-style-row">
            {many && <input type="checkbox" checked={checked[r.fp] !== false} disabled={!!busy} aria-label={styleLine(r.item, t)} onChange={(e) => setChecked({ ...checked, [r.fp]: e.target.checked })} />}
            {editing
              ? (
                <div className="my-style-edit">
                  {FIELDS.map((k) => (
                    <label key={k} className="mini-label">{label(k)}
                      <input className="input" value={fieldValue((edits || initEdits(ask))[r.fp], k)} maxLength={40} disabled={!!busy}
                        onChange={(e) => setEdits({ ...(edits || initEdits(ask)), [r.fp]: setField((edits || initEdits(ask))[r.fp], k, e.target.value) })} />
                    </label>
                  ))}
                </div>
              )
              : <span className="selectable">{styleLine(r.item, t)}</span>}
          </li>
        ))}
      </ul>
      {unsafe && <p className="hint warn" role="alert">{t('flow.myStyle.unsafe')}</p>}
      {evictName && <p className="hint" role="status">{t('flow.myStyle.capNotice', { name: evictName })}</p>}
      <p className="hint">{t('flow.myStyle.askUse')}</p>
      <p className="hint">{t('flow.myStyle.askPrivate')}</p>
      <div className="flow-card-actions">
        <BusyButton className="btn primary sm" busy={busy === (editing ? 'editSave' : 'save')} busyText={t('flow.briefUi.sending')} disabled={!!busy || none} aria-describedby={none ? hintId : undefined}
          onClick={() => answer(editing ? 'editSave' : 'save')}>{t(editing ? 'flow.myStyle.editSave' : 'flow.myStyle.save')}</BusyButton>
        {!editing && <button type="button" className="btn sm" disabled={!!busy || none} aria-describedby={none ? hintId : undefined} onClick={startEdit}>{t('flow.myStyle.editSave')}</button>}
        <button type="button" className="btn text sm" disabled={!!busy || none} aria-describedby={none ? hintId : undefined} onClick={() => answer('never')}>{t('flow.myStyle.never')}</button>
      </div>
    </div>
  );
}
