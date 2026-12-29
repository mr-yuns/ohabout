// 가짜 Google(OAuth·Gmail·Calendar) — 서비스 봇 PR 12 시험과 개발 환경 실제 확인에 써요. 진짜 Google 계정·토큰은 쓰지 않아요.
// 진짜 Google 의 주소 모양을 따라요(app/electron/serviceBots/google/oauth.mjs googleEndpoints(base)):
//   GET  /o/oauth2/v2/auth           동의 화면(autoApprove 면 바로 돌아올 주소로 302). [허용]·[거부]
//   POST /token                      authorization_code(PKCE S256·redirect_uri·클라이언트 확인) · refresh_token(취소면 invalid_grant)
//   POST /revoke(진짜처럼 그 사람이 그 프로젝트에 준 허락을 모두 거둬요: 같은 프로젝트의 다른 토큰도 끝나요) · GET /v1/userinfo
//   Gmail  /gmail/v1/users/me/{profile,history,messages,messages/:id,threads/:id,labels,drafts,drafts/send}
//          history 는 floor 보다 옛 번호면 404, 검색(q)은 from:·subject:·newer_than:·after:·-in:drafts·낱말만 흉내
//   Calendar /calendar/v3/users/me/calendarList · /calendars/:id/events(syncToken·timeMin·timeMax·orderBy, expireSync 면 410) · events/:id GET·PATCH
// 조종(시험·실제 확인): POST /ctl/{mail,event,revoke,expireHistory,expireSync,set} · GET /ctl/state · GET /view(사람 눈 화면)
import crypto from 'node:crypto';
import http from 'node:http';

const b64u = (s) => Buffer.from(String(s), 'utf8').toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('base64url');
const rid = (n = 12) => crypto.randomBytes(n).toString('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createFakeGoogle({ now = Date.now, email = 'kim@example.com', autoApprove = false } = {}) {
  const st = {
    email, autoApprove, clients: {}, codes: new Map(), refresh: new Map(), access: new Map(), revoked: new Set(),
    historyId: 1000, historyFloor: 0, blankPages: 0, messages: [], drafts: [], sent: [], labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'SENT', name: 'SENT', type: 'system' }, { id: 'DRAFT', name: 'DRAFT', type: 'system' }, { id: 'Label_ci', name: 'CI 알림', type: 'user' }],
    calendars: [{ id: 'primary', summary: email, primary: true, accessRole: 'owner' }, { id: 'team@group.calendar.google.com', summary: '팀 일정', accessRole: 'reader' }],
    events: [], calSeq: 1, syncFloor: 0, patches: [], calls: [], tokenCalls: 0, pending: new Map(),
    asked: [], untick: [], // 동의 화면이 청한 범위(부를 때마다 하나) · 사람이 체크를 뺀 범위(끝 이름)
  };
  let server;
  let base = '';

  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((r) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => r(Buffer.concat(parts).toString('utf8'))); });
  const authOf = (req) => {
    const t = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    const a = t && st.access.get(t);
    if (!a || a.exp < now() || st.revoked.has(a.refresh)) return null;
    return a;
  };

  // ---------- Gmail 자료

  function addMail({ from = 'CI <ci@example.com>', to = email, subject = '알림', body = '', html = '', labelIds = ['INBOX'], threadId = '', inReplyTo = '', attachments = [], at = now() } = {}) {
    st.historyId += 1;
    const id = rid(8);
    const mid = `<${rid(6)}@fake.example.com>`;
    const thread = threadId || id;
    const parts = [];
    if (body) parts.push({ mimeType: 'text/plain', body: { data: b64u(body), size: body.length } });
    if (html) parts.push({ mimeType: 'text/html', body: { data: b64u(html), size: html.length } });
    for (const a of attachments) parts.push({ mimeType: a.type || 'application/pdf', filename: a.name, body: { attachmentId: rid(4), size: a.size || 1000 } });
    const headers = [{ name: 'From', value: from }, { name: 'To', value: to }, { name: 'Subject', value: subject }, { name: 'Date', value: new Date(at).toUTCString() }, { name: 'Message-ID', value: mid }];
    if (inReplyTo) headers.push({ name: 'In-Reply-To', value: inReplyTo }, { name: 'References', value: inReplyTo });
    const m = { id, threadId: thread, labelIds, historyId: st.historyId, internalDate: String(at), payload: { mimeType: 'multipart/mixed', headers, parts } };
    st.messages.push(m);
    return m;
  }
  const header = (m, n) => (m.payload.headers.find((h) => h.name.toLowerCase() === n.toLowerCase()) || {}).value || '';
  const textOf = (m) => m.payload.parts.map((p) => (p.body?.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : '')).join(' ');
  function matches(m, q) {
    const terms = String(q || '').replace(/[()]/g, ' ').match(/-?[a-z_]+:"[^"]*"|-?[a-z_]+:\S+|"[^"]*"|\S+/gi) || [];
    for (const raw of terms) {
      const neg = raw.startsWith('-');
      const t = neg ? raw.slice(1) : raw;
      const [k, ...rest] = t.split(':');
      const v = rest.join(':').replace(/^"|"$/g, '').toLowerCase();
      let ok;
      if (!rest.length) ok = `${header(m, 'Subject')} ${textOf(m)} ${header(m, 'From')}`.toLowerCase().includes(t.replace(/^"|"$/g, '').toLowerCase());
      else if (k === 'from') ok = header(m, 'From').toLowerCase().includes(v);
      else if (k === 'subject') ok = header(m, 'Subject').toLowerCase().includes(v);
      else if (k === 'newer_than') ok = Number(m.internalDate) >= now() - parseInt(v, 10) * (v.endsWith('h') ? 3600e3 : 86400e3);
      else if (k === 'after') ok = Number(m.internalDate) >= Number(v) * 1000;
      else if (k === 'in') ok = v === 'drafts' ? m.labelIds.includes('DRAFT') : v === 'inbox' ? m.labelIds.includes('INBOX') : true;
      else if (k === 'label') ok = m.labelIds.some((l) => l.toLowerCase() === v || st.labels.find((x) => x.id === l)?.name.toLowerCase() === v);
      else ok = true;
      if (neg ? ok : !ok) return false;
    }
    return true;
  }
  function format(m, fmt) {
    if (fmt === 'metadata') return { ...m, payload: { headers: m.payload.headers, mimeType: m.payload.mimeType } };
    return m;
  }
  function parseRaw(raw) {
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    const [head, ...body] = text.split('\r\n\r\n');
    const h = Object.fromEntries(head.split('\r\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()]; }));
    let subject = h.subject || '';
    const mw = /^=\?UTF-8\?B\?(.+)\?=$/.exec(subject);
    if (mw) subject = Buffer.from(mw[1], 'base64').toString('utf8');
    const b = body.join('\r\n\r\n');
    return { to: h.to || '', subject, inReplyTo: h['in-reply-to'] || '', references: h.references || '', body: /base64/i.test(h['content-transfer-encoding'] || '') ? Buffer.from(b.replace(/\s+/g, ''), 'base64').toString('utf8') : b };
  }

  // ---------- Calendar 자료

  function addEvent({ id = rid(6), calendarId = 'primary', summary = '회의', description = '', startIn = 30 * 60e3, minutes = 30, allDay = false, organizerSelf = true, attendees = [], selfStatus = 'accepted', hangoutLink = '', status = 'confirmed' } = {}) {
    const start = now() + startIn;
    const ev = {
      id, calendarId, status, summary, description, htmlLink: `https://calendar.google.com/calendar/event?eid=${id}`, created: new Date(now()).toISOString(), updated: new Date(now()).toISOString(),
      start: allDay ? { date: new Date(start).toISOString().slice(0, 10) } : { dateTime: new Date(start).toISOString() }, end: allDay ? { date: new Date(start + 86400e3).toISOString().slice(0, 10) } : { dateTime: new Date(start + minutes * 60e3).toISOString() },
      organizer: organizerSelf ? { email, self: true } : { email: attendees[0]?.email || 'boss@example.com', displayName: attendees[0]?.displayName || '박팀장' },
      creator: organizerSelf ? { email, self: true } : { email: attendees[0]?.email || 'boss@example.com' },
      attendees: [{ email, self: true, responseStatus: organizerSelf ? 'accepted' : selfStatus }, ...attendees.map((a) => ({ responseStatus: 'accepted', ...a }))],
      ...(hangoutLink ? { hangoutLink } : {}), seq: ++st.calSeq,
    };
    st.events = st.events.filter((e) => !(e.id === id && e.calendarId === calendarId));
    st.events.push(ev);
    return ev;
  }
  const evOut = ({ seq, calendarId, ...e }) => e;

  async function handle(req, res) {
    const u = new URL(req.url, base);
    const path = u.pathname;
    st.calls.push(`${req.method} ${path}`);
    // ---------- OAuth
    if (req.method === 'GET' && path === '/o/oauth2/v2/auth') {
      const p = Object.fromEntries(u.searchParams);
      if (!/apps\.googleusercontent\.com$/.test(p.client_id || '') || !/^http:\/\/127\.0\.0\.1:\d+$/.test(p.redirect_uri || '') || p.code_challenge_method !== 'S256' || !p.code_challenge || !p.state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h1>오류 400: invalid_request</h1>'); return;
      }
      const ticket = rid(8);
      st.pending.set(ticket, p);
      st.asked.push(p.scope.split(' '));
      if (st.autoApprove) { res.writeHead(302, { Location: approveUrl(ticket, true) }); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const scopes = p.scope.split(' ').map((s) => `<li>${esc(s.replace('https://www.googleapis.com/auth/', ''))}</li>`).join('');
      res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>가짜 Google 로그인</title><style>body{font:15px system-ui;margin:40px auto;max-width:460px;color:#202124}.box{border:1px solid #dadce0;border-radius:8px;padding:28px}h1{font-size:22px;font-weight:400}a{display:inline-block;margin:16px 8px 0 0;padding:9px 22px;border-radius:4px;text-decoration:none}.ok{background:#1a73e8;color:#fff}.no{color:#1a73e8;border:1px solid #dadce0}</style></head>
<body><div class="box"><p>가짜 Google · 시험용</p><h1>Oh! About bots 앱이 ${esc(st.email)} 계정에 액세스하려고 해요</h1><p>요청한 범위</p><ul>${scopes}</ul>
<a id="allow" class="ok" href="${esc(approveUrl(ticket, true))}">허용</a><a id="deny" class="no" href="${esc(approveUrl(ticket, false))}">취소</a></div></body></html>`);
      return;
    }
    if (req.method === 'GET' && path === '/o/oauth2/approve') {
      const p = st.pending.get(u.searchParams.get('t'));
      st.pending.delete(u.searchParams.get('t'));
      if (!p) { res.writeHead(400); res.end('expired'); return; }
      const to = new URL(p.redirect_uri);
      to.searchParams.set('state', p.state);
      if (u.searchParams.get('ok') === '1') {
        const code = rid(10);
        p.scope = p.scope.split(' ').filter((x) => !st.untick.some((e) => x.endsWith(`/auth/${e}`))).join(' ');
        st.codes.set(code, { clientId: p.client_id, redirect: p.redirect_uri, challenge: p.code_challenge, scope: p.scope, at: now() });
        to.searchParams.set('code', code);
        to.searchParams.set('scope', p.scope);
      } else to.searchParams.set('error', 'access_denied');
      res.writeHead(302, { Location: to.toString() }); res.end(); return;
    }
    if (req.method === 'POST' && path === '/token') {
      st.tokenCalls++;
      const f = Object.fromEntries(new URLSearchParams(await readBody(req)));
      const sec = st.clients[f.client_id];
      if (sec !== undefined && sec !== (f.client_secret || '')) return send(res, 401, { error: 'invalid_client' });
      if (f.grant_type === 'authorization_code') {
        const c = st.codes.get(f.code);
        st.codes.delete(f.code);
        if (!c || c.clientId !== f.client_id || c.redirect !== f.redirect_uri || sha(f.code_verifier || '') !== c.challenge) return send(res, 400, { error: 'invalid_grant' });
        const refresh = `1//r-${rid(10)}`;
        st.refresh.set(refresh, { clientId: f.client_id, scope: c.scope, email: st.email });
        const access = `ya29.${rid(12)}`;
        st.access.set(access, { refresh, scope: c.scope, exp: now() + 3600e3 });
        return send(res, 200, { access_token: access, expires_in: 3599, refresh_token: refresh, scope: c.scope, token_type: 'Bearer', id_token: 'x.y.z' });
      }
      if (f.grant_type === 'refresh_token') {
        const r = st.refresh.get(f.refresh_token);
        if (!r || st.revoked.has(f.refresh_token) || r.clientId !== f.client_id) return send(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
        const access = `ya29.${rid(12)}`;
        st.access.set(access, { refresh: f.refresh_token, scope: r.scope, exp: now() + 3600e3 });
        return send(res, 200, { access_token: access, expires_in: 3599, scope: r.scope, token_type: 'Bearer' });
      }
      return send(res, 400, { error: 'unsupported_grant_type' });
    }
    if (req.method === 'POST' && path === '/revoke') {
      const f = Object.fromEntries(new URLSearchParams(await readBody(req)));
      const token = st.refresh.has(f.token) ? f.token : st.access.get(f.token)?.refresh;
      if (!token) return send(res, 400, { error: 'invalid_token' });
      const { clientId, email: who } = st.refresh.get(token);
      const project = (id) => id.split('-')[0];
      for (const [k, v] of st.refresh) if (v.email === who && project(v.clientId) === project(clientId)) st.revoked.add(k);
      return send(res, 200, {});
    }
    // ---------- 조종
    if (path.startsWith('/ctl/')) {
      const body = req.method === 'POST' ? JSON.parse((await readBody(req)) || '{}') : {};
      if (path === '/ctl/mail') return send(res, 200, { message: addMail(body) });
      if (path === '/ctl/event') return send(res, 200, { event: evOut(addEvent(body)) });
      if (path === '/ctl/revoke') { for (const k of st.refresh.keys()) st.revoked.add(k); return send(res, 200, { revoked: st.revoked.size }); }
      if (path === '/ctl/expireHistory') { st.historyFloor = st.historyId + 1; return send(res, 200, { floor: st.historyFloor }); }
      if (path === '/ctl/expireSync') { st.syncFloor = st.calSeq + 1; return send(res, 200, { floor: st.syncFloor }); }
      if (path === '/ctl/set') { for (const k of ['email', 'autoApprove']) if (body[k] !== undefined) st[k] = body[k]; if (body.client) st.clients[body.client.id] = body.client.secret || ''; return send(res, 200, { ok: true }); }
      if (path === '/ctl/state') return send(res, 200, { drafts: st.drafts, sent: st.sent, patches: st.patches, messages: st.messages.length, historyId: st.historyId, revoked: st.revoked.size, tokenCalls: st.tokenCalls });
      return send(res, 404, {});
    }
    if (req.method === 'GET' && path === '/view') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const rows = st.messages.slice().reverse().map((m) => `<tr class="${m.labelIds.includes('DRAFT') ? 'draft' : ''}"><td>${esc(m.labelIds.join(' '))}</td><td>${esc(header(m, 'From'))}</td><td><b>${esc(header(m, 'Subject'))}</b><br><pre>${esc(textOf(m).slice(0, 1200))}</pre></td></tr>`).join('');
      const drafts = st.drafts.map((d) => `<div class="d"><div class="k">답장 초안 · 스레드 ${esc(d.threadId)}</div><div><b>받는 사람</b> ${esc(d.to)}</div><div><b>제목</b> ${esc(d.subject)}</div><div><b>In-Reply-To</b> ${esc(d.inReplyTo)}</div><pre>${esc(d.body)}</pre><div class="k">${d.sent ? '보냄' : '보내지 않음(초안)'}</div></div>`).join('') || '<p>초안 없음</p>';
      res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>가짜 Gmail</title><style>body{font:14px system-ui;margin:24px;color:#202124}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #eee;padding:8px;vertical-align:top}tr.draft{background:#fef7e0}pre{white-space:pre-wrap;font:13px system-ui;margin:4px 0}.d{border:1px solid #f9ab00;border-radius:8px;padding:12px;margin:8px 0;background:#fffbeb}.k{color:#5f6368;font-size:12px}</style></head>
<body><h2>가짜 Gmail · ${esc(st.email)}</h2><h3>임시보관함(초안)</h3>${drafts}<h3>메일</h3><table>${rows}</table></body></html>`);
      return;
    }
    // ---------- API(로그인 필요)
    const a = authOf(req);
    if (path === '/v1/userinfo') return a ? send(res, 200, { email: st.email, email_verified: true, sub: '1001' }) : send(res, 401, { error: 'invalid_token' });
    if (!a) return send(res, 401, { error: { code: 401, message: 'Request had invalid authentication credentials.' } });
    const scope = a.scope.split(' ');
    const need = (s) => scope.some((x) => x.endsWith(`/auth/${s}`));
    let m;
    if ((m = /^\/gmail\/v1\/users\/me\/(.+)$/.exec(path))) {
      const sub = m[1];
      const [from, size] = [Number(u.searchParams.get('pageToken')) || 0, Number(u.searchParams.get('maxResults')) || 100];
      const page = (list) => list.slice(from, from + size);
      const next = (list) => (list.length > from + size ? { nextPageToken: String(from + size) } : {});
      if (!need('gmail.readonly') && !(need('gmail.compose') && /^(profile|drafts)/.test(sub))) return send(res, 403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
      if (sub === 'profile') return send(res, 200, { emailAddress: st.email, historyId: String(st.historyId), messagesTotal: st.messages.length });
      if (sub === 'history') {
        const start = Number(u.searchParams.get('startHistoryId'));
        if (!start || start < st.historyFloor) return send(res, 404, { error: { code: 404, message: 'Requested entity was not found.' } });
        // 기록 없이 다음 쪽 번호만 오는 쪽이 앞에 blankPages 개(Gmail 은 이때 history 를 빼고 줘요)
        const token = u.searchParams.get('pageToken') || '';
        const blank = token ? Number(/^b(\d+)$/.exec(token)?.[1] ?? Infinity) : 0;
        if (blank < st.blankPages) return send(res, 200, { historyId: String(st.historyId), nextPageToken: `b${blank + 1}` });
        const items = st.messages.filter((x) => x.historyId > start).map((x) => ({ id: String(x.historyId), messagesAdded: [{ message: { id: x.id, threadId: x.threadId, labelIds: x.labelIds } }] }));
        return send(res, 200, { history: page(items), historyId: String(st.historyId), ...next(items) });
      }
      if (sub === 'messages' && req.method === 'GET') {
        const q = u.searchParams.get('q') || '';
        const list = st.messages.filter((x) => matches(x, q)).slice().reverse();
        return send(res, 200, { messages: page(list).map((x) => ({ id: x.id, threadId: x.threadId })), resultSizeEstimate: list.length, ...next(list) });
      }
      if ((m = /^messages\/([^/]+)$/.exec(sub)) && req.method === 'GET') {
        const x = st.messages.find((y) => y.id === m[1]);
        return x ? send(res, 200, format(x, u.searchParams.get('format'))) : send(res, 404, { error: { code: 404 } });
      }
      if ((m = /^threads\/([^/]+)$/.exec(sub)) && req.method === 'GET') {
        const all = st.messages.filter((y) => y.threadId === m[1]);
        return all.length ? send(res, 200, { id: m[1], messages: all.map((x) => format(x, u.searchParams.get('format'))) }) : send(res, 404, { error: { code: 404 } });
      }
      if (sub === 'drafts' && req.method === 'GET') return send(res, 200, { drafts: st.drafts.filter((d) => !d.sent).map((d) => ({ id: d.id, message: { id: d.messageId, threadId: d.threadId } })) });
      if (sub === 'labels') return send(res, 200, { labels: st.labels });
      if (sub === 'drafts' && req.method === 'POST') {
        if (!need('gmail.compose')) return send(res, 403, { error: { code: 403, message: 'insufficient scopes' } });
        const b = JSON.parse(await readBody(req));
        const p = parseRaw(b.message.raw);
        const msg = addMail({ from: st.email, to: p.to, subject: p.subject, body: p.body, labelIds: ['DRAFT'], threadId: b.message.threadId, inReplyTo: p.inReplyTo });
        const d = { id: `r${rid(6)}`, messageId: msg.id, threadId: b.message.threadId, ...p, sent: false };
        st.drafts.push(d);
        return send(res, 200, { id: d.id, message: { id: msg.id, threadId: msg.threadId, labelIds: ['DRAFT'] } });
      }
      if (sub === 'drafts/send' && req.method === 'POST') {
        if (!need('gmail.compose')) return send(res, 403, { error: { code: 403, message: 'insufficient scopes' } });
        const b = JSON.parse(await readBody(req));
        const d = st.drafts.find((x) => x.id === b.id);
        if (!d) return send(res, 404, { error: { code: 404 } });
        d.sent = true;
        const msg = st.messages.find((x) => x.id === d.messageId);
        if (msg) { msg.labelIds = ['SENT']; st.historyId += 1; msg.historyId = st.historyId; }
        st.sent.push(d);
        return send(res, 200, { id: d.messageId, threadId: d.threadId, labelIds: ['SENT'] });
      }
      return send(res, 404, { error: { code: 404 } });
    }
    if ((m = /^\/calendar\/v3\/(.+)$/.exec(path))) {
      const sub = m[1];
      if (!need('calendar.readonly') && !need('calendar.events')) return send(res, 403, { error: { code: 403, message: 'insufficient scopes' } });
      if (sub === 'users/me/calendarList') return send(res, 200, { items: st.calendars });
      if ((m = /^calendars\/([^/]+)\/events$/.exec(sub))) {
        const cal = decodeURIComponent(m[1]);
        const token = u.searchParams.get('syncToken');
        let list;
        if (token) {
          const from = Number(/^tok-(\d+)$/.exec(token)?.[1]);
          if (!from || from < st.syncFloor) return send(res, 410, { error: { code: 410, message: 'Sync token is no longer valid, a full sync is required.' } });
          list = st.events.filter((e) => e.calendarId === cal && e.seq > from);
        } else {
          const min = Date.parse(u.searchParams.get('timeMin') || '') || 0;
          const max = Date.parse(u.searchParams.get('timeMax') || '') || Infinity; // 둘러보기(PR 13)의 앞으로 일정
          list = st.events.filter((e) => e.calendarId === cal && Date.parse(e.end.dateTime || e.end.date) >= min && Date.parse(e.start.dateTime || e.start.date) < max);
          if (u.searchParams.get('orderBy') === 'startTime') list = list.slice().sort((a, b) => Date.parse(a.start.dateTime || a.start.date) - Date.parse(b.start.dateTime || b.start.date));
        }
        return send(res, 200, { items: list.map(evOut), nextSyncToken: `tok-${st.calSeq}` });
      }
      if ((m = /^calendars\/([^/]+)\/events\/([^/]+)$/.exec(sub))) {
        const ev = st.events.find((e) => e.calendarId === decodeURIComponent(m[1]) && e.id === decodeURIComponent(m[2]));
        if (!ev) return send(res, 404, { error: { code: 404 } });
        if (req.method === 'GET') return send(res, 200, evOut(ev));
        if (req.method === 'PATCH') {
          if (!need('calendar.events')) return send(res, 403, { error: { code: 403, message: 'insufficient scopes' } });
          const b = JSON.parse(await readBody(req));
          Object.assign(ev, b, { seq: ++st.calSeq, updated: new Date(now()).toISOString() });
          st.patches.push({ id: ev.id, body: b, sendUpdates: u.searchParams.get('sendUpdates') });
          return send(res, 200, evOut(ev));
        }
      }
      return send(res, 404, { error: { code: 404 } });
    }
    return send(res, 404, { error: 'not found' });
  }
  const approveUrl = (ticket, ok) => `${base}/o/oauth2/approve?t=${ticket}&ok=${ok ? 1 : 0}`;

  return {
    st, addMail, addEvent,
    get base() { return base; },
    listen(port = 0) {
      server = http.createServer((req, res) => { handle(req, res).catch((e) => { res.writeHead(500); res.end(String(e?.stack || e)); }); });
      server.keepAliveTimeout = 0; // 쉬던 연결을 닫지 않음: 앞 시험이 오래 걸리면 다음 시험의 첫 요청이 닫힌 연결로 가 끊겼음
      return new Promise((r) => server.listen(port, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(base); }));
    },
    close() { return new Promise((r) => { server?.closeAllConnections?.(); server?.close(() => r()); }); },
  };
}
