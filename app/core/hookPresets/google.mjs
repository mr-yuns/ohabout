// Google(Gmail·Google Calendar) 연결(서비스 봇 설계안 4.3 Google·4.4·6.4, 9절 PR 12)의 범위·규칙·글 바꾸기. 방 핵심의 순수 함수만 둬요.
// 방 서버(server/src/hookPresets/google.mjs, 같은 사본: app/test/hookPresets.test.mjs 가 견줌)는 트리거 events 모양 확인(cleanGmailRule·cleanCalendarRule)에만 쓰고,
// Mac(electron/serviceBots/google/)이 1분 확인·규칙 맞추기·자료 만들기에, Mac 화면이 규칙 시트·문장에 써요.
// 서버는 메일·일정 내용을 보지 않아요: Mac 이 주인 공개 열쇠로 봉해 대기열에 넣어요.
//
//   GOOGLE_SCOPE·googleScopes·googleCan   하는 일마다 꼭 필요한 OAuth 범위와, 받은 범위로 그 일을 할 수 있는지(쓰는 것만 청해요, MA6b-19)
//   cleanGmailRule·gmailRuleSkip   Gmail 새 메일 규칙: { query(Gmail 검색 문법), labels(라벨 번호), skipOwn(기본 켬) }
//   cleanCalendarRule·calendarSkip Calendar 규칙: { calendars, soon(곧 시작), minutes(5·10·15·30·60), invites(새 초대), attendeesOnly, acceptedOnly, onlineOnly, skipOwn }
//   mailPlain                      메일 HTML → 평문(숨은 글자·스타일·스크립트를 지움, 6.4)
//   gmailEventText·calendarEventText  에이전트에게 줄 자료와 그대로 올리기 문장(Gmail 은 보낸 사람·제목·링크만, 4절)
import { clean, hookError, rawCard } from './events.mjs';
import { koT, sharedText } from '../i18n/index.mjs';

export const GOOGLE_SCOPE = {
  openid: 'openid',
  email: 'email',
  gmailRead: 'https://www.googleapis.com/auth/gmail.readonly',
  gmailCompose: 'https://www.googleapis.com/auth/gmail.compose',
  gmailSend: 'https://www.googleapis.com/auth/gmail.send',
  calRead: 'https://www.googleapis.com/auth/calendar.readonly',
  calEvents: 'https://www.googleapis.com/auth/calendar.events',
};
// 하는 일 → 꼭 있어야 하는 범위. 초안 보내기(drafts.send)는 gmail.send 만으로는 안 되고 gmail.compose 가 있어야 해요.
const NEEDS = { mail: ['gmailRead'], calendar: ['calRead'], draft: ['gmailRead', 'gmailCompose'], send: ['gmailRead', 'gmailCompose', 'gmailSend'], calendarWrite: ['calRead', 'calEvents'] };
/** 구글에 청하는 일: mail 메일 읽기 · calendar 일정 읽기 · draft 답장 초안 · send 보내기 · calendarWrite 일정 고치기 */
export const GOOGLE_USES = Object.keys(NEEDS);
const needs = (uses) => new Set(GOOGLE_USES.filter((u) => uses?.[u] === true).flatMap((u) => NEEDS[u]).map((k) => GOOGLE_SCOPE[k]));
/** 로그인할 때 청할 범위: 할 일(uses)에 필요한 것과 이미 받은 것(granted). 설치 앱은 조금씩 더할 수 없어 받은 것도 늘 함께 청해요 */
export function googleScopes(uses, granted = []) {
  const want = needs(uses);
  const { openid, email, ...rest } = GOOGLE_SCOPE;
  return [openid, email, ...Object.values(rest).filter((s) => want.has(s) || granted.includes(s))];
}
/** 받은 범위로 이 일들을 모두 할 수 있는지 */
export const googleCan = (granted, uses) => [...needs(uses)].every((s) => (granted || []).includes(s));

/** 실행 이벤트 이름표(PC 작업 확인 "Gmail 이벤트(새 메일)") */
// hangul-ok-start: 한국어 원본 이벤트 이름(데이터): 카드는 hooks.* 사전으로 그리고(hookCards 시험이 견줌) 에이전트 자료에도 써요
export const GMAIL_EVENT_LABEL = { mail: '새 이메일' };
export const CALENDAR_EVENT_LABEL = { soon: '곧 시작할 일정', invite: '새 초대' };
// hangul-ok-end
/** 봇 연결 플래그(svc_bot_connectors.scopes): Gmail [보내기 허용]·Calendar [일정 고치기 허용] */
export const GMAIL_FLAGS = ['draft', 'send'];
export const CALENDAR_FLAGS = ['write'];
export const SOON_MINUTES = [5, 10, 15, 30, 60];

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const LIST_MAX = 30;
const cleanList = (v, test, what) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > LIST_MAX) throw hookError('errors.hookListMax', { what, max: LIST_MAX });
  const out = [...new Set(v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))];
  const bad = out.find((x) => !test(x));
  if (bad) throw hookError('errors.hookBad', { what, value: bad.slice(0, 40) });
  return out;
};
const bool = (raw, k, def) => {
  if (raw[k] === undefined) return def;
  if (typeof raw[k] !== 'boolean') throw hookError('errors.hookBadToggle');
  return raw[k];
};
const onlyKeys = (raw, known) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw hookError('errors.bad_events');
  const extra = Object.keys(raw).find((k) => !known.includes(k));
  if (extra) throw hookError('errors.hookUnknownField', { field: extra.slice(0, 30) });
};
// Gmail 라벨 번호(INBOX·IMPORTANT·Label_123 꼴)와 캘린더 번호(primary·메일 주소 꼴·…@group.calendar.google.com)
export const isGmailLabel = (v) => typeof v === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_\-/.]{0,99}$/.test(v);
export const isCalendarId = (v) => typeof v === 'string' && (v === 'primary' || /^[A-Za-z0-9._%+\-#]{1,120}@[A-Za-z0-9.\-]{1,120}$/.test(v));
const QUERY_MAX = 500;

// ---------- Gmail 새 메일 규칙

/** 트리거 events 모양 확인(던지면 400). 거르기 없이 모든 새 메일로 깨우는 규칙도 돼요(받은편지함 기본). */
export function cleanGmailRule(raw) {
  onlyKeys(raw, ['query', 'labels', 'skipOwn']);
  const query = str(raw.query).replace(/[\u0000-\u001f]/g, ' ').trim();
  if (raw.query !== undefined && typeof raw.query !== 'string') throw hookError('errors.hookBadQuery');
  if (query.length > QUERY_MAX) throw hookError('errors.hookQueryMax', { max: QUERY_MAX });
  const labels = cleanList(raw.labels, isGmailLabel, 'labels');
  return { query, labels: labels.length ? labels : ['INBOX'], skipOwn: bool(raw, 'skipOwn', true) };
}
/**
 * 새 메일 하나가 규칙에 맞는지(검색 문법은 Mac 이 Gmail 에 물어 matchedQuery 로 넘김). → '' 또는 까닭
 * m: { labelIds, own(내가 보낸 메일) }, matchedQuery: 검색에 맞았는지(검색이 없으면 true)
 */
export function gmailRuleSkip(rule, m, { matchedQuery = true } = {}) {
  const r = rule || {};
  const labels = r.labels?.length ? r.labels : ['INBOX'];
  if (!labels.some((l) => (m.labelIds || []).includes(l))) return 'label';
  if (r.skipOwn !== false && m.own) return 'own_action';
  if (r.query && !matchedQuery) return 'query';
  return '';
}
/** 규칙 미리 보기 문장. labelName(번호 → 이름) */
export function gmailRuleSentence(rule, { room = '', action = 'ai', replySource = false, labelName = (l) => l } = {}) {
  const r = rule || {};
  // hangul-ok-start: 한국어 원본 규칙 문장: 화면은 src/lib/svcText.js 가 bots.rule.* 로 그리고 ko 가 같은지 시험이 봐요
  const labels = (r.labels?.length ? r.labels : ['INBOX']).map((l) => (l === 'INBOX' ? '받은편지함' : labelName(l)));
  const q = r.query ? ` ‘${r.query}’에 맞는` : '';
  const to = room || '봇 화면';
  const did = action === 'raw' ? `보낸 사람·제목을 ${to}에 올려요` : `에이전트가 살펴 ${to}에 올려요`;
  return `Gmail ${labels.join('·')}에${q} 새 이메일이 오면 → ${did}.${replySource ? ' 그 이메일 스레드에 답장 초안을 만들어요(보내지 않아요).' : ''}${r.skipOwn === false ? ' 내가 보낸 이메일로도 시작해요.' : ''}`;
  // hangul-ok-end
}

// ---------- Calendar 규칙(곧 시작할 일정·새 초대)

export function cleanCalendarRule(raw) {
  onlyKeys(raw, ['calendars', 'soon', 'minutes', 'invites', 'attendeesOnly', 'acceptedOnly', 'onlineOnly', 'skipOwn']);
  const calendars = cleanList(raw.calendars, isCalendarId, 'calendars');
  const soon = bool(raw, 'soon', true);
  const invites = bool(raw, 'invites', false);
  if (!soon && !invites) throw hookError('errors.hookPickKind');
  const minutes = raw.minutes === undefined ? 10 : raw.minutes;
  if (!SOON_MINUTES.includes(minutes)) throw hookError('errors.hookBadMinutes', { list: SOON_MINUTES.join('·') });
  return {
    calendars: calendars.length ? calendars : ['primary'], soon, minutes, invites,
    attendeesOnly: bool(raw, 'attendeesOnly', false), acceptedOnly: bool(raw, 'acceptedOnly', false), onlineOnly: bool(raw, 'onlineOnly', false), skipOwn: bool(raw, 'skipOwn', true),
  };
}
/** 일정이 온라인 회의인지(Meet 링크·회의 자료·위치의 주소) */
export const isOnline = (ev) => !!(ev?.hangoutLink || ev?.conferenceData?.entryPoints?.length || /https?:\/\//.test(str(ev?.location)));
const selfOf = (ev) => (ev?.attendees || []).find((a) => a?.self) || null;
/** 내가 만든(주인·만든 사람이 나) 일정인지 */
export const ownEvent = (ev) => !!(ev?.organizer?.self || ev?.creator?.self);
/** 새 초대인지: 남이 만든 일정에 내가 아직 답하지 않음 */
export const isInvite = (ev) => ev?.status !== 'cancelled' && !ownEvent(ev) && selfOf(ev)?.responseStatus === 'needsAction';
/** 일정 시작 시각(밀리초). 하루 종일 일정은 null(곧 시작 알림을 하지 않음) */
export function startMs(ev) {
  const t = ev?.start?.dateTime;
  if (!t) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}
/**
 * 일정 하나가 규칙에 맞는지. kind: 'soon'|'invite', calendarId: 그 일정의 캘린더 → '' 또는 까닭
 * 내 행동 빼기: 내가 만든 일정은 "새 초대"로 깨우지 않아요. 곧 시작 알림은 내 행동이 아니라서 내 일정도 깨워요(4절 예외 ④).
 */
export function calendarSkip(rule, ev, { kind, calendarId = 'primary' } = {}) {
  const r = rule || {};
  if (!(r.calendars?.length ? r.calendars : ['primary']).includes(calendarId)) return 'calendar';
  if (ev?.status === 'cancelled') return 'cancelled';
  if (kind === 'soon' && !r.soon) return 'kind';
  if (kind === 'invite' && !r.invites) return 'kind';
  if (kind === 'invite' && r.skipOwn !== false && ownEvent(ev)) return 'own_action';
  if (r.attendeesOnly && (ev?.attendees || []).filter((a) => !a?.resource).length < 2) return 'attendees';
  if (r.acceptedOnly && kind === 'soon' && !ownEvent(ev) && selfOf(ev)?.responseStatus !== 'accepted') return 'accepted';
  if (r.onlineOnly && !isOnline(ev)) return 'online';
  return '';
}
export function calendarRuleSentence(rule, { room = '', action = 'ai', replySource = false, calendarName = (c) => c } = {}) {
  const r = rule || {};
  // hangul-ok-start: 한국어 원본 규칙 문장: 화면은 src/lib/svcText.js 가 bots.rule.* 로 그리고 ko 가 같은지 시험이 봐요
  const cals = (r.calendars?.length ? r.calendars : ['primary']).map((c) => (c === 'primary' ? '내 캘린더' : calendarName(c))).join('·');
  const what = [r.soon !== false ? `일정 시작 ${r.minutes || 10}분 전` : '', r.invites ? '새 초대가 오면' : ''].filter(Boolean).join(' · ');
  const only = [r.attendeesOnly ? '참석자 있는' : '', r.acceptedOnly ? '수락한' : '', r.onlineOnly ? '온라인 회의' : ''].filter(Boolean);
  const to = room || '봇 화면';
  const did = action === 'raw' ? `제목·시각을 ${to}에 올려요` : `에이전트가 준비해 ${to}에 올려요`;
  return `Google Calendar ${cals}${only.length ? `의 ${only.join('·')} 일정` : ''}: ${what || '일정'} → ${did}.${replySource ? ' 일정 설명 끝에 메모를 더해요(일정 수정 허용 필요).' : ''}`;
  // hangul-ok-end
}

// ---------- 글 바꾸기

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const DROP_TAGS = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg']);
/** 숨기는 속성과 스타일이 시작하는 자리(겹친 것도: visibility:hidden 안의 hidden) */
const HIDING = /(?=\bhidden\b|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d]*[1-9])|opacity\s*:\s*0(?![.\d]*[1-9])|max-height\s*:\s*0(?![.\d]*[1-9]))/gi;
/**
 * <이름 …> 부터 같은 이름의 첫 닫는 꼬리까지를 빈칸 하나로. 닫는 꼬리가 없으면 그대로 둬요.
 * 식 하나로 찾으면 여는 꼬리마다 글 끝까지 다시 읽어 길이의 제곱으로 느려져요. 닫는 꼬리와 숨기는 속성의 자리를 먼저 한 번씩만 모아요.
 * hidden: 숨긴 요소만(꼬리 안에 숨기는 속성이 있는 것). 아니면 DROP_TAGS 의 요소.
 */
function dropElements(text, hidden) {
  const ends = new Map(); // 이름 → 닫는 꼬리들 { at, to }. next: 다음에 볼 것
  for (const m of text.matchAll(/<\/([a-z][a-z0-9]*)\s*>/gi)) {
    const name = m[1].toLowerCase();
    if (!ends.has(name)) ends.set(name, { next: 0, list: [] });
    ends.get(name).list.push({ at: m.index, to: m.index + m[0].length });
  }
  const hides = hidden ? Array.from(text.matchAll(HIDING), (m) => m.index) : [];
  let hide = 0; // hides 에서 close 앞에 있는 것의 수
  let close = -1; // 지금 꼬리가 끝나는 >
  let out = '';
  let from = 0;
  const open = /<([a-z][a-z0-9]*)\b/gi;
  for (let m; (m = open.exec(text));) {
    const name = m[1].toLowerCase();
    let body = open.lastIndex;
    if (hidden) {
      if (close < body) close = text.indexOf('>', body);
      if (close < 0) break;
      while (hides[hide] < close) hide += 1;
      if (!hide || hides[hide - 1] < body) continue;
      body = close + 1;
    } else if (!DROP_TAGS.has(name)) continue;
    const end = ends.get(name);
    while (end && end.list[end.next]?.at < body) end.next += 1;
    const tail = end?.list[end.next];
    if (!tail) continue;
    out += `${text.slice(from, m.index)} `;
    from = open.lastIndex = tail.to;
  }
  return out + text.slice(from);
}
/** 마지막 닫는 표시까지만 바꿔요: 그 뒤의 여는 표시는 닫히지 않는데, 식은 여는 표시마다 글 끝까지 읽어요 */
const upTo = (text, close, re, to) => {
  const end = text.lastIndexOf(close) + close.length;
  return end < close.length ? text : text.slice(0, end).replace(re, to) + text.slice(end);
};
/** 메일 HTML → 평문. 스타일·스크립트·주석·숨긴 요소(display:none·visibility:hidden·font-size:0·hidden 속성)를 지우고 줄을 남겨요. 바깥 사람이 보낸 글이라 걸리는 시간이 길이에 비례해야 해요. */
export function mailPlain(html) {
  let t = dropElements(upTo(str(html), '-->', /<!--[\s\S]*?-->/g, ' '), false);
  // 숨긴 요소: 같은 이름의 닫는 꼬리까지(중첩은 겉 요소만 맞춰요)
  for (let i = 0; i < 5; i++) { const next = dropElements(t, true); if (next === t) break; t = next; }
  t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table|section)>/gi, '\n');
  t = upTo(upTo(t, '>', /<li\b[^>]*>/gi, '- '), '>', /<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
      return ENT[e.toLowerCase()] ?? m;
    })
    // 보이지 않는 글자(폭 없는 문자·방향 바꾸기)
    .replace(/[​-‏‪-‮⁠-⁤﻿­]/g, '')
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

export const MAIL_TEXT_MAX = 8000;
const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);
/** Gmail 메일 주소(웹에서 그 스레드 열기) */
export const gmailLink = (threadId) => (threadId && /^[A-Za-z0-9_-]{1,64}$/.test(threadId) ? `https://mail.google.com/mail/u/0/#all/${threadId}` : '');

/**
 * 새 메일 → 에이전트 자료(text)와 그대로 올리기 문장(rawText: 보낸 사람·제목·링크만, 본문은 넣지 않음).
 * m: { from, to, cc, subject, date, body(평문), attachments:[{ name, size }], threadId }
 */
export function gmailEventText(m) {
  // 곳 이름표: 저장하는 label(쓴 사람 언어, AI 자료에도 씀)과 보는 사람 언어로 다시 그릴 재료(labelL10n → ref.l10n, core/serviceBotText.mjs extLabelText)
  const labelL10n = { key: 'hooks.extLabel.gmail', params: { subject: m.subject ? clean(m.subject, 60) : '', none: !m.subject } };
  // hangul-ok-start: 에이전트(AI)에게 넘기는 자료 글
  const subject = clean(m.subject || '(제목 없음)', 200);
  const from = clean(m.from || '', 200);
  const url = gmailLink(m.threadId);
  // 그대로 올리기 글: 쓴 사람 언어(rawText)와 보는 사람 언어로 그릴 재료(rawL10n, i18n hooks 영역). 제목이 없으면 none(앞 낱말은 사전이 정해요)
  const { rawText, rawL10n } = rawCard('hooks.event.gmail', { from, subject: m.subject ? subject : '', none: !m.subject, url });
  const att = (m.attachments || []).slice(0, 20).map((a) => `- ${clean(a.name || '이름 없음', 120)} (${sizeText(Number(a.size) || 0)})`).join('\n');
  const body = str(m.body).slice(0, MAIL_TEXT_MAX);
  const facts = [
    '이벤트: 새 메일', `보낸 사람: ${from}`, m.to ? `받는 사람: ${clean(m.to, 300)}` : '', m.cc ? `참조: ${clean(m.cc, 300)}` : '', `제목: ${subject}`, m.date ? `보낸 때: ${clean(m.date, 60)}` : '',
    att ? `첨부(이름·크기만, 내용은 넣지 않았어요):\n${att}` : '',
  ].filter(Boolean).join('\n');
  return { rawText, rawL10n, text: `${facts}\n\n본문:\n${body || '(본문 없음)'}${str(m.body).length > MAIL_TEXT_MAX ? '\n…(뒤는 잘랐어요)' : ''}`, label: sharedText(labelL10n.key, labelL10n.params).text, labelL10n };
  // hangul-ok-end
}

/** 일정 시각 글의 재료: 시작 시각(밀리초, 하루 종일이면 0)·시간대·하루 종일 일정의 날짜(i18n hooks 영역의 when 이 그려요) */
const whenParams = (ev, tz) => ({ ms: startMs(ev) ?? 0, tz, day: str(ev?.start?.date) });
/** 일정 시각을 사람 말로(시간대 tz 기준, 예: 12/3(수) 10:00). 한국어: 에이전트 자료·옛 앱이 읽는 글이에요. */
export function whenText(ev, tz = 'Asia/Seoul') {
  return koT('hooks.when', whenParams(ev, tz));
}
/**
 * 일정 → 자료·그대로 올리기 문장. kind: soon·invite. 설명은 평문으로(HTML 이면 지움), 참석자는 이름·답만.
 */
export function calendarEventText(ev, { kind = 'soon', tz = 'Asia/Seoul', minutes = 0 } = {}) {
  // 곳 이름표: 저장하는 label(쓴 사람 언어)과 다시 그릴 재료 labelL10n(gmailEventText 와 같아요)
  const labelL10n = { key: 'hooks.extLabel.calendar', params: { title: ev?.summary ? clean(ev.summary, 60) : '', none: !ev?.summary, ...whenParams(ev, tz) } };
  // hangul-ok-start: 에이전트(AI)에게 넘기는 자료 글
  const title = clean(ev?.summary || '(제목 없음)', 200);
  const when = whenText(ev, tz);
  const url = typeof ev?.htmlLink === 'string' && /^https:\/\//.test(ev.htmlLink) ? ev.htmlLink : '';
  // 그대로 올리기 글: 쓴 사람 언어(rawText)와 보는 사람 언어로 그릴 재료(rawL10n, i18n hooks 영역). 일정은 그 시간대의 시각이에요(받는 사람 기기의 시간대가 아니라, 그래야 글이 모두에게 같아요).
  const { rawText, rawL10n } = rawCard('hooks.event.calendar', { kind, minutes: Number(minutes) || 0, title: ev?.summary ? title : '', none: !ev?.summary, ...whenParams(ev, tz), url });
  const people = (ev?.attendees || []).slice(0, 50).map((a) => `- ${clean(a.displayName || a.email || '?', 80)}${a.self ? '(나)' : ''} · ${{ accepted: '수락', declined: '거절', tentative: '미정', needsAction: '답 안 함' }[a.responseStatus] || '?'}`).join('\n');
  const desc = mailPlain(ev?.description || '').slice(0, MAIL_TEXT_MAX);
  const facts = [
    `이벤트: ${kind === 'invite' ? '새 초대' : `곧 시작할 일정${minutes ? `(${minutes}분 전)` : ''}`}`, `제목: ${title}`, `언제: ${when}`,
    ev?.organizer ? `주최: ${clean(ev.organizer.displayName || ev.organizer.email || '', 120)}${ev.organizer.self ? '(나)' : ''}` : '',
    ev?.location ? `장소: ${clean(ev.location, 200)}` : '', isOnline(ev) ? '온라인 회의: 예' : '', people ? `참석자:\n${people}` : '',
  ].filter(Boolean).join('\n');
  return { rawText, rawL10n, text: `${facts}${desc ? `\n\n설명:\n${desc}` : ''}`, label: sharedText(labelL10n.key, labelL10n.params).text, labelL10n };
  // hangul-ok-end
}
