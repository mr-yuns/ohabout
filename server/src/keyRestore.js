// 열쇠 묶음이 새것으로 바뀐 사람(비밀번호를 다시 정한 사람)에게 전에 있던 채널을 다시 열어 줄지, 다른 구성원의 앱에 알려 주는 표시(소유자 결정 D-17·D-20).
//   · how 'mail': 이메일 인증번호로 본인을 확인했어요. 앱은 전에 있던 곳의 열쇠를 묻지 않고 다시 건네요. 다시 정하는 길은 모두 인증번호를 거쳐서 늘 이것이에요.
//   · how 'ask':  이 표시가 생기기 전에 관리자의 임시 비밀번호만으로 들어와 본인인지 몰라요(backfill). 앱도 서버도 이 사람에게 열쇠를 건네지 않고,
//     아무에게도 묻거나 알리지 않아요. 본인이 이메일로 비밀번호를 다시 정하면 'mail' 이 돼요.
//   · how 'some': 'ask' 와 같은 길로 들어왔지만 다른 구성원이 다시 열어 준 곳이 있는 사람(backfill). 열린 곳은 그대로 쓰고, 그때 닫혀 있던 곳(targets)만
//     서버가 막아요. 다른 사람의 앱에는 이 표시를 주지 않고, 본인에게만 닫힌 곳에서 [본인 확인하기]를 보여요. 닫힌 곳은 나갔다가 다시 초대받아도
//     본인을 확인할 때까지 닫혀 있어요(누가 다시 넣었는지로는 본인인지 알 수 없어요).
//   · targets('some' 이 아닐 때): 예전 열쇠 줄을 지우기 전에 열쇠를 가지고 있던 공간·방. [종류, 번호, 그때 들어온 시각, 그때도 받지 못했던 열쇠 번호들]
//     줄을 받은 적 없는 사람(끼워 넣은 사람)은 처음부터 들지 않고, 나갔다가 다시 들어오면 들어온 시각이 달라져 저절로 빠져요.
//     'some' 이면 닫힌 곳: [종류, 번호, 들어온 시각, 닫힌 열쇠 번호들(비어 있으면 그곳 전체: 새 번호도)]
//   · before: 이메일로 확인하고 다시 정하기 바로 앞의 열쇠 묶음. 본인인지 몰라 다른 구성원의 앱이 받지 않고 두었던 줄(그 열쇠로 건넨 것)을 확인된 뒤에 읽게 해요.
//     곳마다 그 열쇠로 건넨 마지막 번호(upTo)도 함께 묶어, 그 뒤의 번호로 꾸민 줄에는 붙이지 않아요(줄에 적힌 때는 DB 에서 고칠 수 있어 믿지 않아요).
// 표시는 가입 증명과 같은 DB 밖의 값으로 묶어요(HMAC). DB 를 고칠 수 있는 사람을 다 막지는 못해요(docs/e2ee-design.md 7절).
import { createHmac } from 'node:crypto';
import { matchesSignupProof } from './signupProof.js';

const BACKFILLED = 'key_restore_backfill';

/** missing(kind, id, userId): 그 사람이 아직 받지 못한 열쇠 번호들(server.js missingVersions). onError(error, userId): backfill 이 한 사람을 정하지 못했을 때 */
export function createKeyRestore({ db, proofKey, now, missing, onError = () => {} }) {
  const read = db.prepare('SELECT * FROM key_restores WHERE user_id = ?');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const write = db.prepare(`INSERT INTO key_restores (user_id, how, public_key, sign_public_key, targets, before, at, proof) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET how = excluded.how, public_key = excluded.public_key, sign_public_key = excluded.sign_public_key,
      targets = excluded.targets, before = excluded.before, at = excluded.at, proof = excluded.proof`);
  // 들어온 시각. 방은 그 방이 속한 공간에 들어온 시각까지 함께 봐요(공간에서 빠졌다가 다시 들어온 사람).
  const roomSince = "m.joined_at || '|' || s.joined_at";
  const rooms = 'FROM members m JOIN rooms r ON r.id = m.room_id JOIN space_members s ON s.space_id = r.space_id AND s.user_id = m.user_id';
  const joined = {
    space: db.prepare('SELECT joined_at AS since FROM space_members WHERE space_id = ? AND user_id = ?'),
    room: db.prepare(`SELECT ${roomSince} AS since ${rooms} WHERE m.room_id = ? AND m.user_id = ?`),
  };
  const heldNow = db.prepare(`SELECT DISTINCT 'space' AS kind, k.space_id AS id FROM space_keys k WHERE k.user_id = ?1 UNION ALL SELECT DISTINCT 'room', k.room_id FROM room_keys k WHERE k.user_id = ?1`);
  const joinedNow = db.prepare("SELECT 'space' AS kind, space_id AS id FROM space_members WHERE user_id = ?1 UNION ALL SELECT 'room', room_id FROM members WHERE user_id = ?1");
  // 그 사람 몫의 열쇠 줄(own)과 그 가운데 다른 사람이 건넨 것(given)의 수
  const rowsOf = {
    space: db.prepare('SELECT COUNT(*) AS own, COALESCE(SUM(created_by != user_id), 0) AS given FROM space_keys WHERE space_id = ? AND user_id = ?'),
    room: db.prepare('SELECT COUNT(*) AS own, COALESCE(SUM(created_by != user_id), 0) AS given FROM room_keys WHERE room_id = ? AND user_id = ?'),
  };
  // 그 사람이 건넨 줄의 곳마다 가장 큰 번호
  const gaveUpTo = db.prepare(`SELECT 'space:' || space_id AS place, MAX(version) AS v FROM space_keys WHERE created_by = ?1 GROUP BY space_id
    UNION ALL SELECT 'room:' || room_id, MAX(version) FROM (SELECT room_id, version FROM room_keys WHERE created_by = ?1 UNION ALL SELECT room_id, version FROM room_open_keys WHERE created_by = ?1) GROUP BY room_id`);
  const sinceOf = (kind, id, userId) => joined[kind]?.get(id, userId)?.since;

  const seal = (r, user) => createHmac('sha256', proofKey)
    .update(JSON.stringify(['ohabout/key-restore/v1', r.how, user.id, user.email, r.public_key, r.sign_public_key, r.targets, r.before, r.at])).digest('hex');
  // 지금 열쇠 묶음에 대한 표시(없거나, 열쇠가 그 뒤에 또 바뀌었거나, 맞지 않으면 null)
  function of(user) {
    const row = proofKey && user && read.get(user.id);
    if (!row || row.public_key !== user.public_key || row.sign_public_key !== user.sign_public_key || !matchesSignupProof(row.proof, seal(row, user))) return null;
    return row;
  }
  function put(user, pair, how, targets, before = '') {
    const row = { how, public_key: pair.publicKey, sign_public_key: pair.signPublicKey, targets: JSON.stringify(targets), before, at: now() };
    write.run(user.id, how, row.public_key, row.sign_public_key, row.targets, row.before, row.at, seal(row, user));
  }

  /** 열쇠를 바꾸는 거래 안에서, 예전 열쇠 줄을 지우기 전에 불러요. user 는 바꾸기 전의 줄, pair 는 새 공개 값이에요. 이메일 번호를 확인한 뒤에만 불러요. */
  function record(user, pair) {
    if (!proofKey) return;
    const before = of(user), blocked = before?.how === 'ask' || before?.how === 'some';
    const targets = new Map((before ? JSON.parse(before.targets) : []).filter(([kind, id, since]) => sinceOf(kind, id, user.id) === since).map((t) => [`${t[0]}:${t[1]}`, before.how === 'some' ? [...t.slice(0, 3), []] : t]));
    // 본인인지 모르던 동안에는 서버가 막거나 다른 구성원의 앱이 건네지 않은 곳이 있으니, 지금 들어가 있는 곳은 받은 줄이 없어도 모두 넣어요
    // (확인한 뒤에도 닫혀 있거나 다른 구성원에게 묻지 않게).
    for (const { kind, id } of (blocked ? joinedNow : heldNow).all(user.id)) {
      if (!targets.has(`${kind}:${id}`)) targets.set(`${kind}:${id}`, [kind, id, sinceOf(kind, id, user.id), blocked ? [] : null]);
    }
    put(user, pair, 'mail', [...targets.values()].filter((t) => t[2]).map(([kind, id, since, gaps]) => {
      // 전에 적어 둔 곳이면 그때 받지 못했던 번호만 남겨요: 그 뒤에 생긴 번호는 함께 있는 동안의 것이라 아직 받지 못했어도 열어요.
      const lacks = missing(kind, id, user.id);
      return [kind, id, since, gaps ? gaps.filter((v) => lacks.includes(v)) : lacks];
    }), JSON.stringify({ publicKey: user.public_key, signPublicKey: user.sign_public_key, upTo: Object.fromEntries(gaveUpTo.all(user.id).map((r) => [r.place, r.v])) }));
  }

  /** 앱에 줄 표시. 'some' 은 본인에게만 줘요(다른 구성원의 앱은 여느 구성원으로 봐요) */
  const out = (user, self = false) => { const row = of(user); return row && (self || row.how !== 'some') ? { restore: { how: row.how } } : {}; };
  /** 열쇠가 바뀌기 전부터 계속 이 공간·방에 있었으면 { skip: 그때도 받지 못했던 번호들 }, 아니면 null */
  function here(kind, targetId, user) {
    const row = of(user);
    const target = row?.how === 'mail' && JSON.parse(row.targets).find((t) => t[0] === kind && t[1] === targetId);
    return target && sinceOf(kind, targetId, user.id) === target[2] ? { skip: target[3] || [] } : null;
  }
  /** 이 줄을 건넨 사람이 그 뒤에 이메일로 확인하고 다시 정했으면 그 앞의 열쇠 묶음(아니면 null). 받은 사람의 앱이 줄의 서명을 견줄 때 써요 */
  function signedBefore(kind, grant) {
    const row = read.get(grant.created_by);
    if (row?.how !== 'mail' || !row.before || !of(byId.get(grant.created_by))) return null;
    const { publicKey, signPublicKey, upTo } = JSON.parse(row.before);
    return grant.version <= (upTo?.[`${kind}:${grant[`${kind}_id`]}`] || 0) ? { publicKey, signPublicKey } : null;
  }
  /** 본인인지 모르는 채 로그인해 있는 사람인지 */
  const unconfirmed = (user) => of(user)?.how === 'ask';
  /** 본인을 확인할 때까지 서버가 이 사람에게 막는 열쇠인지 답하는 함수 (kind, id, version) => boolean. 막을 것이 없으면 null */
  function refusal(user) {
    const row = of(user);
    if (row?.how === 'ask') return () => true;
    if (row?.how !== 'some') return null;
    const closed = new Map(JSON.parse(row.targets).map(([kind, id, , versions]) => [`${kind}:${id}`, versions]));
    return closed.size ? (kind, id, version) => { const versions = closed.get(`${kind}:${id}`); return !!versions && (!versions.length || versions.includes(version)); } : null;
  }

  // 이 표시가 생기기 전에 이미 재설정해 막혀 있는 사람: 감사 기록으로 어떻게 바뀐 것인지 한 번만 정해요.
  //   마지막으로 바뀐 것이 이메일 재설정이면 mail, 관리자의 임시 비밀번호로 정한 것이거나 분명하지 않으면 ask 예요.
  //   ask 가운데 재설정하기 전부터 있던 곳을 다른 구성원이 하나라도 다시 열어 준 사람은 some 이에요: 잘 쓰던 사람이 업데이트 뒤에 끊기지 않게 열린 곳은
  //   그대로 두고, 지금 닫혀 있는 곳만 적어 막아요. 재설정한 뒤에 만들었거나 초대받은 곳은 세지 않아요(대신 들어온 사람이 스스로 만들 수 있어요).
  //   대상은 그때 이미 구성원이던 곳이에요(그때의 열쇠 줄은 지워져, 받지 못했던 번호가 있었는지는 알 수 없어요).
  //   한 사람이라도 정하지 못하면 끝냈다고 적지 않아서, 다음에 켜질 때 그 사람만 다시 정해요.
  function backfill() {
    if (!proofKey || db.prepare('SELECT 1 FROM meta WHERE key = ?').get(BACKFILLED)) return;
    const events = db.prepare("SELECT action, at FROM audit WHERE target_id = ? AND action IN ('user.recover_password', 'user.reset_password') ORDER BY id");
    const people = db.prepare(`SELECT * FROM users WHERE status = 'active' AND id IN (SELECT target_id FROM audit WHERE action IN ('user.recover_password', 'user.reset_password'))
      AND id NOT IN (SELECT user_id FROM key_restores)`).all();
    const settle = (user) => {
      // 임시 비밀번호를 받기만 하고 아직 새로 정하지 않았으면(must_change) 마지막 재설정 하나로는 열쇠가 바뀌지 않았어요.
      // 그 앞의 것은 새로 정했는지 알 수 없어서 정한 것으로 봐요.
      const list = events.all(user.id);
      if (user.must_change && list.at(-1)?.action === 'user.reset_password') list.pop();
      const last = list.at(-1);
      if (!last) return;
      const before = (kind, sql) => db.prepare(sql).all(user.id, last.at).map((r) => [kind, r.id, r.since, []]);
      const targets = [
        ...before('space', 'SELECT space_id AS id, joined_at AS since FROM space_members WHERE user_id = ? AND joined_at < ?'),
        ...before('room', `SELECT m.room_id AS id, ${roomSince} AS since ${rooms} WHERE m.user_id = ?1 AND m.joined_at < ?2 AND s.joined_at < ?2`),
      ];
      const how = last.action === 'user.recover_password' ? 'mail' : targets.some(([kind, id]) => rowsOf[kind].get(id, user.id).given) ? 'some' : 'ask';
      const closed = () => joinedNow.all(user.id).map(({ kind, id }) => [kind, id, sinceOf(kind, id, user.id), missing(kind, id, user.id)])
        .filter(([, , since, lacks]) => since && lacks.length).map(([kind, id, since, lacks]) => [kind, id, since, rowsOf[kind].get(id, user.id).own ? lacks : []]);
      db.prepare('UPDATE users SET keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?').run(user.id); // 켜져 있는 앱도 이 사람을 다시 읽게
      put(user, { publicKey: user.public_key, signPublicKey: user.sign_public_key }, how, how === 'some' ? closed() : targets);
    };
    let failed = false;
    for (const user of people) {
      try { settle(user); } catch (e) { failed = true; onError(e, user.id); }
    }
    if (!failed) db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(BACKFILLED, '1');
  }

  return { record, out, here, signedBefore, unconfirmed, refusal, backfill };
}
