// Task 3.3d: Mac 쪽 여러 부분이 따로 옮긴 글을 서로 잇는 자리들(영어는 한글이 없고, 한국어는 예전 글과 같아요).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setLocale, t, koT } from '../core/i18n/index.mjs';
import { claudeTurn } from '../electron/ai/claude.mjs';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const src = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
afterEach(() => setLocale('ko'));

test('1. 상태 줄 진행 글은 키와 함께 알려요: 받는 쪽이 자기 언어로 다시 그려요', () => {
  for (const loc of ['ko', 'en']) {
    setLocale(loc);
    const seen = [];
    const turn = claudeTurn({ onProgress: (label, info) => seen.push([label, info]) });
    turn.handle({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 500, error_status: 529 });
    const [label, info] = seen.at(-1);
    assert.equal(info.key, 'notes.local.status.retryingN');
    assert.deepEqual(info.params, { n: 2 });
    assert.equal(label, t(info.key, info.params));
    assert.equal(koT(info.key, info.params), '다시 시도하고 있어요 · 2번째');
    if (loc === 'en') assert.doesNotMatch(label, HANGUL);
  }
  assert.match(src('../electron/ai/codex.mjs'), /said\.progressKey\) sayProgress\(onProgress, said\.progressKey, said\.progressParams\)/);
});
