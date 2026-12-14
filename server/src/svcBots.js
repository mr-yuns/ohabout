// 서비스 봇 v2 서버 모델(서비스 봇 설계안 2.1·3·6.2·7.5절, 9절 PR 1). 표는 db.js migrateSvcBots 에 있어요.
// 봇은 계정이 아니에요: 주인 Mac 이 주인 계정으로 잠가 올린 글에 서버가 확인한 표지(meta.svcBot)를 붙여 봇 이름으로 보여요.
// 기능 표지: createRoomServer({ serviceBots }) (운영 설정 ROOM_SERVICE_BOTS=1, 기본 꺼짐). 꺼져 있으면 아래 경로는 모두 404 이고 /api/me 의 features 에 serviceBots 가 없어요.
//
// API(사람 계정만. 옛 토큰 봇은 403)
//   GET    /api/svc-bots                              내 봇 목록(지운 봇 빼고)
//   POST   /api/svc-bots { name, handle, hostDevice, whoCanAsk?, askList? }   만들기(주인 = 나). 목적·지시는 만든 뒤 PATCH 의 sealed 로
//   GET    /api/svc-bots/:id                          내 봇 하나(주인만. 남에게는 없는 봇과 같은 404)
//   PATCH  /api/svc-bots/:id { name?, handle?, hostDevice?, state?, whoCanAsk?, askList?, sealed?, baseRev? }
//                                                     sealed 는 내 열쇠로 잠근 값("s1.svcbot.<baseRev + 1>.", 키 svcbot:<봇>)만. 판이 다르면 409 stale(detail 에 지금 값)
//   DELETE /api/svc-bots/:id                          지우기: 모든 방에서 빼고(안내 줄), 기다리던 요청을 지우고, 돌던 실행은 cancelled
//   PUT    /api/svc-bots/:id/photo { photo }          사진(빈 값이면 지움). GET 은 주인과 봇이 놓인 방의 구성원만
//   GET    /api/rooms/:r/svc-bots                     그 방에 놓인 봇(구성원 누구나) + 진행 중인 실행(카드의 "기다리는 중")
//   PUT    /api/rooms/:r/svc-bots/mine { botId }      내 봇 두기·바꾸기(방마다 사람당 1개. 이미 다른 내 봇이 있으면 바꿈)
//   DELETE /api/rooms/:r/svc-bots/:botId              빼기: 주인과 그 방 구성원(다이렉트 메시지 상대 포함) 누구나. 남이 빼면 주인에게 알림(svc_bot_removed)
//   POST   /api/svc-bots/inbox/claim { device, max? } 주인 Mac(봇의 실행 Mac = hostDevice)이 기다리는 요청을 받아 가요. 임대 10분, 봇마다 한 번에 1개
//                                                     items[].leaseToken: 받을 때마다 새로 만드는 임대 토큰(보안 검토 4번 계약). 아래 연장·끝·돌려놓기,
//                                                     PATCH /runs/:run, 원본 답(/runs/:run/reply·local-reply)은 body.leaseToken 이 이 값이어야 해요(아니면 409 lease_lost)
//   POST   /api/svc-bots/inbox/:i/lease { device, leaseToken }    임대 연장(실행하는 동안 30초마다)
//   POST   /api/svc-bots/inbox/:i/ack { device, leaseToken, result: 'done'|'failed'|'cancelled', error?, platform?, usage?, summary? }
//                                                     끝: 요청 줄(봉한 본문)을 지우고 실행을 끝냄. 임대가 끝나 다시 줄 섰어도 아직 아무도 받지 않았으면 같은 토큰으로 끝낼 수 있어요
//   POST   /api/svc-bots/inbox/:i/release { device, leaseToken }  받은 요청을 돌려놓기(Mac 을 끌 때. 시도 수에 세지 않음, 토큰은 지움)
//   POST   /api/svc-bots/inbox/:i/retry               만료·실패한 요청 다시 보내기(주인, 봉한 채 7일 동안)
//   GET    /api/svc-bots/:id/inbox                    기다리는 요청 목록(본문 없이)
//   GET    /api/svc-bots/:id/runs?before=&limit=      실행 기록(summary: 실행 Mac 이 잠근 요약)
//   PATCH  /api/svc-bots/runs/:run { leaseToken, state?: 'running'|'needs_owner', cardMessageId?, platform? }  실행 Mac 이 진행 상태·진행 카드를 알림(그 요청을 쥔 임대 토큰)
//   POST   /api/svc-bots/runs/:run/marks { key, value }  주인이 끝난 실행에 다는 표시(PR 13, 내용 없음): 둘러보기 제안 s0~s9 = asked·dismissed,
//                                                     기억 정리 reverted = true(실행 Mac 이 되돌린 뒤). 실행 목록의 marks 로 Mac·폰이 같은 것을 봐요
//   진행 카드 고치기: PATCH /api/rooms/:r/messages/:m { body, svcDevice, svcLease } — 봇 글은 고칠 수 없지만, 실행 Mac(임대를 쥔 기기·임대 토큰)이 도는 실행의 카드만은 고쳐요(cardEditable)
//   GET    /api/svc-bots/:id/audit?before=&limit=     감사 기록(본문 없음, 90일)
// 트리거·웹훅 받기·예약 평가는 svcTriggers.js(attach 로 붙임)예요.
// 글 쓰기(server.js postMessage)
//   meta.svcMentions [봇 번호]: 사람이 쓴 글에서 그 방에 놓인 봇 부르기. 부를 수 없는 사람이면 403 svc_bot_not_allowed(글도 올리지 않음).
//                               멈춘 봇·멈춘 멘션 트리거(svcTriggers.js)는 글만 올리고 요청을 만들지 않아요(감사 기록 skip).
//   meta.svcBot { id, run? }  : 봇 결과 글(asAi). 글쓴이 = 봇 주인 && 봇이 그 방에 놓여 있어야 해요(아니면 400 bad_svc_bot).
//                               서버가 { id, name } 으로 다시 쓰고, 남이 부른 실행이면 svcAskedBy(부른 사람)를 채워요.
// 실시간 알림: 주인에게 { type: 'svc.changed', botId } · { type: 'svc.inbox', botId }(새 요청), 방 구성원에게 event 'svc.placed'(놓인 봇이 바뀜) · 'svc.run'(실행 상태)
// 정리: 주인이 방을 나가면 그 방의 주인 봇만 빠지고(안내 줄 left), 방이 비면 모두 빠져요. 방을 지우면 배치·그 방 요청을 지우고,
//       계정을 지우면 봇을 모두 지워요(놓였던 방에는 svc.placed 만 알림).
import crypto from 'node:crypto';
import { serviceBotNote } from './roomTerms.mjs';
import { sealInbox } from './svcSeal.js';

export const SVC_NAME_MAX = 30;
export const SVC_HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/; // 영문 소문자·숫자·-, 3~30자
const HANDLE_RESERVED = new Set(['all', 'here', 'ohabout', 'channel', 'everyone']);
export const SVC_WHO = ['me', 'room', 'list'];
export const SVC_ASK_LIST_MAX = 100;
export const SVC_SEALED_MAX = 256 * 1024;
export const SVC_INBOX_TTL_MS = 24 * 3600e3; // 주인 Mac 이 꺼져 있을 때 기다리는 시간(결정 3)
export const SVC_LEASE_MS = 10 * 60e3; // 받아 간 요청의 임대(Mac 이 30초마다 연장)
export const SVC_TRIES_MAX = 3; // 임대가 끝나 다시 줄 세우는 것은 3번까지
export const SVC_KEEP_ENDED_MS = 7 * 24 * 3600e3; // 만료·실패한 요청을 봉한 채 두는 시간([다시 보내기], 결정 28)
export const SVC_AUDIT_MS = 90 * 24 * 3600e3;
export const SVC_RUNS_KEEP_MS = 90 * 24 * 3600e3;
const MENTIONS_MAX = 5;
const DEVICE_MAX = 100;
const INBOX_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const SVC_ASK_MAX = 256 * 1024; // 봇 대화 한 번의 봉한 본문(글자 수)
const SVC_ASK_SKEW_MS = 10 * 60e3; // 봉한 시각과 받은 시각의 차이 허용 범위
const RUN_STATES_FROM_MAC = ['running', 'needs_owner'];
const ACK_RESULTS = { done: 'done', failed: 'failed', cancelled: 'cancelled' };
const ERROR_RE = /^[a-z][a-z0-9_]{0,39}$/;
const PLATFORM_RE = /^[a-z][a-z0-9-]{0,39}$/;

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
const nameKeyOf = (name) => String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function createSvcBots(d) {
  const {
    db, clock, now, HttpError, auth, enabled, visibleRoom, requireMember, requireWritable, q, memberIds,
    broadcastRoom, broadcastMessage, messageOut, sendTo, notifyUser, queuePush = () => {}, canSee, hit, PHOTO_MAX, PHOTO_RE,
  } = d;
  const s$ = {
    bot: db.prepare('SELECT * FROM svc_bots WHERE id = ? AND deleted_at IS NULL'),
    mine: db.prepare('SELECT * FROM svc_bots WHERE owner_id = ? AND deleted_at IS NULL ORDER BY id'),
    byHandle: db.prepare('SELECT id FROM svc_bots WHERE handle = ? AND deleted_at IS NULL'),
    byName: db.prepare('SELECT id FROM svc_bots WHERE owner_id = ? AND name_key = ? AND deleted_at IS NULL'),
    insert: db.prepare(`INSERT INTO svc_bots (owner_id, name, name_key, handle, host_device, who_can_ask, ask_list, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`UPDATE svc_bots SET name = ?, name_key = ?, handle = ?, host_device = ?, state = ?, who_can_ask = ?, ask_list = ?, sealed = ?, rev = ?, ext_ask_list = ?, ext_unknown = ?, updated_at = ?
      WHERE id = ?`),
    setPhoto: db.prepare('UPDATE svc_bots SET photo = ?, photo_v = photo_v + 1, updated_at = ? WHERE id = ?'),
    remove: db.prepare('UPDATE svc_bots SET deleted_at = ?, photo = \'\', sealed = \'\', updated_at = ? WHERE id = ?'),
    place: db.prepare('SELECT * FROM svc_bot_places WHERE bot_id = ? AND room_id = ?'),
    placeOfOwner: db.prepare('SELECT * FROM svc_bot_places WHERE room_id = ? AND owner_id = ?'),
    placesOfBot: db.prepare('SELECT * FROM svc_bot_places WHERE bot_id = ? ORDER BY room_id'),
    placesOfRoom: db.prepare(`SELECT p.*, b.name, b.name_key, b.handle, b.photo_v, b.state, b.who_can_ask, b.ask_list, u.name AS owner_name
      FROM svc_bot_places p JOIN svc_bots b ON b.id = p.bot_id JOIN users u ON u.id = p.owner_id WHERE p.room_id = ? AND b.deleted_at IS NULL ORDER BY p.placed_at, p.bot_id`),
    placesOfOwner: db.prepare('SELECT p.*, b.name FROM svc_bot_places p JOIN svc_bots b ON b.id = p.bot_id WHERE p.owner_id = ?'),
    addPlace: db.prepare('INSERT INTO svc_bot_places (bot_id, room_id, owner_id, placed_by, placed_at) VALUES (?, ?, ?, ?, ?)'),
    dropPlace: db.prepare('DELETE FROM svc_bot_places WHERE bot_id = ? AND room_id = ?'),
    dropRoomPlaces: db.prepare('DELETE FROM svc_bot_places WHERE room_id = ?'),
    addInbox: db.prepare(`INSERT INTO svc_bot_inbox (id, bot_id, owner_id, trigger_id, kind, source, room_id, message_id, asker_id, sealed_payload, state, created_at, expires_at, ext_ref, ext_asker, cap, depth)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`),
    inbox: db.prepare('SELECT * FROM svc_bot_inbox WHERE id = ?'),
    inboxOfBot: db.prepare("SELECT * FROM svc_bot_inbox WHERE bot_id = ? ORDER BY created_at, rowid"),
    queuedFor: db.prepare(`SELECT i.* FROM svc_bot_inbox i JOIN svc_bots b ON b.id = i.bot_id
      WHERE i.owner_id = ? AND i.state = 'queued' AND b.deleted_at IS NULL AND b.host_device = ? ORDER BY i.created_at, i.rowid`),
    claimedBots: db.prepare("SELECT DISTINCT bot_id FROM svc_bot_inbox WHERE owner_id = ? AND state = 'claimed'"),
    // 임대 토큰(lease_token): 받을 때마다 새로 만들어요. 임대가 끝나 다시 줄 세울 때는 토큰·기기를 남겨 두어, 아직 아무도 다시 받지 않았으면
    // 늦게 온 같은 토큰의 끝(ack)을 받아요. 돌려놓기(release)·다시 보내기(retry)·끝남은 토큰을 지워요.
    claim: db.prepare("UPDATE svc_bot_inbox SET state = 'claimed', lease_until = ?, lease_device = ?, lease_token = ?, tries = tries + 1 WHERE id = ? AND state = 'queued'"),
    lease: db.prepare('UPDATE svc_bot_inbox SET lease_until = ? WHERE id = ?'),
    requeue: db.prepare("UPDATE svc_bot_inbox SET state = 'queued', lease_until = NULL, tries = ? WHERE id = ?"),
    release: db.prepare("UPDATE svc_bot_inbox SET state = 'queued', lease_until = NULL, lease_device = NULL, lease_token = NULL, tries = ? WHERE id = ?"),
    retry: db.prepare("UPDATE svc_bot_inbox SET state = 'queued', lease_until = NULL, lease_device = NULL, lease_token = NULL, tries = 0, ended_at = NULL, expires_at = ? WHERE id = ?"),
    endInbox: db.prepare('UPDATE svc_bot_inbox SET state = ?, lease_until = NULL, lease_device = NULL, lease_token = NULL, ended_at = ? WHERE id = ?'),
    dropInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE id = ?'),
    dropBotInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE bot_id = ?'),
    dropRoomInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE room_id = ?'),
    dropBotRoomInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE bot_id = ? AND room_id = ?'),
    leaseOver: db.prepare("SELECT * FROM svc_bot_inbox WHERE state = 'claimed' AND lease_until < ?"),
    // 24시간 만료는 줄 서 있는 요청만(받아 가 도는 중인 요청은 임대가 끝나야 다시 줄 서고, 그때부터 만료를 봐요)
    ttlOver: db.prepare("SELECT * FROM svc_bot_inbox WHERE state = 'queued' AND expires_at < ?"),
    purgeInbox: db.prepare("DELETE FROM svc_bot_inbox WHERE state IN ('expired', 'failed') AND ended_at < ?"),
    addRun: db.prepare(`INSERT INTO svc_bot_runs (bot_id, owner_id, inbox_id, trigger_id, kind, room_id, asker_id, state, created_at, source, ext_ref, depth)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting_mac', ?, ?, ?, ?)`),
    run: db.prepare('SELECT * FROM svc_bot_runs WHERE id = ?'),
    runOfInbox: db.prepare("SELECT * FROM svc_bot_runs WHERE inbox_id = ? ORDER BY id DESC LIMIT 1"),
    runsOfBot: db.prepare('SELECT * FROM svc_bot_runs WHERE bot_id = ? AND id < ? ORDER BY id DESC LIMIT ?'),
    liveRunsOfRoom: db.prepare("SELECT r.*, i.expires_at FROM svc_bot_runs r LEFT JOIN svc_bot_inbox i ON i.id = r.inbox_id WHERE r.room_id = ? AND r.state IN ('waiting_mac', 'running', 'needs_owner') ORDER BY r.id"),
    liveRunsOfBot: db.prepare("SELECT * FROM svc_bot_runs WHERE bot_id = ? AND state IN ('waiting_mac', 'running', 'needs_owner')"),
    liveRunsOfBotRoom: db.prepare("SELECT * FROM svc_bot_runs WHERE bot_id = ? AND room_id = ? AND state IN ('waiting_mac', 'running', 'needs_owner')"),
    setRun: db.prepare('UPDATE svc_bot_runs SET state = ?, error = ?, started_at = COALESCE(?, started_at), ended_at = ? WHERE id = ?'),
    endRun: db.prepare('UPDATE svc_bot_runs SET state = ?, error = ?, platform = ?, usage = ?, sealed_summary = ?, ended_at = ? WHERE id = ?'),
    markRun: db.prepare('UPDATE svc_bot_runs SET state = ?, card_message_id = ?, platform = ? WHERE id = ?'),
    setMarks: db.prepare('UPDATE svc_bot_runs SET marks = ? WHERE id = ?'),
    forgetRoomRuns: db.prepare('UPDATE svc_bot_runs SET room_id = NULL, card_message_id = NULL WHERE room_id = ?'),
    purgeRuns: db.prepare("DELETE FROM svc_bot_runs WHERE state IN ('done', 'failed', 'cancelled') AND ended_at < ?"),
    audit: db.prepare('INSERT INTO svc_bot_audit (bot_id, owner_id, at, actor_id, action, source, ext_id, room_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    auditOf: db.prepare('SELECT * FROM svc_bot_audit WHERE bot_id = ? AND id < ? ORDER BY id DESC LIMIT ?'),
    purgeAudit: db.prepare('DELETE FROM svc_bot_audit WHERE at < ?'),
    note: db.prepare(`INSERT INTO messages (room_id, kind, author_id, author_is_ai, author_role, target_user_id, parent_id, body, key_version, meta, created_at, thread_id)
      VALUES (?, 'system', ?, 0, '', NULL, NULL, ?, 0, ?, ?, NULL)`),
  };

  let trig = null; // svcTriggers.js(attach): 봇을 지우거나 방에서 뺄 때 트리거도 맞춰요
  let ext = null; // svcConnect.js(attachConnect): 외부 허용 목록 모양·봇을 지울 때 봇 연결·정리
  const off = () => new HttpError(404, 'not_found', 'errors.not_found');
  const noBot = () => new HttpError(404, 'no_svc_bot', 'errors.no_svc_bot');
  // 기능 표지가 꺼져 있으면 경로가 없는 것과 같아요.
  function person(req) {
    if (!enabled) throw off();
    return auth(req);
  }
  function writer(req) {
    const user = person(req);
    hit(`svc:${user.id}`, 240, 'errors.too_fast_20');
    return user;
  }
  // 주인만: 남의 봇은 없는 봇과 같은 답(번호로 남의 봇이 있는지 알 수 없게)
  function ownBot(user, id) {
    const bot = s$.bot.get(Number(id));
    if (!bot || bot.owner_id !== user.id) throw noBot();
    return bot;
  }
  function deviceOf(v) {
    if (typeof v !== 'string' || !v.trim() || v.length > DEVICE_MAX) throw new HttpError(400, 'bad_device', 'errors.bad_device_2');
    return v;
  }

  function audit(bot, action, { actor = null, room = null, source = '', extId = '', detail = '' } = {}) {
    s$.audit.run(bot.id, bot.owner_id, clock(), actor, action, source, String(extId).slice(0, 100), room, String(detail).slice(0, 200));
  }
  // 로그인 없는 받기 주소의 거절 기록(서명 틀림 등)은 봇·종류마다 1분에 한 줄(보안 검토 7번: 번호를 맞혀 감사 기록을 끝없이 늘려 진짜 기록을 덮지 못하게)
  const auditGate = new Map(); // `${봇}|${action}|${kind}` → 마지막으로 적은 시각
  function auditThrottled(bot, action, opts = {}, kind = '', gapMs = 60e3) {
    const key = `${bot.id}|${action}|${kind}`;
    const t = clock();
    const last = auditGate.get(key);
    if (last !== undefined && t - last < gapMs) return false;
    auditGate.set(key, t);
    if (auditGate.size > 10000) for (const [k, at] of auditGate) if (t - at >= gapMs) auditGate.delete(k);
    audit(bot, action, opts);
    return true;
  }
  const askListOf = (bot) => json(bot.ask_list, []);
  // 이 사람이 이 방에서 봇을 부를 수 있는지(설계안 6.2): 주인은 늘, 'room' 은 그 방 구성원, 'list' 는 고른 사람
  function canAsk(bot, userId, roomId) {
    if (bot.owner_id === userId) return true;
    if (bot.who_can_ask === 'room') return roomId != null && memberIds(roomId).has(userId);
    if (bot.who_can_ask === 'list') return askListOf(bot).includes(userId);
    return false;
  }

  function botOut(bot) {
    return {
      id: bot.id, name: bot.name, handle: bot.handle, ownerId: bot.owner_id, photoV: bot.photo ? bot.photo_v : 0, hostDevice: bot.host_device, state: bot.state,
      whoCanAsk: bot.who_can_ask, askList: askListOf(bot), extAskList: json(bot.ext_ask_list || '[]', []), extUnknown: bot.ext_unknown || 'note',
      sealed: bot.sealed, rev: bot.rev, createdAt: iso(bot.created_at), updatedAt: iso(bot.updated_at),
      places: s$.placesOfBot.all(bot.id).map((p) => ({ roomId: p.room_id, placedAt: iso(p.placed_at) })),
    };
  }
  function runOut(r) {
    return {
      id: r.id, botId: r.bot_id, triggerId: r.trigger_id ?? null, kind: r.kind, roomId: r.room_id, askerId: r.asker_id, cardMessageId: r.card_message_id, state: r.state, error: r.error,
      platform: r.platform, usage: json(r.usage, {}), createdAt: iso(r.created_at), startedAt: iso(r.started_at), endedAt: iso(r.ended_at),
      // 외부 출처 실행(PR 8): 출처 칩(공급자·짧은 곳·원본 주소)과 원본 답 상태(''·sending·sent·failed)
      ...(r.ext_ref ? { source: r.source, ext: extRefOut(r.ext_ref), extReply: r.ext_reply || '', ...(r.ext_reply_error ? { extReplyError: r.ext_reply_error } : {}), depth: r.depth || 0 } : {}),
      ...(r.expires_at !== undefined ? { expiresAt: iso(r.expires_at) } : {}),
    };
  }
  function inboxOut(i, { payload = false } = {}) {
    const run = s$.runOfInbox.get(i.id);
    return {
      id: i.id, botId: i.bot_id, triggerId: i.trigger_id, kind: i.kind, source: i.source, roomId: i.room_id, messageId: i.message_id, askerId: i.asker_id,
      state: i.state, tries: i.tries, createdAt: iso(i.created_at), expiresAt: iso(i.expires_at), leaseUntil: iso(i.lease_until), runId: run?.id ?? null,
      ...(i.ext_ref ? { ext: extRefOut(i.ext_ref), extAsker: json(i.ext_asker || '{}', {}), cap: i.cap || '', depth: i.depth || 0 } : {}),
      ...(payload ? { sealedPayload: i.sealed_payload, leaseToken: i.lease_token } : {}),
    };
  }
  // 답할 곳(평문 ext_ref)에서 화면에 보일 것만: 짧은 곳·그 이름표를 다시 그릴 재료(l10n, refOut 이 거른 것)·원본 주소·스레드(연결 번호·글 번호는 빼요)
  const extRefOut = (text) => { const r = json(text, {}); return { label: r.label || '', ...(r.l10n ? { l10n: r.l10n } : {}), ...(r.url ? { url: r.url } : {}), thread: r.thread || '' }; };
  const changed = (bot) => sendTo(bot.owner_id, { type: 'svc.changed', botId: bot.id });
  const runChanged = (r) => { if (r.room_id && q.room.get(r.room_id)) broadcastRoom(r.room_id, 'svc.run', runOut(s$.run.get(r.id))); sendTo(r.owner_id, { type: 'svc.run', run: runOut(s$.run.get(r.id)) }); };

  // ---------- 이름·핸들

  function cleanName(v) {
    const name = typeof v === 'string' ? v.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
    if (!name || [...name].length > SVC_NAME_MAX || /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿@]/.test(name)) {
      throw new HttpError(400, 'bad_svc_bot_name', 'errors.bad_svc_bot_name', undefined, { svcNameMax: SVC_NAME_MAX });
    }
    return name;
  }
  function cleanHandle(v) {
    if (typeof v !== 'string' || !SVC_HANDLE_RE.test(v) || v.includes('--') || HANDLE_RESERVED.has(v)) {
      throw new HttpError(400, 'bad_svc_bot_handle', 'errors.bad_svc_bot_handle');
    }
    return v;
  }
  function cleanAskList(user, v) {
    if (!Array.isArray(v) || v.length > SVC_ASK_LIST_MAX || v.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      throw new HttpError(400, 'bad_ask_list', 'errors.bad_ask_list', undefined, { svcAskListMax: SVC_ASK_LIST_MAX });
    }
    const ids = [...new Set(v)].filter((id) => id !== user.id);
    if (ids.some((id) => q.userById.get(id)?.status !== 'active' || !canSee(user, id))) throw new HttpError(400, 'bad_ask_list', 'errors.bad_ask_list_2');
    return ids;
  }
  // 이 방에서 봇 이름이 사람·사람의 봇(별칭·"○○님의 봇")·다른 서비스 봇 이름과 겹치는지(@이름 멘션이 둘을 함께 부르지 않게)
  function nameFree(roomId, nameKey, botId) {
    const clash = q.members.all(roomId).some((m) => m.user_status !== 'deleted' && (nameKeyOf(m.name) === nameKey
      || (m.bot_alias && nameKeyOf(m.bot_alias) === nameKey) || nameKeyOf(`${m.name}님의 봇`) === nameKey)) // hangul-ok: 저장하는 기본 봇 이름 검사(데이터)
      || s$.placesOfRoom.all(roomId).some((p) => p.bot_id !== botId && p.name_key === nameKey);
    if (clash) throw new HttpError(409, 'svc_bot_name_taken', 'errors.svc_bot_name_taken');
  }
  function ownNameFree(ownerId, nameKey, botId = 0) {
    const row = s$.byName.get(ownerId, nameKey);
    if (row && row.id !== botId) throw new HttpError(409, 'svc_bot_name_taken', 'errors.svc_bot_name_taken_2');
  }
  function handleFree(handle, botId = 0) {
    const row = s$.byHandle.get(handle);
    if (row && row.id !== botId) throw new HttpError(409, 'svc_bot_handle_taken', 'errors.svc_bot_handle_taken');
  }

  // ---------- 방 안내 줄·배치

  function note(roomId, actorId, meta) {
    const full = { event: 'service_bot', ...meta };
    const r = s$.note.run(roomId, actorId, serviceBotNote(full).text, JSON.stringify(full), now());
    broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
  }
  const botRef = (bot) => ({ id: bot.id, name: bot.name });
  const ownerRef = (bot) => ({ id: bot.owner_id, name: q.userById.get(bot.owner_id)?.name || '' });
  const placedChanged = (roomId) => broadcastRoom(roomId, 'svc.placed', { roomId });
  // 배치 줄 하나를 지워요: 그 방에서 기다리던 그 봇의 요청을 지우고, 돌던 실행은 cancelled, 결과를 올릴 방에서도 빼요.
  function unplace(bot, roomId) {
    s$.dropPlace.run(bot.id, roomId);
    trig?.onUnplaced(bot.id, roomId);
    s$.dropBotRoomInbox.run(bot.id, roomId);
    for (const r of s$.liveRunsOfBotRoom.all(bot.id, roomId)) {
      s$.setRun.run('cancelled', 'unplaced', null, clock(), r.id);
      runChanged(r);
    }
  }

  // ---------- 대기열

  /**
   * 요청 하나를 줄 세우고(queued) 실행 줄(waiting_mac)을 만들어요. 주인의 Mac 들에 svc.inbox 를 알려요.
   * payload(웹훅 본문·예약 회차)는 여기서 주인 공개 열쇠로 봉해 sealed_payload 에만 둬요(평문은 DB 에 쓰지 않음, svcSeal.js).
   * 멘션은 payload 가 없어요(Mac 이 그 글을 직접 읽음). 돌려주는 값은 요청 번호와 실행 번호.
   */
  // sealed: 주인 Mac 이 이미 주인 공개 열쇠로 봉한 본문(봇 대화, 서버는 평문을 보지 않음). 그때는 요청 번호(id)도 봉할 때 쓴 값을 써요.
  // ext: 외부 출처(svcConnect.js receive): { ref(답할 곳), asker(외부 사람), cap('safe' = [이번만 실행]은 안전 모드), depth(봇→봇 사슬) }
  function enqueue(bot, { kind, source, triggerId = null, roomId = null, messageId = null, askerId = null, payload, sealed = '', id: givenId = '', ext: x = null }) {
    const id = givenId || crypto.randomBytes(16).toString('base64url');
    const t = clock();
    let sealedPayload = sealed;
    if (!sealed && payload !== undefined) {
      const owner = q.userById.get(bot.owner_id);
      sealedPayload = sealInbox(payload, { userId: owner.id, publicKey: owner.public_key }, { botId: bot.id, inboxId: id, at: t });
    }
    const extRef = x?.ref ? JSON.stringify(x.ref) : '';
    // 큐에 넣을 때 서버가 정한 실행 권한을 보관합니다. 설정을 나중에 바꿔도 이미 받은 작업의 권한은 변하지 않아요.
    const cap = kind === 'webhook' && payload?.action === 'raw' ? 'raw' : x?.cap || '';
    s$.addInbox.run(id, bot.id, bot.owner_id, triggerId, kind, source, roomId, messageId, askerId, sealedPayload, t, t + SVC_INBOX_TTL_MS, extRef, x?.asker ? JSON.stringify(x.asker) : '', cap, x?.depth || 0);
    const run = s$.addRun.run(bot.id, bot.owner_id, id, triggerId, kind, roomId, askerId, t, source, extRef, x?.depth || 0);
    const runId = Number(run.lastInsertRowid);
    sendTo(bot.owner_id, { type: 'svc.inbox', botId: bot.id });
    runChanged(s$.run.get(runId));
    return { id, runId };
  }
  // 임대가 끝난 요청은 다시 줄 세우거나(3번까지) 실패로, 24시간이 지난 요청은 만료로 바꿔요. 만료·실패한 요청은 7일 뒤 지워요.
  function sweep(t = clock()) {
    for (const i of s$.leaseOver.all(t)) {
      const run = s$.runOfInbox.get(i.id);
      if (i.tries >= SVC_TRIES_MAX) {
        s$.endInbox.run('failed', t, i.id);
        if (run) { s$.setRun.run('failed', 'lease', null, t, run.id); runChanged(run); }
        const bot = db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(i.bot_id);
        if (bot) audit(bot, 'run_end', { room: i.room_id, detail: 'failed:lease' });
      } else {
        s$.requeue.run(i.tries, i.id);
        if (run) { s$.setRun.run('waiting_mac', '', null, null, run.id); runChanged(run); }
        sendTo(i.owner_id, { type: 'svc.inbox', botId: i.bot_id });
      }
    }
    const expired = new Map();
    for (const i of s$.ttlOver.all(t)) {
      s$.endInbox.run('expired', t, i.id);
      const run = s$.runOfInbox.get(i.id);
      if (run) { s$.setRun.run('failed', 'expired', null, t, run.id); runChanged(run); }
      const bot = db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(i.bot_id);
      if (bot) {
        audit(bot, 'run_end', { room: i.room_id, detail: 'failed:expired' });
        if (!bot.deleted_at) expired.set(bot.id, bot);
      }
    }
    // 주인 알림은 봇마다 한 번(같은 때 여러 요청이 만료돼도)
    for (const bot of expired.values()) notifyUser(bot.owner_id, 'svc_run_expired', { botId: bot.id, botName: bot.name });
    s$.purgeInbox.run(t - SVC_KEEP_ENDED_MS);
    s$.purgeRuns.run(t - SVC_RUNS_KEEP_MS);
    s$.purgeAudit.run(t - SVC_AUDIT_MS);
    ext?.sweep(t);
  }

  // ---------- 글 쓰기에서 부르는 확인

  /** 사람이 쓴 글의 meta.svcMentions 확인: 그 방에 놓인 봇이고 부를 수 있는 사람이어야 해요. 확인한 봇 번호들을 돌려줘요. */
  function checkMentions(roomId, user, raw) {
    if (!enabled) throw new HttpError(400, 'svc_bots_off', 'errors.svc_bots_off');
    if (!Array.isArray(raw) || !raw.length || raw.length > MENTIONS_MAX || raw.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      throw new HttpError(400, 'bad_svc_mentions', 'errors.bad_svc_mentions_2', undefined, { mentionsMax: MENTIONS_MAX });
    }
    const ids = [...new Set(raw)];
    for (const id of ids) {
      const bot = s$.bot.get(id);
      if (!bot || !s$.place.get(id, roomId)) throw new HttpError(400, 'svc_bot_not_placed', 'errors.svc_bot_not_placed');
      if (!canAsk(bot, user.id, roomId)) {
        const owner = q.userById.get(bot.owner_id)?.name || '';
        throw new HttpError(403, 'svc_bot_not_allowed', 'errors.svc_bot_not_allowed', { botId: bot.id }, { name: bot.name, owner });
      }
    }
    return ids;
  }
  /** 글을 저장한 뒤(같은 트랜잭션): 부른 봇마다 요청을 줄 세워요. 멈춘 봇은 감사 기록만 남겨요. */
  function enqueueMentions(roomId, messageId, user, ids) {
    for (const id of ids) {
      const bot = s$.bot.get(id);
      if (!bot) continue;
      const mention = trig?.mentionOf(bot.id);
      if (bot.state !== 'on' || mention?.state === 'paused') { audit(bot, 'skip', { actor: user.id, room: roomId, source: 'ohabout', extId: messageId, detail: 'paused' }); continue; }
      enqueue(bot, { kind: 'mention', source: 'ohabout', triggerId: mention?.id ?? null, roomId, messageId, askerId: user.id });
      audit(bot, 'mention', { actor: user.id, room: roomId, source: 'ohabout', extId: messageId });
    }
  }
  /**
   * 봇 결과 글의 meta.svcBot 확인(설계안 2.3 가): 글쓴이 = 봇 주인 && 봇이 그 방에 놓임. 맞으면 서버가 채울 meta 조각을 돌려줘요.
   * run 을 주면 그 봇·그 방의 실행이어야 하고, 남이 부른 실행이면 svcAskedBy 를 채워요(앱이 보낸 svcAskedBy 는 같은 값일 때만 받음).
   */
  // 개인 봇을 쉬게 한 대화에서도 원문 전달로 받은 웹훅 한 건은 지정된 채널에 올릴 수 있어요.
  // 일반 대화·AI 호출·파일·멘션 등 다른 동작은 허용하지 않습니다. 같은 clientId는 메시지 작성 영수증에서 중복 제거해요.
  function rawResultAllowed(roomId, user, input) {
    const marker = input.meta?.svcBot;
    if (!marker || input.kind !== 'chat' || !Number.isSafeInteger(marker.run) || input.clientId !== `svc-raw-${marker.run}`) return false;
    if (!Object.keys(input).every(key => ['kind', 'asAi', 'body', 'keyVersion', 'clientId', 'meta', 'mentions', 'svcRawLease'].includes(key))
        || Object.keys(input.meta).length !== 1 || !Object.keys(marker).every(key => key === 'id' || key === 'run')
        || !Array.isArray(input.mentions) || input.mentions.length) return false;
    const run = s$.run.get(marker.run);
    const bot = s$.bot.get(marker.id);
    if (!run || !bot || run.kind !== 'webhook' || run.state !== 'running' || bot.state !== 'on' || bot.owner_id !== user.id
        || run.bot_id !== bot.id || run.room_id !== roomId || !s$.place.get(bot.id, roomId)) return false;
    const item = runLease(run, input.svcRawLease);
    return item.cap === 'raw' && item.lease_device === bot.host_device;
  }

  function checkPost(roomId, user, raw, askedBy) {
    if (!enabled) throw new HttpError(400, 'svc_bots_off', 'errors.svc_bots_off');
    const bad = () => new HttpError(400, 'bad_svc_bot', 'errors.bad_svc_bot_2');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Number.isSafeInteger(raw.id)) throw bad();
    const bot = s$.bot.get(raw.id);
    if (!bot || bot.owner_id !== user.id || !s$.place.get(bot.id, roomId)) throw bad();
    const out = { svcBot: { id: bot.id, name: bot.name } };
    if (raw.run !== undefined) {
      const run = Number.isSafeInteger(raw.run) ? s$.run.get(raw.run) : null;
      if (!run || run.bot_id !== bot.id || run.room_id !== roomId) throw bad();
      out.svcBot.run = run.id;
      if (run.asker_id && run.asker_id !== user.id) out.svcAskedBy = run.asker_id;
    }
    if (askedBy !== undefined && askedBy !== (out.svcAskedBy ?? null)) throw new HttpError(400, 'bad_svc_asked_by', 'errors.bad_svc_asked_by');
    return out;
  }

  /**
   * 진행 카드 고치기(설계안 7.6, 3단계 규칙): 봇 글(asAi)은 사람이 고칠 수 없지만(ai_not_editable), 실행 Mac 이 지금 쥔 실행의 진행 카드만은 고칠 수 있어요.
   * 모두 맞아야 해요: 글이 meta.svcBot { id, run } 을 단 봇 글 · 봇 주인 = 고치는 사람 · 그 실행의 card_message_id 가 이 글 · 실행이 아직 도는 중(running·needs_owner)
   *   · 그 실행의 요청을 고치는 기기(device)가 임대로 쥐고 있고, 받을 때 돌려준 임대 토큰(lease)도 맞음(fix-review 12: 기기 이름만으로는 다른 Mac·옛 임대가 고칠 수 있어서).
   *   실행이 끝나면(ack) 카드는 다시 고칠 수 없어요.
   */
  function cardEditable(m, user, device, lease) {
    if (!enabled || !m?.author_is_ai || typeof device !== 'string' || !device || device.length > DEVICE_MAX) return false;
    const ref = json(m.meta || '{}', {}).svcBot;
    if (!ref || !Number.isSafeInteger(ref.id) || !Number.isSafeInteger(ref.run)) return false;
    const bot = s$.bot.get(ref.id);
    if (!bot || bot.owner_id !== user.id) return false;
    const run = s$.run.get(ref.run);
    if (!run || run.bot_id !== bot.id || run.owner_id !== user.id || run.card_message_id !== m.id || run.room_id !== m.room_id || !['running', 'needs_owner'].includes(run.state)) return false;
    const i = run.inbox_id ? s$.inbox.get(run.inbox_id) : null;
    return !!i && i.state === 'claimed' && i.lease_device === device && tokenOk(i, lease);
  }

  // ---------- 정리(server.js 가 부름)

  /** 구성원이 방에서 빠진 뒤: 그 사람의 봇은 그 방에서 빠지고(안내 줄 left), 방에 아무도 없으면 남은 봇도 모두 빠져요. */
  function onMemberRemoved(roomId, userId) {
    if (!q.room.get(roomId)) return;
    const mine = s$.placeOfOwner.get(roomId, userId);
    const empty = memberIds(roomId).size === 0;
    if (mine) {
      const bot = db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(mine.bot_id);
      unplace(bot, roomId);
      audit(bot, 'unplace', { actor: userId, room: roomId, detail: 'left' });
      if (!empty) note(roomId, userId, { action: 'left', bot: botRef(bot), owner: ownerRef(bot) });
      changed(bot);
    }
    if (empty) {
      for (const p of s$.placesOfRoom.all(roomId)) {
        const bot = s$.bot.get(p.bot_id);
        unplace(bot, roomId);
        audit(bot, 'unplace', { room: roomId, detail: 'empty' });
        changed(bot);
      }
    }
    if (mine || empty) placedChanged(roomId);
  }
  /** 방을 지우기 전(같은 트랜잭션): 배치 줄과 그 방의 요청을 지우고, 실행 기록에서 방 표시를 지워요. */
  function onRoomDeleted(roomId) {
    for (const p of s$.placesOfRoom.all(roomId)) {
      const bot = s$.bot.get(p.bot_id);
      audit(bot, 'unplace', { room: roomId, detail: 'room_deleted' });
      changed(bot);
    }
    s$.dropRoomPlaces.run(roomId);
    s$.dropRoomInbox.run(roomId);
    db.prepare('UPDATE svc_bot_triggers SET target_room = NULL WHERE target_room = ?').run(roomId);
    db.prepare("UPDATE svc_bot_runs SET state = 'cancelled', error = 'room_deleted', ended_at = ? WHERE room_id = ? AND state IN ('waiting_mac', 'running', 'needs_owner')").run(clock(), roomId);
    s$.forgetRoomRuns.run(roomId);
  }
  /**
   * 계정을 지우기 전: 그 사람의 봇이 놓인 방 번호들(줄 자체는 eraseAccountData 가 지움). 지운 뒤 placedChanged 로 그 방들에 알려요.
   * 안내 줄은 남기지 않아요: 글쓴이가 지운 계정이라 앱이 줄을 가리고, 계정 삭제는 "나갔어요" 줄도 남기지 않는 것과 같게.
   */
  const roomsOfOwner = (userId) => [...new Set(s$.placesOfOwner.all(userId).map((p) => p.room_id))];

  // ---------- 경로

  function routes(R, T) {
    const pageOf = (url) => {
      const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200);
      return { before, limit };
    };
    return [
      R('GET', '/api/svc-bots', (req) => {
        const user = person(req);
        return { bots: s$.mine.all(user.id).map(botOut) };
      }),
      R('POST', '/api/svc-bots', T((req, b) => {
        const user = writer(req);
        const name = cleanName(b.name);
        const handle = cleanHandle(b.handle);
        const hostDevice = deviceOf(b.hostDevice);
        const who = b.whoCanAsk ?? 'me';
        if (!SVC_WHO.includes(who)) throw new HttpError(400, 'bad_who_can_ask', 'errors.bad_who_can_ask');
        const askList = b.askList === undefined ? [] : cleanAskList(user, b.askList);
        ownNameFree(user.id, nameKeyOf(name));
        handleFree(handle);
        const t = clock();
        const id = Number(s$.insert.run(user.id, name, nameKeyOf(name), handle, hostDevice, who, JSON.stringify(askList), t, t).lastInsertRowid);
        const bot = s$.bot.get(id);
        audit(bot, 'create', { actor: user.id });
        changed(bot);
        return { bot: botOut(bot) };
      })),
      R('GET', '/api/svc-bots/(\\d+)', (req, b, [id]) => ({ bot: botOut(ownBot(person(req), id)) })),
      R('PATCH', '/api/svc-bots/(\\d+)', T((req, b, [id]) => {
        const user = writer(req);
        const bot = ownBot(user, id);
        const next = { ...bot };
        if (b.name !== undefined) { next.name = cleanName(b.name); next.name_key = nameKeyOf(next.name); }
        if (b.handle !== undefined) next.handle = cleanHandle(b.handle);
        if (b.hostDevice !== undefined) next.host_device = deviceOf(b.hostDevice);
        if (b.state !== undefined) {
          if (!['on', 'paused'].includes(b.state)) throw new HttpError(400, 'bad_state', 'errors.bad_state_2');
          next.state = b.state;
        }
        if (b.whoCanAsk !== undefined) {
          if (!SVC_WHO.includes(b.whoCanAsk)) throw new HttpError(400, 'bad_who_can_ask', 'errors.bad_who_can_ask');
          next.who_can_ask = b.whoCanAsk;
        }
        if (b.askList !== undefined) next.ask_list = JSON.stringify(cleanAskList(user, b.askList));
        // 외부 허용 목록(GitHub·GitLab 로그인, Slack 사용자, 메일 주소·도메인)과 목록 밖 요청 처리(note: 안내 답 + 내 확인 / ignore: 조용히 버림, 결정 21)
        if (b.extAskList !== undefined) {
          if (!ext) throw new HttpError(400, 'svc_connect_off', 'errors.svc_connect_off');
          next.ext_ask_list = JSON.stringify(ext.cleanExtList(b.extAskList));
        }
        if (b.extUnknown !== undefined) {
          if (!['note', 'ignore'].includes(b.extUnknown)) throw new HttpError(400, 'bad_ext_unknown', 'errors.bad_ext_unknown');
          next.ext_unknown = b.extUnknown;
        }
        if (b.sealed !== undefined) {
          const baseRev = b.baseRev;
          if (!Number.isSafeInteger(baseRev) || baseRev < 0) throw new HttpError(400, 'bad_rev', 'errors.bad_rev');
          const sealed = b.sealed;
          if (typeof sealed !== 'string' || !sealed || sealed.length > SVC_SEALED_MAX) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_5');
          const head = sealed.split('.', 3);
          if (head[0] !== 's1' || sealed.split('.').length !== 10) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_2');
          if (head[1] !== 'svcbot' || head[2] !== String(baseRev + 1)) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_3');
          if (bot.rev !== baseRev) throw new HttpError(409, 'stale', 'errors.stale_3', { rev: bot.rev, sealed: bot.sealed });
          next.sealed = sealed;
          next.rev = baseRev + 1;
        }
        if (next.name_key !== bot.name_key) {
          ownNameFree(user.id, next.name_key, bot.id);
          for (const p of s$.placesOfBot.all(bot.id)) nameFree(p.room_id, next.name_key, bot.id);
        }
        if (next.handle !== bot.handle) handleFree(next.handle, bot.id);
        s$.update.run(next.name, next.name_key, next.handle, next.host_device, next.state, next.who_can_ask, next.ask_list, next.sealed, next.rev, next.ext_ask_list, next.ext_unknown, clock(), bot.id);
        const fields = ['name', 'handle', 'host_device', 'state', 'who_can_ask', 'ask_list', 'sealed', 'ext_ask_list', 'ext_unknown'].filter((k) => next[k] !== bot[k]);
        if (fields.length) audit(bot, 'edit', { actor: user.id, detail: fields.join(',') });
        changed(bot);
        if (['name', 'handle', 'state', 'who_can_ask', 'ask_list'].some((k) => fields.includes(k))) for (const p of s$.placesOfBot.all(bot.id)) placedChanged(p.room_id);
        return { bot: botOut(s$.bot.get(bot.id)) };
      })),
      R('DELETE', '/api/svc-bots/(\\d+)', T((req, b, [id]) => {
        const user = writer(req);
        const bot = ownBot(user, id);
        for (const p of s$.placesOfBot.all(bot.id)) {
          unplace(bot, p.room_id);
          note(p.room_id, user.id, { action: 'remove', bot: botRef(bot), owner: ownerRef(bot), byOwner: true });
          placedChanged(p.room_id);
        }
        trig?.onBotDeleted(bot.id);
        ext?.onBotDeleted(bot.id);
        s$.dropBotInbox.run(bot.id);
        for (const r of s$.liveRunsOfBot.all(bot.id)) { s$.setRun.run('cancelled', 'deleted', null, clock(), r.id); runChanged(r); }
        s$.remove.run(clock(), clock(), bot.id);
        audit(bot, 'delete', { actor: user.id });
        changed(bot);
        return { deleted: true };
      })),
      R('PUT', '/api/svc-bots/(\\d+)/photo', T((req, b, [id]) => {
        const user = writer(req);
        const bot = ownBot(user, id);
        const photo = b.photo ?? '';
        if (typeof photo !== 'string' || (photo && (photo.length > PHOTO_MAX || !PHOTO_RE.test(photo)))) throw new HttpError(400, 'bad_photo', 'errors.bad_photo');
        s$.setPhoto.run(photo, clock(), bot.id);
        changed(bot);
        for (const p of s$.placesOfBot.all(bot.id)) placedChanged(p.room_id);
        const now2 = s$.bot.get(bot.id);
        return { photoV: now2.photo ? now2.photo_v : 0 };
      })),
      R('GET', '/api/svc-bots/(\\d+)/photo', (req, b, [id]) => {
        const user = person(req);
        const bot = s$.bot.get(Number(id));
        const sees = bot && (bot.owner_id === user.id || s$.placesOfBot.all(bot.id).some((p) => memberIds(p.room_id).has(user.id)));
        if (!sees) throw new HttpError(404, 'not_found', 'errors.not_found_2');
        return { photo: bot.photo };
      }),

      // 방
      R('GET', '/api/rooms/(\\d+)/svc-bots', (req, b, [id]) => {
        const user = person(req);
        const roomId = Number(id);
        visibleRoom(roomId, user.id);
        const bots = s$.placesOfRoom.all(roomId).map((p) => ({
          id: p.bot_id, name: p.name, handle: p.handle, ownerId: p.owner_id, ownerName: p.owner_name, photoV: p.photo_v, state: p.state,
          whoCanAsk: p.who_can_ask, canAsk: canAsk({ owner_id: p.owner_id, who_can_ask: p.who_can_ask, ask_list: p.ask_list }, user.id, roomId),
          placedAt: iso(p.placed_at), mine: p.owner_id === user.id, triggers: trig ? trig.summaryOf(p.bot_id) : [],
        }));
        return { bots, runs: s$.liveRunsOfRoom.all(roomId).map(runOut) };
      }),
      R('PUT', '/api/rooms/(\\d+)/svc-bots/mine', T((req, b, [id]) => {
        const user = writer(req);
        const roomId = Number(id);
        visibleRoom(roomId, user.id);
        requireMember(roomId, user.id);
        requireWritable(roomId);
        const bot = ownBot(user, b.botId);
        const prev = s$.placeOfOwner.get(roomId, user.id);
        if (prev?.bot_id === bot.id) return { placed: true, unchanged: true };
        nameFree(roomId, bot.name_key, bot.id);
        const prevBot = prev ? db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(prev.bot_id) : null;
        if (prevBot) { unplace(prevBot, roomId); audit(prevBot, 'unplace', { actor: user.id, room: roomId, detail: 'replaced' }); changed(prevBot); }
        s$.addPlace.run(bot.id, roomId, user.id, user.id, clock());
        audit(bot, 'place', { actor: user.id, room: roomId });
        note(roomId, user.id, prevBot
          ? { action: 'replace', bot: botRef(bot), prev: botRef(prevBot), owner: ownerRef(bot) }
          : { action: 'place', bot: botRef(bot), owner: ownerRef(bot) });
        changed(bot);
        placedChanged(roomId);
        return { placed: true };
      })),
      R('DELETE', '/api/rooms/(\\d+)/svc-bots/(\\d+)', T((req, b, [id, botId]) => {
        const user = writer(req);
        const roomId = Number(id);
        const room = visibleRoom(roomId, user.id);
        requireMember(roomId, user.id);
        const bot = s$.bot.get(Number(botId));
        if (!bot || !s$.place.get(bot.id, roomId)) throw noBot();
        const byOwner = bot.owner_id === user.id;
        unplace(bot, roomId);
        audit(bot, 'unplace', { actor: user.id, room: roomId });
        note(roomId, user.id, { action: 'remove', bot: botRef(bot), owner: ownerRef(bot), byOwner });
        changed(bot);
        placedChanged(roomId);
        // 남이 빼면 주인에게 알려요(주인은 그 방 구성원이라 방 알림 규칙을 그대로 따름)
        if (!byOwner) notifyUser(bot.owner_id, 'svc_bot_removed', { roomId, roomTitle: room.title, from: user.name, botId: bot.id, botName: bot.name });
        return { removed: true };
      })),

      // 대기열(주인 Mac)
      R('POST', '/api/svc-bots/inbox/claim', T((req, b) => {
        const user = person(req);
        const device = deviceOf(b.device);
        const max = b.max === undefined ? 1 : b.max;
        if (!Number.isSafeInteger(max) || max < 1 || max > 4) throw new HttpError(400, 'bad_max', 'errors.bad_max');
        const t = clock();
        sweep(t);
        const busy = new Set(s$.claimedBots.all(user.id).map((r) => r.bot_id));
        const items = [];
        for (const i of s$.queuedFor.all(user.id, device)) {
          if (items.length >= max) break;
          if (busy.has(i.bot_id)) continue; // 봇마다 한 번에 1개(나머지는 줄 섬)
          busy.add(i.bot_id);
          if (!s$.claim.run(t + SVC_LEASE_MS, device, crypto.randomBytes(18).toString('base64url'), i.id).changes) continue;
          const run = s$.runOfInbox.get(i.id);
          if (run) { s$.setRun.run('running', '', t, null, run.id); runChanged(run); }
          const bot = s$.bot.get(i.bot_id);
          audit(bot, 'run_start', { actor: user.id, room: i.room_id, source: i.source, detail: `try:${i.tries + 1}` });
          items.push(inboxOut(s$.inbox.get(i.id), { payload: true }));
        }
        return { items, leaseMs: SVC_LEASE_MS };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/lease', T((req, b, [id]) => {
        const user = person(req);
        const i = leased(user, id, b.device, b.leaseToken);
        const t = clock();
        s$.lease.run(t + SVC_LEASE_MS, i.id);
        return { leaseUntil: iso(t + SVC_LEASE_MS) };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/ack', T((req, b, [id]) => {
        const user = person(req);
        // 늦은 끝: 임대가 끝나 다시 줄 섰어도 아직 아무도 다시 받지 않았으면 같은 토큰의 끝을 받아요(두 번 돌지 않게)
        const i = leased(user, id, b.device, b.leaseToken, { late: true });
        const state = ACK_RESULTS[b.result];
        if (!state) throw new HttpError(400, 'bad_result', 'errors.bad_result');
        const error = b.error ?? '';
        if (error !== '' && (typeof error !== 'string' || !ERROR_RE.test(error))) throw new HttpError(400, 'bad_error', 'errors.bad_error');
        const platform = b.platform ?? '';
        if (platform !== '' && (typeof platform !== 'string' || !PLATFORM_RE.test(platform))) throw new HttpError(400, 'bad_platform', 'errors.bad_platform_2');
        const usage = usageOf(b.usage);
        const summary = b.summary ?? '';
        // 요약은 실행 Mac 이 주인 열쇠로 잠근 값(app/core/sealed.mjs sealAtRest, 키 svcrun:<실행>, 판 1)만 받아요.
        if (typeof summary !== 'string' || summary.length > SVC_SEALED_MAX) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_6');
        if (summary && (!summary.startsWith('s1.svcrun.1.') || summary.split('.').length !== 10)) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_2');
        const t = clock();
        const run = s$.runOfInbox.get(i.id);
        s$.dropInbox.run(i.id); // 봉한 본문은 받은 뒤 남기지 않아요
        if (run) { s$.endRun.run(state, error, platform || run.platform, JSON.stringify(usage), summary, t, run.id); runChanged(run); }
        audit(s$.bot.get(i.bot_id) || { id: i.bot_id, owner_id: i.owner_id }, 'run_end', { actor: user.id, room: i.room_id, source: i.source, detail: error ? `${state}:${error}` : state });
        return { ok: true, runId: run?.id ?? null };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/release', T((req, b, [id]) => {
        const user = person(req);
        const i = leased(user, id, b.device, b.leaseToken);
        s$.release.run(Math.max(0, i.tries - 1), i.id);
        const run = s$.runOfInbox.get(i.id);
        if (run) { s$.setRun.run('waiting_mac', '', null, null, run.id); runChanged(run); }
        sendTo(user.id, { type: 'svc.inbox', botId: i.bot_id });
        return { ok: true };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/retry', T((req, b, [id]) => {
        const user = writer(req);
        const i = INBOX_ID_RE.test(id) ? s$.inbox.get(id) : null;
        if (!i || i.owner_id !== user.id || !s$.bot.get(i.bot_id)) throw new HttpError(404, 'no_svc_request', 'errors.no_svc_request');
        if (!['expired', 'failed'].includes(i.state)) throw new HttpError(409, 'svc_request_live', 'errors.svc_request_live');
        if (i.room_id && !s$.place.get(i.bot_id, i.room_id)) throw new HttpError(409, 'svc_bot_not_placed', 'errors.svc_bot_not_placed_2');
        const t = clock();
        s$.retry.run(t + SVC_INBOX_TTL_MS, i.id);
        const run = s$.addRun.run(i.bot_id, i.owner_id, i.id, i.trigger_id, i.kind, i.room_id, i.asker_id, t, i.source, i.ext_ref || '', i.depth || 0);
        const bot = s$.bot.get(i.bot_id);
        audit(bot, 'retry', { actor: user.id, room: i.room_id, source: i.source });
        sendTo(user.id, { type: 'svc.inbox', botId: i.bot_id });
        runChanged(s$.run.get(Number(run.lastInsertRowid)));
        return { item: inboxOut(s$.inbox.get(i.id)) };
      })),
      // 주인이 서비스 봇 화면에서 직접 시키기(설계안 7.3 대화 탭·머리 줄 [지금 실행]). 멈춘 봇도 주인이 직접 시키면 돌아요(멈춤은 트리거만 막음).
      //   chat: 봇 대화. 본문은 주인 Mac 이 봉해 보낸 값(sealed, 요청 번호 inboxId 로 봉함)이고 서버는 풀지 못해요.
      //   manual: [지금 실행]. 봇의 목적대로 한 번. 새 앱은 주인 서명만 봉한 본문(sealed·inboxId, chat 과 같은 모양)을 싣고, 옛 앱은 본문 없이 보내요
      //   (실행 Mac 은 주인 서명이 확인된 요청만 주인 방식으로 돌려요. app/core/serviceBotInbox.mjs sealOwnerAsk).
      // roomId: 결과 올릴 곳(봇을 둔 채널·다이렉트 메시지만, 없으면 봇 화면에만 남음)
      R('POST', '/api/svc-bots/(\\d+)/ask', T((req, b, [id]) => {
        const user = writer(req);
        const bot = ownBot(user, id);
        if (!['chat', 'manual'].includes(b.kind)) throw new HttpError(400, 'bad_kind', 'errors.bad_kind_3');
        const roomId = b.roomId ?? null;
        if (roomId !== null && (!Number.isSafeInteger(roomId) || !s$.place.get(bot.id, roomId))) throw new HttpError(400, 'svc_bot_not_placed', 'errors.svc_bot_not_placed_3');
        let sealed = '';
        let inboxId = '';
        if (b.kind === 'chat' || (b.kind === 'manual' && (b.sealed !== undefined || b.inboxId !== undefined))) {
          inboxId = b.inboxId;
          sealed = b.sealed;
          if (typeof inboxId !== 'string' || !INBOX_ID_RE.test(inboxId) || s$.inbox.get(inboxId)) throw new HttpError(400, 'bad_request_id', 'errors.bad_request_id_2');
          const p = typeof sealed === 'string' ? sealed.split('.') : [];
          const at = Number(p[1]);
          if (typeof sealed !== 'string' || sealed.length > SVC_ASK_MAX || p.length !== 9 || p[0] !== 'i1' || !/^\d{1,16}$/.test(p[1]) || Math.abs(clock() - at) > SVC_ASK_SKEW_MS) {
            throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_7');
          }
        }
        const r = enqueue(bot, { kind: b.kind, source: 'ohabout', roomId, askerId: user.id, sealed, id: inboxId });
        audit(bot, b.kind === 'chat' ? 'chat' : 'run_now', { actor: user.id, room: roomId, source: 'ohabout' });
        return { request: r.id, run: runOut(s$.run.get(r.runId)) };
      })),
      R('GET', '/api/svc-bots/(\\d+)/inbox', (req, b, [id]) => {
        const bot = ownBot(person(req), id);
        return { items: s$.inboxOfBot.all(bot.id).map((i) => inboxOut(i)) };
      }),
      R('GET', '/api/svc-bots/(\\d+)/runs', (req, b, [id], url) => {
        const bot = ownBot(person(req), id);
        const { before, limit } = pageOf(url);
        // 주인에게만: 실행 Mac 이 잠근 요약(svcrun:<실행>, 판 1). 방 구성원에게 가는 svc.run 알림에는 넣지 않아요.
        return { runs: s$.runsOfBot.all(bot.id, before, limit).map((r) => ({ ...runOut(r), summary: r.sealed_summary || '', marks: json(r.marks || '{}', {}) })) };
      }),
      R('PATCH', '/api/svc-bots/runs/(\\d+)', T((req, b, [id]) => {
        const user = writer(req);
        const run = s$.run.get(Number(id));
        if (!run || run.owner_id !== user.id || !s$.bot.get(run.bot_id)) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
        if (['done', 'failed', 'cancelled'].includes(run.state)) throw new HttpError(409, 'svc_run_ended', 'errors.svc_run_ended');
        // 지금 그 실행의 요청을 쥔 임대(토큰)여야 해요: 임대가 끝나 다시 줄 섰거나 다시 받아 갔으면 409 lease_lost
        const held = run.inbox_id ? s$.inbox.get(run.inbox_id) : null;
        if (!['running', 'needs_owner'].includes(run.state) || !held || held.state !== 'claimed' || !tokenOk(held, b.leaseToken)) throw leaseLost();
        const state = b.state ?? run.state;
        if (!RUN_STATES_FROM_MAC.includes(state)) throw new HttpError(400, 'bad_state', 'errors.bad_state_2');
        let card = run.card_message_id;
        if (b.cardMessageId !== undefined) {
          const m = Number.isSafeInteger(b.cardMessageId) ? q.message.get(b.cardMessageId) : null;
          const meta = m ? json(m.meta || '{}', {}) : {};
          if (!m || m.deleted || m.room_id !== run.room_id || m.author_id !== user.id || !m.author_is_ai || meta.svcBot?.id !== run.bot_id) {
            throw new HttpError(400, 'bad_card', 'errors.bad_card');
          }
          card = m.id;
        }
        const platform = b.platform ?? run.platform;
        if (platform !== '' && (typeof platform !== 'string' || !PLATFORM_RE.test(platform))) throw new HttpError(400, 'bad_platform', 'errors.bad_platform_2');
        s$.markRun.run(state, card, platform, run.id);
        runChanged(run);
        // 확인을 기다리기 시작하면 주인의 폰에 알려요(폰 알림만: Mac 은 자기 승인 알림이 있음). 누르면 폰이 그 승인 시트를 열어요.
        if (state === 'needs_owner' && run.state !== 'needs_owner') {
          const bot = s$.bot.get(run.bot_id);
          queuePush(run.owner_id, 'svc_needs_owner', { botId: run.bot_id, botName: bot?.name || '', runId: run.id, ...(run.room_id && q.room.get(run.room_id) ? { roomId: run.room_id } : {}) });
        }
        return { run: runOut(s$.run.get(run.id)) };
      })),
      // 끝난 실행의 주인 표시(PR 13): 둘러보기 제안에 [시키기]·[넘기기], 기억 정리 [되돌리기]. 주인만, 내용 없이 값만.
      R('POST', '/api/svc-bots/runs/(\\d+)/marks', T((req, b, [id]) => {
        const user = writer(req);
        const run = s$.run.get(Number(id));
        if (!run || run.owner_id !== user.id || !s$.bot.get(run.bot_id)) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
        if (run.state !== 'done') throw new HttpError(409, 'svc_run_not_done', 'errors.svc_run_not_done');
        const ok = (run.kind === 'lookaround' && /^s[0-9]$/.test(String(b.key)) && ['asked', 'dismissed'].includes(b.value))
          || (run.kind === 'upkeep' && b.key === 'reverted' && b.value === true);
        if (!ok) throw new HttpError(400, 'bad_mark', 'errors.bad_mark');
        const marks = { ...json(run.marks || '{}', {}), [b.key]: b.value };
        s$.setMarks.run(JSON.stringify(marks), run.id);
        const bot = s$.bot.get(run.bot_id);
        audit(bot, run.kind === 'upkeep' ? 'memory_revert' : `suggest_${b.value}`, { actor: user.id, source: run.kind, extId: String(run.id), detail: String(b.key) });
        changed(bot);
        return { marks };
      })),
      R('GET', '/api/svc-bots/(\\d+)/audit', (req, b, [id], url) => {
        const bot = ownBot(person(req), id);
        const { before, limit } = pageOf(url);
        return {
          entries: s$.auditOf.all(bot.id, before, limit).map((a) => ({
            id: a.id, at: iso(a.at), actorId: a.actor_id, action: a.action, source: a.source, extId: a.ext_id, roomId: a.room_id, detail: a.detail,
          })),
        };
      }),
    ];
  }
  // 임대 토큰(보안 검토 4번): 받을 때(claim) 돌려준 leaseToken 이어야 해요. 길이가 달라도 같은 방식으로 견줘요.
  const tokenOk = (i, token) => typeof token === 'string' && token.length > 0 && token.length <= 64 && !!i.lease_token
    && crypto.timingSafeEqual(crypto.createHash('sha256').update(token).digest(), crypto.createHash('sha256').update(i.lease_token).digest());
  const leaseLost = () => new HttpError(409, 'lease_lost', 'errors.lease_lost');
  // 받아 간 요청: 그 Mac(device)이 그 임대 토큰으로 쥐고 있어야 해요. 임대가 끝나 다시 받아 갔거나(같은 Mac 이어도 새 토큰) 다시 줄 섰으면 409 lease_lost.
  // late: 끝(ack)만. 다시 줄 섰지만 아직 아무도 받지 않았으면(토큰이 그대로) 받아요.
  function leased(user, id, rawDevice, token, { late = false } = {}) {
    const device = deviceOf(rawDevice);
    const i = s$.inbox.get(id);
    if (!i || i.owner_id !== user.id) throw new HttpError(404, 'no_svc_request', 'errors.no_svc_request');
    if (!(i.state === 'claimed' || (late && i.state === 'queued')) || i.lease_device !== device || !tokenOk(i, token)) throw leaseLost();
    return i;
  }
  /** 자동 원본 답은 유효한 임대만. 주인이 끝난 실행에서 다시 보낼 때에는 임대 토큰을 보내지 않아요. */
  function runLease(run, token, { allowCompleted = false } = {}) {
    const i = run?.inbox_id ? s$.inbox.get(run.inbox_id) : null;
    if (!i && allowCompleted && token === undefined && run.state === 'done') return null;
    if (!i || i.state !== 'claimed' || i.lease_until < clock() || !tokenOk(i, token)) throw leaseLost();
    return i;
  }
  function usageOf(v) {
    if (v === undefined || v === null) return {};
    if (typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'bad_usage', 'errors.bad_usage');
    const out = {};
    for (const k of ['ms', 'inputTokens', 'outputTokens', 'cacheTokens']) {
      if (v[k] === undefined) continue;
      if (!Number.isSafeInteger(v[k]) || v[k] < 0) throw new HttpError(400, 'bad_usage', 'errors.bad_usage');
      out[k] = v[k];
    }
    return out;
  }

  const attach = (t) => { trig = t; };
  const attachConnect = (c) => { ext = c; };
  return { routes, enqueue, audit, auditThrottled, sweep, runLease, checkMentions, enqueueMentions, checkPost, rawResultAllowed, cardEditable, onMemberRemoved, onRoomDeleted, roomsOfOwner, placedChanged, ownBot, person, writer, botOut, runChanged, s$, attach, attachConnect };
}
