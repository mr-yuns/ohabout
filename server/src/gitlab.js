// 개선 요청을 GitLab 이슈로 올리는 도구: 순수 함수(이슈 제목·본문 만들기, 멘션·명령 무력화)와 GitLab REST 호출.
// 주소는 설정값(GITLAB_URL)에 고정이고 사용자 입력은 주소에 들어가지 않습니다. 토큰은 요청 헤더에만 싣고 오류 문구·로그에는 남기지 않습니다.

const ZW = '​'; // 폭 없는 공백
export const ISSUE_LABEL = 'ohabout-feedback';
export const FEEDBACK_LABELS = [ISSUE_LABEL];
export const KIND_LABELS = { request: 'kind::request', issue: 'kind::issue' };
const KIND_TITLE = { request: '요청', issue: '이슈' }; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
export const marker = (id, label = ISSUE_LABEL) => `${label}-${id}`;
const markerLine = (id, label = ISSUE_LABEL, brand = 'Oh! About') => `| ${brand} 요청 번호 | ${marker(id, label)} |`; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)

export function isFeedbackExport(body, id, labels = FEEDBACK_LABELS) {
  return FEEDBACK_LABELS.some(label => labels.includes(label) &&
    ['Oh! About', 'ohabout'].some(brand => String(body || '').trimEnd().endsWith('\n' + markerLine(id, label, brand))));
}

export function issueReference({ id, kind }, label = ISSUE_LABEL) {
  return {
    title: issueTitle(kind, `Oh! About 개선 요청 #${id}`), // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    description: [`요청 내용과 첨부는 Oh! About 설정 › 개선 요청에서 확인할 수 있어요.`, '', '| 항목 | 내용 |', '| --- | --- |', markerLine(id, label)].join('\n'), // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  };
}

// 사용자가 쓴 글이 GitLab 에서 사람을 부르거나(@이름) 명령을 실행하지(줄 맨 앞의 /명령) 못하게 합니다. 보이는 글자는 그대로입니다.
export function neutralizeMarkdown(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/@(?=[\p{L}\p{N}_.-])/gu, `@${ZW}`)
    .replace(/^([ \t>]*)\//gm, (m, lead) => `${lead}${ZW}/`);
}

const oneLine = (text) => neutralizeMarkdown(text).replace(/\s+/g, ' ').trim();
const cell = (text) => oneLine(text).replace(/\|/g, '\\|') || '-';
const linkText = (name) => oneLine(name).replace(/[[\]]/g, (c) => `\\${c}`);

function issueBody(value) {
  let body = neutralizeMarkdown(value).trimEnd();
  if ((body.match(/^ {0,3}```/gm) || []).length % 2) body += '\n```';
  return body;
}

function exportOrigin(body, names) {
  return JSON.stringify([body, names]);
}

export const legacyIssueOrigin = (body, files) => exportOrigin(issueBody(body), files.map(({ name }) => linkText(name)));

function legacyUploads(description, id, verifyOrigin, legacyAttempts) {
  const normal = description.replace(/\r\n/g, '\n').trimEnd();
  if (FEEDBACK_LABELS.some(label => normal === issueReference({ id }, label).description)) return [];
  const divider = '\n\n---\n\n';
  const tableStart = '\n\n| 항목 | 내용 |\n| --- | --- |\n'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  const split = normal.lastIndexOf(divider);
  const table = normal.lastIndexOf(tableStart);
  // 첨부가 없으면 기존 생성 형식에서 구분선 바로 다음에 표가 나옵니다.
  if (split < 0 || table < split + 3 || !isFeedbackExport(normal, id)) return null;
  const metadata = normal.slice(table + tableStart.length).split('\n');
  if (metadata.length !== 5 || !['보낸 사람', '앱 버전', 'macOS', '보낸 때'].every((label, index) => metadata[index].startsWith(`| ${label} | `))) return null; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  const section = normal.slice(split + divider.length, table);
  const names = [];
  const paths = [];
  for (const line of section.split('\n\n').filter(Boolean)) {
    const link = /^!?\[((?:\\.|[^\\\]])+)\]\(\/uploads\/([a-zA-Z0-9]{32})\/([^/()?#\s]+)\)$/.exec(line);
    if (!link) return null;
    let filename;
    try { filename = decodeURIComponent(link[3]); } catch { return null; }
    if (/[/\\\x00-\x1f\x7f]/.test(filename) || filename === '.' || filename === '..') return null;
    names.push(link[1]);
    paths.push(`/uploads/${link[2]}/${encodeURIComponent(filename)}`);
  }
  if (legacyAttempts > 1 || !verifyOrigin?.(exportOrigin(normal.slice(0, split), names))) return null;
  return [...new Set(paths)];
}

export function issueTitle(kind, title) {
  return `[${KIND_TITLE[kind] || KIND_TITLE.request}] ${oneLine(title)}`.slice(0, 255);
}

export function issueLabels(kind) {
  return [ISSUE_LABEL, KIND_LABELS[kind] || KIND_LABELS.request];
}

// 한국 시간 "YYYY-MM-DD HH:mm"
function kst(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  return `${d.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16)} (KST)`;
}

// row: feedback 줄(user_name 포함). files: [{ name, mime, url }] — url 이 '' 면 올리지 못한 첨부, null 이면 올리지 않는 곳(GitHub)이라 ohabout에서 보라는 안내입니다.
export function issueDescription(row, files) {
  const body = issueBody(row.body);
  const lines = [body, '', '---', ''];
  for (const f of files) {
    const name = linkText(f.name);
    if (f.url === null) lines.push(`첨부: ${name} (Oh! About 설정 › 개선 요청에서 보기)`, ''); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    else if (!f.url) lines.push(`첨부를 올리지 못했어요: ${name}`, ''); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    else lines.push(`${String(f.mime).startsWith('image/') ? '!' : ''}[${name}](${f.url})`, '');
  }
  lines.push(
    '| 항목 | 내용 |', '| --- | --- |', // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    `| 보낸 사람 | ${cell(row.user_name)} |`, // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    `| 앱 버전 | ${cell(row.app_version)} |`, // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    `| macOS | ${cell(String(row.os || '').replace(/^macOS\s*/i, ''))} |`,
    `| 보낸 때 | ${cell(kst(row.created_at))} |`, // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    markerLine(row.id),
  );
  return lines.join('\n');
}

import { koT } from './i18n/index.mjs';
import { trimSlash } from './trimSlash.mjs';

// key·params: 사전(errors.issue_*)의 오류 문구. message 는 한국어(로그), 앱 관리자에게 보이는 글은 저장한 key 로 요청의 언어로 다시 그려요.
class GitlabError extends Error {
  constructor(key, params) {
    super(koT(key, params));
    this.key = key;
    if (params) this.params = params;
  }
}

// url·project·token 이 모두 있어야 켜집니다(하나라도 비면 null).
export function gitlabConfig({ url, project, token, erasureToken } = {}) {
  if (!url || !project || !token) return null;
  let u;
  try { u = new URL(url); } catch { throw new Error(`GITLAB_URL이 주소 형식이 아니에요: ${url}`); } // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`GITLAB_URL은 http:// 나 https:// 로 시작해야 해요: ${url}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const deletion = String(erasureToken || '').trim();
  return { url: u.origin + trimSlash(u.pathname), project: String(project).trim(), token, ...(deletion ? { erasureToken: deletion } : {}) };
}

export function createGitlab(conf, { fetchImpl = fetch } = {}) {
  const { url, project, token, erasureToken } = conf;
  const base = `${url}/api/v4/projects/${encodeURIComponent(project)}`;
  async function request(method, target, { query, json, form, timeoutMs = 15e3, access = token, raw = false } = {}) {
    for (const [k, v] of Object.entries(query || {})) target.searchParams.set(k, String(v));
    const headers = { 'PRIVATE-TOKEN': access };
    let body;
    if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); } else if (form) body = form;
    let res;
    try {
      res = await fetchImpl(target, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new GitlabError(e?.name === 'TimeoutError' ? 'errors.issue_timeout' : 'errors.issue_unreachable', { name: 'GitLab' });
    }
    if (res.status >= 300 && res.status < 400) throw new GitlabError('errors.issue_redirect_2', { name: 'GitLab' });
    if (!res.ok) throw Object.assign(new GitlabError('errors.issue_status', { name: 'GitLab', status: res.status }), { status: res.status });
    if (raw) return res;
    try { return await res.json(); } catch { throw new GitlabError('errors.issue_bad_reply', { name: 'GitLab' }); }
  }
  const call = (method, path, options) => request(method, new URL(base + path), options);
  const erasureError = (code) => Object.assign(new GitlabError('errors.issue_erasure', { name: 'GitLab' }), { code });
  const sameOrigin = (uri) => uri.origin === new URL(url).origin && !uri.username && !uri.password && !uri.search && !uri.hash;
  const safeUrl = (u) => (typeof u === 'string' && /^\/uploads\/[^\s<>]+$/.test(u) ? u.replace(/\(/g, '%28').replace(/\)/g, '%29') : '');
  return {
    name: 'GitLab',
    // 프로젝트 업로드: 올린 파일의 마크다운에 쓸 주소(없으면 '')를 돌려줍니다.
    async upload({ name, mime, bytes }) {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: mime }), name);
      const out = await call('POST', '/uploads', { form, timeoutMs: 300e3 });
      return safeUrl(out?.url);
    },
    // 같은 요청 번호로 이미 만든 이슈가 있으면 { iid, url } (등록 도중 끊겼다 다시 시도할 때 두 번 만들지 않게)
    async findByRequest(id) {
      for (const label of FEEDBACK_LABELS) {
        const list = await call('GET', '/issues', { query: { labels: label, search: marker(id, label), in: 'description', per_page: 20 } });
        const hit = (Array.isArray(list) ? list : []).find(i => isFeedbackExport(i.description, id, [label]));
        if (hit) return { iid: hit.iid, url: String(hit.web_url || '') };
      }
      return null;
    },
    async createIssue({ title, description, labels }) {
      const out = await call('POST', '/issues', { json: { title, description, labels: labels.join(',') } });
      if (!Number.isInteger(out?.iid)) throw new GitlabError('errors.issue_bad_reply', { name: 'GitLab' });
      return { iid: out.iid, url: String(out.web_url || '') };
    },
    ...(erasureToken ? {
      async eraseIssue({ id, url: stored, attachmentsChecked, recordAttachmentsChecked, verifyOrigin, legacyAttempts = 1 }) {
        let destination;
        try { destination = new URL(stored); } catch { throw erasureError('external_scope'); }
        const number = /\/-\/issues\/([1-9][0-9]{0,14})$/.exec(destination.pathname)?.[1];
        if (!sameOrigin(destination) || !number) throw erasureError('external_scope');
        const access = erasureToken;
        try {
          const details = await call('GET', '', { access });
          const repository = new URL(details.web_url);
          if (!sameOrigin(repository) || destination.pathname !== `${repository.pathname.replace(/\/$/, '')}/-/issues/${number}`) {
            throw erasureError('external_scope');
          }
          if (Math.max(details.permissions?.project_access?.access_level || 0, details.permissions?.group_access?.access_level || 0) < 40) {
            throw erasureError('external_permission');
          }
          const path = `/issues/${number}`;
          const issue = await call('GET', path, { access }).catch((error) => {
            if (error.status === 404) return null;
            throw error;
          });
          if (!issue) {
            if (attachmentsChecked) return true;
            throw erasureError('external_missing_issue');
          }
          if (issue.iid !== Number(number) || issue.web_url !== stored || !isFeedbackExport(issue.description, id, issue.labels || [])) {
            throw erasureError('external_origin');
          }
          const uploads = legacyUploads(issue.description, id, verifyOrigin, legacyAttempts);
          if (!uploads) throw erasureError('external_uploads_unknown');
          if (uploads.length) {
            const service = await request('GET', new URL(`${url}/api/v4/version`), { access });
            const [, major, minor] = /^(\d+)\.(\d+)\./.exec(service.version) || [];
            if (!major || Number(major) < 17 || (Number(major) === 17 && Number(minor) < 4)) throw erasureError('external_uploads_unsupported');
          }
          for (const upload of uploads) {
            try {
              if ((await call('DELETE', upload, { access, raw: true })).status !== 204) throw erasureError('external_retry');
            } catch (error) {
              // 지원 버전에서 삭제가 404여도 파일을 읽을 수 있으면 삭제가 확인되지 않았습니다.
              if (error.status !== 404) throw error;
              const existing = await call('GET', upload, { access, raw: true }).catch((readError) => {
                if (readError.status === 404) return null;
                throw readError;
              });
              if (existing) {
                await existing.body?.cancel();
                throw erasureError('external_retry');
              }
            }
          }
          recordAttachmentsChecked();
          if ((await call('DELETE', path, { access, raw: true })).status !== 204) throw erasureError('external_retry');
          return true;
        } catch (error) {
          if (error.code) throw error;
          throw erasureError([401, 403].includes(error.status) ? 'external_permission' : 'external_retry');
        }
      },
    } : {}),
    // updatedAfter(ISO) 이후 바뀐, 닫힌 개선 요청 이슈의 iid 모음(많아야 5쪽)
    async closedIids(updatedAfter) {
      const iids = new Set();
      for (const label of FEEDBACK_LABELS) {
        for (let page = 1; page <= 5; page += 1) {
          const list = await call('GET', '/issues', { query: { labels: label, state: 'closed', updated_after: updatedAfter, per_page: 100, page } });
          for (const i of Array.isArray(list) ? list : []) if (Number.isInteger(i.iid)) iids.add(i.iid);
          if (!Array.isArray(list) || list.length < 100) break;
        }
      }
      return iids;
    },
  };
}
