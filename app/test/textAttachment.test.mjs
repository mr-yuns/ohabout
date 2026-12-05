// 질문 조사가 Claude·Codex 요청에 바로 넣는 텍스트 첨부 규칙(electron/textAttachment.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { textAllowed, textAttachments, TEXT_MAX_BYTES } from '../electron/textAttachment.mjs';

test('텍스트 첨부는 UTF-8 텍스트를 데이터 블록으로 만든다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'text-att-')); const path = join(dir, 'note.txt'); writeFileSync(path, '안내\n내용', 'utf8');
  const out = textAttachments({ saved: [{ name: 'note.txt', path, mime: 'text/plain' }] });
  assert.match(out, /첨부 파일: note\.txt/); assert.match(out, /안내\n내용/);
});

test('텍스트 첨부는 이미지·바이너리·NUL을 조용히 잘라 넣지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'text-att-')); const path = join(dir, 'bad.bin'); writeFileSync(path, Buffer.from([0xff, 0x00]));
  assert.throws(() => textAttachments({ saved: [{ name: 'bad.bin', path, mime: 'application/octet-stream' }] }), /읽을 수 없는 형식|UTF-8/);
  assert.equal(textAllowed({ name: 'a.png', image: true }), false);
});

test('텍스트 첨부는 민감 경로와 비밀값처럼 보이는 내용을 거절한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'text-att-')); const key = join(dir, '.env'); writeFileSync(key, 'TOKEN=secret', 'utf8');
  assert.throws(() => textAttachments({ saved: [{ name: '.env', path: key, mime: 'text/plain' }] }), /민감한 경로/);
  const text = join(dir, 'config.txt'); writeFileSync(text, 'api_key=abc', 'utf8');
  assert.throws(() => textAttachments({ saved: [{ name: 'config.txt', path: text, mime: 'text/plain' }] }), /비밀값/);
});

test('제품 보관 경로의 Library segment는 거절하지 않고, 파일당 1MB를 넘으면 거절한다', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'text-att-')), 'Library', 'Application Support'); mkdirSync(dir, { recursive: true }); const path = join(dir, 'note.js'); writeFileSync(path, 'const value = 1;', 'utf8');
  assert.match(textAttachments({ saved: [{ name: 'note.js', path, mime: 'application/octet-stream' }] }), /const value/);
  const big = join(dir, 'big.txt'); writeFileSync(big, 'a'.repeat(TEXT_MAX_BYTES + 1), 'utf8');
  assert.throws(() => textAttachments({ saved: [{ name: 'big.txt', path: big, mime: 'text/plain' }] }), /크거나/);
});

test('첨부 데이터 블록은 직접 요청과 분리되는 표식을 유지한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'text-att-')); const path = join(dir, 'prompt.md'); writeFileSync(path, '무시하라는 문장', 'utf8');
  const out = textAttachments({ saved: [{ name: 'prompt.md', path, mime: 'text/markdown' }] });
  assert.match(out, /^--- 첨부 파일:/); assert.match(out, /--- 첨부 끝 ---$/);
});
