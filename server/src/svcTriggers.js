// 서비스 봇 트리거(서비스 봇 설계안 4절, 9절 PR 2): 예약 평가기(cron·RRULE·시간대·놓친 실행)와 웹훅 받기(/hooks/sb/:id), 비밀값 돌리기.
// 표는 db.js migrateSvcBots(svc_bot_triggers·svc_bot_hooks·svc_hook_seen), 봇·대기열은 svcBots.js 예요.
//
// API(주인만. 남의 봇은 없는 봇과 같은 404)
//   GET    /api/svc-bots/:id/triggers
//   POST   /api/svc-bots/:id/triggers { kind: 'schedule'|'webhook'|'mention', action?: 'ai'|'raw', state?: 'on'|'paused', origin?: 'self'|'template'|'moved'|'copy',
//                                      schedule?, missed?: 'once'|'skip', targetRoom?, preset?, filter?, secret?, creationId? }
//          → { trigger, hook?: { id, url, secret } }  비밀값은 이 응답에서 한 번만 보여요(다시 볼 수 없고 [비밀값 다시 만들기]로 새로)
//          같은 봇에 같은 creationId 로 다시 보내면 감사 기록에 있는 트리거를 돌려줘요. 이 응답에 비밀값은 없어요.
//          템플릿·옮긴·복사한 트리거(origin ≠ self)는 state 와 상관없이 멈춘 채 생겨요(설계안 4절 "멈춘 채 시작")
//          멘션 트리거는 봇마다 하나(그 봇을 부르는 글의 동작·지시문, 멈추면 멘션을 받지 않음)
//   PATCH  /api/svc-bots/:id/triggers/:t { action?, state?, pausedBy?, schedule?, missed?, targetRoom?, filter?, sealed?, baseRev?, configVersion? }
//          pausedBy 'consent': 사람이 아니라 앱이 AI 보내기 허용에 맞춰 state 를 바꿈(허용하면 그렇게 멈춘 것만 다시 켬)
//          configVersion 은 편집을 시작할 때 서버가 준 설정 판. sealed 는 내 열쇠로 잠근 지시문("s1.svctrig.<baseRev + 1>.", 키 svctrig:<트리거>).
//          설정 판이나 잠긴 값의 판 번호가 다르면 409 stale.
//   DELETE /api/svc-bots/:id/triggers/:t           받기 주소도 지우고, 이 트리거로 기다리던 요청은 지우고 실행은 cancelled
//   POST   /api/svc-bots/:id/triggers/:t/rotate { secret? }  → { hook: { id, url, secret } } 서명 비밀값 다시 만들기(옛 값은 바로 틀림)
//   외부 연결 트리거(PR 8 바탕, 공급자 PR 9~11 이 kind 를 더함): kind = 꽂힌 공급자 id(svcConnect.js providers, triggers: true)
//          { kind, events?(공급자 cleanEvents 가 확인, 평문: 서버가 걸러야 해서), replySource?(원본에도 답 달기, 기본 끔), action?, targetRoom?, state? }
//          그 봇에 켠 연결(svc_bot_connectors)이 있어야 하고, connector_id 는 그 연결 번호예요(연결을 끊으면 그 트리거가 멈춤)
// 받기 주소: POST /hooks/sb/<id>(로그인 없음, 서명 필수)
//   순서: 1MB 넘으면 413 → 서명(프리셋마다, app/core/hookPresets/verify.mjs) 틀리면 401(없는 주소도 같은 답, 본문은 어디에도 남기지 않음)
//         → 주소마다 분당 60번 넘으면 429 → 봇·트리거가 멈춤이면 202 { ignored }(감사 기록) → 본문 모양(프리셋은 JSON) → 같은 전달 24시간 안이면 200 { duplicate }
//         → 이벤트·프로젝트·브랜치 거르기 → 주인 공개 열쇠로 봉함(svcSeal.js) → 대기열(24시간) → 202 { queued }
//   평문 본문은 메모리에서만 다루고 디스크(DB)·기록(logLine)에 쓰지 않아요. 감사 기록에는 크기·이벤트 이름·결과만.
// 예약 평가기(tick, 서버의 svcTick 이 30초마다): next_at 이 지난 켜진 예약마다, 지난 회차가 여럿이어도 가장 최근 한 번만(missed 'once', 기본)
//   또는 늦은 회차는 건너뜀(missed 'skip': 회차에서 SVC_SCHEDULE_GRACE_MS 안일 때만). 아직 시작하지 않은 앞 회차(주인 Mac 이 꺼짐·앞의 일을 기다림·보내기 허용을 기다림)는
//   건너뛴 것으로 끝내고(실행 cancelled newer) 새 회차 하나만 줄 세워요(dropWaiting): 쌓였다가 한꺼번에 돌지 않게. 봇이 멈춰 있으면 돌리지 않고 다음 회차로. 켜는 순간 이전 회차는 따라잡지 않아요.
// 스스로 하는 일(PR 13, app/core/serviceBotAuto.mjs): kind 'lookaround'(둘러보기)·'upkeep'(기억 정리)은 봇마다 하나씩인 예약 트리거예요.
//   { kind, schedule, state? } 만 받아요(결과 올릴 방·그대로 올리기·놓친 처리·지시문 없음, 놓친 회차는 늘 한 번만). 한 시간에 한 번보다 잦게 돌지 않아요.
//   회차가 되면: 봇이 멈춰 있으면 건너뜀(skip paused) · 기억 정리는 앞 정리 뒤 끝난 실행(둘러보기·기억 정리 빼고)이 없으면 건너뜀(skip no_new)
//   · 같은 트리거의 요청이 실행 중이면 건너뜀(skip busy) · 아직 기다리는 요청(주인 Mac 꺼짐)이 있으면 그 요청을 놓침으로 끝내고(실행 cancelled missed,
//   감사 skip missed) 새 회차 하나만 줄 세워요 → Mac 이 꺼져 있어도 쌓이지 않고 놓친 것은 기록에 남아요.
//   같은 봇의 다른 실행과는 겹치지 않아요(받기 claim 이 봇마다 한 번에 하나만 줌).
import crypto from 'node:crypto';
import { cleanSchedule, lastRun, nextRun, ScheduleError } from './serviceBotSchedule.mjs';
import { classify, EVENTS, SHARE_FIELDS, toMessage } from './hookPresets/events.mjs';
import { ghBranchMatch } from './hookPresets/github.mjs';
import { PRESETS, verify } from './hookPresets/verify.mjs';
import { lockSecret, openSecret } from './svcSeal.js';

export const SVC_HOOK_BODY_MAX = 1024 * 1024; // 받는 본문 상한(1MB)
export const SVC_HOOK_PER_MINUTE = 60; // 받기 주소마다 분당(서명이 맞은 것만 셈. 서명 없는 요청으로 정상 웹훅이 막히지 않게)
export const SVC_HOOK_SEEN_MS = 7 * 24 * 3600e3; // 같은 전달 번호·본문을 거르는 시간(GitHub·고정 토큰 GitLab 은 서명에 시각이 없어서 넉넉히)
export const SVC_HOOK_SEEN_PER_HOOK = 100_000; // 받기 주소 하나가 기억하는 지문 수(넘으면 오래된 것부터 지워 표가 끝없이 커지지 않게)
export const SVC_SCHEDULE_GRACE_MS = 10 * 60e3; // missed 'skip' 에서 "제때"로 보는 늦음
const HOOK_DRAIN_MAX = SVC_HOOK_BODY_MAX + 256 * 1024; // 1MB 를 넘은 본문을 거절한 뒤 흘려 버리는 최대량(넘으면 끊음). 길이를 미리 알린 본문은 처음부터 흘리므로, 조금 넘은 본문이 다 와서 413 사유를 받게 상한보다 조금 크게
const HOOK_INFLIGHT_MAX = 32; // 동시에 본문을 받는 요청 수(서명 확인 전 본문이 메모리에 쌓이지 않게)
const HOOK_ID_RE = /^[A-Za-z0-9_-]{43}$/;
export const CREATION_ID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const KINDS = ['schedule', 'webhook', 'mention'];
export const AUTO_KINDS = ['lookaround', 'upkeep']; // 스스로 하는 일(둘러보기·기억 정리), 봇마다 하나씩
const AUTO_MIN_GAP_MS = 3600e3;
const SCHEDULED = ['schedule', ...AUTO_KINDS];
const ORIGINS = ['self', 'template', 'moved', 'copy'];
const FILTER_MAX = 50;
const TRIGGERS_PER_BOT = 50;
const GITLAB_SIGNING_RE = /^whsec_[A-Za-z0-9+/]{20,200}={0,2}$/;
// 출처마다 전달 번호 머리 하나만 써요(서명된 요청에 다른 출처의 머리를 붙여 다시 보내는 것을 막음, 옛 hooks/ 중계와 같은 규칙)
const DELIVERY = { github: 'x-github-delivery', jira: 'x-atlassian-webhook-identifier', generic: 'x-ohabout-delivery' };
// 서명이 본문만 덮는 HMAC 출처: 전달 번호 머리는 서명 밖이라, 본문 지문도 함께 걸러요(가로챈 요청을 번호만 바꿔 다시 보내도 막힘).
// 범용 받기도 HMAC 이라 같은 본문은 7일에 한 번만 받아요(같은 내용을 두 번 보내려면 본문에 시각·번호를 넣어 주세요).
// GitLab 고정 토큰(X-Gitlab-Token)은 본문을 서명하지 않지만, 번호만 바꿔 다시 보내는 것을 막으려고 본문 지문도 걸러요.
// 범용 서명은 시각(X-Ohabout-Timestamp)을 함께 서명해 5분 안의 요청만 받아요(hookPresets/verify.mjs, 보안 검토 11번).
const BODY_SIGNED = new Set(['github', 'jira', 'generic']);
// 봉한 본문에 함께 넣는 머리(이벤트 이름·전달 번호만. 서명·비밀값 머리는 넣지 않음)
const KEEP_HEADERS = {
  github: ['x-github-event', 'x-github-delivery', 'x-github-hook-id'],
  gitlab: ['x-gitlab-event', 'x-gitlab-event-uuid', 'webhook-id'],
  jira: ['x-atlassian-webhook-identifier', 'x-atlassian-webhook-flow'],
  generic: ['x-ohabout-event', 'x-ohabout-delivery', 'x-ohabout-timestamp'],
};

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
const newHookId = () => crypto.randomBytes(32).toString('base64url');
const newSecret = () => crypto.randomBytes(32).toString('base64url');

export async function readHookBody(req, max = SVC_HOOK_BODY_MAX) {
  const chunks = [];
  let size = 0;
  for await (const c of req.iterator({ destroyOnReturn: false })) {
    size += c.length;
    if (size > max) {
      for (const x of chunks) x.fill(0);
      c.fill(0);
      return null;
    }
    chunks.push(c);
  }
  const body = Buffer.concat(chunks);
  for (const x of chunks) x.fill(0);
  return body;
}

/**
 * 너무 큰 웹훅 본문을 거절해요(413). 사유는 바로 보내되 연결은 남은 본문을 조금(HOOK_DRAIN_MAX) 흘려 버린 뒤에 닫아요.
 * 답을 보내자마자 닫으면 아직 본문을 보내던 쪽은 413 대신 "연결 끊김"을 받아요(WH-01).
 * 흘리는 동안에도 server.js hookGuard 가 IP 자리와 본문 마감(svcHookBodyMs)을 쥐고 있어 큰 본문 여럿으로 연결을 오래 붙잡지 못해요(fix-review 12).
 */
export function refuseTooLarge(req, res, message) {
  if (res.headersSent) return;
  const text = JSON.stringify({ error: { code: 'too_large', message } });
  res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(text), Connection: 'close' });
  if (req.complete) { res.end(text); return; }
  res.write(text);
  let left = HOOK_DRAIN_MAX;
  const onData = (c) => { left -= c.length; if (left < 0) req.destroy(); };
  const done = () => { req.off('data', onData); req.off('end', done); req.off('close', done); res.end(); };
  req.on('data', onData);
  req.once('end', done);
  req.once('close', done);
  req.resume();
}

export function createSvcTriggers(d) {
  const { db, clock, HttpError, enabled, svc, secretKey, hookBase, sendTo, notifyUser = () => {}, rowTx = (fn) => fn(), logLine = () => {}, errInfo = (e) => String(e?.message || e), limitSave = () => {} } = d;
  let connect = null; // svcConnect.js(attachConnect): 외부 연결 트리거의 공급자·봇 연결
  const extKind = (kind) => !!connect?.providers.get(kind)?.triggers;
  const t$ = {
    trigger: db.prepare('SELECT * FROM svc_bot_triggers WHERE id = ?'),
    ofBot: db.prepare('SELECT * FROM svc_bot_triggers WHERE bot_id = ? ORDER BY id'),
    createdFor: db.prepare("SELECT ext_id FROM svc_bot_audit WHERE bot_id = ? AND action = 'trigger_add' AND source = ? ORDER BY id DESC LIMIT 1"),
    mentionOf: db.prepare("SELECT * FROM svc_bot_triggers WHERE bot_id = ? AND kind = 'mention'"),
    insert: db.prepare(`INSERT INTO svc_bot_triggers (bot_id, owner_id, kind, action, state, origin, schedule, missed, next_at, target_room, created_at, updated_at, connector_id, reply_source, events)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`UPDATE svc_bot_triggers SET action = ?, state = ?, schedule = ?, missed = ?, next_at = ?, target_room = ?, sealed = ?, rev = ?, reply_source = ?, events = ?, updated_at = ?,
      connector_id = ?, paused_by = ? WHERE id = ?`),
    fired: db.prepare('UPDATE svc_bot_triggers SET next_at = ?, last_at = COALESCE(?, last_at) WHERE id = ?'),
    stop: db.prepare("UPDATE svc_bot_triggers SET state = 'paused', next_at = NULL, updated_at = ? WHERE id = ?"),
    remove: db.prepare('DELETE FROM svc_bot_triggers WHERE id = ?'),
    due: db.prepare(`SELECT t.* FROM svc_bot_triggers t JOIN svc_bots b ON b.id = t.bot_id
      WHERE t.kind IN ('schedule', 'lookaround', 'upkeep') AND t.state = 'on' AND t.next_at IS NOT NULL AND t.next_at <= ? AND b.deleted_at IS NULL ORDER BY t.next_at LIMIT 200`),
    autoOf: db.prepare('SELECT * FROM svc_bot_triggers WHERE bot_id = ? AND kind = ?'),
    liveOfTrigger: db.prepare("SELECT * FROM svc_bot_inbox WHERE trigger_id = ? AND state IN ('queued', 'claimed') ORDER BY created_at, rowid"),
    missInbox: db.prepare("DELETE FROM svc_bot_inbox WHERE id = ? AND began = 0 AND (state = 'queued' OR held = 1)"), // 한 번도 시작하지 않은 앞 회차(실행 줄·감사 기록은 남음). 도는 중이거나 하다가 끊긴 것은 두어요
    // 기억 정리: 앞 정리 뒤에 끝난 실행(봇 대화·멘션·예약·외부 요청 등. 둘러보기·기억 정리는 빼요)
    newRuns: db.prepare("SELECT COUNT(*) AS n FROM svc_bot_runs WHERE bot_id = ? AND kind NOT IN ('lookaround', 'upkeep') AND state IN ('done', 'failed', 'cancelled') AND ended_at > ?"),
    hook: db.prepare('SELECT * FROM svc_bot_hooks WHERE id = ?'),
    hookOf: db.prepare('SELECT * FROM svc_bot_hooks WHERE trigger_id = ?'),
    addHook: db.prepare('INSERT INTO svc_bot_hooks (id, trigger_id, bot_id, owner_id, preset, secret_enc, filter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    setHookFilter: db.prepare('UPDATE svc_bot_hooks SET filter = ? WHERE id = ?'),
    rotate: db.prepare('UPDATE svc_bot_hooks SET secret_enc = ?, rotated_at = ? WHERE id = ?'),
    hookHit: db.prepare('UPDATE svc_bot_hooks SET last_at = ? WHERE id = ?'),
    adopt: db.prepare("UPDATE svc_bot_triggers SET kind = ?, connector_id = ?, events = ?, updated_at = ? WHERE id = ? AND kind = 'webhook'"),
    dropHook: db.prepare('DELETE FROM svc_bot_hooks WHERE id = ?'),
    dropSeen: db.prepare('DELETE FROM svc_hook_seen WHERE hook_id = ?'),
    seen: db.prepare('SELECT 1 FROM svc_hook_seen WHERE hook_id = ? AND key = ? AND at > ?'),
    markSeen: db.prepare('INSERT OR REPLACE INTO svc_hook_seen (hook_id, key, at) VALUES (?, ?, ?)'),
    purgeSeen: db.prepare('DELETE FROM svc_hook_seen WHERE at < ?'),
    trimSeen: db.prepare('DELETE FROM svc_hook_seen WHERE hook_id = ? AND at < (SELECT at FROM svc_hook_seen WHERE hook_id = ? ORDER BY at DESC LIMIT 1 OFFSET ?)'),
    dropTriggerInbox: db.prepare("DELETE FROM svc_bot_inbox WHERE trigger_id = ? AND state IN ('queued', 'claimed', 'kept')"),
    liveRunsOfTrigger: db.prepare("SELECT * FROM svc_bot_runs WHERE trigger_id = ? AND state IN ('waiting_mac', 'running', 'needs_owner')"),
    count: db.prepare('SELECT COUNT(*) AS n FROM svc_bot_triggers WHERE bot_id = ?'),
  };

  const hookUrl = (req, id) => `${hookBase(req)}/hooks/sb/${id}`;
  // 다음 회차나 마지막 호출만 갱신됐을 때는 편집을 방해하지 않아요. 잠긴 본문의 판 번호는 봉함과 함께 그대로 관리합니다.
  const configVersionOf = (t, hook) => crypto.createHash('sha256').update(JSON.stringify([
    t.id, t.action, t.schedule, t.missed, t.target_room, t.rev, t.reply_source, t.events, hook?.filter,
  ])).digest('base64url');
  function triggerOut(t, req) {
    const h = t.kind === 'webhook' ? t$.hookOf.get(t.id) : null;
    return {
      id: t.id, botId: t.bot_id, kind: t.kind, action: t.action, state: t.state, origin: t.origin,
      schedule: t.schedule ? json(t.schedule, null) : null, ...(brokenSchedule(t) ? { broken: true } : {}), missed: t.missed, nextAt: iso(t.next_at), lastAt: iso(t.last_at),
      targetRoom: t.target_room, sealed: t.sealed, rev: t.rev, configVersion: configVersionOf(t, h), createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
      ...(t.state === 'paused' && t.paused_by ? { pausedBy: t.paused_by } : {}),
      ...(t.connector_id != null || extKind(t.kind) ? { connectorId: t.connector_id ?? null, replySource: !!t.reply_source, events: json(t.events || '{}', {}) } : {}),
      ...(h ? { hook: { id: h.id, url: hookUrl(req, h.id), preset: h.preset, filter: json(h.filter, {}), lastAt: iso(h.last_at), rotatedAt: iso(h.rotated_at) } } : {}),
    };
  }
  function ownTrigger(bot, tid) {
    const t = t$.trigger.get(Number(tid));
    if (!t || t.bot_id !== bot.id) throw new HttpError(404, 'no_svc_trigger', 'errors.no_svc_trigger');
    return t;
  }
  function schedOf(raw) {
    try {
      return cleanSchedule(raw, clock());
    } catch (e) {
      if (e instanceof ScheduleError) throw new HttpError(400, e.code, e.key, undefined, e.params);
      throw e;
    }
  }
  // 스스로 하는 일은 한 시간에 한 번보다 잦게 돌지 않아요(주인 플랜 사용량). 앞으로 이틀 안의 회차를 봐요.
  function autoSchedOf(raw) {
    const s = schedOf(raw);
    const now = clock();
    let t = nextRun(s, now);
    for (let i = 0; t != null && i < 100; i += 1) {
      const next = nextRun(s, t);
      if (next == null || next - now > 2 * 86400e3) break;
      if (next - t < AUTO_MIN_GAP_MS) throw new HttpError(400, 'schedule_too_often', 'errors.schedule_too_often');
      t = next;
    }
    return s;
  }
  // 결과 올릴 방은 그 봇이 놓인 방만(null 이면 봇 화면에만)
  function targetOf(bot, v) {
    if (v === null || v === undefined) return null;
    if (!Number.isSafeInteger(v) || !svc.s$.place.get(bot.id, v)) throw new HttpError(400, 'svc_bot_not_placed', 'errors.svc_bot_not_placed_3');
    return v;
  }
  function filterOf(preset, raw) {
    if (raw === undefined || raw === null) return {};
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'bad_filter', 'errors.bad_filter');
    const out = {};
    const list = (k, ok) => {
      if (raw[k] === undefined) return;
      const v = raw[k];
      if (!Array.isArray(v) || v.length > FILTER_MAX || v.some((x) => typeof x !== 'string' || !x || x.length > 255 || !ok(x))) throw new HttpError(400, 'bad_filter', 'errors.bad_filter');
      if (v.length) out[k] = [...new Set(v)];
    };
    const unknown = Object.keys(raw).find((k) => !['events', 'projects', 'branches', 'share'].includes(k));
    if (unknown) throw new HttpError(400, 'bad_filter', 'errors.bad_filter');
    if (preset === 'generic' && ['events', 'projects', 'branches'].some((k) => raw[k]?.length)) throw new HttpError(400, 'bad_filter', 'errors.bad_filter_2');
    list('events', (x) => EVENTS[preset].includes(x));
    list('projects', () => true);
    list('branches', () => true);
    list('share', (x) => SHARE_FIELDS.includes(x));
    return out;
  }
  // 외부 연결 트리거의 고른 이벤트·거르기(공급자 cleanEvents 가 모양을 정함, 없으면 4KB 안의 객체)
  function eventsOf(kind, raw) {
    if (raw === undefined || raw === null) return {};
    const p = connect.providers.get(kind);
    if (p.cleanEvents) {
      try { return p.cleanEvents(raw); } catch (e) {
        // 공급자가 던진 오류는 한국어 글에 사전 키(key·params)를 달고 와요: 요청의 언어로 다시 만들어요(HttpError)
        if (typeof e?.key === 'string') throw new HttpError(400, 'bad_events', e.key, undefined, e.params);
        throw new HttpError(400, 'bad_events', e?.message || 'errors.bad_events');
      }
    }
    if (typeof raw !== 'object' || Array.isArray(raw) || JSON.stringify(raw).length > 4096) throw new HttpError(400, 'bad_events', 'errors.bad_events');
    return raw;
  }
  // 그 봇에 켠 연결(없거나 꺼져 있으면 외부 연결 트리거를 켤 수 없음)
  function connectorFor(bot, kind, { on = true } = {}) {
    const k = connect.connectorOf(bot.id, kind);
    if (!k || !k.connection_id) throw new HttpError(409, 'no_connector', 'errors.no_connector_2');
    if (on && k.state !== 'on') throw new HttpError(409, 'connector_off', 'errors.connector_off');
    return k;
  }
  function secretOf(preset, given) {
    if (given === undefined) return newSecret();
    if (preset !== 'gitlab' || typeof given !== 'string' || !GITLAB_SIGNING_RE.test(given)) {
      throw new HttpError(400, 'bad_secret', 'errors.bad_secret');
    }
    return given;
  }
  function sealedPatch(t, b) {
    const baseRev = b.baseRev;
    if (!Number.isSafeInteger(baseRev) || baseRev < 0) throw new HttpError(400, 'bad_rev', 'errors.bad_rev');
    const sealed = b.sealed;
    if (typeof sealed !== 'string' || !sealed || sealed.length > 256 * 1024) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_5');
    const head = sealed.split('.', 3);
    if (head[0] !== 's1' || sealed.split('.').length !== 10) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_2');
    if (head[1] !== 'svctrig' || head[2] !== String(baseRev + 1)) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_3');
    if (t.rev !== baseRev) throw new HttpError(409, 'stale', 'errors.stale_3', { rev: t.rev, sealed: t.sealed });
    return { sealed, rev: baseRev + 1 };
  }
  const changed = (bot) => {
    sendTo(bot.owner_id, { type: 'svc.changed', botId: bot.id });
    for (const p of svc.s$.placesOfBot.all(bot.id)) svc.placedChanged(p.room_id);
  };
  // 트리거 하나를 지워요(받기 주소·받은 전달 기록, 이 트리거로 기다리던 요청). 봇 지우기·계정 삭제와 같은 줄을 지워요.
  function dropTrigger(t) {
    const h = t$.hookOf.get(t.id);
    if (h) { t$.dropSeen.run(h.id); t$.dropHook.run(h.id); }
    t$.dropTriggerInbox.run(t.id);
    for (const r of t$.liveRunsOfTrigger.all(t.id)) svc.cancelRun(r, 'trigger_deleted');
    t$.remove.run(t.id);
  }

  // ---------- 예약 평가

  function tick(t = clock()) {
    t$.purgeSeen.run(t - SVC_HOOK_SEEN_MS);
    if (!enabled) return; // 기능 표지가 꺼진 서버는 예약을 돌리지 않아요(정리만)
    // 예약 하나씩 따로 되돌릴 수 있게 감싸요: 틀린 예약 하나가 뒤의 예약(다른 사람의 봇까지)을 막지 않게(MA6a-26).
    for (const trig of t$.due.all(t)) {
      try {
        rowTx(() => fire(trig, t));
      } catch (e) {
        // 멈춤·알림·기록 같은 뒷일이 또 실패해도 다음 예약으로 가요(그 줄은 그대로 두고 다음 점검에서 다시 봐요)
        try { rowTx(() => (e instanceof BadSchedule ? breakSchedule(trig) : retryLater(trig, t, e))); } catch (e2) { logLine('error', 'svc_schedule_failed', { trigger: trig.id, err: errInfo(e2) }); }
      }
    }
  }
  /** 예약 계산(저장된 값이 틀리면 BadSchedule). 저장할 때 cleanSchedule 이 살펴서 보통은 틀리지 않아요. */
  class BadSchedule extends Error {}
  const timing = (fn) => { try { return fn(); } catch (e) { throw new BadSchedule(e?.message || 'bad schedule'); } };
  // 틀린 예약: 멈추고 주인에게 한 번 알려요. 화면은 triggerOut 의 broken 을 보고 시각을 다시 정하게 안내해요.
  function breakSchedule(trig) {
    t$.stop.run(clock(), trig.id);
    const bot = svc.s$.bot.get(trig.bot_id);
    if (!bot) return;
    svc.audit(bot, 'skip', { source: trig.kind, extId: trig.id, detail: 'bad_schedule' });
    notifyUser(bot.owner_id, 'svc_schedule_broken', { botId: bot.id, botName: bot.name });
    changed(bot);
  }
  // 줄 세우기가 실패(잠깐의 오류): 제때로 보는 시간 안이면 다음 점검에서 다시 해 보고, 지났으면 이번 회차를 건너뛴 것으로 적어요.
  function retryLater(trig, t, e) {
    logLine('error', 'svc_schedule_failed', { trigger: trig.id, err: errInfo(e) });
    if (t - trig.next_at <= SVC_SCHEDULE_GRACE_MS) return;
    const bot = svc.s$.bot.get(trig.bot_id);
    if (bot) svc.audit(bot, 'skip', { source: trig.kind, extId: trig.id, detail: 'error' });
    t$.fired.run(nextRun(json(trig.schedule, null), t), null, trig.id);
  }
  const brokenSchedule = (t) => {
    if (!SCHEDULED.includes(t.kind)) return false;
    try { nextRun(json(t.schedule, null), clock()); return false; } catch { return true; }
  };
  function fire(trig, t) {
    const bot = svc.s$.bot.get(trig.bot_id);
    if (!bot) { t$.fired.run(null, null, trig.id); return; }
    const sched = json(trig.schedule, null);
    const slot = timing(() => lastRun(sched, t)) ?? trig.next_at;
    const next = timing(() => nextRun(sched, t));
    const late = t - slot > SVC_SCHEDULE_GRACE_MS;
    const missedMany = slot > trig.next_at; // next_at 뒤로도 회차가 지났음(서버가 꺼져 있었음)
    let fired = null;
    if (AUTO_KINDS.includes(trig.kind)) fired = autoFire(trig, bot, slot, missedMany || late, t);
    else if (bot.state !== 'on') {
      svc.audit(bot, 'skip', { source: 'schedule', extId: trig.id, detail: 'paused' });
    } else if (trig.missed === 'skip' && late) {
      svc.audit(bot, 'skip', { source: 'schedule', extId: trig.id, detail: 'missed' });
    } else {
      const room = svc.targetFor(bot, trig.target_room);
      dropWaiting(trig, bot, t);
      svc.enqueue(bot, {
        kind: 'schedule', source: 'schedule', triggerId: trig.id, roomId: room,
        payload: { source: 'schedule', triggerId: trig.id, slot: iso(slot), missed: missedMany || late, action: trig.action },
      });
      svc.audit(bot, 'schedule', { source: 'schedule', extId: trig.id, room, detail: missedMany || late ? 'caught_up' : 'on_time' });
      fired = slot;
    }
    t$.fired.run(next, fired, trig.id);
  }

  /** 아직 시작하지 않은 앞 회차를 끝내요. 허용을 기다리며 쥐고 있던 Mac 은 svc.run 을 보고 놓아요 */
  function dropWaiting(trig, bot, t, rows = t$.liveOfTrigger.all(trig.id)) {
    for (const i of rows) {
      const run = svc.s$.runOfInbox.get(i.id);
      if (!t$.missInbox.run(i.id).changes) continue;
      const why = i.held || trig.kind === 'schedule' ? 'newer' : 'missed';
      if (run) svc.cancelRun(run, why, t);
      svc.audit(bot, 'skip', { source: trig.kind, extId: trig.id, detail: why });
    }
  }

  /** 받아 간 요청이 이제 허용을 기다리기 시작함: 그것을 알리기 전에 새 회차가 왔으면 이 회차는 건너뛰고(늘 가장 최근 하나만), 결과를 올릴 채널이 바뀌었으면 옮겨요 */
  function nowWaiting(i) {
    const trig = t$.trigger.get(i.trigger_id);
    if (!trig || trig.kind === 'mention' || i.began) return;
    const bot = svc.s$.bot.get(i.bot_id);
    if (SCHEDULED.includes(trig.kind) && t$.liveOfTrigger.all(trig.id).at(-1)?.id !== i.id) return dropWaiting(trig, bot, clock(), [{ ...i, held: 1 }]);
    const room = svc.targetFor(bot, trig.target_room);
    if (room !== i.room_id) svc.moveTo(i, room);
  }

  // 스스로 하는 일 한 회차(머리 설명). 줄 세웠으면 last_at 으로 둘 값(둘러보기는 회차, 기억 정리는 줄 세운 때)을, 아니면 null(기억 정리의 "앞 정리" 기준이 그대로 남게)
  function autoFire(trig, bot, slot, late, t) {
    const skip = (detail) => { svc.audit(bot, 'skip', { source: trig.kind, extId: trig.id, detail }); return null; };
    if (bot.state !== 'on') return skip('paused');
    if (trig.kind === 'upkeep' && t$.newRuns.get(bot.id, trig.last_at ?? trig.created_at).n === 0) return skip('no_new');
    if (t$.liveOfTrigger.all(trig.id).some((i) => i.began || (i.state === 'claimed' && !i.held))) return skip('busy'); // 하다가 끊겨 다시 줄 선 것도 곧 이어서 해요
    dropWaiting(trig, bot, t);
    svc.enqueue(bot, { kind: trig.kind, source: trig.kind, triggerId: trig.id, payload: { source: trig.kind, triggerId: trig.id, slot: iso(slot), missed: late } });
    svc.audit(bot, trig.kind === 'lookaround' ? 'look_around' : 'memory_upkeep', { source: trig.kind, extId: trig.id, detail: late ? 'caught_up' : 'on_time' });
    // 기억 정리는 줄 세운 때를 "앞 정리"로 둬요(따라잡은 회차여도 회차와 지금 사이에 끝난 실행을 다음 밤에 다시 세지 않게)
    return trig.kind === 'upkeep' ? t : slot;
  }

  // ---------- 웹훅 받기

  const counts = new Map(); // 받기 주소 → { minute, n }
  const seenAdds = new Map(); // 받기 주소 → 지문을 줄인 뒤 받은 수(trimSeen)
  let inflight = 0;
  const reply = (res, status, body) => {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const refuse = (res, status, code, message) => reply(res, status, { error: { code, message } });
  function deliveryKeys(h, preset, secret, headers, body) {
    const name = preset === 'gitlab' ? (secret.startsWith('whsec_') ? 'webhook-id' : 'x-gitlab-event-uuid') : DELIVERY[preset];
    const given = typeof headers[name] === 'string' ? headers[name].slice(0, 200) : '';
    const keys = given ? [`d:${given}`] : [];
    if (BODY_SIGNED.has(preset) || preset === 'gitlab' || !given) keys.push(`b:${crypto.createHash('sha256').update(body).digest('hex')}`);
    // 그 받기 주소의 서명 비밀값으로 HMAC 해 둬요(DB 사본으로 본문 지문을 맞혀 볼 수 없게. 비밀값은 서버 보관 열쇠로 잠겨 있음).
    // 서버 보관 열쇠를 바꿔도 지문이 그대로라 24시간 중복 거르기가 처음부터 다시 시작하지 않아요(보안 검토 11번).
    return keys.map((k) => crypto.createHmac('sha256', secret).update(`ohabout/svc-hook-seen/v2|${h.id}|${k}`).digest('hex'));
  }

  /** server.js 의 요청 처리부가 POST /hooks/sb/:id 를 넘겨요. 응답까지 여기서 써요. */
  async function handleHook(req, res, id) {
    if (!enabled) return refuse(res, 404, 'not_found', '없는 경로예요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (req.method !== 'POST') return refuse(res, 405, 'method_not_allowed', 'POST 로 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    const badSignature = () => refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    const h = HOOK_ID_RE.test(id) ? t$.hook.get(id) : null;
    const trig = h && t$.trigger.get(h.trigger_id);
    const bot = trig && svc.s$.bot.get(trig.bot_id);
    // 없는 주소·지운 봇은 본문을 읽지 않고 서명이 틀린 것과 같은 401(보안 검토 7번). 주소는 임의 32바이트라 시간 차이로 있는 주소를 맞힐 수 없어요.
    if (!bot) { res.setHeader('Connection', 'close'); return badSignature(); }
    const tooLarge = () => {
      svc.auditThrottled(bot, 'hook_reject', { source: 'webhook', extId: trig.id, detail: 'too_large' }, 'too_large');
      return refuseTooLarge(req, res, '본문은 1MB까지 받아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    };
    if (Number(req.headers['content-length']) > SVC_HOOK_BODY_MAX) return tooLarge();
    if (inflight >= HOOK_INFLIGHT_MAX) return refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    inflight += 1;
    let body;
    try { body = await readHookBody(req); } finally { inflight -= 1; }
    if (body === null) return tooLarge();
    try {
      const secret = openSecret(secretKey, h.id, h.secret_enc);
      if (!secret || !(await verify({ source: h.preset, secret }, req.headers, body, clock()))) {
        svc.auditThrottled(bot, 'hook_reject', { source: 'webhook', extId: trig.id, detail: `signature:${body.length}` }, 'signature');
        return badSignature();
      }
      const minute = Math.floor(clock() / 60e3);
      const c = counts.get(h.id);
      const n = c?.minute === minute ? c.n + 1 : 1;
      counts.set(h.id, { minute, n });
      if (counts.size > 10000) for (const [k, v] of counts) if (v.minute !== minute) counts.delete(k);
      if (n > SVC_HOOK_PER_MINUTE) {
        svc.auditThrottled(bot, 'hook_reject', { source: 'webhook', extId: trig.id, detail: 'rate' }, 'rate');
        return refuse(res, 429, 'too_many', `받기 주소 하나에 1분에 ${SVC_HOOK_PER_MINUTE}번까지 받아요.`); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      }
      return d.tx(() => accept(req, res, h, trig, bot, secret, body));
    } finally {
      body.fill(0); // 평문 바이트는 다룬 뒤 메모리에서도 지워요
    }
  }
  function accept(req, res, h, trig, bot, secret, body) {
    const t = clock();
    const fresh = svc.s$.bot.get(bot.id);
    const now2 = t$.trigger.get(trig.id);
    if (!fresh || !now2) return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    // 멈춘 동안 온 전달도 받은 것으로 적어요(나중에 같은 전달을 다시 보내 켠 뒤에 실행시키지 못하게, 보안 검토 11번)
    const keys = deliveryKeys(h, h.preset, secret, req.headers, body);
    if (keys.some((k) => t$.seen.get(h.id, k, t - SVC_HOOK_SEEN_MS))) {
      svc.audit(fresh, 'hook_call', { source: 'webhook', extId: trig.id, detail: '200:duplicate' });
      return reply(res, 200, { duplicate: true });
    }
    for (const k of keys) t$.markSeen.run(h.id, k, t);
    // 지문이 상한을 넘으면 오래된 것부터 지워요(500번 받을 때마다 한 번 확인)
    const added = (seenAdds.get(h.id) || 0) + 1;
    seenAdds.set(h.id, added % 500);
    if (added >= 500) t$.trimSeen.run(h.id, h.id, SVC_HOOK_SEEN_PER_HOOK);
    if (fresh.state !== 'on' || now2.state !== 'on') {
      svc.audit(fresh, 'hook_call', { source: 'webhook', extId: trig.id, detail: `202:paused:${body.length}` });
      t$.hookHit.run(t, h.id);
      return reply(res, 202, { ignored: true, reason: 'paused' });
    }
    // 본문: 프리셋은 JSON 만, 범용은 JSON 이면 풀어 두고 아니면 글로(UTF-8)
    const type = String(req.headers['content-type'] || '');
    let value;
    if (/^application\/json\b/i.test(type)) {
      try { value = JSON.parse(body.toString('utf8')); } catch { return refuse(res, 400, 'bad_json', 'JSON 형식이 아니에요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    } else if (h.preset === 'generic') {
      value = body.toString('utf8');
    } else {
      return refuse(res, 415, 'json_only', '본문은 JSON(application/json)으로 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    }
    t$.hookHit.run(t, h.id);
    const filter = json(h.filter, {});
    const out = h.preset === 'generic' ? null : classify({ source: h.preset, share: filter.share }, req.headers, value);
    const event = h.preset === 'generic' ? 'generic' : out?.event || eventName(h.preset, req.headers, value);
    const skip = (why) => {
      svc.audit(fresh, 'hook_call', { source: 'webhook', extId: trig.id, detail: `202:${why}:${event}`.slice(0, 200) });
      return reply(res, 202, { ignored: true, reason: why });
    };
    // Jira 본문의 timestamp(서명 안)가 중복 거르기 기간보다 오래되면 다시 보낸 옛 전달이라 받지 않아요.
    // GitHub 이 웹훅을 만들 때 늘 보내는 확인 신호는 일이 아니에요(MA6b-15). 받은 것으로만 적고 봇을 깨우지 않아요
    if (h.preset === 'github' && req.headers['x-github-event'] === 'ping') return skip('ping');
    if (h.preset === 'jira' && typeof value?.timestamp === 'number' && t - value.timestamp > SVC_HOOK_SEEN_MS) return skip('stale');
    if (filter.events?.length && !(out && filter.events.includes(out.event))) return skip('event');
    if (filter.projects?.length && !(out && filter.projects.includes(out.project))) return skip('project');
    if (filter.branches?.length && out?.branch !== undefined && !filter.branches.some((g) => ghBranchMatch(g, out.branch))) return skip('branch');
    // 그대로 올리기: 올릴 글이 없는 이벤트(프리셋이 모르는 이벤트, text 없는 범용 본문)는 받지 않아요
    if (now2.action === 'raw' && !toMessage({ source: h.preset, share: filter.share }, req.headers, value)) return skip('nothing_to_post');
    const headers = Object.fromEntries(KEEP_HEADERS[h.preset].filter((k) => typeof req.headers[k] === 'string').map((k) => [k, req.headers[k].slice(0, 200)]));
    const room = svc.targetFor(fresh, now2.target_room);
    const { id, runId } = svc.enqueue(fresh, {
      kind: 'webhook', source: h.preset === 'generic' ? 'webhook' : h.preset, triggerId: trig.id, roomId: room,
      payload: { source: h.preset, event, action: now2.action, receivedAt: iso(t), contentType: type.slice(0, 100), headers, share: filter.share ?? SHARE_FIELDS, body: value },
    });
    svc.audit(fresh, 'hook_call', { source: 'webhook', extId: trig.id, room, detail: `202:${event}:${body.length}`.slice(0, 200) });
    return reply(res, 202, { queued: true, request: id, run: runId });
  }
  // 프리셋이 모르는 이벤트의 이름(감사 기록용, 본문 내용은 넣지 않음)
  function eventName(preset, headers, value) {
    const head = preset === 'github' ? headers['x-github-event'] : preset === 'gitlab' ? headers['x-gitlab-event'] : value?.webhookEvent;
    return String(head || 'unknown').replace(/[^A-Za-z0-9_.: -]/g, '').slice(0, 60);
  }

  // ---------- 경로

  function routes(R, T) {
    return [
      R('GET', '/api/svc-bots/(\\d+)/triggers', (req, b, [id]) => {
        const bot = svc.ownBot(svc.person(req), id);
        return { triggers: t$.ofBot.all(bot.id).map((t) => triggerOut(t, req)) };
      }),
      R('POST', '/api/svc-bots/(\\d+)/triggers', T((req, b, [id]) => {
        const user = svc.writer(req);
        limitSave(user);
        const bot = svc.ownBot(user, id);
        let creationSource = '';
        if (b.creationId !== undefined) {
          if (typeof b.creationId !== 'string' || !CREATION_ID_RE.test(b.creationId)) throw new HttpError(400, 'bad_creation_id', 'errors.bad_creation_id');
          creationSource = `trigger-create:${b.creationId}`;
          const receipt = t$.createdFor.get(bot.id, creationSource);
          if (receipt) return { trigger: triggerOut(ownTrigger(bot, receipt.ext_id), req), replayed: true };
        }
        const ext = extKind(b.kind);
        const auto = AUTO_KINDS.includes(b.kind);
        if (!KINDS.includes(b.kind) && !ext && !auto) throw new HttpError(400, 'bad_kind', 'errors.bad_kind_4');
        if (t$.count.get(bot.id).n >= TRIGGERS_PER_BOT) throw new HttpError(409, 'too_many', 'errors.too_many_3', undefined, { triggersPerBot: TRIGGERS_PER_BOT });
        if (auto) {
          if (t$.autoOf.get(bot.id, b.kind)) throw new HttpError(409, 'svc_auto_exists', b.kind === 'lookaround' ? 'errors.svc_auto_exists' : 'errors.svc_auto_exists_2');
          const extra = ['action', 'missed', 'targetRoom', 'preset', 'filter', 'secret', 'events', 'replySource'].find((k) => b[k] !== undefined && b[k] !== null && !(k === 'action' && b[k] === 'ai') && !(k === 'missed' && b[k] === 'once'));
          if (extra) throw new HttpError(400, 'bad_auto', 'errors.bad_auto');
        }
        const action = b.action ?? 'ai';
        if (!['ai', 'raw'].includes(action)) throw new HttpError(400, 'bad_action', 'errors.bad_action_3');
        const origin = b.origin ?? 'self';
        if (!ORIGINS.includes(origin)) throw new HttpError(400, 'bad_origin', 'errors.bad_origin');
        const asked = b.state ?? 'on';
        if (!['on', 'paused'].includes(asked)) throw new HttpError(400, 'bad_state', 'errors.bad_state_2');
        const state = origin === 'self' ? asked : 'paused'; // 템플릿·옮긴·복사한 것은 멈춘 채
        const missed = b.missed ?? 'once';
        if (!['once', 'skip'].includes(missed)) throw new HttpError(400, 'bad_missed', 'errors.bad_missed');
        let schedule = '';
        let next = null;
        if (SCHEDULED.includes(b.kind)) {
          const s = auto ? autoSchedOf(b.schedule) : schedOf(b.schedule);
          schedule = JSON.stringify(s);
          next = nextRun(s, clock());
        } else if (b.schedule !== undefined) throw new HttpError(400, 'bad_schedule', 'errors.bad_schedule');
        if (b.kind === 'mention') {
          if (t$.mentionOf.get(bot.id)) throw new HttpError(409, 'svc_mention_exists', 'errors.svc_mention_exists');
          if (b.targetRoom !== undefined && b.targetRoom !== null) throw new HttpError(400, 'bad_target', 'errors.bad_target_2');
          if (action === 'raw') throw new HttpError(400, 'bad_action', 'errors.bad_action_4');
        }
        const target = targetOf(bot, b.targetRoom);
        let connectorId = null;
        let events = '{}';
        if (ext) {
          connectorId = connectorFor(bot, b.kind, { on: state === 'on' }).connection_id;
          events = JSON.stringify(eventsOf(b.kind, b.events));
        } else if (b.events !== undefined || b.replySource !== undefined) throw new HttpError(400, 'bad_events', 'errors.bad_events_2');
        if (b.replySource !== undefined && typeof b.replySource !== 'boolean') throw new HttpError(400, 'bad_reply_source', 'errors.bad_reply_source');
        let preset = null;
        let filter = {};
        if (b.kind === 'webhook') {
          preset = b.preset ?? 'generic';
          if (!PRESETS.includes(preset)) throw new HttpError(400, 'bad_preset', 'errors.bad_preset');
          filter = filterOf(preset, b.filter);
        } else if (b.preset !== undefined || b.filter !== undefined || b.secret !== undefined) throw new HttpError(400, 'bad_preset', 'errors.bad_preset_2');
        const secret = b.kind === 'webhook' ? secretOf(preset, b.secret) : null;
        const t = clock();
        const tid = Number(t$.insert.run(bot.id, bot.owner_id, b.kind, action, state, origin, schedule, missed, state === 'on' ? next : null, target, t, t, connectorId, b.replySource ? 1 : 0, events).lastInsertRowid);
        let hook;
        if (b.kind === 'webhook') {
          const hookId = newHookId();
          t$.addHook.run(hookId, tid, bot.id, bot.owner_id, preset, lockSecret(secretKey, hookId, secret), JSON.stringify(filter), t);
          hook = { id: hookId, url: hookUrl(req, hookId), secret };
        }
        svc.audit(bot, 'trigger_add', { actor: user.id, source: creationSource, extId: tid, detail: `${b.kind}:${state}${preset ? `:${preset}` : ''}` });
        changed(bot);
        return { trigger: triggerOut(t$.trigger.get(tid), req), ...(hook ? { hook } : {}) };
      })),
      R('PATCH', '/api/svc-bots/(\\d+)/triggers/(\\d+)', T((req, b, [id, tid]) => {
        const user = svc.writer(req);
        limitSave(user);
        const bot = svc.ownBot(user, id);
        const t = ownTrigger(bot, tid);
        if (b.configVersion !== undefined) {
          const hook = t.kind === 'webhook' ? t$.hookOf.get(t.id) : null;
          if (b.configVersion !== configVersionOf(t, hook)) throw new HttpError(409, 'stale', 'errors.stale_4');
        }
        const next = { ...t };
        const auto = AUTO_KINDS.includes(t.kind);
        if (auto && ['action', 'missed', 'targetRoom', 'filter', 'events', 'replySource'].some((k) => b[k] !== undefined)) throw new HttpError(400, 'bad_auto', 'errors.bad_auto');
        if (b.action !== undefined) {
          if (!['ai', 'raw'].includes(b.action) || (t.kind === 'mention' && b.action === 'raw')) throw new HttpError(400, 'bad_action', 'errors.bad_action_3');
          next.action = b.action;
        }
        if (b.state !== undefined) {
          if (!['on', 'paused'].includes(b.state) || ![undefined, 'consent'].includes(b.pausedBy)) throw new HttpError(400, 'bad_state', 'errors.bad_state_2');
          // 앱이 보내기 허용에 맞춰 멈추고 다시 켬(app/electron/serviceBots/autoConsent.mjs): 켜 둔 것만 멈추고, 그렇게 멈춘 것만 다시 켜요. 그사이 사람이 바꿨으면 그대로예요
          if (b.pausedBy && (b.state === 'on' ? t.paused_by !== 'consent' : t.state !== 'on')) return { trigger: triggerOut(t, req) };
          next.state = b.state;
          next.paused_by = b.state === 'paused' && b.pausedBy ? b.pausedBy : ''; // 사람이 정했으면 연결이나 허용이 돌아와도 저절로 바꾸지 않아요
        }
        if (b.missed !== undefined) {
          if (!['once', 'skip'].includes(b.missed)) throw new HttpError(400, 'bad_missed', 'errors.bad_missed');
          next.missed = b.missed;
        }
        if (b.schedule !== undefined) {
          if (!SCHEDULED.includes(t.kind)) throw new HttpError(400, 'bad_schedule', 'errors.bad_schedule');
          next.schedule = JSON.stringify(auto ? autoSchedOf(b.schedule) : schedOf(b.schedule));
        }
        if (b.targetRoom !== undefined) {
          if (t.kind === 'mention') throw new HttpError(400, 'bad_target', 'errors.bad_target_2');
          next.target_room = targetOf(bot, b.targetRoom);
        }
        if (b.sealed !== undefined) Object.assign(next, sealedPatch(t, b));
        if (b.events !== undefined || b.replySource !== undefined) {
          if (!extKind(t.kind)) throw new HttpError(400, 'bad_events', 'errors.bad_events_2');
          if (b.events !== undefined) next.events = JSON.stringify(eventsOf(t.kind, b.events));
          if (b.replySource !== undefined) {
            if (typeof b.replySource !== 'boolean') throw new HttpError(400, 'bad_reply_source', 'errors.bad_reply_source');
            next.reply_source = b.replySource ? 1 : 0;
          }
        }
        // 켤 때 봇이 지금 쓰는 연결로 맞춰요(끊었다 다시 연결하면 번호가 달라져요, MA6b-05)
        if (extKind(t.kind) && next.state === 'on' && t.state !== 'on') {
          if (b.pausedBy && connect.connectorOf(bot.id, t.kind)?.state !== 'on') Object.assign(next, { state: 'paused', paused_by: 'conn' }); // 허용은 돌아왔지만 연결이 끊겨 있으면 연결을 기다려요
          else next.connector_id = connectorFor(bot, t.kind).connection_id;
        }
        // 켜거나 예약을 바꾸면 지금부터 다음 회차를 다시 계산해요(꺼 둔 동안의 회차는 따라잡지 않음)
        if (SCHEDULED.includes(t.kind) && (next.state !== t.state || next.schedule !== t.schedule)) {
          if (next.state === 'on' && brokenSchedule(next)) throw new HttpError(400, 'bad_schedule', 'errors.svc_schedule_broken');
          next.next_at = next.state === 'on' ? nextRun(json(next.schedule, null), clock()) : null;
        }
        if (b.filter !== undefined) {
          if (t.kind !== 'webhook') throw new HttpError(400, 'bad_filter', 'errors.bad_filter_3');
          const h = t$.hookOf.get(t.id);
          t$.setHookFilter.run(JSON.stringify(filterOf(h.preset, b.filter)), h.id);
        }
        t$.update.run(next.action, next.state, next.schedule, next.missed, next.next_at, next.target_room, next.sealed, next.rev, next.reply_source, next.events, clock(), next.connector_id, next.paused_by, t.id);
        if (next.target_room !== t.target_room) {
          const room = svc.targetFor(bot, next.target_room);
          for (const i of t$.liveOfTrigger.all(t.id)) if (!i.began && (i.state === 'queued' || i.held) && i.room_id !== room) svc.moveTo(i, room); // 시작한 것은 진행 카드가 있는 앞 채널에서 끝내요
        }
        const fields = ['action', 'state', 'schedule', 'missed', 'target_room', 'sealed', 'reply_source', 'events'].filter((k) => next[k] !== t[k]);
        if (b.filter !== undefined) fields.push('filter');
        if (fields.length) svc.audit(bot, 'trigger_edit', { actor: user.id, extId: t.id, detail: fields.join(',') });
        changed(bot);
        return { trigger: triggerOut(t$.trigger.get(t.id), req) };
      })),
      R('DELETE', '/api/svc-bots/(\\d+)/triggers/(\\d+)', T((req, b, [id, tid]) => {
        const user = svc.writer(req);
        const bot = svc.ownBot(user, id);
        const t = ownTrigger(bot, tid);
        dropTrigger(t);
        svc.audit(bot, 'trigger_delete', { actor: user.id, extId: t.id, detail: t.kind });
        changed(bot);
        return { deleted: true };
      })),
      R('POST', '/api/svc-bots/(\\d+)/triggers/(\\d+)/rotate', T((req, b, [id, tid]) => {
        const user = svc.writer(req);
        const bot = svc.ownBot(user, id);
        const t = ownTrigger(bot, tid);
        const h = t.kind === 'webhook' ? t$.hookOf.get(t.id) : null;
        if (!h) throw new HttpError(400, 'not_webhook', 'errors.not_webhook');
        const secret = secretOf(h.preset, b.secret);
        t$.rotate.run(lockSecret(secretKey, h.id, secret), clock(), h.id);
        svc.audit(bot, 'rotate', { actor: user.id, extId: t.id });
        changed(bot);
        return { hook: { id: h.id, url: hookUrl(req, h.id), secret } };
      })),
    ];
  }

  /** 방의 서비스 봇 목록에 보일 트리거 요약(받기 주소·지시문 없이 종류·상태·예약·프리셋만) */
  function summaryOf(botId) {
    return t$.ofBot.all(botId).filter((t) => !AUTO_KINDS.includes(t.kind)).map((t) => ({
      kind: t.kind, state: t.state, action: t.action, ...(t.kind === 'schedule' ? { schedule: json(t.schedule, null) } : {}),
      ...(t.kind === 'webhook' ? { preset: t$.hookOf.get(t.id)?.preset || 'generic' } : {}),
    }));
  }
  /** 봇을 지울 때(같은 트랜잭션): 트리거·받기 주소를 모두 지워요. */
  function onBotDeleted(botId) { for (const t of t$.ofBot.all(botId)) dropTrigger(t); }
  /** 봇이 방에서 빠질 때: 그 방으로 결과를 올리던 트리거는 봇 화면에만 올리게 바꿔요. */
  function onUnplaced(botId, roomId) { db.prepare('UPDATE svc_bot_triggers SET target_room = NULL WHERE bot_id = ? AND target_room = ?').run(botId, roomId); }

  /**
   * 템플릿이 받는 주소로 만들어 둔 자동 실행을, 그 서비스를 연결하면 같은 일의 연결 규칙으로 바꿔요(번호·지시문·켬 상태는 그대로).
   * 그러지 않으면 앱 연결의 소식은 연결 규칙에만 가서, 연결하고 켜도 한 번도 시작하지 않아요. 한 번이라도 그 주소로 받은 것과 직접 만든 것은 그대로 둬요.
   */
  function adoptHooks(bot, provider, connId, t, actor) {
    const p = connect?.providers.get(provider);
    if (!p?.ruleFromHook) return 0;
    let n = 0;
    for (const trig of t$.ofBot.all(bot.id)) {
      const h = trig.kind === 'webhook' && trig.origin === 'template' ? t$.hookOf.get(trig.id) : null;
      if (!h || h.preset !== provider || h.last_at) continue;
      const events = p.ruleFromHook(json(h.filter, {}));
      if (!events) continue;
      t$.adopt.run(provider, connId, JSON.stringify(events), t, trig.id);
      t$.dropSeen.run(h.id);
      t$.dropHook.run(h.id);
      svc.audit(bot, 'trigger_edit', { actor, extId: trig.id, detail: `kind:${provider}` });
      n += 1;
    }
    return n;
  }

  const attachConnect = (c) => { connect = c; };
  return { routes, tick, handleHook, nowWaiting, summaryOf, onBotDeleted, onUnplaced, mentionOf: (botId) => t$.mentionOf.get(botId), attachConnect, adoptHooks };
}
