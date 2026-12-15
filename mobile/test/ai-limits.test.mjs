// 에이전트 사용 한도 보기(폰): 값 걸러 받기·경고 구간·초기화 시각 글·그림(숨김 규칙, 한도를 모르는 플랫폼의 "볼 수 없어요" 포함).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '@core/i18n/index.mjs';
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
  assert.equal(resetText(at(7, 15, 20), NOW), '오후 3:20에 다시 채워져요');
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
    const { LimitStrip, LimitNote, LimitSheet } = await server.ssrLoadModule('/src/ui/AiLimits.jsx');
    const h = (el) => renderToStaticMarkup(el);
    // 에이전트 탭은 한 줄(U-120): 가장 많이 쓴 한도 하나 + ›. 플랫폼별 값은 시트에서
    const strip = h(React.createElement(LimitStrip, { data: data() }));
    assert.match(strip, /class="limit-strip warn"[^>]*aria-label="사용 한도 · 가장 높은 Codex 85%\. 자세히 보기"/, 'Codex 85% 는 주의 색');
    assert.match(strip, /<span class="limit-one">사용 한도 · 가장 높은 Codex 85%<\/span>/);
    assert.doesNotMatch(strip, /Claude Code|limit-line|limit-item/, '한 줄만');
    assert.equal(h(React.createElement(LimitStrip, { data: null })), '', '값이 없으면 줄을 숨김');
    const note = h(React.createElement(LimitNote, { data: data(), ai: 'codex' }));
    assert.match(note, /limit-note warn/);
    assert.match(note, /5시간 한도를 85% 사용했어요\./);
    assert.match(h(React.createElement(LimitNote, { data: data(), ai: 'claude' })), /limit-note ok[^>]*>[\s\S]*5시간 42% · 주간 18%/);
    assert.equal(h(React.createElement(LimitNote, { data: data(), ai: 'kiro' })), '', 'Mac 이 보내지 않은 에이전트는 숨김');
    // 연결했지만 한도를 읽을 곳이 없는 플랫폼: 에이전트 탭 줄에 "한도를 볼 수 없어요"(숨기지 않음, 오류 아님), 작업 화면의 한 줄은 그리지 않음
    const more = cleanLimits({ warnAt: 80, platforms: [...data().platforms, { id: 'antigravity', name: 'Antigravity', source: true, limits: [{ label: '주간', used: 13 }] }, { id: 'kiro', name: 'Kiro', limits: [] }, { id: 'grok', name: 'Grok', source: true, checking: true, limits: [] }] });
    const all = h(React.createElement(LimitStrip, { data: more }));
    assert.doesNotMatch(all, /한도를 볼 수 없어요|확인 중|Kiro|Grok/, '볼 수 없는 에이전트는 시트에서만');
    assert.doesNotMatch(all, /danger|오류/);
    const ok = h(React.createElement(LimitStrip, { data: cleanLimits({ warnAt: 80, platforms: [{ id: 'claude', name: 'Claude Code', limits: [{ label: '5시간', used: 31 }] }, { id: 'kiro', name: 'Kiro', limits: [] }] }) }));
    assert.match(ok, /class="limit-strip ok"[\s\S]*사용 한도 · 가장 높은 Claude Code 31%/);
    const none = h(React.createElement(LimitStrip, { data: cleanLimits({ platforms: [{ id: 'kiro', name: 'Kiro', limits: [] }] }) }));
    assert.match(none, /<span class="limit-one">사용 한도<\/span>/, '값이 하나도 없으면 이름만(누르면 시트에서 까닭)');
    assert.equal(h(React.createElement(LimitNote, { data: more, ai: 'kiro' })), '', '작업 화면에는 그리지 않음');
    assert.equal(h(React.createElement(LimitNote, { data: null, ai: 'claude' })), '');
    // 시트는 닫혀 있으면 그리지 않음
    assert.doesNotMatch(h(React.createElement(LimitSheet, { open: false, onClose() {}, data: data() })), /한도/);
    // 열린 시트(Claude·Codex 앱의 사용량 화면 모양, 2026-12-15 소유자 피드백): 플랫폼 머리(아이콘 · 이름) 아래 "5시간 한도 ··· 42%" + 막대,
    // 퍼센트는 줄 오른쪽 끝에 숫자만("42% 사용" 아님), 머리에 ↻ 아이콘(글 "새로고침" 단추 없음)
    const sheet = h(React.createElement(LimitSheet, { open: true, onClose() {}, data: more, onRefresh: async () => {} }));
    assert.match(sheet, /class="limit-group-head"><span class="agent-icon">[\s\S]*?<span>Claude Code<\/span>/);
    assert.match(sheet, /<span class="limit-row-head"><span>5시간 한도<\/span><b>42%<\/b><\/span><span class="limit-bar ok"/);
    assert.match(sheet, /<span class="limit-row-head"><span>5시간 한도<\/span><b>85%<\/b><\/span><span class="limit-bar warn"/);
    assert.doesNotMatch(sheet, /% 사용</);
    assert.match(sheet, /class="limit-refresh" aria-label="사용량 새로고침"/);
    assert.doesNotMatch(sheet, />새로고침</);
    assert.match(sheet, /<p class="limit-none">이 플랫폼은 남은 한도를 볼 수 없어요\.<\/p>/);
    assert.doesNotMatch(h(React.createElement(LimitSheet, { open: true, onClose() {}, data: more })), /limit-refresh/, '다시 읽을 수 없으면 ↻ 도 없음');
  } finally { await server.close(); }
});

test('연결: 폰은 limits 요청을 보내고, 에이전트 탭·새 작업·작업 화면에 붙어 있음', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('src/bridge/remote.js'), /limits\(force = false\) \{\s*return this\.request\('limits', force \? \{ force: true \} : \{\}\);/);
  // 에이전트 탭을 아래로 당기면 작업 목록과 함께 사용 한도도 모두 다시 읽어요(폰은 단추 없음)
  assert.match(src('src/ui/HomeAi.jsx'), /Promise\.all\(\[load\(\{ pull: true \}\), refreshLimits\(\), approvals\.refresh\?\.\(\)\]\)/);
  assert.match(src('src/ui/HomeAi.jsx'), /<LimitStrip data=\{limits\} onRefresh=\{refreshLimits\} \/>/);
  // 사용 한도 시트 안에서도 아래로 당기면 다시 읽어요(시트 안 손가락은 뒤 목록을 새로 고치지 않음). 시트 머리에는 ↻ 아이콘도(당기기가 닫기 손짓과 겹침)
  assert.match(src('src/ui/AiLimits.jsx'), /<Sheet open=\{open\} onClose=\{onClose\} title=\{t\('ai\.chat\.limits'\)\} head=\{head\} onPull=\{onRefresh\}>/);
  assert.match(src('src/ui/AiLimits.jsx'), /\{busy \? <i className="spin icon-spin" aria-hidden="true"><Icon\.Refresh size=\{18\} \/><\/i> : <Icon\.Refresh size=\{18\} \/>\}/, '받는 동안 아이콘이 돌아요');
  assert.match(src('src/ui/parts.jsx'), /const behind = !!sheet && !sheet\.contains\(e\.currentTarget\);/);
  assert.match(src('src/ui/AiParts.jsx'), /useLimitsRefresh\(room, mac\?\.sid \|\| '', !!mac && !off\)/);
  assert.match(src('src/ui/AiLimits.jsx'), /remote\.limits\(true\)/);
  assert.match(src('src/ui/HomeAi.jsx'), /<LimitNote data=\{limits\} ai=\{connection\}/);
  assert.match(src('src/ui/AiParts.jsx'), /<LimitNote data=\{limits\} ai=\{ai\}/);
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
  assert.match(src('src/ui/AiLimits.jsx'), /setInterval\([\s\S]*document\.hidden[\s\S]*checking \? CHECKING_MS : FRESH_MS\)/);
  const mac = readFileSync(new URL('../../app/src/components/AgentLimits.jsx', import.meta.url), 'utf8');
  assert.match(mac, /CHECKING_MS : REFRESH_MS/);
  assert.match(mac, /visibilitychange/);
});
