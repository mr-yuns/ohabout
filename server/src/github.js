// 개선 요청을 GitHub 이슈로 올리는 도구(GitLab 연동 gitlab.js 와 같은 모양: upload·findByRequest·createIssue·closedIids).
// 저장소(GITHUB_REPO, "주인/이름")와 토큰(GITHUB_TOKEN, 그 저장소의 Issues 읽기·쓰기 권한)은 설정값에 고정이고, 사용자 입력은 주소에 들어가지 않습니다.
// 토큰은 요청 헤더에만 싣고 오류 문구·로그에는 남기지 않습니다. GitHub API 에는 이슈 첨부를 올리는 공식 기능이 없어 첨부는 올리지 않습니다
// (이슈 본문에 이름과 "ohabout 설정 › 개선 요청에서 보기" 안내만 남김, gitlab.js 의 issueDescription).
import { koT } from './i18n/index.mjs';
import { FEEDBACK_LABELS, isFeedbackExport, marker } from './gitlab.js';

const API = 'https://api.github.com';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// key·params: 사전(errors.issue_*)의 오류 문구. message 는 한국어(로그), 앱 관리자에게 보이는 글은 저장한 key 로 요청의 언어로 다시 그려요.
class GithubError extends Error {
  constructor(key, params) {
    super(koT(key, params));
    this.key = key;
    if (params) this.params = params;
  }
}

// repo·token 이 모두 있어야 켜집니다(하나라도 비면 null).
export function githubConfig({ repo, token, erasureToken } = {}) {
  if (!repo || !token) return null;
  const r = String(repo).trim();
  if (!REPO.test(r)) throw new Error(`GITHUB_REPO는 "주인/저장소" 모양이어야 해요: ${repo}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const deletion = String(erasureToken || '').trim();
  return { repo: r, token: String(token).trim(), ...(deletion ? { erasureToken: deletion } : {}) };
}

export function createGithub(conf, { fetchImpl = fetch } = {}) {
  const { repo, token, erasureToken } = conf;
  // api: 시험에서만 바꾸는 주소(설정값으로는 받지 않음)
  const base = `${conf.api || API}/repos/${repo}`;
  async function request(method, target, { query, json, timeoutMs = 15e3, access = token, redirectTarget = '' } = {}) {
    for (const [k, v] of Object.entries(query || {})) target.searchParams.set(k, String(v));
    const headers = { Authorization: `Bearer ${access}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ohabout-room-server' };
    let body;
    if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    let res;
    try {
      res = await fetchImpl(target, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new GithubError(e?.name === 'TimeoutError' ? 'errors.issue_timeout' : 'errors.issue_unreachable', { name: 'GitHub' });
    }
    if (redirectTarget) {
      // GitHub redirects renamed slugs to the same numeric repository. Never follow a supplied URL.
      const location = res.headers.get('location');
      if (res.status === 301 && location && new URL(location, target).href === redirectTarget) return true;
      if (res.status === 200 || res.status === 404 || (res.status >= 300 && res.status < 400)) return false;
    }
    if (res.status >= 300 && res.status < 400) throw new GithubError('errors.issue_redirect', { name: 'GitHub' });
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new GithubError('errors.issue_forbidden', { name: 'GitHub', status: res.status }), { status: res.status });
    }
    if (!res.ok) throw Object.assign(new GithubError('errors.issue_status', { name: 'GitHub', status: res.status }), { status: res.status });
    try { return await res.json(); } catch { throw new GithubError('errors.issue_bad_reply', { name: 'GitHub' }); }
  }
  const call = (method, path, options) => request(method, new URL(base + path), options);
  const erasureError = (code) => Object.assign(new GithubError('errors.issue_erasure', { name: 'GitHub' }), { code });
  const issuesOnly = (list) => (Array.isArray(list) ? list : []).filter((i) => !i.pull_request);
  return {
    name: 'GitHub',
    // 첨부는 올리지 않습니다(null: 이슈 본문에 "ohabout에서 보기" 안내).
    upload: null,
    // 같은 요청 번호로 이미 만든 이슈가 있으면 { iid, url } (등록 도중 끊겼다 다시 시도할 때 두 번 만들지 않게). 최근 이슈 100개에서 찾습니다.
    async findByRequest(id) {
      for (const label of FEEDBACK_LABELS) {
        const list = await call('GET', '/issues', { query: { labels: label, state: 'all', sort: 'created', direction: 'desc', per_page: 100 } });
        const hit = issuesOnly(list).find(i => isFeedbackExport(i.body, id, [label]));
        if (hit) return { iid: hit.number, url: String(hit.html_url || '') };
      }
      return null;
    },
    async createIssue({ title, description, labels }) {
      const out = await call('POST', '/issues', { json: { title, body: description, labels } });
      if (!Number.isInteger(out?.number)) throw new GithubError('errors.issue_bad_reply', { name: 'GitHub' });
      return { iid: out.number, url: String(out.html_url || '') };
    },
    ...(erasureToken ? {
      async eraseIssue({ id, url }) {
        let source;
        try { source = new URL(url); } catch { throw erasureError('external_scope'); }
        const parsed = /^\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/([1-9][0-9]{0,14})$/.exec(source.pathname);
        const storedRepo = parsed?.[1] || '';
        const number = parsed?.[2];
        if (source.origin !== 'https://github.com' || source.username || source.password || source.search || source.hash ||
            !number || storedRepo.split('/')[0].toLowerCase() !== repo.split('/')[0].toLowerCase()) throw erasureError('external_scope');
        const access = erasureToken;
        try {
          const repository = await call('GET', '', { access });
          if (repository.full_name?.toLowerCase() !== repo.toLowerCase() || !repository.permissions?.admin) {
            throw erasureError('external_permission');
          }
          if (storedRepo.toLowerCase() !== repo.toLowerCase()) {
            if (!Number.isSafeInteger(repository.id) || repository.id <= 0) throw erasureError('external_scope');
            const api = conf.api || API;
            const sameRepository = await request('GET', new URL(`${api}/repos/${storedRepo}`), {
              access, redirectTarget: new URL(`${api}/repositories/${repository.id}`).href,
            });
            if (sameRepository !== true) throw erasureError('external_scope');
          }
          const issue = await call('GET', `/issues/${number}`, { access }).catch((error) => {
            if (error.status === 404) return null;
            throw error;
          });
          if (!issue) return true;
          if (issue.pull_request || issue.number !== Number(number) || typeof issue.node_id !== 'string' ||
              !isFeedbackExport(issue.body, id, (issue.labels || []).map(label => typeof label === 'string' ? label : label.name))) throw erasureError('external_origin');
          const operation = marker(id);
          const out = await request('POST', new URL(`${conf.api || API}/graphql`), { access, json: {
            query: 'mutation RemoveOhaboutFeedback($issueId: ID!, $request: String!) { deleteIssue(input: {issueId: $issueId, clientMutationId: $request}) { clientMutationId } }',
            variables: { issueId: issue.node_id, request: operation },
          } });
          if (out.errors?.length || out.data?.deleteIssue?.clientMutationId !== operation) throw erasureError('external_retry');
          return true;
        } catch (error) {
          if (error.code) throw error;
          throw erasureError([401, 403].includes(error.status) ? 'external_permission' : 'external_retry');
        }
      },
    } : {}),
    // updatedAfter(ISO) 이후 바뀐, 닫힌 개선 요청 이슈의 번호 모음(많아야 5쪽)
    async closedIids(updatedAfter) {
      const iids = new Set();
      for (const label of FEEDBACK_LABELS) {
        for (let page = 1; page <= 5; page += 1) {
          const list = await call('GET', '/issues', { query: { labels: label, state: 'closed', since: updatedAfter, per_page: 100, page } });
          for (const i of issuesOnly(list)) if (Number.isInteger(i.number)) iids.add(i.number);
          if (!Array.isArray(list) || list.length < 100) break;
        }
      }
      return iids;
    },
  };
}
