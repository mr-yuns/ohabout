// Claude 에 첨부 그림을 이미지 블록으로 넘기기: 형식·크기 제한, 첫 말에 싣기, 질문 조사에서는 넘기지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeImageBlocks, openDirs, steerInput, userMessage, CLAUDE_IMAGE_MAX } from '../electron/ai/claude.mjs';
import { codexSteerParams } from '../electron/ai/codex.mjs';

const files = { '/f/a.png': 10, '/f/b.JPG': 20, '/f/c.bmp': 5, '/f/big.png': CLAUDE_IMAGE_MAX + 1, '/f/empty.gif': 0 };
const fs = { size: (p) => { if (!(p in files)) throw new Error('없음'); return files[p]; }, read: (p) => Buffer.from(`그림:${p}`) };

test('형식·크기가 맞는 그림만 base64 이미지 블록으로', () => {
  const r = claudeImageBlocks(['/f/a.png', '/f/b.JPG', '/f/c.bmp', '/f/big.png', '/f/empty.gif', '/f/none.png', 'rel.png'], fs);
  assert.deepEqual(r.blocks.map((b) => b.source.media_type), ['image/png', 'image/jpeg']);
  assert.equal(Buffer.from(r.blocks[0].source.data, 'base64').toString(), '그림:/f/a.png');
  assert.equal(r.blocks[0].type, 'image');
  assert.deepEqual(r.skipped, ['c.bmp', 'big.png', 'empty.gif', 'none.png']);
  const many = claudeImageBlocks(Array.from({ length: 12 }, () => '/f/a.png'), fs);
  assert.equal(many.blocks.length, 10);
});

test('첫 말에 글과 그림을 함께 싣고, 정한 번호(uuid)를 씀', async () => {
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'eA==' } };
  const input = steerInput('이 화면 봐 줘', { images: [img], firstUuid: 'u-first', uuid: () => 'u-next' });
  const first = (await input.messages.next()).value;
  assert.equal(first.uuid, 'u-first');
  assert.deepEqual(first.message.content, [{ type: 'text', text: '이 화면 봐 줘' }, img]);
  input.close();
});

test('일하는 중에 보낸 말의 그림도 이미지 블록으로(Claude), localImage 로(Codex). 붙인 파일의 폴더는 이 차례의 읽기 허용에 더함', () => {
  const input = steerInput('첫 말');
  assert.equal(input.push('덧붙임', 'u2', claudeImageBlocks(['/f/a.png'], fs).blocks), true);
  const msg = userMessage('덧붙임', { uuid: 'u3', priority: 'next', blocks: claudeImageBlocks(['/f/a.png'], fs).blocks });
  assert.deepEqual(msg.message.content.map((c) => c.type), ['text', 'image']);
  const p = codexSteerParams('T', 'U', '덧붙임', 'n1', [], ['/f/a.png', 'rel.png']);
  assert.deepEqual(p.input.map((x) => x.type), ['text', 'localImage']);
  assert.equal(p.input[1].path, '/f/a.png');
  assert.deepEqual(codexSteerParams('T', 'U', '글만').input.map((x) => x.type), ['text'], '그림이 없으면 예전 그대로');
  const dirs = ['/w/att'];
  openDirs(dirs, ['/w/att', '/w/att2', 'rel', '/w/../etc', 3]);
  assert.deepEqual(dirs, ['/w/att', '/w/att2'], '앱이 만든 절대 경로만, 같은 것은 한 번');
});
