// Jira 연결(서비스 봇 설계안 4.2 Jira 열·4.3 Jira, 9절 PR 10)의 이벤트 이름표·부르기 읽기·규칙. 방 핵심의 순수 함수만 둬요.
// 방 서버(server/src/hookPresets/jira.mjs, 같은 사본: app/test/hookPresets.test.mjs 가 견줌)가 받기·거르기에, Mac 화면이 규칙 시트·문장에 써요.
//
//   JIRA_GROUPS     규칙 시트의 이벤트 묶음 6개(새 이슈·이슈 바뀜·상태 바뀜(전환)·담당 바뀜·댓글·라벨)
//   jiraClassify    Jira 웹훅(webhookEvent + changelog) → ohabout 이벤트 목록 [{ event, group, project, key, thread, label, url, sender, … }]
//   jiraCalls       부르기: 새 댓글·새 이슈 본문의 `/ohabout <핸들> 할 말`(접두어는 연결마다 바꿀 수 있음)·`@<핸들> 할 말`, 붙인 라벨 `ohabout:<핸들>`
//                   (Jira 멘션은 사람 계정 번호라 봇을 멘션할 수 없어요. 그래서 접두어 꼴로 불러요: 설계안 4.3 "주인 토큰 + 접두어")
//   cleanJiraRule   트리거 events 모양: { groups, projects(키), statuses(바뀐 뒤 상태 이름), issueTypes, labels, skipOwn(기본 켬) }
//   jiraRuleSkip    규칙 하나에 이벤트가 맞는지(맞으면 '', 아니면 까닭)
// 사람 번호는 `<사이트 호스트>/<accountId>`(Data Center 는 사용자 key) 꼴이에요(외부 계정 잇기와 같음). host 는 받는 쪽(연결)이 넘겨요.
import { clean, hookError, link, rawCard } from './events.mjs';
import { blankOut, onceEach, withLine } from './github.mjs';
import { slashMentions } from './gitlab.mjs';

export const JIRA_GROUPS = [
  // hangul-ok-start: 한국어 원본 이름표(데이터): 화면은 src/lib/svcText.js 가 bots.* 사전으로 그리고 ko 값이 같은지 시험이 봐요
  { id: 'new', label: '새 이슈', events: ['issue.opened'] },
  { id: 'updated', label: '이슈 바뀜', events: ['issue.updated'] },
  { id: 'status', label: '상태 바뀜(전환)', events: ['issue.transitioned'] },
  { id: 'assigned', label: '담당 바뀜', events: ['issue.assigned'] },
  { id: 'comment', label: '답글', events: ['comment'] },
  { id: 'label', label: '라벨', events: ['label.added'] },
  // hangul-ok-end
];
export const JIRA_GROUP_IDS = JIRA_GROUPS.map((g) => g.id);
const GROUP_OF = Object.fromEntries(JIRA_GROUPS.flatMap((g) => g.events.map((e) => [e, g.id])));
export const jiraGroupLabel = (id) => JIRA_GROUPS.find((g) => g.id === id)?.label || id;
export const JIRA_EVENT_LABEL = { 'issue.opened': '새 이슈', 'issue.updated': '이슈 바뀜', 'issue.transitioned': '상태 바뀜', 'issue.assigned': '담당 바뀜', comment: '답글', 'label.added': '라벨' }; // hangul-ok: 한국어 원본 이벤트 이름(데이터): 카드는 hooks.* 사전으로 그리고(hookCards 시험이 견줌) 에이전트 자료에도 써요
/** Jira 에 웹훅을 만들 때 고르는 이벤트(관리자 화면·REST 같음) */
export const JIRA_HOOK_EVENTS = ['jira:issue_created', 'jira:issue_updated', 'comment_created'];
/** 부르는 접두어 기본값(연결마다 바꿀 수 있어요) */
export const JIRA_PREFIX = '/ohabout';
export const isJiraPrefix = (v) => typeof v === 'string' && /^[/!#$%^&*+=~.:A-Za-z][A-Za-z0-9_.:-]{0,19}$/.test(v) && !/^@/.test(v);
export const isJiraKey = (v) => typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(v);
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,29}-\d{1,9}$/;

const TEXT_MAX = 8000;
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** ADF(Atlassian 문서 형식) 또는 글 → 평문(부르기 읽기·맥락) */
export function adfText(v, max = TEXT_MAX) {
  if (typeof v === 'string') return v.replace(/\r\n?/g, '\n').slice(0, max);
  const out = [];
  const walk = (n, depth = 0) => {
    if (!n || typeof n !== 'object' || depth > 40 || out.length > 4000) return;
    if (n.type === 'text') out.push(str(n.text));
    else if (n.type === 'hardBreak') out.push('\n');
    else if (n.type === 'mention') out.push(str(n.attrs?.text || '@?'));
    else if (n.type === 'codeBlock') { out.push('```\n'); for (const c of n.content || []) walk(c, depth + 1); out.push('\n```\n'); return; }
    else if (n.type === 'blockquote') { out.push('> '); }
    for (const c of Array.isArray(n.content) ? n.content : []) walk(c, depth + 1);
    if (['paragraph', 'heading', 'listItem', 'blockquote'].includes(n.type)) out.push('\n');
  };
  walk(v);
  return out.join('').replace(/\n{3,}/g, '\n\n').slice(0, max);
}

/** 사람 한 명(Cloud: accountId·displayName, Data Center: key·name) → { id: '<호스트>/<번호>', login?, name, email?, bot? } */
export function jiraUser(u, host = '') {
  if (!u || typeof u !== 'object') return null;
  const raw = str(u.accountId || u.key || u.name);
  if (!raw) return null;
  return {
    id: `${host}/${raw.slice(0, 128)}`, ...(u.name && !u.accountId ? { login: str(u.name).slice(0, 100) } : {}), name: str(u.displayName || u.name).slice(0, 100),
    ...(typeof u.emailAddress === 'string' && u.emailAddress.includes('@') ? { email: u.emailAddress.slice(0, 200) } : {}), ...(u.accountType === 'app' ? { bot: true } : {}),
  };
}
/** 이슈 주소: 연결의 사이트 주소(또는 본문 issue.self 의 원점) + /browse/<키> */
export function jiraBrowse(issue, site = '') {
  const key = str(issue?.key);
  if (!ISSUE_KEY_RE.test(key)) return '';
  let origin = '';
  try { origin = new URL(link(site) || link(issue?.self)).origin; } catch { return ''; }
  return `${origin}/browse/${key}`;
}

/**
 * Jira 웹훅 하나 → ohabout 이벤트 목록(4.2 표의 Jira 열). 다루지 않는 것은 [].
 * 이슈 바뀜은 changelog 로 나눠요: 상태 → 전환, 담당 → 담당 바뀜, 라벨이 더해짐 → 라벨, 그 밖의 칸 → 이슈 바뀜(전환·담당·라벨이 함께 오면 그것만).
 */
export function jiraClassify(b, { host = '', site = '' } = {}) {
  if (!b || typeof b !== 'object') return [];
  const issue = b.issue;
  const key = str(issue?.key);
  if (!ISSUE_KEY_RE.test(key)) return [];
  const f = issue.fields || {};
  const project = key.split('-')[0];
  const base = {
    project, key, issueId: str(issue.id).slice(0, 30), sender: jiraUser(b.user || b.comment?.author, host), title: clean(f.summary, 200), url: jiraBrowse(issue, site),
    issueType: clean(f.issuetype?.name, 40), status: clean(f.status?.name, 40), labels: Array.isArray(f.labels) ? f.labels.map((l) => clean(l, 100)).slice(0, 30) : [],
    thread: `jira:${host}/${key}`, label: key, author: jiraUser(f.reporter || f.creator, host), assignee: jiraUser(f.assignee, host),
  };
  const of = (event, o = {}) => ({ ...base, event, group: GROUP_OF[event], ...o });
  const ev = str(b.webhookEvent);
  if (ev === 'jira:issue_created') return [of('issue.opened', { text: adfText(f.description), postId: `i${key}` })];
  if (ev === 'jira:issue_updated') {
    const items = Array.isArray(b.changelog?.items) ? b.changelog.items : [];
    const out = [];
    const status = items.find((i) => i?.field === 'status');
    if (status) out.push(of('issue.transitioned', { fromStatus: clean(status.fromString, 40), toStatus: clean(status.toString, 40), done: str(f.status?.statusCategory?.key) === 'done' }));
    const assignee = items.find((i) => i?.field === 'assignee');
    if (assignee) out.push(of('issue.assigned', { assigneeName: clean(assignee.toString, 60) }));
    const labels = items.find((i) => i?.field === 'labels');
    if (labels) {
      const before = new Set(str(labels.fromString).split(/\s+/).filter(Boolean));
      for (const l of str(labels.toString).split(/\s+/).filter((x) => x && !before.has(x)).slice(0, 5)) out.push(of('label.added', { labelName: clean(l, 100) }));
    }
    if (!out.length && items.length) out.push(of('issue.updated', { fields: items.map((i) => clean(i?.field, 40)).filter(Boolean).slice(0, 10) }));
    return out;
  }
  if (ev === 'comment_created') {
    const c = b.comment || {};
    const id = str(c.id);
    if (!/^\d{1,20}$/.test(id)) return [];
    return [of('comment', { sender: jiraUser(c.author || b.user, host), text: adfText(c.body), commentId: id, postId: `c${id}` })];
  }
  return [];
}

/** 그대로 올리기(4.1) 문장과 에이전트에게 줄 이벤트 설명 */
export function jiraEventText(ev) {
  const what = JIRA_EVENT_LABEL[ev.event] || ev.event;
  // 그대로 올리기 글: 쓴 쪽 언어(rawText, 서버는 'ko' 로 만들고 svcConnect.receive 가 봇 주인 언어로 다시 그림)와 보는 사람 언어로 그릴 재료(rawL10n, i18n hooks 영역)
  const { rawText: raw, rawL10n } = rawCard('hooks.event.jira', {
    key: ev.key ?? '', type: ev.issueType || '', event: ev.event ?? '', title: ev.title || '', from: ev.fromStatus || '', to: ev.toStatus || '', labelName: ev.labelName || '',
    who: ev.sender?.name ? clean(ev.sender.name, 40) : '', url: ev.url ? link(ev.url) : '',
  });
  const facts = [
    // hangul-ok-start: 에이전트(AI)에게 넘기는 자료 글
    `이벤트: ${what}(${ev.event})`, `이슈: ${ev.key}`, ev.issueType ? `유형: ${ev.issueType}` : '', ev.title ? `제목: ${ev.title}` : '', ev.status ? `상태: ${ev.status}` : '',
    ev.event === 'issue.transitioned' ? `전환: ${ev.fromStatus || '-'} → ${ev.toStatus || '-'}` : '', ev.assigneeName ? `새 담당: ${ev.assigneeName}` : '',
    ev.labelName ? `라벨: ${ev.labelName}` : '', ev.fields?.length ? `바뀐 칸: ${ev.fields.join(', ')}` : '', ev.sender?.name ? `누가: ${clean(ev.sender.name, 60)}` : '', ev.url ? `주소: ${link(ev.url)}` : '',
    // hangul-ok-end
  ].filter(Boolean).join('\n');
  return { rawText: raw, rawL10n, text: ev.text ? `${facts}\n\n본문:\n${ev.text}` : facts }; // hangul-ok: 에이전트(AI)에게 넘기는 자료 글
}

// ---------- 부르기

/** {code}…{code} 같은 묶음을 비워요(줄 수는 그대로). 닫지 않은 것은 남겨요. 닫는 표시는 이름마다 마지막 자리를 한 번만 찾아서, 여는 표시만 많은 글에서도 느려지지 않아요 */
function dropBlocks(text) {
  const low = text.replace(/[A-Z]/g, (c) => c.toLowerCase()); // toLowerCase 는 글자 수가 바뀔 수 있어요
  const last = {};
  let out = '';
  let from = 0;
  for (const m of text.matchAll(/\{(code|noformat|quote)(?::[^}\n]{0,300})?\}/gi)) {
    if (m.index < from) continue; // 이미 지운 묶음 안
    const end = `{${m[1].toLowerCase()}}`;
    last[end] ??= low.lastIndexOf(end);
    const start = m.index + m[0].length;
    if (last[end] < start) continue;
    out += text.slice(from, m.index);
    from = low.indexOf(end, start) + end.length;
    out += text.slice(m.index, from).replace(/[^\n]/g, ' ');
  }
  return out + text.slice(from);
}
/** 글에서 `/ohabout <핸들> 할 말`(접두어는 연결마다)·`@<핸들> 할 말` 을 찾아요. → [{ handle, ask, line }] */
export function jiraMentions(text, prefix = JIRA_PREFIX) {
  // Jira 위키 글의 코드·인용({code}·{noformat}·{quote}·bq.)도 지워요(``` 꼴은 slashMentions 가 지움)
  const source = str(text).replace(/\r\n?/g, '\n');
  const t = dropBlocks(source).replace(/^[ \t]*bq\.[^\n]*$/gim, ' ').replace(/\{\{(?!\{)[^}\n]{0,500}\}\}/g, blankOut);
  return slashMentions(t, { prefix: isJiraPrefix(prefix) ? prefix : JIRA_PREFIX, md: '', source });
}
const LABEL_RE = /^ohabout:([a-z0-9][a-z0-9-]{1,29})$/i;
/** 이 웹훅이 부르는 봇들(새 댓글·새 이슈 본문·붙인 라벨) → [{ handle, how, ask, line? }]. 글은 자르지 않고 봐요 */
export function jiraCalls(b, prefix = JIRA_PREFIX) {
  if (!b || typeof b !== 'object') return [];
  const ev = str(b.webhookEvent);
  const texts = [];
  if (ev === 'comment_created') texts.push(adfText(b.comment?.body, Infinity));
  else if (ev === 'jira:issue_created') texts.push(`${str(b.issue?.fields?.summary)}\n${adfText(b.issue?.fields?.description, Infinity)}`);
  const out = texts.flatMap((t) => withLine(jiraMentions(t, prefix), t));
  const labels = ev === 'jira:issue_created' ? (b.issue?.fields?.labels || []).map(str)
    : ev === 'jira:issue_updated' ? (() => { const i = (b.changelog?.items || []).find((x) => x?.field === 'labels'); if (!i) return []; const before = new Set(str(i.fromString).split(/\s+/)); return str(i.toString).split(/\s+/).filter((x) => x && !before.has(x)); })() : [];
  for (const t of labels) { const m = LABEL_RE.exec(t); if (m) out.push({ handle: m[1].toLowerCase(), how: 'label', ask: '' }); }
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
const NAME_RE = /^[^\u0000-\u001f]{1,100}$/;

/** 트리거 events 모양 확인(던지면 400). 묶음을 하나도 고르지 않으면 안 돼요. */
export function cleanJiraRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw hookError('errors.bad_events');
  const known = ['groups', 'projects', 'statuses', 'issueTypes', 'labels', 'skipOwn'];
  const extra = Object.keys(raw).find((k) => !known.includes(k));
  if (extra) throw hookError('errors.hookUnknownField', { field: extra.slice(0, 30) });
  const groups = cleanList(raw.groups, (x) => JIRA_GROUP_IDS.includes(x), 'groups');
  if (!groups.length) throw hookError('errors.hookPickGroup');
  if (raw.skipOwn !== undefined && typeof raw.skipOwn !== 'boolean') throw hookError('errors.hookBadToggle');
  return {
    groups, projects: cleanList(raw.projects, isJiraKey, 'jiraProjects'), statuses: cleanList(raw.statuses, (x) => NAME_RE.test(x), 'statuses'),
    issueTypes: cleanList(raw.issueTypes, (x) => NAME_RE.test(x), 'issueTypes'), labels: cleanList(raw.labels, (x) => NAME_RE.test(x), 'labels'), skipOwn: raw.skipOwn !== false,
  };
}
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
/** 규칙 하나에 이벤트가 맞는지. who: { own: 보낸 사람이 봇 주인(이은 Jira 계정) } → '' 또는 까닭 */
export function jiraRuleSkip(rule, ev, who = {}) {
  const r = rule || {};
  if (!(r.groups || []).includes(ev.group)) return 'event';
  if (r.projects?.length && !r.projects.includes(ev.project)) return 'project';
  if (r.issueTypes?.length && !r.issueTypes.some((t) => same(t, ev.issueType))) return 'issue_type';
  if (ev.event === 'issue.transitioned' && r.statuses?.length && !r.statuses.some((s) => same(s, ev.toStatus))) return 'status';
  if (ev.event === 'label.added' && r.labels?.length && !r.labels.includes(ev.labelName)) return 'label';
  // 내 행동(내 댓글·바꾸기)은 봇을 깨우지 않아요(4절). Jira 에는 "서비스가 알려 주는 결과"가 없어 예외가 없어요.
  if (r.skipOwn !== false && who.own) return 'own_action';
  return '';
}
/** 규칙 미리 보기 문장 */
export function jiraRuleSentence(rule, { room = '', action = 'ai', replySource = false } = {}) {
  const r = rule || {};
  // hangul-ok-start: 한국어 원본 규칙 문장: 화면은 src/lib/svcText.js 가 bots.rule.* 로 그리고 ko 가 같은지 시험이 봐요
  const where = r.projects?.length ? r.projects.join(', ') : '선택한 프로젝트';
  const what = (r.groups || []).map((g) => jiraGroupLabel(g).replace(/\(.*\)$/, '')).join('·') || '이벤트';
  const st = r.statuses?.length ? `(→ ${r.statuses.join(', ')})` : '';
  const to = room || '봇 화면';
  const did = action === 'raw' ? `그대로 ${to}에 올려요` : `에이전트가 살펴 ${to}에 올려요`;
  return `Jira ${where}에서 ${what}${st} 이벤트가 오면 → ${did}.${replySource ? ' 그 이슈에도 답글을 달아요.' : ''}${r.skipOwn === false ? ' 내 글로도 시작해요.' : ''}`;
  // hangul-ok-end
}
