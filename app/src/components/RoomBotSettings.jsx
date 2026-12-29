// 채널 설정 › 채널 도우미(Mac): 채널마다 봇 하나(server/src/roomBot.js). 켜기 · 이름 · 입장 인사 · 나감 문구 · 매크로(/이름).
// 저장은 채널 설정의 다른 화면과 같아요: 스위치는 누르는 즉시, 글은 맨 아래 [저장] 하나(lib/roomBotForm.js). 매크로는 창에서 만들고 고쳐요.
// 고치는 사람은 채널 관리자(bot.canEdit: 채널을 만든 사람·워크스페이스 관리자·서버 관리자), 그 밖의 구성원은 보기만 해요.
// 문구와 매크로 이름·설명은 내용 계층이 방 열쇠로 잠가 보내요(core/content.mjs 의 room.bot). 고치기 시작한 때의 값(from)과 견줘, 같은 칸을 다른 사람이 먼저 고쳤을 때만 다시 읽고 알려요.
// 폰 mobile/src/ui/RoomBotSettings.jsx 와 같은 칸·같은 글이에요.
import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Confirm, FailRow, Field, Icon, IconButton, Menu, MenuItem, Modal, Seg, Toggle } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { sentenceLines } from '../lib/lines.js';
import { forgetPromptDraft } from '../lib/promptDraft.js';
import { TEXT_KINDS, putToken, useRoomBotForm } from '../lib/roomBotForm.js';
import { useRoomBot } from '../lib/useRoomBot.js';
import {
  ROOM_BOT_NAME_MAX, ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX, ROOM_MACRO_NAME_MAX,
  SLOT_TOKENS, cleanMacroName, macroItems, macroModeLabel, macroNameProblem, macroPatch, macroRebase, macroSentence,
} from '../lib/roomMacros.js';

const ways = { api: (...a) => window.room.api(...a), listen: (fn) => window.room.onEvent?.(fn) };
export const roomBotKeep = (roomId) => `room-bot:${roomId}`;

/** 채널 도우미 화면. onEdited(고친 글이 있는지) · onLeave(Esc 로 나가기 전 묻기) · onDone(저장 끝) */
export default function RoomBotPage({ roomId, onEdited, onLeave, onDone }) {
  const { t } = useT();
  const { state, error: loadError, reload, put } = useRoomBot(roomId, true, ways);
  const form = useRoomBotForm({ roomId, state, reload, put, call: ways.api, keep: roomBotKeep(roomId) });
  const { bot, canEdit, edited, note } = form;
  const [saving, setSaving] = useState(false);
  useEffect(() => { onEdited?.(edited); }, [edited]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setSaving(true);
    const done = await form.save();
    setSaving(false);
    if (done) { forgetPromptDraft(roomBotKeep(roomId)); onDone?.(); }
  };
  return (
    <>
      <div className="panel-scroll room-settings-body" onKeyDown={(e) => {
        // 창·메뉴에서 누른 Esc 는 그 창만 닫아요(React 는 창의 키도 여기로 올려 보내요)
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.defaultPrevented || !e.currentTarget.contains(e.target)) return;
        e.stopPropagation(); if (edited) onLeave?.(); else onDone?.();
      }}>
        <section className="room-bot-set" aria-label={t('room.bot.title')}>
          {!state ? (loadError ? <FailRow error={loadError} onRetry={reload} /> : <p className="hint">{t('room.bot.intro')}</p>) : <>
            <div className="rs-switch">
              <span><b>{t('room.bot.on')}</b><small>{sentenceLines(t('room.bot.intro'))}</small></span>
              <Toggle checked={form.botOn} disabled={!canEdit} onChange={(on) => void form.toggleBot(on)} label={t('room.bot.on')} />
            </div>
            {!canEdit && <p className="hint">{t('room.bot.managersOnly')}</p>}
            {/* 켰을 때만 봇 이름·입장 인사·나감 문구·매크로 칸이 보여요(꺼져 있으면 쓰지 않는 칸이라 숨김, P7) */}
            {form.botOn && <>
              <Field label={t('room.bot.name')} htmlFor="rb-name" hint={t('room.bot.nameHint')}>
                <input id="rb-name" className="input" value={form.valueOf('name')} maxLength={ROOM_BOT_NAME_MAX} disabled={!canEdit} placeholder={t('system.roomBot.name')} onChange={(e) => form.write('name', e.target.value)} />
              </Field>
              {TEXT_KINDS.map((k) => <BotText key={k} kind={k} form={form} />)}
              <Macros state={state} form={form} />
            </>}
          </>}
        </section>
      </div>
      {note && <div className="pane-sub-note error-text" role="alert">{sentenceLines(note)}</div>}
      {state && canEdit && form.botOn && (
        <div className="pane-sub-foot">
          <BusyButton className="btn primary" busy={saving} busyText={t('room.dlg.saving')} disabled={!edited} why={t('common.need.change')} onClick={() => void save()}>{t('common.save')}</BusyButton>
        </div>
      )}
    </>
  );
}

// 입장 인사·나감 문구(방마다 하나): 켜기(누르는 즉시) + 문구 + 이름을 넣는 단추. 문구는 화면의 [저장]으로 저장해요.
function BotText({ kind, form }) {
  const { t } = useT();
  const area = useRef(null);
  const item = form.items[kind];
  const on = form.textOn(kind);
  const label = t(kind === 'join' ? 'room.bot.join' : 'room.bot.leave');
  const value = form.valueOf(kind);
  const insert = (token) => {
    const el = area.current;
    const next = putToken(value, el?.selectionStart, el?.selectionEnd, token);
    if (next.text.length > ROOM_BOT_TEXT_MAX) return;
    form.write(kind, next.text);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange?.(next.caret, next.caret); });
  };
  const id = `rb-${kind}`;
  return (
    <div className="room-bot-item">
      <div className="room-bot-item-head">
        <label htmlFor={id}>{label}</label>
        <Toggle checked={on} disabled={!form.canEdit} onChange={(next) => void form.toggleText(kind, next)} label={label} />
      </div>
      {(on || item) && (
        <>
          <textarea ref={area} id={id} className="input area room-bot-text" rows={2} value={value} maxLength={ROOM_BOT_TEXT_MAX} disabled={!form.canEdit} spellCheck={false}
            placeholder={t(kind === 'join' ? 'room.bot.joinPh' : 'room.bot.leavePh', SLOT_TOKENS)} onChange={(e) => form.write(kind, e.target.value)} />
          {form.blank === kind && <span className="hint error-text" role="alert">{t('room.bot.textEmpty')}</span>}
          {item?.locked && <span className="hint">{t('room.bot.locked')}</span>}
          {form.canEdit && <div className="room-bot-tokens">
            <button type="button" className="btn sm" title={SLOT_TOKENS.name} onClick={() => insert(SLOT_TOKENS.name)}><Icon.Plus size={14} />{t('room.bot.putName')}</button>
            <button type="button" className="btn sm" title={SLOT_TOKENS.channel} onClick={() => insert(SLOT_TOKENS.channel)}><Icon.Plus size={14} />{t('room.bot.putChannel')}</button>
          </div>}
        </>
      )}
    </div>
  );
}

// 매크로 목록: 줄(/이름 · 동작 · 설명)을 누르면 수정, 오른쪽은 켜기 스위치와 ⋯(수정·삭제). 만들고 고치는 칸은 창으로 열어요.
function Macros({ state, form }) {
  const { t } = useT();
  const { canEdit, api, run } = form;
  const list = macroItems(state);
  const [editing, setEditing] = useState(null); // 'new' 또는 고치는 항목
  const [removing, setRemoving] = useState(null);
  const [menu, setMenu] = useState(null); // { it, anchor }
  const full = list.length >= ROOM_MACROS_MAX;
  const edit = (it) => { setMenu(null); form.clearNote(); setEditing(it); };
  return (
    <div className="room-bot-item room-bot-macros">
      <div className="room-bot-item-head">
        <span className="room-bot-label">{t('room.bot.macros')}</span>
        {canEdit && <button type="button" className="btn sm" disabled={full} onClick={() => edit('new')}><Icon.Plus size={14} />{t('room.bot.addMacro')}</button>}
      </div>
      <p className="hint">{sentenceLines(full ? t('room.bot.macrosFull', { max: ROOM_MACROS_MAX }) : t('room.bot.macrosHint'))}</p>
      {!list.length && <p className="room-bot-empty">{t('room.bot.macroNone')}</p>}
      {list.length > 0 && (
        <ul className="room-bot-macro-list">
          {list.map((it) => {
            const on = form.macroOn(it);
            const name = `/${it.locked ? '…' : it.name}`;
            const about = [!on && t('room.bot.paused'), macroModeLabel(it.mode), it.locked ? t('room.bot.locked') : it.desc].filter(Boolean).join(' · ');
            const text = <><b>{name}</b><span>{about}</span></>;
            return (
              <li key={it.id} className={`room-bot-macro${on ? '' : ' off'}`}>
                {canEdit ? <button type="button" className="room-bot-macro-text" aria-label={`${t('room.bot.edit')} ${name}`} title={`${name}\n${about}`} onClick={() => edit(it)}>{text}</button>
                  : <span className="room-bot-macro-text" title={`${name}\n${about}`}>{text}</span>}
                {canEdit && <>
                  <Toggle checked={on} onChange={(next) => void form.toggleMacro(it, next)} label={`${t('room.bot.macroOn')} ${name}`} />
                  <IconButton label={t('room.bot.macroMore', { name })} aria-haspopup="menu" aria-expanded={menu?.it.id === it.id} active={menu?.it.id === it.id}
                    onClick={(e) => { const anchor = e.currentTarget; setMenu((m) => (m?.it.id === it.id ? null : { it, anchor })); }}><Icon.More size={14} /></IconButton>
                </>}
              </li>
            );
          })}
        </ul>
      )}
      {menu && (
        <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={16} />} onClick={() => edit(menu.it)}>{t('room.bot.edit')}</MenuItem>
          <MenuItem icon={<Icon.Trash size={16} />} danger onClick={() => { setRemoving(menu.it); setMenu(null); }}>{t('common.delete')}</MenuItem>
        </Menu>
      )}
      {editing && (
        <MacroDialog key={editing === 'new' ? 'new' : editing.id} item={editing === 'new' ? null : editing} items={list} onClose={() => { form.clearNote(); setEditing(null); }}
          onSave={form.saveMacro} />
      )}
      {removing && (
        <Confirm title={t('room.bot.deleteAsk', { name: removing.name || '…' })} confirmLabel={t('common.delete')} danger
          onClose={() => setRemoving(null)} onConfirm={async () => { const it = removing; setRemoving(null); await run(() => api.removeItem(it)); }} />
      )}
    </div>
  );
}

// 매크로 하나 만들기·고치기 창: 이름(/ 뒤, 겹침은 대소문자 무시) · 설명 한 줄 · 동작 [보낼 문구 | 에이전트에게 맡기기] · 본문 · 미리보기 문장.
// from: 고치기 시작한 때의 항목. 그사이 다른 사람이 저장해도, 내가 바꾼 칸은 이것과 견줘 골라요.
// onSave(from, 바뀐 칸) → { ok } · { why, now }. 까닭은 이 창 안에 보여요(뒤의 옆 칸에만 뜨면 눌러도 반응이 없어 보여요).
export function MacroDialog({ item = null, items, onClose, onSave }) {
  const { t } = useT();
  const [from, setFrom] = useState(item);
  const [name, setName] = useState(item?.locked ? '' : item?.name || '');
  const [desc, setDesc] = useState(item?.locked ? '' : item?.desc || '');
  const [mode, setMode] = useState(item?.mode || 'text');
  const [text, setText] = useState(item?.locked ? '' : item?.text || '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const type = (set) => (v) => { setProblem(''); set(v); }; // 고치기 시작하면 앞선 까닭을 지워요
  const save = async () => {
    if (busy) return;
    const why = macroNameProblem(name, items, item?.id ?? null) || (!text.trim() ? t('room.bot.textEmpty') : '');
    if (why) { setProblem(why); return; }
    const v = { name: cleanMacroName(name), desc: desc.replace(/\s+/g, ' ').trim(), text: text.trim(), mode };
    // 고칠 때는 바꾼 칸만 보내요. 바꾼 것이 없으면 그냥 닫아요.
    const patch = from ? macroPatch(from, v) : v;
    if (from && !Object.keys(patch).length) { onClose(); return; }
    setProblem('');
    setBusy(true);
    const { ok, why: failed, now } = await onSave(from, patch);
    setBusy(false);
    if (ok) { onClose(); return; }
    setProblem(failed);
    if (now) { const next = macroRebase(from, now, v); setName(next.name); setDesc(next.desc); setText(next.text); setMode(next.mode); setFrom(now); } // 바꾸지 않은 칸만 새 값으로
  };
  const key = item ? `rb-m${item.id}` : 'rb-mnew';
  return (
    <Modal title={t(item ? 'room.bot.editMacro' : 'room.bot.newMacro')} size="sm" onClose={busy ? undefined : onClose} foot={<>
      <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
      <BusyButton className="btn primary" busy={busy} busyText={t('room.dlg.saving')} onClick={() => void save()}>{t('common.save')}</BusyButton>
    </>}>
      <div className="room-bot-editor">
        <Field label={t('room.bot.macroName')} htmlFor={`${key}-name`}>
          <div className="room-bot-slash"><span aria-hidden="true">/</span>
            <input id={`${key}-name`} className="input" data-autofocus value={name} maxLength={ROOM_MACRO_NAME_MAX + 1} spellCheck={false} placeholder={t('room.bot.macroNamePh')} onChange={(e) => type(setName)(e.target.value.replace(/\s/g, ''))} />
          </div>
        </Field>
        <Field label={t('room.bot.macroDesc')} htmlFor={`${key}-desc`} optional>
          <input id={`${key}-desc`} className="input" value={desc} maxLength={ROOM_MACRO_DESC_MAX} placeholder={t('room.bot.macroDescPh')} onChange={(e) => type(setDesc)(e.target.value)} />
        </Field>
        <Field label={t('room.bot.mode')}>
          <Seg cols={2} value={mode} onChange={type(setMode)} options={[{ value: 'text', label: t('room.bot.modeText') }, { value: 'agent', label: t('room.bot.modeAgent') }]} />
        </Field>
        <Field label={t(mode === 'agent' ? 'room.bot.bodyAgent' : 'room.bot.bodyText')} htmlFor={`${key}-text`}>
          <textarea id={`${key}-text`} className="input area room-bot-text" rows={3} value={text} maxLength={ROOM_BOT_TEXT_MAX} placeholder={t(mode === 'agent' ? 'room.bot.bodyAgentPh' : 'room.bot.bodyTextPh')} onChange={(e) => type(setText)(e.target.value)} />
        </Field>
        <p className="room-bot-sentence"><Icon.Info size={14} /><span>{macroSentence({ name, mode })}</span></p>
        {problem && <p className="error-text" role="alert">{sentenceLines(problem)}</p>}
      </div>
    </Modal>
  );
}
