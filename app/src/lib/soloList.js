// 홈의 세션 목록을 그리기 전의 순수 계산: 거르기(검색·플랫폼·보관), 플랫폼·폴더별 묶기, 접기·더 보기를 반영한 줄 목록, 키보드 이동,
// 선택 모드(클릭·Shift 범위·전체 선택), 세션 메뉴의 항목, 보관·삭제의 확인 글과 결과 글(시험: test/soloList.test.mjs)
// 한 줄의 모양은 메인 프로세스(electron/soloSessions.mjs 의 sessionRows)가 준 것: { key, ai, id, name, cwd, at, channel?, busy?, elsewhere?, fresh?, archived?, home?, homeOk?, locked? }
// 거르기와 범위 계산은 메인 프로세스와 같은 함수(electron/soloRange.mjs)를 씁니다.
import { filterSessions, historyAgent, plainFolder, scopeRows, SCOPE_EXCEPT_MAX } from '../../electron/soloRange.mjs';
import { aiLabelOf, agentLabel, aiCheckLabel } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { stopsLine } from './roomExit.js';
import { resetWhen } from './aiTasks.js';
import { CHAT_PLATFORM_IDS, isAcpPlatform } from '../../electron/agentPlatforms.mjs';

import { sessionRoomOf as channelName } from '../../core/workspaceText.mjs';
import { roomKind, thatRoom } from '../../core/roomTerms.mjs';

export { filterSessions, historyAgent, scopeRows };

// 채널·다이렉트 메시지에 묶인 작업의 자리 글 자료: 한국어는 이름 구절(name)을, 영어는 제목·종류로 문장을 꾸며요.
const whereOf = (ch) => ({ name: channelName(ch), title: String(ch?.title || '').trim(), kind: roomKind(ch?.dm) || '' });

export function agentHistoryItems(rows, { group = 'recent', closed = new Set(), archOpen = new Set(), all = false, now = 0 } = {}) {
  const ordered = [...rows].sort((a, b) => (b.at || 0) - (a.at || 0) || a.key.localeCompare(b.key));
  const live = ordered.filter(row => !row.archived);
  const pinned = live.filter(row => row.pinned);
  const normal = live.filter(row => !row.pinned);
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
/** 폴더가 든 윗폴더(folderName 의 path 에서). 같은 이름의 폴더를 가르는 회색 글에 써요. */
export const parentPath = (path) => path.slice(0, path.lastIndexOf('/')) || (path.length > 1 && path[0] === '/' ? '/' : '');

/** 보일 줄이 없지만(보관한 것은 세지 않음) 아직 읽는 플랫폼이 있는 목록(waiting, main soloSessions.mjs): "작업이 없어요"가 아니라 불러오는 중으로 보여요 */
export const listLoading = (list) => !list?.rows?.some((r) => !r.archived) && !!list?.waiting?.length;
/** 보일 줄이 없는데 읽지 못한 플랫폼이 있는 목록: 작업이 없는 것이 아니라 모르는 것 */
export const listFailed = (list) => !list?.rows?.some((r) => !r.archived) && Object.values(list?.errors || {}).some(Boolean);

/** 폴더(작업 디렉터리)별로 묶습니다. 묶음은 가장 최근에 쓴 세션 순, 묶음 안도 최근순. 폴더를 모르는 세션은 맨 끝의 한 묶음. */
export function groupSessions(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const cwd = plainFolder(r.cwd);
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
// prefix: 보관한 작업 안의 같은 폴더를 따로 접고 펴게 하는 앞붙임. 각 줄의 fold 가 접기·더 보기의 이름입니다.
export function listItems(groups, { closed = new Set(), more = new Set(), selected = '', all = false, per = GROUP_ROWS, prefix = '' } = {}) {
  const out = [];
  for (const g of groups || []) {
    const fold = `${prefix}${g.cwd}`;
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
  if (!at) return t('solo.day.earlier');
  const d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const today = d0.getTime();
  if (at >= today) return t('common.today');
  if (at >= today - 864e5) return t('common.yesterday');
  const monday = today - ((d0.getDay() + 6) % 7) * 864e5;
  if (at >= monday) return t('solo.day.thisWeek');
  return t('solo.day.earlier');
}

// 목록에 줄이 생기는 플랫폼(정해 둔 순서): Claude·Codex 와 ACP 로 붙는 플랫폼. 터미널로만 여는 플랫폼은 세션 줄이 없습니다.
export const AIS = CHAT_PLATFORM_IDS;
/** 플랫폼 기능 차이로 할 수 없는 항목의 까닭(모든 화면이 같은 말) */
export const unsupportedText = () => t('solo.unsupported');

/**
 * 폴더별 보기의 줄 목록: 폴더 묶음이 바로 나오고(최근에 쓴 폴더부터), 같은 폴더의 작업은 플랫폼이 달라도 한 묶음이에요(줄 앞 아이콘이 플랫폼을 알려 줌).
 * 고정한 작업은 맨 위에, 보관한 작업은 맨 아래 한 묶음(archOpen 에 있으면 펼침)에 폴더별로. 그 밖의 인자는 listItems 와 같습니다.
 */
export function sessionItems(rows, { archOpen = new Set(), ...opts } = {}) {
  const live = (rows || []).filter((r) => !r.archived);
  const pinned = live.filter((r) => r.pinned === true);
  const kept = (rows || []).filter((r) => r.archived);
  const out = pinned.length ? [{ type: 'pinned', id: 'pinned', count: pinned.length, rows: pinned }, ...pinned.map((r) => ({ type: 'row', id: r.key, row: r, pinned: true, compact: true }))] : [];
  out.push(...listItems(groupSessions(live.filter((r) => r.pinned !== true)), opts));
  if (kept.length) {
    const fold = 'archive:agents';
    const open = archOpen.has(fold);
    out.push({ type: 'arch', id: fold, fold, count: kept.length, open });
    if (open) out.push(...listItems(groupSessions(kept), { ...opts, prefix: 'arch|' }));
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
export const sessionName = (row) => String(row?.name || '').trim() || (row?.fresh ? t('solo.newTask') : t('solo.unnamedTask'));

/** "다른 앱에서 열림" 꼬리표의 말풍선(늘 같은 설명). */
export const elsewhereTip = () => t('solo.elsewhereTip');

/**
 * 세션 줄의 꼬리표(이름 아래 한 줄, 넘치면 다음 줄로). 세션마다 다른 사실만 둡니다: 채널(채널 이름만, 앞에 아이콘)·다른 앱에서 열림·쓸 수 없는 폴더.
 * 폴더 수준의 사실(홈 폴더)은 묶음 머리에 한 번(groupTags)이고, 세션이 하나뿐이라 머리 없이 한 줄인 폴더(compact)만 그 줄에 폴더 꼬리표로 둡니다
 * (홈 폴더면 폴더 이름 대신 '홈 폴더' 하나). folder: folderName 의 { name, path }
 * 채널에서 온 작업은 채널 이름이 폴더 자리에 와요: 폴더 이름은 저장소 이름이라 줄마다 같은 말이 되풀이돼서, 전체 경로만 채널 꼬리표의 말풍선에 적어요.
 * → [{ kind: 'folder'|'home'|'channel'|'elsewhere'|'locked', text, tip?, label?, warn? }]
 */
export function rowTags(row, { compact = false, folder = { name: '', path: '' } } = {}) {
  const r = row || {};
  const out = [];
  if (r.channel) {
    const title = String(r.channel.title || '').trim() || t('solo.unnamedTask');
    out.push({ kind: 'channel', text: title, label: t('solo.tag.taskLabel', { title }), ...(compact && folder.path ? { tip: `${title}\n${folder.path}` } : {}) });
  }
  if (compact && r.home) out.push({ kind: 'home', text: t('solo.homeFolder'), tip: folder.path, warn: true });
  else if (compact && !r.channel) out.push({ kind: 'folder', text: folder.name || t('solo.unknownFolder'), tip: folder.path });
  if (r.rewound) out.push({ kind: 'rewound', text: t('solo.tag.rewound') });
  // 다른 앱에서 열림은 경고가 아니라 상태 알림이라 중립 회색 칩이에요(주황은 내 차례·쓸 수 없는 폴더처럼 할 일이 있을 때만).
  if (r.elsewhere) out.push({ kind: 'elsewhere', text: t('solo.tag.elsewhere'), tip: elsewhereTip() });
  if (r.locked) out.push({ kind: 'locked', text: t('solo.tag.locked'), warn: true });
  return out;
}

/** 폴더 묶음 머리의 꼬리표: 그 폴더가 홈 폴더 전체면 '홈 폴더' 한 번(묶음 안 줄에는 되풀이하지 않음). */
export function groupTags(group) {
  return (group?.rows || []).some((r) => r.home) ? [{ kind: 'home', text: t('solo.homeFolder'), warn: true }] : [];
}

/** 세션 줄의 도움말(마우스를 올렸을 때): 채널에 묶인 세션, 일하는 중. 다른 앱에서 열림은 꼬리표의 말풍선(elsewhereTip)이 알려 줍니다. */
export function sessionNote(row) {
  // 작업 공간 세션(channel.workspace)은 여기서 이어 가요(서비스 봇 v2 PR 7). 옮기지 않은 옛 방 세션만 채널로 보내요.
  if (row?.channel?.workspace) return t('solo.note.workspace', { ...whereOf(row.channel), room: thatRoom(row.channel.dm, '의', t) }); // hangul-ok: phase 4.4 (core josa argument)
  if (row?.channel) return t('solo.note.channel', { ...whereOf(row.channel), room: thatRoom(row.channel.dm, '의', t) }); // hangul-ok: phase 4.4 (core josa argument)
  if (row?.busy) return t('solo.note.busy');
  if (row?.elsewhere) return t('solo.note.elsewhere');
  return '';
}

/**
 * 플랫폼 거르기 칩의 작업 수(Mac 에이전트 목록·폰 에이전트 탭): 지금 목록에 보일 작업(검색어가 있으면 찾은 작업) 가운데 플랫폼마다 몇 개인지.
 * 보관한 작업은 맨 아래 접힌 묶음이 제 수를 따로 보여서 세지 않아요.
 * 고른 칩만 수를 보이고(전체 170 · [아이콘] 42), 고르지 않은 칩은 말풍선·읽기 이름으로 알려요.
 * @returns {{ all: number, by: Map<string, number> }}
 */
export function platformCounts(rows = []) {
  const by = new Map();
  let all = 0;
  for (const r of rows || []) {
    if (r.archived) continue;
    all += 1;
    const id = historyAgent(r);
    if (id) by.set(id, (by.get(id) || 0) + 1);
  }
  return { all, by };
}

/**
 * 에이전트 목록 위 [전체 에이전트] 고르기의 항목(폰의 에이전트 칩과 같은 기준): 지금 쓸 수 있는(연결함·설치됨·로그인 필요 아님) 에이전트만, 플랫폼 순서.
 * 2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만 고를 수 있어요. 연결이 끊긴 플랫폼은 지난 작업이 있어도 칩에 두지 않아요(그 작업은 '전체'에 그대로).
 * 예전 인자(rows·selected)는 받아도 쓰지 않아요.
 * @returns {Array<{ id: string }>}
 */
export function agentChoices(check) {
  return CHAT_PLATFORM_IDS.filter((id) => !!check?.[id] && aiCheckLabel(check[id]).ok).map((id) => ({ id }));
}

// ---------- 보관·삭제와 선택 모드

const verbOf = (action) => t(`solo.verb.${action}`);

/**
 * 이 세션을 그 동작으로 정리할 수 없는 까닭(할 수 있으면 ''). 채널에 묶인 세션은 삭제만 막아요(보관은 에이전트 목록에서만 치우고 작업 공간은 그대로, 2026-12-29 소유자 요청).
 * 다른 앱(Claude 앱·Claude Code)에서 열림은 삭제만 막습니다(Claude 보관은 ohabout 목록에서만 숨기는 것이라 그 앱에 닿지 않음). action 이 없으면 삭제로 봅니다.
 * 일하는 중은 막지 않습니다: Claude·Codex 앱처럼 확인 창에서 알리고 하던 일을 멈춘 뒤 정리합니다(manageAsk·deleteAsk).
 */
export function manageBlock(row, { action = 'delete' } = {}) {
  if (!row) return t('solo.block.missing');
  if (row.channel && action === 'delete') return t('solo.block.channel', whereOf(row.channel));
  if (row.elsewhere && action === 'delete') return elsewhereBlock();
  return '';
}
export const elsewhereBlock = () => t('solo.block.elsewhere');

/** 선택 모드에서 고를 수 있는 세션인지: 채널에 묶인 세션과 다른 앱에서 열린 세션도 골라서 보관할 수 있고, 삭제할 때 건너뜁니다. */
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
// wait: 이 작업이 기다리는 것(waitingSessions 의 값). 있으면 '일하는 중' 대신 목록 줄·탭과 같은 상태 글('승인을 기다려요' 등)을 까닭으로 써요(U-046).
export function sessionMenuItems(target, { resume = null, working = false, job = false, picking = false, beside = false, wait = '' } = {}) {
  const tg = target || {};
  const channel = tg.channel ? t('solo.block.channel', whereOf(tg.channel)) : ''; // 채널 작업 공간이 이어 가는 대화는 삭제만 막아요
  const unsent = !tg.has ? t('solo.menu.unsent') : '';
  const busy = working || tg.busy ? (wait ? waitTip(wait) : t('solo.menu.busy')) : '';
  const jobWhy = job ? t('solo.menu.job') : '';
  // 다른 곳에서 열기 판정의 까닭은 첫 문장만(짧게)
  const far = !resume ? '' : !resume.ok ? String(resume.reason || '').split(/(?<=[.?!])\s/)[0] : '';
  const resumeWhy = unsent || far;
  // ACP 대화(Kiro·Cursor 등): 갈래·다른 곳에서 열기(터미널·이어 가는 명령)는 ACP 표준에 그 요청이 없어 할 수 없어요.
  // 줄 메뉴에서는 그 항목을 아예 빼요(흐린 항목과 '지원하지 않아요' 줄 없이, 2026-12 점검 3차). 나머지 항목은 모든 플랫폼이 같아요.
  const acp = isAcpPlatform(tg.ai);
  const items = [
    ...(beside && !tg.channel && !tg.archived ? [{ id: 'beside', label: t('solo.menu.beside'), why: '' }, { sep: true }] : []),
    ...(!tg.archived ? [{ id: 'pin', label: tg.pinned ? t('solo.menu.unpin') : t('solo.menu.pin'), why: '' }] : []),
    ...(tg.unreadReply && !tg.channel ? [{ id: 'read', label: t('solo.menu.markRead'), why: '' }] : []),
    { id: 'rename', label: t('solo.menu.rename'), why: '' },
    ...(!tg.channel && !tg.archived ? [{ id: 'routine', label: t('session.routine.menu'), why: '' }] : []),
    ...(acp ? [] : [{ id: 'fork', label: t('solo.menu.fork'), why: unsent || busy }]),
    { id: 'export', label: t('solo.menu.export'), why: tg.hasLocalTranscript ? '' : unsent },
    ...(tg.ai === 'claude' ? [{ id: 'desktop', label: t('solo.menu.desktop'), why: resumeWhy || (resume?.busy ? busy || (typeof resume.busy === 'string' ? resume.busy : t('solo.menu.busy')) : ''), wait: !resume }] : []),
    ...(acp ? [] : [
      { id: 'open', label: t('solo.menu.terminal'), why: resumeWhy, wait: !resume },
      { id: 'copy', label: t('solo.menu.copyCommand'), why: resumeWhy, wait: !resume },
    ]),
    { sep: true },
    ...(picking ? [] : [{ id: 'pick', label: t('ui.select'), why: '' }]),
    tg.archived
      ? { id: 'unarchive', label: t('solo.verb.unarchiveLabel'), why: jobWhy }
      : { id: 'archive', label: t('solo.verb.archiveLabel'), why: unsent || jobWhy },
    { sep: true },
    { id: 'delete', label: t('common.delete'), danger: true, why: channel || (tg.elsewhere ? t('solo.menu.noDeleteElsewhere') : '') || jobWhy },
  ].map((x) => (x.sep ? x : { ...x, disabled: !!x.why || !!x.wait }));
  // 막힌 까닭: 같은 까닭은 한 번만, 한 문장씩(어느 항목이 막혔는지는 흐린 항목이 보여 줌)
  const notes = [...new Set(items.filter((x) => !x.sep && x.why).map((x) => (/[.?!]$/.test(x.why) ? x.why : `${x.why}.`)))];
  return { items: items.map(({ wait, ...x }) => x), notes };
}

/** 플랫폼별 개수 글: "Claude 세션 3개" · "Claude 세션 3개·Codex 세션 2개" */
export function countText(rows) {
  const by = AIS.map((ai) => [ai, (rows || []).filter((r) => r.ai === ai).length]).filter(([, c]) => c > 0);
  return by.map(([ai, c]) => t('solo.count.item', { label: aiLabelOf(ai) || ai, n: c })).join(t('solo.count.join')) || t('solo.count.none');
}

/**
 * 보관·보관 해제·삭제의 확인 글(질문 한 줄 + 꼭 필요할 때만 짧은 보조 한 줄. 확인 창이 첫 "?" 에서 나눔).
 * 건너뛸 세션 수 같은 세부는 넣지 않고 끝난 뒤 결과 알림(manageResult)에 둡니다. name: 하나일 때 그 이름, stops: 멈추는 것(stopsOf).
 */
export function manageAsk(action, rows, { name = '', stops = stopsOf(rows, action) } = {}) {
  const list = rows || [];
  const verb = verbOf(action);
  const q = name && list.length === 1 ? t('solo.ask.one', { name, verb }) : t('solo.ask.many', { n: list.length, verb });
  // Claude 는 플랫폼에 보관 기능이 없어 ohabout 목록에서만 숨깁니다(Claude 앱·Claude Code 목록에는 그대로 남음).
  const sub = action === 'delete' ? t('solo.ask.subDelete') : action === 'archive' ? (list.some((r) => r?.ai === 'claude') ? t('solo.ask.subClaude') : t('solo.ask.subArchive')) : '';
  // 일하는 중인 세션은 Claude·Codex 앱처럼 하던 일을 멈추고 정리합니다(건너뛰지 않음).
  return [q, sub, stopsLine(stops)].filter(Boolean).join(' ');
}

/** 채널에서 쓰는 작업의 보관·보관 해제: 에이전트 목록에서만 치우고 작업 공간의 일은 멈추지 않아요 */
const staysOn = (row, action) => !!row?.channel && ['archive', 'unarchive'].includes(action);
/** 보관·삭제하면 이 줄이 하던 일이 멈추는지: 일하는 중이거나, 답이 끝난 뒤에도 도는 명령·보조 에이전트가 있음(shares: 한 대화를 함께 쓰는 다른 작업이 띄운 명령). held·deleteStops: 삭제할 때만 없어지는 요청(보관하면 입력칸으로 돌아감)·끊기는 것(ACP 는 보관해도 세션을 닫지 않아요) */
export const stopsWork = (row, action = '') => !staysOn(row, action) && !!(row?.busy || row?.commands || row?.bgTasks || row?.shares?.length || (action === 'delete' && (row?.held || row?.deleteStops)));
/** 차례가 도는 줄인지. bgOnly: 답은 끝났고 백그라운드 작업만 남아 busy 인 것 */
export const worksNow = (row) => !!row?.busy && !row.bgOnly;
/**
 * 보관·삭제하면 이 줄들에서 멈추는 것(lib/roomExit.js stopsLine). works(row): 하던 일이 멈추는 줄인지
 * deleteStops 가 수 없이 오거나(true) 명령이 있는데 수를 모르면 unsure
 */
export function stopsOf(rows, action = '', works = worksNow) {
  const list = (rows || []).filter((row) => !staysOn(row, action)), told = new Set(), n = (x) => Number(x) || 0, out = { work: 0, jobs: 0, repeats: action === 'unarchive' ? 0 : repeatsOf(list) };
  for (const row of list) {
    const on = works(row), ends = action === 'delete' ? row?.deleteStops : null;
    if (on) out.work += 1;
    out.jobs += n(row?.bgTasks) + n(ends?.jobs);
    out.repeats += n(ends?.repeats);
    // 띄운 작업도 함께 정리하면 그 줄이 이미 세고, 한 대화의 줄이 여럿이면 한 번만
    for (const x of row?.shares || []) {
      const at = `${row.id || row.key} ${x.by}`;
      if (told.has(at) || list.some((r) => r?.key === x.by)) continue;
      told.add(at);
      out.jobs += n(x.n);
    }
    if (ends === true || (!on && !row?.bgTasks && (row?.commands || row?.bgOnly))) out.unsure = true;
  }
  return { ...out, work: rows?.length === 1 ? !!out.work : out.work, ...(action === 'delete' && list.some((row) => row?.held) ? { held: true } : {}) };
}
/** 이 줄들에 남은 되풀이의 수 */
export const repeatsOf = (rows) => (rows || []).reduce((n, r) => n + (Number(r?.repeats) || 0), 0);

/**
 * 일괄 처리 결과 → 알림 글(짧게 한두 문장)과 종류. res: 메인 프로세스(soloRunner.manage)의 결과
 * name: 하나를 처리했을 때 그 작업의 이름(어느 것인지 알림에서 보이게)
 */
export function manageResult(res, { name = '' } = {}) {
  if (!res) return { text: '', kind: '' };
  const { channel = 0, busy = 0, elsewhere = 0, fresh = 0, unavailable = 0 } = res.skipped || {};
  // 하나만 정리했는데 건너뛰었으면 "0개를 삭제했어요." 대신 까닭만 알립니다.
  const skippedAll = channel + busy + elsewhere + fresh + unavailable;
  const one = !res.ok && Math.max(res.total, skippedAll + (res.failed || 0)) === 1;
  // 하나도 하지 못했으면 "0개를 삭제했어요." 없이 까닭만
  const parts = one || (!res.ok && skippedAll + (res.failed || 0) > 0) ? [] : [res.total === 1 && name ? t('solo.result.doneOne', { name, verb: verbOf(res.action), action: res.action }) : t(`solo.result.done.${res.action}`, { n: res.ok })];
  if (res.stopped) parts.push(t('solo.result.stopped', { n: res.total - res.done }));
  const skip = (count, why) => { if (Number(count) > 0) parts.push(one ? t(`solo.result.skipOne.${why}`, { verb: verbOf(res.action) }) : t(`solo.result.skipMany.${why}`, { n: count })); };
  skip(channel, 'channel');
  skip(elsewhere, 'elsewhere');
  skip(busy, 'busy');
  skip(fresh, 'fresh');
  skip(unavailable, 'unavailable');
  const reason = String(res.reason || '').trim().split(/(?<=[.?!])\s/)[0];
  if (res.failed) parts.push(`${one ? t('solo.result.failedOne', { verb: verbOf(res.action) }) : t('solo.result.failed', { n: res.failed })}${reason ? ` ${/[.?!]$/.test(reason) ? reason : `${reason}.`}` : ''}`);
  return { text: parts.join(' '), kind: res.failed ? 'error' : '' };
}

/** 되돌린 뒤 알릴 것: 하지 못했거나 건너뛴 것이 있을 때만(manageResult 와 같은 글), 다 되돌렸으면 조용히(null) */
export const undoResult = (res) => (res?.failed || res?.stopped || Object.values(res?.skipped || {}).some((n) => Number(n) > 0) ? manageResult(res) : null);

/** 최근순 개인 목록에서 다음 새 답변으로 이동합니다. 보관한 세션은 직접 열 때만 표시합니다. */
export function nextUnreadReply(rows, previous) {
  const unread = rows.filter(row => row.unreadReply && !row.channel && !row.archived);
  if (!unread.length) return null;
  const i = previous ? unread.findIndex(row => row.key === previous.key && row.unreadReply === previous.id) : -1;
  return unread[(i + 1) % unread.length];
}

// ---------- 세션 상태(목록 줄·작업 공간 탭·막대의 에이전트 배지가 함께 씀, docs/design/screens/agents-home.md "세션 상태")
// 네 가지 중 하나만 보입니다: 내 차례 > 일하는 중 > 실패 > 끝남(새 답변).

/** 기다리는 요청 하나의 종류: 질문(choice)·계획 확인(plan)·입력(form)·그 밖의 승인. Mac 안의 요청은 choice·form 칸, 폰으로 온 요청(remoteAi.mjs)은 kind 에 적혀 있어요 */
export function waitKind(req) {
  if (req?.choice || req?.kind === 'choice') return 'question';
  if (req?.kind === 'plan' || req?.tool === 'ExitPlanMode') return 'plan';
  if (req?.form || req?.kind === 'form') return 'form';
  return 'approval';
}
/** 기다림 꼬리표(명사형): 홈·에이전트 목록이 같은 말을 써요. */
export const waitTag = (kind) => t(kind === 'question' ? 'solo.tail.answer' : 'solo.tail.approval');
/** 기다리는 요청 종류의 말풍선(모르는 종류는 승인). */
export const waitTip = (kind) => t(`solo.wait.${['question', 'plan', 'form'].includes(kind) ? kind : 'approval'}`);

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
  return t('solo.agentSubject', { agent });
}

// 에이전트 대화의 답 알림: "Cursor가 ‘로그인 버그 고치기’에 답했어요." 대화 이름을 모르면 "Cursor가 답했어요."
export function agentAnsweredText(ai, name) {
  const title = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return t(title ? 'solo.agentAnswered' : 'solo.agentAnsweredNoTitle', { subject: agentSubject(ai), title });
}

/** 오류 글을 말풍선에 넣을 한 줄로: 첫 줄만, 앞의 "작업을 끝내지 못했어요."는 빼고, 길면 80자에서 자름. */
export function failNote(message) {
  const line = String(message || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  const body = line.replace(/^작업을 끝내지 못했어요\.\s*/, '') || line; // hangul-ok: phase 4 (main process error text is still Korean)
  return body.length > 80 ? `${body.slice(0, 79)}…` : body;
}

/**
 * 세션 하나의 상태 → { state: 'turn'|'busy'|'failed'|'done'|'', tip }
 * wait: waitKind 값(기다리는 요청이 있으면), busy: 일하는 중, failed: 마지막 차례가 오류로 끝난 까닭(한 줄), unread: 새 답변
 */
// limit: 한도 기다림({ state, resetAt }, limitWait.mjs) · bg: 차례 없이 도는 백그라운드 작업 수 · working: 차례가 도는 중(화면이 아는 진행)
// queued: 다른 작업이 끝나기를 기다려 아직 시작하지 않음(activity.slotWait)
export function sessionStatus({ wait = '', busy = false, failed = '', unread = false, limit = null, bg = 0, working = false, queued = false } = {}) {
  if (wait) return { state: 'turn', tip: waitTip(wait) };
  if (limit && !working && ['scheduled', 'confirm', 'offer', 'unknown', 'repeat'].includes(limit.state)) {
    const at = Number(limit.resetAt) > 0 ? resetWhen(limit.resetAt) : '';
    const goes = limit.state === 'scheduled'; // 예약한 것만 저절로 이어 가요. 나머지는 풀리는 때만 말해요
    return { state: 'limit', text: goes && at ? t('ai.limitWait.listTail', { time: resetWhen(limit.resetAt, Date.now(), { brief: true }) }) : t('ai.limitWait.label'), tip: goes && at ? t('ai.limitWait.at', { time: at }) : limit.state === 'offer' && at ? t('ai.limitWait.offer', { time: at }) : t(limit.state === 'confirm' ? 'ai.limitWait.confirm' : 'ai.limitWait.label') };
  }
  if (queued) return { state: 'queued', tip: t('agents.job.soloWait') };
  if (busy && !working && bg > 0) return { state: 'bg', text: t('solo.status.bg', { n: bg }), tip: t('ai.tasks.head', { n: bg }) };
  if (busy) return { state: 'busy', tip: t('solo.status.busy') };
  if (failed) return { state: 'failed', tip: t('solo.status.failed', { note: failNote(failed) }) };
  if (unread) return { state: 'done', tip: t('solo.status.unread') };
  if (bg > 0 && !working) return { state: 'bg', text: t('solo.status.bg', { n: bg }), tip: t('ai.tasks.head', { n: bg }) }; // 다시 말을 걸 수 있는 채로 도는 명령(Codex)
  return { state: '', tip: '' };
}

/** 진행 중 경과 시간의 짧은 글: '1분 미만'·'3분'·'1시간'·'1시간 5분' (초는 세지 않아요: 목록은 분 단위로 다시 그려요) */
export function shortElapsed(ms) {
  const m = Math.floor(Math.max(0, Number(ms) || 0) / 60e3);
  if (m < 1) return t('solo.tail.underMin');
  if (m < 60) return t('solo.tail.min', { m });
  const h = Math.floor(m / 60);
  return m % 60 ? t('solo.tail.hourMin', { h, m: m % 60 }) : t('solo.tail.hour', { h });
}

/**
 * 목록 줄의 꼬리(Mac 에이전트 목록·폰 작업 목록이 함께 씀, 설계 agent-activity 단계 C G2) → { kind, text, label } · null
 *   · 기다림: 'wait' — 질문이면 '답 기다림', 승인·계획 확인·입력이면 '승인 기다림'(주의 색, 시각 자리)
 *   · 끝나지 못함: 'failed' — 마지막 차례(또는 지난번 되풀이)가 실패. 기다림·진행 중이면 그쪽이 먼저
 *   · 진행 중: 'busy' — 시작 시각(since)을 알면 지난 시간 '3분'(스피너와 함께, label 은 화면 읽기용 '진행 중 3분'). 모르면 null(스피너만)
 *   · 차례 기다림: 'queued' — 다른 작업이 끝나야 시작하는 것(시간을 세지 않음)
 * 한도 기다림·백그라운드는 sessionStatus 의 글 꼬리를 그대로 써요(여기서는 null).
 */
export function listTail({ wait = '', busy = false, since = 0, failed = false, queued = false, now = Date.now() } = {}) {
  if (wait) {
    const text = waitTag(wait);
    return { kind: 'wait', text, label: text };
  }
  if (queued) return { kind: 'queued', text: t('solo.tail.queued'), label: t('agents.job.soloWait') };
  if (busy && Number(since) > 0) {
    const text = shortElapsed(now - Number(since));
    return { kind: 'busy', text, label: t('solo.tail.working', { time: text }) };
  }
  if (failed && !busy) return { kind: 'failed', text: t('solo.tail.failed'), label: t('solo.tail.failed') };
  return null;
}

/** 그 작업을 끝나지 못한 것으로 보일지. 목록·홈·폰이 이 판정 하나를 써요: 저장된 마지막 차례·되풀이의 실패(앱을 다시 켜도 남음) 또는 방금 알게 된 실패(failed: { 작업 키: 까닭 }) */
export const rowFailed = (r, failed = null) => !!r && (!!r.failed || r.routine === 'failed' || !!failed?.[r.key]);

/** 실패 표시를 지움(다시 보냈거나 그 세션을 열었을 때): 지울 것이 없으면 같은 객체를 돌려줘 화면을 다시 그리지 않습니다. */
export function forgetFailed(failed, keys) {
  const gone = [].concat(keys || []).filter((k) => failed && Object.hasOwn(failed, k));
  if (!gone.length) return failed;
  const next = { ...failed };
  for (const k of gone) delete next[k];
  return next;
}

/** [새 작업]이 다시 써도 되는 빈 작업인지. used 는 메인이 정해요: 기록이 메모리에 없는 것과 아무것도 하지 않은 것은 달라요(MR-21). info 를 모르면 다시 쓰지 않아요. */
export const blankTask = (info, folder) => !!info && !info.has && !info.used && !info.routine && !info.custom && !info.busy && !info.blocked && info.cwd === folder;
