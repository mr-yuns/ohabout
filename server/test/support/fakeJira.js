// 시험용 가짜 Jira(Cloud: /rest/api/3 + Basic 메일:토큰, Data Center: /rest/api/2 + Bearer PAT): 사용자(myself)·프로젝트·관리자 웹훅(/rest/webhooks/1.0)·
// 이슈 댓글(ADF·위키 글 그대로 보관)과 X-Hub-Signature 로 서명한 웹훅 보내기(deliver). 서버 시험과 개발 환경 실제 확인(env/stage10)에 함께 써요.
import crypto from 'node:crypto';
import http from 'node:http';

const PROJECT_IDS = { SHOP: '10001', PPP: '10002' };

export function createFakeJira({ publicBase = '', realBase = '' } = {}) {
  const st = {
    // 인증 → { user, admin }. Cloud 는 'Basic base64(메일:토큰)', DC 는 'Bearer 토큰'
    auths: new Map(),
    users: new Map([['acc-kim', { accountId: 'acc-kim', displayName: '김주인', emailAddress: 'me@example.com' }], ['acc-octo', { accountId: 'acc-octo', displayName: '옥토' }],
      ['acc-lee', { accountId: 'acc-lee', displayName: '이동료' }], ['kim', { key: 'kim', name: 'kim', displayName: '김주인(DC)' }]]),
    projects: new Map([['SHOP', { id: PROJECT_IDS.SHOP, key: 'SHOP', name: '비올라' }], ['PPP', { id: PROJECT_IDS.PPP, key: 'PPP', name: '피피피' }]]),
    oldKeys: new Map(), // 바뀌기 전 키 → 지금 키(Jira 는 옛 키로 물어도 답해요)
    hooks: [], // { id, url, events, filters, secret }
    comments: [], // { id, key, body, author, api }
    calls: [],
    loseNext: [], // [RegExp]: 일은 하고 답은 보내지 않아요(끊김)
    failNext: [],
    holds: [], // [{ match: RegExp, until: Promise, after? }] 답을 늦춰 그 사이에 하는 일을 봐요
  };
  /** 키·번호·옛 키로 찾은 프로젝트 */
  const projectAt = (name) => st.projects.get(st.oldKeys.get(name) || name) || [...st.projects.values()].find((p) => p.id === name);
  /** 프로젝트 키를 바꿔요 */
  const renameProject = (from, to) => { const p = st.projects.get(from); st.projects.delete(from); st.projects.set(to, { ...p, key: to }); for (const [k, v] of st.oldKeys) if (v === from) st.oldKeys.set(k, to); st.oldKeys.set(from, to); };
  let seq = 10000;
  const nextId = () => ++seq;
  const rewrite = (url) => { const to = st.realBase || realBase; return publicBase && to ? String(url).replace(publicBase, to) : String(url); };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const late = []; // 이미 한 뒤 답만 늦춰요
    const send = async (status, data) => { for (const h of late) await h.until; res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const path = u.pathname;
    st.calls.push({ method: req.method, path: `${path}${u.search}` });
    const mute = st.loseNext.findIndex((f) => f.test(`${req.method} ${path}`));
    if (mute >= 0) { st.loseNext.splice(mute, 1); res.writeHead = () => res; res.end = () => { res.destroy(); return res; }; }
    const fail = st.failNext.findIndex((f) => f.match.test(`${req.method} ${path}`));
    if (fail >= 0) { const f = st.failNext.splice(fail, 1)[0]; res.writeHead(f.status, { 'Content-Type': 'application/json', ...(f.headers || {}) }); return res.end('{"errorMessages":["fake failure"]}'); }
    for (const h of [...st.holds]) if (h.match.test(`${req.method} ${path}`)) { if (h.after) late.push(h); else await h.until; }
    const who = st.auths.get(String(req.headers.authorization || ''));
    if (!who) return send(401, { errorMessages: ['Unauthorized'] });
    const me = st.users.get(who.user);
    let m;
    if (req.method === 'GET' && /^\/rest\/api\/[23]\/myself$/.test(path)) return send(200, me);
    if (req.method === 'GET' && path === '/rest/api/3/mypermissions' && u.searchParams.get('permissions') === 'ADMINISTER') {
      return send(200, { permissions: { ADMINISTER: { havePermission: who.admin } } });
    }
    if (req.method === 'GET' && /^\/rest\/api\/[23]\/user$/.test(path)) { const one = st.users.get(u.searchParams.get('accountId') || ''); return one ? send(200, one) : send(404, { errorMessages: ['No user'] }); }
    if (req.method === 'GET' && /^\/rest\/api\/3\/project\/search$/.test(path)) { const q = (u.searchParams.get('query') || '').toLowerCase(); const all = [...st.projects.values()].filter((p) => `${p.key} ${p.name}`.toLowerCase().includes(q)); return send(200, { values: all.slice(0, 100), total: all.length }); }
    if (req.method === 'GET' && /^\/rest\/api\/2\/project$/.test(path)) return send(200, [...st.projects.values()]);
    if (req.method === 'GET' && (m = /^\/rest\/api\/[23]\/project\/([^/]+)$/.exec(path))) { const one = projectAt(m[1]); return one ? send(200, one) : send(404, { errorMessages: ['No project'] }); }
    if ((m = /^\/rest\/webhooks\/1\.0\/webhook(?:\/(\d+))?$/.exec(path))) {
      if (!who.admin) return send(403, { errorMessages: ['Only admins'] });
      if (req.method === 'POST') { const h = { id: nextId(), ...body }; st.hooks.push(h); return send(201, { self: `${st.base}/rest/webhooks/1.0/webhook/${h.id}`, name: h.name }); }
      if (req.method === 'GET' && !m[1]) return send(200, st.hooks.map((h) => ({ name: h.name, url: h.url, enabled: true, self: `${st.base}/rest/webhooks/1.0/webhook/${h.id}` })));
      const i = st.hooks.findIndex((h) => h.id === Number(m[1]));
      if (i < 0) return send(404, {});
      if (req.method === 'PUT') { Object.assign(st.hooks[i], body); return send(200, { self: `${st.base}/rest/webhooks/1.0/webhook/${st.hooks[i].id}` }); }
      if (req.method === 'DELETE') { st.hooks.splice(i, 1); return send(204); }
    }
    if ((m = /^\/rest\/api\/([23])\/issue\/([A-Z][A-Z0-9_]*-\d+|\d{9,})\/comment(?:\/(\d+))?$/.exec(path))) {
      if (/^\d/.test(m[2])) { const p = [...st.projects.values()].find((one) => one.id === m[2].slice(0, 5)); if (!p) return send(404, { errorMessages: ['No issue'] }); m[2] = `${p.key}-${Number(m[2].slice(5))}`; }
      else { const [key, no] = m[2].split('-'); m[2] = `${st.oldKeys.get(key) || key}-${no}`; }
      if (req.method === 'GET') return send(200, { comments: st.comments.filter((c) => c.key === m[2]).slice().reverse().map((c) => ({ id: String(c.id), body: c.body, author: st.users.get(c.author) })) });
      if (req.method === 'POST') { const c = { id: nextId(), key: m[2], body: body.body, author: who.user, api: m[1] }; st.comments.push(c); return send(201, { id: String(c.id) }); }
      if (req.method === 'PUT') { const c = st.comments.find((x) => x.id === Number(m[3])); if (!c) return send(404, {}); c.body = body.body; c.edited = (c.edited || 0) + 1; return send(200, { id: String(c.id) }); }
    }
    return send(404, { errorMessages: [`fake jira: ${req.method} ${path}`] });
  });

  /** 웹훅 보내기: 등록된 웹훅(비밀값으로 X-Hub-Signature) 또는 opts.url + opts.secret(또는 opts.header 로 X-Ohabout-Secret) */
  async function deliver(payload, { url, secret, header = false, id } = {}) {
    const h = st.hooks[st.hooks.length - 1];
    const to = rewrite(url || h?.url || '');
    if (!to) throw new Error('보낼 웹훅이 없어요');
    const text = JSON.stringify(payload);
    const key = secret ?? h?.secret ?? '';
    const headers = { 'Content-Type': 'application/json', 'X-Atlassian-Webhook-Identifier': id || String(nextId()) };
    if (header) headers['X-Ohabout-Secret'] = key;
    else headers['X-Hub-Signature'] = `sha256=${crypto.createHmac('sha256', key).update(text).digest('hex')}`;
    const res = await fetch(to, { method: 'POST', headers, body: text });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  return {
    st, deliver, renameProject,
    cloudAuth: (email, token, user, admin = true) => st.auths.set(`Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, { user, admin }),
    dcAuth: (token, user, admin = false) => st.auths.set(`Bearer ${token}`, { user, admin }),
    listen: (port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => { st.base = `http://127.0.0.1:${server.address().port}`; r(st.base); })),
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---------- 웹훅 본문(Jira Cloud 모양을 줄인 것)

/** 이슈 번호 = 프로젝트 번호 + 이슈 차례(실제 Jira 처럼 키가 바뀌어도 그대로라, 가짜 서버가 번호로 그 프로젝트의 지금 키를 찾아요) */
const issueNo = (key, projectId) => { const [p, n] = key.split('-'); return `${projectId || PROJECT_IDS[p] || '19999'}${String(n).padStart(4, '0')}`; };
const issue = ({ key = 'SHOP-12', summary = '배포가 느려요', status = '할 일', type = '버그', labels = [], description = '설명', site = 'https://acme.atlassian.net', projectId = PROJECT_IDS[key.split('-')[0]] } = {}) => ({
  id: issueNo(key, projectId), key, self: `${site}/rest/api/2/issue/${issueNo(key, projectId)}`, fields: { summary, description, status: { name: status, statusCategory: { key: status === '완료' ? 'done' : 'new' } }, issuetype: { name: type }, labels, project: { ...(projectId ? { id: projectId } : {}), key: key.split('-')[0] }, reporter: { accountId: 'acc-lee', displayName: '이동료' } },
});
const jUser = (accountId, displayName) => ({ accountId, displayName });
export const jiraPayload = {
  issue, user: jUser,
  created: ({ by = jUser('acc-lee', '이동료'), ...o } = {}) => ({ webhookEvent: 'jira:issue_created', timestamp: Date.now(), user: by, issue: issue(o) }),
  updated: ({ by = jUser('acc-lee', '이동료'), items = [], ...o } = {}) => ({ webhookEvent: 'jira:issue_updated', timestamp: Date.now(), user: by, issue: issue(o), changelog: { items } }),
  comment: ({ by = jUser('acc-kim', '김주인'), body = '', id = '20001', ...o } = {}) => ({ webhookEvent: 'comment_created', timestamp: Date.now(), issue: issue(o), comment: { id, body, author: by } }),
};
