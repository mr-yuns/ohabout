// 내 AI 단축키(#2)와 입력 기록(#1)의 순수 로직
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_SHORTCUT, VIEW_MODES, aiShortcut, nextMode, nextView, toggleValue } from '../src/lib/aiKeys.js';
import { historyMove, myPrompts, onFirstLine, onLastLine, searchPrompts } from '../src/lib/inputHistory.js';
import { optionChoices } from '../electron/aiOptions.mjs';

test('단축키: ⇧Tab·⌥P·⌥T·⌥O·⌃R 은 code 로 보고(⌥ 가 넣는 글자 π·†·ø 와 상관없이), 조합 중이거나 다른 키를 함께 누르면 아님', () => {
  assert.equal(aiShortcut({ key: 'Tab', shiftKey: true }), 'mode');
  assert.equal(aiShortcut({ key: 'Tab' }), null);
  assert.equal(aiShortcut({ key: 'π', code: 'KeyP', altKey: true }), 'model');
  assert.equal(aiShortcut({ key: '†', code: 'KeyT', altKey: true }), 'thinking');
  assert.equal(aiShortcut({ key: 'ø', code: 'KeyO', altKey: true }), 'fast');
  assert.equal(aiShortcut({ key: 'r', code: 'KeyR', ctrlKey: true }), 'search');
  assert.equal(aiShortcut({ key: 'r', code: 'KeyR', metaKey: true }), null, '⌘R 은 아님');
  assert.equal(aiShortcut({ key: 'π', code: 'KeyP', altKey: true, metaKey: true }), null);
  assert.equal(aiShortcut({ key: 'π', code: 'KeyP', altKey: true, isComposing: true }), null);
  assert.equal(aiShortcut({ key: 'b', code: 'KeyB', ctrlKey: true }), 'background'); // ⌃B: 도는 작업을 뒤로(Claude Code 의 Ctrl+B)
  assert.equal(aiShortcut({ key: 'b', code: 'KeyB', metaKey: true }), null);
  assert.equal(aiShortcut({ key: 'o', code: 'KeyO', ctrlKey: true }), 'view'); // ⌃O: 보기 방식 돌리기(Claude 앱의 Transcript view)
  assert.equal(aiShortcut({ key: 'o', code: 'KeyO', metaKey: true }), null, '⌘O 는 아님');
  assert.equal(aiShortcut({ key: 'o', code: 'KeyO', ctrlKey: true, shiftKey: true }), null);
  assert.equal(aiShortcut({ key: 'ㅐ', code: 'KeyO', ctrlKey: true }), 'view', '한글 자판에서도 자리(code)로');
  assert.deepEqual(AI_SHORTCUT, { stop: 'Esc', mode: '⇧Tab', model: '⌥P', thinking: '⌥T', fast: '⌥O', search: '⌃R', background: '⌃B', view: '⌃O' });
});

test('⌃O 보기 방식 순서: 간단히 → 보통 → 자세히 → 간단히, 모르는 값은 보통으로', () => {
  assert.deepEqual(VIEW_MODES, ['compact', 'normal', 'verbose']);
  assert.equal(nextView('compact'), 'normal');
  assert.equal(nextView('normal'), 'verbose');
  assert.equal(nextView('verbose'), 'compact');
  assert.equal(nextView('weird'), 'normal');
});

test('⇧Tab 순서(Claude Code 문서): 매번 묻기 → 편집 자동 수락 → 계획 → (켜 둔) 모든 권한 건너뛰기 → (켜 둔) 자동 → 처음, dontAsk 는 매번 묻기로', () => {
  const walk = (start, o) => { const out = [start]; let m = start; for (let i = 0; i < 6; i += 1) { m = nextMode('claude', m, o); out.push(m); } return out; };
  assert.deepEqual(walk('default').slice(0, 4), ['default', 'acceptEdits', 'plan', 'default']);
  assert.deepEqual(walk('default', { userMode: 'bypassPermissions' }).slice(0, 5), ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'default']);
  assert.deepEqual(walk('default', { userMode: 'auto' }).slice(0, 5), ['default', 'acceptEdits', 'plan', 'auto', 'default']);
  assert.equal(nextMode('claude', 'auto'), 'default', '자동에서 처음 누르면 매번 묻기');
  assert.equal(nextMode('claude', 'bypassPermissions'), 'default');
  assert.equal(nextMode('claude', 'dontAsk'), 'default');
  // 둘 다 켜 둔 경우: bypassPermissions 가 먼저, auto 가 마지막
  assert.equal(nextMode('claude', 'bypassPermissions', { userMode: 'auto' }), 'auto');
});

test('⇧Tab(Codex): 읽기 전용 → 자동 → 처음, 지금 방식이 목록 밖이면 읽기 전용부터, 전체 접근은 돌리지 않음(메뉴에서 확인 창으로만)', () => {
  // current 는 지금 쓰는 방식(고르지 않았으면 내 Codex 설정이 여는 방식, codexModeNow). 내 설정이 자동이면 다음은 읽기 전용.
  assert.equal(nextMode('codex', ''), 'read-only');
  assert.equal(nextMode('codex', 'by-trust'), 'read-only', '폴더 신뢰에 따르는 방식이면 읽기 전용부터');
  assert.equal(nextMode('codex', 'read-only'), 'auto');
  assert.equal(nextMode('codex', 'auto'), 'read-only');
  assert.equal(nextMode('codex', 'full-access'), 'read-only');
  assert.equal(nextMode('codex', 'auto', { codexPlan: true }), 'plan');
  assert.equal(nextMode('codex', 'plan', { codexPlan: true }), 'read-only');
});

test('⌥T·⌥O: 그 모델이 지원할 때만 켜고 끔', () => {
  const claude = [{ id: 'opus', name: 'Opus', efforts: ['low', 'high'], fast: true, thinkingOff: true }, { id: 'haiku', name: 'Haiku', efforts: [], fast: false, thinkingOff: false }];
  const ch = optionChoices('claude', claude, 'opus');
  assert.deepEqual(toggleValue('claude', 'thinking', ch, {}), { key: 'thinking', value: 'off' });
  assert.deepEqual(toggleValue('claude', 'thinking', ch, { thinking: 'off' }), { key: 'thinking', value: '' });
  assert.deepEqual(toggleValue('claude', 'fast', ch, {}), { key: 'speed', value: 'fast' });
  assert.deepEqual(toggleValue('claude', 'fast', ch, { speed: 'fast' }), { key: 'speed', value: '' });
  assert.equal(toggleValue('claude', 'fast', optionChoices('claude', claude, 'haiku'), {}), null);
  const codex = [{ id: 'gpt', name: 'GPT', efforts: ['low'], tiers: [{ id: 'priority', name: 'Fast' }] }];
  assert.deepEqual(toggleValue('codex', 'fast', optionChoices('codex', codex, 'gpt'), {}), { key: 'speed', value: 'priority' });
  assert.equal(toggleValue('codex', 'thinking', optionChoices('codex', codex, 'gpt'), {}), null);
});

test('입력 기록: 내 말만 오래된 것부터, 바로 앞과 같은 글은 한 번', () => {
  const entries = [{ type: 'me', text: 'a' }, { type: 'ai', text: 'x' }, { type: 'me', text: 'a' }, { type: 'me', text: ' b ' }, { type: 'me', text: '' }, { type: 'session', text: 's' }, { type: 'me', text: 'a' }];
  assert.deepEqual(myPrompts(entries), ['a', 'b', 'a']);
});

test('↑·↓: 가장 새 것부터 거슬러 오르고, 끝까지 내려오면 부르기 전에 쓰던 글로', () => {
  const list = ['첫째', '둘째', '셋째'];
  let nav = { at: -1, draft: '' };
  const r1 = historyMove(nav, 'older', list, '쓰던 글');
  assert.equal(r1.text, '셋째');
  const r2 = historyMove(r1.nav, 'older', list, r1.text);
  const r3 = historyMove(r2.nav, 'older', list, r2.text);
  assert.equal(r3.text, '첫째');
  assert.equal(historyMove(r3.nav, 'older', list, r3.text), null, '가장 오래된 것에서 더 오르지 않음');
  const d1 = historyMove(r3.nav, 'newer', list, '');
  assert.equal(d1.text, '둘째');
  const d2 = historyMove(historyMove(d1.nav, 'newer', list, '').nav, 'newer', list, '');
  assert.equal(d2.text, '쓰던 글');
  assert.equal(d2.nav.at, -1);
  assert.equal(historyMove({ at: -1, draft: '' }, 'newer', list, ''), null, '부르지 않은 채 ↓ 는 그대로(목록 이동 등에 양보)');
  assert.equal(historyMove(nav, 'older', [], ''), null);
});

test('↑ 는 비었거나 커서가 첫 줄일 때, ↓ 는 마지막 줄일 때', () => {
  assert.equal(onFirstLine('', 0), true);
  assert.equal(onFirstLine('ab\ncd', 1), true);
  assert.equal(onFirstLine('ab\ncd', 4), false);
  assert.equal(onLastLine('ab\ncd', 4), true);
  assert.equal(onLastLine('ab\ncd', 1), false);
});

test('⌃R 검색: 찾을 말이 든 요청을 새 것부터, 같은 글은 한 번, 대소문자 무시', () => {
  const list = ['Fix login bug', '주문 취소 고치기', 'fix LOGIN again', 'Fix login bug'];
  assert.deepEqual(searchPrompts(list, 'login'), ['Fix login bug', 'fix LOGIN again']);
  assert.deepEqual(searchPrompts(list, ''), ['Fix login bug', 'fix LOGIN again', '주문 취소 고치기']);
  assert.deepEqual(searchPrompts(list, '주문'), ['주문 취소 고치기']);
  assert.deepEqual(searchPrompts(list, 'zzz'), []);
});

test('입력칸: "/"·"@" 목록이 열려 있으면 ↑·↓·Esc 를 목록이 먼저 씀(기록·중지보다 앞)', () => {
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  const at = (re) => src.search(re);
  const slashUp = at(/if \(slashOpen && shown\.length\) \{/);
  const mentionEsc = at(/if \(mentionOpen && e\.key === 'Escape'\)/);
  const mine = at(/if \(chatKeys\(e, true\) \|\| historyKeys\(e\)\) return;/);
  assert.ok(slashUp > 0 && mentionEsc > slashUp && mine > mentionEsc);
  // Esc 는 Esc 층(메뉴·팝업)이 비었을 때만 멈춤
  assert.match(src, /e\.key === 'Escape' && !e\.shiftKey && !e\.altKey && !e\.metaKey && !e\.ctrlKey && !escOpen\(\)/);
});
