// 시험용 가짜 GitHub(웹 + /api/v3, GHES 모양): GitHub 앱 매니페스트·설치·사용자 인증·설치 토큰·댓글·반응·PR mergeable 과
// 서명한 웹훅 보내기(deliver). 진짜 GitHub 계정·앱 없이 서버 시험과 개발 환경 실제 확인에 함께 써요.
// 앱 JWT 는 공개 열쇠로 RS256 서명을 확인하고, 설치 토큰은 청한 저장소·권한을 기억해 다른 저장소 쓰기는 403 으로 막아요.
import crypto from 'node:crypto';
import http from 'node:http';

/** 저장소 이름 → 번호(실제 GitHub 처럼 모든 저장소에 번호가 있어요. 이름을 바꾸는 시험은 번호를 손으로 정해요) */
const numbers = new Map();
export const repoNo = (full) => { if (!numbers.has(full)) numbers.set(full, 70001 + numbers.size); return numbers.get(full); };

export function createFakeGithub({ now = () => Date.now(), publicBase = '', realBase = '', keys = null } = {}) {
  const { privateKey, publicKey } = keys || crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  const st = {
    app: null, // { id, slug, name, pem, webhookSecret, clientId, clientSecret, hookUrl, redirectUrl, callbackUrl, owner }
    users: new Map([[101, { id: 101, login: 'kim' }], [202, { id: 202, login: 'octocat' }], [303, { id: 303, login: 'lee' }]]),
    installs: new Map(), // id → { id, account:{login,type,id}, repos:[{id, full_name, private}], users:Set(userId), selection }
    tokens: new Map(), // token → { installation, repos:[name]|null, ids:[저장소 번호]|null, permissions, exp }
    userTokens: new Map(), // token → userId
    codes: new Map(), // oauth code → userId
    comments: [], // { id, repo, number, body, user, review?, edited }
    reactions: [], // { path, content }
    pulls: new Map(), // `${repo}#${n}` → { number, title, mergeable, html_url, state?, head?, base?, requested_reviewers?, updated_at? }
    checks: new Map(), // head sha → check_runs(그 커밋의 CI)
    reviews: new Map(), // `${repo}#${n}` → 낸 리뷰들
    holds: [], // [{ match: RegExp, until: Promise }] 답을 늦춰 뒤에서 하는 일을 봐요
    tokenRequests: [], // 받은 설치 토큰 청구(본문)
    calls: [], // { method, path, query }
    loseNext: [], // [RegExp]: 일은 하고 답은 보내지 않아요(끊김)
    failNext: [], // [{ match: RegExp, status, headers }] · drop: true 면 답 없이 연결을 끊어요 · query: true 면 물음표 뒤까지 봐요
    onlyMine: null, // (사용자 번호, 저장소) → 그 사람이 닿는 저장소인지(없으면 모두)
    deliveries: [],
    installAs: 101, // 설치 화면을 누를 GitHub 사용자
    perms: new Map(), // `${저장소}:${로그인}` → 저장소 권한(없으면 그 저장소가 든 설치를 볼 수 있는 사람은 write, 아니면 none)
    installRequest: false, // 다음 설치를 조직 소유자 승인 대기로(계정을 주면 그 조직에, true 면 other-org 에)
    requests: [], // 앱이 받은 설치 요청(/app/installation-requests)
    requestsLate: false, // 새 요청이 아직 목록에 없음
    nextInstall: { account: { login: 'owner', type: 'Organization', id: 9001 }, repos: [{ full_name: 'owner/api', private: true }, { full_name: 'owner/web', private: false }] },
  };
  let seq = 1000;
  const id = () => ++seq;
  const rewrite = (url) => { const to = st.realBase || realBase; return publicBase && to ? String(url).replace(publicBase, to) : String(url); };

  function verifyJwt(auth) {
    const t = String(auth || '').replace(/^Bearer /, '');
    const [h, p, sig] = t.split('.');
    if (!h || !p || !sig || !st.app) return false;
    if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, 'base64url'))) return false;
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    return String(claims.iss) === String(st.app.id) && claims.exp * 1000 > now() && claims.iat * 1000 <= now() + 1000;
  }
  const tokenOf = (auth) => st.tokens.get(String(auth || '').replace(/^Bearer /, ''));
  /** 그 토큰이 닿는 저장소들(이름이나 번호로 좁힌 것만) */
  const within = (tk, inst) => (inst?.repos || []).filter((r) => (!tk.repos || tk.repos.includes(r.full_name.split('/')[1])) && (!tk.ids || tk.ids.includes(r.id)));
  function canWrite(auth, repo, kind) {
    const tk = tokenOf(auth);
    if (!tk || tk.exp < now()) return false;
    const inst = st.installs.get(tk.installation);
    if (!within(tk, inst).some((r) => r.full_name === repo)) return false;
    return !kind || tk.permissions?.[kind] === 'write';
  }
  function canRead(auth, repo) {
    const tk = tokenOf(auth);
    if (!tk || tk.exp < now()) return false;
    const inst = st.installs.get(tk.installation);
    return within(tk, inst).some((r) => r.full_name === repo);
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const type = String(req.headers['content-type'] || '');
    const body = !raw ? {} : type.includes('json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    const send = (status, data, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const go = (to) => { res.writeHead(302, { Location: rewrite(to) }); res.end(); };
    const path = u.pathname;
    st.calls.push({ method: req.method, path, query: u.search });
    const mute = st.loseNext.findIndex((f) => f.test(`${req.method} ${path}`));
    if (mute >= 0) { st.loseNext.splice(mute, 1); res.writeHead = () => res; res.end = () => { res.destroy(); return res; }; }
    const fail = st.failNext.findIndex((f) => f.match.test(`${req.method} ${path}${f.query ? u.search : ''}`));
    if (fail >= 0) { const f = st.failNext.splice(fail, 1)[0]; if (f.drop) { req.socket.destroy(); return undefined; } return send(f.status, { message: 'fake failure' }, f.headers || {}); }
    for (const h of st.holds) if (h.match.test(`${req.method} ${path}`)) await h.until;
    const auth = req.headers.authorization;
    const paged = (list) => { const per = Math.min(100, Number(u.searchParams.get('per_page')) || 30); const page = Number(u.searchParams.get('page')) || 1; return { total_count: list.length, repositories: list.slice((page - 1) * per, page * per) }; };
    let m;
    // ---------- 웹
    if (req.method === 'POST' && (m = /^(?:\/organizations\/[^/]+)?\/settings\/apps\/new$/.exec(path))) {
      const mf = JSON.parse(body.manifest);
      const code = `mc${id()}`;
      st.pendingManifest = { code, mf };
      return go(`${mf.redirect_url}?code=${code}&state=${encodeURIComponent(u.searchParams.get('state'))}`);
    }
    if (req.method === 'GET' && (m = /^\/apps\/([^/]+)\/installations\/new$/.exec(path))) {
      const state = u.searchParams.get('state');
      const code = `uc${id()}`;
      st.codes.set(code, st.installAs);
      if (st.installRequest) { if (!st.requestsLate) st.requests.unshift({ id: id(), account: st.installRequest === true ? { login: 'other-org', type: 'Organization', id: 9900 } : st.installRequest, requester: { id: st.installAs }, created_at: new Date(now()).toISOString() }); st.installRequest = false; return go(`${st.app.callbackUrl}?code=${code}&setup_action=request&state=${encodeURIComponent(state)}`); }
      if (st.repick) { const iid = st.repick; st.repick = null; return go(`${st.app.callbackUrl}?code=${code}&installation_id=${iid}&setup_action=update&state=${encodeURIComponent(state)}`); } // 이미 설치한 계정을 다시 고름
      const iid = addInstall({ ...st.nextInstall, users: [st.installAs] });
      return go(`${st.app.callbackUrl}?code=${code}&installation_id=${iid}&setup_action=install&state=${encodeURIComponent(state)}`);
    }
    if (req.method === 'GET' && path === '/login/oauth/authorize') {
      const code = `uc${id()}`;
      st.codes.set(code, st.installAs);
      return go(`${u.searchParams.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(u.searchParams.get('state'))}`);
    }
    if (req.method === 'POST' && path === '/login/oauth/access_token') {
      if (body.client_id !== st.app?.clientId || body.client_secret !== st.app?.clientSecret || !st.codes.has(body.code)) return send(200, { error: 'bad_verification_code' });
      const token = `ghu_${id()}`;
      st.userTokens.set(token, st.codes.get(body.code));
      st.codes.delete(body.code);
      return send(200, { access_token: token, token_type: 'bearer' });
    }
    // ---------- API
    if (!path.startsWith('/api/v3/')) return send(404, { message: 'Not Found' });
    const api = path.slice(7);
    if (req.method === 'POST' && (m = /^\/app-manifests\/([^/]+)\/conversions$/.exec(api))) {
      if (st.pendingManifest?.code !== m[1]) return send(404, { message: 'Not Found' });
      const mf = st.pendingManifest.mf;
      st.pendingManifest = null;
      const slug = mf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      st.app = { id: id(), slug, name: mf.name, pem: privateKey, webhookSecret: crypto.randomBytes(20).toString('hex'), clientId: `Iv1.${id()}`, clientSecret: crypto.randomBytes(20).toString('hex'),
        hookUrl: rewrite(mf.hook_attributes.url), redirectUrl: mf.redirect_url, callbackUrl: mf.callback_urls[0], owner: st.appOwner || { login: 'kim' }, manifest: mf };
      return send(201, { id: st.app.id, slug, name: mf.name, owner: st.app.owner, pem: privateKey, webhook_secret: st.app.webhookSecret, client_id: st.app.clientId, client_secret: st.app.clientSecret, html_url: `http://x/apps/${slug}` });
    }
    if (api === '/app' && req.method === 'GET') return verifyJwt(auth) ? send(200, { id: st.app.id, slug: st.app.slug, name: st.app.name, owner: st.app.owner }) : send(401, { message: 'bad jwt' });
    if (api === '/app/hook/config' && req.method === 'PATCH') {
      if (!verifyJwt(auth)) return send(401, { message: 'bad jwt' });
      st.app.webhookSecret = body.secret;
      return send(200, { url: st.app.hookUrl, content_type: 'json' });
    }
    if (req.method === 'GET' && api === '/app/installation-requests') return verifyJwt(auth) ? send(200, st.requests) : send(401, { message: 'bad jwt' });
    if (req.method === 'GET' && (m = /^\/app\/installations\/(\d+)$/.exec(api))) {
      if (!verifyJwt(auth)) return send(401, { message: 'bad jwt' });
      const i = st.installs.get(Number(m[1]));
      return i ? send(200, { id: i.id, account: i.account, repository_selection: i.selection, suspended_at: i.suspended || null }) : send(404, { message: 'Not Found' });
    }
    if (req.method === 'POST' && (m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(api))) {
      if (!verifyJwt(auth)) return send(401, { message: 'bad jwt' });
      const inst = st.installs.get(Number(m[1]));
      if (!inst) return send(404, { message: 'Not Found' });
      st.tokenRequests.push({ installation: inst.id, ...body });
      const token = `ghs_${id()}`;
      const exp = now() + 3600e3;
      const tk = { installation: inst.id, repos: body.repositories || null, ids: body.repository_ids || null, permissions: body.permissions || {}, exp };
      // 설치가 닿지 않는 저장소를 청하면 거절해요. 좁혀 청하면 답에 그 저장소들(번호와 지금 이름)이 함께 와요
      if ((tk.repos || tk.ids) && within(tk, inst).length !== (tk.repos || tk.ids).length) return send(422, { message: 'There is at least one repository that does not exist or is not accessible to the parent installation.' });
      st.tokens.set(token, tk);
      return send(201, { token, expires_at: new Date(exp).toISOString(), permissions: tk.permissions, ...(tk.repos || tk.ids ? { repository_selection: 'selected', repositories: within(tk, inst) } : {}) });
    }
    if (api === '/user' && req.method === 'GET') {
      const uid = st.userTokens.get(String(auth || '').replace(/^Bearer /, ''));
      return uid ? send(200, st.users.get(uid)) : send(401, { message: 'Bad credentials' });
    }
    if (api === '/user/installations' && req.method === 'GET') {
      const uid = st.userTokens.get(String(auth || '').replace(/^Bearer /, ''));
      if (!uid) return send(401, { message: 'Bad credentials' });
      const list = [...st.installs.values()].filter((i) => i.users.has(uid)).map((i) => ({ id: i.id, account: i.account, repository_selection: i.selection }));
      return send(200, { total_count: list.length, installations: list });
    }
    if (req.method === 'GET' && (m = /^\/user\/installations\/(\d+)\/repositories$/.exec(api))) {
      const uid = st.userTokens.get(String(auth || '').replace(/^Bearer /, ''));
      const inst = st.installs.get(Number(m[1]));
      if (!uid || !inst?.users.has(uid)) return send(404, { message: 'Not Found' });
      return send(200, paged(inst.repos.filter((r) => !st.onlyMine || st.onlyMine(uid, r))));
    }
    if (req.method === 'GET' && (m = /^\/user\/(\d+)$/.exec(api))) {
      if (!tokenOf(auth) && !st.userTokens.has(String(auth || '').replace(/^Bearer /, ''))) return send(401, { message: 'Bad credentials' });
      const u = st.users.get(Number(m[1]));
      return u ? send(200, u) : send(404, { message: 'Not Found' });
    }
    if (req.method === 'GET' && (m = /^\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(api))) {
      if (!canRead(auth, m[1])) return send(403, { message: 'Resource not accessible by integration' });
      const login = decodeURIComponent(m[2]);
      const user = [...st.users.values()].find((x) => x.login === login);
      if (!user) return send(404, { message: 'Not Found' });
      const set = st.perms.get(`${m[1]}:${login}`);
      const inside = [...st.installs.values()].some((i) => i.users.has(user.id) && i.repos.some((r) => r.full_name === m[1]));
      return send(200, { permission: set || (inside ? 'write' : 'none'), user: { login } });
    }
    if (api.startsWith('/installation/repositories') && req.method === 'GET') {
      const tk = tokenOf(auth);
      return tk ? send(200, paged(within(tk, st.installs.get(tk.installation)))) : send(401, { message: 'Bad credentials' });
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(api))) {
      const repo = m[1];
      if (req.method === 'GET') return canRead(auth, repo) ? send(200, st.comments.filter((c) => c.repo === repo && c.number === Number(m[2])).map((c) => ({ id: c.id, body: c.body, user: { login: c.user } }))) : send(403, { message: 'no' });
      if (!canWrite(auth, repo, 'issues')) return send(403, { message: 'Resource not accessible by integration' });
      const c = { id: id(), repo, number: Number(m[2]), body: body.body, user: `${st.app.slug}[bot]` };
      st.comments.push(c);
      return send(201, { id: c.id, html_url: `https://github.com/${repo}/issues/${c.number}#issuecomment-${c.id}`, body: c.body });
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/issues\/comments\/(\d+)$/.exec(api)) && req.method === 'PATCH') {
      if (!canWrite(auth, m[1], 'issues')) return send(403, { message: 'no' });
      const c = st.comments.find((x) => x.id === Number(m[2]));
      if (!c) return send(404, { message: 'Not Found' });
      c.body = body.body;
      c.edited = (c.edited || 0) + 1;
      return send(200, { id: c.id, html_url: `https://github.com/${c.repo}/issues/${c.number}#issuecomment-${c.id}`, body: c.body });
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/comments$/.exec(api)) && req.method === 'GET') return canRead(auth, m[1]) ? send(200, st.comments.filter((c) => c.repo === m[1] && c.number === Number(m[2]) && c.review).map((c) => ({ id: c.id, body: c.body, user: { login: c.user } })).reverse()) : send(403, {});
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/comments\/(\d+)\/replies$/.exec(api)) && req.method === 'POST') {
      if (!canWrite(auth, m[1], 'pull_requests')) return send(403, { message: 'no' });
      const c = { id: id(), repo: m[1], number: Number(m[2]), body: body.body, user: `${st.app.slug}[bot]`, review: Number(m[3]) };
      st.comments.push(c);
      return send(201, { id: c.id, html_url: `https://github.com/${m[1]}/pull/${m[2]}#discussion_r${c.id}` });
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/(issues\/comments\/\d+|pulls\/comments\/\d+|issues\/\d+)\/reactions$/.exec(api)) && req.method === 'POST') {
      if (!canWrite(auth, m[1])) return send(403, { message: 'no' });
      st.reactions.push({ path: `${m[1]}/${m[2]}`, content: body.content });
      return send(201, { id: id(), content: body.content });
    }
    // 열린 PR 목록(실제 GitHub 처럼 mergeable 은 싣지 않아요) · 커밋의 CI(checks 읽기 권한) · 낸 리뷰
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls$/.exec(api)) && req.method === 'GET') {
      if (!canRead(auth, m[1])) return send(403, { message: 'no' });
      const per = Number(u.searchParams.get('per_page')) || 30;
      const page = Number(u.searchParams.get('page')) || 1;
      const list = [...st.pulls].filter(([k, p]) => k.startsWith(`${m[1]}#`) && (p.state || 'open') === (u.searchParams.get('state') || 'open')).map(([, { mergeable, ...p }]) => ({ state: 'open', ...p }));
      return send(200, list.slice((page - 1) * per, page * per));
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/check-runs$/.exec(api)) && req.method === 'GET') {
      if (!canRead(auth, m[1]) || tokenOf(auth).permissions.checks !== 'read') return send(403, { message: 'Resource not accessible by integration' });
      const runs = st.checks.get(m[2]) || [];
      return send(200, { total_count: runs.length, check_runs: runs });
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/reviews$/.exec(api)) && req.method === 'GET') return canRead(auth, m[1]) ? send(200, st.reviews.get(`${m[1]}#${m[2]}`) || []) : send(403, { message: 'no' });
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(api)) && req.method === 'GET') {
      if (!canRead(auth, m[1])) return send(403, { message: 'no' });
      const pr = st.pulls.get(`${m[1]}#${m[2]}`);
      return pr ? send(200, pr) : send(404, { message: 'Not Found' });
    }
    return send(404, { message: 'Not Found' });
  });

  function addInstall({ account, repos, users = [], selection = 'selected' }) {
    const iid = id();
    st.installs.set(iid, { id: iid, account, repos: repos.map((r) => ({ id: repoNo(r.full_name), ...r })), users: new Set(users), selection });
    return iid;
  }
  /** 앱을 손으로 만든 것처럼(매니페스트 없이): 손 입력 시험용 */
  function makeApp({ slug = 'ohabout-test', name = 'ohabout · test', callbackUrl, hookUrl }) {
    st.app = { id: id(), slug, name, pem: privateKey, webhookSecret: crypto.randomBytes(20).toString('hex'), clientId: `Iv1.${id()}`, clientSecret: crypto.randomBytes(20).toString('hex'), hookUrl, callbackUrl, owner: { login: 'kim' } };
    return st.app;
  }
  /** 서명한 웹훅 보내기 → { status, body } */
  async function deliver(event, payload, { secret, delivery, sign = true, to } = {}) {
    const raw = Buffer.from(JSON.stringify(payload));
    const key = secret ?? st.app.webhookSecret;
    const headers = { 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-GitHub-Delivery': delivery || crypto.randomUUID(), 'User-Agent': 'GitHub-Hookshot/fake' };
    if (sign) headers['X-Hub-Signature-256'] = `sha256=${crypto.createHmac('sha256', key).update(raw).digest('hex')}`;
    const res = await fetch(to || st.app.hookUrl, { method: 'POST', headers, body: raw });
    const out = { status: res.status, body: await res.json().catch(() => null), delivery: headers['X-GitHub-Delivery'] };
    st.deliveries.push({ event, status: out.status });
    return out;
  }
  const listen = (port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  return { st, server, listen, close: () => new Promise((r) => server.close(r)), addInstall, makeApp, deliver, privateKey, publicKey };
}

/** 웹훅 본문 만들기(실제 GitHub 웹훅 모양에서 쓰는 칸만) */
export const ghPayload = {
  repo: (full = 'owner/api', priv = true) => ({ id: repoNo(full), full_name: full, private: priv, default_branch: 'main', html_url: `https://github.com/${full}` }),
  user: (id, login, type = 'User') => ({ id, login, type }),
  comment({ repo = 'owner/api', priv = true, number = 42, pr = true, body, sender, installation, commentId = 7001, title = '로그인 고치기', viaApp = null }) {
    return {
      action: 'created', installation: { id: installation }, repository: ghPayload.repo(repo, priv), sender,
      issue: { number, title, body: '본문', html_url: `https://github.com/${repo}/${pr ? 'pull' : 'issues'}/${number}`, user: ghPayload.user(101, 'kim'), ...(pr ? { pull_request: { url: 'x' } } : {}) },
      comment: { id: commentId, body, html_url: `https://github.com/${repo}/issues/${number}#issuecomment-${commentId}`, user: sender, ...(viaApp ? { performed_via_github_app: { id: viaApp } } : {}) },
    };
  },
  pr({ repo = 'owner/api', priv = true, number = 42, action = 'opened', sender, installation, draft = false, head = 'feat/x', base = 'main', merged = false, body = '', author = null, reviewer = null }) {
    return {
      action, installation: { id: installation }, repository: ghPayload.repo(repo, priv), sender, number,
      pull_request: { number, title: 'PR 제목', body, html_url: `https://github.com/${repo}/pull/${number}`, user: author || sender, draft, merged, state: action === 'closed' ? 'closed' : 'open', head: { ref: head, sha: 'abc123' }, base: { ref: base } },
      ...(reviewer ? { requested_reviewer: reviewer } : {}),
    };
  },
  checkSuite({ repo = 'owner/api', priv = true, conclusion = 'failure', sender, installation, number = 42, branch = 'feat/x' }) {
    return { action: 'completed', installation: { id: installation }, repository: ghPayload.repo(repo, priv), sender, check_suite: { conclusion, head_branch: branch, head_sha: 'abc123', app: { name: 'GitHub Actions' }, pull_requests: number ? [{ number }] : [] } };
  },
  push({ repo = 'owner/api', priv = true, branch = 'main', sender, installation }) {
    return { ref: `refs/heads/${branch}`, after: 'def456', compare: `https://github.com/${repo}/compare/x...y`, installation: { id: installation }, repository: ghPayload.repo(repo, priv), sender, commits: [{ message: '고침' }] };
  },
};
