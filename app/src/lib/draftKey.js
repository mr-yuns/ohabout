import { isDeskStorageKey } from './sessionDeskStorage.js';
import { isChatDeskStorageKey } from './chatDeskStorage.js';
import { isLastAiStorageKey } from './homeAi.js';
import { isWorkspaceStorageKey } from './workspaceStorage.js';
import { isRecentStorageKey } from './navLists.js';
import { draftFilesKey, draftNamesKey, failedRecords, joinRows, questionDraftKey, readRecovered, recoveredQueueKey, replyDraftKey, restoreUnsentDrafts, unsentKey, unsentRows } from './outbox.js';
import { LAST_SPACE_NAME } from './lastSpace.js';

// 주 창의 기존 초안은 유지하고 별도 창의 입력·전송을 분리합니다.
export function roomDraftKey(serverUrl, userId, roomId, popout = false) {
  return `draft:${serverUrl}:${userId}:${roomId}${popout ? ':popout' : ''}`;
}

const accountPrefix = ({ serverUrl, userId }) => `draft:${serverUrl}:${userId}:`; // 한 계정의 쓰던 글은 모두 이것으로 시작해요
const UNSENT = /^(draft|sharedDirty|sharedEdit|sharedRefused):/; // 쓰던 글과 못 올린 설정(lib/sharedPrefs.js): 종류 뒤가 <서버>:<계정>: 이고, 남기고 지우는 규칙이 같아요
const HAS_PORT = /:\d+$/;
const ROOM_TAIL = /^(ai|popout|unsent|t\d+|personal-share)(:|$)/; // 방 번호 뒤에 붙는 것
const ACCOUNT_TAIL = /^\d+:(\d+(:|$)|owner$|askSeen$|fit|(guide|link|solo|memo):)/; // 계정 번호 뒤에 붙는 것
/** 이 계정의 것인지. 주소에 포트가 없으면 "<주소>:1:5:…"이 그 주소의 1번인지, 포트가 1인 주소의 5번인지 앞부분만으로는 몰라서 뒤에 붙은 것까지 봐요 */
function ownedBy(k, account) {
  const name = k.replace(UNSENT, 'draft:');
  const prefix = accountPrefix(account);
  const other = HAS_PORT.test(account.serverUrl) ? ROOM_TAIL : k.startsWith('draft:') ? ACCOUNT_TAIL : /^\d+:/; // 설정 이름은 숫자로 시작하지 않아요
  return name.startsWith(prefix) && !other.test(name.slice(prefix.length));
}
/** 이 서버에 이 계정으로 쓰던 글인지(로그인하지 않았으면 false) */
export const isDraftOf = (key, serverUrl, userId) => !!userId && String(key).startsWith('draft:') && ownedBy(String(key), { serverUrl, userId });
/** 다시 올릴 AI 지침(kind 'guide')·링크('link')를 적어 둘 키. 방 번호로 읽히지 않아 "쓰던 글"로 세지 않아요. */
export const guideDraftKey = (serverUrl, userId, kind, roomId) => `${accountPrefix({ serverUrl, userId })}${kind}:${roomId}`;
const OLD_GUIDE = /^draft:(guide|link):(\d+)$/; // 예전 앱이 계정 없이 적어 둔 키
/** 예전 앱이 계정 없이 적어 둔 지침·링크를 지금 계정의 것으로 옮깁니다(예전 앱은 계정이 바뀌면 지웠으니 남은 것은 이 계정의 것). */
export function ownGuideDrafts(storage, serverUrl, userId) {
  for (const k of Object.keys(storage)) {
    const m = OLD_GUIDE.exec(k);
    if (!m) continue;
    const to = guideDraftKey(serverUrl, userId, m[1], m[2]);
    if (!storage.getItem(to)) storage.setItem(to, storage.getItem(k));
    storage.removeItem(k);
  }
}
/** 이 계정들(accounts: [{ serverUrl, userId }])과 예전 앱이 만료로 남겨 둔 계정(held)의 것이 아닌 쓰던 글·못 올린 설정의 키. 계정 없이 적은 옛 키는 held 의 것이라 그때만 남겨요. */
export function strayDrafts(keys, accounts, held = null) {
  const kept = [...accounts, held].filter(Boolean);
  return (keys || []).filter((k) => UNSENT.test(k) && !kept.some((a) => ownedBy(k, a)) && !(held && OLD_GUIDE.test(k)));
}
/** 이 계정이 쓰다 두거나 보내지 못한 글이 남아 있는지(주인 표시와 답장 대상 같은 곁 키만 있으면 아님). */
export function hasDraftsOf(storage, account) {
  const prefix = accountPrefix(account);
  if (!ownsDrafts(storage, account)) return false;
  try { return Object.keys(storage).some((k) => k.startsWith('draft:') && ownedBy(k, account) && k !== `${prefix}owner` && !/:unsent:(maybe|reply|names)$/.test(k) && !['', '[]'].includes(String(storage.getItem(k) || '').trim())); } catch { return false; }
}
const samePerson = (a, b) => a.toLowerCase() === b.toLowerCase(); // 이메일은 대소문자를 가리지 않아요
/** 이 자리의 글이 이 계정의 것인지: 번호가 같은 다른 사람의 것으로 적혀 있으면 아니에요 */
export function ownsDrafts(storage, account) {
  const was = storage.getItem(`${accountPrefix(account)}owner`);
  return !was || !account.email || samePerson(was, account.email);
}
/** 이 계정의 쓰던 글과 못 올린 설정을 모두 지웁니다(이 Mac 에서 뺀 계정). */
export function dropDraftsOf(storage, account) {
  try { for (const k of Object.keys(storage)) if (ownedBy(k, account)) storage.removeItem(k); } catch {}
}
/**
 * 이 자리(서버와 사용자 번호)의 쓰던 글이 누구의 것인지 이메일로 적어 두고, 적힌 사람과 다르면 그 글을 지워요.
 * 서버를 백업으로 되돌리면 번호가 다른 사람에게 다시 쓰여, 번호만 보면 남의 글이 되살아나요(메인의 heldLogins.mjs otherPerson 과 같은 규칙). 적힌 것이 없으면 같은 사람으로 봐요.
 */
export function claimDrafts(storage, { serverUrl, userId, email }) {
  if (!email) return;
  const key = `${accountPrefix({ serverUrl, userId })}owner`; // 방 번호로 읽히지 않아 "쓰던 글"로 세지 않고, 그 계정의 글과 함께 지워져요
  const was = storage.getItem(key);
  if (was === email) return;
  if (was && !samePerson(was, email)) dropDraftsOf(storage, { serverUrl, userId });
  storage.setItem(key, email);
}

// 별도 창 입력칸의 키와 보조 키: <방>:popout[:t<스레드>|:ai][:unsent[:maybe|:reply|:drafts|:files|:question]]
// 내 AI 입력칸(:ai)은 옮기지 않습니다: 주 창의 내 AI 입력칸은 저장소 변화를 다시 읽지 않고, 셸 모드(!)와 일반 글이 한 덩어리로 섞일 수 있어요(별도 창을 다시 열면 그대로 보임).
const parseIds = (text) => { try { const ids = JSON.parse(text || '[]'); return Array.isArray(ids) ? ids : []; } catch { return []; } };
export const parseNames = (text) => { try { const names = JSON.parse(text || '{}'); return names && typeof names === 'object' && !Array.isArray(names) ? names : {}; } catch { return {}; } };
const POPOUT_DRAFT = /^(\d+):popout((?::t\d+)?)(?::unsent(?::maybe|:reply|:drafts|:files|:question|:names)?)?$/;

/**
 * 별도 창의 쓰던 글을 주 창의 같은 입력칸으로, 보내지 못한 글(:unsent)을 주 창의 보내지 못한 줄로 옮길 내용(별도 창을 닫을 때, 남아 있던 것은 주 창을 켤 때).
 * 주 창 입력칸에 글이 있으면 그 뒤에 붙이고(같은 글은 다시 붙이지 않음), 답장 대상이 있는 글은 "되살린 글"로 둡니다(restoreUnsentDrafts 와 같은 규칙).
 * keep: 옮기지 않을 방(아직 열려 있는 별도 창의 방). rooms: 이 방들만 옮김(없으면 모든 방).
 * @returns {{ set: [string, string][], remove: string[], rows: object[], files: [string, string][] }} rows: 주 창의 보낼 줄에, files: 입력칸 키와 붙여 둔 파일의 번호들(둘 다 App.jsx 가 더함)
 */
export function popoutDraftMoves(keys, read, serverUrl, userId, { keep = [], rooms = null } = {}) {
  const base = `draft:${serverUrl}:${userId}:`;
  const inputs = new Map(); // 별도 창 입력칸 키 → 주 창 입력칸 키
  for (const k of keys || []) {
    const m = k.startsWith(base) ? POPOUT_DRAFT.exec(k.slice(base.length)) : null;
    const id = m && Number(m[1]);
    if (!m || !Number.isSafeInteger(id) || id <= 0 || keep.includes(id) || (rooms && !rooms.includes(id))) continue;
    inputs.set(`${base}${id}:popout${m[2]}`, `${base}${id}${m[2]}`);
  }
  const set = [];
  const remove = [];
  const rows = [];
  const files = [];
  for (const [from, to] of inputs) {
    const text = String(read(from) || '').trim();
    const reply = Number(read(replyDraftKey(from)));
    const recs = [
      ...(text ? [{ text, ...(Number.isSafeInteger(reply) && reply > 0 ? { replyTo: reply } : {}) }] : []),
      ...readRecovered(read(unsentKey(from))),
      ...readRecovered(read(recoveredQueueKey(from))),
    ];
    remove.push(from, unsentKey(from), replyDraftKey(from), recoveredQueueKey(from), draftFilesKey(from), questionDraftKey(from), draftNamesKey(from));
    const att = parseIds(read(draftFilesKey(from)));
    if (att.length) { files.push([to, att]); set.push([draftFilesKey(to), JSON.stringify([...new Set([...parseIds(read(draftFilesKey(to))), ...att])])]); }
    const joined = joinRows(read(unsentKey(to)), read(unsentKey(from)));
    if (joined) { rows.push(...unsentRows(read(unsentKey(from)))); set.push([unsentKey(to), joined]); }
    const joinedText = draftJoin(to, recs, read);
    set.push(...joinedText);
    if (joinedText.some(([k]) => k === to) && read(draftNamesKey(from))) set.push([draftNamesKey(to), JSON.stringify({ ...parseNames(read(draftNamesKey(to))), ...parseNames(read(draftNamesKey(from))) })]);
    if (joinedText.some(([k, v]) => k === to && v === read(from)) && read(questionDraftKey(from))) set.push([questionDraftKey(to), read(questionDraftKey(from))]); // 답을 받지 못한 질문도 이어서 물음
  }
  return { set, remove, rows, files };
}

/** 열려 있는 별도 창들에서 보내지 못한 글(주 창의 대화 목록이 표시만 해요. 창을 닫으면 위의 rows 로 옮겨 옴) */
export const popoutFailed = (keys, read, serverUrl, userId) => (keys || []).filter((k) => isDraftOf(k, serverUrl, userId) && k.includes(':popout') && k.endsWith(':unsent')).flatMap((k) => failedRecords(read(k)));

/** 글(recs: [{ text, maybe?, replyTo? }])을 그 입력칸(to)의 쓰던 글 뒤에 붙일 때 저장소에 적을 것. 답장 대상이 있으면 섞지 않고 "되살린 글"로 */
export function draftJoin(to, recs, read) {
  if (!recs.length) return [];
  const [r] = restoreUnsentDrafts([unsentKey(to)], (k) => (k === unsentKey(to) ? JSON.stringify(recs) : read(k)));
  return [
    ...(r.text ? [[to, r.text]] : []),
    ...(r.replyTo ? [[replyDraftKey(to), String(r.replyTo)]] : []),
    ...(r.recovered?.length ? [[recoveredQueueKey(to), JSON.stringify(r.recovered)]] : []),
  ];
}

/** popoutDraftMoves 의 결과를 저장소(localStorage)에 씁니다. */
export function applyDraftMoves(storage, { set, remove }) {
  try {
    for (const [k, v] of set) storage.setItem(k, v);
    for (const k of remove) storage.removeItem(k);
  } catch {}
}

// 예전 앱이 로그인 만료로 남겨 둔 쓰던 글의 주인({ serverUrl, userId })을 적어 둔 키. 지금은 메인이 적어 둬요(electron/heldLogins.mjs).
// 누군가 로그인할 때까지만 그 글을 지켜요.
export const HELD_DRAFTS = 'heldDrafts';

/**
 * 로그아웃할 때 지울 사용자별 화면 저장값: 입력칸 초안(draft:)과 못 올린 설정(shared…:), 마지막으로 본 공간·방(lastSpace·lastSpaceName·lastRoom·lastRoom:<공간>),
 * 공간 접기(spaceFold:<공간>), 방 정보의 접은 칸(infoOpen:<방>), 내 AI의 탭·분할 배치, 작업 공간의 목록·보임 상태. 창 크기·패널 열림 같은 이 Mac 의 화면 설정은 남깁니다.
 * holdDrafts: 로그인 만료나 계정 바꾸기일 때는 입력칸 초안(draft:…, 보내지 못한 글 사본 :unsent 포함)과 못 올린 설정을 남깁니다(돌아오면 이어 씀).
 * owner: 이 둘은 이 계정({ serverUrl, userId })의 것만 지웁니다(이 Mac 에 로그인해 둔 다른 계정의 것은 남김).
 */
export function sessionKeys(keys, { holdDrafts = false, owner = null } = {}) {
  return (keys || []).filter((k) => (UNSENT.test(k) ? !holdDrafts && (!owner || ownedBy(k, owner) || OLD_GUIDE.test(k)) : isDeskStorageKey(k) || isChatDeskStorageKey(k) || k.startsWith('svcDesk:') /* 예전 서비스 봇 탭 배치 */ || isLastAiStorageKey(k) || isWorkspaceStorageKey(k) || isRecentStorageKey(k) || k === 'lastSpace' || k === LAST_SPACE_NAME || k === 'lastRoom' || k.startsWith('lastRoom:') || k.startsWith('spaceFold:') || /^infoOpen:\d+$/.test(k)));
}
