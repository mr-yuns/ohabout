// 붙여 두고 보내지 않은 파일을 앱을 껐다 켜도 입력칸에 되살리기.
// 내용과 이름은 메인이 이 Mac 에 잠가 두고(electron/fileKeep.mjs), 화면은 그 번호만 초안 키 옆에 적어요(outbox.js draftFilesKey).
// 보내지 못한 글의 첨부는 그 줄에 번호를 함께 적어요(outbox.js unsentRecords 의 att).
import { draftFilesKey, savedAtt } from './outbox.js';

let open = false; // 이 로그인의 되살리기가 끝남. 그 전에는 비어 있는 입력칸이 적어 둔 번호를 덮지 않게 모아만 둬요.
let turn = 0; // 되살리는 사이 로그아웃했는지
const waiting = new Map(); // 되살리기 전에 바뀐 입력칸 → 번호들

const parse = (text) => { try { const ids = JSON.parse(text || '[]'); return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const SUFFIX = draftFilesKey('');
const idsOf = (storage, key) => parse(storage.getItem(draftFilesKey(key)));

function write(storage, key, ids) {
  const k = draftFilesKey(key);
  const text = ids.length ? JSON.stringify(ids) : '';
  try {
    if ((storage.getItem(k) || '') === text) return;
    if (text) storage.setItem(k, text); else storage.removeItem(k);
  } catch { /* 적지 못하면 이번 실행 동안만 */ }
}

/** 이 입력칸에 붙어 있는 파일의 번호(붙인 순서대로)를 적어요. */
export function noteFiles(key, ids, storage = localStorage) {
  if (!key) return;
  if (open) write(storage, key, ids); else waiting.set(key, ids);
}

/** 화면이 가리키는 번호 모두(이 Mac 에 로그인해 둔 다른 계정의 것도): 여기 없는 파일은 주인이 없어 메인이 치워요. */
export function savedFileIds(storage = localStorage) {
  return Object.keys(storage).filter((k) => k.startsWith('draft:'))
    .flatMap((k) => (k.endsWith(SUFFIX) ? parse(storage.getItem(k)) : k.endsWith(':unsent') ? savedAtt(storage.getItem(k)) : []));
}

/**
 * 로그인한 뒤 한 번: 적어 둔 파일을 메인에 묻고 입력칸마다 되살려요.
 * mine(키): 이 창의 초안인지, list(): 메인의 목록(로그인 전이면 null), put(입력칸 키, 파일들): 그 입력칸에 넣기
 * @returns {Promise<Map<string, object>|null>} 번호 → 파일(보내지 못한 글의 줄을 채울 때 씀, outbox.js fillRows)
 */
export async function reviveFiles({ mine, list, put, storage = localStorage }) {
  const at = ++turn;
  let rows = null;
  try { rows = await list(); } catch { /* 아래에서 그만둠 */ }
  if (at !== turn || !rows) return null; // 읽지 못했으면 적어 둔 번호를 건드리지 않고 다음에 켤 때 다시
  const saved = Object.keys(storage).filter((k) => mine(k) && k.endsWith(SUFFIX)).map((k) => k.slice(0, -SUFFIX.length)).map((key) => [key, idsOf(storage, key)]);
  const byId = new Map(rows.map((r) => [r.keep || r.id, r]));
  open = true;
  for (const [key, ids] of waiting) if (mine(key) && !saved.some(([k]) => k === key)) write(storage, key, ids); // 앞 계정의 입력칸이 닫히며 남긴 것은 버려요
  for (const [key, ids] of saved) {
    const now = waiting.get(key) || [];
    write(storage, key, [...ids.filter((id) => !now.includes(id) && byId.has(id)), ...now]);
    const files = ids.map((id) => byId.get(id)).filter(Boolean);
    if (files.length) put(key, files);
  }
  waiting.clear();
  return byId;
}

/** 로그아웃·만료·계정 바꾸기: 화면이 입력칸을 비우기 전에 불러, 적어 둔 번호가 따라 지워지지 않게 해요. */
export function closeFiles() {
  open = false;
  turn += 1;
  waiting.clear();
}
