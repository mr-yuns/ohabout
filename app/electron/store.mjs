// 이 PC에만 남는 설정: 서버 주소, 로그인 토큰, 방마다 고른 저장소 폴더와 AI 세션 번호.
// 로그인 토큰은 디스크에 키체인으로 잠가 둡니다(configSecrets.mjs, 보안 검토 4). 켤 때 main.mjs 가 openSecrets 로 풀어 둡니다.
import * as electron from 'electron';
import { writeFileSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmSync, chmodSync, existsSync, statSync, symlinkSync } from 'node:fs';
import { basename, join, dirname } from 'node:path';
import { consumeLegacyPrefsData, migrateLegacyPrefsData } from './personalPrefs.mjs';
import { cleanRetiredLlmConfig } from './retiredLlm.mjs';
import { PUBLIC_SITE_ORIGIN } from '../core/brand.mjs';
import { createConfigSecrets, viewValue } from './configSecrets.mjs';
import { readKept } from './readKept.mjs';
import { kept } from './keptSave.mjs';
import * as appLog from './appLog.mjs';

const { app } = electron;
const secrets = createConfigSecrets(electron.safeStorage, {
  warn: (message, err) => appLog.warn('config', message, err),
  ready: () => (typeof app.whenReady === 'function' ? app.whenReady() : Promise.resolve()),
});

/** 운영 서버(설치본이 쓰는 유일한 방 서버) */
export const PRODUCTION_SERVER = PUBLIC_SITE_ORIGIN;
const file = () => join(app.getPath('userData'), 'config.json');
let cache = null;
// 설정 파일이 있는데 읽지 못함(디스크 오류 등): 그동안의 값은 메모리에만 두고 파일을 덮지 않아요. 다음에 부를 때마다 다시 읽어 보고, 읽히면 그 내용으로 돌아가요.
let unread = false;
let loggedIn = false; // 읽지 못한 동안 새로 로그인했는데 그 파일을 옆으로 옮기지도 못해 메모리에만 있음

const keptFiles = () => { try { return readdirSync(dirname(file())).filter((f) => f.startsWith(`${basename(file())}.kept-`)).sort(); } catch { return []; } };
const dropKept = (list) => { for (const f of list) try { rmSync(join(dirname(file()), f), { force: true }); } catch {} };
/** 읽을 수 없는 설정 파일을 옆에 남겨요. → 옮긴 자리(파일이 이미 없으면 빈 글자) */
function setAside() {
  const to = `${file()}.kept-${Date.now()}`;
  try { renameSync(file(), to); } catch (e) { if (e?.code === 'ENOENT') return ''; throw e; }
  return to;
}
const trimKept = () => dropKept(keptFiles().slice(0, -2)); // 두 개까지만

// 읽지 못한 동안 [로그아웃]함(leave): 다시 읽히면 그 파일의 로그인을 비워요. 앱을 껐다 켜도 이어지게 그때의 설정 파일(고친 때와 크기)을 작은 표시로 적어 둬요.
// 표시와 같은 파일일 때만 들어요. 로그인하면 설정 파일을 새로 적으니, 그 뒤에 로그인한 계정은(같은 계정이어도) 로그아웃되지 않아요.
// 열린 파일이 너무 많아 읽지 못한 때에도 적히게 파일을 열지 않는 바로 가기(symlink)의 글자로 둬요. 가리키는 곳은 없고 비밀값도 없어요.
let leaving = null; // { owner }: 열쇠 파일에 적혀 있던 사람(없으면 null)
let onLeft = null;
const markFile = () => `${file()}.signed-out`;
const dropMark = () => { try { rmSync(markFile(), { force: true }); } catch {} };
const stampOf = () => { try { const s = statSync(file(), { bigint: true }); return `${s.mtimeNs}-${s.size}`; } catch { return ''; } };
function marked() {
  let text;
  try { text = readlinkSync(markFile()); } catch (e) { if (['ENOENT', 'EINVAL'].includes(e?.code)) return null; throw e; } // 표시가 있는데 읽지 못하면 설정도 읽지 못한 것으로 봐요
  try { const v = JSON.parse(text); return v.at && v.at === stampOf() ? { at: v.at, owner: v.owner || null } : null; } catch { return null; }
}
/** 막 읽은 설정에서 그 로그인을 비워요: 토큰과 목록의 줄을 빼고 서버에서 끝낼 것(leftLogins)과 이 Mac 에서 지울 계정(signedOut)으로 적어요. added: 그사이 새로 로그인한 줄(건드리지 않음) */
function signOut({ owner }, added) {
  const { token, serverUrl } = cache, list = Array.isArray(cache.accounts) ? cache.accounts : [], rows = list.filter((a) => a && !added.includes(a));
  if (!token) return;
  let mine = rows.filter((a) => a.token === token);
  if (!mine.length && owner) mine = rows.filter((a) => a.base === owner.serverUrl && a.userId === owner.userId); // 잠긴 값이 서로 달라 견줄 수 없음(savedAccounts.mjs loginOf 와 같은 규칙)
  const ending = Array.isArray(cache.leftLogins) ? [...cache.leftLogins] : [];
  for (const a of [{ token, serverUrl: mine[0]?.serverUrl || serverUrl }, ...mine]) if (a.token && a.serverUrl && !ending.some((x) => x?.token === a.token)) ending.push({ serverUrl: a.serverUrl, token: a.token });
  Object.assign(cache, { token: '', leftLogins: ending });
  if (!mine.length) return;
  cache.accounts = list.filter((a) => !mine.includes(a));
  cache.signedOut = [...(Array.isArray(cache.signedOut) ? cache.signedOut : []), ...mine.map(({ token: _token, ...a }) => a)];
}

function readConfig() {
  const text = readKept(file(), 'utf8');
  if (!text || !/[^\s\0]/.test(text)) return {}; // 없거나 적힌 것이 없음
  try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  appLog.warn('config', '설정 파일이 깨져 옆에 남기고 새로 시작해요'); // hangul-ok: 이 Mac 의 기록(appLog)
  setAside();
  trimKept();
  return {};
}

function load() {
  if (cache && unread && cache.token) loggedIn = true;
  if (cache && (!unread || cache.token)) return cache;
  const held = cache; // 읽지 못한 동안 메모리에만 둔 것
  let left = null;
  try {
    left = leaving && (!leaving.at || leaving.at === stampOf()) ? leaving : marked();
    cache = readConfig();
    unread = false;
  } catch (e) {
    if (cache) return cache; // 아직도 읽지 못함
    appLog.warn('config', '설정 파일을 읽지 못해 이번에는 메모리에만 둬요', e); // hangul-ok: 이 Mac 의 기록(appLog)
    cache = {};
    unread = true;
  }
  secrets.adopt(cache);
  // 읽지 못한 동안 로그인한 계정은 목록에 더해요(토큰을 적기 전에 다시 읽혀도 빠지지 않게). 그 로그인을 이미 끝냈으면 앞의 로그인이 되살아나지 않게 자리도 비워요
  const added = Array.isArray(held?.accounts) ? held.accounts : [];
  if (held?.accountsLost) cache.accountsLost = true; // 읽지 못한 동안 옆에 남긴 파일을 지움(dropAside)
  if (added.length) cache.accounts = [...(Array.isArray(cache.accounts) ? cache.accounts : []).filter((a) => !added.some((x) => x.id === a?.id)), ...added];
  if (unread) left = null;
  if (!unread) leaving = null;
  if (left) { signOut(left, added); queueMicrotask(() => onLeft?.()); }
  const signedOut = loggedIn && !unread;
  if (signedOut) { cache.token = ''; loggedIn = false; }
  // 설치본의 시작 주소를 운영 서버로 되돌릴 때 이전 서버의 로그인은 넘기지 않습니다.
  const oldOrigin = cache.serverUrl;
  const discardLogin = app.isPackaged && oldOrigin !== PRODUCTION_SERVER && Boolean(cache.token);
  if (app.isPackaged) cache.serverUrl = PRODUCTION_SERVER;
  else cache.serverUrl ||= process.env.ROOM_SERVER_URL || 'http://localhost:4610';
  if (discardLogin) cache.token = '';
  cache.rooms ||= {};
  // 없앤 기능(API 키로 연결한 LLM)의 설정 값(기본 AI·모델·방별 폴더 등)을 지웁니다(retiredLlm.mjs).
  const migrated = cleanRetiredLlmConfig(cache);
  const saved = !(discardLogin || migrated || signedOut || left || held?.accountsLost) || keep();
  if (!unread && saved) dropMark(); // 비운 것을 적은 뒤에 지워, 사이에 꺼지거나 적지 못해도 다음에 켤 때 다시 해요
  return cache;
}

/** 읽지 못한 설정 파일이 그대로 있어 덮지 않음 */
class NotRead extends Error {}
const notRead = (cause) => new NotRead('설정 파일을 읽지 못해 덮지 않아요', { cause }); // hangul-ok: 이 Mac 의 기록(appLog)

/** 디스크에 적어요. 못 적었으면 던져요(적지 않고 말없이 돌아가지 않아요). 바뀐 것을 적을 때는 아래 keep 이나 store.setNow 를 써요. */
function save() {
  if (unread && !cache.token) throw notRead();
  mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
  // 로그인 토큰은 잠근 값으로 씁니다. 아직 잠그지 못한 새 토큰은 비워 쓰고, 잠근 뒤 다시 씁니다(평문이 디스크에 남지 않게).
  const { out, pending } = secrets.diskCopy(cache);
  // 옆에 다 쓴 뒤 이름을 바꿉니다. 쓰는 도중에 앱이 꺼져도 설정 파일(로그인·서버 주소)이 반쯤 쓰인 채로 남지 않게.
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600); // 이미 있던 임시 파일을 덮어쓴 경우에도 권한을 맞춥니다.
  // 읽지 못한 채 다시 로그인함: 잠깐 읽지 못한 것이 아니니 그 파일은 옆에 남기고 새로 적어요. 새 글을 다 적은 뒤에 옮겨, 디스크가 가득 차도 설정 파일이 없는 때가 없게 해요
  let aside = '';
  if (unread) try { aside = setAside(); } catch (e) { rmSync(tmp, { force: true }); throw notRead(e); }
  try { renameSync(tmp, file()); } catch (e) {
    if (aside) try { renameSync(aside, file()); } catch {}
    throw e;
  }
  if (unread) { unread = false; loggedIn = false; leaving = null; dropMark(); trimKept(); }
  if (pending.length) sealing = sealing.then(() => secrets.seal(pending)).then(() => keep()).catch((e) => appLog.warn('config', '로그인 토큰을 다시 쓰지 못했어요', e)); // hangul-ok: 이 Mac 의 기록(appLog)
}
/**
 * 적되, 디스크가 가득 차 못 적으면 들고 이어 가며 스스로 다시 적어요(keptSave.mjs). press: 사람이 한 일의 이름(적지 못했으면 한 번 알림). → 적었는지
 * 설정 파일을 읽지 못한 동안에는 메모리에만 둬요: 부를 때마다 다시 읽어 보고 읽히면 그 내용으로 돌아가니, 들고 있다가 적을 것이 없어요.
 */
const keep = (press) => !(unread && !cache.token) && kept.keep(file(), save, { press });
let sealing = Promise.resolve();
let opening = null; // 푸는 중(답을 기다리는 사이 또 불러도 키체인을 한 번만 물음)

// 방 번호는 숫자만 받습니다(__proto__ 같은 글자로 설정 객체를 건드릴 수 없게).
const roomKey = (roomId) => (/^\d{1,15}$/.test(String(roomId)) ? String(roomId) : null);

// 방별 상태(폴더, AI 세션 번호)는 서버·사용자별로 따로 둡니다. 서버 주소나 계정을 바꿔도 다른 방의 것이 섞이지 않게.
let scope = '';
// 지금 서버 범위 기준(serverScope.mjs: 서버 고유 번호가 있으면 그 번호, 없으면 주소). 로그인할 때 main.mjs 가 정합니다.
let scopeBase = '';

export const store = {
  /** 설정 파일이 있는데 지금 읽지 못해 로그인도 계정 목록도 비어 보이는지(부를 때마다 다시 읽어 봄). 없는 것으로 보고 지우면 안 돼요. */
  unread() {
    return !load().token && unread;
  },
  /** 설정을 읽지 못하는 채 [로그아웃]함: 다시 읽히면(다음에 켤 때라도) 그 로그인을 되살리지 않고 비워요. owner: 열쇠 파일에 적힌 사람({ serverUrl, userId }) */
  leave(owner = null) {
    if (!this.unread()) return;
    try { leaving = marked(); } catch {}
    if (leaving) return; // 앞 실행에서 이미 적어 둠
    const at = stampOf();
    leaving = { at, owner: owner && { serverUrl: owner.serverUrl, userId: owner.userId } };
    try {
      if (!at) throw new Error('stat');
      dropMark();
      symlinkSync(JSON.stringify({ at, owner: leaving.owner }), markFile());
    } catch (e) { appLog.warn('config', '로그아웃 표시를 적지 못해 이번 실행에만 기억해요', e); } // hangul-ok: 이 Mac 의 기록(appLog)
  },
  /** 그렇게 비운 직후 부를 함수: signedOut 에 적힌 계정의 열쇠 파일 등을 지우고 서버의 로그인을 끝내요(main.mjs finishLeft) */
  onLeft(fn) {
    onLeft = fn;
  },
  /** 계정 목록에 빠진 계정이 있을 수 있는지: 설정을 지금 읽지 못하거나, 읽지 못한 것을 옆에 남기고 새로 시작함(그 파일을 지운 뒤에도, dropAside) */
  lostAccounts() {
    return load().accountsLost === true || unread || keptFiles().length > 0;
  },
  /** 읽지 못해 옆에 남긴 설정 파일들을 지워요(지운 계정의 칸도 들어 있음). 빠진 계정이 있을 수 있다는 것만 참/거짓으로 남겨요. → 지우지 못한 파일들 */
  dropAside() {
    const files = keptFiles();
    if (!files.length) return [];
    const noted = this.set('accountsLost', true);
    dropKept(files);
    if (!noted) this.flush(); // 지워서 자리가 났을 수 있어요
    return keptFiles().map((f) => join(dirname(file()), f));
  },
  get(key) {
    return viewValue(key, load()[key]);
  },
  /** 잠긴 토큰까지 그대로(메인 프로세스 안에서만): 풀지 못한 줄을 지우지 않고 다시 적는 데 써요(leftLogins.mjs). */
  raw(key) {
    return load()[key];
  },
  /** 켤 때(창을 열기 전), 그리고 풀지 못한 계정을 고를 때 다시: 잠가 둔 로그인 토큰을 풀어 두고, 예전 판이 평문으로 둔 토큰은 잠가 다시 씁니다. */
  openSecrets() {
    opening ??= (async () => {
      const r = await secrets.openAll(load());
      if (r.plain) keep();
      await sealing;
      return r;
    })().finally(() => { opening = null; });
    return opening;
  },
  /** 잠자기에서 깰 때: 앞에서 잠그지 못해 평문으로 둔 토큰이 있으면 한 번만 다시 잠가 봐요. */
  async sealAgain() {
    if (await secrets.retry(load())) keep();
    await sealing;
  },
  /** 시험용: 잠그는 중인 쓰기가 끝나기를 기다립니다. */
  async settled() {
    let last;
    do { last = sealing; await last; } while (last !== sealing); // 잠근 뒤의 쓰기가 또 잠그기를 부를 수 있어요
  },
  /** press: 사람이 한 일의 이름(디스크가 가득 차 적지 못했으면 한 번 알림). → 적었는지. 못 적어도 앱을 끌 때까지는 이 값이고, 스스로 다시 적어요(keptSave.mjs) */
  set(key, value, press) {
    load()[key] = value;
    return keep(press);
  },
  /**
   * 적지 못하면 하지 말아야 하는 일(로그인, 앞사람의 자료 옮기기, 승인을 건너뛰는 값의 확인): 못 적으면 값을 되돌리고 던져요.
   * 읽지 못한 설정 파일을 덮지 않은 것만은 던지지 않고 메모리에 둬요: 토큰보다 먼저 적는 것(자리 주인, 계정 목록)에서 막히면 다시 로그인할 수 없어요.
   */
  setNow(key, value) {
    const data = load(), had = Object.hasOwn(data, key), was = data[key];
    data[key] = value;
    try { kept.now(file(), save); } catch (e) {
      if (e instanceof NotRead) return void keep();
      if (had) data[key] = was; else delete data[key];
      throw e;
    }
  },
  /** 디스크에 다 적혔는지. flush 는 못 적은 것을 지금 다시 적어 보고 답해요(지웠다고 말하기 전에) */
  saved: () => !unread && kept.saved(file()),
  flush: () => { const ok = kept.flush(file()); return ok && !unread; },
  setScope(key) {
    scope = key || '';
  },
  scopeBase() {
    return scopeBase || load().serverUrl;
  },
  setScopeBase(base) {
    scopeBase = base || '';
  },
  // 개인 설정은 서버·사용자 scope 별로 보관합니다. 예전 전역 prefs 는
  // 기본 AI/작업 폴더의 소유자를 증명할 수 없으므로 자동 이관하지 않습니다.
  scopedPrefs() {
    const all = load().prefsByScope;
    return scope && all && Object.hasOwn(all, scope) && all[scope] ? all[scope] : {};
  },
  setScopedPrefs(patch) {
    if (!scope || !patch || typeof patch !== 'object') return this.scopedPrefs();
    const all = load().prefsByScope || (load().prefsByScope = {});
    all[scope] = { ...this.scopedPrefs(), ...patch };
    keep();
    return all[scope];
  },
  /** 이 Mac 에 자료를 남긴 계정이 지금 계정 하나뿐인지. 지금 계정의 칸도 아직 없으면(처음 로그인) false. */
  onlyAccount() {
    const { prefsByScope, rooms, handled } = load();
    const all = new Set([prefsByScope, rooms, handled].flatMap((x) => Object.keys(x || {})));
    return !!scope && all.size === 1 && all.has(scope);
  },
  // 구버전 전역 기본값은 최초로 확인된 단일 계정에만 한 번 이관합니다.
  // 이미 계정별 설정이 있거나 소유자가 정해졌다면 다른 계정으로 추측하지 않습니다.
  migrateLegacyPrefs(scopeKey, userId, options) {
    const data = load();
    if (!migrateLegacyPrefsData(data, scopeKey, userId, options)) return false;
    keep();
    return true;
  },
  consumeLegacyPrefs() {
    const data = load();
    if (!consumeLegacyPrefsData(data)) return false;
    keep();
    return true;
  },
  room(roomId) {
    const key = roomKey(roomId);
    const rooms = load().rooms[scope];
    return (key && rooms && Object.hasOwn(rooms, key) && rooms[key]) || {};
  },
  setRoom(roomId, patch, press) {
    const key = roomKey(roomId);
    if (!scope || !key) return {};
    const all = load().rooms;
    if (!Object.hasOwn(all, scope)) all[scope] = {};
    all[scope][key] = { ...(Object.hasOwn(all[scope], key) ? all[scope][key] : {}), ...patch };
    keep(press);
    return all[scope][key];
  },
  // 이 계정이 이 Mac 에 남긴 모든 방의 상태: [방 번호, 상태][] (홈의 세션 목록이 채널에 묶인 세션을 알아보는 데 씀)
  rooms() {
    const rooms = scope ? load().rooms[scope] : null;
    return rooms ? Object.entries(rooms).map(([id, local]) => [Number(id), local]) : [];
  },
  // 삭제된 방: 이 계정이 이 Mac 에 남긴 그 방의 상태(폴더 경로, AI 세션 번호, 스위치 값, 작업 흐름 상태)를 통째로 지웁니다. 다른 방은 그대로입니다.
  dropRoom(roomId) {
    const key = roomKey(roomId);
    const rooms = scope && key ? load().rooms[scope] : null;
    if (!rooms || !Object.hasOwn(rooms, key)) return false;
    delete rooms[key];
    keep();
    return true;
  },
  // 이 계정이 이 Mac 에 남긴 방별 상태(폴더, AI 세션 번호)를 모두 지웁니다. 읽지 못해 옆에 남긴 설정 파일에도 들어 있을 수 있어 함께 지웁니다.
  clearScope() {
    try {
      if (!scope) return;
      delete load().rooms[scope];
      keep();
    } finally { this.dropAside(); } // 맨 뒤에: 앞의 저장이 읽지 못한 파일을 옆에 남길 수 있어요
  },
  // 시작할 때: 설정 파일은 나만 읽고 쓸 수 있게(0600), 데이터 폴더는 나만 들어갈 수 있게(0700) 맞춥니다.
  // 예전 버전이나 설치 스크립트가 넓은 권한으로 만들어 둔 것도 여기서 좁힙니다.
  harden() {
    try {
      mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
      chmodSync(dirname(file()), 0o700);
      if (existsSync(file())) chmodSync(file(), 0o600);
    } catch {}
  },
};
