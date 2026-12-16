// 나눈 칸을 오갈 때 같은 대화가 미리보기(ChatPreview) ↔ 실제 대화(Room)로 갈아 끼워져도 번쩍이지 않게(2026-12-16 소유자 영상):
// 글 열 등장 효과 끄기 · 머리 줄 폭을 첫 그림 전에 재기(워크스페이스 이름) · 봇 칩의 모델 정보 기억(모델 확인하는 중)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('나눈 칸: 글 열 등장 효과(m-swap-fade)를 쓰지 않음', () => {
  assert.match(src('src/components/ChatDesk.jsx'), /className=\{`chat-pane\$\{split \|\| work\?\.both \? ' split' : ''\}/);
  assert.match(src('src/motion.css'), /\.chat-pane\.split \.main > \.thread > \.thread-inner \{ animation: none; \}/);
});

test('머리 줄: ResizeObserver 를 기다리지 않고 첫 그림 전에 폭을 재요(워크스페이스 이름이 번쩍이지 않게)', () => {
  const room = src('src/components/Room.jsx');
  const i = room.indexOf('const [headW, setHeadW] = useState(null);');
  const block = room.slice(i, i + 900);
  assert.ok(block.indexOf('setHeadW(Math.round(el.clientWidth') > 0 && block.indexOf('setHeadW(Math.round(el.clientWidth') < block.indexOf('new ResizeObserver'));
});

test('봇 칩: 마지막으로 받은 모델 정보로 시작해요(다시 그릴 때 모델 확인하는 중으로 깜빡이지 않게)', () => {
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /useState\(\(\) => \(ai \? METER_SEEN\.get\(meterKey\(ai, scope\)\) \|\| null : null\)\)/);
  assert.match(chat, /if \(next\) METER_SEEN\.set\(seenKey, next\)/);
});
