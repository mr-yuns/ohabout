// 에이전트 사용 한도 보기(폰): 값 걸러 받기·경고 구간·초기화 시각 글·그림(숨김 규칙, 한도를 모르는 플랫폼의 "볼 수 없어요" 포함).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '@core/i18n/index.mjs';
import { lastUsageKey } from '../../app/core/accountUsage.mjs';
import { barPercent, cleanLimits, limitLabel, limitLevel, platformOf, resetText, summaryLine, warnLine } from '../src/ui/aiLimits.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const NOW = new Date(2026, 11, 7, 10, 0, 0).getTime(); // 2026-12-07 오전 10:00(이 기기 시간대)
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m, 0).toISOString();
const data = () => cleanLimits({ warnAt: 80, platforms: [
  { id: 'claude', name: 'Claude Code', limits: [{ label: '5시간', used: 42, resetsAt: at(7, 15, 20) }, { label: '주간', used: 18, resetsAt: at(9, 9) }] },
  { id: 'codex', name: 'Codex', limits: [{ label: '5시간', used: 85, resetsAt: null }] },
] });

test('Mac 이 보낸 값 걸러 받기: 모르는 모양은 버리고 경고 기준이 없으면 80', () => {
  assert.deepEqual(cleanLimits(null), { platforms: [], warnAt: 80 });
  assert.deepEqual(cleanLimits({ platforms: [{ id: '', limits: [{ label: 'a', used: 1 }] }, { limits: [] }, null] }).platforms, []);
  assert.deepEqual(cleanLimits({ platforms: [{ id: 'kiro', name: 'Kiro', limits: [] }, { id: 'cursor', limits: [{ used: 3 }], checking: true }, { id: 'agy', limits: [], source: true, checking: true }] }).platforms,
    [{ id: 'kiro', name: 'Kiro', limits: [], source: false, checking: false }, { id: 'cursor', name: 'cursor', limits: [], source: false, checking: false }, { id: 'agy', name: 'agy', limits: [], source: true, checking: true }],
    '한도를 모르는 플랫폼도 이름은 남김, 읽을 곳이 없으면 checking 은 무시');
  const out = cleanLimits({ warnAt: 70, platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5시간', used: 42.4, resetsAt: '아무 글' }, { label: '주간', used: '9' }, { used: 3 }] }] });
  assert.deepEqual(out, { warnAt: 70, platforms: [{ id: 'claude', name: 'Claude Code', limits: [{ label: '5시간', used: 42, resetsAt: null }], source: true, checking: false }] });
  assert.equal(cleanLimits({ warnAt: 500, platforms: [] }).warnAt, 80);
});

test('경고 구간: 기준 이상이면 warn, 100% 면 full, 막대는 0~100 안', () => {
  assert.deepEqual([79, 80, 99, 100, 140].map((n) => limitLevel(n, 80)), ['ok', 'warn', 'warn', 'full', 'full']);
  assert.equal(limitLevel(60, 50), 'warn', 'Mac 설정의 경고 기준을 따름');
  assert.deepEqual([-3, 42, 140].map(barPercent), [0, 42, 100]);
});

test('초기화 시각 글: 오늘·내일·그 뒤 날짜, 모르거나 지났으면 빈 글', () => {
  assert.equal(resetText(at(7, 15, 20), NOW), '오늘 오후 3:20에 다시 채워져요');
  assert.equal(resetText(at(8, 9), NOW), '내일 오전 9:00에 다시 채워져요');
  assert.equal(resetText(at(9, 0, 5), NOW), '12월 9일 오전 12:05에 다시 채워져요');
  assert.equal(resetText(at(7, 9), NOW), '', '이미 지난 시각은 말하지 않음');
  assert.equal(resetText(null, NOW), '');
  assert.equal(resetText('아무 글', NOW), '');
});

test('요약 줄과 안내 글: 한 줄 요약, 가장 많이 쓴 한도만 안내, 쉬운 말', () => {
  const d = data();
  assert.equal(summaryLine(d.platforms[0]), 'Claude Code · 5시간 42% · 주간 18%');
  assert.equal(warnLine(d.platforms[0], 80), '');
  assert.equal(warnLine(d.platforms[1], 80), '5시간 한도를 85% 사용했어요.');
  assert.equal(warnLine({ limits: [{ label: '주간', used: 100 }, { label: '5시간', used: 90 }] }, 80), '주간 한도를 다 사용했어요.');
  assert.equal(platformOf(d, 'codex').name, 'Codex');
  assert.equal(platformOf(d, 'kiro'), null, 'Mac 이 보내지 않은 에이전트');
  assert.equal(summaryLine({ name: 'Kiro', limits: [] }), 'Kiro · 한도를 볼 수 없어요');
  assert.equal(summaryLine({ name: 'Antigravity', limits: [], source: true, checking: true }), 'Antigravity · 확인 중');
  assert.equal(summaryLine({ name: 'Claude Code', limits: [], source: true }), 'Claude Code · 한도를 읽지 못했어요', 'Claude·Codex 를 못 읽으면 플랫폼 탓을 하지 않음');
  assert.equal(platformOf(null, 'claude'), null);
});

test('그림: 값이 있으면 막대·주의 색이 붙고, 없으면(Mac 꺼짐·옛 Mac·한도 없는 에이전트) 아무것도 그리지 않음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { LimitGroups, LimitNote, LimitSheet } = await server.ssrLoadModule('/src/ui/AiLimits.jsx');
    const h = (el) => renderToStaticMarkup(el);
    // 머리의 고리를 누르면 여는 시트 안의 플랫폼별 묶음
    const groups = h(React.createElement(LimitGroups, { data: data() }));
    assert.match(groups, /<span class="limit-row-head"><span>5시간 한도<\/span><b>85%<\/b><\/span><span class="limit-bar warn"/, 'Codex 85% 는 주의 색');
    assert.equal(h(React.createElement(LimitGroups, { data: null })), '', '값이 없으면 그리지 않음');
    const note = h(React.createElement(LimitNote, { data: data(), ai: 'codex' }));
    assert.match(note, /limit-note warn/);
    assert.match(note, /5시간 한도를 85% 사용했어요\./);
    assert.match(h(React.createElement(LimitNote, { data: data(), ai: 'claude' })), /limit-note ok[^>]*>[\s\S]*5시간 42% · 주간 18%/);
    assert.equal(h(React.createElement(LimitNote, { data: data(), ai: 'kiro' })), '', 'Mac 이 보내지 않은 에이전트는 숨김');
    // 연결했지만 한도를 읽을 곳이 없는 플랫폼: 에이전트 탭 줄에 "한도를 볼 수 없어요"(숨기지 않음, 오류 아님), 작업 화면의 한 줄은 그리지 않음
    const more = cleanLimits({ warnAt: 80, platforms: [...data().platforms, { id: 'antigravity', name: 'Antigravity', source: true, limits: [{ label: '주간', used: 13 }] }, { id: 'kiro', name: 'Kiro', limits: [] }, { id: 'grok', name: 'Grok', source: true, checking: true, limits: [] }] });
    assert.equal(h(React.createElement(LimitNote, { data: more, ai: 'kiro' })), '', '작업 화면에는 그리지 않음');
    assert.equal(h(React.createElement(LimitNote, { data: null, ai: 'claude' })), '');
    // 시트는 닫혀 있으면 그리지 않음
    assert.doesNotMatch(h(React.createElement(LimitSheet, { open: false, onClose() {}, data: data() })), /한도/);
    // 열린 시트(Claude·Codex 앱의 사용량 화면 모양, 2026-12-15 소유자 피드백): 플랫폼 머리(아이콘 · 이름) 아래 "5시간 한도 ··· 42%" + 막대,
    // 퍼센트는 줄 오른쪽 끝에 숫자만("42% 사용" 아님)
    const sheet = h(React.createElement(LimitSheet, { open: true, onClose() {}, data: more, onRefresh: async () => {} }));
    assert.match(sheet, /class="limit-group-head"><span class="agent-icon">[\s\S]*?<span>Claude Code<\/span>/);
    assert.match(sheet, /<span class="limit-row-head"><span>5시간 한도<\/span><b>42%<\/b><\/span><span class="limit-bar ok"/);
    assert.match(sheet, /<span class="limit-row-head"><span>5시간 한도<\/span><b>85%<\/b><\/span><span class="limit-bar warn"/);
    assert.doesNotMatch(sheet, /% 사용</);
    assert.doesNotMatch(sheet, /refresh-btn/, '당겨서 새로 고치니 ↻ 단추는 없음(2026-12-30 소유자)');
    // 고리에서 열면 그 플랫폼만 작게 먼저, 나머지는 올려야 보이는 묶음에(2026-12-30 소유자)
    const small = h(React.createElement(LimitSheet, { open: true, onClose() {}, data: more, lead: 'codex' }));
    assert.match(small, /<button type="button" class="sheet-grip" aria-label="모두 보기" aria-expanded="false">/);
    const [first, rest] = small.split('data-peek-rest');
    assert.deepEqual([/<span>Codex<\/span>/.test(first), /<span>Claude Code<\/span>/.test(first), /<span>Claude Code<\/span>/.test(rest), /<span>Codex<\/span>/.test(rest)], [true, false, true, false]);
    for (const props of [{ data: more }, { data: { ...more, platforms: more.platforms.slice(0, 1) }, lead: 'claude' }, { data: more, lead: 'none' }]) assert.doesNotMatch(h(React.createElement(LimitSheet, { open: true, onClose() {}, ...props })), /data-peek-rest|<button[^>]*sheet-grip/, '하나뿐이거나 먼저 보일 것이 없으면 예전대로');
    assert.match(sheet, /<p class="limit-none">이 플랫폼은 남은 한도를 볼 수 없어요\.<\/p>/);
  } finally { await server.close(); }
});

test('연결: 폰은 limits 요청을 보내고, 에이전트 탭·새 작업·작업 화면에 붙어 있음', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('src/bridge/remote.js'), /limits\(force = false\) \{\s*return this\.request\('limits', force \? \{ force: true \} : \{\}\);/);
  // 에이전트 탭을 아래로 당기면 작업 목록과 함께 사용 한도도 모두 다시 읽어요(폰은 단추 없음)
  assert.match(src('src/ui/HomeAi.jsx'), /Promise\.all\(\[svc \? svcList\.load\(true\) : load\(\{ pull: true \}\), refreshLimits\(\), approvals\.refresh\?\.\(\)\]\)/);
  // 사용 한도는 머리의 고리에서만: Mac 시트와 작업의 ⋯ 시트에 또 보이지 않아요(소유자 결정 2026-12-24)
  assert.match(src('src/ui/HomeAi.jsx'), /<MacLine remote=\{remote\} macs=\{macs\} mac=\{mac\} off=\{off\} lost=\{lost\} onGuide=\{onMacGuide\} \/>/);
  assert.doesNotMatch(src('src/ui/HomeAi.jsx'), /LimitStrip/);
  assert.doesNotMatch(src('src/ui/AiParts.jsx'), /LimitGroups|summaryLine|ai\.chat\.limits/);
  // 사용 한도 시트 안에서도 아래로 당기면 다시 읽어요(시트 안 손가락은 뒤 목록을 새로 고치지 않음)
  assert.match(src('src/ui/AiLimits.jsx'), /<Sheet open=\{open\} onClose=\{onClose\} title=\{t\('ai\.chat\.limits'\)\} onPull=\{onRefresh\} peek=\{peek\}>/);
  assert.match(src('src/ui/parts.jsx'), /const behind = fromPortal\(e\);/);
  assert.match(src('src/ui/AiParts.jsx'), /useLimitsRefresh\(room, picked\.mac\?\.sid \|\| '', active && !!picked\.mac && !picked\.off\)/, '작업의 Mac 이 아니라 고른 Mac 의 한도');
  assert.match(src('src/ui/AiLimits.jsx'), /remote\.limits\(true\)/);
  assert.match(src('src/ui/HomeAi.jsx'), /<LimitNote warnOnly ringed key=\{connection\} data=\{limits\} ai=\{connection\}/);
  assert.match(src('src/ui/AiParts.jsx'), /<LimitNote warnOnly data=\{limits\} ai=\{ai\} ringed /);
});

test('이름표는 폰의 언어로: Mac 이 보낸 구간 코드로 만들고, 모르는 구간도 "한도" 낱말이 겹치지 않음', () => {
  const p = cleanLimits({ platforms: [{ id: 'agy', name: 'Antigravity', source: true, limits: [
    { label: '5시간', win: { key: 'fiveHour' }, used: 42 }, { label: 'Claude 기타', win: { key: 'other', head: 'Claude' }, used: 75 },
  ] }] }).platforms[0];
  try {
    setLocale('en');
    assert.equal(summaryLine(p), 'Antigravity · 5-hour 42% · Claude Other 75%');
    assert.equal(warnLine({ limits: [p.limits[1]] }, 70), "You've used 75% of the Claude Other limit.");
    assert.equal(limitLabel(p.limits[1]), 'Claude Other limit, 75% used');
    assert.doesNotMatch(summaryLine(p), /[가-힣]/, 'Mac 이 한국어여도 영어 폰에는 한글이 없음');
    setLocale('ko');
    assert.equal(summaryLine(p), 'Antigravity · 5시간 42% · Claude 기타 75%');
  } finally { setLocale('ko'); }
});

test('폰도 지난 한도는 버림: 다시 채워질 시각이 지난 줄과 30분 넘게 새로 못 받은 값', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { liveLimits, STALE_MS } = await server.ssrLoadModule('/src/ui/AiLimits.jsx');
    const d = cleanLimits({ platforms: [{ id: 'c', name: 'C', source: true, limits: [{ label: '5시간', used: 100, resetsAt: at(7, 10, 10) }, { label: '주간', used: 10, resetsAt: at(9, 9) }] }] });
    assert.deepEqual(liveLimits(d, NOW, NOW + 20 * 60e3).platforms[0].limits.map((l) => l.label), ['주간'], '지난 줄은 뺌');
    assert.equal(liveLimits(d, NOW, NOW + STALE_MS + 1), null, '오래된 값은 숨김');
    assert.equal(liveLimits(null, NOW), null);
  } finally { await server.close(); }
});

test('새로 받기: 폰은 1분(확인 중이면 15초)마다, Mac 화면도 같은 규칙으로 보이는 동안만', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('src/ui/AiLimits.jsx'), /const every = checking \? CHECKING_MS : FRESH_MS;[\s\S]*document\.hidden\) load\(every\)/);
  const mac = readFileSync(new URL('../../app/src/components/AgentLimits.jsx', import.meta.url), 'utf8');
  assert.match(mac, /CHECKING_MS : REFRESH_MS/);
  assert.match(mac, /visibilitychange/);
});

test('머리 줄의 고리: 기본 플랫폼에서 가장 많이 쓴 한도, 누르면 연결한 플랫폼 모두. 값이 없으면 자리도 없음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { LimitNote, UsageRing } = await server.ssrLoadModule('/src/ui/AiLimits.jsx');
    const ring = (d) => renderToStaticMarkup(React.createElement(UsageRing, { data: d }));
    const on = (platform, used = 42) => { const d = data(); d.platforms[0].limits[0].used = used; return cleanLimits({ ...d, platform }); };
    assert.equal(on('claude').platform, 'claude', 'Mac 이 보낸 기본 플랫폼');
    assert.match(ring(on('claude')), /usage-ring ok"[^>]*aria-label="사용 한도 42% · Claude Code 5시간 한도"[\s\S]*>42<\/span>/);
    assert.match(ring(on('codex')), /usage-ring warn"[\s\S]*>85<\/span>/);
    assert.match(ring(on('claude', 130)), /usage-ring full"[^>]*aria-label="사용 한도 다 씀[^"]*"[\s\S]*>100<\/span>/);
    for (const old of ['', 'none', 'gone']) assert.match(ring(on(old)), />85<\/span>/, '기본 플랫폼이 없거나 옛 Mac 이면 가장 많이 쓴 것');
    const kiro = cleanLimits({ ...data(), platform: 'kiro', platforms: [...data().platforms, { id: 'kiro', name: 'Kiro', limits: [] }] });
    assert.match(ring(kiro), /usage-ring none"[\s\S]*>–<\/span>/, '기본 플랫폼의 한도를 볼 수 없으면 –');
    assert.equal(ring(null), '');
    assert.equal(ring(cleanLimits({ platforms: [{ id: 'kiro', limits: [] }] })), '');
    // 고리가 이미 말하는 경고는 작업 화면에서 줄로 거듭 말하지 않고, 다 썼을 때만
    const note = (used, ringed) => renderToStaticMarkup(React.createElement(LimitNote, { data: on('claude', used), ai: 'claude', warnOnly: true, ringed }));
    assert.deepEqual([note(86, true), note(86, false) !== '', note(100, true) !== ''], ['', true, true]);
  } finally { await server.close(); }
});

test('목록 머리와 작업 화면의 같은 자리(오른쪽 단추 묶음의 맨 앞)에 고리', () => {
  const src = (p) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8');
  // 채널·DM·에이전트·서비스 봇의 머리는 한 벌(ListRoot.jsx): ☰ · (채널·DM 은 접속자 수) · 고리 (그린 모양은 list-root.test.mjs, 알림은 왼쪽 목록 side-menu.test.mjs)
  assert.match(src('ListRoot.jsx'), /side-keys">\s*\{people \? <OnlineKey \/> : null\}\s*<TabUsage room=\{c\.room\} active=\{active\} \/>\s*<\/div>/);
  assert.match(src('HomeAi.jsx'), /<Sheet full [^\n]*titleEnd=\{<UsageRing room=\{room\} data=\{limits\}/, '새 작업 시트는 제목 오른쪽 끝');
  assert.match(src('AiParts.jsx'), /right=\{<>\s*<UsageRing room=\{room\} data=\{limits\} ai=\{ai\}[^\n]*\n[^\n]*icon="More"/);
  assert.match(src('RoomScreen.jsx'), /\{joined \? <TabUsage room=\{room\} active=\{active\} \/> : null\}\s*\{menuRow \? <IconButton icon="More"/, '채널·DM 대화');
  assert.match(src('Ask.jsx'), /<Header title=\{t\('ai\.ask\.title'\)\}[^\n]*right=\{<TabUsage room=\{c\.room\} active=\{active\} \/>\}/, '묻기는 넣을 단추가 없어 고리만');
  assert.match(readFileSync(new URL('../../app/electron/main.mjs', import.meta.url), 'utf8'), /platform: defaultAiOf\(p\) \}; \};[\s\S]*\.\.\.usageFacts\(\) \};/);
});

test('Mac 이 꺼져 있어도 마지막으로 받은 값: 계정마다 하나, 그사이 다시 채워진 한도는 0%, 일주일이 지나면 보이지 않음', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom' });
  try {
    const { UsageRing, lastLimits } = await server.ssrLoadModule('/src/ui/AiLimits.jsx');
    const now = Date.now();
    const at = (h) => new Date(now + h * 36e5).toISOString();
    const saved = (ago) => JSON.stringify({ macs: [{ by: 'mac', at: now - ago * 36e5, data: { platform: 'claude', warnAt: 80, platforms: [{ id: 'claude', name: 'Claude Code', source: true, checking: true, limits: [{ label: '5시간', used: 91, resetsAt: at(-1) }, { label: '주간', used: 40, resetsAt: at(30) }] }] } }] });
    const room = (text, id = 1) => ({ serverUrl: 'https://a.example.com', user: { id }, prefs: { get: (k) => (k === lastUsageKey('https://a.example.com', 1) ? text : null), set() {} } });
    const last = lastLimits(room(saved(5)), now);
    assert.deepEqual(last.data.platforms[0].limits.map((l) => l.used), [0, 40], '다시 채워진 한도는 0%');
    assert.equal(last.data.platforms[0].checking, false, '지난 값에 "확인 중"을 남기지 않음');
    assert.equal(lastLimits(room(saved(24 * 8)), now), null, '일주일이 지난 값');
    assert.equal(lastLimits(room(saved(5), 2), now), null, '다른 계정');
    for (const bad of [null, '', '{', '[]', '{"macs":[{"at":"어제"}]}', '{"macs":5}', JSON.stringify({ macs: [{ at: now, data: null }] }), JSON.stringify({ at: now, data: {} })]) assert.equal(lastLimits(room(bad), now), null, String(bad));
    const ring = (props) => renderToStaticMarkup(React.createElement(UsageRing, props));
    assert.match(ring({ room: room(saved(5)), data: null }), /class="[^"]*usage-ring[\s\S]*>40</);
    assert.match(ring({ room: room(saved(5)), data: cleanLimits({ ...JSON.parse(saved(0)).macs[0].data, platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '주간', used: 55, resetsAt: at(30) }] }] }) }), />55</, '지금 받은 값이 먼저');
    assert.equal(ring({ room: room(null), data: null }), '', '한 번도 받지 못했으면 자리 없음');
  } finally { await server.close(); }
  assert.match(readFileSync(new URL('../src/bridge/session.js', import.meta.url), 'utf8'), /#forgetPrefs\([\s\S]{0,260}lastUsageKey\(serverUrl, userId\)/, '로그아웃하면 지움');
});
