// GitHub 앱 연결(서비스 봇 설계안 4.2·4.3 GitHub, 9절 PR 9)의 이벤트 이름표·부르기 읽기·규칙 거르기. 방 핵심의 순수 함수만 둬요.
// 방 서버(server/src/hookPresets/github.mjs, 같은 사본: app/test/hookPresets.test.mjs 가 견줌)가 받기·거르기에, Mac·폰 화면이 규칙 시트·문장에 함께 써요.
//
//   GH_GROUPS        규칙 시트의 이벤트 묶음 13개(목업 10). 트리거 events.groups 에 묶음 id 를 적어요.
//   ghClassify       GitHub 웹훅(X-GitHub-Event + 본문) → ohabout 이벤트 하나 { event, group, repo, number, thread, label, url, sender, … } 또는 null
//   ghCalls          부르기: 글의 `@<앱 슬러그> <핸들> 할 말`(코드 블록·인용 안은 무시, 핸들 대소문자 무시, 같은 봇은 한 번) · 라벨 `ohabout:<핸들>`
//   cleanGhRule      트리거 events 모양(서버 cleanEvents 가 씀): { groups, repos, branches, labels, workflows, environments, securityKinds,
//                    excludeDrafts(기본 켬), skipOwn("내 행동 빼기", 기본 켬), anyone(공개 저장소에서도 누구 글이든, 기본 끔), reviewMine, mine, newOnly('issue'|'pr': 새 이슈·PR 가운데 하나만) }
//   ghRuleSkip       규칙 하나에 이벤트가 맞는지(맞으면 '', 아니면 까닭). 내 행동·공개 저장소 거르기는 사람 판단이 필요해 서버가 넘겨 줌
// 외부 글은 events.mjs 의 clean/link 로 정리해요(멘션·링크·서식이 새지 않게).
import { clean, hookError, link, rawCard } from './events.mjs';
import { Fence, LEAD, dropClosed, dropHidden, dropUnseen } from './seenText.mjs';

export const GH_GROUPS = [
  // hangul-ok-start: 한국어 원본 이름표(데이터): 화면은 src/lib/svcText.js 가 bots.* 사전으로 그리고 ko 값이 같은지 시험이 봐요
  { id: 'new', label: '새 이슈·PR', events: ['issue.opened', 'pr.opened', 'pr.ready'] },
  { id: 'state', label: '상태·담당', events: ['issue.closed', 'pr.closed', 'issue.assigned'] },
  { id: 'push', label: 'push·태그·릴리스', events: ['push', 'tag', 'release'] },
  { id: 'comment', label: '답글·리뷰', events: ['comment', 'review.approved', 'review.changes_requested', 'review.commented'] },
  { id: 'review_requested', label: '리뷰 요청', events: ['pr.review_requested'] },
  { id: 'label', label: '라벨', events: ['label.added'] },
  { id: 'ci_failed', label: 'CI 실패', events: ['ci.failed'] },
  { id: 'ci_passed', label: 'CI 성공', events: ['ci.passed'] },
  { id: 'workflow', label: '작업 흐름 끝', events: ['workflow.completed'] },
  { id: 'conflict', label: '병합 충돌', events: ['pr.conflict'] },
  { id: 'merged', label: '병합', events: ['pr.merged'] },
  { id: 'deploy', label: '배포', events: ['deploy.started', 'deploy.succeeded', 'deploy.failed'] },
  { id: 'security', label: '보안 알림', events: ['security.alert'] },
  // hangul-ok-end
];
export const GH_GROUP_IDS = GH_GROUPS.map((g) => g.id);
const GROUP_OF = Object.fromEntries(GH_GROUPS.flatMap((g) => g.events.map((e) => [e, g.id])));
export const ghGroupOf = (event) => GROUP_OF[event] || '';
export const ghGroupLabel = (id) => GH_GROUPS.find((g) => g.id === id)?.label || id;

/** 서비스가 알려 주는 결과(내가 일으켰어도 깨움, 설계안 4절 예외 ③) */
export const GH_REPORT_EVENTS = ['ci.failed', 'ci.passed', 'workflow.completed', 'pr.conflict', 'pr.merged', 'pr.closed', 'deploy.started', 'deploy.succeeded', 'deploy.failed', 'security.alert'];
/** 사람이 쓴 것이 아니라 GitHub 가 알려 주는 것(공개 저장소의 "부를 수 있는 사람 글만"을 보지 않음) */
const SYSTEM_EVENTS = ['pr.conflict', 'security.alert'];
/** 봇이 주인 이름으로 만든 브랜치(고리 막기 3): 이 브랜치의 push·PR 열기는 규칙에서 빼요 */
export const BOT_BRANCH_RE = /^ohabout\/sb/;

/** 앱이 청하는 권한(4.3 "앱 권한(최소)", Contents 없음) */
export const GH_PERMISSIONS = {
  metadata: 'read', issues: 'write', pull_requests: 'write', checks: 'read', actions: 'read', statuses: 'read', deployments: 'read',
  vulnerability_alerts: 'read', security_events: 'read', secret_scanning_alerts: 'read',
};
/** 앱이 구독할 웹훅(installation·installation_repositories 는 앱에 늘 와요). repository 는 저장소 이름이 바뀐 것을 바로 알려고 받아요 */
export const GH_SUBSCRIBE = ['issues', 'issue_comment', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'push', 'create', 'release',
  'check_suite', 'workflow_run', 'status', 'deployment', 'deployment_status', 'dependabot_alert', 'code_scanning_alert', 'secret_scanning_alert', 'repository'];
/** 화면에 보일 권한 칩(목업 41) */
export const GH_PERMISSION_CHIPS = ['Metadata 읽기', 'Issues 읽기·쓰기', 'Pull requests 읽기·쓰기', 'Checks·Actions 읽기', 'Deployments 읽기', '보안 알림 읽기']; // hangul-ok: 한국어 원본 이름표(데이터): 화면은 src/lib/svcText.js 가 bots.* 사전으로 그리고 ko 값이 같은지 시험이 봐요

export const GH_EVENT_LABEL = {
  // hangul-ok-start: 한국어 원본 이벤트 이름(데이터): 카드는 hooks.* 사전으로 그리고(hookCards 시험이 견줌) 에이전트 자료에도 써요
  'issue.opened': '새 이슈', 'pr.opened': '새 PR', 'pr.ready': 'PR 리뷰 준비', 'issue.closed': '이슈 닫힘', 'pr.closed': 'PR 닫힘', 'issue.assigned': '담당 지정',
  push: 'push', tag: '태그', release: '릴리스', comment: '답글', 'review.approved': '리뷰 승인', 'review.changes_requested': '변경 요청', 'review.commented': '리뷰 의견',
  'pr.review_requested': '리뷰 요청', 'label.added': '라벨', 'ci.failed': 'CI 실패', 'ci.passed': 'CI 성공', 'workflow.completed': '작업 흐름 끝',
  'pr.conflict': '병합 충돌', 'pr.merged': '병합', 'deploy.started': '배포 시작', 'deploy.succeeded': '배포 성공', 'deploy.failed': '배포 실패', 'security.alert': '보안 알림',
  // hangul-ok-end
};

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const isGhRepo = (v) => typeof v === 'string' && REPO_RE.test(v) && !v.split('/').some((p) => /^\.+$/.test(p));
const TEXT_MAX = 8000;
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const body = (v) => str(v).replace(/\r\n?/g, '\n').slice(0, TEXT_MAX);
const user = (u) => (u && (u.id != null || u.login) ? { id: str(u.id), login: str(u.login).slice(0, 100), ...(u.type === 'Bot' || /\[bot\]$/.test(str(u.login)) ? { bot: true } : {}) } : null);
const num = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);

/**
 * GitHub 앱 웹훅 하나 → ohabout 이벤트(4.2 표의 GitHub 열). 모르는 것·다루지 않는 동작은 null.
 * check_suite.completed 가 CI(실패·성공)이고, workflow_run.completed 는 "작업 흐름 끝"이에요(같은 CI 를 두 번 깨우지 않게).
 */
export function ghClassify(name, b) {
  if (!b || typeof b !== 'object') return null;
  const repo = str(b.repository?.full_name);
  if (!isGhRepo(repo)) return null;
  const base = {
    repo, private: b.repository?.private !== false, defaultBranch: str(b.repository?.default_branch) || 'main', installation: num(b.installation?.id),
    sender: user(b.sender), action: str(b.action),
  };
  const of = (event, o) => ({ ...base, event, group: GROUP_OF[event], ...o });
  const issueLike = (it, isPr) => ({
    number: num(it?.number), isPr, title: clean(it?.title, 200), url: link(it?.html_url), author: user(it?.user), draft: !!it?.draft,
    thread: `github:${repo}#${num(it?.number)}`, label: `${repo}#${num(it?.number)}`,
  });
  switch (name) {
    case 'issues': {
      const it = issueLike(b.issue, false);
      if (!it.number) return null;
      if (b.action === 'opened') return of('issue.opened', { ...it, text: body(b.issue?.body), postId: `i${repo}#${it.number}` });
      if (b.action === 'closed') return of('issue.closed', it);
      if (b.action === 'assigned') return of('issue.assigned', { ...it, assignee: user(b.assignee) });
      if (b.action === 'labeled') return of('label.added', { ...it, labelName: clean(b.label?.name, 100) });
      return null;
    }
    case 'pull_request': {
      const pr = b.pull_request;
      const it = { ...issueLike(pr, true), branch: str(pr?.head?.ref), baseBranch: str(pr?.base?.ref) };
      if (!it.number) return null;
      if (b.action === 'opened' || b.action === 'reopened') return of('pr.opened', { ...it, text: body(pr?.body), postId: `i${repo}#${it.number}` });
      if (b.action === 'ready_for_review') return of('pr.ready', it);
      if (b.action === 'closed') return pr?.merged ? of('pr.merged', it) : of('pr.closed', it);
      if (b.action === 'review_requested') return of('pr.review_requested', { ...it, reviewer: user(b.requested_reviewer), team: clean(b.requested_team?.slug, 100) });
      if (b.action === 'labeled') return of('label.added', { ...it, labelName: clean(b.label?.name, 100) });
      return null;
    }
    case 'issue_comment': {
      if (b.action !== 'created') return null;
      const it = issueLike(b.issue, !!b.issue?.pull_request);
      if (!it.number) return null;
      return of('comment', { ...it, url: link(b.comment?.html_url) || it.url, text: body(b.comment?.body), commentId: num(b.comment?.id), postId: `c${num(b.comment?.id)}` });
    }
    case 'pull_request_review_comment': {
      if (b.action !== 'created') return null;
      const it = { ...issueLike(b.pull_request, true), branch: str(b.pull_request?.head?.ref), baseBranch: str(b.pull_request?.base?.ref) };
      if (!it.number) return null;
      return of('comment', { ...it, url: link(b.comment?.html_url) || it.url, text: body(b.comment?.body), reviewCommentId: num(b.comment?.in_reply_to_id) || num(b.comment?.id), postId: `rc${num(b.comment?.id)}` });
    }
    case 'pull_request_review': {
      if (b.action !== 'submitted') return null;
      const it = { ...issueLike(b.pull_request, true), branch: str(b.pull_request?.head?.ref), baseBranch: str(b.pull_request?.base?.ref) };
      const st = str(b.review?.state).toLowerCase();
      const event = st === 'approved' ? 'review.approved' : st === 'changes_requested' ? 'review.changes_requested' : 'review.commented';
      return it.number ? of(event, { ...it, url: link(b.review?.html_url) || it.url, text: body(b.review?.body), postId: `rv${num(b.review?.id)}` }) : null;
    }
    case 'push': {
      const ref = str(b.ref);
      if (b.deleted) return null;
      if (ref.startsWith('refs/tags/')) return of('tag', { tag: clean(ref.slice(10), 100), thread: `github:${repo}@tag`, label: `${repo} 태그 ${clean(ref.slice(10), 60)}`, lk: 'tag', tail: clean(ref.slice(10), 60), url: link(b.compare) }); // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
      if (!ref.startsWith('refs/heads/')) return null;
      const branch = ref.slice(11);
      const commits = Array.isArray(b.commits) ? b.commits.slice(-20) : [];
      return of('push', {
        branch, thread: `github:${repo}@${branch}`, label: `${repo} ${branch}`, url: link(b.compare), after: str(b.after),
        text: commits.map((c) => `- ${clean(str(c?.message).split('\n')[0], 120)}`).join('\n'), commits: Array.isArray(b.commits) ? b.commits.length : 0,
      });
    }
    case 'release':
      return b.action === 'published' ? of('release', { tag: clean(b.release?.tag_name, 100), title: clean(b.release?.name || b.release?.tag_name, 200), url: link(b.release?.html_url), thread: `github:${repo}@release`, label: `${repo} 릴리스 ${clean(b.release?.tag_name, 60)}`, lk: 'release', tail: clean(b.release?.tag_name, 60), text: body(b.release?.body) }) : null; // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
    case 'check_suite': {
      if (b.action !== 'completed') return null;
      const s = b.check_suite || {};
      const conclusion = str(s.conclusion);
      const failed = ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(conclusion);
      if (!failed && conclusion !== 'success') return null;
      const pr = Array.isArray(s.pull_requests) ? s.pull_requests[0] : null;
      const n = num(pr?.number);
      return of(failed ? 'ci.failed' : 'ci.passed', {
        branch: str(s.head_branch), conclusion, ci: clean(s.app?.name || 'CI', 60), number: n, isPr: !!n, sha: str(s.head_sha),
        thread: n ? `github:${repo}#${n}` : `github:${repo}@${str(s.head_branch)}`, label: n ? `${repo}#${n}` : `${repo} ${clean(s.head_branch, 60)}`,
        url: n ? `https://github.com/${repo}/pull/${n}` : '', title: clean(s.head_commit?.message?.split('\n')[0] || '', 200),
      });
    }
    case 'workflow_run': {
      if (b.action !== 'completed') return null;
      const r = b.workflow_run || {};
      const pr = Array.isArray(r.pull_requests) ? r.pull_requests[0] : null;
      const n = num(pr?.number);
      return of('workflow.completed', {
        branch: str(r.head_branch), conclusion: str(r.conclusion), workflow: clean(r.name, 100), number: n, isPr: !!n, sha: str(r.head_sha),
        thread: n ? `github:${repo}#${n}` : `github:${repo}@${str(r.head_branch)}`, label: n ? `${repo}#${n}` : `${repo} ${clean(r.name, 60)}`, url: link(r.html_url),
      });
    }
    case 'deployment':
      return b.action === 'created' ? of('deploy.started', { environment: clean(b.deployment?.environment, 60), branch: str(b.deployment?.ref), thread: `github:${repo}@deploy:${clean(b.deployment?.environment, 60)}`, label: `${repo} 배포 ${clean(b.deployment?.environment, 60)}`, lk: 'deploy', tail: clean(b.deployment?.environment, 60), url: link(b.deployment?.url ? '' : '') }) : null; // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
    case 'deployment_status': {
      const st = str(b.deployment_status?.state);
      const event = st === 'success' ? 'deploy.succeeded' : ['failure', 'error'].includes(st) ? 'deploy.failed' : '';
      if (!event) return null;
      const env = clean(b.deployment_status?.environment || b.deployment?.environment, 60);
      return of(event, { environment: env, branch: str(b.deployment?.ref), thread: `github:${repo}@deploy:${env}`, label: `${repo} 배포 ${env}`, lk: 'deploy', tail: env, url: link(b.deployment_status?.target_url) }); // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
    }
    case 'dependabot_alert':
    case 'code_scanning_alert':
    case 'secret_scanning_alert': {
      if (!['created', 'reopened', 'appeared_in_branch'].includes(b.action)) return null;
      const kind = name === 'dependabot_alert' ? 'dependency' : name === 'code_scanning_alert' ? 'code' : 'secret';
      const a = b.alert || {};
      const title = kind === 'dependency' ? clean(a.security_advisory?.summary || a.dependency?.package?.name, 200) : kind === 'code' ? clean(a.rule?.description || a.rule?.id, 200) : clean(a.secret_type_display_name || a.secret_type, 200);
      return of('security.alert', { securityKind: kind, title, number: num(a.number), thread: `github:${repo}@security:${kind}:${num(a.number)}`, label: `${repo} 보안 알림 #${num(a.number)}`, lk: 'security', tail: `${num(a.number)}`, url: link(a.html_url) }); // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
    }
    default:
      return null;
  }
}

/** 충돌 다시 보기가 만든 이벤트(웹훅이 따로 없음, 4.2) */
export function ghConflictEvent({ repo, number, title, url, installation, isPrivate = true, branch = '', baseBranch = '' }) {
  return {
    repo, private: isPrivate, installation, sender: null, action: 'conflict', event: 'pr.conflict', group: 'conflict', number, isPr: true, title: clean(title, 200), url: link(url),
    branch, baseBranch, thread: `github:${repo}#${number}`, label: `${repo}#${number}`,
  };
}

/** 그대로 올리기(4.1) 문장과 에이전트에게 줄 이벤트 설명 */
export function ghEventText(ev) {
  const what = GH_EVENT_LABEL[ev.event] || ev.event;
  // 그대로 올리기 글: 쓴 쪽 언어(rawText, 서버는 'ko' 로 만들고 svcConnect.receive 가 봇 주인 언어로 다시 그림)와 보는 사람 언어로 그릴 재료(rawL10n, i18n hooks 영역)
  const { rawText: raw, rawL10n } = rawCard('hooks.event.github', {
    label: ev.lk ? '' : (ev.label ?? ''), lk: ev.lk || '', repo: ev.repo ?? '', tail: ev.tail ?? '', event: ev.event ?? '', title: ev.title || '', workflow: ev.workflow || '', environment: ev.environment || '',
    labelName: '', who: ev.sender?.login ? clean(ev.sender.login, 40) : '', url: ev.url ? link(ev.url) : '',
  });
  const facts = [
    // hangul-ok-start: 에이전트(AI)에게 넘기는 자료 글
    `이벤트: ${what}(${ev.event})`, `저장소: ${ev.repo}`, ev.number ? `번호: #${ev.number}${ev.isPr ? ' (PR)' : ''}` : '', ev.title ? `제목: ${ev.title}` : '',
    ev.branch ? `브랜치: ${clean(ev.branch, 100)}` : '', ev.baseBranch ? `대상 브랜치: ${clean(ev.baseBranch, 100)}` : '', ev.conclusion ? `결론: ${clean(ev.conclusion, 40)}` : '',
    ev.ci ? `CI: ${ev.ci}` : '', ev.workflow ? `작업 흐름: ${ev.workflow}` : '', ev.environment ? `환경: ${ev.environment}` : '', ev.labelName ? `라벨: ${ev.labelName}` : '',
    ev.securityKind ? `보안 알림 종류: ${ev.securityKind}` : '', ev.sender?.login ? `누가: ${clean(ev.sender.login, 60)}` : '', ev.url ? `주소: ${link(ev.url)}` : '',
    // hangul-ok-end
  ].filter(Boolean).join('\n');
  return { rawText: raw, rawL10n, text: ev.text ? `${facts}\n\n본문:\n${ev.text}` : facts }; // hangul-ok: 에이전트(AI)에게 넘기는 자료 글
}

// ---------- 부르기(4.2 "부르기", 결정 16)

/** 지운 자리를 같은 글자 수의 빈칸으로 */
export const blankOut = (s) => ' '.repeat(s.length);
/** 부르면서 한 말: 지운 자리에 남은 긴 빈칸을 하나로 */
export const gapless = (s) => s.replace(/[ \t]{2,}/g, ' ').trim();
/** 문단 하나에서 줄 코드를 지워요: 여러 줄이어도, 역따옴표 수가 같은 것끼리 짝이에요(CommonMark). 짝이 없으면 글자 그대로 */
function dropSpans(text) {
  const runs = [...text.matchAll(/`+/g)];
  const last = new Map(runs.map((m, i) => [m[0].length, i]));
  let out = '';
  let from = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const { index, 0: { length } } = runs[i];
    let slash = index;
    while (text[slash - 1] === '\\') slash -= 1;
    if ((index - slash) % 2 || last.get(length) === i) continue;
    out += text.slice(from, index);
    do i += 1; while (runs[i][0].length !== length);
    from = runs[i].index + length;
    out += text.slice(index, from).replace(/[^\n]/g, ' ');
  }
  return out + text.slice(from);
}
/**
 * 부르기를 찾을 글: 코드 블록(```·~~~), 줄 코드(`…`), 인용(>) 줄을 비워요(GitLab·Jira 부르기 읽기도 같이 씀). 줄 수와, 부르기가 남은 줄의 글자 수는 그대로예요(lineOf 가 원문의 자리를 찾게).
 * md 가 'github'·'gitlab' 이면 여러 줄 줄 코드·네 칸 들여 쓴 코드도, 'gitlab' 이면 >>> 인용도 지워요(Jira 글에는 없는 꼴). 부르기를 놓치지 않게, 목록 안처럼 헷갈리는 것은 남겨요.
 */
export function readable(text, md = '') {
  const out = []; // 한 칸에 한 줄
  let para = []; // 이어진 문단. 줄 코드는 문단을 넘지 못해요
  const flush = () => { if (para.length) for (const l of dropSpans(para.join('\n')).split('\n')) out.push(l); para = []; };
  const fence = new Fence();
  let quote = null; // 열린 >>>: { size 길이, at 연 줄, box 경고 상자([!note]) }. 닫지 않았으면 인용으로 보지 않고, 상자 안은 쓴 사람의 글이라 남겨요
  let listed = false; // 목록이나 각주 안일 수 있음
  let before = ''; // 바로 앞이 빈 줄이면 '', 들여 쓴 코드면 'code'
  for (const line of str(text).replace(/\r\n?/g, '\n').split('\n')) {
    if (!fence.open && !line.trim()) { flush(); before = ''; out.push(line); continue; } // 빈 줄이 가득한 글에서 줄마다 아래 식을 다 돌지 않게 해요
    const was = before;
    before = line.trim() && 'text';
    const [, mark, box] = (md === 'gitlab' && (quote || !fence.open) && /^ {0,3}(>{3,})[ \t]*(\[!\w+\].*)?$/.exec(line)) || [];
    if (mark) {
      flush();
      if (quote && !box && mark.length >= quote.size) { if (!quote.box) out.fill('', quote.at); quote = null; fence.open = null; } else quote ||= { size: mark.length, at: out.length, box };
      out.push('');
      continue;
    }
    if (fence.has(line)) { flush(); if (fence.open?.at) listed = true; out.push(''); continue; }
    if (QUOTE.test(line)) { flush(); out.push(''); continue; }
    if (!md) { out.push(line.replace(/`[^`\n]*`/g, blankOut)); continue; }
    const item = /^\s*(?:[-*+]|\d{1,9}[.)]|\[\^[^\]\n]+\]:)(?=\s|$)/.test(line);
    if (item) listed = true;
    else if (!was && /^\S/.test(line)) listed = false;
    if ((!was || was === 'code') && !listed && before && /^(?: {4}| {0,3}\t)/.test(line)) { flush(); before = 'code'; out.push(''); continue; }
    // 새 문단을 여는 줄 앞에서 끊어요. 제목·표·태그·줄 긋기는 그 줄만
    const alone = !before || /^\s*(?:#|<|[=\-*_]+\s*$)/.test(line) || line.includes('|');
    if (item || alone) flush();
    para.push(line);
    if (alone) flush();
  }
  flush();
  return out.join('\n');
}
const QUOTE = new RegExp(`^${LEAD}>`);
/**
 * 찾은 부르기 → 원문(text)의 그 줄(read 는 text 와 줄 수·글자 자리가 같은 readable 결과). 찾은 차례로 불러요. 아주 긴 줄은 부른 곳부터 2,000자.
 * m: 일치한 것(index 만 봐요)
 */
export function lineOf(text, read) {
  const lines = str(text).replace(/\r\n?/g, '\n').split('\n');
  let n = 0;
  let from = 0;
  let next = read.indexOf('\n'); // 이 줄의 끝. 한 줄에서 여러 번 불러도 다시 찾지 않아요
  return (m) => {
    for (; next >= 0 && next < m.index; next = read.indexOf('\n', from)) { from = next + 1; n += 1; }
    const line = lines[n];
    const start = line.length > 2000 ? m.index + m[0].search(/\S/) - from : 0; // 앞의 빈칸은 지운 코드였을 수 있어요
    return line.slice(start, start + 2000).trim();
  };
}
export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 글 하나가 부르는 봇들. 숨은 메모 안에서 부른 것은 빼고, 서버가 자를 만큼 긴 글이면 부른 줄(line)도 실어요.
 * 코드로 쓴 여는 표시(`<!--`) 뒤가 빠지면서 함께 빠진 것은 how: 'hidden' 이에요: 실행하지 않고 읽지 못했다고만 답해요(svcConnect receive hidden).
 * find: 글 → [{ handle, ask, line }]
 */
export function callsIn(raw, find, source) {
  const { text, lost } = dropHidden(raw, source);
  const calls = withLine(find(text), raw);
  if (!lost) return calls;
  const seen = new Set(calls.map((c) => c.handle));
  return [...calls, ...find(dropClosed(readable(raw))).filter((c) => !seen.has(c.handle)).map((c) => ({ handle: c.handle, how: 'hidden' }))];
}
/** 찾은 부르기 → 멘션으로 부른 것. 부른 줄은 글이 길어 잘릴 때만 실어요(Jira 도 씀) */
export const withLine = (found, raw) => found.map(({ line, ...c }) => ({ ...c, how: 'mention', ...(str(raw).length > TEXT_MAX && { line }) }));
/** 같은 봇은 한 번. 읽지 못한 것은 다른 길로 부르지 않았을 때만 */
export const onceEach = (calls) => {
  const seen = new Set();
  return [...calls.filter((c) => c.how !== 'hidden'), ...calls.filter((c) => c.how === 'hidden')].filter((c) => !seen.has(c.handle) && seen.add(c.handle));
};
/** 부른 글로 보낼 것. 보이는 글이 없으면(제목에서 부르고 본문은 양식 주석뿐) 부르면서 한 말 */
export const calledText = (ev, c, source) => (dropUnseen(dropHidden(ev.text, source).text).trim() ? ev.text : c.ask);

/**
 * 글에서 `@<슬러그> <핸들> 할 말` 을 찾아요. → [{ handle(소문자), ask, line 부른 줄(원문 그대로) }] (같은 핸들은 처음 것 하나)
 * 슬러그는 앱 슬러그(예: ohabout-acme). GitHub 가 `@슬러그[bot]` 으로 고쳐 보여도 받아요.
 */
export function ghMentions(text, slug) {
  if (!slug) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_/@.-])@${escapeRe(slug)}(?:\\[bot\\])?[ \\t]+([A-Za-z0-9][A-Za-z0-9-]{1,29})\\b((?:(?!@${escapeRe(slug)})[^\\n])*)`, 'gi');
  const seen = new Set();
  const out = [];
  const read = readable(text, 'github');
  const line = lineOf(text, read);
  for (const m of read.matchAll(re)) {
    const handle = m[1].toLowerCase();
    if (seen.has(handle)) continue;
    seen.add(handle);
    out.push({ handle, ask: gapless(m[2]).slice(0, 2000), line: line(m) });
  }
  return out;
}
const LABEL_RE = /^ohabout:([a-z0-9][a-z0-9-]{1,29})$/i;

/**
 * 이 웹훅이 부르는 봇들(숨은 메모 안에서 부른 것은 빼요): 새 댓글·리뷰 댓글·리뷰 본문·새 이슈/PR 본문의 멘션, 붙인 라벨 `ohabout:<핸들>`.
 * → [{ handle, how: 'mention'|'label'|'hidden', ask, line? }]
 */
export function ghCalls(name, b, slug) {
  if (!b || typeof b !== 'object') return [];
  const texts = [];
  if (name === 'issue_comment' && b.action === 'created') texts.push(b.comment?.body);
  else if (name === 'pull_request_review_comment' && b.action === 'created') texts.push(b.comment?.body);
  else if (name === 'pull_request_review' && b.action === 'submitted') texts.push(b.review?.body);
  else if (name === 'issues' && b.action === 'opened') texts.push(`${str(b.issue?.title)}\n\n${str(b.issue?.body)}`);
  else if (name === 'pull_request' && b.action === 'opened') texts.push(`${str(b.pull_request?.title)}\n\n${str(b.pull_request?.body)}`);
  const out = texts.flatMap((t) => callsIn(t, (s) => ghMentions(s, slug), 'github'));
  if ((name === 'issues' || name === 'pull_request') && b.action === 'labeled') {
    const m = LABEL_RE.exec(str(b.label?.name));
    if (m) out.push({ handle: m[1].toLowerCase(), how: 'label', ask: '' });
  }
  return onceEach(out);
}

// ---------- 규칙(트리거 events)

const LIST_MAX = 50;
const cleanList = (v, test, what) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > LIST_MAX) throw hookError('errors.hookListMax', { what, max: LIST_MAX });
  const out = [...new Set(v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))];
  const bad = out.find((x) => !test(x));
  if (bad) throw hookError('errors.hookBad', { what, value: bad.slice(0, 40) });
  return out;
};
const GLOB_RE = /^[A-Za-z0-9_.\-/*]{1,100}$/;
// 글롭 하나에 쓸 수 있는 * 개수(** 는 둘로 셈). 저장할 때 막아요.
export const GLOB_STARS_MAX = 10;
const cleanBranches = (v) => {
  const out = cleanList(v, (x) => GLOB_RE.test(x), 'branches');
  if (out.some((x) => x.split('*').length - 1 > GLOB_STARS_MAX)) throw hookError('errors.hookGlobStars', { max: GLOB_STARS_MAX });
  return out;
};
const NAME_RE = /^[^\u0000-\u001f]{1,100}$/;
const bool = (v, d) => (v === undefined ? d : v === true);

/**
 * 저장소·프로젝트 규칙의 events 모양 확인(던지면 400). 묶음을 하나도 고르지 않으면 안 돼요.
 * GitHub(cleanGhRule)·GitLab(gitlab.mjs cleanGlRule)이 같은 칸을 써요(repos 는 GitLab 이면 프로젝트 경로). groupIds·isRepo 로 공급자마다 맞춰요.
 */
export function cleanRepoRule(raw, { groupIds = GH_GROUP_IDS, isRepo = isGhRepo, repoWhat = 'repo' } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw hookError('errors.bad_events');
  const known = ['groups', 'repos', 'branches', 'labels', 'workflows', 'environments', 'securityKinds', 'excludeDrafts', 'skipOwn', 'anyone', 'reviewMine', 'mine', 'newOnly'];
  const extra = Object.keys(raw).find((k) => !known.includes(k));
  if (extra) throw hookError('errors.hookUnknownField', { field: extra.slice(0, 30) });
  const groups = cleanList(raw.groups, (x) => groupIds.includes(x), 'groups');
  if (!groups.length) throw hookError('errors.hookPickGroup');
  for (const k of ['excludeDrafts', 'skipOwn', 'anyone', 'reviewMine', 'mine']) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') throw hookError('errors.hookBadToggle');
  if (![undefined, '', 'issue', 'pr'].includes(raw.newOnly)) throw hookError('errors.bad_events');
  return {
    groups,
    repos: cleanList(raw.repos, isRepo, repoWhat),
    branches: cleanBranches(raw.branches),
    labels: cleanList(raw.labels, (x) => NAME_RE.test(x), 'labels'),
    workflows: cleanList(raw.workflows, (x) => NAME_RE.test(x), 'workflows'),
    environments: cleanList(raw.environments, (x) => NAME_RE.test(x), 'environments'),
    securityKinds: cleanList(raw.securityKinds, (x) => ['dependency', 'code', 'secret'].includes(x), 'securityKinds'),
    excludeDrafts: bool(raw.excludeDrafts, true), skipOwn: bool(raw.skipOwn, true), anyone: bool(raw.anyone, false),
    reviewMine: bool(raw.reviewMine, false), mine: bool(raw.mine, false),
    ...(raw.newOnly && groups.includes('new') ? { newOnly: raw.newOnly } : {}),
  };
}
/** GitHub 규칙 모양(트리거 events, 서버 cleanEvents) */
export const cleanGhRule = (raw) => cleanRepoRule(raw);

// 저장소 웹훅의 이벤트 이름(events.mjs EVENTS.github) → 앱 연결의 이벤트 이름
const HOOK_EVENT = {
  'pull_request.opened': 'pr.opened', 'pull_request.ready_for_review': 'pr.ready', 'pull_request.closed': 'pr.closed', 'pull_request.merged': 'pr.merged',
  'pull_request.review_requested': 'pr.review_requested', 'issues.opened': 'issue.opened', 'issues.closed': 'issue.closed', 'issues.assigned': 'issue.assigned', 'workflow_run.failed': 'ci.failed',
};
/**
 * 받는 주소로 기다리던 자동 실행(템플릿)의 거르기를 같은 일의 연결 규칙으로 옮겨요. 옮길 수 없는 이벤트가 하나라도 있으면 null(그대로 두기).
 * 누가 한 일이든 시작하던 것이라 내 행동도 빼지 않아요(skipOwn false). 저장소를 적지 않았으면 연결에서 고른 곳 모두예요.
 */
export function ghRuleFromHook(filter = {}) {
  const events = (filter.events || []).map((e) => HOOK_EVENT[e]);
  if (!events.length || events.some((e) => !e)) return null;
  const fresh = events.filter((e) => GROUP_OF[e] === 'new');
  const newOnly = !fresh.length ? '' : fresh.every((e) => e === 'issue.opened') ? 'issue' : fresh.includes('issue.opened') ? '' : 'pr';
  try { return cleanGhRule({ groups: [...new Set(events.map((e) => GROUP_OF[e]))], repos: filter.projects || [], branches: filter.branches || [], skipOwn: false, ...(newOnly ? { newOnly } : {}) }); } catch { return null; }
}

/**
 * 브랜치 글롭(* 는 / 를 넘지 않음, ** 는 넘음). 정규식을 만들지 않고 (글롭 칸 × 브랜치 글자) 표를 한 줄씩 채워요.
 * 별이 아무리 많아도 걸리는 시간이 글롭 길이 × 브랜치 길이를 넘지 않아요(되돌아가며 다시 세지 않음).
 */
const BRANCH_MAX = 1024;
export function ghBranchMatch(glob, branch) {
  const g = String(glob);
  const t = String(branch);
  if (t.length > BRANCH_MAX) return false;
  const tokens = [];
  for (let i = 0; i < g.length; i++) {
    if (g[i] !== '*') tokens.push(g[i]);
    else if (g[i + 1] === '*') { tokens.push(2); i++; } else tokens.push(1);
  }
  let row = new Uint8Array(t.length + 1);
  row[0] = 1;
  for (const tok of tokens) {
    const next = new Uint8Array(t.length + 1);
    if (tok === 1 || tok === 2) {
      next[0] = row[0];
      for (let j = 1; j <= t.length; j++) next[j] = row[j] || (next[j - 1] && (tok === 2 || t[j - 1] !== '/')) ? 1 : 0;
    } else {
      for (let j = 1; j <= t.length; j++) next[j] = row[j - 1] && t[j - 1] === tok ? 1 : 0;
    }
    row = next;
  }
  return row[t.length] === 1;
}

/**
 * 규칙 하나(cleanGhRule 모양)에 이벤트가 맞는지. 맞으면 '', 아니면 까닭(감사 기록·시험용).
 * who: { own: 보낸 사람이 봇 주인(이은 GitHub 계정), canAsk: 보낸 사람이 봇을 부를 수 있는 사람, ownerIds: 주인의 GitHub 번호들 }
 */
export function ghRuleSkip(rule, ev, who = {}) {
  const r = rule || {};
  if (!(r.groups || []).includes(ev.group)) return 'event';
  if (r.newOnly && ev.group === 'new' && ev.event.startsWith('issue.') !== (r.newOnly === 'issue')) return 'event';
  if (r.repos?.length && !r.repos.includes(ev.repo)) return 'repo';
  const branch = ev.event.startsWith('pr.') || ev.group === 'comment' || ev.group === 'review_requested' ? ev.baseBranch || ev.branch : ev.branch;
  if (r.branches?.length && branch !== undefined && branch !== '' && !r.branches.some((g) => ghBranchMatch(g, branch))) return 'branch';
  if (['push', 'pr.opened', 'pr.ready'].includes(ev.event) && BOT_BRANCH_RE.test(ev.branch || '')) return 'bot_branch';
  if (ev.event === 'pr.opened' && ev.draft && r.excludeDrafts !== false) return 'draft';
  if (ev.event === 'label.added' && r.labels?.length && !r.labels.includes(ev.labelName)) return 'label';
  if ((ev.event === 'workflow.completed' || ev.group.startsWith('ci_')) && r.workflows?.length && !r.workflows.includes(ev.workflow || ev.ci)) return 'workflow';
  if (ev.group === 'deploy' && r.environments?.length && !r.environments.includes(ev.environment)) return 'environment';
  if (ev.event === 'security.alert' && r.securityKinds?.length && !r.securityKinds.includes(ev.securityKind)) return 'security_kind';
  const ownerIds = who.ownerIds || [];
  if (ev.event === 'pr.review_requested' && r.reviewMine && !(ev.reviewer && ownerIds.includes(ev.reviewer.id))) return 'not_me';
  const mineRule = r.mine && ['pr.opened', 'pr.ready'].includes(ev.event);
  if (mineRule && !(ev.author && ownerIds.includes(ev.author.id))) return 'not_mine';
  // 내 행동은 봇을 깨우지 않아요. 예외: 서비스가 알려 주는 결과(③), "내가 연 PR" 규칙(②). 직접 부르기(①)는 규칙이 아니라 여기 오지 않아요.
  if (r.skipOwn !== false && who.own && !GH_REPORT_EVENTS.includes(ev.event) && !mineRule) return 'own_action';
  // 공개 저장소의 이벤트 규칙은 기본 "부를 수 있는 사람 글만"(결정 23)
  if (!ev.private && !r.anyone && !SYSTEM_EVENTS.includes(ev.event) && ev.sender && !ev.sender.bot && !who.canAsk) return 'public_unknown';
  return '';
}

/** 규칙 미리 보기 문장(목업 10 아래 줄) */
// hangul-ok-start: 한국어 원본 규칙 문장: 화면은 src/lib/svcText.js 가 bots.rule.* 로 그리고 ko 가 같은지 시험이 봐요
export function ghRuleSentence(rule, { room = '', action = 'ai', replySource = false, labelOf = ghGroupLabel, newLabels = { issue: '새 이슈', pr: '새 PR' }, scopeWord = '선택한 저장소', backText = '그 이슈·PR에도 답글을 달아요.' } = {}) {
  const r = rule || {};
  const where = r.repos?.length ? r.repos.join(', ') : scopeWord;
  const branch = r.branches?.length ? `의 ${r.branches.join(', ')}` : '';
  const what = (r.groups || []).map((id) => (id === 'new' && newLabels[r.newOnly]) || labelOf(id)).join('·') || '이벤트';
  const to = room || '봇 화면';
  const did = action === 'raw' ? `그대로 ${to}에 올려요` : `에이전트가 살펴 ${to}에 올려요`;
  const back = replySource ? ` ${backText}` : '';
  const own = r.skipOwn === false ? ' 내 글로도 시작해요.'
    : (r.groups || []).some((g) => ['ci_failed', 'ci_passed', 'workflow', 'merged', 'deploy', 'security', 'conflict'].includes(g)) ? ' 내가 일으킨 결과에도 시작해요.' : '';
  return `${where}${branch}에서 ${what} 이벤트가 오면 → ${did}.${back}${own}`;
// hangul-ok-end
}
