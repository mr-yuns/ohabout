// 비밀번호를 로그인된 기기에서 승인받아 다시 정할 때, 예전 열쇠로 잠근 내 것을 새 열쇠로 옮겨요(docs/e2ee-design.md "비밀번호를 다시 정할 때 옮기기").
// 새 비밀번호는 새 열쇠 쌍을 만들기 때문에, 옮기지 않으면 내 메모·봇 기억·내 방식·혼자 있는 채널의 지난 글을 아무도 열지 못해요.
//
// 하는 일
//   승인하는 기기(sendCarry)   서버에서 "내 열쇠로 잠긴 줄"의 잠긴 열쇠 조각을 받아 예전 개인 열쇠로 풀고, 요청에 적힌 새 공개 열쇠로 다시 잠가요.
//                              본문은 그대로라 판 번호도 바뀌지 않아요. 채널·공간 열쇠는 이 기기가 확인해 가진 것만 옮겨요.
//                              조각마다의 해시와 요청 번호·새 열쇠·만료를 묶어 예전 서명 열쇠로 서명해요.
//   새 기기(takeCarry)         서명과 해시를 확인하고, 채널·공간 열쇠 줄에 새 서명 열쇠로 서명해 맡겨요.
//                              그 서명을 맞춰 볼 "예전 내 서명 값"은 서버가 알려 준 것이라, 이 기기가 전에 직접 적어 둔 값과 같을 때만 봇 설정·지시문에도 주인 서명을 해요.
//                              아니면 서명 없이 두고, 봇이 도는 Mac 이 전에 확인한 내용과 같은지 스스로 봐요(electron/serviceBots/runner.mjs).
//                              "누가 열쇠를 가졌는지"는 채널마다 그 채널의 열쇠로 만든 확인값이 맞는 것만 이어 써요(keys.mjs withCarried).
//   서버                       마칠 때 한 거래에서 모두 바꿔요. 빠졌거나 그사이 바뀐 줄이 있으면 아무것도 바꾸지 않아요(recovery_carry_stale).
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙).
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { E2eeError, decryptText, encryptText, grantMessage, isPublicKey, isSignPublicKey, keyContext, keyFingerprint, newKey, openKey, randomBytes, sealKey, sha256Hex, sign, toBase64url, verify } from './e2ee.mjs';
import { heldText, sameOwner } from './keys.mjs';
import { openOwned, openAtRest, sealAtRest, sealOwned, sealedContext, sealedHead } from './sealed.mjs';
import { inboxContext } from './serviceBotInbox.mjs';
import { koT } from './i18n/index.mjs';

const PART_CHARS = 400_000; // 한 번에 올리는 조각의 크기(서버의 JSON 본문 상한 1MB 안에 넉넉히)
const PART_ROWS = 400;
const LABEL = 'ohabout/key-carry/v1';
const OWNED_RE = /^(svcbot|svctrig):[1-9][0-9]{0,15}$/;
const KEY_ROW_RE = /^(space|room):([1-9][0-9]{0,15}):([1-9][0-9]{0,6})$/;
const PRIVATE_ABOUT = (userId) => ({ roomId: userId, kind: 'key.carry', keyVersion: 1 });
const privateContext = (userId, requestId) => `carry/v1|user=${userId}|request=${requestId}`;
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
// 화면이 멈추지 않게 한 묶음마다 잠깐 쉬어요(줄이 많으면 계산이 몇 초 걸려요).
const breathe = () => new Promise((done) => setTimeout(done, 0));

/** 원래 줄의 지문: 그사이 바뀌지 않았는지 서버가 견줘요(서버 keyCarry.js 와 같은 계산). */
export const carryMark = (text) => sha256Hex(`${LABEL}/row|${text}`).slice(0, 32);
export const carryDigest = (parts) => sha256Hex(`${LABEL}/parts|${parts.join(',')}`);
/** 승인하는 기기가 서명하는 글. 승인 서명(replacementProofText)과 이름표가 달라 서로 바꿔 쓸 수 없어요. */
export const carryText = ({ serverId, userId, requestId, publicKey, signPublicKey, expiresAt, digest }) =>
  `${LABEL}|server:${serverId}|user:${userId}|request:${requestId}|public:${publicKey}|sign:${signPublicKey}|expires:${expiresAt}|parts:${digest}`;

// 잠긴 열쇠 조각 하나를 새 공개 열쇠로 다시 잠가요.
function rewrap(sealedKey, me, publicKey, context) {
  const key = openKey(sealedKey, me.privateKey, context);
  try { return sealKey(key, publicKey, context); } finally { key.fill(0); }
}

// 서버가 준 줄 하나를 옮긴 모양으로. 풀 수 없던 줄은 skip 으로 적어요(예전에도 열리지 않던 값이라 그대로 둬요).
function carryRow(row, vault, me, to) {
  const id = String(row?.id || '');
  const target = KEY_ROW_RE.exec(id);
  if (target) {
    const [, kind, idText, versionText] = target;
    const targetId = Number(idText), version = Number(versionText);
    const out = { id, h: carryMark(row.key) };
    const key = (kind === 'space' ? vault.spaceKeys : vault.roomKeys).get(targetId)?.get(version);
    if (!key) return { ...out, skip: 1 }; // 이 기기가 확인하지 못한 열쇠는 옮기지 않아요(서버가 섞은 것일 수 있음).
    const link = vault.links.get(`${kind === 'space' ? 's' : 'r'}:${targetId}`)?.get(version) || { prev: 0, proof: '' };
    return { ...out, key: sealKey(key, to.publicKey, keyContext[kind](targetId, version)), prev: link.prev || 0, proof: link.proof || '' };
  }
  if (OWNED_RE.test(id)) {
    const out = { id, h: carryMark(row.body) };
    try {
      const rev = sealedHead(row.body)?.rev;
      const { value, signed } = openOwned(row.body, me, { key: id, rev });
      // 예전 서명이 맞았던 값만 새 기기가 새로 서명할 수 있어요(own). 아니면 서명 없이 옮겨, 다시 저장할 때까지 안전 모드로 남아요.
      return { ...out, own: signed ? 1 : 0, body: sealAtRest(value, { userId: me.userId, publicKey: to.publicKey }, { key: id, rev }) };
    } catch { return { ...out, skip: 1 }; }
  }
  const out = { id, h: carryMark(row.key) };
  try {
    const [kind, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
    const context = kind === 'inbox' || kind === 'ask'
      ? inboxContext(me.userId, Number(row.botId), name, Number(row.at)) : sealedContext(kind, me.userId, id, Number(row.rev));
    return { ...out, key: rewrap(row.key, me, to.publicKey, context) };
  } catch { return { ...out, skip: 1 }; }
}

// 채널·공간 하나의 "누가 열쇠를 가졌는지"를 함께 옮기는 그 채널의 열쇠 모두로 묶은 값(keys: [번호, 열쇠] 목록).
// 하나라도 모르면 만들 수 없어요: 서버가 자기가 만든 열쇠를 새 번호로 끼워 넣고 그 번호로 확인값을 만들어, 진짜 옛 번호의 열쇠를 받아 가지 못해요.
export const heldProof = (keys, data, tk, { userId, requestId, publicKey }) => {
  const list = [...keys].sort(([a], [b]) => a - b);
  const secret = sha256(new TextEncoder().encode(list.map(([v, key]) => `${v}:${toBase64url(key)}`).join('|')));
  return toBase64url(hmac(sha256, secret,
    new TextEncoder().encode(`${LABEL}/held|user:${userId}|request:${requestId}|public:${publicKey}|from:${data.publicKey}|sign:${data.signPublicKey}|${list.map(([v]) => `v${v}`).join(',')}|${heldText(data, tk)}`)));
};
const mapOf = (vault, tk) => (tk[0] === 's' ? vault.spaceKeys : vault.roomKeys).get(Number(tk.slice(2)));

// 열쇠 기억과 지문 기록. 새 기기만 풀 수 있게 봉해요. moved: 함께 옮기는 채널·공간 열쇠의 이름("room:12:3")
function sealPrivate(vault, me, request, moved) {
  const data = {
    publicKey: me.publicKey, signPublicKey: me.signPublicKey,
    ...(vault.trust && !vault.trustBroken ? { trust: vault.trust } : {}),
    ...(vault.pins ? { pins: { fp: vault.pins.fp, keys: Object.fromEntries(vault.pinKeys) } } : {}),
  };
  data.held = {};
  for (const tk of Object.keys(data.trust?.holders || {})) {
    const have = [...(mapOf(vault, tk) || [])].filter(([v]) => moved.has(`${tk[0] === 's' ? 'space' : 'room'}:${tk.slice(2)}:${v}`));
    if (have.length) data.held[tk] = heldProof(have, data, tk, { userId: me.userId, requestId: request.requestId, publicKey: request.publicKey });
  }
  const key = newKey();
  try {
    return `c1.${sealKey(key, request.publicKey, privateContext(me.userId, request.requestId))}.${encryptText(key, JSON.stringify(data), PRIVATE_ABOUT(me.userId))}`;
  } finally { key.fill(0); }
}
function openPrivate(text, keys, { userId, requestId }) {
  const p = text.split('.');
  if (p.length !== 8 || p[0] !== 'c1') throw new E2eeError('bad_format', 'carried private part has a bad shape');
  const key = openKey(p.slice(1, 5).join('.'), keys.privateKey, privateContext(userId, requestId));
  try { return plain(JSON.parse(decryptText(key, p.slice(5).join('.'), PRIVATE_ABOUT(userId)))); } finally { key.fill(0); }
}

// 확인값이 맞는 채널·공간: { version: 옮긴 가장 새 번호, fps: 번호 → 열쇠의 지문 }
function checkHeld(data, rows, keys, about) {
  const byTk = new Map();
  for (const r of rows) {
    const m = r.skip ? null : KEY_ROW_RE.exec(r.id);
    if (!m) continue;
    const tk = `${m[1][0]}:${m[2]}`;
    byTk.set(tk, [...(byTk.get(tk) || []), { kind: m[1], targetId: Number(m[2]), version: Number(m[3]), key: r.key }]);
  }
  const out = {};
  for (const [tk, value] of Object.entries(plain(data.held))) {
    let opened = [];
    try {
      opened = (byTk.get(tk) || []).map((r) => [r.version, openKey(r.key, keys.privateKey, keyContext[r.kind](r.targetId, r.version))]);
      if (opened.length && heldProof(opened, data, tk, about) === value) out[tk] = { version: Math.max(...opened.map(([v]) => v)), fps: Object.fromEntries(opened.map(([v, key]) => [v, keyFingerprint(key)])) };
    } catch { /* 풀리지 않는 줄이 있으면 그 채널의 것은 쓰지 않아요 */ }
    for (const [, key] of opened) key.fill(0);
  }
  return out;
}

// 줄들을 크기와 수에 맞춰 나눠요.
function* chunks(rows) {
  let list = [], size = 0;
  for (const row of rows) {
    const n = JSON.stringify(row).length + 1;
    if (list.length && (size + n > PART_CHARS || list.length >= PART_ROWS)) { yield list; list = []; size = 0; }
    list.push(row);
    size += n;
  }
  if (list.length) yield list;
}

// 이 기기가 열쇠를 확인하지 못해 옮길 수 없는 채널의 수(메모 등은 지금도 열리지 않던 값이라 세지 않아요)
function lostRooms(rows, vault) {
  const ids = new Set(rows.filter((r) => r.skip).map((r) => KEY_ROW_RE.exec(r.id)).filter((m) => m?.[1] === 'room').map((m) => Number(m[2])));
  return { rooms: ids.size, alone: [...ids].filter((id) => !((vault.rooms.get(id)?.members?.size || 0) > 1)).length };
}

/**
 * 승인하는 기기: 옮길 것을 만들어 서버에 맡겨요. 승인 자체는 하지 않아요(그 뒤에 keyReplacementProof).
 * @param {Function} api 로그인한 연결의 요청 함수
 * @param {object} o
 * @param {import('./keys.mjs').KeyVault} o.vault 이 기기의 열쇠 보관소(맞추기를 마친 것)
 * @param {object} o.request 서버가 준 요청 { requestId, publicKey, signPublicKey, expiresAt } @param {string} o.serverId
 * @param {() => void} [o.check] 기다린 뒤마다 부르는 확인(그사이 계정이 바뀌었으면 던짐)
 * @param {(lost: { rooms: number, alone: number }) => void|Promise<void>} [o.lost] 옮길 수 없는 채널이 있을 때, 확정하기 전에 불러요(그만두려면 던짐). alone: 그 가운데 나만 있는 채널
 * @returns {Promise<{ rows: number, skipped: number }>}
 */
export async function sendCarry(api, { vault, request, serverId, check = () => {}, tries = 3, lost = async () => {} }) {
  const me = vault.me;
  if (!me?.signKey || !serverId || !isPublicKey(request.publicKey) || !isSignPublicKey(request.signPublicKey)) throw new E2eeError('locked', 'no own keys for carrying');
  const to = { publicKey: request.publicKey, signPublicKey: request.signPublicKey };
  for (let n = 1; ; n += 1) {
    const rows = [];
    for (let after = '', guard = 0; guard < 1000; guard += 1) {
      const page = await api('GET', `/api/me/key-replacement-carry?after=${encodeURIComponent(after)}`);
      check();
      for (const row of Array.isArray(page?.rows) ? page.rows : []) {
        rows.push(carryRow(row, vault, me, to));
        if (rows.length % 40 === 0) { await breathe(); check(); }
      }
      if (!page?.next || page.next === after) break;
      after = page.next;
    }
    const missing = lostRooms(rows, vault);
    if (missing.rooms) { await lost(missing); check(); }
    const doc = toBase64url(randomBytes(16));
    const parts = [];
    const put = async (value) => {
      const text = JSON.stringify(value);
      await api('POST', '/api/me/key-replacement-carry', { requestId: request.requestId, doc, part: parts.length, text });
      check();
      parts.push(sha256Hex(text));
    };
    for (const list of chunks(rows)) await put({ rows: list });
    const secret = sealPrivate(vault, me, request, new Set(rows.filter((r) => !r.skip).map((r) => r.id)));
    for (let i = 0; i < secret.length; i += PART_CHARS) await put({ private: secret.slice(i, i + PART_CHARS) });
    const signature = sign(me.signKey, carryText({ serverId, userId: me.userId, requestId: request.requestId, ...to, expiresAt: request.expiresAt, digest: carryDigest(parts) }));
    try {
      await api('POST', '/api/me/key-replacement-carry/commit', { requestId: request.requestId, doc, parts, signature });
      check();
      return { rows: rows.length, skipped: rows.filter((r) => r.skip).length };
    } catch (e) {
      check();
      if (e?.code !== 'recovery_carry_stale' || n >= tries) throw e; // 만드는 사이 값이 바뀌었어요: 처음부터 다시 만들어요.
    }
  }
}

/**
 * 새 기기: 승인한 기기가 맡긴 것을 확인하고, 새 서명 열쇠로 서명해 서버에 맡겨요. 아직 아무것도 바뀌지 않아요(마칠 때 서버가 한 번에 바꿈).
 * @param {Function} api 로그인 전의 요청 함수
 * @param {object} o
 * @param {object} o.carry 서버가 준 { parts, signature, signPublicKey } @param {object} o.proof 승인 서명(확인을 마친 것) @param {object} o.keys 새 열쇠 { privateKey, signKey, upload }
 * @param {object|null} [o.kept] 이 기기가 전에 이 계정으로 적어 둔 열쇠 기억(trustStore 의 사본). 예전 내 서명 값이 여기 적힌 것과 같을 때만 봇 설정에 주인 서명을 해요
 * @returns {Promise<{ digest: string, parts: number, carried: object }>} carried: 로그인한 뒤 열쇠 보관소에 넘길 열쇠 기억
 */
export async function takeCarry(api, { carry, proof, keys, kept = null }) {
  const bad = (why) => Object.assign(new E2eeError('recovery_carry_bad', koT('core.account.carryBad'), 'core.account.carryBad'), { logDetail: why });
  const parts = Array.isArray(carry?.parts) ? carry.parts : [];
  if (!parts.length || parts.length > 256 || !parts.every((h) => /^[0-9a-f]{64}$/.test(h))) throw bad('carried parts have a bad shape');
  const digest = carryDigest(parts);
  const { userId, requestId, publicKey, signPublicKey } = proof;
  if (!verify(carry.signPublicKey, carryText({ ...proof, digest }), carry.signature)) throw bad('carried parts are not signed by the approving device');
  const rows = [];
  let secret = '';
  for (let part = 0; part < parts.length; part += 1) {
    const { text } = await api('POST', '/api/password/recovery/device-carry', { requestId, digest, part });
    if (typeof text !== 'string' || sha256Hex(text) !== parts[part]) throw bad('a carried part does not match its hash');
    const value = plain(JSON.parse(text));
    if (Array.isArray(value.rows)) rows.push(...value.rows);
    if (typeof value.private === 'string') secret += value.private;
  }
  const carried = openPrivate(secret, keys, { userId, requestId });
  if (carried.signPublicKey !== carry.signPublicKey) throw bad('carried memory belongs to another key');
  // 이 기기가 적어 둔 그때의 내 열쇠와 짝이 다르면 꾸민 것이에요(두 열쇠는 늘 함께 바뀌어요). 둘 다 다르면 다른 기기에서 다시 정한 뒤일 수 있어, 받되 믿지는 않아요(sameOwner).
  if (typeof kept?.signPublicKey === 'string' && kept.publicKey === carried.publicKey && kept.signPublicKey !== carried.signPublicKey) throw bad('the approving device signed with a key this device does not know');
  carried.vouched = checkHeld(carried, rows, keys, { userId, requestId, publicKey });
  // 공간·방마다 옮겨 받은 가장 새 번호. 첫 맞추기에서 서버가 이 번호를 그대로 쓰라고 하는지 봐요(keys.mjs renew)
  carried.tops = {};
  for (const m of rows.map((r) => (r.skip ? null : KEY_ROW_RE.exec(r.id)))) if (m) carried.tops[`${m[1][0]}:${m[2]}`] = Math.max(carried.tops[`${m[1][0]}:${m[2]}`] || 0, Number(m[3]));
  delete carried.held;
  const owner = sameOwner(carried, kept);
  const me = { userId, publicKey, signPublicKey, privateKey: keys.privateKey, signKey: keys.signKey };
  const signed = [];
  for (const [i, row] of rows.entries()) {
    if (i % 40 === 39) await breathe();
    if (row.skip) continue;
    const target = KEY_ROW_RE.exec(row.id);
    if (target) {
      const [, kind, targetId, version] = target;
      signed.push({ id: row.id, sig: sign(me.signKey, grantMessage.user({ kind, targetId: Number(targetId), version: Number(version), userId, publicKey, by: userId, prev: row.prev, proof: row.proof, wrapped: row.key })) });
    } else if (OWNED_RE.test(row.id) && row.own && owner) {
      const rev = sealedHead(row.body)?.rev;
      signed.push({ id: row.id, body: sealOwned(openAtRest(row.body, me, { key: row.id, rev }), me, { key: row.id, rev }) });
    }
  }
  let count = 0;
  for (const items of chunks(signed)) {
    await api('POST', '/api/password/recovery/device-carry-signed', { requestId, digest, part: count, items });
    count += 1;
  }
  return { digest, parts: count, carried };
}
