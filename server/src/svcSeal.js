// 서비스 봇 대기열 봉함과 받기 비밀값 잠금(서비스 봇 설계안 2.1·2.3절). node:crypto 만 써요.
//   sealInbox      웹훅 본문·예약 지시를 받자마자 주인의 공개 열쇠로 봉해요(서버는 풀 수 없음). 주인 Mac 은 app/core/serviceBotInbox.mjs openInbox 로 풀어요.
//                  모양·맥락 글·원시 함수(sealKey·encryptText)가 방 핵심과 같아요(app/test/serviceBotInbox.test.mjs 가 이 파일로 봉한 값을 방 핵심으로 풀어 봐요).
//   svcSecretKey   받기 주소의 서명 비밀값을 잠그는 서버 보관 열쇠. DB 와 따로 둔 파일(<DB>.svc-secret.key, 권한 600)이라 DB 사본만으로는 비밀값을 알 수 없어요.
//                  메모리 DB(시험)는 띄울 때마다 새 열쇠예요. 잠긴 값이 있는 DB는 같은 시점의 열쇠를 복원해야 열 수 있어요.
//   lockSecret / openSecret  서명 비밀값을 그 열쇠로 AES-256-GCM 잠금(받기 주소 번호를 AAD 로 묶어 다른 주소의 줄과 바꿔 끼우지 못하게)
//                  외부 연결(svcConnect.js)도 같은 열쇠·같은 모양이고 AAD 는 svcconn:<연결>·svcbotconn:<봇>:<공급자>예요(svcSecretRows).
//   openSvcSecretKey / rotateSvcSecretKey  열쇠 바꾸기(설계안 6.4·9.2 "서버 보관 열쇠 바꾸기·다시 잠그는 이전", PR 8)
//                  DB meta 의 svc_secret_fp(열쇠 지문)로 DB 와 열쇠 파일이 짝인지 알아요. 바꾸기는 새 열쇠를 <열쇠>.next 에 먼저 쓰고,
//                  한 트랜잭션에서 잠긴 값을 모두 새 열쇠로 다시 잠그고 지문을 바꾼 뒤, 파일 이름을 바꿔 끝내요.
//                  그 사이에 꺼지면 다음에 켤 때 지문을 보고 끝내거나(.next 가 DB 와 짝) 버려요(옛 열쇠가 DB 와 짝).
import crypto from 'node:crypto';
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const LABEL = 'ohabout/e2ee/v1';
const KEY_BYTES = 32;
const SPKI_X25519 = Buffer.from('302a300506032b656e032100', 'hex');
const b64 = (buf) => Buffer.from(buf).toString('base64url');

// 방 핵심 app/core/serviceBotInbox.mjs 와 같은 글이어야 해요.
export const inboxContext = (userId, botId, inboxId, at) => `svcinbox/v1|user=${userId}|bot=${botId}|inbox=${inboxId}|at=${at}`;
const inboxAad = (userId, botId) => `${LABEL}/content|room=${userId}|kind=svc.inbox|key=${botId}`;

function gcmSeal(key, plain, aad) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  return { nonce, sealed: Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]) };
}

/**
 * JSON 값을 받는 사람(주인)의 공개 열쇠로 봉해요. 모양 "i1.<at>.v1.<일회용 공개 열쇠>.<nonce>.<잠긴 열쇠>.v1.<nonce>.<잠긴 본문>"
 * @param {any} json @param {{ userId: number, publicKey: string }} owner @param {{ botId: number, inboxId: string, at: number }} o
 */
export function sealInbox(json, owner, { botId, inboxId, at }) {
  const recipient = Buffer.from(String(owner.publicKey || ''), 'base64url');
  if (recipient.length !== KEY_BYTES) throw new Error('주인 공개 열쇠가 없어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const key = crypto.randomBytes(KEY_BYTES);
  const plain = Buffer.from(JSON.stringify(json ?? null), 'utf8');
  try {
    const eph = crypto.generateKeyPairSync('x25519');
    const ephPublic = eph.publicKey.export({ format: 'der', type: 'spki' }).subarray(SPKI_X25519.length);
    const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: crypto.createPublicKey({ key: Buffer.concat([SPKI_X25519, recipient]), format: 'der', type: 'spki' }) });
    const wrapKey = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([ephPublic, recipient]), `${LABEL}/seal`, KEY_BYTES));
    const k = gcmSeal(wrapKey, key, `${LABEL}/seal|${inboxContext(owner.userId, botId, inboxId, at)}`);
    const c = gcmSeal(key, plain, inboxAad(owner.userId, botId));
    shared.fill(0);
    wrapKey.fill(0);
    return `i1.${at}.v1.${b64(ephPublic)}.${b64(k.nonce)}.${b64(k.sealed)}.v1.${b64(c.nonce)}.${b64(c.sealed)}`;
  } finally {
    key.fill(0);
    plain.fill(0); // 평문 바이트는 봉한 뒤 메모리에서도 지워요
  }
}

/** 서버 보관 열쇠(32바이트). 없으면 만들어요(함께 시작한 다른 서버가 만든 열쇠를 덮어쓰지 않음). */
export function svcSecretKey(dbPath) {
  if (dbPath === ':memory:') return crypto.randomBytes(KEY_BYTES);
  const path = `${dbPath}.svc-secret.key`;
  const read = () => {
    const key = readFileSync(path);
    if (key.length !== KEY_BYTES) throw new Error(`서비스 봇 비밀값 열쇠(${path})의 길이가 맞지 않아요.`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    return key;
  };
  try { return read(); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const tmp = `${path}.${crypto.randomUUID()}`;
  try {
    writeFileSync(tmp, crypto.randomBytes(KEY_BYTES), { flag: 'wx', mode: 0o600, flush: true });
    try { linkSync(tmp, path); } catch (err) { if (err.code !== 'EEXIST') throw err; }
    syncKeyDirectory(path);
    return read();
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

const secretAad = (hookId) => `ohabout/svc-hook-secret/v1|${hookId}`;
/** 서명 비밀값을 서버 보관 열쇠로 잠가요. 모양 "k1.<nonce>.<잠긴 값>" */
export function lockSecret(key, hookId, secret) {
  const out = gcmSeal(key, Buffer.from(secret, 'utf8'), secretAad(hookId));
  return `k1.${b64(out.nonce)}.${b64(out.sealed)}`;
}
/** 잠긴 서명 비밀값을 풀어요. 풀 수 없으면(열쇠 파일이 바뀜·줄을 바꿔 끼움) null. */
export function openSecret(key, hookId, locked) {
  const p = String(locked || '').split('.');
  if (p.length !== 3 || p[0] !== 'k1') return null;
  try {
    const nonce = Buffer.from(p[1], 'base64url');
    const sealed = Buffer.from(p[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(Buffer.from(secretAad(hookId), 'utf8'));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// ---------- 열쇠 바꾸기

/** 열쇠 지문(DB meta svc_secret_fp): 열쇠를 알 수 없는 한 방향 값 */
export const svcKeyFingerprint = (key) => crypto.createHash('sha256').update('ohabout/svc-secret-fp/v1').update(key).digest('hex').slice(0, 32);
const metaGet = (db, k) => db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null;
const metaSet = (db, k, v) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);

/** 서버와 교체 명령이 같은 DB 의 열쇠를 동시에 쓰지 않게 해요. 프로세스가 종료되면 OS 가 잠금을 풀어요. */
export function lockSvcSecretKey(dbPath) {
  if (dbPath === ':memory:') return null;
  mkdirSync(dirname(dbPath), { recursive: true });
  const lock = new DatabaseSync(`${dbPath}.svc-secret.lock.sqlite`);
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return lock;
  } catch (error) {
    lock.close();
    if (error.code === 'ERR_SQLITE_ERROR' && error.errcode === 5) throw new Error('이 DB를 쓰는 서버를 내리고 열쇠 교체가 끝난 뒤 다시 시작해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    throw error;
  }
}

function syncKeyDirectory(path) {
  const dir = openSync(dirname(path), 'r');
  try { fsyncSync(dir); } finally { closeSync(dir); }
}

/** 서버 보관 열쇠로 잠근 칸이 있는 줄(표마다 AAD 이름). 새 공급자가 잠근 칸을 더하면 여기에도 더해야 열쇠 바꾸기에서 다시 잠겨요. */
export function svcSecretRows(db) {
  const rows = [];
  for (const r of db.prepare("SELECT id, secret_enc FROM svc_bot_hooks WHERE secret_enc != ''").all()) rows.push({ table: 'svc_bot_hooks', where: { id: r.id }, aad: r.id, locked: r.secret_enc });
  for (const r of db.prepare("SELECT id, secret_enc FROM svc_connections WHERE secret_enc != ''").all()) rows.push({ table: 'svc_connections', where: { id: r.id }, aad: `svcconn:${r.id}`, locked: r.secret_enc });
  for (const r of db.prepare("SELECT bot_id, provider, secret_enc FROM svc_bot_connectors WHERE secret_enc != ''").all()) rows.push({ table: 'svc_bot_connectors', where: { bot_id: r.bot_id, provider: r.provider }, aad: `svcbotconn:${r.bot_id}:${r.provider}`, locked: r.secret_enc });
  for (const r of db.prepare("SELECT org, secret_enc FROM svc_google_orgs WHERE secret_enc != ''").all()) rows.push({ table: 'svc_google_orgs', where: { org: r.org }, aad: `svcgoogle:${r.org}`, locked: r.secret_enc });
  return rows;
}

function readOptionalKey(file) {
  try { return readFileSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  return null;
}

/** DB의 지문과 암호문을 확인한 뒤에만 교체 중인 열쇠 파일을 정리하거나 첫 지문을 등록해요. */
export function openSvcSecretKey(db, dbPath) {
  if (dbPath === ':memory:') return { key: crypto.randomBytes(KEY_BYTES), mismatch: false };
  const path = `${dbPath}.svc-secret.key`;
  const next = `${path}.next`;
  const fp = metaGet(db, 'svc_secret_fp');
  const pending = readOptionalKey(next);
  const matches = (value) => value?.length === KEY_BYTES && svcKeyFingerprint(value) === fp;
  const usePending = !!fp && matches(pending);
  let key = usePending ? pending : readOptionalKey(path);
  const rows = svcSecretRows(db);
  // 복원된 빈 DB는 새 열쇠를 쓸 수 있어요. 복구 중인 파일이나 기존 비밀값이 있으면 원본을 보존해요.
  const missingKey = !key && rows.length > 0;
  const wrongFingerprint = fp && !matches(key) && (key || pending || rows.length > 0);
  if (missingKey || wrongFingerprint || (key && key.length !== KEY_BYTES) || (pending && !fp)) {
    throw new Error('서비스 봇 열쇠 바꾸기를 복구할 수 없어요. DB와 같은 시점의 열쇠 파일을 복원한 뒤 다시 시작해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  for (const r of rows) {
    if (openSecret(key, r.aad, r.locked) === null) throw new Error('서비스 봇 비밀값을 현재 열쇠로 열 수 없어요. DB와 열쇠의 짝을 복원한 뒤 다시 시작해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  if (usePending) { renameSync(next, path); syncKeyDirectory(path); }
  else if (pending) { unlinkSync(next); syncKeyDirectory(path); }
  key ??= svcSecretKey(dbPath);
  if (!matches(key)) metaSet(db, 'svc_secret_fp', svcKeyFingerprint(key));
  return { key, mismatch: false };
}

/**
 * 서버 보관 열쇠를 새로 만들고 잠근 값을 모두 다시 잠가요(서버가 꺼진 채, 또는 켜는 길에서 한 번). → { relocked, lost }
 * 받은 전달 기록(svc_hook_seen)은 받기 주소 비밀값의 HMAC 이라
 * 그대로 둬요(지우면 24시간 중복 거르기가 처음부터라 가로챈 요청을 다시 보낼 틈이 생겨요, 보안 검토 11번).
 */
export function rotateSvcSecretKey(db, dbPath, { mark = '' } = {}) {
  if (dbPath === ':memory:') throw new Error('메모리 DB 는 열쇠 파일이 없어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const { key: old } = openSvcSecretKey(db, dbPath);
  const path = `${dbPath}.svc-secret.key`;
  const next = `${path}.next`;
  const fresh = crypto.randomBytes(KEY_BYTES);
  const { synchronous } = db.prepare('PRAGMA synchronous').get();
  let relocked = 0;
  try {
    writeFileSync(next, fresh, { flag: 'wx', mode: 0o600, flush: true });
    syncKeyDirectory(path); // DB가 새 열쇠를 가리키기 전에 복구 파일을 디스크에 남겨요.
    db.exec('PRAGMA synchronous = FULL');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of svcSecretRows(db)) {
        const plain = openSecret(old, r.aad, r.locked);
        if (plain === null) throw new Error('서비스 봇 비밀값을 열 수 없어 열쇠 교체를 중단했어요. DB와 같은 시점의 열쇠를 복원해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
        const cols = Object.keys(r.where);
        db.prepare(`UPDATE ${r.table} SET secret_enc = ? WHERE ${cols.map((c) => `${c} = ?`).join(' AND ')}`).run(lockSecret(fresh, r.aad, plain), ...cols.map((c) => r.where[c]));
        relocked++;
      }
      metaSet(db, 'svc_secret_fp', svcKeyFingerprint(fresh));
      metaSet(db, 'svc_secret_rotated_at', String(Date.now()));
      if (mark) metaSet(db, 'svc_secret_rotate_mark', mark);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    renameSync(next, path);
    syncKeyDirectory(path);
    return { relocked, lost: 0 };
  } finally {
    old.fill(0);
    fresh.fill(0);
    db.exec(`PRAGMA synchronous = ${synchronous}`);
  }
}
