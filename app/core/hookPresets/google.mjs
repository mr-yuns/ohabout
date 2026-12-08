// Google(Gmail·Google Calendar) 연결(서비스 봇 설계안 4.3 Google·4.4·6.4, 9절 PR 12)의 범위·규칙·글 바꾸기. 방 핵심의 순수 함수만 둬요.
// 방 서버(server/src/hookPresets/google.mjs, 같은 사본: app/test/hookPresets.test.mjs 가 견줌)는 트리거 events 모양 확인(cleanGmailRule·cleanCalendarRule)에만 쓰고,
// Mac(electron/serviceBots/google/)이 1분 확인·규칙 맞추기·자료 만들기에, Mac 화면이 규칙 시트·문장에 써요.
// 서버는 메일·일정 내용을 보지 않아요: Mac 이 주인 공개 열쇠로 봉해 대기열에 넣어요.
//
//   GOOGLE_SCOPE·googleScopes     OAuth 범위(읽기 + 초안 기본, 보내기·일정 고치기는 봇에서 켤 때만 추가 동의)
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
/** 로그인할 때 청할 범위. 기본은 메일 읽기·초안·캘린더 읽기, 보내기·일정 고치기는 켤 때만 */
export function googleScopes({ send = false, calendarWrite = false } = {}) {
  const s = GOOGLE_SCOPE;
  return [s.openid, s.email, s.gmailRead, s.gmailCompose, s.calRead, ...(send ? [s.gmailSend] : []), ...(calendarWrite ? [s.calEvents] : [])];
}
/** 받은 범위 → 화면 칩(설정 › 연결·마법사 마지막 걸음) */
export function scopeChips(granted = []) {
  const g = new Set(granted);
  const s = GOOGLE_SCOPE;
  return [
    // hangul-ok-start: 한국어 원본 이름표(데이터): 화면은 src/lib/svcText.js 가 bots.* 사전으로 그리고 ko 값이 같은지 시험이 봐요
    { label: '이메일 읽기', on: g.has(s.gmailRead) },
    { label: '답장 초안', on: g.has(s.gmailCompose) },
    { label: g.has(s.gmailSend) ? '보내기(늘 내 승인)' : '보내기 없음', on: g.has(s.gmailSend), off: !g.has(s.gmailSend) },
    { label: '캘린더 읽기', on: g.has(s.calRead) || g.has(s.calEvents) },
    ...(g.has(s.calEvents) ? [{ label: '일정 수정', on: true }] : []),
    // hangul-ok-end
  ];
}
export const hasScope = (granted, key) => (granted || []).includes(GOOGLE_SCOPE[key]);

/** 실행 이벤트 이름표(PC 작업 확인 "Gmail 이벤트(새 메일)") */
// hangul-ok-start: 한국어 원본 이벤트 이름(데이터): 카드는 hooks.* 사전으로 그리고(hookCards 시험이 견줌) 에이전트 자료에도 써요
export const GMAIL_EVENT_LABEL = { mail: '새 이메일' };
export const CALENDAR_EVENT_LABEL = { soon: '곧 시작할 일정', invite: '새 초대' };
// hangul-ok-end
/** 봇 연결 플래그(svc_bot_connectors.scopes): Gmail [보내기 허용]·Calendar [일정 고치기 허용] */
export const GMAIL_FLAGS = ['send'];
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
  return `Gmail ${labels.join('·')}에${q} 새 이메일이 오면 → ${did}.${replySource ? ' 그 이메일 스레드에 답장 초안을 만들어요(보내지 않아요).' : ''}${r.skipOwn === false ? ' 내가 보낸 이메일로도 깨어나요 · 고리 한도만 막아요.' : ''}`;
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
/** 메일 HTML → 평문. 스타일·스크립트·주석·숨긴 요소(display:none·visibility:hidden·font-size:0·hidden 속성)를 지우고 줄을 남겨요. */
export function mailPlain(html) {
  let t = str(html);
  t = t.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head|title|template|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  // 숨긴 요소: 같은 이름의 닫는 꼬리까지(중첩은 겉 요소만 맞춰요)
  const hidden = /<([a-z][a-z0-9]*)\b(?=[^>]*(?:\bhidden\b|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d]*[1-9])|opacity\s*:\s*0(?![.\d]*[1-9])|max-height\s*:\s*0(?![.\d]*[1-9])))[^>]*>[\s\S]*?<\/\1\s*>/gi;
  for (let i = 0; i < 5 && hidden.test(t); i++) t = t.replace(hidden, ' ');
  t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table|section)>/gi, '\n').replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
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
