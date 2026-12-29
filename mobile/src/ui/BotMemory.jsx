// 폰의 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): Mac 설정 › 봇 › 방 기억·작업 공간 패널과 같은 값을 보고 고쳐요.
//   BotMemoryRoomsPage  기억이 있는 채널·다이렉트 메시지 목록(설정 › 봇 › 봇 기억)
//   BotMemoryPage       한 곳의 기억(채널 기억·다이렉트 메시지 기억): 줄을 누르면 고치기 시트, 왼쪽으로 밀면 삭제, [직접 적기]. 정보 화면에서도 들어와요.
//                       삭제는 묻지 않고 바로 하고, 알림 줄의 [되돌리기]로 지운 줄을 같은 내용으로 다시 넣어요(C-009, Mac 과 같음).
// 저장은 다리(bridge/session.js)가 app/core/botMemoryStore.mjs 규칙으로 서버의 잠긴 값과 이 폰의 사본에 해요. 다른 기기가 바꾸면 알림으로 다시 그려요.
import React, { useEffect, useRef, useState } from 'react';
import { shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { botMemoryName } from '@core/botName.mjs';
import { MEMORY_TEXT_MAX } from '@core/botMemoryMerge.mjs';
import { useRowGuard } from '@app/lib/rowGuard.js';
import { LeaveAsk } from './leaveAsk.jsx';
import { SwipeRow } from './SwipeRow.jsx';
import { AutoTextarea, Busy, ErrorState, Header, Icon, NavRow, NotLoadedRow, Section, Sheet, errorText, haptic, usePull } from './parts.jsx';
import './botMemory.css';

const ERASE = [{ id: 'erase', icon: 'Trash', tone: 'danger', label: 'ai.memory.erase' }];

// onPull: 아래로 당겨 새로고침(U-119). 실패하면 던지고, 보이던 기억은 그대로 둬요(실패는 짧은 알림 줄).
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
  const load = () => room.botMemoryRooms().then(setList).catch((e) => setList({ error: e }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const titleOf = (id) => rooms.find((r) => r.id === id)?.title || t('mobile.botMemory.left'); // 목록에 없는 방(나갔거나 보관함)
  return (
    <Page title={t('settings.bot.cMemory')} onBack={onBack} onPull={() => room.botMemoryRooms().then(setList)}>
      <Section footer={t('settings.bot.cMemoryHelp')}>
        {!list ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.botMemory.loading')}</span></span></div>
          : list.error ? <NotLoadedRow error={list.error} onRetry={load} />
            : !list.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('mobile.botMemory.empty')}</span></span></div>
              : list.map((r) => { const place = rooms.find((x) => x.id === r.roomId); return <NavRow key={r.roomId} icon={place?.dm ? 'Dm' : 'Channels'} tone="mono" title={titleOf(r.roomId)} sub={place ? botMemoryName(place, t) : ''} value={shortWhen(r.updatedAt)} onClick={() => onOpen(r.roomId)} />; })}
      </Section>
    </Page>
  );
}

// place: 그 방(방 목록 줄, kind·dm 으로 종류를 앎). 목록에 없으면(나갔거나 보관) 종류 없는 이름 "봇 기억".
export function BotMemoryPage({ room, roomId, title = '', place = null, toast, onBack, initial = null }) {
  const { t } = useT();
  const [state, setState] = useState(initial); // null 불러오는 중 · { error } · { lines }
  const [editing, setEditing] = useState(''); // 고치는 줄 번호('new' = 새 줄)
  const [text, setText] = useState('');
  useEffect(() => {
    let live = true;
    room.botMemory(roomId).then((r) => live && setState(r)).catch((e) => live && setState({ error: e }));
    const changed = (x) => { if (live && x?.roomId === roomId) setState((s) => ({ ...(s && !s.error ? s : {}), lines: x.lines || [] })); };
    room.on('botMemory', changed);
    return () => { live = false; room.off('botMemory', changed); };
  }, [room, roomId]);
  const shownRoom = useRef(roomId); // 되돌리기가 끝났을 때 이 화면이 아직 그 방을 보이는지
  shownRoom.current = roomId;
  const fail = (e) => toast?.(errorText(e), 'bad');
  // 지운 줄 되살리기(알림 줄의 [되돌리기]): 지우기 전에 받아 둔 줄을 그대로 보내요(Mac 과 같은 규칙, core/botMemoryMerge.mjs restoreLine).
  const restore = async (line) => {
    try {
      const r = await room.botMemoryEdit({ roomId, op: 'restore', line });
      if (shownRoom.current === roomId) setState(r);
      haptic('ok');
    } catch (e) { toast?.(errorText(e, t('ai.memory.undoFailed')), 'bad'); }
  };
  const save = async (op, id = '', value = '') => {
    const gone = op === 'remove' ? (state?.lines || []).find((l) => l.id === id) : null;
    const r = await room.botMemoryEdit({ roomId, op, id, text: value });
    setState(r);
    if (op !== 'remove' || id === editing) { setEditing(''); setText(''); } // 다른 줄을 지워도 적던 글은 그대로
    haptic('ok');
    // 삭제: 알림 줄에 [되돌리기]. 끊긴 동안 바꾼 것(r.pending)은 이 폰에 저장됐고 붙으면 저절로 올라가서 따로 말하지 않아요(D-24, Mac 과 같음).
    if (gone) toast?.(t('ai.memory.erased'), '', 0, { label: t('ai.memory.undo'), onClick: () => { void restore(gone); } });
  };
  const lines = state?.lines || [];
  // 고치던 줄이 다른 기기에서 지워졌으면 적던 글은 새 줄로 남겨요
  const at = editing && !lines.some((l) => l.id === editing) ? 'new' : editing;
  const was = lines.find((l) => l.id === at)?.text || '';
  const line = text.replace(/\s+/g, ' ').trim(); // 기억은 한 줄씩이에요
  const guard = useRowGuard(state?.lines ? lines.map((l) => l.id).join(' ') : null); // 이어서 눌러 올라온 다음 기억까지 삭제하지 않게
  // 당기면 기억을 다시 받아요. 받지 못하면 던져서 보이던 줄은 그대로 두고 짧은 알림 줄로 알려요(오류 화면이었으면 받은 것으로 바꿔요).
  const reload = () => room.botMemory(roomId).then(setState);
  return (
    <Page title={title ? `${title} ${botMemoryName(place, t)}` : botMemoryName(place, t)} onBack={onBack} onPull={reload}>
      {!state ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.botMemory.loading')}</span></span></div>
        : state.error ? <ErrorState error={state.error} onRetry={() => reload().catch((e) => { if (shownRoom.current === roomId) setState({ error: e }); })} />
          : (
            <>
              <Section guard={guard}>
                {!lines.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('ai.memory.empty')}</span></span></div> : null}
                {lines.length ? (
                  <ul className="bot-memory-list">
                    {lines.map((l) => (
                      <SwipeRow key={l.id} id={`memory-${l.id}`} className="bot-memory-li" trail={ERASE} onAct={() => { save('remove', l.id).catch(fail); }}>
                        <button type="button" className="nav-row bot-memory-row" onClick={() => { haptic('tap'); setText(l.text); setEditing(l.id); }}>
                          <span className="nav-text">
                            <span className="nav-title">{l.text}</span>
                            <span className="nav-sub">{l.by === 'bot' ? t('ai.memory.byBotTitle') : t('ai.memory.byMeTitle')} · {shortWhen(l.at)}</span>
                          </span>
                        </button>
                      </SwipeRow>
                    ))}
                  </ul>
                ) : null}
              </Section>
              <div className="page-actions">
                <button type="button" className="btn wide" onClick={() => { haptic('tap'); setText(''); setEditing('new'); }}><Icon.Plus size={18} />{t('ai.memory.add')}</button>
              </div>
            </>
          )}
      {/* 고치기·직접 적기 시트(DP-104, 내 메모와 같은 방식). 적던 글은 시트가 닫기 전에 물어 지켜요 */}
      <Sheet open={!!at} onClose={() => setEditing('')} title={at === 'new' ? t('ai.memory.add') : t('mobile.botMemory.editLabel')}>
        {at ? <>
          <LeaveAsk dirty={line !== was} />
          <label className="field row-rename">
            <span className="sr-only">{t('ai.memory.label')}</span>
            <AutoTextarea value={text} rows={3} maxLength={MEMORY_TEXT_MAX} placeholder={t('mobile.botMemory.placeholder')} autoFocus={at === 'new'} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="sheet-actions">
            {at === 'new' ? <button type="button" className="btn text lg" onClick={() => setEditing('')}>{t('common.cancel')}</button>
              : <Busy className="btn text lg danger" onError={fail} onClick={() => save('remove', at)}>{t('ai.memory.erase')}</Busy>}
            <Busy className="btn primary lg" disabled={!line || line === was} onError={fail} onClick={() => save(at === 'new' ? 'add' : 'edit', at === 'new' ? '' : at, line)}>{t('common.save')}</Busy>
          </div>
        </> : null}
      </Sheet>
    </Page>
  );
}
