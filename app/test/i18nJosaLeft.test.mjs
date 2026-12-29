import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';

// 한국어 사전에 '을(를)'·'이(가)'·'은(는)'·'(으)로' 같은 조사 병기를 그대로 두지 않고, 받침에 맞춰 붙입니다(core/roomTerms.mjs josa).
test('ko 사전에는 조사 병기 원문이 남지 않아요', () => {
  const dir = new URL('../core/i18n/ko/', import.meta.url);
  const left = [];
  for (const f of readdirSync(dir)) {
    if (f === 'system.mjs') continue; // 한글로 끝나지 않는 이름에만 쓰는 대체 꼴
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      if (/[을를이가은는]\([을를이가은는]\)|\(으\)로/.test(line)) left.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(left, []);
});

test('ko 조사는 받침에 맞게 붙어요', () => {
  const ko = createI18n('ko').t;
  assert.equal(ko('misc.pane.back', { title: '일반' }), '일반으로 돌아가기');
  assert.equal(ko('misc.pane.back', { title: '채널' }), '채널로 돌아가기');
  assert.equal(ko('auth.saved.switchTo', { name: '김하늘' }), '김하늘로 전환');
  assert.equal(ko('auth.saved.switchTo', { name: '박서준' }), '박서준으로 전환');
  assert.equal(ko('games.wordUi.notThat', { text: '나무' }), '‘나무’는 아니에요');
  assert.equal(ko('games.wordUi.notThat', { text: '강물' }), '‘강물’은 아니에요');
});
