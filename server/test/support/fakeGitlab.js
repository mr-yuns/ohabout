// 시험용 가짜 GitLab(/api/v4): 토큰(개인·프로젝트 봇)·사용자·프로젝트·웹훅·MR/이슈 댓글(토론 답글)·award emoji·MR 병합 상태와
// 비밀 토큰을 단 웹훅 보내기(deliver). 진짜 GitLab 없이 서버 시험과 개발 환경 실제 확인에 함께 써요.
// 토큰마다 닿는 프로젝트와 Maintainer 여부를 정해 둬서, 웹훅을 만들 권한이 없는 토큰(→ 손으로 만들기 안내)도 시험해요.
import crypto from 'node:crypto';
import http from 'node:http';

export function createFakeGitlab({ publicBase = '', realBase = '' } = {}) {
  const st = {
    users: new Map([[11, { id: 11, username: 'kim', name: '김주인' }], [22, { id: 22, username: 'octo', name: '옥토' }], [33, { id: 33, username: 'lee', name: '이동료' }],
      [901, { id: 901, username: 'project_7_bot_abc123', name: 'ohabout · CI 지킴이', bot: true }]]),
    // 토큰 → { user, scopes, expires_at, projects: [경로], maintainer }
    tokens: new Map(),
    projects: new Map([[7, { id: 7, path_with_namespace: 'acme/api', visibility: 'private', web_url: '', default_branch: 'main' }],
      [8, { id: 8, path_with_namespace: 'acme/sub/web', visibility: 'public', web_url: '', default_branch: 'main' }]]),
    hooks: [], // { id, project, url, token, events }
    notes: [], // { id, project, kind, iid, body, author, discussion }
    awards: [], // { path, name }
    mrs: new Map(), // `${projectId}!${iid}` → { detailed_merge_status, title, web_url, state?, sha?, source_branch?, target_branch?, reviewers?, head_pipeline?, updated_at? }
    approvals: new Map(), // `${projectId}!${iid}` → 승인한 사람들
    holds: [], // [{ match: RegExp, until: Promise, after? }] 답을 늦춰 뒤에서 하는 일을 봐요
    calls: [], // { method, path }
    loseNext: [], // [RegExp]: 일은 하고 답은 보내지 않아요(끊김)
    failNext: [], // [{ match: RegExp, status, headers }]
    delivered: [],
  };
  let seq = 5000;
  const nextId = () => ++seq;
  const rewrite = (url) => { const to = st.realBase || realBase; return publicBase && to ? String(url).replace(publicBase, to) : String(url); };
  const projectOf = (raw) => {
    const id = decodeURIComponent(raw);
    return /^\d+$/.test(id) ? st.projects.get(Number(id)) : [...st.projects.values()].find((p) => p.path_with_namespace === id);
  };
  const can = (tk, p) => !!tk && !!p && (tk.projects === '*' || tk.projects.includes(p.path_with_namespace));

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const late = []; // 이미 한 뒤 답만 늦춰요
    const send = async (status, data) => { for (const h of late) await h.until; res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const path = u.pathname.replace(/^\/api\/v4/, '');
    st.calls.push({ method: req.method, path: `${path}${u.search}` });
    const mute = st.loseNext.findIndex((f) => f.test(`${req.method} ${path}`));
    if (mute >= 0) { st.loseNext.splice(mute, 1); res.writeHead = () => res; res.end = () => { res.destroy(); return res; }; }
    const fail = st.failNext.findIndex((f) => f.match.test(`${req.method} ${path}`));
    if (fail >= 0) { const f = st.failNext.splice(fail, 1)[0]; res.writeHead(f.status, { 'Content-Type': 'application/json', ...(f.headers || {}) }); return res.end('{"message":"fake failure"}'); }
    for (const h of [...st.holds]) if (h.match.test(`${req.method} ${path}`)) { if (h.after) late.push(h); else await h.until; }
    const tk = st.tokens.get(String(req.headers['private-token'] || ''));
    if (!tk) return send(401, { message: '401 Unauthorized' });
    const me = st.users.get(tk.user);
    let m;
    if (req.method === 'GET' && path === '/user') return send(200, { ...me, bot: !!me.bot });
    if (req.method === 'GET' && path === '/personal_access_tokens/self') return send(200, { scopes: tk.scopes || ['api'], expires_at: tk.expires_at || null, active: true });
    if (req.method === 'GET' && path === '/projects') {
      const q = u.searchParams.get('search') || '';
      return send(200, [...st.projects.values()].filter((p) => can(tk, p) && p.path_with_namespace.includes(q)).map((p) => ({ ...p, web_url: `${st.webBase}/${p.path_with_namespace}` })));
    }
    if ((m = /^\/projects\/([^/]+)(\/.*)?$/.exec(path))) {
      const p = projectOf(m[1]);
      if (!can(tk, p)) return send(404, { message: '404 Project Not Found' });
      const rest = m[2] || '';
      let r;
      if (req.method === 'GET' && !rest) return send(200, { ...p, web_url: `${st.webBase}/${p.path_with_namespace}` });
      if (rest === '/hooks' && req.method === 'POST') {
        if (!tk.maintainer) return send(403, { message: '403 Forbidden' });
        const h = { id: nextId(), project: p.id, url: body.url, token: body.token, events: Object.keys(body).filter((k) => k.endsWith('_events') && body[k] === true) };
        st.hooks.push(h);
        return send(201, { id: h.id, url: h.url });
      }
      if (rest === '/hooks' && req.method === 'GET') {
        if (!tk.maintainer) return send(403, { message: '403 Forbidden' });
        const [page, per] = [Number(u.searchParams.get('page')) || 1, Number(u.searchParams.get('per_page')) || 20];
        return send(200, st.hooks.filter((h) => h.project === p.id).slice((page - 1) * per, page * per).map((h) => ({ id: h.id, url: h.url })));
      }
      if ((r = /^\/hooks\/(\d+)$/.exec(rest))) {
        const i = st.hooks.findIndex((h) => h.id === Number(r[1]) && h.project === p.id);
        if (i < 0) return send(404, { message: '404 Not found' });
        if (!tk.maintainer) return send(403, { message: '403 Forbidden' });
        if (req.method === 'GET') return send(200, { id: st.hooks[i].id, url: st.hooks[i].url });
        if (req.method === 'PUT') { Object.assign(st.hooks[i], { url: body.url ?? st.hooks[i].url, token: body.token ?? st.hooks[i].token }); return send(200, { id: st.hooks[i].id }); }
        if (req.method === 'DELETE') { st.hooks.splice(i, 1); return send(204); }
      }
      // 열린 MR 목록(실제 GitLab 처럼 head_pipeline 은 하나를 읽을 때만) · 승인한 사람
      if (rest === '/merge_requests' && req.method === 'GET') {
        const per = Number(u.searchParams.get('per_page')) || 20;
        const page = Number(u.searchParams.get('page')) || 1;
        const list = [...st.mrs].filter(([k, x]) => k.startsWith(`${p.id}!`) && (x.state || 'opened') === u.searchParams.get('state')).map(([k, { head_pipeline, ...x }]) => ({ iid: Number(k.split('!')[1]), state: 'opened', ...x }));
        return send(200, list.slice((page - 1) * per, page * per));
      }
      if ((r = /^\/merge_requests\/(\d+)\/approvals$/.exec(rest)) && req.method === 'GET') return send(200, { approved_by: (st.approvals.get(`${p.id}!${r[1]}`) || []).map((id) => ({ user: st.users.get(id) })) });
      if ((r = /^\/(merge_requests|issues)\/(\d+)$/.exec(rest)) && req.method === 'GET') {
        const mr = st.mrs.get(`${p.id}!${r[2]}`) || { detailed_merge_status: 'mergeable' };
        return send(200, { iid: Number(r[2]), ...mr });
      }
      if ((r = /^\/(merge_requests|issues)\/(\d+)\/(?:discussions\/([^/]+)\/)?notes$/.exec(rest))) {
        if (req.method === 'GET') return send(200, st.notes.filter((n) => n.project === p.id && n.kind === r[1] && n.iid === Number(r[2])).slice().reverse().map((n) => ({ id: n.id, body: n.body, author: { username: st.users.get(n.author)?.username }, system: false })));
        if (req.method === 'POST') {
          if (!tk.write) return send(403, { message: '403 Forbidden' });
          const n = { id: nextId(), project: p.id, kind: r[1], iid: Number(r[2]), body: body.body, author: tk.user, discussion: r[3] ? decodeURIComponent(r[3]) : '' };
          st.notes.push(n);
          return send(201, { id: n.id, body: n.body });
        }
      }
      if ((r = /^\/(merge_requests|issues)\/(\d+)\/notes\/(\d+)$/.exec(rest)) && req.method === 'PUT') {
        const n = st.notes.find((x) => x.id === Number(r[3]));
        if (!n) return send(404, { message: '404 Note Not Found' });
        n.body = body.body; n.edited = (n.edited || 0) + 1;
        return send(200, { id: n.id, body: n.body });
      }
      if (/\/award_emoji$/.test(rest) && req.method === 'POST') { st.awards.push({ path: rest, name: body.name, by: tk.user }); return send(201, { id: nextId(), name: body.name }); }
    }
    return send(404, { message: `fake gitlab: ${req.method} ${path}` });
  });

  /** 등록된 웹훅(또는 opts.url·opts.token)으로 본문 보내기 → { status, body } */
  async function deliver(payload, { event = '', token, url, uuid } = {}) {
    const pid = payload?.project?.id;
    const h = st.hooks.find((x) => x.project === pid);
    const to = rewrite(url || h?.url || '');
    if (!to) throw new Error('보낼 웹훅이 없어요');
    const text = JSON.stringify(payload);
    const id = uuid || crypto.randomUUID();
    st.delivered.push(id);
    const res = await fetch(to, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gitlab-Event': event || `${payload.object_kind} hook`, 'X-Gitlab-Token': token ?? h?.token ?? '', 'X-Gitlab-Event-UUID': id }, body: text });
    return { status: res.status, body: await res.json().catch(() => null), uuid: id };
  }
  return {
    st, deliver,
    addToken: (token, o) => st.tokens.set(token, { scopes: ['api'], projects: '*', maintainer: true, write: true, ...o }),
    listen: (port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => { st.webBase = `http://127.0.0.1:${server.address().port}`; for (const p of st.projects.values()) p.web_url = `${st.webBase}/${p.path_with_namespace}`; r(st.webBase); })),
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---------- 웹훅 본문(GitLab 문서의 모양을 줄인 것)

const user = (id, username, name) => ({ id, username, name: name || username });
const project = (id = 7, path = 'acme/api', visibility = 'private', web = 'https://gitlab.example.com') => ({ id, path_with_namespace: path, web_url: `${web}/${path}`, default_branch: 'main', visibility_level: visibility === 'public' ? 20 : 0 });
export const glPayload = {
  user, project,
  mr: ({ sender = user(33, 'lee'), iid = 5, action = 'open', title = '로그인 고치기', description = '', proj = project(), draft = false, changes = {}, labels = [], status, oldrev, target = 'main', source = 'feat/login', author = 33 } = {}) => ({
    object_kind: 'merge_request', user: sender, project: proj, labels: labels.map((t) => ({ title: t })), changes,
    object_attributes: { iid, id: iid + 1000, title, description, url: `${proj.web_url}/-/merge_requests/${iid}`, action, state: action === 'merge' ? 'merged' : action === 'close' ? 'closed' : 'opened', source_branch: source, target_branch: target, draft, author_id: author, ...(status ? { detailed_merge_status: status } : {}), ...(oldrev ? { oldrev } : {}), last_commit: { id: 'abc' } },
  }),
  issue: ({ sender = user(33, 'lee'), iid = 9, action = 'open', title = '느려요', description = '', proj = project(), labels = [], changes = {} } = {}) => ({
    object_kind: 'issue', user: sender, project: proj, labels: labels.map((t) => ({ title: t })), changes,
    object_attributes: { iid, id: iid + 2000, title, description, url: `${proj.web_url}/-/issues/${iid}`, action, author_id: sender.id },
  }),
  note: ({ sender = user(11, 'kim'), body = '', iid = 5, on = 'mr', id = 7001, discussion = 'abcdef1234567890', proj = project(), title = '로그인 고치기' } = {}) => ({
    object_kind: 'note', user: sender, project: proj,
    object_attributes: { id, note: body, noteable_type: on === 'mr' ? 'MergeRequest' : 'Issue', url: `${proj.web_url}/-/${on === 'mr' ? 'merge_requests' : 'issues'}/${iid}#note_${id}`, discussion_id: discussion, system: false },
    ...(on === 'mr' ? { merge_request: { iid, title, description: 'MR 설명', source_branch: 'feat/login', target_branch: 'main', url: `${proj.web_url}/-/merge_requests/${iid}` } } : { issue: { iid, title, description: '이슈 설명', url: `${proj.web_url}/-/issues/${iid}` } }),
  }),
  pipeline: ({ sender = user(11, 'kim'), id = 300, status = 'failed', ref = 'main', mr = 5, proj = project() } = {}) => ({
    object_kind: 'pipeline', user: sender, project: proj, object_attributes: { id, ref, status, sha: 'abc', name: '빌드' },
    merge_request: mr ? { iid: mr, title: '로그인 고치기', url: `${proj.web_url}/-/merge_requests/${mr}` } : null, commit: { message: '고침' },
  }),
  push: ({ sender = user(11, 'kim'), ref = 'refs/heads/main', proj = project(), after = 'def' } = {}) => ({
    object_kind: 'push', ref, before: 'abc', after, checkout_sha: after, user_id: sender.id, user_username: sender.username, user_name: sender.name, project: proj,
    commits: [{ id: after, message: '한 줄 고침\n자세히', url: `${proj.web_url}/-/commit/${after}` }], total_commits_count: 1,
  }),
};
