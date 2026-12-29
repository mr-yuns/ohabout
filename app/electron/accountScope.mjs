// 계정 하나(서버 범위 base + 사용자 번호)가 이 Mac 에 남긴 자료의 위치와 지우기. Electron 없이 시험합니다(test/accountScope.test.mjs).
// 삭제된 계정은 지금 로그인한 계정이 아니라 삭제 기록의 base·userId 로 가려내고, 다른 계정의 자료는 건드리지 않습니다.
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { AgentChats } from './agentChats.mjs';
import { chatsElsewhere, keptLists, listedChats } from './soloStore.mjs';
import { removeAll } from './wipeNotes.mjs';

const sha1 = (text) => createHash('sha1').update(String(text || '')).digest('hex').slice(0, 10);
const sha256 = (text) => createHash('sha256').update(String(text || '')).digest('hex').slice(0, 16);

const BY_ADDRESS = ['chats', 'search', 'trust', 'scheduled', 'botmem']; // <sha256(서버) 앞 16자>/<사용자 번호>: 받은 대화 사본·찾기 색인·열쇠 기억·예약·방 기억
const BY_SERVER = ['private', 'ai-files', 'solo-files', 'svcbots', 'ai-store']; // <sha1(서버) 앞 10자>/<사용자 번호>: 내 AI 기록(과 기록 열쇠)·붙인 파일·서비스 봇 폴더·도구 결과
/** 폴더 안의 이름들. 없으면 빈 목록이고, 있는데 읽지 못하면 던져요 */
const namesIn = (dir) => { try { return readdirSync(dir); } catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) return []; throw e; } };
const quiet = (read, none) => { try { return read(); } catch { return none; } };

const soloList = (userData, base, userId) => join(userData, 'solo', `${sha1(base)}-${userId}.json`);

/** 그 계정 범위의 파일·폴더 목록(앱 데이터 폴더 기준). 각 보관소가 쓰는 이름 규칙(해시 + 사용자 번호)과 같습니다. */
export function accountScopeFiles(userData, base, userId) {
  const user = String(userId);
  const list = soloList(userData, base, user);
  return [
    ...BY_ADDRESS.map((dir) => join(userData, dir, sha256(base), user)),
    ...BY_SERVER.map((dir) => join(userData, dir, sha1(base), user)),
    list, ...keptLists(list), // 홈 세션 정보(읽지 못해 옆에 남겨 둔 것도)
  ];
}

/** 그 계정의 작업 공간들이 있는 폴더(workspace.mjs workspaceDir 와 같음) */
export const workspacesOf = (userData, base, userId) => join(userData, 'workspaces', sha1(base), String(userId));

/** 작업 공간(workspaces/<서버>/<계정>/room-N)의 잠근 일지 파일 이름(workspace.mjs 의 JOURNAL 과 같음). 사용자의 작업 폴더·파일은 계정 삭제로 지우지 않습니다. */
const WORKSPACE_SEALED = ['journal.bin', 'journal.bin.tmp'];
const journals = (userData, base, userId) => {
  const at = workspacesOf(userData, base, userId);
  return quiet(() => namesIn(at), []).flatMap((room) => WORKSPACE_SEALED.map((name) => join(at, room, name)));
};

/**
 * 그 계정을 지우면 함께 지울 ACP 대화 기록의 이름들: 홈 세션 정보(solo/<서버>-<계정>.json, 옆에 남겨 둔 것도)에 적힌 대화 가운데 이 Mac 의 다른 계정 목록·보관에는 없는 것.
 * 기록은 계정마다 따로 두지 않아, 다른 계정에도 있는 것을 지우면 그 계정에서 내용이 사라져요. 깨진 목록은 글에서 찾아요. 읽을 길이 없는 다른 계정의 목록이 있으면
 * 그 목록을 마지막으로 적은 뒤에 시작한 기록만 지워요(그 목록에 있을 수 없음). 나머지는 unsureChatKeys 예요.
 * 정보 파일을 지우기 전에 읽어 둡니다. chatKey: soloRunner 의 chatKey
 */
export const soloChatKeys = (...where) => ownChats(...where).sure;
/** 내 목록에 있지만, 읽을 길이 없는 다른 계정의 목록에도 있을 수 있어 지우지 않는 기록의 이름들 */
export const unsureChatKeys = (...where) => ownChats(...where).unsure;
function ownChats(userData, base, userId, chatKey) {
  const file = soloList(userData, base, userId);
  const mine = [file, ...keptLists(file)];
  const others = chatsElsewhere(dirname(file), mine);
  const chats = new Set(mine.flatMap((f) => [...(listedChats(f)?.chats || [])]));
  const records = new AgentChats(join(userData, 'agent-chats'));
  const unread = others.filter((x) => !x.chats).map((x) => x.at);
  const out = { sure: [], unsure: [] };
  for (const key of chats) {
    if (others.some((x) => x.chats?.has(key))) continue;
    const at = key.indexOf(':');
    const name = chatKey(key.slice(0, at), key.slice(at + 1));
    if (!unread.length || records.since(name) > Math.max(...unread)) out.sure.push(name);
    else if (records.has(name)) out.unsure.push(name);
  }
  return out;
}

/** 지우지 못한 내 기록의 이름들을 홈 세션 정보 옆에 적어 둬요: 정보 파일은 이미 지웠으니, 다시 지울 때 soloChatKeys 가, 앱을 켤 때 sweepLeftChats 가 여기서 찾아요. */
export function keepChatKeys(userData, base, userId, keys) {
  const file = soloList(userData, base, userId).replace(/\.json$/, `.kept-${Date.now()}.json`);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ left: true, sessions: Object.fromEntries(keys.map((key) => { const at = key.indexOf(':'); return [`solo:${key}`, { ai: key.slice(0, at), sessionId: key.slice(at + 1) }]; })) }), { mode: 0o600 });
}

/**
 * 지우기로 했지만 다른 계정의 것일 수도 있어 남긴 기록(keepChatKeys)을 이어서 지워요. 앱을 켤 때, 아무도 로그인하기 전에 불러요.
 * 이 Mac 의 목록을 모두 온전히 읽을 수 있고 어디에도 없는 것만 지우고, 어느 계정의 목록에 있으면 그 계정에 맡겨요(그 계정을 지울 때 함께 지움). 읽지 못하거나 깨졌거나 빈 목록이 있으면 그대로 기다려요.
 */
export function sweepLeftChats(userData, chatKey) {
  const dir = join(userData, 'solo');
  const lefts = [];
  try { for (const f of readdirSync(dir)) if (f.includes('.kept-')) lefts.push(join(dir, f)); } catch { return; }
  const records = new AgentChats(join(userData, 'agent-chats'));
  for (const file of lefts) {
    const mine = listedChats(file);
    if (!mine?.left) continue;
    const lists = chatsElsewhere(dir, []);
    let waiting = false;
    for (const key of mine.chats) {
      if (lists.some((x) => x.chats?.has(key))) continue;
      const at = key.indexOf(':');
      const name = chatKey(key.slice(0, at), key.slice(at + 1));
      if (lists.every((x) => x.whole && !x.blank)) { try { records.remove(name); } catch { /* 남았으면 다음에 켤 때 */ } }
      if (records.has(name)) waiting = true;
    }
    if (!waiting) rmSync(file, { force: true });
  }
}

/** 이 Mac 에 다른 계정의 대화 목록이 하나도 없는지. 그러면 기록 폴더가 모두 이 계정의 것이라, 목록에서 이미 빠져 찾을 수 없는 옛 기록까지 폴더째 지워도 돼요 */
export function onlyMyChats(userData, base, userId) {
  const file = soloList(userData, base, userId);
  return !chatsElsewhere(dirname(file), [file, ...keptLists(file)]).length;
}

/** 한도가 풀리기를 기다리는 대화들(limitWait.mjs). 모든 계정이 한 파일을 쓰고, 줄마다 계정(scopeKeyOf)과 대화 제목이 있어요 */
export const limitWaitsFile = (userData) => join(userData, 'limit-waits.json');
const waits = (file, account) => { try { return JSON.parse(readFileSync(file, 'utf8')).some((w) => w?.account === account); } catch { return false; } };

/** 그 파일에서 이 계정의 줄만 빼요(아무도 로그인하기 전에. 도는 앱에서는 LimitWaits.forget). 고쳐 적지 못하면 던져요 */
export function dropWaits(userData, base, userId) {
  const file = limitWaitsFile(userData), mine = scopeKeyOf(base, userId);
  if (!waits(file, mine)) return;
  writeFileSync(`${file}.tmp`, JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).filter((w) => w?.account !== mine)), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
/** 그 파일에 이 계정의 줄이 남았으면 그 파일 */
export const leftWaits = (userData, base, userId) => [limitWaitsFile(userData)].filter((file) => waits(file, scopeKeyOf(base, userId)));

/** 방 기억·내 방식의 사본(core/botMemoryStore.mjs, core/myStyleStore.mjs)에 서버에 올리지 못한 내 고침이 있는지. 나간 방의 것은 서버가 받지 않는다고 답한 것이라 세지 않아요 */
const unsent = (file) => file.endsWith('.json') && quiet(() => { const raw = JSON.parse(readFileSync(file, 'utf8')); return !!raw?.mine && !raw.left; }, false);

/**
 * 이 Mac 에서 내 자료 지우기가 지우는 파일·폴더. 계정 삭제(accountScopeFiles)와 달리 계속 쓰는 계정이라 서비스 봇 폴더와 예약의 열쇠는 두고,
 * 방 기억·내 방식은 올리지 못한 고침이 있는 파일만 남겨요(kept: 그 파일들. 다 지우지 못했다고 말하고, 올라간 뒤 다시 누르면 지워요).
 * logs: 내 AI 기록 폴더. 지운 뒤에도 새 기록 열쇠가 바로 생기는 곳이라 따로 먼저 지워요(main.mjs wipeLiveAccount)
 */
export function myFiles(userData, base, userId) {
  const user = String(userId), list = soloList(userData, base, user), memory = join(userData, 'botmem', sha256(base), user);
  const copies = quiet(() => namesIn(memory), []).map((name) => join(memory, name));
  return {
    logs: join(userData, 'private', sha1(base), user),
    files: [
      ...BY_ADDRESS.filter((dir) => !['scheduled', 'botmem'].includes(dir)).map((dir) => join(userData, dir, sha256(base), user)),
      ...['scheduled.bin', 'scheduled.bin.tmp'].map((name) => join(userData, 'scheduled', sha256(base), user, name)), // 보내지 않은 예약 메시지
      ...BY_SERVER.filter((dir) => !['private', 'svcbots'].includes(dir)).map((dir) => join(userData, dir, sha1(base), user)),
      list, ...keptLists(list), ...journals(userData, base, userId), ...copies.filter((file) => !unsent(file)),
    ],
    kept: copies.filter(unsent),
  };
}

/** 그 계정의 자료를 모두 지웁니다(작업 공간은 잠근 일지 파일만). more: 자리 밖에 있는 그 계정의 파일들(undoOf). 지우지 못한 파일들을 돌려줍니다(없으면 빈 목록). */
export const wipeAccountFiles = (userData, base, userId, more = []) => removeAll([...accountScopeFiles(userData, base, userId), ...journals(userData, base, userId), ...more]);

/** 이 Mac 에 다른 계정의 흔적(자료 폴더·홈 목록·설정 칸·자리 주인·계정 목록)이 하나도 없는지. 읽지 못하는 자리가 있으면 모르니 false */
export function onlyAccount(userData, store, base, userId) {
  const user = String(userId), seat = scopeKeyOf(base, user);
  const others = (dir, mine) => namesIn(join(userData, dir)).some((server) => namesIn(join(userData, dir, server)).some((n) => /^\d+$/.test(n) && !(server === mine && n === user)));
  if (quiet(() => BY_ADDRESS.some((dir) => others(dir, sha256(base))) || [...BY_SERVER, 'workspaces'].some((dir) => others(dir, sha1(base)))
    || namesIn(join(userData, 'solo')).some((f) => /^[0-9a-f]{10}-\d+\./.test(f) && !f.startsWith(`${sha1(base)}-${user}.`)), true)) return false;
  const keys = (name) => Object.keys(store.get(name) || {});
  return !['handled', 'prefsByScope', 'rooms'].some((name) => keys(name).some((k) => /^[0-9a-f]{10}:\d+$/.test(k) && k !== seat))
    && !keys('seatOwners').some((k) => k !== `${sha256(base)}/${user}`)
    && !(store.get('accounts') || []).some((a) => a?.base !== base || a.userId !== Number(userId));
}

/**
 * 되돌리기 보관(undo/<꼬리표>-<번호>.json, undo.mjs)은 모든 계정이 한 폴더를 써요. 그 가운데 이 계정의 것 → { files, unsure: 누구 것인지 몰라 남기는 수 }
 * 적힌 계정(account)이 있으면 그것으로 가려요. 적기 전 판(1.0.97 까지)의 것은 이 Mac 에 다른 계정이 없으면(alone) 모두 이 계정의 것이고, 있으면 아래만이에요:
 *   고친 파일이 모두 내 작업 공간 안 / 채널(room<방>-): 내 기록에 그 번호가 있거나(said) 그 방의 기록이 나에게만 있음 / 홈(solo-): 고친 파일이 모두 내 홈 작업의 폴더 안이고 다른 계정의 폴더에는 없음
 * 기록과 홈 목록을 지우면 가릴 수 없으니 그 전에 불러요.
 */
export function undoOf(userData, base, userId, { alone = false, said = () => false } = {}) {
  const dir = join(userData, 'undo'), user = String(userId), mine = scopeKeyOf(base, user);
  const under = (path, folders) => folders.some((f) => path === f || path.startsWith(`${f.replace(/\/+$/, '')}/`));
  // 방 기록(private/<서버>/<계정>/room-N.*)이 있는 방들. 다른 계정의 것을 읽지 못하면 null
  const roomsIn = (at) => namesIn(at).flatMap((n) => /^room-(\d+)\./.exec(n)?.[1] || []);
  const logs = join(userData, 'private'), myLogs = join(logs, sha1(base), user);
  const myRooms = quiet(() => roomsIn(myLogs), []);
  const theirRooms = quiet(() => namesIn(logs).flatMap((server) => namesIn(join(logs, server)).map((n) => join(logs, server, n))).filter((at) => at !== myLogs).flatMap(roomsIn), null);
  // 홈 목록에 적힌 폴더들. 다른 계정의 것이 깨졌거나 읽지 못하면 null
  const foldersIn = (file) => { const raw = JSON.parse(readFileSync(file, 'utf8')); return [...Object.values(raw.sessions || {}).map((s) => s?.cwd), ...(raw.folders || []), ...(raw.okFolders || [])].filter((f) => typeof f === 'string' && f.startsWith('/')); };
  const list = soloList(userData, base, user), lists = [list, ...keptLists(list)];
  const myFolders = lists.flatMap((file) => quiet(() => foldersIn(file), []));
  const theirFolders = quiet(() => namesIn(dirname(list)).filter((f) => /^[0-9a-f]{10}-\d+\./.test(f) && f.endsWith('.json')).map((f) => join(dirname(list), f)).filter((f) => !lists.includes(f)).flatMap(foldersIn), null);
  const work = workspacesOf(userData, base, user), works = [work, quiet(() => realpathSync(work), work)];
  const isMine = (name) => {
    const rows = quiet(() => JSON.parse(readFileSync(join(dir, name), 'utf8')), null);
    const by = Array.isArray(rows) ? rows.find((r) => typeof r?.account === 'string')?.account : '';
    if (by) return by === mine;
    if (alone) return true;
    const paths = Array.isArray(rows) ? rows.map((r) => String(r?.path || '')) : [];
    if (paths.length && paths.every((path) => under(path, works))) return true;
    const room = /^room(\d+)-/.exec(name)?.[1];
    if (room) return myRooms.includes(room) && (said(Number(room), name.slice(0, -5)) || (!!theirRooms && !theirRooms.includes(room))) || null;
    return (name.startsWith('solo-') && paths.length > 0 && !!theirFolders && paths.every((path) => under(path, myFolders) && !under(path, theirFolders))) || null;
  };
  const all = quiet(() => namesIn(dir), []).filter((name) => name.endsWith('.json') && !name.startsWith('left-')).map((name) => [name, isMine(name)]);
  return { files: all.filter(([, is]) => is).map(([name]) => join(dir, name)), unsure: all.filter(([, is]) => is === null).length };
}

/** 설정 파일과 한도 기다림(limitWait.mjs)이 계정을 나누는 이름(orchestrator.mjs handledKey 와 같음) */
export const scopeKeyOf = (base, userId) => `${sha1(base)}:${userId}`;

/** 설정 파일(store)의 그 계정 칸: 처리한 질문·계정별 설정·방별 상태·남의 지침이 든 세션 번호와 북마크·다시 알림·스레드 목록. keep: 계속 쓰는 계정이라 설정은 두고 정해 둔 폴더만 비워요(내 자료 지우기) */
export function dropAccountStore(store, base, userId, { keep = false } = {}) {
  const scope = scopeKeyOf(base, userId);
  const own = store.get('prefsByScope');
  if (keep && own && Object.hasOwn(own, scope)) store.set('prefsByScope', { ...own, [scope]: { ...own[scope], defaultFolder: '', defaultFolderApproval: null } });
  for (const key of keep ? ['handled', 'rooms'] : ['handled', 'prefsByScope', 'rooms', 'guideSessions']) {
    const all = store.get(key);
    if (all && typeof all === 'object' && Object.hasOwn(all, scope)) {
      const { [scope]: _gone, ...rest } = all;
      store.set(key, rest);
    }
  }
  // 모든 계정이 함께 쓰던 묻기 안내의 옛 기록(askNotice.mjs): 이 계정의 동의였을 수 있어, 남은 계정이 물려받지 않게 지워요.
  const prefs = store.get('prefs');
  if (!keep && prefs?.askAiNoticed) store.set('prefs', { ...prefs, askAiNoticed: '' });
  const refsKey = JSON.stringify([base, userId]);
  for (const key of ['bookmarkRefs', 'reminderRefs', 'threadRefs']) {
    const all = store.get(key);
    if (all && typeof all === 'object' && Object.hasOwn(all, refsKey)) {
      const { [refsKey]: _gone, ...rest } = all;
      store.set(key, rest);
    }
  }
  for (const key of ['svcOwnerSeen', 'svcGitSeen', 'svcBotBranches']) { // 확인한 봇 설정의 해시, 확인한 저장소의 git 설정, 봇이 남긴 브랜치(main.mjs svcSeenKey)
    const seen = store.get(key);
    if (seen && typeof seen === 'object') store.set(key, Object.fromEntries(Object.entries(seen).filter(([k]) => !k.startsWith(`${base}|${userId}|`))));
  }
}

/** Google 연결 토큰 칸의 이름(main.mjs 의 google key 와 같음) */
export const googleKeyOf = (base, userId) => `${base}|${userId}`;
