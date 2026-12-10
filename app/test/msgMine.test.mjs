// 채널·DM 본문에서 내가 보낸 글을 오른쪽에 두는지(이슈 #3). 글자 정렬은 바꾸지 않고, 내 봇 글과 스레드 창은 왼쪽입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('내가 쓴 글(스레드 창 제외)에만 mine 을 붙이고, 내 봇이 쓴 글(넘기기 카드 포함)은 왼쪽 봇 글입니다(시안 chat.room)', () => {
  assert.match(src, /const right = mine && !m\.authorIsAi && !svcMeta && !ctx\.inThread;/);
  assert.match(src, /\{!grouped && !svcBot && !right && \(/);
  assert.doesNotMatch(src, /rightAi|mine-ai/);
  assert.match(src, /className=\{`msg\$\{right \? ' mine' : ''\}/);
});

test('오른쪽 글의 왼쪽 칸은 보내는 중 시계만 두고, 들여 쓰지 않는 답장은 원문 카드를 글 위에 둡니다', () => {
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

test('내 글 묶음 첫 글에도 다른 사람 글처럼 이름 줄과 내 아바타를 둡니다(오른쪽 거울 모양, 이어진 글은 아바타 자리만 비움)', () => {
  // 이름 줄: 시각 · 이름(프로필 단추), 보내는 중이면 시각 없이 이름만
  assert.match(src, /\{right && !grouped && \(\s*<div className="msg-head mine-head">\s*\{!pending && <span className="msg-time">/);
  assert.match(src, /className="msg-name who-btn name"[^>]*onClick=\{\(\) => showProfile\(m, ctx\)\}>\{authorLabel\(m, members\)\}/);
  // 아바타: 다른 사람 글과 같은 Avatar(올린 프로필 사진 포함), 묶음 첫 글에만
  assert.match(src, /\{right && \(\s*<div className="msg-face">\s*\{!grouped && <button type="button" className="who-btn avatar-btn"[^\n]*<Avatar id=\{m\.authorId\} name=\{m\.authorName\} \/>/);
  assert.match(css, /\.msg\.mine > \.msg-face \{[^}]*width: 32px/);
  // 촘촘한 대화 모양에서도 왼쪽 아바타와 같은 크기
  assert.match(css, /\.app\.compact-chat :is\(\.msg-gutter, \.msg-face\) \.avatar \{ width: 26px; height: 26px;/);
  // 말풍선 바탕은 그대로(내 글임을 구분)
  assert.match(css, /\.msg\.mine \.msg-clip \{[^}]*background: var\(--accent-soft\)/);
});

test('내 글에 마우스를 올리면 도구 막대는 비어 있는 왼쪽에 떠요(오른쪽의 시각 · 이름 줄과 아바타를 가리지 않게)', () => {
  assert.match(css, /\.msg\.mine \.msg-actions \{ right: auto; left: 10px; \}/);
});
