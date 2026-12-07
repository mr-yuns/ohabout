// 홈의 세션 목록을 그리기 전의 순수 계산: 거르기(검색·플랫폼·보관), 플랫폼·폴더별 묶기, 접기·더 보기를 반영한 줄 목록, 키보드 이동,
// 선택 모드(클릭·Shift 범위·전체 선택), 세션 메뉴의 항목, 보관·삭제의 확인 글과 결과 글(시험: test/soloList.test.mjs)
// 한 줄의 모양은 메인 프로세스(electron/soloSessions.mjs 의 sessionRows)가 준 것: { key, ai, id, name, cwd, at, channel?, busy?, elsewhere?, fresh?, archived?, home?, homeOk?, locked? }
// 거르기와 범위 계산은 메인 프로세스와 같은 함수(electron/soloRange.mjs)를 씁니다.
import { filterSessions, historyAgent, scopeRows, SCOPE_EXCEPT_MAX } from '../../electron/soloRange.mjs';
import { aiLabelOf, agentLabel, aiCheckLabel, subjectJosa } from './format.js';
import { CHAT_PLATFORM_IDS, isAcpPlatform } from '../../electron/agentPlatforms.mjs';

import { sessionRoomOf as channelName } from '../../core/workspaceText.mjs';
import { thatRoom } from '../../core/roomTerms.mjs';

export { filterSessions, historyAgent, scopeRows };

export function agentHistoryItems(rows, { group = 'recent', closed = new Set(), archOpen = new Set(), all = false, now = 0 } = {}) {
  const ordered = [...rows].sort((a, b) => (b.at || 0) - (a.at || 0) || a.key.localeCompare(b.key));
  const live = ordered.filter(row => !row.archived);
  const pinned = live.filter(row => row.pinned && !row.channel);
  const normal = live.filter(row => !row.pinned || row.channel);
  const archived = ordered.filter(row => row.archived);
  const item = row => ({ type: 'row', id: row.key, row, compact: true });
  const out = pinned.length ? [{ type: 'pinned', id: 'pinned', count: pinned.length, rows: pinned }, ...pinned.map(item)] : [];
  if (group === 'agent') {
    const groups = new Map();
    for (const row of normal) {
      const agent = historyAgent(row);
      const groupRows = groups.get(agent) || [];
      groupRows.push(row);
      groups.set(agent, groupRows);
    }
    for (const [agent, groupRows] of groups) {
      const fold = `agent:${agent}`;
      const open = all || !closed.has(fold);
      out.push({ type: 'ai', id: fold, fold, agent, open, count: groupRows.length });
      if (open) out.push(...groupRows.map(item));
    }
  } else {
    let previous;
    for (const row of normal) {
      const day = now && dayBucket(row.at, now);
      if (day && day !== previous) out.push({ type: 'day', id: `recent:${day}`, label: day });
      previous = day;
      out.push(item(row));
    }
  }
  if (archived.length) {
    const fold = 'archive:agents';
    const open = all || archOpen.has(fold);
    out.push({ type: 'arch', id: fold, fold, open, count: archived.length });
    if (open) out.push(...archived.map(item));
  }
  return out;
}

export const GROUP_ROWS = 5; // 폴더 하나에 처음 보이는 세션 수(나머지는 "N개 더 보기")

/** 폴더 경로를 화면에 보일 이름으로: name 은 마지막 폴더 이름, path 는 홈을 ~ 로 줄인 전체 경로. 폴더를 모르면 빈 값. */
export function folderName(cwd, home = '') {
  const raw = String(cwd || '');
  if (/^\/+$/.test(raw)) return { name: '/', path: '/' }; // 디스크 맨 위
  const p = raw.replace(/\/+$/, '');
  if (!p) return { name: '', path: '' };
  const h = String(home || '').replace(/\/+$/, '');
  const path = h && (p === h || p.startsWith(`${h}/`)) ? `~${p.slice(h.length)}` : p;
  return { name: p.split('/').pop() || '/', path };
}

/** 폴더(작업 디렉터리)별로 묶습니다. 묶음은 가장 최근에 쓴 세션 순, 묶음 안도 최근순. 폴더를 모르는 세션은 맨 끝의 한 묶음. */
export function groupSessions(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const cwd = r.cwd || '';
    if (!by.has(cwd)) by.set(cwd, { cwd, rows: [], at: 0 });
    const g = by.get(cwd);
    g.rows.push(r);
    g.at = Math.max(g.at, r.at || 0);
  }
  const groups = [...by.values()];
  for (const g of groups) g.rows.sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.key).localeCompare(String(b.key)));
  return groups.sort((a, b) => (!a.cwd === !b.cwd ? (b.at - a.at) || a.cwd.localeCompare(b.cwd) : a.cwd ? -1 : 1));
}

/**
 * 화면에 그릴 줄 목록: 묶음 머리 줄, 그 아래 세션 줄(접은 묶음은 머리 줄만), 세션이 많은 묶음은 처음 몇 개와 "더 보기" 줄.
 * closed: 접은 폴더, more: 모두 펼친 폴더, selected: 고른 세션(더 보기 뒤에 있어도 보이게 그 묶음은 펼침). 검색 중(all)에는 모두 보입니다.
 */
// prefix: 같은 폴더가 두 플랫폼 묶음에 다 있을 때 접기·더 보기를 따로 기억하는 앞붙임(전체 탭). 각 줄의 fold 가 접기·더 보기의 이름입니다.
// compact: 세션이 하나뿐인 폴더는 묶음 머리 없이 그 세션 줄 하나로(줄에 폴더 이름을 함께 보임). 세션이 아주 많을 때 목록 길이를 줄입니다.
// now: 주면 묶음의 마지막 사용 날짜가 바뀌는 곳에 날짜 구분 줄({ type: 'day', label: 오늘·어제·이번 주·그 전 })을 넣습니다.
export function listItems(groups, { closed = new Set(), more = new Set(), selected = '', all = false, per = GROUP_ROWS, prefix = '', compact = false, now = 0 } = {}) {
  const out = [];
  let day = '';
  // 날짜 구분을 쓸 때는 폴더가 비어 있는 묶음도 최근 사용 시각에 맞는 날짜에 둡니다.
  const ordered = now ? [...(groups || [])].sort((a, b) => b.at - a.at) : groups || [];
  for (const g of ordered) {
    if (now) {
      const label = dayBucket(g.at, now);
      if (label !== day) { day = label; out.push({ type: 'day', id: `d:${prefix}${label}`, label }); }
    }
    const fold = `${prefix}${g.cwd}`;
    if (compact && g.rows.length === 1) {
      out.push({ type: 'row', id: g.rows[0].key, row: g.rows[0], compact: true, cwd: g.cwd });
      continue;
    }
    const open = all || !closed.has(fold);
    out.push({ type: 'group', id: `g:${fold}`, cwd: g.cwd, fold, count: g.rows.length, open, rows: g.rows });
    if (!open) continue;
    const full = all || more.has(fold) || g.rows.length <= per + 1 || g.rows.slice(per).some((r) => r.key === selected);
    const shown = full ? g.rows : g.rows.slice(0, per);
    for (const r of shown) out.push({ type: 'row', id: r.key, row: r });
    if (!full) out.push({ type: 'more', id: `m:${fold}`, cwd: g.cwd, fold, rest: g.rows.length - per });
  }
  return out;
}

/** 날짜 구분(이 Mac 의 시각 기준): 오늘·어제·이번 주(월요일부터)·그 전. 시각을 모르면 그 전. */
export function dayBucket(at, now = Date.now()) {
  if (!at) return '그 전';
  const d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const today = d0.getTime();
  if (at >= today) return '오늘';
  if (at >= today - 864e5) return '어제';
  const monday = today - ((d0.getDay() + 6) % 7) * 864e5;
  if (at >= monday) return '이번 주';
  return '그 전';
}

// 목록에 줄이 생기는 플랫폼(정해 둔 순서): Claude·Codex 와 ACP 로 붙는 플랫폼. 터미널로만 여는 플랫폼은 세션 줄이 없습니다.
export const AIS = CHAT_PLATFORM_IDS;
/** 플랫폼 기능 차이로 할 수 없는 항목의 까닭(모든 화면이 같은 말) */
export const UNSUPPORTED = '이 에이전트는 지원하지 않아요.';

/**
 * 탭에 맞춘 줄 목록. 개별 탭은 해당 플랫폼의 폴더 묶음을, 전체 탭은 플랫폼별로 나눠
 * 묶음 머리 줄({ type: 'ai' }) 아래에 그 플랫폼의 폴더 묶음을 둡니다(세션이 없는 플랫폼은 묶음 머리도 없음).
 * 보관된 세션은 맨 아래 플랫폼별 묶음({ type: 'arch' }, archOpen 에 있으면 펼침)으로 따로 둡니다. 그 밖의 인자는 listItems 와 같습니다.
 */
export function sessionItems(rows, { tab = '', archOpen = new Set(), ...opts } = {}) {
  const live = (rows || []).filter((r) => !r.archived);
  const pinned = live.filter((r) => r.pinned === true && !r.channel);
  const normal = live.filter((r) => r.pinned !== true || !!r.channel);
  const kept = (rows || []).filter((r) => r.archived);
  const filteredPinned = pinned.filter((r) => !tab || r.ai === tab);
  const out = [];
  if (filteredPinned.length) {
    out.push({ type: 'pinned', id: 'pinned', count: filteredPinned.length, rows: filteredPinned });
    for (const r of filteredPinned) out.push({ type: 'row', id: r.key, row: r, pinned: true, compact: !!opts.compact });
  }
  out.push(...(tab ? listItems(groupSessions(normal.filter((r) => r.ai === tab)), opts) : platformItems(normal, opts)));
  // 맨 아래: 플랫폼별 "보관된 세션" 묶음(처음에는 접힘). 펼치면 그 플랫폼의 보관된 세션이 폴더별로 보입니다.
  for (const ai of tab ? [tab] : AIS) {
    const mine = kept.filter((r) => r.ai === ai);
    if (!mine.length) continue;
    const fold = `arch:${ai}`;
    const open = archOpen.has(fold);
    out.push({ type: 'arch', id: `r:${ai}`, ai, fold, count: mine.length, open, rows: mine });
    if (open) out.push(...listItems(groupSessions(mine), { ...opts, prefix: `arch|${ai}|` }));
  }
  return out;
}

function platformItems(rows, opts) {
  const out = [];
  const closed = opts.closed || new Set();
  for (const ai of AIS) {
    const mine = (rows || []).filter((r) => r.ai === ai);
    if (!mine.length) continue;
    const fold = `ai:${ai}`;
    const open = !!opts.all || !closed.has(fold);
    out.push({ type: 'ai', id: `a:${ai}`, ai, fold, count: mine.length, open });
    if (open) out.push(...listItems(groupSessions(mine), { ...opts, prefix: `${ai}|` }));
  }
  return out;
}

/**
 * 세션 목록의 키보드 이동(순수 계산). index: 지금 포커스한 줄, kind: 'group'|'row'|'more', open: 묶음이 펼쳐졌는지,
 * groupIndex: 세션 줄이면 그 묶음 머리의 자리. → { focus: 옮길 자리 } 또는 { toggle: true }(묶음 접기·펴기), 할 일이 없으면 null.
 */
export function navTarget({ key, index, count, kind, open = false, groupIndex = -1 }) {
  if (!count || index < 0) return null;
  if (key === 'ArrowDown') return { focus: Math.min(index + 1, count - 1) };
  if (key === 'ArrowUp') return { focus: Math.max(index - 1, 0) };
  if (key === 'Home') return { focus: 0 };
  if (key === 'End') return { focus: count - 1 };
  // 플랫폼 묶음 머리(ai)도 폴더 묶음 머리처럼 접고 폅니다.
  const head = kind === 'group' || kind === 'ai' || kind === 'arch';
  if (key === 'ArrowLeft') return head ? (open ? { toggle: true } : null) : groupIndex >= 0 ? { focus: groupIndex } : null;
  if (key === 'ArrowRight' && head) return open ? { focus: Math.min(index + 1, count - 1) } : { toggle: true };
  return null;
}

/** 세션 줄의 이름: 없으면 새 세션은 '새 세션', 그 밖은 '이름 없는 세션'. */
export const sessionName = (row) => String(row?.name || '').trim() || (row?.fresh ? '새 작업' : '이름 없는 작업');

/** "다른 앱에서 열림" 꼬리표의 말풍선(늘 같은 설명). */
export const ELSEWHERE_TIP = 'Claude Code에서 쓰고 있는 작업이에요.';

/**
 * 세션 줄의 꼬리표(이름 아래 한 줄, 넘치면 다음 줄로). 세션마다 다른 사실만 둡니다: 채널(채널 이름만, 앞에 아이콘)·다른 앱에서 열림·쓸 수 없는 폴더.
 * 폴더 수준의 사실(홈 폴더)은 묶음 머리에 한 번(groupTags)이고, 세션이 하나뿐이라 머리 없이 한 줄인 폴더(compact)만 그 줄에 폴더 꼬리표로 둡니다
 * (홈 폴더면 폴더 이름 대신 '홈 폴더' 하나). folder: folderName 의 { name, path }
 * → [{ kind: 'folder'|'home'|'channel'|'elsewhere'|'locked', text, tip?, label?, warn? }]
 */
export function rowTags(row, { compact = false, folder = { name: '', path: '' } } = {}) {
  const r = row || {};
  const out = [];
  if (compact) {
    if (r.home) out.push({ kind: 'home', text: '홈 폴더', tip: folder.path, warn: true });
    else out.push({ kind: 'folder', text: folder.name || '폴더를 알 수 없음', tip: folder.path });
  }
  if (r.channel) {
    const title = String(r.channel.title || '').trim() || '이름 없는 작업';
    out.push({ kind: 'channel', text: title, label: `‘${title}’ 작업` });
  }
  // 다른 앱에서 열림은 경고가 아니라 상태 알림이라 중립 회색 칩이에요(주황은 내 차례·쓸 수 없는 폴더처럼 할 일이 있을 때만).
  if (r.elsewhere) out.push({ kind: 'elsewhere', text: '다른 앱에서 열림', tip: ELSEWHERE_TIP });
  if (r.locked) out.push({ kind: 'locked', text: '사용할 수 없는 폴더', warn: true });
  return out;
}

/** 폴더 묶음 머리의 꼬리표: 그 폴더가 홈 폴더 전체면 '홈 폴더' 한 번(묶음 안 줄에는 되풀이하지 않음). */
export function groupTags(group) {
  return (group?.rows || []).some((r) => r.home) ? [{ kind: 'home', text: '홈 폴더', warn: true }] : [];
}

/** 세션 줄의 도움말(마우스를 올렸을 때): 채널에 묶인 세션, 일하는 중. 다른 앱에서 열림은 꼬리표의 말풍선(ELSEWHERE_TIP)이 알려 줍니다. */
export function sessionNote(row) {
  // 작업 공간 세션(channel.workspace)은 여기서 이어 가요(서비스 봇 v2 PR 7). 옮기지 않은 옛 방 세션만 채널로 보내요.
  if (row?.channel?.workspace) return `${channelName(row.channel)} 작업 공간이에요. 누르면 여기서 이어 가요. ${thatRoom(row.channel.dm, '의')} 작업 공간 패널과 같은 기록이에요.`;
  if (row?.channel) return `${channelName(row.channel)} 작업 공간에서 사용 중이에요. 누르면 ${thatRoom(row.channel.dm, '의')} 작업 공간으로 가요.`;
  if (row?.busy) return '에이전트가 일하고 있어요.';
  if (row?.elsewhere) return 'Claude Code에서도 열려 있어 작업이 엉킬 수 있어요.';
  return '';
}

/** 목록 아래 한 줄: 세션 수와, 아직 다 읽지 못했는지. */
/**
 * 에이전트 목록 위 [전체 에이전트] 고르기의 항목(사용자 결정 '연결됨 + 대화 있음', 폰의 에이전트 칩과 같은 기준).
 * 연결된(지금 쓸 수 있는: 연결함·설치됨·로그인 필요 아님) 에이전트를 먼저, 그다음 연결은 끊겼어도 지난 대화가 남은 에이전트를 둡니다.
 * 각 묶음 안은 플랫폼 순서예요. 고른 값이 둘 다 아니어도(예: 대화를 모두 지움) 단추가 비지 않게 끊긴 쪽에 남깁니다.
 * @returns {Array<{ id: string, off: boolean }>} off: 연결이 끊김(흐리게, "연결 안 됨")
 */
export function agentChoices(check, rows = [], selected = '') {
  const live = CHAT_PLATFORM_IDS.filter((id) => !!check?.[id] && aiCheckLabel(check[id]).ok);
  const used = new Set([...(rows || []).map(historyAgent), ...(selected ? [selected] : [])].filter(Boolean));
  const order = [...CHAT_PLATFORM_IDS, ...[...used].filter((id) => !CHAT_PLATFORM_IDS.includes(id))];
  const off = order.filter((id) => used.has(id) && !live.includes(id));
  return [...live.map((id) => ({ id, off: false })), ...off.map((id) => ({ id, off: true }))];
}

export function listSummary(total, shown, partial) {
  if (!total) return partial ? '작업을 불러오는 중' : '';
  const n = shown === total ? `작업 ${total.toLocaleString('ko-KR')}개` : `작업 ${total.toLocaleString('ko-KR')}개 가운데 ${shown.toLocaleString('ko-KR')}개`;
  return partial ? `${n} · 나머지를 불러오는 중` : n;
}

// ---------- 보관·삭제와 선택 모드

const n = (x) => Number(x || 0).toLocaleString('ko-KR');
const VERB = { archive: '보관', unarchive: '보관 해제', delete: '삭제' };
const DONE = { archive: '보관했어요', unarchive: '보관 해제했어요', delete: '삭제했어요' };

/**
 * 이 세션을 그 동작으로 정리할 수 없는 까닭(할 수 있으면 ''). 채널에 묶인 세션은 모든 동작을 막고,
 * 다른 앱(Claude 앱·Claude Code)에서 열림은 삭제만 막습니다(Claude 보관은 ohabout 목록에서만 숨기는 것이라 그 앱에 닿지 않음). action 이 없으면 삭제로 봅니다.
 * 일하는 중은 막지 않습니다: Claude·Codex 앱처럼 확인 창에서 알리고 하던 일을 멈춘 뒤 정리합니다(manageAsk·deleteAsk).
 */
export function manageBlock(row, { action = 'delete' } = {}) {
  if (!row) return '작업을 찾지 못했어요.';
  if (row.channel) return `${channelName(row.channel)} 작업 공간에서 사용 중이에요.`;
  if (row.elsewhere && action === 'delete') return ELSEWHERE_BLOCK;
  return '';
}
export const ELSEWHERE_BLOCK = '다른 앱(Claude 앱·Claude Code)에서 열려 있어요. 그 앱에서 닫은 뒤 삭제해 주세요.';

/** 선택 모드에서 고를 수 있는 세션인지: 채널에 묶인 세션은 고르지 않습니다(다른 앱에서 열린 세션은 골라서 보관할 수 있고, 삭제할 때 건너뜀). */
export const pickBlock = (row) => manageBlock(row, { action: 'archive' });

/**
 * 선택 모드의 상태: { all, keys, except, anchor }
 * - all 이 거짓: keys 가 고른 세션들
 * - all 이 참(전체 선택): 지금 범위(탭·검색)의 세션 모두에서 except 를 뺀 것. 화면이 키 목록을 넘기지 않고 범위를 넘깁니다(개수 상한에 걸리지 않게).
 */
export const pickStart = (keys = [], anchor = '') => ({ all: false, keys: [...keys], except: [], anchor });

/** 전체 선택을 켜거나 끕니다. */
export const pickAll = (state, on) => ({ all: !!on, keys: [], except: [], anchor: state?.anchor || '' });

/** 그 세션이 선택되었는지. */
export const isPicked = (state, key) => (!state ? false : state.all ? !(state.except || []).includes(key) : (state.keys || []).includes(key));

/** 선택 모드: 한 세션을 더하거나 뺍니다(전체 선택 중이면 뺄 목록에서 넣고 뺌). */
export function pickToggle(state, key, ok = () => true) {
  const base = { all: !!state?.all, keys: state?.keys || [], except: state?.except || [], anchor: key };
  if (!ok(key)) return base;
  const flip = (list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
  return base.all ? { ...base, except: flip(base.except) } : { ...base, keys: flip(base.keys) };
}

/** Shift+클릭: 기준 세션부터 이 세션까지, 화면에 보이는 순서(order)에서 사이의 세션을 모두 더합니다(고를 수 없는 세션은 건너뜀). */
export function pickRange(state, key, order, ok = () => true) {
  const from = order.indexOf(state?.anchor);
  const to = order.indexOf(key);
  if (from < 0 || to < 0) return pickToggle(state, key, ok);
  const [a, b] = from <= to ? [from, to] : [to, from];
  const span = order.slice(a, b + 1).filter((k) => ok(k));
  if (state?.all) {
    const drop = new Set(span);
    return { all: true, keys: [], except: (state.except || []).filter((k) => !drop.has(k)), anchor: key };
  }
  const next = new Set(state?.keys || []);
  for (const k of span) next.add(k);
  return { all: false, keys: [...next], except: [], anchor: key };
}

/**
 * 선택한 세션 줄. scope: 지금 목록의 범위({ tab, query }), rows: 메인이 준 줄 전체, ok(row): 고를 수 있는지.
 * 전체 선택이면 범위의 줄 가운데 고를 수 있는 것에서 뺀 것을 빼고, 아니면 고른 키의 줄.
 */
export function pickedRows(state, rows, scope, ok = () => true) {
  if (!state) return [];
  if (state.all) return scopeRows(rows, { ...scope, except: state.except }).filter(ok);
  const by = new Map((rows || []).map((r) => [r.key, r]));
  return (state.keys || []).map((k) => by.get(k)).filter((r) => r && ok(r));
}

/** 전체 선택 체크 상자의 상태: true(모두)·'mixed'(일부)·false(없음). */
export function pickAllState(state, count) {
  if (!state) return false;
  if (state.all) return (state.except || []).length ? (count > 0 ? 'mixed' : false) : true;
  return (state.keys || []).length ? 'mixed' : false;
}

/**
 * 메인 프로세스에 넘길 것: 전체 선택이면 범위({ scope }), 아니면 키 목록({ keys }). 뺀 목록이 상한을 넘으면 키 목록으로 보냅니다(그것도 넘으면 too 를 참으로).
 * rows: 그 동작으로 할 줄들(키 목록으로 보낼 때 씀), max: 키 목록 상한
 */
export function pickRequest(state, scope, rows, max) {
  if (state?.all && (state.except || []).length <= SCOPE_EXCEPT_MAX) return { scope: { ...scope, except: [...(state.except || [])] } };
  const keys = (rows || []).map((r) => r.key);
  return keys.length > max ? { too: true, keys: [] } : { keys };
}

// ---------- 세션 메뉴(목록 줄의 ⋯·오른쪽 클릭, 대화 머리 줄의 ⋯ 가 함께 씀)

/**
 * 세션 하나의 메뉴 항목과, 막힌 항목의 까닭(메뉴 아래 한 줄씩). target: 목록 줄 또는 세션 정보로 만든 줄
 *   { key, ai, has(한 번 보냄), channel?, archived?, elsewhere?, busy? }
 * resume: 다른 곳에서 열기 판정(solo:resume 'info' 의 답, 아직 모르면 null), working: 지금 그 세션으로 일하는 중, job: 다른 정리가 도는 중
 * → { items: [{ id, label, danger?, disabled, why } | { sep: true }], notes: [한 줄] }
 */
// beside: 목록 줄 메뉴에서 '옆에 나란히 열기'(한 작업 공간)를 보일지. 방에 묶인 대화·보관한 대화는 빼요.
export function sessionMenuItems(target, { resume = null, working = false, job = false, picking = false, beside = false } = {}) {
  const t = target || {};
  const channel = t.channel ? `${channelName(t.channel)} 작업 공간에서 사용 중이에요.` : '';
  const unsent = !t.has ? '아직 보내지 않은 새 작업이에요.' : '';
  const busy = working || t.busy ? '에이전트가 일하는 중이에요.' : '';
  const jobWhy = job ? '다른 작업을 정리하는 중이에요.' : '';
  // 다른 곳에서 열기 판정의 까닭은 첫 문장만(짧게)
  const far = !resume ? '' : !resume.ok ? String(resume.reason || '').split(/(?<=[.?!])\s/)[0] : '';
  const resumeWhy = channel || unsent || far;
  // ACP 대화(Kiro·Cursor 등): 갈래·다른 곳에서 열기(터미널·이어 가는 명령)는 ACP 표준에 그 요청이 없어 할 수 없어요.
  // 항목을 숨기지 않고 흐리게 두고 까닭("이 에이전트는 지원하지 않아요")을 보여요(모든 플랫폼이 같은 메뉴, docs/ACP.md 플랫폼 동등성).
  const acp = isAcpPlatform(t.ai);
  const noAcp = acp ? UNSUPPORTED : '';
  const items = [
    ...(beside && !t.channel && !t.archived ? [{ id: 'beside', label: '옆에 나란히 열기', why: '' }, { sep: true }] : []),
    ...(!t.channel && !t.archived ? [{ id: 'pin', label: t.pinned ? '작업 고정 해제' : '작업 고정', why: '' }] : []),
    ...(t.unreadReply && !t.channel ? [{ id: 'read', label: '읽음으로 표시', why: '' }] : []),
    { id: 'rename', label: '이름 바꾸기', why: channel },
    { id: 'fork', label: '작업 분기', why: noAcp || channel || unsent || busy },
    { id: 'export', label: '작업 내보내기', why: channel || (t.hasLocalTranscript ? '' : unsent) },
    ...(t.ai === 'claude' ? [{ id: 'desktop', label: 'Claude 앱에서 열기', why: resumeWhy || (resume?.busy ? busy || (typeof resume.busy === 'string' ? resume.busy : '에이전트가 일하는 중이에요.') : ''), wait: !resume }] : []),
    { id: 'open', label: '터미널에서 열기', why: noAcp || resumeWhy, wait: !acp && !resume },
    { id: 'copy', label: '이어 가는 명령 복사', why: noAcp || resumeWhy, wait: !acp && !resume },
    { sep: true },
    ...(picking ? [] : [{ id: 'pick', label: '선택', why: '' }]),
    t.archived
      ? { id: 'unarchive', label: '보관 해제', why: channel || jobWhy }
      : { id: 'archive', label: '보관', why: channel || unsent || jobWhy },
    { sep: true },
    { id: 'delete', label: '삭제', danger: true, why: channel || (t.elsewhere ? '다른 앱에서 열려 있어 삭제할 수 없어요.' : '') || jobWhy },
  ].map((x) => (x.sep ? x : { ...x, disabled: !!x.why || !!x.wait }));
  // 막힌 까닭: 같은 까닭은 한 번만, 한 문장씩(어느 항목이 막혔는지는 흐린 항목이 보여 줌)
  const notes = [...new Set(items.filter((x) => !x.sep && x.why).map((x) => (/[.?!]$/.test(x.why) ? x.why : `${x.why}.`)))];
  return { items: items.map(({ wait, ...x }) => x), notes };
}

/** 플랫폼별 개수 글: "Claude 세션 3개" · "Claude 세션 3개·Codex 세션 2개" */
export function countText(rows) {
  const by = AIS.map((ai) => [ai, (rows || []).filter((r) => r.ai === ai).length]).filter(([, c]) => c > 0);
  return by.map(([ai, c]) => `${aiLabelOf(ai) || ai} 작업 ${n(c)}개`).join('·') || '작업 0개';
}

/**
 * 보관·보관 해제·삭제의 확인 글(질문 한 줄 + 꼭 필요할 때만 짧은 보조 한 줄. 확인 창이 첫 "?" 에서 나눔).
 * 건너뛸 세션 수 같은 세부는 넣지 않고 끝난 뒤 결과 알림(manageResult)에 둡니다. name: 하나일 때 그 이름.
 */
export function manageAsk(action, rows, { name = '', busy = 0 } = {}) {
  const list = rows || [];
  const q = name && list.length === 1 ? `‘${name}’ 작업을 ${VERB[action]}할까요?` : `작업 ${n(list.length)}개를 ${VERB[action]}할까요?`;
  // Claude 는 플랫폼에 보관 기능이 없어 ohabout 목록에서만 숨깁니다(Claude 앱·Claude Code 목록에는 그대로 남음).
  const sub = action === 'delete' ? '되돌릴 수 없어요.' : action === 'archive' ? (list.some((r) => r?.ai === 'claude') ? 'Claude 작업은 ohabout 목록에서만 숨겨요.' : '보관된 작업에서 꺼낼 수 있어요.') : '';
  // 일하는 중인 세션은 Claude·Codex 앱처럼 하던 일을 멈추고 정리합니다(건너뛰지 않음).
  const working = busy <= 0 ? '' : list.length === 1 ? `지금 일하는 중이라 하던 일을 멈추고 ${VERB[action]}해요.` : `${n(busy)}개는 일하는 중이라 하던 일을 멈추고 ${VERB[action]}해요.`;
  return [q, sub, working].filter(Boolean).join(' ');
}

/** 일괄 처리 결과 → 알림 글(짧게 한두 문장)과 종류. res: 메인 프로세스(soloRunner.manage)의 결과 */
export function manageResult(res, { claude = false } = {}) {
  if (!res) return { text: '', kind: '' };
  const { channel = 0, busy = 0, elsewhere = 0, fresh = 0, unavailable = 0 } = res.skipped || {};
  // 하나만 정리했는데 건너뛰었으면 "0개를 삭제했어요." 대신 까닭만 알립니다.
  const one = res.total === 1 && !res.ok && !res.failed;
  const parts = one ? [] : [`${n(res.ok)}개를 ${DONE[res.action]}.`];
  if (res.stopped) parts.push(`중지해서 ${n(res.total - res.done)}개는 남았어요.`);
  const skip = (count, why) => { if (Number(count) > 0) parts.push(one ? `${why}이라 ${VERB[res.action]}하지 못했어요.` : `${n(count)}개는 ${why}이라 건너뛰었어요.`); };
  skip(channel, '채널이나 다이렉트 메시지에서 사용하는 작업');
  skip(elsewhere, '다른 앱(Claude 앱·Claude Code)에서 열려 있는 작업');
  skip(busy, '하던 일이 멈추지 않는 작업');
  skip(fresh, '아직 보내지 않은 새 작업');
  skip(unavailable, '이 Mac에서 그 에이전트를 사용할 수 없는 상태');
  if (claude && res.action === 'archive' && res.ok > 0) parts.push('Claude 작업은 Claude 앱 목록에 그대로 있어요.');
  const reason = String(res.reason || '').trim().split(/(?<=[.?!])\s/)[0];
  if (res.failed) parts.push(`${n(res.failed)}개는 하지 못했어요.${reason ? ` ${/[.?!]$/.test(reason) ? reason : `${reason}.`}` : ''}`);
  return { text: parts.join(' '), kind: res.failed ? 'error' : '' };
}

/** 최근순 개인 목록에서 다음 새 답변으로 이동합니다. 보관한 세션은 직접 열 때만 표시합니다. */
export function nextUnreadReply(rows, previous) {
  const unread = rows.filter(row => row.unreadReply && !row.channel && !row.archived);
  if (!unread.length) return null;
  const i = previous ? unread.findIndex(row => row.key === previous.key && row.unreadReply === previous.id) : -1;
  return unread[(i + 1) % unread.length];
}

// ---------- 세션 상태(목록 줄·작업 공간 탭·막대의 에이전트 배지가 함께 씀, docs/design/screens/agents-home.md "세션 상태")
// 네 가지 중 하나만 보입니다: 내 차례 > 일하는 중 > 실패 > 끝남(새 답변).

/** 기다리는 요청 하나의 종류: 질문(choice)·계획 확인(plan)·입력(form)·그 밖의 승인 */
export function waitKind(req) {
  if (req?.choice) return 'question';
  if (req?.kind === 'plan' || req?.tool === 'ExitPlanMode') return 'plan';
  if (req?.form) return 'form';
  return 'approval';
}
export const WAIT_TIP = { approval: '승인을 기다려요', question: '질문에 답을 기다려요', plan: '계획 확인을 기다려요', form: '입력을 기다려요' };

/** 홈 세션의 기다리는 요청 → Map(세션 키 → 먼저 온 요청의 종류). 채널(숫자 roomId)의 요청은 뺍니다. */
export function waitingSessions(approvals = []) {
  const out = new Map();
  for (const req of approvals || []) {
    if (typeof req?.roomId === 'string' && req.roomId && !out.has(req.roomId)) out.set(req.roomId, waitKind(req));
  }
  return out;
}

// 에이전트 대화 알림의 주어: "Claude Code가"·"Cursor가". 에이전트를 모르면 "에이전트가"(docs/glossary.md 말씨: 알림은 에이전트 이름으로).
// 이름은 설정 › 에이전트 연결과 같은 이름(agentLabel)이에요. 두 앱의 승인·알림 주어를 같게 맞췄어요.
export function agentSubject(ai) {
  const agent = agentLabel(ai);
  return agent ? `${agent}${subjectJosa(agent)}` : '에이전트가';
}

// 에이전트 대화의 답 알림: "Cursor가 ‘로그인 버그 고치기’에 답했어요." 대화 이름을 모르면 "Cursor가 답했어요."
export function agentAnsweredText(ai, name) {
  const title = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return `${agentSubject(ai)} ${title ? `‘${title}’에 ` : ''}답했어요.`;
}

/** 오류 글을 말풍선에 넣을 한 줄로: 첫 줄만, 앞의 "작업을 끝내지 못했어요."는 빼고, 길면 80자에서 자름. */
export function failNote(message) {
  const line = String(message || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  const body = line.replace(/^작업을 끝내지 못했어요\.\s*/, '') || line;
  return body.length > 80 ? `${body.slice(0, 79)}…` : body;
}

/**
 * 세션 하나의 상태 → { state: 'turn'|'busy'|'failed'|'done'|'', tip }
 * wait: waitKind 값(기다리는 요청이 있으면), busy: 일하는 중, failed: 마지막 차례가 오류로 끝난 까닭(한 줄), unread: 새 답변
 */
export function sessionStatus({ wait = '', busy = false, failed = '', unread = false } = {}) {
  if (wait) return { state: 'turn', tip: WAIT_TIP[wait] || WAIT_TIP.approval };
  if (busy) return { state: 'busy', tip: '일하는 중' };
  if (failed) return { state: 'failed', tip: `멈췄어요: ${failNote(failed)}` };
  if (unread) return { state: 'done', tip: '새 답변' };
  return { state: '', tip: '' };
}

/** 실패 표시를 지움(다시 보냈거나 그 세션을 열었을 때): 지울 것이 없으면 같은 객체를 돌려줘 화면을 다시 그리지 않습니다. */
export function forgetFailed(failed, keys) {
  const gone = [].concat(keys || []).filter((k) => failed && Object.hasOwn(failed, k));
  if (!gone.length) return failed;
  const next = { ...failed };
  for (const k of gone) delete next[k];
  return next;
}
