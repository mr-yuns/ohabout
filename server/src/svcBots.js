// 서비스 봇 v2 서버 모델(서비스 봇 설계안 2.1·3·6.2·7.5절, 9절 PR 1). 표는 db.js migrateSvcBots 에 있어요.
// 봇은 계정이 아니에요: 주인 Mac 이 주인 계정으로 잠가 올린 글에 서버가 확인한 표지(meta.svcBot)를 붙여 봇 이름으로 보여요.
// 기능 표지: createRoomServer({ serviceBots }) (운영 설정 ROOM_SERVICE_BOTS=1, 기본 꺼짐). 꺼져 있으면 아래 경로는 모두 404 이고 /api/me 의 features 에 serviceBots 가 없어요.
//
// API(사람 계정만. 옛 토큰 봇은 403)
//   GET    /api/svc-bots                              내 봇 목록(지운 봇 빼고)
//   POST   /api/svc-bots { name, handle, hostDevice, hostName?, whoCanAsk?, askList? }   만들기(주인 = 나). 목적·지시는 만든 뒤 PATCH 의 sealed 로
//   GET    /api/svc-bots/:id                          내 봇 하나(주인만. 남에게는 없는 봇과 같은 404)
//   PATCH  /api/svc-bots/:id { name?, handle?, hostDevice?, hostName?, state?, whoCanAsk?, askList?, sealed?, baseRev?, platform? }
//                                                     sealed 는 내 열쇠로 잠근 값("s1.svcbot.<baseRev + 1>.", 키 svcbot:<봇>)만. 판이 다르면 409 stale(detail 에 지금 값)
//                                                     platform: 그 설정의 플랫폼 이름(평문, ''는 모름). baseRev 와 함께만. sealed 만 바꾸면(이 칸을 모르는 옛 앱) 비워요: 옛 이름으로 동의를 받지 않게
//   DELETE /api/svc-bots/:id                          지우기: 모든 방에서 빼고(안내 줄), 돌던 실행은 cancelled 로 알린 뒤 요청·실행·감사 기록까지 모두 지워요
//   PUT    /api/svc-bots/:id/photo { photo }          사진(빈 값이면 지움). GET 은 주인과 봇이 놓인 방의 구성원만
//   GET    /api/rooms/:r/svc-bots                     그 방에 놓인 봇(구성원 누구나) + 진행 중인 실행(카드의 "기다리는 중"). 봇의 platform 은 내가 부를 수 있는 봇(canAsk)에만 있어요
//   PUT    /api/rooms/:r/svc-bots/mine { botId }      내 봇 두기·바꾸기(방마다 사람당 1개. 이미 다른 내 봇이 있으면 바꿈)
//   DELETE /api/rooms/:r/svc-bots/:botId              빼기: 주인과 그 방 구성원(다이렉트 메시지 상대 포함) 누구나. 남이 빼면 주인에게 알림(svc_bot_removed)
//   POST   /api/svc-bots/inbox/claim { device, deviceName?, max?, held? } 주인 Mac(봇의 실행 Mac = hostDevice)이 기다리는 요청을 받아 가요. 임대 10분, 봇마다 한 번에 1개
//          held: 받았지만 AI 보내기 허용을 기다리느라 시작하지 않은 요청 번호. 그 봇의 다른 일(사람이 시킨 것 등)은 막지 않아요
//          같은 봇·같은 채널의 것이 SVC_HELD_MAX 개 기다리면 그 자리의 자동 실행은 더 주지 않아요(사람이 시킨 일과 그대로 올리기는 줌)
//                                                     items[].leaseToken: 받을 때마다 새로 만드는 임대 토큰(보안 검토 4번 계약). 아래 연장·끝·돌려놓기,
//                                                     PATCH /runs/:run, 원본 답(/runs/:run/reply·local-reply)은 body.leaseToken 이 이 값이어야 해요(아니면 409 lease_lost)
//   POST   /api/svc-bots/inbox/:i/lease { device, leaseToken, held? }    임대 연장(실행하는 동안 30초마다). held true: 보내기 허용을 기다려 아직 시작하지 않음
//                                                     (임대가 끝나도 해 본 것으로 세지 않아요. 시작하면 held 없이 다시 보내요) → { leaseUntil, roomId(지금 결과를 올릴 곳) }
//   POST   /api/svc-bots/inbox/:i/ack { device, leaseToken, result: 'done'|'failed'|'cancelled', error?, platform?, usage?, summary? }
//                                                     끝: 요청 줄(봉한 본문)을 지우고 실행을 끝냄(실패·멈춤이면 줄에서 빼고 7일 둠, 아래 runs/:run/retry). 임대가 끝나 다시 줄 섰어도 아직 아무도 받지 않았으면 같은 토큰으로 끝낼 수 있어요
//   POST   /api/svc-bots/inbox/:i/release { device, leaseToken }  받은 요청을 돌려놓기(Mac 을 끌 때. 시도 수에 세지 않음, 토큰은 지움)
//   POST   /api/svc-bots/inbox/:i/retry               만료·실패한 요청 다시 보내기(주인, 봉한 채 7일 동안)
//   POST   /api/svc-bots/runs/:run/retry              실패·멈춘 실행의 그 일(부른 글·적은 글·지시문)을 다시 줄 세우기(주인, 7일 동안). 실행 목록의 again 이 할 수 있는지를 알려요
//   POST   /api/svc-bots/runs/:run/stop               기다리거나 도는 실행 멈추기(주인과, 채널에서 부른 사람). 도는 중이면 error 를 stopping 으로 적어 svc.run 으로 알리고,
//                                                     실행 Mac 이 멈춰 cancelled 로 확인해요. 맡은 Mac 이 없으면 서버가 바로 끝내요(카드에는 meta.svcBot.stopped)
//   GET    /api/svc-bots/:id/inbox                    기다리는 요청 목록(본문 없이)
//   GET    /api/svc-bots/:id/runs?before=&limit=      실행 기록(summary: 실행 Mac 이 잠근 요약)
//   PATCH  /api/svc-bots/runs/:run { leaseToken, state?: 'running'|'needs_owner', cardMessageId?, platform?, quiet? }  실행 Mac 이 진행 상태·진행 카드를 알림(그 요청을 쥔 임대 토큰)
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
import { eraseSvcBotRows } from './db.js';
import { AUTO_KINDS, CREATION_ID_RE } from './svcTriggers.js';

export const SVC_NAME_MAX = 30;
export const SVC_HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/; // 영문 소문자·숫자·-, 3~30자
const HANDLE_RESERVED = new Set(['all', 'here', 'ohabout', 'channel', 'everyone']);
export const SVC_WHO = ['me', 'room', 'list'];
export const SVC_ASK_LIST_MAX = 100;
export const SVC_SEALED_MAX = 256 * 1024;
export const SVC_INBOX_TTL_MS = 24 * 3600e3; // 주인 Mac 이 꺼져 있을 때 기다리는 시간(결정 3)
export const SVC_LEASE_MS = 10 * 60e3; // 받아 간 요청의 임대(Mac 이 30초마다 연장)
const HOST_QUIET_MS = 150e3, HOST_BLINK_MS = 15e3; // 실행 Mac 의 소식이 이만큼 없으면 꺼진 것으로(연결이 아예 끊겼으면 잠깐만 기다려 보고)
export const SVC_TRIES_MAX = 3; // 임대가 끝나 다시 줄 세우는 것은 3번까지
export const SVC_KEEP_ENDED_MS = 7 * 24 * 3600e3; // 만료·실패한 요청을 봉한 채 두는 시간([다시 보내기], 결정 28)
export const SVC_AUDIT_MS = 90 * 24 * 3600e3;
export const SVC_RUNS_KEEP_MS = 90 * 24 * 3600e3;
export const SVC_GONE_MS = 3600e3; // 지운 봇의 번호만 남은 줄을 두는 시간
const MENTIONS_MAX = 5;
const DEVICE_MAX = 100;
const INBOX_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const SVC_ASK_MAX = 256 * 1024; // 봇 대화 한 번의 봉한 본문(글자 수)
const SVC_ASK_SKEW_MS = 10 * 60e3; // 봉한 시각과 받은 시각의 차이 허용 범위
export const SVC_HELD_MAX = 8; // 한 봇의 한 채널에서 보내기 허용을 기다리며 Mac 이 쥐고 있는 요청 수
const ASKED_KINDS = ['mention', 'chat', 'manual']; // 사람이 앱에서 시킨 일(app/electron/serviceBots/runner.mjs 와 같음)
const RUN_STATES_FROM_MAC = ['running', 'needs_owner'];
const RETRY_STATES = ['expired', 'failed', 'kept']; // 다시 보낼 수 있는 요청(봉한 채 7일)
const ACK_RESULTS = { done: 'done', failed: 'failed', cancelled: 'cancelled' };
const ERROR_RE = /^[a-z][a-z0-9_]{0,39}$/;
const PLATFORM_RE = /^[a-z][a-z0-9-]{0,39}$/;

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
const nameKeyOf = (name) => String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function createSvcBots(d) {
  const {
    db, clock, now, HttpError, auth, enabled, visibleRoom, requireMember, requireWritable, q, memberIds, canSeeRoom, stillIn, dmContactBlocked,
    broadcastRoom, broadcastMessage, messageOut, sendTo, notifyUser, queuePush = () => {}, macOnline = () => false, canSee, hit, PHOTO_MAX, PHOTO_RE, shownNameOf,
  } = d;
  const s$ = {
    bot: db.prepare('SELECT * FROM svc_bots WHERE id = ? AND deleted_at IS NULL'),
    mine: db.prepare('SELECT * FROM svc_bots WHERE owner_id = ? AND deleted_at IS NULL ORDER BY id'),
    byHandle: db.prepare('SELECT id FROM svc_bots WHERE handle = ? AND deleted_at IS NULL'),
    byName: db.prepare('SELECT id FROM svc_bots WHERE owner_id = ? AND name_key = ? AND deleted_at IS NULL'),
    insert: db.prepare(`INSERT INTO svc_bots (owner_id, name, name_key, handle, host_device, host_name, who_can_ask, ask_list, created_at, updated_at, creation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    byCreation: db.prepare('SELECT id FROM svc_bots WHERE owner_id = ? AND creation_id = ?'), // 지운 봇도(다시 만들지 않게)
    update: db.prepare(`UPDATE svc_bots SET name = ?, name_key = ?, handle = ?, host_device = ?, host_name = ?, state = ?, who_can_ask = ?, ask_list = ?, sealed = ?, rev = ?, platform = ?, ext_ask_list = ?, ext_unknown = ?, updated_at = ?
      WHERE id = ?`),
    nameHost: db.prepare('UPDATE svc_bots SET host_name = ? WHERE owner_id = ? AND host_device = ? AND host_name != ? AND deleted_at IS NULL'),
    // "Mac이 꺼져 있어 하지 못했어요"를 주인의 폰에 알린 일이 만료된 때(away_told_at)와, 그 봇의 Mac 이 일을 받으러 온 때(host_seen_at, 한 시간에 한 번만 적되 알린 뒤 처음이면 바로).
    // 알린 뒤 그 Mac 이 다시 오기 전에는 또 알리지 않아요(DB 에 있어 서버를 다시 켜도 같음). 붙었다 떨어지기를 되풀이해도 요청이 만료되는 시간(SVC_INBOX_TTL_MS)에 한 번까지예요.
    // 봇을 다른 Mac 으로 옮기면 두 칸을 비워요: 앞 Mac 때문에 알린 것이 새 Mac 의 첫 알림을 막지 않게
    awayHost: db.prepare(`SELECT host_device FROM svc_bots
      WHERE id = ?2 AND deleted_at IS NULL AND (away_told_at IS NULL OR (host_seen_at >= away_told_at AND away_told_at <= ?1 - ?3))`),
    toldAway: db.prepare('UPDATE svc_bots SET away_told_at = ? WHERE id = ? AND host_device = ? AND deleted_at IS NULL'),
    newHost: db.prepare('UPDATE svc_bots SET away_told_at = NULL, host_seen_at = NULL WHERE id = ?'),
    hostSeen: db.prepare(`UPDATE svc_bots SET host_seen_at = ?1
      WHERE owner_id = ?2 AND host_device = ?3 AND deleted_at IS NULL AND (host_seen_at IS NULL OR host_seen_at < away_told_at OR host_seen_at < ?1 - 3600000)`),
    setPhoto: db.prepare('UPDATE svc_bots SET photo = ?, photo_v = photo_v + 1, updated_at = ? WHERE id = ?'),
    // 지운 봇의 줄은 내용 없이 번호만 잠깐(SVC_GONE_MS) 두었다가 지워요: 지우는 동안 돌던 답·확인이 늦게 적은 줄까지 함께 거두려고요
    remove: db.prepare("UPDATE svc_bots SET deleted_at = ?, name = '', name_key = '', handle = '', host_name = '', photo = '', sealed = '', platform = '', ask_list = '[]', ext_ask_list = '[]', updated_at = ? WHERE id = ?"),
    gone: db.prepare('SELECT id FROM svc_bots WHERE deleted_at IS NOT NULL AND deleted_at < ?'),
    drop: db.prepare('DELETE FROM svc_bots WHERE id = ? AND deleted_at IS NOT NULL'),
    place: db.prepare('SELECT * FROM svc_bot_places WHERE bot_id = ? AND room_id = ?'),
    placeOfOwner: db.prepare('SELECT * FROM svc_bot_places WHERE room_id = ? AND owner_id = ?'),
    placesOfBot: db.prepare('SELECT * FROM svc_bot_places WHERE bot_id = ? ORDER BY room_id'),
    placesOfRoom: db.prepare(`SELECT p.*, b.name, b.name_key, b.handle, b.photo_v, b.state, b.who_can_ask, b.ask_list, b.platform, u.name AS owner_name
      FROM svc_bot_places p JOIN svc_bots b ON b.id = p.bot_id JOIN users u ON u.id = p.owner_id WHERE p.room_id = ? AND b.deleted_at IS NULL ORDER BY p.placed_at, p.bot_id`),
    placesOfOwner: db.prepare('SELECT p.*, b.name FROM svc_bot_places p JOIN svc_bots b ON b.id = p.bot_id WHERE p.owner_id = ?'),
    addPlace: db.prepare('INSERT INTO svc_bot_places (bot_id, room_id, owner_id, placed_by, placed_at) VALUES (?, ?, ?, ?, ?)'),
    keepName: db.prepare('UPDATE svc_bot_runs SET bot_name = (SELECT name FROM svc_bots WHERE id = ?1) WHERE bot_id = ?1 AND room_id = ?2 AND message_id IS NOT NULL'),
    dropPlace: db.prepare('DELETE FROM svc_bot_places WHERE bot_id = ? AND room_id = ?'),
    dropRoomPlaces: db.prepare('DELETE FROM svc_bot_places WHERE room_id = ?'),
    addInbox: db.prepare(`INSERT INTO svc_bot_inbox (id, bot_id, owner_id, trigger_id, kind, source, room_id, message_id, asker_id, sealed_payload, state, created_at, expires_at, ext_ref, ext_asker, cap, depth)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`),
    inbox: db.prepare('SELECT * FROM svc_bot_inbox WHERE id = ?'),
    inboxOfBot: db.prepare("SELECT * FROM svc_bot_inbox WHERE bot_id = ? AND state <> 'kept' ORDER BY created_at, rowid"),
    queuedFor: db.prepare(`SELECT i.* FROM svc_bot_inbox i JOIN svc_bots b ON b.id = i.bot_id
      WHERE i.owner_id = ? AND i.state = 'queued' AND b.deleted_at IS NULL AND b.host_device = ? AND (i.lease_until IS NULL OR i.lease_until < ?) ORDER BY i.created_at, i.rowid`),
    // 받아 갔지만 시작하지 않은 것. 사람이 직접 시킨 일은 Mac 이 받자마자 시작해서 빼요
    unbegunOfBot: db.prepare("SELECT * FROM svc_bot_inbox WHERE bot_id = ? AND state = 'claimed' AND (held = 1 OR (began = 0 AND kind NOT IN ('mention', 'chat', 'manual')))"),
    runEnds: db.prepare("SELECT id, state, error, asker_id, owner_id FROM svc_bot_runs WHERE state IN ('done', 'failed', 'cancelled') AND id IN (SELECT value FROM json_each(?))"),
    claimedBots: db.prepare("SELECT id, bot_id, room_id, held FROM svc_bot_inbox WHERE owner_id = ? AND state = 'claimed'"),
    // 임대 토큰(lease_token): 받을 때마다 새로 만들어요. 임대가 끝나 다시 줄 세울 때는 토큰·기기를 남겨 두어, 아직 아무도 다시 받지 않았으면
    // 늦게 온 같은 토큰의 끝(ack)을 받아요. 돌려놓기(release)·다시 보내기(retry)·끝남은 토큰을 지워요.
    claim: db.prepare("UPDATE svc_bot_inbox SET state = 'claimed', lease_until = ?, lease_device = ?, lease_token = ?, tries = tries + 1, held = 0, began = MAX(began, ?) WHERE id = ? AND state = 'queued'"),
    lease: db.prepare('UPDATE svc_bot_inbox SET lease_until = ?1, held = ?2, began = MAX(began, ?3) WHERE id = ?4'),
    requeue: db.prepare("UPDATE svc_bot_inbox SET state = 'queued', lease_until = NULL, tries = ?, held = 0 WHERE id = ?"),
    release: db.prepare("UPDATE svc_bot_inbox SET state = 'queued', lease_until = NULL, lease_device = NULL, lease_token = NULL, tries = ?, held = 0 WHERE id = ?"),
    retry: db.prepare("UPDATE svc_bot_inbox SET state = 'queued', lease_until = NULL, lease_device = NULL, lease_token = NULL, tries = 0, held = 0, began = 1, ended_at = NULL, expires_at = ? WHERE id = ?"),
    moveInbox: db.prepare('UPDATE svc_bot_inbox SET room_id = ? WHERE id = ?'),
    moveRun: db.prepare('UPDATE svc_bot_runs SET room_id = ? WHERE id = ?'),
    endInbox: db.prepare('UPDATE svc_bot_inbox SET state = ?, lease_until = NULL, lease_device = NULL, lease_token = NULL, ended_at = ? WHERE id = ?'),
    // 줄 서 있는데 lease_until 이 앞날이면 아직 받아 가지 않아요(enqueue 의 hold)
    fillInbox: db.prepare("UPDATE svc_bot_inbox SET sealed_payload = ?, lease_until = NULL WHERE id = ? AND state = 'queued' AND lease_until IS NOT NULL"),
    dropInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE id = ?'),
    // 실패했거나 멈춘 일의 요청(kept): 줄에서는 빠지고 봉한 채 7일 남아 [다시 하기]가 그 일을 그대로 다시 줄 세워요(MA6a-01)
    keepInbox: db.prepare("UPDATE svc_bot_inbox SET state = 'kept', lease_until = NULL, lease_device = NULL, lease_token = NULL, ended_at = ? WHERE id = ?"),
    // 연결을 끊거나 봇에서 뺐을 때: 그 연결로 온 요청(도는 중인 것은 두고 끝날 때 지워져요).
    // 직접 만든 받는 주소(webhook)로 온 요청도 source 가 github·gitlab·jira 라서, 연결로 온 것(ext)만 골라요
    inboxFrom: db.prepare("SELECT * FROM svc_bot_inbox WHERE bot_id = ? AND source = ? AND kind = 'ext' AND state <> 'claimed'"),
    dropRoomInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE room_id = ?'),
    dropBotRoomInbox: db.prepare('DELETE FROM svc_bot_inbox WHERE bot_id = ? AND room_id = ?'),
    leaseOver: db.prepare("SELECT * FROM svc_bot_inbox WHERE state = 'claimed' AND lease_until < ?"),
    // 24시간 만료는 줄 서 있는 요청만(받아 가 도는 중인 요청은 임대가 끝나야 다시 줄 서고, 그때부터 만료를 봐요)
    ttlOver: db.prepare("SELECT * FROM svc_bot_inbox WHERE state = 'queued' AND expires_at < ?"),
    purgeInbox: db.prepare("DELETE FROM svc_bot_inbox WHERE state IN ('expired', 'failed', 'kept') AND ended_at < ?"),
    addRun: db.prepare(`INSERT INTO svc_bot_runs (bot_id, owner_id, inbox_id, trigger_id, kind, room_id, asker_id, state, created_at, source, ext_ref, depth, message_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting_mac', ?, ?, ?, ?, ?)`),
    run: db.prepare('SELECT * FROM svc_bot_runs WHERE id = ?'),
    runOfInbox: db.prepare("SELECT * FROM svc_bot_runs WHERE inbox_id = ? ORDER BY id DESC LIMIT 1"),
    runsOfBot: db.prepare('SELECT * FROM svc_bot_runs WHERE bot_id = ? AND id < ? ORDER BY id DESC LIMIT ?'),
    liveRunsOfRoom: db.prepare("SELECT r.*, i.expires_at FROM svc_bot_runs r LEFT JOIN svc_bot_inbox i ON i.id = r.inbox_id WHERE r.room_id = ? AND r.state IN ('waiting_mac', 'running', 'needs_owner') ORDER BY r.id"),
    // 부른 글마다 봇의 마지막 실행 가운데 카드가 없는 것(callLines)
    // 이름: 봇이 그 채널에 없으면 뺄 때의 이름(bot_name). 그 뒤에 바꾼 이름은 그 채널 사람에게 알리지 않아요
    callsOf: db.prepare(`SELECT r.*, CASE WHEN r.bot_name = '' OR EXISTS (SELECT 1 FROM svc_bot_places p WHERE p.bot_id = r.bot_id AND p.room_id = r.room_id) THEN b.name ELSE r.bot_name END AS name, b.host_device, i.expires_at FROM svc_bot_runs r JOIN svc_bots b ON b.id = r.bot_id LEFT JOIN svc_bot_inbox i ON i.id = r.inbox_id
      WHERE r.message_id IN (SELECT value FROM json_each(?)) AND r.card_message_id IS NULL AND r.state IN ('waiting_mac', 'failed', 'cancelled')
        AND r.id = (SELECT MAX(id) FROM svc_bot_runs WHERE message_id = r.message_id AND bot_id = r.bot_id) ORDER BY r.id`),
    waitingCalls: db.prepare(`SELECT r.*, b.host_device FROM svc_bot_runs r JOIN svc_bots b ON b.id = r.bot_id
      WHERE r.message_id IS NOT NULL AND r.state = 'waiting_mac' AND r.card_message_id IS NULL`),
    liveRunsOfBot: db.prepare("SELECT * FROM svc_bot_runs WHERE bot_id = ? AND state IN ('waiting_mac', 'running', 'needs_owner')"),
    askedLive: db.prepare(`SELECT r.* FROM svc_bot_runs r JOIN svc_bot_inbox i ON i.id = r.inbox_id WHERE i.asker_id = ?1 AND r.owner_id != ?1 AND r.state IN ('waiting_mac', 'running', 'needs_owner')`),
    liveRunsOfBotRoom: db.prepare("SELECT * FROM svc_bot_runs WHERE bot_id = ? AND room_id = ? AND state IN ('waiting_mac', 'running', 'needs_owner')"),
    setRun: db.prepare('UPDATE svc_bot_runs SET state = ?, error = ?, started_at = COALESCE(?, started_at), ended_at = ? WHERE id = ?'),
    endRun: db.prepare('UPDATE svc_bot_runs SET state = ?, error = ?, platform = ?, usage = ?, sealed_summary = ?, ended_at = ? WHERE id = ?'),
    markRun: db.prepare('UPDATE svc_bot_runs SET state = ?, card_message_id = ?, platform = ? WHERE id = ?'),
    setMarks: db.prepare('UPDATE svc_bot_runs SET marks = ? WHERE id = ?'),
    forgetRoomRuns: db.prepare('UPDATE svc_bot_runs SET room_id = NULL, card_message_id = NULL, message_id = NULL WHERE room_id = ?'),
    // A memory upkeep skipped because the owner withdrew the consent did not tidy anything: count new runs from the one before it, so the next turn after allowing again does the work.
    upkeepSkipped: db.prepare(`UPDATE svc_bot_triggers SET last_at = (SELECT MAX(created_at) FROM svc_bot_runs WHERE trigger_id = ?1 AND NOT (state = 'cancelled' AND error = 'ai_consent'))
      WHERE id = ?1 AND kind = 'upkeep'`),
    purgeRuns: db.prepare("DELETE FROM svc_bot_runs WHERE state IN ('done', 'failed', 'cancelled') AND ended_at < ?"),
    // 살아 있는 봇만: 바깥에 물어보는 사이 봇이나 계정이 지워졌으면 적지 않아요(지운 기록이 다시 생기지 않게)
    audit: db.prepare(`INSERT INTO svc_bot_audit (bot_id, owner_id, at, actor_id, action, source, ext_id, room_id, detail)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM svc_bots WHERE id = ?1 AND deleted_at IS NULL)`),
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
    if (bot.who_can_ask === 'room') return roomId != null && canSeeRoom(roomId, userId);
    if (bot.who_can_ask === 'list') return askListOf(bot).includes(userId);
    return false;
  }

  /** Mac 이름(없거나 글이 아니면 ''): 보이지 않는 글자는 빼고 80자까지 */
  const hostNameOf = (v) => (typeof v === 'string' ? v.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 80) : '');

  function botOut(bot) {
    return {
      id: bot.id, name: bot.name, handle: bot.handle, ownerId: bot.owner_id, photoV: bot.photo ? bot.photo_v : 0, hostDevice: bot.host_device, hostName: bot.host_name, state: bot.state,
      whoCanAsk: bot.who_can_ask, askList: askListOf(bot), extAskList: json(bot.ext_ask_list || '[]', []), extUnknown: bot.ext_unknown || 'note',
      sealed: bot.sealed, rev: bot.rev, platform: bot.platform, createdAt: iso(bot.created_at), updatedAt: iso(bot.updated_at),
      places: s$.placesOfBot.all(bot.id).map((p) => ({ roomId: p.room_id, placedAt: iso(p.placed_at) })),
    };
  }
  /** 부른 사람의 번호. 바깥에서 온 요청이면 주인 자신일 때만: 바깥 계정을 이은 다른 사람이 누구인지(탈퇴했는지도) 주인이나 채널 사람에게 알리지 않아요. 이름은 바깥 계정 것(extAsker)으로만 보여요 */
  /**
   * 채널 사람에게 보내는 까닭. 주인의 Mac 사정(memory_hold)과 주인이 AI 로 보내기를 허용했는지(ai_consent)는 다른 실패·멈춤과 같은 말로만 알려요.
   * 주인이 스스로 부른 일의 실패는 진행 카드에도 그대로 적혀요. 주인에게는 봇 화면과 주인에게만 보내는 svc.run 이 원래 까닭을 줘요
   */
  const roomError = (r) => (r.error === 'memory_hold' ? 'run_error' : r.error !== 'ai_consent' ? r.error : r.state === 'cancelled' ? '' : r.asker_id === r.owner_id ? r.error : 'run_error');
  const askerOut = (r) => (r.kind === 'ext' && r.asker_id !== r.owner_id ? null : r.asker_id);
  function runOut(r) {
    return {
      id: r.id, botId: r.bot_id, triggerId: r.trigger_id ?? null, kind: r.kind, roomId: r.room_id, askerId: askerOut(r), cardMessageId: r.card_message_id, state: r.state, error: r.error,
      platform: r.platform, usage: json(r.usage, {}), createdAt: iso(r.created_at), startedAt: iso(r.started_at), endedAt: iso(r.ended_at),
      // 외부 출처 실행(PR 8): 출처 칩(공급자·짧은 곳·원본 주소)과 원본 답 상태(''·sending·sent·failed)
      ...(r.ext_ref ? { source: r.source, ext: extRefOut(r.ext_ref), extReply: r.ext_reply || '', ...(r.ext_reply_error ? { extReplyError: r.ext_reply_error } : {}), depth: r.depth || 0 } : {}),
      ...(r.expires_at !== undefined ? { expiresAt: iso(r.expires_at) } : {}),
    };
  }
  const runFor = (r, userId) => ({ ...runOut(r), ...(r.owner_id === userId ? {} : { error: roomError(r) }) });
  function inboxOut(i, { payload = false } = {}) {
    const run = s$.runOfInbox.get(i.id);
    return {
      id: i.id, botId: i.bot_id, triggerId: i.trigger_id, kind: i.kind, source: i.source, roomId: i.room_id, messageId: i.message_id, askerId: askerOut(i),
      state: i.state, tries: i.tries, createdAt: iso(i.created_at), expiresAt: iso(i.expires_at), leaseUntil: iso(i.lease_until), runId: run?.id ?? null,
      ...(i.ext_ref ? { ext: extRefOut(i.ext_ref), extAsker: json(i.ext_asker || '{}', {}), cap: i.cap || '', depth: i.depth || 0 } : {}),
      ...(payload ? { sealedPayload: i.sealed_payload, leaseToken: i.lease_token } : {}),
    };
  }
  // 답할 곳(평문 ext_ref)에서 화면에 보일 것만: 짧은 곳·그 이름표를 다시 그릴 재료(l10n, refOut 이 거른 것)·원본 주소·스레드(연결 번호·글 번호는 빼요)
  const extRefOut = (text) => { const r = json(text, {}); return { label: r.label || '', ...(r.l10n ? { l10n: r.l10n } : {}), ...(r.url ? { url: r.url } : {}), thread: r.thread || '' }; };
  const changed = (bot) => sendTo(bot.owner_id, { type: 'svc.changed', botId: bot.id });
  const runChanged = (r) => { if (r.room_id && q.room.get(r.room_id)) broadcastRoom(r.room_id, 'svc.run', runFor(s$.run.get(r.id))); sendTo(r.owner_id, { type: 'svc.run', run: runOut(s$.run.get(r.id)) }); callChanged(r.id); };

  // ---------- 부른 글 아래의 줄(메시지의 meta.svcCalls): 진행 카드는 Mac 이 시작해야 올라와서, 그 전에 기다리거나 끝난 일은 여기서 알려요

  const hosts = new Map(); // `주인/Mac` → 그 Mac 이 일을 받으러 오거나 하던 일을 이어 간다고 알린 마지막 때. 서버를 켠 때부터 세요(born): 막 켠 서버가 켜져 있는 Mac 을 꺼졌다고 하지 않게
  const born = clock();
  let told = new Map(); // 기다리는 실행 → 마지막으로 알린 "Mac 이 꺼짐"
  /** 봇의 실행 Mac 이 꺼져 있는지. 켜진 Mac 은 1분마다 오고 일하는 동안은 30초마다 알려요. 잠깐 끊긴 것은 꺼진 것으로 보지 않아요 */
  function hostAway(bot) {
    const quiet = clock() - (hosts.get(`${bot.owner_id}/${bot.host_device}`) ?? born);
    return quiet > HOST_QUIET_MS || (quiet > HOST_BLINK_MS && !macOnline(bot.owner_id));
  }
  /** 글마다 카드 없이 기다리거나 끝난 부르기: [{ bot, name, run, state: 'waiting'|'failed'|'cancelled', error?, until? }]. Mac 이 켜져 있어 곧 카드가 올 것은 넣지 않아요 */
  function callLines(list) {
    const asked = list.filter((m) => m.meta?.svcMentions?.length && !m.deleted).map((m) => m.id);
    const out = new Map();
    for (const r of asked.length ? s$.callsOf.all(JSON.stringify(asked)) : []) {
      const waiting = r.state === 'waiting_mac';
      if (waiting && !hostAway(r)) continue;
      const line = { bot: r.bot_id, name: r.name, run: r.id, ...(waiting ? { state: 'waiting', until: iso(r.expires_at) } : { state: r.state, error: roomError(r) }) };
      (out.get(r.message_id) || out.set(r.message_id, []).get(r.message_id)).push(line);
    }
    return out;
  }
  const sayCall = (messageId) => { const m = q.message.get(messageId); if (m && !m.deleted) broadcastMessage(m.room_id, messageOut(m.id), 'message.updated'); };
  /** 카드 없는 부르기의 상태가 바뀜: 부른 글을 다시 보내 줄을 고치게 해요 */
  function callChanged(id) {
    const r = s$.run.get(id);
    if (!r?.message_id || r.card_message_id) return;
    if (r.state === 'waiting_mac') {
      const away = hostAway(s$.bot.get(r.bot_id) || r);
      if (told.get(id) === away) return;
      told.set(id, away);
    } else told.delete(id);
    sayCall(r.message_id);
  }
  /** 기다리는 사이 Mac 이 꺼지거나 켜진 것을 알려요(정리할 때마다, Mac 이 일을 받으러 올 때) */
  function tellHosts(owner = 0) {
    const next = new Map();
    for (const r of s$.waitingCalls.all()) {
      const away = owner && r.owner_id !== owner ? told.get(r.id) : hostAway(r);
      if (away !== undefined) next.set(r.id, away);
      if (away !== told.get(r.id)) sayCall(r.message_id);
    }
    told = next;
  }

  /** 봇 글(meta.svcBot.run)마다 이미 끝난 실행의 끝(state·error). 카드 글이 아직 '일하는 중'이면 앱이 이것을 따라요(app/src/lib/serviceBots.js cardRun) */
  function cardEnds(list) {
    const runs = list.map((m) => m.meta?.svcBot?.run).filter(Number.isSafeInteger);
    return runs.length ? new Map(s$.runEnds.all(JSON.stringify(runs)).map((r) => [r.id, { state: r.state, error: roomError(r) }])) : new Map();
  }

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
    // 이 방에 보이는 이름(회사 워크스페이스면 진짜 이름)과 회사 밖에서 보이는 이름을 함께 봐요
    const clash = q.members.all(roomId).some((m) => m.user_status !== 'deleted' && ((m.bot_alias && nameKeyOf(m.bot_alias) === nameKey)
      || [m.name, shownNameOf(m.user_id, roomId)].some((name) => nameKeyOf(name) === nameKey || nameKeyOf(`${name}님의 봇`) === nameKey))) // hangul-ok: 저장하는 기본 봇 이름 검사(데이터)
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
  // why: 멈춘 까닭(그 방에서 봇을 뺐는지 'unplaced', 주인이 그 방에 더는 없는지 'left_room')
  function unplace(bot, roomId, why = 'unplaced') {
    s$.dropPlace.run(bot.id, roomId);
    s$.keepName.run(bot.id, roomId);
    trig?.onUnplaced(bot.id, roomId);
    s$.dropBotRoomInbox.run(bot.id, roomId);
    for (const r of s$.liveRunsOfBotRoom.all(bot.id, roomId)) cancelRun(r, why);
  }

  /** 스스로 도는 일(예약·웹훅·이벤트)의 결과를 올릴 방. 봇이 놓여 있고 주인이 아직 거기 있을 때만이고(잠시 중지된 주인도 있는 것으로 봐요: 다시 쓰게 되면 그사이 온 일이 거기 올라가게), 아니면 null(봇 화면에만 남음).
   * 상대가 워크스페이스에서 빠져 보낼 수 없는 1:1 대화로 보내 번번이 실패하지 않게요. 정해 둔 곳은 그대로라 다시 쓸 수 있게 되면 그리로 가요. */
  function targetFor(bot, roomId) {
    return roomId && s$.place.get(bot.id, roomId) && stillIn(roomId, bot.owner_id) && !dmContactBlocked(q.room.get(roomId), bot.owner_id) ? roomId : null;
  }

  // ---------- 대기열

  /**
   * 요청 하나를 줄 세우고(queued) 실행 줄(waiting_mac)을 만들어요. 주인의 Mac 들에 svc.inbox 를 알려요.
   * payload(웹훅 본문·예약 회차)는 여기서 주인 공개 열쇠로 봉해 sealed_payload 에만 둬요(평문은 DB 에 쓰지 않음, svcSeal.js).
   * 멘션은 payload 가 없어요(Mac 이 그 글을 직접 읽음). 돌려주는 값은 요청 번호와 실행 번호.
   */
  // sealed: 주인 Mac 이 이미 주인 공개 열쇠로 봉한 본문(봇 대화, 서버는 평문을 보지 않음). 그때는 요청 번호(id)도 봉할 때 쓴 값을 써요.
  // ext: 외부 출처(svcConnect.js receive): { ref(답할 곳), asker(외부 사람), cap('safe' = [이번만 실행]은 안전 모드), depth(봇→봇 사슬) }
  // hold: 본문을 마저 읽는 동안(ms) Mac 이 받아 가지 않아요. 다 읽으면 fill, 그 전에 서버가 꺼졌으면 시간이 지난 뒤 처음 적은 본문으로 받아 가요
  function enqueue(bot, { kind, source, triggerId = null, roomId = null, messageId = null, askerId = null, payload, sealed = '', id: givenId = '', ext: x = null, hold = 0 }) {
    const id = givenId || crypto.randomBytes(16).toString('base64url');
    const t = clock();
    const sealedPayload = !sealed && payload !== undefined ? sealFor(bot, id, payload, t) : sealed;
    const extRef = x?.ref ? JSON.stringify(x.ref) : '';
    // 큐에 넣을 때 서버가 정한 실행 권한을 보관합니다. 설정을 나중에 바꿔도 이미 받은 작업의 권한은 변하지 않아요.
    const cap = kind === 'webhook' && payload?.action === 'raw' ? 'raw' : x?.cap || '';
    s$.addInbox.run(id, bot.id, bot.owner_id, triggerId, kind, source, roomId, messageId, askerId, sealedPayload, t, t + SVC_INBOX_TTL_MS, extRef, x?.asker ? JSON.stringify(x.asker) : '', cap, x?.depth || 0);
    if (hold) s$.lease.run(t + hold, 0, 0, id);
    const run = s$.addRun.run(bot.id, bot.owner_id, id, triggerId, kind, roomId, askerId, t, source, extRef, x?.depth || 0, messageId);
    const runId = Number(run.lastInsertRowid);
    if (messageId) told.set(runId, hostAway(bot)); // 부른 글은 이제 올라가며 줄이 함께 가요(같은 글을 앞서 보내지 않게)
    sendTo(bot.owner_id, { type: 'svc.inbox', botId: bot.id });
    runChanged(s$.run.get(runId));
    return { id, runId };
  }
  const sealFor = (bot, id, payload, t = clock()) => { const owner = q.userById.get(bot.owner_id); return sealInbox(payload, { userId: owner.id, publicKey: owner.public_key }, { botId: bot.id, inboxId: id, at: t }); };
  /** hold 로 적어 둔 요청에 다 읽은 본문을 넣고 받아 가게 해요. 그사이 지워졌거나 받아 갔으면 그대로 둬요 */
  function fill(bot, id, payload) {
    if (s$.fillInbox.run(sealFor(bot, id, payload), id).changes) sendTo(bot.owner_id, { type: 'svc.inbox', botId: bot.id });
  }
  /** 그 서비스에서 온 요청을 지워요(연결을 끊거나 봇에서 뺄 때). 기다리던 실행은 멈춘 것으로 끝내요. 도는 중인 것은 그대로 끝나요 */
  function dropFrom(botId, source) {
    for (const i of s$.inboxFrom.all(botId, source)) {
      const run = s$.runOfInbox.get(i.id);
      s$.dropInbox.run(i.id);
      if (run && ['waiting_mac', 'running', 'needs_owner'].includes(run.state)) cancelRun(run, 'disconnected');
    }
  }
  /** 아직 시작하지 않은 요청의 결과 올릴 곳이 바뀜(자동 실행을 고침): 새 곳으로 옮기고, 앞 채널에서는 그 실행이 끝난 것으로 보이게 해요 */
  function moveTo(i, roomId) {
    const run = s$.runOfInbox.get(i.id);
    s$.moveInbox.run(roomId, i.id);
    if (!run) return;
    markCard(run, { stopped: true }); // 앞 채널에 남는 카드
    s$.moveRun.run(roomId, run.id);
    if (run.room_id && q.room.get(run.room_id)) broadcastRoom(run.room_id, 'svc.run', { ...runFor(run), state: 'cancelled' });
    runChanged(s$.run.get(run.id));
  }
  /** 하는 사이에 끊었거나 다른 연결로 바꾼 서비스의 일인지(연결로 온 요청만) */
  const cutOff = (i) => i.kind === 'ext' && !!ext && !ext.linked(i);
  /** 연결이 없어진 일은 다시 줄 세우지 않고 끝내요. 봉한 요청도 남기지 않아요 */
  function endCutOff(i, t) {
    const run = s$.runOfInbox.get(i.id);
    s$.dropInbox.run(i.id);
    if (run) cancelRun(run, 'disconnected', t);
    audit({ id: i.bot_id, owner_id: i.owner_id }, 'run_end', { room: i.room_id, source: i.source, detail: 'cancelled:disconnected' });
  }
  /** 멈추기를 눌렀는데 아직 끝나지 않은 실행인지 */
  const stopping = (run) => run?.error === 'stopping' && ['running', 'needs_owner'].includes(run.state);
  /** 맡은 Mac 없이 끝난 실행: 카드 글은 그 Mac 만 고칠 수 있어, 카드에 끝난 표지(meta.svcBot 의 stopped 또는 failed: 까닭)를 남겨요 */
  function markCard(run, mark) {
    const card = run.card_message_id ? q.message.get(run.card_message_id) : null;
    const meta = card && !card.deleted ? json(card.meta || '{}', {}) : null;
    if (meta?.svcBot?.run !== run.id) return;
    q.setMeta.run(JSON.stringify({ ...meta, svcBot: { ...meta.svcBot, ...mark } }), card.id);
    broadcastMessage(card.room_id, messageOut(card.id), 'message.updated');
  }
  /** 서버가 실행을 멈춘 것으로 끝내는 모든 길. 그 Mac 은 끝난 실행의 카드를 고칠 수 없으니 카드에 표지를 남기고 알려요 */
  function cancelRun(run, why, t = clock()) {
    s$.setRun.run('cancelled', why, null, t, run.id);
    markCard(run, { stopped: true });
    runChanged(run);
  }
  /** 맡은 Mac 없이 멈춤으로 끝내요. 봉한 요청은 [다시 하기]를 위해 둬요 */
  function endStopped(run, i, actor = null) {
    const t = clock();
    if (i) s$.keepInbox.run(t, i.id);
    cancelRun(run, 'cancelled', t);
    audit(s$.bot.get(run.bot_id) || { id: run.bot_id, owner_id: run.owner_id }, 'run_end', { ...(actor ? { actor } : {}), room: run.room_id, source: run.source, detail: 'cancelled:cancelled' });
  }
  /** 다시 줄 세워요. 보내기 허용을 기다리던 것은 해 본 것으로 세지 않아요 */
  function putBack(i) {
    const run = s$.runOfInbox.get(i.id);
    s$.requeue.run(i.tries - i.held, i.id);
    if (run) { s$.setRun.run('waiting_mac', '', null, null, run.id); runChanged(run); }
    sendTo(i.owner_id, { type: 'svc.inbox', botId: i.bot_id });
  }
  // 임대가 끝난 요청은 다시 줄 세우거나(3번까지. 보내기 허용을 기다리던 것은 시작하지 않았으니 세지 않음) 실패로, 24시간이 지난 요청은 만료로 바꿔요. Mac 이 요청을 받으러 올 때마다 돌아서 이 일만 해요.
  function sweepQueue(t) {
    for (const i of s$.leaseOver.all(t)) {
      if (cutOff(i)) { endCutOff(i, t); continue; }
      const run = s$.runOfInbox.get(i.id);
      if (stopping(run)) { endStopped(run, i); continue; }
      if (i.tries >= SVC_TRIES_MAX && !i.held) {
        s$.endInbox.run('failed', t, i.id);
        if (run) { s$.setRun.run('failed', 'lease', null, t, run.id); markCard(run, { failed: 'lease' }); runChanged(run); }
        const bot = db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(i.bot_id);
        if (bot) audit(bot, 'run_end', { room: i.room_id, detail: 'failed:lease' });
      } else {
        putBack(i);
      }
    }
    const expired = new Map();
    for (const i of s$.ttlOver.all(t)) {
      s$.endInbox.run('expired', t, i.id);
      const run = s$.runOfInbox.get(i.id);
      if (run) { s$.setRun.run('failed', 'expired', null, t, run.id); markCard(run, { failed: 'expired' }); runChanged(run); }
      const bot = db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(i.bot_id);
      if (bot) {
        audit(bot, 'run_end', { room: i.room_id, detail: 'failed:expired' });
        if (!bot.deleted_at) expired.set(bot.id, { bot, push: !!expired.get(bot.id)?.push || !AUTO_KINDS.includes(i.kind) });
      }
    }
    // 주인 알림은 봇마다 한 번(같은 때 여러 요청이 만료돼도). 스스로 하는 일(둘러보기·기억 정리)뿐이면 폰에는 알리지 않아요: 시킨 일이 아니에요
    for (const { bot, push } of expired.values()) {
      const about = { botId: bot.id, botName: bot.name };
      notifyUser(bot.owner_id, 'svc_run_expired', about, push && { ...about, at: t });
    }
  }
  /**
   * at 에 만료된 일을 폰에 알려도 되는지(보내기 바로 앞에서 물어요: 받는 시간 밖이라 보내지 않은 것은 알린 것이 아니에요). 되면 다 보낸 뒤 한 번 부를 함수를 줘요.
   * 한 폰이라도 받았을 때만(got) 알렸다고 적어요. 아무 폰도 받지 못했으면 다음에 만료될 때 다시 알려요. 보내는 동안(다시 해 보는 동안 포함) 또 만료된 것은 보내지 않아요.
   */
  const awayOut = new Set(); // 지금 알리는 중인 봇
  const tellAway = (botId, at) => {
    const bot = awayOut.has(botId) ? null : s$.awayHost.get(at, botId, SVC_INBOX_TTL_MS);
    if (!bot) return null;
    awayOut.add(botId);
    return (got) => { awayOut.delete(botId); if (got) s$.toldAway.run(at, botId, bot.host_device); };
  };
  /** 30초마다(server.js svcTick): 줄 정리와 오래된 기록 지우기. 만료·실패한 요청은 7일 뒤 지워요. */
  function sweep(t = clock()) {
    sweepQueue(t);
    s$.purgeInbox.run(t - SVC_KEEP_ENDED_MS);
    s$.purgeRuns.run(t - SVC_RUNS_KEEP_MS);
    s$.purgeAudit.run(t - SVC_AUDIT_MS);
    for (const { id } of s$.gone.all(t - SVC_GONE_MS)) { eraseSvcBotRows(db, id); s$.drop.run(id); }
    for (const [key, at] of hosts) if (t - at > HOST_QUIET_MS) hosts.delete(key);
    tellHosts();
    ext?.sweep(t);
  }

  // ---------- 글 쓰기에서 부르는 확인

  /** 봇이나 @부르기 자동 실행을 멈춰 두어 부를 수 없는지(앱 serviceBotAuto.mjs restingBot 과 같은 규칙) */
  const resting = (bot) => bot.state !== 'on' || trig?.mentionOf(bot.id)?.state === 'paused';

  /** 사람이 쓴 글의 meta.svcMentions 확인: 그 방에 놓인 봇이고 부를 수 있는 사람이어야 해요. 멈춘 봇이 있으면 채널 봇처럼 글을 받지 않아요(글은 보낸 사람의 입력칸에 남음). 확인한 봇 번호들을 돌려줘요. */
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
        const owner = shownNameOf(bot.owner_id, roomId);
        throw new HttpError(403, 'svc_bot_not_allowed', 'errors.svc_bot_not_allowed', { botId: bot.id }, { name: bot.name, owner });
      }
      if (resting(bot)) throw new HttpError(409, 'ai_mention_unavailable', 'errors.ai_mention_unavailable');
    }
    return ids;
  }
  /** 글을 저장한 뒤(같은 트랜잭션): 부른 봇마다 요청을 줄 세워요 */
  function enqueueMentions(roomId, messageId, user, ids) {
    for (const id of ids) {
      const bot = s$.bot.get(id);
      if (!bot) continue;
      enqueue(bot, { kind: 'mention', source: 'ohabout', triggerId: trig?.mentionOf(bot.id)?.id ?? null, roomId, messageId, askerId: user.id });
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
      if (run.asker_id && run.asker_id !== user.id && run.kind !== 'ext') out.svcAskedBy = run.asker_id;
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
    const empty = memberIds(roomId).size === 0; // 줄 그대로: 1:1 대화는 두 사람이 다시 함께할 수 있어 비지 않아요
    if (mine) {
      const bot = db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(mine.bot_id);
      unplace(bot, roomId, 'left_room');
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

  /** 계정을 지우기 전: 그 사람이 남의 봇에 시켜 아직 끝나지 않은 실행들(eraseAccountData 가 cancelled 로 끝내요). 지운 뒤 runEnded 로 카드에 표지를 남기고 알려요 */
  const askedOf = (userId) => s$.askedLive.all(userId);
  const runEnded = (run) => { markCard(run, { stopped: true }); runChanged(run); };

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
        // 같은 만들기를 다시 보낸 것이면 앞서 만든 그 봇이에요(이름을 고쳐 보냈어도). 지웠으면 다시 만들지 않아요
        const creationId = b.creationId ?? '';
        if (b.creationId !== undefined) {
          if (typeof creationId !== 'string' || !CREATION_ID_RE.test(creationId)) throw new HttpError(400, 'bad_creation_id', 'errors.bad_creation_id');
          const was = s$.byCreation.get(user.id, creationId);
          if (was) return { bot: botOut(ownBot(user, was.id)), replayed: true };
        }
        const name = cleanName(b.name);
        const handle = cleanHandle(b.handle);
        const hostDevice = deviceOf(b.hostDevice);
        const who = b.whoCanAsk ?? 'me';
        if (!SVC_WHO.includes(who)) throw new HttpError(400, 'bad_who_can_ask', 'errors.bad_who_can_ask');
        const askList = b.askList === undefined ? [] : cleanAskList(user, b.askList);
        ownNameFree(user.id, nameKeyOf(name));
        handleFree(handle);
        const t = clock();
        const id = Number(s$.insert.run(user.id, name, nameKeyOf(name), handle, hostDevice, hostNameOf(b.hostName), who, JSON.stringify(askList), t, t, creationId).lastInsertRowid);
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
        if (b.hostName !== undefined || next.host_device !== bot.host_device) next.host_name = hostNameOf(b.hostName); // 이름 없이 옮기면(옛 앱) 앞 Mac 의 이름을 남기지 않아요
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
          next.platform = '';
        }
        if (b.platform !== undefined) {
          if (b.platform !== '' && (typeof b.platform !== 'string' || !PLATFORM_RE.test(b.platform))) throw new HttpError(400, 'bad_platform', 'errors.bad_platform_2');
          if (b.baseRev !== bot.rev) throw new HttpError(409, 'stale', 'errors.stale_3', { rev: bot.rev, sealed: bot.sealed }); // 다른 기기가 그사이 바꾼 설정의 플랫폼을 옛 이름으로 덮지 않게
          next.platform = b.platform;
        }
        if (next.name_key !== bot.name_key) {
          ownNameFree(user.id, next.name_key, bot.id);
          for (const p of s$.placesOfBot.all(bot.id)) nameFree(p.room_id, next.name_key, bot.id);
        }
        if (next.handle !== bot.handle) handleFree(next.handle, bot.id);
        s$.update.run(next.name, next.name_key, next.handle, next.host_device, next.host_name, next.state, next.who_can_ask, next.ask_list, next.sealed, next.rev, next.platform, next.ext_ask_list, next.ext_unknown, clock(), bot.id);
        if (next.host_device !== bot.host_device) {
          s$.newHost.run(bot.id);
          for (const i of s$.unbegunOfBot.all(bot.id)) putBack({ ...i, held: 1 }); // 앞 Mac 이 쥔 채 시작하지 않은 것은 새 Mac 이 받아 가요(그대로 두면 새 Mac 은 직접 시킨 일도 못 받음)
        }
        const fields = ['name', 'handle', 'host_device', 'state', 'who_can_ask', 'ask_list', 'sealed', 'platform', 'ext_ask_list', 'ext_unknown'].filter((k) => next[k] !== bot[k]);
        if (fields.length) audit(bot, 'edit', { actor: user.id, detail: fields.join(',') });
        changed(bot);
        if (['name', 'handle', 'state', 'who_can_ask', 'ask_list', 'platform'].some((k) => fields.includes(k))) for (const p of s$.placesOfBot.all(bot.id)) placedChanged(p.room_id);
        return { bot: botOut(s$.bot.get(bot.id)) };
      })),
      R('DELETE', '/api/svc-bots/(\\d+)', T((req, b, [id]) => {
        const user = writer(req);
        const bot = ownBot(user, id);
        for (const p of s$.placesOfBot.all(bot.id)) {
          unplace(bot, p.room_id, 'deleted');
          note(p.room_id, user.id, { action: 'remove', bot: botRef(bot), owner: ownerRef(bot), byOwner: true });
          placedChanged(p.room_id);
        }
        for (const r of s$.liveRunsOfBot.all(bot.id)) cancelRun(r, 'deleted');
        trig?.onBotDeleted(bot.id);
        ext?.onBotDeleted(bot.id);
        // 요청·실행·감사 기록은 봇 화면에서만 볼 수 있어서, 봇이 없어지면 남겨 둘 까닭이 없어요
        eraseSvcBotRows(db, bot.id);
        s$.remove.run(clock(), clock(), bot.id);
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
        const sees = bot && (bot.owner_id === user.id || s$.placesOfBot.all(bot.id).some((p) => canSeeRoom(p.room_id, user.id)));
        if (!sees) throw new HttpError(404, 'not_found', 'errors.not_found_2');
        return { photo: bot.photo };
      }),

      // 방
      R('GET', '/api/rooms/(\\d+)/svc-bots', (req, b, [id]) => {
        const user = person(req);
        const roomId = Number(id);
        visibleRoom(roomId, user.id);
        const inRoom = canSeeRoom(roomId, user.id);
        const bots = s$.placesOfRoom.all(roomId).map((p) => ({ ...p, can: canAsk(p, user.id, roomId) })).map((p) => ({
          id: p.bot_id, name: p.name, handle: p.handle, ownerId: p.owner_id, ownerName: shownNameOf(p.owner_id, roomId), photoV: p.photo_v, state: p.state,
          whoCanAsk: p.who_can_ask, canAsk: p.can, ...(p.can && inRoom ? { platform: p.platform } : {}), // 내 글이 어디로 가는지. 부를 수 없는 사람과 채널 밖 사람에게는 알리지 않아요
          placedAt: iso(p.placed_at), mine: p.owner_id === user.id, triggers: trig ? trig.summaryOf(p.bot_id) : [],
        }));
        return { bots, runs: s$.liveRunsOfRoom.all(roomId).map((r) => runFor(r, user.id)) };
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
        if (!byOwner) notifyUser(bot.owner_id, 'svc_bot_removed', { roomId, roomTitle: room.title, from: shownNameOf(user.id, roomId), botId: bot.id, botName: bot.name });
        return { removed: true };
      })),

      // 대기열(주인 Mac)
      R('POST', '/api/svc-bots/inbox/claim', T((req, b) => {
        const user = person(req);
        const device = deviceOf(b.device);
        const max = b.max === undefined ? 1 : b.max;
        if (!Number.isSafeInteger(max) || max < 1 || max > 4) throw new HttpError(400, 'bad_max', 'errors.bad_max');
        const t = clock();
        hosts.set(`${user.id}/${device}`, t);
        sweepQueue(t);
        const hostName = hostNameOf(b.deviceName);
        if (hostName) s$.nameHost.run(hostName, user.id, device, hostName);
        s$.hostSeen.run(t, user.id, device);
        const held = new Set(Array.isArray(b.held) ? b.held.slice(0, 500) : []);
        const busy = new Set();
        const waiting = new Map(); // `봇/채널` → 허용을 기다리는 수
        for (const r of s$.claimedBots.all(user.id)) {
          if (held.has(r.id) || r.held) waiting.set(`${r.bot_id}/${r.room_id}`, (waiting.get(`${r.bot_id}/${r.room_id}`) || 0) + 1);
          else busy.add(r.bot_id);
        }
        const items = [];
        for (const i of s$.queuedFor.all(user.id, device, t)) {
          if (items.length >= max) break;
          if (busy.has(i.bot_id)) continue; // 봇마다 한 번에 1개(나머지는 줄 섬)
          if (waiting.get(`${i.bot_id}/${i.room_id}`) >= SVC_HELD_MAX && !ASKED_KINDS.includes(i.kind) && i.cap !== 'raw') continue; // 같은 허용을 기다리는 것이 이미 많음(줄에 둠)
          busy.add(i.bot_id);
          if (!s$.claim.run(t + SVC_LEASE_MS, device, crypto.randomBytes(18).toString('base64url'), Array.isArray(b.held) ? 0 : 1, i.id).changes) continue; // held 를 모르는 옛 Mac 은 받자마자 시작해요
          const run = s$.runOfInbox.get(i.id);
          if (run) { s$.setRun.run('running', '', t, null, run.id); runChanged(run); }
          const bot = s$.bot.get(i.bot_id);
          audit(bot, 'run_start', { actor: user.id, room: i.room_id, source: i.source, detail: `try:${i.tries + 1}` });
          items.push(inboxOut(s$.inbox.get(i.id), { payload: true }));
        }
        if ([...told.values()].includes(true)) tellHosts(user.id); // 켜졌지만 앞의 일 때문에 더 기다리는 것
        return { items, leaseMs: SVC_LEASE_MS };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/lease', T((req, b, [id]) => {
        const user = person(req);
        const i = leased(user, id, b.device, b.leaseToken);
        // 멈추기를 알리지 못한 Mac(연결이 끊겼던 앱·옛 앱)은 임대 연장에서 멈춰요
        const run = s$.runOfInbox.get(i.id);
        if (stopping(run)) { endStopped(run, i); return { leaseUntil: iso(clock()) }; }
        const t = clock();
        s$.lease.run(t + SVC_LEASE_MS, b.held === true ? 1 : 0, b.held === true || b.began === false ? 0 : 1, i.id); // began: false 는 받았지만 아직 시작할지 정하지 않은 것
        if (b.held === true && !i.held && i.trigger_id) trig?.nowWaiting(i);
        return { leaseUntil: iso(t + SVC_LEASE_MS), roomId: (s$.inbox.get(i.id) || i).room_id };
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
        // 잘 끝난 일의 봉한 본문은 남기지 않아요. 실패했거나 멈춘 일은 [다시 하기]를 위해 7일 두어요(서버는 풀지 못함).
        // 하는 사이에 연결을 끊은 서비스의 일이면 다시 할 수 없으니 함께 지워요
        if (state === 'done' || cutOff(i)) s$.dropInbox.run(i.id);
        else s$.keepInbox.run(t, i.id);
        if (run) { s$.endRun.run(state, error, platform || run.platform, JSON.stringify(usage), summary, t, run.id); runChanged(run); }
        if (state === 'cancelled' && error === 'ai_consent' && i.trigger_id) s$.upkeepSkipped.run(i.trigger_id);
        audit(s$.bot.get(i.bot_id) || { id: i.bot_id, owner_id: i.owner_id }, 'run_end', { actor: user.id, room: i.room_id, source: i.source, detail: error ? `${state}:${error}` : state });
        return { ok: true, runId: run?.id ?? null };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/release', T((req, b, [id]) => {
        const user = person(req);
        const i = leased(user, id, b.device, b.leaseToken);
        if (cutOff(i)) { endCutOff(i, clock()); return { ok: true }; }
        const run = s$.runOfInbox.get(i.id);
        if (stopping(run)) { endStopped(run, i); return { ok: true }; }
        s$.release.run(Math.max(0, i.tries - 1), i.id);
        if (run) { s$.setRun.run('waiting_mac', '', null, null, run.id); runChanged(run); }
        sendTo(user.id, { type: 'svc.inbox', botId: i.bot_id });
        return { ok: true };
      })),
      R('POST', '/api/svc-bots/inbox/([A-Za-z0-9_-]{22})/retry', T((req, b, [id]) => {
        const user = writer(req);
        const i = INBOX_ID_RE.test(id) ? s$.inbox.get(id) : null;
        if (!i || i.owner_id !== user.id || !s$.bot.get(i.bot_id)) throw new HttpError(404, 'no_svc_request', 'errors.no_svc_request');
        requeue(user, i);
        return { item: inboxOut(s$.inbox.get(i.id)) };
      })),
      // 실패했거나 멈춘 실행을 그 일 그대로 다시(MA6a-01)
      R('POST', '/api/svc-bots/runs/(\\d+)/retry', T((req, b, [id]) => {
        const user = writer(req);
        const run = s$.run.get(Number(id));
        if (!run || run.owner_id !== user.id || !s$.bot.get(run.bot_id)) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
        if (!['failed', 'cancelled'].includes(run.state)) throw new HttpError(409, 'svc_run_not_failed', 'errors.svc_run_not_failed');
        const i = run.inbox_id ? s$.inbox.get(run.inbox_id) : null;
        if (!i) throw new HttpError(409, 'svc_request_gone', 'errors.svc_request_gone');
        return { run: runOut(requeue(user, i)) };
      })),
      // 멈추기: 주인과, 그 채널에서 이 일을 부른 사람만. 남에게는 없는 실행과 같은 답이에요
      R('POST', '/api/svc-bots/runs/(\\d+)/stop', T((req, b, [id]) => {
        const user = writer(req);
        const run = s$.run.get(Number(id));
        const asked = !!run?.room_id && askerOut(run) === user.id && canSeeRoom(run.room_id, user.id);
        if (!run || (run.owner_id !== user.id && !asked) || !s$.bot.get(run.bot_id)) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
        if (!['waiting_mac', 'running', 'needs_owner'].includes(run.state)) return { run: runFor(run, user.id) }; // 그사이 끝남
        const i = run.inbox_id ? s$.inbox.get(run.inbox_id) : null;
        if (i?.state === 'claimed') { s$.setRun.run(run.state, 'stopping', null, null, run.id); runChanged(run); } else endStopped(run, i, user.id);
        return { run: runFor(s$.run.get(run.id), user.id) };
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
          // 이미 받은 번호는 다시 받지 않아요: 잘 끝난 요청은 줄에서 지워지므로 실행 기록에 남은 번호도 봐요(답만 끊겨 다시 보낸 지시가 두 번 돌지 않게)
          if (typeof inboxId !== 'string' || !INBOX_ID_RE.test(inboxId) || s$.inbox.get(inboxId) || s$.runOfInbox.get(inboxId)) throw new HttpError(400, 'bad_request_id', 'errors.bad_request_id_2');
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
        // 봇 대화에서 보낸 글은 봉한 채로 함께 줘요: 답이 오기 전에도 내 다른 Mac 의 대화에 그 글이 보이게(주인만 열 수 있음. 임대 토큰은 주지 않아요)
        return { items: s$.inboxOfBot.all(bot.id).map((i) => ({ ...inboxOut(i), ...(i.kind === 'chat' ? { sealedPayload: i.sealed_payload } : {}) })) };
      }),
      R('GET', '/api/svc-bots/(\\d+)/runs', (req, b, [id], url) => {
        const bot = ownBot(person(req), id);
        const { before, limit } = pageOf(url);
        // 주인에게만: 실행 Mac 이 잠근 요약(svcrun:<실행>, 판 1). 방 구성원에게 가는 svc.run 알림에는 넣지 않아요.
        // again: 실패·멈춘 실행을 그 일 그대로 다시 할 수 있는지(봉한 요청이 아직 있음)
        // request: 주인이 시킨 일의 요청 번호. 답을 받지 못한 기기가 그 지시가 갔는지 알아봐요
        const asked = (r) => (['chat', 'manual'].includes(r.kind) && r.inbox_id ? { request: r.inbox_id } : {});
        const again = (r) => (['failed', 'cancelled'].includes(r.state) ? { again: RETRY_STATES.includes(r.inbox_id ? s$.inbox.get(r.inbox_id)?.state : '') } : {});
        return { runs: s$.runsOfBot.all(bot.id, before, limit).map((r) => ({ ...runOut(r), summary: r.sealed_summary || '', marks: json(r.marks || '{}', {}), ...asked(r), ...again(r) })) };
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
        // 확인을 기다리기 시작하면 주인의 폰에 알려요(폰 알림만: Mac 은 자기 승인 알림이 있음). 누르면 그 봇의 화면이 열리고, 확인은 이 요청을 보낸 Mac(mac)이 들고 있어요.
        // quiet: 같은 보내기 허용을 기다린다고 앞 회차에서 이미 알렸어요
        if (state === 'needs_owner' && run.state !== 'needs_owner' && b.quiet !== true) {
          const bot = s$.bot.get(run.bot_id);
          queuePush(run.owner_id, 'svc_needs_owner', { botId: run.bot_id, botName: bot?.name || '', runId: run.id, mac: user.s_sid || '', ...(run.room_id && q.room.get(run.room_id) ? { roomId: run.room_id } : {}) });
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
  /** 만료·실패·멈춘 요청을 봉한 채 새 실행으로 다시 줄 세워요 → 새 실행 줄 */
  function requeue(user, i) {
    if (!RETRY_STATES.includes(i.state)) throw new HttpError(409, 'svc_request_live', 'errors.svc_request_live');
    if (i.room_id && !s$.place.get(i.bot_id, i.room_id)) throw new HttpError(409, 'svc_bot_not_placed', 'errors.svc_bot_not_placed_2');
    if (cutOff(i)) throw new HttpError(409, 'svc_request_gone', 'errors.svc_request_gone');
    const t = clock();
    s$.retry.run(t + SVC_INBOX_TTL_MS, i.id);
    const run = s$.addRun.run(i.bot_id, i.owner_id, i.id, i.trigger_id, i.kind, i.room_id, i.asker_id, t, i.source, i.ext_ref || '', i.depth || 0, i.message_id);
    audit(s$.bot.get(i.bot_id), 'retry', { actor: user.id, room: i.room_id, source: i.source });
    sendTo(user.id, { type: 'svc.inbox', botId: i.bot_id });
    const row = s$.run.get(Number(run.lastInsertRowid));
    runChanged(row);
    return row;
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
    hosts.set(`${user.id}/${device}`, clock());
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
  return { routes, cardEnds, callLines, enqueue, targetFor, fill, moveTo, dropFrom, audit, auditThrottled, sweep, runLease, checkMentions, enqueueMentions, checkPost, rawResultAllowed, cardEditable, onMemberRemoved, onRoomDeleted, roomsOfOwner, askedOf, runEnded, cancelRun, placedChanged, ownBot, person, writer, botOut, runChanged, tellAway, s$, attach, attachConnect };
}
