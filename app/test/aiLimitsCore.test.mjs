// Mac·폰이 함께 쓰는 사용 한도 함수(app/core/aiLimits.mjs): 한도 값이 없는 플랫폼의 상태(볼 수 없어요·확인 중·읽지 못했어요)와 요약, 가장 많이 쓴 한도.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLimits, cleanWin, limitName, limitState, limitStateKey, limitStateText, summaryLine, usageFor, usagePeak, worstLimit } from '../core/aiLimits.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const rows = cleanLimits({ warnAt: 80, platforms: [
  { id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5시간', used: 42 }] },
  { id: 'codex', name: 'Codex', source: true, limits: [{ label: '5시간', used: 85 }] },
  { id: 'antigravity', name: 'Antigravity', source: true, checking: true, limits: [] },
  { id: 'grok', name: 'Grok', source: true, limits: [] },
  { id: 'kiro', name: 'Kiro', limits: [] },
] }).platforms;

test('상태: 값 있음 ok, 읽을 곳 없음 none, 아직 읽는 중 checking, 읽었는데 없음 unread', () => {
  assert.deepEqual(rows.map(limitState), ['ok', 'ok', 'checking', 'unread', 'none']);
  assert.deepEqual(rows.map((p) => limitStateKey(p)), ['', '', 'ai.chat.checking', 'ai.chat.limitUnread', 'ai.chat.limitNoneShort']);
  assert.deepEqual(rows.map((p) => limitStateKey(p, true)), ['', '', 'ai.chat.checking', 'ai.chat.limitUnread', 'ai.chat.limitNone']);
});

test('글: ko·en 모두 사전 글(영어 화면에 한글 없음)', () => {
  setLocale('ko');
  assert.deepEqual(rows.slice(2).map(limitStateText), ['확인 중', '한도를 읽지 못했어요', '한도를 볼 수 없어요']);
  assert.equal(summaryLine(rows[4]), 'Kiro · 한도를 볼 수 없어요');
  setLocale('en');
  assert.deepEqual(rows.slice(2).map(limitStateText), ['Checking', "Couldn't read the limit", 'Limit not available']);
  for (const p of rows.slice(2)) assert.doesNotMatch(summaryLine(p), /[가-힣]/);
  setLocale('ko');
});

test('가장 많이 쓴 한도(에이전트 탭 한 줄 요약): 모든 플랫폼에서 하나, 값이 없으면 null', () => {
  const w = worstLimit({ platforms: rows });
  assert.equal(w.p.id, 'codex');
  assert.equal(w.l.used, 85);
  assert.equal(worstLimit({ platforms: rows.slice(2) }), null);
  assert.equal(worstLimit(null), null);
});

test('위 막대 사용 한도 알약(usagePeak): 모든 플랫폼의 5시간·주간 가운데 가장 높은 값과 단계, 값이 없으면 숨김', () => {
  const data = cleanLimits({ warnAt: 80, platforms: [
    { id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5h', used: 42 }, { label: 'week', used: 61 }] },
    { id: 'codex', name: 'Codex', source: true, limits: [{ label: '5h', used: 12 }, { label: 'week', used: 70 }] },
    { id: 'kiro', name: 'Kiro', limits: [] },
  ] });
  const peak = usagePeak(data);
  assert.deepEqual([peak.p.id, peak.l.label, peak.used, peak.level], ['codex', 'week', 70, 'ok'], '주간 한도도 견줌');
  data.platforms[0].limits[0].used = 85;
  assert.deepEqual([usagePeak(data).p.id, usagePeak(data).used, usagePeak(data).level], ['claude', 85, 'warn'], '경고 기준(80%) 이상');
  data.platforms[1].limits[1].used = 100;
  assert.deepEqual([usagePeak(data).p.id, usagePeak(data).level], ['codex', 'full'], '100% 는 다 씀');
  assert.equal(usagePeak({ warnAt: 90, platforms: [{ id: 'a', name: 'A', limits: [{ label: 'x', used: 85 }] }] }).level, 'ok', 'Mac 설정의 경고 기준을 따름');
  const tie = cleanLimits({ platforms: [{ id: 'claude', name: 'Claude Code', limits: [{ label: '5h', used: 50 }] }, { id: 'codex', name: 'Codex', limits: [{ label: '5h', used: 50 }] }] });
  assert.equal(usagePeak(tie).p.id, 'claude', '같으면 플랫폼 차례에서 앞선 것');
  assert.equal(usagePeak({ platforms: rows.slice(2) }), null, '한도를 읽은 플랫폼이 없으면 숨김');
  assert.equal(usagePeak(cleanLimits({ platforms: [] })), null, '연결한 에이전트가 없으면 숨김');
  assert.equal(usagePeak(null), null);
});

test('위 막대 알약(usageFor): 기본 플랫폼의 가장 많이 쓴 한도, 바꾸면 따라감, 고르지 않았으면 전체 최댓값, 못 읽으면 –', () => {
  const data = cleanLimits({ warnAt: 80, platforms: [
    { id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5h', used: 12 }, { label: 'week', used: 58 }] },
    { id: 'codex', name: 'Codex', source: true, limits: [{ label: 'week', used: 50 }] },
    { id: 'kiro', name: 'Kiro', limits: [] },
  ] });
  assert.deepEqual([usageFor(data, 'codex').p.id, usageFor(data, 'codex').used, usageFor(data, 'codex').mine], ['codex', 50, true], '기본이 Codex 면 전체 최댓값(58)이 아니라 Codex 50');
  assert.deepEqual([usageFor(data, 'claude').used, usageFor(data, 'claude').l.label], [58, 'week'], '기본 플랫폼 안에서는 가장 많이 쓴 한도');
  assert.deepEqual([usageFor(data, 'kiro').level, usageFor(data, 'kiro').used, usageFor(data, 'kiro').mine], ['none', null, true], '기본 플랫폼 한도를 못 읽으면 – (다른 플랫폼 값을 보이지 않음)');
  for (const none of ['none', '', undefined, 'grok']) assert.deepEqual([usageFor(data, none).p.id, usageFor(data, none).mine], ['claude', false], `기본 없음(${none})이면 전체 최댓값`);
  assert.equal(usageFor(cleanLimits({ platforms: [{ id: 'kiro', name: 'Kiro', limits: [] }] }), 'kiro'), null, '읽은 한도가 하나도 없으면 숨김');
});

test('구간 코드: 폰·Mac 이 자기 언어로 이름표를 만들고, 코드가 없으면(옛 Mac) 받은 글, 모르는 구간도 낱말이 겹치지 않음', () => {
  const p = cleanLimits({ platforms: [{ id: 'agy', name: 'Antigravity', source: true, limits: [
    { label: '5시간', win: { key: 'fiveHour' }, used: 4 }, { label: '3일', win: { key: 'days', n: 3 }, used: 1 }, { label: 'Gemini 기타', win: { key: 'other', head: 'Gemini' }, used: 2 }, { label: '옛 글', used: 3 }, { label: 'x', win: { key: 'zzz' }, used: 5 },
  ] }] }).platforms[0];
  assert.equal(p.limits[4].win, undefined);
  setLocale('en');
  assert.deepEqual(p.limits.map(limitName), ['5-hour', '3 days', 'Gemini Other', '옛 글', 'x']);
  assert.equal(summaryLine(p), 'Antigravity · 5-hour 4% · 3 days 1% · Gemini Other 2% · 옛 글 3% · x 5%');
  setLocale('ko');
  assert.deepEqual(p.limits.map(limitName), ['5시간', '3일', 'Gemini 기타', '옛 글', 'x']);
  assert.equal(cleanWin({ key: 'hours', n: 0 }), null);
  setLocale('en');
  for (const l of [{ win: { key: 'other' } }, { win: { key: 'other', head: 'Claude' } }]) assert.doesNotMatch(`${limitName(l)} limit`, /limit.*limit/i);
  setLocale('ko');
  for (const l of [{ win: { key: 'other' } }, { win: { key: 'other', head: 'Claude' } }]) assert.doesNotMatch(`${limitName(l)} 한도`, /한도.*한도/);
});
