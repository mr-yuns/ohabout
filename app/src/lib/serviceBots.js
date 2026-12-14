// 서비스 봇 화면(서비스 봇 설계안 7절)의 계산: 상태 한 줄·목록 묶음·트리거 이름·예약 글·진행 카드 읽기·멘션·사용량·템플릿.
// 화면 없이 계산만 하므로 node 시험에서 바로 불러요(test/serviceBotsView.test.mjs).
import { aiLabelOf, clock, shortWhen, whenText } from './format.js';
import { draftMentionRanges, mentionSource } from './mentions.js';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';
import { AUTO_LABEL, autoScheduleText, failText, svcWaitText, ghGroupLabel, ghRuleSentence, glGroupLabel, glRuleSentence, jiraGroupLabel, jiraRuleSentence, slackRuleSentence, gmailRuleSentence, calendarRuleSentence, upkeepLine } from './svcText.js';
import { isAutoKind, openSuggestions } from '../../core/serviceBotAuto.mjs';
import { SETTINGS_FIELDS, cleanSetup, setupsOf } from '../../core/serviceBotSetup.mjs';
import { EFFORT_LABEL } from '../../electron/aiOptions.mjs';
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';

// 폰(mobile)이 아직 한국어 고정으로 쓰는 core 의 이름 낱말: 이 파일 안의 글은 svcBotWord() 로 언어를 따라가요.
export { SERVICE_BOT } from '../../core/botName.mjs';

export const SVC_SHORTCUT = '⌘⇧B';
// 라벨은 읽을 때 번역해요(언어를 바꾸면 바로 따라가도록 getter).
const labeled = (id, label, sub) => {
  const o = { id, get label() { return label(); } };
  if (sub) Object.defineProperty(o, 'sub', { enumerable: true, get: () => sub() });
  return o;
};
// 탭은 셋(홈·대화·설정, 2026-12-13 개편). 연결·트리거·기억·봇 설정은 설정 화면 한 곳의 묶음(section)이에요.
export const TABS = ['home', 'chat', 'settings'].map((id) => labeled(id, () => t(`bots.tab.${id}`)));
export const SETTINGS_SECTIONS = ['general', 'connections', 'triggers', 'memory'].map((id) => labeled(id, () => t(`bots.section.${id}`)));
/**
 * 예전 탭 이름(연결·트리거·기억·설정)으로 부른 곳도 새 자리로: → { tab, section? }
 * onTab('triggers', { draft }) 처럼 부르던 곳·알림의 { tab: 'memory' } 가 그대로 설정 화면의 그 묶음으로 가요.
 */
export function tabTarget(tab, section) {
  if (tab === 'home' || tab === 'chat') return { tab };
  if (tab === 'settings') return { tab: 'settings', section: SETTINGS_SECTIONS.some((x) => x.id === section) ? section : 'general' };
  if (SETTINGS_SECTIONS.some((x) => x.id === tab)) return { tab: 'settings', section: tab };
  return { tab: 'home' };
}

// 화면 이름(설계안 6.1·6.2)
export const PERMISSIONS = ['ask', 'acceptEdits', 'auto', 'bypass'].map((id) => labeled(id, () => t(`bots.permission.${id}.label`), () => t(`bots.permission.${id}.sub`)));
export const permissionLabel = (id) => PERMISSIONS.find((p) => p.id === id)?.label || PERMISSIONS[0].label;
export const WHO = [
  { id: 'me', get label() { return t('bots.who.me.label'); }, sub: '' },
  { id: 'room', get label() { return t('bots.who.room.label'); }, get sub() { return t('bots.who.room.sub'); } },
  { id: 'list', get label() { return t('bots.who.list.label'); }, sub: '' },
];
export const whoLabel = (id) => WHO.find((w) => w.id === id)?.label || WHO[0].label;
export const PRESET_LABEL = tTable('bots.preset', ['generic'], { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira' });
export const foreignNote = () => t('bots.foreignNote');
/** 화면에 보이는 서비스 봇 이름표(언어를 따름) */
export const svcBotWord = () => t('bots.serviceBot');

const weekdayShort = (i) => t(`bots.weekday.short.${i}`);
/** 요일 이름(0=일요일) */
export const weekdayName = (i) => t(`bots.weekday.long.${i}`);
const pad = (n) => String(n).padStart(2, '0');
const hm = (h, m) => `${pad(h)}:${pad(m)}`;

/** 예약을 사람 말로: 평일 09:00 · 매일 18:30 · 매주 월 09:00 · 매시간 15분 · cron 0 9 1 * * */
// viewer: 보는 사람의 시간대(기본은 이 기기). 예약의 시간대가 이와 다를 때만 "(Asia/Seoul)"처럼 붙여요.
export function scheduleText(s, viewer = localZone()) {
  if (!s) return t('bots.schedule.none');
  const zone = s.tz && s.tz !== viewer ? ` (${s.tz})` : '';
  if (s.cron) {
    const p = s.cron.trim().split(/\s+/);
    const [mi, h, dom, mon, dow] = p;
    const num = (v) => /^\d{1,2}$/.test(v);
    if (p.length === 5 && num(mi) && h === '*' && dom === '*' && mon === '*' && dow === '*') return t('bots.schedule.hourly', { minute: Number(mi), zone });
    if (p.length === 5 && num(mi) && num(h) && dom === '*' && mon === '*') {
      const at = hm(Number(h), Number(mi));
      if (dow === '*') return t('bots.schedule.daily', { at, zone });
      if (dow === '1-5') return t('bots.schedule.weekdays', { at, zone });
      if (/^[0-6]$/.test(dow)) return t('bots.schedule.weekly', { day: weekdayShort(Number(dow)), at, zone });
    }
    return `cron ${s.cron}${zone}`;
  }
  if (s.rrule) return t('bots.schedule.repeat', { rule: s.rrule.replace(/^FREQ=/, '').split(';')[0].toLowerCase(), zone });
  return t('bots.schedule.none');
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
  if (diff === 0) return t('bots.next.today', { clock: clock(iso) });
  if (diff === 1) return t('bots.next.tomorrow', { clock: clock(iso) });
  return t('bots.next.date', { at: d, month: d.getMonth() + 1, day: d.getDate(), weekday: weekdayShort(d.getDay()), clock: clock(iso) });
}

/** 지난 시각: "3분 전" · "2시간 전" · "어제 오후 5:02" · "11월 9일 오후 3:20" */
export function agoText(iso, now = Date.now()) {
  if (!iso) return '';
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  if (ms < 60e3) return t('bots.ago.now');
  if (ms < 3600e3) return t('bots.ago.min', { n: Math.floor(ms / 60e3) });
  if (ms < 6 * 3600e3) return t('bots.ago.hour', { n: Math.floor(ms / 3600e3) });
  return whenText(iso);
}

/** 걸린 시간 "40초"·"6분"·"1시간 5분" */
/** 걸린 시간 글, 1초가 안 되면 ''(목록·사용량 줄에 '0초'가 보이지 않게) */
export const tookShown = (ms) => (Math.round(Number(ms) / 1000) > 0 ? took(ms) : '');
export function took(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return t('bots.took.sec', { n: s });
  const m = Math.round(s / 60);
  return m < 60 ? t('bots.took.min', { n: m }) : t('bots.took.hour', { h: Math.floor(m / 60), m: m % 60 });
}
/** 토큰 수 "41만"·"3,200" */
export function tokens(n) {
  return t('bots.tokens', { n: Number(n) || 0 });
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
  // 1초도 안 걸렸으면 '0초'를 쓰지 않아요(U-055)
  return { count, ms, tokens: tok, text: count ? t('bots.weekUsage.some', { count, took: tookShown(ms), tokens: tok ? tokens(tok) : '' }) : t('bots.weekUsage.none') };
}

// ---------- 트리거

export const KIND_LABEL = tTable('bots.kind', ['schedule', 'webhook', 'mention', 'lookaround', 'upkeep'], { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira', slack: 'Slack', gmail: 'Gmail', calendar: 'Google Calendar' });
/** 트리거 이름 한 줄(사람 말): "평일 09:00" · "GitHub 웹훅 · 그대로 올리기" · "멘션 @CI 지킴이" */
export function triggerTitle(trig, botName = '', channelName = (c) => c) {
  if (!trig) return '';
  if (trig.kind === 'schedule') return scheduleText(trig.schedule);
  if (isAutoKind(trig.kind)) return `${KIND_LABEL[trig.kind]} · ${autoScheduleText(trig.kind, trig.schedule)}`; // PR 13
  if (trig.kind === 'webhook') return t(trig.action === 'raw' ? 'bots.trigger.webhookRaw' : 'bots.trigger.webhook', { preset: PRESET_LABEL[trig.hook?.preset] || PRESET_LABEL.generic });
  if (trig.kind === 'mention') return t('bots.trigger.mention', { name: botName || t('bots.botWord') });
  if (trig.kind === 'github' || trig.kind === 'gitlab') {
    const g = (trig.events?.groups || []).map(trig.kind === 'gitlab' ? glGroupLabel : ghGroupLabel).join('·') || t('bots.trigger.events');
    return [g, trig.events?.repos?.length ? trig.events.repos.join(', ') : '', trig.replySource ? t('bots.trigger.alsoReply', { where: KIND_LABEL[trig.kind] }) : ''].filter(Boolean).join(' · ');
  }
  if (trig.kind === 'jira') {
    const g = (trig.events?.groups || []).map(jiraGroupLabel).join('·') || t('bots.trigger.events');
    return [`${g}${trig.events?.statuses?.length ? ` → ${trig.events.statuses.join(', ')}` : ''}`, trig.events?.projects?.length ? trig.events.projects.join(', ') : '', trig.replySource ? t('bots.trigger.alsoReply', { where: 'Jira' }) : ''].filter(Boolean).join(' · ');
  }
  if (trig.kind === 'slack') {
    const ch = (trig.events?.channels || []).map((c) => `#${channelName(c)}`).join(', ') || t('bots.trigger.channels');
    return [t('bots.trigger.slackNew', { channels: ch }), trig.events?.words?.length ? trig.events.words.map((w) => t('bots.trigger.quote', { text: w })).join('·') : '', trig.replySource ? t('bots.trigger.threadAlso') : ''].filter(Boolean).join(' · ');
  }
  if (trig.kind === 'gmail') {
    const labels = (trig.events?.labels?.length ? trig.events.labels : ['INBOX']).map((l) => (l === 'INBOX' ? t('bots.trigger.inbox') : l)).join('·');
    return [t('bots.trigger.gmailNew', { labels }), trig.events?.query || '', trig.replySource ? t('bots.trigger.draftReply') : ''].filter(Boolean).join(' · ');
  }
  if (trig.kind === 'calendar') {
    const e = trig.events || {};
    const what = [e.soon !== false ? t('bots.trigger.calSoon', { minutes: e.minutes || 10 }) : '', e.invites ? t('bots.trigger.calInvites') : ''].filter(Boolean).join('·');
    return [t('bots.trigger.calendar', { what: what || t('bots.trigger.calEvents') }), trig.replySource ? t('bots.trigger.calMemo') : ''].filter(Boolean).join(' · ');
  }
  return trig.kind;
}
/** 홈 탭 "내 확인 필요" 줄의 어디서: 채널 실행이면 채널 이름, 아니면 실행기가 실은 깨운 것("GitHub 이벤트(CI 실패) · owner/api#12"), 옛 실행기는 "봇 대화" */
export const askWhereText = (a, roomTitle = () => '') => (a?.roomId ? roomTitle(a.roomId) : a?.where || t('bots.askWhere.chat'));
/** 지시문 첫 줄(트리거 이름 옆에 붙이는 짧은 설명) */
export const firstLine = (text, max = 40) => {
  // 마크다운 꾸밈(머리 기호·굵게·코드 표시)은 빼고 글만
  const l = String(text || '').split('\n').map((x) => x.replace(/^[#>*\-\s]+/, '').replace(/\*\*|__|`/g, '').trim()).find(Boolean) || '';
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
};
/** 멈춘 까닭 꼬리표 */
export const ORIGIN_TAG = tTable('bots.origin', ['template', 'moved', 'copy']);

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

/** 방에 둔 봇의 트리거 요약 한 줄(GET /api/rooms/:id/svc-bots 의 triggers): "예약 평일 09:00 · GitHub 웹훅(그대로 올리기) · 멘션". Mac ⋯ › 서비스 봇 창과 폰이 같은 글 */
export function triggerSummary(list = []) {
  const out = list.map((x) => (x.kind === 'schedule' ? t('bots.summary.schedule', { text: scheduleText(x.schedule) }) : x.kind === 'webhook' ? t(x.action === 'raw' ? 'bots.summary.webhookRaw' : 'bots.trigger.webhook', { preset: PRESET_LABEL[x.preset] || PRESET_LABEL.generic }) : t('bots.kind.mention')));
  return out.length ? out.join(' · ') : t('bots.summary.none');
}

/** 폼 아래 미리 보기 문장 */
export function triggerSentence({ kind, schedule, preset = 'generic', action = 'ai', room = '', events = [], viewer = localZone() } = {}) {
  const raw = action === 'raw';
  if (kind === 'schedule') return t('bots.sentence.schedule', { when: scheduleText(schedule, viewer), raw, room });
  if (kind === 'webhook') return t('bots.sentence.webhook', { preset: PRESET_LABEL[preset] || PRESET_LABEL.generic, n: events.length, raw, room });
  if (kind === 'mention') return t('bots.sentence.mention');
  return '';
}

// ---------- 봇 상태

const LIVE = ['running', 'needs_owner'];
/**
 * 봇 상태 한 줄(설계안 7.2: 위에 있는 것이 이김: 확인 필요 > 일하는 중 > 기다리는 중 > 실패 > 다음 실행 > 멈춤).
 * info: { asks: 그 봇의 확인 필요 수, runs: 그 봇의 진행 중·기다리는 실행(서버 svc.run), active: 이 Mac에서 도는 실행, next: 다음 예약 시각, lastFailed: 최근 실패 }
 * → { key, tone: 'warn'|'acc'|'bad'|'', text }
 */
/**
 * [지금 실행]을 누를 수 없는 까닭(누를 수 있으면 ''). 메뉴·머리 단추가 같은 조건으로 흐려지고 말풍선에 이 글을 보여요(U-053).
 * 조건은 실행 길이 원래 거절하는 것과 같아요: 대화 플랫폼을 정하지 않은 봇(lib/botConsent.js botGrant), 실행 Mac 이 없는 다른 Mac 의 봇.
 */
export function svcRunBlock(bot) {
  if (!isChatPlatform(String(bot?.settings?.platform || ''))) return t('bots.action.needPlatform');
  if (bot?.thisMac === false && !bot?.hostDevice) return t('bots.action.needMac');
  return '';
}

/**
 * 서비스 봇 동작 목록 하나(ACTION-MAP §4, U-052): 목록 줄 오른쪽 클릭·⋯·Shift+F10 과 봇 머리 ⋯ 가 같이 써요.
 * → [{ id, icon, label, why?, danger? } | { sep: true }]. id: run·pause·resume·runHere·settings·rename·delete
 * icon 은 Icon 의 이름(화면이 그려요). 멈춘 봇의 '다시 켜기'는 Power(지금 실행의 Play 와 다르게).
 */
export function serviceBotActions(bot) {
  const paused = bot?.state === 'paused';
  const why = svcRunBlock(bot);
  return [
    { id: 'run', icon: 'Play', label: t('bots.action.runNow'), why },
    paused ? { id: 'resume', icon: 'Power', label: t('bots.action.resume') } : { id: 'pause', icon: 'Pause', label: t('bots.action.pause') },
    ...(bot?.thisMac === false ? [{ id: 'runHere', icon: 'Laptop', label: t('bots.head.runHere') }] : []),
    { sep: true },
    { id: 'settings', icon: 'Gear', label: t('bots.head.openSettings') },
    { id: 'rename', icon: 'Edit', label: t('bots.action.rename') },
    { sep: true },
    { id: 'delete', icon: 'Trash', label: t('bots.action.delete'), danger: true },
  ];
}

export function botStatus(bot, info = {}, now = Date.now()) {
  const asks = Number(info.asks) || 0;
  const runs = info.runs || [];
  const active = info.active || [];
  if (asks > 0) return { key: 'asks', tone: 'warn', text: t('bots.status.asks', { asks }) };
  const live = active[0] || runs.find((r) => LIVE.includes(r.state));
  if (live) return { key: 'running', tone: 'acc', text: live.step ? t('bots.status.workingStep', { step: live.step }) : t('bots.status.working') };
  const waiting = runs.filter((r) => r.state === 'waiting_mac').length;
  if (waiting) return { key: 'waiting', tone: '', text: t('bots.status.waiting', { n: waiting }) };
  if (info.lastFailed) return { key: 'failed', tone: 'bad', text: t('bots.status.failed') };
  if (bot?.state === 'paused') return { key: 'paused', tone: '', text: t('bots.status.paused') };
  if (info.next) return { key: 'next', tone: '', text: t('bots.status.next', { when: nextText(info.next, now) }) };
  return { key: 'idle', tone: '', text: bot?.places?.length ? t('bots.status.places', { n: bot.places.length }) : t('bots.status.noPlaces') };
}

/** 목록 묶음(설계안 7.2): 확인 필요 · 내 봇 · 이 Mac에서 실행하지 않음 */
export function groupBots(bots = [], askCount = () => 0, query = '') {
  const key = String(query || '').trim().toLowerCase();
  const shown = bots.filter((b) => !key || `${b.name} ${b.handle}`.toLowerCase().includes(key));
  const asks = shown.filter((b) => askCount(b.id) > 0);
  const mine = shown.filter((b) => !asks.includes(b) && b.thisMac !== false);
  const other = shown.filter((b) => !asks.includes(b) && b.thisMac === false);
  return [
    { key: 'asks', label: t('bots.group.asks'), tone: 'warn', bots: asks },
    { key: 'mine', label: t('bots.group.mine'), tone: '', bots: mine },
    { key: 'other', label: t('bots.group.other'), tone: '', bots: other },
  ].filter((g) => g.bots.length);
}

// ---------- 진행 카드(채널의 봇 글, 설계안 7.6)

// 번역 칸(notes.svc.card.*)이 있는 카드: 본문을 읽지 않고 params 로 보는 사람 언어의 카드를 만들어요.
const CARD_KEY = 'notes.svc.card.';
function cardFromL10n(l10n) {
  const kind = l10n.key.slice(CARD_KEY.length);
  const p = l10n.params || {};
  const step = (v) => t('notes.svc.step', { step: v });
  const out = { state: 'plain', step: '', steps: [], text: '', chips: [], error: '' };
  if (kind === 'running') return { ...out, state: 'running', step: step(p.step || '@prepare'), steps: [p.s1, p.s2, p.s3].filter(Boolean).map(step) };
  if (kind === 'needsOwner') return { ...out, state: 'needs_owner', step: p.wait ? t('notes.svc.wait', { wait: p.wait }) : '' };
  if (kind === 'failed') return { ...out, state: 'failed', error: failText(p.code) };
  if (kind === 'cancelled' || kind === 'requeued') return { ...out, state: kind };
  if (kind !== 'done') return null;
  const chips = [
    p.pr ? { kind: 'pr', label: `PR #${p.pr}`, url: String(p.url || '') } : p.branch ? { kind: 'branch', label: t('notes.svc.branchChip', { branch: p.branch }) } : null,
    p.files ? { kind: 'plain', label: t('notes.svc.filesChip', { n: p.files }) } : null,
    p.ms ? { kind: 'plain', label: t('notes.svc.took', { ms: p.ms }) } : null,
  ].filter(Boolean);
  // 결과 글(봇의 답 또는 '@이름' 결과 + 덧붙임)과 덧붙임 글(작업 폴더 메모 + 원본 답 한 줄)은 카드 글과 같은 사전 함수로 그려요.
  const note = t('notes.svc.note', p);
  return { ...out, state: 'done', text: [t('notes.svc.runText', p) || t('notes.svc.done'), note ? `(${note})` : ''].filter(Boolean).join('\n\n'), chips };
}

/**
 * 봇 글 본문과 실행 상태(svc.run)로 카드 모양을 정해요. 본문은 Mac 실행기(serviceBots/post.mjs cardNote)가 쓴 글이에요.
 * l10n: 푼 메시지의 번역 칸(있으면 본문 대신 그 키·params 로 읽어요. 옛 카드·옛 앱이 쓴 카드는 본문의 한국어 표지로 읽어요).
 * → { state: 'waiting'|'running'|'needs_owner'|'done'|'failed'|'cancelled'|'requeued'|'plain', step, steps, text, chips, error }
 *   chips 는 본문에서 읽은 글자(chipOf 로 나눔) 또는 { kind, label, url? }
 */
export function cardOf(body, run = null, l10n = null) {
  const text = String(body || '');
  const lines = text.split('\n');
  const head = lines[0] || '';
  const keyed = typeof l10n?.key === 'string' && l10n.key.startsWith(CARD_KEY) ? cardFromL10n(l10n) : null;
  const out = keyed || { state: 'plain', step: '', steps: [], text, chips: [], error: '' };
  if (keyed) {
    if (keyed.state === 'done' && !run) out.state = 'plain';
  // 번역 칸이 없는 카드(옛 Mac 이 쓴 카드)는 방 메시지 본문(한국어)을 읽어요. 그래서 그 글을 읽는 표지도 한국어 그대로예요.
  // hangul-ok-start: legacy card bodies written before l10n
  } else if (head.startsWith('⏳ 일하는 중')) {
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
  // hangul-ok-end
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
/** 끝 카드 칩 하나: "PR #128 https://…" → { kind:'pr', label:'PR #128', url }(번역 칸에서 만든 칩은 이미 모양이 있어 그대로) */
export function chipOf(c) {
  if (c && typeof c === 'object') return c;
  const pr = /^PR #(\d+)\s+(https?:\/\/\S+)$/.exec(c);
  if (pr) return { kind: 'pr', label: `PR #${pr[1]}`, url: pr[2] };
  if (/^브랜치 /.test(c)) return { kind: 'branch', label: c }; // hangul-ok: legacy card bodies written before l10n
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
  const owner = c.ownerName ? t('bots.mentionRole.owner', { owner: c.ownerName }) : '';
  if (!c.canAsk) return [svcBotWord(), c.ownerName ? t('bots.mentionRole.ownerOnly', { owner: c.ownerName }) : t('bots.mentionRole.noCall')].join(' · ');
  return [svcBotWord(), owner, c.paused ? t('bots.status.paused') : ''].filter(Boolean).join(' · ');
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
  if (blocked) return { ids: [], error: blocked.ownerName ? t('bots.mentionError.ownerOnly', { name: blocked.name, owner: blocked.ownerName }) : t('bots.mentionError.ownerOnlyFallback', { name: blocked.name }) };
  return { ids: [...new Set(hit.map((b) => b.id))].slice(0, 5), error: '' };
}

// ---------- 알림 "내 확인 필요"(설계안 7.7)

// 승인 종류 이름(Mac·폰이 같은 말): PC 작업 확인 · 명령 실행 승인 · 파일 수정 승인 · <도구> 승인
// Mac 실행기의 확인 필요(kind 'svcRun'·tool)와 폰의 원격 승인 항목(svcBot.pcWork·act·tool)을 모두 받아요.
const CMD_TOOLS = ['Bash', 'commandExecution', 'execute', 'shell', 'exec_command', 'local_shell'];
const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'fileChange', 'apply_patch', 'edit', 'write'];
export function askKindName(a) {
  if (a?.svcBot?.pcWork || a?.kind === 'svcRun') return t('bots.ask.pcWork');
  if (a?.act === 'command' || CMD_TOOLS.includes(a?.tool)) return t('bots.ask.command');
  if (a?.act === 'file' || FILE_TOOLS.includes(a?.tool)) return t('bots.ask.file');
  return t('bots.ask.tool', { tool: a?.tool || t('bots.ask.toolFallback') });
}

/** 실행기의 확인 필요 한 줄 → 알림 목록 줄 */
export function askRow(a, roomTitle = '') {
  const what = askKindName(a);
  return { key: `svc:${a.id}`, title: `${a.botName || svcBotWord()} · ${what}`, sub: [svcBotWord(), roomTitle, agoText(a.createdAt)].filter(Boolean).join(' · ') };
}

// ---------- 홈(막대의 홈)의 "서비스 봇" 묶음: 내 확인 필요(맨 위) · 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과

/** 홈 서비스 봇 묶음에 보이는 줄 수(넘으면 [모두 보기]) */
export const HOME_SVC_MAX = 5;
const HOME_SVC_ORDER = { ask: 0, ext: 1, missed: 2, suggest: 3 };
/** 카드 머리의 종류 거르기(전체 · 승인 · 외부 요청 · 제안 · 실패). 승인에는 PC 작업 확인이 들어가요. 전체는 위 차례(종류 → 최근)대로. */
export const HOME_SVC_KINDS = ['all', 'ask', 'ext', 'suggest', 'missed'].map((id) => labeled(id, () => t(`bots.homeKind.${id}`)));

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
  const nameOf = (id, fallback = '') => byId.get(id)?.name || fallback || svcBotWord();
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
    return { title: t(i.state === 'expired' ? 'bots.homeLine.expired' : 'bots.homeLine.failed'), sub: [it.botName, i.roomId ? roomTitle(i.roomId) : '', agoText(i.createdAt, now)].filter(Boolean).join(' · ') };
  }
  if (it.kind === 'suggest') return { title: it.sug.title, sub: [it.botName, t('bots.homeLine.suggest'), agoText(it.sug.at, now)].filter(Boolean).join(' · ') };
  return { title: '', sub: '' };
}

// ---------- 실행 줄(진행 중·기다리는 중·끝): Mac 홈 카드·폰 홈·폰 서비스 봇 칸·봇 화면이 같이 써요

export const RUN_KIND = tTable('bots.runKind', ['mention', 'webhook', 'schedule', 'chat', 'manual', 'ext', 'lookaround', 'upkeep']);
const LIVE_RUN = ['running', 'needs_owner'];
const ENDED_RUN = ['done', 'failed', 'cancelled'];

/** 실행 한 줄 제목: 트리거 이름(없으면 종류) · 요약 첫 줄 */
export function runTitle(r, triggers = [], botName = '') {
  const trg = (triggers || []).find((x) => x.id === r.triggerId);
  const s = r.summary;
  if (r.kind === 'chat' && s?.ask) return `${RUN_KIND.chat} · ${firstLine(s.ask, 30)}`;
  if (r.kind === 'upkeep') return [RUN_KIND.upkeep, upkeepLine(r)].filter(Boolean).join(' · ');
  if (r.kind === 'lookaround') return [RUN_KIND.lookaround, s?.look?.suggestions?.length ? t('bots.look.suggestions', { n: s.look.suggestions.length }) : s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
  return [trg ? triggerTitle(trg, botName) : RUN_KIND[r.kind] || r.kind, s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
}

/** 실행 상태 한 줄(진행 중·기다리는 중은 까닭까지, 끝난 것은 걸린 시간·언제) */
export function runStateText(r, now = Date.now()) {
  if (r.state === 'needs_owner') return t('bots.runState.needsOwner');
  if (r.state === 'running') return r.startedAt ? t('bots.runState.runningFor', { took: took(now - Date.parse(r.startedAt)) }) : t('bots.status.working');
  if (r.state === 'waiting_mac') return svcWaitText({ until: r.expiresAt ? nextText(r.expiresAt, now) : '' });
  if (r.state === 'failed') return t('bots.runState.failed', { text: failText(r.error) });
  if (r.state === 'cancelled') return t('bots.runState.cancelled');
  return [t('bots.runState.done'), r.usage?.ms ? took(r.usage.ms) : '', agoText(r.endedAt || r.startedAt, now)].filter(Boolean).join(' · ');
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
  if (ms < 60e3) return t('bots.in.soon');
  if (ms < 3600e3) return t('bots.in.min', { n: Math.round(ms / 60e3) });
  if (ms < 12 * 3600e3) return t('bots.in.hour', { n: Math.round(ms / 3600e3) });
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
  const target = (roomId) => (roomId ? t('bots.line.target', { room: roomTitle(roomId) || t('bots.line.channelFallback') }) : '');
  const live = liveRuns(bots, runs).filter(({ run }) => shown(run.roomId)).map(({ bot, run }) => ({
    key: `live:${run.id}`, botId: bot.id, botName: bot.name, run, tone: run.state === 'needs_owner' ? 'warn' : run.state === 'waiting_mac' ? 'wait' : 'acc',
    title: `${bot.name} · ${runTitle(run, triggers?.[bot.id], bot.name)}`, sub: [runStateText(run, now), target(run.roomId)].filter(Boolean).join(' · '),
  }));
  const timed = [];
  const attention = [];
  for (const bot of bots) {
    for (const trg of triggers?.[bot.id] || []) {
      if (!['schedule', ...AUTO_KINDS].includes(trg.kind) || !shown(trg.targetRoom)) continue;
      const name = trg.kind === 'schedule' ? scheduleText(trg.schedule) : AUTO_LABEL[trg.kind];
      const title = `${bot.name} · ${name}`;
      if (trg.state === 'on' && bot.state === 'paused') {
        attention.push({ key: `soon:${trg.id}`, botId: bot.id, botName: bot.name, trigger: trg, tone: 'wait', title, sub: t('bots.line.botPaused') });
      } else if (trg.state === 'on' && trg.nextAt) {
        timed.push({ key: `soon:${trg.id}`, botId: bot.id, botName: bot.name, trigger: trg, at: trg.nextAt, title, sub: [inText(trg.nextAt, now), trg.kind === 'schedule' ? target(trg.targetRoom) || t('bots.line.botScreen') : ''].filter(Boolean).join(' · ') });
      } else if (trg.state !== 'on' && trg.origin && trg.origin !== 'self') {
        attention.push({ key: `soon:${trg.id}`, botId: bot.id, botName: bot.name, trigger: trg, tone: 'wait', title, sub: t('bots.line.stalled', { origin: ORIGIN_TAG[trg.origin] || t('bots.origin.other') }) });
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

/** settings 제안을 봇 설정에 덮을 값으로: 플랫폼을 바꾸는데 모델·추론 강도를 말하지 않았으면 그 플랫폼의 기본값으로 */
export function settingsPatch(s, settings = {}) {
  const out = Object.fromEntries(SETTINGS_FIELDS.filter((k) => k in s).map((k) => [k, s[k]]));
  if ('platform' in out && out.platform !== (settings?.platform || '')) {
    if (!('model' in out)) out.model = '';
    if (!('effort' in out)) out.effort = '';
  }
  return out;
}

/**
 * 빈 봇 대화의 시작 제안(한 번 누르면 보내요). 봇이 설정 카드로 답하는 말부터 둬요.
 * → [{ id, icon, text }]
 */
export function starterAsks({ extOn = false, places = 0, hasPlatform = true } = {}) {
  const list = [
    { id: 'daily', icon: 'clock' },
    ...(extOn ? [{ id: 'github', icon: 'plug' }] : [{ id: 'hook', icon: 'plug' }]),
    { id: places ? 'mention' : 'place', icon: 'at' },
    { id: hasPlatform ? 'what' : 'platform', icon: 'spark' },
  ];
  return list.map((x) => ({ ...x, text: t(`bots.starter.${x.id}`) }));
}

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
  const linkTitle = (provider) => t('bots.setup.link.title', { name: s.repos.length ? `${provider} ${s.repos.join(', ')}` : provider });
  switch (s?.type) {
    case 'schedule':
      return {
        kind: t('bots.setup.kind.schedule'), title: s.title || t('bots.setup.scheduleRun', { when: scheduleText(s.schedule) }), action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.scheduleOn'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
        rows: [[t('bots.setup.row.when'), scheduleText(s.schedule)], [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.runsOn'), t('bots.setup.row.runsOnValue', { permission: permissionLabel(settings?.permission) })]],
      };
    case 'webhook':
      return {
        kind: t('bots.setup.kind.webhook'), title: s.title || t('bots.setup.webhook.title', { preset: PRESET_LABEL[s.preset] || PRESET_LABEL.generic }), action: t('bots.setup.action.create'), doneText: t('bots.setup.done.webhook'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
        rows: [[t('bots.setup.row.preset'), t('bots.setup.row.presetValue', { preset: PRESET_LABEL[s.preset] || PRESET_LABEL.generic })], [t('bots.setup.row.action'), s.action === 'raw' ? t('bots.setup.row.rawNoAgent') : t('bots.setup.row.handToAgent')], [t('bots.setup.row.result'), room(s.room)]],
      };
    case 'mention':
      return { kind: t('bots.setup.kind.rule'), title: t('bots.setup.mention.title', { name: botName || t('bots.botWord') }), action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'), rows: [[t('bots.setup.row.howToCall'), t('bots.setup.mention.how', { name: botName || t('bots.botWord') })]] };
    case 'place':
      return { kind: t('bots.setup.kind.place'), title: t('bots.setup.place.title', { room: roomTitle(s.room), name: botName || t('bots.botWord') }), action: t('bots.setup.action.place'), doneText: t('bots.setup.done.place'), tab: 'connections', tabLabel: t('bots.setup.tab.connections'), rows: [[t('bots.setup.row.channel'), room(s.room)], ['', t('bots.setup.row.replaceNote')]] };
    case 'who':
      return { kind: t('bots.setup.kind.who'), title: t('bots.setup.who.title', { who: whoLabel(s.whoCanAsk), n: s.whoCanAsk === 'list' ? s.people.length : null }), action: s.whoCanAsk === 'me' ? t('bots.setup.action.keepMe') : t('bots.setup.action.widen'), doneText: t('bots.setup.done.changed'), tab: 'settings', tabLabel: t('bots.setup.tab.settings'), rows: [] };
    case 'settings': {
      const effort = (v) => (v ? EFFORT_LABEL[v] || v : t('bots.setup.settings.default'));
      return {
        kind: t('bots.setup.kind.settings'), title: t('bots.setup.settings.title'), action: t('bots.setup.action.change'), doneText: t('bots.setup.done.changed'), tab: 'settings', tabLabel: t('bots.setup.tab.settings'),
        rows: [
          ...('platform' in s ? [[t('bots.setup.row.platform'), `${aiLabelOf(settings?.platform) || settings?.platform || t('bots.setup.settings.none')} → ${aiLabelOf(s.platform) || s.platform}`]] : []),
          ...('model' in s ? [[t('bots.setup.row.model'), s.model || t('bots.setup.settings.defaultModel')]] : []),
          ...('effort' in s ? [[t('bots.setup.row.effort'), effort(s.effort)]] : []),
          ...('purpose' in s ? [[t('bots.setup.row.purpose'), s.purpose]] : []),
        ],
      };
    }
    case 'permission':
      return { kind: t('bots.setup.kind.permission'), title: `${permissionLabel(settings?.permission)} → ${permissionLabel(s.permission)}`, action: t('bots.setup.action.change'), doneText: t('bots.setup.done.changed'), tab: 'settings', tabLabel: t('bots.setup.tab.settings'), rows: [['', foreignNote()]] };
    case 'connect': {
      const h = handle || t('bots.setup.handle');
      if (s.provider === 'gmail' || s.provider === 'calendar') {
        const label = s.provider === 'gmail' ? 'Gmail' : 'Google Calendar';
        return {
          kind: t('bots.setup.kind.googleGuide'), title: t('bots.setup.google.title', { label, gmail: s.provider === 'gmail' }), action: t('bots.setup.action.turnOnHere'), doneText: t('bots.setup.done.google', { gmail: s.provider === 'gmail' }), tab: 'connections', tabLabel: t('bots.setup.tab.connections'),
          rows: [[t('bots.setup.row.howToCall'), s.provider === 'gmail' ? t('bots.setup.google.howGmail') : t('bots.setup.google.howCalendar')], [t('bots.setup.row.needs'), t('bots.setup.google.needs')], [t('bots.setup.row.signIn'), t('bots.setup.google.signIn')]],
        };
      }
      if (s.provider === 'slack') {
        return {
          kind: t('bots.setup.kind.connect'), title: t('bots.setup.slack.title', { name: botName || t('bots.botWord') }), action: t('bots.setup.action.connect'), doneText: t('bots.setup.done.slack'), tab: 'connections', tabLabel: t('bots.setup.tab.connections'),
          rows: [[t('bots.setup.row.howToCall'), t('bots.setup.slack.how', { h })], [t('bots.setup.row.needs'), t('bots.setup.slack.needs')]],
        };
      }
      if (s.provider === 'gitlab') {
        return {
          kind: t('bots.setup.kind.connect'), title: linkTitle('GitLab'), action: t('bots.setup.action.connect'), doneText: t('bots.setup.done.project'), tab: 'connections', tabLabel: t('bots.setup.tab.connections'),
          rows: [[t('bots.setup.row.howToCall'), t('bots.setup.gitlab.how', { h })], [t('bots.setup.row.needs'), t('bots.setup.gitlab.needs')]],
        };
      }
      if (s.provider === 'jira') {
        return {
          kind: t('bots.setup.kind.connect'), title: linkTitle('Jira'), action: t('bots.setup.action.connect'), doneText: t('bots.setup.done.project'), tab: 'connections', tabLabel: t('bots.setup.tab.connections'),
          rows: [[t('bots.setup.row.howToCall'), t('bots.setup.jira.how', { prefix: jiraPrefix, h })], [t('bots.setup.row.needs'), t('bots.setup.jira.needs')]],
        };
      }
      return {
        kind: t('bots.setup.kind.connect'), title: linkTitle('GitHub'), action: t('bots.setup.action.connect'), doneText: t('bots.setup.done.repo'), tab: 'connections', tabLabel: t('bots.setup.tab.connections'),
        rows: [[t('bots.setup.row.howToCall'), t('bots.setup.github.how', { app: ghSlug ? `@${ghSlug} ` : '', h })], [t('bots.setup.row.needs'), t('bots.setup.github.needs')]],
      };
    }
    case 'rule':
      if (s.provider === 'gmail') {
        const sentence = gmailRuleSentence(s.gmail, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.rule'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.gmail.source', { labels: (s.gmail.labels || ['INBOX']).map((l) => (l === 'INBOX' ? t('bots.trigger.inbox') : l)).join(', ') })], [t('bots.setup.row.what'), `${t('bots.setup.gmail.newMail')}${s.gmail.query ? ` · ${s.gmail.query}` : ''}`],
            [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t('bots.setup.gmail.replyOn') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t('bots.setup.gmail.filter')]],
        };
      }
      if (s.provider === 'calendar') {
        const c = s.calendar;
        const only = [c.attendeesOnly ? t('bots.setup.cal.attendees') : '', c.acceptedOnly ? t('bots.setup.cal.accepted') : '', c.onlineOnly ? t('bots.setup.cal.online') : ''].filter(Boolean);
        const sentence = calendarRuleSentence(c, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.rule'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.cal.source')], [t('bots.setup.row.what'), [c.soon ? t('bots.setup.cal.soon', { minutes: c.minutes }) : '', c.invites ? t('bots.setup.cal.invites') : ''].filter(Boolean).join(' · ')],
            ...(only.length ? [[t('bots.setup.row.filters'), only.join(' · ')]] : []),
            [t('bots.setup.row.result'), room(s.room)]],
        };
      }
      if (s.provider === 'slack') {
        const sentence = slackRuleSentence({ channels: s.repos, words: s.words || [], skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource, channelName });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.rule'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.slack.source', { channels: s.repos.map((c) => `#${channelName(c)}`).join(', ') })], [t('bots.setup.row.what'), s.words?.length ? t('bots.setup.slack.words', { words: s.words.join('’·‘') }) : t('bots.setup.slack.newMessage')],
            [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t('bots.setup.slack.replyOn') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t('bots.setup.slack.filter')]],
        };
      }
      if (s.provider === 'gitlab' || s.provider === 'jira') {
        const jira = s.provider === 'jira';
        const sentence = jira ? jiraRuleSentence({ groups: s.groups, projects: s.repos, statuses: s.statuses || [], skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource })
          : glRuleSentence({ groups: s.groups, repos: s.repos, branches: s.branches, skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.rule'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.glJira.source', { provider: jira ? 'Jira' : 'GitLab', scope: s.repos.length ? s.repos.join(', ') : t('bots.setup.glJira.allProjects') })], [t('bots.setup.row.what'), s.groups.map(jira ? jiraGroupLabel : glGroupLabel).join(' · ')],
            ...(s.branches?.length ? [[t('bots.setup.row.branch'), s.branches.join(', ')]] : []), ...(s.statuses?.length ? [[t('bots.setup.row.status'), s.statuses.join(', ')]] : []),
            [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t(jira ? 'bots.setup.glJira.replyJira' : 'bots.setup.glJira.replyGitlab') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t(jira ? 'bots.setup.glJira.filterJira' : 'bots.setup.glJira.filterGitlab')]],
        };
      }
      return {
        kind: t('bots.setup.kind.rule'), title: s.title || ghRuleSentence({ groups: s.groups, repos: s.repos, branches: s.branches, skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource }),
        action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.rule'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
        rows: [[t('bots.setup.row.source'), t('bots.setup.gh.source', { scope: s.repos.length ? s.repos.join(', ') : t('bots.setup.gh.allRepos') })], [t('bots.setup.row.what'), s.groups.map(ghGroupLabel).join(' · ')], ...(s.branches.length ? [[t('bots.setup.row.branch'), s.branches.join(', ')]] : []),
          [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t('bots.setup.gh.reply') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t('bots.setup.gh.filter')]],
      };
    default:
      return { kind: '', title: '', action: '', doneText: '', tab: '', tabLabel: '', rows: [] };
  }
}

// ---------- 템플릿(설계안 7.4, 1차 8개). 트리거는 멈춘 채(origin 'template') 만들고, 저장소·채널은 첫 대화에서 봇이 물어요.

// 이름·목적·꼬리표는 화면에 보일 때 번역해요(getter). 지시문(instructions)은 만든 봇의 트리거에 저장돼 에이전트에게 가는 글이라 한국어 그대로예요(4단계).
const template = (id, handle, icon, triggers) => ({ id, get name() { return t(`bots.template.${id}.name`); }, handle, icon, get purpose() { return t(`bots.template.${id}.purpose`); }, get chip() { return t(`bots.template.${id}.chip`); }, triggers });
export const TEMPLATES = [
  template('ci', 'ci-guard', 'Wave',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['workflow_run.failed'] }, instructions: '실패한 작업의 로그를 읽고 원인 후보와 고칠 곳을 짧게 올려 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('review', 'pr-review', 'Eye',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.opened', 'pull_request.ready_for_review'] }, instructions: '바뀐 곳을 읽고 위험한 곳, 시험이 빠진 곳, 이름이 헷갈리는 곳을 짧게 짚어 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('issues', 'issue-triage', 'Doc',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['issues.opened'] }, instructions: '새 이슈를 읽고 라벨 후보와 겹치는 이슈를 알려 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('release', 'release-notes', 'Doc',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.merged'] }, instructions: '병합된 PR의 바뀐 것을 사용자에게 보일 말로 정리해 릴리스 노트 초안에 더해 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('deploy', 'deploy-watch', 'Eye',
    [{ kind: 'webhook', preset: 'generic', instructions: '배포 알림을 읽고 실패했거나 이상한 점이 있으면 원인 후보와 함께 알려 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('weekly', 'weekly-report', 'Clock',
    [{ kind: 'schedule', schedule: { every: 'week', day: 1, time: '09:00' }, instructions: '지난주에 바뀐 것과 이번 주 할 일을 짧게 정리해 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('deps', 'deps-update', 'Refresh',
    [{ kind: 'schedule', schedule: { every: 'week', day: 3, time: '10:00' }, instructions: '의존성 새 판을 살피고, 깨지는 변경이 없는 것만 올려 시험을 돌린 뒤 PR로 만들어 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('raw', 'notify', 'Hook',
    [{ kind: 'webhook', preset: 'generic', action: 'raw' }]),
];

/** 이름에서 핸들 제안(영문 소문자·숫자·-, 3~30자). 한글뿐이면 '' */
export function handleFrom(name) {
  const h = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
  return h.length >= 3 ? h : '';
}
export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
export const handleProblem = (h) => (!h ? t('bots.handle.enter') : HANDLE_RE.test(h) ? '' : t('bots.handle.format'));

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
  const label = k?.providerLabel || k?.provider || t('bots.conn.fallback');
  if (k?.status === 'relogin') return { tone: 'bad', text: t('bots.conn.lost', { label, error: k.connection?.lastError || '' }) };
  if (k?.status === 'admin') return { tone: 'warn', text: t('bots.conn.admin', { label }) };
  if (k?.status === 'expiring') {
    const at = [k.tokenExpiresAt, k.connection?.expiresAt].filter(Boolean).map((x) => Date.parse(x)).filter(Number.isFinite).sort((a, b) => a - b)[0];
    const days = at ? Math.max(0, Math.ceil((at - now) / 86400e3)) : null;
    return { tone: 'warn', text: days === null ? t('bots.conn.expiresSoon', { label }) : t('bots.conn.expiresIn', { label, days }) };
  }
  if (k?.status === 'off') return { tone: '', text: t('bots.conn.off') };
  return null;
}

/** 공급자 카드 요약 줄: 연결 이름(주소) · 고른 범위 n개 · 마지막 이벤트 */
export function connSub(k, now = Date.now()) {
  const c = k?.connection;
  const where = c ? [c.label || c.extAccount, c.baseUrl ? c.baseUrl.replace(/^https?:\/\//, '') : ''].filter(Boolean).join(' · ') : t('bots.conn.none');
  const scopes = Array.isArray(k?.scopes) && k.scopes.length ? t('bots.conn.places', { n: k.scopes.length }) : '';
  const last = k?.lastEventAt ? t('bots.conn.lastEvent', { ago: agoText(k.lastEventAt, now) }) : '';
  return [where, scopes, last].filter(Boolean).join(' · ');
}

/** 설정 › 연결의 내 연결 한 줄 아래 글 */
export function connLine(c, now = Date.now()) {
  const parts = [c.baseUrl ? c.baseUrl.replace(/^https?:\/\//, '') : '', c.bots ? t('bots.conn.usedBy', { n: c.bots }) : t('bots.conn.unused')];
  if (c.status === 'expiring' && c.expiresAt) parts.push(t('bots.conn.endsAt', { when: shortWhen(c.expiresAt) }));
  if (c.lastError) parts.push(`${t('bots.conn.lastError', { error: c.lastError })}${c.lastErrorAt ? ` · ${agoText(c.lastErrorAt, now)}` : ''}`);
  return parts.filter(Boolean).join(' · ');
}

/** 외부 요청에 답한 뒤의 알림: [늘 허용]이면 [되돌리기](방금 더한 항목만 허용 목록에서 뺌)를 달아요. 순수 함수(시험: test/svcExtUndo.test.mjs) */
export function extActNotice({ ask, action, result, texts, undo }) {
  const text = ask?.reason === 'loop' && action === 'once' ? texts.loop : texts.done[action];
  if (action === 'always' && result?.allowed && typeof undo === 'function') return { text, action: { label: t('bots.undo'), run: () => undo(ask.botId, result.allowed) } };
  return { text, action: null };
}
