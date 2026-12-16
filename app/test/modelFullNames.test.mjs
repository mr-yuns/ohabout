// 모델 이름은 플랫폼이 준 이름 그대로, 판 번호까지(2026-12-16 소유자: Claude 앱처럼 "Opus 5.5").
// Claude Code supportedModels() 는 이름 칸에 "Opus", 설명 앞머리에 "Opus 5.5 · …" 를 줘요. 긴 기록 줄 묶음의 간격 규칙도 함께 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fullModelName, cleanModel } from '../electron/ai/modelCatalog.mjs';
import { acpModels } from '../electron/ai/acpOptions.mjs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('설명 앞머리의 이름 + 판 번호를 이름으로 써요', () => {
  assert.equal(fullModelName('Opus', 'Opus 5.5 · Best for everyday, complex tasks'), 'Opus 5.5');
  assert.equal(fullModelName('Fable', 'Fable 5.2 · Most capable for your hardest tasks'), 'Fable 5.2');
  assert.equal(fullModelName('Haiku', 'Haiku 5.5 · Fastest for quick answers'), 'Haiku 5.5');
  assert.equal(fullModelName('Opus', 'Opus 4.1 (legacy) · Older'), 'Opus 4.1');
  assert.equal(fullModelName('Sonnet', 'Sonnet 5.5'), 'Sonnet 5.5');
});

test('이미 판 번호가 든 이름이나 설명이 다른 줄은 그대로예요', () => {
  assert.equal(fullModelName('GPT-6.3-Astra', 'Our most capable and intuitive model.'), 'GPT-6.3-Astra');
  assert.equal(fullModelName('Default (recommended)', 'Opus 5.5 · Best for everyday'), 'Default (recommended)');
  assert.equal(fullModelName('Opus', 'Opus is great'), 'Opus');
  assert.equal(fullModelName('Opus', 'Opusx 5 · other'), 'Opus');
  assert.equal(fullModelName('Opus', ''), 'Opus');
  assert.equal(fullModelName('', 'Opus 5.5'), '');
});

test('기억해 둔 목록(옛 짧은 이름)도 읽을 때 전체 이름이 돼요', () => {
  assert.equal(cleanModel({ id: 'opus', name: 'Opus', description: 'Opus 5.5 · Best' }).name, 'Opus 5.5');
  assert.equal(cleanModel({ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', description: 'Our most capable' }).name, 'GPT-6.3-Astra');
});

test('Claude 실시간 목록과 ACP 플랫폼 목록도 같은 규칙이에요', () => {
  assert.match(src('electron/ai/claude.mjs'), /name: fullModelName\(m\.displayName, m\.description\)/);
  const models = acpModels([{ id: 'model', category: 'model', via: 'model', current: 'a', options: [{ value: 'a', name: 'Grok', description: 'Grok 5 · Fast' }, { value: 'b', name: 'Kiro Auto' }] }]);
  assert.deepEqual(models.map((m) => m.name), ['Grok 5', 'Kiro Auto']);
});

test('긴 기록(VirtualRows)의 줄 묶음도 줄 사이 간격을 가져요', () => {
  assert.match(src('src/components/VirtualRows.jsx'), /className="ai-history-virtual"/);
  assert.match(src('src/styles.css'), /\.ai-history-virtual \{ display: flex; flex-direction: column; gap: var\(--turn-gap\);/);
});
