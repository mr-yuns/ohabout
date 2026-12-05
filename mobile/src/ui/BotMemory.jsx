// 폰의 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): Mac 설정 › 봇 › 방 기억·작업 공간 패널과 같은 값을 보고 고쳐요.
//   BotMemoryRoomsPage  기억이 있는 채널·다이렉트 메시지 목록(설정 › 봇 › 봇 기억)
//   BotMemoryPage       한 곳의 기억(채널 기억·다이렉트 메시지 기억): 줄마다 [수정]·[지우기], [직접 적기]. 정보 화면에서도 들어와요.
// 저장은 다리(bridge/session.js)가 app/core/botMemoryStore.mjs 규칙으로 서버의 잠긴 값과 이 폰의 사본에 해요. 다른 기기가 바꾸면 알림으로 다시 그려요.
import React, { useEffect, useState } from 'react';
import { shortWhen } from '@app/lib/format.js';
import { BOT_MEMORY_ALL, BOT_MEMORY_EMPTY, BOT_MEMORY_HELP, botMemoryName } from '@core/botName.mjs';
import { MEMORY_TEXT_MAX } from '@core/botMemoryMerge.mjs';
import { Busy, Empty, Field, Header, Icon, NavRow, Section, errorText, haptic } from './parts.jsx';

function Page({ title, onBack, children }) {
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} />
      <div className="scroll grouped">{children}</div>
    </div>
  );
}

export function BotMemoryRoomsPage({ room, rooms = [], onOpen, onBack }) {
  const [list, setList] = useState(null); // null 불러오는 중 · { error } · [{ roomId, rev, updatedAt }]
  const load = () => room.botMemoryRooms().then(setList).catch((e) => setList({ error: errorText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const titleOf = (id) => rooms.find((r) => r.id === id)?.title || '나간 곳'; // 목록에 없는 방(나갔거나 보관함)
  return (
    <Page title={BOT_MEMORY_ALL} onBack={onBack}>
      <Section footer={BOT_MEMORY_HELP}>
        {!list ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">기억을 불러오는 중…</span></span></div>
          : list.error ? <NavRow title={list.error} value="다시 시도" onClick={() => { setList(null); void load(); }} />
            : !list.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">아직 기억이 없어요. 채널이나 다이렉트 메시지에서 내 봇을 부르면 봇이 정한 것을 기억해요.</span></span></div>
              : list.map((r) => <NavRow key={r.roomId} icon="Chat" tone="t4" title={titleOf(r.roomId)} value={shortWhen(r.updatedAt)} onClick={() => onOpen(r.roomId)} />)}
      </Section>
    </Page>
  );
}

// place: 그 방(방 목록 줄, kind·dm 으로 종류를 앎). 목록에 없으면(나갔거나 보관) 종류 없는 이름 "봇 기억".
export function BotMemoryPage({ room, roomId, title = '', place = null, toast, onBack }) {
  const [state, setState] = useState(null); // null 불러오는 중 · { error } · { lines, offline, pending }
  const [editing, setEditing] = useState(''); // 고치는 줄 번호('new' = 새 줄)
  const [text, setText] = useState('');
  useEffect(() => {
    let live = true;
    room.botMemory(roomId).then((r) => live && setState(r)).catch((e) => live && setState({ error: errorText(e) }));
    const changed = (x) => { if (live && x?.roomId === roomId) setState((s) => ({ ...(s && !s.error ? s : {}), lines: x.lines || [] })); };
    room.on('botMemory', changed);
    return () => { live = false; room.off('botMemory', changed); };
  }, [room, roomId]);
  const save = async (op, id = '', value = '') => {
    const r = await room.botMemoryEdit({ roomId, op, id, text: value });
    setState(r);
    setEditing('');
    setText('');
    haptic('ok');
    if (r.pending) toast?.('서버에 닿지 못해 이 폰에 남겨 두었어요. 연결되면 올려요.');
  };
  const fail = (e) => toast?.(errorText(e), 'error');
  const lines = state?.lines || [];
  const editor = (id) => (
    <div className="form-card bot-memory-edit">
      <Field label={id === 'new' ? '기억할 내용' : '내용 수정'}>
        <input value={text} maxLength={MEMORY_TEXT_MAX} placeholder="한 줄로 입력해 주세요" autoFocus onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="page-actions">
        <Busy className="btn primary wide" disabled={!text.trim()} onError={fail} onClick={() => save(id === 'new' ? 'add' : 'edit', id === 'new' ? '' : id, text.trim())}>저장</Busy>
        <button type="button" className="btn wide" onClick={() => setEditing('')}>취소</button>
      </div>
    </div>
  );
  return (
    <Page title={title ? `${title} ${botMemoryName(place)}` : botMemoryName(place)} onBack={onBack}>
      {!state ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">기억을 불러오는 중…</span></span></div>
        : state.error ? <Empty icon="Info" title="기억을 불러오지 못했어요">{state.error}</Empty>
          : (
            <>
              {state.offline ? <p className="inline-note" role="status"><Icon.Info size={16} /> 서버에 닿지 못해 이 폰에 저장된 것을 보여요.{state.pending ? ' 고친 것은 연결되면 올려요.' : ''}</p> : null}
              <Section footer={BOT_MEMORY_HELP}>
                {!lines.length && editing !== 'new' ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{BOT_MEMORY_EMPTY}</span></span></div> : null}
                {lines.map((l) => (editing === l.id ? <div key={l.id}>{editor(l.id)}</div> : (
                  <div key={l.id} className="nav-row static bot-memory-row">
                    <span className="nav-text">
                      <span className="nav-title selectable">{l.text}</span>
                      <span className="nav-sub">{l.by === 'bot' ? '봇이 기억함' : '직접 적음'} · {shortWhen(l.at)}</span>
                    </span>
                    <button type="button" className="icon-btn" aria-label="수정" onClick={() => { haptic('tap'); setText(l.text); setEditing(l.id); }}><Icon.Edit size={18} /></button>
                    <Busy className="icon-btn" aria-label="지우기" onError={fail} onClick={() => save('remove', l.id)}><Icon.Trash size={18} /></Busy>
                  </div>
                )))}
              </Section>
              {editing === 'new' ? editor('new') : (
                <div className="page-actions">
                  <button type="button" className="btn wide" onClick={() => { haptic('tap'); setText(''); setEditing('new'); }}><Icon.Plus size={18} />직접 적기</button>
                </div>
              )}
            </>
          )}
    </Page>
  );
}
