// 출처별 웹훅 본문을 대화에 올릴 짧은 메시지로 바꿉니다(docs/e2ee-design.md "서비스 봇", 서비스 봇 설계안 4·4.1절).
// 방 핵심의 프리셋이에요: 방 서버(server/src/hookPresets/events.mjs, 같은 사본)가 서비스 봇 받기 주소의 이벤트 거르기에, 서비스 봇 실행 Mac 이
// "그대로 올리기"에, 옛 ohabout 연결(hooks/)이 알림 글에 함께 써요. 다른 모듈을 가져오지 않는 순수 함수만 둬요.
// 돌려주는 값: { event, key, text } 또는 null(다루지 않는 이벤트·거른 이벤트).
//   event  이 파일이 붙인 이벤트 이름(설정의 events 로 고를 때 씀. 아래 EVENTS)
//   key    스레드 기준(같은 key 의 알림은 한 스레드에 답글로). null 이면 늘 새 메시지
//   text   올릴 글. 제목·상태·누가·링크만 싣고, 이슈·MR 설명이나 코멘트 본문은 싣지 않습니다(민감 정보가 대화로 새지 않게).
// 외부에서 온 글은 정리합니다: 보이지 않는 글자·줄바꿈을 빼고 길이를 자르며, @ 가 ohabout 구성원을 부르지 않게 하고, 링크는 https 만 싣습니다.

export const EVENTS = {
  github: ['pull_request.opened', 'pull_request.closed', 'pull_request.merged', 'pull_request.reopened', 'pull_request.review_requested', 'pull_request.ready_for_review',
    'issues.opened', 'issues.closed', 'issues.reopened', 'issues.assigned', 'workflow_run.failed'],
  gitlab: ['merge_request.open', 'merge_request.close', 'merge_request.merge', 'merge_request.reopen', 'merge_request.approved', 'merge_request.reviewers',
    'pipeline.failed', 'note.merge_request', 'note.issue', 'issue.open', 'issue.close', 'issue.reopen'],
  jira: ['issue_created', 'issue_status', 'issue_assignee', 'comment_created'],
  generic: ['generic'],
};

const ZW = '​';
/** 외부 글 한 줄: 제어·서식 글자와 줄바꿈을 빼고, @ 뒤에 폭 없는 공백을 넣어 멘션이 되지 않게 하고, 마크다운 링크·주소·줄 머리 서식을 끊고, max 자로 자릅니다. */
export function clean(value, max = 120) {
  const s = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/@(?=\S)/g, `@${ZW}`)
    .replace(/\]\(/g, '] (') // 외부 글이 마크다운 링크([글](주소))를 만들지 못하게
    .replace(/:\/\//g, `:/${ZW}/`) // 제목 속 주소가 링크가 되지 않게(링크는 link() 를 거친 https 만)
    .replace(/^(?=[#>`*+\-|~=_]|\d+[.)])/, ZW); // 줄 머리의 기호가 제목·인용·목록·코드 서식이 되지 않게
  return [...s].length > max ? `${[...s].slice(0, max - 1).join('')}…` : s;
}
/** https 주소만 그대로, 아니면 빈 값 */
export function link(value) {
  try {
    const u = new URL(String(value ?? ''));
    return u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}
const lines = (...parts) => parts.filter(Boolean).map((p) => p.trimEnd()).join('\n');
// 공유 항목(설정의 share): 'title'(이슈·MR 제목), 'link'(주소), 'people'(사람 이름). 빠진 항목은 메시지에 싣지 않습니다.
// toMessage 가 연결마다 정하고 같은 호출 안에서만 씁니다(동기 호출이라 다른 연결과 겹치지 않음).
export const SHARE_FIELDS = ['title', 'link', 'people'];
let share = new Set(SHARE_FIELDS);
const who = (name) => (share.has('people') && name ? clean(name, 40) : '');
const by = (name) => (who(name) ? `${who(name)} 님이 ` : ''); // "○○ 님이 열었어요" 또는 "열었어요"
const after = (name) => (who(name) ? ` · ${who(name)}` : '');
const title = (value) => (share.has('title') ? clean(value) : '');
const href = (value) => (share.has('link') ? link(value) : '');

// ---------- 깃헙(X-GitHub-Event)

const GH_PR = { opened: '열었어요', closed: '닫았어요', merged: '병합했어요', reopened: '다시 열었어요', review_requested: '리뷰를 요청했어요', ready_for_review: '리뷰 준비가 됐어요' };
const GH_ISSUE = { opened: '열었어요', closed: '닫았어요', reopened: '다시 열었어요', assigned: '담당자를 정했어요' };

// 스레드 기준과 거르기에는 자르지 않은 원래 이름을 씁니다(모양만 확인). 보이는 글에는 정리한 이름을 씁니다.
const GH_REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const GL_PATH = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,20}$/;
function github(name, b) {
  const id = String(b?.repository?.full_name ?? '');
  if (!GH_REPO.test(id)) return null;
  const out = githubEvent(name, b, id, clean(id, 100));
  return out && { ...out, project: id };
}
function githubEvent(name, b, id, repo) {
  if (name === 'pull_request') {
    const pr = b.pull_request || {};
    const action = b.action === 'closed' && pr.merged ? 'merged' : b.action;
    if (!GH_PR[action] || !Number.isSafeInteger(pr.number)) return null;
    const reviewer = action === 'review_requested' ? who(b.requested_reviewer?.login || b.requested_team?.name) : '';
    return {
      event: `pull_request.${action}`, key: `github:${id}#${pr.number}`,
      text: lines(`🔀 ${repo}#${pr.number} ${title(pr.title)}`, `${by(b.sender?.login)}${GH_PR[action]}${reviewer ? ` · 리뷰어 ${reviewer}` : ''}${pr.base?.ref ? ` · → ${clean(pr.base.ref, 60)}` : ''}`, href(pr.html_url)),
    };
  }
  if (name === 'issues') {
    const issue = b.issue || {};
    if (!GH_ISSUE[b.action] || !Number.isSafeInteger(issue.number)) return null;
    const assignee = b.action === 'assigned' ? who(b.assignee?.login) : '';
    return {
      event: `issues.${b.action}`, key: `github:${id}#${issue.number}`,
      text: lines(`📌 ${repo}#${issue.number} ${title(issue.title)}`, `${by(b.sender?.login)}${GH_ISSUE[b.action]}${assignee ? ` · 담당 ${assignee}` : ''}`, href(issue.html_url)),
    };
  }
  if (name === 'workflow_run') {
    const run = b.workflow_run || {};
    if (b.action !== 'completed' || run.conclusion !== 'failure') return null;
    const pr = Array.isArray(run.pull_requests) ? run.pull_requests.find((p) => Number.isSafeInteger(p?.number)) : null;
    return {
      event: 'workflow_run.failed', key: pr ? `github:${repo}#${pr.number}` : null, branch: String(run.head_branch || ''),
      text: lines(`❌ ${repo} ${clean(run.name, 60)} 실패${run.head_branch ? ` · ${clean(run.head_branch, 60)}` : ''}`, href(run.html_url)),
    };
  }
  return null;
}

// ---------- 깃랩(object_kind)

const GL_MR = { open: '열었어요', close: '닫았어요', merge: '병합했어요', reopen: '다시 열었어요', approved: '승인했어요' };
const GL_ISSUE = { open: '열었어요', close: '닫았어요', reopen: '다시 열었어요' };

function gitlab(b) {
  const id = String(b?.project?.path_with_namespace ?? '');
  if (id.length > 255 || !GL_PATH.test(id)) return null;
  const out = gitlabEvent(b, id, clean(id, 120));
  return out && { ...out, project: id };
}
function gitlabEvent(b, id, project) {
  const a = b.object_attributes || {};
  const actor = by(b.user?.name || b.user?.username);
  if (b.object_kind === 'merge_request') {
    if (!Number.isSafeInteger(a.iid)) return null;
    const key = `gitlab:${id}!${a.iid}`;
    const head = `🔀 ${project}!${a.iid} ${title(a.title)}`;
    const action = a.action === 'approval' ? 'approved' : a.action;
    if (GL_MR[action]) return { event: `merge_request.${action}`, key, text: lines(head, `${actor}${GL_MR[action]}${action === 'open' && a.target_branch ? ` · → ${clean(a.target_branch, 60)}` : ''}`, href(a.url)) };
    // 리뷰어가 새로 지정된 수정만 알립니다(다른 수정은 너무 잦음).
    const before = new Set((b.changes?.reviewers?.previous || []).map((r) => r?.id));
    const added = (b.changes?.reviewers?.current || []).filter((r) => r && !before.has(r.id));
    const names = added.map((r) => who(r.name || r.username)).filter(Boolean);
    if (action === 'update' && added.length) return { event: 'merge_request.reviewers', key, text: lines(head, names.length ? `리뷰어 지정 · ${names.join(', ')}` : '리뷰어를 지정했어요', href(a.url)) };
    return null;
  }
  if (b.object_kind === 'pipeline') {
    if (a.status !== 'failed' || !Number.isSafeInteger(a.id)) return null;
    const mr = Number.isSafeInteger(b.merge_request?.iid) ? b.merge_request : null;
    const url = href(b.project?.web_url) ? `${href(b.project.web_url).replace(/\/$/, '')}/-/pipelines/${a.id}` : '';
    return {
      event: 'pipeline.failed', key: mr ? `gitlab:${id}!${mr.iid}` : null, branch: String(a.ref || ''),
      text: lines(`❌ ${project} 파이프라인 #${a.id} 실패${a.ref ? ` · ${clean(a.ref, 60)}` : ''}`, mr ? `!${mr.iid} ${title(mr.title)}`.trim() : '', url),
    };
  }
  if (b.object_kind === 'note') {
    const target = a.noteable_type === 'MergeRequest' ? ['merge_request', b.merge_request, '!'] : a.noteable_type === 'Issue' ? ['issue', b.issue, '#'] : null;
    if (!target || !Number.isSafeInteger(target[1]?.iid)) return null;
    return {
      event: `note.${target[0]}`, key: `gitlab:${id}${target[2]}${target[1].iid}`,
      text: lines(`💬 ${project}${target[2]}${target[1].iid} ${title(target[1].title)}`, `${actor}코멘트를 남겼어요`, href(a.url)),
    };
  }
  if (b.object_kind === 'issue') {
    if (!GL_ISSUE[a.action] || !Number.isSafeInteger(a.iid)) return null;
    return { event: `issue.${a.action}`, key: `gitlab:${id}#${a.iid}`, text: lines(`📌 ${project}#${a.iid} ${title(a.title)}`, `${actor}${GL_ISSUE[a.action]}`, href(a.url)) };
  }
  return null;
}

// ---------- 지라 Cloud(webhookEvent)

// 이슈 주소: 본문의 issue.self(https://<사이트>/rest/api/…)에서 사이트를 뽑아 /browse/<키> 를 만듭니다.
function browse(issue) {
  const self = link(issue?.self);
  const key = String(issue?.key || '');
  return self && /^[A-Z][A-Z0-9_]+-\d+$/.test(key) ? `${new URL(self).origin}/browse/${key}` : '';
}

function jira(b) {
  const issue = b?.issue;
  const key = String(issue?.key || '');
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return null;
  const f = issue.fields || {};
  const head = `📋 ${key}${f.issuetype?.name ? ` [${clean(f.issuetype.name, 20)}]` : ''} ${title(f.summary)}`;
  const url = share.has('link') ? browse(issue) : '';
  const thread = `jira:${key}`;
  const project = key.split('-')[0];
  if (b.webhookEvent === 'jira:issue_created') {
    return { event: 'issue_created', key: thread, project, text: lines(head, `${by(b.user?.displayName)}만들었어요${share.has('people') ? ` · 담당 ${who(f.assignee?.displayName) || '없음'}` : ''} · 상태 ${clean(f.status?.name, 30) || '-'}`, url) };
  }
  if (b.webhookEvent === 'jira:issue_updated') {
    const items = Array.isArray(b.changelog?.items) ? b.changelog.items : [];
    const status = items.find((i) => i?.field === 'status');
    if (status) return { event: 'issue_status', key: thread, project, text: lines(head, `상태 ${clean(status.fromString, 30) || '-'} → ${clean(status.toString, 30) || '-'}${after(b.user?.displayName)}`, url) };
    const assignee = items.find((i) => i?.field === 'assignee');
    if (assignee) return { event: 'issue_assignee', key: thread, project, text: lines(head, share.has('people') ? `담당 ${who(assignee.fromString) || '없음'} → ${who(assignee.toString) || '없음'}${after(b.user?.displayName)}` : '담당자가 바뀌었어요', url) };
    return null;
  }
  if (b.webhookEvent === 'comment_created') {
    return { event: 'comment_created', key: thread, project, text: lines(head, `${by(b.comment?.author?.displayName)}코멘트를 남겼어요`, url) };
  }
  return null;
}

// ---------- 범용({ text, thread? })

function generic(b) {
  const text = String(b?.text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => clean(l, 500)).join('\n').trim().slice(0, 3000);
  if (!text) return null;
  const thread = clean(b.thread, 80);
  return { event: 'generic', key: thread ? `generic:${thread}` : null, text };
}

/**
 * 거르기 전의 분류: { event, key, text, project?, branch? } 또는 null(다루지 않는 이벤트). 방 서버가 이벤트·프로젝트·브랜치로 거를 때 써요.
 * @param {{ source: string, share?: string[] }} hook 연결 설정(share 가 없으면 모두 공유)
 * @param {Record<string, string>} headers 소문자 이름의 요청 헤더
 * @param {any} body JSON 으로 푼 본문
 */
export function classify(hook, headers, body) {
  share = new Set(hook.share ?? SHARE_FIELDS);
  return hook.source === 'github' ? github(String(headers['x-github-event'] || ''), body)
    : hook.source === 'gitlab' ? gitlab(body)
      : hook.source === 'jira' ? jira(body)
        : hook.source === 'generic' ? generic(body) : null;
}

/**
 * @param {{ source: string, share?: string[], events?: string[], projects?: string[], branches?: string[] }} hook 연결 설정(share 가 없으면 모두 공유: 시험용)
 * @param {Record<string, string>} headers 소문자 이름의 요청 헤더
 * @param {any} body JSON 으로 푼 본문
 */
export function toMessage(hook, headers, body) {
  const out = classify(hook, headers, body);
  if (!out) return null;
  if (hook.events?.length && !hook.events.includes(out.event)) return null;
  // projects: 지라 프로젝트 키, 깃랩 프로젝트 경로, 깃헙 저장소(범용 받기는 거르지 않음).
  if (hook.projects?.length && hook.source !== 'generic') {
    if (!hook.projects.includes(out.project)) return null;
  }
  // branches: 실패 알림(파이프라인·워크플로)을 그 브랜치의 것만 받습니다.
  if (hook.branches?.length && out.branch !== undefined && !hook.branches.includes(out.branch)) return null;
  return { event: out.event, key: out.key, text: out.text };
}
