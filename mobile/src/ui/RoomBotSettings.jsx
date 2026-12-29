// 채널 설정 › 채널 도우미(폰): Mac components/RoomBotSettings.jsx 와 같은 칸·같은 글(채널마다 봇 하나, server/src/roomBot.js).
// 채널 설정의 다른 작은 화면과 같은 저장 규칙: 글(봇 이름 · 입장 인사 · 나감 문구)은 머리 오른쪽 [저장], 스위치는 바로 저장.
// 고치는 사람은 채널 관리자(bot.canEdit), 그 밖의 구성원은 보기만 해요. 고치기 시작한 때의 값(from)과 견줘, 같은 칸을 다른 사람이 먼저 고쳤을 때만 다시 읽고 알려요(@app/lib/roomBotForm.js).
// 매크로 만들기·고치기는 아래에서 올라오는 시트에서 해요(시트의 [저장]).
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { TEXT_KINDS, putToken, useRoomBotForm } from '@app/lib/roomBotForm.js';
import { useRoomBot } from '@app/lib/useRoomBot.js';
import {
  ROOM_BOT_NAME_MAX, ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX, ROOM_MACRO_NAME_MAX,
  SLOT_TOKENS, cleanMacroName, macroItems, macroModeLabel, macroNameProblem, macroPatch, macroRebase, macroSentence,
} from '@app/lib/roomMacros.js';
import { AutoTextarea, Busy, ConfirmSheet, FormScreen, Icon, LoadFail, Sheet, SlideGroup, Switch, errorText, haptic } from './parts.jsx';

const waysOf = (room) => ({ api: (...a) => room.api(...a), listen: (fn) => { room.on('event', fn); return () => room.off('event', fn); } });

/** 채널 도우미 화면(채널 설정에서 밀려 들어와요. 다이렉트 메시지에는 채널 설정이 없어요) */
export default function RoomBotPage({ c, roomId, open, onClose }) {
  const { t } = useT();
  const ways = waysOf(c.room);
  const { state, error: loadError, reload, put } = useRoomBot(roomId, true, ways);
  const form = useRoomBotForm({ roomId, state, reload, put, call: ways.api, errorText, onFail: () => haptic('bad') });
  const { api, bot, canEdit, edited, note, run } = form;
  const [editing, setEditing] = useState(null); // 'new' 또는 고치는 매크로
  const [removing, setRemoving] = useState(null);
  const list = state ? macroItems(state) : [];
  const save = async () => { if (await form.save()) { haptic('ok'); onClose(); } };
  const edit = (it) => { haptic('tap'); form.clearNote(); setEditing(it); };
  return (
    <FormScreen open={open} title={t('room.bot.title')} readOnly={!canEdit} edited={edited} onSave={save} onClose={onClose}>
      <div className="rs-body rs-bot">
        {!state ? (loadError ? <LoadFail className="whole" error={loadError} onRetry={reload} /> : <span className="field-hint">{t('room.bot.intro')}</span>) : (
          <>
            <div className="rs-switches">
              <Switch label={t('room.bot.on')} hint={canEdit ? t('room.bot.intro') : `${t('room.bot.intro')} ${t('room.bot.managersOnly')}`} checked={form.botOn} disabled={!canEdit} onChange={(on) => void form.toggleBot(on)} />
            </div>
            {/* 꺼져 있으면 쓰지 않는 칸이라 감춰요(Mac 과 같음, DP-73) */}
            {form.botOn ? <>
              <label className="rs-bot-block">
                <span className="rs-bot-label">{t('room.bot.name')}</span>
                <input value={form.valueOf('name')} maxLength={ROOM_BOT_NAME_MAX} disabled={!canEdit} placeholder={t('system.roomBot.name')} onChange={(e) => form.write('name', e.target.value)} />
                <span className="field-hint">{t('room.bot.nameHint')}</span>
              </label>
              {TEXT_KINDS.map((k) => <BotText key={k} kind={k} form={form} />)}
              <div className="rs-bot-block">
                <span className="rs-bot-label">{t('room.bot.macros')}</span>
                <span className="field-hint">{list.length >= ROOM_MACROS_MAX ? t('room.bot.macrosFull', { max: ROOM_MACROS_MAX }) : t('room.bot.macrosHint')}</span>
                {list.length ? (
                  <ul className="rs-bot-macros">
                    {list.map((it) => (
                      <li key={it.id} className={it.on ? '' : 'off'}>
                        <button type="button" className="rs-bot-macro" disabled={!canEdit} onClick={() => edit(it)} aria-label={canEdit ? `${t('room.bot.edit')} /${it.name || ''}` : undefined}>
                          <span className="rs-bot-macro-text">
                            <b>/{it.locked ? '…' : it.name}</b>
                            <small>{[!form.macroOn(it) && t('room.bot.paused'), macroModeLabel(it.mode), it.locked ? t('room.bot.locked') : it.desc].filter(Boolean).join(' · ')}</small>
                          </span>
                          {canEdit ? <Icon.Right size={16} /> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <span className="rs-bot-empty">{t('room.bot.macroNone')}</span>}
                {canEdit ? <button type="button" className="btn sm rs-bot-add" disabled={list.length >= ROOM_MACROS_MAX} onClick={() => edit('new')}><Icon.Plus size={16} />{t('room.bot.addMacro')}</button> : null}
              </div>
            </> : null}
          </>
        )}
        {note && !editing ? <span className="field-hint warn rs-bot-note" role="alert">{note}</span> : null}
      </div>
      <MacroSheet open={!!editing} item={editing === 'new' ? null : editing} items={list} onClose={() => { form.clearNote(); setEditing(null); }}
        onRemove={(it) => { setEditing(null); setRemoving(it); }}
        onSave={form.saveMacro} />
      <ConfirmSheet open={!!removing} onClose={() => setRemoving(null)} title={t('room.bot.deleteAsk', { name: removing?.name || '…' })} confirm={t('common.delete')}
        onConfirm={async () => { const it = removing; setRemoving(null); await run(() => api.removeItem(it)); }} />
    </FormScreen>
  );
}

// 입장 인사·나감 문구: 켜기 스위치(바로 저장, 문구가 없으면 예시 글로 만들어요) + 문구 + 이름을 넣는 단추. 문구는 머리 [저장].
function BotText({ kind, form }) {
  const { t } = useT();
  const box = useRef(null);
  const item = form.items[kind];
  const on = form.textOn(kind);
  const value = form.valueOf(kind);
  const label = t(kind === 'join' ? 'room.bot.join' : 'room.bot.leave');
  const insert = (token) => {
    const el = box.current?.querySelector('textarea');
    const next = putToken(value, el?.selectionStart, el?.selectionEnd, token);
    if (next.text.length > ROOM_BOT_TEXT_MAX) return;
    haptic('tap');
    form.write(kind, next.text);
    requestAnimationFrame(() => { el?.focus({ preventScroll: true }); el?.setSelectionRange?.(next.caret, next.caret); });
  };
  return (
    <div className="rs-bot-block" ref={box}>
      <div className="rs-switches"><Switch label={label} checked={on} disabled={!form.canEdit} onChange={(next) => void form.toggleText(kind, next)} /></div>
      {on || item ? (
        <>
          <AutoTextarea value={value} maxLength={ROOM_BOT_TEXT_MAX} disabled={!form.canEdit} aria-label={label} spellCheck={false}
            placeholder={t(kind === 'join' ? 'room.bot.joinPh' : 'room.bot.leavePh', SLOT_TOKENS)} onChange={(e) => form.write(kind, e.target.value)} />
          {form.blank === kind ? <span className="field-hint warn" role="alert">{t('room.bot.textEmpty')}</span> : null}
          {item?.locked ? <span className="field-hint">{t('room.bot.locked')}</span> : null}
          {form.canEdit ? <div className="rs-bot-tokens">
            <button type="button" className="btn sm" aria-label={`${t('room.bot.putName')} ${SLOT_TOKENS.name}`} onClick={() => insert(SLOT_TOKENS.name)}><Icon.Plus size={16} />{t('room.bot.putName')}</button>
            <button type="button" className="btn sm" aria-label={`${t('room.bot.putChannel')} ${SLOT_TOKENS.channel}`} onClick={() => insert(SLOT_TOKENS.channel)}><Icon.Plus size={16} />{t('room.bot.putChannel')}</button>
          </div> : null}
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
  const [from, setFrom] = useState(item); // 고치기 시작한 때의 항목. 내가 바꾼 칸은 이것과 견줘 골라요
  useEffect(() => {
    if (!open) return;
    setFrom(item);
    setName(item?.locked ? '' : item?.name || '');
    setDesc(item?.locked ? '' : item?.desc || '');
    setMode(item?.mode || 'text');
    setText(item?.locked ? '' : item?.text || '');
    setOn(item ? !!item.on : true);
    setProblem('');
  }, [open, item]);
  const type = (set) => (v) => { setProblem(''); set(v); }; // 고치기 시작하면 앞선 까닭을 지워요
  const save = async () => {
    const why = macroNameProblem(name, items, item?.id ?? null) || (!text.trim() ? t('room.bot.textEmpty') : '');
    if (why) { haptic('bad'); setProblem(why); return; }
    setProblem('');
    const v = { name: cleanMacroName(name), desc: desc.replace(/\s+/g, ' ').trim(), text: text.trim(), mode, on };
    // 고칠 때는 바꾼 칸만 보내요. 바꾼 것이 없으면 그냥 닫아요.
    const patch = from ? macroPatch(from, v) : v;
    if (from && !Object.keys(patch).length) { onClose(); return; }
    const { ok, why: failed, now } = await onSave(from, patch);
    if (ok) { haptic('ok'); onClose(); return; }
    setProblem(failed); // 까닭은 이 시트 안에 보여요. 가려진 뒤 화면에만 뜨면 눌러도 반응이 없어 보여요(QA PA4-05)
    if (now) { const next = macroRebase(from, now, v); setName(next.name); setDesc(next.desc); setText(next.text); setMode(next.mode); setOn(!!next.on); setFrom(now); } // 바꾸지 않은 칸만 새 값으로
  };
  const modes = [{ value: 'text', label: t('room.bot.modeText') }, { value: 'agent', label: t('room.bot.modeAgent') }];
  return (
    <Sheet open={open} onClose={onClose} title={t(item ? 'room.bot.editMacro' : 'room.bot.newMacro')}>
      <div className="rs-bot-sheet">
        <label className="field">
          <span className="field-label">{t('room.bot.macroName')}</span>
          <span className="rs-bot-slash"><span aria-hidden="true">/</span>
            <input value={name} maxLength={ROOM_MACRO_NAME_MAX + 1} autoCapitalize="off" autoCorrect="off" placeholder={t('room.bot.macroNamePh')} onChange={(e) => type(setName)(e.target.value.replace(/\s/g, ''))} />
          </span>
        </label>
        <label className="field">
          <span className="field-label">{t('room.bot.macroDesc')} <small>{t('ui.optional')}</small></span>
          <input value={desc} maxLength={ROOM_MACRO_DESC_MAX} placeholder={t('room.bot.macroDescPh')} onChange={(e) => type(setDesc)(e.target.value)} />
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
          <AutoTextarea value={text} maxLength={ROOM_BOT_TEXT_MAX} placeholder={t(mode === 'agent' ? 'room.bot.bodyAgentPh' : 'room.bot.bodyTextPh')} onChange={(e) => type(setText)(e.target.value)} />
        </label>
        <p className="rs-bot-sentence"><Icon.Info size={16} /><span>{macroSentence({ name, mode })}</span></p>
        {item ? <div className="rs-switches"><Switch label={t('room.bot.macroOn')} checked={on} onChange={setOn} /></div> : null}
        {problem ? <span className="field-hint warn" role="alert">{problem}</span> : null}
      </div>
      {/* 새로 만들 때는 [취소][저장], 고칠 때는 [저장] 하나와 그 아래 [삭제]([삭제]가 [취소] 자리에서 [취소]처럼 보이지 않게, DP-73) */}
      <div className={`sheet-actions${item ? ' stack' : ''}`}>
        {item ? null : <button type="button" className="btn text lg" onClick={(e) => { haptic('tap'); e.currentTarget.closest('.sheet').querySelector('[data-close]').click(); }}>{t('common.cancel')}</button>}{/* × 와 같은 길: 적은 글이 있으면 먼저 물어요 */}
        <Busy className="btn lg primary" onClick={save}>{t('common.save')}</Busy>
        {item ? <button type="button" className="btn text lg danger-text" onClick={() => { haptic('tap'); onRemove(item); }}>{t('common.delete')}</button> : null}
      </div>
    </Sheet>
  );
}
