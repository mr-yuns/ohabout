// 입력칸 칩 맞추기(src/lib/chipFit.js): 좁으면 추론 강도 → 승인 방식 글 → 모델 글 차례로 통째로 빼고, 말줄임으로 글자 가운데를 자르지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIP_FIXED, fitChips, modeShortKey, textWidth, fitMode } from '../src/lib/chipFit.js';

test('textWidth: 한글은 넓게, 라틴·빈칸은 좁게 어림(조금 넉넉하게)', () => {
  assert.equal(textWidth('', 14), 0);
  assert.ok(textWidth('매번 묻기', 14) > textWidth('Ask', 14));
  assert.ok(textWidth('가', 14) >= 12, '한글 한 자는 글자 크기의 .88 이상');
  assert.ok(textWidth('Opus 4.5', 14) < textWidth('편집 자동 수락', 14));
  assert.equal(textWidth('가나', 10), Math.ceil(2 * 0.88 * 10 * 1.04));
});

test('fitChips: 넓으면 모두, 좁아질수록 승인 방식 글 → 추론 강도 → 모델 글 차례로 뺌', () => {
  const parts = { mode: '편집 수락', model: 'Opus 4.5', effort: '높음', px: 14 };
  assert.deepEqual(fitChips({ ...parts, room: 600 }), { mode: true, model: true, effort: true });
  assert.deepEqual(fitChips({ ...parts }), { mode: true, model: true, effort: true }, '폭을 모르면 모두');
  const all = CHIP_FIXED.mode + CHIP_FIXED.platform + textWidth(parts.mode) + textWidth(parts.model) + CHIP_FIXED.gap + textWidth(` · ${parts.effort}`);
  assert.deepEqual(fitChips({ ...parts, room: all }), { mode: true, model: true, effort: true }, '딱 맞으면 그대로');
  assert.deepEqual(fitChips({ ...parts, room: all - 1 }), { mode: false, model: true, effort: true }, '승인 방식 글부터(방패는 남음)');
  const icon = Math.max(CHIP_FIXED.mode, CHIP_FIXED.icon); // 글이 빠진 방패 칩은 누르는 칸 44
  const noMode = all - textWidth(parts.mode) - CHIP_FIXED.mode + icon;
  assert.deepEqual(fitChips({ ...parts, room: noMode }), { mode: false, model: true, effort: true }, '모델과 추론 강도는 끝까지');
  assert.deepEqual(fitChips({ ...parts, room: noMode - 1 }), { mode: false, model: true, effort: false }, '다음은 추론 강도(모델 이름은 남음)');
  const modelOnly = icon + CHIP_FIXED.platform + textWidth(parts.model) + CHIP_FIXED.gap;
  assert.deepEqual(fitChips({ ...parts, room: modelOnly }), { mode: false, model: true, effort: false });
  // 그래도 모자라면 모델 글을 빼고, 그 자리에 승인 방식 글(편집 수락 56px < 모델 글 60+4px)이 들어가면 다시 보임
  assert.deepEqual(fitChips({ ...parts, room: modelOnly - 1 }), { mode: true, model: false, effort: false }, '그래도 모자라면 모델 글');
  assert.deepEqual(fitChips({ ...parts, room: CHIP_FIXED.mode + CHIP_FIXED.platform + textWidth(parts.mode) - 1 }), { mode: false, model: false, effort: false });
  assert.deepEqual(fitChips({ ...parts, room: 60 }), { mode: false, model: false, effort: false }, '아주 좁으면 아이콘만');
});

test('fitChips: 375pt 폰의 실제 폭(도구 줄 341, 첨부·보내기 44, 틈 2×4 → 245)에서 Claude 는 승인 방식 글만 빠져 모델과 추론 강도가 보이고, Codex 는 긴 모델 이름이 남음', () => {
  assert.deepEqual(fitChips({ room: 245, mode: '매번 묻기', model: 'Opus 4.5', effort: '높음', px: 14 }), { mode: false, model: true, effort: true });
  // 긴 모델 이름(GPT-5.1-Codex)이 다 들어가지 않으면 승인 방식 글을 먼저 빼(방패만) 모델 이름을 보이고, 넓으면 모두
  assert.deepEqual(fitChips({ room: 230, mode: '폴더 신뢰', model: 'GPT-5.1-Codex', effort: '보통', px: 14 }), { mode: false, model: true, effort: false });
  assert.deepEqual(fitChips({ room: 245, mode: '폴더 신뢰', model: 'GPT-5.1-Codex', effort: '보통', px: 14 }), { mode: false, model: true, effort: true }, '자물쇠가 빠진 자리만큼 추론 강도도 보임');
  // 320pt(도구 줄 286 → 190): 모델 이름도 들어가지 않으면 모델 글을 빼고, 자리가 생기면 승인 방식 글은 다시 보임
  assert.deepEqual(fitChips({ room: 190, mode: '폴더 신뢰', model: 'GPT-5.1-Codex', effort: '보통', px: 14 }), { mode: true, model: false, effort: false });
  assert.deepEqual(fitChips({ room: 300, mode: '폴더 신뢰', model: 'GPT-5.1-Codex', effort: '보통', px: 14 }), { mode: true, model: true, effort: true });
});

test('fitChips: 없는 조각은 보이지 않고, 모델이 빠지면 추론 강도도 빠짐', () => {
  assert.deepEqual(fitChips({ mode: '', model: '', effort: '높음', room: 999 }), { mode: false, model: false, effort: false });
  assert.deepEqual(fitChips({ mode: null, model: 'GPT-5.5', effort: 'xhigh', room: 999 }), { mode: false, model: true, effort: true }, '승인 방식 칩이 없을 때(옛 Mac)');
  const r = fitChips({ mode: '매번 묻기', model: 'claude-opus-4-5-20251101-long-model-name', effort: '높음', room: 220 });
  assert.equal(r.model, false);
  assert.equal(r.effort, false);
  assert.equal(r.mode, true, '모델 글이 빠져 자리가 생기면 승인 방식 글은 다시 보임');
});

test('fitChips: Mac 은 자기 칩 모양(fixed)과 실제 글꼴로 잰 글 폭(measure)으로 같은 차례를 따라요', () => {
  const fixed = { mode: 59, platform: 67, gap: 6 };
  const measure = (text) => String(text).length * 7;
  const parts = { mode: '매번 묻기', model: 'Opus 5.5', effort: '높음', fixed, measure };
  const all = 59 + 67 + 5 * 7 + 8 * 7 + 6 + ' · 높음'.length * 7;
  assert.deepEqual(fitChips({ ...parts, room: all }), { mode: true, model: true, effort: true });
  assert.deepEqual(fitChips({ ...parts, room: all - 1 }), { mode: false, model: true, effort: true });
  assert.deepEqual(fitChips({ ...parts, room: 59 + 67 + 8 * 7 + 6 }), { mode: false, model: true, effort: false });
  assert.deepEqual(fitChips({ ...parts, mode: null, room: 67 + 8 * 7 + 6 }), { mode: false, model: true, effort: false }, '승인 방식 칩이 없는 칩 줄(봇 설정)');
});

test('modeShortKey: 승인 방식 값 → 짧은 이름 키(Mac·폰이 같은 표)', () => {
  assert.equal(modeShortKey('claude', 'default'), 'ask');
  assert.equal(modeShortKey('claude', 'bypassPermissions'), 'bypass');
  assert.equal(modeShortKey('claude', 'weird'), '', '모르는 Claude 값은 긴 이름');
  assert.equal(modeShortKey('codex', 'full-access'), 'fullAccess');
  assert.equal(modeShortKey('codex', 'by-trust'), 'byTrust');
  assert.equal(modeShortKey('codex', ''), 'unknown');
  assert.equal(modeShortKey('cursor', ''), 'ask');
  assert.equal(modeShortKey('cursor', 'acceptEdits'), 'acceptEdits');
});

test('fitChips: 칩에 플랫폼 이름이 보일 때, 다른 글을 다 빼도 모자라면 이름도 빼고 아이콘만(이름 위에 컨텍스트 링이 겹치지 않게)', () => {
  const fixed = { mode: 47, platform: 48 + 84, gap: 6, name: 84 };
  const at = (room) => fitChips({ room, mode: '편집 수락', model: 'Opus 4.5', effort: '높음', fixed });
  assert.deepEqual(at(600), { mode: true, model: true, effort: true, name: true });
  assert.deepEqual(at(179), { mode: false, model: false, effort: false, name: true });
  assert.deepEqual(at(178), { mode: false, model: false, effort: false, name: false });
});

test('fitMode: 방식 이름은 좁아도 남음. 추론 강도 → 모델 글 → "다음 답부터" 차례로 뺌. 할 말이 없으면 fitChips 와 같음', () => {
  const given = { mode: '읽기 전용', model: 'GPT-6-Sol', effort: '보통', fixed: { mode: 40, platform: 40, icon: 40, gap: 0 }, measure: (s) => String(s || '').length * 10 };
  const at = (room, later = '다음 답부터') => { const s = fitMode({ ...given, room }, later); return [s.mode && s.modeText, s.model, s.effort]; };
  const both = '읽기 전용 · 다음 답부터';
  assert.deepEqual(at(1000), [both, true, true]);
  assert.deepEqual(at(80 + 140 + 90), [both, true, false]);
  assert.deepEqual(at(80 + 140), [both, false, false]);
  assert.deepEqual(at(80 + 139), ['읽기 전용', false, false]);
  assert.deepEqual(at(80 + 50), ['읽기 전용', false, false]);
  assert.deepEqual(at(80 + 49), [false, false, false], '이름도 들어가지 않으면 방패만(글자 가운데를 자르지 않음)');
  assert.deepEqual(at(225, ''), [false, true, true], '할 말이 없으면 방식 글을 먼저 뺌');
  assert.equal(fitMode({ ...given, mode: null, room: 1000 }, '다음 답부터').modeText, '', '승인 방식 칩이 없는 곳');
  assert.equal(fitMode({ ...given, room: 1000, fixed: { ...given.fixed, name: 5 } }, '다음 답부터').name, true);
});

test('fitMode: 컨텍스트 링이 함께 있어도 방식 이름이 남고, 링은 퍼센트 글부터 뺌', () => {
  const ring = { full: 60, icon: 20 }, mode = '읽기 전용', later = '다음 답부터', model = 'GPT-5.1-Codex', px = 14;
  const base = CHIP_FIXED.mode + CHIP_FIXED.platform;
  const at = (room) => fitMode({ room, mode, model, px, ring }, later);
  assert.deepEqual(at(600), { mode: true, model: true, effort: false, ring: 'full', modeText: `${mode} · ${later}` });
  assert.deepEqual(at(base + textWidth(`${mode} · ${later}`, px) + ring.icon), { mode: true, model: false, effort: false, ring: 'icon', modeText: `${mode} · ${later}` });
  assert.deepEqual(at(base + textWidth(mode, px) + ring.icon), { mode: true, model: false, effort: false, ring: 'icon', modeText: mode });
});
