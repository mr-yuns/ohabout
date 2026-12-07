// 서비스 봇 화면이 core 의 한국어 글(실패 이유·연결 상태·규칙 문장·Google 걸음 …)을 언어에 맞게 보여 주는 얇은 층.
// core 는 Electron·서버도 함께 쓰므로 그대로 한국어로 두고, Mac 화면은 여기서 사전(bots.*)으로 바꿔 읽어요.
// ko 값은 core 의 글과 같아야 해요(test/i18nBots.test.mjs 가 맞춰 봐요).
import { t } from '../../core/i18n/index.mjs';
import { CONN_STATUS, EXT_ACT_DONE as CORE_ACT_DONE, FAIL_TEXT, extWho as coreExtWho } from '../../core/serviceBotText.mjs';
import { AUTO_LABEL as CORE_AUTO_LABEL, lookAroundForm, upkeepForm } from '../../core/serviceBotAuto.mjs';
import { GH_GROUPS as CORE_GH_GROUPS, GH_PERMISSION_CHIPS } from '../../core/hookPresets/github.mjs';
import { GL_GROUPS as CORE_GL_GROUPS } from '../../core/hookPresets/gitlab.mjs';
import { JIRA_GROUPS as CORE_JIRA_GROUPS } from '../../core/hookPresets/jira.mjs';
import { GOOGLE_SCOPE } from '../../core/hookPresets/google.mjs';
import { GOOGLE_MODES as CORE_MODES, GOOGLE_STEPS as CORE_STEPS } from '../../core/googleSteps.mjs';

const pad = (n) => String(n).padStart(2, '0');

// ---------- 실패 이유·연결 상태

/** 실행이 멈춘 이유 한 줄(core FAIL_TEXT 와 같은 코드) */
export const failText = (code) => t(`bots.fail.${code in FAIL_TEXT ? code : 'run_error'}`);

/** 연결 상태 칩(tone 은 core 값 그대로) */
export const connStatusOf = (status) => {
  const id = status in CONN_STATUS ? status : 'off';
  return { label: t(`bots.connStatus.${id}`), tone: CONN_STATUS[id].tone };
};

// ---------- 외부 사람의 요청

export const extWho = (u) => (u?.login || u?.name || u?.id ? coreExtWho(u) : t('bots.ext.who.other'));

/** 내 확인 필요의 외부 요청 한 줄 */
export function extAskTitle(a) {
  const bot = a?.botName || t('bots.serviceBot');
  const where = [a?.providerLabel || a?.provider || '', a?.ref?.label || ''].filter(Boolean).join(' ');
  if (a?.reason === 'loop') return t('bots.ext.askTitle.loop', { bot, where: where || t('bots.ext.sameWhere') });
  return t('bots.ext.askTitle.call', { who: extWho(a?.extUser), where, bot });
}

/** [이번만 실행]·[늘 허용]·[무시] 뒤 알림 글(읽을 때 번역) */
export const EXT_ACT_DONE = Object.fromEntries(Object.keys(CORE_ACT_DONE).map((id) => [id, null]));
for (const id of Object.keys(CORE_ACT_DONE)) Object.defineProperty(EXT_ACT_DONE, id, { enumerable: true, get: () => t(`bots.extAct.${id}`) });
export const extActLoop = () => t('bots.extAct.loop');

/** 원본 답 상태(실행의 extReply) → 칩 글 */
export function extReplyText(run) {
  const where = run?.ext?.label || t('bots.ext.original');
  const kind = { sent: 'sent', failed: 'failed', sending: 'sending' }[run?.extReply];
  return kind ? t(`bots.ext.reply.${kind}`, { where }) : '';
}

// ---------- 스스로 하는 일(둘러보기·기억 정리)

export const AUTO_LABEL = {};
for (const id of Object.keys(CORE_AUTO_LABEL)) Object.defineProperty(AUTO_LABEL, id, { enumerable: true, get: () => t(`bots.auto.label.${id}`) });

/** 시각 글: ko "오전 3:00", en "3:00 AM" */
export function hourText(h, mi = 0) {
  return t(h < 12 ? 'bots.hour.am' : 'bots.hour.pm', { h: h % 12 === 0 ? 12 : h % 12, mm: pad(mi) });
}

/** 화면 한 줄: "평일 8~20시 · 4시간마다" · "매일 오전 3:00" */
export function autoScheduleText(kind, schedule) {
  if (kind === 'lookaround') {
    const f = lookAroundForm(schedule);
    if (f.custom) return t('bots.auto.custom');
    return t('bots.auto.look', { days: t(`bots.auto.days.${f.days === 'daily' ? 'daily' : 'weekdays'}`), from: f.from, to: f.to, every: f.every });
  }
  const f = upkeepForm(schedule);
  if (f.custom) return t('bots.auto.custom');
  const [h, mi] = f.time.split(':').map(Number);
  return t('bots.auto.upkeep', { time: hourText(h, mi) });
}

/** 기억 정리 결과 한 줄 */
export function upkeepLine(r) {
  const u = r?.summary?.upkeep;
  if (!u) return r?.state === 'failed' ? t('bots.upkeep.failed') : '';
  if (u.skipped) return u.skipped === 'empty' ? t('bots.upkeep.empty') : t('bots.upkeep.nothing');
  const counts = [u.added ? `+${u.added}` : '', u.removed ? `−${u.removed}` : ''].filter(Boolean).join(' ');
  return [String(u.summary || t('bots.upkeep.done')), counts].filter(Boolean).join(' · ');
}

// ---------- GitHub·GitLab·Jira 이벤트 묶음

const groupsOf = (core, prefix) => core.map((g) => ({ ...g, get label() { return t(`bots.group.${prefix}.${g.id}`); } }));
export const GH_GROUPS = groupsOf(CORE_GH_GROUPS, 'gh');
export const GL_GROUPS = groupsOf(CORE_GL_GROUPS, 'gl');
export const JIRA_GROUPS = groupsOf(CORE_JIRA_GROUPS, 'jira');
export const ghGroupLabel = (id) => GH_GROUPS.find((g) => g.id === id)?.label || id;
export const glGroupLabel = (id) => GL_GROUPS.find((g) => g.id === id)?.label || id;
export const jiraGroupLabel = (id) => JIRA_GROUPS.find((g) => g.id === id)?.label || id;
/** GitHub App 이 받는 권한 칩 */
export const ghPermissionChips = () => GH_PERMISSION_CHIPS.map((_, i) => t(`bots.gh.perm.${i}`));

// ---------- 규칙 미리 보기 문장

const did = (action, to, raw = 'raw', ai = 'ai') => t(`bots.rule.did.${action === 'raw' ? raw : ai}`, { to });
const sep = () => t('bots.rule.sep');
const ownOn = () => t('bots.rule.ownOn');

function repoSentence(rule, { room = '', action = 'ai', replySource = false, labelOf = ghGroupLabel, scope = 'repos', back = 'gh' } = {}) {
  const r = rule || {};
  const where = r.repos?.length ? r.repos.join(', ') : t(`bots.rule.scope.${scope}`);
  const branch = r.branches?.length ? t('bots.rule.branch', { branches: r.branches.join(', ') }) : '';
  const what = (r.groups || []).map(labelOf).join(sep()) || t('bots.rule.what');
  const to = room || t('bots.rule.botScreen');
  const tail = replySource ? ` ${t(`bots.rule.${back}.back`)}` : '';
  const own = r.skipOwn === false ? ` ${ownOn()}`
    : (r.groups || []).some((g) => ['ci_failed', 'ci_passed', 'workflow', 'merged', 'deploy', 'security', 'conflict'].includes(g)) ? ` ${t('bots.rule.ownResult')}` : '';
  return `${t('bots.rule.gh.main', { where, branch, what, did: did(action, to) })}${tail}${own}`;
}
export const ghRuleSentence = (rule, opts = {}) => repoSentence(rule, opts);
export const glRuleSentence = (rule, opts = {}) => repoSentence(rule, { ...opts, labelOf: glGroupLabel, scope: 'projects', back: 'gl' });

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

// ---------- Google 연결

/** 받은 범위 → 화면 칩 */
export function scopeChips(granted = []) {
  const g = new Set(granted);
  const s = GOOGLE_SCOPE;
  return [
    { label: t('bots.google.scope.readMail'), on: g.has(s.gmailRead) },
    { label: t('bots.google.scope.draftReply'), on: g.has(s.gmailCompose) },
    { label: t(g.has(s.gmailSend) ? 'bots.google.scope.send' : 'bots.google.scope.noSend'), on: g.has(s.gmailSend), off: !g.has(s.gmailSend) },
    { label: t('bots.google.scope.readCalendar'), on: g.has(s.calRead) || g.has(s.calEvents) },
    ...(g.has(s.calEvents) ? [{ label: t('bots.google.scope.editEvents'), on: true }] : []),
  ];
}

export const GOOGLE_MODES = CORE_MODES.map((m) => ({ ...m, get label() { return t(`bots.google.mode.${m.id}.label`); }, get desc() { return t(`bots.google.mode.${m.id}.desc`); } }));

const LINK_KEYS = { 'Cloud 콘솔 열기': 'openConsole', '이 프로젝트 열기': 'openProject', '동의 화면 열기': 'openConsent', '클라이언트 만들기 열기': 'openClient' }; // hangul-ok: keys are the Korean link labels core produces (core stays Korean)
export const GOOGLE_STEPS = CORE_STEPS.map((s) => {
  const step = {
    ...s,
    get short() { return t(`bots.google.step.${s.id}.short`); },
    get title() { return t(`bots.google.step.${s.id}.title`); },
    get body() { return t(`bots.google.step.${s.id}.body`); },
    links: (id) => s.links(id).map((l) => (LINK_KEYS[l.label] ? { ...l, label: t(`bots.google.step.link.${LINK_KEYS[l.label]}`) } : l)),
  };
  if (s.warn) Object.defineProperty(step, 'warn', { enumerable: true, get: () => t(`bots.google.step.${s.id}.warn`) });
  return step;
});
export const googleStep = (id) => GOOGLE_STEPS.find((s) => s.id === id) || null;
