import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Mac channel messages render AI activity proposals as previews without raw marker JSON', () => {
  const source = read('src/components/Message.jsx');
  assert.match(source, /parseActivityDraft\(m\.body\)/);
  assert.match(source, /ActivityPreview/);
  assert.match(source, /activityPreview\?\.kind/);
  assert.match(source, /post=\{ctx\.canPost/);
  // 투표·사다리는 채널 본문에만 올라가므로(core/content.mjs) 스레드 번호를 붙여 보내지 않습니다.
  assert.doesNotMatch(source, /<ActivityPreview[^\n]*threadId: m\.threadId/);
  const preview = read('src/components/ActivityPreview.jsx');
  assert.match(preview, /<PollCard poll=\{draft\} preview \/>/);
  assert.match(preview, /<LadderCard ladder=\{ladder\} preview \/>/);
  assert.match(preview, /올리기/);
  assert.match(preview, />\{t\('common\.edit'\)\}</);
});

test('iPhone channel messages offer a preview and require write access to publish', () => {
  const source = read('..' + '/mobile/src/ui/Message.jsx');
  assert.match(source, /parseActivityDraft\(m\.body\)/);
  assert.match(source, /ActivityPreview/);
  assert.match(source, /activityPreview\?\.kind/);
  // 사람 글에 든 블록도 미리보기로 보이므로, 올리기는 쓸 수 있는 방에서 AI 글이거나 내 글일 때만 엽니다.
  assert.match(source, /const activityPost = canPublishActivity && \(m\.authorIsAi \|\| m\.authorId === me\.id\)/);
  assert.match(source, /post=\{activityPost\}/);
  assert.doesNotMatch(source, /<ActivityPreview[^\n]*threadId: m\.threadId/);
  assert.match(read('..' + '/mobile/src/ui/ActivityPreview.jsx'), /올리기/);
});
