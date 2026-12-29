// 시험용 가짜 Slack(Web API /api/<메서드> + OAuth 승인 쪽 /oauth/v2/authorize): 구성 토큰 갱신(tooling.tokens.rotate, refresh 토큰은 한 번만)·
// 앱 매니페스트 만들기/고치기/지우기(고칠 때 이벤트 주소에 url_verification 을 서명해 보내 확인)·OAuth 설치(봇 토큰)·사용자 인증·글(chat.*)·반응·
// 스레드 읽기·사람·채널 이름과 서명한 이벤트·버튼 보내기(deliver·click). 진짜 Slack 없이 서버 시험과 개발 환경 실제 확인에 써요.
// publicBase 로 시작하는 주소(이벤트 주소·돌아올 주소)는 realBase 로 바꿔 보내요(시험 서버는 127.0.0.1 에서 돎).
// GET /view?channel=C… 는 채널·스레드를 사람 눈으로 볼 수 있게 그린 쪽이에요(실제 확인 스크린숏).
import crypto from 'node:crypto';
import http from 'node:http';

const sign = (secret, body, nowMs = Date.now()) => {
  const ts = String(Math.floor(nowMs / 1000));
  return { 'X-Slack-Request-Timestamp': ts, 'X-Slack-Signature': `v0=${crypto.createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}` };
};
const rid = (p, n = 10) => `${p}${crypto.randomBytes(8).toString('hex').toUpperCase().slice(0, n)}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function createFakeSlack({ publicBase = '', realBase = '', now = () => Date.now() } = {}) {
  const st = {
    team: { id: 'T0ACME', name: 'Acme', domain: 'acme' },
    users: new Map([['U0KIM', { id: 'U0KIM', name: 'kim', real_name: '김주인', email: 'kim@example.com' }], ['U0LEE', { id: 'U0LEE', name: 'lee', real_name: '이동료' }], ['U0OCTO', { id: 'U0OCTO', name: 'octo', real_name: '옥토' }]]),
    channels: new Map([['C0ENG', { id: 'C0ENG', name: 'eng', is_private: false, members: new Set(['U0KIM', 'U0LEE', 'U0OCTO']) }], ['C0DEPLOY', { id: 'C0DEPLOY', name: 'deploy', is_private: false, members: new Set(['U0KIM']) }]]),
    refresh: new Map(), // refresh 토큰 → 사용자(한 번 쓰면 지움)
    access: new Map(), // 구성 접근 토큰 → { user, exp }
    apps: new Map(), // 앱 번호 → { id, manifest, credentials, deleted }
    codes: new Map(), // OAuth code → { app, user, user_scope, scope }
    botTokens: new Map(), // xoxb → { app, botUser, botId }
    messages: [], // { channel, ts, thread_ts?, user?, bot_id?, app?, text, blocks?, ephemeral_for?, edited? }
    reactions: [], // { channel, ts, name, app }
    calls: [], // { method }
    loseNext: [], // 메서드 이름: 일은 하고 답은 보내지 않아요(끊김)
    failNext: [], // [{ method, status?, error?, retryAfter? }]
    holds: [], // [{ match: RegExp(메서드), until: Promise, after? }] 답을 늦춰요. after 면 Slack 은 이미 한 뒤예요
    adminApproval: false, // true 면 설치 승인 쪽이 돌아가지 않고 "관리자에게 요청을 보냈어요"
    delivered: [], // 보낸 이벤트 결과
    verified: [], // url_verification 결과 { app, ok }
  };
  let seq = 1;
  const tsNext = () => `${Math.floor(now() / 1000)}.${String(seq++).padStart(6, '0')}`;
  const rewrite = (url) => { const to = st.realBase || realBase; return publicBase && to ? String(url).replace(publicBase, to) : String(url); };
  const botOfToken = (tk) => st.botTokens.get(tk);
  const appOf = (id) => { const a = st.apps.get(id); return a && !a.deleted ? a : null; };

  /** 새 구성 토큰(설정 화면에서 사람이 만드는 refresh 토큰) */
  function configToken(user = 'U0KIM') {
    const t = `xoxe-1-${crypto.randomBytes(24).toString('hex')}`;
    st.refresh.set(t, user);
    return t;
  }

  async function postJson(url, body, headers) {
    const res = await fetch(rewrite(url), { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
    const text = await res.text();
    return { status: res.status, text };
  }
  async function verifyUrl(app) {
    const url = app.manifest?.settings?.event_subscriptions?.request_url;
    if (!url) return true;
    const challenge = crypto.randomBytes(12).toString('hex');
    const body = JSON.stringify({ type: 'url_verification', token: app.credentials.verification_token, challenge });
    const r = await postJson(url, body, sign(app.credentials.signing_secret, body, now())).catch(() => ({ status: 0, text: '' }));
    let ok = false;
    try { ok = r.status === 200 && JSON.parse(r.text).challenge === challenge; } catch {}
    st.verified.push({ app: app.id, ok });
    return ok;
  }

  async function method(name, p, auth) {
    const tk = auth.replace(/^Bearer /, '') || p.token || '';
    const cfg = st.access.get(tk);
    const bot = botOfToken(tk);
    const needCfg = () => { if (!cfg || cfg.exp < now()) throw Object.assign(new Error('invalid_auth'), { slack: 'invalid_auth' }); return cfg; };
    const needBot = () => { if (!bot || !appOf(bot.app)) throw Object.assign(new Error('invalid_auth'), { slack: bot ? 'token_revoked' : 'invalid_auth' }); return bot; };
    switch (name) {
      case 'tooling.tokens.rotate': {
        const user = st.refresh.get(p.refresh_token);
        if (!user) throw Object.assign(new Error(), { slack: 'invalid_refresh_token' });
        st.refresh.delete(p.refresh_token);
        const token = `xoxe.xoxp-1-${crypto.randomBytes(20).toString('hex')}`;
        const exp = Math.floor(now() / 1000) + 12 * 3600;
        st.access.set(token, { user, exp: exp * 1000 });
        const refresh = configToken(user);
        return { token, refresh_token: refresh, team_id: st.team.id, user_id: user, iat: Math.floor(now() / 1000), exp };
      }
      case 'auth.test': {
        if (bot) { needBot(); return { url: `https://${st.team.domain}.slack.com/`, team: st.team.name, team_id: st.team.id, user: 'bot', user_id: bot.botUser, bot_id: bot.botId }; }
        const c = needCfg();
        return { url: `https://${st.team.domain}.slack.com/`, team: st.team.name, team_id: st.team.id, user: st.users.get(c.user)?.name, user_id: c.user };
      }
      case 'apps.manifest.create': {
        needCfg();
        const manifest = JSON.parse(p.manifest);
        if (!manifest?.display_information?.name) throw Object.assign(new Error(), { slack: 'invalid_manifest', errors: [{ message: 'name required' }] });
        const id = rid('A', 9);
        const app = { id, manifest, credentials: { client_id: `${Math.floor(Math.random() * 1e12)}.${Math.floor(Math.random() * 1e12)}`, client_secret: crypto.randomBytes(16).toString('hex'), signing_secret: crypto.randomBytes(16).toString('hex'), verification_token: crypto.randomBytes(12).toString('hex') } };
        st.apps.set(id, app);
        if (!(await verifyUrl(app))) { st.apps.delete(id); throw Object.assign(new Error(), { slack: 'invalid_manifest', errors: [{ message: 'event_subscriptions.request_url did not respond with the challenge' }] }); }
        return { app_id: id, credentials: app.credentials, oauth_authorize_url: '' };
      }
      case 'apps.manifest.update': {
        needCfg();
        const app = appOf(p.app_id);
        if (!app) throw Object.assign(new Error(), { slack: 'app_not_found' });
        const prev = app.manifest;
        app.manifest = JSON.parse(p.manifest);
        if (!(await verifyUrl(app))) { app.manifest = prev; throw Object.assign(new Error(), { slack: 'invalid_manifest', errors: [{ message: 'request_url did not respond with the challenge' }] }); }
        return { app_id: app.id, permissions_updated: false };
      }
      case 'apps.manifest.delete': {
        needCfg();
        const app = appOf(p.app_id);
        if (!app) throw Object.assign(new Error(), { slack: 'app_not_found' });
        app.deleted = true;
        return {};
      }
      case 'oauth.v2.access': {
        const c = st.codes.get(p.code);
        st.codes.delete(p.code);
        const app = c && appOf(c.app);
        if (!c || !app || app.credentials.client_id !== p.client_id || app.credentials.client_secret !== p.client_secret) throw Object.assign(new Error(), { slack: 'invalid_code' });
        if (rewrite(p.redirect_uri) !== rewrite(c.redirect)) throw Object.assign(new Error(), { slack: 'bad_redirect_uri' });
        if (c.scope) {
          const token = `xoxb-${crypto.randomBytes(20).toString('hex')}`;
          const prev = [...st.botTokens.values()].find((b) => b.app === app.id);
          const b = { app: app.id, botUser: prev?.botUser || rid('U0B', 7), botId: prev?.botId || rid('B', 9) };
          st.botTokens.set(token, b);
          for (const ch of st.channels.values()) if (ch.invited?.has(app.id)) ch.members.add(b.botUser);
          return { access_token: token, token_type: 'bot', scope: c.scope, bot_user_id: b.botUser, app_id: app.id, team: { id: st.team.id, name: st.team.name }, authed_user: { id: c.user } };
        }
        return { app_id: app.id, team: { id: st.team.id, name: st.team.name }, authed_user: { id: c.user, scope: c.user_scope, access_token: `xoxp-${crypto.randomBytes(10).toString('hex')}`, token_type: 'user' } };
      }
      case 'chat.postMessage': {
        const b = needBot();
        if (!st.channels.has(p.channel) && !String(p.channel).startsWith('D')) throw Object.assign(new Error(), { slack: 'channel_not_found' });
        const m = { channel: p.channel, ts: tsNext(), ...(p.thread_ts ? { thread_ts: p.thread_ts } : {}), user: b.botUser, bot_id: b.botId, app: b.app, text: p.text || '', blocks: p.blocks ? JSON.parse(p.blocks) : null };
        st.messages.push(m);
        return { channel: p.channel, ts: m.ts, message: m };
      }
      case 'chat.update': {
        const b = needBot();
        const m = st.messages.find((x) => x.channel === p.channel && x.ts === p.ts);
        if (!m) throw Object.assign(new Error(), { slack: 'message_not_found' });
        if (m.bot_id !== b.botId) throw Object.assign(new Error(), { slack: 'cant_update_message' });
        Object.assign(m, { text: p.text || '', blocks: p.blocks ? JSON.parse(p.blocks) : null, edited: true });
        return { channel: p.channel, ts: m.ts };
      }
      case 'chat.postEphemeral': {
        const b = needBot();
        const m = { channel: p.channel, ts: tsNext(), ...(p.thread_ts ? { thread_ts: p.thread_ts } : {}), user: b.botUser, bot_id: b.botId, app: b.app, text: p.text || '', ephemeral_for: p.user };
        st.messages.push(m);
        return { message_ts: m.ts };
      }
      case 'reactions.add': case 'reactions.remove': {
        const b = needBot();
        const i = st.reactions.findIndex((r) => r.channel === p.channel && r.ts === p.timestamp && r.name === p.name && r.app === b.app);
        if (name === 'reactions.add') { if (i >= 0) throw Object.assign(new Error(), { slack: 'already_reacted' }); st.reactions.push({ channel: p.channel, ts: p.timestamp, name: p.name, app: b.app }); }
        else { if (i < 0) throw Object.assign(new Error(), { slack: 'no_reaction' }); st.reactions.splice(i, 1); }
        return {};
      }
      case 'conversations.replies': {
        needBot();
        // 공식 문서: "The earliest messages in the time range are returned first", oldest·latest 는 inclusive 가 아니면 빼고, 더 있으면 next_cursor
        const inc = String(p.inclusive) === 'true';
        const after = (a, b) => (inc ? a >= b : a > b);
        const list = st.messages.filter((m) => m.channel === p.channel && !m.ephemeral_for && (m.ts === p.ts || m.thread_ts === p.ts) && (!p.oldest || after(m.ts, p.oldest)) && (!p.latest || after(p.latest, m.ts)))
          .sort((a, b) => (a.ts < b.ts ? -1 : 1));
        const from = Number(p.cursor) || 0;
        const to = from + Math.min(Number(p.limit) || 1000, 1000);
        return { messages: list.slice(from, to), has_more: to < list.length, response_metadata: { next_cursor: to < list.length ? String(to) : '' } };
      }
      case 'conversations.info': {
        needBot();
        if (String(p.channel).startsWith('D')) return { channel: { id: p.channel, is_im: true } };
        const c = st.channels.get(p.channel);
        if (!c) throw Object.assign(new Error(), { slack: 'channel_not_found' });
        return { channel: { id: c.id, name: c.name, is_private: c.is_private } };
      }
      case 'users.info': {
        needBot();
        const u = st.users.get(p.user);
        if (!u) throw Object.assign(new Error(), { slack: 'user_not_found' });
        return { user: { id: u.id, name: u.name, real_name: u.real_name, profile: { display_name: u.real_name } } };
      }
      case 'users.conversations': {
        const b = needBot();
        return { channels: [...st.channels.values()].filter((c) => c.members.has(b.botUser)).map((c) => ({ id: c.id, name: c.name, is_private: c.is_private })) };
      }
      default: throw Object.assign(new Error(), { slack: 'unknown_method' });
    }
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const sendJson = (status, data, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
    if (req.method === 'GET' && u.pathname === '/oauth/v2/authorize') {
      const p = u.searchParams;
      const app = [...st.apps.values()].find((a) => !a.deleted && a.credentials.client_id === p.get('client_id'));
      if (!app) { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('bad client'); }
      const redirect = p.get('redirect_uri');
      if (!(app.manifest.oauth_config?.redirect_urls || []).includes(redirect)) { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('redirect_uri not allowed'); }
      const scope = p.get('scope') || '';
      if (scope && st.adminApproval) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<p>Your request has been submitted to the workspace admins.</p>'); }
      const code = crypto.randomBytes(12).toString('hex');
      st.codes.set(code, { app: app.id, user: st.oauthUser || 'U0KIM', scope, user_scope: p.get('user_scope') || '', redirect });
      res.writeHead(302, { Location: rewrite(`${redirect}?code=${code}&state=${encodeURIComponent(p.get('state') || '')}`) });
      return res.end();
    }
    if (req.method === 'GET' && u.pathname === '/view') return view(res, u.searchParams.get('channel') || 'C0ENG');
    const m = /^\/api\/([a-z]+\.[A-Za-z0-9.]+)$/.exec(u.pathname);
    if (req.method !== 'POST' || !m) return sendJson(404, { ok: false, error: 'not_found' });
    const p = String(req.headers['content-type'] || '').includes('json') ? JSON.parse(raw || '{}') : Object.fromEntries(new URLSearchParams(raw));
    st.calls.push({ method: m[1] });
    const f = st.failNext.findIndex((x) => x.method === m[1]);
    if (f >= 0) {
      const x = st.failNext.splice(f, 1)[0];
      if (x.status === 429) return sendJson(429, { ok: false, error: 'ratelimited' }, { 'Retry-After': String(x.retryAfter ?? 0) });
      if (x.status) return sendJson(x.status, { ok: false, error: 'service_unavailable' });
      return sendJson(200, { ok: false, error: x.error || 'fatal_error' });
    }
    const held = st.holds.filter((h) => h.match.test(m[1]));
    for (const h of held) if (!h.after) await h.until;
    const mute = st.loseNext.indexOf(m[1]);
    if (mute >= 0) { st.loseNext.splice(mute, 1); res.writeHead = () => res; res.end = () => { res.destroy(); return res; }; }
    try {
      const done = await method(m[1], p, String(req.headers.authorization || ''));
      for (const h of held) if (h.after) await h.until;
      return sendJson(200, { ok: true, ...done });
    } catch (e) {
      return sendJson(200, { ok: false, error: e.slack || 'fatal_error', ...(e.errors ? { errors: e.errors } : {}) });
    }
  });

  /** 사람이 쓴 글(채널·DM·스레드) → 맞는 앱마다 이벤트 보내기. → 앱마다 { app, status } */
  async function say({ channel = 'C0ENG', user = 'U0KIM', text = '', thread_ts = '', bot_id = '', files = null } = {}) {
    const file = files ? { subtype: 'file_share', files: files.map((name, i) => ({ id: `F0${i}`, name })) } : {};
    const m = { channel, ts: tsNext(), ...(thread_ts ? { thread_ts } : {}), user, ...(bot_id ? { bot_id } : {}), text, ...file };
    st.messages.push(m);
    const out = [];
    for (const app of st.apps.values()) {
      if (app.deleted || !app.manifest.settings?.event_subscriptions?.request_url) continue;
      const bot = [...st.botTokens.values()].find((b) => b.app === app.id);
      if (!bot) continue;
      const im = channel.startsWith('D');
      if (im && st.dms?.[channel] !== app.id) continue;
      const ch = st.channels.get(channel);
      if (!im && !ch?.members.has(bot.botUser)) continue;
      const base = { user, text, ts: m.ts, channel, ...(thread_ts ? { thread_ts } : {}), ...(bot_id ? { bot_id } : {}), ...file, event_ts: m.ts };
      if (!im && text.includes(`<@${bot.botUser}>`)) out.push({ app: app.id, kind: 'app_mention', ...(await deliver(app.id, { type: 'app_mention', ...base })) });
      out.push({ app: app.id, kind: 'message', ...(await deliver(app.id, { type: 'message', channel_type: im ? 'im' : ch?.is_private ? 'group' : 'channel', ...base })) });
    }
    return { ts: m.ts, out };
  }
  /** 서명한 이벤트 하나 보내기(retryNum 이면 X-Slack-Retry-Num, eventId 를 주면 그 번호) */
  async function deliver(appId, event, { retryNum = 0, eventId = '', badSignature = false, oldMs = 0 } = {}) {
    const app = st.apps.get(appId);
    const url = app.manifest.settings.event_subscriptions.request_url;
    const id = eventId || rid('Ev', 10);
    const body = JSON.stringify({ token: app.credentials.verification_token, team_id: st.team.id, api_app_id: app.id, event, type: 'event_callback', event_id: id, event_time: Math.floor(now() / 1000) });
    const headers = sign(badSignature ? 'wrong-secret' : app.credentials.signing_secret, body, now() - oldMs);
    const r = await postJson(url, body, { ...headers, ...(retryNum ? { 'X-Slack-Retry-Num': String(retryNum), 'X-Slack-Retry-Reason': 'http_timeout' } : {}) });
    st.delivered.push({ app: appId, event: event.type, status: r.status, eventId: id });
    return { status: r.status, eventId: id, body: r.text };
  }
  /** 사람이 단추를 누름(interactivity) */
  async function click(appId, { message, user = 'U0KIM', actionId, value = '' }) {
    const app = st.apps.get(appId);
    const url = app.manifest.settings.interactivity.request_url;
    const payload = { type: 'block_actions', team: { id: st.team.id }, user: { id: user, team_id: st.team.id }, api_app_id: app.id, channel: { id: message.channel }, container: { type: 'message', message_ts: message.ts, channel_id: message.channel },
      message: { ts: message.ts, ...(message.thread_ts ? { thread_ts: message.thread_ts } : {}) }, actions: [{ action_id: actionId, value, type: 'button' }] };
    const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
    const res = await fetch(rewrite(url), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...sign(app.credentials.signing_secret, body, now()) }, body });
    return { status: res.status };
  }
  /** 봇을 채널에 초대(/invite) */
  function invite(appId, channel) {
    const ch = st.channels.get(channel);
    ch.invited = ch.invited || new Set();
    ch.invited.add(appId);
    const bot = [...st.botTokens.values()].find((b) => b.app === appId);
    if (bot) ch.members.add(bot.botUser);
  }
  /** 봇에게 DM 창 열기 */
  function dmWith(appId) {
    st.dms = st.dms || {};
    const id = `D0${appId.slice(1, 8)}`;
    st.dms[id] = appId;
    return id;
  }

  /** 사람 눈으로 볼 채널(스레드 펼침, 반응·단추·나만 보기) */
  function view(res, channel) {
    const ch = st.channels.get(channel);
    const nameOf = (m) => (m.bot_id ? (appOf(m.app)?.manifest.display_information.name || '봇') : st.users.get(m.user)?.real_name || m.user);
    const mrk = (t) => esc(t).replace(/&lt;(https?:[^|&]+)\|([^&]+)&gt;/g, '<a href="$1">$2</a>').replace(/&lt;@([A-Z0-9]+)&gt;/g, (x, id) => `<span class="men">@${esc([...st.botTokens.values()].find((b) => b.botUser === id) ? appOf([...st.botTokens.values()].find((b) => b.botUser === id).app)?.manifest.features.bot_user.display_name : st.users.get(id)?.real_name || id)}</span>`).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
    const msgHtml = (m) => {
      const reacts = st.reactions.filter((r) => r.channel === m.channel && r.ts === m.ts).map((r) => ({ eyes: '👀', white_check_mark: '✅', x: '❌' })[r.name] || r.name).join(' ');
      const body = m.blocks ? m.blocks.map((b) => (b.type === 'section' ? `<div>${mrk(b.text?.text)}</div>` : b.type === 'actions' ? `<div class="acts">${b.elements.map((e) => `<span class="btn${e.style === 'primary' ? ' pri' : ''}">${esc(e.text.text)}</span>`).join('')}</div>` : '')).join('') : `<div>${mrk(m.text)}</div>`;
      return `<div class="msg${m.ephemeral_for ? ' eph' : ''}"><div class="av">${esc(nameOf(m)).slice(0, 1)}</div><div><div class="hd"><b>${esc(nameOf(m))}</b>${m.bot_id ? '<span class="tag">앱</span>' : ''}${m.ephemeral_for ? '<span class="tag">나만 보임</span>' : ''}${m.edited ? '<span class="ed">(편집됨)</span>' : ''}</div>${body}${reacts ? `<div class="re">${reacts}</div>` : ''}</div></div>`;
    };
    const roots = st.messages.filter((m) => m.channel === channel && (!m.thread_ts || m.thread_ts === m.ts));
    const html = roots.map((r) => `${msgHtml(r)}${st.messages.filter((m) => m.channel === channel && m.thread_ts === r.ts && m.ts !== r.ts).map((m) => `<div class="th">${msgHtml(m)}</div>`).join('')}`).join('');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>가짜 Slack</title><style>
body{font:14px/1.5 -apple-system,system-ui,sans-serif;margin:0;background:#fff;color:#1d1c1d}header{padding:12px 20px;border-bottom:1px solid #ddd;font-weight:700}header small{font-weight:400;color:#888;margin-left:8px}
main{padding:8px 20px}.msg{display:flex;gap:10px;padding:8px 0}.av{width:34px;height:34px;border-radius:6px;background:#4a154b;color:#fff;display:grid;place-items:center;font-weight:700;flex:none}
.hd b{margin-right:6px}.tag{font-size:11px;background:#eee;border-radius:3px;padding:0 4px;margin-right:6px;color:#555}.ed{color:#999;font-size:12px}.th{margin-left:44px;border-left:2px solid #e8e8e8;padding-left:10px}
.eph{background:#f4f8ff}.re{margin-top:4px;font-size:13px}.acts{margin-top:6px}.btn{display:inline-block;border:1px solid #bbb;border-radius:4px;padding:3px 10px;font-weight:600;margin-right:6px}.btn.pri{background:#007a5a;color:#fff;border-color:#007a5a}.men{color:#1264a3;background:#e8f5fa;border-radius:3px}
</style></head><body><header>${channel.startsWith('D') ? 'DM' : `#${esc(ch?.name || channel)}`}<small>가짜 Slack(시험용) · ${esc(st.team.name)}</small></header><main>${html || '<p>글이 없어요</p>'}</main></body></html>`);
  }

  return {
    st, configToken, say, deliver, click, invite, dmWith, sign,
    listen: (port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
