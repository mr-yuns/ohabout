import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGuideFile, readGuideFiles, GUIDE_MAX } from '../src/lib/guideFile.js';
import { GUIDE_MAX as APP_MAX } from '../electron/content.mjs';

test('AI 지침 글 파일: 한도는 앱 내용 계층과 같음', () => {
  assert.equal(GUIDE_MAX, APP_MAX);
  assert.equal(GUIDE_MAX, 100000);
});

test('AI 지침 글 파일: .md/.markdown/.txt 는 내용 그대로(앞뒤 공백·BOM 만 뺌) 읽음', async () => {
  const r = await readGuideFile(new File(['﻿# 지침\n\n- 4.0 기준\n'], '가이드.md'));
  assert.deepEqual(r, { text: '# 지침\n\n- 4.0 기준', name: '가이드.md' });
  assert.equal((await readGuideFile(new File(['a'], 'a.TXT'))).text, 'a');
  assert.equal((await readGuideFile(new File(['a'], 'a.markdown'))).text, 'a');
});

test('AI 지침 글 파일: 100,000자까지 넣고 넘으면 거절', async () => {
  assert.equal((await readGuideFile(new File(['가'.repeat(100000)], 'a.md'))).text.length, 100000);
  const over = await readGuideFile(new File(['가'.repeat(100001)], 'a.md'));
  assert.equal(over.text, undefined);
  assert.match(over.error, /100,000자까지 넣을 수 있어요/);
  assert.match((await readGuideFile(new File(['a'.repeat(GUIDE_MAX * 4 + 1)], 'a.md'))).error, /100,000자/);
});

test('AI 지침 글 파일: 글 파일이 아니거나 비었으면 거절', async () => {
  assert.ok((await readGuideFile(new File(['x'], 'a.png'))).error);
  assert.ok((await readGuideFile(new File([new Uint8Array([137, 80, 78, 71, 0, 1, 2])], 'a.md'))).error);
  assert.ok((await readGuideFile(new File([new Uint8Array([0xff, 0xfe, 0xfa])], 'a.txt'))).error);
  assert.ok((await readGuideFile(new File(['  \n'], 'a.md'))).error);
});

test('기획·디자인·백엔드 문서를 함께 읽고 잘못된 파일이나 총 한도 초과는 전체 반영 전에 알린다', async () => {
  const docs = ['기획', '디자인', '백엔드'].map(name => new File([name + ' 내용'], name + '.md'));
  const result = await readGuideFiles(docs);
  assert.equal(result.text, docs.map(file => '# ' + file.name + '\n\n' + file.name.replace('.md', ' 내용')).join('\n\n'));
  assert.equal((await readGuideFiles([docs[0]])).text, '기획 내용');
  const bad = await readGuideFiles([docs[0], new File([''], '실패.md')]);
  assert.match(bad.error, /실패.md/);
  assert.equal(bad.text, undefined);
  assert.match((await readGuideFiles([docs[0], new File(['가'.repeat(GUIDE_MAX)], '긴.md')])).error, /100,000/);
});
