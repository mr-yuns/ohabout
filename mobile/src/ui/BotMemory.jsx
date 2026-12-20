// 폰의 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): Mac 설정 › 봇 › 방 기억·작업 공간 패널과 같은 값을 보고 고쳐요.
//   BotMemoryRoomsPage  기억이 있는 채널·다이렉트 메시지 목록(설정 › 봇 › 봇 기억)
//   BotMemoryPage       한 곳의 기억(채널 기억·다이렉트 메시지 기억): 줄마다 [수정]·[삭제], [직접 적기]. 정보 화면에서도 들어와요.
//                       삭제는 묻지 않고 바로 하고, 알림 줄의 [되돌리기]로 지운 줄을 같은 내용으로 다시 넣어요(C-009, Mac 과 같음).
// 저장은 다리(bridge/session.js)가 app/core/botMemoryStore.mjs 규칙으로 서버의 잠긴 값과 이 폰의 사본에 해요. 다른 기기가 바꾸면 알림으로 다시 그려요.
import React, { useEffect, useRef, useState } from 'react';
import { shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { botMemoryName } from '@core/botName.mjs';
import { MEMORY_TEXT_MAX } from '@core/botMemoryMerge.mjs';
import { Busy, ErrorState, Field, Header, Icon, NavRow, NotLoadedRow, Section, errorText, haptic, usePull } from './parts.jsx';
import './botMemory.css';

// onPull: 아래로 당겨 새로고침(U-119). 실패하면 던지고, 보이던 기억은 그대로 둬요(실패는 앱 맨 위 안내 띠 + ↻).
function Page({ title, onBack, onPull, children }) {
  const pull = usePull(onPull);
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} />
      <div className="scroll grouped" {...pull.bind}>{pull.indicator}{children}</div>
    </div>
  );
}

export function BotMemoryRoomsPage({ room, rooms = [], onOpen, onBack, initial = null }) {
  const { t } = useT();
  const [list, setList] = useState(initial); // null 불러오는 중 · { error } · [{ roomId, rev, updatedAt }]
  const load = () => room.botMemoryRooms().then(setList).catch((e) => setList({ error: errorText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const titleOf = (id) => rooms.find((r) => r.id === id)?.title || t('mobile.botMemory.left'); // 목록에 없는 방(나갔거나 보관함)
  return (
    <Page title={t('settings.bot.cMemory')} onBack={onBack} onPull={() => room.botMemoryRooms().then(setList)}>
      <Section footer={t('settings.bot.cMemoryHelp')}>
        {!list ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.botMemory.loading')}</span></span></div>
          : list.error ? <NotLoadedRow text={list.error} onRetry={() => { setList(null); return load(); }} />
            : !list.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('mobile.botMemory.empty')}</span></span></div>
              : list.map((r) => { const place = rooms.find((x) => x.id === r.roomId); return <NavRow key={r.roomId} icon={place?.dm ? 'Dm' : 'Channels'} tone="t4" title={titleOf(r.roomId)} sub={place ? botMemoryName(place, t) : ''} value={shortWhen(r.updatedAt)} onClick={() => onOpen(r.roomId)} />; })}
      </Section>
    </Page>
  );
}

// place: 그 방(방 목록 줄, kind·dm 으로 종류를 앎). 목록에 없으면(나갔거나 보관) 종류 없는 이름 "봇 기억".
export function BotMemoryPage({ room, roomId, title = '', place = null, toast, onBack, initial = null }) {
  const { t } = useT();
  const [state, setState] = useState(initial); // null 불러오는 중 · { error } · { lines, offline, pending }
  const [editing, setEditing] = useState(''); // 고치는 줄 번호('new' = 새 줄)
  const [text, setText] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    room.botMemory(roomId).then((r) => live && setState(r)).catch((e) => live && setState({ error: errorText(e) }));
    const changed = (x) => { if (live && x?.roomId === roomId) setState((s) => ({ ...(s && !s.error ? s : {}), lines: x.lines || [] })); };
    room.on('botMemory', changed);
    return () => { live = false; room.off('botMemory', changed); };
  }, [room, roomId, attempt]);
  const shownRoom = useRef(roomId); // 되돌리기가 끝났을 때 이 화면이 아직 그 방을 보이는지
  shownRoom.current = roomId;
  const fail = (e) => toast?.(errorText(e), 'bad');
  // 지운 줄 되살리기(알림 줄의 [되돌리기]): 지우기 전에 받아 둔 줄을 그대로 보내요(Mac 과 같은 규칙, core/botMemoryMerge.mjs restoreLine).
  const restore = async (line) => {
    try {
      const r = await room.botMemoryEdit({ roomId, op: 'restore', line });
      if (shownRoom.current === roomId) setState(r);
      haptic('ok');
      if (r.pending) toast?.(t('mobile.botMemory.savedOnPhone'));
    } catch (e) { toast?.(errorText(e, t('ai.memory.undoFailed')), 'bad'); }
  };
  const save = async (op, id = '', value = '') => {
    const gone = op === 'remove' ? (state?.lines || []).find((l) => l.id === id) : null;
    const r = await room.botMemoryEdit({ roomId, op, id, text: value });
    setState(r);
    setEditing('');
    setText('');
    haptic('ok');
    // 삭제: 알림 줄에 [되돌리기](서버에 닿지 못했으면 그 안내 글에 붙여요)
    if (gone) toast?.(t(r.pending ? 'mobile.botMemory.savedOnPhone' : 'ai.memory.erased'), 'info', 0, { label: t('ai.memory.undo'), onClick: () => { void restore(gone); } });
    else if (r.pending) toast?.(t('mobile.botMemory.savedOnPhone'));
  };
  const lines = state?.lines || [];
  // 당기면 기억을 다시 받아요. 받지 못하면 던져서 보이던 줄은 그대로 두고 앱 맨 위 안내 띠로 알려요(오류 화면이었으면 받은 것으로 바꿔요).
  const reload = () => room.botMemory(roomId).then(setState);
  const editor = (id) => (
    <div className="form-card bot-memory-edit">
      <Field label={id === 'new' ? t('ai.memory.label') : t('mobile.botMemory.editLabel')}>
        <input value={text} maxLength={MEMORY_TEXT_MAX} placeholder={t('mobile.botMemory.placeholder')} autoFocus onChange={(e) => setText(e.target.value)} />
      </Field>
      {/* Mac 과 같은 차례·모양: 오른쪽 끝 [취소](글 단추) [저장](주 단추) */}
      <div className="bot-memory-edit-foot">
        <button type="button" className="btn text" onClick={() => setEditing('')}>{t('common.cancel')}</button>
        <Busy className="btn primary" disabled={!text.trim() || text.trim() === (lines.find((l) => l.id === id)?.text || '')} onError={fail} onClick={() => save(id === 'new' ? 'add' : 'edit', id === 'new' ? '' : id, text.trim())}>{t('common.save')}</Busy>
      </div>
    </div>
  );
  return (
    <Page title={title ? `${title} ${botMemoryName(place, t)}` : botMemoryName(place, t)} onBack={onBack} onPull={reload}>
      {!state ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.botMemory.loading')}</span></span></div>
        : state.error ? <ErrorState text={state.error} onRetry={() => { setState(null); setAttempt((n) => n + 1); }} />
          : (
            <>
              {state.offline ? <p className="inline-note" role="status"><Icon.Info size={16} /> {t('mobile.botMemory.offline')}{state.pending ? ` ${t('mobile.botMemory.pending')}` : ''}</p> : null}
              <Section footer={t('settings.bot.cMemoryHelp')}>
                {!lines.length && editing !== 'new' ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('ai.memory.empty')}</span></span></div> : null}
                {lines.map((l) => (editing === l.id ? <div key={l.id}>{editor(l.id)}</div> : (
                  <div key={l.id} className="nav-row static bot-memory-row">
                    <span className="nav-text">
                      <span className="nav-title selectable">{l.text}</span>
                      <span className="nav-sub">{l.by === 'bot' ? t('ai.memory.byBotTitle') : t('ai.memory.byMeTitle')} · {shortWhen(l.at)}</span>
                    </span>
                    <button type="button" className="icon-btn" aria-label={t('common.edit')} onClick={() => { haptic('tap'); setText(l.text); setEditing(l.id); }}><Icon.Edit size={18} /></button>
                    <Busy className="icon-btn" aria-label={t('ai.memory.erase')} onError={fail} onClick={() => save('remove', l.id)}><Icon.Trash size={18} /></Busy>
                  </div>
                )))}
              </Section>
              {editing === 'new' ? editor('new') : (
                <div className="page-actions">
                  <button type="button" className="btn wide" onClick={() => { haptic('tap'); setText(''); setEditing('new'); }}><Icon.Plus size={18} />{t('ai.memory.add')}</button>
                </div>
              )}
            </>
          )}
    </Page>
  );
}
