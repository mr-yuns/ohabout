import assert from 'node:assert/strict';
import test from 'node:test';
import { canPreviewClaudeDocument, claudeDocumentBytes } from '../electron/claudeDocumentPreview.mjs';

test('Claude PDF·텍스트 문서는 미리보기 가능한 원본만 허용한다', () => {
  const pdf = { type: 'document', name: '설계.pdf', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64') } };
  const text = { type: 'document', name: '메모.txt', source: { type: 'text', media_type: 'text/plain', data: '안전한 텍스트' } };
  assert.equal(canPreviewClaudeDocument(pdf), true);
  assert.deepEqual(claudeDocumentBytes(text).bytes, Buffer.from('안전한 텍스트'));
  assert.equal(canPreviewClaudeDocument({ type: 'document', source: { type: 'url', media_type: 'text/plain', url: 'https://example.invalid/a.txt' } }), false);
  assert.equal(claudeDocumentBytes({ type: 'document', source: { type: 'base64', media_type: 'application/zip', data: 'UEs=' } }), null);
});

test('Claude 문서 원본 크기 제한을 지킨다', () => {
  const data = Buffer.alloc(20 * 1024 * 1024 + 1).toString('base64');
  const block = { type: 'document', name: '큰.txt', source: { type: 'base64', media_type: 'text/plain', data } };
  assert.equal(claudeDocumentBytes(block), null);
});
