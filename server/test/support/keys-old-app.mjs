// 업데이트하지 않은 옛 앱의 열쇠 보관소(KeyVault) 그대로입니다: 공개 방 구조를 없애기 직전의 app/electron/keys.mjs 사본.
// 옛 앱이 새 서버에서도 읽고 쓰는지 보는 시험(inviteOnly.test.js)에서만 씁니다. 고치지 않습니다(옛 앱의 동작을 그대로 두어야 하므로).
// 공개 방의 방 열쇠를 공간 열쇠로 잠가 올리는 길이 남아 있지만, 새 서버는 모든 방을 초대 전용(private)으로 알려 주므로 그 길을 타지 않습니다.

// 열쇠 보관·풀기 계층(메인 프로세스). 내 개인 열쇠와, 그것으로 푼 공간·방 열쇠를 로그인해 있는 동안 메모리에만 둡니다.
// 로그아웃하거나 로그인이 끝나면 지웁니다(lock). 디스크에 쓰지 않고, 화면(렌더러)으로도 넘기지 않습니다.
// Electron 을 쓰지 않는 순수 모듈입니다. 방 서버와는 api(method, path, body) 함수로만 이야기합니다.
//
// 하는 일(docs/e2ee-design.md 2·4절)
//   · 서버에서 받은 잠긴 열쇠를 풉니다: 공간 열쇠와 비공개 방·1:1 대화의 방 열쇠는 내 개인 열쇠로, 공개 방의 방 열쇠는 공간 열쇠로.
//   · 받은 열쇠는 그대로 믿지 않습니다. 건넨 사람의 서명이 내가 기억해 둔 그 사람의 서명 열쇠로 확인되고, 그 사람이 그 공간·방의
//     구성원이며, 앞 번호의 열쇠와 이어질 때만 받아들입니다(처음 들어간 공간·방에서 처음 받는 열쇠는 건넨 사람을 믿고 받음).
//     서버나 DB 에 쓸 수 있는 사람이 자기가 아는 열쇠를 끼워 넣어도 쓰이지 않습니다.
//   · 열쇠가 아직 없는 공간·방(방금 만든 것, 첫 가입자의 전체 공간)에는 새 열쇠를 만들어, 내가 넣었거나 열쇠를 받은 것이 확인되는
//     구성원용으로만 잠가 서명해 올립니다. 그 밖의 구성원은 열쇠 요청으로 받습니다.
//   · 구성원이 빠져 "바꿔야 한다"고 표시된 열쇠는 새 번호(+1)로 바꿉니다. 지난 번호의 열쇠는 지난 글을 읽는 데 계속 씁니다.
//   · 내가 받지 못한 열쇠가 있으면 서버에 "열쇠 요청"을 남깁니다. 남의 요청은, 내가 전에 열쇠를 건넸거나 받은 것을 확인한 같은 열쇠의
//     사람이 이미 알던 번호를 다시 달라는 경우에만 바로 건네줍니다. 열쇠가 바뀐 사람(비밀번호 재설정), 처음 보는 사람, 내가 확인한 적 없는
//     새 번호를 달라는 요청은 화면에 물어 사람이 승인해야 건넵니다('ask' 이벤트 → answer).
//   · 초대·공간에 넣기·가입 승인 요청에는 새 구성원용으로 잠근 열쇠를 함께 실어 보냅니다(beforeApi). 사람이 직접 넣는 행위입니다.
//
// 열쇠 기억(trust): 다른 사람의 열쇠 묶음(공개 열쇠 + 공개 서명 열쇠)을 처음 본 값으로 기억하고, 누구에게 어느 번호까지 열쇠를 건넸는지,
// 내가 받아들인 열쇠의 지문을 적어 둡니다. 내 개인 열쇠에서 뽑은 값으로 잠가 서버에 맡겨, 어느 Mac 에서든 같은 기억을 씁니다.
// 서버가 준 기억이 풀리지 않으면 빈 기억으로 시작하지 않고 멈춥니다('trust-broken'). 사람이 새로 만들기로 해야(resetTrust) 이어 갑니다.
// 같은 기억을 이 Mac 에도 둡니다(trustStore.mjs, open 의 local). 앱을 다시 켰을 때 서버의 기억이 없거나 이 Mac 이 아는 순서 번호보다
// 낮으면(지워졌거나 옛 값으로 되돌려짐) 역시 멈추고, 사람이 고르면 이 Mac 의 기억으로 이어 갑니다(서버 값으로 덮지 않음).
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import * as e2ee from './e2ee.mjs';

const WAITING = '이 방의 열쇠를 아직 받지 못했어요. 열쇠를 가진 구성원이 확인하면 받아요.';
const LOCKED = '열쇠가 잠겨 있어요. 다시 로그인해 주세요.';
const LOST = '이 글을 잠근 열쇠는 어디에도 남아 있지 않아요.';
const ROLLBACK = '방 서버가 알려 준 열쇠 번호가 이 앱이 아는 번호보다 낮아요. 예전 열쇠로는 보내지 않아요. 잠시 뒤에 다시 해 주세요.';
// 다른 앱이 먼저 열쇠를 만들었거나(key_conflict) 바꿀 필요가 없어진(key_current) 경우: 오류가 아니라 다시 읽으면 되는 상황입니다.
const RACE = ['key_conflict', 'key_current', 'space_key_stale', 'trust_conflict'];
// 서버가 준 값에 두는 상한(앱이 멈추지 않게): 열쇠 번호, 한 공간·방의 열쇠 줄 수, 공간·방·요청 수, 구성원 수
const MAX_VERSION = 100000;
const MAX_ROWS = 5000;
const MAX_TARGETS = 20000;
const MAX_MEMBERS = 20000;
const APPROVAL_MS = 10 * 60e3; // 사람이 "건네주기"를 누른 뒤 그 승인을 쓰는 시간(지나면 다시 묻습니다)
const MAX_BROKEN_REPORTS = 3; // 같은 줄을 "쓸 수 없어요"라고 다시 알리는 횟수(쓰레기 값을 되풀이해 건네는 방해에 끌려다니지 않게)

const tkey = (kind, id) => `${kind === 'space' ? 's' : 'r'}:${id}`;
const emptyTrust = () => ({ v: 1, users: {}, holders: {}, acc: {}, denied: {} });
// 열쇠 기억에 내용이 있는지(기억한 사람이나 받아들인 열쇠가 하나라도 있는지). 순서 번호와 상관없이 "이 Mac 은 기억이 있었다"를 판단하는 데 씁니다.
function hasTrustContent(t) {
  if (!t || typeof t !== 'object') return false;
  return Object.values(t).some((v) => v && typeof v === 'object' && Object.keys(v).length > 0);
}
const isVersion = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_VERSION;
const bundleId = (b) => crypto.createHash('sha256').update(`${b.publicKey}|${b.signPublicKey}`).digest('hex').slice(0, 16);
// 확인 요청의 이름: 무엇을(type), 어느 공간·방에서(kind·targetId), 누구의(userId) 어느 열쇠 묶음에 대해 묻는지. 거절한 것을 기억하는 데도 씁니다.
const askId = (item) => `${item.type}:${item.kind || ''}:${item.targetId || 0}:${item.userId}:${bundleId(item.bundle)}`;
// "열쇠가 바뀐 구성원" 한 줄의 이름(공간·방에 묶이지 않음)
const seenId = (userId, bundle) => askId({ type: 'trust', userId, bundle });
const plain = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
// 키 순서와 상관없이 같은 내용이면 같은 글이 나오게 바꿉니다(두 기억이 같은지 견줄 때 씀).
const canonical = (value) => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

function oldKey(o) {
  const until = {};
  for (const [tk, v] of Object.entries(plain(o[2]))) if (isVersion(v)) until[tk] = v;
  return [o[0], o[1], until];
}

// 서버에서 읽은 열쇠 기억의 모양을 맞춥니다(풀린 뒤의 값이라 내가 쓴 것이지만, 옛 모양이나 빠진 칸이 있어도 멈추지 않게).
function normalTrust(raw) {
  const out = emptyTrust();
  for (const [id, u] of Object.entries(plain(raw?.users))) {
    if (!Array.isArray(u?.cur) || u.cur.length !== 2 || !u.cur.every((x) => typeof x === 'string')) continue;
    // old: 전에 믿던 열쇠 [공개 열쇠, 공개 서명 열쇠, 그 열쇠가 바뀔 때 공간·방마다의 열쇠 번호]. 그 번호까지의 열쇠 줄만 이 서명 열쇠로 확인합니다.
    out.users[id] = { cur: [u.cur[0], u.cur[1]], old: (Array.isArray(u.old) ? u.old : []).filter((o) => Array.isArray(o) && o.length >= 2 && typeof o[0] === 'string' && typeof o[1] === 'string').map(oldKey) };
  }
  for (const [tk, map] of Object.entries(plain(raw?.holders))) {
    out.holders[tk] = {};
    for (const [id, v] of Object.entries(plain(map))) if (isVersion(v)) out.holders[tk][id] = v;
  }
  for (const [tk, map] of Object.entries(plain(raw?.acc))) {
    out.acc[tk] = {};
    for (const [v, fp] of Object.entries(plain(map))) if (isVersion(Number(v)) && typeof fp === 'string') out.acc[tk][v] = fp;
  }
  for (const [id, v] of Object.entries(plain(raw?.denied))) if (v) out.denied[id] = 1;
  return out;
}

// 두 기억을 합칩니다(다른 Mac 이 먼저 고친 것 + 이 앱이 아직 올리지 못한 것). 서로 다른 것은 서버에 있던 쪽(remote)을 따릅니다.
function mergeTrust(remote, local) {
  const out = normalTrust(remote);
  for (const [id, u] of Object.entries(local.users)) {
    const r = out.users[id];
    if (!r) { out.users[id] = { cur: [...u.cur], old: u.old.map(oldKey) }; continue; }
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    // 이 앱이 그 사람의 새 열쇠를 승인했고 서버 쪽 기억은 아직 예전 열쇠면, 이 앱의 것이 새것입니다.
    const winner = !same(r.cur, u.cur) && u.old.some((o) => same(o, r.cur)) ? u : r;
    const old = [...r.old, ...u.old].filter((o, i, list) => !same(o, winner.cur) && list.findIndex((x) => same(x, o)) === i).map(oldKey);
    out.users[id] = { cur: [...winner.cur], old };
  }
  for (const [tk, map] of Object.entries(local.holders)) {
    out.holders[tk] = out.holders[tk] || {};
    for (const [id, v] of Object.entries(map)) out.holders[tk][id] = Math.max(out.holders[tk][id] || 0, v);
  }
  for (const [tk, map] of Object.entries(local.acc)) out.acc[tk] = { ...map, ...(out.acc[tk] || {}) };
  Object.assign(out.denied, local.denied);
  return out;
}

export class KeyVault extends EventEmitter {
  /**
   * @param {object} o
   * @param {(method: string, path: string, body?: object) => Promise<object>} o.api 방 서버에 요청을 보내는 함수(로그인 토큰을 실어 보냄)
   * @param {number} [o.delayMs] 서버가 "열쇠가 바뀌었어요"라고 알린 뒤 다시 읽기까지 기다리는 시간
   * @param {number} [o.jitterMs] 거기에 더하는 무작위 시간(여러 앱이 같은 일을 한꺼번에 하지 않게)
   *
   * 이벤트
   *   changed        가진 열쇠가 달라졌을 수 있음
   *   problem        할 일 하나가 실패함(다음에 맞출 때 다시 시도)
   *   ask            사람의 확인이 필요함. { id, type: 'grant'|'trust', reason: 'changed'|'new'|'seen', userId, name, email, kind, targetId, targetName, fingerprint, others, otherTargets }
   *                  answer(id, 'grant'|'deny') 로 답합니다. 답이 없으면 아무것도 건네지 않습니다.
   *                  type 이 'trust' 이고 reason 이 'seen' 인 것은 "열쇠가 바뀐 구성원"입니다: 그 사람의 요청이나 그 사람이 건넨 열쇠가 지금 없어도,
   *                  바뀐 열쇠를 내가 아직 확인하지 않았다는 것을 목록에 남겨 둡니다(창을 바로 띄울 일은 아님).
   *   ask-cancelled  물어 둔 확인이 필요 없어짐(다른 구성원이 먼저 건네줌, 같은 사람의 다른 확인으로 이미 받아들임). 인자는 ask 의 id
   *   key-changed    기억해 둔 것과 다른 열쇠를 서버가 준 사람이 있음({ userId, name })
   *   trust-broken   서버에 맡겨 둔 열쇠 기억이 풀리지 않음(resetTrust 로 새로 만들기 전에는 열쇠를 받지도 건네지도 않음)
   */
  constructor({ api, delayMs = 400, jitterMs = 1500 , autoGrantNew = false }) {
    super();
    // 처음 보는 구성원(열쇠가 바뀐 적 없는 사람)의 열쇠 요청을 묻지 않고 건넬지. 앱은 켜고 씁니다(열쇠가 바뀐 사람의 요청만 사람이 승인).
    this.autoGrantNew = autoGrantNew;
    this.api = api;
    this.delayMs = delayMs;
    this.jitterMs = jitterMs;
    this.me = null; // { userId, publicKey, privateKey, signPublicKey, signKey }
    this.spaceKeys = new Map(); // 공간 번호 → Map(열쇠 번호 → 열쇠)
    this.roomKeys = new Map(); // 방 번호 → Map(열쇠 번호 → 열쇠)
    this.links = new Map(); // "s:번호"·"r:번호" → Map(열쇠 번호 → { prev, proof }): 그 번호가 어느 앞 번호와 이어지는지(남에게 건넬 때 함께 줌)
    this.spaces = new Map(); // 공간 번호 → { version, stale, isDefault, members }
    this.rooms = new Map(); // 방 번호 → { version, stale, spaceId, visibility, joined, members }
    this.trust = null; // 열쇠 기억(서버에서 받아 푼 것). 아직 읽지 않았으면 null
    this.trustVersion = 0; // 서버에 있는 열쇠 기억의 순서 번호
    // 이 Mac 이 "서버에 올라가 있다"고 확인한 순서 번호(내가 올려 성공했거나, 서버에서 읽어 내 열쇠로 풀린 번호). 이 Mac 사본의 version 으로 적습니다.
    // 서버가 지웠거나 낮은 번호를 보여 줘도 이 값은 내리지 않습니다(사람이 이어 가기로 했을 때만 그때 서버의 번호로 내림).
    this.trustConfirmed = 0;
    this.trustDirty = false;
    this.trustBroken = false;
    this.trustProblem = null; // 멈춘 까닭: { reason: 'unreadable'|'missing'|'rollback', local: 이 Mac 의 기억으로 이어 갈 수 있는지 }
    this.local = null;
    this.localData = undefined;
    this.localSaved = '';
    this.asks = new Map(); // 사람에게 물은 것: id → { …, decision }
    this.changed = new Map(); // 기억과 다른 열쇠를 서버가 준 사람: 사용자 번호 → { publicKey, signPublicKey, name }
    this.names = new Map(); // 열쇠를 본 사람의 이름(서버가 알려 준 값, 안내용): 거절한 요청 목록에 씀
    this.waiting = new Map(); // 내가 낸 열쇠 요청: "s:번호"·"r:번호" → 사람의 확인을 기다리는지
    this.lost = new Map(); // 어디에도 남아 있지 않은 열쇠 번호: "s:번호"·"r:번호" → Set(열쇠 번호). 그 번호로 잠근 글은 기다려도 열리지 않습니다.
    this.intents = new Map(); // 내가 방금 만든 방에 내가 넣은 사람들: "r:번호" → Set(사용자 번호)
    this.brokenSeen = new Map();
    this.running = null;
    this.runningGeneration = 0; // running 이 어느 세대(generation)의 맞추기인지
    this.again = false;
    this.timer = null;
    this.generation = 0; // lock 할 때마다 올립니다(잠근 뒤에 끝난 요청의 결과를 버리는 데 씀)
  }

  get unlocked() {
    return !!this.me;
  }

  /** 로그인 직후: 푼 개인 열쇠와 서명 열쇠를 넣습니다. 이어서 sync() 로 공간·방 열쇠를 풉니다. */
  open({ userId, publicKey, privateKey, signPublicKey, signKey, local = null }) {
    this.lock();
    // local: 이 Mac 에 둔 열쇠 기억의 사본을 읽고 쓰는 손잡이(trustStore.mjs 의 scope). 없으면(시험, 잠가 둘 수 없는 Mac) 서버의 기억만 씁니다.
    this.local = local;
    this.localData = undefined; // 아직 읽지 않음
    if (e2ee.publicKeyOf(privateKey) !== publicKey) throw new e2ee.E2eeError('decrypt_failed', '내 열쇠가 서버에 있는 공개 열쇠와 맞지 않아요.');
    if (!signKey || e2ee.signPublicKeyOf(signKey) !== signPublicKey) throw new e2ee.E2eeError('decrypt_failed', '내 서명 열쇠가 서버에 있는 공개 서명 열쇠와 맞지 않아요.');
    this.me = { userId, publicKey, privateKey, signPublicKey, signKey };
    this.emit('changed');
  }

  /** 로그아웃·로그인 만료: 가지고 있던 열쇠를 메모리에서 지웁니다. */
  lock() {
    this.generation += 1;
    clearTimeout(this.timer);
    this.timer = null;
    this.again = false;
    for (const map of [...this.spaceKeys.values(), ...this.roomKeys.values()]) for (const key of map.values()) key.fill(0);
    this.me?.privateKey.fill(0);
    this.me?.signKey.fill(0);
    const was = !!this.me;
    this.me = null;
    this.spaceKeys.clear();
    this.roomKeys.clear();
    this.links.clear();
    this.spaces.clear();
    this.rooms.clear();
    this.trust = null;
    this.trustVersion = 0;
    this.trustConfirmed = 0;
    this.trustDirty = false;
    this.trustBroken = false;
    this.trustProblem = null;
    this.local = null;
    this.localData = undefined;
    this.localSaved = '';
    this.people = null;
    this.asks.clear();
    this.changed.clear();
    this.waiting.clear();
    this.lost.clear();
    this.intents.clear();
    this.brokenSeen.clear();
    if (was) this.emit('changed');
  }

  // ---------- 2단계(글·첨부 잠그기)가 쓰는 함수

  // 이 공간·방에서 내가 아는 가장 큰 열쇠 번호(가진 것과, 받아들였다고 기억해 둔 것). 서버가 이보다 낮은 번호를 "지금 번호"라고 하면 쓰지 않습니다.
  #known(kind, id) {
    const have = (kind === 'space' ? this.spaceKeys : this.roomKeys).get(id);
    const acc = this.trust?.acc[tkey(kind, id)] || {};
    return Math.max(0, ...(have ? have.keys() : []), ...Object.keys(acc).map(Number));
  }

  /** 이 방의 열쇠 상태: ready(지금 열쇠가 있음) · waiting(열쇠를 기다리는 중) · locked(로그인 전) */
  roomState(roomId) {
    if (!this.me) return 'locked';
    const info = this.rooms.get(roomId);
    return info && info.version > 0 && info.version >= this.#known('room', roomId) && this.roomKeys.get(roomId)?.has(info.version) ? 'ready' : 'waiting';
  }

  /**
   * 이 방의 지금 열쇠. 구성원이 빠져 바꿔야 하는 열쇠면 먼저 새 열쇠로 바꾸고(번호 +1) 그 열쇠를 돌려줍니다.
   * 아직 받지 못했으면 key_waiting 오류를 던집니다(화면은 "열쇠를 기다리는 중"으로 보여 줌).
   * 서버가 내가 아는 것보다 낮은 번호를 지금 번호라고 하면(번호 되돌리기) key_rollback 오류를 던지고 그 열쇠로 잠그지 않습니다.
   */
  async currentRoomKey(roomId) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED);
    let info = this.rooms.get(roomId);
    if (!info || info.stale || !this.roomKeys.get(roomId)?.has(info.version)) {
      await this.sync();
      info = this.rooms.get(roomId);
    }
    if (info && info.version < this.#known('room', roomId)) throw new e2ee.E2eeError('key_rollback', ROLLBACK);
    const key = info && info.version > 0 && !info.stale ? this.roomKeys.get(roomId)?.get(info.version) : null;
    if (!key) throw new e2ee.E2eeError('key_waiting', WAITING);
    return { keyVersion: info.version, key };
  }

  /** 이 방의 지금 열쇠로 글을 잠급니다. 돌려주는 keyVersion 을 잠긴 글과 함께 서버에 올립니다. kind 는 글의 종류(chat, question, …)입니다. */
  async encryptForRoom(roomId, kind, text) {
    const { keyVersion, key } = await this.currentRoomKey(roomId);
    return { keyVersion, body: e2ee.encryptText(key, text, { roomId, kind, keyVersion }) };
  }

  /** 글을 올릴 때 쓴 열쇠 번호로 풉니다. 그 번호의 열쇠가 없으면 key_waiting, 내용이 바뀌었거나 다른 방의 글이면 decrypt_failed 를 던집니다. */
  decryptForRoom(roomId, kind, keyVersion, body) {
    return e2ee.decryptText(this.roomKey(roomId, keyVersion), body, { roomId, kind, keyVersion });
  }

  /** 바이트(첨부 파일의 열쇠·내용 등)를 이 방의 지금 열쇠로 잠급니다. */
  async encryptBytesForRoom(roomId, kind, bytes) {
    const { keyVersion, key } = await this.currentRoomKey(roomId);
    return { keyVersion, blob: e2ee.encryptBytes(key, bytes, { roomId, kind, keyVersion }) };
  }

  decryptBytesForRoom(roomId, kind, keyVersion, blob) {
    return e2ee.decryptBytes(this.roomKey(roomId, keyVersion), blob, { roomId, kind, keyVersion });
  }

  roomKey(roomId, keyVersion) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED);
    const key = this.roomKeys.get(roomId)?.get(keyVersion);
    // 그 번호의 열쇠를 가진 사람이 아무도 없으면(혼자만 있던 방에서 비밀번호를 재설정함) 기다려도 오지 않습니다: 열 수 없는 글로 봅니다.
    if (!key && this.lost.get(tkey('room', roomId))?.has(keyVersion)) throw new e2ee.E2eeError('key_lost', LOST);
    if (!key) throw new e2ee.E2eeError('key_waiting', WAITING);
    return key;
  }

  /**
   * 이 방의 열쇠를 누가 건네줄 수 있는지 알아봅니다(화면의 "열쇠를 기다리는 중" 안내에 씀).
   * 서버가 알려 준 "누가 어느 번호의 열쇠를 받았는지"를 봅니다. 열쇠 자체는 오가지 않습니다.
   *   scope   'room'(비공개 방·1:1 대화: 방 참여자에게서 받음) · 'space'(공개 방: 공간 열쇠를 공간 구성원에게서 받음)
   *   making  곧 생김: 아직 아무도 열쇠를 만들지 않았거나 바꾸는 중(구성원 누구의 앱이든 접속하면 새로 만듦), 또는 방금 받음
   *   names   지금 열쇠를 가지고 있어 건네줄 수 있는 다른 구성원의 이름. making 이 아닌데 비어 있으면 건네줄 사람이 없습니다
   *           (열쇠를 가진 사람이 방을 나갔거나 계정이 중지됨, 혼자 쓰던 공간의 공개 방: 지난 글을 되살릴 수 없음).
   *   review  그 구성원이 화면에서 확인해야 받는지(열쇠가 바뀐 뒤, 처음 받는 열쇠). 서버가 알려 준 안내용 표시입니다.
   */
  async waitingFor(roomId) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED);
    await this.sync().catch(() => {});
    if (this.roomState(roomId) === 'ready') return { scope: 'room', making: true, names: [], review: false };
    const me = this.me.userId;
    const holders = (members, version) => members.filter((m) => m.userId !== me && (m.has || []).includes(version)).map((m) => m.userId);
    const info = await this.api('GET', `/api/rooms/${roomId}/keys/members`);
    // 곧 생기는 경우: 아직 열쇠가 없거나, 바꿔야 하는데 다른 사람 몫의 열쇠 줄이 하나도 없어 내 앱이 새로 만들 때.
    // 바꿔야 하는 상태여도 다른 구성원이 열쇠를 갖고 있으면 그 사람에게서 받아야 합니다(비밀번호를 재설정한 직후가 그렇습니다).
    const soon = (x) => x.version === 0 || (!!x.stale && !x.heldByOthers);
    const making = soon(info);
    if (info.visibility !== 'public') {
      const ids = new Set(holders(info.members, info.version));
      return { scope: 'room', making, names: info.members.filter((m) => ids.has(m.userId)).map((m) => m.name), review: !!this.waiting.get(tkey('room', roomId)) };
    }
    // 공개 방의 방 열쇠는 공간 열쇠로 풉니다. 공간 열쇠가 있는데도 풀지 못하면, 그 방 열쇠는 내가 잃은 예전 공간 열쇠로 잠긴 것입니다.
    if (this.spaceKeys.get(info.spaceId)?.has(info.spaceKeyVersion)) return { scope: 'space', making, names: [], review: false };
    const space = await this.api('GET', `/api/spaces/${info.spaceId}/keys/members`);
    const ids = new Set(holders(space.members, space.version));
    return { scope: 'space', making: soon(space), names: space.members.filter((m) => ids.has(m.userId)).map((m) => m.name).filter(Boolean), review: !!this.waiting.get(tkey('space', info.spaceId)) };
  }

  // ---------- 사람의 확인

  /** 아직 답하지 않은 확인 요청들(화면이 다시 열렸을 때 보여 줌). */
  pendingAsks() {
    return [...this.asks.values()].filter((a) => !a.decision).map((a) => this.#askView(a));
  }

  /** 내 열쇠 묶음의 지문(설정 화면에 보여 줌. 다른 구성원이 확인 창에 뜬 값과 견줍니다). */
  myFingerprint() {
    return this.me ? e2ee.bundleFingerprint(this.me.publicKey, this.me.signPublicKey) : '';
  }

  /** 글(문자열)에 내 서명 열쇠로 서명합니다(글을 지울 때 씀). */
  sign(text) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED);
    return e2ee.sign(this.me.signKey, text);
  }

  /** 그 사람이 지금 쓰는(내가 기억해 둔) 서명 열쇠의 서명인지. 열쇠가 바뀌어 아직 승인하지 않은 사람의 서명은 맞지 않는 것으로 봅니다. */
  signedByCurrent(userId, text, sig) {
    if (!this.me) return false;
    if (userId === this.me.userId) return e2ee.verify(this.me.signPublicKey, text, sig);
    const u = this.trust?.users[userId];
    return !!u && e2ee.verify(u.cur[1], text, sig);
  }

  /** 기억과 다른 열쇠를 서버가 준 사람들(아직 승인하지 않은 것). */
  changedUsers() {
    return [...this.changed].map(([userId, b]) => ({ userId, name: b.name || '' }));
  }

  /**
   * 확인 요청에 답합니다. 'grant' 는 건네주기(그 사람의 새 열쇠를 기억함), 'deny' 는 거절(같은 열쇠로는 다시 묻지 않음)입니다.
   * 답한 뒤 열쇠를 다시 맞춥니다. 건네주기는 그때 이뤄집니다.
   */
  answer(id, decision) {
    const ask = this.asks.get(id);
    if (!ask || !this.me || !['grant', 'deny'].includes(decision)) return false;
    ask.decision = decision;
    ask.decidedAt = Date.now();
    if (decision === 'deny') {
      this.trust.denied[id] = 1;
      this.trustDirty = true;
    } else if (ask.type === 'trust') {
      this.#approveKey(ask.userId, ask.bundle);
      this.asks.delete(id);
    }
    this.#saveLocal();
    this.sync().catch(() => {});
    return true;
  }

  /**
   * 거절한 확인 요청들(설정 › 계정의 "거절한 요청"). 거절은 열쇠 기억에 번호로만 남으므로, 이름은 이번 실행에 본 값으로 채웁니다.
   * @returns {Array<{ id, type, kind, targetId, userId, name, targetName }>}
   */
  deniedAsks() {
    if (!this.me || !this.trust) return [];
    return Object.keys(this.trust.denied).map((id) => {
      const [type, kind, targetId, userId] = id.split(':');
      const ask = this.asks.get(id);
      const uid = Number(userId);
      return { id, type, kind: kind || null, targetId: Number(targetId) || null, userId: uid, name: ask?.name || this.names.get(uid) || '', targetName: ask?.targetName || '' };
    }).filter((d) => ['trust', 'grant'].includes(d.type) && Number.isSafeInteger(d.userId));
  }

  /**
   * 거절을 거둡니다: 그 요청의 거절 기록만 지웁니다. 건넬지·받아들일지 정하는 규칙(지문 확인, 승인이 필요한 경우)은 그대로라,
   * 다음에 열쇠를 맞출 때 같은 요청이 남아 있으면 다시 사람에게 묻습니다.
   */
  undeny(id) {
    if (!this.me || !this.trust?.denied[id]) return false;
    delete this.trust.denied[id];
    if (this.asks.get(id)?.decision === 'deny') this.asks.delete(id);
    this.trustDirty = true;
    this.#saveLocal();
    return true;
  }

  /** "나중에": 물음을 거둡니다. 요청이 남아 있으면 다음에 맞출 때 다시 묻습니다('ask' 이벤트가 다시 옴). */
  postpone(id) {
    const ask = this.asks.get(id);
    if (ask && !ask.decision) this.asks.delete(id);
  }

  /** 서버에 맡겨 둔 열쇠 기억이 풀리지 않을 때, 사람이 새로 만들기로 했습니다. 빈 기억으로 시작해 서버의 것을 덮어씁니다. */
  resetTrust() {
    if (!this.me || !this.trustBroken) return false;
    // 이 Mac 에 둔 기억이 있으면 그것으로 이어 갑니다(서버의 값으로 덮지 않음). 없을 때만 빈 기억에서 시작합니다.
    this.trust = this.trustProblem?.local && this.localData ? normalTrust(this.localData.trust) : emptyTrust();
    // 사람이 지금 서버의 순서 번호에서 이어 가기로 했습니다. 올리기가 실패한 채 로그아웃해도 다음 로그인에서 같은 것을 다시 묻지 않게 이 번호로 내립니다.
    this.trustConfirmed = this.trustVersion;
    this.trustProblem = null;
    this.trustBroken = false;
    this.trustDirty = true;
    this.sync().catch(() => {});
    return true;
  }

  #askView(a) {
    // fingerprint: 요청한 사람이 지금 내놓은 열쇠 묶음의 지문(본인의 설정 화면에 보이는 값과 전화·대면으로 견줌)
    // others: 승인하면 다시 묻지 않고 건네게 되는 다른 공간·방의 수(내가 전에 그 사람에게 건넸거나 확인했던 번호까지만)
    // otherTargets: 그 공간·방들({ kind, targetId }). 확인 창이 이름을 함께 보여 주는 데 씁니다(이름은 방 서버가 알려 주는 값이라 창을 띄우는 쪽이 읽음).
    const otherTargets = a.type === 'grant'
      ? Object.entries(this.trust?.holders || {}).filter(([tk, map]) => tk !== tkey(a.kind, a.targetId) && map[a.userId] > 0)
        .map(([tk]) => ({ kind: tk.startsWith('s:') ? 'space' : 'room', targetId: Number(tk.slice(2)) })).filter((t) => Number.isSafeInteger(t.targetId))
      : [];
    return {
      id: a.id, type: a.type, reason: a.reason, userId: a.userId, name: a.name || '', email: a.email || '', kind: a.kind || null, targetId: a.targetId || null, targetName: a.targetName || '',
      fingerprint: e2ee.bundleFingerprint(a.bundle.publicKey, a.bundle.signPublicKey), others: otherTargets.length, otherTargets,
    };
  }

  #ask(item) {
    const id = askId(item);
    if (this.trust.denied[id]) return null;
    let ask = this.asks.get(id);
    // 오래전에 누른 승인은 쓰지 않고 다시 묻습니다(그사이 사정이 달라졌을 수 있음).
    if (ask?.decision === 'grant' && Date.now() - ask.decidedAt > APPROVAL_MS) { this.asks.delete(id); ask = null; }
    if (!ask) {
      ask = { ...item, id, decision: null };
      this.asks.set(id, ask);
      this.emit('ask', this.#askView(ask));
    }
    return ask;
  }

  // "열쇠가 바뀐 구성원"을 확인 요청 목록에 맞춥니다(열쇠를 맞춘 끝에 부름).
  //   · 기억과 다른 열쇠를 서버가 준 사람이 있는데, 그 열쇠에 대한 다른 확인(열쇠 요청, 그 사람이 건넨 열쇠)이 떠 있지 않으면 따로 한 줄을 둡니다.
  //     다른 구성원이 먼저 건네줘 요청이 사라진 뒤에도, 내가 그 사람의 바뀐 열쇠를 아직 확인하지 않았다는 것이 남아 있게 하려는 것입니다.
  //   · 같은 열쇠에 대한 다른 확인이 뜨면 이 줄은 거둡니다(같은 일을 두 줄로 묻지 않음).
  //   · 더는 바뀐 열쇠가 아닌 사람(받아들였거나, 서버가 다시 기억과 같은 열쇠를 줌)의 받아들이기 확인은 거둡니다.
  #reviewChanged() {
    const drop = (id) => { this.asks.delete(id); this.emit('ask-cancelled', id); };
    const same = (a, b) => a.bundle.publicKey === b.publicKey && a.bundle.signPublicKey === b.signPublicKey;
    for (const [id, ask] of this.asks) {
      if (ask.type !== 'trust' || ask.decision) continue;
      const now = this.changed.get(ask.userId);
      if (!now || !same(ask, now)) drop(id);
    }
    for (const [userId, b] of this.changed) {
      const bundle = { publicKey: b.publicKey, signPublicKey: b.signPublicKey };
      const id = seenId(userId, bundle);
      const busy = [...this.asks.values()].some((a) => a.id !== id && a.userId === userId && !a.decision && same(a, b));
      if (busy) { if (this.asks.has(id) && !this.asks.get(id).decision) drop(id); } else this.#ask({ type: 'trust', reason: 'seen', userId, name: b.name || '', bundle });
    }
  }

  // ---------- 다른 사람의 열쇠 기억하기(처음 본 값을 믿음)

  // 서버가 준 그 사람의 열쇠 묶음을 기억과 견줍니다: 'same'(기억과 같음) · 'new'(처음 봐서 지금 기억함) · 'changed'(기억과 다름) · 'bad'(쓸 수 없는 열쇠)
  #pin(userId, bundle) {
    if (!bundle || !e2ee.isPublicKey(bundle.publicKey) || !e2ee.isSignPublicKey(bundle.signPublicKey)) return 'bad';
    if (bundle.name) this.names.set(userId, String(bundle.name).slice(0, 120));
    if (userId === this.me.userId) return bundle.publicKey === this.me.publicKey && bundle.signPublicKey === this.me.signPublicKey ? 'same' : 'bad';
    const u = this.trust.users[userId];
    if (!u) {
      this.trust.users[userId] = { cur: [bundle.publicKey, bundle.signPublicKey], old: [] };
      this.trustDirty = true;
      return 'new';
    }
    if (u.cur[0] === bundle.publicKey && u.cur[1] === bundle.signPublicKey) {
      this.changed.delete(userId);
      return 'same';
    }
    const seen = this.changed.get(userId);
    if (!seen || seen.publicKey !== bundle.publicKey || seen.signPublicKey !== bundle.signPublicKey) {
      this.changed.set(userId, { publicKey: bundle.publicKey, signPublicKey: bundle.signPublicKey, name: bundle.name || '' });
      // 사람이 이 열쇠를 받아들이지 않기로 이미 답했으면(확인 요청 목록에 다시 올리지 않음) 알림도 다시 띄우지 않습니다.
      if (!this.trust.denied[seenId(userId, bundle)]) this.emit('key-changed', { userId, name: bundle.name || '' });
    }
    return 'changed';
  }

  // 내가 열쇠를 가진 공간·방의 구성원 모두의 열쇠 묶음을 기억해 둡니다(서버가 /api/keys 의 people 로 줌). 나중에 누가 비밀번호를 재설정해
  // 열쇠가 바뀌면, 그 사람과 열쇠를 직접 주고받은 적이 없는 구성원의 앱도 "열쇠가 바뀌었어요"로 알아봅니다.
  #pinAll(members, people) {
    for (const id of members) {
      const b = people[id];
      if (id !== this.me.userId && b && typeof b === 'object') this.#pin(id, { publicKey: b.publicKey, signPublicKey: b.signPublicKey, name: typeof b.name === 'string' ? b.name : '' });
    }
  }

  // 사람이 승인한 새 열쇠를 기억합니다. 예전 열쇠는 "전에 믿던 열쇠"로 남겨, 그 열쇠로 서명된 지난 열쇠 줄을 계속 확인할 수 있게 합니다.
  #approveKey(userId, bundle) {
    const u = this.trust.users[userId];
    const cur = [bundle.publicKey, bundle.signPublicKey];
    if (!u) this.trust.users[userId] = { cur, old: [] };
    else if (u.cur[0] !== cur[0] || u.cur[1] !== cur[1]) {
      // 예전 서명 열쇠는 "바뀌기 전에 올라온 번호"를 확인하는 데만 씁니다: 지금 공간·방마다의 열쇠 번호를 함께 적어 두고, 그 뒤 번호에는 받아 주지 않습니다
      // (새어 나간 예전 서명 열쇠로 새 열쇠를 건넬 수 없게).
      const until = {};
      for (const [id, sp] of this.spaces) if (isVersion(sp.version)) until[tkey('space', id)] = sp.version;
      for (const [id, r] of this.rooms) if (isVersion(r.version)) until[tkey('room', id)] = r.version;
      this.trust.users[userId] = { cur, old: [[u.cur[0], u.cur[1], until], ...u.old].slice(0, 20) };
    }
    this.changed.delete(userId);
    this.trustDirty = true;
    // 사람이 이 사람의 새 열쇠를 본인의 것으로 확인했습니다. 내가 전에 열쇠를 건넸거나 확인했던 공간·방(그리고 지금도 그 사람이 구성원인 곳)은
    // 지금 번호까지 건네도 되는 것으로 적어 둡니다. 재설정 때문에 그사이 새 번호로 바뀐 열쇠를 방마다 다시 묻지 않게 하려는 것이고,
    // 확인 창에 "전에 건넸던 다른 공간·방 N개의 열쇠도 다시 건네요"라고 알립니다. 내가 건넨 적 없는 공간·방은 그대로 따로 묻습니다.
    for (const [tk, map] of Object.entries(this.trust.holders)) {
      if (!(map[userId] > 0)) continue;
      const id = Number(tk.slice(2));
      const info = (tk.startsWith('s:') ? this.spaces : this.rooms).get(id);
      if (info && isVersion(info.version) && info.members?.has(userId) && info.version > map[userId]) map[userId] = info.version;
    }
  }

  // 그 사람의 서명인지: 지금 기억하는 서명 열쇠로 확인합니다. 전에 믿던 서명 열쇠는 그 열쇠가 바뀌기 전의 번호(tk 의 version 이 그때 번호 이하)에만 씁니다.
  #signedBy(userId, text, sig, tk, version) {
    if (userId === this.me.userId) return e2ee.verify(this.me.signPublicKey, text, sig);
    const u = this.trust.users[userId];
    if (!u) return false;
    if (e2ee.verify(u.cur[1], text, sig)) return true;
    return u.old.some((k) => version <= (k[2]?.[tk] || 0) && e2ee.verify(k[1], text, sig));
  }

  async #bundleOf(userId) {
    try {
      const { users } = await this.api('GET', `/api/keys/users?ids=${userId}`);
      const u = (Array.isArray(users) ? users : []).find((x) => x?.id === userId);
      return u ? { publicKey: u.publicKey, signPublicKey: u.signPublicKey, name: typeof u.name === 'string' ? u.name : '' } : null;
    } catch {
      return null;
    }
  }

  // 내가 이 사람을 이 공간·방의 열쇠를 가진 사람으로 확인한 가장 큰 번호(건넸거나, 그 사람이 건넨 열쇠가 내 열쇠와 이어졌을 때). 없으면 0
  #holderUpTo(tk, userId) {
    return this.trust.holders[tk]?.[userId] || 0;
  }

  #noteHolder(tk, userId, version) {
    if (userId === this.me.userId || !isVersion(version) || this.#holderUpTo(tk, userId) >= version) return;
    (this.trust.holders[tk] = this.trust.holders[tk] || {})[userId] = version;
    this.trustDirty = true;
  }

  // ---------- 서버와 맞추기

  /** 서버가 열쇠가 바뀌었다고 알렸을 때: 조금 기다렸다가(여러 앱이 한꺼번에 몰리지 않게) 다시 맞춥니다. */
  scheduleSync() {
    if (!this.me || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.sync().catch(() => {});
    }, this.delayMs + Math.random() * this.jitterMs);
    this.timer.unref?.();
  }

  /** 방 서버가 보낸 실시간 메시지 가운데 열쇠에 관한 것을 받습니다. */
  onServerMessage(msg) {
    if (['hello', 'keys.changed', 'keys.request'].includes(msg?.type)) this.scheduleSync();
  }

  /**
   * 서버의 잠긴 열쇠를 받아 풀고, 내가 할 일(새 열쇠 만들기·바꾸기·요청하기·건네주기)을 합니다.
   * 한 번에 하나만 돕니다. 도는 중에 다시 부르면 끝난 뒤 한 번 더 돕니다.
   * 할 일 가운데 하나가 실패하면 멈추지 않고 'problem' 이벤트로 알립니다(다음에 맞출 때 다시 시도).
   */
  sync() {
    if (!this.me) return Promise.resolve();
    if (this.running && this.runningGeneration === this.generation) {
      this.again = true;
      return this.running;
    }
    // 앞 계정(잠그기 전 세대)의 맞추기가 아직 돌면 그것이 끝난 뒤 이 계정의 맞추기를 새로 돌립니다(옛 promise 를 돌려주지 않음).
    const previous = this.running;
    const generation = this.generation;
    const run = (async () => {
      if (previous) await previous.catch(() => {});
      try {
        let rounds = 0;
        do {
          this.again = false;
          await this.#syncOnce(generation);
          rounds += 1;
        } while (this.again && generation === this.generation && rounds < 8);
      } finally {
        if (this.running === run) this.running = null;
      }
    })();
    this.running = run;
    this.runningGeneration = generation;
    return run;
  }

  // 서버에 맡겨 둔 열쇠 기억을 읽습니다. 풀리지 않으면 false(빈 기억으로 시작하지 않고 멈춤).
  #loadTrust(remote) {
    if (this.trustBroken) return false;
    const there = remote && typeof remote === 'object' && Number.isSafeInteger(remote.version) && remote.version > 0 ? remote : null;
    const stop = (reason, local) => {
      // 조용히 받아들이지 않고 멈춥니다. 서버에 지금 있는 순서 번호를 적어 두어, 사람이 이어 가기로 하면 그 값을 덮어쓸 수 있게 합니다.
      this.trustVersion = there ? there.version : 0;
      this.trustBroken = true;
      this.trustProblem = { reason, local };
      this.emit('trust-broken', { reason, local });
      return false;
    };
    if (!this.trust) {
      // 이번 실행에서 처음 읽습니다. 이 Mac 에 둔 사본이 있으면 그것과 견줍니다.
      const kept = this.localData && this.localData.trust ? this.localData : null;
      const mine = !!kept && kept.publicKey === this.me.publicKey;
      // 사본의 version 은 이 Mac 이 서버에 올라가 있다고 확인한 번호입니다(옛 사본은 적힌 번호를 그대로 확인한 번호로 봄).
      this.trustConfirmed = mine && isVersion(kept.version) ? kept.version : 0;
      if (kept && !mine) {
        // 내 열쇠 쌍이 바뀌었습니다(비밀번호 재설정). 서버의 예전 기억은 풀 수 없어 지워졌으므로, 이 Mac 의 기억을 이어 씁니다
        // (다른 사람의 열쇠와 내가 받아들였던 열쇠의 지문을 잊지 않게).
        this.trust = normalTrust(kept.trust);
        this.trustDirty = true;
      } else if (mine) {
        // 같은 Mac 에서 앱을 다시 켬(같은 계정으로 다시 로그인): 서버의 기억이 이 Mac 이 확인한 번호보다 뒤로 갔으면(없어짐·옛 값으로 되돌려짐)
        // 받아들이지 않습니다. 확인한 번호와 같고 이 Mac 에만 아직 올리지 못한 것(pending)이 있을 뿐이면 묻지 않고 합쳐 다시 올립니다(아래).
        // 서버에 올라간 것을 한 번도 확인하지 못한 사본(번호 0, pending)은 서버에 기억이 없는 것이 정상이므로 그 사본으로 이어 가 올립니다.
        // 옛 모양의 사본(pending 칸이 없음)이 번호 0 인데 내용이 있으면 확인한 번호를 알 수 없어 예전처럼 멈춥니다
        // (예전 앱은 서버 저장이 실패하면 확인한 번호를 0 으로 덮어썼으므로, 서버의 기억을 지워 그 사본을 무시하게 만들지 못하게).
        const unsure = kept.version === 0 && kept.pending === undefined && hasTrustContent(kept.trust);
        if (!there && (this.trustConfirmed > 0 || unsure)) return stop('missing', true);
        if (there && there.version < this.trustConfirmed) return stop('rollback', true);
      }
    }
    if (!there) {
      // 서버에 기억이 없을 때, 이 Mac 의 사본이 있으면 버리지 않고 그것으로 시작합니다(내용이 빈 사본뿐일 때만 여기에 옵니다).
      const keptMine = !this.trust && this.localData?.trust && this.localData.publicKey === this.me.publicKey ? this.localData.trust : null;
      if (!this.trust) {
        this.trust = keptMine ? normalTrust(keptMine) : emptyTrust();
        if (hasTrustContent(this.trust)) this.trustDirty = true; // 서버에 올리지 못했던 사본: 다시 올립니다.
      } else if (this.trustVersion > 0) this.trustDirty = true; // 서버에서 사라졌습니다. 이 앱이 가진 기억을 다시 올립니다.
      this.trustVersion = 0;
      return true;
    }
    if (this.trust && there.version === this.trustVersion) return true;
    let read;
    try {
      read = normalTrust(e2ee.openTrust(this.me.privateKey, this.me.userId, there.version, there.blob));
    } catch {
      if (this.trust) {
        // 이번 실행에서 이미 읽어 둔 기억이 있으면 그것을 믿고, 풀리지 않는 서버의 값은 덮어씁니다.
        this.trustVersion = there.version;
        this.trustDirty = true;
        this.emit('problem', new e2ee.E2eeError('trust_broken', '방 서버에 맡겨 둔 열쇠 기억이 풀리지 않아, 이 앱이 가진 기억으로 다시 올려요.'));
        return true;
      }
      return stop('unreadable', !!this.localData?.trust && this.localData.publicKey === this.me.publicKey);
    }
    // 이 Mac 의 사본(처음 읽을 때)이나 이번 실행의 기억과 합칩니다. 서버의 것에 없는 내용이 있으면(아직 올리지 못한 것) 다시 올립니다.
    const base = this.trust || (this.localData?.trust && this.localData.publicKey === this.me.publicKey ? normalTrust(this.localData.trust) : null);
    if (base) {
      const merged = mergeTrust(read, base);
      this.trustDirty = this.trustDirty || canonical(merged) !== canonical(read);
      this.trust = merged;
    } else this.trust = read;
    this.trustVersion = there.version;
    // 내 열쇠로 풀린 값(순서 번호가 함께 묶여 있음)이므로 서버에 이 번호가 있었던 것이 확인됩니다. 낮은 번호를 읽어도 확인한 번호는 내리지 않습니다.
    this.trustConfirmed = Math.max(this.trustConfirmed, there.version);
    return true;
  }

  // 열쇠 기억을 이 Mac 에도 씁니다(바뀌었을 때만). 이 Mac 이 서버에 올라가 있다고 확인한 순서 번호(version), 아직 서버에 올리지 못한 변경이
  // 있는지(pending), 그때의 내 공개 열쇠를 함께 적습니다. 올리기가 실패했거나 올리기 전에 로그아웃해도 version 은 확인한 번호 그대로 남습니다.
  #saveLocal() {
    if (!this.local || !this.trust || this.trustBroken || !this.me) return;
    const data = { version: this.trustConfirmed, pending: this.trustDirty, publicKey: this.me.publicKey, trust: this.trust };
    const text = canonical(data);
    if (text === this.localSaved) return;
    try {
      if (this.local.save(data) !== false) {
        this.localSaved = text;
        this.localData = JSON.parse(text);
      }
    } catch { /* 이 Mac 에 쓰지 못해도 서버의 기억으로 이어 갑니다 */ }
  }

  async #saveTrust(generation) {
    if (!this.trustDirty || this.trustBroken || generation !== this.generation) return;
    const base = this.trustVersion;
    this.trustDirty = false;
    try {
      const blob = e2ee.sealTrust(this.me.privateKey, this.me.userId, base + 1, this.trust);
      const out = await this.api('POST', '/api/keys/trust', { base, blob });
      if (generation === this.generation) {
        // 올린 것이 서버에 그 번호로 들어갔습니다. 확인한 번호는 올리기만 합니다(resetTrust 만 내림). 세션 중 서버가 지워 낮은 번호로
        // 다시 올렸어도 이 Mac 이 확인한 번호는 그대로 두어, 다음 로그인에서 그보다 낮은 번호를 보이면 rollback 으로 멈춥니다.
        this.trustConfirmed = Math.max(this.trustConfirmed, out.version);
        if (this.trustVersion === base) this.trustVersion = out.version;
      }
    } catch (e) {
      if (generation !== this.generation) return;
      this.trustDirty = true;
      if (e?.code === 'trust_conflict') this.again = true; // 다른 Mac 이 먼저 고쳤습니다. 다시 읽어 합친 뒤 올립니다.
      else this.emit('problem', e);
    }
  }

  // 받은 줄을 "쓸 수 없어요"라고 서버에 알릴지(같은 줄은 몇 번까지만).
  #reportBroken(tk, row) {
    const id = `${tk}:${row.version}:${crypto.createHash('sha256').update(String(row.wrapped)).digest('hex').slice(0, 16)}`;
    const n = (this.brokenSeen.get(id) || 0) + 1;
    this.brokenSeen.set(id, n);
    return n <= MAX_BROKEN_REPORTS;
  }

  // 건넨 사람을 확인합니다: 'ok' · 'changed'(그 사람의 열쇠가 바뀌어 사람의 확인을 기다림) · 'bad'
  async #signer(by, text, sig, members, target, version) {
    const tk = tkey(target.kind, target.targetId);
    if (by === this.me.userId) return this.#signedBy(by, text, sig, tk, version) ? 'ok' : 'bad';
    if (!Number.isSafeInteger(by) || !members.has(by)) return 'bad'; // 그 공간·방의 구성원이 아닌 사람이 건넨 열쇠는 받지 않습니다.
    const listed = (id) => { const b = this.people?.[id]; return b && typeof b === 'object' ? { publicKey: b.publicKey, signPublicKey: b.signPublicKey, name: typeof b.name === 'string' ? b.name : '' } : null; };
    if (!this.trust.users[by]) {
      const bundle = listed(by) || (await this.#bundleOf(by));
      if (!bundle || this.#pin(by, bundle) === 'bad') return 'bad';
    }
    if (this.#signedBy(by, text, sig, tk, version)) return 'ok';
    // 내가 믿는 열쇠로는 확인되지 않습니다. 그 사람의 열쇠가 바뀐 것인지 봅니다(바뀌었으면 사람에게 묻고, 승인 전에는 받지 않음).
    const bundle = this.changed.get(by) || listed(by) || (await this.#bundleOf(by));
    if (bundle && this.#pin(by, bundle) === 'changed' && e2ee.verify(bundle.signPublicKey, text, sig)) {
      this.#ask({ type: 'trust', reason: 'changed', userId: by, name: bundle.name || '', bundle: { publicKey: bundle.publicKey, signPublicKey: bundle.signPublicKey }, ...target });
      return 'changed';
    }
    return 'bad';
  }

  // 앞뒤 번호의 열쇠와 이어지는지: 'ok'(이어짐을 확인) · 'bad'(이어지지 않음) · 'unknown'(견줄 열쇠가 아직 없음)
  #chain(kind, targetId, row, key, have, links) {
    let checked = false;
    if (row.prev > 0 && have.has(row.prev)) {
      if (!e2ee.checkChainProof(row.proof, have.get(row.prev), { kind, targetId, version: row.version, prev: row.prev }, key)) return 'bad';
      checked = true;
    }
    for (const [version, link] of links) {
      if (link.prev !== row.version || !have.has(version)) continue;
      if (!e2ee.checkChainProof(link.proof, key, { kind, targetId, version, prev: row.version }, have.get(version))) return 'bad';
      checked = true;
    }
    return checked ? 'ok' : 'unknown';
  }

  /**
   * 한 공간·방의 잠긴 열쇠 줄들을 풀고, 확인된 것만 받아들입니다.
   *   rows   [{ version, wrapped, by, sig, prev, proof, own, open(): Buffer, text, members, credit }]
   *          own: 내 몫으로 잠긴 줄(쓸 수 없으면 서버에 알려 다시 받음) / credit: 건넨 사람이 열쇠를 가졌다고 적어 둘 곳("s:번호"·"r:번호")
   * 받아들이는 조건
   *   ① 전에 받아들였다고 기억해 둔 번호면 그때와 같은 열쇠여야 합니다(다르면 버림).
   *   ② 아니면 건넨 사람의 서명이 확인돼야 하고(#signer), 앞뒤 번호의 열쇠와 이어져야 합니다(#chain).
   *      이 공간·방의 열쇠를 처음 받는 경우에만, 가장 낮은 번호 한 줄을 견줄 열쇠 없이 건넨 사람을 믿고 받습니다(나머지는 그 줄과 이어져야 함).
   * @returns {{ broken: number[], pending: boolean }} broken: 쓸 수 없어 다시 받아야 하는 내 줄의 번호
   */
  async #admit(kind, targetId, rows, have) {
    const tk = tkey(kind, targetId);
    const links = this.links.get(tk) || new Map();
    this.links.set(tk, links);
    const acc = (this.trust.acc[tk] = this.trust.acc[tk] || {});
    // 이 Mac 이 이 공간·방의 열쇠를 한 번도 받아들인 적이 없을 때만(가진 열쇠도, 받아들였다는 기억도 없음) 견줄 열쇠 없이 받습니다.
    // 그때도 가장 낮은 번호 한 줄만이고, 나머지는 그 줄과 이어져야 합니다.
    let first = have.size === 0 && Object.keys(acc).length === 0;
    const out = { broken: [], pending: false };
    const refuse = (row) => { if (row.own && this.#reportBroken(tk, row)) out.broken.push(row.version); };
    const take = (row, key, credited) => {
      have.set(row.version, key);
      links.set(row.version, { prev: row.prev, proof: row.proof });
      if (acc[row.version] !== e2ee.keyFingerprint(key)) {
        acc[row.version] = e2ee.keyFingerprint(key);
        this.trustDirty = true;
      }
      if (credited) this.#noteHolder(row.credit, row.by, row.version);
    };
    const ready = [];
    for (const row of [...rows].sort((a, b) => a.version - b.version)) {
      if (have.has(row.version)) continue;
      let key;
      try { key = row.open(); } catch { refuse(row); continue; }
      if (!key) continue;
      if (acc[row.version]) {
        // 전에 받아들인 번호: 같은 열쇠일 때만 다시 받습니다. 다른 열쇠가 오면 덮지 않고 버립니다.
        if (acc[row.version] === e2ee.keyFingerprint(key)) take(row, key, false);
        else {
          refuse(row);
          this.emit('problem', new e2ee.E2eeError('key_mismatch', '전에 받은 것과 다른 열쇠가 같은 번호로 왔어요. 쓰지 않았어요.'));
        }
        continue;
      }
      const who = await this.#signer(row.by, row.text, row.sig, row.members, { kind, targetId }, row.version);
      if (who === 'changed') { out.pending = true; continue; }
      if (who !== 'ok') { refuse(row); continue; }
      ready.push({ row, key });
    }
    for (let progress = true; progress && ready.length;) {
      progress = false;
      for (const item of [...ready]) {
        const verdict = this.#chain(kind, targetId, item.row, item.key, have, links);
        if (verdict === 'unknown' && !first) continue;
        first = false;
        ready.splice(ready.indexOf(item), 1);
        progress = true;
        if (verdict === 'bad') {
          refuse(item.row);
          this.emit('problem', new e2ee.E2eeError('key_unlinked', '앞 번호의 열쇠와 이어지지 않는 열쇠가 왔어요. 쓰지 않았어요.'));
        } else take(item.row, item.key, true);
      }
    }
    if (ready.length) out.pending = true; // 견줄 앞 번호의 열쇠를 받으면 다시 봅니다.
    return out;
  }

  async #syncOnce(generation) {
    const data = await this.api('GET', '/api/keys');
    if (generation !== this.generation || !this.me) return;
    if (this.local && this.localData === undefined) {
      // 이 Mac 에 둔 열쇠 기억의 사본을 읽습니다(이번 실행에서 한 번).
      const kept = await Promise.resolve().then(() => this.local.load()).catch(() => null);
      if (generation !== this.generation || !this.me) return;
      this.localData = kept || null;
    }
    if (!this.#loadTrust(data.trust)) return; // 열쇠 기억이 풀리지 않습니다. 사람이 정할 때까지 아무것도 받지도 건네지도 않습니다.
    const { privateKey, userId: me } = this.me;
    const list = (value, max = MAX_TARGETS) => (Array.isArray(value) ? value.slice(0, max) : []);
    const rowsOf = (value) => list(value, MAX_ROWS).filter((k) => k && isVersion(k.version) && typeof k.wrapped === 'string' && Number.isSafeInteger(k.prev ?? 0) && (k.prev ?? 0) >= 0 && (k.prev ?? 0) < k.version)
      .map((k) => ({ version: k.version, wrapped: k.wrapped, by: k.by, sig: k.sig, prev: k.prev ?? 0, proof: typeof k.proof === 'string' ? k.proof : '', spaceKeyVersion: k.spaceKeyVersion }));
    const version = (v) => (Number.isSafeInteger(v) && v >= 0 && v <= MAX_VERSION ? v : 0);
    const idSet = (value) => new Set(list(value, MAX_MEMBERS).filter((id) => Number.isSafeInteger(id) && id > 0));
    const stillMine = () => generation === this.generation && !!this.me;
    const people = plain(data.people);
    this.people = people; // 서버가 이번에 알려 준 구성원들의 열쇠 묶음(건넨 사람의 열쇠를 처음 볼 때 씀. 중지된 계정의 것도 들어 있음)

    // 1) 공간 열쇠: 내 개인 열쇠로 풀고, 건넨 사람과 앞 번호와의 이음을 확인합니다. 쓸 수 없는 줄은 서버에 알려 다시 받습니다.
    const spaces = new Map();
    const requests = []; // 받지 못한 열쇠가 있는 곳: { kind, targetId, broken }
    for (const s of list(data.spaces)) {
      if (!Number.isSafeInteger(s?.spaceId) || s.spaceId <= 0) continue;
      const members = idSet(s.members);
      spaces.set(s.spaceId, { version: version(s.version), stale: !!s.stale, isDefault: !!s.isDefault, members });
      const have = this.spaceKeys.get(s.spaceId) || new Map();
      this.spaceKeys.set(s.spaceId, have);
      const rows = rowsOf(s.keys).map((k) => ({
        ...k, own: true, members, credit: tkey('space', s.spaceId),
        open: () => e2ee.openKey(k.wrapped, privateKey, e2ee.keyContext.space(s.spaceId, k.version)),
        text: e2ee.grantMessage.user({ kind: 'space', targetId: s.spaceId, version: k.version, userId: me, publicKey: this.me.publicKey, by: Number.isSafeInteger(k.by) && k.by > 0 ? k.by : me, prev: k.prev, proof: k.proof, wrapped: k.wrapped }),
      }));
      const { broken } = await this.#admit('space', s.spaceId, rows, have);
      if (!stillMine()) return;
      if (have.size) this.#pinAll(members, people);
      if (lacks(have, spaces.get(s.spaceId).version) || broken.length) requests.push({ kind: 'space', targetId: s.spaceId, broken, present: new Set(rows.map((k) => k.version)) });
    }
    // 2) 방 열쇠: 내 것은 개인 열쇠로, 공간 열쇠로 잠긴 것(공개 방)은 그 번호의 공간 열쇠로 풉니다.
    const rooms = new Map();
    for (const r of list(data.rooms)) {
      if (!Number.isSafeInteger(r?.roomId) || r.roomId <= 0) continue;
      const spaceMembers = spaces.get(r.spaceId)?.members || new Set();
      const members = r.visibility === 'public' ? spaceMembers : idSet(r.members);
      rooms.set(r.roomId, { version: version(r.version), stale: !!r.stale, spaceId: r.spaceId, visibility: r.visibility, joined: !!r.joined, members });
      const have = this.roomKeys.get(r.roomId) || new Map();
      this.roomKeys.set(r.roomId, have);
      const by = (k) => (Number.isSafeInteger(k.by) && k.by > 0 ? k.by : me);
      const own = rowsOf(r.keys).map((k) => ({
        ...k, own: true, members: idSet(r.members).size ? idSet(r.members) : members, credit: tkey('room', r.roomId),
        open: () => e2ee.openKey(k.wrapped, privateKey, e2ee.keyContext.room(r.roomId, k.version)),
        text: e2ee.grantMessage.user({ kind: 'room', targetId: r.roomId, version: k.version, userId: me, publicKey: this.me.publicKey, by: by(k), prev: k.prev, proof: k.proof, wrapped: k.wrapped }),
      }));
      // 공간 열쇠로 잠긴 줄: 그 번호의 공간 열쇠가 있어야 풉니다(없으면 공간 열쇠부터 받습니다). 올린 사람은 그 공간의 구성원이어야 합니다.
      const sharedRows = rowsOf(r.shared).filter((k) => isVersion(k.spaceKeyVersion) && Number.isSafeInteger(r.spaceId) && r.spaceId > 0).map((k) => ({
        ...k, own: false, members: spaceMembers, credit: tkey('space', r.spaceId),
        open: () => {
          const spaceKey = this.spaceKeys.get(r.spaceId)?.get(k.spaceKeyVersion);
          return spaceKey ? e2ee.unwrapKey(k.wrapped, spaceKey, e2ee.keyContext.roomBySpace(r.roomId, k.version, r.spaceId, k.spaceKeyVersion)) : null;
        },
        text: e2ee.grantMessage.shared({ roomId: r.roomId, version: k.version, spaceId: r.spaceId, spaceKeyVersion: k.spaceKeyVersion, by: by(k), prev: k.prev, proof: k.proof, wrapped: k.wrapped }),
      }));
      const { broken } = await this.#admit('room', r.roomId, [...own, ...sharedRows], have);
      if (!stillMine()) return;
      if (have.size && r.visibility !== 'public') this.#pinAll(members, people);
      // 내 몫으로 잠긴 것이 빠진 번호만 요청합니다(공간 열쇠로 잠긴 번호는 공간 열쇠를 받으면 풀립니다).
      const shared = new Set(sharedRows.map((k) => k.version));
      if (r.joined && (lacks(have, rooms.get(r.roomId).version, shared) || broken.length)) requests.push({ kind: 'room', targetId: r.roomId, broken, shared, present: new Set(own.map((k) => k.version)) });
    }
    // 더는 볼 수 없는 공간·방의 열쇠는 메모리에서 지웁니다.
    for (const [kind, map, live] of [['space', this.spaceKeys, spaces], ['room', this.roomKeys, rooms]]) {
      for (const [id, keys] of map) if (!live.has(id)) { for (const key of keys.values()) key.fill(0); map.delete(id); this.links.delete(tkey(kind, id)); }
    }
    this.spaces = spaces;
    this.rooms = rooms;
    this.waiting = new Map(list(data.waiting).filter((w) => w && ['space', 'room'].includes(w.kind)).map((w) => [tkey(w.kind, w.targetId), !!w.review]));

    // 3) 내가 할 일. 하나가 실패해도 나머지는 계속합니다(다음에 맞출 때 다시 시도).
    const attempt = async (fn) => {
      if (!stillMine()) return;
      try {
        await fn();
      } catch (e) {
        if (RACE.includes(e?.code)) this.again = true; // 다른 앱이 먼저 했습니다. 다시 읽습니다.
        else this.emit('problem', e);
      }
    };
    // 공간 열쇠가 먼저입니다(공개 방의 방 열쇠를 공간 열쇠로 잠그므로).
    for (const [spaceId, s] of spaces) if (s.version === 0 || s.stale) await attempt(() => this.#newSpaceKey(spaceId));
    for (const [roomId, r] of rooms) if ((r.version === 0 || r.stale) && (r.joined || r.visibility === 'public')) await attempt(() => this.#newRoomKey(roomId));
    for (const r of requests) {
      // 방금 내가 새 열쇠를 만들어 빠진 번호가 없어졌으면 요청하지 않습니다.
      const info = (r.kind === 'space' ? this.spaces : this.rooms).get(r.targetId);
      const have = (r.kind === 'space' ? this.spaceKeys : this.roomKeys).get(r.targetId);
      if (!r.broken.length && !lacks(have, info?.version || 0, r.shared)) continue;
      await attempt(async () => {
        const out = await this.api('POST', '/api/keys/requests', { kind: r.kind, targetId: r.targetId, ...(r.broken.length ? { broken: r.broken } : {}) });
        if (out?.pending) this.waiting.set(tkey(r.kind, r.targetId), !!out.review);
        // 내가 받지 못했는데 서버에 그 번호의 줄이 누구 것으로도 없으면, 그 열쇠는 어디에도 남아 있지 않습니다.
        const missing = new Set(Array.isArray(out?.missing) ? out.missing : []);
        const gone = new Set();
        for (let v = 1; v <= Math.min(info?.version || 0, MAX_VERSION); v += 1) {
          if (!have?.has(v) && !r.shared?.has(v) && !missing.has(v) && !(r.present.has(v) && !r.broken.includes(v))) gone.add(v);
        }
        this.lost.set(tkey(r.kind, r.targetId), gone);
      });
    }
    const wanted = new Set();
    for (const req of list(data.requests, 200)) {
      wanted.add(`${req?.kind}:${req?.targetId}:${req?.userId}`);
      await attempt(() => this.#grant(req));
    }
    // 다른 구성원이 먼저 건네줘 요청이 사라졌으면, 답을 기다리던 확인 요청을 거둡니다.
    for (const [id, ask] of this.asks) {
      if (ask.type !== 'grant' || ask.decision || wanted.has(`${ask.kind}:${ask.targetId}:${ask.userId}`)) continue;
      this.asks.delete(id);
      this.emit('ask-cancelled', id);
    }
    this.#reviewChanged();
    await this.#saveTrust(generation);
    if (generation === this.generation) {
      this.#saveLocal();
      this.emit('changed');
    }
  }

  // 새 열쇠를 누구용으로 잠글지: 서버가 알려 준 구성원 가운데, 열쇠 묶음이 기억과 같고(또는 처음 봄) 아래 가운데 하나인 사람만 고릅니다.
  //   · 나 자신, 내가 이 방을 만들며 넣은 사람(intended)
  //   · 내가 전에 이 공간·방의 열쇠를 건넸거나 받은 것을 확인한 사람
  //   · 그런 사람이 서명해 건넨 열쇠 줄을 가진 사람(서버가 준 줄의 서명을 내가 믿는 열쇠로 확인. 줄에는 받는 사람의 공개 열쇠가 묶여 있음)
  // 고르지 않은 구성원(열쇠가 바뀐 사람, 누가 넣었는지 확인되지 않는 사람)은 열쇠 요청으로 받고, 그때 사람이 확인합니다.
  #recipients(kind, targetId, members, intended = new Set()) {
    const tk = tkey(kind, targetId);
    const me = this.me.userId;
    const usable = (Array.isArray(members) ? members.slice(0, MAX_MEMBERS) : []).filter((m) => Number.isSafeInteger(m?.userId) && (m.userId === me || ['same', 'new'].includes(this.#pin(m.userId, m))));
    const sure = new Set([me]);
    for (const m of usable) if (intended.has(m.userId) || this.#holderUpTo(tk, m.userId) > 0) sure.add(m.userId);
    const vouched = (m) => (Array.isArray(m.rows) ? m.rows.slice(0, 20) : []).some((row) => row && row.by !== m.userId && (sure.has(row.by) || this.#holderUpTo(tk, row.by) > 0) && isVersion(row.version)
      && this.#rowSigned(kind, targetId, m, row));
    for (let grew = true; grew;) {
      grew = false;
      for (const m of usable) if (!sure.has(m.userId) && vouched(m)) { sure.add(m.userId); grew = true; }
    }
    return usable.filter((m) => sure.has(m.userId));
  }

  // 서버가 보여 준 "그 사람이 받은 열쇠 줄"의 서명이, 줄에 적힌 건넨 사람의 것인지(받는 사람의 번호와 공개 열쇠가 묶여 있음)
  #rowSigned(kind, targetId, member, row) {
    try {
      const text = e2ee.grantMessage.user({ kind, targetId, version: row.version, userId: member.userId, publicKey: member.publicKey, by: row.by, prev: row.prev ?? 0, proof: row.proof || '', wrapped: row.wrapped });
      return this.#signedBy(row.by, text, row.sig, tkey(kind, targetId), row.version);
    } catch {
      return false;
    }
  }

  // 열쇠를 바꿔야 하는데 나는 이 공간·방의 열쇠를 하나도 갖고 있지 않고 다른 구성원은 갖고 있으면, 새 열쇠 만들기는 그 구성원의 앱에 맡깁니다.
  // 내가 만들면 앞 번호와 이어지지 않아 다른 구성원의 앱이 받아들이지 않습니다(비밀번호를 재설정한 직후의 내 앱이 여기에 해당).
  // 아무도 열쇠를 갖고 있지 않을 때(혼자만 있던 방)만 내가 새로 만듭니다.
  #leaveToHolders(info, have) {
    if (!(info.version > 0) || have?.size) return false;
    // heldByOthers: 서버에 다른 사람 몫의 열쇠 줄이 있는지(계정이 중지됐거나 방을 나간 사람의 것 포함. 그 사람이 돌아오면 건네줄 수 있음)
    return !!info.heldByOthers || (Array.isArray(info.members) ? info.members : []).some((m) => m?.userId !== this.me.userId && Array.isArray(m.has) && m.has.length > 0);
  }

  // 새 번호의 열쇠와, 내가 가진 가장 큰 앞 번호의 열쇠로 만든 증거(앞 번호의 열쇠를 알던 사람이 만들었다는 것)
  #nextKey(kind, targetId, version, have) {
    if (version <= this.#known(kind, targetId)) throw new e2ee.E2eeError('key_rollback', ROLLBACK);
    const key = e2ee.newKey();
    const prev = Math.max(0, ...[...(have || new Map()).keys()].filter((v) => v < version));
    return { key, prev, proof: prev ? e2ee.chainProof(have.get(prev), { kind, targetId, version, prev }, key) : '' };
  }

  // 한 사람용으로 잠근 열쇠 한 줄(서명 포함). 그 사람의 열쇠로 잠글 수 없으면 null(나머지 사람은 계속 잠급니다).
  #sealRow(kind, targetId, version, key, link, to) {
    try {
      const wrapped = e2ee.sealKey(key, to.publicKey, (kind === 'space' ? e2ee.keyContext.space : e2ee.keyContext.room)(targetId, version));
      const sig = e2ee.sign(this.me.signKey, e2ee.grantMessage.user({ kind, targetId, version, userId: to.userId, publicKey: to.publicKey, by: this.me.userId, prev: link.prev, proof: link.proof, wrapped }));
      return { wrapped, sig, prev: link.prev, proof: link.proof };
    } catch (e) {
      this.emit('problem', e);
      return null;
    }
  }

  #afterMade(kind, targetId, version, key, link, recipients) {
    const tk = tkey(kind, targetId);
    this.#keep(kind === 'space' ? this.spaceKeys : this.roomKeys, targetId, version, key);
    if (!this.links.has(tk)) this.links.set(tk, new Map());
    this.links.get(tk).set(version, link);
    (this.trust.acc[tk] = this.trust.acc[tk] || {})[version] = e2ee.keyFingerprint(key);
    this.trustDirty = true;
    for (const m of recipients) this.#noteHolder(tk, m.userId, version);
  }

  // 새 공간 열쇠(처음 만들기, 또는 구성원이 빠진 뒤 바꾸기): 확인된 구성원마다 그 사람의 공개 열쇠로 잠가 서명해 올립니다.
  async #newSpaceKey(spaceId) {
    const generation = this.generation;
    const info = await this.api('GET', `/api/spaces/${spaceId}/keys/members?evidence=1`);
    if (generation !== this.generation) return;
    if (info.version > 0 && !info.stale) { this.again = true; return; }
    if (this.#leaveToHolders(info, this.spaceKeys.get(spaceId))) return;
    const version = info.version + 1;
    const { key, prev, proof } = this.#nextKey('space', spaceId, version, this.spaceKeys.get(spaceId));
    const sealed = this.#recipients('space', spaceId, info.members).map((m) => ({ m, row: this.#sealRow('space', spaceId, version, key, { prev, proof }, m) })).filter((x) => x.row);
    await this.api('POST', `/api/spaces/${spaceId}/keys`, { version, keys: sealed.map(({ m, row }) => ({ userId: m.userId, ...row })) });
    if (generation !== this.generation) return;
    this.#afterMade('space', spaceId, version, key, { prev, proof }, sealed.map((x) => x.m));
    this.spaces.set(spaceId, { ...(this.spaces.get(spaceId) || {}), version, stale: false });
    // 이 공간의 공개 방은 방 열쇠를 새 공간 열쇠로 다시 잠가야 합니다(서버가 이미 표시해 둠). 한 번 더 맞춥니다.
    this.again = true;
  }

  // 새 방 열쇠. 비공개 방·1:1 대화는 확인된 참여자마다 잠그고, 공개 방은 지금 공간 열쇠로 하나만 잠급니다.
  async #newRoomKey(roomId) {
    const generation = this.generation;
    const info = await this.api('GET', `/api/rooms/${roomId}/keys/members?evidence=1`);
    if (generation !== this.generation) return;
    if (info.version > 0 && !info.stale) { this.again = true; return; }
    const version = info.version + 1;
    const have = this.roomKeys.get(roomId);
    if (info.visibility !== 'public' && this.#leaveToHolders(info, have)) return;
    let body;
    let made;
    let recipients = [];
    if (info.visibility === 'public') {
      const spaceKey = this.spaceKeys.get(info.spaceId)?.get(info.spaceKeyVersion);
      if (!spaceKey || info.spaceStale) return; // 공간 열쇠를 아직 못 받았거나 바꾸는 중입니다. 받은 뒤에 합니다.
      made = this.#nextKey('room', roomId, version, have);
      const share = (v, k, link) => {
        const wrapped = e2ee.wrapKey(k, spaceKey, e2ee.keyContext.roomBySpace(roomId, v, info.spaceId, info.spaceKeyVersion));
        const sig = e2ee.sign(this.me.signKey, e2ee.grantMessage.shared({ roomId, version: v, spaceId: info.spaceId, spaceKeyVersion: info.spaceKeyVersion, by: this.me.userId, prev: link.prev, proof: link.proof, wrapped }));
        return { spaceKeyVersion: info.spaceKeyVersion, wrapped, sig, prev: link.prev, proof: link.proof };
      };
      // 비공개이던 때의 지난 열쇠도 공간 열쇠로 잠가 올려, 공간 구성원이 지난 대화를 읽을 수 있게 합니다.
      const links = this.links.get(tkey('room', roomId)) || new Map();
      const history = [...(have || [])].filter(([v]) => v < version).map(([v, k]) => ({ version: v, ...share(v, k, links.get(v) || { prev: 0, proof: '' }) }));
      body = { version, shared: share(version, made.key, made), ...(history.length ? { history } : {}) };
    } else {
      made = this.#nextKey('room', roomId, version, have);
      const sealed = this.#recipients('room', roomId, info.members, this.intents.get(tkey('room', roomId))).map((m) => ({ m, row: this.#sealRow('room', roomId, version, made.key, made, m) })).filter((x) => x.row);
      recipients = sealed.map((x) => x.m);
      body = { version, keys: sealed.map(({ m, row }) => ({ userId: m.userId, ...row })) };
    }
    await this.api('POST', `/api/rooms/${roomId}/keys`, body);
    if (generation !== this.generation) return;
    this.#afterMade('room', roomId, version, made.key, { prev: made.prev, proof: made.proof }, recipients);
    this.intents.delete(tkey('room', roomId));
    this.rooms.set(roomId, { ...(this.rooms.get(roomId) || {}), version, stale: false });
  }

  // 요청한 사람이 이미 받은 열쇠 줄 가운데, 내가 열쇠를 가진 사람으로 확인한 구성원(또는 나)이 서명한 것의 가장 큰 번호(없으면 0)
  #vouchedUpTo(req, bundle) {
    const tk = tkey(req.kind, req.targetId);
    let top = 0;
    for (const row of Array.isArray(req.evidence) ? req.evidence.slice(0, 20) : []) {
      if (!row || !isVersion(row.version) || row.by === req.userId || row.version <= top) continue;
      if (row.by !== this.me.userId && !this.#holderUpTo(tk, row.by)) continue;
      if (this.#rowSigned(req.kind, req.targetId, { userId: req.userId, publicKey: bundle.publicKey }, row)) top = row.version;
    }
    return top;
  }

  // 열쇠 건네주기: 요청한 구성원이 받지 못한 번호 가운데 내가 가진 것을 그 사람의 공개 열쇠로 잠가 서명해 올립니다.
  // 누가 구성원인지는 서버가 알려 주지만, 그대로 믿고 건네지 않습니다.
  //   · 바로 건네는 경우: 열쇠 묶음이 기억과 같고, 내가 그 사람을 열쇠를 가진 사람으로 확인한 번호까지(자기 줄을 잃어 다시 달라는 것).
  //   · 그 밖(열쇠가 바뀜, 처음 보는 사람, 내가 확인한 적 없는 새 번호): 화면에 물어 사람이 승인한 뒤에 건넵니다.
  async #grant(req) {
    if (!req || !['space', 'room'].includes(req.kind) || !Number.isSafeInteger(req.targetId) || !Number.isSafeInteger(req.userId) || req.userId === this.me.userId) return;
    const bundle = { publicKey: req.publicKey, signPublicKey: req.signPublicKey, name: typeof req.name === 'string' ? req.name : '' };
    const pin = this.#pin(req.userId, bundle);
    if (pin === 'bad') return;
    const tk = tkey(req.kind, req.targetId);
    const have = (req.kind === 'space' ? this.spaceKeys : this.roomKeys).get(req.targetId) || new Map();
    const missing = (Array.isArray(req.missing) ? req.missing.slice(0, MAX_ROWS) : []).filter((v) => have.has(v));
    if (!missing.length) return;
    // 사람이 이 사람(이 열쇠)에게 이 공간·방의 열쇠를 건네지 않기로 했으면, 자동으로도 건네지 않습니다.
    if (this.trust.denied[`grant:${req.kind}:${req.targetId}:${req.userId}:${bundleId(bundle)}`]) return;
    const auto = this.autoGrantNew && pin === 'new';
    const ask = pin === 'same' || auto
      ? null
      : this.#ask({ type: 'grant', reason: pin === 'changed' ? 'changed' : 'new', kind: req.kind, targetId: req.targetId, targetName: String(req.targetName || ''), userId: req.userId, name: bundle.name, email: String(req.email || ''), bundle });
    let allowed = [];
    if (auto) allowed = missing;
    else if (pin === 'same') {
      const upTo = Math.max(this.#holderUpTo(tk, req.userId), this.#vouchedUpTo(req, bundle));
      allowed = missing.filter((v) => v <= upTo);
      if (allowed.length < missing.length && this.autoGrantNew) allowed = missing; // 열쇠가 그대로인 구성원: 묻지 않고 건넵니다.
      else if (allowed.length < missing.length) {
        const more = this.#ask({ type: 'grant', reason: 'new', kind: req.kind, targetId: req.targetId, targetName: String(req.targetName || ''), userId: req.userId, name: bundle.name, email: String(req.email || ''), bundle });
        if (more?.decision === 'grant') { allowed = missing; this.asks.delete(more.id); }
        else if (more && !more.decision && !req.review) await this.api('POST', '/api/keys/requests/review', { kind: req.kind, targetId: req.targetId, userId: req.userId }).catch(() => {});
      }
    } else if (ask?.decision === 'grant') {
      this.#approveKey(req.userId, bundle); // 사람이 승인했습니다. 이 사람의 새 열쇠를 기억합니다.
      allowed = missing;
      this.asks.delete(ask.id);
    } else if (ask && !ask.decision && !req.review) {
      await this.api('POST', '/api/keys/requests/review', { kind: req.kind, targetId: req.targetId, userId: req.userId }).catch(() => {});
    }
    if (!allowed.length) return;
    const keys = this.#sealFor(req.kind, req.targetId, { userId: req.userId, publicKey: bundle.publicKey }, allowed);
    if (!keys.length) return;
    await this.api('POST', '/api/keys/grants', { kind: req.kind, targetId: req.targetId, userId: req.userId, keys });
    this.#noteHolder(tk, req.userId, Math.max(...keys.map((k) => k.version)));
  }

  // 내가 가진 열쇠(versions 를 주면 그 번호만)를 한 사람의 공개 열쇠로 잠가 서명합니다.
  #sealFor(kind, targetId, to, versions = null) {
    const have = (kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId) || new Map();
    const links = this.links.get(tkey(kind, targetId)) || new Map();
    return [...have].filter(([v]) => !versions || versions.includes(v)).sort((a, b) => a[0] - b[0])
      .map(([v, key]) => { const row = this.#sealRow(kind, targetId, v, key, links.get(v) || { prev: 0, proof: '' }, to); return row && { version: v, ...row }; }).filter(Boolean);
  }

  #keep(map, id, version, key) {
    if (!map.has(id)) map.set(id, new Map());
    map.get(id).set(version, key);
  }

  // ---------- 화면이 보내는 요청에 열쇠를 실어 보내기

  /**
   * 화면이 방 서버로 보내는 요청 가운데 새 구성원이 생기는 것에, 그 사람용으로 잠근 열쇠를 실어 줍니다.
   *   방에 초대 → 방 열쇠(지난 번호까지. 지난 대화도 보이게), 공간에 넣기 → 공간 열쇠, 가입 승인 → 전체 공간 열쇠
   * 사람이 직접 넣는 행위라 따로 묻지 않습니다. 처음 보는 사람이면 그 열쇠를 기억하고, 기억과 다른 열쇠면 싣지 않습니다
   * (그 사람의 앱이 열쇠를 요청하면 화면에 물어 확인한 뒤 건넵니다).
   * 열쇠를 싣지 못해도(내가 아직 못 받았거나 연결 문제) 요청은 그대로 보냅니다. 새 구성원의 앱이 열쇠를 요청해 받습니다.
   */
  async beforeApi(method, path, body) {
    if (!this.me || !this.trust || this.trustBroken || method !== 'POST' || !body || typeof body !== 'object') return body;
    try {
      let m;
      if ((m = /^\/api\/rooms\/(\d+)\/members$/.exec(path))) {
        const roomId = Number(m[1]);
        if (this.rooms.get(roomId)?.visibility === 'public') return body; // 공개 방은 공간 열쇠로 풉니다.
        const keys = await this.#keysFor('room', roomId, Number(body.userId));
        return keys.length ? { ...body, keys } : body;
      }
      if ((m = /^\/api\/spaces\/(\d+)\/members$/.exec(path))) {
        const keys = await this.#keysFor('space', Number(m[1]), Number(body.userId));
        return keys.length ? { ...body, keys } : body;
      }
      if ((m = /^\/api\/admin\/users\/(\d+)$/.exec(path)) && body.status === 'active') {
        const home = [...this.spaces].find(([, s]) => s.isDefault)?.[0];
        const spaceKeys = home ? await this.#keysFor('space', home, Number(m[1])) : [];
        return spaceKeys.length ? { ...body, spaceKeys } : body;
      }
    } catch (e) {
      this.emit('problem', e);
    }
    return body;
  }

  async #keysFor(kind, targetId, userId) {
    if (!(kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId)?.size || !Number.isSafeInteger(userId) || userId === this.me.userId) return [];
    const generation = this.generation;
    const bundle = await this.#bundleOf(userId);
    if (generation !== this.generation || !bundle) return [];
    if (!['same', 'new'].includes(this.#pin(userId, bundle))) return []; // 기억과 다른 열쇠: 싣지 않습니다(요청이 오면 사람이 확인).
    const keys = this.#sealFor(kind, targetId, { userId, publicKey: bundle.publicKey });
    if (keys.length) {
      this.#noteHolder(tkey(kind, targetId), userId, Math.max(...keys.map((k) => k.version)));
      this.#saveTrust(generation).catch(() => {});
    }
    return keys;
  }

  /**
   * 화면이 보낸 요청이 끝난 뒤: 방·1:1 대화·공간을 새로 만들었으면 바로 열쇠를 만들어 올립니다.
   * 방을 만들며 내가 넣은 사람(초대한 사람, 1:1 대화의 상대)은 적어 두었다가 그 사람용으로도 잠급니다.
   */
  async afterApi(method, path, body = null, out = null) {
    if (!this.me || method !== 'POST' || !['/api/rooms', '/api/dm', '/api/spaces'].includes(path)) return;
    const roomId = out?.room?.id;
    if (path !== '/api/spaces' && Number.isSafeInteger(roomId)) {
      const ids = path === '/api/dm' ? [Number(body?.userId)] : (Array.isArray(body?.invite) ? body.invite.slice(0, 50).map((i) => Number(i?.userId)) : []);
      this.intents.set(tkey('room', roomId), new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0)));
    }
    await this.sync().catch((e) => this.emit('problem', e)); // 실패하면 다음에 맞출 때 다시 만듭니다.
  }
}

// 1 번부터 지금 번호까지 가운데 받지 못한 열쇠가 있는지. shared 는 공간 열쇠로 잠겨 있는 번호(공간 열쇠를 받으면 풀리므로 따로 요청하지 않음)입니다.
function lacks(have, version, shared = null) {
  for (let v = 1; v <= Math.min(version, MAX_VERSION); v += 1) if (!have?.has(v) && !shared?.has(v)) return true;
  return false;
}

/** 열쇠 기억 확인 창의 답을 쓸지: 물었을 때의 계정(사용자·서버)과 지금 계정이 같을 때만 씁니다(그 사이 다른 계정으로 로그인했으면 버림). */
export function trustAnswerApplies(asked, now) {
  return !!asked?.userId && !!now?.userId && asked.userId === now.userId && asked.serverUrl === now.serverUrl;
}
