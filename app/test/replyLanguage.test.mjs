// Task 3.4: AI 답은 사람이 쓴 언어로. 프롬프트 글은 한국어, 답 언어 문장만 규칙 하나로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replyLanguageRule } from '../electron/replyLanguage.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { systemRules, workTurnRules, SYSTEM_RULES, CHAT_SYSTEM_RULES } from '../electron/prompts.mjs';
import { buildAskPrompt } from '../electron/askRun.mjs';
import { namePrompt } from '../electron/aiSession.mjs';
import { refereePrompt } from '../electron/gameReferee.mjs';

const FORCED = /한국어로,|한국어 명사구|한국어 해요체로/;

test('replyLanguageRule: 언어 이름은 팩의 englishName, 모르는 코드는 en', () => {
  assert.equal(replyLanguageRule('ko'), '사람이 쓴 언어로 답하세요. 언어를 알 수 없으면 Korean 언어로 답하세요.');
  assert.match(replyLanguageRule('en'), /English 언어로/);
  assert.match(replyLanguageRule('xx-YY'), /English 언어로/);
  assert.match(replyLanguageRule(null), /English 언어로/);
});

test('replyLanguageRule: 안 주면 지금 앱 언어(부를 때 읽음)', () => {
  setLocale('ko');
  assert.match(replyLanguageRule(), /Korean/);
  setLocale('en');
  assert.match(replyLanguageRule(), /English/);
});

test('시스템 지침·흐름 작업 규칙: 규칙이 들어가고 한국어 강제는 없음', () => {
  for (const [loc, name] of [['ko', 'Korean'], ['en', 'English']]) {
    for (const r of [systemRules(loc), workTurnRules(loc)]) {
      assert.ok(r.includes(replyLanguageRule(loc)) && r.includes(name));
      assert.doesNotMatch(r, FORCED);
    }
  }
  assert.equal(SYSTEM_RULES, systemRules('ko'));
  assert.doesNotMatch(CHAT_SYSTEM_RULES, FORCED);
});

test('질문 조사: 규칙이 들어가고 한국어 강제는 없음', () => {
  for (const loc of ['ko', 'en']) {
    const { system } = buildAskPrompt({ question: 'q', locale: loc });
    assert.ok(system.includes(replyLanguageRule(loc)));
    assert.doesNotMatch(system, FORCED);
  }
});

test('세션 이름: 규칙이 들어가고 한국어 강제는 없음, 제목만 쓰는 형식은 그대로', () => {
  const p = namePrompt('결제 오류', 'en');
  assert.ok(p.includes(replyLanguageRule('en')));
  assert.doesNotMatch(p, FORCED);
  assert.match(p, /제목만 씁니다/);
});

test('게임 심판: 진행 멘트만 언어 규칙을 받고 JSON 형식과 판정 값은 그대로', () => {
  const fence = (t) => String(t);
  const host = refereePrompt('host_line', { phase: 'night', executed: null }, { fence, locale: 'en' });
  assert.ok(host.includes(replyLanguageRule('en')));
  assert.match(host, /\{"say":"진행 멘트"\}/);
  assert.doesNotMatch(host, /해요체로\.?$/m);
  const judge = refereePrompt('judge_word', { word: '사과', rules: 'r' }, { fence, locale: 'en' });
  assert.doesNotMatch(judge, /사람이 쓴 언어/);
  assert.match(judge, /accept\|reject\|unsure/);
});

test('소스에 한국어 답 강제 문구가 남지 않음', () => {
  for (const f of ['prompts', 'askRun', 'aiSession', 'gameReferee']) {
    const src = readFileSync(new URL(`../electron/${f}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /'- 한국어로, 쉽고|한국어 해요체로 짧게|한국어 명사구로|분위기 있게, 해요체로/, f);
  }
});
