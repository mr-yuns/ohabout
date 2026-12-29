// 기준 문서와 할 일 제안의 구조화된 덧붙임(순수 함수): 자료 읽기 상태, 채널 이해 요약, 짧은 제안 카드.
// 모델에게는 답 끝에 ```json 블록 하나를 덧붙이게 하고, 여기서 읽어 길이·개수·번호를 확인합니다.
// 블록이 없거나 깨지면 null·[]를 돌려주고, 부르는 쪽은 예전처럼 글로 된 기준 문서·제안을 씁니다.
// 화면(src/lib/flowBrief.js)도 일부를 씁니다(노드 전용 모듈은 부르지 않음).
import { linkKind } from './linkKind.mjs';
import { linkList } from './roomLink.mjs';
import { cleanRows } from './direction.mjs';
import { stageRoles } from './stageRoles.mjs';
import { SECTION_KEYS } from './review.mjs';

export const SOURCE_STATUS = ['read', 'partial', 'unread'];
export const CERTAINTY = ['doc', 'guess', 'missing'];
// 앱이 직접 정한 상태 까닭: 코드(화면이 main.flowBrief.reason.<code> 문장으로 보여 줘요)와 옛 한국어 글(코드가 없던 옛 기록용).
const REASON_TEXT = {
  guideLocked: '이 기기에서 봇 지침을 열 수 없어요.', // hangul-ok: legacy status text kept next to the reason code
  linkLocked: '이 기기에서 참고 링크를 열 수 없어요.', // hangul-ok: legacy status text kept next to the reason code
  linkUnverified: '본문을 읽었는지 확인하지 못했어요.', // hangul-ok: legacy status text kept next to the reason code
  folderMissing: '이 Mac에서 폴더를 찾을 수 없어요.', // hangul-ok: legacy status text kept next to the reason code
  partial: '일부만 읽었어요.', // hangul-ok: legacy status text kept next to the reason code
  unread: '읽지 못했어요.', // hangul-ok: legacy status text kept next to the reason code
};
export const SUMMARY_ROWS_MAX = 4; // 범위·정해진 것·아직 정하지 않은 것의 줄 수
export const PLAN_READY_MAX = 3; // 카드 형식 제안에서 "지금 할 일"의 수
export const QUOTE_MAX = 120; // 근거 인용 한 개의 글자 수
const SOURCES_MAX = 12;

const line = (text, max) => {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
const baseName = (path) => String(path || '').replace(/[/\\]+$/, '').split(/[/\\]/).pop() || String(path || '');
const normalize = (text) => String(text || '').normalize('NFKC').replace(/[*_`“”‘’"']/g, '').replace(/\s+/g, ' ').trim();

/** 링크를 화면·프롬프트에 짧게 부르는 이름: Jira 티켓 키, Confluence 문서 제목, 그 밖에는 주소의 호스트와 경로. */
export function linkTitle(url) {
  const kind = linkKind(url);
  if (kind) return line(`${kind.label} ${kind.title}`, 60);
  try {
    const u = new URL(url);
    return line(`${u.host}${u.pathname === '/' ? '' : u.pathname}`, 60);
  } catch {
    return line(url, 60);
  }
}

/**
 * 이번 조사에 준 자료 목록. 번호(S1…)는 앱이 붙이고 모델은 그 번호로만 상태·출처를 적습니다.
 * folder: 이번 조사가 실제로 여는 작업 폴더(없으면 ''). 추가 폴더는 작업할 때 읽으므로 넣지 않습니다.
 * @returns {{ id: string, kind: 'guide'|'link'|'folder', title: string, url?: string, path?: string, locked?: boolean }[]}
 */
export function briefSources({ room, folder = '' }) {
  const out = [];
  const add = (kind, fields) => out.push({ id: `S${out.length + 1}`, kind, ...fields });
  if (String(room?.aiGuide || '').trim()) add('guide', { title: '봇 지침' }); // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)
  else if (room?.aiGuideLocked) add('guide', { title: '봇 지침', locked: true }); // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)
  if (room?.linkLocked) add('link', { title: '참고 링크', locked: true }); // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)
  else for (const url of linkList(room?.link)) add('link', { title: linkTitle(url), url });
  if (folder) add('folder', { title: baseName(folder), path: folder });
  return out.slice(0, SOURCES_MAX);
}

/** 프롬프트에 싣는 자료 목록 줄(데이터 블록에 넣어 씀). 폴더는 이름만 적습니다. */
export const sourceLines = (sources) => sources.map((s) => `${s.id} · ${s.kind === 'guide' ? '봇 지침' : s.kind === 'folder' ? `작업 폴더 ${s.title}` : s.url || s.title}`).join('\n'); // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)

/**
 * 답 끝의 ```json 블록을 떼어 읽습니다. 마지막 블록만 봅니다.
 * @returns {{ json: object|null, rest: string }} rest: 블록을 뺀 글(블록이 없으면 그대로)
 */
export function takeJson(text) {
  const raw = String(text || '');
  // 줄로 나눠 여는 줄마다 같은 표시로만 된 다음 줄을 찾아요. 닫지 않은 블록이 이어지는 답에서도 시간이 길이만큼만 늘어요.
  const lines = raw.split('\n');
  const closes = new Map(); // 표시 → 그 표시로만 된 줄 번호(뒤에서부터)
  for (let i = lines.length - 1; i >= 0; i--) {
    const mark = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(lines[i])?.[1];
    if (mark) closes.has(mark) ? closes.get(mark).push(i) : closes.set(mark, [i]);
  }
  let last = null;
  for (let i = 0; closes.size && i < lines.length; i++) {
    const ends = closes.get(/^[ \t]*(`{3,}|~{3,})[ \t]*json[ \t]*$/i.exec(lines[i])?.[1]);
    while (ends?.length && ends.at(-1) < i + 2) ends.pop();
    if (ends?.length) { last = [i, ends.at(-1)]; i = ends.at(-1); }
  }
  if (!last) return { json: null, rest: raw };
  const [from, to] = last;
  const rest = [...lines.slice(0, from), ...lines.slice(to + 1)].join('\n').trim();
  try {
    const json = JSON.parse(lines.slice(from + 1, to).join('\n'));
    return { json: json && typeof json === 'object' && !Array.isArray(json) ? json : null, rest };
  } catch {
    return { json: null, rest };
  }
}

// 한 줄에서 그 자료(주소·폴더 이름)를 말하는 까닭을 찾습니다(모델이 JSON 을 쓰지 않았을 때 [못 읽은 것]에서).
function reasonIn(unread, needle) {
  if (!needle) return '';
  // 앱이 덧붙인 "본문 확인이 필요한 링크: …" 줄은 까닭이 아니라 목록이라 보지 않습니다.
  const hit = String(unread || '').split('\n').find((l) => l.includes(needle) && !l.startsWith('본문 확인이 필요한 링크')); // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)
  return hit ? line(hit.replace(/^(?:[-*•·]|\d{1,2}[.)])\s+/, '').replace(needle, '').replace(/^[\s|:：,·-]+/, ''), 100) || REASON_TEXT.unread : ''; // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)
}

/**
 * 자료마다 읽음·일부만·못 읽음과 까닭, 고칠 방법을 정합니다. 앱이 직접 확인한 사실이 모델의 말보다 우선합니다.
 * - 링크: ohabout 이 읽었거나 연결된 도구가 실제로 읽은 기록(readUrls)이 있어야 읽음. 없으면 못 읽음(모델이 읽었다고 해도).
 * - AI 지침: 이 기기에서 열 수 없으면 못 읽음, 아니면 읽음(프롬프트에 그대로 실림).
 * - 폴더: 이 Mac 에 없으면 못 읽음. 그 밖에는 모델의 말, 말이 없으면 [못 읽은 것]에 그 폴더가 있는지.
 * fix: 'connector'(연결된 도구 확인) | 'folder'(폴더 다시 선택) | 'open'(링크 열기) | ''
 */
export function sourceStatus(sources, reported, { readUrls = new Set(), unread = '', missing = new Set() } = {}) {
  const said = new Map((Array.isArray(reported) ? reported : []).filter((r) => r && typeof r.id === 'string').map((r) => [r.id, r]));
  return sources.map((s) => {
    const r = said.get(s.id);
    let status = SOURCE_STATUS.includes(r?.status) ? r.status : '';
    let reason = line(r?.reason, 100);
    if (s.kind === 'guide') {
      status = s.locked ? 'unread' : status === 'partial' ? 'partial' : 'read';
      if (s.locked) reason = REASON_TEXT.guideLocked;
    } else if (s.kind === 'link') {
      if (s.locked) { status = 'unread'; reason = REASON_TEXT.linkLocked; }
      else if (readUrls.has(s.url)) status = status === 'partial' ? 'partial' : 'read';
      else {
        status = 'unread';
        if (!reason || r?.status === 'read') reason = reasonIn(unread, s.url) || REASON_TEXT.linkUnverified;
      }
    } else if (s.kind === 'folder') {
      if (missing.has(s.path)) { status = 'unread'; reason = REASON_TEXT.folderMissing; }
      else if (!status) {
        reason = reasonIn(unread, s.path) || reasonIn(unread, s.title);
        status = reason ? 'unread' : 'read';
      }
    }
    if (status === 'read') reason = '';
    else if (!reason) reason = status === 'partial' ? REASON_TEXT.partial : REASON_TEXT.unread;
    const fix = status === 'read' || s.locked ? ''
      : s.kind === 'folder' ? 'folder'
      : s.kind === 'link' ? (['jira', 'confluence'].includes(linkKind(s.url)?.service) || /커넥터|connector|mcp|인증|로그인|권한|토큰|연결|login|auth/i.test(reason) ? 'connector' : 'open') // hangul-ok: flow brief card data and a text match on the line the flow appends (Part A flow)
      : '';
    // 앱이 직접 정한 까닭이면 코드를 함께 실어, 화면이 지금 언어로 보여 줘요(모델이 쓴 까닭은 코드가 없어 그대로).
    const reasonCode = Object.keys(REASON_TEXT).find((k) => REASON_TEXT[k] === reason) || '';
    return { ...s, status, ...(reason ? { reason } : {}), ...(reasonCode ? { reasonCode } : {}), ...(fix ? { fix } : {}) };
  });
}

// 요약 한 줄 { text, src: ['S1'] }: 모르는 번호는 뺍니다.
function rows(value, ids) {
  return (Array.isArray(value) ? value : []).map((x) => {
    const text = line(typeof x === 'string' ? x : x?.text, 120);
    if (!text) return null;
    const src = [...new Set((Array.isArray(x?.src) ? x.src : typeof x?.src === 'string' ? [x.src] : []).filter((id) => ids.has(id)))].slice(0, 3);
    return { text, src };
  }).filter(Boolean).slice(0, SUMMARY_ROWS_MAX);
}

/**
 * 채널 이해 요약: 목표 1~2줄, 범위·정해진 것·아직 정하지 않은 것 각 4줄까지. 줄마다 출처 자료 번호.
 * @returns {null | { goal: string, scope: object[], decided: object[], open: object[] }}
 */
export function briefSummary(json, sources) {
  const s = json?.summary;
  if (!s || typeof s !== 'object') return null;
  const ids = new Set(sources.map((x) => x.id));
  const out = { goal: line(s.goal, 200), scope: rows(s.scope, ids), decided: rows(s.decided, ids), open: rows(s.open, ids) };
  return out.goal || out.scope.length || out.decided.length ? out : null;
}

const nameKey = (text) => String(text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
export const DIRECTION_DIFF_FIELDS = ['produce', 'decider', 'done'];
const DIFF_MAX = 6;

/**
 * 방향 초안: 답 끝 JSON 의 direction.rows 를 앱의 행 모양으로 바꿉니다(알 수 없는 단계는 버리고 길이를 다듬음).
 * decider 는 구성원 이름이면 그 사람(userId)으로, 아니면 역할 이름으로 둡니다(같은 이름이 둘이면 비워 둠).
 * 인용은 앱이 원문과 대조하기 전이라(checkDirectionQuotes) 출처 칸은 임시 값이고, 대조 때 실제 출처로 바뀝니다.
 * @returns {object[] | null} 블록이 없거나 쓸 수 있는 줄이 없으면 null(방향 없이 예전처럼 진행)
 */
export function directionDraft(json, { stages = [], members = [] } = {}) {
  const raw = json?.direction?.rows;
  if (!Array.isArray(raw)) return null;
  const active = members.filter((m) => m && !m.disabled && Number.isSafeInteger(m.userId));
  const decider = (d) => {
    if (d && typeof d === 'object') return Number.isSafeInteger(d.userId) && !active.some((m) => m.userId === d.userId) ? { role: '' } : d;
    const key = nameKey(d);
    if (!key) return { role: '' };
    const hits = active.filter((m) => nameKey(m.name) === key);
    return hits.length === 1 ? { userId: hits[0].userId } : hits.length > 1 ? { role: '' } : { role: String(d) };
  };
  // AI 가 정할 사람을 비워 두면 그 단계의 담당 역할을 씁니다(역할이 없으면 비워 둠: 사람을 지어내지 않음).
  const withStageRole = (d, stage) => (!d.userId && !d.role && stageRoles(stage)[0] ? { role: stageRoles(stage)[0] } : d);
  const styleOf = new Map();
  const rows = cleanRows(raw.map((r) => (r && typeof r === 'object' ? {
    ...r,
    certainty: r.certainty === 'habit' ? 'guess' : r.certainty, // habit 표시는 앱(markHabit)만 달아요. AI 가 habit 이라고 적어도 따르지 않아요
    decider: r.decider && typeof r.decider === 'object' ? decider(r.decider) : withStageRole(decider(r.decider), stages.find((st) => st?.id === r.stageId)),
    quotes: (Array.isArray(r.quotes) ? r.quotes : []).map((q) => (typeof q === 'string' ? { src: 'guide', text: q } : { src: q?.src || 'guide', text: q?.text ?? q?.quote })),
    since: undefined,
  } : r)), stages);
  // style: AI 가 그 줄에서 따랐다고 적은 번호. markHabit 이 실제 목록과 대조할 때만 쓰고 지웁니다. cleanRows 가 남기는 줄(단계마다 처음 줄)의 것만 봅니다.
  for (const r of raw) if (r && typeof r === 'object' && typeof r.stageId === 'string' && !styleOf.has(r.stageId)) styleOf.set(r.stageId, typeof r.style === 'string' ? r.style.trim().slice(0, 40) : '');
  const out = rows.map((r) => (styleOf.get(r.stageId) ? { ...r, style: styleOf.get(r.stageId) } : r));
  return out.length ? out : null;
}

/**
 * 방향과 원문이 다른 점: 지금 단계의 줄에 대한 것만 남깁니다.
 * @returns {{ stageId: string, field: string, says: string, quote: string }[] | null} 블록이 없으면 null, 다른 점이 없으면 [].
 */
export function directionDiff(json, stageId) {
  const raw = json?.direction?.diff;
  if (!Array.isArray(raw)) return null;
  return raw.filter((d) => d && typeof d === 'object' && d.stageId === stageId && DIRECTION_DIFF_FIELDS.includes(d.field))
    .map((d) => ({ stageId, field: d.field, says: line(d.says, 160), quote: line(d.quote, 160) }))
    .filter((d) => d.says)
    .slice(0, DIFF_MAX);
}

export const REVIEW_OPS = ['add', 'remove', 'change'];
const REVIEW_CHANGES_MAX = 30;
const CONSULT_OPTIONS_MAX = 3;
const CONSULT_QUOTES_MAX = 4;
const CONSULT_LABELS = ['A', 'B', 'C'];

/**
 * 다시 검토 답 끝 JSON 의 review 를 읽습니다. 알 수 없는 구획·op 는 버립니다.
 * 근거 인용 확인은 부르는 쪽(checkReviewQuotes)이 합니다.
 * @returns {{ none: boolean, changes: object[], directionDiff: object[]|null } | null} review 칸이 없으면 null
 */
export function reviewAnswer(json) {
  const r = json?.review;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const changes = r.none === true ? [] : (Array.isArray(r.changes) ? r.changes : [])
    .filter((c) => c && typeof c === 'object' && SECTION_KEYS.includes(c.section) && REVIEW_OPS.includes(c.op))
    .map((c) => ({
      section: c.section,
      op: c.op,
      before: line(c.before, 300),
      after: line(c.after, 300),
      src: [...new Set((Array.isArray(c.src) ? c.src : typeof c.src === 'string' ? [c.src] : []).filter((id) => typeof id === 'string' && /^[MS]\d{1,3}$/.test(id)))].slice(0, 3),
      quote: line(c.quote, QUOTE_MAX),
    }))
    .filter((c) => (c.op === 'remove' ? c.before : c.after))
    .slice(0, REVIEW_CHANGES_MAX);
  const diff = Array.isArray(json?.direction?.diff)
    ? json.direction.diff.filter((d) => d && typeof d === 'object' && typeof d.stageId === 'string' && DIRECTION_DIFF_FIELDS.includes(d.field))
      .map((d) => ({ stageId: d.stageId, field: d.field, says: line(d.says, 160), quote: line(d.quote, 160) }))
      .filter((d) => d.says).slice(0, DIFF_MAX)
    : null;
  return { none: r.none === true || !changes.length, changes, directionDiff: diff?.length ? diff : null };
}

const consultOptions = (list) => (Array.isArray(list) ? list : [])
  .map((o) => ({ text: line(typeof o === 'string' ? o : o?.text, 200), impact: line(typeof o === 'string' ? '' : o?.impact, 200) }))
  .filter((o) => o.text).slice(0, CONSULT_OPTIONS_MAX)
  .map((o, i) => ({ label: CONSULT_LABELS[i], ...o }));

const consultOf = (c) => {
  const to = line(c?.to, 80);
  const issue = line(c?.issue, 200);
  const options = consultOptions(c?.options);
  if (!to || !issue || options.length < 2) return null;
  const quotes = (Array.isArray(c.quotes) ? c.quotes : []).map((q) => ({ src: line(q?.src, 200), text: line(q?.text, QUOTE_MAX) })).filter((q) => q.src && q.text).slice(0, CONSULT_QUOTES_MAX);
  return { to, issue, why: line(c.why, 200), options, quotes };
};

/**
 * 협의 요청 초안: 답 끝 JSON 의 consult 를 먼저 읽고, 없거나 쓸 수 없으면 글의 [협의] 블록을 읽습니다.
 * 블록 모양: "- @이름: 정할 것" 다음에 "A. 방법 | 달라지는 것" 줄 2~3개.
 * 인용은 블록에 없어 빈 목록입니다(앱이 원문과 대조하기 전의 초안).
 * @returns {{ to: string, issue: string, why: string, options: {label,text,impact}[], quotes: {src,text}[] } | null} 둘 다 없으면 null(예전 [질문] 길)
 */
export function consultDraft(json, text) {
  const fromJson = json?.consult && typeof json.consult === 'object' ? consultOf(json.consult) : null;
  if (fromJson) return fromJson;
  const m = /^\[협의\][ \t]*(.*)$/m.exec(String(text || '')); // hangul-ok: AI 답 형식의 표지
  if (!m) return null;
  const rest = String(text).slice(m.index + m[0].length);
  const end = /^\[[^\]\n]+\]/m.exec(rest);
  const lines = [m[1], ...(end ? rest.slice(0, end.index) : rest).split(/[\n\r\u2028\u2029]/)].map((l) => l.trim()).filter(Boolean);
  const head = lines.map((l) => /^[-*•]?\s*@(\S+?)\s*[:：]\s*(.+)$/.exec(l)).find(Boolean);
  const options = lines.map((l) => /^[-*•]?\s*([A-C])\s*[.):：]\s*(.+)$/.exec(l)).filter(Boolean)
    .map((o) => { const [t, impact = ''] = o[2].split('|'); return { text: t, impact }; });
  return head ? consultOf({ to: head[1], issue: head[2], options }) : null;
}

/**
 * 제안 카드 정보: [할 일] 줄과 같은 제목으로 적은 tasks 와, 다른 사람을 기다리는 waiting.
 * @returns {{ tasks: object[], waiting: { title: string, who: string, what: string }[] } | null}
 */
export function planCards(json, sources) {
  if (!json || !Array.isArray(json.tasks) && !Array.isArray(json.waiting)) return null;
  const ids = new Set(sources.map((x) => x.id));
  const person = (b) => (b && typeof b === 'object' && (b.who || b.what) ? { who: line(b.who, 60), what: line(b.what, 160) } : null);
  const tasks = (Array.isArray(json.tasks) ? json.tasks : []).slice(0, 10).map((t) => {
    if (!t || typeof t !== 'object') return null;
    const title = line(t.title, 200);
    if (!title) return null;
    const evidence = (Array.isArray(t.evidence) ? t.evidence : []).slice(0, 3).map((e) => ({
      sourceId: ids.has(e?.sourceId) ? e.sourceId : '', quote: line(e?.quote, QUOTE_MAX),
    })).filter((e) => e.quote);
    const blockedBy = person(t.blockedBy);
    return { title, why: line(t.why, 160), done: line(t.done, 160), certainty: CERTAINTY.includes(t.certainty) ? t.certainty : 'guess', evidence, ...(blockedBy ? { blockedBy } : {}) };
  }).filter(Boolean);
  const waiting = (Array.isArray(json.waiting) ? json.waiting : []).slice(0, 10).map((w) => (w && typeof w === 'object' ? { title: line(w.title, 200), who: line(w.who, 60), what: line(w.what, 160) } : null))
    .filter((w) => w && (w.title || w.what));
  return { tasks, waiting };
}

/** 제안 항목에 같은 제목(띄어쓰기·꾸밈 무시)의 카드 정보를 붙입니다. */
export function withCards(items, tasks) {
  if (!tasks?.length) return items;
  const key = (t) => normalize(t).toLowerCase();
  const byTitle = new Map(tasks.map((t) => [key(t.title), t]));
  const claimed = new Set(items.map((item) => byTitle.get(key(item.title))).filter(Boolean));
  return items.map((item, i) => {
    // 제목을 조금 바꿔 적은 카드: 수가 같고 그 자리의 카드를 다른 항목이 제목으로 가져가지 않았을 때만 순서로 맞춥니다.
    const card = byTitle.get(key(item.title)) || (items.length === tasks.length && !claimed.has(tasks[i]) ? tasks[i] : null);
    if (!card) return item;
    const { title, ...rest } = card;
    return { ...item, ...rest };
  });
}

/**
 * 카드의 근거 인용을 앱이 가진 원문(지침·읽은 문서 발췌·확인된 인용·조건 답)에서 찾아 checked 를 붙입니다.
 * 앱이 원문 전체를 가진 자료(AI 지침)를 인용했는데 찾을 수 없으면 그 인용은 버립니다.
 * 남은 근거가 없는 "문서로 확인"은 "추정"으로 낮춥니다(근거가 없는데 확인됐다고 보이지 않게). 원문을 앱이 갖지 않은 링크 인용은
 * 남기되 checked 가 false 라 화면에 "원문 미확인"으로 보입니다.
 * 이미 원문 확인을 거친 sourceQuote 가 있으면 근거가 없는 카드에 그것을 근거로 붙입니다.
 */
export function checkEvidence(item, { texts = [], sources = [] } = {}) {
  if (!item.certainty) return item;
  const known = texts.map(normalize).filter(Boolean);
  const guideIds = new Set(sources.filter((s) => s.kind === 'guide').map((s) => s.id));
  const found = (quote) => { const q = normalize(quote); return !!q && known.some((t) => t.includes(q)); };
  let evidence = (item.evidence || []).map((e) => ({ ...e, checked: found(e.quote) })).filter((e) => e.checked || !guideIds.has(e.sourceId));
  if (!evidence.length && item.sourceQuote) {
    const src = item.sourceUrl ? sources.find((s) => s.url === item.sourceUrl) : sources.find((s) => s.kind === 'guide');
    evidence = [{ sourceId: src?.id || '', quote: line(item.sourceQuote, QUOTE_MAX), checked: !item.sourceReported }];
  }
  const certainty = item.certainty === 'doc' && !evidence.length ? 'guess' : item.certainty;
  return { ...item, evidence, certainty };
}
