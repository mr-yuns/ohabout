// 설정 › 봇 › 내 방식(Mac MyStyleSettings 와 같은 값·같은 동작). 내 봇이 방향 초안을 쓸 때 참고하는 나만의 일 방식을 보고 고치고 지워요.
// 값은 Mac 과 같은 저장소(app/core/myStyleStore.mjs, 나만 읽는 잠긴 값 style:mine)를 폰이 직접 읽고 고쳐요(bridge/session.js myStyle·myStyleEdit).
// 한 줄 삭제는 묻지 않고 알림 줄의 [되돌리기]로, 모두 삭제는 물어요(Mac 과 같음). 파일로 저장은 Mac 에만 있어요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useRowGuard } from '@app/lib/rowGuard.js';
import { FIELDS, fieldLabel, fieldPlace, fieldsOf, fieldsReady, styleLine, toFields } from '@app/lib/myStyleLine.js';
import { LeaveAsk } from './leaveAsk.jsx';
import { SwipeRow } from './SwipeRow.jsx';
import { Busy, ConfirmSheet, ErrorState, Header, Section, Sheet, Switch, errorText, haptic, usePull } from './parts.jsx';
import './botMemory.css';

const ERASE = [{ id: 'erase', icon: 'Trash', tone: 'danger', label: 'settings.myStyle.delete' }];

/** 고치기 보내기 → { ok, unsafe?, state? }. 글 검사에 걸린 고치기는 unsafe(시트에 알림), 그 밖의 실패는 던져요. */
export async function sendStyleEdit(room, req) {
  const r = await room.myStyleEdit(req);
  if (r?.unsafe?.length || (req.op === 'edit' && r?.ok === false)) return { ok: false, unsafe: true };
  if (r?.ok === false) throw new Error('');
  return { ok: true, state: r && Array.isArray(r.items) ? r : null };
}

export function MyStylePage({ room, toast, onBack, initial = null }) {
  const { t } = useT();
  const [state, setState] = useState(initial); // null 불러오는 중 · { error } · { items, mutedCount, learn, offline? }
  const [editing, setEditing] = useState('');
  const [draft, setDraft] = useState(null);
  const [unsafe, setUnsafe] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const live = useRef(true);
  const load = () => room.myStyle().then((r) => { if (live.current) setState(r); });
  useEffect(() => {
    live.current = true;
    if (!initial) load().catch((e) => { if (live.current) setState({ error: e }); });
    const changed = (x) => { if (live.current && x) setState((s) => ({ ...(s && !s.error ? s : {}), items: x.items || [], mutedCount: x.mutedCount || 0, learn: x.learn !== false })); };
    room.on('myStyle', changed);
    return () => { live.current = false; room.off('myStyle', changed); };
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  const pull = usePull(load);
  const items = state?.items || [];
  const guard = useRowGuard(state?.items ? items.map((x) => x.id).join(' ') : null); // 이어서 눌러 올라온 다음 줄까지 삭제하지 않게
  const fail = (e) => toast?.(errorText(e, t('room.info.failedChange')), 'bad');
  const put = async (req) => {
    const r = await sendStyleEdit(room, req);
    if (r.unsafe) { setUnsafe(true); return false; }
    setUnsafe(false);
    if (!live.current) return true;
    if (r.state) setState(r.state); else await load();
    return true;
  };
  const remove = async (x) => {
    if (!(await put({ op: 'remove', id: x.id }))) return;
    if (x.id === editing) setEditing('');
    haptic('ok');
    toast?.(t('settings.myStyle.deleted'), '', 0, { label: t('ai.memory.undo'), onClick: () => {
      sendStyleEdit(room, { op: 'restore', id: x.id }).then((r) => { if (live.current && r.state) setState(r.state); }).catch((e) => toast?.(errorText(e, t('ai.memory.undoFailed')), 'bad'));
    } });
  };
  const item = items.find((x) => x.id === editing) || null;
  const was = item ? fieldsOf(item) : null;
  const dirty = !!item && !!draft && FIELDS.some((k) => draft[k].trim() !== was[k]);
  const title = t('settings.myStyle.title');
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} />
      <div className="scroll grouped" {...pull.bind}>
        {pull.indicator}
        {!state ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('common.loading')}</span></span></div>
          : state.error ? <ErrorState error={state.error} onRetry={() => load().catch((e) => { if (live.current) setState({ error: e }); })} />
            : (
              <>
                <Section footer={t('settings.myStyle.intro')}>
                  <Switch checked={state.learn !== false} label={t('settings.myStyle.learnToggle')} onChange={(on) => { put({ op: 'learn', on }).catch(fail); }} />
                </Section>
                <Section guard={guard}>
                  {!items.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('settings.myStyle.empty')}</span></span></div> : (
                    <ul className="bot-memory-list my-style-list">
                      {items.map((x) => (
                        <SwipeRow key={x.id} id={`style-${x.id}`} className="bot-memory-li" trail={ERASE} onAct={() => { remove(x).catch(fail); }}>
                          <button type="button" className="nav-row bot-memory-row" aria-label={`${t('settings.myStyle.edit')}: ${styleLine(x, t)}`} onClick={() => { haptic('tap'); setDraft(fieldsOf(x)); setUnsafe(false); setEditing(x.id); }}>
                            <span className="nav-text"><span className="nav-title">{styleLine(x, t)}</span></span>
                          </button>
                        </SwipeRow>
                      ))}
                    </ul>
                  )}
                </Section>
                {state.mutedCount > 0 ? (
                  <Section>
                    <div className="nav-row static">
                      <span className="nav-text"><span className="nav-sub">{t('settings.myStyle.mutedCount', { n: state.mutedCount })}</span></span>
                      <Busy className="btn sm" onError={fail} onClick={() => put({ op: 'unmuteAll' })}>{t('settings.myStyle.unmute')}</Busy>
                    </div>
                  </Section>
                ) : null}
                <div className="page-actions">
                  <button type="button" className="btn wide danger" disabled={!items.length && !state.mutedCount} onClick={() => { haptic('tap'); setConfirmAll(true); }}>{t('settings.myStyle.deleteAll')}</button>
                </div>
              </>
            )}
      </div>
      <Sheet open={!!item} onClose={() => setEditing('')} title={t('settings.myStyle.edit')} dirty={dirty}>
        {item && draft ? <>
          <LeaveAsk dirty={dirty} />
          {FIELDS.map((k) => (
            <label key={k} className="field">
              <span className="field-label">{fieldLabel(k, t)}</span>
              <input value={draft[k]} maxLength={40} placeholder={fieldPlace(k, item, t)} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
            </label>
          ))}
          {unsafe ? <p className="field-hint bad" role="alert">{t('flow.myStyle.unsafe')}</p> : null}
          <div className="sheet-actions">
            <Busy className="btn text lg danger" onError={fail} onClick={() => remove(item)}>{t('settings.myStyle.delete')}</Busy>
            <Busy className="btn primary lg" disabled={!dirty || !fieldsReady(draft)} onError={fail} onClick={async () => { if (await put({ op: 'edit', id: item.id, fields: toFields(item, draft) })) { haptic('ok'); setEditing(''); } }}>{t('common.save')}</Busy>
          </div>
        </> : null}
      </Sheet>
      <ConfirmSheet open={confirmAll} onClose={() => setConfirmAll(false)} title={t('settings.myStyle.deleteAllConfirm')} confirm={t('settings.myStyle.deleteAll')} danger
        onConfirm={async () => { if (await put({ op: 'removeAll' })) setConfirmAll(false); }} onError={fail} />
    </div>
  );
}
