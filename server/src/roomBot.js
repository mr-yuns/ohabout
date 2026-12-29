// 채팅방 봇(채널마다 하나, 2026-12-14 소유자 결정).
// 카카오 오픈채팅의 방장봇처럼 채널마다 봇 하나가 들어온 사람에게 인사하고, 나간 사람을 알리고, / 매크로에 답해요.
// 서비스 봇·사람마다의 봇과는 다른 것이에요. 다이렉트 메시지에는 없어요. 표는 db.js 의 room_bots·room_bot_items 예요.
// 고칠 수 있는 사람은 채널 관리자(server.js canEditContext: 채널을 만든 사람·워크스페이스 관리자·서버 관리자)이고, 읽기는 채널 구성원 누구나예요.
// 문구·매크로 이름·설명은 앱이 방 열쇠로 잠가 올려요(core/content.mjs 의 room.bot). 서버는 잠긴 값을 읽지 못하고 모양·크기·열쇠 번호만 봐요.
//
// API
//   GET    /api/rooms/:id/bot                               { bot: { on, name, rev, canEdit, updatedAt }, items: [항목] } (구성원)
//   PATCH  /api/rooms/:id/bot { on?, name?, baseRev? }      켜기·끄기, 이름(한 줄, 30자까지, 빈 값 = 앱이 기본 이름으로 그림) (관리자). baseRev(읽은 bot.rev)를 주면 판이 다를 때 409 room_bot_stale
//   POST   /api/rooms/:id/bot/items { kind, mode?, on?, sort?, sealed, keyVersion }   항목 더하기(관리자). join·leave 는 방마다 하나, macro 는 30개까지
//   PATCH  /api/rooms/:id/bot/items/:iid { baseRev, on?, mode?, sort?, sealed?, keyVersion? }   고치기(관리자). 판이 다르면 409 room_bot_stale(detail.rev)
//   DELETE /api/rooms/:id/bot/items/:iid                    지우기(관리자)
//   쓰는 경로는 모두 { bot, items } 를 돌려주고(POST 는 item 도), 구성원에게 실시간 event 'room.bot.changed' { rev } 를 보내요(앱이 다시 읽음).
//   항목: { id, kind, mode, on, sort, rev, sealed, keyVersion, sealedBy, createdBy, updatedBy, createdAt, updatedAt }
//   sealed 는 지금 방 열쇠로 잠근 값만 받아요(server.js currentKey, 아니면 409 key_stale → 앱이 열쇠를 맞추고 다시 잠가 보냄).
//
// 서버가 올리는 봇 글(누구의 Mac 이 꺼져 있어도 올라감): kind 'system', meta.event 'room_bot', 본문은 옛 앱용 한국어 한 줄(저장 평문)
//   meta.roomBot = { event: 'join'|'leave'|'macro', item, sealed, keyVersion, by, people: [사람 번호], botName, replyTo? }
//   항목의 잠긴 값을 그대로 복사해요(msg.relay 원문처럼). 그래서 관리자가 나중에 문구를 고쳐도 이미 올린 글은 그때 문구 그대로예요.
//   by 는 그 값을 잠근 사람(앱이 잠긴 안의 by 와 맞춰 봄), botName 은 올릴 때의 봇 이름, replyTo 는 매크로를 부른 글 번호예요.
//   people 은 사람 번호만 저장하고, 내보낼 때 server.js decorate 가 [{ id, name }] 으로 바꿔요(계정을 지우면 이름이 "삭제된 계정"으로 보임).
//   글쓴이는 들어온·나간·부른 사람이에요(안내 줄과 같게. 옛 앱은 "○○ 님이 …" 한 줄로 그림).
//   - 입장: 구성원 줄을 넣은 뒤에 올려 들어온 사람도 받아요. 60초 안에 같은 문구로 또 들어오면 새 글 대신 앞 글의 people 에 더하고 고쳐요(message.updated).
//     단, 앞 글이 새로 들어온 사람에게 보이지 않는 글이면(이전 메시지 보이기 끔) 새 글로 올려요.
//   - 나감: 구성원 줄을 뺀 뒤에 올려요. 60초 안이면 입장처럼 앞 글에 더해요.
//   - 문구 매크로: 사람 글의 meta.roomMacro { item } 을 확인한 뒤(채널 본문의 사람 글, 봇 켜짐, 항목 켜짐, mode text) 그 글 바로 뒤에 올려요.
//   - 에이전트 매크로: meta.roomMacro { item, rev } 를 확인만 하고(mode agent, 판이 같음, 부른 사람이 자기 봇을 함께 부름) 봇 글은 올리지 않아요.
//     부른 사람의 Mac(orchestrator)이 항목을 풀어 지시문으로 써요.

export const ROOM_MACROS_MAX = 30;
export const ROOM_BOT_NAME_MAX = 30;
export const ROOM_BOT_SEALED_MAX = 20000; // 문구 2,000자 + 매크로 이름·설명을 잠근 크기의 상한(core/content.mjs ROOM_BOT_SEALED_MAX 와 같은 값)
export const ROOM_BOT_MERGE_MS = 60e3; // 이 안에 같은 문구로 또 들어오거나 나가면 앞 글에 사람을 더해요
export const ROOM_BOT_PEOPLE_MAX = 50; // 글 하나에 모으는 사람 수(넘으면 새 글)
const KINDS = ['join', 'leave', 'macro'];
const MODES = ['text', 'agent'];
const KIND_ORDER = { join: 0, leave: 1, macro: 2 };
// hangul-ok-start: 서버가 방에 남기는 봇 글의 저장 평문(옛 앱이 "○○ 님이 …" 로 그림). 새 앱은 meta.event·meta.roomBot 으로 보는 사람의 언어로 그려요
const BODY = {
  join: '채널에 들어와 채널 봇이 인사했어요.',
  leave: '채널에서 나가 채널 봇이 인사했어요.',
  macro: '채널 봇 매크로를 썼어요.',
};
// hangul-ok-end

export function createRoomBot(d) {
  const { db, now, HttpError, auth, visibleRoom, requireMember, requireWritable, q, isDm, canEditContext, currentKey, sealedValue, broadcastRoom, broadcastMessage, messageOut } = d;
  const b$ = {
    bot: db.prepare('SELECT * FROM room_bots WHERE room_id = ?'),
    putBot: db.prepare(`INSERT INTO room_bots (room_id, enabled, name, rev, updated_by, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5)
      ON CONFLICT(room_id) DO UPDATE SET enabled = excluded.enabled, name = excluded.name, rev = room_bots.rev + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`),
    bump: db.prepare(`INSERT INTO room_bots (room_id, enabled, name, rev, updated_by, updated_at) VALUES (?1, 0, '', 1, ?2, ?3)
      ON CONFLICT(room_id) DO UPDATE SET rev = room_bots.rev + 1`),
    items: db.prepare('SELECT * FROM room_bot_items WHERE room_id = ? ORDER BY id'),
    item: db.prepare('SELECT * FROM room_bot_items WHERE id = ?'),
    itemOfKind: db.prepare('SELECT * FROM room_bot_items WHERE room_id = ? AND kind = ? ORDER BY id LIMIT 1'),
    macroCount: db.prepare("SELECT COUNT(*) AS n FROM room_bot_items WHERE room_id = ? AND kind = 'macro'"),
    insert: db.prepare(`INSERT INTO room_bot_items (room_id, kind, mode, enabled, sealed, key_version, sealed_by, rev, sort, created_by, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`),
    update: db.prepare('UPDATE room_bot_items SET mode = ?, enabled = ?, sealed = ?, key_version = ?, sealed_by = ?, rev = rev + 1, sort = ?, updated_by = ?, updated_at = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM room_bot_items WHERE id = ?'),
    lastPost: db.prepare(`SELECT id, meta, created_at, deleted FROM messages WHERE room_id = ? AND kind = 'system' AND json_extract(meta, '$.event') = 'room_bot'
      AND json_extract(meta, '$.roomBot.event') = ? ORDER BY id DESC LIMIT 1`),
  };

  const botOut = (room, user) => {
    const row = b$.bot.get(room.id);
    return { on: !!row?.enabled, name: row?.name || '', rev: row?.rev || 0, canEdit: canEditContext(room, user), updatedAt: row?.updated_at || null };
  };
  const itemOut = (it) => ({
    id: it.id, kind: it.kind, mode: it.mode, on: !!it.enabled, sort: it.sort, rev: it.rev, sealed: it.sealed, keyVersion: it.key_version,
    sealedBy: it.sealed_by, createdBy: it.created_by, updatedBy: it.updated_by, createdAt: it.created_at, updatedAt: it.updated_at,
  });
  const itemsOut = (roomId) => b$.items.all(roomId).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.sort - b.sort || a.id - b.id).map(itemOut);
  const stateOut = (room, user) => ({ bot: botOut(room, user), items: itemsOut(room.id) });

  // 구성원이 볼 수 있는 채널(다이렉트 메시지 아님)
  function channelOf(req, id) {
    const user = auth(req);
    const room = visibleRoom(Number(id), user.id);
    requireMember(room.id, user.id);
    if (isDm(room)) throw new HttpError(400, 'dm_room', 'errors.dm_room_13');
    return { user, room };
  }
  // 채널 관리자만 고쳐요(보관된 채널은 고치지 못함)
  function managerOf(req, id) {
    const { user, room } = channelOf(req, id);
    if (!canEditContext(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_5');
    requireWritable(room.id);
    return { user, room };
  }
  const bad = () => new HttpError(400, 'bad_room_bot', 'errors.bad_room_bot');
  const flag = (v, fallback) => {
    if (v === undefined) return fallback;
    if (typeof v !== 'boolean') throw bad();
    return v ? 1 : 0;
  };
  const sortOf = (v, fallback) => {
    if (v === undefined) return fallback;
    if (!Number.isSafeInteger(v) || v < 0 || v > 10000) throw bad();
    return v;
  };
  function changed(room, user) {
    b$.bump.run(room.id, user.id, now());
    broadcastRoom(room.id, 'room.bot.changed', { rev: b$.bot.get(room.id).rev });
  }
  function ownItem(room, iid) {
    const it = b$.item.get(Number(iid));
    if (!it || it.room_id !== room.id) throw new HttpError(404, 'no_room_bot_item', 'errors.no_room_bot_item');
    return it;
  }

  // ---------- 서버가 올리는 봇 글

  function postLine(room, author, event, item, extra = {}) {
    const bot = b$.bot.get(room.id);
    const role = q.member.get(room.id, author.id)?.role || '';
    const meta = { event: 'room_bot', roomBot: { event, item: item.id, sealed: item.sealed, keyVersion: item.key_version, by: item.sealed_by, people: [author.id], botName: bot?.name || '', ...extra } };
    const r = q.insertMessage.run(room.id, 'system', author.id, 0, role, null, null, BODY[event], 0, JSON.stringify(meta), now(), null);
    return Number(r.lastInsertRowid);
  }
  // 켜진 봇의 켜진 항목(입장·나감)
  function liveItem(room, kind) {
    if (isDm(room) || !b$.bot.get(room.id)?.enabled) return null;
    const it = b$.itemOfKind.get(room.id, kind);
    return it?.enabled ? it : null;
  }
  // 입장·나감: 60초 안에 같은 문구로 올린 앞 글이 있으면 그 글의 people 에 더하고(고친 글로 알림), 없으면 새 글을 올려요.
  function onMember(room, user, event) {
    const item = liveItem(room, event);
    if (!item) return;
    const last = b$.lastPost.get(room.id, event);
    if (last && !last.deleted) {
      const meta = JSON.parse(last.meta || '{}');
      const rb = meta.roomBot || {};
      const people = Array.isArray(rb.people) ? rb.people : [];
      const fresh = Date.now() - Date.parse(last.created_at) < ROOM_BOT_MERGE_MS;
      const same = rb.item === item.id && rb.sealed === item.sealed && rb.keyVersion === item.key_version;
      // 들어온 사람이 앞 글을 받을 수 있어야 해요(이전 메시지 보이기가 꺼진 채널이면 시작점 뒤의 글만 받음)
      const seen = event !== 'join' || last.id > (q.member.get(room.id, user.id)?.from_id ?? Infinity);
      if (fresh && same && seen && people.length < ROOM_BOT_PEOPLE_MAX) {
        if (!people.includes(user.id)) {
          q.setMeta.run(JSON.stringify({ ...meta, roomBot: { ...rb, people: [...people, user.id] } }), last.id);
          broadcastMessage(room.id, messageOut(last.id), 'message.updated');
        }
        return;
      }
    }
    broadcastMessage(room.id, messageOut(postLine(room, user, event, item)));
  }
  /** 들어온 뒤(구성원 줄을 넣은 다음, 같은 트랜잭션): 입장 인사 */
  const onJoin = (room, user) => onMember(room, user, 'join');
  /** 나간 뒤(구성원 줄을 뺀 다음, 같은 트랜잭션): 나감 문구. 남은 사람이 없으면 올리지 않아요. */
  function onLeave(room, user) {
    if (!q.memberCount.get(room.id).n) return;
    onMember(room, user, 'leave');
  }

  /**
   * 사람 글의 meta.roomMacro 확인(글을 넣기 전). 저장할 값 meta 와 서버가 바로 답할지(reply)를 돌려줘요.
   * aiMentions: 서버가 정한 이 글의 봇 호출(에이전트 매크로는 부른 사람이 자기 봇을 함께 불러야 해요).
   */
  function checkMacro(room, user, raw, { kind, asAi, threadId, aiMentions }) {
    const badMacro = () => new HttpError(400, 'bad_room_macro', 'errors.bad_room_macro');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Number.isSafeInteger(raw.item) || Object.keys(raw).some((k) => !['item', 'rev'].includes(k))) throw badMacro();
    if (raw.rev !== undefined && !Number.isSafeInteger(raw.rev)) throw badMacro();
    if (kind !== 'chat' || asAi || threadId || isDm(room)) throw badMacro();
    const it = b$.item.get(raw.item);
    if (!b$.bot.get(room.id)?.enabled || !it || it.room_id !== room.id || it.kind !== 'macro' || !it.enabled) throw new HttpError(409, 'room_macro_off', 'errors.room_macro_off');
    if (it.mode === 'agent') {
      if (raw.rev !== it.rev) throw new HttpError(409, 'room_macro_changed', 'errors.room_macro_changed', { rev: it.rev });
      if (!aiMentions.includes(user.id)) throw new HttpError(400, 'room_macro_needs_bot', 'errors.room_macro_needs_bot');
      return { meta: { item: it.id, rev: it.rev }, reply: false };
    }
    return { meta: { item: it.id }, reply: true };
  }
  /** 문구 매크로의 답(사람 글을 넣은 다음, 같은 트랜잭션). 새 봇 글 번호를 돌려줘요(알림은 부르는 쪽이 함께 보냄). */
  function macroReply(room, user, messageId, itemId) {
    const it = b$.item.get(itemId);
    return postLine(room, user, 'macro', it, { replyTo: messageId });
  }

  function routes(R, T) {
    return [
      R('GET', '/api/rooms/(\\d+)/bot', (req, b, [id]) => {
        const { user, room } = channelOf(req, id);
        return stateOut(room, user);
      }),
      R('PATCH', '/api/rooms/(\\d+)/bot', T((req, b, [id]) => {
        const { user, room } = managerOf(req, id);
        const row = b$.bot.get(room.id);
        if (b.baseRev !== undefined && b.baseRev !== (row?.rev || 0)) throw new HttpError(409, 'room_bot_stale', 'errors.room_bot_stale', { rev: row?.rev || 0 });
        const on = flag(b.on, row?.enabled ?? 0);
        let name = row?.name || '';
        if (b.name !== undefined) {
          if (typeof b.name !== 'string' || /[\r\n\u2028\u2029]/.test(b.name)) throw new HttpError(400, 'bad_room_bot_name', 'errors.bad_room_bot_name', undefined, { max: ROOM_BOT_NAME_MAX });
          name = b.name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
          if (name.length > ROOM_BOT_NAME_MAX) throw new HttpError(400, 'bad_room_bot_name', 'errors.bad_room_bot_name', undefined, { max: ROOM_BOT_NAME_MAX });
        }
        if (!row || on !== row.enabled || name !== row.name) {
          b$.putBot.run(room.id, on, name, user.id, now());
          broadcastRoom(room.id, 'room.bot.changed', { rev: b$.bot.get(room.id).rev });
        }
        return stateOut(room, user);
      })),
      R('POST', '/api/rooms/(\\d+)/bot/items', T((req, b, [id]) => {
        const { user, room } = managerOf(req, id);
        if (!KINDS.includes(b.kind)) throw bad();
        const mode = b.mode === undefined ? 'text' : b.mode;
        if (!MODES.includes(mode) || (b.kind !== 'macro' && mode !== 'text')) throw bad();
        if (b.kind === 'macro') {
          if (b$.macroCount.get(room.id).n >= ROOM_MACROS_MAX) throw new HttpError(409, 'too_many_room_macros', 'errors.too_many_room_macros', undefined, { max: ROOM_MACROS_MAX });
        } else if (b$.itemOfKind.get(room.id, b.kind)) throw new HttpError(409, 'room_bot_item_exists', 'errors.room_bot_item_exists');
        const sealed = sealedValue(b.sealed, ROOM_BOT_SEALED_MAX);
        const keyVersion = currentKey(room.id, b.keyVersion);
        const t = now();
        const iid = Number(b$.insert.run(room.id, b.kind, mode, flag(b.on, 1), sealed, keyVersion, user.id, sortOf(b.sort, 0), user.id, user.id, t, t).lastInsertRowid);
        changed(room, user);
        return { item: itemOut(b$.item.get(iid)), ...stateOut(room, user) };
      })),
      R('PATCH', '/api/rooms/(\\d+)/bot/items/(\\d+)', T((req, b, [id, iid]) => {
        const { user, room } = managerOf(req, id);
        const it = ownItem(room, iid);
        if (!Number.isSafeInteger(b.baseRev) || b.baseRev < 1) throw bad();
        if (b.baseRev !== it.rev) throw new HttpError(409, 'room_bot_stale', 'errors.room_bot_stale', { rev: it.rev });
        const mode = b.mode === undefined ? it.mode : b.mode;
        if (!MODES.includes(mode) || (it.kind !== 'macro' && mode !== 'text')) throw bad();
        let sealed = it.sealed, keyVersion = it.key_version, sealedBy = it.sealed_by;
        if (b.sealed !== undefined) {
          sealed = sealedValue(b.sealed, ROOM_BOT_SEALED_MAX);
          keyVersion = currentKey(room.id, b.keyVersion);
          sealedBy = user.id;
        }
        b$.update.run(mode, flag(b.on, it.enabled), sealed, keyVersion, sealedBy, sortOf(b.sort, it.sort), user.id, now(), it.id);
        changed(room, user);
        return { item: itemOut(b$.item.get(it.id)), ...stateOut(room, user) };
      })),
      R('DELETE', '/api/rooms/(\\d+)/bot/items/(\\d+)', T((req, b, [id, iid]) => {
        const { user, room } = managerOf(req, id);
        b$.remove.run(ownItem(room, iid).id);
        changed(room, user);
        return stateOut(room, user);
      })),
    ];
  }

  return { routes, onJoin, onLeave, checkMacro, macroReply };
}
