// MCP 입력 요청 폼(#19): 스키마 → 폼 칸, 화면의 값 → 스키마에 맞는 content, 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elicitFields, elicitContent } from '../electron/ai/elicit.mjs';

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string', title: '이름', minLength: 2 },
    email: { type: 'string', format: 'email' },
    count: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
    ratio: { type: 'number' },
    ok: { type: 'boolean', title: '동의', default: true },
    color: { type: 'string', enum: ['r', 'g'], enumNames: ['빨강', '초록'] },
    size: { type: 'string', oneOf: [{ const: 's', title: '작게' }, { const: 'l', title: '크게' }] },
    tags: { type: 'array', items: { anyOf: [{ const: 'a', title: '가' }, { const: 'b', title: '나' }] }, maxItems: 1 },
  },
  required: ['name', 'color'],
};

test('스키마 → 칸: 글·숫자·불리언·선택·여러 개 고르기, 기본값과 필수 표시', () => {
  const f = elicitFields(schema);
  assert.deepEqual(f.map((x) => [x.key, x.type, x.required]), [['name', 'string', true], ['email', 'string', false], ['count', 'integer', false], ['ratio', 'number', false], ['ok', 'boolean', false], ['color', 'select', true], ['size', 'select', false], ['tags', 'multi', false]]);
  assert.deepEqual(f.find((x) => x.key === 'color').options, [{ value: 'r', label: '빨강' }, { value: 'g', label: '초록' }]);
  assert.equal(f.find((x) => x.key === 'count').default, 2);
  assert.equal(f.find((x) => x.key === 'ok').default, true);
  assert.deepEqual(elicitFields({ type: 'object', properties: {} }), []); // 확인만 받는 폼
  assert.equal(elicitFields({ type: 'object', properties: { x: { type: 'object' } } }), null); // 모르는 칸이면 만들지 않음
  assert.equal(elicitFields({ type: 'array' }), null);
  assert.equal(elicitFields(null), null);
});

test('값 → content: 형식·범위·필수를 보고, 숫자 글은 숫자로, 빈 불리언은 거짓, 모르는 키는 버림', () => {
  const f = elicitFields(schema);
  assert.deepEqual(elicitContent(f, { name: '윤', color: 'r' }), { error: '‘이름’ 칸이 너무 짧아요.' });
  assert.deepEqual(elicitContent(f, { name: '윤시험' }), { error: '‘color’ 칸을 채워 주세요.' });
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(elicitContent(f, { name: '윤시험', color: 'x' }).error, /하나를 선택해/);
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', count: '9' }).error, /범위/);
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', count: '1.5' }).error, /정수/);
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', email: 'nope' }).error, /이메일/);
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', tags: ['a', 'b'] }).error, /선택한 수/);
  assert.deepEqual(elicitContent(f, { name: '윤시험', color: 'g', count: '3', ratio: '0.5', size: 's', tags: ['b'], extra: 'x' }).content, { name: '윤시험', count: 3, ratio: 0.5, ok: false, color: 'g', size: 's', tags: ['b'] });
});

test('연결: Claude onElicitation·Codex 폼 요청이 화면 폼으로, 메인은 사람이 누른 보내기만 받고 스키마로 다시 확인', () => {
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /options\.onElicitation = async \(req, opts\) =>/);
  const codex = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(codex, /const r = await onElicit\(\{ serverName: params\.serverName, message: params\.message, mode: 'form', requestedSchema: params\.requestedSchema \}, \{ signal \}\);/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(pending\.item\.form\) \{/);
  assert.match(main, /if \(Date\.now\(\) - lastRealInput > INPUT_WINDOW_MS\) throw localError\(t\('main\.app\.sendingNeedsDirectButton'/);
  assert.match(main, /const checked = elicitContent\(pending\.item\.fields, answer\.content\);/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /approval && !approval\.choice && !approval\.form &&/);
});
