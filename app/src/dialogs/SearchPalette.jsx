import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Avatar, Icon, Kbd, LoadingText, RoomTile, useEscape, useFocusTrap } from '../ui.jsx';
import { useSlideThumb } from '../lib/slideThumb.js';
import { menuDismissedBy } from '../lib/menuNav.js';
import { leave } from '../lib/motion.js';
import { shortWhen } from '../lib/format.js';
import { findQueryMatch, matchesQuery } from '../../electron/choseong.mjs';
import { plainPreview } from '../../electron/plainText.mjs';
import { sentenceLines } from '../lib/lines.js';
import { spaceTag } from '../lib/spaceGroups.js';
import { HISTORY_FILLING } from '../lib/historyText.js';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, filterPayload, hasFilter } from '../lib/searchFilters.js';
import { UserSearch } from './RoomDialogs.jsx';
import { authorLabelOf } from '../../core/botName.mjs';
import { thisRoom } from '../../core/roomTerms.mjs';
import { topBarCols, paletteBox } from '../lib/topBar.js';
import { askState, ASK_EXAMPLES } from '../lib/askAvailable.js';

// ↵ 로 일어나는 일(아래 동작 줄): 대화는 열고, 메시지는 그 자리로(스레드 댓글이면 스레드를 엶)
const ROOM_GROUP_MAX = 8; // ⌘K 방 묶음(채널·다이렉트 메시지)마다 보이는 줄 수
const ROOM_IDLE_MAX = { channel: 4, dm: 3 }; // 입력 전에는 묶음마다 이만큼만(찾을 말을 쓰면 위 값까지)
// 맨 아래 "할 수 있는 일": 입력이 없으면 앞의 3개, 있으면 이름·낱말이 맞는 4개까지(onAction 의 키와 같음)
const ACTIONS = [
  { id: 'newRoom', label: '새 채널 만들기', kw: '채널 만들기 새', Ic: Icon.Plus, keys: '⌘N' },
  { id: 'newTask', label: '작업 맡기기', kw: '에이전트 작업 맡기 새 작업', Ic: Icon.Bot, keys: '⌘⇧N' },
  { id: 'dm', label: '다이렉트 메시지 보내기', kw: '메시지 사람 dm', Ic: Icon.Dm },
  { id: 'theme', label: '밝게·어둡게 바꾸기', kw: '테마 밝기 어둡게 다크', Ic: Icon.Moon, keys: '⌘⇧L' },
  { id: 'settings', label: '설정 열기', kw: '설정', Ic: Icon.Gear, keys: '⌘,' },
];
const actionOf = (it) => (it.type === 'ask' ? 'AI에게 묻기' : it.type === 'act' ? '실행' : it.type === 'room' ? (it.r.dm ? '다이렉트 메시지 열기' : '채널 열기') : it.m.threadId ? '스레드에서 보기' : '메시지로 이동');

function highlight(text, q) {
  const match = findQueryMatch(text, q);
  if (!match) return text;
  return <>{text.slice(0, match.start)}<mark>{text.slice(match.start, match.end)}</mark>{text.slice(match.end)}</>;
}

// 찾는 말 앞뒤만 잘라서 보여 줍니다(Markdown 기호는 걷어 냄).
function around(body, q) {
  const flat = plainPreview(body).replace(/\s+/g, ' ');
  const match = findQueryMatch(flat, q);
  const i = match?.start ?? 0;
  const end = match?.end ?? i + q.length;
  const start = Math.max(0, i - 24);
  return (start > 0 ? '…' : '') + flat.slice(start, Math.max(start + 110, end));
}

// ⌘K: 방 이름과 메시지를 한 번에 찾습니다.
// 팀 공간을 보는 중에는 그 공간 안에서만, 전체 공간을 보는 중에는 내가 속한 모든 공간에서 찾습니다(속하지 않은 공간의 방은 서버가 주지 않습니다).
// 방 이름은 받아 둔 방 목록에서 찾습니다. 메시지는 메인 프로세스(window.room.searchMessages)가 이 Mac 에 받아 푼 글에서 찾아 줍니다
// (방 서버는 잠긴 본문을 읽을 수 없어 글을 찾아 주지 못합니다). 내가 참여한 방의 글만 나오고, 오래된 글은 뒤에서 차례로 받는 중일 수 있습니다.
// 결과 한 줄의 모양: { id, roomId, threadId, authorName, authorIsAi, roomTitle, body, createdAt } (body 는 찾은 말 앞뒤만 잘라 온 것)
// 거르기 칩(Slack 의 from:·before:/after:·has: 에 해당, lib/searchFilters.js): 보낸 사람·기간·종류를 칩으로 고르고, 칩만 골라도(검색어 없이) 메시지를 찾습니다.
// 거르기도 메인 프로세스가 이 Mac 의 색인에서 합니다. 스레드에서 찾기에는 칩이 없습니다.
// 위 막대의 입력창 칸이 있는 창(sideW·winW 를 받음)에서는 그 칸의 왼쪽·위에서 이어 펼칩니다(lib/topBar.js paletteBox).
// AI에게 묻기를 쓸 수 있는지(window.room.askStatus): 열 때마다 새로 읽고, 직전 값을 남겨 둬 줄이 늦게 나타나며 아래가 밀리지 않게 해요.
let lastAsk = null;
export default function SearchPalette({ rooms, space, spaces = [], connected = true, onClose, onOpen, threadScope = null, roomScope = null, sideW = 0, winW = 0, onAction = null, onAsk = null, onAgents = null, onSafety = null }) {
  const [askStatus, setAskStatus] = useState(lastAsk);
  useEffect(() => {
    let alive = true;
    window.room.askStatus?.().then((st) => { lastAsk = st; if (alive) setAskStatus(st); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [q, setQ] = useState('');
  // 채널에서 찾기(⌘F): 그 채널의 메시지만 찾습니다. 입력칸 앞의 채널 칩을 지우면(× 또는 빈 칸에서 Backspace) 전체 검색으로 넓힙니다.
  const [inRoom, setInRoom] = useState(!!roomScope);
  const input = useRef(null);
  const listId = useId(); // 스크린 리더: 입력칸(combobox)이 결과 목록(listbox)과 ↑↓로 고른 줄을 가리킴
  const widen = () => { setInRoom(false); input.current?.focus(); };
  const [found, setFound] = useState(null);
  const [prepared, setPrepared] = useState(null);
  const [prepareAttempt, setPrepareAttempt] = useState(0);
  const [searching, setSearching] = useState(false);
  const [pick, setPick] = useState(0);
  const [status, setStatus] = useState(null); // { filling, messages, saved }: 지난 글을 아직 받는 중인지, 찾을 수 있는 글 수
  const [retry, setRetry] = useState(0);
  const [person, setPerson] = useState(null); // 보낸 사람 칩: { id, name }
  const [period, setPeriod] = useState(''); // 기간 칩: today | week | month
  const [kind, setKind] = useState(''); // 종류 칩: question | decision | file | ai
  const [picking, setPicking] = useState(false); // 보낸 사람을 고르는 목록을 펼쳤는지(Esc 는 이 목록부터 닫음)
  useEscape(() => { setPicking(false); input.current?.focus(); }, picking, 1);
  const listRef = useRef(null);
  const box = useRef(null);
  useEscape(onClose);
  useFocusTrap(box); // 포커스를 창 안에 두고, 닫히면 열었던 곳으로 돌려줍니다.
  // 닫힐 때 다른 대화상자처럼 부드럽게 줄어들며 사라집니다(lib/motion.js).
  React.useLayoutEffect(() => { const el = box.current?.parentElement; return () => leave(el, 'overlay'); }, []);
  const query = q.trim();
  const filters = { person, period, kind };
  const filtered = !threadScope && hasFilter(filters);
  // 메시지는 두 글자 이상의 검색어나 거르기 칩이 있을 때 찾습니다. 같은 검색어·칩의 결과인지는 key 로 봅니다.
  const text = query.length >= 2 ? query : '';
  const searchable = !!text || filtered;
  const roomId = threadScope?.roomId;
  const rootId = threadScope?.rootId;
  const scope = rootId ? { roomId, rootId } : inRoom ? { roomId: roomScope.roomId, room: true } : undefined;
  const searchSpaceId = !scope && space && !space.isDefault ? space.id : null;
  const scopeKey = JSON.stringify([searchSpaceId, scope?.roomId, scope?.rootId]);
  const key = JSON.stringify([text, person?.id || 0, period, kind, scopeKey]);
  const tagOf = (r) => (space?.isDefault ? spaceTag(r, spaces) : ''); // 전체 공간에서만, 팀 공간의 방에 공간 이름을 붙입니다.

  // 새 검색어의 결과가 오기 전(입력 직후 첫 그림 포함)은 검색 중입니다. 렌더하는 중에 정해야 한 프레임이라도 "결과가 없어요"가 보이지 않습니다.
  const pending = searchable && !prepared?.denied && found?.key !== key;
  // 같은 범위의 직전 결과는 잠시 보여 주되, 새 결과가 오기 전에는 선택할 수 없습니다.
  const hits = searchable && found?.scopeKey === scopeKey && !prepared?.denied ? found.hits : [];
  const selectableHits = pending ? [] : hits;
  const failed = found?.key === key ? found.error : '';
  useEffect(() => {
    let active = true;
    setPrepared(null);
    if (!rootId || !connected) return;
    window.room.prepareThreadSearch(roomId, rootId)
      .then(result => { if (active) setPrepared({ partial: result.partial }); })
      .catch(e => { if (active) setPrepared({ error: e.message, denied: ['not_member','forbidden','no_message','no_room','unauthorized','session_changed'].includes(e.code) }); });
    return () => { active = false; };
  }, [rootId, roomId, connected, prepareAttempt]);

  useEffect(() => {
    if (!searchable || prepared?.denied) {
      setFound(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      // 기간 칩의 시작 시각은 찾을 때마다 지금 시각으로 셉니다.
      window.room.searchMessages(text, searchSpaceId, scope, filtered ? filterPayload(filters) : undefined)
        .then(results => { if (alive) setFound({ key, scopeKey, hits: Array.isArray(results) ? results : [] }); })
        .catch(e => { if (alive) setFound({ key, scopeKey, hits: [], error: e.message }); })
        .finally(() => alive && setSearching(false));
    }, 200);
    return () => { alive = false; clearTimeout(t); };
  }, [key, prepared, retry]);

  // 찾기 창을 열 때와 결과가 바뀔 때, 지난 글 받기가 어디쯤인지 읽어 안내에 씁니다.
  useEffect(() => {
    if (rootId) return;
    let alive = true;
    window.room.searchStatus?.().then((st) => alive && setStatus(st)).catch(() => {});
    return () => { alive = false; };
  }, [found, rootId]);

  useEffect(() => {
    if (!rootId) return;
    return window.room.onEvent(message => {
      if (message.type !== 'event' || message.roomId !== roomId || !['message.created','message.updated'].includes(message.event)) return;
      const m = message.data;
      if (m?.id !== rootId && m?.threadId !== rootId) return;
      // 고치거나 삭제한 이전 문구를 Enter로 선택할 수 없게 하고, 새 본문으로 다시 찾습니다.
      setFound(last => last ? { ...last, hits: last.hits.filter(hit => hit.id !== m.id) } : last);
      setRetry(n => n + 1);
    });
  }, [roomId, rootId]);

  // 방 줄은 두 묶음(채널 · 다이렉트 메시지, 왼쪽 목록과 같게). 묶음마다 ROOM_GROUP_MAX 줄까지, 넘치면 묶음 아래 "n개 더".
  const roomGroups = useMemo(() => {
    if (threadScope || inRoom || filtered) return []; // 거르기 칩은 메시지에만 씁니다. 고르면 채널 줄은 보이지 않습니다.
    const list = query ? rooms.filter((r) => matchesQuery(r.title, query)) : rooms;
    return [
      { id: 'channel', label: '채널', what: '채널이', all: list.filter((r) => !r.dm) },
      { id: 'dm', label: '다이렉트 메시지', what: '다이렉트 메시지가', all: list.filter((r) => r.dm) },
    ].map((g) => ({ ...g, hits: g.all.slice(0, query ? ROOM_GROUP_MAX : ROOM_IDLE_MAX[g.id]), extra: query ? Math.max(0, g.all.length - ROOM_GROUP_MAX) : 0 }))
      .filter((g) => g.hits.length);
  }, [rooms, query, threadScope, inRoom, filtered]);
  const roomHits = roomGroups.flatMap((g) => g.hits);

  // AI 줄(켜져 있을 때만, 맨 위·기본 선택) → 채널·다이렉트 메시지 → 메시지 → 할 수 있는 일. 줄을 고르는 순서도 이 차례예요.
  const box0 = sideW && winW ? (() => { const c = topBarCols(sideW, winW); return paletteBox(c.cmdLeft, c.cmdWidth); })() : null;
  const global = !threadScope && !inRoom;
  const askMode = global && onAsk ? askState(askStatus) : 'off';
  const asks = askMode === 'on' ? (query ? [query] : ASK_EXAMPLES) : [];
  const acts = global && onAction && !filtered ? ACTIONS.filter((a) => (box0 || a.id !== 'newTask') && (!query || a.label.includes(query) || a.kw.includes(query))).slice(0, query ? 4 : 3) : [];
  const items = [
    ...asks.map((text) => ({ key: `a${text}`, type: 'ask', text })),
    ...roomHits.map((r) => ({ key: `r${r.id}`, type: 'room', r })),
    ...selectableHits.map((m) => ({ key: `m${m.id}`, type: 'msg', m })),
    ...acts.map((a) => ({ key: `x${a.id}`, type: 'act', a })),
  ];
  useEffect(() => setPick(0), [key, hits.length, query]);
  // 고른 줄 바탕은 줄마다 그리지 않고 표시 하나가 미끄러져 옮겨 가요(lib/slideThumb.js, shell.css 의 .slide-thumb.pal).
  useSlideThumb(listRef, { item: '.palette-item.on', variant: 'pal' });
  useEffect(() => {
    listRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [pick]);

  function choose(it) {
    if (!it) return;
    if (it.type === 'ask') onAsk?.(it.text, box0, askStatus);
    else if (it.type === 'act') onAction?.[it.a.id]?.();
    else if (it.type === 'room') onOpen(it.r.id);
    else onOpen(it.m.roomId, it.m.id, it.m.threadId); // 스레드 댓글이면 원글로 가서 스레드를 엽니다.
  }

  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Backspace' && inRoom && !q) { e.preventDefault(); widen(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) setPick((i) => (i + 1) % items.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) setPick((i) => (i - 1 + items.length) % items.length); }
    if (e.key === 'Enter') { e.preventDefault(); choose(items[pick]); }
  }

  const loadingNow = searching || pending || (rootId && connected && !prepared);
  let index = asks.length - 1;
  return (
    <div className={`overlay top${box0 ? ' pinned' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !menuDismissedBy(e.nativeEvent)) onClose(); }}>
      <div className={`palette${threadScope ? ' thread-search-palette' : ''}`} style={box0 ? { left: box0.left, top: box0.top, width: box0.width } : undefined} ref={box} role="dialog" aria-modal="true" aria-label={threadScope ? '스레드에서 찾기' : inRoom ? '메시지 찾기' : '검색'}>
        <div className="palette-input">
          <Icon.Search size={18} />
          {inRoom && <span className="scope-chip">{roomScope.title}<button type="button" aria-label="전체에서 검색" title="전체에서 검색" onClick={widen}><Icon.Close size={12} /></button></span>}
          <input ref={input} autoFocus role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={listId} aria-activedescendant={items.length && !picking ? `${listId}-${pick}` : undefined} value={q} placeholder={threadScope ? '이 스레드에서 원문 또는 답글 검색' : inRoom ? '메시지 검색' : '무엇이든 묻거나 찾기'} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} aria-label={threadScope ? '스레드 검색어' : inRoom ? '메시지 검색어' : '검색어'} />
          {!threadScope && !inRoom && space && !space.isDefault && <span className="space-tag">{space.name}</span>}
          <kbd>esc</kbd>
        </div>
        {!threadScope && (
          // 거르기 칩: 같은 칩을 다시 누르면 풀립니다. 보낸 사람은 고른 사람 칩을 누르면 풀립니다.
          <div className="palette-more chip-choice" role="group" aria-label="검색 필터">
            {person
              ? <button type="button" className="choice on" aria-pressed="true" title="보낸 사람 필터 지우기" aria-label={`보낸 사람 ${person.name} 필터 지우기`} onClick={() => setPerson(null)}>{`${person.name} ×`}</button>
              : <button type="button" className={`choice dashed${picking ? ' on' : ''}`} aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{<Icon.Person size={13} />}보낸 사람<Icon.Down size={11} /></button>}
            {SEARCH_PERIODS.map((p) => <button key={p.id} type="button" className={`choice${period === p.id ? ' on' : ''}`} aria-pressed={period === p.id} onClick={() => setPeriod(period === p.id ? '' : p.id)}>{p.label}</button>)}
            {SEARCH_KINDS.map((k) => <button key={k.id} type="button" className={`choice${kind === k.id ? ' on' : ''}`} aria-pressed={kind === k.id} onClick={() => setKind(kind === k.id ? '' : k.id)}>{k.label}</button>)}
          </div>
        )}
        {picking && (
          // 보낸 사람 고르기: 사람 찾기는 다른 창과 같이 서버의 사람 목록(지금 워크스페이스)에서 합니다. 메시지 거르기는 이 Mac 의 색인에서 합니다.
          <div className="palette-list">
            <UserSearch autoFocus spaceId={space && !space.isDefault ? space.id : undefined} placeholder="보낸 사람 이름이나 이메일로 검색" emptyText="선택할 수 있는 사람이 없어요."
              renderAction={(u) => <button type="button" className="choice" onClick={() => { setPerson({ id: u.id, name: u.name }); setPicking(false); input.current?.focus(); }}>선택</button>} />
          </div>
        )}
        <div className="palette-list" ref={listRef} id={listId} role="listbox" aria-label="검색 결과" hidden={picking}>
          {askMode === 'noagent' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">에이전트를 연결하면 AI에게 물어볼 수 있어요</span><button type="button" className="btn sm" onClick={() => onAgents?.()}>에이전트 연결</button></div>}
          {askMode === 'check' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{askStatus?.agent?.name}로 물어보려면 먼저 안전 실행 확인이 필요해요</span><button type="button" className="btn sm" onClick={() => onSafety?.()}>확인하러 가기</button></div>}
          {askMode === 'blocked' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{askStatus?.reason || `${askStatus?.agent?.name}는 묻지 않고 인터넷을 쓸 수 있어 AI에게 묻기에 사용하지 않아요`}</span><button type="button" className="btn sm" onClick={() => onAgents?.()}>기본 에이전트 바꾸기</button></div>}
          {asks.length > 0 && <div className="palette-label">{query ? 'AI에게 묻기' : 'AI에게 이렇게 물어볼 수 있어요'}</div>}
          {asks.map((text, i) => (
            <button key={text} role="option" id={`${listId}-${i}`} aria-selected={pick === i} tabIndex={-1} className={`palette-item${pick === i ? ' on' : ''}`} onMouseMove={() => setPick(i)} onClick={() => choose({ type: 'ask', text })}>
              <span className="palette-tile ask" aria-hidden="true"><Icon.Spark size={15} /></span>
              <span className="palette-main"><span className="palette-title">{query ? `AI에게 묻기 · ‘${text}’` : text}</span>{query && askStatus?.agent && <span className="palette-asksub">{askStatus.agent.name}가 이 Mac에서 답해요</span>}</span>
            </button>
          ))}
          {roomGroups.map((g) => (
            <React.Fragment key={g.id}>
              <div className="palette-label">{g.label}</div>
              {g.hits.map((r) => {
                index += 1;
                const i = index;
                return (
                  <button key={r.id} role="option" id={`${listId}-${i}`} aria-selected={pick === i} tabIndex={-1} className={`palette-item${pick === i ? ' on' : ''}`} onMouseMove={() => setPick(i)} onClick={() => choose({ type: 'room', r })}>
                    {r.dm ? <span className="palette-face" aria-hidden="true"><Avatar id={r.dm.userId} name={r.dm.name || r.title} size="sm" /></span> : <span className="palette-face"><RoomTile id={r.id} title={r.title} size={26} /></span>}
                    <span className="palette-main"><span className="palette-title">{highlight(r.title, query)}{tagOf(r) && <span className="space-tag">{tagOf(r)}</span>}</span></span>
                    {!r.dm && <span className="palette-meta">{`${r.memberCount}명`}</span>}
                  </button>
                );
              })}
              {g.extra > 0 && <div className="palette-more">{sentenceLines(`${g.what} ${g.extra}개 더 있어요. 이름을 더 입력해 주세요.`)}</div>}
            </React.Fragment>
          ))}
          {failed && searchable && <div className="palette-more warn">{sentenceLines(`메시지는 찾지 못했어요. ${connected ? failed : '서버와 연결이 끊겨 있어요.'}`)} <button type="button" className="link-btn" onClick={() => setRetry((value) => value + 1)}>다시 시도</button></div>}
          {hits.length > 0 && <div className="palette-label">메시지</div>}
          {hits.map((m) => {
            index += 1;
            const i = index;
            return (
              <button key={m.id} role="option" id={`${listId}-${i}`} disabled={pending} aria-selected={!pending && pick === i} tabIndex={-1} className={`palette-item two${!pending && pick === i ? ' on' : ''}`} onMouseMove={pending ? undefined : () => setPick(i)} onClick={() => choose({ type: 'msg', m })}>
                <span className="palette-face" aria-hidden="true">{m.authorIsAi ? <Avatar ai size="sm" /> : <Avatar id={m.authorId} name={m.authorName} size="sm" />}</span>
                <span className="palette-main">
                  <span className="palette-meta-line"><b>{authorLabelOf(m)}</b>{!threadScope && !inRoom && <><span className="palette-room"><RoomTile id={m.roomId} title={m.roomTitle} size={12} />{m.roomTitle}</span>{tagOf(rooms.find((r) => r.id === m.roomId)) && <span className="space-tag">{tagOf(rooms.find((r) => r.id === m.roomId))}</span>}</>}{threadScope ? <span className="palette-reply">{m.threadId ? '답글' : '원문'}</span> : m.threadId ? <span className="palette-reply">↳ 스레드</span> : null}<time>{shortWhen(m.createdAt)}</time></span>
                  <span className="palette-snippet">{highlight(around(m.body, text), text)}</span>
                </span>
              </button>
            );
          })}
          {hits.length >= 40 && <div className="palette-more">{sentenceLines(threadScope ? '최근 결과 40건만 보여요. 검색어를 더 자세히 입력해 주세요.' : '최근 40건만 보여요. 검색어를 더 자세히 입력해 주세요.')}</div>}
          {!searchable && !prepared?.denied && <div className="palette-more hint" role="status"><Icon.Info size={13} />{inRoom ? `두 글자 이상 입력하면 ${thisRoom(rooms.find((r) => r.id === roomScope?.roomId), '의')} 메시지를 검색해요.` : '두 글자 이상 입력하면 메시지 내용도 검색해요.'}</div>}
          {searchable && loadingNow && items.length === acts.length && !failed && !prepared?.denied && <div className="palette-empty" role="status"><LoadingText text="검색하는 중" /></div>}
          {searchable && !loadingNow && hits.length === 0 && !failed && !prepared?.denied && <div className="palette-empty none" role="status"><Icon.Search size={20} />{sentenceLines(`‘${[text, filterLabel(filters)].filter(Boolean).join(' · ')}’에 맞는 결과가 없어요.${!threadScope && status && !status.saved ? ' 앱을 켠 뒤 받은 메시지만 검색해요.' : ''}`)}</div>}
          {rootId && connected && !prepared && <div className="palette-more" role="status"><LoadingText text="이 스레드의 이전 답글을 확인하는 중" /></div>}
          {rootId && !connected && <div className="palette-more" role="status">오프라인이에요. 이 Mac에 받은 내용에서 찾아요.</div>}
          {rootId && prepared?.partial && <div className="palette-more" role="status">이 Mac에서 읽을 수 있는 원문과 답글만 검색했어요.</div>}
          {rootId && prepared?.error && <div className="palette-more warn" role="alert">{sentenceLines(prepared.error)} <button type="button" className="link-btn" onClick={() => setPrepareAttempt(n => n + 1)}>답글 다시 확인</button></div>}
          {!rootId && status?.filling && <div className="palette-more" role="status">{sentenceLines(HISTORY_FILLING)}</div>}
          {acts.length > 0 && <div className="palette-label">할 수 있는 일</div>}
          {acts.map((a, n) => {
            const i = items.length - acts.length + n; // 메시지를 찾는 중(줄이 있어도 고를 수 없음)에도 고르는 순서가 어긋나지 않게
            return (
              <button key={a.id} role="option" id={`${listId}-${i}`} aria-selected={pick === i} tabIndex={-1} className={`palette-item${pick === i ? ' on' : ''}`} onMouseMove={() => setPick(i)} onClick={() => choose({ type: 'act', a })}>
                <span className="palette-tile" aria-hidden="true"><a.Ic size={14} /></span>
                <span className="palette-main"><span className="palette-title">{a.label}</span></span>
                {a.keys && <Kbd keys={a.keys} />}
              </button>
            );
          })}
        </div>
        {/* 아래 동작 줄: 왼쪽은 ohabout 표시, 오른쪽은 지금 고른 줄에서 ↵ 를 누르면 일어나는 일 */}
        <div className="palette-foot">
          <span className="palette-brand"><i className="palette-mark" aria-hidden="true" />ohabout</span>
          {text && hits.length > 0 && <span className="palette-count">{`메시지 ${hits.length}건`}</span>}
          <span><Kbd keys="↑" /><Kbd keys="↓" />이동</span>
          {items[pick] && !picking && <><i className="palette-sep" aria-hidden="true" /><span className="palette-act"><b>{actionOf(items[pick])}</b><Kbd keys="↵" /></span></>}
        </div>
      </div>
    </div>
  );
}
