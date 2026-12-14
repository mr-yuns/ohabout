// 채널 설정 › 채널 봇(폰): Mac components/RoomBotSettings.jsx 와 같은 칸·같은 글(채널마다 봇 하나, server/src/roomBot.js).
// 켜기 · 이름 · 입장 인사 · 나감 문구 · 매크로(/이름). 칸마다 바로 저장해요(화면 아래 [저장]은 채널 설정 칸만).
// 고치는 사람은 채널 관리자(bot.canEdit), 그 밖의 구성원은 보기만 해요. 다른 사람이 먼저 고쳤으면(409 room_bot_stale) 다시 읽고 알려요.
// 매크로 만들기·고치기는 아래에서 올라오는 시트에서 해요.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useRoomBot } from '@app/lib/useRoomBot.js';
import {
  ROOM_BOT_NAME_MAX, ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX, ROOM_MACRO_NAME_MAX,
  SLOT_TOKENS, botItemOf, cleanMacroName, macroItems, macroModeLabel, macroNameProblem, macroSentence, roomBotApi, staleError,
} from '@app/lib/roomMacros.js';
import { AutoTextarea, Busy, ConfirmSheet, Icon, Sheet, Switch, errorText, haptic } from './parts.jsx';

const waysOf = (room) => ({ api: (...a) => room.api(...a), listen: (fn) => { room.on('event', fn); return () => room.off('event', fn); } });

/** 채널 설정 화면 안의 채널 봇 묶음(다이렉트 메시지에는 그리지 않아요, 부르는 쪽이 거름) */
export default function RoomBotSection({ c, roomId }) {
  const { t } = useT();
  const ways = waysOf(c.room);
  const { state, error: loadError, reload, put } = useRoomBot(roomId, true, ways);
  const [note, setNote] = useState({ text: '', bad: false });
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
  if (!state) {
    return (
      <section className="field rs-bot" aria-label={t('room.bot.title')}>
        <h2 className="field-label">{t('room.bot.title')}</h2>
        <span className={`field-hint${loadError ? ' warn' : ''}`}>{loadError ? t('room.bot.loadFailed') : t('room.bot.intro')}</span>
        {loadError ? <button type="button" className="btn sm rs-bot-retry" onClick={() => void reload()}>{t('common.retry')}</button> : null}
      </section>
    );
  }
  const { bot } = state;
  const canEdit = !!bot.canEdit;
  const list = macroItems(state);
  return (
    <section className="field rs-bot" aria-label={t('room.bot.title')}>
      <h2 className="field-label">{t('room.bot.title')} <small className="rs-auto">{t('mobile.roomSettings.autoSaved')}</small></h2>
      <div className="rs-switches">
        <Switch label={t('room.bot.on')} hint={canEdit ? t('room.bot.intro') : `${t('room.bot.intro')} ${t('room.bot.managersOnly')}`} checked={!!bot.on} disabled={!canEdit} onChange={(on) => void run(() => api.setBot({ on }))} />
      </div>
      <BotName key={`name:${bot.rev}`} value={bot.name || ''} canEdit={canEdit} onSave={(name) => run(() => api.setBot({ name }))} />
      <BotText kind="join" item={botItemOf(state, 'join')} canEdit={canEdit} api={api} run={run} />
      <BotText kind="leave" item={botItemOf(state, 'leave')} canEdit={canEdit} api={api} run={run} />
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
      {note.text ? <span className={`field-hint${note.bad ? ' warn' : ''}`} role={note.bad ? 'alert' : 'status'}>{note.text}</span> : null}
      <MacroSheet open={!!editing} item={editing === 'new' ? null : editing} items={list} onClose={() => setEditing(null)}
        onRemove={(it) => { setEditing(null); setRemoving(it); }}
        onSave={async (v) => { const it = editing === 'new' ? null : editing; if (await run(() => (it ? api.editItem(it, v) : api.addItem({ kind: 'macro', ...v })))) setEditing(null); }} />
      <ConfirmSheet open={!!removing} onClose={() => setRemoving(null)} title={t('room.bot.deleteAsk', { name: removing?.name || '…' })} note={t('room.bot.deleteNote')} confirm={t('common.delete')}
        onConfirm={async () => { const it = removing; setRemoving(null); await run(() => api.removeItem(it)); }} />
    </section>
  );
}

// 봇 이름(한 줄, 30자까지, 비우면 '채널 봇'): 고치면 아래에 [저장]
function BotName({ value, canEdit, onSave }) {
  const { t } = useT();
  const [name, setName] = useState(value);
  const changed = name.trim() !== value;
  return (
    <label className="rs-bot-block">
      <span className="rs-bot-label">{t('room.bot.name')}</span>
      <input value={name} maxLength={ROOM_BOT_NAME_MAX} disabled={!canEdit} placeholder={t('system.roomBot.name')} onChange={(e) => setName(e.target.value)} />
      <span className="rs-bot-foot">
        <span className="field-hint">{t('room.bot.nameHint', { max: ROOM_BOT_NAME_MAX })}</span>
        {canEdit && changed ? <Busy className="btn sm primary" onClick={() => onSave(name.trim())}>{t('common.save')}</Busy> : null}
      </span>
    </label>
  );
}

// 입장 인사·나감 문구: 켜기 스위치 + 문구 + 자리표시자 안내. 항목이 있으면 켜기는 바로 저장, 문구는 [저장](없으면 저장할 때 만들어요).
function BotText({ kind, item, canEdit, api, run }) {
  const { t } = useT();
  const base = item?.text || '';
  const [text, setText] = useState(base);
  const [on, setOn] = useState(item ? !!item.on : false);
  const [problem, setProblem] = useState('');
  useEffect(() => { setText(base); setProblem(''); }, [item?.id, item?.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setOn(item ? !!item.on : false); }, [item?.id, item?.on]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = t(kind === 'join' ? 'room.bot.join' : 'room.bot.leave');
  const changed = text.trim() !== base.trim() || (!item && on);
  const toggle = (next) => {
    setOn(next);
    if (item) void run(() => api.editItem(item, { on: next }));
  };
  const save = async () => {
    const value = text.trim();
    if (!value) { haptic('bad'); setProblem(t('room.bot.textEmpty')); return; }
    setProblem('');
    await run(() => (item ? api.editItem(item, { text: value }) : api.addItem({ kind, on: true, text: value })));
  };
  return (
    <div className="rs-bot-block">
      <div className="rs-switches"><Switch label={label} checked={on} disabled={!canEdit} onChange={toggle} /></div>
      {on || item ? (
        <>
          <AutoTextarea value={text} maxLength={ROOM_BOT_TEXT_MAX} disabled={!canEdit} aria-label={label}
            placeholder={t(kind === 'join' ? 'room.bot.joinPh' : 'room.bot.leavePh', SLOT_TOKENS)} onChange={(e) => setText(e.target.value)} />
          <span className="rs-bot-foot">
            <span className="field-hint">{item?.locked ? t('room.bot.locked') : t('room.bot.slotsHint', SLOT_TOKENS)}</span>
            {canEdit && changed ? <Busy className="btn sm primary" onClick={save}>{t('common.save')}</Busy> : null}
          </span>
          {problem ? <span className="field-hint warn" role="alert">{problem}</span> : null}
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
          <div className="seg seg-n" role="radiogroup" aria-labelledby="rs-bot-mode">
            {modes.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={mode === o.value} className={mode === o.value ? 'on' : ''}
                onClick={() => { if (mode !== o.value) { haptic('select'); setMode(o.value); } }}><span>{o.label}</span></button>
            ))}
          </div>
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
