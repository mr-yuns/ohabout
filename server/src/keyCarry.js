// 비밀번호를 로그인된 기기에서 승인받아 다시 정할 때, 그 사람의 열쇠로 잠근 줄을 새 열쇠로 옮겨요(앱 쪽은 app/core/keyCarry.mjs).
// 서버는 아무것도 풀지 못해요. 승인한 기기가 다시 잠근 "잠긴 열쇠 조각"과 새 기기가 서명한 줄을 잠깐 맡아 두었다가, 비밀번호를 바꾸는 거래 안에서 갈아 끼워요.
//   · 맡아 둔 것은 이 프로세스의 메모리에만 있고, 새 기기 요청과 함께 사라져요(10분 뒤, 새 번호를 받거나 거절한 때). 예전 줄은 마칠 때까지 그대로예요.
//   · 한 사람이 맡길 수 있는 크기는 그 사람이 실제로 가진 줄의 크기만큼이에요. 한 계정이 서버의 자리를 모두 차지하거나 긴 계산을 시키지 못해요.
//   · 반드시 옮길 줄(메모·봇 기억·내 방식·봇 설정·채널과 공간의 열쇠)이 하나라도 빠졌거나 그사이 바뀌었으면 거래 전체를 되돌려요(recovery_carry_stale).
//   · 작업 공간 표시·실행 요약·봇 대기열은 자주 바뀌고 다시 만들어지는 값이라, 어긋난 줄만 두고 나머지를 옮겨요.
import crypto from 'node:crypto';

const LABEL = 'ohabout/key-carry/v1';
const PART_MAX = 900_000; // 조각 하나의 글자 수(JSON 본문 상한 1MB 안)
const PARTS_MAX = 256;
const DRAFTS_MAX = 4; // 요청 하나에 한꺼번에 맡기는 중일 수 있는 것(함께 승인하는 내 기기마다 하나)
const REQUEST_MAX = 48 * 1024 * 1024; // 요청 하나가 맡길 수 있는 글자 수(가진 줄이 아무리 많아도)
const ROW_CHARS = 700; // 옮긴 줄 하나의 넉넉한 글자 수(이름·지문·다시 잠근 열쇠·이음 증거)
const PRIVATE_CHARS = 8 * 1024 * 1024; // 열쇠 기억과 지문 기록
const ROWS_SLACK = 1000; // 만드는 사이 지워진 줄 등
const TOTAL_MAX = 192 * 1024 * 1024; // 서버 전체
const PAGE_CHARS = 1_000_000;
const RUNS_MAX = 500; // 실행 요약은 최근 것만
const HASH_RE = /^[0-9a-f]{64}$/;
const DOC_RE = /^[A-Za-z0-9_-]{22}$/;
const SIGNATURE_RE = /^[A-Za-z0-9_-]{86}$/;
const PROOF_RE = /^[A-Za-z0-9_-]{43}$/;
const WRAPPED_RE = /^v1(?:\.[A-Za-z0-9_-]{1,100}){3}$/;
const B64 = /^[A-Za-z0-9_-]+$/;

const sha256Hex = (text) => crypto.createHash('sha256').update(text).digest('hex');
export const carryMark = (text) => sha256Hex(`${LABEL}/row|${text}`).slice(0, 32);
export const carryDigest = (parts) => sha256Hex(`${LABEL}/parts|${parts.join(',')}`);
export const carryText = ({ serverId, userId, requestId, publicKey, signPublicKey, expiresAt, digest }) =>
  `${LABEL}|server:${serverId}|user:${userId}|request:${requestId}|public:${publicKey}|sign:${signPublicKey}|expires:${expiresAt}|parts:${digest}`;

export function createKeyCarry({ db, HttpError, signedBy, grantText, serverId, now }) {
  const bad = () => new HttpError(400, 'bad_carry', 'errors.bad_carry');
  const stale = () => new HttpError(409, 'recovery_carry_stale', 'errors.recovery_carry_stale');
  let held = 0; // 지금 맡아 둔 글자 수

  // 줄의 종류. at: 잠긴 열쇠 조각이 시작하는 자리(점으로 나눈 조각). owned: 주인 서명이 있어 본문째 바꾸는 값. must: 빠지면 마치지 않음.
  // whole: 이름 전체가 표의 키(user_sealed). 목록은 이름만 읽고 본문은 쓸 때 한 줄씩 읽어요(쪽마다 메모 본문을 모두 읽지 않게).
  const S1 = 3, I1 = 2;
  const KINDS = [
    { name: 'memo', at: S1, must: true, table: 'memos', id: 'id', owner: 'user_id', body: 'sealed' },
    { name: 'sealed', at: S1, must: true, whole: true, table: 'user_sealed', id: 'key', owner: 'user_id', body: 'body' },
    { name: 'svcbot', owned: true, must: true, table: 'svc_bots', id: 'id', owner: 'owner_id', body: 'sealed', where: "sealed <> '' AND deleted_at IS NULL" },
    { name: 'svctrig', owned: true, must: true, table: 'svc_bot_triggers', id: 'id', owner: 'owner_id', body: 'sealed', where: "sealed <> ''" },
    { name: 'ws', at: S1, table: 'room_workspaces', id: 'room_id', owner: 'user_id', body: 'sealed' },
    { name: 'svcrun', at: S1, table: 'svc_bot_runs', id: 'id', owner: 'owner_id', body: 'sealed_summary', rev: '1', where: "sealed_summary <> ''", last: RUNS_MAX },
    { name: 'inbox', at: I1, table: 'svc_bot_inbox', id: 'id', owner: 'owner_id', body: 'sealed_payload', rev: '0', bot: true, where: "sealed_payload <> '' AND ended_at IS NULL" },
    { name: 'ask', at: I1, table: 'svc_ext_asks', id: 'id', owner: 'owner_id', body: 'sealed_payload', rev: '0', bot: true, where: "sealed_payload <> ''" },
  ].map((k) => {
    const where = `${k.owner} = ?${k.where ? ` AND ${k.where}` : ''}`;
    return { ...k,
      ids: db.prepare(`SELECT ${k.id} AS n FROM ${k.table} WHERE ${where}${k.last ? ` ORDER BY ${k.id} DESC LIMIT ${k.last}` : ''}`),
      one: db.prepare(`SELECT ${k.rev || 'rev'} AS rev, ${k.bot ? 'bot_id' : '0'} AS botId, ${k.body} AS body FROM ${k.table} WHERE ${where} AND ${k.id} = ?`),
      put: db.prepare(`UPDATE ${k.table} SET ${k.body} = ? WHERE ${k.owner} = ? AND ${k.id} = ?`),
      ...(k.owned ? { chars: db.prepare(`SELECT COALESCE(SUM(LENGTH(${k.body})), 0) AS n FROM ${k.table} WHERE ${where}`) } : {}),
    };
  });
  const keyRows = {
    space: { list: db.prepare('SELECT space_id AS targetId, version FROM space_keys WHERE user_id = ?'),
      one: db.prepare("SELECT COALESCE(json_extract(own, '$.wrapped'), wrapped) AS wrapped FROM space_keys WHERE user_id = ? AND space_id = ? AND version = ?"),
      add: db.prepare('INSERT OR IGNORE INTO space_keys (space_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)') },
    room: { list: db.prepare('SELECT room_id AS targetId, version FROM room_keys WHERE user_id = ?'),
      one: db.prepare("SELECT COALESCE(json_extract(own, '$.wrapped'), wrapped) AS wrapped FROM room_keys WHERE user_id = ? AND room_id = ? AND version = ?"),
      add: db.prepare('INSERT OR IGNORE INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)') },
  };

  const pieces = (body, at) => body.split('.').slice(at, at + 4).join('.');
  /** 이 사람의 열쇠로 잠긴 줄의 이름 모두(지금 DB 의 값, 본문 없이). 이름 순서라 쪽으로 나눠 읽어도 빠지지 않아요. */
  function namesOf(userId) {
    const out = [];
    for (const kind of KINDS) for (const { n } of kind.ids.all(userId)) out.push({ id: kind.whole ? n : `${kind.name}:${n}`, kind, n });
    for (const kind of ['space', 'room']) {
      for (const r of keyRows[kind].list.all(userId)) out.push({ id: `${kind}:${r.targetId}:${r.version}`, key: kind, targetId: r.targetId, version: r.version });
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  /** 이름 하나의 줄. source: 원래 줄의 지문(carryMark)을 만드는 글 */
  function rowOf(userId, r) {
    if (r.key) return { ...r, source: keyRows[r.key].one.get(userId, r.targetId, r.version).wrapped };
    const { rev, botId, body } = r.kind.one.get(userId, r.n);
    if (r.kind.owned) return { ...r, rev, body, source: body };
    return { ...r, rev, botId, full: body, source: pieces(body, r.kind.at), ...(r.kind.at === I1 ? { at: Number(body.split('.', 2)[1]) } : {}) };
  }
  function page(user, after) {
    const rows = [];
    let size = 0, next = null;
    for (const name of namesOf(user.id)) {
      if (name.id <= after) continue;
      const r = rows.length >= 1000 ? null : rowOf(user.id, name);
      if (!r || (rows.length && size + r.source.length > PAGE_CHARS)) { next = rows.at(-1).id; break; }
      size += r.source.length;
      rows.push({ id: r.id, ...(r.kind?.owned ? { body: r.body } : { key: r.source }), ...(r.rev ? { rev: r.rev } : {}), ...(r.botId ? { botId: r.botId, at: r.at } : {}) });
    }
    return { rows, next };
  }
  // 이 사람이 지금 옮길 수 있는 줄의 수와, 그만큼을 넉넉히 담는 글자 수
  function limitsOf(userId) {
    const rows = namesOf(userId).length;
    const bodies = KINDS.reduce((n, k) => n + (k.chars ? k.chars.get(userId).n : 0), 0);
    return { rows: rows + ROWS_SLACK, chars: Math.min(REQUEST_MAX, PRIVATE_CHARS + rows * ROW_CHARS + Math.ceil(bodies * 1.1)) };
  }

  // ---------- 맡아 두기(확정한 것은 새 기기 요청 하나에 하나, 맡기는 중인 것은 기기마다 하나)
  function drop(request) {
    if (!request) return;
    for (const stage of [...(request.carryDrafts?.values() || []), request.carry, request.carrySigned]) held -= stage?.size || 0;
    request.carryDrafts = null; request.carry = null; request.carrySigned = null;
  }
  function hold(request, stage, part, text) {
    const before = stage.parts.get(part)?.length || 0;
    const grow = text.length - before;
    if (stage.size + grow > request.carryLimits.chars || held + grow > TOTAL_MAX) throw new HttpError(413, 'carry_too_large', 'errors.carry_too_large');
    stage.parts.set(part, text);
    stage.size += grow;
    held += grow;
  }
  const partOk = (part) => Number.isInteger(part) && part >= 0 && part < PARTS_MAX;

  function stage(request, body) {
    if (!DOC_RE.test(String(body?.doc || '')) || !partOk(body.part) || typeof body.text !== 'string' || !body.text || body.text.length > PART_MAX) throw bad();
    // 두 기기가 같은 때에 승인하면 조각이 번갈아 와요. 서로의 것을 지우면 둘 다 확정하지 못하니 따로 받아요.
    const drafts = request.carryDrafts ||= new Map();
    let draft = drafts.get(body.doc);
    if (draft) drafts.delete(body.doc); // 마지막에 온 것이 맨 뒤로
    else {
      request.carryLimits = limitsOf(request.userId);
      draft = { parts: new Map(), size: 0 };
    }
    drafts.set(body.doc, draft);
    // 다 해도 두 벌 크기까지예요. 넘치면 가장 오래 조각이 오지 않은 것부터 비워요(그 기기의 앱은 다시 만들어 맡겨요).
    const total = () => body.text.length + [...drafts.values()].reduce((n, d) => n + d.size, 0);
    while (drafts.size > 1 && (drafts.size > DRAFTS_MAX || total() > 2 * request.carryLimits.chars)) dropDraft(request, drafts.keys().next().value);
    hold(request, draft, body.part, body.text);
  }
  function dropDraft(request, doc) {
    held -= request.carryDrafts?.get(doc)?.size || 0;
    request.carryDrafts?.delete(doc);
  }

  // 옮긴 줄의 모양을 하나씩 봐요. 내용은 풀지 못하니 모양과 자리만 봐요.
  function parseRow(r) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || r.id.length > 100 || !/^[0-9a-f]{32}$/.test(String(r.h || ''))) throw bad();
    if (r.skip) return { id: r.id, h: r.h, skip: true };
    if (r.body !== undefined) {
      if (typeof r.body !== 'string' || r.body.length > 256 * 1024) throw bad();
      return { id: r.id, h: r.h, body: r.body };
    }
    if (!WRAPPED_RE.test(String(r.key || ''))) throw bad();
    if (r.prev === undefined) return { id: r.id, h: r.h, key: r.key };
    if (!Number.isInteger(r.prev) || r.prev < 0 || (r.prev === 0 ? r.proof !== '' : !PROOF_RE.test(String(r.proof)))) throw bad();
    return { id: r.id, h: r.h, key: r.key, prev: r.prev, proof: r.proof };
  }

  // 지금 DB 의 줄과 견줘요. 반드시 옮길 줄이 빠졌거나 바뀌었으면 던져요.
  function match(userId, rows) {
    const out = [];
    for (const name of namesOf(userId)) {
      const r = rowOf(userId, name);
      const made = rows.get(r.id);
      if (!made || made.h !== carryMark(r.source)) {
        if (r.key || r.kind.must) throw stale();
        continue;
      }
      if (!made.skip) out.push([r, made]);
    }
    return out;
  }

  // 확정. 되지 않으면 맡긴 조각을 바로 비워요(같은 것으로 되풀이해 부를 수 없게. 앱은 처음부터 다시 만들어 맡겨요).
  function commit(request, user, body) {
    try { check(request, user, body); } catch (e) { dropDraft(request, body?.doc); throw e; }
  }
  function check(request, user, body) {
    const draft = request.carryDrafts?.get(body?.doc);
    const parts = Array.isArray(body?.parts) ? body.parts : [];
    if (!draft || !parts.length || parts.length > PARTS_MAX || parts.length !== draft.parts.size || !parts.every((h) => HASH_RE.test(String(h))) ||
        !SIGNATURE_RE.test(String(body.signature || ''))) throw bad();
    // 서명을 먼저 봐요: 조각을 풀어 보는 긴 일은 이 계정이 서명한 것만
    const digest = carryDigest(parts);
    const text = carryText({ serverId, userId: user.id, requestId: request.requestId, publicKey: request.publicKey, signPublicKey: request.signPublicKey, expiresAt: request.expiresAt, digest });
    if (!signedBy(user.sign_public_key, text, body.signature)) throw bad();
    const rows = new Map();
    parts.forEach((hash, i) => {
      const part = draft.parts.get(i);
      if (part === undefined || sha256Hex(part) !== hash) throw bad();
      let value;
      try { value = JSON.parse(part); } catch { throw bad(); }
      if (Array.isArray(value?.rows)) {
        if (rows.size + value.rows.length > request.carryLimits.rows) throw bad();
        for (const r of value.rows) { const row = parseRow(r); rows.set(row.id, row); }
      } else if (typeof value?.private !== 'string') throw bad();
    });
    match(user.id, rows); // 만드는 사이 바뀌었으면 승인하는 기기가 바로 다시 만들게
    held -= (request.carry?.size || 0) + (request.carrySigned?.size || 0);
    request.carry = { digest, hashes: parts, signature: body.signature, signPublicKey: user.sign_public_key, parts: draft.parts, rows, size: draft.size };
    request.carrySigned = null;
    request.carryDrafts.delete(body.doc); // 크기는 확정한 것이 이어받아요
  }

  /** 새 기기가 받는 것: 조각의 해시 목록과 서명(본문은 조각마다 따로 받음). 없으면 undefined. */
  const offer = (request) => (request?.carry ? { parts: request.carry.hashes, signature: request.carry.signature, signPublicKey: request.carry.signPublicKey } : undefined);
  function read(request, body) {
    const text = request.carry && request.carry.digest === body?.digest && partOk(body.part) ? request.carry.parts.get(body.part) : undefined;
    if (text === undefined) throw stale();
    return { text };
  }
  function stageSigned(request, body) {
    if (!request.carry || request.carry.digest !== body?.digest) throw stale();
    if (!partOk(body.part) || !Array.isArray(body.items) || body.items.length > 2000) throw bad();
    if (!request.carrySigned) request.carrySigned = { parts: new Map(), size: 0 };
    hold(request, request.carrySigned, body.part, JSON.stringify(body.items));
  }

  /**
   * 비밀번호를 바꾸는 거래 안에서 불러요. 바꿀 것을 먼저 모두 정하고(하나라도 어긋나면 던짐), 돌려준 함수를 열쇠를 바꾼 뒤에 불러 써요.
   * done: 새 기기가 마칠 때 보낸 { digest, parts }. 없으면(옮기기를 모르는 옛 앱) 서명이 필요 없는 값만 바꾸고, 채널 열쇠는 예전처럼 동료에게 다시 받아요.
   */
  function plan(request, user, pair, done) {
    if (!request?.carry) return () => {};
    const { carry } = request;
    const signed = new Map();
    if (done !== undefined) {
      if (!done || done.digest !== carry.digest) throw stale();
      const parts = request.carrySigned?.parts || new Map();
      if (!Number.isInteger(done.parts) || done.parts < 0 || done.parts > PARTS_MAX) throw bad();
      for (let i = 0; i < done.parts; i += 1) {
        if (!parts.has(i)) throw stale();
        for (const item of JSON.parse(parts.get(i))) if (item && typeof item.id === 'string') signed.set(item.id, item);
      }
    }
    const jobs = [];
    for (const [row, made] of match(user.id, carry.rows)) {
      const item = signed.get(row.id);
      if (row.key) {
        if (done === undefined) continue;
        const text = grantText({ kind: row.key, targetId: row.targetId, version: row.version, userId: user.id, publicKey: pair.publicKey, by: user.id, prev: made.prev, proof: made.proof, wrapped: made.key });
        if (made.prev === undefined || made.prev >= row.version || !SIGNATURE_RE.test(String(item?.sig || '')) || !signedBy(pair.signPublicKey, text, item.sig)) throw bad();
        jobs.push(() => keyRows[row.key].add.run(row.targetId, row.version, user.id, made.key, user.id, item.sig, made.prev, made.proof, now()));
        continue;
      }
      let next;
      if (row.kind.owned) {
        next = item?.body ?? made.body;
        const head = String(row.body).split('.', 3).join('.');
        if (typeof next !== 'string' || next.length > 256 * 1024 || next.split('.').length !== 10 || !next.startsWith(`${head}.`) || !next.split('.').slice(3).every((x) => B64.test(x))) throw bad();
      } else {
        if (!made.key) throw bad();
        const all = row.full.split('.');
        all.splice(row.kind.at, 4, ...made.key.split('.'));
        next = all.join('.');
      }
      jobs.push(() => row.kind.put.run(next, user.id, row.n));
    }
    return () => { for (const job of jobs) job(); };
  }

  return { page, stage, commit, offer, read, stageSigned, plan, drop, get held() { return held; } };
}
