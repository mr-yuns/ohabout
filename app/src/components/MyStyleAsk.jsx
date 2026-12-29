// "다음에도 이렇게 할까요?" 카드(채널 흐름 패널, 방향 카드 바로 아래). 나에게만 떠요(flow.myStyle.ask).
// 보내는 길: window.room.myStyleAnswer({roomId, askId, choice:'save'|'editSave'|'never'|'later', rows:[{fp, fields?}]}) -> {ok, unsafe?:[fp]}
// 저장은 내가 단추를 눌렀을 때만 해요. 닫기(X)는 아무것도 저장하지 않고 다음 합의 때 다시 물어요.
import React, { useEffect, useState } from 'react';
import { BusyButton, Chip, Confirm, Icon, IconButton, Modal, ModalCancel } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { objectJosa } from '../lib/flow.js';
import { dropStyleDraft, keepStyleDraft, styleDraft } from '../lib/styleDrafts.js';

/** 항목 한 줄의 글(카드와 설정 화면이 같이 써요). 항목 글은 쓴 사람의 언어 그대로예요. */
export function styleLine(item, t) {
  const stage = item?.when?.stageRole || t(`flow.myStyle.pos.${item?.when?.position || 'any'}`);
  const line = { stage, produce: item?.produceKind || '', role: item?.deciderRole || '' };
  return item?.doneKind ? t('flow.myStyle.row', { ...line, done: item.doneKind }) : t('flow.myStyle.rowOpen', line);
}

/** 카드의 두 줄: 어느 단계에서 무엇을 만드는지 · 누가 정하고 언제 끝나는지 */
function styleParts(item, t) {
  const stage = item?.when?.stageRole || t(`flow.myStyle.pos.${item?.when?.position || 'any'}`);
  const join = (...parts) => parts.filter(Boolean).join(' · ');
  return [join(t('flow.myStyle.stageOf', { stage }), item?.produceKind), join(item?.deciderRole && t('flow.myStyle.by', { role: item.deciderRole }), item?.doneKind && t('flow.myStyle.until', { done: item.doneKind }))];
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

export const FIELDS = ['stageRole', 'produceKind', 'deciderRole', 'doneKind'];
const FIELD_KEYS = { stageRole: 'flow.myStyle.stageField', produceKind: 'flow.direction.produce', deciderRole: 'flow.direction.decider', doneKind: 'flow.direction.done' };
/** 고치는 칸의 이름(카드와 설정 화면이 같이 써요). */
export const fieldLabel = (k, t) => t(FIELD_KEYS[k]);
/** 비어 있는 단계 칸에 보일 자리("첫 단계"): 단계 이름 없이 자리로 정한 것이에요. 나머지 칸은 없음. */
export const fieldPlace = (k, item, t) => (k === 'stageRole' ? t(`flow.myStyle.posField.${item?.when?.position || 'any'}`) : undefined);

/** 답 보내기: {ok, unsafe?} 로 돌려줘요. 보낼 길이 없거나 {ok:false} 이거나 던지면 ok:false(카드를 그대로 두고 알려요). */
export async function sendAnswer(send, req) {
  if (!send) return { ok: false, missing: true };
  try {
    const r = await send(req);
    if (r?.unsafe?.length) return { ok: false, unsafe: true, r };
    if (r?.ok === false) return { ok: false, r };
    return { ok: true, r };
  } catch (e) {
    return { ok: false, error: e };
  }
}
const initEdits = (ask) => Object.fromEntries(ask.rows.map((r) => [r.fp, { when: { stageRole: r.item?.when?.stageRole || '', position: r.item?.when?.position || 'any' }, produceKind: r.item?.produceKind || '', deciderRole: r.item?.deciderRole || '', doneKind: r.item?.doneKind || '' }]));
const fieldValue = (e, k) => (k === 'stageRole' ? e?.when?.stageRole : e?.[k]) || '';
const setField = (e, k, v) => (k === 'stageRole' ? { ...e, when: { ...e?.when, stageRole: v } } : { ...e, [k]: v });

/** props: roomId, flow(flow.myStyle.ask 를 담은 흐름 상태), api(기본 window.room), onToast, onFlowState */
export default function MyStyleAsk({ roomId, flow, api, onToast, onFlowState, initial = {} }) {
  const { t } = useT();
  const ask = flow?.myStyle?.ask || null;
  const [busy, setBusy] = useState('');
  const [gone, setGone] = useState('');
  const draftKey = ask ? `${roomId}:${ask.id}` : '';
  const [kept] = useState(() => styleDraft(draftKey) || initial);
  const [checked, setChecked] = useState(kept.checked || {});
  const [editing, setEditing] = useState(!!kept.editing);
  const [edits, setEdits] = useState(kept.edits || null);
  const [before, setBefore] = useState(kept.before || null); // 창을 열기 전의 체크: [취소]하면 되돌려요
  useEffect(() => {
    if (!draftKey || gone === ask.id) return;
    if (editing || Object.keys(checked).length) keepStyleDraft(draftKey, { checked, editing, edits, before });
    else dropStyleDraft(draftKey); // [취소]한 창과 버린 글이 다녀온 뒤 되살아나지 않게
  }, [draftKey, gone, checked, editing, edits, before]); // eslint-disable-line react-hooks/exhaustive-deps
  const [unsafe, setUnsafe] = useState(false);
  const [from, setFrom] = useState(0); // 연필을 누른 줄: 창이 열리면 그 줄의 첫 칸에서 시작해요
  const [evicting, setEvicting] = useState(''); // 저장 칸이 꽉 차 가장 오래된 것이 삭제될 때: 한 번 묻는 중인 단추
  if (!ask || ask.id === gone) return null;
  const rows = ask.rows || [];
  const many = rows.length > 1;
  const picked = rows.filter((r) => checked[r.fp] !== false);
  const none = picked.length === 0;
  const evictName = typeof ask.evict === 'string' ? ask.evict : ask.evict?.name || '';
  const send = (api || window.room)?.myStyleAnswer?.bind(api || window.room);

  async function answer(choice) {
    setBusy(choice);
    const res = await sendAnswer(send, answerRequest(roomId, ask, choice, checked, edits || initEdits(ask)));
    setBusy('');
    if (res.unsafe) { setUnsafe(true); return; }
    if (!res.ok) { onToast?.(res.error?.message || t('room.info.failedChange'), null, 'error'); return; }
    setUnsafe(false);
    setGone(ask.id);
    dropStyleDraft(draftKey);
    if (choice === 'save' || choice === 'editSave') onToast?.(t('flow.myStyle.saved'));
    if (res.r && typeof res.r === 'object' && 'incoming' in res.r) onFlowState?.(res.r);
  }
  // 빼 둔 줄의 연필을 누르면 그 줄을 다시 넣어요(잠긴 칸이 열리지 않게)
  const startEdit = (i) => { const { fp } = rows[i]; setBefore(checked); if (checked[fp] === false) setChecked({ ...checked, [fp]: true }); setEdits((x) => x || initEdits(ask)); setFrom(i); setEditing(true); };
  const stopEdit = () => { setEditing(false); setEdits(null); setUnsafe(false); if (before) setChecked(before); setBefore(null); };
  const save = (choice) => { if (evictName) setEvicting(choice); else return answer(choice); return undefined; };
  const check = (r) => many && <input type="checkbox" checked={checked[r.fp] !== false} disabled={!!busy} aria-label={styleLine(r.item, t)} onChange={(e) => setChecked({ ...checked, [r.fp]: e.target.checked })} />;
  const warn = unsafe && <p className="hint warn" role="alert">{t('flow.myStyle.unsafe')}</p>;

  return (
    <div className="flow-card my-style-ask" role="group" aria-label={t('flow.myStyle.ask')}>
      <div className="flow-card-head">
        <span className="my-style-title"><span className="flow-card-kind">{t('flow.myStyle.ask')}</span><Chip>{t('flow.myStyle.onlyMe')}</Chip></span>
        <IconButton label={t('common.close')} busy={busy === 'later'} onClick={() => answer('later')}><Icon.Close size={14} /></IconButton>
      </div>
      <ul className="my-style-rows">
        {rows.map((r, i) => {
          const [head, rest] = styleParts(r.item, t);
          return (
            <li key={r.fp} className="my-style-row">
              {check(r)}
              <span className="my-style-text selectable"><b>{head}</b>{rest && <span>{rest}</span>}</span>
              <IconButton label={t('flow.myStyle.editRow', { name: head })} title={t('flow.myStyle.edit')} disabled={!!busy} onClick={() => startEdit(i)}><Icon.Edit size={14} /></IconButton>
            </li>
          );
        })}
      </ul>
      {!editing && warn}
      <p className="hint">{t('flow.myStyle.askUse')}</p>
      <div className="flow-card-actions">
        <button type="button" className="btn text sm" disabled={!!busy || none} onClick={() => answer('never')}>{t('flow.myStyle.never')}</button>
        <BusyButton className="btn primary sm" busy={busy === 'save'} busyText={t('flow.briefUi.sending')} disabled={!!busy || none} onClick={() => save('save')}>{t('flow.myStyle.save')}</BusyButton>
      </div>
      {editing && (
        <Modal title={t('flow.myStyle.editTitle')} size="my-style" onClose={busy ? undefined : stopEdit} containFocus
          foot={<>
            <ModalCancel disabled={!!busy} />
            <BusyButton className="btn primary" busy={busy === 'editSave'} busyText={t('flow.briefUi.sending')} disabled={!!busy || none} onClick={() => save('editSave')}>{t('flow.myStyle.editSave')}</BusyButton>
          </>}>
          {rows.map((r, i) => (
            <fieldset key={r.fp} className="my-style-form">
              <legend>{check(r)}{t('flow.myStyle.stageOf', { stage: r.item?.when?.stageRole || t(`flow.myStyle.pos.${r.item?.when?.position || 'any'}`) })}</legend>
              {FIELDS.map((k, n) => (
                <label key={k} className="field-label">{fieldLabel(k, t)}
                  <input className="input" data-autofocus={(i === from && n === 0) || undefined} value={fieldValue((edits || initEdits(ask))[r.fp], k)} maxLength={40} placeholder={fieldPlace(k, r.item, t)} disabled={!!busy || checked[r.fp] === false}
                    onChange={(e) => setEdits({ ...(edits || initEdits(ask)), [r.fp]: setField((edits || initEdits(ask))[r.fp], k, e.target.value) })} />
                </label>
              ))}
            </fieldset>
          ))}
          {warn}
        </Modal>
      )}
      {evicting && <Confirm title={t('flow.myStyle.evictAsk', { name: evictName, eul: objectJosa(evictName) })} confirmLabel={t('flow.myStyle.evictGo')} danger onClose={() => setEvicting('')} onConfirm={async () => { const choice = evicting; setEvicting(''); await answer(choice); }} />}
    </div>
  );
}
