// 승인 내용 머리의 줄 수: Mac 이 보낸 headLines 로 세고, 옛 Mac(필드 없음)은 한국어 머리 글로 알아본다. 영어 머리("File: …")도 같은 값.
import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalLines } from '../src/ui/aiState.js';

test('approvalLines: headLines 가 있으면 언어와 상관없이 머리 두 줄을 뺀다', () => {
  assert.equal(approvalLines({ detail: 'File: /a/b.txt\n\nline1\nline2', lines: 4, headLines: 2 }), 2);
  assert.equal(approvalLines({ detail: '파일: /a/b.txt\n\nline1\nline2', lines: 4, headLines: 2 }), 2);
});

test('approvalLines: 옛 Mac(headLines 없음)의 한국어 머리도 그대로 센다', () => {
  assert.equal(approvalLines({ detail: '파일: /a/b.txt\n\nline1\nline2', lines: 4 }), 2);
  assert.equal(approvalLines({ detail: 'ls -la', lines: 1 }), 1);
});
