// 서비스 봇 화면이 core 의 한국어 글(실패 이유·연결 상태·규칙 문장·Google 걸음 …)을 언어에 맞게 보여 주는 얇은 층.
// core 는 Electron·서버도 함께 쓰므로 그대로 한국어로 두고, Mac 화면은 여기서 사전(bots.*)으로 바꿔 읽어요.
// ko 값은 core 의 글과 같아야 해요(test/i18nBots.test.mjs 가 맞춰 봐요).
import { t } from '../../core/i18n/index.mjs';
import { CONN_STATUS, FAIL_TEXT, STOP_CODES, extLabelText, extWho as coreExtWho } from '../../core/serviceBotText.mjs';
import { AUTO_LABEL as CORE_AUTO_LABEL, autoScheduleText as coreAutoScheduleText, hourText as coreHourText, upkeepLine as coreUpkeepLine } from '../../core/serviceBotAuto.mjs';
import { GH_GROUPS as CORE_GH_GROUPS, GH_PERMISSION_CHIPS } from '../../core/hookPresets/github.mjs';
import { GL_GROUPS as CORE_GL_GROUPS } from '../../core/hookPresets/gitlab.mjs';
import { JIRA_GROUPS as CORE_JIRA_GROUPS } from '../../core/hookPresets/jira.mjs';
import { tTable } from './tTable.js';

// ---------- 기다리는 실행의 까닭(U-055): 봇 홈·봇 대화가 같은 문장을 써요.

/** 이 봇이 일하는 다른 Mac 의 이름(모르면 "다른 Mac") */
export const hostMac = (bot) => bot?.hostName || t('bots.st.otherMac');
/** 앞의 일이 끝나길 기다리나요: 같은 봇의 앞 실행(ahead)이 있거나, 이 Mac 의 동시 실행 자리가 다 찼거나 */
export const svcQueued = (bot, { ahead = false, active = [] } = {}) => ahead || (bot?.thisMac !== false && active.some((a) => a.full));
/** here: 이 Mac 이 실행해요(이미 켜져 있으니 곧 시작) · until: 다른 Mac 을 기다리다 그만두는 때의 글(없으면 '') */
export const svcWaitText = ({ queued = false, here = false, until = '' } = {}) => (queued ? t('bots.homeTab.queued') : here ? t('bots.svcChat.soon') : until ? t('bots.runState.waitMacUntil', { when: until }) : t('bots.runState.waitMac'));

// ---------- 실패 이유·연결 상태

/** 실행이 멈춘 이유 한 줄(core FAIL_TEXT 와 같은 코드). params: 까닭에 넣을 값({ branch }) */
export const failText = (code, params) => t(`bots.fail.${code in FAIL_TEXT ? code : 'run_error'}`, params);
/** 저절로 멈춘 까닭 한 줄. 까닭이 없으면(주인이 멈춤) '' */
export const stopText = (code) => (STOP_CODES.includes(code) ? failText(code) : '');

/** 연결 상태 칩(tone 은 core 값 그대로) */
export const connStatusOf = (status) => {
  const id = status in CONN_STATUS ? status : 'off';
  return { label: t(`bots.connStatus.${id}`), tone: CONN_STATUS[id].tone };
};

// ---------- 외부 사람의 요청

export const extWho = (u) => (u?.login || u?.name || u?.id ? coreExtWho(u) : t('bots.ext.who.other'));

/** 내 확인 필요의 외부 요청 한 줄 */
/** 어느 서비스에서 불렀나요. 이름을 모르는 것은 서버가 번호를 그대로 주니 이메일만 우리말로 */
export const extProviderName = (a) => (a?.provider === 'email' ? t('bots.autos.mail') : a?.providerLabel || a?.provider || '');
export function extAskTitle(a) {
  const bot = a?.botName || t('bots.serviceBot');
  const where = [extProviderName(a), extLabelText(a?.ref, t)].filter(Boolean).join(' ');
  if (a?.reason === 'loop') return t('bots.ext.askTitle.loop', { bot, where: where || t('bots.ext.sameWhere') });
  return t('bots.ext.askTitle.call', { who: extWho(a?.extUser), where, bot });
}

/** 원본 답 상태(실행의 extReply) → 칩 글 */
const WAIT_REASONS = ['ci', 'ci_failed', 'review', 'changes', 'conflict'];
/** 봇이 일한 PR·MR 이 기다리는 까닭(서버 svc_gh_pr_state, Mac 봇 홈·폰 봇 화면이 같은 말) */
export const waitLabel = (t, w) => (WAIT_REASONS.includes(w.reason) ? t(`bots.svcGh.wait.${w.reason}${w.provider === 'gitlab' && w.reason.startsWith('ci') ? 'Gl' : ''}`) : w.reason);

export function extReplyText(run) {
  const where = extLabelText(run?.ext, t) || t('bots.ext.original');
  const kind = { sent: 'sent', failed: 'failed', sending: 'sending' }[run?.extReply];
  return kind ? t(`bots.ext.reply.${kind}`, { where }) : '';
}

// ---------- 끝난 실행이 한 일

const DID = ['readLinks', 'tidyMemory', 'writeMemory', 'readMention', 'readChat', 'more', 'worktree', 'allowed', 'push'];
const DID_PG = ['readFiles', 'searchCode', 'runCommand', 'editFiles', 'webSearch', 'makingImage', 'mcpTool', 'usingTool'];
/**
 * 실행 기록(run log)의 걸음 → 한 일을 지난 말로(DM-196). 끝난 일에 "일하는 중"처럼 말하지 않게 진행 상태만 알리는 걸음은 빼고, 같은 일은 한 번만.
 * 옛 기록의 날것 글(코드가 아님)은 그대로 둬요. mine: 봇 주인이 보는 기록인지(채널 카드는 모두가 보니 "주인이 허용함")
 */
export function runDid(steps, tr = t, mine = true) {
  const out = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    const s = String(step || '');
    let line = '';
    if (!s.startsWith('@')) line = s;
    else {
      const [id, a = '', b = ''] = s.slice(1).split(':');
      if (id === 'pg') { let name = b; try { name = decodeURIComponent(b); } catch { /* 옛 값 그대로 */ } line = DID_PG.includes(a) ? tr(`bots.did.${a}`, { name }) : ''; }
      else if (DID.includes(id)) line = tr(`bots.did.${id === 'allowed' && !mine ? 'ownerAllowed' : id}`);
    }
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

// ---------- 스스로 하는 일(둘러보기·기억 정리)

export const AUTO_LABEL = {};
for (const id of Object.keys(CORE_AUTO_LABEL)) Object.defineProperty(AUTO_LABEL, id, { enumerable: true, get: () => t(`bots.auto.label.${id}`) });

/** 시각 글: ko "오전 3:00", en "3:00 AM" */
export const hourText = (h, mi = 0) => coreHourText(h, mi, t);

/** 화면 한 줄: "평일 8~20시 · 4시간마다" · "매일 오전 3:00" */
export const autoScheduleText = (kind, schedule) => coreAutoScheduleText(kind, schedule, t);

/** 기억 정리 결과 한 줄 */
export const upkeepLine = (r) => coreUpkeepLine(r, t);

// ---------- GitHub·GitLab·Jira 이벤트 묶음

const groupsOf = (core, prefix) => core.map((g) => ({ ...g, get label() { return t(`bots.group.${prefix}.${g.id}`); } }));
export const GH_GROUPS = groupsOf(CORE_GH_GROUPS, 'gh');
export const GL_GROUPS = groupsOf(CORE_GL_GROUPS, 'gl');
export const JIRA_GROUPS = groupsOf(CORE_JIRA_GROUPS, 'jira');
export const ghGroupLabel = (id) => GH_GROUPS.find((g) => g.id === id)?.label || id;
export const glGroupLabel = (id) => GL_GROUPS.find((g) => g.id === id)?.label || id;
/** 저장소 규칙이 기다리는 일의 이름들: 새 이슈·PR 가운데 하나만 고른 규칙은 그 이름으로 */
export const repoGroupLabels = (rule, gl = false) => (rule?.groups || []).map((id) => (id === 'new' && rule.newOnly ? t(`bots.group.${gl ? 'gl' : 'gh'}.new_${rule.newOnly}`) : (gl ? glGroupLabel : ghGroupLabel)(id)));
export const jiraGroupLabel = (id) => JIRA_GROUPS.find((g) => g.id === id)?.label || id;
/** GitHub App 이 받는 권한 칩 */
export const ghPermissionChips = () => GH_PERMISSION_CHIPS.map((_, i) => t(`bots.gh.perm.${i}`));

// ---------- 규칙 미리 보기 문장

const did = (action, to, raw = 'raw', ai = 'ai') => t(`bots.rule.did.${action === 'raw' ? raw : ai}`, { to });
const sep = () => t('bots.rule.sep');
const ownOn = () => t('bots.rule.ownOn');

function repoSentence(rule, { room = '', action = 'ai', replySource = false, gl = false, scope = 'repos', back = 'gh' } = {}) {
  const r = rule || {};
  const where = r.repos?.length ? r.repos.join(', ') : t(`bots.rule.scope.${scope}`);
  const branch = r.branches?.length ? t('bots.rule.branch', { branches: r.branches.join(', ') }) : '';
  const what = repoGroupLabels(r, gl).join(sep()) || t('bots.rule.what');
  const to = room || t('bots.rule.botScreen');
  const tail = replySource ? ` ${t(`bots.rule.${back}.back`)}` : '';
  const own = r.skipOwn === false ? ` ${ownOn()}`
    : (r.groups || []).some((g) => ['ci_failed', 'ci_passed', 'workflow', 'merged', 'deploy', 'security', 'conflict'].includes(g)) ? ` ${t('bots.rule.ownResult')}` : '';
  return `${t('bots.rule.gh.main', { where, branch, what, did: did(action, to) })}${tail}${own}`;
}
export const ghRuleSentence = (rule, opts = {}) => repoSentence(rule, opts);
export const glRuleSentence = (rule, opts = {}) => repoSentence(rule, { ...opts, gl: true, scope: 'projects', back: 'gl' });

export function jiraRuleSentence(rule, { room = '', action = 'ai', replySource = false } = {}) {
  const r = rule || {};
  const where = r.projects?.length ? r.projects.join(', ') : t('bots.rule.scope.projects');
  const what = (r.groups || []).map((g) => jiraGroupLabel(g).replace(/\(.*\)$/, '').trim()).join(sep()) || t('bots.rule.what');
  const statuses = r.statuses?.length ? r.statuses.join(', ') : '';
  const to = room || t('bots.rule.botScreen');
  return `${t('bots.rule.jira.main', { where, what, statuses, did: did(action, to) })}${replySource ? ` ${t('bots.rule.jira.back')}` : ''}${r.skipOwn === false ? ` ${ownOn()}` : ''}`;
}

export function slackRuleSentence(rule, { room = '', action = 'ai', replySource = false, channelName = (c) => c } = {}) {
  const r = rule || {};
  const where = (r.channels || []).map((c) => `#${channelName(c)}`).join(', ') || t('bots.rule.scope.channels');
  const words = r.words?.length ? r.words.map((w) => t('bots.trigger.quote', { text: w })).join('·') : '';
  const to = room || t('bots.rule.botScreen');
  return `${t('bots.rule.slack.main', { where, words, threads: !!r.threads, did: did(action, to) })}${replySource ? ` ${t('bots.rule.slack.back')}` : ''}${r.skipOwn === false ? ` ${ownOn()}` : ''}`;
}

export function gmailRuleSentence(rule, { room = '', action = 'ai', replySource = false, labelName = (l) => l } = {}) {
  const r = rule || {};
  const labels = (r.labels?.length ? r.labels : ['INBOX']).map((l) => (l === 'INBOX' ? t('bots.trigger.inbox') : labelName(l))).join('·');
  const to = room || t('bots.rule.botScreen');
  const d = t(action === 'raw' ? 'bots.rule.did.mail' : 'bots.rule.did.ai', { to });
  return `${t('bots.rule.gmail.main', { labels, query: r.query || '', did: d })}${replySource ? ` ${t('bots.rule.gmail.back')}` : ''}${r.skipOwn === false ? ` ${t('bots.rule.gmail.ownOn')}` : ''}`;
}

export function calendarRuleSentence(rule, { room = '', action = 'ai', replySource = false, calendarName = (c) => c } = {}) {
  const r = rule || {};
  const cals = (r.calendars?.length ? r.calendars : ['primary']).map((c) => (c === 'primary' ? t('bots.rule.cal.mine') : calendarName(c))).join('·');
  const what = [r.soon !== false ? t('bots.rule.cal.soon', { minutes: r.minutes || 10 }) : '', r.invites ? t('bots.rule.cal.invite') : ''].filter(Boolean).join(' · ');
  const only = [r.attendeesOnly ? t('bots.rule.cal.attendees') : '', r.acceptedOnly ? t('bots.rule.cal.accepted') : '', r.onlineOnly ? t('bots.rule.cal.online') : ''].filter(Boolean).join(sep());
  const to = room || t('bots.rule.botScreen');
  return `${t('bots.rule.cal.main', { cals, only, what: what || t('bots.rule.cal.event'), did: t(action === 'raw' ? 'bots.rule.did.calRaw' : 'bots.rule.did.calAi', { to }) })}${replySource ? ` ${t('bots.rule.cal.back')}` : ''}`;
}

// ---------- 바깥에서 온 일의 이름

export const EVENT_LABEL = tTable('bots.tf.event', {
  'pull_request.opened': 'prOpened', 'pull_request.closed': 'prClosed', 'pull_request.merged': 'prMerged', 'pull_request.reopened': 'prReopened', 'pull_request.review_requested': 'reviewRequested', 'pull_request.ready_for_review': 'readyForReview',
  'issues.opened': 'issueOpened', 'issues.closed': 'issueClosed', 'issues.reopened': 'issueReopened', 'issues.assigned': 'assigned', 'workflow_run.failed': 'ciFailed',
  'merge_request.open': 'mrOpened', 'merge_request.close': 'mrClosed', 'merge_request.merge': 'mrMerged', 'merge_request.reopen': 'mrReopened', 'merge_request.approved': 'mrApproved', 'merge_request.reviewers': 'reviewers',
  'pipeline.failed': 'pipelineFailed', 'note.merge_request': 'mrComment', 'note.issue': 'issueComment', 'issue.open': 'issueOpened', 'issue.close': 'issueClosed', 'issue.reopen': 'issueReopened',
  issue_created: 'issueOpened', issue_status: 'jiraStatus', issue_assignee: 'jiraAssignee', comment_created: 'jiraComment',
});
/** 받은 기록의 이벤트 코드('issues.opened:179'·'ping') → 화면 말. 모르는 코드는 그대로 */
export function eventText(code) {
  const id = String(code || '').replace(/:\d+$/, '');
  return EVENT_LABEL[id] || (id === 'ping' ? t('bots.svcList.ping') : id);
}
