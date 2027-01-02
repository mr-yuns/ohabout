// 서비스 봇 화면(서비스 봇 설계안 7절)의 계산: 상태 한 줄·목록 묶음·트리거 이름·예약 글·진행 카드 읽기·멘션·사용량·템플릿.
// 화면 없이 계산만 하므로 node 시험에서 바로 불러요(test/serviceBotsView.test.mjs).
import { agoText, aiLabelOf, clock, shortWhen, whenText } from './format.js';
import { daysText } from './when.js';
import { draftMentionRanges, mentionSource } from './mentions.js';
import { has, t } from '../../core/i18n/index.mjs';
import { foldBlanks, oneBlock } from '../../core/askParts.mjs';
import { tTable } from './tTable.js';
import { approvalQuestion } from './aiParts.js';
import { EVENT_LABEL, autoScheduleText, failText, stopText, ghGroupLabel, repoGroupLabels, ghRuleSentence, glGroupLabel, glRuleSentence, jiraGroupLabel, jiraRuleSentence, slackRuleSentence, gmailRuleSentence, calendarRuleSentence, runDid } from './svcText.js';
import { isAutoKind, restingBot } from '../../core/serviceBotAuto.mjs';
// 메인 프로세스(remoteSvc)도 쓰는 것은 core 에 두고 화면에는 여기서 그대로 내보내요
import { myOtherBotIn, settingsPatch, widensPermission } from '../../core/serviceBotSetup.mjs';
export { myOtherBotIn, settingsPatch, widensPermission };
import { roomFail } from '../../core/serviceBotText.mjs';
import { EFFORT_LABEL } from '../../electron/aiOptions.mjs';
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';

// 폰(mobile)이 아직 한국어 고정으로 쓰는 core 의 이름 낱말: 이 파일 안의 글은 svcBotWord() 로 언어를 따라가요.
export { SERVICE_BOT } from '../../core/botName.mjs';

/** 채널마다 내 봇은 하나라(서버 svc-bots/mine), 새로 넣으면 바뀌는 다른 내 봇 */
// 라벨은 읽을 때 번역해요(언어를 바꾸면 바로 따라가도록 getter).
const labeled = (id, label, sub) => {
  const o = { id, get label() { return label(); } };
  if (sub) Object.defineProperty(o, 'sub', { enumerable: true, get: () => sub() });
  return o;
};
// 탭은 셋(홈·대화·설정, 2026-12-13 개편). 연결·트리거·기억·봇 설정은 설정 화면 한 곳의 묶음(section)이에요.
export const TABS = ['home', 'chat', 'settings'].map((id) => labeled(id, () => t(`bots.tab.${id}`)));
export const SETTINGS_SECTIONS = ['general', 'connections', 'triggers', 'memory', 'log'].map((id) => labeled(id, () => t(`bots.section.${id}`)));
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
/** 승인 방식을 넓히는 바꾸기라 확인을 한 번 받아야 하나(칩·설정·대화의 설정 카드가 같은 규칙, MA6a-02) */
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

/** 요일 이름(0=일요일) */
export const weekdayName = (i) => t(`bots.weekday.long.${i}`);
const pad = (n) => String(n).padStart(2, '0');
const hm = (h, m) => clock(new Date(2000, 0, 1, h, m)); // 다른 곳과 같은 '오전 9:00'

/** 예약을 사람 말로: 평일 오전 9:00 · 매일 오후 6:30 · 매주 월요일 오전 9:00 · 매시간 15분 · cron 0 9 1 * * */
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
      if (/^[0-6](,[0-6])+$/.test(dow)) return t('bots.schedule.days', { days: daysText(dow.split(',').map(Number)), at, zone });
      if (/^[0-6]$/.test(dow)) return t('bots.schedule.weekly', { day: weekdayName(Number(dow)), at, zone });
    }
    return `cron ${s.cron}${zone}`;
  }
  if (s.rrule) return t('bots.schedule.repeat', { rule: s.rrule.replace(/^FREQ=/, '').split(';')[0].toLowerCase(), zone });
  return t('bots.schedule.none');
}
export function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch { return 'Asia/Seoul'; }
}

/** 걸린 시간 글, 1초가 안 되면 ''(목록·사용량 줄에 '0초'가 보이지 않게) */
export const tookShown = (ms) => (Math.round(Number(ms) / 1000) > 0 ? took(ms) : '');
export function took(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return t('bots.took.sec', { n: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('bots.took.min', { n: m });
  if (m < 1440) return t('bots.took.hour', { h: Math.floor(m / 60), m: m % 60 });
  const h = Math.round(m / 60);
  return t('bots.took.day', { d: Math.floor(h / 24), h: h % 24 });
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
  if (trig.kind === 'webhook') {
    // 고른 일이 있으면 그 일로(그 서비스에서 무엇을 기다리는지 보이게), 없으면 어느 서비스의 웹훅인지
    const what = (trig.hook?.filter?.events || []).map((e) => EVENT_LABEL[e] || e).join('·');
    const raw = trig.action === 'raw';
    const service = PRESET_LABEL[trig.hook?.preset];
    if (!what && (!service || trig.hook.preset === 'generic')) return t(raw ? 'bots.trigger.toolRaw' : 'bots.trigger.tool'); // 만드는 화면의 "다른 도구"
    const preset = service || PRESET_LABEL.generic;
    return what ? t(raw ? 'bots.trigger.onHookRaw' : 'bots.trigger.onHook', { what, preset }) : t(raw ? 'bots.trigger.webhookRaw' : 'bots.trigger.webhook', { preset });
  }
  if (trig.kind === 'mention') return t('bots.trigger.mention', { name: botName || t('bots.botWord') });
  if (trig.kind === 'github' || trig.kind === 'gitlab') {
    const g = repoGroupLabels(trig.events, trig.kind === 'gitlab').join('·') || t('bots.trigger.events');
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
/**
 * 템플릿이 만들어 두고 아직 한 번도 부르지 않은 웹훅이 무엇을 기다리는지: 'conn'(그 서비스를 연결하면 그대로 이어져요) · 'address'(다른 도구: 주소를 넣어야 해요) · ''.
 * 직접 만든 것은 만들 때 주소와 비밀값을 이미 받았으니 기다린다고 하지 않아요.
 */
export const hookWaits = (trig) => (trig?.kind !== 'webhook' || trig.origin !== 'template' || trig.hook?.lastAt ? '' : trig.hook?.preset && trig.hook.preset !== 'generic' ? 'conn' : 'address');
/** 그 말(홈의 "스스로 하는 일"과 자동 실행 목록이 같이 써요) */
export const hookWaitText = (trig, connected = false) => { const w = hookWaits(trig); return w === 'conn' ? t(connected ? 'bots.homeTab.needSwitch' : 'bots.homeTab.needConn', { name: PRESET_LABEL[trig.hook.preset] }) : w ? t('bots.homeTab.needAddress') : ''; };
/** 홈 탭 "내 확인 필요" 줄의 어디서: 채널 실행이면 채널 이름, 아니면 실행기가 실은 깨운 것("GitHub 이벤트(CI 실패) · owner/api#12"), 옛 실행기는 "봇 대화" */
export const askWhereText = (a, roomTitle = () => '') => (a?.roomId ? roomTitle(a.roomId) : a?.where || t('bots.askWhere.chat'));
/**
 * 확인 카드에 보일 바깥 글(명령·에이전트가 적은 까닭): 보이지 않는 제어 문자와 글 방향 바꾸기 문자(RLO 등)를 빼고, 길면 잘라요(보안 검토 L2).
 * 줄바꿈·탭은 남겨요.
 */
export const shownText = (text, max = 300) => {
  const s = String(text ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
/** 에이전트가 적은 까닭(Mac): shownText 처럼 다듬어 한 덩이로, 자르지 않아요 */
export const saidText = (text) => oneBlock(text, (line) => foldBlanks(shownText(line, Infinity)));
/** 앱이 붙인 까닭: 자르지 않아요. 보이는 글자가 없으면 '' */
export const whyText = (text) => (oneBlock(text) ? shownText(text, Infinity) : '');
/** 결과를 올릴 곳 고르기의 차례: 채널 먼저, 다이렉트 메시지는 뒤로(그 안의 차례는 그대로) */
export const roomsFirst = (rooms = []) => [...rooms.filter((r) => !r.dm), ...rooms.filter((r) => r.dm)];
/** 지시문 첫 줄(트리거 이름 옆에 붙이는 짧은 설명) */
export const firstLine = (text, max = 40) => {
  // 마크다운 꾸밈(머리 기호·굵게·코드 표시)은 빼고 글만
  const l = String(text || '').split('\n').map((x) => x.replace(/^[#>*\-\s]+/, '').replace(/\*\*|__|`/g, '').trim()).find(Boolean) || '';
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
};
/** 다른 사람이 부른 일: 그 사람이 쓴 글(said { who, text }) 위의 이름표 */
export const saidLabel = (said) => (said?.who ? t('bots.ask.saidBy', { who: said.who }) : t('bots.ask.saidFrom'));
/** 그 글의 첫 줄(실행 줄의 제목). 부른 봇의 이름은 빼요 */
export const saidTitle = (said, botName = '', max = 60) => firstLine(botName ? String(said?.text || '').split(`@${botName}`).join(' ') : said?.text, max);
/** 답의 첫 줄(결과 목록의 둘째 줄). 제목 줄만으로는 무슨 답인지 모르니, 아래에 글이 있으면 제목은 건너뛰어요 */
export const answerLine = (text, max = 120) => firstLine(String(text || '').replace(/^[^\S\n\r\u2028\u2029]*#{1,6}\s.*$/gm, ''), max) || firstLine(text, max);
/** 멈춘 까닭 꼬리표 */
export const ORIGIN_TAG = tTable('bots.origin', ['template', 'moved', 'copy']);
/** 사람이 끈 것이 아닌데 꺼진 까닭(서버 pausedBy) → 글의 키 */
export const PAUSED_WHY = { conn: 'bots.homeTab.connPaused', consent: 'bots.fail.ai_consent' };

/**
 * 봇 대화의 차례(Mac·폰 공통): 끝난 일은 끝난 차례로, 도는 일은 늘 맨 아래로.
 * 봇이 허용을 기다리는 사이 다른 일을 먼저 끝내면 번호는 앞인데 아직 도는 일이 생겨요. 시작한 차례로 두면 "일하는 중"이 끝난 대화 위에 남아요.
 */
export function talkOrder(runs = []) {
  const at = (r) => (['done', 'failed', 'cancelled'].includes(r.state) ? Date.parse(r.endedAt || r.createdAt || '') || 0 : Infinity);
  return runs.map((r) => [at(r), r]).sort(([a, x], [b, y]) => (a === b ? x.id - y.id : a < b ? -1 : 1)).map(([, r]) => r);
}

/**
 * 끝난 실행에 [다시 하기]를 둘 수 있나(MA6a-01). 서버가 그 일을 다시 줄 세울 수 있는지(again) 알려 줘요.
 * again 이 없는 옛 서버에서는 같은 글·같은 실행을 새로 보낼 수 있는 봇 대화와 [지금 실행]만 돼요(electron/serviceBots/ipc.mjs retryRun).
 */
export const canRetryRun = (r) => ['failed', 'cancelled'].includes(r?.state) && (r.again ?? ['chat', 'manual'].includes(r.kind));
/** 실패·멈춘 까닭: 플랫폼이 알려 준 말(주인만 보는 잠근 요약의 why)이 있으면 그 말 */
export const runWhy = (r) => String(r?.summary?.why || '').trim();
/** 채널에 올린 결과 글(그대로 올리기는 결과 글, 에이전트 실행은 진행 카드가 결과 글이 됨) */
export const postedOf = (r) => (r?.roomId && r.state === 'done' ? r.summary?.resultMessageId || r.cardMessageId || null : null);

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
      if (/^[0-6](,[0-6])+$/.test(dow)) return { ...base, every: 'days', time, days: dow.split(',').map(Number) };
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
  if (f.every === 'days') { const [h, m] = f.time.split(':').map(Number); return { cron: `${m} ${h} * * ${[...f.days].sort().join(',')}`, tz }; }
  return { every: f.every === 'day' ? 'day' : 'weekdays', time: f.time, tz };
}

/** 방에 둔 봇의 트리거 요약 한 줄(GET /api/rooms/:id/svc-bots 의 triggers): "되풀이 평일 09:00 · GitHub 웹훅(그대로 올리기) · 멘션". Mac ⋯ › 서비스 봇 창과 폰이 같은 글 */
export function triggerSummary(list = []) {
  const out = list.map((x) => (x.kind === 'schedule' ? (x.schedule?.cron ? t('bots.summary.schedule', { text: scheduleText(x.schedule) }) : scheduleText(x.schedule)) : x.kind === 'webhook' ? t(x.action === 'raw' ? 'bots.summary.webhookRaw' : 'bots.trigger.webhook', { preset: PRESET_LABEL[x.preset] || PRESET_LABEL.generic }) : t('bots.kind.mention')));
  return out.length ? out.join(' · ') : t('bots.summary.none');
}

// ---------- 봇 상태

const LIVE = ['running', 'needs_owner'];
const DAY_MS = 24 * 3600e3;
/** 목록·상태 줄의 "실패": 마지막 일이 실패했으면 다시 해낼 때까지 남아요(Mac·폰 같음). 멈춰 둔 봇만 하루가 지나면 멈춤을 말해요 */
export const lastFailed = (bot, last, now = Date.now()) => last?.state === 'failed' && (bot?.state !== 'paused' || now - Date.parse(last.endedAt || last.createdAt || 0) < DAY_MS);
/**
 * 봇 상태 한 줄(설계안 7.2: 위에 있는 것이 이김: 확인 필요 > 일하는 중 > 기다리는 중 > 실패 > 다음 실행 > 멈춤).
 * info: { asks: 그 봇의 확인 필요 수, unread: 실행을 읽지 못함, runs: 그 봇의 진행 중·기다리는 실행(서버 svc.run), active: 이 Mac에서 도는 실행, next: 다음 예약 시각, lastFailed: 최근 실패 }
 * → { key, tone: 'warn'|'acc'|'bad'|'', text }
 */
/**
 * [지금 하기]를 누를 수 없는 까닭(누를 수 있으면 ''): 실행할 Mac 이 없는 다른 Mac 의 봇. 단추가 흐려지고 말풍선에 이 글을 보여요(U-053).
 */
export function svcRunBlock(bot) {
  if (bot?.thisMac === false && !bot?.hostDevice) return t('bots.action.needMac');
  return '';
}
/** 일할 AI 를 아직 고르지 않았어요: [지금 하기]·[다시 하기]를 누르면 그 자리에서 고르는 메뉴를 열고, 고르면 이어서 해요 */
export const svcNeedsAi = (bot) => !isChatPlatform(String(bot?.settings?.platform || ''));

/**
 * 서비스 봇 동작 목록 하나(ACTION-MAP §4, U-052): 목록 줄 오른쪽 클릭·⋯·Shift+F10 과 봇 머리 ⋯ 가 같이 써요.
 * → [{ id, icon, label, danger? } | { sep: true }]. id: pause·resume·runHere·rename·delete
 * [지금 실행]은 봇 머리 ▶ 단추, 설정은 바로 옆 [설정] 탭에 있어 메뉴에 다시 넣지 않아요(r3 D6).
 * icon 은 Icon 의 이름(화면이 그려요). 멈춘 봇의 '다시 켜기'는 Power(지금 실행의 Play 와 다르게). 가름줄은 묶음마다: 쓰는 일 ─ 지우기.
 */
export function serviceBotActions(bot) {
  const paused = bot?.state === 'paused';
  return [
    paused ? { id: 'resume', icon: 'Power', label: t('bots.action.resume') } : { id: 'pause', icon: 'Pause', label: t('bots.action.pause') },
    ...(bot?.thisMac === false ? [{ id: 'runHere', icon: 'Laptop', label: t('bots.head.runHere') }] : []),
    { id: 'rename', icon: 'Edit', label: t('bots.action.rename') },
    { sep: true },
    { id: 'delete', icon: 'Trash', label: t('bots.action.delete'), danger: true },
  ];
}

export function botStatus(bot, info = {}, now = Date.now()) {
  const asks = Number(info.asks) || 0;
  const runs = info.runs || [];
  const active = info.active || [];
  // 다른 Mac 이 묻고 있어 이 Mac 에 카드가 없어도 멈춰 있는 것은 같아요. 이 Mac 의 일은 서버보다 먼저 아는 이 Mac 의 상태로
  const held = active.some((a) => a.state === 'needs_owner') || runs.some((r) => r.state === 'needs_owner' && !active.some((a) => a.runId === r.id));
  if (asks > 0 || held) return { key: 'asks', tone: 'warn', text: t('bots.status.asks') }; // 수는 줄 끝 빨간 숫자 하나로(MF-08)
  const live = active[0] || runs.find((r) => LIVE.includes(r.state));
  if (live) return { key: 'running', tone: 'acc', text: live.step && live.step !== t('bots.status.working') ? t('bots.status.workingStep', { step: live.step }) : t('bots.status.working') };
  const waiting = runs.filter((r) => r.state === 'waiting_mac').length;
  if (waiting) return { key: 'waiting', tone: '', text: t('bots.status.waiting', { n: waiting }) };
  if (info.unread) return { key: 'unread', tone: '', text: t('bots.status.unread') }; // 실행을 읽지 못해 상태를 몰라요(없음으로 보이지 않게)
  if (info.lastFailed) return { key: 'failed', tone: 'bad', text: t('bots.status.failed') };
  if (bot?.state === 'paused') return { key: 'paused', tone: '', text: t('bots.status.paused') };
  if (info.next) return { key: 'next', tone: '', text: t('bots.status.next', { when: whenText(info.next, now) }) };
  return { key: 'idle', tone: '', text: bot?.places?.length ? t('bots.status.places', { n: bot.places.length }) : t('bots.status.noPlaces') };
}

/**
 * 목록(r3 D6): 봇은 한 목록에 그대로 있고(확인할 게 생겨도 자리를 옮기지 않아요, 줄 배지만), "이 Mac에서 실행하지 않음" 봇만 아래 작은 묶음.
 * → [{ key: 'main', label: '', bots }, { key: 'other', label, bots }] 중 봇이 있는 것만. 찾기는 이름·핸들.
 */
export function groupBots(bots = [], query = '') {
  const key = String(query || '').trim().toLowerCase();
  const shown = bots.filter((b) => !key || `${b.name} ${b.handle}`.toLowerCase().includes(key));
  return [
    { key: 'main', label: '', bots: shown.filter((b) => b.thisMac !== false) },
    { key: 'other', label: t('bots.group.other'), bots: shown.filter((b) => b.thisMac === false) },
  ].filter((g) => g.bots.length);
}

// ---------- 진행 카드(채널의 봇 글, 설계안 7.6)

// 번역 칸(notes.svc.card.*)이 있는 카드: 본문을 읽지 않고 params 로 보는 사람 언어의 카드를 만들어요.
const CARD_KEY = 'notes.svc.card.';
// 실행이 남긴 것의 칩(채널 카드와 봇 화면이 같은 모양): PR(GitLab 은 MR) 또는 브랜치, 바뀐 파일 수
const outChips = ({ pr, url = '', branch, files }) => [
  pr ? { kind: 'pr', label: /\/merge_requests\//.test(url) ? `MR !${pr}` : `PR #${pr}`, url: linkOf(url) } : branch ? { kind: 'branch', label: t('notes.svc.branchChip', { branch }) } : null,
  files ? { kind: 'plain', label: t('notes.svc.filesChip', { n: files }) } : null,
].filter(Boolean);
/**
 * 끝난 실행이 남긴 것(봇 홈·대화·지난 실행, 폰 대화): 채널 결과 카드와 같은 덧붙임 줄(올리지 못한 까닭 등)과 칩 → { note, chips }.
 * 줄이 이미 말한 브랜치와, 답 글이 곧 그 주소인 PR 은 칩으로 또 보이지 않아요. reply: false 면 원본 답 한 줄은 빼요(그 화면이 따로 보여 줌).
 */
export function runOutput(r, { reply = true } = {}) {
  const s = r?.summary || {};
  const note = s.l10n && typeof s.l10n === 'object' ? t('notes.svc.note', reply ? s.l10n : { ...s.l10n, reply: '' }) : String(s.note || '');
  const pr = s.pr?.number && s.pr.url !== String(s.text || '').trim() ? s.pr : null;
  return { note, chips: outChips({ pr: pr?.number, url: pr?.url, branch: s.pr?.number || note.includes(s.branch) ? '' : s.branch, files: s.files }) };
}
function cardFromL10n(l10n) {
  const kind = l10n.key.slice(CARD_KEY.length);
  const p = l10n.params || {};
  const step = (v) => t('notes.svc.step', { step: v });
  const out = { state: 'plain', step: '', steps: [], text: '', chips: [], error: '', took: '' };
  if (kind === 'running') return { ...out, state: 'running', step: step(p.step || '@prepare'), steps: runDid([p.s1, p.s2, p.s3], t, false) }; // 끝난 걸음은 지난 말로(지금 하는 일만 "~하는 중")
  if (kind === 'needsOwner') return { ...out, state: 'needs_owner', step: p.wait ? t('notes.svc.wait', { wait: p.wait }) : '' };
  if (kind === 'failed') return { ...out, state: 'failed', error: failText(p.code, { branch: String(p.nBranch || '') }), code: String(p.code || '') };
  if (kind === 'cancelled' || kind === 'requeued') return { ...out, state: kind };
  if (kind !== 'done') return null;
  const chips = outChips(p);
  // 결과 글(봇의 답 또는 '@이름' 결과 + 덧붙임)과 덧붙임 글(작업 폴더 메모 + 원본 답 한 줄)은 카드 글과 같은 사전 함수로 그려요.
  const note = t('notes.svc.note', p);
  return { ...out, state: 'done', text: [t('notes.svc.runText', p) || t('notes.svc.done'), note ? `(${note})` : ''].filter(Boolean).join('\n\n'), chips, took: p.ms ? t('notes.svc.took', { ms: p.ms }) : '' };
}

/**
 * 봇 글 본문과 실행 상태(svc.run)로 카드 모양을 정해요. 본문은 Mac 실행기(serviceBots/post.mjs cardNote)가 쓴 글이에요.
 * l10n: 푼 메시지의 번역 칸(있으면 본문 대신 그 키·params 로 읽어요. 옛 카드·옛 앱이 쓴 카드는 본문의 한국어 표지로 읽어요).
 * → { state: 'waiting'|'running'|'needs_owner'|'done'|'failed'|'cancelled'|'requeued'|'plain', step, steps, text, chips, error, took }
 *   took 은 걸린 시간(이름 줄의 시각 옆). chips 는 본문에서 읽은 글자(chipOf 로 나눔) 또는 { kind, label, url? }
 */
export function cardOf(body, run = null, l10n = null) {
  const text = String(body || '');
  const lines = text.split('\n');
  const head = lines[0] || '';
  const keyed = typeof l10n?.key === 'string' && l10n.key.startsWith(CARD_KEY) ? cardFromL10n(l10n) : null;
  const out = keyed || { state: 'plain', step: '', steps: [], text, chips: [], error: '', took: '' };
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
    const from = Math.max(0, text.lastIndexOf('\n', text.trimEnd().length - 1) - 1); // 마지막 줄만 봐요(긴 답에서 — 마다 끝까지 읽지 않게)
    const m = /—\s([^\n]+)\s*$/.exec(text.slice(from));
    if (m) {
      out.chips = m[1].split(' · ').map((c) => c.trim()).filter(Boolean);
      out.text = text.slice(0, from + m.index).trim();
      if (/^(?:\d+시간(?: \d+분)?|\d+분|\d+초)$/.test(out.chips.at(-1) || '')) out.took = out.chips.pop(); // hangul-ok: legacy card bodies written before l10n
    }
    out.state = run ? 'done' : 'plain';
  }
  // 실행 상태가 더 새로우면 그것을 따라요(카드 글은 몇 초에 한 번 고쳐짐)
  if (run) {
    if (run.state === 'needs_owner') out.state = 'needs_owner';
    else if (run.state === 'running' && !['needs_owner'].includes(out.state)) out.state = out.state === 'plain' || out.state === 'requeued' ? 'running' : out.state;
    else if (run.state === 'waiting_mac' && out.state !== 'done') out.state = 'waiting';
    else if (['cancelled', 'failed', 'done'].includes(run.state) && LIVE_CARD.includes(out.state)) { // 끝난 글을 쓰지 못한 카드(맡은 Mac 이 꺼짐·서버가 끝냄)
      const code = run.state === 'failed' ? roomFail(run.error) : '';
      Object.assign(out, { state: run.state, step: '', steps: [], text: run.state === 'done' ? t('notes.svc.done') : '', ...(code ? { code, error: failText(code) } : {}) });
    }
  }
  return out;
}
/** 기다리는 실행이 묻고 있는 것 가운데 이 앱에서 답할 수 있는 것: 승인 요청이나, 스스로 시작한 일이면 자동 실행의 보내기 허용(없으면 undefined). autoAsks 의 botIds 가 없으면 이 봇의 것만 받은 것(폰). 줄의 [보기]가 그 물음을 다시 열어요(정함 170) */
export const runAsk = (r, { asks = [], autoAsks = [] }) => asks.find((a) => a.runId === r.id)
  || (['chat', 'manual', 'mention'].includes(r.kind) ? undefined : autoAsks.find((g) => (!g.botIds || g.botIds.includes(r.botId)) && g.roomId === (r.roomId ?? null)));
const LIVE_CARD = ['running', 'needs_owner', 'waiting', 'requeued'];
/**
 * 카드가 따를 실행: 이미 끝난 실행은 카드 글이 그대로여도 끝난 것이에요. 맡은 Mac 없이 서버가 끝내며 남긴 표지(meta.svcBot 의 stopped, failed: 까닭)와,
 * 서버가 글을 줄 때 붙인 실행의 끝(end. 표지를 남기기 전에 끝난 카드도 이것으로 알아요)을 봐요
 */
export function cardRun(m, run = null) {
  const { stopped, end, failed } = m?.meta?.svcBot || {};
  return stopped === true ? { ...run, state: 'cancelled' } : end ? { ...run, ...end } : failed ? { ...run, state: 'failed', error: failed } : run;
}
/** 채널의 진행 카드에서 이 일을 멈출 수 있는지(서버 svcBots.js runs/:id/stop 과 같은 규칙): 끝나지 않은 일을, 봇 주인과 부른 사람만. state: cardOf 의 상태 */
export const canStopRun = (m, state, { meId, features } = {}) => features?.svcBotStop === true && Number.isSafeInteger(m?.meta?.svcBot?.run)
  && (m.authorId === meId || m.meta.svcAskedBy === meId) && LIVE_CARD.includes(state);
export const stopRun = (api, runId) => api('POST', `/api/svc-bots/runs/${runId}/stop`, {});
/**
 * 서비스 봇을 부른 글 아래의 줄: 카드가 없는 일이 기다리거나 끝난 까닭(서버가 글에 붙인 meta.svcCalls. 카드가 있는 일은 카드에만 보여요).
 * → [{ run, text: "봇 이름 · 까닭", bad, stop }]  stop: 이 글을 쓴 사람만 멈출 수 있어요
 */
export function svcCallRows(m, { meId, features } = {}) {
  return (m?.pending || m?.deleted || !Array.isArray(m?.meta?.svcCalls) ? [] : m.meta.svcCalls).map((c) => {
    const waiting = c.state === 'waiting';
    const why = waiting ? c.until ? t('chat.msg.macOffUntil', { until: whenText(c.until) }) : t('chat.msg.macOff')
      : c.state === 'failed' ? failText(roomFail(c.error)) : stopText(c.error) || t('chat.msg.runStopped');
    return { run: c.run, text: `${c.name}\u00a0· ${why}`, bad: c.state === 'failed', stop: waiting && features?.svcBotStop === true && m.authorId === meId };
  });
}
/** 끝 카드 칩 하나: "PR #128 https://…" → { kind:'pr', label:'PR #128', url }(번역 칸에서 만든 칩은 이미 모양이 있어 그대로) */
export function chipOf(c) {
  if (c && typeof c === 'object') return c;
  const pr = /^PR #(\d+)\s+(https?:\/\/\S+)$/.exec(c);
  if (pr) return { kind: 'pr', label: `PR #${pr[1]}`, url: pr[2] };
  if (/^브랜치 /.test(c)) return { kind: 'branch', label: c }; // hangul-ok: legacy card bodies written before l10n
  return { kind: 'plain', label: c };
}

/** 실패한 카드의 한 줄: 까닭만으로 한 문장이라 "끝내지 못했어요"를 앞에 붙이지 않아요 */
export const cardFailLine = (card) => card.error || failText('run_error');

const linkOf = (v) => { try { const u = new URL(String(v || '')); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
/**
 * 그대로 올린 바깥 소식(GitHub·GitLab·Jira·Slack·Gmail·Calendar)을 카드로: 번역 칸의 재료로 "제목 #77" 링크와 둘째 줄을 그려요(DM-198).
 * 잠긴 글(그림 글자·긴 주소가 든 글)은 그대로 두어 옛 앱·찾기·복사가 읽어요. 모르는 키면 null(본문 그대로).
 * → { title, ref, url, sub, text }
 */
export function postedCard(l10n) {
  const m = /^hooks\.((?:hook|event)\.[a-z]+(?:\.[a-z]+)?)$/.exec(typeof l10n?.key === 'string' ? l10n.key : '');
  if (!m || !has(`hooks.posted.sub.${m[1]}`)) return null;
  const p = l10n.params || {};
  const own = p.title || p.subject || p.mrTitle || (has(`hooks.posted.title.${m[1]}`) ? t(`hooks.posted.title.${m[1]}`, p) : '');
  const n = p.number || p.iid || p.mr;
  const mark = p.mark || (p.mr || /gitlab\.(mr|reviewers)$/.test(m[1]) ? '!' : '#');
  const ref = p.key || (n ? `${mark}${n}` : /([#!]\d+)$/.exec(String(p.label || ''))?.[1] || '');
  return { title: own || ref, ref: own ? ref : '', url: linkOf(p.url), sub: t(`hooks.posted.sub.${m[1]}`, p), text: m[1] === 'event.slack' ? String(p.text || '') : '' };
}

// ---------- 멘션(설계안 7.6 끝, 6.2)

/** 방에 둔 서비스 봇 가운데 검색어에 맞는 멘션 후보. 내가 부를 수 있는 봇만 보여요(고를 수 없는 줄로 목록을 늘리지 않게, r3 D6). */
export function svcMentionCandidates(bots = [], query = '') {
  const key = String(query || '').toLowerCase();
  return bots.filter((b) => b.canAsk !== false && `${b.name} ${b.handle || ''}`.toLowerCase().includes(key)).slice(0, 20).map((b) => ({
    svcBot: true, id: b.id, name: b.name, ownerName: b.ownerName || '', paused: restingBot(b),
  }));
}
/** 후보의 작은 글: "서비스 봇 · 김OO님" (+ 멈췄으면 "멈춤") */
export function svcMentionRole(c) {
  const owner = c.ownerName ? t('bots.mentionRole.owner', { owner: c.ownerName }) : '';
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
  if (hit.some(restingBot)) return { ids: [], error: t('errors.ai_mention_unavailable') };
  return { ids: [...new Set(hit.map((b) => b.id))].slice(0, 5), error: '' };
}

// ---------- 알림 "내 확인 필요"(설계안 7.7)

// 승인 종류 이름(Mac·폰이 같은 말): PC 작업 확인 · 승인 방식 확인 · 봇 설정 확인 · git 설정 확인 · 명령 실행 승인 · 파일 수정 승인 · <도구> 승인
// Mac 실행기의 확인 필요(kind 'svcRun'·tool)와 폰의 원격 승인 항목(svcBot.pcWork·act·tool)을 모두 받아요.
const CMD_TOOLS = ['Bash', 'commandExecution', 'execute', 'shell', 'exec_command', 'local_shell'];
const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'fileChange', 'apply_patch', 'edit', 'write'];
export function askKindName(a) {
  if (a?.svcBot?.pcWork || a?.kind === 'svcRun') return t('bots.ask.pcWork');
  if (a?.svcBot?.permission || a?.kind === 'svcPermission') return t('bots.ask.permission');
  if (a?.svcBot?.settings || a?.kind === 'svcSettings') return t('bots.ask.settings');
  if (a?.svcBot?.gitConfig || a?.kind === 'svcGitConfig') return t('bots.ask.gitConfig');
  if (a?.act === 'command' || CMD_TOOLS.includes(a?.tool)) return t('bots.ask.command');
  if (a?.act === 'file' || FILE_TOOLS.includes(a?.tool)) return t('bots.ask.file');
  return t('bots.ask.tool', { tool: a?.tool || t('bots.ask.toolFallback') });
}

/** 확인 카드의 제목: 승인 카드·창과 같은 물음("이 명령을 실행할까요?"). 파일은 대상 줄의 이름으로 물어요 */
export function askTitle(a) {
  const file = !a?.parts && (a?.act === 'file' || FILE_TOOLS.includes(a?.tool)) ? String(a?.target || '').split('\n').filter(Boolean) : [];
  return approvalQuestion(file.length ? { ...a, kind: 'file', parts: { files: file.map((path) => ({ path, change: a.tool === 'Write' ? 'write' : 'edit' })) } } : a);
}

/** 실행기의 확인 필요 한 줄 → 알림 목록 줄 */
export function askRow(a, roomTitle = '') {
  const what = askKindName(a);
  return { key: `svc:${a.id}`, title: `${a.botName || svcBotWord()} · ${what}`, sub: [svcBotWord(), roomTitle, shortWhen(a.createdAt)].filter(Boolean).join(' · ') };
}

// ---------- 실행 종류 이름(봇 홈의 실행 줄)

export const RUN_KIND = tTable('bots.runKind', ['mention', 'webhook', 'schedule', 'chat', 'manual', 'ext', 'lookaround', 'upkeep']);

// ---------- 대화 안 설정 카드(설계안 7.3.5)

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

export { setupCardsOf } from '../../core/serviceBotSetup.mjs'; // 폰이 부탁한 적용도 Mac 이 같은 거름으로 봐요(remoteSvc)

/**
 * 제안(core/serviceBotSetup.mjs cleanSetup 결과) → 카드에 보일 것. 연결 제안(connect)은 ServiceBotSetup.jsx 의 ConnectGroup 이 그려요.
 * → { kind: 꼬리표, title, rows: [[이름, 값]], action: 단추, doneText, tab, tabLabel }
 * 결과·채널 줄의 값은 { id, title } 또는 null(봇 화면에만)
 */
export function setupCard(s, { roomTitle = (id) => `#${id}`, botName = '', settings = null, channelName = (c) => c } = {}) {
  const room = (id) => (id ? { id, title: roomTitle(id) } : null);
  switch (s?.type) {
    case 'schedule':
      return {
        kind: t('bots.setup.kind.schedule'), title: s.title || t('bots.setup.scheduleRun', { when: scheduleText(s.schedule) }), action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
        rows: [[t('bots.setup.row.when'), scheduleText(s.schedule)], [t('bots.setup.row.result'), room(s.room)], [t('bots.st.permMode'), permissionLabel(settings?.permission)]],
      };
    case 'webhook':
      return {
        kind: t('bots.setup.kind.webhook'), title: s.title || t('bots.setup.webhook.title', { preset: PRESET_LABEL[s.preset] || PRESET_LABEL.generic }), action: t('bots.setup.action.create'), doneText: t('bots.setup.done.webhook'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
        rows: [[t('bots.setup.row.source'), PRESET_LABEL[s.preset] || PRESET_LABEL.generic], [t('bots.setup.row.action'), s.action === 'raw' ? t('bots.setup.row.rawNoAgent') : t('bots.setup.row.handToAgent')], [t('bots.setup.row.result'), room(s.room)]],
      };
    case 'mention':
      return { kind: t('bots.setup.kind.rule'), title: t('bots.setup.mention.title', { name: botName || t('bots.botWord') }), action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'), rows: [[t('bots.setup.row.howToCall'), t('bots.setup.mention.how', { name: botName || t('bots.botWord') })]] };
    case 'place':
      return { kind: t('bots.setup.kind.place'), title: t('bots.setup.place.title', { room: roomTitle(s.room), name: botName || t('bots.botWord') }), action: t('bots.setup.action.place'), doneText: t('bots.setup.done.place'), tab: 'connections', tabLabel: t('bots.setup.tab.connections'), rows: [[t('bots.setup.row.channel'), room(s.room)], ['', t('bots.setup.row.replaceNote')]] };
    case 'who':
      return { kind: t('bots.setup.kind.who'), title: t('bots.setup.who.title', { who: whoLabel(s.whoCanAsk), n: s.whoCanAsk === 'list' ? s.people.length : null }), action: s.whoCanAsk === 'me' ? t('bots.setup.action.keepMe') : t('bots.setup.action.widen'), doneText: t('bots.setup.done.changed'), tab: 'settings', tabLabel: t('bots.setup.tab.settings'), rows: [] };
    case 'settings': {
      return {
        kind: t('bots.setup.kind.settings'), title: t('bots.setup.settings.title'), action: t('bots.setup.action.change'), doneText: t('bots.setup.done.changed'), tab: 'settings', tabLabel: t('bots.setup.tab.settings'),
        rows: [
          ...('platform' in s ? [[t('bots.setup.row.platform'), settings?.platform === s.platform ? aiLabelOf(s.platform) || s.platform : `${aiLabelOf(settings?.platform) || settings?.platform || t('bots.setup.settings.none')} → ${aiLabelOf(s.platform) || s.platform}`]] : []),
          // 고르지 않은 모델('')은 "기본 모델"이 아니라 그 플랫폼 목록의 맨 위 모델로 실행해요(2026-12-18). 고르지 않은 추론 강도는 그 모델에 맞춰 정해져 줄을 빼요.
          ...('model' in s ? [[t('bots.setup.row.model'), s.model || t('bots.setup.settings.topModel')]] : []),
          ...('effort' in s && s.effort ? [[t('bots.setup.row.effort'), EFFORT_LABEL[s.effort] || s.effort]] : []),
          ...('purpose' in s ? [[t('bots.setup.row.purpose'), s.purpose]] : []),
        ],
      };
    }
    case 'permission':
      return { kind: t('bots.setup.kind.permission'), title: (settings?.permission || 'ask') === s.permission ? permissionLabel(s.permission) : `${permissionLabel(settings?.permission)} → ${permissionLabel(s.permission)}`, action: t('bots.setup.action.change'), doneText: t('bots.setup.done.changed'), tab: 'settings', tabLabel: t('bots.setup.tab.settings'), rows: [['', foreignNote()]] };
    case 'rule':
      if (s.provider === 'gmail') {
        const sentence = gmailRuleSentence(s.gmail, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.gmail.source', { labels: (s.gmail.labels || ['INBOX']).map((l) => (l === 'INBOX' ? t('bots.trigger.inbox') : l)).join(', ') })], [t('bots.setup.row.what'), `${t('bots.setup.gmail.newMail')}${s.gmail.query ? ` · ${s.gmail.query}` : ''}`],
            [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t('bots.setup.gmail.replyOn') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t('bots.setup.gmail.filter')]],
        };
      }
      if (s.provider === 'calendar') {
        const c = s.calendar;
        const only = [c.attendeesOnly ? t('bots.setup.cal.attendees') : '', c.acceptedOnly ? t('bots.setup.cal.accepted') : '', c.onlineOnly ? t('bots.setup.cal.online') : ''].filter(Boolean);
        const sentence = calendarRuleSentence(c, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.cal.source')], [t('bots.setup.row.what'), [c.soon ? t('bots.setup.cal.soon', { minutes: c.minutes }) : '', c.invites ? t('bots.setup.cal.invites') : ''].filter(Boolean).join(' · ')],
            ...(only.length ? [[t('bots.setup.row.filters'), only.join(' · ')]] : []),
            [t('bots.setup.row.result'), room(s.room)]],
        };
      }
      if (s.provider === 'slack') {
        const sentence = slackRuleSentence({ channels: s.repos, words: s.words || [], skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource, channelName });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.slack.source', { channels: s.repos.map((c) => `#${channelName(c)}`).join(', ') })], [t('bots.setup.row.what'), s.words?.length ? t('bots.setup.slack.words', { words: s.words.join('’·‘') }) : t('bots.setup.slack.newMessage')],
            [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t('bots.setup.slack.replyOn') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t('bots.setup.slack.filter')]],
        };
      }
      if (s.provider === 'gitlab' || s.provider === 'jira') {
        const jira = s.provider === 'jira';
        const sentence = jira ? jiraRuleSentence({ groups: s.groups, projects: s.repos, statuses: s.statuses || [], skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource })
          : glRuleSentence({ groups: s.groups, repos: s.repos, branches: s.branches, skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource });
        return {
          kind: t('bots.setup.kind.rule'), title: s.title || sentence, action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
          rows: [[t('bots.setup.row.source'), t('bots.setup.glJira.source', { provider: jira ? 'Jira' : 'GitLab', scope: s.repos.length ? s.repos.join(', ') : t('bots.setup.glJira.allProjects') })], [t('bots.setup.row.what'), s.groups.map(jira ? jiraGroupLabel : glGroupLabel).join(' · ')],
            ...(s.branches?.length ? [[t('bots.setup.row.branch'), s.branches.join(', ')]] : []), ...(s.statuses?.length ? [[t('bots.setup.row.status'), s.statuses.join(', ')]] : []),
            [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t(jira ? 'bots.setup.glJira.replyJira' : 'bots.setup.glJira.replyGitlab') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t(jira ? 'bots.setup.glJira.filterJira' : 'bots.setup.glJira.filterGitlab')]],
        };
      }
      return {
        kind: t('bots.setup.kind.rule'), title: s.title || ghRuleSentence({ groups: s.groups, repos: s.repos, branches: s.branches, skipOwn: true }, { room: s.room ? roomTitle(s.room) : '', action: s.action, replySource: s.replySource }),
        action: t('bots.setup.action.turnOn'), doneText: t('bots.setup.done.on'), tab: 'triggers', tabLabel: t('bots.setup.tab.triggers'),
        rows: [[t('bots.setup.row.source'), t('bots.setup.gh.source', { scope: s.repos.length ? s.repos.join(', ') : t('bots.setup.gh.allRepos') })], [t('bots.setup.row.what'), s.groups.map(ghGroupLabel).join(' · ')], ...(s.branches.length ? [[t('bots.setup.row.branch'), s.branches.join(', ')]] : []),
          [t('bots.setup.row.result'), room(s.room)], [t('bots.setup.row.alsoReply'), s.replySource ? t('bots.setup.gh.reply') : t('bots.setup.row.no')], [t('bots.setup.row.filters'), t('bots.setup.gh.filter')]],
      };
    default:
      return { kind: '', title: '', action: '', doneText: '', tab: '', tabLabel: '', rows: [] };
  }
}

/** 모은 카드·끝난 줄의 한 줄 글 → { title, sub, warn }(Mac 봇 대화와 폰 봇 화면이 같이 써요) */
export function setupLine(s, { card, t, roomTitle, bot }) {
  const where = s.room ? t('bots.homeTab.toRoom', { room: roomTitle(s.room) }) : t('bots.homeTab.hereOnly');
  if (s.type === 'schedule') return { title: firstLine(s.instructions, 70) || s.title || card.title, sub: `${scheduleText(s.schedule)} · ${where}` };
  if (s.type === 'webhook' || s.type === 'rule') return { title: card.title, sub: where };
  if (s.type === 'place') return { title: t('bots.setup.line.place', { room: roomTitle(s.room) }), sub: '' };
  if (s.type === 'who') return { title: card.title, sub: '' };
  if (s.type === 'permission') {
    const widens = widensPermission(bot.settings?.permission, s.permission);
    return { title: `${t('bots.st.permMode')} · ${card.title}`, sub: widens ? t(`bots.setup.line.${s.permission}`) : '', warn: widens };
  }
  if (s.type === 'settings') return { title: t('bots.setup.line.settings'), sub: card.rows.map(([k, v]) => `${k} ${v}`).join(' · ') };
  return { title: card.title, sub: '' };
}

// ---------- 템플릿(설계안 7.4, 1차 8개). 트리거는 멈춘 채(origin 'template') 만들고, 저장소·채널은 첫 대화에서 봇이 물어요.

// 이름·목적·꼬리표는 화면에 보일 때 번역해요(getter). 지시문(instructions)은 만든 봇의 트리거에 저장돼 에이전트에게 가는 글이라 한국어 그대로예요(4단계).
const template = (id, handle, icon, triggers) => ({ id, get name() { return t(`bots.template.${id}.name`); }, handle, icon, get purpose() { return t(`bots.template.${id}.purpose`); }, get chip() { return t(`bots.template.${id}.chip`); }, get when() { return t(`bots.template.${id}.when`); }, triggers });
export const TEMPLATES = [
  // 누구나 쓰는 것 먼저, 그다음 GitHub 를 쓰는 것
  template('weekly', 'weekly-report', 'Clock',
    [{ kind: 'schedule', schedule: { every: 'week', day: 1, time: '09:00' }, instructions: '지난주에 바뀐 것과 이번 주 할 일을 짧게 정리해 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('raw', 'notify', 'Hook',
    [{ kind: 'webhook', preset: 'generic', action: 'raw' }]),
  template('deploy', 'deploy-watch', 'Eye',
    [{ kind: 'webhook', preset: 'generic', instructions: '배포 알림을 읽고 실패했거나 이상한 점이 있으면 원인 후보와 함께 알려 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('ci', 'ci-guard', 'Wave',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['workflow_run.failed'] }, instructions: '실패한 작업의 로그를 읽고 원인 후보와 고칠 곳을 짧게 올려 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('review', 'pr-review', 'Eye',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.opened', 'pull_request.ready_for_review'] }, instructions: '바뀐 곳을 읽고 위험한 곳, 시험이 빠진 곳, 이름이 헷갈리는 곳을 짧게 짚어 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('issues', 'issue-triage', 'Doc',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['issues.opened'] }, instructions: '새 이슈를 읽고 라벨 후보와 겹치는 이슈를 알려 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('release', 'release-notes', 'Doc',
    [{ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.merged'] }, instructions: '병합된 PR의 바뀐 것을 사용자에게 보일 말로 정리해 릴리스 노트 초안에 더해 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
  template('deps', 'deps-update', 'Refresh',
    [{ kind: 'schedule', schedule: { every: 'week', day: 3, time: '10:00' }, instructions: '의존성 새 판을 살피고, 깨지는 변경이 없는 것만 올려 시험을 돌린 뒤 PR로 만들어 줘.' }]), // hangul-ok: phase 4 (에이전트 지시문)
];

/** 이름에서 핸들 제안(영문 소문자·숫자·-, 3~30자). 한글뿐이면 '' */
export function handleFrom(name) {
  const h = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
  return h.length >= 3 ? h : '';
}
export const HANDLE_MAX = 30;
export const NAME_MAX = 30; // 서버 SVC_NAME_MAX 와 같음
const HANDLE_RESERVED = new Set(['all', 'here', 'ohabout', 'channel', 'everyone']); // 서버 server/src/svcBots.js 와 같음
/** 이름에서 만들지 못하면(한글 이름) 쓰지 않은 번호로: bot-1, bot-2 … 겹치면 뒤에 -2, -3 … */
export function freeHandle(name, taken = []) {
  const base = handleFrom(name);
  const has = new Set([...taken, ...HANDLE_RESERVED]);
  if (base && !has.has(base)) return base;
  for (let n = base ? 2 : 1; ; n++) {
    const h = `${(base || 'bot').slice(0, HANDLE_MAX - String(n).length - 1).replace(/-+$/, '')}-${n}`;
    if (!has.has(h)) return h;
  }
}
/** 내 봇 가운데 같은 이름이 있으면 뒤에 번호를 붙여요: "CI 지킴이" → "CI 지킴이 2" */
export function freeName(name, taken = []) {
  const key = (v) => String(v || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const has = new Set(taken.map(key));
  if (!has.has(key(name))) return name;
  for (let n = 2; ; n++) if (!has.has(key(`${name} ${n}`))) return `${name} ${n}`;
}
export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
export const handleProblem = (h) => (!h ? t('bots.handle.enter') : !HANDLE_RE.test(h) || h.includes('--') ? t('bots.handle.format') : HANDLE_RESERVED.has(h) ? t('bots.handle.reserved') : '');

/** 경로를 짧게: /Users/me/Library/…/svcbots/ci-guard → ~/…/svcbots/ci-guard */
export function shortPath(p) {
  const s = String(p || '');
  if (!s) return '';
  const home = s.replace(/^\/Users\/[^/]+/, '~');
  const parts = home.split('/');
  return parts.length > 4 ? `${parts[0]}/…/${parts.slice(-2).join('/')}` : home;
}

// ---------- 외부 연결 화면(설계안 7.3.2 연결 탭·7.9 설정 › 연결, PR 8). 공급자 카드는 서버가 꽂힌 공급자·봇 연결로 그려요.

/** 공급자 아이콘(icons.jsx 이름) */
export const PROVIDER_ICON = { github: 'Branch', gitlab: 'Branch', jira: 'Ticket', slack: 'Hash', email: 'Mail', google: 'Mail', gmail: 'Mail', calendar: 'Calendar' };
export const providerIcon = (id) => PROVIDER_ICON[id] || 'Plug';

/** 외부 요청에 답한 뒤: 답한 줄은 사라지니 알리지 않고, [항상 허용]만 [되돌리기]를 단 알림을 줘요(방금 더한 항목만 허용 목록에서 뺌). 순수 함수 */
export function extActNotice({ ask, action, result, undo }) {
  if (action !== 'always' || !result?.allowed || typeof undo !== 'function') return null;
  return { text: t('bots.extAct.always'), action: { label: t('bots.undo'), run: () => undo(ask.botId, result.allowed) } };
}
