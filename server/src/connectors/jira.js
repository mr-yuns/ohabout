// 서비스 봇 Jira 연결(서비스 봇 설계안 4.2 Jira·4.3 Jira·4.4·6.2.1·6.4·7.9, 9절 PR 10, 결정 22·26·37).
// Jira Cloud(*.atlassian.net, 메일 + API 토큰)와 Data Center(개인 토큰 PAT) 모두. 사람마다 사이트 연결 하나(scope user)를 서버 보관 열쇠로 잠가 둬요.
// 답 정체(결정 26): 주인 토큰이라 주인 이름으로 쓰고 머리말 "🤖 ‘봇 이름’ · Oh! About 서비스 봇"을 붙여요(Atlassian 앱은 만들지 않음).
// Jira 멘션은 사람 계정 번호라 봇을 멘션할 수 없어, 댓글의 접두어 꼴로 불러요: `/ohabout <핸들> 할 말`(접두어는 연결마다 바꿈) · `@<핸들> 할 말` · 라벨 `ohabout:<핸들>`.
//
// 받기 주소 POST /hooks/jira/:연결(로그인 없음). 웹훅은 서버가 주인 토큰으로 만들어 봐요(POST /rest/webhooks/1.0/webhook: Jira 관리자만 됨, 비밀값으로
//   X-Hub-Signature 서명). 관리자가 아니면 "손으로 만들기" 안내: Jira 관리자에게 보낼 글(주소·비밀값·이벤트) 또는 Jira 자동화 "웹 요청 보내기"
//   (헤더 X-Ohabout-Secret: <비밀값>). 받으면 서명(또는 그 헤더)을 확인 → X-Atlassian-Webhook-Identifier·본문 지문 24시간 중복 → 202 → 메모리에서
//   고리 막기(우리가 쓴 댓글 번호·머리말 붙은 주인 글) → 부르기 → 이벤트 규칙(생김·바뀜·전환·담당·댓글·라벨, 내 행동 빼기) → svcConnect.receive.
// 답    Cloud 는 REST v3 + ADF(toAdf), Data Center 는 REST v2 + 위키 글(toWiki). "기다려요" 글이 있으면 고쳐 써요.
// 내 계정 잇기  연결할 때 토큰 주인(GET myself)의 accountId(DC 는 key)를 `<호스트>/<번호>` 로 이어요. 연결을 만들지 않는 사람은 POST /link 로
//       자기 토큰을 한 번 넣어 Jira 가 확인한 계정만 이어요(토큰은 버림). 번호를 손으로 적어 잇는 길은 없어요(남의 계정을 증명 없이 가질 수 있어서, 보안 검토 13번).
// 끊기  서버가 만든 웹훅은 Jira 에서 지워요. API 토큰은 API 로 폐기할 수 없어 Atlassian 계정 설정에서 지우라고 안내해요.
//
// API(사람 계정)
//   GET    /api/svc-connect/jira                                 { usable, connections(내 것: 사이트·종류·사용자·웹훅 상태·접두어), linked }
//   POST   /api/svc-connect/jira { id?, site, flavor?, email?, token, prefix? }   연결 더하기·토큰 바꾸기(GET myself 로 확인)
//   POST   /api/svc-connect/jira/link { site, flavor?, email?, token }  내 Jira 계정 잇기(GET myself 로 확인한 계정만, 토큰은 버림)
//   GET    /api/svc-connect/jira/:연결/projects                  고를 수 있는 프로젝트(키·이름)
//   POST   /api/svc-connect/jira/:연결/hook                      웹훅 다시 만들기(관리자 권한이 생긴 뒤 등)
//   POST   /api/svc-connect/jira/:연결/secret                    받기 비밀값 바꾸기(→ 새 값 한 번 보여 줌, 서버가 만든 웹훅이면 Jira 에도 고쳐 넣음)
//   PATCH  /api/svc-connect/jira/:연결 { prefix }                부르는 접두어 바꾸기
//   GET    /api/svc-connect/jira/:연결/deliveries                최근 받은 호출 20개(이벤트·결과 코드만)
//   GET    /api/svc-bots/:id/jira                                { connections, connectionId, hook, manual(손으로 만들 때: 주소·비밀값·관리자 안내 글), deliveries }
import { keyedError } from '../keyedError.mjs';
import crypto from 'node:crypto';
import { verify } from '../hookPresets/verify.mjs';
import { JIRA_HOOK_EVENTS, JIRA_PREFIX, adfText, cleanJiraRule, isJiraKey, isJiraPrefix, jiraCalls, jiraClassify, jiraEventText, jiraRuleSkip } from '../hookPresets/jira.mjs';
import { HOOK_SECRET_SHOW_MS, apiFetch, clip, createDeliveries, createWaitNotes, iso, json, readBody, refuse, revealHookSecret, send, shownOf } from './extShared.js';
import { createSafeFetch } from './safeFetch.js';
import { noteText, noteValue, tOf } from './connText.mjs';

export const JIRA_BODY_MAX = 5 * 1024 * 1024;
export const JIRA_SEEN_MS = 7 * 24 * 3600e3; // 전달 기록을 두는 기간(7일) 내내 같은 전달·본문을 거르고, 본문 시각(timestamp)이 이보다 오래되면 받지 않아요
export const JIRA_PREV_SECRET_MS = 10 * 60e3;
const INFLIGHT_MAX = 16;
export const JIRA_EMAIL_RETRY_MS = 3600e3; // 메일 잇기를 같은 계정에 다시 물어보는 간격
const CLOUD_HOST_RE = /(^|\.)atlassian\.net$/i;
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
export const jiraHeader = (botName) => `🤖 ‘${clip(botName, 60)}’ · Oh! About 서비스 봇`; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
const HEADER_RE = /^\s*🤖 ‘[^’\n]{0,60}’ · (?:Oh! About|OhAbout|ohabout) 서비스 봇/; // 예전 글은 소문자 ohabout // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)

/**
 * 사이트 주소 → { site, host, cloud }. https 만(http·이 컴퓨터 주소는 allowLocal: 시험·개발용 가짜 Jira). Data Center 는 앞 경로(/jira)를 받고,
 * Cloud 는 원점만 받아요(Cloud 사이트에는 앞 경로가 없어요).
 */
export function jiraBase(raw, flavor = '', { allowLocal = false } = {}) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw keyedError('errors.jira_url_invalid'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(allowLocal && u.protocol === 'http:' && local)) throw keyedError('errors.jira_url_https');
  if (u.username || u.password || u.search || u.hash) throw keyedError('errors.jira_url_parts');
  const cloud = flavor ? flavor === 'cloud' : /\.atlassian\.net$/i.test(u.hostname);
  const path = u.pathname.replace(/\/+$/, '');
  if (cloud && path) throw keyedError('errors.jira_cloud_path');
  // key: 외부 계정 번호의 앞(<key>/<계정>). Data Center 는 한 호스트 아래 앞 경로가 다른 Jira 가 따로 있을 수 있어(/jira-a·/jira-b)
  // 앞 경로까지 묶어요. 그러지 않으면 다른 Jira 의 같은 사용자 이름(kim)이 이 Jira 의 kim 으로 이어진 사람이 돼요(fix-review 12).
  return { site: `${u.origin}${path}`, host: u.host.toLowerCase(), key: `${u.host.toLowerCase()}${cloud ? '' : path}`, cloud };
}
/** 연결 비밀값의 계정 번호 앞(key). 예전 연결(key 없음)은 사이트 주소로 다시 셈 */
export function jiraKey(s) {
  if (s?.key) return s.key;
  try { return jiraBase(s?.site, s?.cloud ? 'cloud' : 'dc', { allowLocal: true }).key; } catch { return s?.host || ''; }
}

// ---------- 글 모양(답 쓰기)

/** 한 줄 안의 **굵게**·`코드`·주소 → ADF 글 조각 */
function inline(text) {
  const out = [];
  const push = (t, marks) => { if (t) out.push({ type: 'text', text: t, ...(marks?.length ? { marks } : {}) }); };
  const re = /(\*\*[^*\n]+\*\*)|(`[^`\n]+`)|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"’”])/g;
  let at = 0;
  let m;
  while ((m = re.exec(text))) {
    push(text.slice(at, m.index));
    if (m[1]) push(m[1].slice(2, -2), [{ type: 'strong' }]);
    else if (m[2]) push(m[2].slice(1, -1), [{ type: 'code' }]);
    else push(m[3], [{ type: 'link', attrs: { href: m[3] } }]);
    at = m.index + m[0].length;
  }
  push(text.slice(at));
  return out;
}
/**
 * 답 글(마크다운 비슷한 글) → ADF 문서(Jira Cloud REST v3 댓글). 코드 블록(```), 제목(#), 목록(- · 1.), 인용(>), 문단·줄바꿈, 굵게·줄 코드·주소 링크.
 * 모르는 꼴은 글 그대로 두어요(Jira 가 거절하지 않게 단순한 노드만 써요).
 */
export function toAdf(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const content = [];
  let para = [];
  let list = null; // { type, items }
  const flushPara = () => {
    if (!para.length) return;
    const nodes = [];
    para.forEach((l, i) => { if (i) nodes.push({ type: 'hardBreak' }); nodes.push(...inline(l)); });
    content.push({ type: 'paragraph', content: nodes });
    para = [];
  };
  const flushList = () => { if (list) { content.push({ type: list.type, content: list.items }); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s{0,3}```\s*([\w+-]{0,20})\s*$/.exec(line);
    if (fence) {
      flushPara(); flushList();
      const code = [];
      for (i += 1; i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      content.push({ type: 'codeBlock', ...(fence[1] ? { attrs: { language: fence[1] } } : {}), content: code.length ? [{ type: 'text', text: code.join('\n') }] : [] });
      continue;
    }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); content.push({ type: 'heading', attrs: { level: Math.min(6, h[1].length + 1) }, content: inline(h[2]) }); continue; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) { flushPara(); flushList(); content.push({ type: 'blockquote', content: [{ type: 'paragraph', content: inline(q[1]) }] }); continue; }
    const li = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      const type = li[2] ? 'orderedList' : 'bulletList';
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push({ type: 'listItem', content: [{ type: 'paragraph', content: inline(li[3]) }] });
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return { type: 'doc', version: 1, content: content.length ? content : [{ type: 'paragraph', content: [] }] };
}
/** 한 줄: `코드` → {{코드}}, **굵게** → *굵게*, 나머지의 { } 는 매크로가 되지 않게 \{ \} */
function wikiInline(line) {
  return line.split(/(`[^`\n]+`)/).map((part) => (/^`[^`\n]+`$/.test(part) ? `{{${part.slice(1, -1).replace(/[{}]/g, '')}}}` : part.replace(/[{}]/g, (c) => `\\${c}`).replace(/\*\*([^*\n]+)\*\*/g, '*$1*'))).join('');
}
/** 답 글 → Jira 위키 글(Data Center REST v2 댓글) */
export function toWiki(text) {
  const out = [];
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s{0,3}```/.test(line)) {
      const code = [];
      for (i += 1; i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      out.push('{noformat}', ...code, '{noformat}');
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { out.push(`h${Math.min(6, h[1].length + 1)}. ${wikiInline(h[2])}`); continue; }
    const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) { out.push(`${li[1] ? '#' : '*'} ${wikiInline(li[2])}`); continue; }
    if (/^>\s?/.test(line)) { out.push(`bq. ${wikiInline(line.replace(/^>\s?/, ''))}`); continue; }
    out.push(wikiInline(line));
  }
  return out.join('\n');
}

// allowLocal: 시험·개발용 가짜 Jira(http·이 컴퓨터 주소)를 받아요(운영은 끔, ROOM_SVC_ALLOW_LOCAL=1).
export function createJiraProvider({ fetchImpl = globalThis.fetch, outGapMs = 300, waitAfterMs, contextComments = 10, allowLocal = false } = {}) {
  const netFetch = createSafeFetch({ allowLocal, fetchImpl }); // https·바깥 주소만, 확인한 IP 로만(safeFetch.js, 보안 검토 3번)
  let x = null;
  const emailTried = new Map(); // 메일 잇기: `${호스트}/${계정}` → 마지막으로 Jira 에 물어본 시각
  let q = null;
  let deliveries = null;
  const pending = new Set();
  let inflight = 0;
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };

  const connOf = (id) => { const c = id ? x.connect.connection(id) : null; return c && c.provider === 'jira' ? c : null; };
  const secretOf = (conn) => (conn ? x.connect.openConnectionSecret(conn.id) : null);
  const commentBody = (s, botName, text) => {
    const full = `${jiraHeader(botName || '서비스 봇')}\n\n${text}`; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    return s.cloud ? toAdf(full) : toWiki(full);
  };
  const wait = createWaitNotes({
    provider: 'jira', waitAfterMs, connOf,
    post: async (conn, t, body) => { const s = secretOf(conn); const r = await asConn(conn, 'POST', `/issue/${encodeURIComponent(t.key)}/comment`, { body: commentBody(s, t.botName, body) }, s); return r?.id ? `c${r.id}` : ''; },
    edit: (conn, t, postId, body) => { const s = secretOf(conn); return asConn(conn, 'PUT', `/issue/${encodeURIComponent(t.key)}/comment/${String(postId).replace(/^c/, '')}`, { body: commentBody(s, t.botName, body) }, s); },
  });

  function attach(ctx) {
    x = ctx;
    const { db } = ctx;
    deliveries = createDeliveries(db, 'jira');
    wait.attach(ctx);
    q = {
      connsOf: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'jira' ORDER BY id"),
      hook: db.prepare("SELECT * FROM svc_ext_hooks WHERE provider = 'jira' AND connection_id = ? AND scope = 'site'"),
      putHook: db.prepare(`INSERT INTO svc_ext_hooks (provider, connection_id, scope, ext_id, hook_id, state, error, created_at, updated_at) VALUES ('jira', ?, 'site', '', ?, ?, ?, ?, ?)
        ON CONFLICT(provider, connection_id, scope) DO UPDATE SET hook_id = excluded.hook_id, state = excluded.state, error = excluded.error, updated_at = excluded.updated_at`),
      hookEvent: db.prepare("UPDATE svc_ext_hooks SET last_event_at = ?, state = CASE WHEN state IN ('manual', 'failed') THEN 'ok' ELSE state END WHERE provider = 'jira' AND connection_id = ? AND scope = 'site'"),
      dropHook: db.prepare("DELETE FROM svc_ext_hooks WHERE provider = 'jira' AND connection_id = ?"),
      scopesInUse: db.prepare("SELECT scopes FROM svc_bot_connectors WHERE provider = 'jira' AND connection_id = ?"),
      botsByHandle: db.prepare(`SELECT b.* FROM svc_bots b JOIN svc_bot_connectors c ON c.bot_id = b.id AND c.provider = 'jira'
        WHERE lower(b.handle) = ? AND b.deleted_at IS NULL AND c.connection_id = ?`),
      jiraIds: db.prepare("SELECT ext_id, label FROM ext_identities WHERE provider = 'jira' AND user_id = ? ORDER BY verified_at DESC"),
    };
  }

  /** Jira REST(연결 토큰). path 는 /rest/api/<판> 뒤. 401 이면 연결을 "다시 로그인 필요"로 */
  async function asConn(conn, method, path, body, s = secretOf(conn), root = '') {
    if (!s?.token) throw keyedError('errors.jira_no_token', undefined, { status: 409 });
    const url = `${s.site}${root || `/rest/api/${s.cloud ? 3 : 2}`}${path}`;
    try {
      return await apiFetch(netFetch, url, { method, headers: { Authorization: authOf(s) }, body, label: 'Jira', clock: x.clock });
    } catch (e) {
      if (e?.status === 401) x.connect.setConnectionState(conn.id, 'needs_action', noteValue('server.note.jira_token_rejected'));
      throw e;
    }
  }
  const authOf = (s) => (s.cloud ? `Basic ${Buffer.from(`${s.email}:${s.token}`).toString('base64')}` : `Bearer ${s.token}`);
  const ownerIds = (userId) => q.jiraIds.all(userId).map((r) => r.ext_id);
  const prefixOf = (s) => (isJiraPrefix(s?.prefix) ? s.prefix : JIRA_PREFIX);

  // ---------- 연결

  async function checkToken(base, { email, token }) {
    const s = { site: base.site, cloud: base.cloud, email, token };
    let me;
    try { me = await apiFetch(netFetch, `${base.site}/rest/api/${base.cloud ? 3 : 2}/myself`, { headers: { Authorization: authOf(s) }, label: 'Jira', clock: x.clock }); } catch (e) {
      throw new x.HttpError(400, 'jira_token_check_failed', e?.status === 401 || e?.status === 403 ? 'errors.jira_token_check_failed' : 'errors.jira_token_check_failed_2');
    }
    const id = String(me?.accountId || me?.key || me?.name || '');
    if (!id) throw new x.HttpError(400, 'jira_token_check_failed', 'errors.jira_token_check_failed_3');
    return { id: id.slice(0, 128), name: clip(me.displayName || me.name, 100), email: clip(me.emailAddress, 200) };
  }
  /** 사람이 넣은 사이트 주소: 모양(jiraBase) + 내부 주소가 아닌지(DNS 를 풀어 봄) */
  async function baseOf(site, flavor) {
    let base;
    try { base = jiraBase(site, flavor === 'cloud' || flavor === 'dc' ? flavor : '', { allowLocal }); } catch (e) { throw new x.HttpError(400, 'bad_jira_url', e.key || e.message, undefined, e.params); }
    try { await netFetch.check(base.site); } catch (e) { throw new x.HttpError(400, e?.blocked ? 'svc_url_blocked' : 'bad_jira_url', e?.blocked ? e.key || e.message : 'errors.bad_jira_url', undefined, e?.blocked ? e.params : undefined); }
    return base;
  }
  async function saveConn(user, b) {
    const base = await baseOf(b.site, b.flavor);
    const token = String(b.token ?? '').trim();
    if (!/^[A-Za-z0-9_\-.=+/:]{16,400}$/.test(token)) throw new x.HttpError(400, 'bad_token', 'errors.bad_token_3');
    const email = String(b.email ?? '').trim();
    if (base.cloud && !/^[^@\s]{1,100}@[^@\s]{1,150}$/.test(email)) throw new x.HttpError(400, 'bad_email', 'errors.bad_email_3');
    const prefix = b.prefix === undefined || b.prefix === '' ? undefined : String(b.prefix).trim();
    if (prefix !== undefined && !isJiraPrefix(prefix)) throw new x.HttpError(400, 'bad_prefix', 'errors.bad_prefix');
    const cur = b.id != null ? x.connect.connection(Number(b.id)) : null;
    if (b.id != null && (!cur || cur.provider !== 'jira' || cur.owner_id !== user.id)) throw new x.HttpError(404, 'no_connection', 'errors.no_connection_2');
    const prev = cur ? secretOf(cur) : null;
    if (cur && prev && jiraKey(prev) && jiraKey(prev) !== base.key) throw new x.HttpError(400, 'jira_host_changed', 'errors.jira_host_changed');
    const me = await checkToken(base, { email, token });
    const id = x.connect.saveConnection({
      id: cur?.id ?? null, scope: 'user', ownerId: user.id, provider: 'jira', baseUrl: base.site, extAccount: me.name, label: base.host, state: 'ok', expiresAt: null,
      secret: {
        site: base.site, host: base.host, key: base.key, cloud: base.cloud, email: base.cloud ? email : '', token, user: me, prefix: prefix ?? prev?.prefix ?? JIRA_PREFIX,
        hookSecret: prev?.hookSecret || crypto.randomBytes(24).toString('base64url'), ...(prev?.prevHookSecret ? { prevHookSecret: prev.prevHookSecret, prevUntil: prev.prevUntil } : {}),
        ...shownOf(prev),
      },
    });
    if (cur && cur.state !== 'ok') x.connect.setConnectionState(id, 'ok');
    try { x.connect.linkIdentity({ provider: 'jira', extId: `${base.key}/${me.id}`, userId: user.id, how: 'oauth', label: `${me.name} (${base.key})` }); } catch {}
    return id;
  }

  // ---------- 웹훅(사이트에 하나)

  const hookUrl = (connId) => `${String(x.publicUrl || '').replace(/\/+$/, '')}/hooks/jira/${connId}`;
  const inUse = (connId) => [...new Set(q.scopesInUse.all(connId).flatMap((r) => json(r.scopes, [])))].filter(isJiraKey).sort();
  const jql = (connId) => { const keys = inUse(connId); return keys.length ? `project in (${keys.join(', ')})` : ''; };
  const hookBody = (conn, s) => ({
    name: `Oh! About 서비스 봇 · ${clip(x.connect.serverInfo().publicUrl.replace(/^https?:\/\//, ''), 60)} · ${conn.id}`, url: hookUrl(conn.id), events: JIRA_HOOK_EVENTS, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    filters: { 'issue-related-events-section': jql(conn.id) }, excludeBody: false, secret: s.hookSecret,
  });
  /** 사이트에 웹훅을 만들거나(거르기 JQL 을) 고쳐요. 관리자가 아니면 manual */
  async function ensureHook(conn, locale) {
    const s = secretOf(conn);
    const t = x.clock();
    const cur = q.hook.get(conn.id);
    // 손으로 만들 차례이거나, 손으로 만든 웹훅이 이미 받고 있으면(번호 없이 ok) 그대로 둬요(겹쳐 만들지 않게)
    if (cur?.state === 'manual' || (cur?.state === 'ok' && !cur.hook_id)) return hookOut(cur, locale);
    try {
      if (cur?.hook_id) {
        await asConn(conn, 'PUT', `/webhook/${encodeURIComponent(cur.hook_id)}`, hookBody(conn, s), s, '/rest/webhooks/1.0');
        q.putHook.run(conn.id, cur.hook_id, 'ok', '', t, t);
      } else {
        const r = await asConn(conn, 'POST', '/webhook', hookBody(conn, s), s, '/rest/webhooks/1.0');
        const hid = String(r?.self || '').split('/').pop() || String(r?.id || '');
        q.putHook.run(conn.id, clip(hid, 60), 'ok', '', t, t);
      }
    } catch (e) {
      const manual = [401, 403, 404].includes(e?.status);
      q.putHook.run(conn.id, '', manual ? 'manual' : 'failed', noteValue(manual ? 'server.note.jira_hook_manual' : e?.status ? 'server.note.hook_failed' : 'server.note.hook_failed_conn', manual || !e?.status ? undefined : { status: e.status }), t, t);
    }
    return hookOut(q.hook.get(conn.id), locale);
  }
  const hookOut = (h, locale) => (h ? { state: h.state, error: noteText(h.error, locale), lastEventAt: iso(h.last_event_at), createdAt: iso(h.created_at) } : null);
  /**
   * 손으로 만들 때 안내(주인에게만): 주소·비밀값·Jira 관리자에게 보낼 글·자동화 헤더.
   * 비밀값은 처음 보여 줄 때부터 10분만 보여요(그 뒤로는 secretHidden, 다시 보려면 POST …/secret 로 새로 만듦. 보안 검토 14번).
   */
  function manualOf(conn, locale) {
    const t = tOf(locale);
    const s = secretOf(conn);
    const show = revealHookSecret(x, conn, s);
    const secret = show ? s.hookSecret : '';
    const keys = inUse(conn.id);
    const url = hookUrl(conn.id);
    const adminText = [
      t('server.jiraHook.head'),
      `· URL: ${url}`, secret ? t('server.jiraHook.secret', { secret }) : t('server.jiraHook.secretHidden'), t('server.jiraHook.events'),
      keys.length ? `· JQL: project in (${keys.join(', ')})` : '', t('server.jiraHook.note'),
    ].filter(Boolean).join('\n');
    return { url, secret, secretHidden: !show, connectionId: conn.id, header: 'X-Ohabout-Secret', events: JIRA_HOOK_EVENTS, jql: keys.length ? `project in (${keys.join(', ')})` : '', adminText };
  }

  // ---------- 공급자 모양

  const how = (bot, conn, t) => {
    const s = conn ? secretOf(conn) : null;
    return [t('server.how.prefixed', { prefix: prefixOf(s), handle: bot.handle }), t('server.how.mention', { handle: bot.handle }), t('server.how.label', { handle: bot.handle })];
  };
  function status(bot, k, conn) {
    if (!conn) return '';
    return q.hook.get(conn.id)?.state === 'failed' ? 'relogin' : '';
  }
  function checkScopes({ scopes }) {
    const bad = scopes.find((p) => !isJiraKey(p));
    if (bad) throw new x.HttpError(400, 'bad_project', 'errors.bad_project_3', undefined, { clip: clip(bad, 40) });
  }
  async function verifyScopes({ scopes, connection }) {
    checkScopes({ scopes });
    for (const key of scopes.slice(0, 50)) {
      try { await asConn(connection, 'GET', `/project/${encodeURIComponent(key)}`); } catch (e) {
        throw new x.HttpError(400, 'jira_project_unreachable', e?.status === 404 || e?.status === 403 ? 'errors.jira_project_unreachable' : 'errors.jira_project_unreachable_2', undefined, { clip: clip(key, 40) });
      }
    }
    return true;
  }
  async function afterScopes({ connection, prevConnectionId, locale }) {
    const hook = connection?.provider === 'jira' ? await ensureHook(connection, locale) : null;
    const old = prevConnectionId && prevConnectionId !== connection?.id ? connOf(prevConnectionId) : null;
    if (old && q.hook.get(old.id)?.hook_id) await ensureHook(old).catch(() => {});
    return { hook, ...(hook?.state === 'manual' ? { manual: manualOf(connection, locale) } : {}) };
  }
  const outKey = (ref) => `conn:${ref?.connectionId || ''}`;

  async function reply({ connection, ref, body, botName, runId }) {
    const conn = connOf(connection?.id);
    const t = ref?.target || {};
    if (!conn || !t.key) throw keyedError('errors.jira_no_issue', undefined, { status: 409 });
    const s = secretOf(conn);
    const waitPost = wait.waitPostOf(runId);
    let postId;
    if (waitPost) {
      await asConn(conn, 'PUT', `/issue/${encodeURIComponent(t.key)}/comment/${waitPost.replace(/^c/, '')}`, { body: commentBody(s, botName, body) }, s);
      postId = waitPost;
    } else {
      const r = await asConn(conn, 'POST', `/issue/${encodeURIComponent(t.key)}/comment`, { body: commentBody(s, botName, body) }, s);
      postId = `c${r?.id}`;
    }
    wait.ended(runId);
    return { postId, url: `${s.site}/browse/${t.key}?focusedCommentId=${postId.slice(1)}` };
  }
  async function guide({ connection, ref, text }) {
    const conn = connOf(connection?.id);
    const t = ref?.target || {};
    if (!conn || !t.key) return null;
    const s = secretOf(conn);
    const r = await asConn(conn, 'POST', `/issue/${encodeURIComponent(t.key)}/comment`, { body: s.cloud ? toAdf(text) : toWiki(text) }, s);
    return { postId: `c${r?.id}` };
  }
  async function onDisconnect({ connection, secrets }) {
    const id = connection?.id;
    if (!id) return;
    const h = q.hook.get(id);
    q.dropHook.run(id); deliveries.dropConn(id); wait.dropConn(id);
    const s = secrets?.connection;
    if (h?.hook_id && s?.token) await apiFetch(netFetch, `${s.site}/rest/webhooks/1.0/webhook/${encodeURIComponent(h.hook_id)}`, { method: 'DELETE', headers: { Authorization: authOf(s) }, label: 'Jira', clock: x.clock }).catch(() => {});
  }
  async function onBotDeleted({ botId, connector }) {
    wait.dropBot(botId);
    const conn = connOf(connector?.connectionId);
    if (!conn) return;
    const h = q.hook.get(conn.id);
    if (!h?.hook_id) return;
    if (!inUse(conn.id).length) {
      // 아무 봇도 이 사이트를 안 쓰면 웹훅도 지워요(결정 31)
      q.dropHook.run(conn.id);
      const s = secretOf(conn);
      await apiFetch(netFetch, `${s.site}/rest/webhooks/1.0/webhook/${encodeURIComponent(h.hook_id)}`, { method: 'DELETE', headers: { Authorization: authOf(s) }, label: 'Jira', clock: x.clock }).catch(() => {});
    } else await ensureHook(conn).catch(() => {});
  }

  // ---------- 받기

  async function hook(req, res, [connIdText]) {
    const conn = connOf(Number(connIdText));
    // 없는 연결은 본문을 읽지 않고 서명이 틀린 것과 같은 401(보안 검토 7번)
    if (!conn) { res.setHeader('Connection', 'close'); return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (Number(req.headers['content-length']) > JIRA_BODY_MAX) { res.setHeader('Connection', 'close'); return refuse(res, 413, 'too_large', '본문이 너무 커요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (inflight >= INFLIGHT_MAX) return refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    inflight += 1;
    let body;
    try { body = await readBody(req, JIRA_BODY_MAX); } finally { inflight -= 1; }
    if (body === null) { res.setHeader('Connection', 'close'); return refuse(res, 413, 'too_large', '본문이 너무 커요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    try {
      const s = secretOf(conn);
      const t = x.clock();
      const secrets = [s?.hookSecret, s?.prevHookSecret && s.prevUntil > t ? s.prevHookSecret : ''].filter(Boolean);
      let ok = false;
      // Jira 웹훅은 X-Hub-Signature(HMAC-SHA256), Jira 자동화 "웹 요청 보내기"는 서명을 못 해서 헤더 X-Ohabout-Secret 로 받아요
      for (const secret of secrets) {
        if (await verify({ source: 'jira', secret }, req.headers, body, t) || await verify({ source: 'generic-secret', secret }, req.headers, body, t)) { ok = true; break; }
      }
      if (!ok) return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      const delivery = clip(req.headers['x-atlassian-webhook-identifier'] || req.headers['x-request-id'], 100) || crypto.randomUUID();
      const hash = crypto.createHash('sha256').update(body).digest('base64url');
      if (deliveries.seen(conn.id, delivery, hash, t - JIRA_SEEN_MS)) return send(res, 200, { duplicate: true });
      let value;
      try { value = JSON.parse(body.toString('utf8')); } catch {
        deliveries.add(delivery, conn.id, hash, '', 400, 'bad_json', t);
        return refuse(res, 400, 'bad_json', 'JSON 형식이 아니에요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      }
      // 본문의 timestamp(Jira 가 보낸 시각, 서명 안)가 중복 거르기 기간보다 오래되면 다시 보낸 옛 전달이라 받지 않아요.
      if (typeof value?.timestamp === 'number' && t - value.timestamp > JIRA_SEEN_MS) {
        deliveries.add(delivery, conn.id, hash, clip(value?.webhookEvent, 60), 200, 'stale', t);
        return send(res, 200, { ignored: true, reason: 'stale' });
      }
      deliveries.add(delivery, conn.id, hash, clip(value?.webhookEvent, 60), 202, '', t);
      send(res, 202, { accepted: true });
      track(Promise.resolve().then(() => handle(conn, s, value)).then((r) => deliveries.result(conn.id, delivery, r || 'ok'), () => deliveries.result(conn.id, delivery, 'error')));
    } finally {
      body.fill(0);
    }
  }

  async function handle(conn, s, b) {
    q.hookEvent.run(x.clock(), conn.id);
    const evs = jiraClassify(b, { host: jiraKey(s), site: s.site });
    if (!evs.length) return `${clip(b?.webhookEvent, 40) || 'unknown'}:skip`;
    const ev0 = evs[0];
    // 고리 막기 1: 주인 토큰으로 쓴 우리 글(머리말)은 트리거가 아니에요(글 번호는 receive 가 svc_bot_ext_posts 로도 걸러요)
    const mine = !!ev0.sender && ev0.sender.id === `${jiraKey(s)}/${s.user?.id}`;
    if (mine && ev0.event === 'comment' && HEADER_RE.test(ev0.text || '')) return 'own';
    // 메일로 잇기(결정 22): 웹훅 본문의 메일은 쓰지 않아요(받기 비밀값만 있으면 누구나 꾸며 보낼 수 있어요). Cloud 만 서버가 Jira API 로 다시 읽어 확인해요.
    if (ev0.sender?.id && !ev0.sender.bot && !mine) await linkFromJira(conn, s, ev0.sender);
    const results = [];
    const called = new Set();
    for (const c of jiraCalls(b, prefixOf(s))) {
      const r = await onCall(conn, s, ev0, c);
      if (r.bot) called.add(r.bot);
      results.push(`call:${r.result}`);
    }
    for (const r of onEvent(conn, evs, called)) results.push(`event:${r}`);
    return results.join(',') || `${ev0.event}:none`;
  }

  /**
   * 메일로 잇기(결정 22, 보안 검토 1): 웹훅에 실린 메일이 아니라, 서버가 이 연결의 토큰으로 Jira API(GET /rest/api/3/user?accountId=)에서 다시 읽은 메일로만 이어요.
   * Jira Cloud(*.atlassian.net)만: Atlassian 계정 메일은 Atlassian 이 확인한 메일이에요. Data Center 는 사용자가 프로필 메일을 바꿀 수 있어 메일로 잇지 않아요.
   * 현재 연결 토큰에 Jira 관리자 권한이 있는지 먼저 확인해요. 이미 이어진 계정은 건너뛰고, 연결마다 같은 계정은 1시간에 한 번만 확인해요.
   */
  async function linkFromJira(conn, s, sender) {
    if (!s?.cloud || !(CLOUD_HOST_RE.test(hostOf(s.site)) || allowLocal)) return;
    const prefix = `${jiraKey(s)}/`;
    if (!String(sender.id).startsWith(prefix) || x.connect.identityOf('jira', sender.id)) return;
    const accountId = String(sender.id).slice(prefix.length);
    const attempt = `${conn.id}:${sender.id}`;
    const t = x.clock();
    if (t - (emailTried.get(attempt) ?? -Infinity) < JIRA_EMAIL_RETRY_MS) return;
    emailTried.set(attempt, t);
    if (emailTried.size > 5000) for (const [k, at] of emailTried) if (t - at >= JIRA_EMAIL_RETRY_MS) emailTried.delete(k);
    let u;
    try {
      const perms = await asConn(conn, 'GET', '/mypermissions?permissions=ADMINISTER', undefined, s);
      if (perms?.permissions?.ADMINISTER?.havePermission !== true) return;
      u = await asConn(conn, 'GET', `/user?accountId=${encodeURIComponent(accountId)}`, undefined, s);
    } catch { return; }
    if (String(u?.accountId || '') !== accountId || u.accountType === 'app' || typeof u.emailAddress !== 'string') return;
    try { x.connect.linkByEmail({ provider: 'jira', extId: sender.id, email: u.emailAddress, extVerified: true, label: `${clip(u.displayName || sender.name, 100)} (${s.host})` }); } catch {}
  }

  function refOf(ev, conn) {
    return {
      thread: ev.thread, label: ev.label, url: ev.url || '', ...(ev.postId ? { postId: ev.postId } : {}),
      target: { key: ev.key, project: ev.project, ...(ev.commentId ? { commentId: ev.commentId } : {}), connection: conn.id },
    };
  }
  const extUserOf = (u) => (u ? { id: u.id, ...(u.login ? { login: u.login } : {}), ...(u.name ? { name: u.name } : {}), ...(u.email ? { email: u.email } : {}), ...(u.bot ? { bot: true } : {}) } : {});

  async function contextOf(conn, ev) {
    if (!contextComments) return [];
    try {
      const r = await asConn(conn, 'GET', `/issue/${encodeURIComponent(ev.key)}/comment?orderBy=-created&maxResults=${contextComments + 2}`);
      const list = Array.isArray(r?.comments) ? r.comments : [];
      return list.filter((c) => `c${c.id}` !== ev.postId).slice(0, contextComments).reverse()
        .map((c) => ({ author: clip(c.author?.displayName, 60) || '?', text: adfText(c.body).slice(0, 4000) }));
    } catch { return []; }
  }

  async function onCall(conn, s, ev, c) {
    const bot = q.botsByHandle.get(c.handle, conn.id);
    if (!bot) return { result: 'no_bot' };
    const k = x.connect.connectorOf(bot.id, 'jira');
    if (!json(k?.scopes, []).includes(ev.project)) {
      x.svc.audit(bot, 'ext_event', { source: 'jira', extId: clip(ev.thread, 100), detail: 'ignored:project' });
      return { result: 'project', bot: bot.id };
    }
    const context = [
      { author: '?', text: `이슈 ${ev.key}${ev.issueType ? ` [${ev.issueType}]` : ''} 제목: ${ev.title}${ev.status ? `\n상태: ${ev.status}` : ''}` }, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      ...(ev.event === 'comment' ? await contextOf(conn, ev) : []),
    ];
    const extUser = extUserOf(ev.sender);
    const ref = refOf(ev, conn);
    const text = c.how === 'label' ? `라벨 ohabout:${c.handle} 을 붙여 불렀어요.` : c.ask || ev.text || ''; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    const r = x.connect.receive({
      provider: 'jira', connection: conn, bot, kind: 'call', extUser, ref, depth: ev.sender?.bot ? 1 : 0, fromBot: !!ev.sender?.bot,
      payload: { source: 'jira', kind: 'call', event: c.how === 'label' ? 'label.bot' : 'mention', text, context, extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url } },
    });
    if (r.result === 'queued') wait.add(r.runId, bot.id, conn.id, { ...ref.target, botName: bot.name });
    else if (r.result === 'asked' && r.guidance) {
      track(x.connect.guide('jira', { connection: conn, bot, ref, extUser, text: `${jiraHeader(bot.name)}\n\n${r.guidance}` }).catch(() => {}));
    }
    return { result: r.result, bot: bot.id };
  }

  function onEvent(conn, evs, called) {
    const out = [];
    for (const t of x.connect.eventTriggers('jira', conn.id)) {
      if (called.has(t.bot_id)) continue;
      const bot = x.svc.s$.bot.get(t.bot_id);
      const k = bot && x.connect.connectorOf(bot.id, 'jira');
      const scopes = json(k?.scopes, []);
      const rule = json(t.events, {});
      const ids = bot ? ownerIds(bot.owner_id) : [];
      let hit = null;
      let last = 'event';
      for (const ev of evs) {
        if (!bot || !scopes.includes(ev.project)) { last = 'project'; continue; }
        const skip = jiraRuleSkip(rule, ev, { own: !!ev.sender && ids.includes(ev.sender.id) });
        if (!skip) { hit = ev; break; }
        last = skip;
      }
      if (!hit) {
        if (bot && last === 'own_action') x.svc.audit(bot, 'ext_event', { source: 'jira', extId: clip(evs[0]?.thread, 100), detail: `filtered:${last}:${evs[0]?.event}` });
        out.push(last);
        continue;
      }
      const { text, rawText, rawL10n } = jiraEventText(hit);
      const extUser = extUserOf(hit.sender);
      const ref = refOf(hit, conn);
      const r = x.connect.receive({
        provider: 'jira', connection: conn, bot, triggerId: t.id, kind: 'event', extUser, ref, fromBot: !!hit.sender?.bot && hit.event === 'comment',
        payload: { source: 'jira', kind: 'event', event: hit.event, text, context: [], extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url }, rawText, rawL10n },
      });
      out.push(r.result);
    }
    return out;
  }

  function sweep(t) {
    if (!q) return;
    deliveries.purge(t - 7 * 24 * 3600e3);
    wait.sweep(t);
  }

  // ---------- 경로

  function connRowOut(c, locale) {
    const s = secretOf(c);
    const last = deliveries.last(c.id);
    return {
      id: c.id, host: c.label, site: c.base_url, account: c.ext_account, state: c.state, status: x.connect.connStatus(c, null, x.clock()), flavor: s?.cloud ? 'cloud' : 'dc',
      email: s?.email || '', prefix: prefixOf(s), hook: hookOut(q.hook.get(c.id), locale), projects: inUse(c.id), lastDeliveryAt: iso(last?.at ?? null), lastDeliveryStatus: last?.status ?? null, lastError: noteText(c.last_error, locale),
    };
  }
  const mineConn = (user, id) => {
    const c = connOf(Number(id));
    if (!c || c.owner_id !== user.id) throw new x.HttpError(404, 'no_connection', 'errors.no_connection_2');
    return c;
  };

  function routes(R) {
    return [
      R('GET', '/api/svc-connect/jira', (req) => {
        const user = x.person(req);
        return { usable: x.connect.serverInfo().usable, connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)), linked: q.jiraIds.all(user.id).map((i) => ({ extId: i.ext_id, label: i.label })) };
      }),
      R('POST', '/api/svc-connect/jira', async (req, b) => {
        const user = x.writer(req);
        const info = x.connect.serverInfo();
        if (!info.usable) throw new x.HttpError(409, 'public_url_unusable', 'errors.public_url_unusable', undefined, { problemCode: info.problemCode, status: info.problemStatus });
        const id = await saveConn(user, b);
        if (b.id != null && q.hook.get(id)?.hook_id) await ensureHook(connOf(id));
        return { connection: connRowOut(connOf(id), req.locale) };
      }),
      R('POST', '/api/svc-connect/jira/link', async (req, b) => {
        const user = x.writer(req);
        const base = await baseOf(b.site, b.flavor);
        let token = String(b.token ?? '').trim();
        if (!/^[A-Za-z0-9_\-.=+/:]{16,400}$/.test(token)) throw new x.HttpError(400, 'bad_token', 'errors.bad_token_3');
        const email = String(b.email ?? '').trim();
        if (base.cloud && !/^[^@\s]{1,100}@[^@\s]{1,150}$/.test(email)) throw new x.HttpError(400, 'bad_email', 'errors.bad_email_3');
        try {
          const me = await checkToken(base, { email, token });
          return { identity: x.connect.linkIdentity({ provider: 'jira', extId: `${base.key}/${me.id}`, userId: user.id, how: 'oauth', label: `${me.name} (${base.key})` }) };
        } finally { token = null; } // 확인에만 쓰고 버려요(서버에 남기지 않음)
      }),
      R('PATCH', '/api/svc-connect/jira/(\\d+)', (req, b, [id]) => {
        const user = x.writer(req);
        const conn = mineConn(user, id);
        const prefix = String(b.prefix ?? '').trim();
        if (!isJiraPrefix(prefix)) throw new x.HttpError(400, 'bad_prefix', 'errors.bad_prefix');
        const s = secretOf(conn);
        x.connect.saveConnection({ id: conn.id, scope: 'user', ownerId: user.id, provider: 'jira', baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: conn.state, expiresAt: conn.expires_at, secret: { ...s, prefix } });
        return { connection: connRowOut(connOf(conn.id), req.locale) };
      }),
      R('GET', '/api/svc-connect/jira/(\\d+)/projects', async (req, b, [id]) => {
        const user = x.person(req);
        const conn = mineConn(user, id);
        const s = secretOf(conn);
        let list;
        try {
          const r = await asConn(conn, 'GET', s.cloud ? '/project/search?maxResults=100&orderBy=key' : '/project', undefined, s);
          list = Array.isArray(r) ? r : Array.isArray(r?.values) ? r.values : [];
        } catch (e) { throw new x.HttpError(502, 'jira_projects_failed', e?.status === 401 ? 'errors.jira_projects_failed' : 'errors.jira_projects_failed_2'); }
        return { projects: list.filter((p) => isJiraKey(p?.key)).slice(0, 200).map((p) => ({ key: p.key, name: clip(p.name, 100) })) };
      }),
      R('POST', '/api/svc-connect/jira/(\\d+)/hook', async (req, b, [id]) => {
        const user = x.writer(req);
        const conn = mineConn(user, id);
        const t = x.clock();
        const cur = q.hook.get(conn.id);
        if (cur?.state === 'manual') q.putHook.run(conn.id, '', 'failed', '', t, t); // 다시 만들어 봐요
        const hook = await ensureHook(conn, req.locale);
        x.sendTo(user.id, { type: 'svc.connections' });
        return { hook, ...(hook?.state === 'manual' ? { manual: manualOf(conn, req.locale) } : {}) };
      }),
      R('POST', '/api/svc-connect/jira/(\\d+)/secret', async (req, b, [id]) => {
        const user = x.writer(req);
        const conn = mineConn(user, id);
        const s = secretOf(conn);
        const next = crypto.randomBytes(24).toString('base64url');
        x.connect.saveConnection({ id: conn.id, scope: 'user', ownerId: user.id, provider: 'jira', baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: conn.state, expiresAt: conn.expires_at,
          secret: { ...s, hookSecret: next, prevHookSecret: s.hookSecret, prevUntil: x.clock() + JIRA_PREV_SECRET_MS, hookSecretShown: true, hookSecretUntil: x.clock() + HOOK_SECRET_SHOW_MS } });
        const h = q.hook.get(conn.id);
        let updated = false;
        if (h?.hook_id) { try { await ensureHook(connOf(conn.id)); updated = q.hook.get(conn.id)?.state === 'ok'; } catch {} }
        return { rotated: true, updated, ...(updated ? {} : { manual: manualOf(connOf(conn.id), req.locale) }) };
      }),
      R('GET', '/api/svc-connect/jira/(\\d+)/deliveries', (req, b, [id]) => {
        const user = x.person(req);
        const conn = mineConn(user, id);
        return { deliveries: deliveries.list(conn.id, 20) };
      }),
      R('GET', '/api/svc-bots/(\\d+)/jira', (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const k = x.connect.connectorOf(bot.id, 'jira');
        const conn = k ? connOf(k.connection_id) : null;
        const hook = conn ? hookOut(q.hook.get(conn.id), req.locale) : null;
        return {
          connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)), connectionId: conn?.id ?? null, hook, linked: q.jiraIds.all(user.id).length > 0, account: q.jiraIds.get(user.id)?.label || '',
          ...(conn && hook?.state !== 'ok' ? { manual: manualOf(conn, req.locale) } : {}), deliveries: conn ? deliveries.list(conn.id, 10) : [],
        };
      }),
    ];
  }

  return {
    // identity oauth: Jira 가 토큰으로 확인한 계정만 이어요(손으로 번호를 적어 잇지 않음, 보안 검토 13번)
    id: 'jira', label: 'Jira', scope: 'user', identity: 'oauth', triggers: true, outGapMs,
    how, cleanEvents: cleanJiraRule, reply, guide, outKey, status, checkScopes, verifyScopes, afterScopes, onDisconnect, onBotDeleted, attach, routes, sweep,
    paths: { 'POST /hooks/jira/(\\d{1,12})': hook },
    idle: async () => { while (pending.size) await Promise.all([...pending]); await wait.idle(); },
    close: () => {},
  };
}
