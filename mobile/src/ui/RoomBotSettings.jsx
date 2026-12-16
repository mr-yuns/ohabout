// 채널 설정 › 입장 인사·매크로(폰): Mac components/RoomBotSettings.jsx 와 같은 칸·같은 글(채널마다 봇 하나, server/src/roomBot.js).
// 채널 설정의 다른 작은 화면과 같은 저장 규칙: 글(봇 이름 · 입장 인사 · 나감 문구)은 머리 오른쪽 [저장], 스위치는 바로 저장.
// 고치는 사람은 채널 관리자(bot.canEdit), 그 밖의 구성원은 보기만 해요. 다른 사람이 먼저 고쳤으면(409 room_bot_stale) 다시 읽고 알려요.
// 매크로 만들기·고치기는 아래에서 올라오는 시트에서 해요(시트의 [저장]).
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useRoomBot } from '@app/lib/useRoomBot.js';
import {
  ROOM_BOT_NAME_MAX, ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX, ROOM_MACRO_NAME_MAX,
  SLOT_TOKENS, botItemOf, cleanMacroName, macroItems, macroModeLabel, macroNameProblem, macroSentence, roomBotApi, staleError,
} from '@app/lib/roomMacros.js';
import { AutoTextarea, Busy, ConfirmSheet, FormScreen, Icon, Sheet, SlideGroup, Switch, errorText, haptic, useScreenFail } from './parts.jsx';

const waysOf = (room) => ({ api: (...a) => room.api(...a), listen: (fn) => { room.on('event', fn); return () => room.off('event', fn); } });
const TEXT_KINDS = ['join', 'leave'];

/** 입장 인사·매크로 화면(채널 설정에서 밀려 들어와요. 다이렉트 메시지에는 채널 설정이 없어요) */
export default function RoomBotPage({ c, roomId, open, onClose }) {
  const { t } = useT();
  const ways = waysOf(c.room);
  const { state, error: loadError, reload, put } = useRoomBot(roomId, true, ways);
  const [note, setNote] = useState({ text: '', bad: false });
  const [draft, setDraft] = useState({}); // 고친 글(name · join · leave, 없으면 서버 값)과 아직 없는 문구를 켠 것(joinOn · leaveOn)
  const [editing, setEditing] = useState(null); // 'new' 또는 고치는 매크로
  const [removing, setRemoving] = useState(null);
  const api = roomBotApi(ways.api, roomId);
  // 요청 하나를 보내고 새 상태를 넣어요. 엇갈렸으면 다시 읽고 알림, 그 밖의 실패는 까닭. 성공하면 true.
  const run = async (fn) => {
    setNote({ text: '', bad: false });
    try {
      put(await fn());
      return true;
    } catch (e) {
      haptic('bad');
      if (staleError(e)) { await reload(); setNote({ text: t('room.bot.stale'), bad: true }); }
      else setNote({ text: errorText(e) || t('room.bot.loadFailed'), bad: true });
      return false;
    }
  };
  useScreenFail(open && !state && loadError ? t('room.bot.loadFailed') : '', () => reload()); // 못 불러옴: 앱 맨 위 안내 띠(↻)
  const bot = state?.bot || null;
  const canEdit = !!bot?.canEdit;
  const list = state ? macroItems(state) : [];
  const items = { join: state ? botItemOf(state, 'join') : null, leave: state ? botItemOf(state, 'leave') : null };
  const nameNow = bot?.name || '';
  const name = draft.name ?? nameNow;
  const textOf = (k) => draft[k] ?? (items[k]?.text || '');
  const textOn = (k) => (items[k] ? !!items[k].on : !!draft[`${k}On`]);
  const nameChanged = draft.name != null && draft.name.trim() !== nameNow;
  const textChanged = (k) => (draft[k] != null && draft[k].trim() !== (items[k]?.text || '').trim()) || (!items[k] && textOn(k));
  const edited = canEdit && (nameChanged || TEXT_KINDS.some(textChanged));
  const toggle = (k, next) => {
    if (items[k]) void run(() => api.editItem(items[k], { on: next }));
    else setDraft((d) => ({ ...d, [`${k}On`]: next }));
  };
  const save = async () => {
    if (TEXT_KINDS.some((k) => textChanged(k) && !textOf(k).trim())) throw new Error(t('room.bot.textEmpty'));
    if (nameChanged && !(await run(() => api.setBot({ name: name.trim() })))) return;
    for (const k of TEXT_KINDS.filter(textChanged)) {
      const it = items[k];
      const text = textOf(k).trim();
      if (!(await run(() => (it ? api.editItem(it, { text }) : api.addItem({ kind: k, on: true, text }))))) return;
    }
    haptic('ok');
    setDraft({});
    onClose();
  };
  return (
    <FormScreen open={open} title={t('room.bot.title')} readOnly={!canEdit} edited={edited} onSave={save} onClose={onClose}>
      <div className="rs-body rs-bot">
        {!state ? <span className="field-hint">{loadError ? t('misc.notice.notLoaded') : t('room.bot.intro')}</span> : (
          <>
            <div className="rs-switches">
              <Switch label={t('room.bot.on')} hint={canEdit ? t('room.bot.intro') : `${t('room.bot.intro')} ${t('room.bot.managersOnly')}`} checked={!!bot.on} disabled={!canEdit} onChange={(on) => void run(() => api.setBot({ on }))} />
            </div>
            <label className="rs-bot-block">
              <span className="rs-bot-label">{t('room.bot.name')}</span>
              <input value={name} maxLength={ROOM_BOT_NAME_MAX} disabled={!canEdit} placeholder={t('system.roomBot.name')} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
              <span className="field-hint">{t('room.bot.nameHint', { max: ROOM_BOT_NAME_MAX })}</span>
            </label>
            {TEXT_KINDS.map((k) => (
              <BotText key={k} kind={k} item={items[k]} on={textOn(k)} text={textOf(k)} canEdit={canEdit} onToggle={(next) => toggle(k, next)} onText={(v) => setDraft((d) => ({ ...d, [k]: v }))} />
            ))}
            <div className="rs-bot-block">
              <span className="rs-bot-label">{t('room.bot.macros')}</span>
              <span className="field-hint">{t('room.bot.macrosHint', { max: ROOM_MACROS_MAX })}</span>
              {list.length ? (
                <ul className="rs-bot-macros">
                  {list.map((it) => (
                    <li key={it.id} className={it.on ? '' : 'off'}>
                      <button type="button" className="rs-bot-macro" disabled={!canEdit} onClick={() => { haptic('tap'); setEditing(it); }} aria-label={canEdit ? `${t('room.bot.edit')} /${it.name || ''}` : undefined}>
                        <span className="rs-bot-macro-text">
                          <b>/{it.locked ? '…' : it.name}</b>
                          <small>{it.locked ? t('room.bot.locked') : it.desc}</small>
                        </span>
                        <span className="rs-bot-chip">{macroModeLabel(it.mode)}</span>
                        {!it.on ? <span className="rs-bot-chip">{t('room.bot.paused')}</span> : null}
                        {canEdit ? <Icon.Right size={16} /> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <span className="rs-bot-empty">{t('room.bot.macroNone')}</span>}
              {canEdit ? <button type="button" className="btn sm rs-bot-add" disabled={list.length >= ROOM_MACROS_MAX} onClick={() => { haptic('tap'); setEditing('new'); }}><Icon.Plus size={16} />{t('room.bot.addMacro')}</button> : null}
            </div>
          </>
        )}
        {note.text ? <span className={`field-hint${note.bad ? ' warn' : ''}`} role={note.bad ? 'alert' : 'status'}>{note.text}</span> : null}
      </div>
      <MacroSheet open={!!editing} item={editing === 'new' ? null : editing} items={list} onClose={() => setEditing(null)}
        onRemove={(it) => { setEditing(null); setRemoving(it); }}
        onSave={async (v) => { const it = editing === 'new' ? null : editing; if (await run(() => (it ? api.editItem(it, v) : api.addItem({ kind: 'macro', ...v })))) setEditing(null); }} />
      <ConfirmSheet open={!!removing} onClose={() => setRemoving(null)} title={t('room.bot.deleteAsk', { name: removing?.name || '…' })} note={t('room.bot.deleteNote')} confirm={t('common.delete')}
        onConfirm={async () => { const it = removing; setRemoving(null); await run(() => api.removeItem(it)); }} />
    </FormScreen>
  );
}

// 입장 인사·나감 문구: 켜기 스위치(항목이 있으면 바로 저장) + 문구 + 자리표시자 안내. 문구는 머리 [저장](없으면 저장할 때 만들어요).
function BotText({ kind, item, on, text, canEdit, onToggle, onText }) {
  const { t } = useT();
  const label = t(kind === 'join' ? 'room.bot.join' : 'room.bot.leave');
  return (
    <div className="rs-bot-block">
      <div className="rs-switches"><Switch label={label} checked={on} disabled={!canEdit} onChange={onToggle} /></div>
      {on || item ? (
        <>
          <AutoTextarea value={text} maxLength={ROOM_BOT_TEXT_MAX} disabled={!canEdit} aria-label={label}
            placeholder={t(kind === 'join' ? 'room.bot.joinPh' : 'room.bot.leavePh', SLOT_TOKENS)} onChange={(e) => onText(e.target.value)} />
          <span className="field-hint">{item?.locked ? t('room.bot.locked') : t('room.bot.slotsHint', SLOT_TOKENS)}</span>
        </>
      ) : null}
    </div>
  );
}

// 매크로 하나 만들기·고치기 시트: 이름(/ 뒤) · 설명 한 줄 · 동작 [보낼 문구 | 에이전트에게 맡기기] · 본문 · 미리보기 문장 · 켜기 · [삭제]
function MacroSheet({ open, item, items, onClose, onSave, onRemove }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [mode, setMode] = useState('text');
  const [text, setText] = useState('');
  const [on, setOn] = useState(true);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    setName(item?.locked ? '' : item?.name || '');
    setDesc(item?.locked ? '' : item?.desc || '');
    setMode(item?.mode || 'text');
    setText(item?.locked ? '' : item?.text || '');
    setOn(item ? !!item.on : true);
    setProblem('');
  }, [open, item]);
  const save = async () => {
    const why = macroNameProblem(name, items, item?.id ?? null) || (!text.trim() ? t('room.bot.textEmpty') : '');
    if (why) { haptic('bad'); setProblem(why); return; }
    setProblem('');
    const v = { name: cleanMacroName(name), desc: desc.replace(/\s+/g, ' ').trim(), text: text.trim(), mode, on };
    // 고칠 때는 바꾼 칸만 보내요(열 수 없던 항목은 문구 칸을 모두 새로). 바꾼 것이 없으면 그냥 닫아요.
    const patch = item ? Object.fromEntries(Object.entries(v).filter(([k, x]) => (k === 'mode' || k === 'on' ? x !== item[k] : item.locked || x !== (item[k] || '')))) : v;
    if (item && !Object.keys(patch).length) { onClose(); return; }
    await onSave(patch);
  };
  const modes = [{ value: 'text', label: t('room.bot.modeText') }, { value: 'agent', label: t('room.bot.modeAgent') }];
  return (
    <Sheet open={open} onClose={onClose} title={t(item ? 'room.bot.editMacro' : 'room.bot.newMacro')}>
      <div className="rs-bot-sheet">
        <label className="field">
          <span className="field-label">{t('room.bot.macroName')}</span>
          <span className="rs-bot-slash"><span aria-hidden="true">/</span>
            <input value={name} maxLength={ROOM_MACRO_NAME_MAX + 1} autoCapitalize="off" autoCorrect="off" placeholder={t('room.bot.macroNamePh')} onChange={(e) => setName(e.target.value.replace(/\s/g, ''))} />
          </span>
        </label>
        <label className="field">
          <span className="field-label">{t('room.bot.macroDesc')} <small>{t('ui.optional')}</small></span>
          <input value={desc} maxLength={ROOM_MACRO_DESC_MAX} placeholder={t('room.bot.macroDescPh')} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <div className="field">
          <span className="field-label" id="rs-bot-mode">{t('room.bot.mode')}</span>
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-labelledby="rs-bot-mode">
            {modes.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={mode === o.value} className={mode === o.value ? 'on' : ''}
                onClick={() => { if (mode !== o.value) { haptic('select'); setMode(o.value); } }}><span>{o.label}</span></button>
            ))}
          </SlideGroup>
        </div>
        <label className="field">
          <span className="field-label">{t(mode === 'agent' ? 'room.bot.bodyAgent' : 'room.bot.bodyText')}</span>
          <AutoTextarea value={text} maxLength={ROOM_BOT_TEXT_MAX} placeholder={t(mode === 'agent' ? 'room.bot.bodyAgentPh' : 'room.bot.bodyTextPh')} onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="rs-bot-sentence"><Icon.Info size={16} /><span>{macroSentence({ name, mode })}</span></p>
        {item ? <div className="rs-switches"><Switch label={t('room.bot.macroOn')} checked={on} onChange={setOn} /></div> : null}
        {problem ? <span className="field-hint warn" role="alert">{problem}</span> : null}
      </div>
      <div className="sheet-actions">
        {item ? <button type="button" className="btn text lg danger" onClick={() => { haptic('tap'); onRemove(item); }}>{t('common.delete')}</button>
          : <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>}
        <Busy className="btn lg primary" onClick={save}>{t('common.save')}</Busy>
      </div>
    </Sheet>
  );
}
