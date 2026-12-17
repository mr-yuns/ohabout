// 세션 여럿을 함께 열었을 때의 그리기 비용(PERF-w7): 숨은 탭의 세션은 진행을 받아 두기만 하고 다시 그리지 않아요.
// 화면 부품을 그리는 시험 틀이 없어 모양(소스)으로 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('숨은 탭(display: none)의 세션은 진행을 받아 두기만 하고, 다시 보이는 그림에서 받아 둔 진행을 돌려줘요', () => {
  const chat = read('../src/components/AiChat.jsx');
  assert.match(chat, /export function useAiLog\(api, \{ paused = false \} = \{\}\)/);
  assert.match(chat, /const setLive = \(next\) => \{ liveRef\.current = next; if \(!pausedRef\.current\) setLiveState\(next\); \};/);
  assert.match(chat, /return \{ entries, live: paused \? live : liveRef\.current, setEntries, logLoaded \};/, '다시 보이는 첫 그림부터 최신 진행');
  // 세션을 바꾸면 숨어 있어도 바로 비움(다른 세션의 진행이 남지 않게)
  assert.match(chat, /liveRef\.current = emptyLive\(\);\n\s*setLiveState\(liveRef\.current\);/);
  const home = read('../src/components/Home.jsx');
  assert.match(home, /useAiLog\(api, \{ paused: !paneShown \}\)/);
  assert.match(home, /visible=\{shown && !deskCovered\} paneShown=\{shown\}/, '책상이 숨긴 칸(hidden)일 때만 멈춤');
  assert.match(read('../src/home.css'), /\.desk-view\[hidden\] \{ display: none; \}/);
});
