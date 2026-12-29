// 웹훅·서비스 봇 카드(core/hookPresets)의 시험 자료: 대표 이벤트마다 입력과 "지금(4.3 전)의 한국어 글".
// 한국어 글(KO)은 번역 칸을 넣기 전의 코드가 만든 글을 그대로 적은 것이라, 늘 이 글이어야 해요(옛 앱·찾기·AI 맥락이 text 를 읽음).
import { toMessage } from '../../core/hookPresets/events.mjs';
import { calendarEventText, gmailEventText } from '../../core/hookPresets/google.mjs';
import { ghClassify, ghConflictEvent, ghEventText } from '../../core/hookPresets/github.mjs';
import { glClassify, glConflictEvent, glEventText } from '../../core/hookPresets/gitlab.mjs';
import { jiraClassify, jiraEventText } from '../../core/hookPresets/jira.mjs';
import { slackEventText } from '../../core/hookPresets/slack.mjs';

const ghUser = { id: 7, login: 'mona' };
const ghRepo = { full_name: 'acme/api', private: true, default_branch: 'main' };
const ghBase = { repository: ghRepo, sender: ghUser, installation: { id: 3 } };
const pr = { number: 12, title: 'Fix login', html_url: 'https://github.com/acme/api/pull/12', user: ghUser, head: { ref: 'fix/login' }, base: { ref: 'main' }, body: 'details' };
const issue = { number: 5, title: 'Crash on start', html_url: 'https://github.com/acme/api/issues/5', user: ghUser, body: 'it crashes' };
const glProject = { path_with_namespace: 'team/app', web_url: 'https://gitlab.com/team/app' };
const glUser = { id: 9, name: 'Kim', username: 'kim' };
const mr = { iid: 4, title: 'Add search', url: 'https://gitlab.com/team/app/-/merge_requests/4', source_branch: 'feat/search', target_branch: 'main', action: 'open' };
const jiraIssue = (o = {}) => ({
  key: 'OPS-7', id: '10007', self: 'https://acme.atlassian.net/rest/api/2/issue/10007',
  fields: { summary: 'Disk is full', issuetype: { name: 'Bug' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, assignee: { displayName: 'Lee', accountId: 'a2' }, reporter: { displayName: 'Park', accountId: 'a1' }, labels: [], ...o },
});
const jiraBase = { user: { displayName: 'Park', accountId: 'a1' }, issue: jiraIssue() };

const gh = (name, b) => ({ ...ghBase, ...b, name });
const ghEv = (name, b) => ghClassify(name, { ...ghBase, ...b });
const glEv = (b) => glClassify({ project: glProject, user: glUser, ...b }, { host: 'gitlab.com' })[0];
const jiraEv = (b, i = 0) => jiraClassify({ ...jiraBase, ...b }, { host: 'acme.atlassian.net', site: 'https://acme.atlassian.net' })[i];
const slackEv = { event: 'message', channel: 'C01', channelName: 'dev', text: 'deploy is ready', sender: { name: 'Choi' }, url: 'https://acme.slack.com/archives/C01/p1' };
const mail = { from: 'Boss <boss@acme.com>', to: 'me@acme.com', subject: 'Budget review', date: 'Mon, 1 Dec 2025 10:00:00 +0900', body: 'secret body', attachments: [], threadId: 'abc123' };
const START = '2026-12-03T01:00:00Z';
const calEv = { summary: 'Weekly sync', start: { dateTime: START }, htmlLink: 'https://calendar.google.com/event?eid=1', attendees: [], organizer: { displayName: 'Lee' } };

/** 웹훅이 오면 올리는 글(toMessage): 프리셋 × 대표 이벤트 */
export const HOOK_CASES = [
  ['gh.pr.opened', { source: 'github' }, { 'x-github-event': 'pull_request' }, { ...ghBase, action: 'opened', pull_request: pr }],
  ['gh.pr.review_requested', { source: 'github' }, { 'x-github-event': 'pull_request' }, { ...ghBase, action: 'review_requested', pull_request: pr, requested_reviewer: { login: 'lee' } }],
  ['gh.pr.merged', { source: 'github' }, { 'x-github-event': 'pull_request' }, { ...ghBase, action: 'closed', pull_request: { ...pr, merged: true } }],
  ['gh.pr.opened.link-only', { source: 'github', share: ['link'] }, { 'x-github-event': 'pull_request' }, { ...ghBase, action: 'opened', pull_request: pr }],
  ['gh.pr.opened.no-sender', { source: 'github' }, { 'x-github-event': 'pull_request' }, { repository: ghRepo, action: 'opened', pull_request: { number: 3, title: 'T', base: {} } }],
  ['gh.issue.assigned', { source: 'github' }, { 'x-github-event': 'issues' }, { ...ghBase, action: 'assigned', issue, assignee: { login: 'lee' } }],
  ['gh.issue.opened', { source: 'github' }, { 'x-github-event': 'issues' }, { ...ghBase, action: 'opened', issue }],
  ['gh.issue.closed', { source: 'github', share: [] }, { 'x-github-event': 'issues' }, { ...ghBase, action: 'closed', issue }],
  ['gh.workflow.failed', { source: 'github' }, { 'x-github-event': 'workflow_run' }, { ...ghBase, action: 'completed', workflow_run: { conclusion: 'failure', name: 'CI', head_branch: 'main', html_url: 'https://github.com/acme/api/actions/runs/1' } }],
  ['gh.workflow.failed.bare', { source: 'github', share: [] }, { 'x-github-event': 'workflow_run' }, { ...ghBase, action: 'completed', workflow_run: { conclusion: 'failure', name: 'CI' } }],
  ['gl.mr.open', { source: 'gitlab' }, {}, { project: glProject, user: glUser, object_kind: 'merge_request', object_attributes: mr }],
  ['gl.mr.merge', { source: 'gitlab' }, {}, { project: glProject, user: glUser, object_kind: 'merge_request', object_attributes: { ...mr, action: 'merge' } }],
  ['gl.mr.approval', { source: 'gitlab' }, {}, { project: glProject, user: glUser, object_kind: 'merge_request', object_attributes: { ...mr, action: 'approval' } }],
  ['gl.mr.reviewers', { source: 'gitlab' }, {}, { project: glProject, user: glUser, object_kind: 'merge_request', object_attributes: { ...mr, action: 'update' }, changes: { reviewers: { previous: [], current: [{ id: 2, name: 'Han' }, { id: 3, username: 'seo' }] } } }],
  ['gl.mr.reviewers.hidden', { source: 'gitlab', share: ['title'] }, {}, { project: glProject, user: glUser, object_kind: 'merge_request', object_attributes: { ...mr, action: 'update' }, changes: { reviewers: { previous: [], current: [{ id: 2, name: 'Han' }] } } }],
  ['gl.pipeline.failed', { source: 'gitlab' }, {}, { project: glProject, object_kind: 'pipeline', object_attributes: { id: 88, status: 'failed', ref: 'main' }, merge_request: { iid: 4, title: 'Add search' } }],
  ['gl.pipeline.failed.bare', { source: 'gitlab', share: [] }, {}, { project: glProject, object_kind: 'pipeline', object_attributes: { id: 89, status: 'failed' } }],
  ['gl.note.mr', { source: 'gitlab' }, {}, { project: glProject, user: glUser, object_kind: 'note', object_attributes: { noteable_type: 'MergeRequest', url: 'https://gitlab.com/team/app/-/merge_requests/4#note_1' }, merge_request: { iid: 4, title: 'Add search' } }],
  ['gl.issue.close', { source: 'gitlab' }, {}, { project: glProject, user: glUser, object_kind: 'issue', object_attributes: { iid: 6, title: 'Bug', action: 'close', url: 'https://gitlab.com/team/app/-/issues/6' } }],
  ['jira.created', { source: 'jira' }, {}, { ...jiraBase, webhookEvent: 'jira:issue_created' }],
  ['jira.created.unassigned', { source: 'jira' }, {}, { user: jiraBase.user, issue: jiraIssue({ assignee: null }), webhookEvent: 'jira:issue_created' }],
  ['jira.created.no-people', { source: 'jira', share: ['title', 'link'] }, {}, { ...jiraBase, webhookEvent: 'jira:issue_created' }],
  ['jira.status', { source: 'jira' }, {}, { ...jiraBase, webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] } }],
  ['jira.assignee', { source: 'jira' }, {}, { ...jiraBase, webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'assignee', fromString: null, toString: 'Lee' }] } }],
  ['jira.assignee.no-people', { source: 'jira', share: ['title'] }, {}, { ...jiraBase, webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'assignee', fromString: 'Lee', toString: 'Kim' }] } }],
  ['jira.comment', { source: 'jira' }, {}, { ...jiraBase, webhookEvent: 'comment_created', comment: { author: { displayName: 'Han' } } }],
  ['generic', { source: 'generic' }, {}, { text: 'build finished\nall green', thread: 'ci' }],
].map(([id, hook, headers, body]) => ({ id, hook, headers, body, card: () => toMessage(hook, headers, body) }));

/** 그대로 올리기 문장(rawText): 공급자 × 대표 이벤트. card() → { rawText, rawL10n? } */
export const EVENT_CASES = [
  ['gh.issue.opened', () => ghEventText(ghEv('issues', { action: 'opened', issue }))],
  ['gh.pr.opened', () => ghEventText(ghEv('pull_request', { action: 'opened', pull_request: pr }))],
  ['gh.pr.merged', () => ghEventText(ghEv('pull_request', { action: 'closed', pull_request: { ...pr, merged: true } }))],
  ['gh.comment', () => ghEventText(ghEv('issue_comment', { action: 'created', issue, comment: { id: 99, body: 'hi', html_url: 'https://github.com/acme/api/issues/5#c1' } }))],
  ['gh.push', () => ghEventText(ghEv('push', { ref: 'refs/heads/main', after: 'abc', commits: [{ message: 'one' }], compare: 'https://github.com/acme/api/compare/a...b' }))],
  ['gh.tag', () => ghEventText(ghEv('push', { ref: 'refs/tags/v1.2', after: 'abc', compare: 'https://github.com/acme/api/compare/a...b' }))],
  ['gh.release', () => ghEventText(ghEv('release', { action: 'published', release: { tag_name: 'v1.2', name: 'Big one', html_url: 'https://github.com/acme/api/releases/v1.2' } }))],
  ['gh.ci.failed.pr', () => ghEventText(ghEv('check_suite', { action: 'completed', check_suite: { conclusion: 'failure', head_branch: 'fix/login', app: { name: 'Actions' }, pull_requests: [{ number: 12 }] } }))],
  ['gh.ci.passed.branch', () => ghEventText(ghEv('check_suite', { action: 'completed', check_suite: { conclusion: 'success', head_branch: 'main', app: { name: 'Actions' } } }))],
  ['gh.workflow', () => ghEventText(ghEv('workflow_run', { action: 'completed', workflow_run: { name: 'CI', conclusion: 'failure', head_branch: 'main', html_url: 'https://github.com/acme/api/actions/runs/1' } }))],
  ['gh.deploy.ok', () => ghEventText(ghEv('deployment_status', { deployment_status: { state: 'success', environment: 'prod', target_url: 'https://acme.example/prod' }, deployment: { ref: 'main' } }))],
  ['gh.security', () => ghEventText(ghEv('dependabot_alert', { action: 'created', alert: { number: 4, security_advisory: { summary: 'Bad package' }, html_url: 'https://github.com/acme/api/security/dependabot/4' } }))],
  ['gh.label', () => ghEventText(ghEv('issues', { action: 'labeled', issue, label: { name: 'urgent' } }))],
  ['gh.conflict', () => ghEventText(ghConflictEvent({ repo: 'acme/api', number: 12, title: 'Fix login', url: 'https://github.com/acme/api/pull/12', installation: 3 }))],
  ['gh.sender.none', () => ghEventText({ ...ghEv('issues', { action: 'closed', issue }), sender: null })],
  ['gl.mr.opened', () => glEventText(glEv({ object_kind: 'merge_request', object_attributes: mr }))],
  ['gl.mr.merged', () => glEventText(glEv({ object_kind: 'merge_request', object_attributes: { ...mr, action: 'merge' } }))],
  ['gl.tag', () => glEventText(glEv({ object_kind: 'tag_push', ref: 'refs/tags/v2', after: 'abc', checkout_sha: 'abc' }))],
  ['gl.release', () => glEventText(glEv({ object_kind: 'release', action: 'create', tag: 'v2', name: 'Two', url: 'https://gitlab.com/team/app/-/releases/v2' }))],
  ['gl.pipeline.failed', () => glEventText(glEv({ object_kind: 'pipeline', object_attributes: { id: 88, status: 'failed', ref: 'main' } }))],
  ['gl.pipeline.mr', () => glEventText(glEv({ object_kind: 'pipeline', object_attributes: { id: 88, status: 'success', ref: 'feat' }, merge_request: { iid: 4, title: 'Add search' } }))],
  ['gl.deploy', () => glEventText(glEv({ object_kind: 'deployment', status: 'success', environment: 'prod', ref: 'main', deployable_url: 'https://gitlab.com/team/app/-/jobs/1' }))],
  ['gl.security', () => glEventText(glEv({ object_kind: 'build', build_status: 'failed', build_name: 'sast scan', build_stage: 'test', ref: 'main', build_id: 5 }))],
  ['gl.comment', () => glEventText(glEv({ object_kind: 'note', object_attributes: { id: 3, note: 'hello', noteable_type: 'Issue', url: 'https://gitlab.com/team/app/-/issues/6#note_3' }, issue: { iid: 6, title: 'Bug' } }))],
  ['gl.conflict', () => glEventText(glConflictEvent({ repo: 'team/app', number: 4, title: 'Add search', url: 'https://gitlab.com/team/app/-/merge_requests/4' }))],
  ['jira.opened', () => jiraEventText(jiraEv({ webhookEvent: 'jira:issue_created' }))],
  ['jira.transitioned', () => jiraEventText(jiraEv({ webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] } }))],
  ['jira.transitioned.blank', () => jiraEventText(jiraEv({ webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'status', fromString: '', toString: '' }] } }))],
  ['jira.label', () => jiraEventText(jiraEv({ webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'labels', fromString: '', toString: 'ops' }] } }))],
  ['jira.updated', () => jiraEventText(jiraEv({ webhookEvent: 'jira:issue_updated', changelog: { items: [{ field: 'priority' }] } }))],
  ['jira.comment', () => jiraEventText(jiraEv({ webhookEvent: 'comment_created', comment: { id: '5', body: 'hi', author: { displayName: 'Han', accountId: 'a3' } } }))],
  ['slack.channel', () => slackEventText(slackEv)],
  ['slack.channel-id', () => slackEventText({ ...slackEv, channelName: '', sender: null, url: '' })],
  ['gmail', () => gmailEventText(mail)],
  ['gmail.nosubject', () => gmailEventText({ ...mail, subject: '', threadId: '' })],
  ['cal.soon', () => calendarEventText(calEv, { kind: 'soon', tz: 'Asia/Seoul', minutes: 10 })],
  ['cal.soon.noMinutes', () => calendarEventText(calEv, { kind: 'soon', tz: 'Asia/Seoul' })],
  ['cal.invite', () => calendarEventText({ ...calEv, summary: '' }, { kind: 'invite', tz: 'Asia/Seoul' })],
  ['cal.allday', () => calendarEventText({ ...calEv, start: { date: '2026-12-25' } }, { kind: 'invite', tz: 'Asia/Seoul' })],
  ['cal.nostart', () => calendarEventText({ ...calEv, start: {}, htmlLink: '' }, { kind: 'invite', tz: 'Asia/Seoul' })],
  ['cal.newyork', () => calendarEventText(calEv, { kind: 'soon', tz: 'America/New_York', minutes: 5 })],
].map(([id, card]) => ({ id, card }));
