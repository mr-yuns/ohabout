// 설정 › 봇 › 내 방식. 내 봇이 방향 초안을 쓸 때 참고하는 나만의 일 방식을 보고 고치고 지워요. 나만 보여요.
// 보내는 길: window.room.myStyle() -> {items, mutedCount, learn, offline?}, myStyleEdit({op:'edit'|'remove'|'restore'|'removeAll'|'unmuteAll'|'learn', id?, fields?, on?}),
// onMyStyle(fn)(다른 기기에서 바뀌면 다시 그려요). 파일로 저장은 window.room.saveText.
import React, { useEffect, useState } from 'react';
import { useRowGuard } from '../lib/rowGuard.js';
import { BusyButton, Confirm, FailRow, Icon, IconButton, LoadingText, Toggle, useEscDiscard } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { revealFold } from '../lib/revealFold.js';
import { styleLine, fieldLabel, fieldPlace } from './MyStyleAsk.jsx';

/** 파일로 저장할 글: 화면에 보이는 줄만(번호·세는 값 없이). */
export function styleMarkdown(items, t) {
  return `# ${t('settings.myStyle.exportTitle')}\n\n${(items || []).map((x) => `- ${styleLine(x, t)}`).join('\n')}\n`;
}

const FIELDS = ['stageRole', 'produceKind', 'deciderRole', 'doneKind'];
const fieldsOf = (x) => ({ stageRole: x.when?.stageRole || '', produceKind: x.produceKind || '', deciderRole: x.deciderRole || '', doneKind: x.doneKind || '' });
const toFields = (x, f) => ({ when: { stageRole: f.stageRole.trim(), position: x.when?.position || 'any' }, produceKind: f.produceKind.trim(), deciderRole: f.deciderRole.trim(), doneKind: f.doneKind.trim() });

/** 고치기 보내기: {ok, unsafe?, state?, error?}. 글 검사에 걸린 고치기는 unsafe, 그 밖의 {ok:false}·던짐·보낼 길 없음은 알려야 하는 실패예요. */
export async function applyEdit(room, req) {
  if (!room?.myStyleEdit) return { ok: false, missing: true };
  try {
    const r = await room.myStyleEdit(req);
    if (r?.unsafe?.length || (req.op === 'edit' && r?.ok === false)) return { ok: false, unsafe: true };
    if (r?.ok === false) return { ok: false };
    return { ok: true, state: r && Array.isArray(r.items) ? r : null };
  } catch (e) {
    return { ok: false, error: e };
  }
}

/** props: onToast, api(기본 window.room), initial(시험용 첫 상태: {state, confirmAll, editing, draft}) */
export default function MyStyleSettings({ onToast, onDirty, api, initial = {} }) {
  const { t } = useT();
  const room = api || window.room;
  const [state, setState] = useState(initial.state || null); // null 불러오는 중 · {items, mutedCount, learn, offline?} · {error}
  const [editing, setEditing] = useState(initial.editing || '');
  const [draft, setDraft] = useState(initial.draft || null);
  const [busy, setBusy] = useState('');
  const [confirmAll, setConfirmAll] = useState(!!initial.confirmAll);
  const [unsafe, setUnsafe] = useState(false);
  const load = () => Promise.resolve(room?.myStyle?.()).then((r) => setState(r || { items: [], mutedCount: 0, learn: true })).catch((e) => setState({ error: e || true }));
  useEffect(() => {
    let live = true;
    Promise.resolve(room?.myStyle?.()).then((r) => live && setState(r || { items: [], mutedCount: 0, learn: true })).catch((e) => live && setState({ error: e || true }));
    const off = room?.onMyStyle?.((x) => { if (live && x) setState((s) => ({ ...(s && !s.error ? s : {}), items: x.items || [], mutedCount: x.mutedCount || 0, learn: x.learn !== false })); });
    return () => { live = false; off?.(); };
  }, []);
  const items = state?.items || [];
  // 고치던 칸이 있으면 설정이 나가기 전에 묻고, 다른 줄의 [수정]이 그 글을 덮지 않아요(PA7-09)
  const was = editing ? items.find((x) => x.id === editing) : null;
  const dirty = !!was && !!draft && FIELDS.some((k) => (draft[k] || '').trim() !== fieldsOf(was)[k]);
  useEffect(() => { onDirty?.(dirty); }, [dirty]);
  useEffect(() => () => onDirty?.(false), []);
  const guard = useRowGuard(items.map((x) => x.id).join(' ')); // 이어서 눌러 올라온 다음 줄까지 삭제하지 않게
  const editingItem = items.find((x) => x.id === editing);
  const [onEditKey, discardAsk] = useEscDiscard(!!editingItem && !!draft && FIELDS.some((k) => draft[k].trim() !== fieldsOf(editingItem)[k].trim()), () => { setEditing(''); setUnsafe(false); });
  if (!state) return <p className="hint" role="status"><LoadingText text={t('settings.myStyle.title')} /></p>;
  // 읽지 못해도 무엇인지 알게 제목은 그대로 두고 그 아래에 알려요(접힌 안에 숨지 않게 접지 않음, MR-11)
  if (state.error) return <><h3>{t('settings.myStyle.title')}</h3><div className="set-rows"><FailRow className="set-row" error={state.error} onRetry={load} /></div></>;

  const edit = async (key, req) => {
    setBusy(key);
    const res = await applyEdit(room, req);
    setBusy('');
    if (res.unsafe) { setUnsafe(true); return false; }
    if (!res.ok) { onToast?.(res.error?.message || t('room.info.failedChange'), null, 'error'); return false; }
    setUnsafe(false);
    if (res.state) setState(res.state); else await load();
    return true;
  };
  // 한 줄 삭제는 묻지 않고 바로 하고, 봇 기억처럼 알림에서 되돌려요(MA7-05).
  const remove = async (x) => {
    if (!(await edit(`remove:${x.id}`, { op: 'remove', id: x.id }))) return;
    onToast?.(t('settings.myStyle.deleted'), null, 'info', { label: t('ai.memory.undo'), run: async () => {
      const res = await applyEdit(room, { op: 'restore', id: x.id });
      if (!res.ok) onToast?.(res.error?.message || t('ai.memory.undoFailed'), null, 'error');
      else if (res.state) setState(res.state); else await load();
    } });
  };
  const exportFile = async () => {
    setBusy('export');
    try { await room.saveText(`${t('settings.myStyle.exportTitle')}.md`, styleMarkdown(items, t)); } catch (e) { onToast?.(e?.message || t('room.info.failedChange'), null, 'error'); } finally { setBusy(''); }
  };
  const learnId = 'my-style-learn-label';

  return (
    // 길어서 기본으로 접혀 있고 제목 줄을 누르면 펼쳐요(2026-12 글라스 개편 소유자 승인 제안). 펼친 안은 다른 설정 묶음과 같은 카드 하나(점검 M-02).
    <details className="my-style-settings set-fold" onToggle={revealFold}>
      <summary><h3>{t('settings.myStyle.title')}</h3>{items.length > 0 && <span className="set-fold-sum">{t('settings.myStyle.foldN', { n: items.length })}</span>}<Icon.Right size={14} /></summary>
      {/* 설명은 봇 기억처럼 제목 아래·카드 밖에, '내 계정에만 저장돼요'는 배우기 줄의 설명으로(round 5: 카드 안에 글이 떠 있었음) */}
      <p className="set-row-desc bot-usage-sub my-style-intro">{t('settings.myStyle.intro')}</p>
      <div className="set-card my-style-card">
      <div className="set-row">
        <div className="set-title-wrap grow"><div className="set-title"><b id={learnId}>{t('settings.myStyle.learnToggle')}</b></div></div>
        <Toggle checked={state.learn !== false} label={t('settings.myStyle.learnToggle')} describedBy={learnId} disabled={busy === 'learn'} onChange={(on) => edit('learn', { op: 'learn', on })} />
      </div>
      {!items.length && <p id="my-style-empty" className="hint">{t('settings.myStyle.empty')}</p>}
      {items.length > 0 && (
        <ul className="bot-memory-list my-style-list" {...guard}>
          {items.map((x) => (
            <li key={x.id} className="bot-memory-line">
              {editing === x.id ? (
                <form className="my-style-edit" onKeyDown={onEditKey} onSubmit={async (e) => { e.preventDefault(); if (await edit(`edit:${x.id}`, { op: 'edit', id: x.id, fields: toFields(x, draft) })) setEditing(''); }}>
                  {FIELDS.map((k) => (
                    <label key={k} className="mini-label">{fieldLabel(k, t)}
                      <input className="input" value={draft[k]} maxLength={40} placeholder={fieldPlace(k, x, t)} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
                    </label>
                  ))}
                  {unsafe && <p className="hint warn" role="alert">{t('flow.myStyle.unsafe')}</p>}
                  <div className="my-style-edit-acts">
                    <button type="button" className="btn sm text" onClick={() => { setEditing(''); setUnsafe(false); }}>{t('common.cancel')}</button>
                    <BusyButton type="submit" className="btn sm primary" busy={busy === `edit:${x.id}`} busyText={t('ai.memory.saving')} disabled={!draft.produceKind.trim() || !draft.deciderRole.trim()}>{t('common.save')}</BusyButton>
                  </div>
                </form>
              ) : (
                <>
                  <span className="grow selectable">{styleLine(x, t)}</span>
                  <IconButton label={dirty ? t('ai.memory.finishFirst') : t('settings.myStyle.edit')} disabled={dirty} onClick={() => { setDraft(fieldsOf(x)); setEditing(x.id); setUnsafe(false); }}><Icon.Edit size={14} /></IconButton>
                  <IconButton label={t('settings.myStyle.delete')} busy={busy === `remove:${x.id}`} onClick={() => remove(x)}><Icon.Trash size={14} /></IconButton>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {state.mutedCount > 0 && (
        <div className="set-row">
          <span className="grow hint">{t('settings.myStyle.mutedCount', { n: state.mutedCount })}</span>
          <BusyButton className="btn sm" busy={busy === 'unmute'} onClick={() => edit('unmute', { op: 'unmuteAll' })}>{t('settings.myStyle.unmute')}</BusyButton>
        </div>
      )}
      <div className="flow-card-actions my-style-actions">
        <BusyButton className="btn sm" busy={busy === 'export'} disabled={!items.length} aria-describedby={!items.length ? 'my-style-empty' : undefined} onClick={exportFile}>{t('settings.myStyle.export')}</BusyButton>
        <button type="button" className="btn sm danger" disabled={!items.length && !state.mutedCount} aria-describedby={!items.length && !state.mutedCount ? 'my-style-empty' : undefined} onClick={() => setConfirmAll(true)}>{t('settings.myStyle.deleteAll')}</button>
      </div>
      {discardAsk}
      {confirmAll && <Confirm title={t('settings.myStyle.deleteAllConfirm')} confirmLabel={t('settings.myStyle.deleteAll')} danger onClose={() => setConfirmAll(false)} onConfirm={async () => { if (await edit('removeAll', { op: 'removeAll' })) setConfirmAll(false); }} />}
      </div>
    </details>
  );
}
