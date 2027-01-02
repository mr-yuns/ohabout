import { BRAND_NAME } from '../../core/brand.mjs';
import { AppMark } from '../ui/AppMark.jsx';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useReread } from '../lib/useReread.js';
import { Avatar, FailRow, Icon, Kbd, LoadFail, LoadingText, RoomTile, useEscape, useFocusTrap } from '../ui.jsx';
import { useSlideThumb } from '../lib/slideThumb.js';
import { menuDismissedBy } from '../lib/menuNav.js';
import { leave } from '../lib/motion.js';
import { shortWhen } from '../lib/format.js';
import { bestFirst, contentQuery, findQueryMatch, matchesQuery, nameNeedle } from '../../electron/choseong.mjs';
import { plainPreview } from '../../electron/plainText.mjs';
import { sentenceLines } from '../lib/lines.js';
import { spaceTag } from '../lib/spaceGroups.js';
import { historyFilling } from '../lib/historyText.js';
import { nearListEnd } from '../lib/roomFeed.js';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, filterPayload, hasFilter } from '../lib/searchFilters.js';
import { UserSearch } from './RoomDialogs.jsx';
import { authorLabelOf } from '../../core/botName.mjs';
import { useBotAliases } from '../lib/useBotAliases.js';
import { useT } from '../lib/i18n.jsx';
import { t as tNow, i18nFor, koT } from '../../core/i18n/index.mjs';
import { l10nLang, messageText } from '../../core/l10n.mjs';
import { topBarCols, paletteBox } from '../lib/topBar.js';
import { askState, askExamples } from '../lib/askAvailable.js';
import { agentIconOf, agentNameOf, platformSearchKeys } from '../lib/agentCatalog.js';
import { PAL_AGENT_IDLE, PAL_AGENT_SCOPED, agentGroup, botGroup, contentSearchOn, leadGroup, pickAt, toolGroup } from '../lib/paletteGroups.js';
import { macTools, useLogos, useToolState } from '../lib/tools.js';
import { pickText } from '../../core/toolPicks.mjs';
import { ToolLogo } from '../components/ToolsParts.jsx';
import { folderName, historyAgent, sessionName } from '../lib/soloList.js';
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
  return !contentQuery(q) || findQueryMatch(plainPreview(shown).replace(/\s+/g, ' '), q) ? around(shown, q) : around(m.body, q);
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

/** 도구 줄: 로고 · 이름과 하는 일 · 추가한 것이면 ✓. 누르면 그 도구의 상세로 가요. */
export function ToolPalRow({ id, on = false, item, src, query = '', onPick, onChoose }) {
  const { t } = useT();
  const name = item.title || item.name;
  return (
    <button role="option" id={id} aria-selected={on} tabIndex={-1} className={`palette-item tools-ui${on ? ' on' : ''}`} onMouseMove={onPick} onClick={onChoose}>
      <span className="palette-face" aria-hidden="true"><ToolLogo item={item} src={src} size={26} /></span>
      <span className="palette-main"><span className="palette-title"><span className="palette-name" title={name}>{highlight(name, query)}</span><span className="palette-tool-desc">{pickText(t, item.key)?.short || item.desc}</span></span></span>
      {item.own && <span className="palette-meta">{t('tools.added')}</span>}
    </button>
  );
}

/** 묶음 끝의 [n개 더 보기]: 누르면 그 묶음을 모두 펼쳐요(창은 그대로) */
export function MoreRow({ id, on = false, n, onPick, onChoose }) {
  const { t } = useT();
  return (
    <button role="option" id={id} aria-selected={on} tabIndex={-1} className={`palette-item${on ? ' on' : ''}`} onMouseMove={onPick} onClick={onChoose}>
      <span className="palette-tile" aria-hidden="true"><Icon.Down size={14} /></span>
      <span className="palette-main"><span className="palette-title"><span className="palette-name">{t('nav.search.showMore', { n })}</span></span></span>
    </button>
  );
}

// 메시지 결과는 40건부터, 끝까지 내릴 때마다 40건씩 더(electron/searchIndex.mjs searchLimit 과 같은 수)
const HIT_PAGE = 40;
const HIT_MAX = 1000;
const FILL_CHECK_MS = 1500; // 이전 메시지를 받는 동안 얼마나 받았는지 다시 보는 간격

// findRooms(query): 방 목록을 쪽으로 받는 중(설계 H4c)이면 App 이 줘요. 아직 받지 않은 방 가운데 이름이 맞는 방 줄을 돌려줘요(Promise).
export default function SearchPalette({ rooms, space, spaces = [], connected = true, onClose, onOpen, threadScope = null, roomScope = null, agentScope = false, sideW = 0, winW = 0, onAction = null, onAsk = null, onAgents = null, onSafety = null, svcOn = true, onAgent = null, bots = null, onBot = null, onTool = null, findRooms = null }) {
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
  const input = useRef(null);
  const listId = useId(); // 스크린 리더: 입력칸(combobox)이 결과 목록(listbox)과 ↑↓로 고른 줄을 가리킴
  const [inAgents, setInAgents] = useState(!!agentScope && !!onAgent);
  const widen = () => { setInRoom(false); setInAgents(false); input.current?.focus(); };
  const [found, setFound] = useState(null);
  const [prepared, setPrepared] = useState(null);
  const prep = useReread();
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState(null); // 고른 줄은 번호가 아니라 { 열쇠, 종류, 번호 } 로 기억해요(늦게 온 결과가 위에 끼거나 그 줄이 빠져도 엉뚱한 줄로 튀지 않게, pickAt)
  const [status, setStatus] = useState(null); // { filling, messages, saved }: 지난 글을 아직 받는 중인지, 찾을 수 있는 글 수
  const [retry, setRetry] = useState(0);
  const again = useReread(); // 찾기 실패의 ↻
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
  const named = nameNeedle(query); // 이름으로 견줄 말: '#점심'·'@김하늘'의 앞 글자는 뗌
  // 받지 않은 방까지 이름으로 찾기(findRooms): 치는 동안은 기다렸다가 한 번. 늦게 온 답(그사이 다른 말을 침)은 버려요.
  const [farRooms, setFarRooms] = useState({ query: '', rows: [], failed: false });
  const farAgain = useReread(); // 방 찾기 실패의 ↻
  const filters = { person, period, kind };
  const filtered = !threadScope && hasFilter(filters);
  // 받지 않은 방 찾기(위 farRooms): filtered 를 본 뒤에 둬요(아래 방 묶음과 같은 조건).
  const farOn = !!findRooms && !!named.text && !threadScope && !inAgents && !inRoom && !filtered; // 방 줄을 보이지 않는 범위(채널·DM 범위, 거르기 칩)에서는 묻지 않아요
  useEffect(() => {
    if (!farOn) { farAgain.done(); return undefined; }
    let alive = true;
    const timer = setTimeout(() => {
      findRooms(named.text).then((rows) => { if (alive) setFarRooms({ query, rows: Array.isArray(rows) ? rows : [], failed: false }); },
        (e) => { console.error('[search] rooms failed', e?.message || e); if (alive) setFarRooms({ query, rows: [], failed: true }); })
        .finally(() => { if (alive) farAgain.done(); });
    }, farAgain.again.current ? 0 : 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [findRooms, query, threadScope, inAgents, inRoom, filtered, farAgain.tick]);
  // 메시지는 검색어(한 글자부터)나 거르기 칩이 있을 때 찾습니다. 같은 검색어·칩의 결과인지는 key 로 봅니다.
  const text = contentQuery(query);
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
  const aliasOf = useBotAliases(hits, (id, owners) => window.room.botAliases(id, owners), { roomId });
  const selectableHits = pending ? [] : hits;
  const hitsFailed = searchable && found?.key === key && !!found.error;
  // 실패 줄은 창에 하나: 메시지와 받지 않은 채널 가운데 못 찾은 것만 다시 찾아요. 채널 쪽은 메시지 결과가 온 다음에 알려요(줄이 옮겨 다니지 않게).
  const roomsFailed = farOn && farRooms.query === query && farRooms.failed && !pending;
  const failed = hitsFailed || roomsFailed;
  const failText = !roomsFailed ? t('nav.search.failed') : hitsFailed ? t('nav.search.failedAll') : t('nav.search.failedRooms');
  const searchAgain = () => Promise.all([hitsFailed && again.reread(), roomsFailed && farAgain.reread()]);
  // 끝까지 내리면 40건씩 더 찾아요(찾는 말이 바뀌면 처음부터)
  const [deep, setDeep] = useState({ key: '', limit: HIT_PAGE });
  const limit = deep.key === key ? deep.limit : HIT_PAGE;
  const moreHits = !pending && hits.length >= limit && limit < HIT_MAX;
  const scrolled = useRef(0);
  const nearEnd = (e) => {
    const el = e.currentTarget; const was = scrolled.current;
    scrolled.current = el.scrollTop;
    if (moreHits && !searching && nearListEnd(el, was)) setDeep({ key, limit: Math.min(HIT_MAX, limit + HIT_PAGE) });
  };
  // [n개 더 보기]로 펼친 묶음(찾는 말이 바뀌면 다시 접어요)
  const [opened, setOpened] = useState({ query: '', ids: [] });
  const isOpen = (id) => opened.query === query && opened.ids.includes(id);
  const openChats = isOpen('channel'), openPeople = isOpen('dm'), openTasks = isOpen('agent'), openBots = isOpen('bot'), openTools = isOpen('tool');
  useEffect(() => {
    let active = true;
    if (!prep.again.current) setPrepared(null);
    if (!rootId || !connected) { prep.done(); return; }
    window.room.prepareThreadSearch(roomId, rootId)
      .then(result => { if (active) setPrepared({ partial: result.partial }); })
      .catch(e => { if (active) setPrepared({ error: e.message, denied: ['not_member','forbidden','no_message','no_room','unauthorized','session_changed'].includes(e.code) }); })
      .finally(() => { if (active) prep.done(); });
    return () => { active = false; };
  }, [rootId, roomId, connected, prep.tick]);

  useEffect(() => {
    if (!searchable || prepared?.denied) {
      setFound(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(() => {
      // 기간 칩의 시작 시각은 찾을 때마다 지금 시각으로 셉니다.
      window.room.searchMessages(text, searchSpaceId, scope, filtered ? filterPayload(filters) : undefined, limit)
        .then(results => { if (alive) setFound({ key, scopeKey, hits: Array.isArray(results) ? results : [] }); })
        .catch(e => { console.error('[search] messages failed', e?.message || e); if (alive) setFound((cur) => ({ key, scopeKey, hits: cur?.key === key ? cur.hits : [], error: true })); }) // 더 받다 실패하면 받아 둔 결과는 그대로
        .finally(() => { if (alive) { setSearching(false); again.done(); } });
    }, limit > HIT_PAGE ? 0 : 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, prepared, retry, again.tick, limit]);

  // 찾기 창을 열 때와 결과가 바뀔 때, 지난 글 받기가 어디쯤인지 읽습니다.
  useEffect(() => {
    if (rootId) return;
    let alive = true;
    window.room.searchStatus?.().then((st) => alive && setStatus(st)).catch(() => {});
    return () => { alive = false; };
  }, [found, rootId]);
  // 이전 메시지를 받는 중에 찾았으면, 더 받을 때마다 같은 말로 조용히 다시 찾아요(사람이 다시 찾지 않게).
  useEffect(() => {
    if (rootId || !searchable || !status?.filling) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      window.room.searchStatus().then((st) => {
        if (!alive) return;
        setStatus(st);
        if (!st?.filling || st.messages !== status.messages) setRetry((n) => n + 1);
      }).catch((e) => console.error('[search] status failed', e?.message || e));
    }, FILL_CHECK_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [status, searchable, rootId]);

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

  // 에이전트 작업: 열 때 이 Mac 의 작업 목록(기억해 둔 것)을 읽고, 대화 내용도 찾아요(읽는 중이면 조금 뒤 다시 물음).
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
  const contentHits = !content || !text ? null : content.q === query || query.startsWith(content.q) || content.q.startsWith(query) ? content.hits : null;
  const agentG = useMemo(() => (agentsOn && agentRows
    ? agentGroup(agentRows, { query, contentHits, idle: inAgents ? PAL_AGENT_SCOPED : PAL_AGENT_IDLE, max: openTasks ? Infinity : inAgents ? 40 : undefined })
    : { hits: [], extra: 0 }), [agentsOn, agentRows, query, contentHits, inAgents, openTasks]);
  const botG = useMemo(() => (!inAgents && !threadScope && !inRoom && !filtered && onBot ? botGroup(bots || [], { query, max: openBots ? Infinity : undefined }) : { hits: [], extra: 0 }), [bots, query, inAgents, threadScope, inRoom, filtered, onBot, openBots]);
  // 도구: 찾는 말이 처음 생겼을 때 받아 둔 목록을 읽어요(lib/tools.js, 도구 화면과 같은 자료)
  const toolsOn = !inAgents && !threadScope && !inRoom && !filtered && !!onTool;
  const tools = useToolState(macTools);
  useEffect(() => { if (toolsOn && query && !tools.catalog && !tools.catalogError) { void macTools.loadCatalog(); void macTools.loadMine(); } }, [toolsOn, !query]); // eslint-disable-line react-hooks/exhaustive-deps
  const toolG = useMemo(() => (toolsOn ? toolGroup(tools, { query, max: openTools ? Infinity : undefined }) : { hits: [], extra: 0 }), [toolsOn, tools.catalog, tools.mine, query, openTools]); // eslint-disable-line react-hooks/exhaustive-deps
  const toolLogos = useLogos(macTools, toolG.hits.filter((x) => x.hasLogo).map((x) => x.key));
  // 읽는 중 막대 하나: 앱 어디선가 목록을 새로 읽는 중(lib/busyBar.js)이거나 여기서 대화 내용을 아직 읽는 중이면 입력 영역 아래 선에 흘러요.
  // '작업 기록에서 찾기' 줄: 전체 ⌘K 에서 이름으로 맞는 작업이 없을 때(기록 찾기를 돌리지 않은 때)만
  const historyFind = agentsOn && !inAgents && !named.only && !!agentRows && !!text && nameHits === 0;
  // 작업 기록 찾기 결과가 이 검색어로 다 왔는지
  const contentSettled = !!text && (!!content && content.q === query && !content.busy);
  const load = useBusyState();
  const barOn = useShownWhile(load.busy || !!(content?.busy && contentHits), { delay: load.now ? 0 : SHOW_DELAY_MS });

  // 방 줄은 두 묶음(채널 · 다이렉트 메시지, 왼쪽 목록과 같게). 묶음마다 ROOM_GROUP_MAX 줄까지, 넘치면 묶음 끝에 [n개 더 보기].
  const roomGroups = useMemo(() => {
    if (threadScope || inRoom || inAgents || filtered) return []; // 거르기 칩은 메시지에만 씁니다. 고르면 채널 줄은 보이지 않습니다.
    const { text: name, only } = nameNeedle(query);
    const near = name ? rooms.filter((r) => matchesQuery(r.title, name)) : rooms;
    const far = name && farRooms.query === query ? farRooms.rows.filter((r) => matchesQuery(r.title, name) && !rooms.some((x) => x.id === r.id)) : [];
    const list = bestFirst([...near, ...far], name, (r) => r.title); // 자르기 전에 차례를 정해요: 이름이 똑같은 채널이 "n개 더" 뒤에 숨지 않게
    return [
      { id: 'channel', label: t('nav.search.group.channel'), open: openChats, all: list.filter((r) => !r.dm) },
      { id: 'dm', label: t('nav.search.group.dm'), open: openPeople, all: list.filter((r) => r.dm) },
    ].filter((g) => !only || (only === 'channel') === (g.id === 'channel')).map((g) => ({ ...g, hits: g.open ? g.all : g.all.slice(0, query ? ROOM_GROUP_MAX : ROOM_IDLE_MAX[g.id]), extra: query && !g.open ? Math.max(0, g.all.length - ROOM_GROUP_MAX) : 0 }))
      .filter((g) => g.hits.length);
  }, [rooms, farRooms, query, threadScope, inRoom, inAgents, filtered, openChats, openPeople, t]);

  // AI 줄(켜져 있을 때만, 맨 위·기본 선택) → 채널·다이렉트 메시지 → 에이전트 작업 → 서비스 봇 → 메시지 → 할 수 있는 일. 줄을 고르는 순서도 이 차례예요.
  // 이름의 앞부분이 맞는 채널·사람·작업이 있으면 그 묶음이 AI 줄보다 위(lib/paletteGroups.js leadGroup).
  const box0 = sideW && winW ? (() => { const c = topBarCols(sideW, winW); return paletteBox(c.cmdLeft, c.cmdWidth); })() : null;
  const global = !threadScope && !inRoom && !inAgents;
  const askMode = global && onAsk ? askState(askStatus) : 'off';
  const hintAsk = !query && !filtered;
  // 입력 전 예시(U-024): 채널이 없으면 예시를 숨기고 처음 할 일만, 있으면 둘째 예시를 실제 채널 이름으로
  const firstChannel = rooms.find((r) => !r.dm && !r.archived);
  const fresh = global && !query && !firstChannel;
  // 셋째 예시(서비스 봇 만들기)는 서비스 봇을 쓰는 계정에만
  const examples = () => { const ex = askExamples(); ex[1] = t('nav.search.exRoom', { name: firstChannel.title }); return svcOn ? ex : ex.slice(0, 2); };
  const asks = askMode === 'on' ? (query ? [query] : fresh ? [] : examples()) : [];
  const acts = !(global && onAction && !filtered) ? []
    : fresh ? FIRST_ACTIONS.filter((id) => id !== 'connectAgent' || askMode !== 'noagent').map((id) => ACTIONS.find((a) => a.id === id))
      : ACTIONS.filter((a) => (box0 || a.id !== 'newTask') && (!query || a.label.toLowerCase().includes(query.toLowerCase()) || a.kw.toLowerCase().includes(query.toLowerCase()))).slice(0, query ? 4 : 3);
  const agentHits = fresh && !query ? [] : agentG.hits;
  const { lead: leadNow, groups: led } = leadGroup([
    ...roomGroups.map((g) => ({ ...g, nameOf: (r) => r.title })),
    { id: 'agent', hits: agentHits, nameOf: (a) => sessionName(a.row) },
  ], global ? query : '');
  // 맨 위 묶음과 처음 고른 줄은 찾는 말마다 한 번만 정해요: 늦게 온 결과가 그 위에 끼거나 고른 줄을 바꾸면 ↵ 가 엉뚱한 일을 해요.
  const at = JSON.stringify([key, query, inAgents]);
  const first = useRef({ at: '', lead: null, row: null });
  if (first.current.at !== at) first.current = { at, lead: null, row: null };
  const lead = (first.current.lead ??= { id: leadNow }).id;
  const roomsLed = led.filter((g) => g.id !== 'agent'), agentLed = led.find((g) => g.id === 'agent').hits;
  // 화면과 ↑↓ 가 같은 차례를 써요: 'ask' 와 묶음 id
  const order = [...(lead ? [lead] : []), 'ask', ...led.map((g) => g.id).filter((id) => id !== lead)];
  const moreOf = (id, extra) => (extra > 0 ? [{ key: `+${id}`, type: 'more', id }] : []);
  const itemsOf = (id) => (id === 'ask' ? asks.map((text) => ({ key: `a${text}`, type: 'ask', text }))
    : id === 'agent' ? [...agentLed.map((a) => ({ key: `g${a.row.key}`, type: 'agent', ...a })), ...(agentLed.length ? moreOf('agent', agentG.extra) : []), ...(historyFind ? [{ key: 'h', type: 'history' }] : [])]
      : (({ hits: list, extra }) => [...list.map((r) => ({ key: `r${r.id}`, type: 'room', r })), ...moreOf(id, extra)])(roomsLed.find((g) => g.id === id)));
  const items = [
    ...order.flatMap(itemsOf),
    ...botG.hits.map((b) => ({ key: `b${b.id}`, type: 'bot', b })), ...moreOf('bot', botG.extra),
    ...toolG.hits.map((x) => ({ key: `t${x.key}`, type: 'tool', x })), ...moreOf('tool', toolG.extra),
    ...selectableHits.map((m) => ({ key: `m${m.id}`, type: 'msg', m })),
    ...acts.map((a) => ({ key: `x${a.id}`, type: 'act', a })),
  ];
  // 고른 줄: 열쇠로 찾고, 없어졌으면 맨 위(검색어·범위가 바뀌면 처음부터). ↑↓·마우스는 그 줄의 열쇠를 기억해요.
  // 처음에는 맨 위 결과를 골라요. '작업 기록에서 찾기'·'할 수 있는 일'(새 채널 등)은 결과가 아니라서, 메시지를 찾는 동안 그것만 있으면
  // 아직 아무 줄도 고르지 않아요(-1): 결과를 보려고 누른 ↵ 가 그 일을 하지 않게.
  const top = items.findIndex((it) => it.type !== 'history' && it.type !== 'act');
  const idle = !!query && !picked && !first.current.row && pending && top < 0;
  if (query && !first.current.row && items.length && !idle) { const i = Math.max(top, 0); first.current.row = { key: items[i].key, type: items[i].type, index: i }; }
  const pick = idle ? -1 : pickAt(items, picked || first.current.row);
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
    else if (it.type === 'tool') onTool?.(it.x.key);
    else if (it.type === 'more') { setPicked({ key: `+${it.id}`, type: 'more', index: items.findIndex((x) => x.key === `+${it.id}`) }); setOpened({ query, ids: [...(opened.query === query ? opened.ids : []), it.id] }); input.current?.focus(); }
    else if (it.type === 'history') { setInAgents(true); input.current?.focus(); }
    else onOpen(it.m.roomId, it.m.id, it.m.threadId); // 스레드 댓글이면 원글로 가서 스레드를 엽니다.
  }

  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Backspace' && (inRoom || inAgents) && !q) { e.preventDefault(); widen(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) setPick((i) => (i + 1) % items.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) setPick((i) => (Math.max(i, 0) - 1 + items.length) % items.length); }
    if (e.key === 'Enter') { e.preventDefault(); choose(items[pick]); }
  }

  const loadingNow = searching || pending || (farOn && farRooms.query !== query) || (rootId && connected && !prepared);
  const filling = !rootId && !!status?.filling; // 이전 메시지를 아직 받는 중이면 "없어요"라고 하지 않아요
  const bare = searchable && !(rootId && prepared?.error) && !hits.length && !roomGroups.length && !agentG.hits.length && !botG.hits.length && !toolG.hits.length && !failed && !prepared?.denied;
  // 채널·스레드 안에서 찾기를 막 열었을 때: 보일 것이 없으니 빈 상자와 아래 줄 없이 입력칸만
  const blank = (inRoom || threadScope) && !q.trim() && !filtered && !picking && !items.length && !failed && !prepared?.error;
  let index = -1;
  // 묶음 셋(AI 줄 · 채널/다이렉트 · 에이전트 작업)은 위 order 차례로 그려요. 부르는 차례대로 줄 번호(index)를 매겨요.
  const drawAsk = () => (
    <React.Fragment key="ask">
      {asks.length > 0 && <div className="palette-label">{t('nav.search.askAi')}</div>}
      {asks.map((text) => {
        index += 1;
        const i = index;
        return (
          <button key={text} role="option" id={`${listId}-${i}`} aria-selected={pick === i} tabIndex={-1} className={`palette-item${pick === i ? ' on' : ''}`} onMouseMove={() => setPick(i)} onClick={() => choose({ type: 'ask', text })}>
            <span className="palette-tile ask" aria-hidden="true"><Icon.Spark size={15} /></span>
            <span className="palette-main"><span className="palette-title">{text}</span>{query && askStatus?.agent && <span className="palette-asksub">{askStatus.agent.name}</span>}</span>
          </button>
        );
      })}
    </React.Fragment>
  );
  const drawMore = (id, extra) => {
    if (!(extra > 0)) return null;
    index += 1;
    const i = index;
    return <MoreRow key={`more-${id}`} id={`${listId}-${i}`} on={pick === i} n={extra} onPick={() => setPick(i)} onChoose={() => choose({ type: 'more', id })} />;
  };
  const drawRooms = (g) => (
    <React.Fragment key={g.id}>
      <div className="palette-label">{g.label}</div>
      {g.hits.map((r) => {
        index += 1;
        const i = index;
        return (
          <button key={r.id} role="option" id={`${listId}-${i}`} aria-selected={pick === i} tabIndex={-1} className={`palette-item${pick === i ? ' on' : ''}`} onMouseMove={() => setPick(i)} onClick={() => choose({ type: 'room', r })}>
            {r.dm ? <span className="palette-face" aria-hidden="true"><Avatar id={r.dm.userId} name={r.dm.name || r.title} size="sm" /></span> : <span className="palette-face"><RoomTile id={r.id} title={r.title} size={26} /></span>}
            <span className="palette-main"><span className="palette-title"><span className="palette-name" title={r.title}>{highlight(r.title, named.text)}</span>{tagOf(r) && <span className="space-tag">{tagOf(r)}</span>}</span></span>
            {!r.dm && <span className="palette-meta">{t('nav.search.members', { n: r.memberCount })}</span>}
          </button>
        );
      })}
      {drawMore(g.id, g.extra)}
    </React.Fragment>
  );
  const drawAgents = () => ((agentLed.length > 0 || historyFind) && (
    // 에이전트 작업: 채널 줄과 같은 한 줄(이름 · 오른쪽에 플랫폼·폴더), 작업 기록으로 찾았으면 메시지 줄과 같은 두 줄(AgentTaskRow)
    <React.Fragment key="agent">
      {!inAgents && <div className="palette-label">{t('nav.search.group.agent')}</div>}
      {agentLed.map(({ row, hit }) => {
        index += 1;
        const i = index;
        return <AgentTaskRow key={row.key} id={`${listId}-${i}`} on={pick === i} row={row} hit={hit} query={query} onPick={() => setPick(i)} onChoose={() => choose({ type: 'agent', row, hit })} />;
      })}
      {agentLed.length > 0 && drawMore('agent', agentG.extra)}
      {historyFind && (() => {
        index += 1;
        const i = index;
        return <HistoryFindRow key="history" id={`${listId}-${i}`} on={pick === i} query={query} onPick={() => setPick(i)} onChoose={() => choose({ type: 'history' })} />;
      })()}
    </React.Fragment>
  ));
  return (
    <div className={`overlay top${box0 ? ' pinned' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !menuDismissedBy(e.nativeEvent)) onClose(); }}>
      <div className={`palette${threadScope ? ' thread-search-palette' : ''}${blank ? ' blank' : ''}`} style={box0 ? { left: box0.left, top: box0.top, width: box0.width } : undefined} ref={box} role="dialog" aria-modal="true" aria-label={threadScope ? t('nav.search.dialog.thread') : inRoom ? t('nav.search.dialog.room') : inAgents ? t('nav.search.dialog.agent') : t('nav.search.dialog.all')}>
        <div className="palette-input">
          <Icon.Search size={18} />
          {inRoom && <ScopeChip text={roomScope.title} onWiden={widen} />}
          {inAgents && <ScopeChip className="agent-scope" text={t('nav.search.group.agent')} onWiden={widen} />}
          <input ref={input} autoFocus role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={listId} aria-activedescendant={items.length && pick >= 0 && !picking ? `${listId}-${pick}` : undefined} value={q} placeholder={threadScope ? t('nav.search.dialog.thread') : inRoom ? t('nav.search.dialog.room') : inAgents ? t('nav.search.dialog.agent') : t('nav.topBar.placeholder')} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} aria-label={threadScope ? t('nav.search.input.label.thread') : inRoom ? t('nav.search.input.label.room') : inAgents ? t('nav.search.input.label.agent') : t('nav.search.input.label.all')} />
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
        <div className="palette-list" ref={listRef} onScroll={nearEnd} id={listId} role="listbox" aria-label={t('nav.search.results')} hidden={picking || blank}>
          {/* 물어볼 수 없을 때의 안내는 입력 전에만: 찾는 동안에는 결과가 맨 위 */}
          {hintAsk && askMode === 'noagent' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{t(askStatus?.connected ? 'nav.search.noDefault' : 'nav.search.noAgent')}</span><button type="button" className="btn sm" onClick={() => onAgents?.()}>{t(askStatus?.connected ? 'nav.search.pickDefault' : 'nav.search.connectAgent')}</button></div>}
          {hintAsk && askMode === 'check' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{t('nav.search.needCheck')}</span><button type="button" className="btn sm" onClick={() => onSafety?.()}>{t('nav.search.goCheck')}</button></div>}
          {hintAsk && askMode === 'blocked' && <div className="palette-askno"><Icon.Bot size={16} /><span className="grow">{t('nav.search.blocked')}</span><button type="button" className="btn sm" onClick={() => onAgents?.()}>{t('nav.search.changeAgent')}</button></div>}
          {order.map((id) => (id === 'ask' ? drawAsk() : id === 'agent' ? drawAgents() : drawRooms(roomsLed.find((g) => g.id === id))))}
          {/* 작업 범위의 '맞는 작업이 없어요'는 작업 기록 찾기 결과가 온 뒤에만(오기 전에 잠깐 떴다 사라지지 않게) */}
          {inAgents && query && agentRows && !agentG.hits.length && contentSettled && <div className="palette-empty none" role="status">{sentenceLines(t('solo.ui.noMatch', { q: query }))}</div>}
          {botG.hits.length > 0 && (
            // 서비스 봇: 채널 줄과 같은 한 줄(SvcBotRow). 누르면 그 봇 화면으로 가요.
            <>
              <div className="palette-label">{t('nav.lists.svcbot')}</div>
              {botG.hits.map((b) => {
                index += 1;
                const i = index;
                return <SvcBotRow key={b.id} id={`${listId}-${i}`} on={pick === i} b={b} query={named.text} onPick={() => setPick(i)} onChoose={() => choose({ type: 'bot', b })} />;
              })}
              {drawMore('bot', botG.extra)}
            </>
          )}
          {toolG.hits.length > 0 && (
            <>
              <div className="palette-label">{t('nav.lists.tools')}</div>
              {toolG.hits.map((x) => {
                index += 1;
                const i = index;
                return <ToolPalRow key={x.key} id={`${listId}-${i}`} on={pick === i} item={x} src={x.hasLogo ? toolLogos[x.key] : ''} query={named.text} onPick={() => setPick(i)} onChoose={() => choose({ type: 'tool', x })} />;
              })}
              {drawMore('tool', toolG.extra)}
            </>
          )}
          {/* 찾지 못함: 다른 묶음이 하나도 없으면 가운데 한 번, 있으면 그 아래 한 줄. 더 내려 받다 실패하면 받아 둔 결과의 끝에 한 줄. 누르는 동안에도 찾기 칸이 초점을 지켜요. */}
          {failed && !hits.length && <div className="palette-fail" onMouseDown={(e) => e.preventDefault()}>{items.length === acts.length
            ? <LoadFail text={failText} onRetry={searchAgain} /> : <FailRow text={failText} onRetry={searchAgain} />}</div>}
          {hits.length > 0 && <div className="palette-label">{t('nav.search.messages')}</div>}
          {hits.map((m) => {
            index += 1;
            const i = index;
            return (
              <button key={m.id} role="option" id={`${listId}-${i}`} disabled={pending} aria-selected={!pending && pick === i} tabIndex={-1} className={`palette-item two${!pending && pick === i ? ' on' : ''}`} onMouseMove={pending ? undefined : () => setPick(i)} onClick={() => choose({ type: 'msg', m })}>
                <span className="palette-face" aria-hidden="true">{m.authorIsAi ? <Avatar ai size="sm" /> : <Avatar id={m.authorId} name={m.authorName} size="sm" />}</span>
                <span className="palette-main">
                  <span className="palette-meta-line"><b>{authorLabelOf(m, { botAlias: aliasOf(m) }, t)}</b>{!threadScope && !inRoom && <><span className="palette-room"><RoomTile id={m.roomId} title={m.roomTitle} size={12} />{m.roomTitle}</span>{tagOf(rooms.find((r) => r.id === m.roomId)) && <span className="space-tag">{tagOf(rooms.find((r) => r.id === m.roomId))}</span>}</>}{threadScope ? <span className="palette-reply">{m.threadId ? t('nav.search.reply') : t('nav.search.original')}</span> : m.threadId ? <span className="palette-reply">{t('nav.search.thread')}</span> : null}<time>{shortWhen(m.createdAt)}</time></span>
                  <span className="palette-snippet">{highlight(hitSnippet(m, text, t), text)}</span>
                </span>
              </button>
            );
          })}
          {failed && hits.length > 0 && <div className="palette-fail" onMouseDown={(e) => e.preventDefault()}><FailRow beside text={failText} onRetry={searchAgain} /></div>}
          {/* 찾는 중·받는 중·결과 없음은 어느 묶음에도 맞는 줄이 없을 때 한 줄만(채널·DM·에이전트 작업·서비스 봇이 맞았는데 아래에 함께 뜨지 않게) */}
          {bare && filling && <div className="palette-empty" role="status"><LoadingText text={historyFilling()} /></div>}
          {bare && !filling && loadingNow && <div className="palette-empty" role="status"><LoadingText text={t('nav.search.searching')} /></div>}
          {bare && !filling && !loadingNow && <div className="palette-empty none" role="status">{sentenceLines(t('nav.search.noResult', { q: [text, filterLabel(filters)].filter(Boolean).join(' · ') }) + (prepared?.partial ? ` ${t('nav.search.partial')}` : ''))}</div>}
          {rootId && prepared?.error && !failed && <div className="palette-fail" onMouseDown={(e) => e.preventDefault()}>{items.length === acts.length
            ? <LoadFail error={prepared} text={prepared.denied ? prepared.error : t('nav.search.repliesFailed')} onRetry={prep.reread} /> : <FailRow error={prepared} text={prepared.denied ? prepared.error : t('nav.search.repliesFailed')} onRetry={prep.reread} />}</div>}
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
        <div className="palette-foot" hidden={blank}>
          <span className="palette-brand"><AppMark size={16} />{BRAND_NAME}</span>
          {text && hits.length > 0 && <span className="palette-count">{t(hits.length >= limit || (hits.length >= HIT_PAGE && (hitsFailed || searching)) ? 'nav.search.countMore' : 'nav.search.count', { n: hits.length })}</span>}
        </div>
      </div>
    </div>
  );
}
