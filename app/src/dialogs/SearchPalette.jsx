import { BRAND_NAME } from '../../core/brand.mjs';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Avatar, FailRetry, Icon, Kbd, LoadingText, RoomTile, useEscape, useFocusTrap } from '../ui.jsx';
import { useSlideThumb } from '../lib/slideThumb.js';
import { menuDismissedBy } from '../lib/menuNav.js';
import { leave } from '../lib/motion.js';
import { shortWhen } from '../lib/format.js';
import { findQueryMatch, matchesQuery } from '../../electron/choseong.mjs';
import { plainPreview } from '../../electron/plainText.mjs';
import { sentenceLines } from '../lib/lines.js';
import { spaceTag } from '../lib/spaceGroups.js';
import { historyFilling } from '../lib/historyText.js';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, filterPayload, hasFilter } from '../lib/searchFilters.js';
import { UserSearch } from './RoomDialogs.jsx';
import { authorLabelOf } from '../../core/botName.mjs';
import { thisRoom } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow, i18nFor, koT } from '../../core/i18n/index.mjs';
import { l10nLang, messageText } from '../../core/l10n.mjs';
import { topBarCols, paletteBox } from '../lib/topBar.js';
import { askState, askExamples } from '../lib/askAvailable.js';
import { agentIconOf, agentNameOf, platformSearchKeys } from '../lib/agentCatalog.js';
import { PAL_AGENT_IDLE, PAL_AGENT_SCOPED, agentGroup, botGroup, contentSearchOn, pickAt } from '../lib/paletteGroups.js';
import { folderName, historyAgent, sessionName } from '../lib/soloList.js';
import { svcBotWord } from '../lib/serviceBots.js';
import { useBusyState } from '../lib/busyBar.js';
import { SHOW_DELAY_MS, useShownWhile } from '../lib/loadPhase.js';
import AgentIcon from '../components/AgentIcon.jsx';
import { SvcAvatar } from '../components/ServiceBotParts.jsx';

// ↵ 로 일어나는 일(아래 동작 줄): 대화는 열고, 메시지는 그 자리로(스레드 댓글이면 스레드를 엶)
const ROOM_GROUP_MAX = 8; // ⌘K 방 묶음(채널·다이렉트 메시지)마다 보이는 줄 수
const ROOM_IDLE_MAX = { channel: 4, dm: 3 }; // 입력 전에는 묶음마다 이만큼만(찾을 말을 쓰면 위 값까지)
// 맨 아래 "할 수 있는 일": 입력이 없으면 앞의 3개, 있으면 이름·낱말이 맞는 4개까지(onAction 의 키와 같음)
// label·kw 는 읽을 때 풀어요(언어를 바꾸면 곧바로 따라가게).
const LABEL_OF = { bookmarks: 'nav.list.bookmarks' }; // 다른 곳과 같은 이름을 쓰는 항목(북마크 창 입구, U-016)
// 에이전트 연결은 모든 플랫폼 이름으로도 찾아져요(platformSearchKeys, 사전에 이름을 적어 두지 않음)
const KW_EXTRA = { connectAgent: platformSearchKeys };
const action = (id, Ic, keys) => ({ id, Ic, keys, get label() { return tNow(LABEL_OF[id] || `nav.search.act.${id}`); }, get kw() { return [tNow(`nav.search.kw.${id}`), KW_EXTRA[id]?.()].filter(Boolean).join(' '); } });
const ACTIONS = [
  action('newRoom', Icon.Plus, '⌘N'),
  action('newTask', Icon.Bot, '⌘⇧N'),
  action('dm', Icon.Dm),
  action('theme', Icon.Moon, '⌘⇧L'),
  action('settings', Icon.Gear, '⌘,'),
  action('browseChannels', Icon.Channels),
  action('bookmarks', Icon.Bookmark), // 북마크 창 입구(U-016: 알림 목록의 북마크 줄 대신 ⌘K·채널 목록 머리)
  action('connectAgent', Icon.Bot),
];
// 채널이 하나도 없을 때(처음 쓰는 사람, U-024) 입력 전 '할 수 있는 일': 없는 채널 이름이 든 예시 대신 처음 할 일 셋
const FIRST_ACTIONS = ['newRoom', 'connectAgent', 'settings'];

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

/**
 * 찾은 글의 조각: 번역 칸·게임 줄이 있는 글(색인의 l10n·game, electron/searchIndex.mjs)은 보는 사람 언어로 그린 글에서도 찾는 말이 보이면
 * 그 글로, 아니면 지금처럼 색인 본문(저장된 언어: 번역 칸은 쓴 사람의 언어, 게임 줄은 한국어)의 조각으로(찾은 자리를 잃지 않게). 그린 글이 저장된 언어로 그린 글과 같으면 언제나 색인 조각이에요.
 */
export function hitSnippet(m, q, t) {
  if (!m.l10n && !m.game) return around(m.body, q);
  const source = { kind: 'chat', body: '', l10n: m.l10n, meta: m.game ? { game: m.game } : {} };
  const shown = messageText(source, t);
  const stored = m.l10n ? (i18nFor(l10nLang(m.l10n)) || i18nFor('ko')).t : koT; // 색인 본문의 언어: 번역 칸이면 쓴 사람의 언어, 게임 줄은 한국어
  if (!shown || shown === messageText(source, stored)) return around(m.body, q);
  return String(q || '').trim().length < 2 || findQueryMatch(plainPreview(shown).replace(/\s+/g, ' '), q) ? around(shown, q) : around(m.body, q);
}

// ⌘K: 방 이름과 메시지를 한 번에 찾습니다.
// 팀 공간을 보는 중에는 그 공간 안에서만, 전체 공간을 보는 중에는 내가 속한 모든 공간에서 찾습니다(속하지 않은 공간의 방은 서버가 주지 않습니다).
// 방 이름은 받아 둔 방 목록에서 찾습니다. 메시지는 메인 프로세스(window.room.searchMessages)가 이 Mac 에 받아 푼 글에서 찾아 줍니다
// (방 서버는 잠긴 본문을 읽을 수 없어 글을 찾아 주지 못합니다). 내가 참여한 방의 글만 나오고, 오래된 글은 뒤에서 차례로 받는 중일 수 있습니다.
// 결과 한 줄의 모양: { id, roomId, threadId, authorName, authorIsAi, roomTitle, body, createdAt } (body 는 찾은 말 앞뒤만 잘라 온 것)
// 거르기 칩(Slack 의 from:·before:/after:·has: 에 해당, lib/searchFilters.js): 보낸 사람·기간·종류를 칩으로 고르고, 칩만 골라도(검색어 없이) 메시지를 찾습니다.
// 거르기도 메인 프로세스가 이 Mac 의 색인에서 합니다. 스레드에서 찾기에는 칩이 없습니다.
// 위 막대의 입력창 칸이 있는 창(sideW·winW 를 받음)에서는 그 칸의 왼쪽·위에서 이어 펼칩니다(lib/topBar.js paletteBox). 종 왼쪽 사용 한도 알약이 보이면 그 너비만큼 칸 자리가 줄어요.
// AI에게 묻기를 쓸 수 있는지(window.room.askStatus): 열 때마다 새로 읽고, 직전 값을 남겨 둬 줄이 늦게 나타나며 아래가 밀리지 않게 해요.
// 에이전트 작업·서비스 봇(2026-12-21 소유자: 목록 위 찾기 칸 대신 ⌘K 하나로, lib/paletteGroups.js):
// - '에이전트 작업' 묶음은 이 Mac 의 작업을 이름·폴더로(한 글자부터), 대화 내용으로(두 글자부터, window.room.soloContentSearch) 찾아요. 누르면 그 작업을 열고
//   이름·폴더로 맞은 작업이 먼저, 내용으로만 맞은 작업이 그 뒤예요. 찾은 구절은 맞은 낱말 앞 몇 글자부터 보이고(electron/sessionContent.mjs snippetOf) 맞은 낱말을 강조해요
//   (구절은 빈칸을 한 칸으로 줄여 두므로 강조할 때 검색어의 빈칸도 한 칸으로 줄여요).
//   내용으로 찾았으면 그 자리로 옮겨 가요(onAgent(row, jump)). 내용을 아직 읽는 중이면 입력 영역 아래 선에 막대가 흘러요(.pal-load, 위 막대와 같은 것).
// - agentScope: 이어 가기(/resume)로 열면 입력칸 앞에 '에이전트 작업' 칩을 달고 그 묶음만 보여요(채널 칩과 같이 × 나 빈 칸 Backspace 로 전체로 넓힘).
// - '서비스 봇' 묶음은 찾는 말이 있을 때만 이름·@핸들로 찾아요. 누르면 그 봇 화면으로 가요(onBot(id)).
let lastAsk = null;
// ⌘K 의 '에이전트 작업'·'서비스 봇' 줄과 범위 칩(채널·DM 줄과 같은 문법). 따로 그려 ko·en 렌더 시험에 씁니다(test/i18nMiscUi.test.mjs).
/** 범위 칩: 채널에서 찾기(⌘F)의 채널 이름 · 이어 가기의 '에이전트 작업'. × 로 전체에서 찾기로 넓혀요. */
export function ScopeChip({ text, className = '', onWiden }) {
  const { t } = useT();
  return <span className={`scope-chip${className ? ` ${className}` : ''}`}><span className="scope-chip-text">{text}</span><button type="button" aria-label={t('nav.search.widen')} title={t('nav.search.widen')} onClick={onWiden}><Icon.Close size={12} /></button></span>;
}

/** 에이전트 작업 줄: 이름으로 맞으면 한 줄(오른쪽에 플랫폼·폴더), 작업 기록으로 맞으면 두 줄(이름·플랫폼·폴더·시각 / 찾은 구절) */
export function AgentTaskRow({ id, on = false, row, hit = null, query = '', onPick, onChoose }) {
  const name = sessionName(row);
  const meta = [agentNameOf(historyAgent(row)), folderName(row.cwd).name].filter(Boolean).join(' · ');
  return (
    <button role="option" id={id} aria-selected={on} tabIndex={-1} className={`palette-item${hit ? ' two' : ''}${on ? ' on' : ''}`} onMouseMove={onPick} onClick={onChoose}>
      <span className="palette-face" aria-hidden="true"><span className="palette-agent"><AgentIcon icon={agentIconOf(historyAgent(row))} label="" size={15} /></span></span>
      {hit
        ? <span className="palette-main"><span className="palette-meta-line"><b>{highlight(name, query)}</b><span className="palette-room">{meta}</span>{row.at ? <time>{shortWhen(new Date(row.at).toISOString())}</time> : null}</span><span className="palette-snippet">{highlight(hit.snippet || '', String(query || '').replace(/\s+/g, ' '))}</span></span>
        : <span className="palette-main"><span className="palette-title"><span className="palette-name" title={name}>{highlight(name, query)}</span></span></span>}
      {!hit && <span className="palette-meta">{meta}</span>}
    </button>
  );
}

/** '작업 기록에서 찾기' 줄: 전체 ⌘K 에서 이름으로 맞는 작업이 없을 때, 같은 검색어로 '에이전트 작업' 범위 칩을 켜요(기록 색인은 이때만 깨워요). */
export function HistoryFindRow({ id, on = false, query = '', onPick, onChoose }) {
  const { t } = useT();
  return (
    <button role="option" id={id} aria-selected={on} tabIndex={-1} className={`palette-item${on ? ' on' : ''}`} onMouseMove={onPick} onClick={onChoose}>
      <span className="palette-face" aria-hidden="true"><span className="palette-agent"><Icon.Search size={15} /></span></span>
      <span className="palette-main"><span className="palette-title"><span className="palette-name">{t('nav.search.findHistory', { q: query })}</span></span></span>
    </button>
  );
}

/** 서비스 봇 줄: 봇 얼굴 · 이름 · 오른쪽에 @핸들. 누르면 그 봇 화면으로 가요. */
export function SvcBotRow({ id, on = false, b, query = '', onPick, onChoose }) {
  return (
    <button role="option" id={id} aria-selected={on} tabIndex={-1} className={`palette-item${on ? ' on' : ''}`} onMouseMove={onPick} onClick={onChoose}>
      <span className="palette-face" aria-hidden="true"><SvcAvatar bot={b} size={26} /></span>
      <span className="palette-main"><span className="palette-title"><span className="palette-name" title={b.name}>{highlight(b.name, query)}</span></span></span>
      {b.handle && <span className="palette-meta">@{b.handle}</span>}
    </button>
  );
}

// findRooms(query): 방 목록을 쪽으로 받는 중(설계 H4c)이면 App 이 줘요. 아직 받지 않은 방 가운데 이름이 맞는 방 줄을 돌려줘요(Promise).
export default function SearchPalette({ rooms, space, spaces = [], connected = true, onClose, onOpen, threadScope = null, roomScope = null, agentScope = false, sideW = 0, winW = 0, onAction = null, onAsk = null, onAgents = null, onSafety = null, svcOn = true, onAgent = null, bots = null, onBot = null, findRooms = null }) {
  const { t } = useT();
  const [askStatus, setAskStatus] = useState(lastAsk);
  useEffect(() => {
    let alive = true;
    window.room.askStatus?.().then((st) => { lastAsk = st; if (alive) setAskStatus(st); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [q, setQ] = useState('');
  // 채널에서 찾기(⌘F): 그 채널의 메시지만 찾습니다. 입력칸 앞의 채널 칩을 지우면(× 또는 빈 칸에서 Backspace) 전체 검색으로 넓힙니다.
  const [inRoom, setInRoom] = useState(!!roomScope);
  const roomHint = inRoom ? thisRoom(rooms.find((r) => r.id === roomScope?.roomId), '의', t) : ''; // hangul-ok: phase 4.4 (josa arg of the core helper)
  const input = useRef(null);
  const listId = useId(); // 스크린 리더: 입력칸(combobox)이 결과 목록(listbox)과 ↑↓로 고른 줄을 가리킴
  const [inAgents, setInAgents] = useState(!!agentScope && !!onAgent);
  const widen = () => { setInRoom(false); setInAgents(false); input.current?.focus(); };
  const [found, setFound] = useState(null);
  const [prepared, setPrepared] = useState(null);
  const [prepareAttempt, setPrepareAttempt] = useState(0);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState(null); // 고른 줄은 번호가 아니라 { 열쇠, 종류, 번호 } 로 기억해요(늦게 온 결과가 위에 끼거나 그 줄이 빠져도 엉뚱한 줄로 튀지 않게, pickAt)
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
  // 받지 않은 방까지 이름으로 찾기(findRooms): 치는 동안은 기다렸다가 한 번. 늦게 온 답(그사이 다른 말을 침)은 버려요.
  const [farRooms, setFarRooms] = useState({ query: '', rows: [] });
  const filters = { person, period, kind };
  const filtered = !threadScope && hasFilter(filters);
  // 받지 않은 방 찾기(위 farRooms): filtered 를 본 뒤에 둬요(아래 방 묶음과 같은 조건).
  useEffect(() => {
    if (!findRooms || !query || threadScope || inAgents || inRoom || filtered) return undefined; // 방 줄을 보이지 않는 범위(채널·DM 범위, 거르기 칩)에서는 묻지 않아요
    let alive = true;
    const timer = setTimeout(() => {
      findRooms(query).then((rows) => { if (alive) setFarRooms({ query, rows: Array.isArray(rows) ? rows : [] }); }, () => {});
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [findRooms, query, threadScope, inAgents, inRoom, filtered]);
  // 메시지는 두 글자 이상의 검색어나 거르기 칩이 있을 때 찾습니다. 같은 검색어·칩의 결과인지는 key 로 봅니다.
  const text = query.length >= 2 ? query : '';
  const searchable = !inAgents && (!!text || filtered);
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

  // 에이전트 작업: 열 때 이 Mac 의 작업 목록(기억해 둔 것)을 읽고, 두 글자부터 대화 내용도 찾아요(읽는 중이면 조금 뒤 다시 물음).
  const agentsOn = !!onAgent && !threadScope && !inRoom && !filtered;
  const [agentRows, setAgentRows] = useState(null);
  useEffect(() => {
    if (!agentsOn || agentRows || !window.room.soloList) return undefined;
    let alive = true;
    window.room.soloList(false, true).then((r) => { if (alive) setAgentRows(r?.rows || []); }).catch(() => {});
    return () => { alive = false; };
  }, [agentsOn]); // eslint-disable-line react-hooks/exhaustive-deps
  // 작업 기록(내용) 찾기는 '에이전트 작업' 범위이거나, 전체에서 이름으로 맞는 작업이 있을 때만 돌아요(채널·메시지만 찾는 입력마다 이 Mac 의 기록 색인을 깨우지 않게).
  // 이름으로 맞는 작업이 없으면 묶음 끝의 '작업 기록에서 찾기' 줄로 같은 검색어의 범위 칩을 켜요(HistoryFindRow).
  const nameHits = useMemo(() => (agentsOn && agentRows && query ? agentGroup(agentRows, { query }).hits.length : 0), [agentsOn, agentRows, query]);
  const contentOn = agentsOn && contentSearchOn({ inAgents, query, nameHits });
  const [content, setContent] = useState(null); // { q, hits: Map(작업 키 → { entryId, snippet }), busy }
  useEffect(() => {
    const cq = query;
    if (!contentOn || !window.room.soloContentSearch) { setContent(null); return undefined; }
    let alive = true;
    let timer = 0;
    const run = () => window.room.soloContentSearch(cq).then((r) => {
      if (!alive) return;
      setContent({ q: cq, hits: new Map((r?.hits || []).map((h) => [h.key, h])), busy: !!r?.busy });
      if (r?.busy) timer = setTimeout(run, 1200);
    }).catch(() => {});
    timer = setTimeout(run, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, contentOn]);
  // 새 검색어의 결과가 올 때까지 앞 결과를 이어 써요(앞 검색어를 늘리거나 줄인 경우만, 내용으로만 맞은 줄이 칠 때마다 사라졌다 나타나지 않게).
  const contentHits = !content || query.length < 2 ? null : content.q === query || query.startsWith(content.q) || content.q.startsWith(query) ? content.hits : null;
  const agentG = useMemo(() => (agentsOn && agentRows
    ? agentGroup(agentRows, { query, contentHits, idle: inAgents ? PAL_AGENT_SCOPED : PAL_AGENT_IDLE, max: inAgents ? 40 : undefined })
    : { hits: [], extra: 0 }), [agentsOn, agentRows, query, contentHits, inAgents]);
  const botG = useMemo(() => (!inAgents && !threadScope && !inRoom && !filtered && onBot ? botGroup(bots || [], { query }) : { hits: [], extra: 0 }), [bots, query, inAgents, threadScope, inRoom, filtered, onBot]);
  // 읽는 중 막대 하나: 앱 어디선가 목록을 새로 읽는 중(lib/busyBar.js)이거나 여기서 대화 내용을 아직 읽는 중이면 입력 영역 아래 선에 흘러요.
  // '작업 기록에서 찾기' 줄: 전체 ⌘K 에서 두 글자 이상인데 이름으로 맞는 작업이 없을 때(기록 찾기를 돌리지 않은 때)만
  const historyFind = agentsOn && !inAgents && !!agentRows && query.length >= 2 && nameHits === 0;
  // 작업 기록 찾기 결과가 이 검색어로 다 왔는지(두 글자 미만이면 찾지 않으니 바로 끝난 셈)
  const contentSettled = query.length < 2 || (!!content && content.q === query && !content.busy);
  const load = useBusyState();
  const barOn = useShownWhile(load.busy || !!(content?.busy && contentHits), { delay: load.now ? 0 : SHOW_DELAY_MS });

  // 방 줄은 두 묶음(채널 · 다이렉트 메시지, 왼쪽 목록과 같게). 묶음마다 ROOM_GROUP_MAX 줄까지, 넘치면 묶음 아래 "n개 더".
  const roomGroups = useMemo(() => {
    if (threadScope || inRoom || inAgents || filtered) return []; // 거르기 칩은 메시지에만 씁니다. 고르면 채널 줄은 보이지 않습니다.
    const near = query ? rooms.filter((r) => matchesQuery(r.title, query)) : rooms;
    const far = query && farRooms.query === query ? farRooms.rows.filter((r) => matchesQuery(r.title, query) && !rooms.some((x) => x.id === r.id)) : [];
    const list = [...near, ...far];
    return [
      { id: 'channel', label: t('nav.search.group.channel'), what: t('nav.search.what.channel'), all: list.filter((r) => !r.dm) },
      { id: 'dm', label: t('nav.search.group.dm'), what: t('nav.search.what.dm'), all: list.filter((r) => r.dm) },
    ].map((g) => ({ ...g, hits: g.all.slice(0, query ? ROOM_GROUP_MAX : ROOM_IDLE_MAX[g.id]), extra: query ? Math.max(0, g.all.length - ROOM_GROUP_MAX) : 0 }))
      .filter((g) => g.hits.length);
  }, [rooms, farRooms, query, threadScope, inRoom, inAgents, filtered, t]);
  const roomHits = roomGroups.flatMap((g) => g.hits);

  // AI 줄(켜져 있을 때만, 맨 위·기본 선택) → 채널·다이렉트 메시지 → 메시지 → 할 수 있는 일. 줄을 고르는 순서도 이 차례예요.
  const box0 = sideW && winW ? (() => { const c = topBarCols(sideW, winW, document.querySelector('.topbar .tb-usage')?.offsetWidth || 0); return paletteBox(c.cmdLeft, c.cmdWidth); })() : null;
  const global = !threadScope && !inRoom && !inAgents;
  const askMode = global && onAsk ? askState(askStatus) : 'off';
  // 입력 전 예시(U-024): 채널이 없으면 예시를 숨기고 처음 할 일만, 있으면 둘째 예시를 실제 채널 이름으로
  const firstChannel = rooms.find((r) => !r.dm && !r.archived);
  const fresh = global && !query && !firstChannel;
  // 셋째 예시(서비스 봇 만들기)는 서비스 봇을 쓰는 계정에만
  const examples = () => { const ex = askExamples(); ex[1] = t('nav.search.exRoom', { name: firstChannel.title }); return svcOn ? ex : ex.slice(0, 2); };
  const asks = askMode === 'on' ? (query ? [query] : fresh ? [] : examples()) : [];
  const acts = !(global && onAction && !filtered) ? []
    : fresh ? FIRST_ACTIONS.filter((id) => id !== 'connectAgent' || askMode !== 'noagent').map((id) => ACTIONS.find((a) => a.id === id))
      : ACTIONS.filter((a) => (box0 || a.id !== 'newTask') && (!query || a.label.toLowerCase().includes(query.toLowerCase()) || a.kw.toLowerCase().includes(query.toLowerCase()))).slice(0, query ? 4 : 3);
  const items = [
    ...asks.map((text) => ({ key: `a${text}`, type: 'ask', text })),
    ...roomHits.map((r) => ({ key: `r${r.id}`, type: 'room', r })),
    ...(fresh && !query ? [] : agentG.hits).map((a) => ({ key: `g${a.row.key}`, type: 'agent', ...a })),
    ...(historyFind ? [{ key: 'h', type: 'history' }] : []),
    ...botG.hits.map((b) => ({ key: `b${b.id}`, type: 'bot', b })),
    ...selectableHits.map((m) => ({ key: `m${m.id}`, type: 'msg', m })),
    ...acts.map((a) => ({ key: `x${a.id}`, type: 'act', a })),
  ];
  // 고른 줄: 열쇠로 찾고, 없어졌으면 맨 위(검색어·범위가 바뀌면 처음부터). ↑↓·마우스는 그 줄의 열쇠를 기억해요.
  const pick = pickAt(items, picked);
  const setPick = (v) => { const i = typeof v === 'function' ? v(pick) : v; const it = items[i]; setPicked(it ? { key: it.key, type: it.type, index: i } : null); };
  useEffect(() => setPicked(null), [key, query, inAgents]);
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
    else if (it.type === 'agent') onAgent?.(it.row, it.hit ? { key: it.row.key, entryId: it.hit.entryId, query, n: Date.now() } : null);
    else if (it.type === 'bot') onBot?.(it.b.id);
    else if (it.type === 'history') { setInAgents(true); input.current?.focus(); }
    else onOpen(it.m.roomId, it.m.id, it.m.threadId); // 스레드 댓글이면 원글로 가서 스레드를 엽니다.
  }

  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Backspace' && (inRoom || inAgents) && !q) { e.preventDefault(); widen(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) setPick((i) => (i + 1) % items.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) setPick((i) => (i - 1 + items.length) % items.length); }
    if (e.key === 'Enter') { e.preventDefault(); choose(items[pick]); }
  }

  const loadingNow = searching || pending || (rootId && connected && !prepared);
  let index = asks.length - 1;
  return (
    <div className={`overlay top${box0 ? ' pinned' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !menuDismissedBy(e.nativeEvent)) onClose(); }}>
      <div className={`palette${threadScope ? ' thread-search-palette' : ''}`} style={box0 ? { left: box0.left, top: box0.top, width: box0.width } : undefined} ref={box} role="dialog" aria-modal="true" aria-label={threadScope ? t('nav.search.dialog.thread') : inRoom ? t('nav.search.dialog.room') : inAgents ? t('nav.search.dialog.agent') : t('nav.search.dialog.all')}>
        <div className="palette-input">
          <Icon.Search size={18} />
          {inRoom && <ScopeChip text={roomScope.title} onWiden={widen} />}
          {inAgents && <ScopeChip className="agent-scope" text={t('nav.search.group.agent')} onWiden={widen} />}
          <input ref={input} autoFocus role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={listId} aria-activedescendant={items.length && !picking ? `${listId}-${pick}` : undefined} value={q} placeholder={threadScope ? t('nav.search.input.thread') : inRoom ? t('nav.search.input.room') : inAgents ? t('nav.search.input.agent') : t('nav.topBar.placeholder')} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} aria-label={threadScope ? t('nav.search.input.label.thread') : inRoom ? t('nav.search.input.label.room') : inAgents ? t('nav.search.input.label.agent') : t('nav.search.input.label.all')} />
          {!threadScope && !inRoom && !inAgents && space && !space.isDefault && <span className="space-tag">{space.name}</span>}
        </div>
        {!threadScope && !inAgents && (q.trim() || filtered || picking) && (
          // 거르기 칩: 무언가 입력했거나 이미 거르는 중일 때만 보입니다. 같은 칩을 다시 누르면 풀립니다. 보낸 사람은 고른 사람 칩을 누르면 풀립니다.
          <div className="palette-more chip-choice" role="group" aria-label={t('nav.search.filters')}>
            {person
              ? <button type="button" className="choice on" aria-pressed="true" title={t('nav.search.clearSender')} aria-label={t('nav.search.clearSenderNamed', { name: person.name })} onClick={() => setPerson(null)}>{`${person.name} ×`}</button>
              : <button type="button" className={`choice dashed${picking ? ' on' : ''}`} aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{<Icon.Person size={13} />}{t('nav.search.sender')}<Icon.Down size={11} /></button>}
            {SEARCH_PERIODS.map((p) => <button key={p.id} type="button" className={`choice${period === p.id ? ' on' : ''}`} aria-pressed={period === p.id} onClick={() => setPeriod(period === p.id ? '' : p.id)}>{p.label}</button>)}
            {SEARCH_KINDS.map((k) => <button key={k.id} type="button" className={`choice${kind === k.id ? ' on' : ''}`} aria-pressed={kind === k.id} onClick={() => setKind(kind === k.id ? '' : k.id)}>{k.label}</button>)}
          </div>
        )}
        {picking && (
          // 보낸 사람 고르기: 사람 찾기는 다른 창과 같이 서버의 사람 목록(지금 워크스페이스)에서 합니다. 메시지 거르기는 이 Mac 의 색인에서 합니다.
          <div className="palette-list">
            <UserSearch autoFocus spaceId={space?.id} placeholder={t('nav.search.senderPh')} emptyText={t('nav.search.senderEmpty')}
              onPick={(u) => { setPerson({ id: u.id, name: u.name }); setPicking(false); input.current?.focus(); }} />
          </div>
        )}
        {/* 읽는 중 막대: 위 막대 입력창 칸 아래 가장자리의 막대(TopBar 의 .tb-load)와 같은 것이, 펼친 입력 영역 아래 선에 흘러요(shell.css 의 .pal-load). */}
        <div className={`load-bar pal-load${barOn ? ' on' : ''}`} aria-hidden="true" />
        <div className="palette-list" ref={listRef} id={listId} role="listbox" aria-label={t('nav.search.results')} hidden={picking}>
          {askMode === 'noagent' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{t('nav.search.noAgent')}</span><button type="button" className="btn sm" onClick={() => onAgents?.()}>{t('nav.search.connectAgent')}</button></div>}
          {askMode === 'check' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{t('nav.search.needCheck', { name: askStatus?.agent?.name })}</span><button type="button" className="btn sm" onClick={() => onSafety?.()}>{t('nav.search.goCheck')}</button></div>}
          {askMode === 'blocked' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{askStatus?.reason || t('nav.search.blocked', { name: askStatus?.agent?.name })}</span><button type="button" className="btn sm" onClick={() => onAgents?.()}>{t('nav.search.changeAgent')}</button></div>}
          {asks.length > 0 && <div className="palette-label">{query ? t('nav.search.askAi') : t('nav.search.askExamples')}</div>}
          {asks.map((text, i) => (
            <button key={text} role="option" id={`${listId}-${i}`} aria-selected={pick === i} tabIndex={-1} className={`palette-item${pick === i ? ' on' : ''}`} onMouseMove={() => setPick(i)} onClick={() => choose({ type: 'ask', text })}>
              <span className="palette-tile ask" aria-hidden="true"><Icon.Spark size={15} /></span>
              <span className="palette-main"><span className="palette-title">{query ? t('nav.search.askQuery', { text }) : text}</span>{query && askStatus?.agent && <span className="palette-asksub">{t('nav.search.answersHere', { name: askStatus.agent.name })}</span>}</span>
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
                    <span className="palette-main"><span className="palette-title"><span className="palette-name" title={r.title}>{highlight(r.title, query)}</span>{tagOf(r) && <span className="space-tag">{tagOf(r)}</span>}</span></span>
                    {!r.dm && <span className="palette-meta">{t('nav.search.members', { n: r.memberCount })}</span>}
                  </button>
                );
              })}
              {g.extra > 0 && <div className="palette-more">{sentenceLines(t('nav.search.more', { what: g.what, n: g.extra }))}</div>}
            </React.Fragment>
          ))}
          {((agentG.hits.length > 0 && !(fresh && !query)) || historyFind) && (
            // 에이전트 작업: 채널 줄과 같은 한 줄(이름 · 오른쪽에 플랫폼·폴더), 작업 기록으로 찾았으면 메시지 줄과 같은 두 줄(AgentTaskRow)
            <>
              {!inAgents && <div className="palette-label">{t('nav.search.group.agent')}</div>}
              {!(fresh && !query) && agentG.hits.map(({ row, hit }) => {
                index += 1;
                const i = index;
                return <AgentTaskRow key={row.key} id={`${listId}-${i}`} on={pick === i} row={row} hit={hit} query={query} onPick={() => setPick(i)} onChoose={() => choose({ type: 'agent', row, hit })} />;
              })}
              {agentG.extra > 0 && <div className="palette-more">{sentenceLines(t('nav.search.more', { what: t('nav.search.what.agent'), n: agentG.extra }))}</div>}
              {historyFind && (() => {
                index += 1;
                const i = index;
                return <HistoryFindRow key="history" id={`${listId}-${i}`} on={pick === i} query={query} onPick={() => setPick(i)} onChoose={() => choose({ type: 'history' })} />;
              })()}
            </>
          )}
          {/* 작업 범위의 '맞는 작업이 없어요'는 작업 기록 찾기 결과가 온 뒤에만(오기 전에 잠깐 떴다 사라지지 않게) */}
          {inAgents && query && agentRows && !agentG.hits.length && contentSettled && <div className="palette-empty none" role="status"><Icon.Search size={20} />{sentenceLines(t('solo.ui.noMatch', { q: query }))}</div>}
          {botG.hits.length > 0 && (
            // 서비스 봇: 채널 줄과 같은 한 줄(SvcBotRow). 누르면 그 봇 화면으로 가요.
            <>
              <div className="palette-label">{svcBotWord()}</div>
              {botG.hits.map((b) => {
                index += 1;
                const i = index;
                return <SvcBotRow key={b.id} id={`${listId}-${i}`} on={pick === i} b={b} query={query} onPick={() => setPick(i)} onChoose={() => choose({ type: 'bot', b })} />;
              })}
              {botG.extra > 0 && <div className="palette-more">{sentenceLines(t('nav.search.more', { what: t('nav.search.what.bot'), n: botG.extra }))}</div>}
            </>
          )}
          {failed && searchable && <div className="palette-more warn"><FailRetry text={sentenceLines(t('nav.search.notFound', { why: connected ? failed : t('nav.search.disconnected') }))} label={t('nav.search.retry')} onClick={() => setRetry((value) => value + 1)} /></div>}
          {hits.length > 0 && <div className="palette-label">{t('nav.search.messages')}</div>}
          {hits.map((m) => {
            index += 1;
            const i = index;
            return (
              <button key={m.id} role="option" id={`${listId}-${i}`} disabled={pending} aria-selected={!pending && pick === i} tabIndex={-1} className={`palette-item two${!pending && pick === i ? ' on' : ''}`} onMouseMove={pending ? undefined : () => setPick(i)} onClick={() => choose({ type: 'msg', m })}>
                <span className="palette-face" aria-hidden="true">{m.authorIsAi ? <Avatar ai size="sm" /> : <Avatar id={m.authorId} name={m.authorName} size="sm" />}</span>
                <span className="palette-main">
                  <span className="palette-meta-line"><b>{authorLabelOf(m, null, t)}</b>{!threadScope && !inRoom && <><span className="palette-room"><RoomTile id={m.roomId} title={m.roomTitle} size={12} />{m.roomTitle}</span>{tagOf(rooms.find((r) => r.id === m.roomId)) && <span className="space-tag">{tagOf(rooms.find((r) => r.id === m.roomId))}</span>}</>}{threadScope ? <span className="palette-reply">{m.threadId ? t('nav.search.reply') : t('nav.search.original')}</span> : m.threadId ? <span className="palette-reply">{t('nav.search.thread')}</span> : null}<time>{shortWhen(m.createdAt)}</time></span>
                  <span className="palette-snippet">{highlight(hitSnippet(m, text, t), text)}</span>
                </span>
              </button>
            );
          })}
          {hits.length >= 40 && <div className="palette-more">{sentenceLines(threadScope ? t('nav.search.latest40Thread') : t('nav.search.latest40'))}</div>}
          {!searchable && !prepared?.denied && !(inAgents && query) && <div className="palette-more hint" role="status"><Icon.Info size={13} />{inRoom ? t('nav.search.hintRoom', { room: roomHint }) : inAgents ? t('nav.search.hintAgent') : t('nav.search.hintAll')}</div>}
          {searchable && loadingNow && items.length === acts.length && !failed && !prepared?.denied && <div className="palette-empty" role="status"><LoadingText text={t('nav.search.searching')} /></div>}
          {/* 결과 없음은 어느 묶음에도 맞는 줄이 없을 때만(채널·DM·에이전트 작업·서비스 봇이 맞았는데 아래에 '결과가 없어요'가 함께 뜨지 않게) */}
          {/* 메시지 묶음이 비었지만 다른 묶음이 맞았으면 '앱을 켠 뒤 받은 메시지만 검색해요' 안내만 남겨요 */}
          {searchable && !loadingNow && hits.length === 0 && (roomGroups.length > 0 || agentG.hits.length > 0 || botG.hits.length > 0) && !failed && !prepared?.denied && !threadScope && status && !status.saved && <div className="palette-more">{sentenceLines(t('nav.search.onlyReceived').trim())}</div>}
          {searchable && !loadingNow && hits.length === 0 && !roomGroups.length && !agentG.hits.length && !botG.hits.length && !failed && !prepared?.denied && <div className="palette-empty none" role="status"><Icon.Search size={20} />{sentenceLines(t('nav.search.noResult', { q: [text, filterLabel(filters)].filter(Boolean).join(' · ') }) + (!threadScope && status && !status.saved ? t('nav.search.onlyReceived') : ''))}</div>}
          {rootId && connected && !prepared && <div className="palette-more" role="status"><LoadingText text={t('nav.search.checkingThread')} /></div>}
          {rootId && !connected && <div className="palette-more" role="status">{t('nav.search.offline')}</div>}
          {rootId && prepared?.partial && <div className="palette-more" role="status">{t('nav.search.partial')}</div>}
          {rootId && prepared?.error && <div className="palette-more warn" role="alert"><FailRetry text={sentenceLines(prepared.error)} label={t('nav.search.recheck')} onClick={() => setPrepareAttempt(n => n + 1)} /></div>}
          {/* 메시지 받는 중 안내는 메시지를 찾을 때만(에이전트 작업 범위에서는 메시지를 찾지 않음) */}
          {!rootId && !inAgents && status?.filling && <div className="palette-more" role="status">{sentenceLines(historyFilling())}</div>}
          {acts.length > 0 && <div className="palette-label">{t('nav.search.actions')}</div>}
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
        {/* 아래 줄: ohabout 표시와 결과 수만(키보드 안내 글은 두지 않음, r7 소유자 결정) */}
        <div className="palette-foot">
          <span className="palette-brand"><i className="palette-mark" aria-hidden="true" />{BRAND_NAME}</span>
          {text && hits.length > 0 && <span className="palette-count">{t('nav.search.count', { n: hits.length })}</span>}
        </div>
      </div>
    </div>
  );
}
