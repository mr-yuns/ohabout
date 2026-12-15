// 방 기억 보기·고치기(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 설정 › 봇 › 방 기억과 작업 공간 패널이 같이 써요.
// 줄마다 [수정]·[지우기], 아래에 [더하기]. 저장은 메인 프로세스(botMemory.mjs)가 서버의 잠긴 값과 이 Mac 의 사본에 해요.
// 다른 기기(Mac·iPhone)에서 바뀌면 알림(onBotMemory)으로 다시 그려요. 서버에 닿지 못하면 사본을 보이고 고친 것은 다음에 올려요.
import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Icon, IconButton, LoadingText } from '../ui.jsx';
import { botMemoryName } from '../../core/botName.mjs';
import { MEMORY_TEXT_MAX } from '../../core/botMemoryMerge.mjs';
import { shortWhen } from '../lib/format.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';

// room: 그 방 또는 room.dm(이름 "채널 기억"/"다이렉트 메시지 기억", 모르면 "봇 기억")
export default function BotMemoryEditor({ roomId, room = null, compact = false, onToast }) {
  const { t } = useT();
  // 이름이 모두 '기억'으로 끝나 한국어 조사는 '을'
  const name = t('ai.memory.name', { kind: roomKind(room), ko: botMemoryName(room, t) });
  const [state, setState] = useState(null); // null 불러오는 중 · { lines, offline, pending } · { error }
  const [editing, setEditing] = useState(''); // 고치는 줄 번호('new' = 새 줄)
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const box = useRef(null);
  const load = () => window.room.botMemory(roomId).then((r) => setState(r)).catch((e) => setState({ error: e.message || '', failed: true }));
  useEffect(() => {
    let live = true;
    setState(null);
    setEditing('');
    window.room.botMemory(roomId).then((r) => live && setState(r)).catch((e) => live && setState({ error: e.message || '', failed: true }));
    const off = window.room.onBotMemory?.((x) => { if (live && x?.roomId === roomId) setState((s) => ({ ...(s && !s.error ? s : {}), lines: x.lines || [] })); });
    return () => { live = false; off?.(); };
  }, [roomId]);
  useEffect(() => { if (editing) box.current?.focus(); }, [editing]);
  const save = async (op, id = '', value = '') => {
    setBusy(op === 'remove' ? id : op === 'add' ? 'new' : id);
    try {
      const r = await window.room.botMemoryEdit({ roomId, op, id, text: value });
      setState(r);
      setEditing('');
      setText('');
      if (r.pending) onToast?.(t('ai.memory.savedLocally'));
    } catch (e) {
      onToast?.(e.message || t('ai.memory.saveFailed', { name }), null, 'error');
    } finally {
      setBusy('');
    }
  };
  // 못 불러왔으면 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(state?.error || state?.failed ? state.error || t('ai.memory.loadFailed', { name }) : '', () => { setState(null); return load(); });
  if (!state) return <p className="hint" role="status"><LoadingText text={t('ai.memory.loading', { name })} /></p>;
  if (state.error || state.failed) return <p className="hint">{t('misc.notice.notLoaded')}</p>;
  const lines = state.lines || [];
  const editor = (id, initial) => (
    <form className="bot-memory-edit" onSubmit={(e) => { e.preventDefault(); const v = text.trim(); if (v) void save(id === 'new' ? 'add' : 'edit', id === 'new' ? '' : id, v); }}>
      <input ref={box} className="input" value={text} maxLength={MEMORY_TEXT_MAX} placeholder={initial ? '' : t('ai.memory.placeholder')} aria-label={t('ai.memory.label')}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(''); } }} />
      <BusyButton type="submit" className="btn sm primary" busy={busy === id} busyText={t('ai.memory.saving')} disabled={!text.trim()}>{t('common.save')}</BusyButton>
      <button type="button" className="btn sm text" onClick={() => setEditing('')}>{t('common.cancel')}</button>
    </form>
  );
  return (
    <div className={`bot-memory${compact ? ' compact' : ''}`}>
      {state.offline && <p className="hint warn" role="status">{t(state.pending ? 'ai.memory.offlinePending' : 'ai.memory.offline')}</p>}
      {!lines.length && editing !== 'new' && <p className="hint">{t('ai.memory.empty')}</p>}
      {lines.length > 0 && (
        <ul className="bot-memory-list">
          {lines.map((l) => (
            <li key={l.id} className="bot-memory-line">
              {editing === l.id ? editor(l.id, l.text) : (
                <>
                  <span className="grow selectable">{l.text}</span>
                  <span className="hint bot-memory-meta" title={t(l.by === 'bot' ? 'ai.memory.byBotTitle' : 'ai.memory.byMeTitle')}>{t(l.by === 'bot' ? 'ai.memory.byBot' : 'ai.memory.byMe')} · {shortWhen(l.at)}</span>
                  <IconButton label={t('common.edit')} onClick={() => { setText(l.text); setEditing(l.id); }}><Icon.Edit size={14} /></IconButton>
                  <IconButton label={t('ai.memory.erase')} busy={busy === l.id} busyLabel={t('ai.memory.erasing')} onClick={() => save('remove', l.id)}><Icon.Trash size={14} /></IconButton>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing === 'new' ? editor('new', '') : <button type="button" className="btn sm text bot-memory-add" onClick={() => { setText(''); setEditing('new'); }}><Icon.Plus size={14} />{t('ai.memory.add')}</button>}
    </div>
  );
}
