// GitLab 연결(서비스 봇 설계안 4.2 GitLab 열·4.3 GitLab, 9절 PR 10)의 이벤트 이름표·부르기 읽기·규칙. 방 핵심의 순수 함수만 둬요.
// 방 서버(server/src/hookPresets/gitlab.mjs, 같은 사본: app/test/hookPresets.test.mjs 가 견줌)가 받기·거르기에, Mac 화면이 규칙 시트·문장에 써요.
// 이벤트 이름·묶음은 GitHub(github.mjs GH_GROUPS)와 같아요. 그래서 규칙 모양(cleanRepoRule)·거르기(ghRuleSkip)를 그대로 쓰고, repos 는 프로젝트 경로예요.
//
//   GL_GROUPS     규칙 시트의 이벤트 묶음(GitHub 와 같은 id, 화면 이름만 MR·파이프라인)
//   glClassify    GitLab 웹훅(object_kind) → ohabout 이벤트 목록 [{ event, group, repo, number, thread, label, url, sender, … }] (파이프라인은 CI·작업 흐름 끝 둘)
//   glCalls       부르기: 댓글·새 이슈/MR 본문의 `/ohabout <핸들> 할 말` 줄 · `ohabout: <핸들>`(빠른 명령이 지워지는 판) · `@<핸들> 할 말`, 붙인 라벨 `ohabout:<핸들>`
//   cleanGlRule   트리거 events 모양(GitHub 와 같은 칸, repos = 프로젝트 경로)
// 사람 번호는 인스턴스마다 겹칠 수 있어 `<호스트>/<번호>` 로 써요(외부 계정 잇기와 같은 꼴). host 는 받는 쪽(연결)이 넘겨요.
import { clean, link, rawCard } from './events.mjs';
import { GH_GROUPS, GH_GROUP_IDS, callsIn, cleanRepoRule, escapeRe, gapless, ghRuleSentence, lineOf, onceEach, readable } from './github.mjs';

const GL_NAMES = { new: '새 이슈·MR', state: '상태·담당', comment: '답글·승인', review_requested: '리뷰어 지정', ci_failed: '파이프라인 실패', ci_passed: '파이프라인 성공', workflow: '파이프라인 끝', conflict: '병합 충돌', merged: '병합', security: '보안 작업 실패' }; // hangul-ok: 한국어 원본 이름표(데이터): 화면은 src/lib/svcText.js 가 bots.* 사전으로 그리고 ko 값이 같은지 시험이 봐요
export const GL_GROUPS = GH_GROUPS.map((g) => ({ ...g, label: GL_NAMES[g.id] || g.label }));
export const glGroupLabel = (id) => GL_GROUPS.find((g) => g.id === id)?.label || id;
export const GL_EVENT_LABEL = {
  // hangul-ok-start: 한국어 원본 이벤트 이름(데이터): 카드는 hooks.* 사전으로 그리고(hookCards 시험이 견줌) 에이전트 자료에도 써요
  'issue.opened': '새 이슈', 'pr.opened': '새 MR', 'pr.ready': 'MR 리뷰 준비', 'issue.closed': '이슈 닫힘', 'pr.closed': 'MR 닫힘', 'issue.assigned': '담당 지정',
  push: 'push', tag: '태그', release: '릴리스', comment: '답글', 'review.approved': 'MR 승인', 'review.changes_requested': '승인 취소', 'review.commented': '리뷰 의견',
  'pr.review_requested': '리뷰어 지정', 'label.added': '라벨', 'ci.failed': '파이프라인 실패', 'ci.passed': '파이프라인 성공', 'workflow.completed': '파이프라인 끝',
  'pr.conflict': '병합 충돌', 'pr.merged': '병합', 'deploy.started': '배포 시작', 'deploy.succeeded': '배포 성공', 'deploy.failed': '배포 실패', 'security.alert': '보안 작업 실패',
  // hangul-ok-end
};
/** 프로젝트가 웹훅에서 켤 것(ohabout 이 API 로 만들 때·손으로 만들 때 안내) */
export const GL_HOOK_EVENTS = ['merge_requests_events', 'issues_events', 'note_events', 'pipeline_events', 'job_events', 'push_events', 'tag_push_events', 'releases_events', 'deployment_events'];
export const GL_HOOK_EVENT_LABELS = ['Merge request events', 'Issues events', 'Comments', 'Pipeline events', 'Job events', 'Push events', 'Tag push events', 'Releases events', 'Deployment events'];

const PATH_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,20}$/;
/** GitLab 프로젝트 경로(그룹/하위 그룹/프로젝트) */
export const isGlProject = (v) => typeof v === 'string' && v.length <= 255 && PATH_RE.test(v) && !v.split('/').some((p) => /^\.+$/.test(p));
const TEXT_MAX = 8000;
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const body = (v) => str(v).replace(/\r\n?/g, '\n').slice(0, TEXT_MAX);
const num = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
/** 프로젝트 액세스 토큰·그룹 액세스 토큰이 만드는 봇 사용자 이름 */
export const GL_BOT_USER_RE = /^(?:project|group)_\d+_bot(?:_[0-9a-f]+)?$/i;
const SECURITY_JOB_RE = /(?:^|[-_ :])(?:sast|secret[-_ ]?detection|dependency[-_ ]?scanning|container[-_ ]?scanning|dast|security)(?:$|[-_ :])/i;

/** 사람 한 명(웹훅의 user 또는 push 의 user_id·user_username) → { id: '<호스트>/<번호>', login, name, bot? } */
export function glUser(u, host = '') {
  if (!u || (u.id == null && !u.username)) return null;
  const login = str(u.username).slice(0, 100);
  return { id: u.id != null ? `${host}/${str(u.id)}` : '', login, ...(u.name ? { name: str(u.name).slice(0, 100) } : {}), ...(GL_BOT_USER_RE.test(login) || u.bot === true ? { bot: true } : {}) };
}

/**
 * GitLab 웹훅 하나 → ohabout 이벤트 목록(4.2 표의 GitLab 열). 다루지 않는 것은 [].
 * 파이프라인이 끝나면 CI(실패·성공)와 "파이프라인 끝"을 함께 내요: 규칙은 둘 가운데 처음 맞는 것 하나로만 깨워요(같은 파이프라인으로 두 번 깨우지 않게).
 */
export function glClassify(b, { host = '' } = {}) {
  if (!b || typeof b !== 'object') return [];
  const repo = str(b.project?.path_with_namespace);
  if (!isGlProject(repo)) return [];
  const pub = b.project?.visibility_level === 20 || str(b.project?.visibility) === 'public';
  const base = {
    repo, projectId: num(b.project?.id), private: !pub, defaultBranch: str(b.project?.default_branch) || 'main', webUrl: link(b.project?.web_url),
    sender: glUser(b.user || (b.user_id != null ? { id: b.user_id, username: b.user_username, name: b.user_name } : null), host), action: '',
  };
  const of = (event, o) => ({ ...base, event, group: GROUP_OF[event], ...o });
  const a = b.object_attributes || {};
  const labelsAdded = () => {
    const prev = new Set((b.changes?.labels?.previous || []).map((l) => str(l?.title)));
    return (b.changes?.labels?.current || []).map((l) => str(l?.title)).filter((t) => t && !prev.has(t));
  };
  const mrLike = (mr, n) => ({
    number: n, isPr: true, noteable: 'mr', title: clean(mr?.title, 200), url: link(mr?.url), draft: !!(mr?.draft ?? mr?.work_in_progress),
    branch: str(mr?.source_branch), baseBranch: str(mr?.target_branch), thread: `gitlab:${repo}!${n}`, label: `${repo}!${n}`,
  });
  const issueLike = (it, n) => ({ number: n, isPr: false, noteable: 'issue', title: clean(it?.title, 200), url: link(it?.url), thread: `gitlab:${repo}#${n}`, label: `${repo}#${n}` });
  switch (b.object_kind) {
    case 'merge_request': {
      const n = num(a.iid);
      if (!n) return [];
      const it = { ...mrLike(a, n), author: a.author_id != null ? { id: `${host}/${a.author_id}` } : null, mergeStatus: str(a.detailed_merge_status || a.merge_status), action: str(a.action) };
      const out = [];
      if (a.action === 'open' || a.action === 'reopen') out.push(of('pr.opened', { ...it, text: body(a.description), postId: `mr${repo}!${n}` }));
      else if (a.action === 'close') out.push(of('pr.closed', it));
      else if (a.action === 'merge') out.push(of('pr.merged', it));
      else if (a.action === 'approved' || a.action === 'approval') out.push(of('review.approved', it));
      else if (a.action === 'unapproved' || a.action === 'unapproval') out.push(of('review.changes_requested', it));
      else if (a.action === 'update') {
        // 초안 → 리뷰 준비, 리뷰어 지정, 라벨, 담당
        const draft = b.changes?.draft || b.changes?.work_in_progress;
        if (draft && draft.previous === true && draft.current === false) out.push(of('pr.ready', it));
        const before = new Set((b.changes?.reviewers?.previous || []).map((r) => r?.id));
        for (const r of (b.changes?.reviewers?.current || []).filter((x) => x && !before.has(x.id)).slice(0, 5)) out.push(of('pr.review_requested', { ...it, reviewer: glUser(r, host) }));
        for (const l of labelsAdded().slice(0, 5)) out.push(of('label.added', { ...it, labelName: clean(l, 100) }));
      }
      return out;
    }
    case 'issue':
    case 'work_item': {
      const n = num(a.iid);
      if (!n) return [];
      const it = { ...issueLike(a, n), author: a.author_id != null ? { id: `${host}/${a.author_id}` } : null, action: str(a.action) };
      if (a.action === 'open' || a.action === 'reopen') return [of('issue.opened', { ...it, text: body(a.description), postId: `is${repo}#${n}` })];
      if (a.action === 'close') return [of('issue.closed', it)];
      if (a.action === 'update') {
        const out = labelsAdded().slice(0, 5).map((l) => of('label.added', { ...it, labelName: clean(l, 100) }));
        const before = new Set((b.changes?.assignees?.previous || []).map((r) => r?.id));
        const added = (b.changes?.assignees?.current || []).filter((x) => x && !before.has(x.id));
        if (added.length) out.push(of('issue.assigned', { ...it, assignee: glUser(added[0], host) }));
        return out;
      }
      return [];
    }
    case 'note': {
      if (a.system || a.action === 'update') return []; // 고친 답글은 새 답글이 아니에요(GitHub·Jira·Slack 과 같게). 옛 GitLab 은 action 을 싣지 않아요
      const target = a.noteable_type === 'MergeRequest' ? mrLike(b.merge_request, num(b.merge_request?.iid)) : a.noteable_type === 'Issue' ? issueLike(b.issue, num(b.issue?.iid)) : null;
      if (!target?.number || !num(a.id)) return [];
      return [of('comment', { ...target, url: link(a.url) || target.url, text: body(a.note), noteId: num(a.id), discussionId: /^[0-9a-f]{8,64}$/i.test(str(a.discussion_id)) ? str(a.discussion_id) : '', postId: `n${num(a.id)}` })];
    }
    case 'push':
    case 'tag_push': {
      const ref = str(b.ref);
      if (/^0+$/.test(str(b.after)) || b.checkout_sha === null) return []; // 지운 브랜치·태그
      if (b.object_kind === 'tag_push' || ref.startsWith('refs/tags/')) {
        const tag = clean(ref.replace(/^refs\/tags\//, ''), 100);
        return [of('tag', { tag, thread: `gitlab:${repo}@tag`, label: `${repo} 태그 ${clean(tag, 60)}`, lk: 'tag', tail: clean(tag, 60), url: base.webUrl ? `${base.webUrl.replace(/\/$/, '')}/-/tags/${encodeURIComponent(tag)}` : '' })]; // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
      }
      if (!ref.startsWith('refs/heads/')) return [];
      const branch = ref.slice(11);
      const commits = Array.isArray(b.commits) ? b.commits.slice(-20) : [];
      return [of('push', {
        branch, thread: `gitlab:${repo}@${branch}`, label: `${repo} ${branch}`, url: link(commits[commits.length - 1]?.url), after: str(b.after),
        text: commits.map((c) => `- ${clean(str(c?.message).split('\n')[0], 120)}`).join('\n'), commits: num(b.total_commits_count) || commits.length,
      })];
    }
    case 'release':
      return b.action === 'create' ? [of('release', { tag: clean(b.tag, 100), title: clean(b.name || b.tag, 200), url: link(b.url), thread: `gitlab:${repo}@release`, label: `${repo} 릴리스 ${clean(b.tag, 60)}`, lk: 'release', tail: clean(b.tag, 60), text: body(b.description) })] : []; // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
    case 'pipeline': {
      const st = str(a.status);
      if (!['failed', 'success', 'canceled', 'skipped'].includes(st) || !num(a.id)) return [];
      const mr = num(b.merge_request?.iid);
      const common = {
        branch: str(a.ref), conclusion: st, ci: clean(a.name || '파이프라인', 60), workflow: clean(a.name || '파이프라인', 100), number: mr, isPr: !!mr, sha: str(a.sha), pipelineId: num(a.id), // hangul-ok: 이름 없는 파이프라인의 기본 이름(카드 params 로 저장되는 데이터)
        thread: mr ? `gitlab:${repo}!${mr}` : `gitlab:${repo}@${str(a.ref)}`, label: mr ? `${repo}!${mr}` : `${repo} ${clean(a.ref, 60)}`,
        url: base.webUrl ? `${base.webUrl.replace(/\/$/, '')}/-/pipelines/${num(a.id)}` : '', title: clean(b.merge_request?.title || str(b.commit?.message).split('\n')[0], 200), noteable: mr ? 'mr' : '',
      };
      const out = [];
      if (st === 'failed') out.push(of('ci.failed', common));
      if (st === 'success') out.push(of('ci.passed', common));
      out.push(of('workflow.completed', common));
      return out;
    }
    case 'build': {
      // 보안 작업(SAST·비밀값·의존성 검사)이 실패하면 보안 알림으로(Vulnerability 이벤트는 Ultimate 등급에서만 와서, 4.2)
      if (str(b.build_status) !== 'failed' || !SECURITY_JOB_RE.test(`${str(b.build_name)} ${str(b.build_stage)}`)) return [];
      const kind = /secret/i.test(b.build_name) ? 'secret' : /dependency|container/i.test(b.build_name) ? 'dependency' : 'code';
      return [of('security.alert', {
        securityKind: kind, title: clean(b.build_name, 200), branch: str(b.ref), thread: `gitlab:${repo}@security:${kind}`, label: `${repo} 보안 작업 ${clean(b.build_name, 60)}`, lk: 'security', tail: clean(b.build_name, 60), // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
        url: base.webUrl && num(b.build_id) ? `${base.webUrl.replace(/\/$/, '')}/-/jobs/${num(b.build_id)}` : '',
      })];
    }
    case 'deployment': {
      const st = str(b.status);
      const event = st === 'running' ? 'deploy.started' : st === 'success' ? 'deploy.succeeded' : ['failed', 'canceled'].includes(st) ? 'deploy.failed' : '';
      if (!event) return [];
      const env = clean(b.environment, 60);
      return [of(event, { environment: env, branch: str(b.ref), thread: `gitlab:${repo}@deploy:${env}`, label: `${repo} 배포 ${env}`, lk: 'deploy', tail: env, url: link(b.deployable_url) })]; // hangul-ok: 저장되는 한국어 원본 이름(옛 앱·AI 자료). 카드는 hooks.event.*, 화면의 곳 이름은 서버 refOf 가 실은 ref.l10n(lk·repo·tail)으로 hooks.extLabel.* 에서 다시 그려요
    }
    default:
      return [];
  }
}
const GROUP_OF = Object.fromEntries(GH_GROUPS.flatMap((g) => g.events.map((e) => [e, g.id])));

/** 병합 충돌(MR 갱신의 detailed_merge_status 또는 다시 보기가 만든 것) */
export function glConflictEvent({ repo, number, title, url, isPrivate = true, branch = '', baseBranch = '', projectId = null }) {
  return {
    repo, projectId, private: isPrivate, sender: null, action: 'conflict', event: 'pr.conflict', group: 'conflict', number, isPr: true, noteable: 'mr', title: clean(title, 200), url: link(url),
    branch, baseBranch, thread: `gitlab:${repo}!${number}`, label: `${repo}!${number}`,
  };
}
/** MR 의 병합 상태 글(detailed_merge_status·merge_status)이 충돌인지 */
export const glIsConflict = (status) => ['conflict', 'cannot_be_merged', 'broken_status'].includes(str(status));

/** 그대로 올리기(4.1) 문장과 에이전트에게 줄 이벤트 설명 */
export function glEventText(ev) {
  const what = GL_EVENT_LABEL[ev.event] || ev.event;
  // 그대로 올리기 글: 쓴 쪽 언어(rawText, 서버는 'ko' 로 만들고 svcConnect.receive 가 봇 주인 언어로 다시 그림)와 보는 사람 언어로 그릴 재료(rawL10n, i18n hooks 영역)
  const { rawText: raw, rawL10n } = rawCard('hooks.event.gitlab', {
    label: ev.lk ? '' : (ev.label ?? ''), lk: ev.lk || '', repo: ev.repo ?? '', tail: ev.tail ?? '', event: ev.event ?? '', title: ev.title || '', workflow: '', environment: ev.environment || '',
    labelName: ev.labelName || '', who: ev.sender?.login ? clean(ev.sender.login, 40) : '', url: ev.url ? link(ev.url) : '',
  });
  const facts = [
    // hangul-ok-start: 에이전트(AI)에게 넘기는 자료 글
    `이벤트: ${what}(${ev.event})`, `프로젝트: ${ev.repo}`, ev.number ? `번호: ${ev.isPr ? '!' : '#'}${ev.number}${ev.isPr ? ' (MR)' : ''}` : '', ev.title ? `제목: ${ev.title}` : '',
    ev.branch ? `브랜치: ${clean(ev.branch, 100)}` : '', ev.baseBranch ? `대상 브랜치: ${clean(ev.baseBranch, 100)}` : '', ev.conclusion ? `결과: ${clean(ev.conclusion, 40)}` : '',
    ev.pipelineId ? `파이프라인: #${ev.pipelineId}` : '', ev.environment ? `환경: ${ev.environment}` : '', ev.labelName ? `라벨: ${ev.labelName}` : '',
    ev.securityKind ? `보안 작업 종류: ${ev.securityKind}` : '', ev.sender?.login ? `누가: ${clean(ev.sender.login, 60)}` : '', ev.url ? `주소: ${link(ev.url)}` : '',
    // hangul-ok-end
  ].filter(Boolean).join('\n');
  return { rawText: raw, rawL10n, text: ev.text ? `${facts}\n\n본문:\n\n${ev.text}` : facts }; // hangul-ok: 에이전트(AI)에게 넘기는 자료 글. 빈 줄이 있어야 본문 맨 위의 --- 묶음을 알아봐요(seenText.mjs block)
}

// ---------- 부르기(4.2 "부르기", 결정 16)

const HANDLE = '([A-Za-z0-9][A-Za-z0-9-]{1,29})';
/**
 * 글에서 부르기를 찾아요(코드 블록·인용·줄 코드 안은 무시, 핸들 대소문자 무시, 같은 핸들은 처음 것 하나). → [{ handle(소문자), ask, line 부른 줄(원문 그대로) }]
 *   `/ohabout <핸들> 할 말` 줄(GitLab 이 모르는 빠른 명령은 글에 남아요) · `ohabout: <핸들> 할 말` 줄(빠른 명령이 지워지는 판을 위한 꼴)
 *   · `@<핸들> 할 말`(GitLab 에 그 이름의 사람이 없으면 글 그대로 남아요). Jira 도 같은 꼴을 써요(prefix 로 `/ohabout` 을 바꿀 수 있고, 마크다운이 아니라 md 를 비워요). text 가 이미 손본 글이면 source 는 줄 수가 같은 원문.
 */
export function slashMentions(text, { prefix = '/ohabout', at = true, md = 'gitlab', source = text } = {}) {
  const p = escapeRe(String(prefix || '/ohabout').trim() || '/ohabout');
  const res = [
    new RegExp(`^[ \\t]*${p}[ \\t]+${HANDLE}\\b([^\\n]*)$`, 'gim'),
    new RegExp(`^[ \\t]*ohabout:[ \\t]${HANDLE}\\b([^\\n]*)$`, 'gim'),
    ...(at ? [new RegExp(`(?<![A-Za-z0-9_/@.\\-\\[~])@${HANDLE}\\b([^\\n]*)`, 'gi')] : []),
  ];
  const t = readable(text, md);
  const hits = [];
  for (const re of res) for (const m of t.matchAll(re)) hits.push(m);
  hits.sort((x, y) => x.index - y.index);
  const line = lineOf(source, t);
  const seen = new Set();
  const out = [];
  for (const m of hits) {
    const handle = m[1].toLowerCase();
    if (seen.has(handle)) continue;
    seen.add(handle);
    out.push({ handle, ask: gapless(m[2].replace(/^[\s,:：]+/, '')).slice(0, 2000), line: line(m) });
  }
  return out;
}
const LABEL_RE = /^ohabout:([a-z0-9][a-z0-9-]{1,29})$/i;

/**
 * 이 웹훅이 부르는 봇들(숨은 메모 안에서 부른 것은 빼요): 새 댓글(시스템 글·고친 것 빼고)·새 이슈/MR 본문의 부르기, 붙인 라벨 `ohabout:<핸들>`.
 * → [{ handle, how: 'mention'|'label'|'hidden', ask, line? }]
 */
export function glCalls(b) {
  if (!b || typeof b !== 'object') return [];
  const a = b.object_attributes || {};
  const texts = [];
  if (b.object_kind === 'note' && !a.system && a.action !== 'update') texts.push(a.note);
  else if (['merge_request', 'issue', 'work_item'].includes(b.object_kind) && a.action === 'open') texts.push(`${str(a.title)}\n\n${str(a.description)}`);
  const out = texts.flatMap((t) => callsIn(t, (s) => slashMentions(s), 'gitlab'));
  if (['merge_request', 'issue', 'work_item'].includes(b.object_kind)) {
    const prev = new Set((b.changes?.labels?.previous || []).map((l) => str(l?.title)));
    const now = a.action === 'open' ? (b.labels || []).map((l) => str(l?.title)) : (b.changes?.labels?.current || []).map((l) => str(l?.title)).filter((t) => !prev.has(t));
    for (const t of now) { const m = LABEL_RE.exec(t); if (m) out.push({ handle: m[1].toLowerCase(), how: 'label', ask: '' }); }
  }
  return onceEach(out);
}

// ---------- 규칙(트리거 events)

/** 트리거 events 모양 확인(던지면 400). GitHub 와 같은 칸, repos 는 프로젝트 경로 */
export const cleanGlRule = (raw) => cleanRepoRule(raw, { groupIds: GH_GROUP_IDS, isRepo: isGlProject, repoWhat: 'project' });
/** 규칙 미리 보기 문장 */
export const glRuleSentence = (rule, opts = {}) => ghRuleSentence(rule, { ...opts, labelOf: glGroupLabel, newLabels: { issue: '새 이슈', pr: '새 MR' }, scopeWord: '선택한 프로젝트', backText: '그 이슈·MR에도 답글을 달아요.' }); // hangul-ok: 한국어 원본 규칙 문장: 화면은 src/lib/svcText.js 가 bots.rule.* 로 그리고 ko 가 같은지 시험이 봐요
