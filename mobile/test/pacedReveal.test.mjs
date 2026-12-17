// 쓰는 중인 AI 답을 Mac 과 같이 고르게 드러내기(@app/lib/pacedReveal.js, 소유자 결정 2026-12-17). 지난 기록은 바로 다 보여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

test('일하는 중인 진행의 글만 PacedText 로, 지난 기록 글은 그대로 Markdown', () => {
  const steps = read('../src/ui/AiSteps.jsx');
  assert.match(steps, /import \{ usePacedText \} from '@app\/lib\/pacedReveal\.js';/);
  assert.match(steps, /if \(textAs === 'md' && live\) return <><PacedText text=\{p\.text\} live=\{streamingId === p\.id\} me=\{me\} \/>\{note\}<\/>;/);
  assert.match(steps, /const paced = usePacedText\(text, live\);/);
  assert.match(steps, /<Markdown html chunked text=\{paced\.text\}[^>]*fade=\{paced\.fade\} \/>/);
  // 진행(LiveParts)의 맥락에만 live: true, 지난 기록(base)에는 없음
  assert.match(steps, /streamingId: on \? last \|\| '' : '', live: true \}/);
  assert.doesNotMatch(steps.match(/const base = useMemo\(\(\) => \(\{[^}]*\}\)/)[0], /live/);
});

test('막 드러난 단어의 나타남 모양은 Mac 과 같아요(같은 길이·곡선 토큰)', () => {
  const css = read('../src/mobile.css');
  assert.match(css, /\.ai-word-in \{ animation: ai-word-in var\(--dur-slow\) var\(--ease-out\) both; \}/);
  assert.match(css, /@keyframes ai-word-in \{ from \{ opacity: 0; \} \}/);
  const mac = read('../../app/src/styles.css');
  assert.match(mac, /\.ai-word-in \{ animation: ai-word-in var\(--dur-slow\) var\(--ease-out\) both; \}/);
});
