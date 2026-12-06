// 서비스 봇 화면(서비스 봇 설계안 7절)의 계산: 상태 한 줄·목록 묶음·트리거 이름·예약 글·진행 카드 읽기·멘션·사용량·템플릿.
// 화면 없이 계산만 하므로 node 시험에서 바로 불러요(test/serviceBotsView.test.mjs).
import { clock, shortWhen, whenText } from './format.js';
import { draftMentionRanges, mentionSource } from './mentions.js';
import { ghGroupLabel, ghRuleSentence } from '../../core/hookPresets/github.mjs';
import { glGroupLabel, glRuleSentence } from '../../core/hookPresets/gitlab.mjs';
import { jiraGroupLabel, jiraRuleSentence } from '../../core/hookPresets/jira.mjs';
import { slackRuleSentence } from '../../core/hookPresets/slack.mjs';
import { calendarRuleSentence, gmailRuleSentence } from '../../core/hookPresets/google.mjs';
import { SERVICE_BOT } from '../../core/botName.mjs';
import { josa } from '../../core/roomTerms.mjs';
import { AUTO_LABEL, autoScheduleText, isAutoKind, openSuggestions, upkeepLine } from '../../core/serviceBotAuto.mjs';
import { failText } from '../../core/serviceBotText.mjs';
import { cleanSetup, setupsOf } from '../../core/serviceBotSetup.mjs';

export { SERVICE_BOT };
export const SVC_SHORTCUT = '⌘⇧B';
export const TABS = [
  { id: 'home', label: '홈' }, { id: 'chat', label: '대화' }, { id: 'connections', label: '연결' },
  { id: 'triggers', label: '트리거' }, { id: 'memory', label: '기억' }, { id: 'settings', label: '설정' },
];

// 화면 이름(설계안 6.1·6.2)
export const PERMISSIONS = [
  { id: 'ask', label: '매번 묻기', sub: '파일 쓰기·명령마다 승인' },
  { id: 'acceptEdits', label: '편집 자동 수락', sub: '파일은 바로, 명령은 승인' },
  { id: 'auto', label: '나 대신 판단', sub: '되는 플랫폼만' },
  { id: 'bypass', label: '모든 권한', sub: '묻지 않아요' },
];
export const permissionLabel = (id) => PERMISSIONS.find((p) => p.id === id)?.label || PERMISSIONS[0].label;
export const WHO = [
  { id: 'me', label: '나만', sub: '' },
  { id: 'room', label: '이 봇을 둔 곳의 구성원', sub: '봇을 둔 채널·다이렉트 메시지 사람들' },
  { id: 'list', label: '선택한 사람', sub: '' },
];
export const whoLabel = (id) => WHO.find((w) => w.id === id)?.label || WHO[0].label;
export const PRESET_LABEL = { generic: '범용', github: 'GitHub', gitlab: 'GitLab', jira: 'Jira' };
export const FOREIGN_NOTE = '다른 사람·웹훅이 시작한 실행은 무엇을 골라도 편집 자동 수락까지만 써요.';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n) => String(n).padStart(2, '0');
const hm = (h, m) => `${pad(h)}:${pad(m)}`;

/** 예약을 사람 말로: 평일 09:00 · 매일 18:30 · 매주 월 09:00 · 매시간 15분 · cron 0 9 1 * * */
// viewer: 보는 사람의 시간대(기본은 이 기기). 예약의 시간대가 이와 다를 때만 "(Asia/Seoul)"처럼 붙여요.
export function scheduleText(s, viewer = localZone()) {
  if (!s) return '예약';
  const zone = s.tz && s.tz !== viewer ? ` (${s.tz})` : '';
  if (s.cron) {
    const p = s.cron.trim().split(/\s+/);
    const [mi, h, dom, mon, dow] = p;
    const num = (v) => /^\d{1,2}$/.test(v);
    if (p.length === 5 && num(mi) && h === '*' && dom === '*' && mon === '*' && dow === '*') return `매시간 ${Number(mi)}분${zone}`;
    if (p.length === 5 && num(mi) && num(h) && dom === '*' && mon === '*') {
      const at = hm(Number(h), Number(mi));
      if (dow === '*') return `매일 ${at}${zone}`;
      if (dow === '1-5') return `평일 ${at}${zone}`;
      if (/^[0-6]$/.test(dow)) return `매주 ${WEEK[Number(dow)]} ${at}${zone}`;
    }
    return `cron ${s.cron}${zone}`;
  }
  if (s.rrule) return `반복 ${s.rrule.replace(/^FREQ=/, '').split(';')[0].toLowerCase()}${zone}`;
  return '예약';
}
export function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch { return 'Asia/Seoul'; }
}

/** 다음 실행 시각: "12월 3일(수) 오전 9:00", 오늘·내일은 "오늘 오후 6:00" */
export function nextText(iso, now = Date.now()) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date(now);
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
  if (diff === 0) return `오늘 ${clock(iso)}`;
  if (diff === 1) return `내일 ${clock(iso)}`;
  return `${d.getMonth() + 1}월 ${d.getDate()}일(${WEEK[d.getDay()]}) ${clock(iso)}`;
}

/** 지난 시각: "3분 전" · "2시간 전" · "어제 오후 5:02" · "11월 9일 오후 3:20" */
export function agoText(iso, now = Date.now()) {
  if (!iso) return '';
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  if (ms < 60e3) return '방금';
  if (ms < 3600e3) return `${Math.floor(ms / 60e3)}분 전`;
  if (ms < 6 * 3600e3) return `${Math.floor(ms / 3600e3)}시간 전`;
  return whenText(iso);
}

/** 걸린 시간 "40초"·"6분"·"1시간 5분" */
export function took(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return `${s}초`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
}
/** 토큰 수 "41만"·"3,200" */
export function tokens(n) {
  const v = Number(n) || 0;
  if (v >= 1e8) return `${Math.round(v / 1e7) / 10}억`;
  if (v >= 1e4) return `${Math.round(v / 1e3) / 10}만`;
  return v.toLocaleString('ko-KR');
}

/** 이번 주(지난 7일) 사용량: 실행 수 · 걸린 시간 · 토큰 */
export function weekUsage(runs = [], now = Date.now()) {
  const from = now - 7 * 864e5;
  let count = 0, ms = 0, tok = 0;
  for (const r of runs) {
    const at = Date.parse(r.endedAt || r.startedAt || r.createdAt || '');
    if (!Number.isFinite(at) || at < from || !['done', 'failed', 'cancelled'].includes(r.state)) continue;
    count++;
    ms += Number(r.usage?.ms) || 0;
    tok += (Number(r.usage?.inputTokens) || 0) + (Number(r.usage?.outputTokens) || 0);
  }
  return { count, ms, tokens: tok, text: count ? `이번 주 ${count}번 · ${took(ms)}${tok ? ` · ${tokens(tok)} 토큰` : ''}` : '이번 주 실행 없음' };
}

// ---------- 트리거

export const KIND_LABEL = { schedule: '예약', webhook: '웹훅', mention: '멘션', github: 'GitHub', gitlab: 'GitLab', jira: 'Jira', slack: 'Slack', gmail: 'Gmail', calendar: 'Google Calendar', lookaround: '둘러보기', upkeep: '기억 정리' };
/** 트리거 이름 한 줄(사람 말): "평일 09:00" · "GitHub 웹훅 · 그대로 올리기" · "멘션 @CI 지킴이" */
export function triggerTitle(t, botName = '', channelName = (c) => c) {
  if (!t) return '';
  if (t.kind === 'schedule') return scheduleText(t.schedule);
  if (isAutoKind(t.kind)) return `${AUTO_LABEL[t.kind]} · ${autoScheduleText(t.kind, t.schedule)}`; // PR 13
  if (t.kind === 'webhook') return `${PRESET_LABEL[t.hook?.preset] || '범용'} 웹훅${t.action === 'raw' ? ' · 그대로 올리기' : ''}`;
  if (t.kind === 'mention') return `멘션 @${botName || '봇'}`;
  if (t.kind === 'github' || t.kind === 'gitlab') {
    const g = (t.events?.groups || []).map(t.kind === 'gitlab' ? glGroupLabel : ghGroupLabel).join('·') || '이벤트';
    return `${g}${t.events?.repos?.length ? ` · ${t.events.repos.join(', ')}` : ''}${t.replySource ? ` · ${KIND_LABEL[t.kind]}에도 답` : ''}`;
  }
  if (t.kind === 'jira') {
    const g = (t.events?.groups || []).map(jiraGroupLabel).join('·') || '이벤트';
    return `${g}${t.events?.statuses?.length ? ` → ${t.events.statuses.join(', ')}` : ''}${t.events?.projects?.length ? ` · ${t.events.projects.join(', ')}` : ''}${t.replySource ? ' · Jira에도 답' : ''}`;
  }
  if (t.kind === 'slack') {
    const ch = (t.events?.channels || []).map((c) => `#${channelName(c)}`).join(', ') || '채널';
    return `${ch} 새 메시지${t.events?.words?.length ? ` · ‘${t.events.words.join('’·‘')}’` : ''}${t.replySource ? ' · 스레드에도 답' : ''}`;
  }
  if (t.kind === 'gmail') {
    const labels = (t.events?.labels?.length ? t.events.labels : ['INBOX']).map((l) => (l === 'INBOX' ? '받은편지함' : l)).join('·');
    return `Gmail ${labels} 새 이메일${t.events?.query ? ` · ${t.events.query}` : ''}${t.replySource ? ' · 답장 초안' : ''}`;
  }
  if (t.kind === 'calendar') {
    const e = t.events || {};
    const what = [e.soon !== false ? `시작 ${e.minutes || 10}분 전` : '', e.invites ? '새 초대' : ''].filter(Boolean).join('·');
    return `Google Calendar ${what || '일정'}${t.replySource ? ' · 일정에 메모' : ''}`;
  }
  return t.kind;
}
/** 홈 탭 "내 확인 필요" 줄의 어디서: 채널 실행이면 채널 이름, 아니면 실행기가 실은 깨운 것("GitHub 이벤트(CI 실패) · owner/api#12"), 옛 실행기는 "봇 대화" */
export const askWhereText = (a, roomTitle = () => '') => (a?.roomId ? roomTitle(a.roomId) : a?.where || '봇 대화');
/** 지시문 첫 줄(트리거 이름 옆에 붙이는 짧은 설명) */
export const firstLine = (text, max = 40) => {
  // 마크다운 꾸밈(머리 기호·굵게·코드 표시)은 빼고 글만
  const l = String(text || '').split('\n').map((x) => x.replace(/^[#>*\-\s]+/, '').replace(/\*\*|__|`/g, '').trim()).find(Boolean) || '';
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
};
/** 멈춘 까닭 꼬리표 */
export const ORIGIN_TAG = { template: '템플릿에서 옴', moved: '옛 봇에서 옮김', copy: '복사함' };

/** 트리거마다 마지막 실행(runs 는 최근 것부터) */
export function lastRunOf(triggerId, runs = []) {
  return runs.find((r) => r.triggerId === triggerId) || null;
}
/** 트리거 거르기 칩: 전체·켬·멈춤·실패·한 번도 안 돎 */
export function triggerFilter(t, runs, key) {
  const last = lastRunOf(t.id, runs);
  if (key === 'on') return t.state === 'on';
  if (key === 'paused') return t.state !== 'on';
  if (key === 'failed') return last?.state === 'failed';
  if (key === 'never') return !last && !t.lastAt;
  return true;
}

// ---------- 트리거 폼(설계안 7.3.3)

/** 저장된 예약 → 폼 값 { every:'hour'|'day'|'weekdays'|'week'|'cron', time, minute, day, cron, tz } */
export function scheduleForm(s) {
  const tz = s?.tz || localZone();
  const base = { every: 'weekdays', time: '09:00', minute: 0, day: 1, cron: '', tz };
  if (!s) return base;
  if (s.cron) {
    const p = s.cron.trim().split(/\s+/);
    const [mi, h, dom, mon, dow] = p;
    const num = (v) => /^\d{1,2}$/.test(v);
    if (p.length === 5 && num(mi) && h === '*' && dom === '*' && mon === '*' && dow === '*') return { ...base, every: 'hour', minute: Number(mi) };
    if (p.length === 5 && num(mi) && num(h) && dom === '*' && mon === '*') {
      const time = `${pad(Number(h))}:${pad(Number(mi))}`;
      if (dow === '*') return { ...base, every: 'day', time };
      if (dow === '1-5') return { ...base, every: 'weekdays', time };
      if (/^[0-6]$/.test(dow)) return { ...base, every: 'week', time, day: Number(dow) };
    }
    return { ...base, every: 'cron', cron: s.cron };
  }
  return { ...base, every: 'cron', cron: '' };
}
/** 폼 값 → 서버가 받는 예약(serviceBotSchedule cleanSchedule 의 받는 모양) */
export function scheduleFromForm(f) {
  const tz = f.tz || localZone();
  if (f.every === 'hour') return { every: 'hour', minute: Number(f.minute) || 0, tz };
  if (f.every === 'week') return { every: 'week', day: Number(f.day) || 0, time: f.time, tz };
  if (f.every === 'cron') return { cron: String(f.cron || '').trim(), tz };
  return { every: f.every === 'day' ? 'day' : 'weekdays', time: f.time, tz };
}
export const WEEKDAYS = WEEK;

/** 방에 둔 봇의 트리거 요약 한 줄(GET /api/rooms/:id/svc-bots 의 triggers): "예약 평일 09:00 · GitHub 웹훅(그대로 올리기) · 멘션". Mac ⋯ › 서비스 봇 창과 폰이 같은 글 */
export function triggerSummary(list = []) {
  const out = list.map((t) => (t.kind === 'schedule' ? `예약 ${scheduleText(t.schedule)}` : t.kind === 'webhook' ? `${PRESET_LABEL[t.preset] || '범용'} 웹훅${t.action === 'raw' ? '(그대로 올리기)' : ''}` : '멘션'));
  return out.length ? out.join(' · ') : '트리거 없음';
}

/** 폼 아래 미리 보기 문장 */
export function triggerSentence({ kind, schedule, preset = 'generic', action = 'ai', room = '', events = [], viewer = localZone() } = {}) {
  const where = room ? `${room}에 올려요` : '봇 화면에 남겨요';
  const doing = action === 'raw' ? `에이전트 없이 정해진 문장으로 ${where}` : `에이전트가 지시대로 일하고 결과를 ${where}`;
  if (kind === 'schedule') return `${scheduleText(schedule, viewer)}마다 → ${doing}.`;
  if (kind === 'webhook') return `${PRESET_LABEL[preset] || '범용'} 웹훅 주소로 서명된 요청이 오면${events.length ? `(${events.length}가지 이벤트만)` : ''} → ${doing}.`;
  if (kind === 'mention') return '봇을 둔 채널에서 @이름으로 부르면 → 부른 메시지와 스레드만 읽고 그 자리에 답해요.';
  return '';
}

// ---------- 봇 상태

const LIVE = ['running', 'needs_owner'];
/**
 * 봇 상태 한 줄(설계안 7.2: 위에 있는 것이 이김: 확인 필요 > 일하는 중 > 기다리는 중 > 실패 > 다음 실행 > 멈춤).
 * info: { asks: 그 봇의 확인 필요 수, runs: 그 봇의 진행 중·기다리는 실행(서버 svc.run), active: 이 Mac에서 도는 실행, next: 다음 예약 시각, lastFailed: 최근 실패 }
 * → { key, tone: 'warn'|'acc'|'bad'|'', text }
 */
export function botStatus(bot, info = {}, now = Date.now()) {
  const asks = Number(info.asks) || 0;
  const runs = info.runs || [];
  const active = info.active || [];
  if (asks > 0) return { key: 'asks', tone: 'warn', text: `확인 ${asks}개 · 승인을 기다려요` };
  const live = active[0] || runs.find((r) => LIVE.includes(r.state));
  if (live) return { key: 'running', tone: 'acc', text: live.step ? `일하는 중 · ${live.step}` : '일하는 중' };
  const waiting = runs.filter((r) => r.state === 'waiting_mac').length;
  if (waiting) return { key: 'waiting', tone: '', text: `기다리는 중 · ${waiting}개` };
  if (info.lastFailed) return { key: 'failed', tone: 'bad', text: '최근 실행이 실패했어요' };
  if (bot?.state === 'paused') return { key: 'paused', tone: '', text: '멈춤' };
  if (info.next) return { key: 'next', tone: '', text: `다음 실행 ${nextText(info.next, now)}` };
  return { key: 'idle', tone: '', text: bot?.places?.length ? `${bot.places.length}곳에 둠` : '아직 둔 곳이 없어요' };
}

/** 목록 묶음(설계안 7.2): 확인 필요 · 내 봇 · 이 Mac에서 실행하지 않음 */
export function groupBots(bots = [], askCount = () => 0, query = '') {
  const key = String(query || '').trim().toLowerCase();
  const shown = bots.filter((b) => !key || `${b.name} ${b.handle}`.toLowerCase().includes(key));
  const asks = shown.filter((b) => askCount(b.id) > 0);
  const mine = shown.filter((b) => !asks.includes(b) && b.thisMac !== false);
  const other = shown.filter((b) => !asks.includes(b) && b.thisMac === false);
  return [
    { key: 'asks', label: '확인 필요', tone: 'warn', bots: asks },
    { key: 'mine', label: '내 봇', tone: '', bots: mine },
    { key: 'other', label: '이 Mac에서 실행하지 않음', tone: '', bots: other },
  ].filter((g) => g.bots.length);
}

// ---------- 진행 카드(채널의 봇 글, 설계안 7.6)

/**
 * 봇 글 본문과 실행 상태(svc.run)로 카드 모양을 정해요. 본문은 Mac 실행기(serviceBots/post.mjs cardText)가 쓴 글이에요.
 * → { state: 'waiting'|'running'|'needs_owner'|'done'|'failed'|'cancelled'|'requeued'|'plain', step, steps, text, chips, error }
 */
export function cardOf(body, run = null) {
  const text = String(body || '');
  const lines = text.split('\n');
  const head = lines[0] || '';
  const out = { state: 'plain', step: '', steps: [], text, chips: [], error: '' };
  if (head.startsWith('⏳ 일하는 중')) {
    out.state = 'running';
    out.step = head.replace(/^⏳ 일하는 중\s*·?\s*/, '');
    out.steps = lines.slice(1).map((l) => l.replace(/^·\s*/, '').trim()).filter(Boolean);
    out.text = '';
  } else if (head.startsWith('🟠 주인의 확인을 기다려요')) {
    out.state = 'needs_owner';
    out.step = head.replace(/^🟠 주인의 확인을 기다려요\s*·?\s*/, '');
    out.text = '';
  } else if (head.startsWith('❌ 실행하지 못했어요')) {
    out.state = 'failed';
    out.error = head.replace(/^❌ 실행하지 못했어요:?\s*/, '');
    out.text = '';
  } else if (head.startsWith('⏹ 실행을 멈췄어요')) {
    out.state = 'cancelled';
    out.text = '';
  } else if (head.startsWith('⏸ 주인 Mac이 실행을 멈춰')) {
    out.state = 'requeued';
    out.text = '';
  } else {
    // 끝 카드: 마지막 문단이 "— 칩 · 칩" 이면 칩으로
    const m = /\n*—\s([^\n]+)\s*$/.exec(text);
    if (m) {
      out.chips = m[1].split(' · ').map((c) => c.trim()).filter(Boolean);
      out.text = text.slice(0, m.index).trim();
    }
    out.state = run ? 'done' : 'plain';
  }
  // 실행 상태가 더 새로우면 그것을 따라요(카드 글은 몇 초에 한 번 고쳐짐)
  if (run) {
    if (run.state === 'needs_owner') out.state = 'needs_owner';
    else if (run.state === 'running' && !['needs_owner'].includes(out.state)) out.state = out.state === 'plain' || out.state === 'requeued' ? 'running' : out.state;
    else if (run.state === 'waiting_mac' && out.state !== 'done') out.state = 'waiting';
  }
  return out;
}
/** 끝 카드 칩 하나: "PR #128 https://…" → { kind:'pr', label:'PR #128', url } */
export function chipOf(c) {
  const pr = /^PR #(\d+)\s+(https?:\/\/\S+)$/.exec(c);
  if (pr) return { kind: 'pr', label: `PR #${pr[1]}`, url: pr[2] };
  if (/^브랜치 /.test(c)) return { kind: 'branch', label: c };
  return { kind: 'plain', label: c };
}

// ---------- 멘션(설계안 7.6 끝, 6.2)

/** 방에 둔 서비스 봇 가운데 검색어에 맞는 멘션 후보(부를 수 없는 봇은 흐리게 + "○○님만") */
export function svcMentionCandidates(bots = [], query = '') {
  const key = String(query || '').toLowerCase();
  return bots.filter((b) => `${b.name} ${b.handle || ''}`.toLowerCase().includes(key)).slice(0, 20).map((b) => ({
    svcBot: true, id: b.id, name: b.name, ownerName: b.ownerName || '', canAsk: b.canAsk !== false, paused: b.state === 'paused',
  }));
}
/** 후보의 작은 글: "서비스 봇 · 김OO님" (+ 부를 수 없으면 "김OO님만") */
export function svcMentionRole(c) {
  const owner = c.ownerName ? `${c.ownerName}님` : '';
  if (!c.canAsk) return [SERVICE_BOT, owner ? `${owner}만 부를 수 있어요` : '부를 수 없어요'].join(' · ');
  return [SERVICE_BOT, owner, c.paused ? '멈춤' : ''].filter(Boolean).join(' · ');
}
/**
 * 보낼 글에서 부른 서비스 봇: 본문에 "@봇이름"이 있으면 그 봇. 부를 수 없는 봇이 있으면 error.
 * → { ids, error }
 */
export function svcMentionsOf(body, bots = [], members = []) {
  const text = String(body || '');
  if (!bots.length || !text.includes('@')) return { ids: [], error: '' };
  const names = [...bots, ...members].map((m) => m.name);
  const mentions = new Set(draftMentionRanges(text, mentionSource(names, false))
    .filter(([, end]) => !/^[\p{L}\p{M}\p{N}_]/u.test(text.slice(end)))
    .map(([start, end]) => text.slice(start + 1, end)));
  const hit = bots.filter((b) => mentions.has(b.name)).sort((a, b) => b.name.length - a.name.length);
  const blocked = hit.find((b) => b.canAsk === false);
  if (blocked) return { ids: [], error: `‘${blocked.name}’${josa(blocked.name, '은/는')} ${blocked.ownerName ? `${blocked.ownerName}님만` : '주인만'} 부를 수 있어요.` };
  return { ids: [...new Set(hit.map((b) => b.id))].slice(0, 5), error: '' };
}

// ---------- 알림 "내 확인 필요"(설계안 7.7)

// 승인 종류 이름(Mac·폰이 같은 말): PC 작업 확인 · 명령 실행 승인 · 파일 수정 승인 · <도구> 승인
// Mac 실행기의 확인 필요(kind 'svcRun'·tool)와 폰의 원격 승인 항목(svcBot.pcWork·act·tool)을 모두 받아요.
const CMD_TOOLS = ['Bash', 'commandExecution', 'execute', 'shell', 'exec_command', 'local_shell'];
const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'fileChange', 'apply_patch', 'edit', 'write'];
export function askKindName(a) {
  if (a?.svcBot?.pcWork || a?.kind === 'svcRun') return 'PC 작업 확인';
  if (a?.act === 'command' || CMD_TOOLS.includes(a?.tool)) return '명령 실행 승인';
  if (a?.act === 'file' || FILE_TOOLS.includes(a?.tool)) return '파일 수정 승인';
  return `${a?.tool || '도구'} 승인`;
}

/** 실행기의 확인 필요 한 줄 → 알림 목록 줄 */
export function askRow(a, roomTitle = '') {
  const what = askKindName(a);
  return { key: `svc:${a.id}`, title: `${a.botName || SERVICE_BOT} · ${what}`, sub: [SERVICE_BOT, roomTitle, agoText(a.createdAt)].filter(Boolean).join(' · ') };
}

// ---------- 홈(막대의 홈)의 "서비스 봇" 묶음: 내 확인 필요(맨 위) · 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과

/** 홈 서비스 봇 묶음에 보이는 줄 수(넘으면 [모두 보기]) */
export const HOME_SVC_MAX = 5;
const HOME_SVC_ORDER = { ask: 0, ext: 1, missed: 2, suggest: 3 };
/** 카드 머리의 종류 거르기(전체 · 승인 · 외부 요청 · 제안 · 실패). 승인에는 PC 작업 확인이 들어가요. 전체는 위 차례(종류 → 최근)대로. */
export const HOME_SVC_KINDS = [{ id: 'all', label: '전체' }, { id: 'ask', label: '승인' }, { id: 'ext', label: '외부 요청' }, { id: 'suggest', label: '제안' }, { id: 'missed', label: '실패' }];

/**
 * 홈의 서비스 봇 묶음: 승인·PC 작업 확인(asks) → 목록 밖 외부 요청·고리 한도 멈춤(extAsks 의 pending) → 실행하지 못한 요청(inbox 의 expired·failed)
 * → 둘러보기 제안(끝난 둘러보기의 남은 제안). 같은 종류 안에서는 최근 것부터. 기능을 끈 계정·봇이 없는 계정은 늘 빈 목록이에요.
 * 진행 중·기다리는 중·다가오는 예정·최근 결과는 아래 homeSvcGroups 가 따로 모아요.
 * inbox: 봇 번호 → GET /api/svc-bots/:id/inbox 의 items · runs: 봇 번호 → 실행(요약을 푼 것)
 * roomOk: 결과 채널이 지금 워크스페이스에 보이는지(막대 맨 위에서 고른 워크스페이스). 채널 없는 항목(봇 대화·둘러보기·외부 요청)은 늘 보여요.
 * kind: 'all' | 'ask' | 'ext' | 'suggest' | 'missed'(HOME_SVC_KINDS). 전체 목록(keepKind)에서는 고른 종류가 비어도 그대로 둬요.
 * → { items: [{ key, kind, botId, botName, at, ask?|ext?|item?|sug? }](max 개까지), total: 모든 종류의 수, counts: { ask, ext, suggest, missed }, kind: 실제로 보인 종류 }
 */
export function homeSvcItems({ enabled = false, bots = null, asks = [], extAsks = [], inbox = {}, runs = {}, roomOk = () => true, now = Date.now(), max = HOME_SVC_MAX, kind = 'all', keepKind = false } = {}) {
  const counts = { ask: 0, ext: 0, suggest: 0, missed: 0 };
  const pinned = keepKind && Object.hasOwn(counts, kind);
  const none = { items: [], total: 0, counts, kind: pinned ? kind : 'all' };
  if (!enabled || !Array.isArray(bots) || !bots.length) return none;
  const shown = (roomId) => roomId === null || roomId === undefined || roomOk(roomId);
  const byId = new Map(bots.map((b) => [b.id, b]));
  const nameOf = (id, fallback = '') => byId.get(id)?.name || fallback || SERVICE_BOT;
  const out = [];
  for (const a of asks || []) {
    if (!byId.has(a.botId) || !shown(a.roomId)) continue;
    out.push({ key: `ask:${a.id}`, kind: 'ask', botId: a.botId, botName: nameOf(a.botId, a.botName), at: a.createdAt || '', ask: a });
  }
  for (const a of extAsks || []) {
    if (a.state !== 'pending' || !byId.has(a.botId)) continue;
    out.push({ key: `ext:${a.id}`, kind: 'ext', botId: a.botId, botName: nameOf(a.botId, a.botName), at: a.createdAt || '', ext: a });
  }
  for (const bot of bots) {
    for (const i of inbox?.[bot.id] || []) {
      if (!['expired', 'failed'].includes(i.state) || !shown(i.roomId)) continue;
      out.push({ key: `missed:${i.id}`, kind: 'missed', botId: bot.id, botName: nameOf(bot.id), at: i.createdAt || '', item: i });
    }
    for (const sug of openSuggestions(runs?.[bot.id] || [], { now })) {
      out.push({ key: `sug:${sug.runId}:${sug.index}`, kind: 'suggest', botId: bot.id, botName: nameOf(bot.id), at: sug.at || '', sug });
    }
  }
  out.sort((x, y) => HOME_SVC_ORDER[x.kind] - HOME_SVC_ORDER[y.kind] || String(y.at).localeCompare(String(x.at)));
  for (const it of out) counts[it.kind] += 1;
  const shownKind = pinned || counts[kind] > 0 ? kind : 'all';
  const list = shownKind === 'all' ? out : out.filter((it) => it.kind === shownKind);
  return { items: list.slice(0, Math.max(0, max)), total: out.length, counts, kind: shownKind };
}

/** 홈 서비스 봇 줄의 글: 굵은 줄(무엇) · 작은 줄(봇 이름 · 어디서 · 언제) */
export function homeSvcLine(it, roomTitle = () => '', now = Date.now()) {
  if (it.kind === 'ask') {
    const a = it.ask;
    return { title: askKindName(a), sub: [it.botName, askWhereText(a, roomTitle), agoText(a.createdAt, now)].filter(Boolean).join(' · ') };
  }
  if (it.kind === 'missed') {
    const i = it.item;
    return { title: i.state === 'expired' ? '주인 Mac이 꺼져 있어 실행하지 못했어요' : '실행하지 못한 요청이에요', sub: [it.botName, i.roomId ? roomTitle(i.roomId) : '', agoText(i.createdAt, now)].filter(Boolean).join(' · ') };
  }
  if (it.kind === 'suggest') return { title: it.sug.title, sub: [it.botName, '둘러보기 제안', agoText(it.sug.at, now)].filter(Boolean).join(' · ') };
  return { title: '', sub: '' };
}

// ---------- 실행 줄(진행 중·기다리는 중·끝): Mac 홈 카드·폰 홈·폰 서비스 봇 칸·봇 화면이 같이 써요

export const RUN_KIND = { mention: '멘션', webhook: '웹훅', schedule: '예약', chat: '봇 대화', manual: '지금 실행', ext: '외부 요청', lookaround: '둘러보기', upkeep: '기억 정리' };
const LIVE_RUN = ['running', 'needs_owner'];
const ENDED_RUN = ['done', 'failed', 'cancelled'];

/** 실행 한 줄 제목: 트리거 이름(없으면 종류) · 요약 첫 줄 */
export function runTitle(r, triggers = [], botName = '') {
  const t = (triggers || []).find((x) => x.id === r.triggerId);
  const s = r.summary;
  if (r.kind === 'chat' && s?.ask) return `봇 대화 · ${firstLine(s.ask, 30)}`;
  if (r.kind === 'upkeep') return ['기억 정리', upkeepLine(r)].filter(Boolean).join(' · ');
  if (r.kind === 'lookaround') return ['둘러보기', s?.look?.suggestions?.length ? `제안 ${s.look.suggestions.length}개` : s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
  return [t ? triggerTitle(t, botName) : RUN_KIND[r.kind] || r.kind, s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
}

/** 실행 상태 한 줄(진행 중·기다리는 중은 까닭까지, 끝난 것은 걸린 시간·언제) */
export function runStateText(r, now = Date.now()) {
  if (r.state === 'needs_owner') return '주인의 확인을 기다려요';
  if (r.state === 'running') return r.startedAt ? `일하는 중 · ${took(now - Date.parse(r.startedAt))}째` : '일하는 중';
  if (r.state === 'waiting_mac') return `실행 Mac이 꺼져 있어 기다려요${r.expiresAt ? ` · ${nextText(r.expiresAt, now)}까지` : ''}`;
  if (r.state === 'failed') return `실패 · ${failText(r.error)}`;
  if (r.state === 'cancelled') return '멈춤';
  return ['끝', r.usage?.ms ? took(r.usage.ms) : '', agoText(r.endedAt || r.startedAt, now)].filter(Boolean).join(' · ');
}

/** 진행 중·기다리는 실행(모든 봇) → [{ bot, run }] 최근 것부터 */
export function liveRuns(bots = [], runsBy = {}) {
  return (bots || []).flatMap((bot) => (runsBy?.[bot.id] || []).filter((r) => LIVE_RUN.includes(r.state) || r.state === 'waiting_mac').map((run) => ({ bot, run })))
    .sort((a, b) => String(b.run.startedAt || b.run.createdAt || '').localeCompare(String(a.run.startedAt || a.run.createdAt || '')));
}
export const endedRuns = (runs = []) => (runs || []).filter((r) => ENDED_RUN.includes(r.state));

/**
 * "곧 실행"(폰 서비스 봇 칸): 켜 둔 봇의 켠 예약 트리거, 가까운 것부터(봇마다 가장 가까운 하나).
 * → [{ bot, trigger, at, title, target }]
 */
export function upcoming(bots = [], triggersBy = {}, roomTitle = () => '') {
  const out = [];
  for (const bot of bots || []) {
    if (bot.state === 'paused') continue;
    const t = (triggersBy?.[bot.id] || []).filter((x) => x.kind === 'schedule' && x.state === 'on' && x.nextAt).sort((a, b) => a.nextAt.localeCompare(b.nextAt))[0];
    if (t) out.push({ bot, trigger: t, at: t.nextAt, title: scheduleText(t.schedule), target: t.targetRoom ? roomTitle(t.targetRoom) : '' });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** 앞으로 남은 때: "곧" · "25분 뒤" · "3시간 뒤" · 하루가 넘으면 "내일 오전 9:00"(nextText) */
export function inText(iso, now = Date.now()) {
  const ms = Date.parse(iso || '') - now;
  if (!Number.isFinite(ms)) return '';
  if (ms < 60e3) return '곧';
  if (ms < 3600e3) return `${Math.round(ms / 60e3)}분 뒤`;
  if (ms < 12 * 3600e3) return `${Math.round(ms / 3600e3)}시간 뒤`;
  return nextText(iso, now);
}

/** 홈 묶음마다 보이는 줄 수 */
export const HOME_SVC_GROUP_MAX = { live: 5, soon: 5, recent: 3 };
const AUTO_KINDS = ['lookaround', 'upkeep'];

/**
 * 홈의 서비스 봇 묶음 가운데 "내 확인 필요" 밖의 셋(Mac 홈 카드·폰 홈이 같은 규칙):
 * - live 진행 중·기다리는 중: 일하는 중 · 주인의 확인을 기다림 · 실행 Mac이 꺼져 있어 기다림(언제까지). 최근 것부터.
 * - soon 다가오는 예정: 켠 예약·둘러보기·기억 정리 트리거의 다음 회차(가까운 것부터, "3시간 뒤"), 그다음 손봐야 할 멈춘 것
 *   (템플릿·옛 봇·복사로 와서 멈춘 채인 트리거, 봇이 멈춰 돌지 않는 켠 트리거).
 * - recent 최근 결과: 끝난 실행(끝·실패·멈춤) 최근 것부터, 한 줄 요약.
 * roomOk: 결과 채널이 지금 워크스페이스에 보이는지(채널 없는 실행은 늘 보여요). 기능을 끈 계정·봇이 없으면 모두 빈 목록.
 * → { live: Line[], soon: Line[], recent: Line[], counts: { live, soon, recent } }   Line = { key, botId, botName, title, sub, tone?, run?, trigger? }
 */
export function homeSvcGroups({ enabled = false, bots = null, runs = {}, triggers = {}, roomOk = () => true, roomTitle = () => '', now = Date.now(), max = HOME_SVC_GROUP_MAX } = {}) {
  const empty = { live: [], soon: [], recent: [], counts: { live: 0, soon: 0, recent: 0 } };
  if (!enabled || !Array.isArray(bots) || !bots.length) return empty;
  const shown = (roomId) => roomId === null || roomId === undefined || roomOk(roomId);
  const target = (roomId) => (roomId ? `결과 → ${roomTitle(roomId) || '채널'}` : '');
  const live = liveRuns(bots, runs).filter(({ run }) => shown(run.roomId)).map(({ bot, run }) => ({
    key: `live:${run.id}`, botId: bot.id, botName: bot.name, run, tone: run.state === 'needs_owner' ? 'warn' : run.state === 'waiting_mac' ? 'wait' : 'acc',
    title: `${bot.name} · ${runTitle(run, triggers?.[bot.id], bot.name)}`, sub: [runStateText(run, now), target(run.roomId)].filter(Boolean).join(' · '),
  }));
  const timed = [];
  const attention = [];
  for (const bot of bots) {
    for (const t of triggers?.[bot.id] || []) {
      if (!['schedule', ...AUTO_KINDS].includes(t.kind) || !shown(t.targetRoom)) continue;
      const name = t.kind === 'schedule' ? scheduleText(t.schedule) : AUTO_LABEL[t.kind];
      const title = `${bot.name} · ${name}`;
      if (t.state === 'on' && bot.state === 'paused') {
        attention.push({ key: `soon:${t.id}`, botId: bot.id, botName: bot.name, trigger: t, tone: 'wait', title, sub: '봇이 멈춰 있어 돌지 않아요' });
      } else if (t.state === 'on' && t.nextAt) {
        timed.push({ key: `soon:${t.id}`, botId: bot.id, botName: bot.name, trigger: t, at: t.nextAt, title, sub: [inText(t.nextAt, now), t.kind === 'schedule' ? target(t.targetRoom) || '봇 화면에 남겨요' : ''].filter(Boolean).join(' · ') });
      } else if (t.state !== 'on' && t.origin && t.origin !== 'self') {
        attention.push({ key: `soon:${t.id}`, botId: bot.id, botName: bot.name, trigger: t, tone: 'wait', title, sub: `멈춘 채예요 · ${ORIGIN_TAG[t.origin] || '옮겨 옴'} · 켜야 돌아요` });
      }
    }
  }
  timed.sort((a, b) => a.at.localeCompare(b.at));
  const soon = [...timed, ...attention];
  const recent = bots.flatMap((bot) => endedRuns(runs?.[bot.id]).filter((run) => shown(run.roomId)).map((run) => ({ bot, run })))
    .sort((a, b) => String(b.run.endedAt || b.run.startedAt || b.run.createdAt || '').localeCompare(String(a.run.endedAt || a.run.startedAt || a.run.createdAt || '')))
    .map(({ bot, run }) => ({
      key: `recent:${run.id}`, botId: bot.id, botName: bot.name, run, tone: run.state === 'failed' ? 'bad' : '',
      title: `${bot.name} · ${runTitle(run, triggers?.[bot.id], bot.name)}`, sub: [runStateText(run, now), target(run.roomId)].filter(Boolean).join(' · '),
    }));
  const m = { ...HOME_SVC_GROUP_MAX, ...(max || {}) };
  return {
    live: live.slice(0, m.live), soon: soon.slice(0, m.soon), recent: recent.slice(0, m.recent),
    counts: { live: live.length, soon: soon.length, recent: recent.length },
  };
}

// ---------- 대화 안 설정 카드(설계안 7.3.5)

export function setupCardsOf(suggestions, { rooms, people, extOn }) {
  return setupsOf(suggestions, { rooms }).flatMap((s, index) => {
    if (!extOn && ['connect', 'rule'].includes(s.type)) return [];
    const setup = s.type === 'who' && s.whoCanAsk === 'list'
      ? cleanSetup(s, { people: people || [] }) : s;
    return setup ? [{ index, setup }] : [];
  });
}

/**
 * 제안(core/serviceBotSetup.mjs cleanSetup 결과) → 카드에 보일 것.
 * → { kind: 꼬리표, title, rows: [[이름, 값]], action: 단추, doneText, tab, tabLabel }
 * 결과·채널 줄의 값은 { id, title } 또는 null(봇 화면에만)
 */
export function setupCard(s, { roomTitle = (id) => `#${id}`, botName = '', settings = null, handle = '', ghSlug = '', jiraPrefix = '/ohabout', channelName = (c) => c } = {}) {
  const room = (id) => (id ? { id, title: roomTitle(id) } : null);
  const linkTitle = (provider) => {
    const name = s.repos.length ? `${provider} ${s.repos.join(', ')}` : provider;
    return `${name}${josa(name, '을/를')} 연결할게요`;
  };
  switch (s?.type) {
    case 'schedule':
      return {
        kind: '예약 켜기', title: s.title || `${scheduleText(s.schedule)} 실행`, action: '켜기', doneText: '켰어요 · 트리거 탭에서 수정할 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
        rows: [['언제', scheduleText(s.schedule)], ['결과', room(s.room)], ['어디서 돌아요', `실행 Mac · ${permissionLabel(settings?.permission)}`]],
      };
    case 'webhook':
      return {
        kind: '웹훅 만들기', title: s.title || `${PRESET_LABEL[s.preset] || '범용'} 웹훅 받기`, action: '만들기', doneText: '만들었어요 · 주소는 트리거 탭에서 다시 볼 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
        rows: [['프리셋', `${PRESET_LABEL[s.preset] || '범용'} · 서명 필수`], ['동작', s.action === 'raw' ? '그대로 올리기(에이전트 없음)' : '에이전트에게 맡기기'], ['결과', room(s.room)]],
      };
    case 'mention':
      return { kind: '규칙 켜기', title: `채널에서 @${botName || '봇'}${josa(botName || '봇', '으로/로')} 부르기`, action: '켜기', doneText: '켰어요', tab: 'triggers', tabLabel: '트리거 탭', rows: [['부르는 법', `@${botName || '봇'} 할 말`]] };
    case 'place':
      return { kind: '채널에 두기', title: `${roomTitle(s.room)}에 ${botName || '봇'}${josa(botName || '봇', '을/를')} 둘까요?`, action: '두기', doneText: '두었어요 · 안내 줄이 남았어요', tab: 'connections', tabLabel: '연결 탭', rows: [['채널', room(s.room)], ['', '이미 내 서비스 봇이 있으면 이 봇으로 바꿔요']] };
    case 'who':
      return { kind: '누가 부를 수 있나', title: `누가 부를 수 있나: ${whoLabel(s.whoCanAsk)}${s.whoCanAsk === 'list' ? ` ${s.people.length}명` : ''}`, action: s.whoCanAsk === 'me' ? '나만 남기기' : '넓히기', doneText: '바꿨어요', tab: 'settings', tabLabel: '설정 탭', rows: [] };
    case 'permission':
      return { kind: '권한 방식 바꾸기', title: `${permissionLabel(settings?.permission)} → ${permissionLabel(s.permission)}`, action: '바꾸기', doneText: '바꿨어요', tab: 'settings', tabLabel: '설정 탭', rows: [['', FOREIGN_NOTE]] };
    case 'connect': {
      const h = handle || '핸들';
      if (s.provider === 'gmail' || s.provider === 'calendar') {
        const label = s.provider === 'gmail' ? 'Gmail' : 'Google Calendar';
        return {
          kind: 'Google 연결 안내', title: `${label}${s.provider === 'gmail' ? '을' : '를'} 내 Google Cloud 앱으로 연결`, action: '이 봇에서 켜기', doneText: `켰어요 · 트리거 탭에서 ${s.provider === 'gmail' ? '새 이메일' : '일정'} 규칙을 만들어요`, tab: 'connections', tabLabel: '연결 탭',
          rows: [['부르는 법', s.provider === 'gmail' ? '부를 수 없어요 · 새 이메일에 깨어나요' : '부를 수 없어요 · 곧 시작할 일정·새 초대에 깨어나요'], ['필요한 일', '내 Google Cloud 앱(데스크톱 앱) → 이 Mac에서 Google로 로그인(처음 한 번) → 이 봇에서 켜기'], ['토큰', '이 Mac 키체인에만 · 서버로 보내지 않아요']],
        };
      }
      if (s.provider === 'slack') {
        return {
          kind: '연결', title: `Slack에 ‘${botName || '봇'}’ 앱을 만들게요`, action: '연결', doneText: '연결했어요 · 채널에서 /invite 로 초대해 주세요', tab: 'connections', tabLabel: '연결 탭',
          rows: [['부르는 법', `@${h} 할 말 · 봇에게 다이렉트 메시지 · 봇이 답한 스레드에서 이어 말하기`], ['필요한 일', '내 Slack 워크스페이스(설정 › 연결, 처음 한 번) → 봇 앱 만들기 → Slack에서 설치 → 채널에 초대']],
        };
      }
      if (s.provider === 'gitlab') {
        return {
          kind: '연결', title: linkTitle('GitLab'), action: '연결', doneText: '연결했어요 · 연결 탭에서 프로젝트를 바꿀 수 있어요', tab: 'connections', tabLabel: '연결 탭',
          rows: [['부르는 법', `/ohabout ${h} 할 말 · @${h} · 라벨 ohabout:${h}`], ['필요한 일', '내 GitLab 연결(설정 › 연결) → 프로젝트 선택 → 서버가 웹훅을 만들어요']],
        };
      }
      if (s.provider === 'jira') {
        return {
          kind: '연결', title: linkTitle('Jira'), action: '연결', doneText: '연결했어요 · 연결 탭에서 프로젝트를 바꿀 수 있어요', tab: 'connections', tabLabel: '연결 탭',
          rows: [['부르는 법', `${jiraPrefix} ${h} 할 말 · @${h} · 라벨 ohabout:${h}`], ['필요한 일', '내 Jira 연결(설정 › 연결) → 프로젝트 선택 → 웹훅(관리자가 아니면 안내 글)']],
        };
      }
      return {
        kind: '연결', title: linkTitle('GitHub'), action: '연결', doneText: '연결했어요 · 연결 탭에서 저장소를 바꿀 수 있어요', tab: 'connections', tabLabel: '연결 탭',
        rows: [['부르는 법', `${ghSlug ? `@${ghSlug} ` : ''}${h} 할 말 · 라벨 ohabout:${h}`], ['필요한 일', '앱 설치(조직이면 소유자 승인) → 저장소 선택']],
      };
    }
    case 'rule':
      if (s.provider === 'gmail') {
        const sentence = gmailRuleSentence(s.gmail, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: '규칙 켜기', title: s.title || sentence, action: '켜기', doneText: '켰어요 · 트리거 탭에서 고칠 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
          rows: [['출처', `Gmail · ${(s.gmail.labels || ['INBOX']).map((l) => (l === 'INBOX' ? '받은편지함' : l)).join(', ')}`], ['무엇', `새 이메일${s.gmail.query ? ` · ${s.gmail.query}` : ''}`],
            ['결과', room(s.room)], ['원본에도 답', s.replySource ? '그 이메일 스레드에 답장 초안(보내지 않아요)' : '안 함'], ['거르기', '내가 보낸 이메일·봇이 만든 초안 빼기(기본)']],
        };
      }
      if (s.provider === 'calendar') {
        const c = s.calendar;
        const sentence = calendarRuleSentence(c, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: '규칙 켜기', title: s.title || sentence, action: '켜기', doneText: '켰어요 · 트리거 탭에서 고칠 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
          rows: [['출처', 'Google Calendar · 내 캘린더'], ['무엇', [c.soon ? `일정 시작 ${c.minutes}분 전` : '', c.invites ? '새 초대' : ''].filter(Boolean).join(' · ')],
            ...([c.attendeesOnly ? '참석자 있는 일정만' : '', c.acceptedOnly ? '수락한 일정만' : '', c.onlineOnly ? '온라인 회의만' : ''].filter(Boolean).length ? [['거르기', [c.attendeesOnly ? '참석자 있는 일정만' : '', c.acceptedOnly ? '수락한 일정만' : '', c.onlineOnly ? '온라인 회의만' : ''].filter(Boolean).join(' · ')]] : []),
            ['결과', room(s.room)]],
        };
      }
      if (s.provider === 'slack') {
        const sentence = slackRuleSentence({ channels: s.repos, words: s.words || [], skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource, channelName });
        return {
          kind: '규칙 켜기', title: s.title || sentence, action: '켜기', doneText: '켰어요 · 트리거 탭에서 고칠 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
          rows: [['출처', `Slack · ${s.repos.map((c) => `#${channelName(c)}`).join(', ')}`], ['무엇', `채널 새 메시지${s.words?.length ? ` · ‘${s.words.join('’·‘')}’ 낱말이 든 메시지` : ''}`],
            ['결과', room(s.room)], ['원본에도 답', s.replySource ? '그 메시지 스레드에 답' : '안 함'], ['거르기', '내 메시지 빼기(기본) · 스레드 답 빼기']],
        };
      }
      if (s.provider === 'gitlab' || s.provider === 'jira') {
        const jira = s.provider === 'jira';
        const sentence = jira ? jiraRuleSentence({ groups: s.groups, projects: s.repos, statuses: s.statuses || [], skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource })
          : glRuleSentence({ groups: s.groups, repos: s.repos, branches: s.branches, skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: '규칙 켜기', title: s.title || sentence, action: '켜기', doneText: '켰어요 · 트리거 탭에서 고칠 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
          rows: [['출처', `${jira ? 'Jira' : 'GitLab'} · ${s.repos.length ? s.repos.join(', ') : '연결한 프로젝트 모두'}`], ['무엇', s.groups.map(jira ? jiraGroupLabel : glGroupLabel).join(' · ')],
            ...(s.branches?.length ? [['브랜치', s.branches.join(', ')]] : []), ...(s.statuses?.length ? [['바뀐 상태', s.statuses.join(', ')]] : []),
            ['결과', room(s.room)], ['원본에도 답', s.replySource ? (jira ? '그 이슈에 답글' : '그 MR·이슈에 답글') : '안 함'], ['거르기', jira ? '내 행동 빼기(기본)' : '내 행동 빼기 · 초안 MR 빼기(기본)']],
        };
      }
      return {
        kind: '규칙 켜기', title: s.title || ghRuleSentence({ groups: s.groups, repos: s.repos, branches: s.branches, skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource }),
        action: '켜기', doneText: '켰어요 · 트리거 탭에서 고칠 수 있어요', tab: 'triggers', tabLabel: '트리거 탭',
        rows: [['출처', `GitHub · ${s.repos.length ? s.repos.join(', ') : '연결한 저장소 모두'}`], ['무엇', s.groups.map(ghGroupLabel).join(' · ')], ...(s.branches.length ? [['브랜치', s.branches.join(', ')]] : []),
          ['결과', room(s.room)], ['원본에도 답', s.replySource ? '그 이슈·PR에 답글' : '안 함'], ['거르기', '내 행동 빼기 · 초안 PR 빼기(기본)']],
      };
    default:
      return { kind: '', title: '', action: '', doneText: '', tab: '', tabLabel: '', rows: [] };
  }
}

// ---------- 템플릿(설계안 7.4, 1차 8개). 트리거는 멈춘 채(origin 'template') 만들고, 저장소·채널은 첫 대화에서 봇이 물어요.

export const TEMPLATES = [
  { id: 'ci', name: 'CI 실패 살피기', handle: 'ci-guard', icon: 'Wave', purpose: 'CI가 깨지면 실패한 작업 로그를 읽고 원인 후보와 고칠 곳을 짧게 알려 줘요.', chip: 'GitHub 웹훅 · CI 실패',
    triggers: [{ kind: 'webhook', preset: 'github', filter: { events: ['workflow_run.failed'] }, instructions: '실패한 작업의 로그를 읽고 원인 후보와 고칠 곳을 짧게 올려 줘.' }] },
  { id: 'review', name: 'PR 리뷰', handle: 'pr-review', icon: 'Eye', purpose: '새 PR이 열리면 바뀐 곳을 읽고 위험한 곳과 시험이 빠진 곳을 짚어 줘요.', chip: 'GitHub 웹훅 · PR 열림',
    triggers: [{ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.opened', 'pull_request.ready_for_review'] }, instructions: '바뀐 곳을 읽고 위험한 곳, 시험이 빠진 곳, 이름이 헷갈리는 곳을 짧게 짚어 줘.' }] },
  { id: 'issues', name: '이슈 정리', handle: 'issue-triage', icon: 'Doc', purpose: '새 이슈에 라벨 후보를 붙이고 겹치는 이슈를 찾아 알려 줘요.', chip: 'GitHub 웹훅 · 새 이슈',
    triggers: [{ kind: 'webhook', preset: 'github', filter: { events: ['issues.opened'] }, instructions: '새 이슈를 읽고 라벨 후보와 겹치는 이슈를 알려 줘.' }] },
  { id: 'release', name: '릴리스 노트', handle: 'release-notes', icon: 'Doc', purpose: 'PR이 병합되면 바뀐 것을 모아 다음 릴리스 노트 초안을 고쳐 써요.', chip: 'GitHub 웹훅 · PR 병합',
    triggers: [{ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.merged'] }, instructions: '병합된 PR의 바뀐 것을 사용자에게 보일 말로 정리해 릴리스 노트 초안에 더해 줘.' }] },
  { id: 'deploy', name: '배포 지켜보기', handle: 'deploy-watch', icon: 'Eye', purpose: '배포 알림을 받으면 결과를 확인하고 문제가 보이면 알려 줘요.', chip: '웹훅 · 배포 알림',
    triggers: [{ kind: 'webhook', preset: 'generic', instructions: '배포 알림을 읽고 실패했거나 이상한 점이 있으면 원인 후보와 함께 알려 줘.' }] },
  { id: 'weekly', name: '주간 보고', handle: 'weekly-report', icon: 'Clock', purpose: '매주 월요일 아침 지난주에 한 일과 이번 주 할 일을 정리해요.', chip: '예약 · 매주 월 09:00',
    triggers: [{ kind: 'schedule', schedule: { every: 'week', day: 1, time: '09:00' }, instructions: '지난주에 바뀐 것과 이번 주 할 일을 짧게 정리해 줘.' }] },
  { id: 'deps', name: '의존성 업데이트', handle: 'deps-update', icon: 'Refresh', purpose: '매주 의존성 새 판을 살피고 올려도 되는 것을 PR로 만들어요.', chip: '예약 · 매주 수 10:00',
    triggers: [{ kind: 'schedule', schedule: { every: 'week', day: 3, time: '10:00' }, instructions: '의존성 새 판을 살피고, 깨지는 변경이 없는 것만 올려 시험을 돌린 뒤 PR로 만들어 줘.' }] },
  { id: 'raw', name: '그대로 알림', handle: 'notify', icon: 'Hook', purpose: '에이전트 없이 웹훅 내용을 정해진 문장으로 올려요.', chip: '웹훅 · 에이전트 없음',
    triggers: [{ kind: 'webhook', preset: 'generic', action: 'raw' }] },
];

/** 이름에서 핸들 제안(영문 소문자·숫자·-, 3~30자). 한글뿐이면 '' */
export function handleFrom(name) {
  const h = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
  return h.length >= 3 ? h : '';
}
export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
export const handleProblem = (h) => (!h ? '핸들을 입력해 주세요(예: ci-guard).' : HANDLE_RE.test(h) ? '' : '영문 소문자·숫자·-로 3~30자예요.');

/** 경로를 짧게: /Users/me/Library/…/svcbots/ci-guard → ~/…/svcbots/ci-guard */
export function shortPath(p) {
  const s = String(p || '');
  if (!s) return '';
  const home = s.replace(/^\/Users\/[^/]+/, '~');
  const parts = home.split('/');
  return parts.length > 4 ? `${parts[0]}/…/${parts.slice(-2).join('/')}` : home;
}

export { shortWhen };

// ---------- 외부 연결 화면(설계안 7.3.2 연결 탭·7.9 설정 › 연결, PR 8). 공급자 카드는 서버가 꽂힌 공급자·봇 연결로 그려요.

/** 공급자 아이콘(icons.jsx 이름) */
export const PROVIDER_ICON = { github: 'Branch', gitlab: 'Branch', jira: 'Ticket', slack: 'Hash', email: 'Mail', google: 'Mail', gmail: 'Mail', calendar: 'Calendar' };
export const providerIcon = (id) => PROVIDER_ICON[id] || 'Plug';

/** 상태 칩 아래 한 줄(목업 07): 다시 로그인·관리자 승인·곧 끝남·꺼짐 → { tone, text } | null */
export function connBand(k, now = Date.now()) {
  const label = k?.providerLabel || k?.provider || '연결';
  if (k?.status === 'relogin') return { tone: 'bad', text: `${label} 연결이 끊겼어요${k.connection?.lastError ? `(${k.connection.lastError})` : ''}. 설정 › 연결에서 다시 이어 주세요.` };
  if (k?.status === 'admin') return { tone: 'warn', text: `${label} 관리자 승인을 기다려요. 승인되면 봇이 바로 받기 시작해요.` };
  if (k?.status === 'expiring') {
    const at = [k.tokenExpiresAt, k.connection?.expiresAt].filter(Boolean).map((x) => Date.parse(x)).filter(Number.isFinite).sort((a, b) => a - b)[0];
    const days = at ? Math.max(0, Math.ceil((at - now) / 86400e3)) : null;
    return { tone: 'warn', text: `답에 쓰는 ${label} 토큰이 ${days === null ? '곧' : `${days}일 뒤`} 끝나요.` };
  }
  if (k?.status === 'off') return { tone: '', text: '이 봇에서 껐어요. 사람 단위 연결은 남아 있어요.' };
  return null;
}

/** 공급자 카드 요약 줄: 연결 이름(주소) · 고른 범위 n개 · 마지막 이벤트 */
export function connSub(k, now = Date.now()) {
  const c = k?.connection;
  const where = c ? [c.label || c.extAccount, c.baseUrl ? c.baseUrl.replace(/^https?:\/\//, '') : ''].filter(Boolean).join(' · ') : '연결이 없어요';
  const scopes = Array.isArray(k?.scopes) && k.scopes.length ? `${k.scopes.length}곳` : '';
  const last = k?.lastEventAt ? `마지막 이벤트 ${agoText(k.lastEventAt, now)}` : '';
  return [where, scopes, last].filter(Boolean).join(' · ');
}

/** 설정 › 연결의 내 연결 한 줄 아래 글 */
export function connLine(c, now = Date.now()) {
  const parts = [c.baseUrl ? c.baseUrl.replace(/^https?:\/\//, '') : '', c.bots ? `봇 ${c.bots}개가 써요` : '쓰는 봇 없음'];
  if (c.status === 'expiring' && c.expiresAt) parts.push(`${shortWhen(c.expiresAt)}에 끝나요`);
  if (c.lastError) parts.push(`마지막 오류: ${c.lastError}${c.lastErrorAt ? ` · ${agoText(c.lastErrorAt, now)}` : ''}`);
  return parts.filter(Boolean).join(' · ');
}

/** 외부 요청에 답한 뒤의 알림: [늘 허용]이면 [되돌리기](방금 더한 항목만 허용 목록에서 뺌)를 달아요. 순수 함수(시험: test/svcExtUndo.test.mjs) */
export function extActNotice({ ask, action, result, texts, undo }) {
  const text = ask?.reason === 'loop' && action === 'once' ? texts.loop : texts.done[action];
  if (action === 'always' && result?.allowed && typeof undo === 'function') return { text, action: { label: '되돌리기', run: () => undo(ask.botId, result.allowed) } };
  return { text, action: null };
}
