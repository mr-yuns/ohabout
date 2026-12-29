// 서비스 봇 Google(Gmail·Google Calendar) 연결(서비스 봇 설계안 4.3 Google·4.4·6.4·7.3.2·7.9, 9절 PR 12, 결정 18·19·20). Orca 와 같이 주인의 Google Cloud 앱이에요.
// 공통 바탕(svcConnect.js)에 꽂는 공급자 모듈 셋을 돌려줘요:
//   google    사람의 Google 연결(svc_connections scope user, provider google, ext_account = 메일, label = 이은 Mac 이름). Mac 마다 따로(base_url = 그 Mac 표시).
//             토큰과 내가 만든 OAuth 클라이언트는 주인 Mac 키체인에만 있고 서버로 오지 않아요(secret 없음). 회사가 함께 쓰는 클라이언트만 서버가 잠가 두고
//             (svc_google_orgs) 그 회사 사람이 로그인할 때 그 Mac 이 받아 가요. 서버는 어느 Mac 이 이었는지·상태·테스트 모드·받은 범위만 둬요
//             (svc_google_macs). 테스트 모드(동의 화면 "외부 · 테스트")면 Google 이 7일 뒤 끊어서 expires_at = 로그인 + 7일(상태 칩 "곧 끝남" → 지나면 "다시 로그인 필요").
//   gmail     봇마다 켜는 Gmail(기본 꺼짐). 트리거 종류 gmail(새 메일, events = cleanGmailRule). 봇 연결 scopes 는 플래그 ['draft'](답장 초안까지)·['send'](보내기 허용, 그때도 늘 주인 승인)
//   calendar  봇마다 켜는 Calendar(기본 꺼짐). 트리거 종류 calendar(곧 시작할 일정·새 초대, events = cleanCalendarRule). scopes ['write'](일정 고치기 허용)
// 새 메일·일정은 주인 Mac 이 1분마다 확인해(Gmail history.list·Calendar events.list syncToken) 자료를 주인 공개 열쇠로 봉한 뒤 여기로 보내요.
// 서버는 봉한 본문을 풀지 못하고, 받기 한도·고리 한도·멈춤 확인(svcConnect.receive)만 한 뒤 대기열에 넣어요. 스레드·메일·일정 번호는 Mac 이 해시로 보내요.
// 원본 답(Gmail 답장 초안·일정 메모)도 실행 Mac 이 주인 토큰으로 직접 쓰고, 여기에는 결과(보냈음·실패)만 알려요.
//
// API(사람 계정)
//   PUT    /api/svc-connect/google { device, deviceName, email, scopes, testing, clientHint, loginAt }   이 Mac 의 Google 로그인을 알림(같은 Mac 이면 고침) → { connection }
//   POST   /api/svc-connect/google/:id/state { state: 'ok'|'relogin', error? }  토큰 갱신 실패·취소(다시 로그인 필요)·다시 로그인
//   (끊기는 공통 DELETE /api/svc-connect/connections/:id. Google 에서 토큰 폐기(revoke)는 Mac 이 먼저 해요)
//   PUT    /api/svc-connect/google/company { clientId, clientSecret, testing } | { testing }   회사가 함께 쓸 OAuth 클라이언트(그 회사의 회사 관리자나 앱 관리자) → { google }
//   DELETE /api/svc-connect/google/company              함께 쓰기를 그만둠(이미 한 로그인은 그대로, 새 로그인만 못 해요) → { google }
//   POST   /api/svc-connect/google/company/client       로그인할 Mac 이 받아 가는 클라이언트(그 회사 사람만) → { clientId, clientSecret, testing }
//   (GET /api/svc-connect 의 google: { org, set, testing, clientHint, canSet } — 비밀값은 없음)
//   GET    /api/svc-bots/:id/google                    { connections(내 Google 연결), gmail, calendar(봇 연결), host(실행 Mac 표시) }
//   POST   /api/svc-bots/:id/google/event { provider, triggerId, inboxId, sealed, thread, extId, event, device }   실행 Mac 이 본 새 메일·일정
//          → { result }(svcConnect.receive 결과). missed: true 면 봉한 본문 없이 감사 기록만("놓침": Mac 이 꺼진 사이 시작한 일정)
//   POST   /api/svc-bots/runs/:run/local-reply { state: 'sent'|'failed'|'held', error?, extId?, leaseToken }   Mac 이 직접 쓴 원본 답의 결과(실행의 extReply)
import { CALENDAR_FLAGS, GMAIL_FLAGS, cleanCalendarRule, cleanGmailRule } from '../hookPresets/google.mjs';
import { noteText, noteValue } from './connText.mjs';
import { koT } from '../i18n/index.mjs';

export const GOOGLE_TESTING_MS = 7 * 24 * 3600e3; // 동의 화면이 테스트 모드면 Google 이 refresh 토큰을 7일 뒤 끊어요
const DEVICE_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const HASH_RE = /^[a-f0-9]{16,64}$/;
const INBOX_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const SEALED_MAX = 512 * 1024;
const SEALED_SKEW_MS = 10 * 60e3;
const SCOPE_RE = /^(?:openid|email|profile|https:\/\/www\.googleapis\.com\/auth\/[a-z.]{1,60})$/;
const EMAIL_RE = /^[^@\s]{1,100}@[^@\s]{1,150}$/;
const CLIENT_ID_RE = /^[A-Za-z0-9_.-]{6,200}\.apps\.googleusercontent\.com$/;
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const json = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

export function createGoogleProviders() {
  let x = null;
  let q = null;

  function attach(ctx) {
    x = ctx;
    const { db } = ctx;
    q = {
      connsOf: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'google' ORDER BY id"),
      connOfDevice: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'google' AND base_url = ?"),
      mac: db.prepare('SELECT * FROM svc_google_macs WHERE connection_id = ?'),
      putMac: db.prepare(`INSERT INTO svc_google_macs (connection_id, device, device_name, testing, scopes, client_hint, login_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(connection_id) DO UPDATE SET device = excluded.device, device_name = excluded.device_name, testing = excluded.testing, scopes = excluded.scopes,
        client_hint = excluded.client_hint, login_at = excluded.login_at`),
      dropMac: db.prepare('DELETE FROM svc_google_macs WHERE connection_id = ?'),
      orgApp: db.prepare('SELECT * FROM svc_google_orgs WHERE org = ?'),
      putOrgApp: db.prepare(`INSERT INTO svc_google_orgs (org, client_hint, testing, secret_enc, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(org) DO UPDATE SET client_hint = excluded.client_hint, testing = excluded.testing, secret_enc = excluded.secret_enc, updated_at = excluded.updated_at`),
      heldAsk: db.prepare('SELECT 1 FROM svc_ext_asks WHERE id = ?'),
      dropOrgApp: db.prepare('DELETE FROM svc_google_orgs WHERE org = ?'),
      runReply: db.prepare('UPDATE svc_bot_runs SET ext_reply = ?, ext_reply_error = ? WHERE id = ?'),
    };
  }

  /** 연결 모양에 더할 칸(svcConnect connOut): 이은 Mac·테스트 모드·받은 범위·클라이언트 앞부분 */
  function connExtra(c) {
    const m = q?.mac.get(c.id);
    return { google: m ? { device: m.device, deviceName: m.device_name, testing: !!m.testing, scopes: json(m.scopes, []), clientHint: m.client_hint, loginAt: iso(m.login_at) } : null };
  }
  const connOut = (c, locale) => ({
    id: c.id, email: c.ext_account, state: c.state, status: x.connect.connStatus(c, null, x.clock()), lastError: noteText(c.last_error, locale), lastErrorAt: iso(c.last_error_at),
    expiresAt: iso(c.expires_at), lastEventAt: iso(c.last_event_at), ...connExtra(c),
  });
  function myConn(user, id) {
    const c = x.connect.connection(Number(id));
    if (!c || c.provider !== 'google' || c.scope !== 'user' || c.owner_id !== user.id) throw new x.HttpError(404, 'no_connection', 'errors.no_connection_2');
    return c;
  }

  // ---------- 회사가 함께 쓰는 OAuth 클라이언트

  const canSet = (user) => !!x.orgOf(user) && (user.org_admin > 0 || !!x.adminOf(user));
  const orgAad = (org) => `svcgoogle:${org}`;
  function overview(user) {
    const org = x.orgOf(user);
    const a = org ? q.orgApp.get(org) : null;
    return { google: { org, set: !!a, testing: !!a?.testing, clientHint: a?.client_hint || '', canSet: canSet(user) } };
  }
  function orgSetter(req) {
    const user = x.writer(req);
    if (!canSet(user)) throw new x.HttpError(403, 'not_org_admin', 'errors.google_company_admin');
    return user;
  }
  const orgChanged = (org) => { for (const id of x.orgMemberIds(org)) x.sendTo(id, { type: 'svc.connections' }); };
  function saveCompany(req, b) {
    const user = orgSetter(req);
    const org = x.orgOf(user);
    const cur = q.orgApp.get(org);
    let { secret_enc: locked = '', client_hint: hint = '', testing = 0 } = cur || {};
    if (b.clientId !== undefined || !cur) {
      const clientId = typeof b.clientId === 'string' ? b.clientId.trim() : '';
      const clientSecret = typeof b.clientSecret === 'string' ? b.clientSecret.trim() : '';
      if (!CLIENT_ID_RE.test(clientId)) throw new x.HttpError(400, 'bad_client', 'errors.google_company_client');
      if (!clientSecret || clientSecret.length > 200 || /\s/.test(clientSecret)) throw new x.HttpError(400, 'bad_client', 'errors.google_company_secret');
      locked = x.lock(orgAad(org), { clientId, clientSecret });
      hint = `${clientId.split('-')[0].slice(0, 6)}…apps.googleusercontent.com`;
    }
    if (b.testing !== undefined) testing = b.testing === true ? 1 : 0;
    q.putOrgApp.run(org, hint, testing, locked, x.clock());
    x.audit(user, cur ? 'org.google_change' : 'org.google_set', { detail: org }); // 값은 남기지 않아요
    orgChanged(org);
    return overview(user);
  }
  function dropCompany(req) {
    const user = orgSetter(req);
    const org = x.orgOf(user);
    if (q.dropOrgApp.run(org).changes) x.audit(user, 'org.google_drop', { detail: org });
    orgChanged(org);
    return overview(user);
  }
  function companyClient(req) {
    const user = x.writer(req);
    const org = x.orgOf(user);
    const a = org ? q.orgApp.get(org) : null;
    const v = a ? x.open(orgAad(org), a.secret_enc) : null;
    if (!v?.clientId) throw new x.HttpError(404, 'no_google_company', 'errors.no_google_company');
    return { clientId: v.clientId, clientSecret: v.clientSecret, testing: !!a.testing };
  }

  /** PUT /api/svc-connect/google: 이 Mac 이 로그인을 마쳤거나 다시 했을 때 */
  function saveMac(req, b) {
    const user = x.writer(req);
    const device = typeof b.device === 'string' && DEVICE_RE.test(b.device) ? b.device : '';
    if (!device) throw new x.HttpError(400, 'bad_device', 'errors.bad_device_3');
    const email = typeof b.email === 'string' && EMAIL_RE.test(b.email.trim()) ? b.email.trim().toLowerCase() : '';
    if (!email) throw new x.HttpError(400, 'bad_email', 'errors.bad_email_2');
    if (!Array.isArray(b.scopes) || b.scopes.length > 20 || b.scopes.some((s) => typeof s !== 'string' || !SCOPE_RE.test(s))) throw new x.HttpError(400, 'bad_scopes', 'errors.bad_scopes_2');
    const loginAt = Number.isSafeInteger(b.loginAt) && Math.abs(b.loginAt - x.clock()) < 30 * 24 * 3600e3 ? b.loginAt : x.clock();
    const testing = b.testing === true;
    const old = q.connOfDevice.get(user.id, device);
    // 다른 계정이면 앞 연결을 끊고 새로 만들어요: 같은 연결의 이메일만 바꾸면 봇이 저절로 새 계정의 메일·일정을 읽어요(옛 앱이 알려 와도 같아요)
    const done = old?.ext_account && old.ext_account !== email ? x.connect.disconnectConnection(old, user.id) : null;
    const cur = done ? null : old;
    // 다시 로그인했으면 "다시 로그인 필요"를 풀고 봇마다 token_refresh 를 남겨요(상태가 바뀔 때만)
    if (cur && cur.state !== 'ok') x.connect.setConnectionState(cur.id, 'ok', '');
    const id = x.connect.saveConnection({
      id: cur?.id ?? null, scope: 'user', ownerId: user.id, provider: 'google', baseUrl: device, extAccount: email, label: clip(b.deviceName || 'Mac', 80),
      state: 'ok', expiresAt: testing ? loginAt + GOOGLE_TESTING_MS : null,
    });
    q.putMac.run(id, device, clip(b.deviceName || 'Mac', 80), testing ? 1 : 0, JSON.stringify([...new Set(b.scopes)]), clip(b.clientHint, 40), loginAt);
    x.sendTo(user.id, { type: 'svc.connections' });
    return { connection: connOut(x.connect.connection(id), req.locale), done };
  }

  /** 실행 Mac 이 본 새 메일·일정을 대기열에(봉한 본문) */
  function event(req, b, [id]) {
    const user = x.writer(req);
    const bot = x.svc.ownBot(user, id);
    const provider = b.provider;
    if (!['gmail', 'calendar'].includes(provider)) throw new x.HttpError(400, 'bad_provider', 'errors.bad_provider_2');
    if (typeof b.device !== 'string' || b.device !== bot.host_device) throw new x.HttpError(409, 'not_host', 'errors.not_host');
    const k = x.connect.connectorOf(bot.id, provider);
    const conn = k?.connection_id ? x.connect.connection(k.connection_id) : null;
    if (!conn || conn.provider !== 'google' || conn.owner_id !== user.id || conn.base_url !== b.device) throw new x.HttpError(409, 'no_connector', 'errors.no_connector_3');
    const thread = typeof b.thread === 'string' && HASH_RE.test(b.thread) ? b.thread : '';
    const extId = typeof b.extId === 'string' && HASH_RE.test(b.extId) ? b.extId : '';
    if (!thread || !extId) throw new x.HttpError(400, 'bad_ref', 'errors.bad_ref');
    const ev = ['mail', 'soon', 'invite'].includes(b.event) ? b.event : '';
    if (!ev) throw new x.HttpError(400, 'bad_event', 'errors.bad_event');
    const trig = Number.isSafeInteger(b.triggerId) ? x.db.prepare('SELECT * FROM svc_bot_triggers WHERE id = ? AND bot_id = ?').get(b.triggerId, bot.id) : null;
    if (!trig || trig.kind !== provider || trig.connector_id !== conn.id) throw new x.HttpError(400, 'bad_trigger', 'errors.bad_trigger');
    if (b.missed === true) {
      // Mac 이 꺼진 사이 시작한 일정: 실행하지 않고 "놓침"만 남겨요(4.3)
      x.svc.audit(bot, 'ext_event', { source: provider, extId, detail: `missed:${ev}` });
      return { result: 'missed' };
    }
    if (trig.state !== 'on') { x.svc.audit(bot, 'ext_event', { source: provider, extId, detail: 'paused:trigger' }); return { result: 'paused' }; }
    // 이미 받은 번호는 다시 받지 않아요: 끝나서 줄에서 지워진 요청은 실행 기록에, 한도에 걸린 요청은 확인 필요에 번호가 남아요(같은 메일·일정으로 두 번 돌지 않게)
    if (typeof b.inboxId !== 'string' || !INBOX_ID_RE.test(b.inboxId) || x.svc.s$.inbox.get(b.inboxId) || x.svc.s$.runOfInbox.get(b.inboxId) || q.heldAsk.get(b.inboxId)) throw new x.HttpError(400, 'bad_request_id', 'errors.bad_request_id_2');
    const p = typeof b.sealed === 'string' ? b.sealed.split('.') : [];
    if (typeof b.sealed !== 'string' || b.sealed.length > SEALED_MAX || p.length !== 9 || p[0] !== 'i1' || !/^\d{1,16}$/.test(p[1]) || Math.abs(x.clock() - Number(p[1])) > SEALED_SKEW_MS) {
      throw new x.HttpError(400, 'bad_sealed', 'errors.bad_sealed_7');
    }
    // 실행 기록에 저장하는 대화 라벨(내용 없는 낱말, 한국어 원본: AI·밖으로 나가는 글과 옛 앱). 화면은 l10n 으로 보는 사람 언어로 다시 그려요
    const l10n = { key: provider === 'gmail' ? 'hooks.extLabel.mailThread' : 'hooks.extLabel.calendarItem', params: {} };
    const label = koT(l10n.key);
    const r = x.connect.receive({
      provider, connection: conn, bot, triggerId: trig.id, kind: 'event', extUser: { id: '' }, ref: { thread: `${provider}:${thread}`, label, l10n, postId: `${provider}:${extId}` },
      sealed: b.sealed, inboxId: b.inboxId,
    });
    return { result: r.result, ...(r.runId ? { runId: r.runId } : {}) };
  }

  /** 실행 Mac 이 직접 쓴 원본 답(Gmail 답장 초안·일정 메모)의 결과 */
  function localReply(req, b, [id]) {
    const user = x.writer(req);
    const run = x.svc.s$.run.get(Number(id));
    if (!run || run.owner_id !== user.id || !['gmail', 'calendar'].includes(run.source)) throw new x.HttpError(404, 'no_svc_run', 'errors.no_svc_run');
    if (!['sent', 'failed', 'held'].includes(b.state)) throw new x.HttpError(400, 'bad_state', 'errors.bad_state_2');
    x.svc.runLease(run, b.leaseToken);
    if (run.ext_reply === 'sent') throw new x.HttpError(409, 'svc_reply_done', 'errors.svc_reply_done');
    const bot = x.svc.s$.bot.get(run.bot_id);
    const error = b.state === 'sent' ? '' : clip(b.error, 40).replace(/[^a-z0-9_]/g, '') || 'send';
    q.runReply.run(b.state === 'held' ? 'failed' : b.state, b.state === 'held' ? 'held' : error, run.id);
    const extId = typeof b.extId === 'string' && HASH_RE.test(b.extId) ? b.extId : '';
    if (bot) x.svc.audit(bot, 'ext_reply', { source: run.source, extId, detail: b.state === 'sent' ? (run.source === 'gmail' ? 'draft' : 'note') : `${b.state}:${error}` });
    x.svc.runChanged(run);
    return { ok: true };
  }

  function routes(R, T) {
    return [
      R('PUT', '/api/svc-connect/google', async (req, b) => {
        const before = new Set(q.connsOf.all(x.writer(req).id).map((c) => c.id));
        const { done, ...out } = T(saveMac)(req, b);
        await done?.();
        // 끊었다가 이 Mac 에서 다시 로그인했으면 끊긴 봇 연결을 이어 붙여요(MA6b-05)
        const resumed = before.has(out.connection.id) ? [] : await x.connect.readopt(out.connection.id, { locale: req.locale });
        return { ...out, byAccount: true, ...(resumed.length ? { resumed } : {}) }; // byAccount: 같은 계정이던 봇만 이어 붙였다는 표시(앱이 옛 서버와 가려요)
      }),
      R('PUT', '/api/svc-connect/google/company', T(saveCompany)),
      R('DELETE', '/api/svc-connect/google/company', T(dropCompany)),
      R('POST', '/api/svc-connect/google/company/client', T(companyClient)),
      R('POST', '/api/svc-connect/google/(\\d+)/state', T((req, b, [id]) => {
        const user = x.writer(req);
        const c = myConn(user, id);
        if (!['ok', 'relogin'].includes(b.state)) throw new x.HttpError(400, 'bad_state', 'errors.bad_state_2');
        x.connect.setConnectionState(c.id, b.state === 'ok' ? 'ok' : 'needs_action', b.state === 'ok' ? '' : b.error ? clip(b.error, 200) : noteValue('server.note.google_login_ended'));
        return { connection: connOut(x.connect.connection(c.id), req.locale) };
      })),
      R('GET', '/api/svc-bots/(\\d+)/google', (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const one = (p) => {
          const k = x.connect.connectorOf(bot.id, p);
          return k ? { connectionId: k.connection_id, state: k.state, flags: json(k.scopes, []), lastEventAt: iso(k.last_event_at) } : null;
        };
        return { connections: q.connsOf.all(user.id).map((c) => connOut(c, req.locale)), gmail: one('gmail'), calendar: one('calendar'), host: bot.host_device };
      }),
      R('POST', '/api/svc-bots/(\\d+)/google/event', T(event)),
      R('POST', '/api/svc-bots/runs/(\\d+)/local-reply', T(localReply)),
    ];
  }

  /** Google 은 서버에서 폐기할 토큰이 없어요(Mac 이 revoke 한 뒤 끊어요). 이은 Mac 기록만 지워요. */
  function onDisconnect({ connection }) {
    q?.dropMac.run(connection.id);
  }

  const flagCheck = (allowed) => ({ scopes }) => {
    const bad = scopes.find((s) => !allowed.includes(s));
    if (bad) throw new x.HttpError(400, 'bad_scopes', 'errors.bad_scopes_3', undefined, { clip: clip(bad, 30) });
  };
  // 봇에서 켤 때: 그 Mac 이 이 봇의 실행 Mac 이어야 해요(다른 Mac 의 토큰으로는 이 봇이 돌 수 없어서)
  // was: 끊긴 연결을 저절로 이어 붙일 때(readopt) 그 연결이 있던 곳. 같은 계정일 때만 이어요. 다른 계정의 메일·일정은 사람이 봇에서 [다시 연결]을 눌러야 읽어요
  const hostCheck = (p) => ({ bot, scopes, connection, was = null }) => {
    if (was && was.account !== connection.ext_account) throw new x.HttpError(409, 'google_other_account', 'errors.no_connector_3');
    if (connection.base_url !== bot.host_device) throw new x.HttpError(409, 'google_other_mac', 'errors.google_other_mac');
    // 초안·보내기·일정 고치기는 그 범위를 받은 로그인일 때만
    const m = q.mac.get(connection.id);
    const got = json(m?.scopes || '[]', []);
    const need = p === 'gmail' ? { draft: 'https://www.googleapis.com/auth/gmail.compose', send: 'https://www.googleapis.com/auth/gmail.send' } : { write: 'https://www.googleapis.com/auth/calendar.events' };
    const miss = scopes.find((s) => need[s] && !got.includes(need[s]));
    if (miss) throw new x.HttpError(409, 'google_scope_missing', { send: 'errors.google_scope_missing', write: 'errors.google_scope_missing_2', draft: 'errors.google_scope_missing_3' }[miss], { missing: miss });
  };
  return [
    { id: 'google', label: 'Google', scope: 'user', identity: 'none', connExtra, attach, overview, routes, onDisconnect },
    {
      id: 'gmail', label: 'Gmail', scope: 'user', identity: 'none', triggers: true, connectionProvider: 'google', cleanEvents: cleanGmailRule,
      how: (bot, conn, t) => [t('server.how.noAsk'), t('server.how.gmail')], checkScopes: flagCheck(GMAIL_FLAGS), checkConnect: hostCheck('gmail'),
    },
    {
      id: 'calendar', label: 'Google Calendar', scope: 'user', identity: 'none', triggers: true, connectionProvider: 'google', cleanEvents: cleanCalendarRule,
      how: (bot, conn, t) => [t('server.how.noAsk'), t('server.how.calendar')], checkScopes: flagCheck(CALENDAR_FLAGS), checkConnect: hostCheck('calendar'),
    },
  ];
}
