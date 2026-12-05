// 시험용 가짜 Jira(Cloud: /rest/api/3 + Basic 메일:토큰, Data Center: /rest/api/2 + Bearer PAT): 사용자(myself)·프로젝트·관리자 웹훅(/rest/webhooks/1.0)·
// 이슈 댓글(ADF·위키 글 그대로 보관)과 X-Hub-Signature 로 서명한 웹훅 보내기(deliver). 서버 시험과 개발 환경 실제 확인(env/stage10)에 함께 써요.
import crypto from 'node:crypto';
import http from 'node:http';

export function createFakeJira({ publicBase = '', realBase = '' } = {}) {
  const st = {
    // 인증 → { user, admin }. Cloud 는 'Basic base64(메일:토큰)', DC 는 'Bearer 토큰'
    auths: new Map(),
    users: new Map([['acc-kim', { accountId: 'acc-kim', displayName: '김주인', emailAddress: 'me@example.com' }], ['acc-octo', { accountId: 'acc-octo', displayName: '옥토' }],
      ['acc-lee', { accountId: 'acc-lee', displayName: '이동료' }], ['kim', { key: 'kim', name: 'kim', displayName: '김주인(DC)' }]]),
    projects: new Map([['SHOP', { key: 'SHOP', name: '비올라' }], ['PPP', { key: 'PPP', name: '피피피' }]]),
    hooks: [], // { id, url, events, filters, secret }
    comments: [], // { id, key, body, author, api }
    calls: [],
    failNext: [],
  };
  let seq = 10000;
  const nextId = () => ++seq;
  const rewrite = (url) => { const to = st.realBase || realBase; return publicBase && to ? String(url).replace(publicBase, to) : String(url); };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const path = u.pathname;
    st.calls.push({ method: req.method, path: `${path}${u.search}` });
    const fail = st.failNext.findIndex((f) => f.match.test(`${req.method} ${path}`));
    if (fail >= 0) { const f = st.failNext.splice(fail, 1)[0]; res.writeHead(f.status, { 'Content-Type': 'application/json', ...(f.headers || {}) }); return res.end('{"errorMessages":["fake failure"]}'); }
    const who = st.auths.get(String(req.headers.authorization || ''));
    if (!who) return send(401, { errorMessages: ['Unauthorized'] });
    const me = st.users.get(who.user);
    let m;
    if (req.method === 'GET' && /^\/rest\/api\/[23]\/myself$/.test(path)) return send(200, me);
    if (req.method === 'GET' && path === '/rest/api/3/mypermissions' && u.searchParams.get('permissions') === 'ADMINISTER') {
      return send(200, { permissions: { ADMINISTER: { havePermission: who.admin } } });
    }
    if (req.method === 'GET' && /^\/rest\/api\/[23]\/user$/.test(path)) { const one = st.users.get(u.searchParams.get('accountId') || ''); return one ? send(200, one) : send(404, { errorMessages: ['No user'] }); }
    if (req.method === 'GET' && /^\/rest\/api\/3\/project\/search$/.test(path)) return send(200, { values: [...st.projects.values()] });
    if (req.method === 'GET' && /^\/rest\/api\/2\/project$/.test(path)) return send(200, [...st.projects.values()]);
    if (req.method === 'GET' && (m = /^\/rest\/api\/[23]\/project\/([^/]+)$/.exec(path))) return st.projects.has(m[1]) ? send(200, st.projects.get(m[1])) : send(404, { errorMessages: ['No project'] });
    if ((m = /^\/rest\/webhooks\/1\.0\/webhook(?:\/(\d+))?$/.exec(path))) {
      if (!who.admin) return send(403, { errorMessages: ['Only admins'] });
      if (req.method === 'POST') { const h = { id: nextId(), ...body }; st.hooks.push(h); return send(201, { self: `${st.base}/rest/webhooks/1.0/webhook/${h.id}`, name: h.name }); }
      const i = st.hooks.findIndex((h) => h.id === Number(m[1]));
      if (i < 0) return send(404, {});
      if (req.method === 'PUT') { Object.assign(st.hooks[i], body); return send(200, { self: `${st.base}/rest/webhooks/1.0/webhook/${st.hooks[i].id}` }); }
      if (req.method === 'DELETE') { st.hooks.splice(i, 1); return send(204); }
    }
    if ((m = /^\/rest\/api\/([23])\/issue\/([A-Z][A-Z0-9_]*-\d+)\/comment(?:\/(\d+))?$/.exec(path))) {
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
    st, deliver,
    cloudAuth: (email, token, user, admin = true) => st.auths.set(`Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, { user, admin }),
    dcAuth: (token, user, admin = false) => st.auths.set(`Bearer ${token}`, { user, admin }),
    listen: (port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => { st.base = `http://127.0.0.1:${server.address().port}`; r(st.base); })),
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---------- 웹훅 본문(Jira Cloud 모양을 줄인 것)

const issue = ({ key = 'SHOP-12', summary = '배포가 느려요', status = '할 일', type = '버그', labels = [], description = '설명', site = 'https://acme.atlassian.net' } = {}) => ({
  id: '10012', key, self: `${site}/rest/api/2/issue/10012`, fields: { summary, description, status: { name: status, statusCategory: { key: status === '완료' ? 'done' : 'new' } }, issuetype: { name: type }, labels, project: { key: key.split('-')[0] }, reporter: { accountId: 'acc-lee', displayName: '이동료' } },
});
const jUser = (accountId, displayName) => ({ accountId, displayName });
export const jiraPayload = {
  issue, user: jUser,
  created: ({ by = jUser('acc-lee', '이동료'), ...o } = {}) => ({ webhookEvent: 'jira:issue_created', timestamp: Date.now(), user: by, issue: issue(o) }),
  updated: ({ by = jUser('acc-lee', '이동료'), items = [], ...o } = {}) => ({ webhookEvent: 'jira:issue_updated', timestamp: Date.now(), user: by, issue: issue(o), changelog: { items } }),
  comment: ({ by = jUser('acc-kim', '김주인'), body = '', id = '20001', ...o } = {}) => ({ webhookEvent: 'comment_created', timestamp: Date.now(), issue: issue(o), comment: { id, body, author: by } }),
};
