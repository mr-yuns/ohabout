// 채널·DM 본문에서 내가 보낸 글을 오른쪽에 두는지(이슈 #3). 글자 정렬은 바꾸지 않고, 내 AI 글과 스레드 창은 왼쪽 그대로입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('내 글과 내 AI 글(스레드 창·AI 답변 초안 제외)에 mine 을 붙이고, 내 AI 글은 이름 행을 남깁니다', () => {
  assert.match(src, /const right = mine && !svcMeta && !ctx\.inThread && !\(m\.authorIsAi && m\.kind === 'ai_draft'\);/);
  assert.match(src, /const rightAi = right && m\.authorIsAi;/);
  assert.match(src, /\{!grouped && !svcBot && \(!right \|\| rightAi\) && \(/);
  assert.match(css, /\.msg\.mine\.mine-ai \.msg-clip \{[^}]*background/);
  assert.match(src, /className=\{`msg\$\{right \? ' mine' : ''\}/);
});

test('오른쪽 글은 아바타·이름 행 대신 시각을 두고, 들여 쓰지 않는 답장은 원문 카드를 글 위에 둡니다', () => {
  assert.match(src, /\{right \? \(bodyShown \? null : sideTime\)/);
  // 본문이 있으면 시각을 말풍선 바로 옆(mine-line)에 붙여, 답장 줄·링크 카드가 넓어도 시각이 말풍선에서 떨어지지 않습니다.
  assert.match(src, /aside=\{right && !editing \? sideTime : null\}/);
  assert.match(css, /\.msg\.mine \.mine-line \{[^}]*justify-content:\s*flex-end/);
  // 내 답장은 말풍선 위에 원문 카드(두 줄)를 둡니다.
  // 내 답장은 원문을 말풍선 안 맨 위에 넣어 한 덩어리로 보이고, 왼쪽 답장은 본문 위에 한 줄로 둡니다.
  assert.match(src, /top=\{quoteInBubble \? replyQuote : null\}/);
  assert.match(css, /\.msg\.mine \.msg-clip > \.quote \{[^}]*min-width: 100%/);
  // 원문이 오른쪽(내 글)에 있으면 들여 쓰지 않고 원문 카드를 둡니다(꺾인 선이 반대편을 가리키지 않게).
  assert.match(src, /const onRight = \(x\) =>/);
  assert.match(src, /if \(!parent \|\| onRight\(parent\)\) break;/);
  assert.match(src, /const nest = nestLevel > 0;/);
  assert.match(css, /\.msg\.reply-card > \.msg-main > \.quote \{/);
  assert.match(src, /const replyQuote = !nest && m\.kind !== 'ai_draft' && !historicalAnswer && m\.meta\?\.replyTo/);
});

test('묶음은 오른쪽에 두되 글자는 왼쪽 정렬 그대로입니다', () => {
  assert.match(css, /\.msg\.mine \{[^}]*justify-content:\s*flex-end/);
  assert.match(css, /\.msg\.mine > \.msg-main \{[^}]*max-width:[^}]*align-items:\s*flex-end/);
  assert.doesNotMatch(css, /\.msg\.mine[^{]*\{[^}]*text-align:\s*right/);
});
