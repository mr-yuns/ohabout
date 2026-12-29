import { t } from '../core/i18n/index.mjs';
// 링크가 Jira 티켓, Confluence 문서, GitLab MR·이슈·커밋 주소 모양인지 알아봅니다.
// 주소에서 알 수 있는 정보만 씁니다(이 앱은 그 서비스에 로그인해 있지 않아 제목·상태는 가져오지 않음).
// 특정 회사 주소를 정해 두지 않고 주소의 모양으로만 판단합니다.

const dec = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); } };

/**
 * @returns {null | { service: 'jira'|'confluence'|'gitlab', type: string, label: string, title: string, detail: string, host: string }}
 *  label: 종류 이름(예: "Jira 티켓"), title: 눈에 띄게 보여 줄 값(티켓 키, "!12" 등), detail: 덧붙임(프로젝트, 문서 제목 등)
 */
export function linkKind(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.host;
  const path = u.pathname.replace(/(?<!\/)\/+$/, '');

  // Jira 티켓: …/browse/KEY-123 (서버·클라우드 공통)
  let m = /\/browse\/([A-Z][A-Z0-9_]{1,19}-\d{1,9})$/.exec(path);
  if (m) return { service: 'jira', type: 'ticket', label: t('main.linkKind.jiraTicket'), title: m[1], detail: t('main.linkKind.project', { project: m[1].replace(/-\d+$/, '') }), host };
  // Jira 보드·백로그에서 고른 티켓: …?selectedIssue=KEY-123
  const picked = u.searchParams.get('selectedIssue');
  if (picked && /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/.test(picked) && /\/(boards?|backlog|projects)\b/.test(path)) {
    return { service: 'jira', type: 'ticket', label: t('main.linkKind.jiraTicket'), title: picked, detail: t('main.linkKind.project', { project: picked.replace(/-\d+$/, '') }), host };
  }

  // Confluence 문서: …/wiki/spaces/KEY/pages/123456/제목, …/spaces/KEY/pages/123456, …/display/KEY/제목, …/pages/viewpage.action?pageId=123
  m = /\/spaces\/([^/]+)\/pages\/(\d+)(?:\/([^/]+))?$/.exec(path);
  if (m) return { service: 'confluence', type: 'page', label: t('main.linkKind.confluencePage'), title: m[3] ? dec(m[3]) : t('main.linkKind.page', { id: m[2] }), detail: t('main.linkKind.space', { space: dec(m[1]) }), host };
  m = /\/display\/([^/]+)\/([^/]+)$/.exec(path);
  if (m) return { service: 'confluence', type: 'page', label: t('main.linkKind.confluencePage'), title: dec(m[2]), detail: t('main.linkKind.space', { space: dec(m[1]) }), host };
  if (/\/pages\/viewpage\.action$/.test(path) && /^\d+$/.test(u.searchParams.get('pageId') || '')) {
    return { service: 'confluence', type: 'page', label: t('main.linkKind.confluencePage'), title: t('main.linkKind.page', { id: u.searchParams.get('pageId') }), detail: '', host };
  }

  // GitLab: …/그룹/프로젝트/-/merge_requests/12, /-/issues/34, /-/commit/<해시> ("/-/" 가 GitLab 주소의 표시입니다)
  m = /^\/(.+?)\/-\/(merge_requests|issues|commit)\/([^/]+)/.exec(path);
  if (m) {
    const project = dec(m[1]);
    if (m[2] === 'merge_requests' && /^\d+$/.test(m[3])) return { service: 'gitlab', type: 'mr', label: 'GitLab MR', title: `!${m[3]}`, detail: project, host };
    if (m[2] === 'issues' && /^\d+$/.test(m[3])) return { service: 'gitlab', type: 'issue', label: t('main.linkKind.gitlabIssue'), title: `#${m[3]}`, detail: project, host };
    if (m[2] === 'commit' && /^[0-9a-f]{7,40}$/i.test(m[3])) return { service: 'gitlab', type: 'commit', label: t('main.linkKind.gitlabCommit'), title: m[3].slice(0, 8).toLowerCase(), detail: project, host };
  }
  return null;
}
