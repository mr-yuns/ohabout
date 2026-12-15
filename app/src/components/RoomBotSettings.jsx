// 채널 설정 › 채널 봇(Mac): 채널마다 봇 하나(server/src/roomBot.js). 켜기 · 이름 · 입장 인사 · 나감 문구 · 매크로(/이름).
// 채널 설정 창의 다른 칸과 달리 칸마다 바로 저장해요(봇 설정은 따로 된 요청이라 창의 [저장]을 기다리지 않음).
// 고치는 사람은 채널 관리자(bot.canEdit: 채널을 만든 사람·워크스페이스 관리자·서버 관리자), 그 밖의 구성원은 보기만 해요.
// 문구와 매크로 이름·설명은 내용 계층이 방 열쇠로 잠가 보내요(core/content.mjs 의 room.bot). 다른 사람이 먼저 고쳤으면(409 room_bot_stale) 다시 읽고 알려요.
// 폰 mobile/src/ui/RoomBotSettings.jsx 와 같은 칸·같은 글이에요.
import React, { useEffect, useState } from 'react';
import { Confirm, Field, Icon, Seg, Toggle } from '../ui.jsx';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { useRoomBot } from '../lib/useRoomBot.js';
import {
  ROOM_BOT_NAME_MAX, ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX, ROOM_MACRO_NAME_MAX,
  SLOT_TOKENS, botItemOf, cleanMacroName, macroItems, macroModeLabel, macroNameProblem, macroSentence, roomBotApi, staleError,
} from '../lib/roomMacros.js';

const ways = { api: (...a) => window.room.api(...a), listen: (fn) => window.room.onEvent?.(fn) };

/** 채널 설정 창 안의 채널 봇 묶음. 다이렉트 메시지에는 그리지 않아요(부르는 쪽이 거름). */
export default function RoomBotSection({ roomId }) {
  const { t } = useT();
  const { state, error: loadError, reload, put } = useRoomBot(roomId, true, ways);
  const [note, setNote] = useState({ text: '', bad: false });
  const api = roomBotApi(ways.api, roomId);
  // 요청 하나를 보내고 새 상태를 넣어요. 엇갈렸으면 다시 읽고 알림, 그 밖의 실패는 까닭을 보여요. 성공하면 true.
  const run = async (fn) => {
    setNote({ text: '', bad: false });
    try {
      put(await fn());
      return true;
    } catch (e) {
      if (staleError(e)) { await reload(); setNote({ text: t('room.bot.stale'), bad: true }); }
      else setNote({ text: e?.message || t('room.bot.loadFailed'), bad: true });
      return false;
    }
  };
  useScreenFail(!state && loadError ? t('room.bot.loadFailed') : '', () => reload()); // 못 불러옴: [다시 시도] 대신 앱 맨 위 안내 띠(↻)
  if (!state) {
    return (
      <section className="room-bot-set" aria-label={t('room.bot.title')}>
        <div className="set-row"><div><b>{t('room.bot.title')}</b><p>{loadError ? t('misc.notice.notLoaded') : t('room.bot.intro')}</p></div></div>
      </section>
    );
  }
  const { bot } = state;
  const canEdit = !!bot.canEdit;
  return (
    <section className="room-bot-set" aria-label={t('room.bot.title')}>
      <div className="set-row">
        <div>
          <b>{t('room.bot.title')}</b>
          <p>{t('room.bot.intro')}</p>
        </div>
        <span title={canEdit ? undefined : t('room.bot.managersOnly')}><Toggle checked={!!bot.on} disabled={!canEdit} onChange={(on) => void run(() => api.setBot({ on }))} label={t('room.bot.on')} /></span>
      </div>
      {!canEdit && <p className="hint">{t('room.bot.managersOnly')}</p>}
      {/* 켰을 때만 봇 이름·입장 인사·나감 문구·매크로 칸이 보여요(꺼져 있으면 쓰지 않는 칸이라 숨김, P7) */}
      {bot.on && <>
        <BotName key={`name:${bot.rev}`} value={bot.name || ''} canEdit={canEdit} onSave={(name) => run(() => api.setBot({ name }))} />
        <BotText kind="join" item={botItemOf(state, 'join')} canEdit={canEdit} api={api} run={run} />
        <BotText kind="leave" item={botItemOf(state, 'leave')} canEdit={canEdit} api={api} run={run} />
        <Macros state={state} canEdit={canEdit} api={api} run={run} />
      </>}
      {note.text && <p className={note.bad ? 'error-text' : 'hint'} role={note.bad ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  );
}

// 봇 이름(한 줄, 30자까지, 비우면 '채널 봇'): 고치면 옆에 [저장]
function BotName({ value, canEdit, onSave }) {
  const { t } = useT();
  const [name, setName] = useState(value);
  const changed = name.trim() !== value;
  return (
    <Field label={t('room.bot.name')} htmlFor="rb-name" hint={t('room.bot.nameHint', { max: ROOM_BOT_NAME_MAX })}>
      <div className="room-bot-line">
        <input id="rb-name" className="input" value={name} maxLength={ROOM_BOT_NAME_MAX} disabled={!canEdit} placeholder={t('system.roomBot.name')} onChange={(e) => setName(e.target.value)} />
        {canEdit && changed && <button type="button" className="btn sm primary" onClick={() => void onSave(name.trim())}>{t('common.save')}</button>}
      </div>
    </Field>
  );
}

// 입장 인사·나감 문구(방마다 하나): 켜기 + 문구 + 자리표시자 안내. 항목이 있으면 켜기는 바로 저장, 문구는 [저장].
// 항목이 없으면 문구를 쓰고 [저장]할 때 만들어요(켜진 채로).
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
    if (!value) { setProblem(t('room.bot.textEmpty')); return; }
    setProblem('');
    await run(() => (item ? api.editItem(item, { text: value }) : api.addItem({ kind, on: true, text: value })));
  };
  const id = `rb-${kind}`;
  return (
    <div className="room-bot-item">
      <div className="room-bot-item-head">
        <label htmlFor={id}>{label}</label>
        <Toggle checked={on} disabled={!canEdit} onChange={toggle} label={label} />
      </div>
      {(on || item) && (
        <>
          <textarea id={id} className="input area room-bot-text" rows={2} value={text} maxLength={ROOM_BOT_TEXT_MAX} disabled={!canEdit}
            placeholder={t(kind === 'join' ? 'room.bot.joinPh' : 'room.bot.leavePh', SLOT_TOKENS)} onChange={(e) => setText(e.target.value)} />
          <div className="room-bot-foot">
            <span className="hint">{item?.locked ? t('room.bot.locked') : t('room.bot.slotsHint', SLOT_TOKENS)}</span>
            {canEdit && changed && <button type="button" className="btn sm primary" onClick={() => void save()}>{t('common.save')}</button>}
          </div>
          {problem && <p className="error-text" role="alert">{problem}</p>}
        </>
      )}
    </div>
  );
}

// 매크로 목록: /이름 · 설명 · 동작 · (사용 안 함) + [수정]·[삭제], 아래 [매크로 추가]. 고치는 칸은 목록 자리에서 펼쳐요.
function Macros({ state, canEdit, api, run }) {
  const { t } = useT();
  const list = macroItems(state);
  const [editing, setEditing] = useState(null); // 'new' 또는 고치는 항목 번호
  const [removing, setRemoving] = useState(null);
  const full = list.length >= ROOM_MACROS_MAX;
  return (
    <div className="room-bot-item room-bot-macros">
      <div className="room-bot-item-head">
        <span className="room-bot-label">{t('room.bot.macros')}</span>
        {canEdit && editing !== 'new' && <button type="button" className="btn sm" disabled={full} onClick={() => setEditing('new')}><Icon.Plus size={14} />{t('room.bot.addMacro')}</button>}
      </div>
      <p className="hint">{t('room.bot.macrosHint', { max: ROOM_MACROS_MAX })}</p>
      {editing === 'new' && <MacroEditor items={list} onCancel={() => setEditing(null)} onSave={async (v) => { if (await run(() => api.addItem({ kind: 'macro', ...v }))) setEditing(null); }} />}
      {!list.length && editing !== 'new' && <p className="room-bot-empty">{t('room.bot.macroNone')}</p>}
      {list.length > 0 && (
        <ul className="room-bot-macro-list">
          {list.map((it) => (editing === it.id ? (
            <li key={it.id}>
              <MacroEditor item={it} items={list} onCancel={() => setEditing(null)} onSave={async (v) => { if (await run(() => api.editItem(it, v))) setEditing(null); }} />
            </li>
          ) : (
            <li key={it.id} className={`room-bot-macro${it.on ? '' : ' off'}`}>
              <span className="room-bot-macro-text">
                <b>/{it.locked ? '…' : it.name}</b>
                <span>{it.locked ? t('room.bot.locked') : it.desc}</span>
              </span>
              <span className="chip">{macroModeLabel(it.mode)}</span>
              {!it.on && <span className="chip">{t('room.bot.paused')}</span>}
              {canEdit && (
                <span className="room-bot-macro-tools">
                  <Toggle checked={!!it.on} onChange={(on) => void run(() => api.editItem(it, { on }))} label={`${t('room.bot.macroOn')} /${it.name || ''}`} />
                  <button type="button" className="btn sm text" onClick={() => setEditing(it.id)}>{t('room.bot.edit')}</button>
                  <button type="button" className="btn sm text danger" onClick={() => setRemoving(it)}>{t('common.delete')}</button>
                </span>
              )}
            </li>
          )))}
        </ul>
      )}
      {removing && (
        <Confirm title={`${t('room.bot.deleteAsk', { name: removing.name || '…' })}\n${t('room.bot.deleteNote')}`} confirmLabel={t('common.delete')} danger
          onClose={() => setRemoving(null)} onConfirm={async () => { const it = removing; setRemoving(null); await run(() => api.removeItem(it)); }} />
      )}
    </div>
  );
}

// 매크로 하나 만들기·고치기: 이름(/ 뒤, 겹침은 대소문자 무시) · 설명 한 줄 · 동작 [보낼 문구 | 에이전트에게 맡기기] · 본문 · 미리보기 문장
function MacroEditor({ item = null, items, onCancel, onSave }) {
  const { t } = useT();
  const [name, setName] = useState(item?.locked ? '' : item?.name || '');
  const [desc, setDesc] = useState(item?.locked ? '' : item?.desc || '');
  const [mode, setMode] = useState(item?.mode || 'text');
  const [text, setText] = useState(item?.locked ? '' : item?.text || '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const why = macroNameProblem(name, items, item?.id ?? null) || (!text.trim() ? t('room.bot.textEmpty') : '');
    if (why) { setProblem(why); return; }
    setProblem('');
    setBusy(true);
    try {
      const v = { name: cleanMacroName(name), desc: desc.replace(/\s+/g, ' ').trim(), text: text.trim(), mode };
      // 고칠 때는 바꾼 칸만 보내요(열 수 없던 항목은 문구 칸을 모두 새로). 바꾼 것이 없으면 그냥 닫아요.
      const patch = item ? Object.fromEntries(Object.entries(v).filter(([k, x]) => (k === 'mode' ? x !== item.mode : item.locked || x !== (item[k] || '')))) : v;
      if (item && !Object.keys(patch).length) { onCancel(); return; }
      await onSave(patch);
    } finally { setBusy(false); }
  };
  const key = item ? `rb-m${item.id}` : 'rb-mnew';
  return (
    <div className="room-bot-editor" role="group" aria-label={t(item ? 'room.bot.editMacro' : 'room.bot.newMacro')}>
      <Field label={t('room.bot.macroName')} htmlFor={`${key}-name`}>
        <div className="room-bot-slash"><span aria-hidden="true">/</span>
          <input id={`${key}-name`} className="input" autoFocus value={name} maxLength={ROOM_MACRO_NAME_MAX + 1} placeholder={t('room.bot.macroNamePh')} onChange={(e) => setName(e.target.value.replace(/\s/g, ''))} />
        </div>
      </Field>
      <Field label={t('room.bot.macroDesc')} htmlFor={`${key}-desc`} optional>
        <input id={`${key}-desc`} className="input" value={desc} maxLength={ROOM_MACRO_DESC_MAX} placeholder={t('room.bot.macroDescPh')} onChange={(e) => setDesc(e.target.value)} />
      </Field>
      <Field label={t('room.bot.mode')}>
        <Seg cols={2} value={mode} onChange={setMode} options={[{ value: 'text', label: t('room.bot.modeText') }, { value: 'agent', label: t('room.bot.modeAgent') }]} />
      </Field>
      <Field label={t(mode === 'agent' ? 'room.bot.bodyAgent' : 'room.bot.bodyText')} htmlFor={`${key}-text`}>
        <textarea id={`${key}-text`} className="input area room-bot-text" rows={3} value={text} maxLength={ROOM_BOT_TEXT_MAX} placeholder={t(mode === 'agent' ? 'room.bot.bodyAgentPh' : 'room.bot.bodyTextPh')} onChange={(e) => setText(e.target.value)} />
      </Field>
      <p className="room-bot-sentence"><Icon.Info size={14} /><span>{macroSentence({ name, mode })}</span></p>
      {problem && <p className="error-text" role="alert">{problem}</p>}
      <div className="room-bot-editor-foot">
        <button type="button" className="btn text sm" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="button" className="btn primary sm" disabled={busy} onClick={() => void save()}>{t('common.save')}</button>
      </div>
    </div>
  );
}
