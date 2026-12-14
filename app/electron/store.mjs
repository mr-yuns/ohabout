// 이 PC에만 남는 설정: 서버 주소, 로그인 토큰, 방마다 고른 저장소 폴더와 AI 세션 번호.
// 로그인 토큰은 디스크에 키체인으로 잠가 둡니다(configSecrets.mjs, 보안 검토 4). 켤 때 main.mjs 가 openSecrets 로 풀어 둡니다.
import * as electron from 'electron';
import { readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { consumeLegacyPrefsData, migrateLegacyPrefsData } from './personalPrefs.mjs';
import { cleanRetiredLlmConfig } from './retiredLlm.mjs';
import { PUBLIC_SITE_ORIGIN } from '../core/brand.mjs';
import { createConfigSecrets, viewValue } from './configSecrets.mjs';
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

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(readFileSync(file(), 'utf8'));
  } catch {
    cache = {};
  }
  // 설치본의 시작 주소를 운영 서버로 되돌릴 때 이전 서버의 로그인은 넘기지 않습니다.
  const oldOrigin = cache.serverUrl;
  const discardLogin = app.isPackaged && oldOrigin !== PRODUCTION_SERVER && Boolean(cache.token);
  if (app.isPackaged) cache.serverUrl = PRODUCTION_SERVER;
  else cache.serverUrl ||= process.env.ROOM_SERVER_URL || 'http://localhost:4610';
  if (discardLogin) cache.token = '';
  cache.rooms ||= {};
  // 없앤 기능(API 키로 연결한 LLM)의 설정 값(기본 AI·모델·방별 폴더 등)을 지웁니다(retiredLlm.mjs).
  const migrated = cleanRetiredLlmConfig(cache);
  if (discardLogin || migrated) { try { save(); } catch {} }
  return cache;
}

function save() {
  mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
  // 로그인 토큰은 잠근 값으로 씁니다. 아직 잠그지 못한 새 토큰은 비워 쓰고, 잠근 뒤 다시 씁니다(평문이 디스크에 남지 않게).
  const { out, pending } = secrets.diskCopy(cache);
  // 옆에 다 쓴 뒤 이름을 바꿉니다. 쓰는 도중에 앱이 꺼져도 설정 파일(로그인·서버 주소)이 반쯤 쓰인 채로 남지 않게.
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600); // 이미 있던 임시 파일을 덮어쓴 경우에도 권한을 맞춥니다.
  renameSync(tmp, file());
  if (pending.length) sealing = sealing.then(() => secrets.seal(pending)).then(() => save()).catch((e) => appLog.warn('config', '로그인 토큰을 다시 쓰지 못했어요', e)); // hangul-ok: 이 Mac 의 기록(appLog)
}
let sealing = Promise.resolve();

// 방 번호는 숫자만 받습니다(__proto__ 같은 글자로 설정 객체를 건드릴 수 없게).
const roomKey = (roomId) => (/^\d{1,15}$/.test(String(roomId)) ? String(roomId) : null);

// 방별 상태(폴더, AI 세션 번호)는 서버·사용자별로 따로 둡니다. 서버 주소나 계정을 바꿔도 다른 방의 것이 섞이지 않게.
let scope = '';
// 지금 서버 범위 기준(serverScope.mjs: 서버 고유 번호가 있으면 그 번호, 없으면 주소). 로그인할 때 main.mjs 가 정합니다.
let scopeBase = '';

export const store = {
  get(key) {
    return viewValue(key, load()[key]);
  },
  /** 켤 때 한 번(창을 열기 전): 잠가 둔 로그인 토큰을 풀어 두고, 예전 판이 평문으로 둔 토큰은 잠가 다시 씁니다. */
  async openSecrets() {
    const r = await secrets.openAll(load());
    if (r.plain) save();
    await sealing;
    return r;
  },
  /** 시험용: 잠그는 중인 쓰기가 끝나기를 기다립니다. */
  settled() {
    return sealing;
  },
  set(key, value) {
    load()[key] = value;
    save();
  },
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
    save();
    return all[scope];
  },
  // 구버전 전역 기본값은 최초로 확인된 단일 계정에만 한 번 이관합니다.
  // 이미 계정별 설정이 있거나 소유자가 정해졌다면 다른 계정으로 추측하지 않습니다.
  migrateLegacyPrefs(scopeKey, userId, options) {
    const data = load();
    if (!migrateLegacyPrefsData(data, scopeKey, userId, options)) return false;
    save();
    return true;
  },
  consumeLegacyPrefs() {
    const data = load();
    if (!consumeLegacyPrefsData(data)) return false;
    save();
    return true;
  },
  room(roomId) {
    const key = roomKey(roomId);
    const rooms = load().rooms[scope];
    return (key && rooms && Object.hasOwn(rooms, key) && rooms[key]) || {};
  },
  setRoom(roomId, patch) {
    const key = roomKey(roomId);
    if (!scope || !key) return {};
    const all = load().rooms;
    if (!Object.hasOwn(all, scope)) all[scope] = {};
    all[scope][key] = { ...(Object.hasOwn(all[scope], key) ? all[scope][key] : {}), ...patch };
    save();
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
    save();
    return true;
  },
  // 이 계정이 이 Mac 에 남긴 방별 상태(폴더, AI 세션 번호)를 모두 지웁니다.
  clearScope() {
    if (!scope) return;
    delete load().rooms[scope];
    save();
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
